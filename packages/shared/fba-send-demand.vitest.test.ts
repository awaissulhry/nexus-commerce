import { describe, expect, it } from 'vitest'
import {
  FBA_FORECAST_FRESH_HOURS,
  fbaCorrectedAverage,
  fbaDemand,
  fbaForecastState,
  fbaMarketShare,
  fbaSeasonFactor,
  type FbaDemandInput,
  type FbaDemandMarketInput,
} from './fba-send-demand'
import { FBA_SEND_DEFAULTS, fbaSendQty, type FbaSendQtyInput } from './fba-send-qty'

const NOW = new Date('2026-12-14T09:42:00Z')
const H = 60 * 60 * 1000
const market = (over: Partial<FbaDemandMarketInput> = {}): FbaDemandMarketInput => ({
  market: 'IT', trailingUnits: 87, forecast: null, fbaUnits: 0, fbmUnits: 0, ...over,
})
const input = (over: Partial<FbaDemandInput> = {}): FbaDemandInput => ({
  now: NOW, coverTargetDays: 51, windowDays: 30, oosDays: 0, season: null, markets: [market()], ...over,
})
const flat = new Array(12).fill(1)

describe('fbaForecastState — fresh = ≤ 36 h old and covering the cover target days', () => {
  it('fresh, stale by age, stale by short horizon, none', () => {
    expect(fbaForecastState({ generatedAt: new Date(NOW.getTime() - 8 * H), daysCovered: 51 }, NOW, 51)).toBe('FRESH')
    expect(fbaForecastState({ generatedAt: new Date(NOW.getTime() - FBA_FORECAST_FRESH_HOURS * H), daysCovered: 51 }, NOW, 51)).toBe('FRESH')
    expect(fbaForecastState({ generatedAt: new Date(NOW.getTime() - (FBA_FORECAST_FRESH_HOURS * H + 1)), daysCovered: 90 }, NOW, 51)).toBe('STALE')
    expect(fbaForecastState({ generatedAt: new Date(NOW.getTime() - 2 * H), daysCovered: 50 }, NOW, 51)).toBe('STALE')
    expect(fbaForecastState(null, NOW, 51)).toBe('NONE')
  })
})

describe('fbaCorrectedAverage — OOS days leave the denominator', () => {
  it('no OOS: units ÷ window', () => expect(fbaCorrectedAverage(87, 30, 0)).toEqual({ daily: 2.9, oosDaysCorrected: 0 }))
  it('4 OOS days: units ÷ 26', () => expect(fbaCorrectedAverage(78, 30, 4)).toEqual({ daily: 3, oosDaysCorrected: 4 }))
  it('at least 7 in-stock days stay in the denominator', () => expect(fbaCorrectedAverage(14, 30, 29)).toEqual({ daily: 2, oosDaysCorrected: 23 }))
  it('zero sales stay zero', () => expect(fbaCorrectedAverage(0, 30, 10)).toEqual({ daily: 0, oosDaysCorrected: 10 }))
})

describe('fbaMarketShare', () => {
  it('FBA only or no order lines → 1; mixed lines → FBA ÷ all; FBM lines only with no other sales → 0', () => {
    expect(fbaMarketShare(40, 0)).toBe(1)
    expect(fbaMarketShare(0, 0)).toBe(1)
    expect(fbaMarketShare(82, 18)).toBe(0.82)
    expect(fbaMarketShare(0, 5)).toBe(0)
    expect(fbaMarketShare(0, 5, 5)).toBe(0)
  })
  it('the trailing sales are the total: FBA orders missing from Order rows never pull the share down', () => {
    // 116 Amazon units sold, one FBM order line, no FBA order lines (FBA orders not ingested) → 115 / 116 FBA.
    expect(fbaMarketShare(0, 1, 116)).toBeCloseTo(115 / 116, 10)
    // Order lines bigger than the aggregate: the lines are the total.
    expect(fbaMarketShare(30, 30, 40)).toBe(0.5)
  })
})

describe('fbaSeasonFactor — target months ÷ window months', () => {
  it('no curve → 1; a flat curve → 1', () => {
    expect(fbaSeasonFactor(null, NOW, 30, 51)).toBe(1)
    expect(fbaSeasonFactor(flat, NOW, 30, 51)).toBeCloseTo(1, 10)
  })
  it('a curve rising after December lifts the average', () => {
    // Window 14 Nov – 13 Dec (Nov 17 d × 1.0, Dec 13 d × 1.0); target 14 Dec – 2 Feb (Dec 18 d × 1, Jan 31 d × 1.5, Feb 2 d × 1.5).
    const season = [1.5, 1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    expect(fbaSeasonFactor(season, NOW, 30, 51)).toBeCloseTo((18 + 33 * 1.5) / 51, 10)
  })
})

describe('fbaDemand', () => {
  it('fresh forecast → FORECAST: Σ units ÷ cover days, no season and no OOS correction applied again', () => {
    const b = fbaDemand(input({
      oosDays: 6, season: [1.5, 1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      markets: [market({ forecast: { units: 163.2, daysCovered: 51, generatedAt: new Date('2026-12-14T02:00:00Z') } })],
    }))
    expect(b).toMatchObject({ method: 'FORECAST', forecastState: 'FRESH', forecastAt: '2026-12-14T02:00:00.000Z', oosDaysCorrected: 0, seasonFactor: 1, dailyDemand: 3.2, fbaShare: 1, fbaDailyDemand: 3.2, coverTargetDays: 51 })
    expect(b.words).toBe('Forecast 3.2 a day (Holt-Winters, read 14 Dec 02:00 UTC) · for 51 d')
  })

  it('stale forecast → season × OOS-corrected average, and says the forecast was not used', () => {
    const season = [1.5, 1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    const b = fbaDemand(input({
      oosDays: 4, season,
      markets: [market({ trailingUnits: 78, forecast: { units: 300, daysCovered: 90, generatedAt: new Date('2026-12-10T02:00:00Z') } })],
    }))
    const factor = Math.round(((18 + 33 * 1.5) / 51) * 1e6) / 1e6
    expect(b).toMatchObject({ method: 'SEASON_AVG', forecastState: 'STALE', forecastAt: '2026-12-10T02:00:00.000Z', oosDaysCorrected: 4, trailingDaily: 3, seasonFactor: factor })
    expect(b.dailyDemand).toBeCloseTo(3 * factor, 5)
    expect(b.words).toBe(`3.0 a day on Amazon IT over the last 30 d, 4 out-of-stock days left out · season × ${factor.toFixed(2)} → ${(3 * factor).toFixed(1)} a day · for 51 d (forecast from 10 Dec 02:00 UTC is stale or short, not used)`)
  })

  it('no forecast, no curve → AVG (the old flat average, OOS-corrected)', () => {
    const b = fbaDemand(input({ oosDays: 0 }))
    expect(b).toMatchObject({ method: 'AVG', forecastState: 'NONE', forecastAt: null, dailyDemand: 2.9, fbaDailyDemand: 2.9, fbaShare: 1, fbaShareFrom: 'DEFAULT' })
    expect(b.words).toBe('2.9 a day on Amazon IT over the last 30 d · for 51 d (no forecast yet)')
  })

  it('a fresh forecast missing one selling market of the pool is not used', () => {
    const b = fbaDemand(input({ markets: [
      market({ market: 'IT', trailingUnits: 60, forecast: { units: 102, daysCovered: 51, generatedAt: new Date(NOW.getTime() - H) } }),
      market({ market: 'DE', trailingUnits: 30, forecast: null }),
    ] }))
    expect(b.method).toBe('AVG')
    expect(b.forecastState).toBe('STALE')
    expect(b.dailyDemand).toBe(3)
  })

  it('FBA share per market: each market × its own share; the weighted share is reported', () => {
    // IT 60/30 = 2 a day at 50 % FBA; DE 30/30 = 1 a day FBA only → FBA 2 of 3 a day.
    const b = fbaDemand(input({ markets: [
      market({ market: 'IT', trailingUnits: 60, fbaUnits: 30, fbmUnits: 30 }),
      market({ market: 'DE', trailingUnits: 30, fbaUnits: 30, fbmUnits: 0 }),
    ] }))
    expect(b).toMatchObject({ dailyDemand: 3, fbaDailyDemand: 2, fbaShareFrom: 'ORDERS' })
    expect(b.fbaShare).toBeCloseTo(2 / 3, 5)
    expect(b.words).toBe('3.0 a day on Amazon over the last 30 d · FBA share 67 % (FBM 33 %) → 2.0 a day · for 51 d (no forecast yet)')
  })

  it('zero sales: zero demand, share 1', () => {
    const b = fbaDemand(input({ markets: [market({ trailingUnits: 0 })], oosDays: 30 }))
    expect(b).toMatchObject({ method: 'AVG', dailyDemand: 0, fbaDailyDemand: 0, fbaShare: 1, oosDaysCorrected: 23 })
  })
})

describe('fbaSendQty with a basis', () => {
  const S = { ...FBA_SEND_DEFAULTS }
  const row: FbaSendQtyInput = {
    fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 30, inDrafts: 0,
    speed: 99, ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: true, settings: S,
  }

  it('the basis FBA daily demand is the speed; the need uses it; basis and its words are on the result', () => {
    const demand = fbaDemand(input({ markets: [market({ trailingUnits: 96, fbaUnits: 82, fbmUnits: 18 })] }))
    const r = fbaSendQty({ ...row, demand })
    expect(r.speed).toBeCloseTo(3.2 * 0.82, 6)
    // ceil(2.624 × 51) = 134 − 8 − 30 = 96.
    expect(r.need).toBe(96)
    expect(r.basis).toBe(demand)
    expect(r.steps[0]).toBe(`Speed = 2.62 a day: ${demand.words}`)
    // The FBM part is out of the speed already: no "sold FBA and FBM" warning.
    expect(r.flags.map((f) => f.code)).not.toContain('SOLD_FBA_AND_FBM')
  })

  it('without a basis nothing changes (back-compat): speed as given, no basis key', () => {
    const r = fbaSendQty(row)
    expect(r.speed).toBe(99)
    expect('basis' in r).toBe(false)
    expect(r.flags.map((f) => f.code)).toContain('SOLD_FBA_AND_FBM')
  })
})
