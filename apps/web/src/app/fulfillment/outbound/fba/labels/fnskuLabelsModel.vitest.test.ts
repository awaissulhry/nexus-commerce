/**
 * Outbound › FNSKU labels — the pure part (board O26): the address, the SKU list from a plan / a shipment / the
 * catalogue, quantities, the look-up merged in, selection keys, the source banner and the label preview in words.
 */
import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import {
  DEFAULT_LOOK, KEY_HINTS, MAX_LABELS, MAX_LABELS_PER_FILE, NO_ANSWER_FOR_SKU, NO_FNSKU, OWNER_TAG, PAGE_COPY, SIZE_PRESETS, addVariant, answerFor,
  claim, defaultTemplate, failLookup, filterLines, keepSelection, lineWords, linesFromPlan, linesFromShipment, linesOf, markLoading, marketOf,
  mergeLookup, needsLookup, newHits, outputDone, outputFailed, outputFileName, outputPlan, outputKey, outputRequest, outputHold, outputTemplate, parseLabelsParams, perSheet, printableLabels, saveStep, skusTag,
  planSource, previewWords, qtyOf, readCatalogue, readStoredList, readTemplates, refusal, removeLine, sameName, saveName, setQty, shipmentSource,
  sizeOptions, sizeValue, sizeWords, stepSelection, stillOwn, storedList, switchOn, templateConfig, templateFailed, templateSaved, totalLabels,
  withSize, withSwitch, type LabelLine, type LookupHit, type SavedTemplate,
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

  it('the listing title is the market\'s: after a market change an answer without one clears the old title (and the PDF says so)', () => {
    const merged = mergeLookup([GALE], [GALE.sku], [answer({ fnsku: 'X00GALE01L', listingTitle: null })])
    expect(merged[0].listingTitle).toBeNull()
    const plan = outputPlan(merged, null)
    expect(plan.ok && plan.notes).toEqual(['No listing title for GALE-JKT-BLK-L: Amazon asks for one on the label.'])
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
  it('the outputs are live; the keys listed are the ones that work, as the board lists them', () => {
    expect(PAGE_COPY).not.toHaveProperty('outputsHeld')
    expect(PAGE_COPY.pdf(7)).toBe('Download PDF · 7 labels')
    expect(PAGE_COPY.noPermission).toBe('You need the FNSKU labels permission to print FNSKU labels.')
    expect(KEY_HINTS.map((k) => `${k.keyLabel} ${k.label}`)).toEqual([
      '/ Search', 'j / ↓ Next SKU', 'k / ↑ Previous SKU', 'Delete Remove the SKU', '⌘D Download PDF', '⌘⇧D A4 sheets', '⌘P Print', '? These keys',
    ])
  })
})

const saved = (id: string, name: string, over: Partial<SavedTemplate> = {}): SavedTemplate => ({ id, name, isDefault: false, config: {}, ...over })

describe('the Template card', () => {
  it('reads the templates the server sent; anything without an id, a name or a config is left out', () => {
    expect(readTemplates({ items: [
      { id: 't1', name: 'Moto apparel 50 × 25', isDefault: true, config: { labelSize: { widthMm: 50, heightMm: 25 } } },
      { id: 't2', name: 'No config' }, { name: 'No id', config: {} }, null,
    ] })).toEqual([{ id: 't1', name: 'Moto apparel 50 × 25', isDefault: true, config: { labelSize: { widthMm: 50, heightMm: 25 } } }])
    expect(readTemplates(null)).toEqual([])
  })

  it('sizes: the board\'s three first, then the old designer\'s; a template\'s own size is offered as itself', () => {
    expect(SIZE_PRESETS.slice(0, 3).map((p) => p.label)).toEqual(['50 × 25 mm', '62 × 29 mm', '70 × 30 mm'])
    expect(sizeValue(null)).toBe('101.6x76.2')
    expect(sizeOptions(null)).toContainEqual({ value: '101.6x76.2', label: '4 × 3 in (101.6 × 76.2 mm)' })
    expect(sizeOptions(null)).toHaveLength(SIZE_PRESETS.length)
    expect(sizeOptions({ labelSize: { widthMm: 57, heightMm: 32 } })[0]).toEqual({ value: '57x32', label: '57 × 32 mm (this template)' })
    const z = withSize({ showLogo: false }, '50x25')
    // A look that names no layout takes the size's: under 75 mm wide starts stacked (plan D1); a chosen layout stays.
    expect(z).toEqual({ showLogo: false, layout: 'stacked', labelSize: { widthMm: 50, heightMm: 25, preset: '50x25mm' } })
    expect(withSize({}, '101.6x76.2').layout).toBe('two-column')
    expect(withSize({ layout: 'two-column' }, '50x25').layout).toBe('two-column')
    expect(sizeWords(z)).toBe('50 × 25 mm')
    expect(previewWords(GALE, z, 'DE').meta).toBe('50 × 25 mm · Amazon DE')
  })

  it('the three switches: on unless the template says off; a flip changes only its own', () => {
    expect(switchOn(null, 'showListingTitle')).toBe(true)
    const off = withSwitch(null, 'showSizeBox', false)
    expect([switchOn(off, 'showListingTitle'), switchOn(off, 'showSizeBox'), switchOn(off, 'showCondition')]).toEqual([true, false, true])
    expect(previewWords(GALE, off, 'DE').geometry.size).toBeNull()
    expect(previewWords(GALE, withSwitch(null, 'showCondition', false), 'DE').geometry.condition).toBeNull()
    expect(previewWords(GALE, withSwitch(null, 'showListingTitle', false), 'DE').geometry.title).toBeNull()
  })

  it('a save: the name typed, else the template\'s, else one from the size; a name a template has saves over it', () => {
    const list = [saved('t1', 'Moto apparel 50 × 25')]
    expect(saveName('  Helmets ', list[0], null)).toBe('Helmets')
    expect(saveName('', list[0], null)).toBe('Moto apparel 50 × 25')
    expect(saveName('', null, withSize(null, '62x29'))).toBe('Labels 62 × 29 mm')
    expect(sameName(list, 'moto apparel 50 × 25 ')?.id).toBe('t1')
    expect(sameName(list, 'Helmets')).toBeNull()
  })

  it('what is saved and sent: the full config (rows and size filled) and, with a save, the market', () => {
    const full = outputTemplate({ labelSize: { widthMm: 50, heightMm: 25 }, rows: [{ badgeText: 'SKU', valueSource: 'sku' }] })
    expect(full.labelSize).toEqual({ widthMm: 50, heightMm: 25 })
    expect(full.rows).toEqual([{ id: '1', badgeText: 'SKU', valueSource: 'sku', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true }])
    expect(full.showListingTitle).toBe(true)
    expect(outputTemplate(null).rows).toHaveLength(3)
    expect(templateConfig(null, 'DE')).toMatchObject({ marketplace: 'DE', labelSize: { widthMm: 101.6, heightMm: 76.2 } })
  })

  it('the notices: saved or updated for everyone; a refusal says nothing changed; no answer says the outcome is not known', () => {
    expect(templateSaved('Helmets', false)).toEqual({ tone: 'success', title: 'Template saved', description: '“Helmets” is saved for everyone in this business, with every setting of the label.' })
    expect(templateSaved('Helmets', true).title).toBe('Template updated')
    expect(templateFailed('Nexus answered 500.')).toEqual({ tone: 'danger', title: 'The template could not be saved', description: 'Nexus answered 500. Nothing was changed.' })
    const lost = templateFailed('No answer from Nexus.', true)
    expect(lost.title).toBe('The template may or may not be saved')
    expect(lost.description).not.toContain('Nothing was changed')
    expect(lost.description).toMatch(/Look in Saved template before you save again/)
  })

  it('a save never makes a twin: it waits for the read, reads again after a failed read or an unknown outcome, then PUT or POST', () => {
    const list = [saved('t1', 'Helmets')]
    expect(saveStep('reading', false, list, 'Helmets')).toEqual({ kind: 'wait' })
    expect(saveStep('failed', false, list, 'New one')).toEqual({ kind: 'read' })
    expect(saveStep('read', true, list, 'New one')).toEqual({ kind: 'read' })
    expect(saveStep('read', false, list, 'helmets')).toEqual({ kind: 'put', target: list[0] })
    expect(saveStep('read', false, list, 'New one')).toEqual({ kind: 'post' })
  })
})

describe('the outputs', () => {
  const TYPED = line('GALE-JKT-BLK-L', { fnsku: 'X00GALE01L', quantity: 2, listingTitle: 'GALE Touring Jacket' })

  it('the button counts the labels that will print: lines with an FNSKU, not still being read', () => {
    expect(printableLabels([TYPED, XAVIA, { ...TYPED, sku: 'L', loading: true }])).toBe(2)
    expect(totalLabels([TYPED, XAVIA])).toBe(6)
  })

  it('the keys: ⌘ alone on a Mac, Ctrl alone elsewhere; a held key\'s repeats are no new press', () => {
    const k = (over: Partial<{ key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; repeat: boolean }>) =>
      ({ key: 'd', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, repeat: false, ...over })
    expect(outputKey(k({ metaKey: true }), true)).toBe('pdf')
    expect(outputKey(k({ metaKey: true, shiftKey: true, key: 'D' }), true)).toBe('a4')
    expect(outputKey(k({ metaKey: true, key: 'p' }), true)).toBe('print')
    expect(outputKey(k({ ctrlKey: true }), true)).toBeNull()
    expect(outputKey(k({ ctrlKey: true, key: 'p' }), false)).toBe('print')
    expect(outputKey(k({ metaKey: true }), false)).toBeNull()
    expect(outputKey(k({ metaKey: true, repeat: true }), true)).toBeNull()
    expect(outputKey(k({ metaKey: true, key: 'k' }), true)).toBeNull()
    expect(outputKey(k({ metaKey: true, shiftKey: true, key: 'p' }), true)).toBeNull()
  })

  it('one item per label, only lines with an FNSKU; a line without one is named, never printed', () => {
    const plan = outputPlan([TYPED, XAVIA], null)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.total).toBe(2)
    expect(plan.items.map((i) => i.sku)).toEqual(['GALE-JKT-BLK-L', 'GALE-JKT-BLK-L'])
    expect(plan.items[0]).toMatchObject({ fnsku: 'X00GALE01L', listingTitle: 'GALE Touring Jacket' })
    expect(plan.notes).toEqual(['Left out, no FNSKU yet: XAVIA-HLM-WHT-L.'])
  })

  it('nothing to print: no line, all at 0, or no FNSKU anywhere — the reason, and no request', () => {
    expect(outputPlan([], null)).toEqual({ ok: false, reason: 'No labels to print: add a SKU, or raise a quantity above 0.' })
    expect(outputPlan([{ ...TYPED, quantity: 0 }], null).ok).toBe(false)
    expect(outputPlan([XAVIA], null)).toEqual({ ok: false, reason: 'No SKU on the list has an FNSKU yet (XAVIA-HLM-WHT-L).' })
    expect(outputPlan([{ ...TYPED, loading: true }], null).ok).toBe(false)
  })

  it('more than one file holds is refused with the cap', () => {
    const plan = outputPlan([{ ...TYPED, quantity: MAX_LABELS_PER_FILE + 1 }], null)
    expect(plan).toEqual({ ok: false, reason: '5,001 labels is more than one file holds (5,000). Lower the quantities, or print in parts.' })
  })

  it('warns, without stopping, about a missing listing title (only while it is switched on) and an FNSKU that looks wrong', () => {
    const odd = { ...TYPED, fnsku: 'B0GALE01LX', listingTitle: null }
    const plan = outputPlan([odd], null)
    expect(plan.ok && plan.notes).toEqual([
      'No listing title for GALE-JKT-BLK-L: Amazon asks for one on the label.',
      'The FNSKU of GALE-JKT-BLK-L does not look like Amazon\'s (X and 9 letters or digits).',
    ])
    const noTitle = outputPlan([odd], withSwitch(null, 'showListingTitle', false))
    expect(noTitle.ok && noTitle.notes).toHaveLength(1)
  })

  it('the requests: PDF and Print one label per page, A4 on sheets, ZPL at 203 dpi; the template as the card shows it', () => {
    const look = withSize(null, '50x25')
    const items = [{ sku: 'A' }]
    expect(outputRequest('pdf', items, look)).toMatchObject({ path: '/api/fulfillment/fnsku/pdf', body: { items, mode: 'label', template: { labelSize: { widthMm: 50, heightMm: 25 } } } })
    expect(outputRequest('print', items, look).body.mode).toBe('label')
    expect(outputRequest('a4', items, look).body.mode).toBe('a4')
    expect(outputRequest('zpl', items, look)).toMatchObject({ path: '/api/fulfillment/fnsku/zpl', body: { items, dpi: 203 } })
  })

  it('an A4 sheet holds what the PDF service lays out (the board: 30 at 50 × 25, 27 at 62 × 29, 18 at 70 × 30)', () => {
    expect([perSheet(withSize(null, '50x25')), perSheet(withSize(null, '62x29')), perSheet(withSize(null, '70x30'))]).toEqual([30, 27, 18])
    expect(perSheet({ ...withSize(null, '50x25'), sheetCols: 2 })).toBe(20)
  })

  it('the board\'s notices, saying where the file went', () => {
    const look = withSize(null, '50x25')
    expect(outputDone('pdf', 7, look, [], false)).toEqual({
      tone: 'success', title: 'PDF ready: 7 labels', description: 'One label per page at 50 × 25 mm, for a thermal printer. It is in your downloads.',
    })
    expect(outputDone('a4', 31, look, [], true)).toEqual({
      tone: 'success', title: 'A4 sheets ready: 2 sheets', description: '31 labels, 30 to a sheet, for a regular printer. It opens in a new tab.',
    })
    expect(outputDone('zpl', 7, look, ['Left out, no FNSKU yet: X.'], false).description).toBe('7 labels in Zebra ZPL II at 203 dpi. It is in your downloads. Left out, no FNSKU yet: X.')
    expect(outputDone('print', 1, look, [], true).title).toBe('Ready to print: 1 label')
    expect(outputFailed('zpl', 'Nexus answered 500.')).toEqual({ tone: 'danger', title: 'The ZPL file could not be made', description: 'Nexus answered 500. Nothing was printed.' })
  })

  it('the server\'s words for a refusal; the file\'s name', () => {
    expect(refusal(400, '{"error":"items[] required"}')).toBe('items[] required.')
    expect(refusal(502, 'Bad gateway')).toBe('Bad gateway.')
    expect(refusal(500, '')).toBe('Nexus answered 500.')
    expect(refusal(null, '')).toBe('No answer from Nexus.')
    expect(outputFileName('pdf', 'plan-pl1', '2026-12-11')).toBe('fnsku-plan-pl1-2026-12-11-label.pdf')
    expect(outputFileName('a4', null, '2026-12-11')).toBe('fnsku-2026-12-11-a4.pdf')
    expect(outputFileName('zpl', 'shipment-INB 1', '2026-12-11')).toBe('fnsku-shipment-INB_1-2026-12-11-203dpi.zpl')
  })
})

describe('nothing to print: the counts agree and the outputs are held with the reason', () => {
  const READY = line('GALE-JKT-BLK-L', { fnsku: 'X00GALE01L', quantity: 2 })

  it('the SKUs card tag and the Download PDF count say the same thing', () => {
    // A plan whose 7 labels have no FNSKU: the button says 0 labels, so the tag never says a bare "7 labels".
    const bare = [line('A', { quantity: 3 }), line('B', { quantity: 4 })]
    expect(PAGE_COPY.pdf(printableLabels(bare))).toBe('Download PDF · 0 labels')
    expect(skusTag(bare)).toBe('7 labels · 0 printable')
    expect(skusTag([READY, line('B', { quantity: 4 })])).toBe('6 labels · 2 printable')
    // Everything prints: one number, as the board draws it.
    expect(skusTag([READY])).toBe('2 labels')
    expect(skusTag([])).toBe('0 labels')
  })

  it('held with an honest reason: no SKUs, quantities at 0, no FNSKU yet, the FNSKUs still being read, too many', () => {
    expect(outputHold([])).toBe('No labels to print: add a SKU, or raise a quantity above 0.')
    expect(outputHold([{ ...READY, quantity: 0 }])).toBe('No labels to print: add a SKU, or raise a quantity above 0.')
    expect(outputHold([line('A', { quantity: 3 }), line('B', { quantity: 4 })])).toBe('No SKU on the list has an FNSKU yet (A, B).')
    expect(outputHold([{ ...READY, loading: true }])).toBe('Reading the FNSKUs from Amazon: wait for them.')
    expect(outputHold([{ ...READY, quantity: MAX_LABELS_PER_FILE + 1 }])).toMatch(/more than one file holds/)
  })

  it('something prints: nothing held', () => {
    expect(outputHold([READY])).toBeUndefined()
    expect(outputHold([READY, line('B', { quantity: 4 })])).toBeUndefined()
  })
})

describe('the barcode (plan §3: one encoder, the dot grid, the readout)', () => {
  it('the 4 × 3 in look: two columns, the slot the PDF uses, a module of whole dots at 203 dpi, and the readout', async () => {
    const { barsReadout } = await import('./fnskuLabelsModel')
    const g = previewWords({ ...GALE, fnsku: 'X001ABCDEF' }, null, 'DE').geometry
    expect(g.layout).toBe('two-column')
    expect(g.dpi).toBe(203)
    expect(g.barcode.width).toBeCloseTo(101.6 * 0.38 - 4, 6)
    expect(g.bars?.dotsPerModule).toBe(1)
    const r = barsReadout(g)!
    expect(r.text).toBe('Bars 0.13 mm (1 dot @203) · 21 mm wide')
    expect(r.caption).toBe('Bars shown to scale; the printer draws them at 1 dot each.')
    // too thin: the fix in words, with the width that would give 2 dots
    expect(r.warn).toBe('Bars of 0.13 mm are too thin to scan reliably (under 0.25 mm, 1 printer dot). Raise Width to 120 %, use Stacked or pick a bigger label.')
  })

  it('50 × 25 stacked: the barcode across the full width at 2 dots (0.25 mm), no warning; 300 dpi gives 3 dots', async () => {
    const { barsReadout } = await import('./fnskuLabelsModel')
    const look = withSize({}, '50x25')
    const g = previewWords({ ...GALE, fnsku: 'X001ABCDEF' }, look, 'DE').geometry
    expect(g.layout).toBe('stacked')
    expect(g.stacked?.bars.h).toBeGreaterThanOrEqual(5)
    expect(g.barcode).toMatchObject({ x: 2, width: 46 })
    expect(barsReadout(g)).toMatchObject({ text: 'Bars 0.25 mm (2 dots @203) · 41 mm wide', warn: null })
    const g300 = previewWords({ ...GALE, fnsku: 'X001ABCDEF' }, { ...look, dpi: 300 }, 'DE').geometry
    expect(barsReadout(g300)?.text).toBe('Bars 0.25 mm (3 dots @300) · 42 mm wide')
  })

  it('a barcode that cannot fit holds the outputs with the reason (the routes would refuse it)', async () => {
    const { outputHold } = await import('./fnskuLabelsModel')
    const line = { ...GALE, fnsku: 'X001ABCDEF', quantity: 1 }
    const twoColSmall = { labelSize: { widthMm: 50, heightMm: 25 }, layout: 'two-column' as const }
    expect(outputHold([line], twoColSmall)).toMatch(/^The barcode does not fit this label at 203 dpi.*Use Stacked or pick a bigger label\.$/)
    expect(outputHold([line], withSize({}, '50x25'))).toBeUndefined()
    expect(outputHold([{ ...line, fnsku: 'X00€ABC123' }], null)).toMatch(/cannot carry/)
  })

  it('the ZPL goes at the template\'s dpi, and says so', async () => {
    const { outputRequest, outputFileName, outputDone } = await import('./fnskuLabelsModel')
    expect(outputRequest('zpl', [], { dpi: 300 }).body.dpi).toBe(300)
    expect(outputRequest('zpl', [], null).body.dpi).toBe(203)
    expect(outputRequest('pdf', [], { dpi: 300 }).body.template).toMatchObject({ dpi: 300 })
    expect(outputFileName('zpl', null, '2026-12-11', 300)).toBe('fnsku-2026-12-11-300dpi.zpl')
    expect(outputDone('zpl', 2, { dpi: 300 }, [], false).description).toContain('at 300 dpi')
  })
})

describe('the Template card sections (plan §2)', () => {
  it('custom size: 20–300 mm to 0.5 mm, the other side kept; a preset size is not custom', async () => {
    const { withCustomSize, isCustomSize } = await import('./fnskuLabelsModel')
    const a = withCustomSize(withSize({}, '50x25'), 'widthMm', 57.3)
    expect(a.labelSize).toMatchObject({ widthMm: 57.5, heightMm: 25, preset: 'custom' })
    expect(withCustomSize(a, 'heightMm', 5).labelSize).toMatchObject({ heightMm: 20 })
    expect(withCustomSize(a, 'heightMm', 900).labelSize).toMatchObject({ heightMm: 300 })
    expect(isCustomSize(a)).toBe(true)
    expect(isCustomSize(withSize({}, '62x29'))).toBe(false)
  })

  it('scales as percents (50–200), the three fonts, Amazon\'s ten conditions plus a word of your own', async () => {
    const { pctOf, scaleOf, fontOf, conditionChoice, FBA_CONDITIONS, CUSTOM_CONDITION, lookValue } = await import('./fnskuLabelsModel')
    expect([pctOf(undefined), pctOf(1.25), scaleOf(150), scaleOf(20), scaleOf(400)]).toEqual([100, 125, 1.5, 0.5, 2])
    expect([fontOf(null), fontOf({ fontFamily: 'Courier' }), fontOf({ fontFamily: 'Times-Roman' }), fontOf({ fontFamily: 'Georgia' })]).toEqual(['Helvetica', 'Courier', 'Times-Roman', 'Helvetica'])
    expect(FBA_CONDITIONS).toHaveLength(10)
    expect([conditionChoice(null), conditionChoice({ condition: 'Refurbished' }), conditionChoice({ condition: 'B-stock' })]).toEqual(['New', 'Refurbished', CUSTOM_CONDITION])
    expect([lookValue(null, 'columnSplitPct'), lookValue({ columnSplitPct: 45 }, 'columnSplitPct')]).toEqual([38, 45])
  })

  it('every option reaches the PDF and the ZPL: the template sent carries it', async () => {
    const { outputRequest, withLook } = await import('./fnskuLabelsModel')
    const look = withLook(withSize({}, '70x30'), { fontFamily: 'Courier', badgeFontScale: 1.5, condition: 'Used - Good', logoUrl: 'https://x/logo.png', logoHeightPct: 30, paddingMm: 1.5, dpi: 300 })
    expect(outputRequest('pdf', [], look).body.template).toMatchObject({ layout: 'stacked', fontFamily: 'Courier', badgeFontScale: 1.5, condition: 'Used - Good', logoUrl: 'https://x/logo.png', logoHeightPct: 30, paddingMm: 1.5, dpi: 300 })
  })
})

describe('rows and A4 sheets (plan §2)', () => {
  it('rows: ids filled, add, remove, update, reorder; the template sent carries them in order', async () => {
    const m = await import('./fnskuLabelsModel')
    const base = m.rowsOf(null)
    expect(base.map((r) => r.id)).toEqual(['1', '2', '3'])
    const added = m.addRow(null)
    expect(m.rowsOf(added).map((r) => r.id)).toEqual(['1', '2', '3', '4'])
    const edited = m.updateRow(added, '4', { badgeText: 'LOT', customValue: 'A12', boldValue: false })
    expect(m.rowsOf(edited)[3]).toMatchObject({ id: '4', badgeText: 'LOT', valueSource: 'custom', customValue: 'A12', boldValue: false })
    const moved = m.reorderRows(edited, ['4', '1', '2', '3'])
    expect(m.outputRequest('pdf', [], moved).body.template).toMatchObject({ rows: [{ badgeText: 'LOT' }, { badgeText: 'MODEL' }, { badgeText: 'COLOR' }, { badgeText: 'GEN.' }] })
    expect(m.rowsOf(m.removeRow(moved, '1')).map((r) => r.id)).toEqual(['4', '2', '3'])
    // rows without ids, or with twins, get their own
    expect(m.rowsOf({ rows: [{ badgeText: 'A' }, { id: 'x', badgeText: 'B' }, { id: 'x', badgeText: 'C' }] }).map((r) => r.id)).toEqual(['row-1', 'x', 'row-3'])
  })

  it('A4: labels per sheet from the ONE formula, column choices capped at the safe count', async () => {
    const m = await import('./fnskuLabelsModel')
    expect(m.perSheet(withSize({}, '50x25'))).toBe(30)
    expect(m.perSheet({ ...withSize({}, '50x25'), sheetCols: 2 })).toBe(20)
    const choices = m.sheetColChoices(withSize({}, '50x25'))
    expect(choices[0]).toEqual({ value: '', label: 'Auto' })
    expect(choices.length - 1).toBeGreaterThanOrEqual(4)
    expect(m.sheetColChoices(null).length).toBeLessThan(choices.length)
  })

  it('Fill N sheets: quantities scaled to fill exactly N sheets, ratios kept, only lines that print', async () => {
    const m = await import('./fnskuLabelsModel')
    const lines = [
      { ...GALE, sku: 'A', fnsku: 'X00AAAAAAA', quantity: 1 },
      { ...GALE, sku: 'B', fnsku: 'X00BBBBBBB', quantity: 3 },
      { ...GALE, sku: 'C', fnsku: '', quantity: 5 },
    ]
    const look = withSize({}, '50x25')
    const filled = m.fillSheets(lines, look, 2)
    expect(filled.filter((l) => l.fnsku).reduce((n, l) => n + l.quantity, 0)).toBe(60)
    expect(filled.map((l) => l.quantity)).toEqual([15, 45, 5])
  })
})

describe('manage templates (plan PR 6)', () => {
  const T = (id: string, name: string, isDefault = false) => ({ id, name, isDefault, config: {} })
  it('a copy name no template has: (copy), (copy 2), …', async () => {
    const { copyName } = await import('./fnskuLabelsModel')
    expect(copyName([], 'Moto 50')).toBe('Moto 50 (copy)')
    expect(copyName([T('a', 'Moto 50 (copy)')], 'Moto 50')).toBe('Moto 50 (copy 2)')
    expect(copyName([T('a', 'Moto 50 (copy)'), T('b', 'moto 50 (copy 2)')], 'Moto 50 (copy)')).toBe('Moto 50 (copy 3)')
  })
  it('each button says why it waits', async () => {
    const { manageHeld } = await import('./fnskuLabelsModel')
    const a = T('a', 'Moto 50', true), b = T('b', 'Helmets')
    expect(manageHeld('copy', null, '', [a], undefined)).toBe('Pick a saved template first.')
    expect(manageHeld('default', a, '', [a], undefined)).toBe('This template is the default already.')
    expect(manageHeld('default', b, '', [a, b], undefined)).toBeUndefined()
    expect(manageHeld('rename', b, '', [a, b], undefined)).toBe('Type the new name in Template name first.')
    expect(manageHeld('rename', b, 'moto 50', [a, b], undefined)).toBe('A template is called “Moto 50” already.')
    expect(manageHeld('rename', b, 'Helmets 70', [a, b], undefined)).toBeUndefined()
    expect(manageHeld('new', null, 'Helmets', [a, b], undefined)).toMatch(/already/)
    expect(manageHeld('new', null, '', [a, b], undefined)).toBeUndefined()
    expect(manageHeld('delete', b, '', [a, b], 'Saving the template: wait for it.')).toBe('Saving the template: wait for it.')
  })
  it('the Delete question names the template and says when it is the default', async () => {
    const { deleteQuestion, MANAGE_COPY } = await import('./fnskuLabelsModel')
    const q = deleteQuestion(T('a', 'Moto 50', true))
    expect(q.title).toBe('Delete “Moto 50”?')
    expect(q.consequences[0]).toMatch(/default/)
    expect(MANAGE_COPY.keep).toBe('Keep template')
  })
})

describe('the SKU tools (plan PR 7)', () => {
  const L = (sku: string, over: Record<string, unknown> = {}) => ({ ...GALE, sku, fnsku: 'X00AAAAAAA', quantity: 1, ...over })
  it('the old FNSKU format hints', async () => {
    const { fnskuHint } = await import('./fnskuLabelsModel')
    expect([fnskuHint(''), fnskuHint('X0029S704D'), fnskuHint('x001hhjsxj')]).toEqual([null, null, null])
    expect(fnskuHint('B07XYZ1234')).toBe('Looks like an ASIN: an FNSKU starts with X.')
    expect(fnskuHint('X00123')).toBe('An FNSKU has 10 letters and digits; this has 6.')
    expect(fnskuHint('Y001234567')).toBe('An FNSKU starts with X.')
    expect(fnskuHint('X00123-567')).toBe('Only the letters A–Z and the digits 0–9.')
  })
  it('a typed FNSKU locks the line; cleared it unlocks', async () => {
    const { setFnsku, refetchable } = await import('./fnskuLabelsModel')
    const typed = setFnsku([L('A', { fnsku: '' })], 'A', ' x00bbbbbbb ')
    expect(typed[0]).toMatchObject({ fnsku: 'X00BBBBBBB', manuallyEdited: true })
    expect(refetchable(typed)).toEqual([])
    const cleared = setFnsku(typed, 'A', '')
    expect(cleared[0]).toMatchObject({ fnsku: '', manuallyEdited: false })
    expect(refetchable(cleared)).toEqual(['A'])
  })
  it('paste: one per line or comma, each once; one on the list is skipped', async () => {
    const { pastedSkus, addPasted, pastedWords } = await import('./fnskuLabelsModel')
    expect(pastedSkus('A, B\nC\n\nA\tD')).toEqual(['A', 'B', 'C', 'D'])
    const r = addPasted([L('B')], ['A', 'B', 'C'])
    expect(r.added).toEqual(['A', 'C'])
    expect(r.next.map((l) => [l.sku, l.quantity])).toEqual([['B', 1], ['A', 1], ['C', 1]])
    expect(pastedWords(2, 1)).toBe('Added 2, skipped 1 already on the list.')
    expect(pastedWords(3, 0)).toBe('Added 3.')
  })
  it('scan: an FNSKU adds a label of its own or one more; a SKU is added and read, or one more', async () => {
    const { scanned } = await import('./fnskuLabelsModel')
    expect(scanned([], '  ')).toBeNull()
    const a = scanned([L('A')], 'x00aaaaaaa')!
    expect([a.next[0].quantity, a.read, a.sku]).toEqual([2, null, 'A'])
    const b = scanned([], 'X00CCCCCCC')!
    expect(b.next[0]).toMatchObject({ sku: 'X00CCCCCCC', fnsku: 'X00CCCCCCC', manuallyEdited: true })
    const c = scanned([], 'GALE-JKT-BLK-M')!
    expect([c.read, c.next[0].fnsku]).toEqual(['GALE-JKT-BLK-M', ''])
  })
  it('the print order: the shown SKUs reorder, the hidden keep their places', async () => {
    const { reorderLines, removeLines } = await import('./fnskuLabelsModel')
    const lines = ['A', 'B', 'C', 'D'].map((k) => L(k))
    expect(reorderLines(lines, ['D', 'A', 'B', 'C']).map((l) => l.sku)).toEqual(['D', 'A', 'B', 'C'])
    // B hidden by a search: A, C, D shown and moved to C, D, A
    expect(reorderLines(lines, ['C', 'D', 'A']).map((l) => l.sku)).toEqual(['C', 'B', 'D', 'A'])
    expect(removeLines(lines, new Set(['B', 'D'])).map((l) => l.sku)).toEqual(['A', 'C'])
  })
  it('the outputs ask first about an FNSKU that is not Amazon\'s or a label without a title', async () => {
    const { outputDoubts } = await import('./fnskuLabelsModel')
    expect(outputDoubts([L('A')], null)).toEqual([])
    const d = outputDoubts([L('A', { fnsku: 'B07XYZ1234' }), L('B', { listingTitle: null, productName: null })], null)
    expect(d[0]).toMatch(/1 FNSKU does not look like Amazon's.*A\./)
    expect(d[1]).toMatch(/1 label has no title: B\./)
    // the title switched off: no title is fine
    expect(outputDoubts([L('B', { listingTitle: null, productName: null })], { showListingTitle: false })).toEqual([])
  })
  it('the SVG file: one vector label per SKU, the bars on the dot grid, in mm', async () => {
    const { buildLabelsSvg } = await import('./svgExport')
    const { previewWords } = await import('./fnskuLabelsModel')
    const svg = buildLabelsSvg([previewWords(L('A'), withSize({}, '50x25'), 'DE'), previewWords(L('B'), withSize({}, '50x25'), 'DE')])
    expect(svg).toMatch(/^<\?xml/)
    expect(svg).toContain('width="50mm" height="55mm" viewBox="0 0 50 55"')
    expect(svg).not.toContain('foreignObject')
    expect(svg).toContain('X00AAAAAAA')
    // 50 × 25 stacked at 203 dpi: 2 dots a module, every bar a whole number of dots (0.125 mm each)
    const widths = [...svg.matchAll(/<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="[\d.]+"\/>/g)].map((m) => Number(m[1]))
    expect(widths.length).toBeGreaterThan(20)
    for (const w of widths) expect(Math.abs(w / (25.4 / 203) - Math.round(w / (25.4 / 203)))).toBeLessThan(1e-3)
  })
})

describe('review fixes', () => {
  it('the template sent names its layout and caps a column count the bars cannot take', async () => {
    const { outputTemplate, sheetColsValue, withCustomSize } = await import('./fnskuLabelsModel')
    const custom = withCustomSize(withSize({}, '101.6x76.2'), 'widthMm', 60)
    expect(outputTemplate({ ...custom, layout: undefined }).layout).toBe('two-column')
    const look = { ...withSize({}, '101.6x76.2'), sheetCols: 9 }
    const sent = outputTemplate(look)
    expect(sent.sheetCols).toBeLessThan(9)
    expect(sheetColsValue(look)).toBe(String(sent.sheetCols))
  })
  it('SVG: the stacked rows sit one line apart', async () => {
    const { buildLabelsSvg } = await import('./svgExport')
    const { previewWords } = await import('./fnskuLabelsModel')
    const w = previewWords({ ...GALE, fnsku: 'X00AAAAAAA' }, withSize({}, '62x29'), 'DE')
    const band = w.geometry.stacked!.band!
    const svg = buildLabelsSvg([w])
    const ys = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)" font-size="([\d.]+)"/g)].slice(0, band.rows).map((m) => Number(m[1]))
    expect(ys[0]).toBeLessThan(band.y + band.h + 0.01)
  })
})
