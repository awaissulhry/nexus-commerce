import { describe, expect, it } from 'vitest'
import { draftRequest } from '../_suggestions/bulkModel'
import type { ContainerFill, SuggestionRow } from '../_suggestions/suggestionsModel'
import {
  bySupplierAddress, bySupplierQuery, clearFilters, draftAllLabel, draftable, fillRequest, fillShort, fillSkippedWords, filterGroups,
  filterWords, leadTimeWords, moqState, moqWords, onlyProducts, orderByWords, roundUpToMoq, sendingLines, supplierDraftIntent, supplierGroups, supplierStep, suppliersCsv, tickableIds, tickedLines, tickedWords,
  toDraftGroups, topUpCap, topUps, topUpWords, valueShare, valueShareWords, valueWords, withTopUp, worstWords, zeroLines,
  type SupplierInfo,
} from './supplierModel'
import { fbaBands, restockAges } from './fbaCardModel'
import { planRequest, planWords, recentOrders, sourceWords, toMake, woPressGate, woRef, workOrderRows, type WorkOrder } from './inHouseModel'

function row(over: Partial<SuggestionRow> & { sku: string }): SuggestionRow {
  return {
    productId: `p-${over.sku}`, name: over.sku, currentStock: 10, effectiveStock: 10, inboundWithinLeadTime: 0, totalOpenInbound: 0,
    unitsSold30d: 30, velocity: 1, forecastSource: 'FORECAST', daysOfStockLeft: 10, orderByInDays: 5, orderByDate: null, orderByStatus: 'SOON',
    reorderPoint: 40, reorderQuantity: 48, urgency: 'HIGH', needsReorder: true, isManufactured: false, parentId: null, parentSku: null,
    parentName: null, thumbnailUrl: null, fulfillmentMethod: 'FBM', fbaStock: 0, fbmStock: 10, preferredSupplierId: 's1', supplierName: 'Shenzhen Ridewear Co.',
    leadTimeDays: 45, unitCostCents: 1000, unitCostCurrency: 'EUR', fxRateUsed: null, recommendationId: `rec-${over.sku}`,
    ...over,
  }
}

const shenzhen: SupplierInfo = { id: 's1', name: 'Shenzhen Ridewear Co.', country: 'CN', defaultCurrency: 'USD', leadTimeDays: 45, leadTimeStdDevDays: '9.2', autoTriggerEnabled: false, updatedAt: '2026-12-14T09:00:00.000Z' }
const casco: SupplierInfo = { id: 's2', name: 'Casco Lab Srl', country: 'IT', defaultCurrency: 'EUR', leadTimeDays: 21, autoTriggerEnabled: true, updatedAt: '2026-12-14T09:00:00.000Z' }

const rows: SuggestionRow[] = [
  row({ sku: 'GALE-JKT-BLK-M', urgency: 'CRITICAL', reorderQuantity: 216, orderByInDays: 0, casePack: 24, moq: 24, velocity: 4 }),
  row({ sku: 'GALE-JKT-BLK-L', urgency: 'HIGH', reorderQuantity: 144, casePack: 24, moq: 24, velocity: 2 }),
  // Casco: one SKU already on its open draft PO-2655 (left out), one to order. The row carries no supplier name.
  row({ sku: 'CASCO-H1', preferredSupplierId: 's2', supplierName: null, urgency: 'CRITICAL', reorderQuantity: 24, orderByInDays: 3, openPurchaseOrders: [{ purchaseOrderId: 'po-2655', poNumber: 'PO-2655', status: 'DRAFT', expectedAt: null, remainingUnits: 24 }] }),
  row({ sku: 'CASCO-H2', preferredSupplierId: 's2', supplierName: null, urgency: 'HIGH', reorderQuantity: 88, orderByInDays: 3, moq: 24 }),
  row({ sku: 'MADE-GLV', isManufactured: true, preferredSupplierId: null, urgency: 'HIGH' }),
  row({ sku: 'ORPHAN', preferredSupplierId: null, supplierName: null, urgency: 'LOW', unitCostCents: null }),
  row({ sku: 'FINE', needsReorder: false, urgency: 'LOW' }),
]

describe('supplier groups', () => {
  const groups = supplierGroups({ rows, suppliers: [shenzhen, casco] })

  it('one group per supplier, labelled by NAME (from the record when the row has none), never an id tail', () => {
    expect(groups.map(g => g.name)).toEqual(['Shenzhen Ridewear Co.', 'Casco Lab Srl', 'No supplier set'])
    for (const g of groups) expect(g.name).not.toMatch(/s1|s2|Supplier [0-9a-f]{4}/)
    expect(supplierGroups({ rows: [row({ sku: 'X', preferredSupplierId: 'cl9z8f3a', supplierName: null })] })[0].name).toBe('Supplier without a name')
  })

  it('made SKUs are not here (Made in house) and SKUs that need nothing are not listed', () => {
    expect(groups.flatMap(g => g.lines.map(l => l.row.sku))).not.toContain('MADE-GLV')
    expect(groups.flatMap(g => g.lines.map(l => l.row.sku))).not.toContain('FINE')
  })

  it('sorts by worst supply status, then the earliest order-by; "No supplier set" last', () => {
    expect(groups[0].orderByInDays).toBe(0)
    expect(groups.at(-1)?.supplierId).toBeNull()
    expect(worstWords(groups[0])).toBe('2 SKUs · 1 out or critical')
  })

  it('a line already on the supplier open draft is left out of the units and the value, and named', () => {
    const c = groups.find(g => g.supplierId === 's2')!
    expect(c.openDraft?.poNumber).toBe('PO-2655')
    expect(c.onDraft).toBe(1)
    expect(c.lines.find(l => l.row.sku === 'CASCO-H1')?.leftOut).toBe('already on PO-2655')
    expect(c.units).toBe(88)
    expect(c.valueCents).toBe(88_000)
    expect(draftable(c)).toBe(true)
  })

  describe('a draft that is too small', () => {
    const po = (units: number, supplierId: string | null) => ({ purchaseOrderId: 'po-9', poNumber: 'PO-9', status: 'DRAFT', expectedAt: null, remainingUnits: units, supplierId })
    const gap = { need: 22, held: 1, covered: false, ask: 22, noSupplier: false, arrivalsCover: false, draft: { poId: 'po-9', poNumber: 'PO-9' }, raise: { poId: 'po-9', poNumber: 'PO-9', from: 1, to: 22 } }
    const small = row({ sku: 'BAG', preferredSupplierId: 's2', reorderQuantity: 22, openPurchaseOrders: [po(1, 's2')], orderGap: gap })
    const other = row({ sku: 'NEW', preferredSupplierId: 's2', reorderQuantity: 10 })
    const one = (list: SuggestionRow[], qty: Record<string, number> = {}) => supplierGroups({ rows: list, suppliers: [casco], qty })[0]

    it('is raised to the need, and the supplier button says so', () => {
      const g = one([small])
      expect(g.lines[0]).toMatchObject({ qty: 22, leftOut: null, raise: { from: 1, to: 22 } })
      expect([g.units, g.onDraft]).toEqual([22, 0])
      expect(supplierStep(g)).toEqual({ kind: 'draft', label: 'Raise PO-9 1 → 22' })
      expect(supplierStep(one([small], { 'p-BAG': 30 }))).toEqual({ kind: 'draft', label: 'Raise PO-9 1 → 30' })
      expect(supplierStep(one([small, other]))).toEqual({ kind: 'draft', label: 'Update PO-9 · 2 lines' })
      expect(draftRequest(toDraftGroups([g])).items[0]).toMatchObject({ quantity: 22, raisePoId: 'po-9' })
    })
    it('never goes lower than the draft holds: nothing is sent and the line says it keeps its number', () => {
      const g = one([small], { 'p-BAG': 1 })
      expect(sendingLines(g)).toEqual([])
      expect(zeroLines([g])).toEqual(['BAG: PO-9 keeps 1'])
      expect(supplierStep(g)).toMatchObject({ kind: 'open', draft: { poNumber: 'PO-9' } })
    })
    it('a draft with no supplier hides nothing and is not the draft to join', () => {
      const g = one([row({ sku: 'OLD', preferredSupplierId: 's2', reorderQuantity: 22, openPurchaseOrders: [po(1, null)], orderGap: { ...gap, held: 0, draft: null, raise: null } })])
      expect(g).toMatchObject({ openDraft: null, onDraft: 0, units: 22 })
      expect(supplierStep(g)).toEqual({ kind: 'draft', label: 'Draft PO' })
    })
    it('two open drafts: the button names a draft only when every line goes to it', () => {
      const newest = { ...po(12, 's2'), purchaseOrderId: 'po-10', poNumber: 'PO-10' }
      const full = row({ sku: 'FULL', preferredSupplierId: 's2', reorderQuantity: 12, openPurchaseOrders: [newest], orderGap: { ...gap, need: 12, held: 12, covered: true, ask: 0, raise: null, draft: { poId: 'po-10', poNumber: 'PO-10' } } })
      const also = row({ sku: 'BAG-2', preferredSupplierId: 's2', reorderQuantity: 22, openPurchaseOrders: [po(1, 's2')], orderGap: gap })
      const label = (list: SuggestionRow[]) => supplierStep(one(list))
      expect(label([small, other, full])).toEqual({ kind: 'draft', label: 'Update the open drafts · 2 lines' })
      expect(label([other, full, row({ sku: 'KEPT', preferredSupplierId: 's2', openPurchaseOrders: [po(1, 's2')], orderGap: { ...gap, covered: true, ask: 0, raise: null } })])).toEqual({ kind: 'draft', label: 'Add 1 line to the newest draft' })
      expect(label([full, small, also])).toEqual({ kind: 'draft', label: 'Update PO-9 · 2 lines' })
    })
    it('one press per state of the draft: a raise is another command than a new line', () => {
      const plain = one([row({ sku: 'BAG', preferredSupplierId: 's2', reorderQuantity: 22 })])
      expect(supplierDraftIntent(one([small]))).not.toBe(supplierDraftIntent(plain))
    })
  })

  it('an open draft with lines still to order: the button adds them, it does not only open the draft', () => {
    expect(supplierStep(groups.find(g => g.supplierId === 's2')!)).toEqual({ kind: 'draft', label: 'Add 1 line to PO-2655' })
    expect(supplierStep(supplierGroups({ rows: rows.filter(r => r.sku === 'CASCO-H1'), suppliers: [casco] })[0])).toMatchObject({ kind: 'open', draft: { poNumber: 'PO-2655' } })
    expect(supplierStep(groups.find(g => !g.supplierId)!)).toEqual({ kind: 'set' })
  })

  it('the person quantities replace the suggestion', () => {
    const g = supplierGroups({ rows, suppliers: [shenzhen], qty: { 'p-GALE-JKT-BLK-M': 240 } })[0]
    expect(g.units).toBe(240 + 144)
  })

  it('money in full euros; a group with no cost says so, never €0', () => {
    expect(valueWords(groups[0])).toBe('€3,600')
    expect(valueWords(groups.at(-1)!)).toBe('no cost')
  })
})

describe('MOQ', () => {
  it('met / below with the short units and the per-SKU MOQ', () => {
    const below = supplierGroups({ rows: [row({ sku: 'P1', moq: 60, reorderQuantity: 40 })] })[0]
    expect(moqState(below.lines)).toEqual({ kind: 'below', perSku: 60, short: 20 })
    expect(moqWords(below.moq)).toEqual({ label: 'Below MOQ', sub: '60 a SKU · 20 short' })
    expect(moqWords(supplierGroups({ rows: [row({ sku: 'P2', moq: 12, reorderQuantity: 36 })] })[0].moq).label).toBe('MOQ met')
    expect(moqWords(supplierGroups({ rows: [row({ sku: 'P3', moq: null })] })[0].moq)).toEqual({ label: null, sub: 'No MOQ' })
  })
  it('round up to MOQ raises only lines below it, in whole case packs', () => {
    const g = supplierGroups({ rows: [row({ sku: 'P1', moq: 60, reorderQuantity: 40, casePack: 25 }), row({ sku: 'P2', moq: 12, reorderQuantity: 36 })] })[0]
    expect(roundUpToMoq(g)).toEqual({ 'p-P1': 75 })
  })
})

describe('container fill and the 90-day top-up', () => {
  const fill: ContainerFill = {
    supplierId: 's1', supplierName: 'Shenzhen Ridewear Co.', mode: 'SEA_FCL_20', totalCbm: 25.9, totalKg: 4100, fillPercentByCbm: 78.4, fillPercentByWeight: 20,
    freightCostCents: 180_000, topUpSuggestions: [{ productId: 'p-GALE-JKT-BLK-L', sku: 'GALE-JKT-BLK-L', addUnits: 500, marginalFreightSavedCents: 0 }, { productId: 'p-GALE-JKT-BLK-M', sku: 'GALE-JKT-BLK-M', addUnits: 24, marginalFreightSavedCents: 0 }],
  }

  it('says the fill and the container in words; no profile → "No ship profile"', () => {
    expect(fillShort(fill)).toBe('78 % · 20 ft FCL')
    expect(fillShort(null)).toBe('No ship profile')
  })

  it('caps a top-up at 90 days of sales minus what is ordered, in whole cases; no sales → no top-up', () => {
    expect(topUpCap({ velocity: 2, casePack: 24 }, 144)).toBe(24) // 180 − 144 = 36 → 1 case
    expect(topUpCap({ velocity: 4.4, casePack: 10 }, 380)).toBe(10)
    expect(topUpCap({ velocity: 0, casePack: 24 }, 0)).toBe(0)
    expect(topUpCap({ velocity: 4, casePack: 1 }, 400)).toBe(0)
  })

  it('names the capped top-up and adds it to the quantities', () => {
    const g = supplierGroups({ rows: rows.slice(0, 2), suppliers: [shenzhen], fills: [fill] })[0]
    const list = topUps(g)
    expect(list).toEqual([
      { productId: 'p-GALE-JKT-BLK-L', sku: 'GALE-JKT-BLK-L', add: 24, cases: 1 },
      { productId: 'p-GALE-JKT-BLK-M', sku: 'GALE-JKT-BLK-M', add: 24, cases: 1 },
    ])
    expect(topUpWords(list)).toBe('+ 24 GALE-JKT-BLK-L (1 case) · + 24 GALE-JKT-BLK-M (1 case)')
    expect(withTopUp(g, list)).toEqual({ 'p-GALE-JKT-BLK-L': 168, 'p-GALE-JKT-BLK-M': 240 })
  })

  it('the fill request sends the person quantities and the sales a day; products left out are named (S11)', () => {
    const g = supplierGroups({ rows: rows.slice(0, 2), suppliers: [shenzhen] })[0]
    expect(fillRequest(g)?.items.map(i => [i.unitsQty, i.dailyDemand])).toEqual([[216, 4], [144, 2]])
    expect(fillSkippedWords([{ productId: 'a', sku: 'GALE-PNT-BLK-32', reason: 'NO_SIZE_OR_WEIGHT' }, { productId: 'b', sku: 'GALE-JKT-RED-S', reason: 'NO_SIZE_OR_WEIGHT' }]))
      .toBe('2 products have no size or weight, so the fill leaves them out: GALE-PNT-BLK-32, GALE-JKT-RED-S.')
    expect(fillSkippedWords([])).toBeNull()
  })
})

describe('lead time and order-by words', () => {
  const card = (avg: number | null, samples: number) => ({ leadTime: { stated: 45, observedAvgDays: avg, sampleCount: samples }, onTime: { arrivedCount: 14, onTimeCount: 10, percent: 71.4 }, spend: { poCount: 14 } })
  it('"52 ± 9 d (stated 45)" and "71 % on time · 14 POs" once measured', () => {
    expect(leadTimeWords(shenzhen, card(52.3, 14))).toMatchObject({ main: '52 ± 9 d (stated 45)', sub: '71 % on time · 14 POs', seen: 52 })
  })
  it('under 3 arrived POs: stated only, and why', () => {
    expect(leadTimeWords(casco, { ...card(10, 2), leadTime: { stated: 10, observedAvgDays: 10, sampleCount: 2 } })).toMatchObject({ main: '10 d stated', sub: '2 POs: too few to measure (3 needed)' })
    expect(leadTimeWords(casco, null)).toMatchObject({ main: '21 d stated', sub: null })
  })
  it('order-by: Today / late / a Rome day', () => {
    expect(orderByWords({ orderByInDays: 0, orderByDate: null })).toEqual({ words: 'Today', late: true })
    expect(orderByWords({ orderByInDays: -3, orderByDate: null })).toEqual({ words: '3 d late', late: true })
    expect(orderByWords({ orderByInDays: 3, orderByDate: '2026-12-17T10:00:00.000Z' }).words).toBe('Thu 17 Dec')
    expect(orderByWords({ orderByInDays: null, orderByDate: null }).words).toBe('—')
  })
})

describe('value to order', () => {
  it('"€… from N suppliers · 1 SKU has no supplier", largest first', () => {
    const v = valueShare(supplierGroups({ rows, suppliers: [shenzhen, casco] }))
    expect(v.parts.map(p => p.label)).toEqual(['Shenzhen Ridewear Co.', 'Casco Lab Srl'])
    expect(valueShareWords(v)).toBe('€4,480 from 2 suppliers · 1 SKU has no supplier')
    expect(draftAllLabel(5)).toBe('Draft POs for 5 suppliers')
    expect(draftAllLabel(1)).toBe('Draft PO for 1 supplier')
  })
})

describe('draft & send: one POST, one key per press', () => {
  const groups = supplierGroups({ rows, suppliers: [shenzhen, casco] })

  it('the same lines pressed twice are ONE intent; another quantity is another', () => {
    const a = supplierDraftIntent(groups[0])
    expect(supplierDraftIntent(supplierGroups({ rows, suppliers: [shenzhen, casco] })[0])).toBe(a)
    expect(supplierDraftIntent(supplierGroups({ rows, suppliers: [shenzhen, casco], qty: { 'p-GALE-JKT-BLK-L': 168 } })[0])).not.toBe(a)
  })

  it('the draft request carries every line that goes, never one already on a draft, and the why of a changed quantity', () => {
    const changed = supplierGroups({ rows, suppliers: [shenzhen, casco], qty: { 'p-GALE-JKT-BLK-L': 168 } })
    const body = draftRequest(toDraftGroups(changed, { s1: 'Container top-up' }))
    expect(body.items.map(i => [i.productId, i.quantity, i.supplierId])).toEqual([
      ['p-GALE-JKT-BLK-M', 216, 's1'], ['p-GALE-JKT-BLK-L', 168, 's1'], ['p-CASCO-H2', 88, 's2'],
    ])
    expect(body.items[1]).toMatchObject({ quantityOverride: 168, overrideNotes: 'Container top-up' })
    expect(body.items[0]).toMatchObject({ quantityOverride: null, overrideNotes: null })
    // The group with no supplier never becomes a PO.
    expect(toDraftGroups(groups).map(g => g.supplierId)).toEqual(['s1', 's2'])
  })
})

describe('ticked lines (table rules R7): only the ticked products are drafted, each once', () => {
  const groups = supplierGroups({ rows, suppliers: [shenzhen, casco] })
  const sent = (ticked: string[]) => draftRequest(toDraftGroups(tickedLines(groups, new Set(ticked)))).items.map(i => i.productId)

  it('a supplier stands for its lines that can go: not one already on its draft, not one without a supplier', () => {
    expect(groups.map(tickableIds)).toEqual([['p-GALE-JKT-BLK-M', 'p-GALE-JKT-BLK-L'], ['p-CASCO-H2'], []])
  })
  it('one line: the request holds that product only, and the numbers are that line\'s', () => {
    expect(sent(['p-GALE-JKT-BLK-L'])).toEqual(['p-GALE-JKT-BLK-L'])
    const [g] = tickedLines(groups, new Set(['p-GALE-JKT-BLK-L']))
    expect(g).toMatchObject({ units: 144, valueCents: 144_000, worst: 'LOW', name: 'Shenzhen Ridewear Co.' })
    expect(tickedWords([g!])).toBe('1 supplier · 1 line ticked')
  })
  it('all lines of a supplier = the supplier as it stands; lines of two suppliers = two POs, each product once', () => {
    expect(tickedLines(groups, new Set(tickableIds(groups[0]!)))[0]).toBe(groups[0])
    expect(sent(['p-GALE-JKT-BLK-M', 'p-CASCO-H2'])).toEqual(['p-GALE-JKT-BLK-M', 'p-CASCO-H2'])
  })
  it('a line on an open draft is never sent, even when its id is ticked; the rest still joins that draft', () => {
    expect(sent(['p-CASCO-H1'])).toEqual([])
    expect(tickedLines(groups, new Set(['p-CASCO-H1', 'p-CASCO-H2']))[0]).toMatchObject({ openDraft: { poNumber: 'PO-2655' }, units: 88 })
  })
  it('Draft & send keeps its lines after they went on a draft, so it can still say what it made', () => {
    const ids = new Set(['p-CASCO-H1', 'p-CASCO-H2'])
    expect(onlyProducts(groups, ids).map(g => g.lines.map(l => l.row.productId))).toEqual([['p-CASCO-H1', 'p-CASCO-H2']])
  })
  it('with a filter on: the suppliers shown are picked from, nothing else', () => {
    const shown = filterGroups(groups, { ...bySupplierAddress(''), q: 'casco' })
    expect(tickedLines(shown, new Set(['p-GALE-JKT-BLK-M', 'p-CASCO-H2'])).map(g => g.name)).toEqual(['Casco Lab Srl'])
  })
})

describe('address, filters, CSV', () => {
  it('round-trips the page state; defaults left out', () => {
    const s = bySupplierAddress('view=in-house&supplier=s1&urgency=critical,HIGH&ship=sea&moq=below&autoPo=on&page=2&pageSize=25&q=gale')
    expect(s).toMatchObject({ view: 'in-house', supplier: 's1', supply: ['OUT', 'CRITICAL', 'LOW'], ship: ['sea'], moq: 'below', autoPo: 'on', page: 2, pageSize: 25, q: 'gale' })
    expect(bySupplierAddress(bySupplierQuery(s))).toEqual(s)
    expect(bySupplierQuery(bySupplierAddress(''))).toBe('')
    expect(bySupplierAddress('pageSize=7').pageSize).toBe(50)
  })

  it('filters by search (supplier or SKU), supply status, shipping, MOQ, auto-PO; the empty state names them', () => {
    const groups = supplierGroups({ rows, suppliers: [shenzhen, casco] })
    const base = bySupplierAddress('')
    expect(filterGroups(groups, { ...base, q: 'casco-h2' }).map(g => g.name)).toEqual(['Casco Lab Srl'])
    expect(filterGroups(groups, { ...base, autoPo: 'on' }).map(g => g.name)).toEqual(['Casco Lab Srl'])
    expect(filterGroups(groups, { ...base, ship: ['sea'] })).toEqual([])
    expect(filterWords({ ...base, supply: ['CRITICAL'], ship: ['air'] })).toBe('Supply status: Critical · Shipping: Air')
    expect(clearFilters({ ...base, q: 'x', moq: 'met', page: 3 })).toMatchObject({ q: '', moq: null, page: 1 })
  })

  it('exports one line per SKU under its supplier name', () => {
    const csv = suppliersCsv(supplierGroups({ rows, suppliers: [shenzhen, casco] }))
    expect(csv.split('\n')[0]).toBe('Supplier,SKU,Product,Supply status,Order qty,Value EUR,MOQ,Case pack,Left out')
    expect(csv).toContain('Casco Lab Srl,CASCO-H1,CASCO-H1,Critical,24,240,,,already on PO-2655')
  })
})

describe('made in house', () => {
  const orders: WorkOrder[] = [
    { id: 'cwo0042', productId: 'p-MADE-GLV', quantity: 120, status: 'PLANNED', createdAt: '2026-12-14T08:00:00.000Z', notes: 'Replenishment suggestion' },
    { id: 'cwo0038', productId: 'p-MADE-GLV', quantity: 60, status: 'COMPLETED', createdAt: '2026-11-20T08:00:00.000Z', completedAt: '2026-12-04T08:00:00.000Z', notes: null },
    { id: 'cwo0001', productId: 'p-MADE-GLV', quantity: 10, status: 'COMPLETED', createdAt: '2026-09-01T08:00:00.000Z', completedAt: '2026-09-02T08:00:00.000Z', notes: null },
  ]

  it('lists the made SKUs that need stock with the open work order covering them', () => {
    const list = toMake(rows, orders)
    expect(list.map(m => [m.row.sku, m.open && woRef(m.open.id)])).toEqual([['MADE-GLV', 'WO-0042']])
  })

  it('work order rows: open first, product from the read, where it came from, done booked', () => {
    const list = workOrderRows(recentOrders(orders, Date.parse('2026-12-14T12:00:00.000Z')), rows)
    expect(list.map(r => [r.ref, r.sku, r.status.words, r.made, r.source])).toEqual([
      ['WO-0042', 'MADE-GLV', 'Planned', 'planned 120', 'from suggestion · 14 Dec'],
      ['WO-0038', 'MADE-GLV', 'Done', '60 of 60', 'by hand'],
    ])
    expect(list[1].booked).toBe('Booked 4 Dec · +60')
    // A SKU that left Replenishment keeps its name and photo: they come with the work order.
    expect(workOrderRows([{ ...orders[0]!, product: { sku: 'OLD-GLV', name: 'Old gloves', thumbnailUrl: 'old.jpg' } }], [])[0]).toMatchObject({ sku: 'OLD-GLV', name: 'Old gloves', thumbnailUrl: 'old.jpg' })
    expect(sourceWords({ notes: 'Replenishment auto-suggestion', createdAt: '2026-12-10T08:00:00.000Z' })).toBe('from suggestion · 10 Dec')
  })

  it('a second Plan press while the first runs is refused (the route has no Idempotency-Key)', () => {
    const gate = woPressGate()
    expect(gate.start('p1')).toBe(true)
    expect(gate.start('p1')).toBe(false)
    expect(gate.start('p2')).toBe(true)
    gate.end('p1')
    expect(gate.start('p1')).toBe(true)
  })

  it('plans with the recommendation (RP-1e) and says the answer in words', () => {
    expect(planRequest(rows[4])).toEqual({ productId: 'p-MADE-GLV', quantity: 48, notes: 'Replenishment suggestion', recommendationId: 'rec-MADE-GLV' })
    expect(planWords('MADE-GLV', 48, 200, { id: 'cwo0043' })).toEqual({ ok: true, text: 'Work order WO-0043 planned: 48 × MADE-GLV.' })
    expect(planWords('MADE-GLV', 48, null, null).ok).toBe(false)
    expect(planWords('MADE-GLV', 48, 500, { error: 'boom' }).text).toBe('boom')
  })
})

describe('Send to FBA card', () => {
  it('counts the bands and the SKUs to send from the ONE send function; a broken read is null, never zero', () => {
    const b = fbaBands({ rows: [{ band: 'CRITICAL', sendQty: 24 }, { band: 'HIGH', sendQty: 0 }, { band: 'OK', sendQty: null }, { band: null, sendQty: null }] })
    expect(b).toEqual({ skus: 4, toSend: 1, noBand: 1, counts: { CRITICAL: 1, HIGH: 1, REORDER: 0, OK: 1 } })
    expect(fbaBands({ error: 'x' })).toBeNull()
  })
  it('says each market report age and marks the old ones', () => {
    const now = Date.parse('2026-12-14T12:00:00.000Z')
    expect(restockAges({ staleDays: 7, items: [
      { marketplaceCode: 'IT', lastIngestedAt: '2026-12-14T10:00:00.000Z' },
      { marketplaceCode: 'FR', lastIngestedAt: '2026-12-05T12:00:00.000Z' },
      { marketplaceCode: 'ES', lastIngestedAt: null },
    ] }, now)).toEqual([{ market: 'IT', words: 'IT 2 h', old: false }, { market: 'FR', words: 'FR 9 d', old: true }, { market: 'ES', words: 'ES not read', old: true }])
  })
})

describe('draft & send extras', () => {
  it('a foreign supplier shows its own currency after the euros; one key per selection', async () => {
    const { foreignValueWords, bulkDraftIntent, zeroLines } = await import('./supplierModel')
    const g = supplierGroups({ rows: [row({ sku: 'U1', unitCostCurrency: 'USD', unitCostCents: 3740, fxRateUsed: 1.084, reorderQuantity: 100 })], suppliers: [shenzhen] })[0]
    expect(foreignValueWords(g)).toBe('(USD 3,740)')
    expect(foreignValueWords(supplierGroups({ rows, suppliers: [casco] }).find(x => x.supplierId === 's2')!)).toBeNull()
    const groups = supplierGroups({ rows, suppliers: [shenzhen, casco] })
    expect(bulkDraftIntent(groups)).toBe(bulkDraftIntent([...groups].reverse()))
    expect(bulkDraftIntent(groups, [{ productId: 'p-MADE-GLV', qty: 48 }])).not.toBe(bulkDraftIntent(groups))
    expect(zeroLines(supplierGroups({ rows, suppliers: [shenzhen], qty: { 'p-GALE-JKT-BLK-L': 0 } }))).toEqual(['GALE-JKT-BLK-L: quantity 0'])
  })
})
