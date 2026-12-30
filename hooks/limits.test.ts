import { expect, test } from 'claude-code/testing'

declare const setTimeout: (run: () => void, ms: number) => void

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

for (const [name, surfaces, isHidden, checks] of [
  ['a shown band', ['terminal'], false, 1],
  ['a hidden band', ['terminal'], true, 0],
  ['no window, such as claude -p', [], false, 0],
] as const) {
  test(`the start checks the limits ${checks} times with ${name}`, async ($, on) => {
    let ran = 0
    on('session.surfaces', () => ({ value: surfaces }))
    on('ui.panes', () => ({ value: [] }))
    on('store.get', () => ({ value: isHidden }))
    on('command.register', () => ({ value: { command: 'co-agent-limits' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', () => {
      ran += 1
      return { value: { exitCode: 0, stdout: '{"saving":false,"rows":[]}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
    // The check runs beside the start: let it finish.
    await new Promise<void>(done => setTimeout(done, 50))
    expect(ran).toBe(checks)
  })
}
