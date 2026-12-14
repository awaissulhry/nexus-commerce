/**
 * The rules of `CountMeter` (Outbound visual pass D4) — pure, tested in Node. "3 of 5" as cells (one per unit), dots
 * (tries) or a ring (an arc of the share). A count below 0 or not finite counts as 0; counts are whole.
 * Over max ("6 of 5") is said in words and draws one cell per unit counted; the ARIA value stays inside 0..max.
 */

export type CountItemState = 'done' | 'wrong' | 'todo'

export interface CountItem {
  state: CountItemState
  /** The unit's words (its title): "GALE-JKT-BLK-L". */
  label?: string
}

export interface CountMeterView {
  value: number
  max: number
  /** For `aria-valuenow`: the value clamped to 0..max. */
  now: number
  over: boolean
  /** value − max when over, else 0. */
  overBy: number
  /** Units marked wrong (a wrong SKU scanned). */
  wrong: number
  /** One cell per unit: the host's items, else done × value then todo up to max. */
  cells: CountItem[]
  /** One dot per try: done × value, todo up to max. */
  dots: CountItemState[]
  /** The ring's arc, 0..100 of its path (one decimal). 0 = no arc drawn. */
  arc: number
}

const whole = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

export function countMeterView(value: number | null | undefined, max: number | null | undefined, items?: readonly CountItem[]): CountMeterView {
  const v = whole(value)
  const m = whole(max)
  const over = v > m
  const cells = items && items.length > 0
    ? items.map((it) => ({ ...it }))
    : Array.from({ length: Math.max(v, m) }, (_, i): CountItem => ({ state: i < v ? 'done' : 'todo' }))
  return {
    value: v,
    max: m,
    now: Math.min(v, m),
    over,
    overBy: over ? v - m : 0,
    wrong: cells.filter((c) => c.state === 'wrong').length,
    cells,
    dots: Array.from({ length: m }, (_, i) => (i < v ? 'done' : 'todo')),
    arc: m > 0 ? Math.round(Math.min(1, v / m) * 1000) / 10 : 0,
  }
}
