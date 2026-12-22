import { describe, expect, it } from 'vitest'

import type { FbaPlanCapacity, FbaSendSku } from '@nexus/shared/fba-send'
import { FBA_SEND_DEFAULTS } from '@nexus/shared/fba-send-qty'
import type { SupplyStatus } from '@nexus/shared/supply-status'

import type { FbaSkuRow } from '../views/skus/skusModel'
import {
  adviceWords, capLines, capTag, capacityBars, capacityFresh, capacityHint, capacityNotes, cartonsWords, changeWords, factsUrl, fullWords, needLine, noMoreLabel, ownersWords, qtyRows, readAgesWords, skuNeed, stepOf,
  steppedLine, supplyWords, typedLine, whySteps, whyTitle,
} from './sendQuantitiesModel'

/** FBA v3 FW-28 — the Quantities step (board F50, IT restock 12-15: GALE-JKT-GRY-M needs 87, sends 4 × 24). */

const NOW = Date.parse('2026-12-14T09:42:00Z')
const S = FBA_SEND_DEFAULTS // L 9 · SD 7 · C 35 = 51 d · keep-back 14 d

const CAPACITY: FbaPlanCapacity = {
  market: 'IT', month: '2026-12', stale: false, staleDays: 13, fits: true, words: 'Fits the capacity left in IT 2026-12: APPAREL',
  types: [
    { type: 'APPAREL', needM3: 0.6, limitM3: 14, atAmazonM3: 9.1, bookedM3: 1.3, leftM3: 3.6, unknown: null },
    { type: 'STANDARD', needM3: 0.8, limitM3: 4.5, atAmazonM3: 3.2, bookedM3: 0, leftM3: 1.3, unknown: null },
    { type: 'FOOTWEAR', needM3: 0, limitM3: 2, atAmazonM3: 0, bookedM3: 0, leftM3: 2, unknown: null },
  ],
}

const basis = {
  method: 'SEASON_AVG' as const, forecastState: 'STALE' as const, forecastAt: '2026-12-14T01:00:00Z', windowDays: 30, oosDaysCorrected: 6,
  trailingDaily: 2.6, seasonFactor: 1.2, dailyDemand: 3.12, fbaShare: 0.78, fbaShareFrom: 'ORDERS' as const, fbaDailyDemand: 2.4336,
  coverTargetDays: 51, words: '2.6 a day on Amazon IT over the last 30 d, 6 out-of-stock days left out · season × 1.20 → 3.1 a day',
}
const fact = (over: Partial<FbaSkuRow> = {}): FbaSkuRow => ({
  productId: 'gry', sku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', thumbnailUrl: null,
  fbaAvailable: 8, fbaInTransit: 0, fbaInTransitStale: false, inOpenPlans: 30, inDrafts: 96, inOpenPlansOrDrafts: 126, speed: 2.4336,
  fbaCover: 3, band: 'CRITICAL', need: 0, keepBack: 43, warehouseFree: 121, ours: null, limitedBy: null, skip: null, flags: [], steps: [], basis,
  amazonSays: { qty: 80, market: 'IT', daysOfSupply: 3, asOf: '2026-12-14T07:42:00Z' }, sendQty: 0,
  amazonInTransit: 0, markedShipped: 0, fromAvailable: 260, fromFreeSealed: [{ unitsPerCase: 24, cases: 10 }], inOpenDraftsFromHere: 96, ownChannelsPerDay: 3,
  ...over,
})
const sku = (over: Partial<FbaSendSku> = {}): FbaSendSku => ({
  productId: 'gry', sku: 'GALE-JKT-GRY-M', msku: 'GALE-JKT-GRY-M', name: 'GALE jacket grey M', caseSizes: [{ unitsPerCase: 24, case: null }],
  unitWeightKg: 1.1, unit: null, onHand: 260, free: 260, freeSealed: [{ unitsPerCase: 24, cases: 10 }], freeLoose: 20,
  prepOwner: 'SELLER', labelOwner: 'SELLER', openPlanUnits: 0, ...over,
})
const status = (level: SupplyStatus['level'], which: 'OWN' | 'FBA' | 'BOTH', own: number | null, fba: number | null) =>
  ({ level, where: { which }, coverDays: { own, fba } }) as unknown as SupplyStatus

describe('the need, with this draft given back', () => {
  it('reads F50: need 87, IT-MAIN has 260, keeps 43 → 217 free', () => {
    const n = skuNeed(fact(), S, 96)
    expect(n).toMatchObject({ need: 87, others: 30, has: 260, free: 217, gross: 125 })
  })
  it('counts the draft in when it was not saved yet', () => {
    expect(skuNeed(fact({ inOpenPlansOrDrafts: 30, inOpenDraftsFromHere: 0 }), S, 0).need).toBe(87)
  })
})

describe('the waterfall', () => {
  it('runs forecast, season, FBA share, at Amazon, on the way, open plans to = Need, then the cases sent', () => {
    const n = skuNeed(fact(), S, 96)
    const steps = whySteps(fact(), n, S, { productId: 'gry', cases: [{ unitsPerCase: 24, cases: 4 }], looseUnits: 0 }, NOW)
    expect(steps.map((x) => x.label)).toEqual([
      'Forecast · 51 d × 2.6 a day (6 out-of-stock days left out)',
      '+ Season · December × 1.20',
      '× FBA share of sales 78 % (the rest sells from own stock)',
      '− At Amazon now', '− On the way to Amazon', '− In open plans', '= Need', 'Whole cases · 4 × 24 (round up)',
    ])
    // The steps add up to the need, and the last bar is what we send.
    const running = steps.slice(0, 6).reduce((sum, x) => (x.kind === 'start' ? (x.amount ?? 0) : sum + (x.amount ?? 0)), 0)
    expect(running).toBe(87)
    expect(steps.find((x) => x.id === 'need')?.amount).toBe(87)
    expect(steps.at(-1)).toMatchObject({ kind: 'start', amount: 96, tone: 'good' })
  })
  it('never goes below 0, and without a basis starts at the speed', () => {
    const f = fact({ basis: undefined, fbaAvailable: 400 })
    const n = skuNeed(f, S, 96)
    const steps = whySteps(f, n, S, undefined, NOW)
    expect(steps[0].label).toBe('Speed · 51 d × 2.4 a day')
    expect(steps.map((x) => x.id)).toContain('floor')
    expect(steps.find((x) => x.id === 'need')?.amount).toBe(0)
    expect(steps.at(-1)).toMatchObject({ label: '= Send', amount: 0 })
  })
  it('names the row', () => expect(whyTitle({ units: 96, sku: 'GALE-JKT-GRY-M' })).toBe('Why 96 · GALE-JKT-GRY-M'))
})

describe('editing', () => {
  it('moves one case of the biggest size a press; a SKU without cases one unit', () => {
    expect(stepOf(sku())).toBe(24)
    expect(steppedLine({ productId: 'gry', cases: [{ unitsPerCase: 24, cases: 2 }], looseUnits: 4 }, sku(), 1))
      .toEqual({ productId: 'gry', cases: [{ unitsPerCase: 24, cases: 3 }], looseUnits: 4 })
    expect(steppedLine({ productId: 'gry', cases: [], looseUnits: 4 }, sku(), -1)).toEqual({ productId: 'gry', cases: [], looseUnits: 0 })
    expect(steppedLine(undefined, sku({ caseSizes: [] }), 1)).toEqual({ productId: 'gry', cases: [], looseUnits: 1 })
  })
  it('rounds a typed number to whole cases (72 → 3 × 24, 52 → 2 × 24), never past what is free', () => {
    expect(typedLine(72, sku())).toEqual({ productId: 'gry', cases: [{ unitsPerCase: 24, cases: 3 }], looseUnits: 0 })
    expect(typedLine(52, sku()).cases).toEqual([{ unitsPerCase: 24, cases: 2 }])
    expect(typedLine(0, sku())).toEqual({ productId: 'gry', cases: [], looseUnits: 0 })
    // No sealed case free: loose, capped at free.
    expect(typedLine(30, sku({ caseSizes: [], freeSealed: [], free: 20 }))).toEqual({ productId: 'gry', cases: [], looseUnits: 20 })
  })
  it('writes the cartons', () => {
    expect(cartonsWords({ cases: [{ unitsPerCase: 24, cases: 2 }], looseUnits: 4 })).toBe('2 × 24 + 4 loose')
    expect(cartonsWords({ cases: [{ unitsPerCase: 6, cases: 1 }], looseUnits: 3 })).toBe('1 × 6 + 3 loose')
    expect(cartonsWords(undefined)).toBe('—')
  })
  it('says what changed', () => {
    const w = changeWords({ productId: 'blk', sku: 'GALE-JKT-BLK-L', from: 52, to: 72, prev: { productId: 'blk', cases: [], looseUnits: 52 } },
      { productId: 'blk', cases: [{ unitsPerCase: 24, cases: 3 }], looseUnits: 0 }, undefined)
    expect(w).toEqual({ title: 'You changed GALE-JKT-BLK-L from 52 to 72', text: 'Rounded to whole cases (3 × 24). Caps checked again: still inside.' })
  })
})

describe('caps', () => {
  // AIREON vest: needs 55, IT-MAIN has 60 and keeps 36 for own channels → 24 may go.
  const vest = fact({ productId: 'vest', sku: 'AIREON-VEST-YEL-L', speed: 1.5, fbaAvailable: 10, inOpenPlansOrDrafts: 24, basis: undefined, fromAvailable: 60, keepBack: 36, inOpenDraftsFromHere: 24 })
  it('tags a send the own floor holds back', () => {
    const n = skuNeed(vest, S, 24)
    expect(n).toMatchObject({ need: 67, free: 24 })
    expect(capTag(n, vest, S, 'IT-MAIN', 24)).toBe('Capped · own floor')
    expect(capTag(n, vest, S, 'IT-MAIN', 0)).toBeNull()
    expect(capTag(skuNeed(fact(), S, 96), fact(), S, 'IT-MAIN', 96)).toBeNull()
  })
  it('lists the own stock floor, this month’s capacity and the limit a SKU', () => {
    const lines = capLines(fact(), skuNeed(fact(), S, 96), S, 'IT-MAIN', 96, { capacity: CAPACITY, fresh: true, skuUnitsLimit: 120 })
    expect(lines[0]).toEqual({ id: 'floor', title: 'Own stock floor', capping: false, text: 'IT-MAIN has 260, keeps 43 (14 d of own sales) → 217 free · not capping' })
    // Other drafts send 24 of the 15 there: said, never "has 0".
    const held = fact({ fromAvailable: 15, inOpenDraftsFromHere: 24, keepBack: 37 })
    expect(capLines(held, skuNeed(held, S, 0), S, 'IT-MAIN', 0, { capacity: CAPACITY, fresh: true, skuUnitsLimit: 120 })[0].text).toBe('IT-MAIN has 15, 24 in other drafts, keeps 37 (14 d of own sales) → 0 free · not capping')
    expect(lines.slice(1).map((l) => [l.title, l.text, l.capping])).toEqual([
      ['Capacity', 'Apparel 0.6 m³ of the 3.6 m³ left this month · Standard-size 0.8 m³ of the 1.3 m³ left this month · not capping', false],
      ['Max a SKU', '96 of 120 · not capping', false],
    ])
    const of = (caps: Parameters<typeof capLines>[5], units = 96) => capLines(fact(), skuNeed(fact(), S, 96), S, 'IT-MAIN', units, caps).slice(1).map((l) => [l.text, l.capping])
    expect(of({ capacity: { ...CAPACITY, fits: false }, fresh: true, skuUnitsLimit: 120 }, 144)).toEqual([[expect.stringContaining('does not fit'), true], ['144 of 120 · over: Auto leaves it to a person', true]])
    expect(of({ capacity: CAPACITY, fresh: false, skuUnitsLimit: 120 })[0]).toEqual(['Counted again when the draft is saved.', null])
    expect(of({ capacity: null, fresh: true, skuUnitsLimit: null })).toEqual([['The capacity of this month could not be read for this draft.', null], ['The limit could not be read.', null]])
  })
  it('draws one bar per storage type the send needs: left = after this send', () => {
    const bars = capacityBars(CAPACITY)
    expect(bars.map((b) => [b.title, `${b.before}${b.send}${b.after}`])).toEqual([
      ['Capacity · Apparel (December)', '9.1 at Amazon · 1.3 booked · 0.6 this send · 3.0 m³ left of 14.0'],
      ['Capacity · Standard-size (December)', '3.2 at Amazon · 0.8 this send · 0.5 m³ left of 4.5'],
    ])
    const over = capacityBars({ ...CAPACITY, fits: false, types: [{ ...CAPACITY.types[1], needM3: 1.5 }] })[0]
    expect([over.over, over.after, over.max]).toEqual([true, ' · 0.2 m³ over 4.5', 4.7])
    expect(capacityBars({ ...CAPACITY, types: [{ ...CAPACITY.types[0], needM3: 0.04 }] })[0].send).toBe('0.04 this send')
  })
  it('a number Nexus does not have is said, never drawn', () => {
    const none = { ...CAPACITY, month: null, fits: null, types: [], words: 'No capacity typed for IT this month' }
    expect([capacityBars(none), capacityNotes(none), capacityHint(none, true)]).toEqual([[], ['No capacity typed for IT this month.'], 'capacity not known'])
    // Not known for every type (the real server's answer for a SKU without a size): its sentence once, not once per type.
    const unknown = 'the send: GALE-JKT-GRY-M has no unit size'
    const part = { ...CAPACITY, fits: null, words: 'Capacity left in IT 2026-12 not known: GALE-JKT-GRY-M has no unit size', types: CAPACITY.types.map((t) => ({ ...t, needM3: null, unknown })) }
    expect([capacityBars(part), capacityNotes(part)]).toEqual([[], ['Capacity left in IT 2026-12 not known: GALE-JKT-GRY-M has no unit size.']])
    expect(capacityNotes({ ...part, fits: false })).toEqual(['Apparel, Standard-size, Footwear: the send: GALE-JKT-GRY-M has no unit size.'])
    expect(capacityNotes(CAPACITY)).toEqual([])
    expect([capacityHint(CAPACITY, true), capacityHint({ ...CAPACITY, fits: false }, true), capacityHint(CAPACITY, false)]).toEqual(['fits December capacity', 'over December capacity', 'capacity: not counted for this change yet'])
  })
  it('knows when the units typed are not the ones the server counted', () => {
    const saved = [{ productId: 'a', quantity: 96 }, { productId: 'b', quantity: 0 }] as unknown as Parameters<typeof capacityFresh>[0]
    expect(capacityFresh(saved, new Map([['a', 96]]))).toBe(true)
    expect(capacityFresh(saved, new Map([['a', 72]]))).toBe(false)
    expect(capacityFresh(saved, new Map([['a', 96], ['b', 6]]))).toBe(false)
  })
  it('gives Amazon’s advice beside ours', () => {
    expect(adviceWords(fact(), NOW)).toBe('80 units (Restock report IT, read 2 h ago). Shown beside ours; it never sets the number.')
    expect(adviceWords(fact({ amazonSays: null }), NOW)).toMatch(/^No fresh Restock report row/)
  })
})

describe('rows and the strip', () => {
  it('builds a row from the draft, the forecast numbers and the supply status', () => {
    const rows = qtyRows({
      skus: [sku()], lines: { gry: { productId: 'gry', cases: [{ unitsPerCase: 24, cases: 4 }], looseUnits: 0 } },
      facts: new Map([['gry', fact()]]), settings: S, savedAtRead: new Map([['gry', 96]]),
      supply: new Map([['gry', status('CRITICAL', 'FBA', 40, 3)]]), baseline: new Map([['gry', 72]]), from: 'IT-MAIN',
    })
    expect(rows[0]).toMatchObject({ need: 87, use: null, units: 96, step: 24, cartons: '4 × 24', cap: null, was: 72, supply: { level: 'CRITICAL', words: 'FBA 3 d' } })
  })
  it('an Amazon number that was not read gives its reason, not a need', () => {
    const f = { ...fact(), skip: { code: 'AMAZON_NOT_READ' as const, words: 'Amazon number not read: two seller SKUs' } }
    const rows = qtyRows({ skus: [sku()], lines: {}, facts: new Map([['gry', f]]), settings: S, savedAtRead: new Map(), supply: new Map(), baseline: new Map(), from: 'IT-MAIN' })
    expect(rows[0]).toMatchObject({ need: null, notRead: 'Amazon number not read: two seller SKUs', cap: null })
  })
  it('a line below the need offers the WHOLE line that fills it ("Need 25 · Use 25"), never what is missing', () => {
    const jacket = sku({ productId: 'jkt', sku: 'GALE-BLK-L', caseSizes: [], free: 31, freeSealed: [], freeLoose: 31 })
    const f = fact({ productId: 'jkt', sku: 'GALE-BLK-L', speed: 25 / 51, fbaAvailable: 0, inOpenPlans: 0, inDrafts: 4, inOpenPlansOrDrafts: 4, keepBack: 0, fromAvailable: 31, fromFreeSealed: [], inOpenDraftsFromHere: 4 })
    const base = { skus: [jacket], facts: new Map([['jkt', f]]), settings: S, savedAtRead: new Map([['jkt', 4]]), supply: new Map(), baseline: new Map(), from: 'IT-MAIN' }
    const line = (looseUnits: number) => ({ jkt: { productId: 'jkt', cases: [], looseUnits } })
    // The draft holds 4 of them already: the need (25) has them given back, so the line becomes 25, not 21 or 29.
    expect(qtyRows({ ...base, lines: line(4) })[0].use).toEqual({ words: 'Need 25 · Use 25', units: 25, line: { productId: 'jkt', cases: [], looseUnits: 25 } })
    expect(qtyRows({ ...base, lines: line(25) })[0].use).toBeNull()
    expect(qtyRows({ ...base, lines: line(30) })[0].use).toBeNull()
    // Less free than the need: it offers what can go.
    expect(qtyRows({ ...base, lines: line(4), facts: new Map([['jkt', { ...f, fromAvailable: 19 }]]) })[0].use).toMatchObject({ words: 'Need 25 · Use 19', units: 19 })
    // Amazon's number was not read: no need, so nothing to offer.
    expect(qtyRows({ ...base, lines: line(4), facts: new Map([['jkt', { ...f, skip: { code: 'AMAZON_NOT_READ' as const, words: 'x' } }]]) })[0].use).toBeNull()
  })
  it('a SKU added in the window comes in with its need, not with 0', () => {
    const jacket = sku({ productId: 'jkt', caseSizes: [], free: 31, freeSealed: [] })
    const f = fact({ productId: 'jkt', speed: 25 / 51, fbaAvailable: 0, inOpenPlans: 0, inDrafts: 0, inOpenPlansOrDrafts: 0, keepBack: 0, fromAvailable: 31, fromFreeSealed: [], inOpenDraftsFromHere: 0 })
    expect(needLine(jacket, f, S, 0)).toEqual({ productId: 'jkt', cases: [], looseUnits: 25 })
    // Not read, or no need: 0 units, typed by hand.
    expect(needLine(jacket, null, null, 0)).toEqual({ productId: 'jkt', cases: [], looseUnits: 0 })
  })
  it('who preps and labels, in one line', () => {
    expect(ownersWords({ prepOwner: 'SELLER', labelOwner: 'SELLER' })).toBe('We prep and label')
    expect(ownersWords({ prepOwner: 'AMAZON', labelOwner: 'AMAZON' })).toBe('Amazon preps and labels, for a fee')
    expect(ownersWords({ prepOwner: 'SELLER', labelOwner: 'AMAZON' })).toBe('We prep, Amazon labels for a fee')
    expect(ownersWords({ prepOwner: 'AMAZON', labelOwner: 'SELLER' })).toBe('Amazon preps for a fee, we label')
  })
  it('says why + is held at the units free at From (never a silent disabled +)', () => {
    expect(fullWords(24, 24, 'IT-MAIN')).toBe('All 24 free at IT-MAIN')
    expect(fullWords(12, 10, 'IT-MAIN')).toBe('Only 10 free at IT-MAIN')
    expect(fullWords(0, 0, 'IT-MAIN')).toBe('None free at IT-MAIN')
    expect(fullWords(12, 24, 'IT-MAIN')).toBeNull()
    expect(noMoreLabel('IT-MAIN')).toBe('No more free at IT-MAIN')
    const base = { lines: {}, facts: null, settings: null, savedAtRead: new Map<string, number>(), supply: new Map(), baseline: new Map<string, number>(), from: 'IT-MAIN' }
    const at = qtyRows({ ...base, skus: [sku({ caseSizes: [], free: 24 })], lines: { gry: { productId: 'gry', cases: [], looseUnits: 24 } } })[0]
    expect(at).toMatchObject({ units: 24, max: 24, step: 1, full: 'All 24 free at IT-MAIN' })
    expect(qtyRows({ ...base, skus: [sku({ free: 260 })] })[0].full).toBeNull()
  })
  it('shows — without the forecast numbers', () => {
    const rows = qtyRows({ skus: [sku()], lines: {}, facts: null, settings: null, savedAtRead: new Map(), supply: new Map(), baseline: new Map(), from: 'IT-MAIN' })
    expect(rows[0]).toMatchObject({ need: null, use: null, units: 0, supply: null, was: null })
  })
  it('writes the supply cover', () => {
    expect(supplyWords(status('LOW', 'BOTH', 12, 20))).toBe('both 12 d')
    expect(supplyWords(status('OUT', 'FBA', 30, null))).toBe('FBA new')
    expect(supplyWords(status('LOW', 'OWN', 9, 3))).toBe('own 9 d')
  })
})

describe('reads', () => {
  it('asks for the draft’s From and market', () => expect(factsUrl('IT-MAIN', 'IT')).toBe('/api/fulfillment/replenishment/fba?from=IT-MAIN&market=IT'))
  it('says how old the forecast and the FBA stock are', () => {
    expect(readAgesWords([fact()], '2026-12-14T00:40:00Z', 'Europe/Rome')).toBe('Forecast read 02:00 · FBA stock read 01:40')
    // A part not read says so, the other still shows.
    expect(readAgesWords([fact()], null, 'Europe/Rome')).toBe('Forecast read 02:00 · FBA stock not read yet')
    expect(readAgesWords([fact({ basis: undefined })], '2026-12-14T00:40:00Z', 'Europe/Rome')).toBe('No forecast for these SKUs yet · FBA stock read 01:40')
    expect(readAgesWords([fact({ basis: undefined })], null)).toBe('No forecast for these SKUs yet · FBA stock not read yet')
  })
})
