/**
 * The rules of `DayBars` (Outbound v2 analytics, board O29Analytics "Shipments per day") — pure, tested in Node.
 *
 * One bar per day, on one scale from 0 to the busiest day; a day with nothing still shows a 2 % stub so the row of days
 * reads as a calendar. A count below 0 or not finite counts as 0. The keyboard moves one day (← →) or to the ends
 * (Home / End); the bars are one Tab stop.
 */
export interface DayBarInput {
  /** The day's own key (an ISO date). */
  id: string
  value: number
}

export interface DayBarView {
  id: string
  value: number
  /** The bar's height, % of the busiest day (at least `MIN_HEIGHT`). */
  height: number
}

export interface DayBarsView {
  bars: DayBarView[]
  /** The busiest day's value (0 when every day is empty). */
  busiest: number
  /** The sum of the days. */
  total: number
}

/** The height of an empty day's stub, %. */
export const MIN_HEIGHT = 2

const count = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0)

export function dayBarsView(days: readonly DayBarInput[]): DayBarsView {
  const values = days.map((d) => count(d.value))
  const busiest = Math.max(0, ...values)
  const scale = Math.max(1, busiest)
  return {
    bars: days.map((d, i) => ({ id: d.id, value: values[i], height: Math.max(MIN_HEIGHT, Math.round((values[i] / scale) * 100)) })),
    busiest,
    total: values.reduce((a, b) => a + b, 0),
  }
}

/** The bar the keyboard moves to from `index` (← → one day, Home / End the ends); null when the key is not the chart's. */
export function moveDay(index: number, key: string, length: number): number | null {
  if (length === 0) return null
  const last = length - 1
  switch (key) {
    case 'ArrowLeft': return Math.max(0, index - 1)
    case 'ArrowRight': return Math.min(last, index + 1)
    case 'Home': return 0
    case 'End': return last
    default: return null
  }
}

/** The bar that is the Tab stop: the day last pointed at, else the last day (today). -1 when there are no days. */
export function tabStop(pointed: number | null, length: number): number {
  return pointed != null && pointed >= 0 && pointed < length ? pointed : length - 1
}
