import { describe, expect, it } from 'vitest'
import {
  FBA_SEND_DEFAULTS,
  fbaOverridesOf,
  fbaRuleSettings,
  fbaTargetDays,
  fbaBand,
  fbaCover,
  fbaInTransit,
  fbaKeepBack,
  fbaNeed,
  fbaPack,
  fbaSendQty,
  fbaSendSettingsOf,
  fbaSkuNeed,
  fbaUse,
  fbaWarehouseFree,
  type FbaSendQtyInput,
} from './fba-send-qty'

const S = { ...FBA_SEND_DEFAULTS }
const row = (over: Partial<FbaSendQtyInput>): FbaSendQtyInput => ({
  fbaAvailable: 0, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0,
  speed: 0, ownChannelsPerDay: 0, fromAvailable: 0, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false,
  settings: S, ...over,
})

describe('R08 sample rows give R08 numbers (FBA cover)', () => {
  // [sku, FBA available, in transit counted, speed, R08 cover]
  const rows: Array<[string, number, number, number, number]> = [
    ['AIREON-VEST-YEL-L', 124, 24, 5.4, 27],
    ['GALE-JKT-BLK-L', 12, 10, 1.2, 18],
    ['GALE-JKT-BLK-M', 11, 0, 5, 2],
    ['GALE-JKT-BLK-S', 156, 0, 4.5, 34],
    ['MOSS-BOOT-BRN-44', 249, 0, 3.5, 71],
  ]
  for (const [sku, available, inTransit, speed, cover] of rows) {
    it(`${sku}: floor((${available} + ${inTransit}) ÷ ${speed}) = ${cover} d`, () => {
      expect(fbaCover({ available, inTransit, speed })).toBe(cover)
      expect(fbaSendQty(row({ fbaAvailable: available, amazonInTransit: inTransit, speed })).fbaCover).toBe(cover)
    })
  }

  it('AIREON-VEST-YEL-L in full: 124 + 24 in transit, 12 in a draft, speed 5.4 → cover 27 d, need 116, capped by IT-MAIN 15', () => {
    const r = fbaSendQty(row({ fbaAvailable: 124, amazonInTransit: 24, inDrafts: 12, speed: 5.4, fromAvailable: 15 }))
    expect(r.fbaCover).toBe(27)
    expect(r.fbaInTransit).toBe(24)
    expect(r.inOpenPlansOrDrafts).toBe(12)
    expect(r.need).toBe(276 - 124 - 24 - 12)
    expect(r.ours).toEqual({ cases: [], looseUnits: 15, units: 15 })
    expect(r.limitedBy).toBe('WAREHOUSE')
    expect(r.band).toBe('OK')
    expect(r.steps.length).toBe(5)
  })

  it('plan and draft units are NOT in cover (R-14), only taken off the need', () => {
    const without = fbaSendQty(row({ fbaAvailable: 12, amazonInTransit: 10, speed: 1.2 }))
    const withPlans = fbaSendQty(row({ fbaAvailable: 12, amazonInTransit: 10, speed: 1.2, inOpenPlans: 3, inDrafts: 4 }))
    expect(withPlans.fbaCover).toBe(without.fbaCover)
    expect(without.need - withPlans.need).toBe(7)
    expect(withPlans.inOpenPlans).toBe(3)
    expect(withPlans.inDrafts).toBe(4)
  })
})

describe('FBA in transit', () => {
  it('is the bigger of Amazon and marked shipped, never the sum', () => {
    expect(fbaInTransit({ amazonUnits: 24, markedShipped: 30 })).toBe(30)
    expect(fbaInTransit({ amazonUnits: 24, markedShipped: 10 })).toBe(24)
    expect(fbaSendQty(row({ amazonInTransit: 24, markedShipped: 24 })).fbaInTransit).toBe(24)
  })

  it('stale Amazon inbound (> 48 h) skips the SKU with a reason; cover still shows without it', () => {
    // XAVIA-HLM-WHT-S: 101 at FBA, 30 inbound stale (not counted), speed 2.7 → cover 37 d.
    const r = fbaSendQty(row({ fbaAvailable: 101, amazonInTransit: 0, amazonInTransitStale: true, speed: 2.7, fromAvailable: 50 }))
    expect(r.fbaCover).toBe(37)
    expect(r.ours).toBeNull()
    expect(r.skip?.code).toBe('INBOUND_STALE')
    expect(r.skip?.words).toMatch(/48 h/)
    expect(r.fbaInTransitStale).toBe(true)
  })
})

describe('the last Amazon read gave no number to trust', () => {
  it('skips the SKU first, with the reason\'s own words', () => {
    const r = fbaSendQty(row({ speed: 2.7, fromAvailable: 50, amazonNotRead: 'TWO_SKUS', amazonInTransitStale: true }))
    expect(r).toMatchObject({ ours: null, limitedBy: null, amazonNotRead: 'TWO_SKUS', skip: { code: 'AMAZON_NOT_READ', words: 'Amazon number not read: two seller SKUs' } })
    expect(fbaSendQty(row({ speed: 2.7, fromAvailable: 50, amazonNotRead: 'PART' })).skip?.words).toBe('Amazon number is only a part: two seller SKUs')
  })
  it('a read SKU has no mark', () => { expect(fbaSendQty(row({ speed: 1 }))).not.toHaveProperty('amazonNotRead') })
})

describe('need, keep-back and the warehouse', () => {
  it('need = ceil(v × (L + SD + C)) − available − in transit − plans/drafts, never below 0', () => {
    expect(fbaNeed({ speed: 1.2, available: 0, inTransit: 0, inPlansOrDrafts: 0, settings: S })).toBe(Math.ceil(1.2 * 51))
    expect(fbaNeed({ speed: 1, available: 100, inTransit: 0, inPlansOrDrafts: 0, settings: S })).toBe(0)
    expect(fbaNeed({ speed: 0, available: 0, inTransit: 0, inPlansOrDrafts: 0, settings: S })).toBe(0)
  })

  it('keep-back = own channels a day × keep-back days, rounded up; W never below 0', () => {
    expect(fbaKeepBack({ ownChannelsPerDay: 0.5, keepBackDays: 14 })).toBe(7)
    expect(fbaKeepBack({ ownChannelsPerDay: 0.3, keepBackDays: 14 })).toBe(5)
    expect(fbaWarehouseFree({ fromAvailable: 40, inOpenDraftsFromHere: 6, keepBack: 7 })).toBe(27)
    expect(fbaWarehouseFree({ fromAvailable: 5, inOpenDraftsFromHere: 6, keepBack: 7 })).toBe(0)
  })

  it('no Amazon sales: no cover, need 0, flagged', () => {
    const r = fbaSendQty(row({ fbaAvailable: 10, fromAvailable: 100 }))
    expect(r.fbaCover).toBeNull()
    expect(r.band).toBeNull()
    expect(r.need).toBe(0)
    expect(r.ours?.units).toBe(0)
    expect(r.flags.map((f) => f.code)).toEqual(['NO_AMAZON_SALES'])
  })

  it('a product sold both FBA and FBM keeps every Amazon unit and carries a flag', () => {
    const r = fbaSendQty(row({ speed: 2, fromAvailable: 500, soldFbaAndFbm: true }))
    expect(r.need).toBe(102)
    expect(r.flags.map((f) => f.code)).toEqual(['SOLD_FBA_AND_FBM'])
  })
})

describe('packing: case + loose vs case only, the warehouse cap always wins', () => {
  const sealed = [{ unitsPerCase: 10, cases: 5 }]

  it('case + loose: floor(need / c) sealed cases, the rest loose', () => {
    expect(fbaPack({ need: 37, cap: 100, freeSealed: sealed, packMode: 'CASE_AND_LOOSE', rounding: 'UP' }))
      .toEqual({ cases: [{ unitsPerCase: 10, cases: 3 }], looseUnits: 7, units: 37 })
  })

  it('case + loose uses only the sealed cases that are free', () => {
    expect(fbaPack({ need: 37, cap: 100, freeSealed: [{ unitsPerCase: 10, cases: 2 }], packMode: 'CASE_AND_LOOSE', rounding: 'UP' }))
      .toEqual({ cases: [{ unitsPerCase: 10, cases: 2 }], looseUnits: 17, units: 37 })
  })

  it('case only rounds up by default, down or nearest when set', () => {
    expect(fbaPack({ need: 37, cap: 100, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'UP' }).units).toBe(40)
    expect(fbaPack({ need: 37, cap: 100, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'DOWN' }).units).toBe(30)
    expect(fbaPack({ need: 33, cap: 100, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'NEAREST' }).units).toBe(30)
    expect(fbaPack({ need: 35, cap: 100, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'NEAREST' }).units).toBe(40)
    expect(fbaPack({ need: 37, cap: 100, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'UP' }))
      .toEqual({ cases: [{ unitsPerCase: 10, cases: 4 }], looseUnits: 0, units: 40 })
  })

  it('case only with two sizes finds the smallest total at or above the need', () => {
    const two = [{ unitsPerCase: 12, cases: 3 }, { unitsPerCase: 5, cases: 4 }]
    const p = fbaPack({ need: 28, cap: 100, freeSealed: two, packMode: 'CASE_ONLY', rounding: 'UP' })
    expect(p.units).toBe(29) // 12 + 12 + 5
    expect(p.cases).toEqual([{ unitsPerCase: 12, cases: 2 }, { unitsPerCase: 5, cases: 1 }])
  })

  it('the warehouse cap wins: up never goes past W, case + loose stops at W', () => {
    expect(fbaPack({ need: 37, cap: 35, freeSealed: sealed, packMode: 'CASE_ONLY', rounding: 'UP' }).units).toBe(30)
    expect(fbaPack({ need: 37, cap: 25, freeSealed: sealed, packMode: 'CASE_AND_LOOSE', rounding: 'UP' }))
      .toEqual({ cases: [{ unitsPerCase: 10, cases: 2 }], looseUnits: 5, units: 25 })
    expect(fbaPack({ need: 37, cap: 0, freeSealed: sealed, packMode: 'CASE_AND_LOOSE', rounding: 'UP' }).units).toBe(0)
  })

  it('loose only sends loose units up to W', () => {
    expect(fbaPack({ need: 37, cap: 20, freeSealed: sealed, packMode: 'LOOSE_ONLY', rounding: 'UP' })).toEqual({ cases: [], looseUnits: 20, units: 20 })
  })

  it('fbaSendQty: case only rounded down by the cap says CASES / WAREHOUSE; no sealed case → skipped', () => {
    const caseOnly = { ...S, packMode: 'CASE_ONLY' as const }
    const capped = fbaSendQty(row({ speed: 1, fromAvailable: 35, freeSealed: sealed, settings: caseOnly }))
    expect(capped.need).toBe(51)
    expect(capped.ours?.units).toBe(30)
    expect(capped.limitedBy).toBe('WAREHOUSE')
    const down = fbaSendQty(row({ speed: 1, fromAvailable: 500, freeSealed: [{ unitsPerCase: 10, cases: 9 }], settings: { ...caseOnly, rounding: 'DOWN' } }))
    expect(down.ours?.units).toBe(50)
    expect(down.limitedBy).toBe('CASES')
    const none = fbaSendQty(row({ speed: 1, fromAvailable: 500, settings: caseOnly }))
    expect(none.ours).toBeNull()
    expect(none.skip?.code).toBe('NO_CASE_SIZE')
  })

  it('keep-back and drafts from the same From come off W before the cap', () => {
    const r = fbaSendQty(row({ speed: 2, fromAvailable: 60, inOpenDraftsFromHere: 10, ownChannelsPerDay: 1, freeSealed: sealed }))
    expect(r.keepBack).toBe(14)
    expect(r.warehouseFree).toBe(36)
    expect(r.ours).toEqual({ cases: [{ unitsPerCase: 10, cases: 3 }], looseUnits: 6, units: 36 })
  })
})

describe('settings and bands', () => {
  it('missing or invalid stored values fall back to the defaults', () => {
    expect(fbaSendSettingsOf(null)).toEqual(FBA_SEND_DEFAULTS)
    expect(fbaSendSettingsOf({ daysToAmazon: 12, safetyDays: -1, rounding: 'SIDEWAYS', packMode: 'CASE_ONLY' }))
      .toEqual({ ...FBA_SEND_DEFAULTS, daysToAmazon: 12, packMode: 'CASE_ONLY' })
  })

  it('bands: Critical ≤ L/2, High ≤ L, reorder ≤ L + SD', () => {
    expect(fbaBand(2, S)).toBe('CRITICAL')
    expect(fbaBand(9, S)).toBe('HIGH')
    expect(fbaBand(16, S)).toBe('REORDER')
    expect(fbaBand(17, S)).toBe('OK')
  })
})

describe('fbaRuleSettings — one source of a rule’s target days', () => {
  const business = { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, keepBackDays: 14, rounding: 'UP', packMode: 'CASE_AND_LOOSE' }
  it('lays the rule’s own numbers over the business’s', () => {
    const s = fbaRuleSettings(business, { targetCoverDays: 70, packMode: 'CASE_ONLY', rounding: 'NEAREST' })
    expect(s).toEqual({ ...business, targetCoverDays: 70, packMode: 'CASE_ONLY', rounding: 'NEAREST' })
    expect(fbaTargetDays(s)).toBe(86)
    expect(fbaTargetDays(fbaRuleSettings(business, null))).toBe(51)
  })
  it('drops invalid or unknown override keys', () => {
    expect(fbaOverridesOf({ targetCoverDays: -1, safetyDays: 3.5, daysToAmazon: 400, keepBackDays: 10, packMode: 'BOX', rounding: 'DOWN', other: 1 }))
      .toEqual({ keepBackDays: 10, rounding: 'DOWN' })
    expect(fbaOverridesOf('nope')).toEqual({})
  })
  it('the calculator’s need uses the same target days', () => {
    const s = fbaRuleSettings(business, { targetCoverDays: 70 })
    const r = fbaSendQty({
      fbaAvailable: 100, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2,
      ownChannelsPerDay: 0, fromAvailable: 1000, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings: s,
    })
    expect(r.need).toBe(2 * fbaTargetDays(s) - 100)
  })
})

describe('"Need 25 · Use 25" — one SKU inside a draft that is counted in its own numbers', () => {
  // 1 a day × 51 d = 51; 26 at Amazon → needs 25. 40 at From, 6 kept back. The draft already holds 10 of it.
  const facts = { speed: 1, fbaAvailable: 26, fbaInTransit: 0, inOpenPlansOrDrafts: 10, keepBack: 6, fromAvailable: 40, inOpenDraftsFromHere: 10 }

  it('gives this draft\'s own units back: the need is the whole 25, never the 15 that are missing', () => {
    expect(fbaSkuNeed(facts, S, 10)).toMatchObject({ need: 25, others: 0, free: 34, has: 40, inDrafts: 0 })
    expect(fbaSkuNeed(facts, S, 0)).toMatchObject({ need: 15, others: 10, free: 24, inDrafts: 10 })
    expect(fbaUse(fbaSkuNeed(facts, S, 10), [{ unitsPerCase: 12, cases: 5 }], S)).toEqual({ cases: [{ unitsPerCase: 12, cases: 2 }], looseUnits: 1, units: 25 })
  })

  it('never more than is free, never more than one plan takes', () => {
    expect(fbaUse({ need: 25, free: 10 }, [], S)).toEqual({ cases: [], looseUnits: 10, units: 10 })
    expect(fbaUse({ need: 12_345, free: 50_000 }, [], S, 10_000).units).toBe(10_000)
    expect(fbaUse({ need: 25, free: 0 }, [], S).units).toBe(0)
  })
})
