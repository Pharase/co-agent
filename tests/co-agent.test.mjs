import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { writeFileSync, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { command, parseShim, limitReset, claudeBDir, WORKERS } from '../scripts/co-agent.mjs'

const script = fileURLToPath(new URL('../scripts/co-agent.mjs', import.meta.url))
const cwd = process.cwd()
const rules = 'Never push, publish, deploy, commit or message anyone.'

function hasAccess(args, ...words) { return words.every((w) => args.includes(w)) }

test('command access modes and worker-specific protections', () => {
  for (const worker of WORKERS.filter((w) => w !== 'local')) {
    const read = command(worker, { prompt: 'hello there', cwd, mode: 'read', minutes: 2 })
    const edit = command(worker, { prompt: 'hello there', cwd, mode: 'edit', minutes: 2 })
    const full = command(worker, { prompt: 'hello there', cwd, mode: 'full', minutes: 2 })
    const args = (x) => x.args
    if (worker === 'codex') {
      assert.ok(hasAccess(args(read), '-s', 'read-only'))
      assert.ok(hasAccess(args(edit), '-s', 'workspace-write'))
      assert.ok(hasAccess(args(full), '--dangerously-bypass-approvals-and-sandbox'))
    } else if (worker === 'copilot') {
      assert.ok(hasAccess(args(read), '--deny-tool', 'write'))
      assert.ok(hasAccess(args(edit), '--allow-all-tools'))
      assert.ok(hasAccess(args(full), '--allow-all'))
    } else if (worker === 'antigravity') {
      assert.ok(hasAccess(args(read), '--mode', 'plan'))
      assert.ok(hasAccess(args(edit), '--mode', 'accept-edits'))
      assert.doesNotMatch(args(edit).join(' '), /command\(/) // its deny rules are unreliable, so no commands
      assert.match(args(full)[args(full).indexOf('--settings') + 1], /write_file\(\/\)/)
    } else if (worker === 'codegpt') {
      assert.equal(args(read).at(-1), 'hello there')
      assert.equal(args(edit).at(-1), 'hello there')
      assert.equal(args(full).at(-1), 'hello there')
    } else {
      assert.ok(hasAccess(args(read), '--permission-mode', 'dontAsk'))
      assert.ok(hasAccess(args(edit), '--permission-mode', 'acceptEdits'))
      assert.ok(hasAccess(args(full), '--permission-mode', 'bypassPermissions'))
    }
    const fullOnly = ['--dangerously-bypass-approvals-and-sandbox', '--allow-all', 'bypassPermissions']
    if (worker !== 'codegpt') for (const mode of [read, edit]) for (const flag of fullOnly) assert.ok(!args(mode).includes(flag), `${worker} ${mode === read ? 'read' : 'edit'} contains ${flag}`)
  }
  assert.match(JSON.stringify(command('antigravity', { prompt: 'x', cwd, mode: 'full', minutes: 1 })), /command\(git push\)/)
  for (const worker of ['copilot', 'claude-b']) {
    const edit = JSON.stringify(command(worker, { prompt: 'x', cwd, mode: 'edit', minutes: 1 }))
    const full = JSON.stringify(command(worker, { prompt: 'x', cwd, mode: 'full', minutes: 1 }))
    for (const text of [edit, full]) assert.match(text, /git push/)
    assert.match(edit, /rm/); assert.match(full, /rm/)
  }
  assert.equal(command('codegpt', { prompt: ' one\n  two\tthree ', cwd, mode: 'read', minutes: 1 }).args.at(-1), 'one two three')
})

test('parseShim recognizes npm exe/js, CodeGPT and rejects unknown text', () => {
  assert.deepEqual(parseShim('"C:\\node\\npm.exe" %*', 'C:\\npm\\'), { cmd: 'C:\\node\\npm.exe', pre: [], env: {} })
  assert.deepEqual(parseShim('"%_prog%" "C:\\npm\\node_modules\\npm\\bin\\npm-cli.js" %*', 'C:\\npm\\'), { cmd: process.execPath, pre: ['C:\\npm\\node_modules\\npm\\bin\\npm-cli.js'], env: {} })
  const codegpt = parseShim('set ELECTRON_RUN_AS_NODE=1\r\n"C:\\Program Files\\Code.exe" "C:\\Users\\A\\ext\\cli.js" %*', 'C:\\')
  assert.deepEqual(codegpt, { cmd: 'C:\\Program Files\\Code.exe', pre: ['C:\\Users\\A\\ext\\cli.js'], env: { ELECTRON_RUN_AS_NODE: '1' } })
  assert.equal(parseShim('echo hello', 'C:\\x'), null)
})

test('limitReset parses same-day and overnight resets, ignores weekly and ordinary text', () => {
  const now = new Date(2026, 6, 12, 13, 0)
  assert.equal(limitReset("You've hit your session limit · resets 2:20pm", now).getTime(), new Date(2026, 6, 12, 14, 21).getTime())
  const late = new Date(2026, 6, 12, 23, 50)
  assert.equal(limitReset("You've hit your session limit · resets 12:10am", late).getTime(), new Date(2026, 6, 13, 0, 11).getTime())
  const passed = new Date(2026, 6, 12, 14, 22)
  assert.equal(limitReset("You've hit your session limit · resets 2:20pm", passed).getTime(), new Date(2026, 6, 12, 14, 21).getTime())
  assert.equal(limitReset("You've hit your weekly limit · resets Dec 31, 5pm", now), null)
  assert.equal(limitReset('A normal long reply', now), null)
})

test('claudeBDir requires a distinct existing account directory', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'co-agent-dir-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.throws(() => claudeBDir({ CO_AGENT_CLAUDE_B_DIR: path.join(dir, 'missing'), CLAUDE_CONFIG_DIR: path.join(dir, 'current') }), /does not exist/)
  assert.throws(() => claudeBDir({ CO_AGENT_CLAUDE_B_DIR: dir, CLAUDE_CONFIG_DIR: dir }), /must be a different one/)
})

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'co-agent-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const brief = path.join(dir, 'brief.txt')
  const worker = path.join(dir, 'fake.mjs')
  const config = (name = 'codex') => ({ [`CO_AGENT_${name.toUpperCase().replaceAll('-', '_')}_BIN`]: worker })
  const run = (name, source, args = [], env = {}) => {
    writeFileSync(worker, source)
    writeFileSync(brief, env.brief ?? 'Do the task')
    const childEnv = { ...process.env, CO_AGENT_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'a'), ...config(name), ...env, brief: undefined }
    delete childEnv.brief
    if (!Object.hasOwn(env, 'CO_AGENT_WORKER')) delete childEnv.CO_AGENT_WORKER
    const res = spawnSync(process.execPath, [script, 'run', name, '--cwd', dir, '--brief', brief, '--timeout', '1', ...args], { cwd: dir, env: childEnv, encoding: 'utf8', timeout: 7000 })
    return res
  }
  return { dir, brief, worker, run }
}

test('CLI sends codex brief and worker rules on stdin', async (t) => {
  const f = await fixture(t)
  const res = f.run('codex', "let s=''; for await (const c of process.stdin) s+=c; console.log(JSON.stringify(s))")
  assert.equal(res.status, 0, res.stderr)
  const sent = JSON.parse(res.stdout.split('\n')[0])
  assert.match(sent, /Do the task/); assert.match(sent, new RegExp(rules))
})

test('CLI preserves a multiline copilot brief containing quotes, ampersand and percent', async (t) => {
  const f = await fixture(t)
  const brief = 'First line: "quoted"\nNext & this 100% intact'
  const res = f.run('copilot', "console.log(JSON.stringify(process.argv.slice(2)))", [], { brief })
  assert.equal(res.status, 0, res.stderr)
  const argv = JSON.parse(res.stdout.split('\n')[0])
  assert.ok(argv.some((arg) => arg.includes(brief) && arg.includes('Rules for you as a worker')), JSON.stringify(argv))
})

test('CLI passes through nonzero status and stderr; empty reply fails', async (t) => {
  const f = await fixture(t)
  let res = f.run('codex', "console.error('worker failed'); process.exit(7)")
  assert.equal(res.status, 7); assert.match(res.stdout, /worker failed/)
  res = f.run('codex', 'process.exit(0)')
  assert.equal(res.status, 1)
})

test('CLI rejects worker recursion and invalid invocation combinations', async (t) => {
  const f = await fixture(t)
  const src = "console.log('ok')"
  const rejects = [
    f.run('codex', src, [], { CO_AGENT_WORKER: '1' }),
    f.run('bad-worker', src),
    spawnSync(process.execPath, [script, 'run', 'codex', '--cwd', f.dir], { encoding: 'utf8', env: { ...process.env, CO_AGENT_WORKER: '' } }),
    f.run('codex', src, ['--read-only', '--full-access']),
  ]
  assert.ok(rejects[0].status !== 0); assert.match(rejects[0].stderr, /already inside a worker/)
  assert.ok(rejects[1].status !== 0); assert.match(rejects[1].stderr, /unknown worker/)
  assert.ok(rejects[2].status !== 0); assert.match(rejects[2].stderr, /--cwd and --brief are required/)
  assert.ok(rejects[3].status !== 0); assert.match(rejects[3].stderr, /cannot be combined/)
})

test('claude-b extracts JSON result/session and sets its separate config directory', async (t) => {
  const f = await fixture(t)
  const bdir = path.join(f.dir, 'claude-b'); await mkdir(bdir)
  const res = f.run('claude-b', "console.log(JSON.stringify([{type:'system'},{type:'rate_limit_event',rate_limit_info:{unifiedWindows:{five_hour:{utilization:0.42,resetsAt:4e9}}}},{type:'result',result:'Claude reply '+process.env.CLAUDE_CONFIG_DIR,session_id:'sid-123'}]))", [], { CO_AGENT_CLAUDE_B_DIR: bdir })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Claude reply/); assert.match(res.stdout, /session sid-123/)
  const home = path.join(f.dir, 'home')
  assert.equal(JSON.parse(readFileSync(path.join(home, readdirSync(home)[0]), 'utf8')).windows[0].used, 42)
  assert.match(res.stdout, new RegExp(bdir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('claude-b retries a limit whose reset is just past using the returned session id', async (t) => {
  const f = await fixture(t)
  const bdir = path.join(f.dir, 'claude-b'); await mkdir(bdir)
  const marker = path.join(f.dir, 'count')
  const now = new Date(Date.now() - 5 * 60_000)
  const h = now.getHours() % 12 || 12
  const reset = `${h}:${String(now.getMinutes()).padStart(2, '0')}${now.getHours() < 12 ? 'am' : 'pm'}`
  const src = `import { readFileSync, writeFileSync, existsSync } from 'node:fs';\nconst n=existsSync(${JSON.stringify(marker)})?Number(readFileSync(${JSON.stringify(marker)},'utf8')):0; writeFileSync(${JSON.stringify(marker)},String(n+1));\nif(!n) console.log(JSON.stringify({result:${JSON.stringify(`You've hit your session limit · resets ${reset}`)},session_id:'resume-abc'})); else { console.log(JSON.stringify({result:'Recovered reply '+process.argv.slice(2).join(' '),session_id:'resume-abc'})); }\n`
  const res = f.run('claude-b', src, [], { CO_AGENT_CLAUDE_B_DIR: bdir })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Recovered reply/); assert.match(res.stdout, /session resume-abc/)
  assert.match(res.stdout, /--resume resume-abc/)
})

test('codegpt fake prints reply and footer, then exits after stdin closes', async (t) => {
  const f = await fixture(t)
  const marker = path.join(f.dir, 'stdin-closed')
  // The fallback exit bounds this test while the marker verifies the normal completion handshake.
  const fake = `import { writeFileSync } from 'node:fs';\nprocess.stdin.resume(); process.stdin.on('end',()=>{writeFileSync(${JSON.stringify(marker)},'closed'); process.exit(0)});\nconsole.log('A codegpt reply'); console.log('8.2s · ~0 tok/s'); setTimeout(()=>process.exit(0),5000).unref();\n`
  const res = f.run('codegpt', fake)
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /A codegpt reply/)
  assert.equal(readFileSync(marker, 'utf8'), 'closed')
})

test('an antigravity run stopped by a refused permission is a failure', async (t) => {
  const f = await fixture(t)
  const res = f.run('antigravity', "console.log('agy: no output produced — a tool required the \"command\" permission')")
  assert.equal(res.status, 1)
})
