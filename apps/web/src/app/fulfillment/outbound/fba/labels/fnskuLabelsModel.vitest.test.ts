/**
 * Outbound › FNSKU labels — the pure part (board O26): the address, the SKU list from a plan / a shipment / the
 * catalogue, quantities, the look-up merged in, selection keys, the source banner and the label preview in words.
 */
import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import {
  DEFAULT_LOOK, KEY_HINTS, MAX_LABELS, NO_FNSKU, PAGE_COPY, addVariant, defaultTemplate, filterLines, keepSelection, lineWords, linesFromPlan,
  linesFromShipment, linesOf, markLoading, marketOf, mergeLookup, needsLookup, newHits, parseLabelsParams, planSource, previewWords, qtyOf,
  readStoredList, removeLine, setQty, shipmentSource, stepSelection, storedList, totalLabels, type LabelLine,
} from './fnskuLabelsModel'

const line = (sku: string, over: Partial<LabelLine> = {}): LabelLine => ({
  sku, fnsku: '', asin: null, quantity: 1, productName: null, listingTitle: null, variationAttributes: {}, imageUrl: null, ...over,
})
const GALE = line('GALE-JKT-BLK-L', {
  fnsku: 'X00GALE01L', quantity: 3, productName: 'GALE Touring Jacket', listingTitle: 'GALE Touring Jacket, waterproof, Black, L',
  variationAttributes: { Color: 'Black', Taglia: 'L' },
})
const XAVIA = line('XAVIA-HLM-WHT-L', { quantity: 4, productName: 'XAVIA Carbon Helmet' })

const plan = (over: Partial<FbaPlanView> = {}) => ({
  id: 'pl1', name: 'DE restock GALE 12-09', market: 'DE',
  lines: [
    { sku: 'GALE-JKT-BLK-L', quantity: 3 },
    { sku: 'XAVIA-HLM-WHT-L', quantity: 4 },
  ],
  shipments: [{ shipmentConfirmationId: 'FBA19X7K2M' }],
  ...over,
}) as unknown as FbaPlanView

describe('the address', () => {
  it('reads ?plan= or ?shipmentId= (a plan wins); blanks are none', () => {
    expect(parseLabelsParams('plan=pl1')).toEqual({ plan: 'pl1', shipmentId: null })
    expect(parseLabelsParams('?shipmentId=sh9')).toEqual({ plan: null, shipmentId: 'sh9' })
    expect(parseLabelsParams('plan=pl1&shipmentId=sh9')).toEqual({ plan: 'pl1', shipmentId: null })
    expect(parseLabelsParams('plan=%20&shipmentId=')).toEqual({ plan: null, shipmentId: null })
  })
})

describe('the list', () => {
  it('one line per SKU from a plan, in its order, one label per unit', () => {
    const lines = linesFromPlan(plan())
    expect(lines.map((l) => [l.sku, l.quantity])).toEqual([['GALE-JKT-BLK-L', 3], ['XAVIA-HLM-WHT-L', 4]])
    expect(totalLabels(lines)).toBe(7)
  })

  it('a repeated SKU adds up; a blank SKU is left out', () => {
    expect(linesOf([{ sku: 'A', quantity: 2 }, { sku: ' ', quantity: 5 }, { sku: 'A', quantity: 1 }]).map((l) => [l.sku, l.quantity])).toEqual([['A', 3]])
  })

  it('an inbound shipment\'s items with their expected quantity; a strange body is no line', () => {
    expect(linesFromShipment({ items: [{ sku: 'A', quantityExpected: 2 }, { sku: 7 }, { sku: 'B' }] }).map((l) => [l.sku, l.quantity])).toEqual([['A', 2], ['B', 0]])
    expect(linesFromShipment(null)).toEqual([])
    expect(linesFromShipment({ items: 'no' })).toEqual([])
  })

  it('adding a variant: a new line of 1 at the end, or one more label when it is there', () => {
    const hit = { sku: 'NEW-1', fnsku: 'X00NEW0001', asin: 'B0NEW', productName: 'New', variationAttributes: { Size: 'M' }, imageUrl: null }
    const added = addVariant([GALE], hit)
    expect(added.map((l) => [l.sku, l.quantity, l.fnsku])).toEqual([['GALE-JKT-BLK-L', 3, 'X00GALE01L'], ['NEW-1', 1, 'X00NEW0001']])
    expect(addVariant(added, hit).find((l) => l.sku === 'NEW-1')?.quantity).toBe(2)
  })

  it('a quantity is a whole number from 0 to the cap; anything else is 0', () => {
    expect(qtyOf('12')).toBe(12)
    expect(qtyOf('-3')).toBe(0)
    expect(qtyOf('abc')).toBe(0)
    expect(qtyOf(2.7)).toBe(2)
    expect(qtyOf(MAX_LABELS + 5)).toBe(MAX_LABELS)
    expect(setQty([GALE, XAVIA], 'XAVIA-HLM-WHT-L', 9).map((l) => l.quantity)).toEqual([3, 9])
    expect(removeLine([GALE, XAVIA], 'GALE-JKT-BLK-L').map((l) => l.sku)).toEqual(['XAVIA-HLM-WHT-L'])
  })

  it('the search keeps lines by SKU, FNSKU, name or title; catalogue hits already listed are left out', () => {
    expect(filterLines([GALE, XAVIA], 'carbon').map((l) => l.sku)).toEqual(['XAVIA-HLM-WHT-L'])
    expect(filterLines([GALE, XAVIA], 'x00gale').map((l) => l.sku)).toEqual(['GALE-JKT-BLK-L'])
    expect(filterLines([GALE, XAVIA], '  ')).toHaveLength(2)
    const hits = [{ sku: 'GALE-JKT-BLK-L' }, { sku: 'OTHER' }].map((h) => ({ ...h, fnsku: null, productName: null, variationAttributes: {}, imageUrl: null }))
    expect(newHits(hits, [GALE]).map((h) => h.sku)).toEqual(['OTHER'])
  })

  it('selection: kept while listed, else the first; j / k stop at the ends', () => {
    expect(keepSelection([GALE, XAVIA], 'XAVIA-HLM-WHT-L')).toBe('XAVIA-HLM-WHT-L')
    expect(keepSelection([GALE], 'XAVIA-HLM-WHT-L')).toBe('GALE-JKT-BLK-L')
    expect(keepSelection([], 'X')).toBeNull()
    expect(stepSelection([GALE, XAVIA], 'GALE-JKT-BLK-L', 1)).toBe('XAVIA-HLM-WHT-L')
    expect(stepSelection([GALE, XAVIA], 'XAVIA-HLM-WHT-L', 1)).toBe('XAVIA-HLM-WHT-L')
    expect(stepSelection([GALE, XAVIA], 'GALE-JKT-BLK-L', -1)).toBe('GALE-JKT-BLK-L')
    expect(stepSelection([GALE, XAVIA], 'gone', -1)).toBe('GALE-JKT-BLK-L')
  })
})

describe('the FNSKU look-up', () => {
  it('asks for what a line lacks, and fills only that', () => {
    expect(needsLookup([GALE, XAVIA])).toEqual(['XAVIA-HLM-WHT-L'])
    const asked = ['XAVIA-HLM-WHT-L']
    const loading = markLoading([GALE, XAVIA], asked)
    expect(loading.map((l) => !!l.loading)).toEqual([false, true])
    const merged = mergeLookup(loading, asked, [{
      sku: 'XAVIA-HLM-WHT-L', fnsku: 'X00XAVH01L', asin: 'B0X', productName: 'Other name', listingTitle: 'XAVIA Carbon Helmet ECE', variationAttributes: { Size: 'L' }, imageUrl: 'u',
    }])
    expect(merged[0]).toBe(loading[0])
    expect(merged[1]).toMatchObject({ loading: false, fnsku: 'X00XAVH01L', productName: 'XAVIA Carbon Helmet', listingTitle: 'XAVIA Carbon Helmet ECE', imageUrl: 'u' })
  })

  it('no FNSKU from Amazon: the server\'s sentence, else ours; a line it did not answer just stops loading', () => {
    const asked = ['XAVIA-HLM-WHT-L']
    const none = { sku: 'XAVIA-HLM-WHT-L', fnsku: null, asin: null, productName: null, listingTitle: null, variationAttributes: {}, imageUrl: null }
    expect(mergeLookup([XAVIA], asked, [{ ...none, error: 'Amazon SP-API not configured' }])[0].error).toBe('Amazon SP-API not configured')
    expect(mergeLookup([XAVIA], asked, [none])[0].error).toBe(NO_FNSKU)
    expect(mergeLookup(markLoading([XAVIA], asked), asked, [])[0]).toMatchObject({ loading: false, fnsku: '' })
  })
})

describe('a line in words', () => {
  it('name · colour · size; the FNSKU, or reading, or why there is none', () => {
    expect(lineWords(GALE)).toMatchObject({ title: 'GALE Touring Jacket · Black · L', fnsku: 'X00GALE01L', missing: false, qty: 3 })
    expect(lineWords({ ...XAVIA, loading: true })).toMatchObject({ fnsku: 'Reading the FNSKU…', missing: false })
    expect(lineWords(XAVIA)).toMatchObject({ title: 'XAVIA Carbon Helmet', fnsku: NO_FNSKU, missing: true })
    expect(lineWords(line('BARE')).title).toBe('BARE')
  })
})

describe('the source banner (board O26)', () => {
  it('a plan: its name and confirmation id, the SKUs and units, the way back to it', () => {
    const p = plan()
    expect(planSource(p, linesFromPlan(p))).toEqual({
      title: 'From the FBA plan “DE restock GALE 12-09” · FBA19X7K2M',
      description: '2 SKUs and their 7 units, read from the plan. Change a quantity to print spares.',
      back: { label: 'Back to the plan', href: '/fulfillment/outbound/fba?plan=pl1' },
    })
    expect(planSource(plan({ shipments: [] }), []).title).toBe('From the FBA plan “DE restock GALE 12-09”')
  })

  it('a shipment: its reference, else its id; no way back', () => {
    const lines = linesOf([{ sku: 'A', quantity: 1 }])
    expect(shipmentSource({ reference: 'IN-0042' }, 'sh9', lines)).toEqual({
      title: 'From the inbound shipment “IN-0042”', description: '1 SKU and their 1 unit, read from the shipment. Change a quantity to print spares.', back: null,
    })
    expect(shipmentSource({}, 'sh9', lines).title).toBe('From the inbound shipment “sh9”')
  })
})

describe('the label preview', () => {
  it('the default look: 50 × 25 mm, the rows that have a value, the size box, FNSKU, title, New', () => {
    const w = previewWords(GALE, null, 'DE')
    expect(w).toMatchObject({
      heading: 'Preview · GALE-JKT-BLK-L', meta: '50 × 25 mm · Amazon DE', widthMm: 50, heightMm: 25, logoUrl: null,
      rows: [{ badge: 'MODEL', value: 'GALE Touring Jacket' }, { badge: 'COLOR', value: 'Black' }],
      size: { label: 'SIZE', value: 'L' }, fnsku: 'X00GALE01L', listing: GALE.listingTitle, condition: 'New',
      name: 'Label preview for GALE-JKT-BLK-L, FNSKU X00GALE01L',
    })
  })

  it('a saved template: its size, logo, rows and switches', () => {
    const w = previewWords(GALE, {
      labelSize: { widthMm: 62, heightMm: 29 }, logoUrl: 'https://x/logo.png', showSizeBox: false, showListingTitle: false, showCondition: true, condition: 'Nuovo',
      rows: [{ badgeText: 'SKU', valueSource: 'sku', show: true }, { badgeText: 'HIDE', valueSource: 'color', show: false }],
    }, 'IT')
    expect(w).toMatchObject({ meta: '62 × 29 mm · Amazon IT', logoUrl: 'https://x/logo.png', rows: [{ badge: 'SKU', value: 'GALE-JKT-BLK-L' }], size: null, listing: null, condition: 'Nuovo' })
  })

  it('no FNSKU: no barcode, and the figure says so', () => {
    expect(previewWords(XAVIA, null, 'DE')).toMatchObject({ fnsku: null, name: 'Label preview for XAVIA-HLM-WHT-L, no FNSKU yet' })
  })

  it('the default saved template, else the first, else none', () => {
    const t = (name: string, isDefault = false) => ({ id: name, name, isDefault, config: { labelSize: { widthMm: 70, heightMm: 30 } } })
    expect(defaultTemplate({ items: [t('A'), t('B', true)] })?.name).toBe('B')
    expect(defaultTemplate({ items: [t('A'), t('B')] })?.name).toBe('A')
    expect(defaultTemplate({ items: [] })).toBeNull()
    expect(defaultTemplate('x')).toBeNull()
    expect(DEFAULT_LOOK.labelSize).toEqual({ widthMm: 50, heightMm: 25 })
  })
})

describe('the market and the list kept in this browser', () => {
  it('the plan\'s market, else the one used last, else IT', () => {
    expect(marketOf('DE', 'it')).toBe('DE')
    expect(marketOf(null, 'fr')).toBe('FR')
    expect(marketOf(null, null)).toBe('IT')
  })

  it('round-trips the old designer\'s payload, without the transient parts', () => {
    const raw = storedList([{ ...GALE, loading: true, error: 'x' }])
    expect(JSON.parse(raw)).toEqual({ version: 2, items: [{ ...GALE }] })
    expect(readStoredList(raw)).toEqual([GALE])
    expect(readStoredList(JSON.stringify([{ sku: 'OLD', quantity: 2 }])).map((l) => [l.sku, l.quantity])).toEqual([['OLD', 2]])
    expect(readStoredList('{broken')).toEqual([])
    expect(readStoredList(null)).toEqual([])
  })
})

describe('the page\'s words', () => {
  it('the outputs are held with a reason; the keys listed are the ones that work', () => {
    expect(PAGE_COPY.outputsHeld).toMatch(/^Coming later: /)
    expect(PAGE_COPY.pdf(7)).toBe('Download PDF · 7 labels')
    expect(PAGE_COPY.noPermission).toBe('You need the FNSKU labels permission to print FNSKU labels.')
    expect(KEY_HINTS.map((k) => k.keyLabel)).toEqual(['/', 'j', 'k', 'Delete'])
  })
})
