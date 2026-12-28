/**
 * What a person typed into a box with − and +. The box keeps exactly those digits: nothing is lifted to the least, cut to the
 * most or put back by itself. A text that cannot be sent has its reason in words, and the page holds no number of it: its button
 * is held with that reason (`boxes.tsx`).
 *
 * Before, 12 typed for a rate with a least of 2 was sent as 22 (the 1 became a 2 at once), and an empty box sent the last digit.
 */
export interface Bounds { min?: number; max?: number; step?: number; /** How many digits after the point; as many as the step has, when it is not said. */ decimals?: number; /** "%" stands behind the number, a sign of money before it. */ unit?: string }
export interface Typed { /** The number that stands there; null: it is none. */ n: number | null; /** Why it cannot be sent; null: it can. */ why: string | null }

const shown = (n: number, unit = '') => (unit === '%' ? `${n}%` : `${n < 0 ? '-' : ''}${unit}${Math.abs(n)}`)
/** How many digits after the point: a step of 5 has none, of 0.5 one, of 0.01 two. */
export const places = (step: number) => (String(step).split('.')[1] ?? '').length
const PLACES = ['Only whole numbers', 'One digit after the point at most', 'Two digits after the point at most']

export function typedNumber(text: string, { min, max, step = 1, decimals = places(step), unit }: Bounds): Typed {
  const t = text.trim().replace(',', '.')
  if (t === '' || t === '-') return { n: null, why: 'Type a number' }
  if (!/^-?\d+(\.\d*)?$/.test(t)) return { n: null, why: 'Only a number' }
  const n = Number(t), more = (t.split('.')[1] ?? '').replace(/0+$/, '').length
  if (more > decimals) return { n, why: PLACES[decimals] ?? 'Too many digits after the point' }
  if (min !== undefined && n < min) return { n, why: `At least ${shown(min, unit)}` }
  if (max !== undefined && n > max) return { n, why: `At most ${shown(max, unit)}` }
  return { n, why: null }
}
