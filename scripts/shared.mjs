// Used by the runner and by the hook, which has no Node: no imports here.

/** From this percentage used, an account counts as running low. */
export const LOW = 75

/** Points that Claude A and Claude B may be apart before the work is balanced, unless the user sets another number. */
export const GAP = 5

/**
 * Which Claude account is ahead by more than `gap` points, on the shared limit where they are furthest apart; else null.
 * Null too when A runs low (saving mode decides then), when B runs low and could not catch up, and when gap is 0 (off).
 */
export function balance(a, b, gap, now) {
  const live = (windows) => windows.map((w) => ({ name: w.name, used: w.resets && Date.parse(w.resets) <= now ? 0 : w.used }))
  const mine = live(a), other = live(b), isLow = (windows) => windows.some((w) => w.used >= LOW)
  if (!(gap > 0) || isLow(mine)) return null
  const pairs = mine.flatMap((w) => other.filter((o) => o.name === w.name).map((o) => ({ name: w.name, a: w.used, b: o.used, apart: Math.round((w.used - o.used) * 10) / 10 })))
  const top = pairs.sort((x, y) => Math.abs(y.apart) - Math.abs(x.apart))[0]
  if (!top || Math.abs(top.apart) <= gap || (top.apart > 0 && isLow(other))) return null
  return { ahead: top.apart > 0 ? "claude-a" : "claude-b", name: top.name, a: top.a, b: top.b }
}

/** File name, in the co-agent folder, for the last known limits of the Claude account in this config folder. */
export const limitsFile = (configDir) => `claude-${configDir.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.json`
