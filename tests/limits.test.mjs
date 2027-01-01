import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { balanceOf, countCodegpt, limits, panelData, report, routes, saveClaudeLimits, verdict } from '../scripts/limits.mjs'
import { balance } from '../scripts/shared.mjs'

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

test('Claude balance compares matching live windows and leaves equality at the gap alone', () => {
  const now = Date.parse('2026-12-29T12:00:00Z'), window = (name, used, resets = null) => ({ name, used, resets })
  assert.equal(balance([window('five_hour', 10)], [window('five_hour', 5)], 5, now), null)
  assert.deepEqual(balance([window('five_hour', 10.1)], [window('five_hour', 5)], 5, now), { ahead: 'claude-a', name: 'five_hour', a: 10.1, b: 5 })
  assert.equal(balance([window('five_hour', 10.3)], [window('five_hour', 5.3)], 5, now), null)
  assert.deepEqual(balance([window('five_hour', 5)], [window('five_hour', 10.1)], 5, now), { ahead: 'claude-b', name: 'five_hour', a: 5, b: 10.1 })
  assert.equal(balance([window('five_hour', 20)], [window('seven_day', 0)], 5, now), null)
  assert.deepEqual(balance([window('five_hour', 90, '2026-12-29T11:00:00Z')], [window('five_hour', 6)], 5, now), { ahead: 'claude-b', name: 'five_hour', a: 0, b: 6 })
  assert.equal(balance([window('five_hour', 75)], [window('five_hour', 0)], 5, now), null)
  assert.equal(balance([window('five_hour', 20), window('seven_day', 74)], [window('five_hour', 80), window('seven_day', 10)], 5, now), null)
  assert.equal(balance([window('five_hour', 20)], [window('five_hour', 0)], 0, now), null)
  assert.deepEqual(balance([window('five_hour', 10), window('seven_day', 60)], [window('five_hour', 30), window('seven_day', 10)], 5, now), { ahead: 'claude-a', name: 'seven_day', a: 60, b: 10 })
})

test('routes: most left first, low last, out and missing dropped', () => {
  assert.deepEqual(routes(TEAM).mid, ['copilot', 'codex'])
  assert.deepEqual(routes(change('copilot', 'low', 80)).mid, ['codex', 'copilot'])
  assert.deepEqual(routes(change('copilot', 'out', 100)).mid, ['codex'])
  assert.deepEqual(routes(change('claude-b', 'missing', null)).long, [])
  assert.deepEqual(routes(change('codex', 'unknown', null)).mid, ['copilot', 'codex'])
})

test('balance leads routes and report in either direction', () => {
  const rowsWith = (a, b) => TEAM.map((r) => r.worker === 'claude-a' ? { ...r, used: a, windows: [{ name: 'five_hour', used: a }] }
    : r.worker === 'claude-b' ? { ...r, used: b, windows: [{ name: 'five_hour', used: b }] } : r)
  const aRows = rowsWith(20, 10), aLead = balanceOf(aRows, 5, 0), aRoutes = routes(aRows, aLead)
  assert.equal(aLead.ahead, 'claude-a')
  assert.equal(panelData(aRows, 5).gap, 5)
  assert.deepEqual(panelData(aRows, 5).balance, aLead)
  assert.deepEqual(aRoutes.run, ['local', 'claude-b'])
  for (const job of ['low', 'mid', 'long', 'question']) assert.equal(aRoutes[job][0], 'claude-b')
  for (const state of ['out', 'missing', 'off']) assert.ok(!Object.values(routes(change('claude-b', state, 100), aLead)).flat().includes('claude-b'))
  assert.match(report(aRows, 5), /BALANCE MODE: this Claude account has used 20% of its five hour limit and Claude B 10%; they should stay within 5 points/)
  assert.match(report(aRows, 5), /Give claude-b every job it can do alone/)

  const bRows = rowsWith(10, 20), bLead = balanceOf(bRows, 5, 0), bRoutes = routes(bRows, bLead)
  assert.equal(bLead.ahead, 'claude-b')
  assert.ok(Object.values(bRoutes).every((workers) => !workers.includes('claude-b')))
  assert.match(report(bRows, 5), /BALANCE MODE: Claude B has used 20% of its five hour limit and this account 10%; they should stay within 5 points/)
  assert.match(report(bRows, 5), /Give claude-b nothing for now/)
  assert.equal(balanceOf([rowsWith(20, 10)[0]], 5, 0), null)
})

test('saving mode only when Claude A is low or out', () => {
  assert.match(report(TEAM, 5), /NORMAL MODE/)
  assert.match(report(change('claude-a', 'low', 80), 5), /SAVING MODE.*80%.*claude-b/)
  assert.match(report(change('claude-a', 'out', 100), 5), /SAVING MODE/)
  assert.match(report(change('claude-a', 'unknown', null), 5), /not known yet/)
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
  assert.equal(panelData(rows, 5).rows[1].account, 'b@example.com')
  assert.match(report(rows, 5), /pro plan/); assert.doesNotMatch(report(rows, 5), /@example\.com/) // Claude reads this text
  assert.equal(by.codex.used, 55); assert.equal(by.codex.windows[0].name, '5-hour')
  assert.equal(by.codegpt.used, 40); assert.equal(by.copilot.state, 'missing')
})
