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
const COLORS = { ok: 'success', low: 'warning', out: 'error', unknown: 'inactive', missing: 'inactive', off: 'inactive' } as const

const limits = atom({ plugin: 'co-agent', key: 'limits' } as const, null, { shape: 'limits-1' })
const isReading = atom({ plugin: 'co-agent', key: 'isReading' } as const, false)
const problem = atom({ plugin: 'co-agent', key: 'problem' } as const, '')

async function refresh($: EngineInterface) {
  if (await read($, isReading)) {
    return
  }

  await update($, isReading, () => true)
  try {
    const ran = await $.process.run(['node', `${$.plugin.root}/scripts/co-agent.mjs`, 'limits', '--json'])
    if (ran.exitCode !== 0) {
      throw new Error(ran.stderr.trim().slice(0, 200) || 'the check failed')
    }

    const found: Omit<Limits, 'readAt'> = JSON.parse(ran.stdout)
    const readAt = await $.clock.now()
    await update($, limits, () => ({ ...found, readAt }))
    await update($, problem, () => '')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await update($, problem, () => `Could not read the limits: ${message}`)
  } finally {
    await update($, isReading, () => false)
  }
}

/** The same setting as the install screen and /config: the runner refuses a worker that is off. */
async function setUse($: EngineInterface, worker: string, isOn: boolean) {
  const done = await $.config.set({ key: `${$.plugin.name}.use_${worker.replace('-', '_')}`, value: isOn })
  if (done.deny !== undefined) {
    await update($, problem, () => `Could not change ${NAMES[worker] ?? worker}: ${done.deny}`)
    return
  }

  await refresh($)
}

async function uninstall($: EngineInterface) {
  const answer = await $.ui
    .ask('Uninstall Co-Agent? This removes the plugin, its settings and the saved limits. Your agents, their logins and the Claude B folder stay.', ['Uninstall', 'Keep it'])
    .catch(() => 'Keep it')
  if (answer !== 'Uninstall') {
    return
  }

  const ran = await $.process.run(['node', `${$.plugin.root}/scripts/co-agent.mjs`, 'uninstall', '--yes'], { timeoutMs: 180_000 })
  const isDone = ran.exitCode === 0
  const message = isDone ? ran.stdout.trim() : `Could not uninstall: ${ran.stderr.trim().slice(0, 300)}`
  $.ui.log(message)
  await update($, problem, () => message)
}

/** Called after a reply. No timer, so an idle session does nothing. */
export async function refreshIfOpen($: EngineInterface) {
  const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
  const last = await read($, limits)
  if (isOpen && (!last || (await $.clock.now()) - last.readAt > STALE)) {
    void refresh($)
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
    await $.command.register({ name: PANE, description: 'Show what each co-agent worker has left, and its subscription' })
    // A reload or restart can end a check half way.
    await update($, isReading, () => false)
    // Changing a choice reloads this module, which can end the refresh that followed it.
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      void refresh($)
    }

    return next(e)
  })

  on('command.run', { command: PANE }, async $ => {
    const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE })
    void refresh($)

    return { text: isPlaced ? 'Limits panel opened.' : 'This window cannot show panels. Ask Claude to "show the co-agent limits" instead.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const data = await read($, limits)
    const isBusy = await read($, isReading)
    const error = await read($, problem)
    const isTerminal = e.surface === 'terminal'

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text dimColor>{isBusy ? 'Checking...' : data ? `Checked ${when(data.readAt)}` : 'Not checked yet'}</Text>
          <Button key="refresh" label="Refresh" onPress={() => refresh($)} />
        </Box>
        {error !== '' && <Text color="error">{error}</Text>}
        {data?.saving && <Text color="warning">Saving mode: Claude A is running low, so more work goes to the others.</Text>}
        {data?.rows.map(row => (
          <Box key={row.worker} flexDirection="column">
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text bold>{NAMES[row.worker] ?? row.worker}</Text>
              {row.worker !== 'claude-a' && (
                <Button
                  key={`use-${row.worker}`}
                  label={row.state === 'off' ? 'Turn on' : 'Turn off'}
                  onPress={() => setUse($, row.worker, row.state === 'off')}
                />
              )}
            </Box>
            <Text dimColor>{plan(row)}</Text>
            {row.account && <Text dimColor wrap="truncate-end">{row.account}</Text>}
            {row.worker !== 'local' &&
              row.windows.map(w => (
                <Box key={w.name} flexDirection="column">
                  <Box width="100%" height={isTerminal ? 1 : 0.3} backgroundColor={isTerminal ? 'userMessageBackground' : 'promptBorder'}>
                    <Box width={`${Math.min(100, Math.round(w.used))}%`} height={isTerminal ? 1 : 0.3} backgroundColor={COLORS[row.state]} />
                  </Box>
                  <Text>
                    {w.name.replace('_', ' ')}: {w.used}% used{w.resets ? `, resets ${when(w.resets)}` : ''}
                  </Text>
                </Box>
              ))}
            {row.worker === 'local' && row.windows.map(w => <Text>{w.name}, no limit</Text>)}
            {row.windows.length === 0 && row.state === 'unknown' && <Text>Limit unknown</Text>}
            {row.note && row.state !== 'off' && (row.worker !== 'local' || row.state === 'missing') && <Text dimColor>{row.note}</Text>}
            {row.worker === 'claude-b' && row.savedAt && <Text dimColor>as of {when(row.savedAt)}</Text>}
          </Box>
        ))}
        <Button key="uninstall" label="Uninstall plugin" onPress={() => uninstall($)} />
      </Box>
    )
  })
}
