import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'co-agent',
  component: 'Pane',
  requestId: 'co-agent-limits',
  props: { title: 'Co-Agent limits', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const row = { state: 'ok', plan: null, account: null, note: null, savedAt: null, windows: [] }
const FOUND = {
  saving: true,
  rows: [
    { ...row, worker: 'claude-a', state: 'low', plan: 'team', account: 'a@example.com', windows: [{ name: 'five_hour', used: 82, resets: '2026-12-29T18:10:00.000Z' }] },
    { ...row, worker: 'claude-b', state: 'unknown', plan: 'pro', account: 'b@example.com' },
    { ...row, worker: 'antigravity', windows: [{ name: 'weekly', used: 13, resets: null }] },
    { ...row, worker: 'copilot', state: 'missing', note: 'not installed' },
    { ...row, worker: 'local', windows: [{ name: 'tiny:1', used: 0, resets: null }] },
  ],
}

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`Refresh fills the panel on ${surface}`, async ($, on) => {
    on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(FOUND), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('clock.now', () => ({ value: Date.parse('2026-12-29T12:00:00Z') }))
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Not checked yet/ })) !== undefined).toBe(true)
    await ui.press({ key: 'refresh' })
    for (const text of [/Saving mode/, /^team plan$/, /^a@example\.com$/, /five hour: 82% used, resets/, /^pro plan$/, /^b@example\.com$/, /Limit unknown/, /plan not reported/, /not available/, /tiny:1, no limit/]) {
      expect(`${text} ${(await ui.find({ type: 'Text', text })) !== undefined}`).toBe(`${text} true`)
    }
    await ui.unmount()
  })
}

test('a failed check says so', async ($, on) => {
  on('process.run', () => ({ value: { exitCode: 2, stdout: '', stderr: 'boom', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ type: 'Text', text: /Could not read the limits: boom/ })) !== undefined).toBe(true)
  await ui.unmount()
})

const answer = (found: unknown) => ({ value: { exitCode: 0, stdout: typeof found === 'string' ? found : JSON.stringify(found), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

test('Turn off, Turn on and Turn all off go to the script', async ($, on) => {
  const ran: string[] = []
  const rows = [{ ...row, worker: 'claude-a' }, { ...row, worker: 'claude-b' }, { ...row, worker: 'codex', state: 'off' }]
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => {
    ran.push(e.argv.slice(2).join(' '))
    return answer({ saving: false, rows })
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ key: 'use-claude-a' })).toBe(undefined)
  for (const key of ['use-claude-b', 'use-codex', 'use-all']) {
    await ui.press({ key })
  }

  expect(ran.filter(args => args.startsWith('config')).join()).toBe('config claude-b=off,config codex=on,config all=off')
  await ui.unmount()
})

for (const [choice, runs] of [['Keep it', 0], ['Uninstall', 1]] as const) {
  test(`Uninstall plugin, answered "${choice}"`, async ($, on) => {
    const ran: string[] = []
    on('ui.log', () => ({ value: undefined }))
    on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => ({ result: { questions: e.questions, answers: { [e.questions[0]!.question]: choice } } }))
    on('process.run', (_, e) => {
      ran.push(e.argv.slice(2).join(' '))
      return answer('Co-Agent is uninstalled.')
    })
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await ui.press({ key: 'uninstall' })
    expect(ran.join()).toBe(runs ? 'uninstall --yes' : '')
    await ui.unmount()
  })
}
