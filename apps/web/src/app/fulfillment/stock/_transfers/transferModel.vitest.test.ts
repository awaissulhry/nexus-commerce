import { describe, expect, it } from 'vitest'
import { searchWord,
  addLine, availableAt, createBody, filterRows, historyOf, lineProblem, loweredLines, milestones, readyHeld, resultOf,
  saveHeld, statusWords, stepBody, stripOf, transferRow, type ApiTransfer, type ApiTransferLine, type NewForm, type PickProduct,
  lineName, transferLines } from './transferModel'
import {
  DEFAULT_TRANSFERS_PARAMS, TRANSFER_WINDOW, clearedTransfers, hasLegacyTransfersKeys, parseTransferTab, parseTransfersParams,
  serializeTransfersParams, transfersFiltersOn,
} from './transferParams'
import { withWindow } from '../../_area/window/windowParam'

const NOW = Date.parse('2026-12-14T10:42:00Z')
const MAIN = { id: 'loc-main', code: 'IT-MAIN', name: 'Main warehouse', type: 'WAREHOUSE' }
const RIC = { id: 'loc-ric', code: 'IT-RICCIONE', name: 'Riccione shop', type: 'WAREHOUSE' }

function line(id: string, sku: string, q: Partial<ApiTransferLine> = {}): ApiTransferLine {
  return {
    id, productId: `p-${sku}`, variationId: null, quantity: 4, quantityShipped: 0, quantityReceived: 0, quantityLost: 0, inTransit: 0,
    product: { sku, title: sku, variant: null, thumbnailUrl: null }, ...q,
  }
}

function transfer(t: Partial<ApiTransfer> = {}): ApiTransfer {
  const lines = t.lines ?? [line('l1', 'GALE-JKT-BLK-S')]
  return {
    id: 't1', number: 'TR-000128', reference: 'Riccione top-up week 50', status: 'DRAFT', notes: null, createdBy: 'a.rossi@example.com',
    version: 1, readyAt: null, shippedAt: null, receivedAt: null, closedAt: null, cancelledAt: null,
    createdAt: '2026-12-09T15:02:00Z', updatedAt: '2026-12-09T15:02:00Z', sourceLocationId: MAIN.id, destinationLocationId: RIC.id,
    sourceLocation: MAIN, destinationLocation: RIC, lines, inTransit: lines.reduce((s, l) => s + l.inTransit, 0), ...t,
  }
}

const partly = () => transfer({
  status: 'PARTLY_RECEIVED', version: 5, readyAt: '2026-12-09T15:05:00Z', shippedAt: '2026-12-10T07:30:00Z', updatedAt: '2026-12-14T08:12:00Z',
  lines: [
    line('l1', 'GALE-JKT-BLK-S', { quantity: 4, quantityShipped: 4, quantityReceived: 4, inTransit: 0 }),
    line('l2', 'GALE-GLV-BLK-L', { quantity: 4, quantityShipped: 4, quantityReceived: 2, inTransit: 2 }),
    line('l3', 'MOSS-VEST-GRN-M', { quantity: 2, quantityShipped: 2, quantityReceived: 1, inTransit: 1 }),
  ],
  inTransit: 3,
})

describe('transfer params (the address is the state)', () => {
  it('reads and writes the filters, the view and New; defaults are left out', () => {
    const q = 'view=suggested&new=1&q=gale&stage=partly&location=it-main&from=IT-MAIN&to=IT-RICCIONE&created=30d&page=2&pageSize=25'
    const p = parseTransfersParams(q)
    expect(p).toEqual({ view: 'suggested', creating: true, q: 'gale', stage: 'partly', location: 'IT-MAIN', from: 'IT-MAIN', to: 'IT-RICCIONE', created: '30d', page: 2, pageSize: 25 })
    expect(parseTransfersParams(serializeTransfersParams(p))).toEqual(p)
    expect(serializeTransfersParams(DEFAULT_TRANSFERS_PARAMS)).toBe('')
  })
  it('keeps the window keys and drops unknown values', () => {
    const keep = withWindow(TRANSFER_WINDOW, '', 'TR-000128', undefined, 'history')
    expect(serializeTransfersParams({ ...DEFAULT_TRANSFERS_PARAMS, stage: 'draft' }, keep)).toBe('transfer=TR-000128&tab=history&stage=draft')
    expect(parseTransfersParams('stage=nope&created=1y&pageSize=7')).toMatchObject({ stage: null, created: null, pageSize: 50 })
    expect(parseTransferTab('HISTORY')).toBe('history')
    expect(parseTransferTab('x')).toBe('lines')
  })
  it('the Overview tile ?view=in-transit becomes the In transit step, once', () => {
    expect(hasLegacyTransfersKeys('view=in-transit')).toBe(true)
    expect(parseTransfersParams('view=in-transit')).toMatchObject({ view: 'list', stage: 'in-transit' })
    expect(serializeTransfersParams(parseTransfersParams('view=in-transit'), 'view=in-transit')).toBe('stage=in-transit')
  })
  it('Clear drops the search and every filter, back to page 1', () => {
    const p = parseTransfersParams('q=x&stage=done&location=IT-MAIN&created=7d&page=3&pageSize=100')
    expect(transfersFiltersOn(p)).toBe(4)
    expect(clearedTransfers(p)).toMatchObject({ q: '', stage: null, location: '', created: null, page: 1, pageSize: 100 })
  })
})

describe('list rows (S06)', () => {
  it('a draft: not reserved yet, next step Mark ready', () => {
    const r = transferRow(transfer({ lines: [line('l1', 'A', { quantity: 5 }), line('l2', 'B', { quantity: 7 })] }), NOW)
    expect(r.unitsWords).toBe('12 units · not reserved yet')
    expect(r.statusLabel).toBe('Draft')
    expect(r.next).toBe('ready')
    expect(r.by).toBe('a.rossi')
    expect(r.skus).toBe(2)
  })
  it('partly received: received of shipped, in transit, slow after 2 days', () => {
    const r = transferRow(partly(), NOW)
    expect(r.unitsWords).toBe('7 of 10 received · 3 in transit')
    expect(r.statusLabel).toBe('Partly received')
    expect(r.statusTone).toBe('warning')
    expect(r.next).toBe('receive')
    expect(r.slow).toBe(true)
    expect(r.statusSub).toMatch(/^shipped .* · 4 d in transit$/)
  })
  it('an instant move is Received and never made ready', () => {
    const r = transferRow(transfer({ status: 'RECEIVED', shippedAt: '2026-12-07T11:14:00Z', receivedAt: '2026-12-07T11:14:00Z', lines: [line('l1', 'A', { quantity: 2, quantityShipped: 2, quantityReceived: 2 })] }), NOW)
    expect(r.instant).toBe(true)
    expect(r.next).toBe(null)
    expect(r.unitsWords).toBe('2 of 2 received')
  })
  it('closed short says what was lost and what went back', () => {
    const t = transfer({ status: 'CLOSED', readyAt: 'x', shippedAt: '2026-12-01T00:00:00Z', closedAt: '2026-12-04T00:00:00Z', lines: [
      line('l1', 'A', { quantity: 4, quantityShipped: 4, quantityReceived: 3, quantityLost: 1 }),
      line('l2', 'B', { quantity: 2, quantityShipped: 2, quantityReceived: 1 }),
    ] })
    const r = transferRow(t, NOW)
    expect(statusWords(t).label).toBe('Closed short')
    expect(r.unitsWords).toBe('4 of 6 received · 1 lost · 1 back to IT-MAIN')
  })
  it('the bar counts open steps, done in 30 days, units on the road and slow ones', () => {
    const rows = [
      transfer({ id: 'a', status: 'DRAFT' }),
      transfer({ id: 'b', status: 'READY', readyAt: '2026-12-12T00:00:00Z' }),
      partly(),
      transfer({ id: 'd', status: 'CANCELLED', cancelledAt: '2026-11-27T00:00:00Z' }),
      transfer({ id: 'e', status: 'CANCELLED', cancelledAt: '2026-10-01T00:00:00Z' }),
    ].map((t) => transferRow(t, NOW))
    const strip = stripOf(rows, NOW)
    expect(strip.counts).toEqual({ draft: 1, ready: 1, 'in-transit': 0, partly: 1, done: 1 })
    expect(strip).toMatchObject({ open: 3, onRoad: 3, slow: 1 })
  })
  it('filters on the rows read: search words, step, either end, from, to, created', () => {
    const rows = [transfer({ id: 'a' }), transfer({ id: 'b', number: 'TR-000129', sourceLocation: RIC, destinationLocation: MAIN, createdAt: '2026-10-01T00:00:00Z', reference: 'Returns back', lines: [line('l9', 'MOSS-PNT-GRN-32')] })].map((t) => transferRow(t, NOW))
    const base = DEFAULT_TRANSFERS_PARAMS
    expect(filterRows(rows, { ...base, q: 'gale jkt' }, NOW).map((r) => r.id)).toEqual(['a'])
    expect(filterRows(rows, { ...base, q: 'returns' }, NOW).map((r) => r.id)).toEqual(['b'])
    expect(filterRows(rows, { ...base, from: 'IT-RICCIONE' }, NOW).map((r) => r.id)).toEqual(['b'])
    expect(filterRows(rows, { ...base, location: 'IT-RICCIONE' }, NOW).map((r) => r.id)).toEqual(['a', 'b'])
    expect(filterRows(rows, { ...base, created: '30d' }, NOW).map((r) => r.id)).toEqual(['a'])
    expect(filterRows(rows, { ...base, stage: 'draft' }, NOW).map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('a transfer opens its products', () => {
  it('one row per line, worked out with the transfer calculation: its own units, state and bar; no next step', () => {
    const row = transferRow(partly(), NOW)
    const lines = transferLines(row, NOW)
    expect(lines.map((l) => [l.line?.product?.sku, l.unitsWords, l.statusLabel, l.next])).toEqual([
      ['GALE-JKT-BLK-S', '4 of 4 received', 'Received', null],
      ['GALE-GLV-BLK-L', '2 of 4 received · 2 in transit', 'Partly received', null],
      ['MOSS-VEST-GRN-M', '1 of 2 received · 1 in transit', 'Partly received', null],
    ])
    expect(lines.reduce((s, l) => s + l.inTransit, 0)).toBe(row.inTransit)
    expect(new Set([row.id, ...lines.map((l) => l.id)]).size).toBe(4)
  })

  it('a draft line keeps the transfer state; a name falls back to the SKU', () => {
    const [l] = transferLines(transferRow(transfer(), NOW), NOW)
    expect([l.unitsWords, l.statusLabel]).toEqual(['4 units · not reserved yet', 'Draft'])
    expect(lineName(line('x', 'A', { product: { sku: 'A', title: 'GALE Jacket', variant: 'Black / L', thumbnailUrl: null } }))).toBe('GALE Jacket · Black / L')
    expect(lineName(line('x', 'A', { product: { sku: 'A', title: null, variant: null, thumbnailUrl: null } }))).toBe('A')
  })
})

describe('the window (S06b)', () => {
  it('the tracker: received is current, late when slow, close short offered', () => {
    // No step before the one of now is still "to come", also when nobody noted when it was ready.
    expect(milestones({ ...partly(), readyAt: null }, NOW).find((x) => x.id === 'ready')?.state).toBe('done')
    const m = milestones(partly(), NOW)
    expect(m.map((x) => [x.id, x.state])).toEqual([['draft', 'done'], ['ready', 'done'], ['transit', 'done'], ['received', 'current'], ['closed', 'todo']])
    expect(m[3].note).toBe('7 of 10 at IT-RICCIONE · 4 d in this step')
    expect(m[3].late).toBe('Usually 1 d between our warehouses')
    expect(m[4].note).toBe('Receive the rest, or close short')
  })
  it('what happened, newest first, from the step times', () => {
    const h = historyOf(partly())
    expect(h.map((x) => x.what)).toEqual([
      'Received 7 units so far (GALE-JKT-BLK-S 4, GALE-GLV-BLK-L 2, MOSS-VEST-GRN-M 1)',
      'Shipped 10 units · reservations released, Transfer out at IT-MAIN',
      'Marked ready · 10 units reserved at IT-MAIN',
      'Draft made · 3 lines',
    ])
    expect(h[3].who).toBe('a.rossi')
  })
  it('every step sends the version it read (G7)', () => {
    expect(stepBody(partly())).toEqual({ version: 5 })
    expect(stepBody(partly(), { mode: 'return' })).toEqual({ version: 5, mode: 'return' })
  })
})

describe('refusals keep their words (S06s, S14)', () => {
  const ctx = { verb: 'ready' as const, transfer: transfer({ version: 4, lines: [line('l1', 'GALE-JKT-BLK-L', { productId: 'p1' })] }) }
  it('409 STALE_VERSION: the server moved it first, nothing saved, load the new numbers', () => {
    const r = resultOf(409, { ok: false, code: 'STALE_VERSION', version: 5, status: 'IN_TRANSIT' }, ctx)
    expect(r).toEqual({ kind: 'conflict', code: 'STALE_VERSION', title: 'Somebody changed TR-000128 while you looked (version 4 → 5), so Mark ready was not sent. Nothing was saved.' })
  })
  it('409 INSUFFICIENT_AVAILABLE: "Only 3 … are free" + "Move 3 instead"; reserved units never move', () => {
    const r = resultOf(409, { code: 'INSUFFICIENT_AVAILABLE', productId: 'p1', need: 4, have: 3 }, ctx)
    expect(r).toMatchObject({ kind: 'conflict', fix: { kind: 'lower', label: 'Move 3 instead', productId: 'p1', quantity: 3 } })
    expect(r.kind === 'conflict' && r.title).toBe('Only 3 of GALE-JKT-BLK-L are free now at IT-MAIN; the transfer asks 4. Reserved units never move. Nothing was saved.')
    expect(resultOf(409, { code: 'INSUFFICIENT_AVAILABLE', productId: 'p1', need: 4, have: 0 }, ctx)).not.toHaveProperty('fix')
  })
  it('Move 3 instead lowers that line only', () => {
    expect(loweredLines(transfer({ lines: [line('l1', 'A', { productId: 'p1', quantity: 4 }), line('l2', 'B', { productId: 'p2', quantity: 2 })] }), 'p1', 3))
      .toEqual([{ productId: 'p1', variationId: null, quantity: 3 }, { productId: 'p2', variationId: null, quantity: 2 }])
  })
  it('FBA / Shopify: never a transfer, with the door to Outbound › FBA', () => {
    expect(resultOf(409, { code: 'PROTECTED_LOCATION' }, ctx)).toMatchObject({ kind: 'conflict', fba: true })
  })
  it('MORE_THAN_IN_TRANSIT offers "Receive 2"', () => {
    const t = partly()
    const r = resultOf(409, { code: 'MORE_THAN_IN_TRANSIT', lineId: 'l2', inTransit: 2, asked: 3 }, { verb: 'receive', transfer: t })
    expect(r).toMatchObject({ kind: 'conflict', fix: { kind: 'receive', label: 'Receive 2', lineId: 'l2', quantity: 2 } })
    expect(r.kind === 'conflict' && r.title).toBe('Only 2 units of GALE-GLV-BLK-L are still in transit: somebody received the rest. Nothing was saved.')
  })
  it('no answer (network, gateway, proxy 500): may have run, the key is kept', () => {
    expect(resultOf(0, null, ctx).kind).toBe('unknown')
    expect(resultOf(504, null, ctx).kind).toBe('unknown')
    expect(resultOf(500, null, ctx).kind).toBe('unknown')
    expect(resultOf(400, { code: 'BAD_QUANTITY', error: 'Every line needs a quantity.' }, ctx)).toEqual({ kind: 'refused', code: 'BAD_QUANTITY', title: 'Every line needs a quantity. Nothing was saved.' })
  })
  it('2xx carries the transfer', () => {
    expect(resultOf(200, { ok: true, transfer: partly() }, ctx)).toMatchObject({ kind: 'ok', transfer: { number: 'TR-000128' } })
  })
})

describe('new transfer (S06a): a move never takes reserved units', () => {
  const gale: PickProduct = { id: 'p1', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket', thumbnailUrl: null, stockLevels: [{ locationId: MAIN.id, quantity: 9, reserved: 3, available: 6 }] }
  const helmet: PickProduct = { id: 'p2', sku: 'XAVIA-HLM-BLK-M', name: 'XAVIA Carbon Helmet', thumbnailUrl: null, stockLevels: [{ locationId: MAIN.id, quantity: 1, reserved: 1, available: 0 }] }
  it('a scan adds 1; again adds 1 more to the same line', () => {
    const lines = addLine(addLine([], gale), gale)
    expect(lines).toHaveLength(1)
    expect(lines[0].units).toBe(2)
  })
  it('available = on hand − reserved at the source; the red line before the click', () => {
    const [l] = addLine([], helmet)
    expect(availableAt(l, MAIN.id)).toBe(0)
    expect(lineProblem(l, MAIN.id, 'IT-MAIN')).toBe('Only 0 available at IT-MAIN (1 reserved for an order). Lower it or remove the line.')
    expect(lineProblem(l, RIC.id, 'IT-RICCIONE')).toBe('No stock of XAVIA-HLM-BLK-M at IT-RICCIONE. Remove the line or pick another source.')
  })
  it('a draft can be saved over what is free; mark ready cannot', () => {
    const form: NewForm = { from: MAIN.id, to: RIC.id, lines: addLine(addLine([], gale), helmet), reference: ' week 51 ', note: '' }
    expect(saveHeld(form)).toBe(null)
    expect(readyHeld(form, 'IT-MAIN')).toMatch(/^XAVIA-HLM-BLK-M: Only 0 available/)
    expect(saveHeld({ ...form, to: MAIN.id })).toBe('From and To must be two different warehouses.')
    expect(createBody(form)).toEqual({ sourceLocationId: MAIN.id, destinationLocationId: RIC.id, lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 1 }], reference: 'week 51' })
  })
})

describe('the search on the server (SK-4a)', () => {
  it('sends the longest typed word; nothing typed sends nothing', () => {
    expect(searchWord('  TR-000001 ')).toBe('TR-000001')
    expect(searchWord('gale TR-0001 l')).toBe('TR-0001')
    expect(searchWord('   ')).toBeNull()
  })
})
