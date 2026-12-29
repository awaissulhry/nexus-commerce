import { describe, expect, it } from 'vitest'
import { adsPiece, adsPieceToday, type AdsPieceIn } from './ads-left.js'

const p = (o: Partial<AdsPieceIn> = {}): AdsPieceIn => ({ priceCents: 12200, taxPct: 22, taxInside: true, costCents: 4000, feeCents: 1830, shippingCents: null, returnsCents: null, ...o })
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
})
