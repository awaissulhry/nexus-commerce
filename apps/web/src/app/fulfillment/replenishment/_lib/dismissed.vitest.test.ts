/** A dismissed suggestion waits for nobody: not in To decide, not in By supplier or its "Draft all", not in Made in house. */
import { describe, expect, it } from 'vitest'
import { dueBySupplier } from '../_rules/autoPoModel'
import { currentNode, flowSegments } from '../_shell/replFlow'
import { filterRows, suggestionsAddress, whyNotHere, type SuggestionRow } from '../_suggestions/suggestionsModel'
import { toMake } from '../_supplier/inHouseModel'
import { draftable, supplierGroups, toDraftGroups } from '../_supplier/supplierModel'
import { heroOf, windowRowFrom } from '../_window/skuWindowModel'
import { restoredWords, waitsForOrder } from './dismissed'

const HELD = { at: '2026-12-15T10:00:00.000Z', until: '2026-12-29T10:00:00.000Z' }
const row = (sku: string, over: Partial<SuggestionRow> = {}): SuggestionRow => ({
  productId: `p-${sku}`, sku, name: sku, currentStock: 10, effectiveStock: 10, inboundWithinLeadTime: 0, totalOpenInbound: 0, unitsSold30d: 30,
  velocity: 1, forecastSource: 'FORECAST', daysOfStockLeft: 10, reorderPoint: 40, reorderQuantity: 48, urgency: 'CRITICAL', needsReorder: true,
  isManufactured: false, parentId: null, parentSku: null, parentName: null, thumbnailUrl: null, fulfillmentMethod: 'FBM', fbaStock: 0, fbmStock: 10,
  preferredSupplierId: 's1', supplierName: 'MOSS Outdoor GmbH', leadTimeDays: 35, unitCostCents: 1000, unitCostCurrency: 'EUR', fxRateUsed: null,
  recommendationId: `rec-${sku}`, ...over,
})
const rows = [row('OPEN'), row('GONE', { dismissed: HELD }), row('CALM', { needsReorder: false }), row('MAKE', { isManufactured: true }), row('MAKE-GONE', { isManufactured: true, dismissed: HELD })]
const skus = (query: string) => filterRows(rows, suggestionsAddress(query)).map(r => r.sku)

describe('a dismissed suggestion', () => {
  it('is not in To decide, also with "SKUs that need nothing" on', () => {
    expect(skus('')).toEqual(['OPEN', 'MAKE'])
    expect(skus('filter=NEEDS_REORDER')).toEqual(['OPEN', 'MAKE'])
    expect(skus('more=all')).toEqual(['OPEN', 'CALM', 'MAKE'])
  })
  it('is in the Dismissed list, alone with the others', () => expect(skus('filter=DISMISSED')).toEqual(['GONE', 'MAKE-GONE']))
  it('comes back when the server says the hold ended', () => expect(waitsForOrder({ needsReorder: true, dismissed: null })).toBe(true))

  it('"Draft all" never sends it, also when its supplier is ticked', () => {
    const groups = supplierGroups({ rows })
    expect(groups).toHaveLength(1)
    expect(groups[0].lines.map(l => l.row.sku)).toEqual(['OPEN'])
    expect(toDraftGroups(groups.filter(draftable)).flatMap(g => g.lines.map(l => l.row.sku))).toEqual(['OPEN'])
  })
  it('a supplier with only dismissed SKUs has no row', () => expect(supplierGroups({ rows: [rows[1]] })).toEqual([]))
  it('is not in Made in house, and auto-PO does not count it as due', () => {
    expect(toMake(rows, []).map(m => m.row.sku)).toEqual(['MAKE'])
    expect(dueBySupplier(rows).get('s1')).toBe(1)
  })
  it('the window and "Why isn\'t my SKU here?" say until when', () => {
    expect(heroOf(windowRowFrom(rows[1])!, { now: Date.parse(HELD.at) }).title).toBe('Dismissed until 29 Dec')
    expect(whyNotHere(rows, 'gone').verdict).toContain('Dismissed until 29 Dec')
  })
  it('the strip opens the Dismissed list', () => {
    expect(flowSegments(null).find(x => x.id === 'dismissed')?.href).toBe('/fulfillment/replenishment?filter=DISMISSED')
    expect(currentNode('/fulfillment/replenishment?filter=DISMISSED')).toBe('dismissed')
    expect(currentNode('/fulfillment/replenishment')).toBe('toDecide')
  })
  it('the way back in words', () => {
    expect(restoredWords({ restored: 1 })).toBe('1 suggestion is back in To decide')
    expect(restoredWords({ restored: 2, alreadyOpen: 1, failed: [{}] })).toBe('2 suggestions are back in To decide · 1 was already there · 1 not brought back')
  })
})
