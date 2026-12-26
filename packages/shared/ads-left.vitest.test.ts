import { describe, expect, it } from 'vitest'
import { adsPiece, pieceLimit, type AdsPieceHow, type AdsPieceIn } from './ads-left.js'

const p = (o: Partial<AdsPieceIn> = {}): AdsPieceIn => ({ priceCents: 12200, taxPct: 22, taxInside: true, costCents: 4000, feeCents: 1830, shippingCents: null, returnsCents: null, ...o })
const amazon: AdsPieceHow = { shop: 'AMAZON', on: false }, ebay: AdsPieceHow = { shop: 'EBAY', on: false }, adsPieceToday = (x: AdsPieceIn) => pieceLimit(adsPiece(x), amazon).todayPct
describe('what is left of one piece', () => {
  it('the tax goes off first; Amazon counts against the price without it, eBay against the whole price', () => {
    expect(adsPiece(p())).toMatchObject({ taxCents: 2200, netCents: 10000, leftCents: 4170, ofNetPct: 41.7, ofPricePct: 34.2, missing: ['shipping', 'returns'] }); expect(adsPieceToday(p())).toBe(52.2)
    expect(adsPiece(p({ feeCents: 1438, shippingCents: 500 }))).toMatchObject({ leftCents: 4062, ofPricePct: 33.3, missing: ['returns'] })
  })
  it('what nobody knows is null and named, never 0', () => {
    expect(adsPiece(p({ taxPct: null }))).toMatchObject({ taxCents: null, leftCents: null, ofNetPct: null, missing: ['tax', 'shipping', 'returns'] }); expect(adsPiece(p({ taxPct: 0 })).missing).toContain('tax'); expect(adsPiece(p({ costCents: 0 }))).toMatchObject({ costCents: null, leftCents: null })
    expect(adsPiece(p({ returnsCents: 0 }))).toMatchObject({ returnsCents: null }); expect(adsPiece(p({ returnsCents: 300 }))).toMatchObject({ returnsCents: 300, leftCents: 3870, missing: ['shipping'] }); expect(adsPieceToday(p({ costCents: null }))).toBeNull()
  })
  it('a market whose prices have no tax inside has none to take off', () => expect(adsPiece(p({ taxInside: false, taxPct: null }))).toMatchObject({ taxCents: 0, leftCents: 6370, missing: ['shipping', 'returns'] }))
  it('a piece that loses money before any ad may cost 0, and the loss is still said', () => expect(adsPiece(p({ costCents: 9000 }))).toMatchObject({ leftCents: -830, ofNetPct: 0, ofPricePct: 0 }))
  it('the true number is never higher than the one of today', () => { for (let i = 0; i < 400; i++) { const x = p({ priceCents: 500 + ((i * 7919) % 40000), costCents: 100 + ((i * 104729) % 15000), feeCents: (i * 1299709) % 6000, taxPct: 4 + (i % 23) }), a = adsPiece(x), b = adsPieceToday(x); expect(a.ofNetPct!, JSON.stringify(x)).toBeLessThanOrEqual(b!); expect(a.ofPricePct!).toBeLessThanOrEqual(b!) } })
  it('for ads: both numbers by the formula of the engines, the one in force and why', () => {
    expect(pieceLimit(adsPiece(p()), amazon)).toEqual({ todayPct: 52.2, withoutTaxPct: 41.7, inForce: 'today', held: 'off' }); expect(pieceLimit(adsPiece(p()), ebay)).toEqual({ todayPct: 52.2, withoutTaxPct: 34.2, inForce: 'today', held: 'off' })
    expect(pieceLimit(adsPiece(p()), { ...amazon, on: true })).toMatchObject({ inForce: 'today', held: 'not_proven' }); expect(pieceLimit(adsPiece(p()), { ...amazon, on: true, counts: 'without_tax' })).toMatchObject({ withoutTaxPct: 41.7, inForce: 'without_tax', held: null }); expect(pieceLimit(adsPiece(p()), { ...amazon, on: true, counts: 'with_tax' })).toMatchObject({ withoutTaxPct: 34.2, held: null })
    expect(pieceLimit(adsPiece(p({ taxPct: null })), amazon)).toEqual({ todayPct: 52.2, withoutTaxPct: null, inForce: 'today', held: 'no_rate' }); expect(pieceLimit(adsPiece(p({ costCents: null })), amazon)).toEqual({ todayPct: null, withoutTaxPct: null, inForce: 'today', held: 'no_rate' })
  })
})
