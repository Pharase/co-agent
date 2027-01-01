// The plugin's own settings and removal.
import { spawn } from "node:child_process"
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { GAP } from "./shared.mjs"

export const dataFolder = () => process.env.CO_AGENT_HOME || join(homedir(), ".co-agent")

/** Runs a program without a shell; resolves to its output, rejects on failure. */
export function output(cmd, args, env, timeout = 20_000, stdin = "") {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true, timeout })
    let out = "", err = ""
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d))
    p.stderr.setEncoding("utf8").on("data", (d) => (err += d))
    p.on("error", fail)
    p.stdin.on("error", () => {})
    p.stdin.end(stdin)
    p.on("close", (code) => (code === 0 ? done(out) : fail(new Error((err || out).trim().slice(-300) || `exit ${code}`))))
  })
}

const AGENTS = ["codex", "copilot", "antigravity", "codegpt", "claude-b", "local"]

function pluginOptions() {
  const file = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json")
  if (!existsSync(file)) return {}
  let configs
  // Not ignored: an unreadable file must not switch a worker back on.
  try { configs = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")).pluginConfigs ?? {} } catch { throw new Error(`cannot read the worker choices in ${file}`) }
  const keys = Object.keys(configs).filter((k) => k === "co-agent" || k.startsWith("co-agent@"))
  const key = keys.find((k) => k.includes("@") && k !== "co-agent@inline") ?? keys[0] // the installed copy before a --plugin-dir one
  return configs[key]?.options ?? {}
}

/** Points the two Claude accounts may be apart; 0 is off. */
export function balanceGap() {
  const value = pluginOptions().balance_gap
  const gap = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
  return Number.isFinite(gap) && gap >= 0 && gap <= 100 ? gap : GAP
}

/** Workers the user switched off, at install or in the panel: Claude Code keeps both in its user settings. */
export function turnedOff() {
  const options = pluginOptions()
  return new Set(AGENTS.filter((a) => options.use_all === false || options[`use_${a.replace("-", "_")}`] === false))
}

/** Reads `all=off codex=on` into the agents that end up on. Throws when any part is not understood. */
export function applyChoices(parts, off) {
  const on = new Set(AGENTS.filter((a) => !off.has(a)))
  for (const part of parts) {
    const [, word = "", value] = /^([a-z_-]+)=(on|off|true|false)$/i.exec(part) ?? [], name = word.toLowerCase().replace("_", "-")
    if (name !== "all" && !AGENTS.includes(name)) throw new Error(`"${part}" is not understood. Use <agent>=on or <agent>=off, with one of: all, ${AGENTS.join(", ")}; or balance=<0 to 100>`)
    for (const a of name === "all" ? AGENTS : [name]) /^(on|true)$/i.test(value) ? on.add(a) : on.delete(a)
  }
  return on
}

const isGap = (part) => /^balance(=|$)/i.test(part)

/** Reads `balance=10` or `balance=off` (0); null without one. Throws when it is not understood. */
export function readGap(parts) {
  let gap = null
  for (const part of parts.filter(isGap)) {
    const [, value] = /^balance=(off|\d+(?:\.\d+)?)%?$/i.exec(part) ?? []
    gap = /^off$/i.test(value) ? 0 : Number(value)
    if (!(gap <= 100)) throw new Error(`"${part}" is not understood. Use balance=<0 to 100> or balance=off`)
  }
  return gap
}

/** Saves the choices with Claude Code's own command, into the settings the install screen writes. */
export async function choose(claude, parts) {
  const gap = readGap(parts), choices = parts.filter((part) => !isGap(part)), on = applyChoices(choices, turnedOff())
  if (parts.length) {
    const plugin = (await installed(claude))[0]
    // Everything off: only the main switch, so the single choices are kept in the settings.
    const values = choices.length ? on.size ? Object.fromEntries([["use_all", "true"], ...AGENTS.map((a) => [`use_${a.replace("-", "_")}`, String(on.has(a))])]) : { use_all: "false" } : {}
    if (gap !== null) values.balance_gap = String(gap)
    await output(claude.cmd, [...claude.pre, "plugin", "configure", plugin.id, "--values-stdin"], claude.env, 60_000, JSON.stringify(values))
    const now = turnedOff() // read back, so a choice that was not saved is never reported as saved
    if ((choices.length && AGENTS.some((a) => now.has(a) === on.has(a))) || (gap !== null && balanceGap() !== gap)) throw new Error("Claude Code did not save the choices. Try /plugin configure co-agent@co-agent")
  }
  return [...AGENTS.map((a) => `${on.has(a) ? "on " : "off"} ${a}`), `balance ${balanceGap() || "off"}`].join("\n")
}

async function installed(claude) {
  const found = JSON.parse(await output(claude.cmd, [...claude.pre, "plugin", "list", "--json"], claude.env, 60_000)).filter((p) => p.id.startsWith("co-agent@") && p.id !== "co-agent@inline")
  if (!found.length) throw new Error("co-agent is not installed here (a copy loaded with --plugin-dir cannot be changed or uninstalled)")
  return found
}

/** Removes the plugin through Claude Code, then the saved limits. Worker CLIs, their logins and Claude B's folder stay. */
export async function uninstall(claude) {
  const run = (...args) => output(claude.cmd, [...claude.pre, "plugin", ...args], claude.env, 60_000)
  const found = await installed(claude)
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
