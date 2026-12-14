/**
 * `RunwayChart`'s words (Outbound visual pass D5). English by default; a host passes the words it translates. Dates come
 * from the host's `formatDay` (or `startDate`).
 */
export interface RunwayLabels {
  /** The now line's tag: "Now · out of stock from day 30" / "Now · 12 left". */
  now: (coverDay: number | null, leftAtEnd: number) => string
  /** The after-send line's tag: "After send · out day 58" / "After send · 40 left". */
  after: (coverDay: number | null, leftAtEnd: number) => string
  /** The send (the area between the lines): "Send 48". */
  send: (units: number) => string
  /** The capped part: "Capped at 30 · IT-MAIN free stock". */
  capped: (units: number, reason: string) => string
  /** Out of stock before the send lands: "Out 3 d before the send lands". */
  outBefore: (days: number) => string
  /** The target rule: "Target 51 d". */
  target: (days: number) => string
  /** Axis words: day 0 and the others. */
  today: string
  day: (n: number) => string
  /** The live line for the cursor day: "Day 20, 29 Dec: 30 left now · 78 after send · in Low-stock fee". */
  cursor: (p: { day: number; date: string | null; now: number; after: number | null; zone: string | null }) => string
  /** The table twin's caption columns. */
  colDay: string
  colNow: string
  colAfter: string
  /** No sales: no line. */
  empty: string
}

export const RUNWAY_LABELS: RunwayLabels = {
  now: (cover, left) => (cover != null ? `Now · out of stock from day ${cover}` : `Now · ${left} left`),
  after: (cover, left) => (cover != null ? `After send · out day ${cover}` : `After send · ${left} left`),
  send: (units) => `Send ${units}`,
  capped: (units, reason) => `Capped at ${units}${reason ? ` · ${reason}` : ''}`,
  outBefore: (days) => `Out ${days} d before the send lands`,
  target: (days) => `Target ${days} d`,
  today: 'Today',
  day: (n) => `Day ${n}`,
  cursor: ({ day, date, now, after, zone }) =>
    `Day ${day}${date ? `, ${date}` : ''}: ${now} left now${after != null ? ` · ${after} after send` : ''}${zone ? ` · in ${zone}` : ''}`,
  colDay: 'Day',
  colNow: 'Now',
  colAfter: 'After send',
  empty: 'No sales, so there is no speed to draw.',
}
