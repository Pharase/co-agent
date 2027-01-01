import { expect, test } from 'claude-code/testing'

declare const setTimeout: (run: () => void, ms: number) => void

/** Waits for work that runs beside the call, up to 3 seconds. */
async function until(isDone: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 150 && !(await isDone()); i += 1) {
    await new Promise<void>(done => setTimeout(done, 20))
  }
}

const PANE = {
  plugin: 'co-agent',
  component: 'Pane',
  requestId: 'co-agent-limits',
  props: { title: 'Co-Agent limits', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const row = { state: 'ok', plan: null, account: null, note: null, savedAt: null, windows: [] }
const FOUND = {
  saving: true,
  gap: 5,
  balance: null,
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
    for (const text of [/^Claude accounts$/, /^Other agents$/, /^Not in use$/]) {
      expect(`${text} ${(await ui.find({ type: 'Text', text })) !== undefined}`).toBe(`${text} true`)
    }
    await ui.unmount()
  })
}

for (const [choice, expected] of [['10', 'balance=10'], ['Off', 'balance=off'], ['7', 'balance=7'], ['', '']] as const) {
  test(`Change balance accepts ${choice}`, async ($, on) => {
    const ran: string[] = []
    const data = { ...FOUND, saving: false, balance: { ahead: 'claude-a', name: 'five_hour', a: 10, b: 1 } }
    on('clock.now', () => ({ value: 0 }))
    on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => ({ result: { questions: e.questions, answers: { [e.questions[0]!.question]: choice } } }))
    on('process.run', (_, e) => {
      ran.push(e.argv.slice(2).join(' '))
      return answer(data)
    })
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /^Claude A is ahead/ })) !== undefined).toBe(true)
    await ui.press({ key: 'balance' })
    expect(ran.filter(args => args.startsWith('config')).join()).toBe(expected && `config ${expected}`)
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

const BAND = {
  plugin: 'co-agent',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`the band shows each agent's highest use on ${surface}, and no account`, async ($, on) => {
    const rows = [
      { ...FOUND.rows[0], windows: [{ name: 'five_hour', used: 12, resets: null }, { name: 'seven_day', used: 81.6, resets: null }] },
      { ...row, worker: 'codex', state: 'off', windows: [{ name: '30-day', used: 64, resets: null }] },
      ...FOUND.rows.slice(1),
    ]
    on('clock.now', () => ({ value: 0 }))
    on('process.run', () => answer({ saving: false, gap: 5, balance: { ahead: 'claude-a', name: 'five_hour', a: 81.6, b: 12 }, rows }))
    const pane = await $.ui.mount({ ...PANE, surface })
    await pane.press({ key: 'refresh' })
    await pane.unmount()
    const band = await $.ui.mount({ ...BAND, surface })
    for (const text of [/Balancing/, /Claude A 81% ⚠/, /Claude B \?/, /Antigravity 13%$/]) {
      expect(`${text} ${(await band.find({ type: 'Text', text })) !== undefined}`).toBe(`${text} true`)
    }

    for (const text of [/Codex/, /Copilot/, /Local/, /@example/]) {
      expect(`${text} ${(await band.find({ type: 'Text', text })) !== undefined}`).toBe(`${text} false`)
    }

    await band.unmount()
  })
}

test('--band off hides the band and remembers it, --band on brings it back', async ($, on) => {
  const stored: unknown[] = []
  on('clock.now', () => ({ value: 0 }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('ui.panes', () => ({ value: [] }))
  on('store.set', (_, e) => {
    stored.push(e.value)
    return { value: undefined }
  })
  on('process.run', () => answer(FOUND))
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'refresh' })
  await pane.unmount()
  for (const [choice, isShown] of [['off', false], ['on', true]] as const) {
    await $.command.run({ command: 'co-agent-limits', args: `--band ${choice}`, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } })
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' }).catch(() => undefined)
    expect((await band?.find({ key: 'band-details' })) !== undefined).toBe(isShown)
    await band?.unmount()
  }

  expect(stored.join()).toBe('true,false')
})

test('--config updates the band at once', async ($, on) => {
  let state = 'ok'
  on('clock.now', () => ({ value: 0 }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('ui.panes', () => ({ value: [] }))
  on('process.run', (_, e) => {
    if (e.argv.includes('config')) {
      state = 'off'
      return answer('codex off')
    }

    return answer({ saving: false, rows: [{ ...row, worker: 'codex', state, windows: [{ name: '30-day', used: 64, resets: null }] }] })
  })
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'refresh' })
  await pane.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /Codex 64%/ })) !== undefined).toBe(true)
  await $.command.run({ command: 'co-agent-limits', args: '--config codex=off', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } })
  await until(async () => (await band.find({ type: 'Text', text: /Codex/ })) === undefined)
  expect(await band.find({ type: 'Text', text: /Codex/ })).toBe(undefined)
  await band.unmount()
})

test('a change during a check is read again after it, never at the same time', async ($, on) => {
  let release = () => {}
  const held = new Promise<void>(done => {
    release = done
  })
  let checks = 0
  let running = 0
  let most = 0
  on('clock.now', () => ({ value: 0 }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('ui.panes', () => ({ value: [] }))
  on('process.run', async (_, e) => {
    if (e.argv.includes('config')) {
      return answer('codex off')
    }

    checks += 1
    running += 1
    most = Math.max(most, running)
    const state = checks === 1 ? 'ok' : 'off'
    if (checks === 1) {
      await held
    }

    running -= 1
    return answer({ saving: false, rows: [{ ...row, worker: 'codex', state, windows: [{ name: '30-day', used: 64, resets: null }] }] })
  })
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const first = pane.press({ key: 'refresh' })
  await until(() => checks === 1)
  await $.command.run({ command: 'co-agent-limits', args: '--config codex=off', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } })
  // Time for a second check to start, if anything lets it.
  await new Promise<void>(done => setTimeout(done, 100))
  release()
  await first
  await until(async () => (await pane.find({ type: 'Text', text: /switched off/ })) !== undefined)
  expect((await pane.find({ type: 'Text', text: /switched off/ })) !== undefined).toBe(true)
  expect(`${checks} ${most}`).toBe('2 1')
  await pane.unmount()
})

test('the band says when a later check fails', async ($, on) => {
  let isBroken = false
  on('clock.now', () => ({ value: 0 }))
  on('process.run', () => (isBroken ? { value: { ...answer('').value, exitCode: 2, stderr: 'boom' } } : answer(FOUND)))
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'refresh' })
  await pane.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /Saving/ })) !== undefined).toBe(true)
  expect(await band.find({ type: 'Text', text: /Check failed/ })).toBe(undefined)
  isBroken = true
  await band.press({ key: 'band-refresh' })
  expect((await band.find({ type: 'Text', text: /Check failed/ })) !== undefined).toBe(true)
  await band.unmount()
})

for (const [name, surfaces, isHidden, checks] of [
  ['a shown band', ['terminal'], false, 1],
  ['a hidden band', ['terminal'], true, 0],
  ['no window, such as claude -p', [], false, 0],
] as const) {
  test(`the start checks the limits ${checks} times with ${name}`, async ($, on) => {
    let ran = 0
    on('session.surfaces', () => ({ value: surfaces }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('ui.panes', () => ({ value: [] }))
    on('store.get', () => ({ value: isHidden }))
    on('command.register', () => ({ value: { command: 'co-agent-limits' } }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', () => {
      ran += 1
      return answer(FOUND)
    })
    await $.session.start({ cwd: '/repo', surface: null, isInteractive: true })
    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    if (checks > 0) {
      await until(async () => (await pane.find({ type: 'Text', text: /^Checked/ })) !== undefined)
    }

    expect(ran).toBe(checks)
    await pane.unmount()
  })
}
