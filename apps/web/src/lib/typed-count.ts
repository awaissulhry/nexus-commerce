/**
 * Pieces a person types in a field: a whole number, 0 or more.
 *
 * A field that throws away what is not a digit turns "12,5" into 125, and `<input type="number">` does the same with a
 * comma (2026-12-24). So the field keeps what was typed, and this says whether it is a number of pieces.
 */

/** The number; `null` for an empty field; `undefined` when it is no whole number of 0 or more. */
export function typedCount(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  const value = /^\d+$/.test(t) ? Number(t) : Number.NaN
  return Number.isSafeInteger(value) ? value : undefined
}

export const NOT_A_COUNT = 'Write a whole number, like 12.'

/**
 * What to say under a text that is no number of pieces; undefined when it is one. "1.200" is 1200 with a point for the
 * thousands: the field does not guess, it says what to type.
 */
export function countProblem(text: string): string | undefined {
  const t = text.trim()
  if (t === '') return 'Type a number. 0 means none.'
  if (typedCount(t) !== undefined) return undefined
  return /^[1-9]\d{0,2}([.,' ]\d{3})+$/.test(t) ? `${t} is not clear. For ${t.replace(/\D/g, '')} type ${t.replace(/\D/g, '')}.` : NOT_A_COUNT
}
