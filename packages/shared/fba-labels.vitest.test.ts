/**
 * FBA v3 FB-16 — the label run (board F55): item label sources, rows in print order, Heavy, box content words, pallets
 * coming later.
 */
import { describe, expect, it } from 'vitest'
import {
  FBA_LABEL_KINDS, fbaItemLabelPlan, fbaItemLabelSource, fbaLabelRows, fbaLabelTotals, isFbaPalletMode, type FbaLabelFacts,
} from './fba-labels.js'

const facts = (over: Partial<FbaLabelFacts> = {}): FbaLabelFacts => ({
  atAmazon: true,
  writesOn: true,
  items: [
    { productId: 'p1', sku: 'GALE-JKT-BLK-L', msku: 'GALE-JKT-BLK-L', units: 48, labelOwner: 'SELLER', fnsku: 'X004AAA' },
    { productId: 'p2', sku: 'XAVIA-HLM-WHT-L', msku: 'XAVIA-HLM-WHT-L', units: 9, labelOwner: 'SELLER', fnsku: null },
    { productId: 'p3', sku: 'GALE-JKT-GRY-M', msku: 'GALE-JKT-GRY-M', units: 24, labelOwner: 'NONE', fnsku: null },
  ],
  shipments: [
    { shipmentId: 'FBA15K2XQ7RM', boxIds: ['FBA15K2XQ7RMU000001', 'FBA15K2XQ7RMU000002'], shippingMode: 'GROUND_SMALL_PARCEL' },
    { shipmentId: 'FBA15K2XQ8TN', boxIds: ['FBA15K2XQ8TNU000001'], shippingMode: 'GROUND_SMALL_PARCEL' },
  ],
  heavyBoxes: [{ ref: 'FBA15K2XQ7RMU000002', boxNumber: 2, weightKg: 16.9 }],
  contentMode: 'API',
  contentSent: true,
  ...over,
})
const row = (f: FbaLabelFacts, kind: string) => fbaLabelRows(f).find((r) => r.kind === kind)!

describe('item label sources', () => {
  it('SELLER with a known FNSKU prints here; a new SKU is made by Amazon; AMAZON / NONE print nothing', () => {
    expect(fbaItemLabelSource({ labelOwner: 'SELLER', fnsku: 'X00A' })).toBe('LOCAL')
    expect(fbaItemLabelSource({ labelOwner: null, fnsku: 'X00A' })).toBe('LOCAL')
    expect(fbaItemLabelSource({ labelOwner: 'SELLER', fnsku: ' ' })).toBe('AMAZON')
    expect(fbaItemLabelSource({ labelOwner: 'AMAZON', fnsku: 'X00A' })).toBe('BY_AMAZON')
    expect(fbaItemLabelSource({ labelOwner: 'NONE', fnsku: null })).toBe('MAKER')
    expect(fbaItemLabelPlan(facts().items).map((i) => [i.source, i.labels])).toEqual([['LOCAL', 48], ['AMAZON', 9], ['MAKER', 0]])
  })
})

describe('the rows', () => {
  it('come in print order: item, box, box content, heavy, pallet, bill of lading', () => {
    expect(fbaLabelRows(facts()).map((r) => r.kind)).toEqual([...FBA_LABEL_KINDS])
  })

  it('item labels: local + Amazon-made for the new SKU, the maker-barcode SKU named', () => {
    const item = row(facts(), 'ITEM')
    expect(item).toMatchObject({ state: 'READY', count: 57, waiting: 0, paper: 'ITEM_LABEL' })
    expect(item.forWords).toBe('2 SKUs · incl. 9 for XAVIA-HLM-WHT-L (new: made by Amazon) · GALE-JKT-GRY-M: maker barcode, no item label')
  })

  it('Amazon writes off: the new SKU waits (HELD words), the known ones still print', () => {
    const item = row(facts({ writesOn: false }), 'ITEM')
    expect(item).toMatchObject({ state: 'READY', count: 48, waiting: 9 })
    expect(item.words).toContain('Amazon writes are off')
    const only = row(facts({ writesOn: false, items: [facts().items[1]] }), 'ITEM')
    expect(only).toMatchObject({ state: 'HELD', count: 0, waiting: 9 })
    expect(row(facts({ atAmazon: false, items: [facts().items[1]] }), 'ITEM')).toMatchObject({ state: 'WAITING', count: 0, waiting: 9 })
  })

  it('box labels wait for Amazon\'s box ids; 2D wording when the market sends 2D', () => {
    expect(row(facts(), 'BOX')).toMatchObject({ state: 'READY', count: 3, paper: 'LABEL_100x150' })
    expect(row(facts({ shipments: [] }), 'BOX')).toMatchObject({ state: 'WAITING', count: 0 })
    expect(row(facts({ contentMode: 'BARCODE_2D' }), 'BOX').words).toContain('2D barcode')
  })

  it('box content: API sent / waiting, 2D on the box labels, manual an exception — never printed', () => {
    expect(row(facts(), 'BOX_CONTENT')).toMatchObject({ state: 'READY', count: 0, paper: null })
    expect(row(facts({ contentSent: false }), 'BOX_CONTENT').state).toBe('WAITING')
    expect(row(facts({ contentMode: 'BARCODE_2D' }), 'BOX_CONTENT').state).toBe('READY')
    expect(row(facts({ contentMode: 'MANUAL' }), 'BOX_CONTENT').state).toBe('EXCEPTION')
  })

  it('heavy: two a box over 15 kg (top and side); none → NONE', () => {
    expect(row(facts(), 'HEAVY')).toMatchObject({ state: 'READY', count: 2, forWords: 'Box 2 · top and side' })
    const two = row(facts({ heavyBoxes: [{ ref: 'a', boxNumber: 5, weightKg: 16 }, { ref: 'b', boxNumber: 6, weightKg: 17 }] }), 'HEAVY')
    expect(two).toMatchObject({ count: 4, forWords: 'Boxes 5 and 6 · top and side' })
    expect(row(facts({ heavyBoxes: [] }), 'HEAVY').state).toBe('NONE')
  })

  it('pallets: none in a parcel plan; with a pallet switch off a pallet plan says which, prints nothing', () => {
    expect(row(facts(), 'PALLET')).toMatchObject({ state: 'NONE', count: 0, forWords: 'No pallets in this plan' })
    const ltl = facts({ shipments: [{ shipmentId: 'FBA15P', boxIds: ['FBA15PU000001'], shippingMode: 'FREIGHT_LTL' }] })
    expect(row(ltl, 'PALLET')).toMatchObject({ state: 'COMING_LATER', count: 0 })
    expect(row(ltl, 'BOL').words).toBe('Pallets are off for this market: partnered pallet carrier not confirmed; pallet quotes are switched off on this server: not printed here.')
    expect(row(facts({ palletSwitches: { confirmed: true, quotesOn: false }, shipments: ltl.shipments }), 'PALLET').words).toBe('Pallets are off for this market: pallet quotes are switched off on this server: not printed here.')
    expect(isFbaPalletMode('FREIGHT_FTL_PALLET')).toBe(true)
    expect(isFbaPalletMode('FREIGHT_FTL_NONPALLET')).toBe(false)
  })

  it('FB-18: with the pallet path on, the pallet labels (4 a pallet) and the bill of lading print from Amazon', () => {
    const ltl = facts({ palletPath: true, shipments: [{ shipmentId: 'FBA15P', boxIds: ['FBA15PU000001'], shippingMode: 'FREIGHT_LTL', pallets: 2 }] })
    expect(row(ltl, 'PALLET')).toMatchObject({ state: 'READY', count: 8, forWords: '4 a pallet, one each side · 2 pallets' })
    expect(row(ltl, 'BOL')).toMatchObject({ state: 'READY', count: 1, paper: 'A4' })
    // Pallets not entered: the labels wait, the bill of lading still prints.
    const unknown = facts({ palletPath: true, shipments: [{ shipmentId: 'FBA15P', boxIds: [], shippingMode: 'FREIGHT_LTL', pallets: null }] })
    expect(row(unknown, 'PALLET')).toMatchObject({ state: 'WAITING', count: 0 })
    expect(row(unknown, 'BOL')).toMatchObject({ state: 'READY', count: 1 })
    // The gate off: Coming later, as before.
    expect(row(facts({ palletPath: false, shipments: [{ shipmentId: 'FBA15P', boxIds: [], shippingMode: 'FREIGHT_LTL', pallets: 2 }] }), 'PALLET').state).toBe('COMING_LATER')
  })

  it('totals count the READY rows only', () => {
    expect(fbaLabelTotals(fbaLabelRows(facts()))).toEqual({ labels: 57 + 3 + 2, waiting: 0, canPrint: true })
    expect(fbaLabelTotals(fbaLabelRows(facts({ items: [], shipments: [], heavyBoxes: [] })))).toEqual({ labels: 0, waiting: 0, canPrint: false })
  })
})
