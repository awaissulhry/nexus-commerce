/** The one rule for "is this need already on a draft?" (order-gap.ts). Pure; every number is invented. */
import { describe, expect, it } from 'vitest'
import { orderGap, type GapOrder, type OrderGapInput } from './order-gap.js'

const draft = (units: number, over: Partial<GapOrder> = {}): GapOrder => ({
  purchaseOrderId: 'po-1', poNumber: 'PO-1', status: 'DRAFT', supplierId: 'sup-a', remainingUnits: units, countsAsSupply: false, ...over,
})
const gap = (over: Partial<OrderGapInput> = {}) => orderGap({
  needsReorder: true, reorderQuantity: 22, preferredSupplierId: 'sup-a', isManufactured: false, moq: null, casePack: null, openOrders: [], ...over,
})

describe('orderGap — a draft only covers what it holds', () => {
  it('a draft of 1 for a need of 22 → raise that draft 1 → 22', () => {
    expect(gap({ openOrders: [draft(1)] })).toEqual({
      need: 22, held: 1, covered: false, ask: 22, raise: { poId: 'po-1', poNumber: 'PO-1', from: 1, to: 22 },
      noSupplier: false, draft: { poId: 'po-1', poNumber: 'PO-1' }, arrivalsCover: false,
    })
  })

  it('at 90 % of the need the draft covers it, below it does not (20 of 22 yes, 19 no)', () => {
    expect(gap({ openOrders: [draft(20)] })).toMatchObject({ covered: true, ask: 0, raise: null, draft: { poNumber: 'PO-1' } })
    expect(gap({ openOrders: [draft(19)] })).toMatchObject({ covered: false, raise: { from: 19, to: 22 } })
    expect(gap({ reorderQuantity: 10, openOrders: [draft(9)] }).covered).toBe(true)
  })

  it('live today: 259 lines of 1 unit on one draft with no supplier hide no need of 22', () => {
    const old = draft(1, { purchaseOrderId: 'po-old', poNumber: 'PO-OLD', supplierId: null })
    const rows = Array.from({ length: 259 }, (_, i) => gap({ openOrders: [old], preferredSupplierId: i % 2 ? 'sup-a' : null }))
    expect(rows.every((r) => !r.covered && r.held === 0 && r.ask === 22 && r.raise === null && r.draft === null)).toBe(true)
    expect(rows[0]!.noSupplier).toBe(true) // → "Set supplier"
    expect(rows[1]!.noSupplier).toBe(false) // → "Draft PO · 22"
  })

  it('a draft without a supplier covers nothing, however big it is', () => {
    expect(gap({ openOrders: [draft(500, { supplierId: null })] })).toMatchObject({ covered: false, held: 0, ask: 22 })
  })

  it('no draft → the need itself, even below the supplier minimum (a rule may set its own quantity)', () => {
    expect(gap()).toMatchObject({ covered: false, ask: 22, raise: null, draft: null })
    expect(gap({ reorderQuantity: 5, moq: 50 }).ask).toBe(5)
  })

  it('stock exactly at the reorder point still needs its order: a draft of 1 does not hide a need of 100', () => {
    expect(gap({ reorderQuantity: 100, openOrders: [draft(1)] })).toMatchObject({ covered: false, ask: 100 })
  })

  it('no reorder needed → nothing to order, whatever the drafts hold', () => {
    expect(gap({ needsReorder: false })).toMatchObject({ need: 0, covered: true, ask: 0, raise: null, noSupplier: false, arrivalsCover: true })
    expect(gap({ needsReorder: false, preferredSupplierId: null, openOrders: [draft(1)] })).toMatchObject({ covered: true, noSupplier: false })
  })
})

describe('orderGap — which draft is raised, and to what', () => {
  it('units on another draft are taken off the raise; both together cover', () => {
    const r = gap({ openOrders: [draft(1), draft(6, { purchaseOrderId: 'po-2', poNumber: 'PO-2', supplierId: 'sup-b' })] })
    expect(r).toMatchObject({ held: 7, raise: { poId: 'po-1', from: 1, to: 16 }, ask: 16, draft: { poNumber: 'PO-2' } })
  })

  it('two drafts of the preferred supplier: the bigger one is raised, the PO number settles a tie', () => {
    const second = draft(4, { purchaseOrderId: 'po-2', poNumber: 'PO-2' })
    expect(gap({ openOrders: [draft(1), second] }).raise).toEqual({ poId: 'po-2', poNumber: 'PO-2', from: 4, to: 21 })
    expect(gap({ openOrders: [{ ...second, remainingUnits: 1 }, draft(1)] }).raise?.poNumber).toBe('PO-1')
  })

  it('a draft in review or at another supplier is not raised: the rest goes on a draft PO', () => {
    expect(gap({ openOrders: [draft(6, { status: 'REVIEW' })] })).toMatchObject({ covered: false, raise: null, ask: 16 })
    expect(gap({ openOrders: [draft(6, { supplierId: 'sup-b' })] })).toMatchObject({ covered: false, raise: null, ask: 16 })
  })

  it('the minimum and the case pack hold for what is ordered', () => {
    const elsewhere = draft(6, { supplierId: 'sup-b' })
    expect(gap({ moq: 20, openOrders: [elsewhere] }).ask).toBe(20)
    expect(gap({ casePack: 12, reorderQuantity: 24, openOrders: [elsewhere] }).ask).toBe(24)
    expect(gap({ casePack: 12, reorderQuantity: 24, openOrders: [draft(1), draft(6, { purchaseOrderId: 'po-2', poNumber: 'PO-2', supplierId: 'sup-b' })] }).raise).toMatchObject({ from: 1, to: 24 })
  })

  it('a raise is always above what the line holds', () => {
    for (let need = 1; need <= 60; need++) for (let on = 1; on <= 60; on++) for (const other of [0, 3, 17]) {
      const r = gap({ reorderQuantity: need, moq: 5, casePack: 4, openOrders: [draft(on), ...(other ? [draft(other, { purchaseOrderId: 'po-2', poNumber: 'PO-2', supplierId: 'sup-b' })] : [])] })
      if (r.raise) expect(r.raise.to).toBeGreaterThan(r.raise.from)
    }
  })

  it('a robot leaves every draft alone and orders the rest: 1 of 22 → 21', () => {
    expect(gap({ leaveDrafts: true, openOrders: [draft(1)] })).toMatchObject({ covered: false, raise: null, ask: 21 })
    expect(gap({ leaveDrafts: true, moq: 25, openOrders: [draft(1)] }).ask).toBe(25)
  })

  it('made in-house: no supplier is asked for and no PO is raised', () => {
    expect(gap({ isManufactured: true, preferredSupplierId: null })).toMatchObject({ noSupplier: false, raise: null, ask: 22 })
  })
})

describe('orderGap — orders that are already sent', () => {
  it('sent orders are never taken off again (the need already did it) and never raised', () => {
    const sent = draft(40, { status: 'SUBMITTED', countsAsSupply: true })
    expect(gap({ openOrders: [sent] })).toMatchObject({ held: 0, covered: false, ask: 22, raise: null, draft: null })
  })
  it('units that land after the lead time do not lower the need; at 90 % of it the next step may wait', () => {
    expect(gap({ laterUnits: 20 })).toMatchObject({ covered: false, ask: 22, arrivalsCover: true })
    expect(gap({ laterUnits: 5 }).arrivalsCover).toBe(false)
  })
})
