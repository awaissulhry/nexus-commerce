/**
 * FBA v3 FW-25 — the SKUs list and window v3 (boards F39FbaSkusV3, F40FbaSkuWindowV3), the pure part: the level at Amazon,
 * the send line, case pack, min – max, Amazon's advice, Last night, the window's tabs, forecast facts, runway line and
 * its one primary step.
 */
import { describe, expect, it } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaSendQty, type FbaSendQtyInput, type FbaSendSettings } from '@nexus/shared/fba-send-qty'

import { fbaSupplyLevel } from '../fbaBand'
import { needWaterfall } from '../fbaWaterfall'
import type { FbaSkuRow } from './skusModel'
import {
  advice, casePack, forecastFacts, forecastHead, lastNight, minMaxText, parseSupplyLevel, parseWindowTab, readProposalRefs, runwayLine,
  sealedCasesText, sendLine, supplyCounts, supplySummary, windowAction, windowTabs,
} from './skusV3'

const settings: FbaSendSettings = { ...FBA_SEND_DEFAULTS, daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, packMode: 'CASE_ONLY', rounding: 'UP' }

function row(over: Partial<FbaSendQtyInput> = {}, extra: Partial<FbaSkuRow> = {}): FbaSkuRow {
  const input: FbaSendQtyInput = {
    fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 30, inDrafts: 0, speed: 2.6,
    ownChannelsPerDay: 3.1, fromAvailable: 260, inOpenDraftsFromHere: 48, freeSealed: [{ unitsPerCase: 24, cases: 6 }], soldFbaAndFbm: false, settings, ...over,
  }
  const r = fbaSendQty(input)
  return {
    ...r, productId: 'p1', sku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', amazonSays: { qty: 80, market: 'IT', daysOfSupply: 12, asOf: '2026-12-14T04:00:00Z' },
    sendQty: r.ours?.units ?? null, fromFreeSealed: input.freeSealed, ...extra,
  } as FbaSkuRow
}

describe('the level at Amazon (one ladder, the band’s own days)', () => {
  it('Out with nothing at Amazon or on the way; Over above 120 d; else the band; none without sales', () => {
    expect(fbaSupplyLevel(row())).toBe('CRITICAL')
    expect(fbaSupplyLevel(row({ fbaAvailable: 0, inOpenPlans: 0 }))).toBe('OUT')
    expect(fbaSupplyLevel(row({ fbaAvailable: 40 }))).toBe('LOW')
    expect(fbaSupplyLevel(row({ fbaAvailable: 100 }))).toBe('OK')
    expect(fbaSupplyLevel(row({ fbaAvailable: 400 }))).toBe('OVER')
    expect(fbaSupplyLevel(row({ speed: 0 }))).toBeNull()
    expect(fbaSupplyLevel(row({ fbaAvailable: 0, amazonNotRead: 'TWO_SKUS' }))).toBeNull()
  })

  it('the strip: counts per level and "n out or critical"; the address value', () => {
    const rows = [{ supplyLevel: 'OUT' as const }, { supplyLevel: 'CRITICAL' as const }, { supplyLevel: 'OK' as const }, { supplyLevel: null }]
    expect(supplyCounts(rows)).toEqual({ OUT: 1, CRITICAL: 1, LOW: 0, OK: 1, OVER: 0 })
    expect(supplySummary(rows)).toEqual({ count: '4 rows, one a market · 1 with no Amazon sales', atRisk: '2 out or critical' })
    expect(supplySummary([{ supplyLevel: 'OK' as const }]).atRisk).toBeNull()
    expect(supplySummary([{ supplyLevel: 'OK' as const }, { supplyLevel: null }, { supplyLevel: null, flags: [{ key: 'AMAZON_NOT_READ' }] }]).count).toBe('3 rows, one a market · 1 with no Amazon sales · 1 not known')
    expect([parseSupplyLevel('critical'), parseSupplyLevel('Over'), parseSupplyLevel('x')]).toEqual(['CRITICAL', 'OVER', null])
  })
})

describe('the send line', () => {
  it('grey = at Amazon + on the way + open plans, blue = ours, tick = the target in units; "need 95 → 96"', () => {
    const l = sendLine(row(), settings)
    expect(l).toMatchObject({ atAmazon: 38, send: 96, target: 133, lead: 'need 95 →', bold: '96', tail: null })
    expect(l.max).toBeCloseTo(147.4)
    expect(l.aria).toBe('GALE-JKT-GRY-M: 38 at Amazon and on the way, send 96, target 133')
  })

  it('the other words: over target, need 0, own stock 0, capped (floor), skipped, no sales', () => {
    expect(sendLine(row({ fbaAvailable: 400 }), settings).lead).toBe('over target')
    expect(sendLine(row({ fbaAvailable: 120 }), settings).lead).toBe('need 0')
    expect(sendLine(row({ fromAvailable: 0, inOpenDraftsFromHere: 0 }), settings).lead).toBe('own stock 0')
    const capped = sendLine(row({ fromAvailable: 70, inOpenDraftsFromHere: 2, ownChannelsPerDay: 1, freeSealed: [{ unitsPerCase: 24, cases: 3 }], fbaAvailable: 30, inOpenPlans: 0 }), settings)
    expect([capped.lead, capped.tail]).toEqual(['need 103 →', 'floor'])
    expect(sendLine(row({ amazonInTransitStale: true }), settings)).toMatchObject({ bold: '—', send: 0 })
    expect(sendLine(row({ amazonNotRead: 'TWO_SKUS' }), settings)).toMatchObject({ lead: 'need not known', bold: null, send: 0 })
    expect(sendLine(row({ speed: 0 }), settings)).toMatchObject({ lead: 'no Amazon sales', target: 0 })
  })
})

describe('case pack, min – max, Amazon advice', () => {
  it('units a case from the send or the free sealed cases; loose; none (skipped for it)', () => {
    expect(casePack(row(), settings)).toEqual({ kind: 'units', units: 24, text: '24' })
    expect(casePack(row(), { packMode: 'LOOSE_ONLY' })).toEqual({ kind: 'loose', text: '— loose' })
    expect(casePack({ skip: { code: 'NO_CASE_SIZE', words: 'x' }, ours: null }, settings)).toEqual({ kind: 'none', text: 'No case pack' })
    expect(casePack({ skip: null, ours: null, fromFreeSealed: [] }, settings)).toEqual({ kind: 'unknown', text: '—' })
    expect(sealedCasesText([{ unitsPerCase: 24, cases: 6 }])).toBe('6 (144 u)')
    expect(sealedCasesText([])).toBeNull()
  })

  it('min – max', () => {
    expect([minMaxText(12, 120), minMaxText(null, 60), minMaxText(null, null), minMaxText(24, null)]).toEqual(['12 – 120', '0 – 60', '—', '24 – —'])
  })

  it('ours against Amazon’s tick; no advice names the market', () => {
    expect(advice(row(), 'IT')).toMatchObject({ kind: 'meter', ours: 96, amazon: 80, aria: 'GALE-JKT-GRY-M: ours 96, Amazon says 80' })
    expect((advice(row(), 'IT') as { max: number }).max).toBeCloseTo(115.2)
    expect(advice({ ...row(), amazonSays: null }, 'ES')).toEqual({ kind: 'none', text: 'no advice (ES)' })
  })
})

describe('Last night', () => {
  const base = { ours: 96, reason: null, band: 'CRITICAL' as const, cover: 3 }
  const r = row()
  it('each stored decision in v3 words and tone', () => {
    expect(lastNight({ ...base, decision: 'PROPOSE' }, r, true)).toEqual({ text: 'Proposed 96', tone: 'info' })
    expect(lastNight({ ...base, decision: 'OBSERVE', ours: 22 }, r, true)).toEqual({ text: 'Watched 22', tone: 'neutral' })
    expect(lastNight({ ...base, decision: 'SKIP', reason: 'no case size' }, r, true)).toEqual({ text: 'Stopped · case', tone: 'warning' })
    expect(lastNight({ ...base, decision: 'CAPPED', ours: 24 }, r, true)).toEqual({ text: 'Capped · own floor', tone: 'info' })
    expect(lastNight({ ...base, decision: 'CAPPED', ours: 0 }, r, true)).toEqual({ text: 'Nothing to send', tone: 'danger' })
    expect(lastNight({ ...base, decision: 'OK' }, r, true)).toEqual({ text: 'OK · not due', tone: 'success' })
    expect(lastNight({ ...base, decision: 'OK' }, row({ fbaAvailable: 400 }), true)).toEqual({ text: 'Over · not sent', tone: 'info' })
    expect(lastNight(null, r, true).text).toBe('No run yet')
    expect(lastNight(null, r, false).text).toBe('—')
  })
})

describe('the SKU window v3', () => {
  it('tabs: Overview · Forecast · Case pack · Supply story · Runs (n); the address keeps the four that are not Overview', () => {
    expect(windowTabs(30).map((t) => [t.id, t.label, t.count])).toEqual([
      ['overview', 'Overview', undefined], ['forecast', 'Forecast', undefined], ['case', 'Case pack', undefined], ['supply', 'Supply story', undefined], ['runs', 'Runs', 30],
    ])
    expect(['forecast', 'Case', 'supply', 'runs', 'overview', ''].map(parseWindowTab)).toEqual(['forecast', 'case', 'supply', 'runs', null, null])
  })

  it('the forecast facts from the speed’s basis; without one, the speed and its window', () => {
    const basis = {
      method: 'SEASON_AVG' as const, forecastState: 'NONE' as const, forecastAt: null, windowDays: 30, oosDaysCorrected: 4, trailingDaily: 2.9,
      seasonFactor: 1.1, dailyDemand: 3.19, fbaShare: 0.82, fbaShareFrom: 'ORDERS' as const, fbaDailyDemand: 2.62, coverTargetDays: 51, words: 'x',
    }
    const f = forecastFacts({ row: { speed: 2.62, basis }, market: 'IT', speedWindowDays: 30, settings, generatedAt: '2026-12-14T09:00:00Z', stored: '14 Dec' })
    expect(f).toEqual([
      { label: 'Forecast', value: '2.9 a day · Amazon IT, last 30 d' },
      { label: 'Out-of-stock days', value: '4 removed' },
      { label: 'Season', value: 'December × 1.10 → 3.2 a day' },
      { label: 'FBA share', value: '82 % of IT sales (FBM 18 %)' },
      { label: 'Target', value: '51 d = 9 + 7 + 35' },
      { label: 'Stored', value: 'run of 14 Dec' },
    ])
    expect(forecastHead({ basis })).toEqual({ daily: 3.19, fbaShare: 0.82 })
    expect(forecastHead({ basis: { ...basis, fbaShare: 1 } })).toBeNull()
    expect(forecastFacts({ row: { speed: 2.6 }, market: 'IT', speedWindowDays: 30, settings, generatedAt: '2026-12-14T09:00:00Z', stored: null })[0].value).toBe('2.6 a day · Amazon IT, last 30 d')
  })

  it('the waterfall starts at the forecast, takes the FBM share and totals the FBA demand (it still adds up)', () => {
    const w = needWaterfall({ speed: 2.62, targetDays: 51, available: 8, inTransit: 0, plans: 30, need: 96, ours: 96, pack: '4 × 24', rounding: 'UP', limitedBy: null, fromCode: 'IT-MAIN', forecast: { daily: 3.19, fbaShare: 0.82 } })!
    expect(w.slice(0, 3).map((s) => [s.label, s.amount])).toEqual([['Forecast 3.2 a day × 51 d', 163], ['− FBM share 18 %', -29], ['= FBA demand', 134]])
    expect(needWaterfall({ speed: 2.6, targetDays: 51, available: 8, inTransit: 0, plans: 30, need: 95, ours: 96, pack: '', rounding: 'UP', limitedBy: null, fromCode: null })![0].label).toBe('Speed 2.6 a day × 51 d')
  })

  it('the runway line: the day the send lands, what is left then, what lands, the cover after', () => {
    expect(runwayLine(row(), settings, new Date('2026-12-14T00:00:00Z'))).toBe('Day 9, 23 Dec: 0 left now · 96 + 30 land · cover after the send 48 d')
    expect(runwayLine(row({ inOpenPlans: 0 }), settings, new Date('2026-12-14T00:00:00Z'))).toMatch(/^Day 9, 23 Dec: 0 left now · \d+ land · cover after the send \d+ d$/)
    expect(runwayLine(row({ speed: 0 }), settings, new Date())).toBeNull()
  })

  it('the one primary step: an open card with an exception → its window; an open card → the proposal; else the send the run made', () => {
    const refs = readProposalRefs(200, {
      proposals: [
        { id: 'x1', status: 'PENDING', exceptionCode: 'SEND_EUR', lines: [{ productId: 'p1' }] },
        { id: 'x2', status: 'PENDING', exceptions: [], lines: [{ productId: 'p2' }, { productId: 'p9', skipped: true }] },
        { id: 'x3', status: 'APPROVED', planId: 'plan-3', decidedBy: 'auto', runDay: '2026-12-14', lines: [{ productId: 'p3' }] },
        { id: 'x4', status: 'APPROVED', planId: 'plan-4', decidedBy: 'owner@x', runDay: '2026-12-10', lines: [{ productId: 'p4' }] },
        { nope: true },
      ],
    })
    expect(refs.map((r) => [r.id, r.exception, r.productIds])).toEqual([['x1', true, ['p1']], ['x2', false, ['p2']], ['x3', false, ['p3']], ['x4', false, ['p4']]])
    expect(windowAction('p1', refs, 'view=skus&sku=A')).toEqual({ card: true, label: 'Open the exception', href: '/fulfillment/outbound/fba?view=skus&sku=A&exception=x1' })
    expect(windowAction('p2', refs, '')).toEqual({ card: true, label: 'Open the proposal', href: '/fulfillment/outbound/fba?view=proposals&proposal=x2' })
    expect(windowAction('p3', refs, '')).toEqual({ card: false, label: 'Open the booked send', href: '/fulfillment/outbound/fba?view=shipments&plan=plan-3' })
    expect(windowAction('p4', refs, '')?.label).toBe('Open the send')
    expect(windowAction('p9', refs, '')).toBeNull()
    expect(readProposalRefs(500, null)).toEqual([])
  })
})
