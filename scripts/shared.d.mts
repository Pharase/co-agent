import type { Balance, LimitWindow } from '../types'

export const LOW: number
export const GAP: number
export const balance: (a: LimitWindow[], b: LimitWindow[], gap: number, now: number) => Balance | null
export const limitsFile: (configDir: string) => string
