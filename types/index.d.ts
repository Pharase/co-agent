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
export type Limits = { saving: boolean; rows: LimitRow[]; readAt: number }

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
