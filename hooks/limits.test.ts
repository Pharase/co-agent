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
