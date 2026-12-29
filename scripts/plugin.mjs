// The plugin's own settings and removal.
import { spawn } from "node:child_process"
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export const dataFolder = () => process.env.CO_AGENT_HOME || join(homedir(), ".co-agent")

/** Runs a program without a shell; resolves to its output, rejects on failure. */
export function output(cmd, args, env, timeout = 20_000) {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout })
    let out = "", err = ""
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d))
    p.stderr.setEncoding("utf8").on("data", (d) => (err += d))
    p.on("error", fail)
    p.on("close", (code) => (code === 0 ? done(out) : fail(new Error((err || out).trim().slice(-300) || `exit ${code}`))))
  })
}

/** Workers the user switched off, at install, in /config or in the panel: Claude Code keeps all three in its user settings. */
export function turnedOff() {
  const file = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json")
  if (!existsSync(file)) return new Set()
  let configs
  // Not ignored: an unreadable file must not switch a worker back on.
  try { configs = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")).pluginConfigs ?? {} } catch { throw new Error(`cannot read the worker choices in ${file}`) }
  const keys = Object.keys(configs).filter((k) => k === "co-agent" || k.startsWith("co-agent@"))
  const key = keys.find((k) => k.includes("@") && k !== "co-agent@inline") ?? keys[0] // the installed copy before a --plugin-dir one
  return new Set(Object.entries(configs[key]?.options ?? {}).filter(([k, v]) => k.startsWith("use_") && v === false).map(([k]) => k.slice(4).replace("_", "-")))
}

/** Removes the plugin through Claude Code, then the saved limits. Worker CLIs, their logins and Claude B's folder stay. */
export async function uninstall(claude) {
  const run = (...args) => output(claude.cmd, [...claude.pre, "plugin", ...args], claude.env, 60_000)
  const found = JSON.parse(await run("list", "--json")).filter((p) => p.id.startsWith("co-agent@") && p.id !== "co-agent@inline")
  if (!found.length) throw new Error("co-agent is not installed here (a copy loaded with --plugin-dir has nothing to uninstall)")
  // A project install sits in the repository's shared settings: removing it would remove it for the whole team.
  const shared = found.filter((p) => !["user", "local"].includes(p.scope)), mine = found.filter((p) => !shared.includes(p))
  for (const p of mine) await run("uninstall", p.id, "--scope", p.scope)
  const notes = shared.map((p) => `Still installed for this ${p.scope}, for everyone who uses it. To remove that too: claude plugin uninstall ${p.id} --scope ${p.scope}`)
  if (!shared.length) {
    const folder = dataFolder()
    if (existsSync(folder)) for (const f of readdirSync(folder)) if (/^claude-.*\.json$|^codegpt-uses\.txt$/.test(f)) rmSync(join(folder, f))
  }
  return [mine.length ? "Co-Agent is uninstalled. Restart Claude Code to finish." : "Nothing was removed.", ...notes].join("\n")
}
