export type LimitWindow = { name: string; used: number; resets: string | null }
export type LimitRow = {
  worker: string
  state: 'ok' | 'low' | 'out' | 'unknown' | 'missing' | 'off'
  plan: string | null
  account: string | null
  note: string | null
  savedAt: number | null
  windows: LimitWindow[]
}
/** `ahead` has used more than the allowed points above the other account, on the limit `name`. */
export type Balance = { ahead: 'claude-a' | 'claude-b'; name: string; a: number; b: number }
export type Limits = { saving: boolean; gap: number; balance: Balance | null; rows: LimitRow[]; readAt: number }

declare module 'claude-code' {
  interface PluginState {
    'co-agent': {
      limits: Shaped<Limits | null>
      isReading: boolean
      problem: string
      isBandHidden: boolean
    }
  }
}
