// Used by the runner and by the hook, which has no Node: no imports here.

/** From this percentage used, an account counts as running low. */
export const LOW = 75

/** File name, in the co-agent folder, for the last known limits of the Claude account in this config folder. */
export const limitsFile = (configDir) => `claude-${configDir.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.json`
