/**
 * "Is it printed?": the first print of an order that STANDS (none took it back). Every read asks it with this, never `kind: 'FIRST'` alone.
 * In a file of its own that imports nothing: files that build a rule from it while they load (production/now/facts.ts) must not wait for the
 * whole store, or the background program does not start.
 */
export const STANDING_PRINT = Object.freeze({ kind: 'FIRST' as const, takenBackBy: { is: null } })
