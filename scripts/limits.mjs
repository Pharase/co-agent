// What each worker has left, and who should get which kind of job. Nothing here spends quota.
import { spawn } from "node:child_process"
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { localModel } from "./local.mjs"
import { LOW, limitsFile } from "./shared.mjs"

const folder = () => process.env.CO_AGENT_HOME || join(homedir(), ".co-agent")
const DAY = 86_400_000

/** Turns quota windows { name, used 0-100, resets } into one verdict: the fullest window decides. A window past its reset is empty again. */
export function verdict(windows, now = Date.now()) {
  const live = windows.map((w) => (w.resets && Date.parse(w.resets) <= now ? { ...w, used: 0, resets: null } : w))
  if (!live.length) return { state: "unknown", used: null, windows: [] }
  const used = Math.max(...live.map((w) => w.used))
  return { state: used >= 100 ? "out" : used >= LOW ? "low" : "ok", used, windows: live }
}

// ---------- Claude accounts ----------

export function saveClaudeLimits(configDir, info) {
  const windows = Object.entries(info?.unifiedWindows ?? {}).map(([name, w]) => ({ name, used: Math.round(w.utilization * 1000) / 10, resets: new Date(w.resetsAt * 1000).toISOString() }))
  if (!windows.length) return
  mkdirSync(folder(), { recursive: true })
  writeFileSync(join(folder(), limitsFile(configDir)), JSON.stringify({ savedAt: Date.now(), windows }))
}

function claudeLimits(configDir) {
  try { return JSON.parse(readFileSync(join(folder(), limitsFile(configDir)), "utf8")) }
  catch { return { windows: [], note: "not seen yet; known after its next reply" } }
}

/** Subscription and signed-in email of a Claude account. No configDir: the account in use. */
async function claudeAccount(bin, configDir) {
  try {
    const d = JSON.parse(await output(bin.cmd, [...bin.pre, "auth", "status"], { ...bin.env, ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}) }))
    return { plan: d.subscriptionType ?? null, account: d.email ?? null }
  } catch { return {} }
}

// ---------- other workers ----------

function output(cmd, args, env) {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 })
    let out = ""
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d))
    p.on("error", fail)
    p.on("close", (code) => (code === 0 ? done(out) : fail(new Error(`exit ${code}`))))
  })
}

function tail(file, bytes = 512 * 1024) {
  const fd = openSync(file, "r")
  try {
    const { size } = fstatSync(fd), buf = Buffer.alloc(Math.min(size, bytes))
    readSync(fd, buf, 0, buf.length, size - buf.length)
    return buf.toString("utf8")
  } finally { closeSync(fd) }
}

/** Codex writes its limits into its session files after every reply. */
function codexLimits() {
  const root = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions")
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".jsonl")).sort().slice(-5)
  let last
  for (const f of files) for (const line of tail(join(root, f)).split("\n")) {
    if (!line.includes('"rate_limits"')) continue
    try {
      const { timestamp, payload } = JSON.parse(line), limits = payload.rate_limits ?? payload.info?.rate_limits
      if (limits && (!last || timestamp > last.timestamp)) last = { timestamp, limits }
    } catch {} // a line cut off by reading only the tail
  }
  if (!last) return { windows: [], note: "no Codex session with limits yet" }
  const windows = [last.limits.primary, last.limits.secondary].filter(Boolean)
    .map((w) => ({ name: w.window_minutes >= 1440 ? `${Math.round(w.window_minutes / 1440)}-day` : `${Math.round(w.window_minutes / 60)}-hour`, used: w.used_percent, resets: w.resets_at ? new Date(w.resets_at * 1000).toISOString() : null }))
  return { savedAt: Date.parse(last.timestamp), windows, plan: last.limits.plan_type ?? null }
}

// shortcut: an internal GitHub address, the only source there is; if it goes away Copilot shows as unknown.
async function copilotLimits() {
  const d = JSON.parse(await output("gh", ["api", "copilot_internal/user"]))
  const windows = Object.entries(d.quota_snapshots ?? {}).filter(([name, q]) => name !== "completions" && q.has_quota !== false && (q.unlimited || q.entitlement > 0))
    .map(([name, q]) => ({ name, used: q.unlimited ? 0 : Math.round((100 - q.percent_remaining) * 10) / 10, resets: d.quota_reset_date ? new Date(d.quota_reset_date).toISOString() : null }))
  return { windows, plan: /free/.test(d.access_type_sku ?? "") ? "free" : d.copilot_plan ?? null }
}

async function antigravityLimits(bin) {
  const d = JSON.parse(await output(bin.cmd, [...bin.pre, "usage", "--json"], bin.env))
  return { windows: (d.command?.data?.groups ?? []).flatMap((g) => g.buckets ?? []).filter((b) => typeof b.remaining_fraction === "number")
    .map((b) => ({ name: b.window ?? b.name, used: Math.round((1 - b.remaining_fraction) * 1000) / 10, resets: b.reset_time ?? null })) }
}

const codegptLog = () => join(folder(), "codegpt-uses.txt")
export function countCodegpt(steps) {
  mkdirSync(folder(), { recursive: true })
  appendFileSync(codegptLog(), `${Date.now()} ${steps}\n`)
}

/** CodeGPT has no usage command: this counts the jobs sent from here against the free plan's 10 a day. */
function codegptLimits(now = Date.now()) {
  const daily = Number(process.env.CO_AGENT_CODEGPT_DAILY ?? 10)
  if (!(daily > 0)) return { windows: [], note: "no daily limit set" }
  const today = Math.floor(now / DAY) * DAY
  let lines = []
  try { lines = readFileSync(codegptLog(), "utf8").trim().split("\n") } catch {}
  const uses = lines.map((l) => l.split(" ").map(Number)).filter(([at]) => at >= today).reduce((n, [, steps]) => n + steps, 0)
  return { windows: [{ name: `${daily} a day`, used: Math.min(100, Math.round((uses / daily) * 100)), resets: new Date(today + DAY).toISOString() }], note: "estimate: counts only jobs sent from here" }
}

// ---------- who gets what ----------

const JOBS = {
  run: ["local"],
  low: ["antigravity", "codex", "copilot"],
  mid: ["codex", "copilot"],
  long: ["claude-b"],
  question: ["codegpt", "antigravity", "codex", "copilot"],
}
const ELSE = { run: "you", low: "you", mid: "a Claude subagent, else you", long: "a Claude subagent", question: "you" }

/** Owners per kind of job: running low goes last, then most quota left first; missing and used-up workers are left out. */
export function routes(rows) {
  const by = Object.fromEntries(rows.map((r) => [r.worker, r]))
  return Object.fromEntries(Object.entries(JOBS).map(([job, workers]) => [job, workers.map((w) => by[w]).filter((r) => r && !["out", "missing"].includes(r.state))
    .sort((a, b) => (a.state === "low") - (b.state === "low") || (a.used ?? 50) - (b.used ?? 50)).map((r) => r.worker)]))
}

const time = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
const ago = (ms) => { const min = Math.round((Date.now() - ms) / 60_000); return min < 2 ? "" : min < 120 ? `seen ${min} min ago` : `seen ${Math.round(min / 60)} h ago` }

const isSaving = (rows) => rows.some((r) => r.worker === "claude-a" && ["low", "out"].includes(r.state))

/** For the panel. Holds the account emails, which report() leaves out: Claude reads that text and writes briefs to other companies. */
export const panelData = (rows) => ({ saving: isSaving(rows), rows: rows.map((r) => ({ worker: r.worker, state: r.state, plan: r.plan ?? null, account: r.account ?? null, note: r.note ?? null, savedAt: r.savedAt ?? null, windows: r.windows.map((w) => ({ name: w.name, used: w.used, resets: w.resets ?? null })) })) })

export function report(rows) {
  const claude = rows.find((r) => r.worker === "claude-a"), order = routes(rows)
  const lines = rows.map((r) => [r.worker.padEnd(12), r.state.padEnd(8),
    [r.plan && `${r.plan} plan`, r.windows.map((w) => `${w.name} ${w.used}% used${w.resets ? `, resets ${time(w.resets)}` : ""}`).join("; "), r.savedAt && ago(r.savedAt), r.note].filter(Boolean).join(" | ")].join(" ").trimEnd())
  const saving = isSaving(rows)
  return [...lines, "", "Owner by job, best first:", ...Object.entries(order).map(([job, w]) => `${job.padEnd(9)} ${[...w, ELSE[job]].join(" > ")}`), "",
    saving ? `SAVING MODE: this Claude account is at ${claude.used}%. Hand out every part a worker can do, even small ones. Give well-specified "high" parts to ${order.long[0] ?? "the best worker above"} and only review them. Keep planning, security decisions and the final review.`
      : claude.state === "unknown" ? "Claude's own limit is not known yet: work as normal." : "NORMAL MODE: this Claude account has enough left."].join("\n")
}

/** find(worker) gives the CLI or null; claudeB() gives account B's config folder or throws. */
export async function limits({ find, claudeB }) {
  const sources = {
    "claude-a": () => claudeLimits(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")),
    "claude-b": () => claudeLimits(claudeB()),
    codex: codexLimits, copilot: copilotLimits, antigravity: antigravityLimits, codegpt: codegptLimits,
    local: async () => ({ windows: [{ name: await localModel(), used: 0 }], note: "no limit" }),
  }
  return Promise.all(Object.entries(sources).map(async ([worker, read]) => {
    const missing = (note) => ({ worker, state: "missing", used: null, windows: [], note })
    let bin
    if (worker !== "claude-a" && worker !== "local" && !(bin = find(worker))) return missing("not installed")
    if (worker === "claude-b") try { claudeB() } catch (e) { return missing(e.message) }
    try {
      const claude = worker.startsWith("claude-") && find("claude-b") // both accounts use the same program
      const [{ windows, savedAt, note, plan }, who] = await Promise.all([read(worker === "antigravity" ? bin : undefined), claude ? claudeAccount(claude, worker === "claude-b" ? claudeB() : null) : {}])
      return { worker, ...verdict(windows), savedAt, note, plan, ...who }
    } catch (e) {
      return worker === "local" ? missing(e.message) : { worker, ...verdict([]), note: worker === "copilot" ? "needs the gh CLI, signed in" : "could not be read" }
    }
  }))
}
