/**
 * What a page does where the server took a number out, because this person may not see money: a dash, never a zero, and never a sum of
 * the part that is left.
 */
export const NEEDS_MONEY = 'You need the permission to see money'
export const NEEDS_MARGINS = 'You need the permission to see margins'

/** The sum of all; null when one of them is not there. */
export function whole<T>(xs: readonly T[], of: (x: T) => number | null | undefined): number | null {
  let sum = 0
  for (const x of xs) { const v = of(x); if (v == null) return null; sum += v }
  return sum
}
