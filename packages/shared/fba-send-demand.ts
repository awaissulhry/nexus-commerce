/**
 * FBA v3 FB-8 — the daily demand the FBA send quantity is sized on, and the one plain sentence that says where it came
 * from (boards F39 "Send line · forecast", F40 SKU window › Forecast, F50 "Why 96"). Pure: nothing here reads or writes.
 *
 * Order of choice:
 *  1. FORECAST    — the Holt-Winters forecast (ReplenishmentForecast, channel AMAZON) when it is FRESH: generated at most
 *                   FBA_FORECAST_FRESH_HOURS (36 h) ago — the oldest row counts — AND, for every market of the pool that
 *                   sold in the window, rows cover every day from today up to the cover target (L + SD + C). Daily
 *                   demand = Σ forecast units over those days ÷ cover target days (the forecaster handles its own seasons
 *                   and out-of-stock days, so neither is applied again).
 *  2. SEASON_AVG  — else the trailing Amazon average, corrected for out-of-stock days, × a season factor: the category's
 *                   monthly index (category-seasonality.service) averaged over the cover target days ÷ the same index
 *                   averaged over the window (so a December window sized for January is lifted or cut by the ratio).
 *  3. AVG         — the corrected trailing average alone when the category has no trusted season curve.
 *
 * Out-of-stock correction: days with an open stockout (at the FBA pool, or product-wide) or a sales row flagged
 * out-of-stock are taken out of the denominator: avg = units ÷ (window − OOS days). At least
 * FBA_MIN_IN_STOCK_DAYS stay in the denominator, so a SKU out of stock almost all window is not blown up.
 *
 * FBA share per market: the FBM units come from that market's Amazon order lines (Nexus ships them, so they are known);
 * the FBA units are the rest of the market's Amazon sales: share = (total − FBM) ÷ total, total = the bigger of the
 * trailing Amazon units (DailySalesAggregate, the full count) and the order-line units. FBA orders are often not in
 * Order rows at all, so FBA lines are never required. 1 when the market had no FBM unit. Each market's demand is
 * multiplied by its own share; `fbaShare` is the weighted result (FBA demand ÷ all Amazon demand).
 */

export type FbaDemandMethod = 'FORECAST' | 'SEASON_AVG' | 'AVG'
export type FbaForecastState = 'FRESH' | 'STALE' | 'NONE'

/** A forecast older than this is stale (the forecast cron runs nightly; 36 h allows one late or missed night's margin). */
export const FBA_FORECAST_FRESH_HOURS = 36
/** The fewest in-stock days kept in the trailing average's denominator. */
export const FBA_MIN_IN_STOCK_DAYS = 7

export interface FbaDemandMarketInput {
  /** Amazon market code (IT, DE, …). */
  market: string
  /** Amazon units sold in this market over the window (every fulfilment). */
  trailingUnits: number
  /** The forecast for this market over [today, today + cover target days); null when it has no forecast rows. */
  forecast: { units: number; daysCovered: number; generatedAt: Date } | null
  /** Amazon order units in the window by fulfilment, for the FBA share; null/0+0 = share 1. */
  fbaUnits: number
  fbmUnits: number
}

export interface FbaDemandInput {
  now: Date
  /** L + SD + C: the days the send is sized for. */
  coverTargetDays: number
  /** The trailing window in days (the suggestions' window, 30). */
  windowDays: number
  /** Distinct days in the window with the SKU out of stock at the FBA pool. */
  oosDays: number
  /** The category's 12 monthly season factors (Jan … Dec); null when no trusted curve. */
  season: readonly number[] | null
  markets: readonly FbaDemandMarketInput[]
}

export interface FbaDemandBasis {
  method: FbaDemandMethod
  /** FRESH / STALE / NONE: what the forecast was, whether or not it was used. */
  forecastState: FbaForecastState
  /** When the forecast used (or found stale) was generated (the oldest row); null when there is none. */
  forecastAt: string | null
  windowDays: number
  /** OOS days taken out of the trailing average's denominator (0 when the forecast is used). */
  oosDaysCorrected: number
  /** Trailing Amazon units a day over the window, after the OOS correction (all markets, all fulfilment). */
  trailingDaily: number
  /** Season factor applied to the trailing average; 1 when none (and for FORECAST). */
  seasonFactor: number
  /** Amazon demand a day before the FBA share. */
  dailyDemand: number
  /** FBA demand ÷ Amazon demand (1 when FBA-only or no demand). */
  fbaShare: number
  /** 'ORDERS' when at least one market's share came from FBA/FBM order lines, else 'DEFAULT' (share 1). */
  fbaShareFrom: 'ORDERS' | 'DEFAULT'
  /** The FBA units a day the send is sized on (= dailyDemand × fbaShare): the calculator's speed v. */
  fbaDailyDemand: number
  coverTargetDays: number
  /** The one plain sentence the boards show. */
  words: string
}

const DAY_MS = 24 * 60 * 60 * 1000
const nonNeg = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0)
const round = (n: number, places = 6): number => Math.round(n * 10 ** places) / 10 ** places
const utcDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "14 Dec 02:00 UTC". */
export function fbaBasisTime(d: Date): string {
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm} UTC`
}

/** FRESH when generated ≤ 36 h before now and covering at least the cover target days; STALE when old or short. */
export function fbaForecastState(f: { generatedAt: Date; daysCovered: number } | null, now: Date, coverTargetDays: number): FbaForecastState {
  if (!f) return 'NONE'
  const age = now.getTime() - f.generatedAt.getTime()
  if (age > FBA_FORECAST_FRESH_HOURS * 60 * 60 * 1000) return 'STALE'
  return f.daysCovered >= Math.max(1, coverTargetDays) ? 'FRESH' : 'STALE'
}

const factorOn = (season: readonly number[], d: Date): number => {
  const f = season[d.getUTCMonth()]
  return Number.isFinite(f) && f > 0 ? f : 1
}
const meanFactor = (season: readonly number[], from: Date, days: number): number => {
  let sum = 0
  for (let i = 0; i < days; i++) sum += factorOn(season, new Date(from.getTime() + i * DAY_MS))
  return days > 0 ? sum / days : 1
}

/**
 * The season factor for sizing the next `coverTargetDays` from a trailing average over the last `windowDays`:
 * mean index over the target ÷ mean index over the window. 1 when there is no curve.
 */
export function fbaSeasonFactor(season: readonly number[] | null, now: Date, windowDays: number, coverTargetDays: number): number {
  if (!season || season.length !== 12) return 1
  const today = utcDay(now)
  const ahead = meanFactor(season, today, Math.max(1, coverTargetDays))
  const behind = meanFactor(season, new Date(today.getTime() - Math.max(1, windowDays) * DAY_MS), Math.max(1, windowDays))
  return behind > 0 ? ahead / behind : 1
}

/** The OOS-corrected trailing average: units ÷ (window − OOS days), at least FBA_MIN_IN_STOCK_DAYS in the denominator. */
export function fbaCorrectedAverage(units: number, windowDays: number, oosDays: number): { daily: number; oosDaysCorrected: number } {
  const w = Math.max(1, Math.floor(windowDays))
  const floor = Math.min(w, FBA_MIN_IN_STOCK_DAYS)
  const inStock = Math.max(floor, w - Math.max(0, Math.floor(oosDays)))
  return { daily: nonNeg(units) / inStock, oosDaysCorrected: w - inStock }
}

/**
 * One market's FBA share: (total − FBM) ÷ total, total = max(trailing Amazon units, FBA + FBM order-line units);
 * 1 when there was no FBM unit. Missing FBA order lines never pull the share down.
 */
export function fbaMarketShare(fbaUnits: number, fbmUnits: number, trailingUnits = 0): number {
  const fbm = nonNeg(fbmUnits)
  if (fbm === 0) return 1
  const total = Math.max(nonNeg(trailingUnits), nonNeg(fbaUnits) + fbm)
  return Math.max(0, total - fbm) / total
}

const a = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1))
const pct = (n: number) => `${Math.round(n * 100)} %`

/** The daily demand for the FBA send and where it came from. */
export function fbaDemand(i: FbaDemandInput): FbaDemandBasis {
  const target = Math.max(1, Math.floor(i.coverTargetDays))
  const windowDays = Math.max(1, Math.floor(i.windowDays))
  const markets = i.markets

  // The forecast: fresh only when every market that sold (or has a forecast) is covered and fresh.
  const forecastRows = markets.map((m) => m.forecast).filter((f): f is NonNullable<FbaDemandMarketInput['forecast']> => !!f)
  const oldest = forecastRows.length ? new Date(Math.min(...forecastRows.map((f) => f.generatedAt.getTime()))) : null
  const shortest = forecastRows.length ? Math.min(...forecastRows.map((f) => f.daysCovered)) : 0
  const selling = markets.filter((m) => nonNeg(m.trailingUnits) > 0)
  const everySellingHasForecast = selling.every((m) => m.forecast !== null)
  let forecastState: FbaForecastState = oldest ? fbaForecastState({ generatedAt: oldest, daysCovered: shortest }, i.now, target) : 'NONE'
  if (forecastState === 'FRESH' && !everySellingHasForecast) forecastState = 'STALE'

  const trailingUnits = markets.reduce((n, m) => n + nonNeg(m.trailingUnits), 0)
  const corrected = fbaCorrectedAverage(trailingUnits, windowDays, i.oosDays)
  const seasonFactor = round(fbaSeasonFactor(i.season, i.now, windowDays, target))
  const useForecast = forecastState === 'FRESH'
  const method: FbaDemandMethod = useForecast ? 'FORECAST' : seasonFactor !== 1 ? 'SEASON_AVG' : 'AVG'

  // Per market: Amazon demand a day and the FBA part of it.
  const perMarket = markets.map((m) => {
    const daily = useForecast
      ? nonNeg(m.forecast?.units ?? 0) / target
      : (nonNeg(m.trailingUnits) / Math.max(1, windowDays - corrected.oosDaysCorrected)) * seasonFactor
    const share = fbaMarketShare(m.fbaUnits, m.fbmUnits, m.trailingUnits)
    return { market: m.market, daily, share, fromOrders: nonNeg(m.fbaUnits) + nonNeg(m.fbmUnits) > 0 }
  })
  const dailyDemand = perMarket.reduce((n, m) => n + m.daily, 0)
  const fbaDailyDemand = perMarket.reduce((n, m) => n + m.daily * m.share, 0)
  const fbaShare = dailyDemand > 0 ? fbaDailyDemand / dailyDemand : 1
  const fbaShareFrom: FbaDemandBasis['fbaShareFrom'] = perMarket.some((m) => m.fromOrders) ? 'ORDERS' : 'DEFAULT'

  // The sentence.
  const where = markets.length === 1 ? `Amazon ${markets[0].market}` : 'Amazon'
  const parts: string[] = []
  if (method === 'FORECAST') {
    parts.push(`Forecast ${a(dailyDemand)} a day (Holt-Winters, read ${fbaBasisTime(oldest!)})`)
  } else {
    const oos = corrected.oosDaysCorrected > 0 ? `, ${corrected.oosDaysCorrected} out-of-stock day${corrected.oosDaysCorrected === 1 ? '' : 's'} left out` : ''
    parts.push(`${a(corrected.daily)} a day on ${where} over the last ${windowDays} d${oos}`)
    if (method === 'SEASON_AVG') parts.push(`season × ${seasonFactor.toFixed(2)} → ${a(dailyDemand)} a day`)
  }
  if (fbaShare < 1) parts.push(`FBA share ${pct(fbaShare)} (FBM ${pct(1 - fbaShare)}) → ${a(fbaDailyDemand)} a day`)
  else if (fbaShareFrom === 'ORDERS') parts.push('FBA share 100 %')
  parts.push(`for ${target} d`)
  let words = parts.join(' · ')
  if (method !== 'FORECAST') {
    words += forecastState === 'STALE' && oldest
      ? ` (forecast from ${fbaBasisTime(oldest)} is stale or short, not used)`
      : ' (no forecast yet)'
  }

  return {
    method, forecastState, forecastAt: oldest ? oldest.toISOString() : null, windowDays,
    oosDaysCorrected: useForecast ? 0 : corrected.oosDaysCorrected,
    trailingDaily: round(corrected.daily), seasonFactor: useForecast ? 1 : seasonFactor,
    dailyDemand: round(dailyDemand), fbaShare: round(fbaShare), fbaShareFrom, fbaDailyDemand: round(fbaDailyDemand),
    coverTargetDays: target, words,
  }
}
