/**
 * `DayBars`' words (Outbound v2 analytics). English by default; a host passes the words it translates. Each day's own
 * words ("Yesterday, Tue 8 Dec: 21 shipped") come with the day.
 */
export interface DayBarsLabels {
  /** The line under the chart while no day is pointed at. */
  idle: string
}

export const DAY_BARS_LABELS: DayBarsLabels = {
  idle: 'Point at a day to see its count.',
}
