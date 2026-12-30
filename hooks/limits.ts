import type { Register } from 'claude-code'

import { refreshIfShown } from './panel'
import { LOW, limitsFile } from '../scripts/shared.mjs'

export const saveAndNudge: Register = on => {
  // The runner is a separate process and cannot ask Claude Code for the limits, so they go to a file.
  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length > 0) {
      const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
      const folder = (await $.env.get('CO_AGENT_HOME')) ?? `${home}/.co-agent`
      const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
      const windows = e.rateLimits.map(w => ({ name: w.kind, used: w.percentUsed, resets: w.resetsAt }))
      await $.fs.write(`${folder}/${limitsFile(config)}`, JSON.stringify({ savedAt: await $.clock.now(), windows }))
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
      return next(e)
    }

    const used = low.map(w => `${w.percentUsed}% of its ${w.kind} limit`).join(' and ')
    const note = `co-agent: this Claude account has used ${used}. If this request holds work that can be delegated, use the co-agent:team skill in saving mode: hand out every part a worker can do, and keep only planning, security decisions and review.`

    return next({ ...e, context: [...(e.context ?? []), note] })
  })
}
