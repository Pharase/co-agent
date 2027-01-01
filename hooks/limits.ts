import type { EngineInterface, PluginOptions, Register, SessionRateLimit } from 'claude-code'

import { refreshIfShown } from './panel'
import { balance, GAP, LOW, limitsFile } from '../scripts/shared.mjs'

async function account($: EngineInterface) {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  const folder = (await $.env.get('CO_AGENT_HOME')) ?? `${home}/.co-agent`
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
  return { home, folder, config }
}

const windows = (rateLimits: readonly SessionRateLimit[]) => rateLimits.map(w => ({ name: w.kind, used: w.percentUsed, resets: w.resetsAt ?? null }))

/** The note for a Claude A that is too far ahead of Claude B, else undefined. */
async function balanceNote($: EngineInterface, options: PluginOptions, rateLimits: readonly SessionRateLimit[]) {
  const { home, folder, config } = await account($)
  const other = limitsFile((await $.env.get('CO_AGENT_CLAUDE_B_DIR')) ?? `${home}/.claude-b`)
  if (options.use_all === false || options.use_claude_b === false || other === limitsFile(config)) {
    return undefined
  }

  const gap = typeof options.balance_gap === 'number' ? options.balance_gap : GAP
  const saved = JSON.parse(await $.fs.read(`${folder}/${other}`))
  const lead = balance(windows(rateLimits), saved.windows, gap, await $.clock.now())

  return lead?.ahead === 'claude-a'
    ? `co-agent: this Claude account has used ${lead.a}% of its ${lead.name} limit and Claude B ${lead.b}%. They should stay within ${gap} points. If this request holds work that Claude B can do alone, use the co-agent:team skill in balance mode: give it to claude-b, and keep planning, security decisions, review and what needs this conversation.`
    : undefined
}

export const saveAndNudge: Register = (on, options) => {
  // The runner is a separate process and cannot ask Claude Code for the limits, so they go to a file.
  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length > 0) {
      const { folder, config } = await account($)
      await $.fs.write(`${folder}/${limitsFile(config)}`, JSON.stringify({ savedAt: await $.clock.now(), windows: windows(e.rateLimits) }))
    }

    await refreshIfShown($)

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta || (await $.env.get('CO_AGENT_WORKER'))) {
      return next(e)
    }

    const { rateLimits } = await $.session.usage()
    const low = rateLimits.filter(w => w.percentUsed >= LOW)

    if (low.length === 0) {
      // Claude B may never have run, so its file can be missing.
      const balancing = await balanceNote($, options, rateLimits).catch(() => undefined)

      return next(balancing ? { ...e, context: [...(e.context ?? []), balancing] } : e)
    }

    const used = low.map(w => `${w.percentUsed}% of its ${w.kind} limit`).join(' and ')
    const note = `co-agent: this Claude account has used ${used}. If this request holds work that can be delegated, use the co-agent:team skill in saving mode: hand out every part a worker can do, and keep only planning, security decisions and review.`

    return next({ ...e, context: [...(e.context ?? []), note] })
  })
}
