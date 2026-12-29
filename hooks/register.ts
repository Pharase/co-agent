import type { Register } from 'claude-code'

import { saveAndNudge } from './limits'
import { panel } from './panel'

export const register: Register = (on, options) => {
  saveAndNudge(on, options)
  panel(on, options)
}
