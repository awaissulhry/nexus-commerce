/**
 * What a page does where the server took a number out, because this person may not see money: a dash, never a zero, and never a sum of
 * the part that is left.
 */
export const NEEDS_MONEY = 'You need the permission to see money'
export const NEEDS_MARGINS = 'You need the permission to see margins'
export const NEEDS_ADS = 'You need the permission to change ads'
/** What a sale leaves for ads: with it, the sales can be counted from the profit, so it needs both. */
export const NEEDS_LEAVES = 'You need the permissions to see margins and the sales of the shop'
/** A plan is made and changed with its amounts. (The server keeps them when one is saved without them: lib/auth/keep-hidden.ts.) */
export const CHANGE_NEEDS_MONEY = 'You need the permission to see money to change this: its amounts are hidden from you'

const lacks = (o: unknown, k: string): boolean => !!o && typeof o === 'object' && !(k in o)
/** The bid or the budget that a rule asks for was taken out of its question: a yes to a number nobody can see is no yes. */
export const askHidden = (s: { current?: unknown; proposedAction?: unknown; metrics?: unknown }, bid = false): boolean => lacks((s.proposedAction as { metrics?: unknown } | null | undefined)?.metrics, 'spendCents') || lacks(s.metrics, 'acos') || (bid && lacks(s.current, 'bidCents'))

const GONE = new Set(['–', '—'])
/** "€4.20 → €5.00". Both sides taken out: that it changed is all that is left to say, never "– → –". */
export const fromTo = (from: string, to: string): string => (GONE.has(from) && GONE.has(to) ? 'changed' : `${from} → ${to}`)

/** The sum of all; null when one of them is not there. */
export function whole<T>(xs: readonly T[], of: (x: T) => number | null | undefined): number | null {
  let sum = 0
  for (const x of xs) { const v = of(x); if (v == null) return null; sum += v }
  return sum
}
