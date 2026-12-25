/**
 * Outbound v2 ov2/order-customs-activity — the Customs tab's words (board O09Customs): which banner, the line tags,
 * Print held with its reason, the weight words for every severity.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { customsView, kgWords, PRINT_HELD_BLOCKED, PRINT_HELD_EU, weightWords, type CustomsPreflight, type WeightCheck } from './customsModel'
import { CustomsTab } from './CustomsTab'

const weight = (over: Partial<WeightCheck> = {}): WeightCheck => ({ expectedGrams: 1950, declaredGrams: 2000, missingWeightMaster: false, variancePct: 2.6, severity: 'ok', ...over })

const pre = (over: Partial<CustomsPreflight> = {}): CustomsPreflight => ({
  shipmentId: 's1', destinationCountry: 'GB', isInternational: true, isIntraEU: false, currency: 'GBP', totalValue: 81.8,
  lines: [
    { sku: 'GALE-JKT-BLK-L', productSku: 'GALE-JKT-BLK-L', productId: 'p1', quantity: 1, unitPrice: 69.9, totalValue: 69.9, hsCode: '6201.40', originCountry: 'PK' },
    { sku: 'MOSS-KEY-OLV', productSku: 'MOSS-KEY-OLV', productId: 'p2', quantity: 2, unitPrice: 5.95, totalValue: 11.9, hsCode: null, originCountry: null },
  ],
  issues: [
    { sku: 'MOSS-KEY-OLV', severity: 'error', code: 'HS_CODE_MISSING', message: 'x' },
    { sku: 'MOSS-KEY-OLV', severity: 'warning', code: 'ORIGIN_COUNTRY_MISSING', message: 'x' },
  ],
  weightCheck: weight(),
  ready: false,
  ...over,
})

const items = [
  { id: 'i1', sku: 'GALE-JKT-BLK-L', quantity: 1, title: 'GALE Touring Jacket', variant: 'Black · L', productId: 'p1', thumbnailUrl: 'data:j' },
  { id: 'i2', sku: 'MOSS-KEY-OLV', quantity: 2, title: null, variant: 'Olive', productId: 'p2', product: { name: 'MOSS Keyring', imageUrl: null } },
]

describe('customsView: banner', () => {
  it('blocked: an HS code missing outside the EU → danger banner, the product link, Print held', () => {
    const v = customsView(pre(), { items })
    expect(v.banner).toEqual({
      tone: 'danger', title: '1 line has no HS code',
      desc: 'MOSS-KEY-OLV: the carrier refuses a parcel outside the EU without it. Set it on the product, then print the form.',
      productHref: '/products/p2',
    })
    expect(v.printHeld).toBe(PRINT_HELD_BLOCKED)
    expect(v.sub).toBe("IT to GB, outside the EU · values in GBP, the order's currency")
  })
  it('a piece without a weight or English words: the label waits, the form can be printed (06-8)', () => {
    const v = customsView(pre({ issues: [{ sku: 'GALE-JKT-BLK-L', severity: 'error', code: 'WEIGHT_MISSING', message: 'GALE-JKT-BLK-L has no weight of its own' }] }), { items })
    expect(v.banner).toEqual({ tone: 'warning', title: 'Customs asks for more before a label can be bought', desc: 'GALE-JKT-BLK-L has no weight of its own.', productHref: '/products/p1' })
    expect(v.printHeld).toBeNull()
  })
  it('two lines missing → plural, the first missing line\'s product', () => {
    const p = pre({ issues: [
      { sku: 'GALE-JKT-BLK-L', severity: 'error', code: 'HS_CODE_MISSING', message: '' },
      { sku: 'MOSS-KEY-OLV', severity: 'error', code: 'HS_CODE_MISSING', message: '' },
    ] })
    const v = customsView(p, { items })
    expect(v.banner?.title).toBe('2 lines have no HS code')
    expect(v.banner?.desc.startsWith('GALE-JKT-BLK-L, MOSS-KEY-OLV: ')).toBe(true)
    expect(v.banner?.productHref).toBe('/products/p1')
  })
  it('inside the EU → info banner, reference words, Print held honestly, no "outside the EU"', () => {
    const v = customsView(pre({ destinationCountry: 'DE', isInternational: false, isIntraEU: true, issues: [], currency: 'EUR', ready: true }), { items })
    expect(v.banner).toEqual({ tone: 'info', title: 'No customs form needed', desc: 'IT to DE: inside the EU. The lines below are shown for reference.' })
    expect(v.printHeld).toBe(PRINT_HELD_EU)
    expect(v.sub).toBe("IT to DE · values in EUR, the order's currency")
  })
  it('ready outside the EU → no banner, Print free', () => {
    const v = customsView(pre({ issues: [{ sku: 'MOSS-KEY-OLV', severity: 'warning', code: 'ORIGIN_COUNTRY_MISSING', message: '' }], ready: true }), { items })
    expect(v.banner).toBeNull()
    expect(v.printHeld).toBeNull()
  })
  it('several parcels → "Parcel n of m" in the subtitle; the warehouse country when the read has it', () => {
    expect(customsView(pre(), { items, n: 2, of: 2 }).sub).toBe("Parcel 2 of 2 · IT to GB, outside the EU · values in GBP, the order's currency")
    expect(customsView(pre(), { items, from: 'DE' }).banner?.tone).toBe('danger')
    expect(customsView(pre(), { items, from: 'DE' }).sub.startsWith('DE to GB')).toBe(true)
  })
})

describe('customsView: lines', () => {
  it('titles, photos and variants from the order read; money in the preflight currency; declared value', () => {
    const v = customsView(pre(), { items })
    expect(v.lines[0]).toMatchObject({ title: 'GALE Touring Jacket', variant: 'Black · L', image: 'data:j', qty: '1', unit: '£69.90', total: '£69.90',
      hs: { tone: 'neutral', word: '6201.40' }, origin: { tone: 'neutral', word: 'PK' } })
    expect(v.lines[1]).toMatchObject({ title: 'MOSS Keyring', qty: '2', unit: '£5.95', total: '£11.90',
      hs: { tone: 'danger', word: 'Missing' }, origin: { tone: 'warning', word: 'Missing' } })
    expect(v.value).toBe('£81.80')
  })
  it('inside the EU a missing code is "Not set", neutral', () => {
    const v = customsView(pre({ isInternational: false, isIntraEU: true, destinationCountry: 'FR', issues: [] }), { items })
    expect(v.lines[1].hs).toEqual({ tone: 'neutral', word: 'Not set' })
    expect(v.lines[1].origin).toEqual({ tone: 'neutral', word: 'Not set' })
  })
  it('a line the order read does not name keeps its SKU as the title', () => {
    expect(customsView(pre(), { items: [] }).lines[0]).toMatchObject({ title: 'GALE-JKT-BLK-L', variant: null, image: null })
  })
})

describe('weightWords', () => {
  it('every severity', () => {
    expect(weightWords(weight()).tag).toEqual({ tone: 'success', word: 'OK' })
    expect(weightWords(weight({ severity: 'warning', variancePct: 14.2 })).tag).toEqual({ tone: 'warning', word: 'Check the weight' })
    expect(weightWords(weight({ severity: 'error' })).tag).toEqual({ tone: 'danger', word: 'Wrong items?' })
    expect(weightWords(weight({ severity: 'pending', declaredGrams: null, variancePct: null })).tag).toEqual({ tone: 'neutral', word: 'Not weighed yet' })
    expect(weightWords(weight({ severity: 'pending', missingWeightMaster: true, expectedGrams: null })).tag).toEqual({ tone: 'neutral', word: 'A product has no weight' })
    // Product weights add up to 0 but the parcel was weighed: nothing to compare (lead follow-up), never "Wrong items?".
    expect(weightWords(weight({ expectedGrams: 0, declaredGrams: 2000, variancePct: null, severity: 'error' })))
      .toMatchObject({ tag: { tone: 'neutral', word: 'No product weights to compare' }, expected: 'Not known', declared: '2.0 kg' })
    expect(weightWords(weight({ expectedGrams: 0, declaredGrams: null, variancePct: null, severity: 'pending' })).tag).toEqual({ tone: 'neutral', word: 'Not weighed yet' })
  })
  it('the three facts', () => {
    // One form for both weights side by side (board "2.0 kg" next to "1.95 kg"), never "2 kg".
    expect(weightWords(weight())).toMatchObject({ expected: '1.95 kg', declared: '2.0 kg', diff: '2.6 %' })
    expect(weightWords(weight({ expectedGrams: null, declaredGrams: null, variancePct: null, severity: 'pending' })))
      .toMatchObject({ expected: 'Not known', declared: 'Not weighed yet', diff: '—' })
    expect(kgWords(1234)).toBe('1.23 kg')
  })
})

describe('CustomsTab markup', () => {
  it('no parcel → the note, no table', () => {
    const html = renderToStaticMarkup(createElement(CustomsTab, { order: {
      id: 'o', channel: 'EBAY', marketplace: null, channelOrderId: '1', status: 'PROCESSING', customerName: 'A', shipByDate: null, deliveredAt: null,
      cancelledAt: null, isPrime: false, totalPrice: 1, currencyCode: 'EUR', items: [], shipments: [{ id: 's', status: 'CANCELLED', carrierCode: 'MANUAL', trackingNumber: null, costCents: null, currencyCode: null }],
    } }))
    expect(html).toContain('No parcel yet: customs are read per parcel. Create a shipment in Parcels.')
    expect(html).not.toContain('role="table"')
  })
})
