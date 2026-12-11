/**
 * Outbound › FNSKU labels — the pure part (board O26): the address, the SKU list from a plan / a shipment / the
 * catalogue, quantities, the look-up merged in, selection keys, the source banner and the label preview in words.
 */
import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import {
  DEFAULT_LOOK, KEY_HINTS, MAX_LABELS, NO_ANSWER_FOR_SKU, NO_FNSKU, OWNER_TAG, PAGE_COPY, addVariant, answerFor, claim, defaultTemplate, failLookup,
  filterLines, keepSelection, lineWords, linesFromPlan, linesFromShipment, linesOf, markLoading, marketOf, mergeLookup, needsLookup, newHits,
  parseLabelsParams, planSource, previewWords, qtyOf, readCatalogue, readStoredList, removeLine, setQty, shipmentSource, stepSelection, stillOwn,
  storedList, totalLabels, type LabelLine, type LookupHit,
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
    { sku: 'GALE-JKT-BLK-L', quantity: 3, labelOwner: 'SELLER' },
    { sku: 'XAVIA-HLM-WHT-L', quantity: 4, labelOwner: 'SELLER' },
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

  it('a line Amazon labels, or that needs no label, starts at 0 with its tag and can be raised', () => {
    const lines = linesFromPlan(plan({ lines: [
      { sku: 'A', quantity: 2, labelOwner: 'SELLER' }, { sku: 'B', quantity: 5, labelOwner: 'AMAZON' }, { sku: 'C', quantity: 1, labelOwner: 'NONE' }, { sku: 'D', quantity: 1, labelOwner: null },
    ] as never }))
    expect(lines.map((l) => [l.sku, l.quantity, l.labelOwner ?? null])).toEqual([['A', 2, null], ['B', 0, 'AMAZON'], ['C', 0, 'NONE'], ['D', 1, null]])
    expect(lineWords(lines[1]).tag).toBe(OWNER_TAG.AMAZON)
    expect(lineWords(lines[2]).tag).toBe('No label needed')
    expect(lineWords(lines[0]).tag).toBeNull()
    const raised = setQty(lines, 'B', 3)
    expect(raised.find((l) => l.sku === 'B')).toMatchObject({ quantity: 3, labelOwner: 'AMAZON' })
    // Back to 0: an Amazon-labelled line stays on the list (it came from the plan).
    expect(setQty(raised, 'B', 0).find((l) => l.sku === 'B')?.quantity).toBe(0)
  })

  it('a repeated SKU adds up; a blank SKU is left out', () => {
    expect(linesOf([{ sku: 'A', quantity: 2 }, { sku: ' ', quantity: 5 }, { sku: 'A', quantity: 1 }]).map((l) => [l.sku, l.quantity])).toEqual([['A', 3]])
  })

  it('an inbound shipment\'s items with their expected quantity; a strange body is no line', () => {
    expect(linesFromShipment({ items: [{ sku: 'A', quantityExpected: 2 }, { sku: 7 }, { sku: 'B' }] }).map((l) => [l.sku, l.quantity])).toEqual([['A', 2], ['B', 0]])
    expect(linesFromShipment(null)).toEqual([])
    expect(linesFromShipment({ items: 'no' })).toEqual([])
  })

  it('adding a variant: a new line of 1 at the end (no FNSKU from the catalogue), or one more label when it is there', () => {
    const hit = { sku: 'NEW-1', fnsku: 'X00CACHED1', asin: 'B0NEW', productName: 'New', variationAttributes: { Size: 'M' }, imageUrl: null }
    const added = addVariant([GALE], hit)
    expect(added.map((l) => [l.sku, l.quantity, l.fnsku])).toEqual([['GALE-JKT-BLK-L', 3, 'X00GALE01L'], ['NEW-1', 1, '']])
    expect(addVariant(added, hit).find((l) => l.sku === 'NEW-1')?.quantity).toBe(2)
  })

  it('a quantity is a whole number from 0 to the cap; 0 takes the SKU off the list', () => {
    expect(qtyOf('12')).toBe(12)
    expect(qtyOf('-3')).toBe(0)
    expect(qtyOf('abc')).toBe(0)
    expect(qtyOf(2.7)).toBe(2)
    expect(qtyOf(MAX_LABELS + 5)).toBe(MAX_LABELS)
    expect(setQty([GALE, XAVIA], 'XAVIA-HLM-WHT-L', 9).map((l) => l.quantity)).toEqual([3, 9])
    expect(setQty([GALE, XAVIA], 'GALE-JKT-BLK-L', 0).map((l) => l.sku)).toEqual(['XAVIA-HLM-WHT-L'])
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

describe('the catalogue search', () => {
  const hit = { sku: 'A', fnsku: null, productName: null, variationAttributes: {}, imageUrl: null }
  it('an answer shows only for the query it was asked (Enter adds only what matches)', () => {
    const a = readCatalogue('gale', 200, { variants: [hit] })
    expect(answerFor(a, ' gale ')).toBe(a)
    expect(answerFor(a, 'galex')).toBeNull()
    expect(answerFor(a, 'g')).toBeNull()
    expect(answerFor(null, 'gale')).toBeNull()
  })

  it('a refused or lost search is a failure sentence, never "no variant matches"', () => {
    expect(readCatalogue('gale', 500, { error: 'boom' })).toEqual({ q: 'gale', failed: 'The catalogue could not be searched (Nexus answered 500).' })
    expect(readCatalogue('gale', 200, null)).toEqual({ q: 'gale', failed: 'The catalogue could not be searched (Nexus answered 200).' })
    expect(readCatalogue('gale', null, null)).toEqual({ q: 'gale', failed: 'The catalogue could not be searched: no answer from Nexus.' })
  })
})

describe('the FNSKU look-up', () => {
  const answer = (over: Partial<LookupHit> = {}): LookupHit => ({
    sku: 'GALE-JKT-BLK-L', fnsku: null, asin: null, productName: null, listingTitle: null, variationAttributes: {}, imageUrl: null, ...over,
  })

  it('asks for every line not typed by a person (an FNSKU is per market)', () => {
    expect(needsLookup([GALE, XAVIA])).toEqual(['GALE-JKT-BLK-L', 'XAVIA-HLM-WHT-L'])
    expect(needsLookup([{ ...GALE, manuallyEdited: true }])).toEqual([])
  })

  it('the server\'s answer wins for a SKU asked: its FNSKU, title and ASIN; other lines untouched', () => {
    const asked = ['XAVIA-HLM-WHT-L']
    const loading = markLoading([GALE, XAVIA], asked)
    expect(loading.map((l) => !!l.loading)).toEqual([false, true])
    const merged = mergeLookup(loading, asked, [answer({
      sku: 'XAVIA-HLM-WHT-L', fnsku: 'X00XAVH01L', asin: 'B0X', productName: 'Other name', listingTitle: 'XAVIA Carbon Helmet ECE', variationAttributes: { Size: 'L' }, imageUrl: 'u',
    })])
    expect(merged[0]).toBe(loading[0])
    expect(merged[1]).toMatchObject({ loading: false, fnsku: 'X00XAVH01L', productName: 'XAVIA Carbon Helmet', listingTitle: 'XAVIA Carbon Helmet ECE', imageUrl: 'u', error: undefined })
  })

  it('never keeps a stale FNSKU: a conflict or own seller SKU answers none, and the line says why', () => {
    const conflict = 'Two seller SKUs list this product in DE: pick one in the listing.'
    const merged = mergeLookup([GALE], [GALE.sku], [answer({ error: conflict })])
    expect(merged[0]).toMatchObject({ fnsku: '', error: conflict })
    expect(lineWords(merged[0])).toMatchObject({ fnsku: conflict, missing: true })
    expect(mergeLookup([GALE], [GALE.sku], [answer()])[0]).toMatchObject({ fnsku: '', error: NO_FNSKU })
    expect(mergeLookup([GALE], [GALE.sku], [])[0]).toMatchObject({ fnsku: '', error: NO_ANSWER_FOR_SKU, loading: false })
  })

  it('a typed FNSKU (manuallyEdited) is never replaced, by an answer or by a failure', () => {
    const typed = { ...GALE, fnsku: 'X00TYPED01', manuallyEdited: true }
    expect(mergeLookup([typed], [typed.sku], [answer({ fnsku: 'X00OTHER01' })])[0].fnsku).toBe('X00TYPED01')
    expect(mergeLookup([typed], [typed.sku], [answer({ error: 'x' })])[0]).toMatchObject({ fnsku: 'X00TYPED01', error: undefined })
    expect(failLookup([typed], [typed.sku], 500)[0]).toMatchObject({ fnsku: 'X00TYPED01', loading: false })
  })

  it('a failed look-up says the FNSKU could not be read, with the status; never "Amazon has none"', () => {
    const failed = failLookup(markLoading([GALE, XAVIA], [GALE.sku]), [GALE.sku], 502)
    expect(failed[0]).toMatchObject({ loading: false, fnsku: '', error: 'The FNSKU could not be read (Nexus answered 502).' })
    expect(failed[1]).toBe(XAVIA)
    expect(failLookup([GALE], [GALE.sku], null)[0].error).toBe('The FNSKU could not be read (no answer from Nexus).')
    expect(lineWords(failed[0]).fnsku).not.toContain('Amazon has none')
  })

  it('look-ups are numbered: an answer settles only the SKUs whose newest look-up it is', () => {
    let owner = claim({}, ['A', 'B'], 1)
    owner = claim(owner, ['B', 'C'], 2)
    expect(stillOwn(owner, ['A', 'B'], 1)).toEqual(['A'])
    expect(stillOwn(owner, ['B', 'C'], 2)).toEqual(['B', 'C'])
    // The older answer arrives last: it settles A only, and B (still loading) is settled by look-up 2.
    let lines = markLoading(markLoading([line('A'), line('B'), line('C')], ['A', 'B']), ['B', 'C'])
    lines = mergeLookup(lines, stillOwn(owner, ['B', 'C'], 2), [answer({ sku: 'B', fnsku: 'X00NEWB001' }), answer({ sku: 'C', fnsku: 'X00NEWC001' })])
    lines = mergeLookup(lines, stillOwn(owner, ['A', 'B'], 1), [answer({ sku: 'A', fnsku: 'X00OLDA001' }), answer({ sku: 'B', fnsku: 'X00OLDB001' })])
    expect(lines.map((l) => [l.sku, l.fnsku, !!l.loading])).toEqual([['A', 'X00OLDA001', false], ['B', 'X00NEWB001', false], ['C', 'X00NEWC001', false]])
  })
})

describe('a line in words', () => {
  it('name · colour · size; the FNSKU, or reading, or why there is none', () => {
    expect(lineWords(GALE)).toMatchObject({ title: 'GALE Touring Jacket · Black · L', fnsku: 'X00GALE01L', missing: false, qty: 3, tag: null })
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

  it('a plan with Amazon-labelled SKUs says they start at 0', () => {
    const p = plan({ lines: [{ sku: 'A', quantity: 2, labelOwner: 'AMAZON' }] as never })
    expect(planSource(p, linesFromPlan(p)).description).toBe('1 SKU and their 2 units, read from the plan. 1 SKU start at 0: Amazon labels them, or they need no label. Change a quantity to print spares.')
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
  it('the old designer\'s default: 101.6 × 76.2 mm, 38 % right column, LOGO area, the rows in capitals, size, barcode 32 %', () => {
    const w = previewWords(GALE, null, 'DE')
    expect(w).toMatchObject({ heading: 'Preview · GALE-JKT-BLK-L', meta: '101.6 × 76.2 mm · Amazon DE', fnsku: 'X00GALE01L', name: 'Label preview for GALE-JKT-BLK-L, FNSKU X00GALE01L' })
    const g = w.geometry
    expect(g.widthMm).toBe(101.6)
    expect(g.rightCol).toBeCloseTo(101.6 * 0.38)
    expect(g.logo).toEqual({ url: null, height: 76.2 * 0.22 })
    expect(g.rows.map((r) => [r.badge, r.value, r.weight])).toEqual([['MODEL', 'GALE TOURING JACKET', 900], ['COLOR', 'BLACK', 700], ['GEN.', '—', 700]])
    expect(g.rows[2].placeholder).toBe(true)
    expect(g.size).toMatchObject({ label: 'SIZE', value: 'L' })
    // 32 % of the height, less where the FNSKU, title and condition need the room (as the PDF does).
    expect(g.barcode.height).toBeLessThanOrEqual(76.2 * 0.32)
    expect(g.barcode.height).toBeGreaterThan(76.2 * 0.25)
    expect(g.radius).toBe(5)
    expect(g.divider).toBe(true)
    expect(g.title).toMatchObject({ text: GALE.listingTitle, lines: 2, smart: false })
    expect(g.condition).toMatchObject({ text: 'New' })
  })

  it('a saved template: its size, split, logo, rows, switches and scales', () => {
    const w = previewWords(GALE, {
      labelSize: { widthMm: 62, heightMm: 29 }, columnSplitPct: 70, logoUrl: 'https://x/logo.png', showSizeBox: false, showListingTitle: false, showColumnDivider: false,
      condition: 'Nuovo', labelRadiusMm: 0, barcodeHeightPct: 90, fnskuTextScale: 2, fontFamily: 'Courier',
      rows: [{ badgeText: 'sku', valueSource: 'sku', show: true, textTransform: 'none', boldValue: false }, { badgeText: 'HIDE', valueSource: 'color', show: false }],
    }, 'IT')
    const g = w.geometry
    expect(w.meta).toBe('62 × 29 mm · Amazon IT')
    expect(g.rightCol).toBeCloseTo(62 * 0.55) // the split is held to 15–55 %
    expect(g.logo?.url).toBe('https://x/logo.png')
    expect(g.rows.map((r) => [r.badge, r.value, r.weight])).toEqual([['SKU', 'GALE-JKT-BLK-L', 400]])
    expect(g.size).toBeNull()
    expect(g.title).toBeNull()
    expect(g.condition?.text).toBe('Nuovo')
    expect(g.divider).toBe(false)
    expect(g.radius).toBe(0)
    expect(g.barcode.height).toBeLessThanOrEqual(29 * 0.55) // capped at 55 %
    expect(g.font).toContain('Courier')
  })

  it('no FNSKU: no barcode, and the figure says so', () => {
    expect(previewWords(XAVIA, null, 'DE')).toMatchObject({ fnsku: null, name: 'Label preview for XAVIA-HLM-WHT-L, no FNSKU yet' })
  })

  it('the default saved template, else the first, else none', () => {
    const tpl = (name: string, isDefault = false) => ({ id: name, name, isDefault, config: { labelSize: { widthMm: 70, heightMm: 30 } } })
    expect(defaultTemplate({ items: [tpl('A'), tpl('B', true)] })?.name).toBe('B')
    expect(defaultTemplate({ items: [tpl('A'), tpl('B')] })?.name).toBe('A')
    expect(defaultTemplate({ items: [] })).toBeNull()
    expect(defaultTemplate('x')).toBeNull()
    expect(DEFAULT_LOOK.labelSize).toEqual({ widthMm: 101.6, heightMm: 76.2 })
  })
})

describe('the market and the list kept in this browser', () => {
  it('the plan\'s market, else the one used last, else IT', () => {
    expect(marketOf('DE', 'it')).toBe('DE')
    expect(marketOf(null, 'fr')).toBe('FR')
    expect(marketOf(null, null)).toBe('IT')
  })

  it('round-trips an old designer payload: unknown fields and a typed FNSKU kept, transient parts dropped, 0 is no line', () => {
    const old = {
      version: 2,
      items: [
        { sku: 'GALE-JKT-BLK-L', fnsku: 'X00TYPED01', manuallyEdited: true, fnskuError: 'old error', fnskuLoading: true, quantity: 3, productName: 'GALE', listingTitle: null, variationAttributes: { Size: 'L' }, imageUrl: null, futureField: 7 },
        { sku: 'ZERO', fnsku: '', quantity: 0, productName: null, listingTitle: null, variationAttributes: {}, imageUrl: null },
      ],
    }
    const lines = readStoredList(JSON.stringify(old))
    expect(lines.map((l) => l.sku)).toEqual(['GALE-JKT-BLK-L'])
    expect(lines[0]).toMatchObject({ fnsku: 'X00TYPED01', manuallyEdited: true, keep: { fnskuError: 'old error', futureField: 7 } })
    const back = JSON.parse(storedList(lines))
    expect(back.version).toBe(2)
    expect(back.items[0]).toEqual({
      fnskuError: 'old error', futureField: 7, sku: 'GALE-JKT-BLK-L', fnsku: 'X00TYPED01', asin: null, quantity: 3, productName: 'GALE', listingTitle: null,
      variationAttributes: { Size: 'L' }, imageUrl: null, manuallyEdited: true,
    })
    expect(readStoredList(storedList(lines))).toEqual(lines)
    expect(JSON.parse(storedList([{ ...GALE, loading: true, error: 'x' }])).items[0]).not.toHaveProperty('loading')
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
