import { describe, expect, it } from 'vitest'
import { CommandKey } from '@/lib/command-key'
import {
  createLabel, dismissReason, draftGroups, draftRequest, draftTotals, madeWords, moqRaise, moqRaiseWords, openDraftWords, poMail, resultRows, skippedWords, stepQty,
  supplierMail, totalsWords,
} from './bulkModel'
import { draftIntent, pressGate, rowDraftWords } from './draftPress'
import type { SuggestionRow } from './suggestionsModel'

function row(over: Partial<SuggestionRow> & { sku: string }): SuggestionRow {
  return {
    productId: `p-${over.sku}`, name: over.sku, currentStock: 10, effectiveStock: 10, inboundWithinLeadTime: 0, totalOpenInbound: 0,
    unitsSold30d: 30, velocity: 1, forecastSource: 'FORECAST', daysOfStockLeft: 10, orderByInDays: 5, reorderPoint: 40, reorderQuantity: 48,
    urgency: 'HIGH', needsReorder: true, isManufactured: false, parentId: null, parentSku: null, parentName: null, thumbnailUrl: null,
    fulfillmentMethod: 'FBM', fbaStock: 0, fbmStock: 10, preferredSupplierId: 's-shenzhen-0001', supplierName: 'Shenzhen Ridewear Co.',
    leadTimeDays: 35, unitCostCents: 1000, unitCostCurrency: 'EUR', fxRateUsed: null, recommendationId: `rec-${over.sku}`,
    ...over,
  }
}

const ticked = [
  row({ sku: 'GALE-M', reorderQuantity: 168 }),
  row({ sku: 'GALE-L', openPurchaseOrders: [{ purchaseOrderId: 'po1', poNumber: 'PO-2661', status: 'DRAFT', expectedAt: null, remainingUnits: 48 }] }),
  row({ sku: 'HELMET', preferredSupplierId: 's-carbon-0002', supplierName: 'Carbonline Srl', reorderQuantity: 64 }),
  row({ sku: 'GLOVES', isManufactured: true, preferredSupplierId: null, supplierName: null, reorderQuantity: 23 }),
  row({ sku: 'VEST', preferredSupplierId: null, supplierName: null }),
]

describe('bulk Draft POs are grouped by supplier NAME', () => {
  const groups = draftGroups(ticked)
  it('one group per supplier, named (never the id tail), then work orders, then what cannot be drafted', () => {
    expect(groups.map(g => g.name)).toEqual(['Carbonline Srl', 'Shenzhen Ridewear Co.', 'Work orders · made in-house', 'Not drafted'])
    expect(groups.some(g => g.name.includes('0001'))).toBe(false)
    expect(groups[1].lines.map(l => l.row.sku)).toEqual(['GALE-M', 'GALE-L'])
  })
  it('a line already on the supplier\'s open draft is flagged and left out', () => {
    const g = groups[1]
    expect(g.openDraft?.poNumber).toBe('PO-2661')
    expect(g.lines[1]).toMatchObject({ on: false, leftOut: 'already on PO-2661' })
  })
  it('sends ONE request with every line, work orders included, and leaves out the rest', () => {
    const body = draftRequest(groups)
    expect(body.items.map(i => i.productId)).toEqual(['p-HELMET', 'p-GALE-M', 'p-GLOVES'])
    const t = draftTotals(groups)
    expect(t).toMatchObject({ pos: 2, workOrders: 1, skus: 3, leftOut: 2 })
    expect(createLabel(t)).toBe('Create 2 draft POs + 1 work order')
    expect(totalsWords(t)).toBe('2 POs · 1 work order · 3 SKUs · 2 left out · €2,550')
  })
  it('a changed quantity carries the override and the why', () => {
    const gs = draftGroups([row({ sku: 'A', reorderQuantity: 48 })])
    gs[0].lines[0].qty = 60
    gs[0].note = 'Spring stock arrives late'
    expect(draftRequest(gs).items[0]).toMatchObject({ quantity: 60, quantityOverride: 60, overrideNotes: 'Spring stock arrives late' })
  })
  it('skipping a supplier sends none of its lines', () => {
    const gs = draftGroups(ticked)
    gs[0].skipped = true
    expect(draftRequest(gs).items.map(i => i.productId)).not.toContain('p-HELMET')
  })
})

describe('quantities and MOQ', () => {
  it('steps by the case pack, never below one pack', () => {
    const r = row({ sku: 'A', casePack: 12 })
    expect(stepQty(r, 50)).toBe(60)
    expect(stepQty(r, 0)).toBe(12)
    expect(stepQty(row({ sku: 'B' }), 7)).toBe(7)
  })
  it('names an MOQ raise with its cost', () => {
    const r = row({ sku: 'BAG', moq: 100, eoqUnits: 47, reorderQuantity: 100, reorderPoint: 20, effectiveStock: 6, unitCostCents: 3100 })
    const m = moqRaise(r)!
    expect(m).toMatchObject({ from: 47, to: 100, extra: 53 })
    expect(moqRaiseWords(m)).toBe('MOQ raised 47 → 100 (+53 units, +€1,643).')
    expect(moqRaise(row({ sku: 'C', moq: 10, eoqUnits: 48, reorderQuantity: 48 }))).toBeNull()
  })
})

describe('a draft that is too small is raised, never skipped and never lowered', () => {
  const draftPo = (id: string, units: number, supplierId: string | null = 's1') => ({ purchaseOrderId: id, poNumber: `PO-${id}`, status: 'DRAFT', expectedAt: null, remainingUnits: units, supplierId })
  const gap = { need: 22, held: 1, covered: false, ask: 22, noSupplier: false, arrivalsCover: false, draft: { poId: '1', poNumber: 'PO-1' }, raise: { poId: '1', poNumber: 'PO-1', from: 1, to: 22 } }
  const small = row({ sku: 'BAG', preferredSupplierId: 's1', reorderQuantity: 22, openPurchaseOrders: [draftPo('1', 1)], orderGap: gap })
  const hidden = row({ sku: 'OLD', preferredSupplierId: 's1', reorderQuantity: 22, openPurchaseOrders: [draftPo('9', 1, null)], orderGap: { ...gap, held: 0, draft: null, raise: null } })
  const covered = row({ sku: 'FULL', preferredSupplierId: 's1', reorderQuantity: 22, openPurchaseOrders: [draftPo('1', 22)], orderGap: { ...gap, held: 22, covered: true, ask: 0, raise: null } })

  it('the raise is ticked at the need and names its draft in the request', () => {
    const gs = draftGroups([small])
    expect(gs[0].lines[0]).toMatchObject({ on: true, qty: 22, leftOut: null, raise: { from: 1, to: 22 } })
    expect(draftRequest(gs).items).toEqual([expect.objectContaining({ productId: 'p-BAG', quantity: 22, raisePoId: '1', quantityOverride: null })])
    const t = draftTotals(gs)
    expect(t).toMatchObject({ pos: 0, raises: 1, skus: 1 })
    expect(createLabel(t)).toBe('Raise 1 line')
    expect(totalsWords(t)).toBe('1 line raised · 1 SKU · €220')
    expect(openDraftWords(gs[0])).toBe('BAG goes from 1 to 22 on it.')
  })
  it('a draft without a supplier hides nothing: the line is a normal new line, and that draft is not the one to join', () => {
    const gs = draftGroups([hidden])
    expect(gs[0].openDraft).toBeNull()
    expect(gs[0].lines[0]).toMatchObject({ on: true, qty: 22, leftOut: null, raise: null })
    expect(draftRequest(gs).items[0]).not.toHaveProperty('raisePoId')
  })
  it('new, raised and covered lines of one supplier: the button and the note say each', () => {
    const gs = draftGroups([small, hidden, covered])
    const t = draftTotals(gs)
    expect(t).toMatchObject({ pos: 1, raises: 1, leftOut: 1 })
    expect(createLabel(t)).toBe('Create 1 draft PO + raise 1 line')
    expect(openDraftWords(gs[0])).toBe('New lines join that draft (no second PO). BAG goes from 1 to 22 on it. FULL is already on it and left out here.')
  })
  it('at or under what the draft holds nothing is sent: a raise never lowers', () => {
    const gs = draftGroups([small])
    gs[0].lines[0].qty = 1
    expect(draftRequest(gs).items).toEqual([])
    expect(draftTotals(gs)).toMatchObject({ raises: 0, skus: 0 })
  })
  it('the answer: the raised draft has its own row, once, with its value', () => {
    const gs = draftGroups([small, hidden])
    const raised = [{ productId: 'p-BAG', purchaseOrderId: '1', poNumber: 'PO-1', supplierId: 's1', supplierName: 'Shenzhen', from: 1, to: 22 }]
    const created = { id: '2', poNumber: 'PO-2', supplierId: 's1', supplierName: 'Shenzhen', supplierEmail: null, itemCount: 1, totalUnits: 22, addedToExisting: false }
    const base = { createdWorkOrders: [], itemsAccepted: 2, skipped: [] }
    const two = resultRows({ ...base, createdPos: [created], raised }, gs)
    expect(two.map(r => [r.ref, r.valueCents, r.raisedOnly])).toEqual([['PO-2', 22_000, false], ['PO-1', 22_000, true]])
    expect(two[1].detail).toBe('raised: BAG 1 → 22')
    const joined = resultRows({ ...base, createdPos: [{ ...created, id: '1', poNumber: 'PO-1', addedToExisting: true }], raised }, gs)
    expect(joined).toHaveLength(1)
    expect(joined[0]).toMatchObject({ valueCents: 44_000, raisedOnly: false })
    expect(joined[0].detail).toContain('raised: BAG 1 → 22')
    expect(madeWords({ ...base, createdPos: [created], raised })).toBe('1 draft PO made · 1 line raised')
    expect(madeWords({ ...base, createdPos: [], raised })).toBe('1 line raised')
    expect(madeWords({ ...base, createdPos: [], raised: [] })).toBe('Nothing new was made')
  })
  describe('two open drafts at one supplier: each mail lists the lines that are on that PO', () => {
    // BAG is raised on the older PO-1; NEW joins the newest draft PO-2; TWICE was put on PO-1 by somebody else first.
    const fresh = row({ sku: 'NEW', preferredSupplierId: 's1', reorderQuantity: 10 })
    const twice = row({ sku: 'TWICE', preferredSupplierId: 's1', reorderQuantity: 7 })
    const gs = draftGroups([small, fresh, twice])
    const po2 = { id: '2', poNumber: 'PO-2', supplierId: 's1', supplierName: 'Shenzhen', supplierEmail: null, itemCount: 4, totalUnits: 10, addedToExisting: true }
    // The server's number wins: somebody had raised the line to 24 in the meantime.
    const raised = [{ productId: 'p-BAG', purchaseOrderId: '1', poNumber: 'PO-1', supplierId: 's1', supplierName: 'Shenzhen', from: 1, to: 24 }]
    const answer = { createdPos: [po2], raised, createdWorkOrders: [], itemsAccepted: 2, skipped: [{ productId: 'p-TWICE', reason: 'ALREADY_ON_DRAFT' as const, purchaseOrderId: '1', poNumber: 'PO-1' }] }
    const listed = (a: typeof answer, m: { id: string; ref: string }) => poMail(a, gs, { ...m, forWhom: 'Shenzhen' }).body.split('\n').filter(l => l.startsWith('- '))

    it('the new line on its PO, the raised line on the other one with the server\'s number', () => {
      expect(listed(answer, { id: '2', ref: 'PO-2' })).toEqual(['- NEW · NEW: 10 units'])
      expect(listed(answer, { id: '1', ref: 'PO-1' })).toEqual(['- BAG · BAG: 24 units'])
    })
    it('new and raised lines on the same draft are in one mail', () => {
      const same = { ...answer, raised: [{ ...raised[0], purchaseOrderId: '2', poNumber: 'PO-2' }] }
      expect(listed(same, { id: '2', ref: 'PO-2' })).toEqual(['- NEW · NEW: 10 units', '- BAG · BAG: 24 units'])
    })
    it('before the press: new lines join the newest draft, not the first one named', () => {
      const on2 = row({ sku: 'ON-2', preferredSupplierId: 's1', openPurchaseOrders: [draftPo('2', 48)] })
      const [g] = draftGroups([small, fresh, on2])
      expect(openDraftWords(g)).toBe(`New lines join the supplier's newest draft (no second PO). BAG goes from 1 to 22 on it.`)
    })
    it('the value beside each PO counts the same lines', () => {
      expect(resultRows(answer, gs).map(r => [r.ref, r.valueCents])).toEqual([['PO-2', 10_000], ['PO-1', 24_000]])
    })
  })
  it('a draft that changed meanwhile is named', () => {
    expect(skippedWords({ createdPos: [], createdWorkOrders: [], itemsAccepted: 0, skipped: [{ productId: 'p-BAG', reason: 'DRAFT_CHANGED', poNumber: 'PO-1' }] }, [small]))
      .toEqual(['BAG: not raised, the draft changed meanwhile: PO-1'])
  })
  it('the row press: a raise is its own command and says from → to', () => {
    expect(draftIntent('p1', 22, 'po', '1')).not.toBe(draftIntent('p1', 22, 'po'))
    expect(rowDraftWords('BAG', 22, 200, { poNumber: 'PO-1', id: '1', raised: { from: 1, to: 22 } })).toMatchObject({ kind: 'made', text: 'PO-1 raised: BAG 1 → 22.' })
  })
})

describe('one press, one draft', () => {
  it('a second press while the first runs sends nothing', async () => {
    const gate = pressGate()
    let sent = 0
    let release: () => void = () => {}
    const first = gate.run(() => new Promise<void>(res => { sent++; release = res }))
    const second = await gate.run(async () => { sent++ })
    expect(second).toBe(false)
    release()
    expect(await first).toBe(true)
    expect(sent).toBe(1)
  })
  it('a retry after an unknown outcome sends the SAME Idempotency-Key (the server replays, no second PO)', () => {
    let n = 0
    const key = new CommandKey(() => `k${++n}`)
    const k1 = key.take()
    key.settle(k1, 503, null) // a gateway answer: the outcome is unknown, the key stays
    expect(key.take()).toBe(k1)
    key.settle(k1, 200, {}) // done: the next press is a new command
    expect(key.take()).toBe('k2')
    expect(draftIntent('p1', 48, 'po')).toBe('repl-po:p1:48')
  })
  it('says what the press did, a draft already open as a conflict', () => {
    expect(rowDraftWords('A', 48, 200, { poNumber: 'PO-1', id: 'x' })).toMatchObject({ kind: 'made', text: 'Draft PO-1 made: 48 × A.' })
    expect(rowDraftWords('A', 48, 200, { poNumber: 'PO-1', addedToExisting: true })).toMatchObject({ text: '48 × A added to the open draft PO-1.' })
    expect(rowDraftWords('A', 48, 200, { poNumber: 'PO-2661', alreadyOnDraft: true })).toEqual({ kind: 'conflict', sentence: 'A is already in draft PO-2661. Nothing new was made.' })
    expect(rowDraftWords('A', 48, 409, { error: 'The same request is still running.' })).toEqual({ kind: 'conflict', sentence: 'The same request is still running.' })
    expect(rowDraftWords('A', 48, null, null).kind).toBe('failed')
  })
})

describe('result and dismiss', () => {
  it('lists each PO with its supplier, lines and value, then the work orders', () => {
    const groups = draftGroups(ticked)
    const rows = resultRows({
      createdPos: [{ id: 'po9', poNumber: 'PO-2662', supplierId: 's-shenzhen-0001', supplierName: 'Shenzhen Ridewear Co.', supplierEmail: 'a@b.c', itemCount: 1, totalUnits: 168, addedToExisting: false }],
      createdWorkOrders: [{ id: 'wo-abcd0318', productId: 'p-GLOVES', quantity: 23 }],
      itemsAccepted: 2, skipped: [],
    }, groups)
    expect(rows[0]).toMatchObject({ ref: 'PO-2662', forWhom: 'Shenzhen Ridewear Co.', detail: '1 line · 168 units', valueCents: 168_000 })
    expect(rows[1]).toMatchObject({ kind: 'wo', ref: 'WO-0318', detail: 'GLOVES · 23 units' })
  })
  it('the mail for the person\'s own mail app: the lines, and no link (the factory PDF needs a Nexus sign-in)', () => {
    const { subject, body } = supplierMail('PO-2662', 'Shenzhen Ridewear Co.', draftGroups(ticked)[1].lines.filter(l => l.on))
    expect(subject).toBe('Purchase order PO-2662')
    expect(body).toContain('- GALE-M · GALE-M: 168 units')
    expect(body).not.toMatch(/https?:|factory\.pdf|PDF/)
  })
  it('turns the reason list and words into the route\'s one reason', () => {
    expect(dismissReason('Seasonal: not now', 'Spring stock arrives with PO-2611')).toBe('Seasonal: not now: Spring stock arrives with PO-2611')
    expect(dismissReason('', '  ')).toBeNull()
  })
})
