import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { limits, routes } from '../scripts/limits.mjs'
import { applyChoices, turnedOff, uninstall } from '../scripts/plugin.mjs'

const script = fileURLToPath(new URL('../scripts/co-agent.mjs', import.meta.url))
function setup(t, pluginConfigs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-agent-plugin-')), old = { ...process.env }
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k]; Object.assign(process.env, old); fs.rmSync(dir, { recursive: true, force: true }) })
  delete process.env.CO_AGENT_WORKER
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: dir, CO_AGENT_HOME: path.join(dir, 'home'), OLLAMA_URL: 'http://127.0.0.1:1', CO_AGENT_CODEX_BIN: path.join(dir, 'none') })
  if (pluginConfigs) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ pluginConfigs }))
  return dir
}

test('reads the choices; no settings means everything is on; a broken file is an error', (t) => {
  const dir = setup(t)
  assert.deepEqual([...turnedOff()], [])
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ pluginConfigs: {
    'other@x': { options: { use_copilot: false } }, 'co-agent@inline': { options: { use_local: false } }, 'co-agent@co-agent': { options: { use_codex: false, use_claude_b: false, use_copilot: true } } } }))
  assert.deepEqual([...turnedOff()].sort(), ['claude-b', 'codex'])
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ pluginConfigs: { 'co-agent@co-agent': { options: { use_all: false, use_codex: true } } } }))
  assert.equal(turnedOff().size, 6)
  fs.writeFileSync(path.join(dir, 'settings.json'), '{')
  assert.throws(turnedOff, /cannot read the worker choices/)
})

test('a worker that is off is refused, gets no route, and is not even looked up', async (t) => {
  const dir = setup(t, { 'co-agent@co-agent': { options: { use_codex: false } } }), brief = path.join(dir, 'brief.txt')
  fs.writeFileSync(brief, 'do it')
  const res = spawnSync(process.execPath, [script, 'run', 'codex', '--cwd', dir, '--brief', brief], { encoding: 'utf8' })
  assert.equal(res.status, 2); assert.match(res.stderr, /switched codex off/)
  const looked = []
  const rows = await limits({ find: (w) => (looked.push(w), null), claudeB: () => dir })
  assert.equal(rows.find((r) => r.worker === 'codex').state, 'off')
  assert.ok(!looked.includes('codex')); assert.ok(!Object.values(routes(rows)).flat().includes('codex'))
})

function fakeClaude(dir, installed) {
  const file = path.join(dir, 'claude.mjs'), log = path.join(dir, 'log.txt')
  fs.writeFileSync(file, `import fs from 'node:fs'; const a = process.argv.slice(2); if (a[1] === 'list') console.log(${JSON.stringify(JSON.stringify(installed))}); else fs.appendFileSync(${JSON.stringify(log)}, a.join(' ') + '\\n')`)
  fs.mkdirSync(path.join(dir, 'home'))
  for (const f of ['claude-a.json', 'codegpt-uses.txt', 'mine.md']) fs.writeFileSync(path.join(dir, 'home', f), 'x')
  return { bin: { cmd: process.execPath, pre: [file], env: {} }, ran: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''), left: () => fs.readdirSync(path.join(dir, 'home')) }
}

test('uninstall removes only co-agent and its own data files', async (t) => {
  const c = fakeClaude(setup(t), [{ id: 'other@x', scope: 'user' }, { id: 'co-agent@co-agent', scope: 'user' }])
  assert.match(await uninstall(c.bin), /is uninstalled/)
  assert.equal(c.ran(), 'plugin uninstall co-agent@co-agent --scope user\n')
  assert.deepEqual(c.left(), ['mine.md'])
})

test('uninstall leaves a shared project install alone and says so', async (t) => {
  const c = fakeClaude(setup(t), [{ id: 'co-agent@co-agent', scope: 'project' }])
  assert.match(await uninstall(c.bin), /Nothing was removed[^]*--scope project/)
  assert.equal(c.ran(), ''); assert.equal(c.left().length, 3)
})

test('uninstall needs --yes, and an installed plugin', async (t) => {
  const dir = setup(t)
  assert.match(spawnSync(process.execPath, [script, 'uninstall'], { encoding: 'utf8' }).stderr, /--yes/)
  await assert.rejects(uninstall(fakeClaude(dir, []).bin), /not installed/)
})

test('choices apply left to right; anything unclear is refused', () => {
  const none = new Set(), six = ['codex', 'copilot', 'antigravity', 'codegpt', 'claude-b', 'local']
  assert.deepEqual([...applyChoices(['all=off', 'codex=on', 'claude_b=ON'], none)].sort(), ['claude-b', 'codex'])
  assert.deepEqual([...applyChoices(['all=on'], new Set(six))].sort(), [...six].sort())
  assert.equal(applyChoices(['local=off'], none).size, 5)
  for (const wrong of ['codex', 'gemini=on', 'codex=maybe', 'claude-a=off', '=on']) assert.throws(() => applyChoices([wrong], none), /not understood/, wrong)
})
