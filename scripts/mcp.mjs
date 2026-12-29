#!/usr/bin/env node
// MCP stdio server around the worker runner. stdout belongs to the protocol: nothing else may print there.
import { createInterface } from "node:readline"
import { WORKERS, job, limitsReport, stopAll } from "./co-agent.mjs"

const text = (description) => ({ type: "string", description })
const common = {
  task: text("The complete brief in clear English with absolute paths. The worker cannot see this conversation."),
  cwd: text("Project folder (absolute path)."),
  access: { type: "string", enum: ["read", "edit", "full"], description: "read = review only; edit (default) = change files in the project; full = no limits, only when the user asked for it." },
  model: text("Optional: the worker's own model name."),
  timeout_minutes: { type: "number", description: "Default 30 (claude-b 240)." },
}
const TOOLS = [
  { name: "local_agent",
    description: "Give a small job to the local Ollama model: free, private, nothing leaves this computer. For running given tests or builds and reporting the output, summarising files, lookups. Not for writing real code or judgement calls. In edit mode it runs only commands written in the task in `backticks` or on a line starting with RUN:. Check its Actions list: a value from a BLOCKED or failed step is invented.",
    inputSchema: { type: "object", required: ["task", "cwd"], properties: common },
    annotations: { title: "Local agent (Ollama)", readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
  { name: "run_worker",
    description: "Give one job to a coding worker and wait for its reply: codex, copilot (code and reviews), antigravity (file edits, no commands), codegpt (short questions), claude-b (second Claude account, long jobs). The task and files it reads go to that company. For parallel or long jobs use the command line in the co-agent:team skill instead.",
    inputSchema: { type: "object", required: ["worker", "task", "cwd"], properties: { worker: { type: "string", enum: WORKERS.filter((w) => w !== "local") }, ...common, resume: text("claude-b only: session id to continue.") } },
    annotations: { title: "Run a worker", readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "worker_status", description: "What each co-agent worker has left of its quota, which are missing, who should get which kind of job, and whether Claude itself should save its own limit. Call it before handing out work. Uses no quota.", inputSchema: { type: "object", properties: {} }, annotations: { title: "Worker limits", readOnlyHint: true, destructiveHint: false, openWorldHint: true } },
]

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n")
const running = new Map()

async function call(id, { name, arguments: a = {} } = {}) {
  if (name === "worker_status") return { content: [{ type: "text", text: await limitsReport() }] }
  if (!TOOLS.some((t) => t.name === name)) throw new Error(`unknown tool ${name}`)
  const abort = new AbortController()
  running.set(id, abort)
  try {
    const { code, text } = await job(name === "local_agent" ? "local" : a.worker, { brief: a.task, cwd: a.cwd, access: a.access, model: a.model, timeout: a.timeout_minutes, resume: a.resume, signal: abort.signal })
    return { content: [{ type: "text", text }], isError: code !== 0 }
  } finally { running.delete(id) }
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  let req
  try { req = JSON.parse(line) } catch { return }
  const { id, method, params } = req
  if (method === "notifications/cancelled") return running.get(params?.requestId)?.abort()
  if (id === undefined) return
  if (method === "initialize") return send({ id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "co-agent", version: "0.6.1" } } })
  if (method === "ping") return send({ id, result: {} })
  if (method === "tools/list") return send({ id, result: { tools: TOOLS } })
  if (method !== "tools/call") return send({ id, error: { code: -32601, message: `method not found: ${method}` } })
  try { send({ id, result: await call(id, params) }) }
  catch (e) { send({ id, result: { content: [{ type: "text", text: `co-agent: ${e.message}` }], isError: true } }) }
}).on("close", stopAll) // the client is gone: do not leave workers editing files
