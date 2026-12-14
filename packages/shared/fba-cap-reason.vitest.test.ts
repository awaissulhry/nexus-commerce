import { describe, expect, it } from 'vitest'
import { fbaCapDay, fbaCapReason, type FbaCapInput } from './fba-cap-reason.js'

const own = (available: number, floorUnits = 0, inOpenDrafts = 0) => ({ from: 'IT-MAIN', available, inOpenDrafts, floorUnits, floorDays: 14 })
const base = (over: Partial<FbaCapInput> = {}): FbaCapInput => ({ need: 92, own: own(500), ...over })
const PO = { poId: 'po1', poNumber: 'PO-2662', inboundId: null, eta: '2026-12-18', units: 60 }

describe('fbaCapReason', () => {
  it('no cap: the line sends its need → null', () => {
    expect(fbaCapReason(base({ sends: 92 }))).toBeNull()
    expect(fbaCapReason(base())).toBeNull()
    expect(fbaCapReason(base({ need: 0, own: own(0) }))).toBeNull()
    // Case only rounded up sends more than the need: not capped.
    expect(fbaCapReason(base({ need: 90, sends: 96 }))).toBeNull()
  })

  it('OWN_STOCK: the board line (0 free, the floor kept, PO-2662 refills)', () => {
    const cap = fbaCapReason(base({ own: own(0, 44), sends: 0, refill: PO }))
    expect(cap).toEqual({
      cappedTo: 0, need: 92,
      reasons: [{ code: 'OWN_STOCK', units: 92, words: 'Capped by own stock: IT-MAIN has 0 free (the 14 d floor is kept for own channels). PO-2662 lands 18 Dec (60).' }],
      refill: { ...PO, words: 'PO-2662 lands 18 Dec (60)' },
    })
  })

  it('OWN_STOCK counts the open drafts from the warehouse', () => {
    const cap = fbaCapReason(base({ own: own(60, 0, 36), sends: 24 }))
    expect(cap?.reasons).toEqual([{ code: 'OWN_STOCK', units: 68, words: 'Capped by own stock: IT-MAIN has 24 free.' }])
    expect(cap?.refill).toBeNull()
  })

  it('OWN_FLOOR: stock is there, the floor keeps part of it', () => {
    const cap = fbaCapReason(base({ need: 55, own: own(68, 44), sends: 24, refill: { ...PO, poNumber: 'PO-2671', eta: null, units: 240 } }))
    expect(cap?.cappedTo).toBe(24)
    expect(cap?.reasons).toEqual([{ code: 'OWN_FLOOR', units: 31, words: 'Own floor caps it: IT-MAIN keeps 44 for own channels (14 d floor), so 24 may go. PO-2671 has no date yet (240).' }])
    expect(cap?.refill?.words).toBe('PO-2671 has no date yet (240)')
  })

  it('SKU_LIMIT, also what is left after the first From', () => {
    expect(fbaCapReason(base({ skuLimit: { max: 60, left: 60 }, sends: 60 }))?.reasons)
      .toEqual([{ code: 'SKU_LIMIT', units: 32, words: 'Capped at 60 units per SKU.' }])
    expect(fbaCapReason(base({ skuLimit: { max: 60, left: 30 }, sends: 30 }))?.reasons[0].words).toBe('Capped at 60 units per SKU (30 left after the first From).')
  })

  it('SEND_LIMIT', () => {
    const cap = fbaCapReason({ need: 12_000, own: own(20_000), sendLimit: 10_000, sends: 10_000 })
    expect(cap?.reasons).toEqual([{ code: 'SEND_LIMIT', units: 2_000, words: 'A send takes at most 10000 units of one SKU.' }])
  })

  it('DAY_UNITS', () => {
    const cap = fbaCapReason(base({ dayUnits: { max: 300, left: 26 }, sends: 26 }))
    expect(cap?.reasons).toEqual([{ code: 'DAY_UNITS', units: 66, words: 'Cut by the daily cap: the business sends at most 300 units a day, 26 were left.' }])
  })

  it('CASE_ROUNDING', () => {
    const cap = fbaCapReason(base({ need: 55, sends: 48, cases: [{ unitsPerCase: 24, cases: 2 }] }))
    expect(cap?.reasons).toEqual([{ code: 'CASE_ROUNDING', units: 7, words: 'Whole cases only (2 × 24 = 48): 7 units do not make a whole case.' }])
  })

  it('several at once: each takes only what the ones before left, the units add up to need − cappedTo', () => {
    const cap = fbaCapReason({
      need: 200, own: own(150, 20, 10), skuLimit: { max: 100, left: 100 }, sendLimit: 10_000, dayUnits: { max: 300, left: 80 },
      sends: 72, cases: [{ unitsPerCase: 24, cases: 3 }], refill: PO,
    })
    expect(cap?.reasons.map((r) => [r.code, r.units])).toEqual([
      ['OWN_STOCK', 60], ['OWN_FLOOR', 20], ['SKU_LIMIT', 20], ['DAY_UNITS', 20], ['CASE_ROUNDING', 8],
    ])
    expect(cap!.reasons.reduce((n, r) => n + r.units, 0)).toBe(200 - cap!.cappedTo)
    // The refill goes on the last own reason only.
    expect(cap?.reasons[0].words).toBe('Capped by own stock: IT-MAIN has 140 free.')
    expect(cap?.reasons[1].words).toMatch(/so 120 may go\. PO-2662 lands 18 Dec \(60\)\.$/)
    expect(cap?.refill?.poNumber).toBe('PO-2662')
  })

  it('a refill is only named when own stock is short', () => {
    const cap = fbaCapReason(base({ skuLimit: { max: 60, left: 60 }, sends: 60, refill: PO }))
    expect(cap?.refill).toBeNull()
    expect(cap?.reasons[0].words).toBe('Capped at 60 units per SKU.')
  })

  it('an inbound refill without a PO number', () => {
    const cap = fbaCapReason(base({ own: own(0), sends: 0, refill: { poId: null, poNumber: null, inboundId: 'in1', eta: '2027-01-09', units: 108 } }))
    expect(cap?.refill?.words).toBe('An inbound lands 9 Jan (108)')
  })

  it('fbaCapDay', () => {
    expect(fbaCapDay('2026-12-18')).toBe('18 Dec')
    expect(fbaCapDay('2027-01-09T00:00:00.000Z')).toBe('9 Jan')
  })
})
