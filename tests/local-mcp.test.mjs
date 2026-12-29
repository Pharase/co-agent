import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { blocked, briefCommands, inside } from '../scripts/local.mjs'

const MCP = fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url))
const folder = (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'co-agent-local-')))
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const cwd = path.join(base, 'project'); fs.mkdirSync(cwd)
  return { base, cwd }
}

test('destructive commands are blocked, ordinary ones are not', () => {
  for (const c of ['rm a', 'ls; rm -rf x', 'Remove-Item a', 'git push', 'git -C x push --force', 'git reset --hard', 'git branch -D x', 'docker rm x', 'docker volume rm x', 'docker system prune', 'find . -delete', 'DROP TABLE a']) assert.ok(blocked(c), c)
  for (const c of ['npm test', 'npm run format', 'git status', 'git diff', 'git log --oneline', 'docker compose up -d', 'node --test']) assert.ok(!blocked(c), c)
})

test('only backtick and RUN: commands count as given', () => {
  assert.deepEqual([...briefCommands('Run `npm test` now.\nRUN: git status\nthen npm publish')], ['npm test', 'git status'])
})

test('paths stay in the project, through links too', (t) => {
  const { base, cwd } = folder(t)
  assert.equal(inside(cwd, 'a/b/new.txt'), path.join(cwd, 'a', 'b', 'new.txt'))
  for (const p of ['../x.txt', path.join(base, 'x.txt'), '.git/config', 'sub/.git/hooks/pre-commit']) assert.throws(() => inside(cwd, p), /BLOCKED/, p)
  fs.symlinkSync(base, path.join(cwd, 'link'), 'junction')
  assert.throws(() => inside(cwd, 'link/x.txt'), /BLOCKED/)
})

/** Fake Ollama that plays back the given tool calls, then answers with the tool results it was sent. */
async function ollama(t, calls, delay = 0) {
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c
    const reply = (x) => res.end(JSON.stringify(x))
    if (req.url === '/api/tags') return reply({ models: [{ name: 'embed:1' }, { name: 'tooly:1' }] })
    if (req.url === '/api/show') return reply({ capabilities: JSON.parse(body).model === 'tooly:1' ? ['tools'] : ['embedding'] })
    await new Promise((r) => setTimeout(r, delay))
    const { messages } = JSON.parse(body), done = messages.filter((m) => m.role === 'tool')
    if (done.length < calls.length) { const [name, args] = calls[done.length]; return reply({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] } }) }
    reply({ message: { role: 'assistant', content: JSON.stringify(done.map((m) => m.content)) } })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${server.address().port}`
}

function client(t, env = {}) {
  const childEnv = { ...process.env, CO_AGENT_HOME: path.join(os.tmpdir(), 'co-agent-none'), CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), 'co-agent-none'), ...env }
  if (!env.CO_AGENT_WORKER) delete childEnv.CO_AGENT_WORKER
  delete childEnv.CO_AGENT_LOCAL_MODEL
  const p = spawn(process.execPath, [MCP], { env: childEnv, stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(() => p.kill())
  const waiting = new Map(); let next = 1
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m) })
  const write = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  return { p, write, last: () => next - 1, ask: (method, params) => new Promise((r) => { const id = next++; waiting.set(id, r); write({ id, method, params }) }) }
}

test('MCP: handshake, tool list, bad input', async (t) => {
  const { cwd } = folder(t), c = client(t)
  assert.equal((await c.ask('initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name, 'co-agent')
  assert.deepEqual((await c.ask('tools/list')).result.tools.map((x) => x.name), ['local_agent', 'run_worker', 'worker_status'])
  for (const x of (await c.ask('tools/list')).result.tools) assert.ok(x.annotations.title && typeof x.annotations.readOnlyHint === 'boolean' && typeof x.annotations.destructiveHint === 'boolean', x.name)
  assert.equal((await c.ask('nope')).error.code, -32601)
  for (const args of [{ worker: 'x', task: 'a', cwd }, { worker: 'codex', task: '', cwd }, { worker: 'codex', task: 'a' }, { worker: 'codex', task: 'a', cwd, access: 'root' }]) assert.ok((await c.ask('tools/call', { name: 'run_worker', arguments: args })).result.isError)
})

test('MCP: a worker cannot start workers', async (t) => {
  const { cwd } = folder(t), c = client(t, { CO_AGENT_WORKER: '1' })
  assert.match((await c.ask('tools/call', { name: 'local_agent', arguments: { task: 'a', cwd } })).result.content[0].text, /already inside a worker/)
})

test('local agent in edit mode: picks a tool model, runs given commands only, writes in the project only', async (t) => {
  const { base, cwd } = folder(t)
  const url = await ollama(t, [['run_command', { command: 'node -p 6*7' }], ['write_file', { path: '../out.txt', content: 'hi' }], ['write_file', { path: 'a.txt', content: 'hi' }], ['run_command', { command: 'node -p 1' }], ['run_command', { command: 'rm a.txt' }], ['run_command', { command: 'node -p 6*7' }]])
  const { result } = await client(t, { OLLAMA_URL: url }).ask('tools/call', { name: 'local_agent', arguments: { task: 'Run `node -p 6*7` and `rm a.txt`', cwd } })
  const text = result.content[0].text, got = JSON.parse(text.split('\n')[0])
  assert.equal(got[0], 'exit code 0\n42'); assert.match(got[1], /BLOCKED/); assert.equal(got[2], 'written')
  assert.match(got[3], /only the exact commands/); assert.match(got[4], /NEEDS_DELETE/); assert.match(got[5], /after writing/)
  assert.ok(fs.existsSync(path.join(cwd, 'a.txt'))); assert.ok(!fs.existsSync(path.join(base, 'out.txt')))
  assert.match(text, /Actions:\n1\. run_command/); assert.match(text, /tooly:1/)
})

test('local agent in read mode has no write or command tool', async (t) => {
  const { cwd } = folder(t)
  const url = await ollama(t, [['write_file', { path: 'a.txt', content: 'hi' }], ['run_command', { command: 'node -p 1' }]])
  const { result } = await client(t, { OLLAMA_URL: url }).ask('tools/call', { name: 'local_agent', arguments: { task: 'Run `node -p 1`', cwd, access: 'read' } })
  assert.match(result.content[0].text, /no tool write_file.*no tool run_command/); assert.ok(!fs.existsSync(path.join(cwd, 'a.txt')))
})

test('Ollama not running is a clear error', async (t) => {
  const { cwd } = folder(t)
  const { result } = await client(t, { OLLAMA_URL: 'http://127.0.0.1:1' }).ask('tools/call', { name: 'local_agent', arguments: { task: 'a', cwd } })
  assert.ok(result.isError); assert.match(result.content[0].text, /Ollama is not running/)
})

for (const how of ['cancelling the call', 'closing the client']) test(`${how} stops the worker`, async (t) => {
  const { base, cwd } = folder(t), fake = path.join(base, 'fake.mjs'), beat = path.join(base, 'beat')
  fs.writeFileSync(fake, `import fs from 'node:fs'; setInterval(() => fs.writeFileSync(${JSON.stringify(beat)}, String(Date.now())), 50); setTimeout(() => process.exit(), 15000)`)
  const c = client(t, { CO_AGENT_CODEX_BIN: fake })
  const reply = c.ask('tools/call', { name: 'run_worker', arguments: { worker: 'codex', task: 'a', cwd } })
  while (!fs.existsSync(beat)) await new Promise((r) => setTimeout(r, 50))
  if (how.startsWith('cancel')) { c.write({ method: 'notifications/cancelled', params: { requestId: c.last() } }); assert.match((await reply).result.content[0].text, /cancelled/) }
  else { c.p.stdin.end(); await once(c.p, 'exit') }
  await new Promise((r) => setTimeout(r, 300))
  const last = fs.readFileSync(beat, 'utf8')
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(fs.readFileSync(beat, 'utf8'), last)
})

test('a model that needs more than 5 s to answer is waited for', async (t) => { // Node's default agent times out at 5 s
  const { cwd } = folder(t), url = await ollama(t, [], 6000)
  const { result } = await client(t, { OLLAMA_URL: url }).ask('tools/call', { name: 'local_agent', arguments: { task: 'a', cwd } })
  assert.ok(!result.isError, result.content[0].text)
})
