import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { countCodegpt, limits, panelData, report, routes, saveClaudeLimits, verdict } from '../scripts/limits.mjs'

const row = (worker, state, used) => ({ worker, state, used, windows: [] })
const TEAM = [row('claude-a', 'ok', 10), row('claude-b', 'ok', 5), row('codex', 'ok', 60), row('copilot', 'ok', 20), row('antigravity', 'ok', 30), row('codegpt', 'ok', 0), row('local', 'ok', 0)]
const change = (worker, state, used) => TEAM.map((r) => (r.worker === worker ? row(worker, state, used) : r))

test('the fullest window decides; a window past its reset is empty', () => {
  const now = Date.parse('2026-12-29T12:00:00Z'), later = '2026-12-29T13:00:00Z', before = '2026-12-29T11:00:00Z'
  assert.equal(verdict([{ used: 10, resets: later }, { used: 74.9, resets: later }], now).state, 'ok')
  assert.equal(verdict([{ used: 10, resets: later }, { used: 75, resets: later }], now).state, 'low')
  assert.equal(verdict([{ used: 100, resets: later }], now).state, 'out')
  assert.equal(verdict([{ used: 100, resets: before }], now).state, 'ok')
  assert.equal(verdict([], now).state, 'unknown')
})

test('routes: most left first, low last, out and missing dropped', () => {
  assert.deepEqual(routes(TEAM).mid, ['copilot', 'codex'])
  assert.deepEqual(routes(change('copilot', 'low', 80)).mid, ['codex', 'copilot'])
  assert.deepEqual(routes(change('copilot', 'out', 100)).mid, ['codex'])
  assert.deepEqual(routes(change('claude-b', 'missing', null)).long, [])
  assert.deepEqual(routes(change('codex', 'unknown', null)).mid, ['copilot', 'codex'])
})

test('saving mode only when Claude A is low or out', () => {
  assert.match(report(TEAM), /NORMAL MODE/)
  assert.match(report(change('claude-a', 'low', 80)), /SAVING MODE.*80%.*claude-b/)
  assert.match(report(change('claude-a', 'out', 100)), /SAVING MODE/)
  assert.match(report(change('claude-a', 'unknown', null)), /not known yet/)
})

test('reads saved Claude limits, Codex sessions and counted CodeGPT uses; Claude A and B stay apart', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-agent-limits-')), old = { ...process.env }
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k]; Object.assign(process.env, old); fs.rmSync(dir, { recursive: true, force: true }) })
  const a = path.join(dir, 'a'), b = path.join(dir, 'b'), day = path.join(dir, 'codex', 'sessions', '2026', '12', '29')
  Object.assign(process.env, { CO_AGENT_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: a, CODEX_HOME: path.join(dir, 'codex'), OLLAMA_URL: 'http://127.0.0.1:1' })
  delete process.env.CO_AGENT_CODEGPT_DAILY
  const resetsAt = Date.now() / 1000 + 3600
  saveClaudeLimits(a, { unifiedWindows: { five_hour: { utilization: 0.8, resetsAt }, seven_day: { utilization: 0.1, resetsAt } } })
  saveClaudeLimits(b, { unifiedWindows: { five_hour: { utilization: 0.03, resetsAt } } })
  saveClaudeLimits(b, undefined) // a reply without limits keeps the last ones
  fs.mkdirSync(day, { recursive: true })
  const line = (timestamp, used_percent) => JSON.stringify({ timestamp, payload: { rate_limits: { primary: { used_percent, window_minutes: 300, resets_at: resetsAt }, secondary: null } } })
  fs.writeFileSync(path.join(day, 'rollout-1.jsonl'), `${line('2026-12-29T02:00:00Z', 55)}\n`)
  fs.writeFileSync(path.join(day, 'rollout-2.jsonl'), `cut off "rate_limits"\n${line('2026-12-29T01:00:00Z', 11)}\n`)
  countCodegpt(3); countCodegpt(1)
  const fake = path.join(dir, 'claude.mjs')
  fs.writeFileSync(fake, "const b = process.env.CLAUDE_CONFIG_DIR.endsWith('b'); console.log(JSON.stringify({ subscriptionType: b ? 'pro' : 'max', email: b ? 'b@example.com' : 'a@example.com' }))")
  const rows = await limits({ find: (w) => (['copilot', 'antigravity'].includes(w) ? null : { cmd: process.execPath, pre: [fake], env: {} }), claudeB: () => b })
  const by = Object.fromEntries(rows.map((r) => [r.worker, r]))
  assert.equal(by['claude-a'].used, 80); assert.equal(by['claude-a'].state, 'low')
  assert.equal(by['claude-b'].used, 3)
  assert.deepEqual([by['claude-a'].plan, by['claude-a'].account, by['claude-b'].plan, by['claude-b'].account], ['max', 'a@example.com', 'pro', 'b@example.com'])
  assert.equal(panelData(rows).rows[1].account, 'b@example.com')
  assert.match(report(rows), /pro plan/); assert.doesNotMatch(report(rows), /@example\.com/) // Claude reads this text
  assert.equal(by.codex.used, 55); assert.equal(by.codex.windows[0].name, '5-hour')
  assert.equal(by.codegpt.used, 40); assert.equal(by.copilot.state, 'missing')
})
