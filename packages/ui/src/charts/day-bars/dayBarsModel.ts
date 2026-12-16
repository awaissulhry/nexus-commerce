/**
 * The rules of `DayBars` (Outbound v2 analytics, board O29Analytics "Shipments per day") — pure, tested in Node.
 *
 * One bar per day, on one scale from 0 to the busiest day; a day with nothing still shows a 2 % stub so the row of days
 * reads as a calendar. A count below 0 or not finite counts as 0. The keyboard moves one day (← →) or to the ends
 * (Home / End); the bars are one Tab stop.
 *
 * ISR v2 (boards R05 forecast, R12 cash flow, S15 insights) adds two optional rules: a "today" marker that splits the
 * actual days from the forecast days (`forecastStart`), and signed bars around a zero baseline (`dayBarsSignedView`).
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

/**
 * The bar that is the Tab stop: the day last pointed at, else the picked day (`picked`, with `onPick`), else the last day
 * (today). -1 when there are no days.
 */
export function tabStop(pointed: number | null, length: number, picked: number | null = null): number {
  if (pointed != null && pointed >= 0 && pointed < length) return pointed
  return picked != null && picked >= 0 && picked < length ? picked : length - 1
}

/** A series of a stacked day (Outbound visual pass D3): its key, words and tone (`data-tone`, the viz palette). */
export interface DayBarsKey {
  id: string
  /** The series in words, drawn in the key above the bars ("On time", "Late"). */
  label: string
  /** `cat-1 … cat-6`, `seq-1 … seq-5`, `good`, `warn`, `bad`, `neutral`. Default `cat-1`. */
  tone?: string
  /** Hatched, so neighbours differ by more than colour. Default: hatched when the tone is `bad` (a late part). */
  hatch?: boolean
}

export interface DayBarsPart {
  id: string
  tone: string
  hatch: boolean
  value: number
  /** Its share of the day, % (the parts of a day with anything sum to 100). */
  share: number
}

/**
 * A day's stacked parts, bottom first, in the keys' order (fixed, so a series sits at the same place every day). A part
 * with nothing is left out (no 0-px sliver); a part the keys do not name is not drawn. Shares sum to 100 (largest
 * remainder), so the stack fills its bar exactly.
 */
export function dayBarsParts(parts: Readonly<Record<string, number>> | undefined, keys: readonly DayBarsKey[]): DayBarsPart[] {
  if (!parts) return []
  const shown = keys.map((k) => ({ id: k.id, tone: k.tone ?? 'cat-1', hatch: k.hatch ?? k.tone === 'bad', value: count(parts[k.id] ?? 0) })).filter((p) => p.value > 0)
  const total = shown.reduce((a, p) => a + p.value, 0)
  if (total === 0) return []
  const raw = shown.map((p) => (p.value / total) * 100)
  const floors = raw.map(Math.floor)
  let left = 100 - floors.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, rest: r - floors[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    floors[i] += 1
    left -= 1
  }
  return shown.map((p, i) => ({ ...p, share: floors[i] }))
}

/** What a press on day `id` sends: the day, or null when it is the picked one (press again clears). */
export function pickNext(id: string, active: string | null | undefined): string | null {
  return active === id ? null : id
}

/**
 * The day under a point of the track (touch: the whole track height is the hit area, R-V5): `x` from the track's left
 * edge, `width` the track's width; clamped to the first and last day. Null with no days or no width.
 */
export function dayAt(x: number, width: number, length: number): number | null {
  if (length <= 0 || !(width > 0) || !Number.isFinite(x)) return null
  return Math.min(length - 1, Math.max(0, Math.floor((x / width) * length)))
}

/**
 * The index of the first forecast day: the day whose `id` is `at` (the marker stands BEFORE it; that day and every day
 * after it are the forecast). -1 — no marker, no forecast — when `at` is missing or names no day.
 */
export function forecastStart(days: readonly { id: string }[], at: string | null | undefined): number {
  if (at == null) return -1
  return days.findIndex((d) => d.id === at)
}

export interface DaySignedBarView {
  id: string
  /** The day's value, negative kept (not finite → 0). */
  value: number
  /** The bar's height, % of the track (at least `MIN_HEIGHT`: an empty day is a stub on the baseline). */
  height: number
  /** Where the bar's bottom edge sits, % of the track from its bottom. */
  bottom: number
  /** Below zero: drawn down from the baseline, in the danger tone. */
  negative: boolean
}

export interface DaySignedBarsView {
  bars: DaySignedBarView[]
  /** The zero line, % of the track from its bottom: 0 with nothing below zero, 100 with nothing above it. */
  baseline: number
  /** The largest value above zero (0 when none) and the largest below zero (as a negative number, 0 when none). */
  most: number
  least: number
  /** The sum of the days (net: what came in less what went out). */
  total: number
}

const signedValue = (n: number) => (Number.isFinite(n) ? n : 0)
const pct = (n: number) => Math.round(n * 10) / 10

/**
 * Signed bars (`signed`, plain bars only): one scale for both sides — the track spans from the lowest day to the highest
 * day, and the zero baseline sits between them in proportion, so a day 3× the size of another is 3× as tall whichever
 * side it is on. Positive days grow up from the baseline, negative days grow down. An empty day is a `MIN_HEIGHT` stub
 * on the side with room (up, unless every day is below zero). Every bar stays inside 0–100 %.
 */
export function dayBarsSignedView(days: readonly DayBarInput[]): DaySignedBarsView {
  const values = days.map((d) => signedValue(d.value))
  const most = Math.max(0, ...values)
  const least = Math.min(0, ...values)
  const range = most - least
  const baseline = least < 0 ? pct((-least / range) * 100) : 0
  const bars = days.map((d, i) => {
    const v = values[i]
    const height = Math.max(MIN_HEIGHT, range > 0 ? pct((Math.abs(v) / range) * 100) : 0)
    const negative = v < 0
    const down = negative || (v === 0 && baseline >= 100)
    const bottom = down ? Math.max(0, pct(baseline - height)) : Math.min(pct(100 - height), baseline)
    return { id: d.id, value: v, height, bottom, negative }
  })
  return { bars, baseline, most, least, total: values.reduce((a, b) => a + b, 0) }
}
