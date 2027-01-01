import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { LimitRow, Limits } from '../types'

const PANE = 'co-agent-limits'
const TITLE = 'Co-Agent limits'
const STALE = 5 * 60_000
const NAMES: Record<string, string> = {
  'claude-a': 'Claude A',
  'claude-b': 'Claude B',
  codex: 'Codex',
  copilot: 'Copilot',
  antigravity: 'Antigravity',
  codegpt: 'CodeGPT',
  local: 'Local agent',
}
const USAGE = 'Turn agents on or off, for example:\n/co-agent-limits --config all=off\n/co-agent-limits --config codex=on copilot=off\nSet how many points Claude A and Claude B may be apart:\n/co-agent-limits --config balance=5\nHide or show the band above the prompt:\n/co-agent-limits --band off'
const COLORS = { ok: 'success', low: 'warning', out: 'error', unknown: 'inactive', missing: 'inactive', off: 'inactive' } as const

const limits = atom({ plugin: 'co-agent', key: 'limits' } as const, null, { shape: 'limits-2' })
const isReading = atom({ plugin: 'co-agent', key: 'isReading' } as const, false)
const problem = atom({ plugin: 'co-agent', key: 'problem' } as const, '')
const isBandHidden = atom({ plugin: 'co-agent', key: 'isBandHidden' } as const, false)

// Set without a wait in between, so two checks never run at once.
let isRunning = false
let isAskedAgain = false

/** `isChanged`: a check that is already running began before the change, so another follows it. */
async function refresh($: EngineInterface, isChanged = false) {
  if (isRunning) {
    isAskedAgain ||= isChanged
    return
  }

  isRunning = true
  try {
    await update($, isReading, () => true)
    do {
      isAskedAgain = false
      await check($)
    } while (isAskedAgain)
  } finally {
    isRunning = false
    await update($, isReading, () => false)
  }
}

async function check($: EngineInterface) {
  try {
    const found: Omit<Limits, 'readAt'> = JSON.parse(await script($, ['limits', '--json']))
    const readAt = await $.clock.now()
    await update($, limits, () => ({ ...found, readAt }))
    await update($, problem, () => '')
  } catch (error) {
    await update($, problem, () => `Could not read the limits: ${reason(error)}`)
  }
}

/** Runs the plugin's own script; its error text becomes the error here. */
async function script($: EngineInterface, args: string[]) {
  const ran = await $.process.run(['node', `${$.plugin.root}/scripts/co-agent.mjs`, ...args], { timeoutMs: 180_000 })
  if (ran.exitCode !== 0) {
    throw new Error(ran.stderr.trim().replace(/^co-agent: /, '').slice(0, 400) || 'the co-agent script failed')
  }

  return ran.stdout.trim()
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function change($: EngineInterface, choice: string) {
  try {
    await script($, ['config', choice])
  } catch (error) {
    await update($, problem, () => `Could not change that: ${reason(error)}`)
    return
  }

  await refresh($, true)
}

async function uninstall($: EngineInterface) {
  const answer = await $.ui
    .ask('Uninstall Co-Agent? This removes the plugin, its settings and the saved limits. Your agents, their logins and the Claude B folder stay.', ['Uninstall', 'Keep it'])
    .catch(() => 'Keep it')
  if (answer !== 'Uninstall') {
    return
  }

  const message = await script($, ['uninstall', '--yes']).catch(error => `Could not uninstall: ${reason(error)}`)
  $.ui.log(message)
  await update($, problem, () => message)
}

async function open($: EngineInterface) {
  const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE })
  void refresh($)

  return isPlaced
}

/** Called at the start, after a reply and after a change. No timer, so an idle session does nothing. */
export async function refreshIfShown($: EngineInterface, isChanged = false) {
  // A worker or a `claude -p` run draws nowhere, so it never pays for a check.
  if ((await $.session.surfaces()).length === 0) {
    return
  }

  const isOpen = !(await read($, isBandHidden)) || (await $.ui.panes()).some(pane => pane.id === PANE)
  const last = await read($, limits)
  if (isOpen && (isChanged || !last || (await $.clock.now()) - last.readAt > STALE)) {
    void refresh($, isChanged)
  }
}

const when = (at: string | number) =>
  new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const plan = (row: LimitRow) => {
  if (row.state === 'off') {
    return 'switched off'
  }

  if (row.state === 'missing') {
    return 'not available'
  }

  if (row.worker === 'local') {
    return 'on this computer'
  }

  return row.plan ? `${row.plan} plan` : 'plan not reported'
}

export const panel: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: PANE, description: 'Show what each co-agent worker has left, or switch agents on and off', argumentHint: '--config all=on|off | --config balance=5 | --band on|off' })
    // A reload or restart can end a check half way.
    await update($, isReading, () => false)
    const isHidden = (await $.store.get('isBandHidden')) === true
    await update($, isBandHidden, () => isHidden)
    // Changing a choice reloads this module, which can end the refresh that followed it.
    await refreshIfShown($, true)

    return next(e)
  })

  on('command.run', { command: PANE }, async ($, e) => {
    const [, band] = /^\s*--band\s+(on|off)\s*$/.exec(e.args) ?? []
    if (band) {
      await $.store.set('isBandHidden', band === 'off')
      await update($, isBandHidden, () => band === 'off')
      await refreshIfShown($, band === 'on')

      return { text: band === 'off' ? 'The band is hidden. /co-agent-limits --band on brings it back.' : 'The band is on. It appears above the prompt once the limits are read.' }
    }

    const [, isConfig, rest = ''] = /^\s*(--config)?\s*(.*?)\s*$/s.exec(e.args) ?? []
    if (isConfig || rest) {
      if (!isConfig) {
        return { text: USAGE }
      }

      const choices = rest.split(/[\s,]+/).filter(Boolean)
      try {
        const list = await script($, ['config', ...choices])
        if (choices.length > 0) {
          await refreshIfShown($, true)
        }

        return { text: choices.length === 0 ? `${list}\n\n${USAGE}` : list }
      } catch (error) {
        return { text: `${reason(error)}\n\n${USAGE}` }
      }
    }

    return { text: (await open($)) ? 'Limits panel opened.' : 'This window cannot show panels. Ask Claude to "show the co-agent limits" instead.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const data = await read($, limits)
    if (e.props.hasSurvey || data === null || (await read($, isBandHidden))) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const isBusy = await read($, isReading)
    const error = await read($, problem)
    const shown = data.rows.filter(row => row.worker !== 'local' && row.state !== 'off' && row.state !== 'missing')

    return (
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={2}>
        <Text color={data.saving || data.balance ? 'warning' : 'success'}>● {data.saving ? 'Saving' : data.balance ? 'Balancing' : 'Normal'}</Text>
        {shown.map(row => (
          <Text key={row.worker} color={row.state === 'ok' ? undefined : COLORS[row.state]}>
            {NAMES[row.worker] ?? row.worker} {row.windows.length > 0 ? `${Math.floor(Math.max(...row.windows.map(w => w.used)))}%` : '?'}{row.state === 'low' || row.state === 'out' ? ' ⚠' : ''}
          </Text>
        ))}
        {error !== '' && <Text color="error">Check failed, see Details</Text>}
        <Button key="band-refresh" plain label={isBusy ? 'Checking...' : 'Refresh'} onPress={() => refresh($)} />
        <Button key="band-details" plain label="Details" onPress={async () => void (await open($))} />
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const data = await read($, limits)
    const isBusy = await read($, isReading)
    const error = await read($, problem)
    const isTerminal = e.surface === 'terminal'
    const active = data?.rows.filter(row => row.state !== 'off' && row.state !== 'missing') ?? []
    const inactive = data?.rows.filter(row => row.state === 'off' || row.state === 'missing') ?? []
    const accounts = active.filter(row => row.worker === 'claude-a' || row.worker === 'claude-b')
    const others = active.filter(row => row.worker !== 'claude-a' && row.worker !== 'claude-b')
    const draw = (row: LimitRow) => (
      <Box key={row.worker} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Box flexDirection="row" gap={1}><Text bold>{NAMES[row.worker] ?? row.worker}</Text><Text dimColor wrap="truncate-end">{plan(row)}</Text></Box>
          {row.worker !== 'claude-a' && <Button key={`use-${row.worker}`} label="Turn off" onPress={() => change($, `${row.worker}=off`)} />}
        </Box>
        {row.account && <Text dimColor wrap="truncate-end">{row.account}</Text>}
        {row.worker !== 'local' && row.windows.map(w => (
          <Box key={w.name} flexDirection="column">
            <Box width="100%" height={isTerminal ? 1 : 0.3} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
              <Box width={`${Math.min(100, Math.round(w.used))}%`} height={isTerminal ? 1 : 0.3} backgroundColor={COLORS[row.state]} />
            </Box>
            <Text>{w.name.replace('_', ' ')}: {w.used}% used{w.resets ? `, resets ${when(w.resets)}` : ''}</Text>
          </Box>
        ))}
        {row.worker === 'local' && row.windows.map(w => <Text>{w.name}, no limit</Text>)}
        {row.windows.length === 0 && row.state === 'unknown' && <Text>Limit unknown</Text>}
        {row.note && row.worker !== 'local' && <Text dimColor>{row.note}</Text>}
        {row.worker === 'claude-b' && row.savedAt && <Text dimColor>as of {when(row.savedAt)}</Text>}
      </Box>
    )
    const inactiveRow = (row: LimitRow) => (
      <Box key={row.worker} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Box flexDirection="row" gap={1}><Text bold>{NAMES[row.worker] ?? row.worker}</Text><Text dimColor wrap="truncate-end">{plan(row)}</Text></Box>
          <Button
            key={`use-${row.worker}`}
            label={row.state === 'off' ? 'Turn on' : 'Turn off'}
            onPress={() => change($, `${row.worker}=${row.state === 'off' ? 'on' : 'off'}`)}
          />
        </Box>
        {row.state === 'missing' && row.note && <Text dimColor>{row.note}</Text>}
      </Box>
    )
    const modeColor = data?.saving || data?.balance ? 'warning' : 'success'

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          {data ? <Text color={modeColor}>● {data.saving ? 'Saving' : data.balance ? 'Balancing' : 'Normal'}</Text> : <Text> </Text>}
          <Button key="refresh" label="Refresh" onPress={() => refresh($)} />
        </Box>
        <Text dimColor>{isBusy ? 'Checking...' : data ? `Checked ${when(data.readAt)}` : 'Not checked yet'}</Text>
        {error !== '' && <Text color="error">{error}</Text>}
        {data?.saving && <Text color="warning">Saving mode: Claude A is running low, so more work goes to the others.</Text>}
        {!data?.saving && data?.balance && <Text>{data.balance.ahead === 'claude-a' ? 'Claude A is ahead, so more work goes to Claude B.' : 'Claude B is ahead, so it gets no new jobs for now.'}</Text>}
        {accounts.length > 0 && <Text bold>Claude accounts</Text>}
        {accounts.map(draw)}
        {data?.rows.some(row => row.worker === 'claude-b' && row.state !== 'off' && row.state !== 'missing') && (
          <Box flexDirection="row" justifyContent="space-between">
            <Text>Balance gap: {data.gap === 0 ? 'off' : `${data.gap} points`}</Text>
            <Button key="balance" label="Change" onPress={async () => {
              const answer = await $.ui.ask('How many points apart may Claude A and Claude B be? Pick one, or type a number from 0 to 100 under Other.', ['3', '5', '10', 'Off']).catch(() => '')
              if (answer !== '') await change($, `balance=${answer.trim().toLowerCase()}`)
            }} />
          </Box>
        )}
        {others.length > 0 && <Text bold>Other agents</Text>}
        {others.map(draw)}
        {inactive.length > 0 && <Text bold>Not in use</Text>}
        {inactive.map(inactiveRow)}
        <Box flexDirection="row" justifyContent="space-between">
          {data && <Button key="use-all" label={data.rows.some(row => row.worker !== 'claude-a' && row.state !== 'off' && row.state !== 'missing') ? 'Turn all off' : 'Turn all on'} onPress={() => change($, `all=${data.rows.every(row => row.worker === 'claude-a' || row.state === 'off' || row.state === 'missing') ? 'on' : 'off'}`)} />}
          <Button key="uninstall" label="Uninstall plugin" onPress={() => uninstall($)} />
        </Box>
      </Box>
    )
  })
}
