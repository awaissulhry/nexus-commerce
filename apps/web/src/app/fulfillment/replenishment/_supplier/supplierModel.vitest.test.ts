import { describe, expect, it } from 'vitest'
import type { ContainerFill, SuggestionRow } from '../_suggestions/suggestionsModel'
import { fillShort, supplierGroups, topUpCap, topUps, withTopUp, type SupplierInfo } from './supplierModel'
import { fbaBands, restockAges } from './fbaCardModel'
import { completePlan, completeWords, firstPlace, makePlacesFrom, parsePieces, planRequest, planWords, recentOrders, sourceWords, toMake, withNote, woPressGate, woRef, workOrderRows, type WorkOrder } from './inHouseModel'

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
    expect(groups[0].levels.OUT + groups[0].levels.CRITICAL).toBe(1)
  })

  it('a line already on the supplier open draft is left out of the units and the value, and named', () => {
    const c = groups.find(g => g.supplierId === 's2')!
    expect(c.openDraft?.poNumber).toBe('PO-2655')
    expect(c.onDraft).toBe(1)
    expect(c.lines.find(l => l.row.sku === 'CASCO-H1')?.leftOut).toBe('already on PO-2655')
    expect(c.units).toBe(88)
    expect(c.valueCents).toBe(88_000)
  })

  describe('a draft that is too small', () => {
    const po = (units: number, supplierId: string | null) => ({ purchaseOrderId: 'po-9', poNumber: 'PO-9', status: 'DRAFT', expectedAt: null, remainingUnits: units, supplierId })
    const gap = { need: 22, held: 1, covered: false, ask: 22, noSupplier: false, arrivalsCover: false, draft: { poId: 'po-9', poNumber: 'PO-9' }, raise: { poId: 'po-9', poNumber: 'PO-9', from: 1, to: 22 } }
    const small = row({ sku: 'BAG', preferredSupplierId: 's2', reorderQuantity: 22, openPurchaseOrders: [po(1, 's2')], orderGap: gap })
    const one = (list: SuggestionRow[], qty: Record<string, number> = {}) => supplierGroups({ rows: list, suppliers: [casco], qty })[0]

    it('is raised to the need', () => {
      const g = one([small])
      expect(g.lines[0]).toMatchObject({ qty: 22, leftOut: null, raise: { from: 1, to: 22 } })
      expect([g.units, g.onDraft]).toEqual([22, 0])
    })
    it('never goes lower than the draft holds: nothing of it is ordered', () => {
      const g = one([small], { 'p-BAG': 1 })
      expect([g.units, g.valueCents]).toEqual([0, 0])
    })
    it('a draft with no supplier hides nothing and is not the draft to join', () => {
      const g = one([row({ sku: 'OLD', preferredSupplierId: 's2', reorderQuantity: 22, openPurchaseOrders: [po(1, null)], orderGap: { ...gap, held: 0, draft: null, raise: null } })])
      expect(g).toMatchObject({ openDraft: null, onDraft: 0, units: 22 })
    })
  })


  it('the person quantities replace the suggestion', () => {
    const g = supplierGroups({ rows, suppliers: [shenzhen], qty: { 'p-GALE-JKT-BLK-M': 240 } })[0]
    expect(g.units).toBe(240 + 144)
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
    expect(withTopUp(g, list)).toEqual({ 'p-GALE-JKT-BLK-L': 168, 'p-GALE-JKT-BLK-M': 240 })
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

describe('Complete a work order', () => {
  const wo: WorkOrder = { id: 'cwo0042', productId: 'p-MADE-GLV', quantity: 120, status: 'PLANNED', createdAt: '2026-12-14T08:00:00.000Z' }
  const at = makePlacesFrom({ items: [], places: [{ id: 'a', code: 'IT-MAIN', name: 'Main', isDefault: true }, { id: 'b', code: 'SHOP', name: 'Shop', isDefault: false }], onHand: { 'p-MADE-GLV': { a: 1200 } } })!

  it('starts with the default warehouse, or the only one; two without a default: a person picks', () => {
    expect(firstPlace(at.places)).toBe('a')
    expect(firstPlace([{ ...at.places[1]! }])).toBe('b')
    expect(firstPlace([at.places[1]!, { ...at.places[1]!, id: 'c' }])).toBe('')
    expect(makePlacesFrom({ items: [] })).toBeNull()
  })
  it('says what will be booked before the press: how many, where, and what lies there then', () => {
    expect(completePlan(wo, '120', 'a', at)).toEqual({ title: 'IT-MAIN: 1,200 now → 1,320 after', words: 'The order is done with 120 pieces, as planned.', button: 'Book 120 pieces', held: null })
    expect(completePlan(wo, '118', 'b', at)).toMatchObject({ title: 'SHOP: 0 now → 118 after', words: 'The order is done with 118 pieces, 2 fewer than planned.' })
    expect(completePlan(wo, '1', 'a', at)).toMatchObject({ button: 'Book 1 piece' })
    expect(completePlan(wo, '0', '', at)).toMatchObject({ title: 'No stock moves', button: 'Close with 0 pieces', held: null })
  })
  it('is held with the reason without a number, without a warehouse, and while it reads', () => {
    for (const bad of ['', '2,5', '-3', 'ten', '1e9']) expect([bad, parsePieces(bad), completePlan(wo, bad, 'a', at).held]).toEqual([bad, null, 'Type how many pieces are made'])
    expect(completePlan(wo, '5', '', at).held).toBe('Pick a warehouse')
    expect(completePlan(wo, '5', 'a', null).held).toBe('Reading the warehouses…')
    expect(completePlan(wo, '5', 'a', { places: [], onHand: {} }).held).toBe('No warehouse to book into')
  })
  it('a note goes behind the old one, so the order still says that it came from a suggestion', () => {
    expect(withNote('Replenishment suggestion', ' two were torn ')).toBe('Replenishment suggestion · two were torn')
    expect(sourceWords({ notes: withNote('Replenishment suggestion', 'x'), createdAt: '2026-12-14T08:00:00.000Z' })).toBe('from suggestion · 14 Dec')
    expect(withNote(null, 'torn')).toBe('torn')
  })
  it('the refusals of the server are said in its words; done or cancelled closes the dialog, no answer says "press again"', () => {
    expect(completeWords('WO-0042', 'GLV', 118, 'IT-MAIN', 200, {})).toEqual({ ok: true, done: true, sure: true, text: 'WO-0042 is done: 118 × GLV booked into IT-MAIN.' })
    expect(completeWords('WO-0042', 'GLV', 0, null, 200, {}).text).toBe('WO-0042 is closed with 0 pieces. No stock moved.')
    expect(completeWords('WO-0042', 'GLV', 5, 'IT-MAIN', 409, { code: 'WORK_ORDER_DONE', error: 'Done already.' })).toEqual({ ok: false, done: true, sure: true, text: 'Done already.' })
    expect(completeWords('WO-0042', 'GLV', 5, 'IT-MAIN', 409, { code: 'WORK_ORDER_RECEIVED', error: 'Receive the rest there.' })).toMatchObject({ done: false, text: 'Receive the rest there.' })
    expect(completeWords('WO-0042', 'GLV', 5, 'IT-MAIN', null, null)).toMatchObject({ ok: false, sure: false })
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

