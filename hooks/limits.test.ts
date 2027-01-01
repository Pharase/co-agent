import { expect, test } from 'claude-code/testing'

const usage = (percentUsed: number) => ({
  startedAt: 0,
  context: { window: 200000 },
  rateLimits: [{ kind: 'five_hour', percentUsed, resetsAt: '2026-12-29T10:00:00.000Z' }],
})

for (const [percent, isLow] of [[74, false], [75, true]] as const) {
  test(`at ${percent}% the prompt ${isLow ? 'gets' : 'does not get'} the saving note`, async ($, on) => {
    let context: readonly string[] | undefined
    on('env.get', () => ({ value: undefined }))
    on('session.usage', () => ({ value: usage(percent) }))
    on('prompt.submit', (_, e) => {
      context = e.context
      return { text: e.text }
    })
    await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
    expect((context ?? []).join().includes('saving mode')).toBe(isLow)
  })
}

test('a worker session never gets the note', async ($, on) => {
  let context: readonly string[] | undefined
  on('env.get', (_, e) => ({ value: e.name === 'CO_AGENT_WORKER' ? '1' : undefined }))
  on('session.usage', () => ({ value: usage(99) }))
  on('prompt.submit', (_, e) => {
    context = e.context
    return { text: e.text }
  })
  await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
  expect(context).toBe(undefined)
})

for (const [name, options, usedByB, hasNote] of [
  ['A 9 points ahead gets the balance note', {}, 1, true],
  ['A 5 points ahead gets no note', {}, 5, false],
  ['a wider gap gives no note', { balance_gap: 10 }, 1, false],
  ['balance switched off gives no note', { balance_gap: 0 }, 1, false],
  ['Claude B switched off gives no note', { use_claude_b: false }, 1, false],
  ['all agents switched off gives no note', { use_all: false }, 1, false],
] as const) {
  test(name, { options }, async ($, on) => {
    let context: readonly string[] | undefined
    on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? '/home/test' : undefined }))
    on('session.usage', () => ({ value: usage(10) }))
    on('fs.read', () => ({ value: JSON.stringify({ windows: [{ name: 'five_hour', used: usedByB, resets: null }] }) }))
    on('clock.now', () => ({ value: Date.parse('2026-12-29T09:00:00Z') }))
    on('prompt.submit', (_, e) => {
      context = e.context
      return { text: e.text }
    })
    await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
    expect((context ?? []).join().includes('balance mode')).toBe(hasNote)
  })
}

for (const file of ['missing', 'broken'] as const) {
  test(`a ${file} Claude B limits file adds no balance note`, async ($, on) => {
    let context: readonly string[] | undefined
    on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? '/home/test' : undefined }))
    on('session.usage', () => ({ value: usage(10) }))
    on('fs.read', () => file === 'missing' ? { deny: 'missing' } : { value: '{' })
    on('prompt.submit', (_, e) => {
      context = e.context
      return { text: e.text }
    })
    await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
    expect((context ?? []).length).toBe(0)
  })
}

test('the saving note wins at 75%', async ($, on) => {
  let context: readonly string[] | undefined
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? '/home/test' : undefined }))
  on('session.usage', () => ({ value: usage(75) }))
  on('fs.read', () => ({ value: JSON.stringify({ windows: [{ name: 'five_hour', used: 1, resets: null }] }) }))
  on('prompt.submit', (_, e) => {
    context = e.context
    return { text: e.text }
  })
  await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
  expect((context ?? []).join().includes('saving mode')).toBe(true)
})
