import { describe, expect, it } from 'vitest'
import { applyTicks, tickedRows } from '../_lib/treeTicks'
import {
  apiQuery, buildPage, draftHoldWords, eventBanner, eurUnitCents, euros, familyOf, filterRows, focusTarget, groupSorted, hasFilters, orderStepOf, raiseWords,
  readFailedWords, readState, rowValueCents, sortRows, sortsOf, suggestionsAddress, suggestionsCsv, suggestionsQuery, tickNode,
  tiles, viewUnderAddress, whyLines, whyNotHere, type SuggestionRow,
} from './suggestionsModel'

function row(over: Partial<SuggestionRow> & { sku: string }): SuggestionRow {
  return {
    productId: `p-${over.sku}`, name: over.sku, currentStock: 10, effectiveStock: 10, inboundWithinLeadTime: 0, totalOpenInbound: 0,
    unitsSold30d: 30, velocity: 1, forecastSource: 'FORECAST', daysOfStockLeft: 10, orderByInDays: 5, orderByDate: null, orderByStatus: 'SOON',
    reorderPoint: 40, reorderQuantity: 48, urgency: 'HIGH', needsReorder: true, isManufactured: false, parentId: null, parentSku: null,
    parentName: null, thumbnailUrl: null, fulfillmentMethod: 'FBM', fbaStock: 0, fbmStock: 10, preferredSupplierId: 's1', supplierName: 'Shenzhen Ridewear Co.',
    leadTimeDays: 35, unitCostCents: 1000, unitCostCurrency: 'EUR', fxRateUsed: null, recommendationId: `rec-${over.sku}`,
    ...over,
  }
}

const jacket = (size: string, over: Partial<SuggestionRow> = {}) =>
  row({ sku: `GALE-JKT-BLK-${size}`, parentId: 'gale', parentName: 'GALE Touring Jacket · Black', parentSku: 'GALE-JKT-BLK', ...over })

describe('what the row offers: an old draft never hides the need', () => {
  const po = (over: Partial<NonNullable<SuggestionRow['openPurchaseOrders']>[number]> = {}) =>
    ({ purchaseOrderId: 'po1', poNumber: 'PO-1', status: 'DRAFT', expectedAt: null, remainingUnits: 1, supplierId: 's1', ...over })
  const gap = (over: Partial<NonNullable<SuggestionRow['orderGap']>> = {}) =>
    ({ need: 22, held: 0, covered: false, ask: 22, raise: null, noSupplier: false, draft: null, arrivalsCover: false, ...over })
  const need22 = (over: Partial<SuggestionRow>) => row({ sku: 'BAG', reorderQuantity: 22, ...over })

  it('the live case: a draft of 1 with no supplier, need 22 → order 22, never only "Open the draft"', () => {
    const r = need22({ openPurchaseOrders: [po({ supplierId: null })], orderGap: gap() })
    expect(orderStepOf(r)).toEqual({ kind: 'draft', ask: 22 })
    expect(draftHoldWords(r)).toBeNull()
  })
  it('the same draft and no preferred supplier → Set supplier', () => {
    const r = need22({ preferredSupplierId: null, supplierName: null, openPurchaseOrders: [po({ supplierId: null })], orderGap: gap({ noSupplier: true }) })
    expect(orderStepOf(r).kind).toBe('supplier')
  })
  it('a draft of 1 with the supplier → Raise PO-1 1 → 22', () => {
    const raise = { poId: 'po1', poNumber: 'PO-1', from: 1, to: 22 }
    const r = need22({ openPurchaseOrders: [po()], orderGap: gap({ held: 1, raise, draft: { poId: 'po1', poNumber: 'PO-1' } }) })
    const step = orderStepOf(r)
    expect(step).toEqual({ kind: 'raise', ask: 22, raise })
    expect(raiseWords(raise)).toBe('Raise PO-1 1 → 22')
    expect(draftHoldWords(r)).toBe('1 of 22 on a draft')
  })
  it('a PO in review holds a part → the rest goes on a draft', () => {
    const r = need22({ openPurchaseOrders: [po({ status: 'REVIEW', remainingUnits: 12 })], orderGap: gap({ held: 12, ask: 10, draft: { poId: 'po1', poNumber: 'PO-1' } }) })
    expect(orderStepOf(r)).toEqual({ kind: 'draft', ask: 10 })
  })
  it('a draft that covers the need → Open that draft, not the first one', () => {
    const r = need22({ openPurchaseOrders: [po({ supplierId: null }), po({ purchaseOrderId: 'po2', poNumber: 'PO-2', remainingUnits: 22 })], orderGap: gap({ held: 22, covered: true, ask: 0, draft: { poId: 'po2', poNumber: 'PO-2' } }) })
    expect(orderStepOf(r)).toMatchObject({ kind: 'open', draft: { poNumber: 'PO-2' } })
    expect(draftHoldWords(r)).toBe('In PO-2')
  })
  it('made in-house → a work order; an answer without the gap (an older server) → as before', () => {
    expect(orderStepOf(row({ sku: 'GLV', isManufactured: true, preferredSupplierId: null }))).toEqual({ kind: 'make', ask: 48 })
    expect(orderStepOf(row({ sku: 'A' }))).toEqual({ kind: 'draft', ask: 48 })
    expect(orderStepOf(row({ sku: 'A', openPurchaseOrders: [po()] }))).toMatchObject({ kind: 'open', draft: { poNumber: 'PO-1' } })
  })
})

describe('money in full euros', () => {
  it('never shows €100k–€999k ten times too big', () => {
    expect(euros(14_892_000)).toBe('€148,920')
    expect(euros(41_260_000)).toBe('€412,600')
    expect(euros(10_000_000)).toBe('€100,000')
  })
  it('turns a foreign unit cost into euros through its rate, and is honest when the rate is missing', () => {
    expect(eurUnitCents({ unitCostCents: 7710, unitCostCurrency: 'CNY', fxRateUsed: 7.71 })).toBe(1000)
    expect(eurUnitCents({ unitCostCents: 7710, unitCostCurrency: 'CNY', fxRateUsed: null })).toBeNull()
    expect(rowValueCents(row({ sku: 'A', unitCostCents: 3450, reorderQuantity: 168 }))).toBe(579_600)
    expect(rowValueCents(row({ sku: 'B', unitCostCents: null }))).toBeNull()
  })
})

describe('a family row is the SUM of its variations', () => {
  it('adds speed, stock, sales, order qty and value (never the average)', () => {
    const m = jacket('M', { velocity: 3.8, effectiveStock: 12, unitsSold30d: 112, reorderQuantity: 168, urgency: 'CRITICAL' })
    const l = jacket('L', { velocity: 1.8, effectiveStock: 9, unitsSold30d: 54, reorderQuantity: 48, urgency: 'CRITICAL' })
    const xl = jacket('XL', { velocity: 0.9, effectiveStock: 20, unitsSold30d: 27, reorderQuantity: 48 })
    const other = jacket('S', { needsReorder: false })
    const f = familyOf('gale', [m, l, xl], [m, l, xl, other])
    expect(f.velocity).toBeCloseTo(6.5)
    expect(f.stock).toBe(41)
    expect(f.sold).toBe(193)
    expect(f.orderQty).toBe(264)
    expect(f.valueCents).toBe((168 + 48 + 48) * 1000)
    expect(f.variations).toBe(4)
    expect(f.needing).toBe(3)
    expect(f.level).toBe('CRITICAL')
    expect(f.worst?.sku).toBe('GALE-JKT-BLK-L') // both Critical, the same cover: the SKU breaks the tie
  })
})

describe('sort applies to families AND inside them', () => {
  const rows = [
    row({ sku: 'Z-LOOSE', urgency: 'HIGH', orderByInDays: -6 }),
    jacket('XL', { urgency: 'HIGH', orderByInDays: -13 }),
    jacket('M', { urgency: 'CRITICAL', orderByInDays: -32 }),
    jacket('L', { urgency: 'CRITICAL', orderByInDays: -30 }),
    row({ sku: 'A-LOW', urgency: 'LOW', orderByInDays: 21 }),
  ]
  it('keeps the sort order inside a family, and the family where its first variation stands', () => {
    const groups = groupSorted(sortRows(rows, ['urgency.asc', 'orderBy.asc']))
    expect(groups.map(g => g.map(r => r.sku))).toEqual([
      ['GALE-JKT-BLK-M', 'GALE-JKT-BLK-L', 'GALE-JKT-BLK-XL'],
      ['Z-LOOSE'],
      ['A-LOW'],
    ])
  })
  it('a descending sort turns the rows inside the family too (live regrouped them by urgency)', () => {
    const groups = groupSorted(sortRows(rows, ['orderBy.desc']))
    expect(groups[0].map(r => r.sku)).toEqual(['A-LOW'])
    expect(groups[1].map(r => r.sku)).toEqual(['Z-LOOSE'])
    expect(groups[2].map(r => r.sku)).toEqual(['GALE-JKT-BLK-XL', 'GALE-JKT-BLK-L', 'GALE-JKT-BLK-M'])
  })
  it('uses Supply status then Order by when the address names no sort', () => {
    expect(sortsOf({ sorts: [] })).toEqual(['urgency.asc', 'orderBy.asc'])
    expect(sortsOf({ sorts: ['bogus.asc'] })).toEqual(['urgency.asc', 'orderBy.asc'])
  })
})

describe('the page', () => {
  const rows = [jacket('M', { urgency: 'CRITICAL' }), jacket('L', { urgency: 'CRITICAL' }), row({ sku: 'SOLO' }), jacket('XL')]
  it('counts SKUs in the footer and draws the family header over its variations', () => {
    const v = buildPage(rows, ['urgency.asc'], 1, 25, rows)
    expect(v.total).toBe(4)
    expect(v.rows.map(r => r.kind)).toEqual(['family', 'sku'])
    expect(v.rows[0].kind === 'family' && v.rows[0].sizes.map(r => r.id)).toEqual(['p-GALE-JKT-BLK-L', 'p-GALE-JKT-BLK-M', 'p-GALE-JKT-BLK-XL'])
    expect([v.families, v.plain]).toEqual([1, 1])
  })
  it('a page cut keeps the family header on both pages', () => {
    const p2 = buildPage(rows, ['urgency.asc'], 2, 2, rows)
    const head = p2.rows[0]
    expect(head.kind === 'family' && [head.sizes.length, head.family.childIds.length]).toEqual([1, 3])
  })
  it('a family box stands for all its sizes on the list; one size unticked under it is really out', () => {
    const v = buildPage(rows, ['urgency.asc'], 1, 25, rows)
    const nodes = v.rows.flatMap(r => (r.kind === 'family' ? [r, ...r.sizes] : [r])).map(tickNode)
    const all = applyTicks(new Set(), nodes, ['family:gale'])
    expect([...all].sort()).toEqual(['p-GALE-JKT-BLK-L', 'p-GALE-JKT-BLK-M', 'p-GALE-JKT-BLK-XL'])
    const boxes = tickedRows(all, nodes)
    expect(boxes).toContain('family:gale')
    expect([...applyTicks(all, nodes, boxes.filter(id => id !== 'p-GALE-JKT-BLK-M'))].sort()).toEqual(['p-GALE-JKT-BLK-L', 'p-GALE-JKT-BLK-XL'])
  })
})

describe('the keys act on the row you SEE', () => {
  it('the focused index is the drawn row, family headers included', () => {
    const rows = [jacket('M', { urgency: 'CRITICAL' }), jacket('L', { urgency: 'CRITICAL' }), row({ sku: 'SOLO', urgency: 'LOW' })]
    const v = buildPage(rows, ['urgency.asc'], 1, 25, rows)
    const shown = v.rows.flatMap(r => (r.kind === 'family' ? [r, ...r.sizes] : [r]))
    const at2 = focusTarget(shown, 2)
    expect(at2?.kind === 'sku' && at2.row.sku).toBe('GALE-JKT-BLK-M') // L before M (the SKU breaks the tie)
    expect(focusTarget(v.rows, 0)?.kind).toBe('family')
    expect(focusTarget(v.rows, 9)).toBeNull()
    expect(focusTarget(v.rows, null)).toBeNull()
  })
})

describe('a failed read never looks like "Nothing to reorder"', () => {
  it('failed with no answer is failed; empty needs an answer', () => {
    expect(readState({ answer: null, failed: true, shown: 0, filtered: false })).toBe('failed')
    expect(readState({ answer: null, failed: false, shown: 0, filtered: false })).toBe('loading')
    expect(readState({ answer: { suggestions: [] }, failed: false, shown: 0, filtered: false })).toBe('empty')
    expect(readState({ answer: { suggestions: [row({ sku: 'A' })] }, failed: false, shown: 0, filtered: true })).toBe('filtered-empty')
  })
  it('says the status in words', () => {
    expect(readFailedWords('HTTP 503')).toBe('Nexus answered 503.')
    expect(readFailedWords(null)).toBe('Nexus did not answer.')
  })
})

describe('filters', () => {
  const rows = [
    row({ sku: 'C', urgency: 'CRITICAL', currentStock: 0, effectiveStock: 0, daysOfStockLeft: 0, orderByInDays: -3, orderByStatus: 'OVERDUE' }),
    row({ sku: 'H', urgency: 'HIGH' }),
    row({ sku: 'N', urgency: 'MEDIUM', preferredSupplierId: null, supplierName: null }),
    row({ sku: 'OK', urgency: 'LOW', needsReorder: false }),
  ]
  const at = (q: string) => suggestionsAddress(q)
  it('each level chip is exactly its level; an old tier link opens its levels', () => {
    expect(filterRows(rows, at('supply=LOW')).map(r => r.sku)).toEqual(['H', 'N'])
    expect(filterRows(rows, at('supply=OUT')).map(r => r.sku)).toEqual(['C'])
    expect(filterRows(rows, at('supply=CRITICAL'))).toEqual([])
    expect(filterRows(rows, at('filter=CRITICAL')).map(r => r.sku)).toEqual(['C'])
  })
  it('presets and tiles set their own filters', () => {
    expect(filterRows(rows, at('preset=order-now')).map(r => r.sku)).toEqual(['C', 'H'])
    expect(filterRows(rows, at('preset=no-supplier')).map(r => r.sku)).toEqual(['N'])
    expect(filterRows(rows, at('filter=ORDER_BY_PASSED')).map(r => r.sku)).toEqual(['C'])
    expect(filterRows(rows, at('filter=COVER_UNDER_7')).map(r => r.sku)).toEqual(['C'])
  })
  it('lists only what needs an order unless More says all', () => {
    expect(filterRows(rows, at('')).length).toBe(3)
    expect(filterRows(rows, at('more=all')).length).toBe(4)
  })
  it('search matches SKU, title and supplier name', () => {
    expect(filterRows(rows, at('q=shenzhen')).length).toBe(2)
  })
})

describe('the address', () => {
  it('round-trips every filter, sort, view and page', () => {
    const q = 'q=gale&supply=CRITICAL,LOW&preset=order-now&supplier=s1&more=make&sorts=value.desc&view=v1&page=2&pageSize=50&basis=period&uplift=10&salesDays=60'
    const s = suggestionsAddress(q)
    expect(suggestionsAddress(suggestionsQuery(s))).toEqual(s)
    expect(hasFilters(s)).toBe(true)
    expect(hasFilters(suggestionsAddress(''))).toBe(false)
    expect(suggestionsQuery(suggestionsAddress(''))).toBe('')
  })
  it('sends the basis to the server, and only the server inputs', () => {
    expect(apiQuery(suggestionsAddress('basis=period&uplift=10&channel=AMAZON&q=x'))).toBe('window=30&channel=AMAZON&recBasis=period&upliftPct=10')
  })
})

describe('the default view is applied on load', () => {
  it('fills what the address does not say; a link still wins', () => {
    const view = { supply: ['CRITICAL', 'LOW'] as Array<'CRITICAL' | 'LOW'>, more: ['buy' as const], sorts: ['orderBy.asc'] }
    const plain = viewUnderAddress(view, '', suggestionsAddress(''))
    expect(plain.supply).toEqual(['CRITICAL', 'LOW'])
    expect(plain.more).toEqual(['buy'])
    expect(plain.sorts).toEqual(['orderBy.asc'])
    // A view saved before the ONE ladder kept urgency tiers.
    expect(viewUnderAddress({ urgency: ['CRITICAL'] }, '', suggestionsAddress('')).supply).toEqual(['OUT', 'CRITICAL'])
    const linked = viewUnderAddress(view, 'urgency=LOW', suggestionsAddress('urgency=LOW'))
    expect(linked.supply).toEqual(['OK'])
    expect(linked.sorts).toEqual(['orderBy.asc'])
  })
})

describe('tiles', () => {
  it('a number no read gives is "—", never 0', () => {
    const t = tiles({ rows: null, kpis: null, stockouts: null })
    expect(t.every(x => x.value === '—')).toBe(true)
  })
  it('value to order in full euros, with the SKUs without a cost named', () => {
    const t = tiles({ rows: [row({ sku: 'A', unitCostCents: 100_000, reorderQuantity: 100 }), row({ sku: 'B', unitCostCents: null })], kpis: null, stockouts: null })
    const v = t.find(x => x.id === 'value')!
    expect(v.value).toBe('€100,000')
    expect(v.hint).toBe('2 SKUs · 1 without a cost')
  })
})

describe('why', () => {
  it('ends on the suggested quantity', () => {
    const lines = whyLines(row({ sku: 'A', reorderPoint: 171, currentStock: 12, effectiveStock: 12, reorderQuantity: 168, eoqUnits: 48, moq: 48, casePack: 12 }))
    expect(lines[lines.length - 1]).toEqual({ words: 'Suggested', value: '168', strong: true })
    expect(lines.find(l => l.words === '= Shortfall')?.value).toBe('159')
  })
  it('"Why isn\'t my SKU here?" answers from the same read', () => {
    const w = whyNotHere([row({ sku: 'VEST', needsReorder: false, effectiveStock: 212, reorderPoint: 140 })], 'vest')
    expect(w.found).toBe(true)
    expect(w.lines.at(-1)?.value).toBe('No · 72 above')
    expect(whyNotHere([], 'X', 4).verdict).toContain('4 SKUs another business restocks')
  })
})

describe('events banner and CSV', () => {
  it('names the next PO deadline with its SKUs, then a passed prep window', () => {
    const b = eventBanner([
      { id: 'w', name: 'Winter sale DE', startDate: '2026-12-20', prepDeadline: '2026-12-16', daysUntilStart: 6, daysUntilDeadline: 2, skuCount: 20, needPoCount: 9, skus: [] },
      { id: 'c', name: 'Christmas', startDate: '2026-12-20', prepDeadline: '2026-12-04', daysUntilStart: 6, daysUntilDeadline: -10, skuCount: 8, needPoCount: 6, skus: [] },
    ])
    expect(b?.text).toBe('Last day to PO: 16 Dec for the Winter sale DE (in 2 days, 9 SKUs) · Christmas prep window passed on 4 Dec (6 SKUs)')
    expect(b?.show.id).toBe('w')
    expect(eventBanner([])).toBeNull()
  })
  it('exports 18 columns with the supplier NAME', () => {
    const csv = suggestionsCsv([row({ sku: 'A' })]).split('\n')
    expect(csv[0].split(',').length).toBe(18)
    expect(csv[1]).toContain('Shenzhen Ridewear Co.')
  })
})
