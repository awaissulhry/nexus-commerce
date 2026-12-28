import { describe, expect, it } from 'vitest'
import {
  afterWords, clampReceive, closeWords, hasReceipt, receiptUnits, resultOf, undoReceiptBody, undoReceiptHeld, undoneWords, type LastReceipt, openLinesWords, receiveBody, receiveDraft, receiveTotal, receivedWords, routesOf, routesWords,
  scanReceive, suggestionsOf, type ApiGap, type ApiTransfer, type ApiTransferLine,
} from './transferModel'

const MAIN = { id: 'loc-main', code: 'IT-MAIN', name: 'Main warehouse', type: 'WAREHOUSE' }
const RIC = { id: 'loc-ric', code: 'IT-RICCIONE', name: 'Riccione shop', type: 'WAREHOUSE' }
const FBA = { id: 'loc-fba', code: 'AMZ-IT', name: 'Amazon IT', type: 'AMAZON_FBA' }

function line(id: string, sku: string, q: Partial<ApiTransferLine> = {}): ApiTransferLine {
  return {
    id, productId: `p-${sku}`, variationId: null, quantity: 4, quantityShipped: 0, quantityReceived: 0, quantityLost: 0, inTransit: 0,
    product: { sku, title: sku, variant: null, thumbnailUrl: null }, ...q,
  }
}

function partly(over: Partial<ApiTransfer> = {}): ApiTransfer {
  const lines = over.lines ?? [
    line('l1', 'GALE-JKT-BLK-S', { quantity: 4, quantityShipped: 4, quantityReceived: 4 }),
    line('l2', 'GALE-GLV-BLK-L', { quantity: 4, quantityShipped: 4, quantityReceived: 2, inTransit: 2 }),
    line('l3', 'MOSS-VEST-GRN-M', { quantity: 2, quantityShipped: 2, quantityReceived: 1, inTransit: 1 }),
  ]
  return {
    id: 't1', number: 'TR-000128', reference: null, status: 'PARTLY_RECEIVED', notes: null, createdBy: null, version: 5,
    readyAt: 'x', shippedAt: '2026-12-10T07:30:00Z', receivedAt: null, closedAt: null, cancelledAt: null,
    createdAt: '2026-12-09T15:02:00Z', updatedAt: '2026-12-14T08:12:00Z', sourceLocationId: MAIN.id, destinationLocationId: RIC.id,
    sourceLocation: MAIN, destinationLocation: RIC, lines, inTransit: lines.reduce((s, l) => s + l.inTransit, 0), ...over,
  }
}

describe('receive (S06c): partial receipts, never more than in transit', () => {
  it('pre-fills every open line with what is in transit', () => {
    expect(receiveDraft(partly())).toEqual({ l2: 2, l3: 1 })
    expect(receiveTotal({ l2: 2, l3: 1 })).toBe(3)
  })
  it('a typed number stays between 0 and the line in transit', () => {
    const t = partly()
    expect(clampReceive(t, 'l2', 5)).toBe(2)
    expect(clampReceive(t, 'l2', -1)).toBe(0)
    expect(clampReceive(t, 'l1', 3)).toBe(0)
    expect(clampReceive(t, 'nope', 3)).toBe(0)
  })
  it('one scan adds 1 to its line; a full line or an unknown SKU says so', () => {
    const t = partly()
    const one = scanReceive(t, { l2: 0, l3: 0 }, 'gale-glv-blk-l')
    expect(one).toEqual({ draft: { l2: 1, l3: 0 }, words: 'GALE-GLV-BLK-L ×1', ok: true })
    const two = scanReceive(t, one.draft, 'GALE-GLV-BLK-L')
    expect(two.draft.l2).toBe(2)
    expect(scanReceive(t, two.draft, 'GALE-GLV-BLK-L')).toMatchObject({ ok: false, words: 'GALE-GLV-BLK-L: all 2 in transit are counted.' })
    expect(scanReceive(t, two.draft, 'GALE-JKT-BLK-S')).toMatchObject({ ok: false, words: 'GALE-JKT-BLK-S has nothing left in transit.' })
    expect(scanReceive(t, two.draft, 'XYZ')).toMatchObject({ ok: false, words: 'XYZ is not on this transfer.' })
  })
  it('sends the version read and only the lines above 0', () => {
    expect(receiveBody(partly(), { l2: 2, l3: 0 })).toEqual({ version: 5, lines: [{ lineId: 'l2', quantity: 2 }] })
  })
  it('the result line: all in, or what stays in transit', () => {
    const allIn = partly({ status: 'RECEIVED', receivedAt: 'x', lines: [line('l1', 'A', { quantity: 10, quantityShipped: 10, quantityReceived: 10 })] })
    expect(receivedWords(allIn, 3)).toEqual({ tone: 'success', title: 'Received 3 units · TR-000128 is Received', line: 'All 10 units are at IT-RICCIONE. Received counts as done.' })
    const part = partly({ lines: [line('l2', 'GALE-GLV-BLK-L', { quantityShipped: 4, quantityReceived: 3, inTransit: 1 }), line('l3', 'MOSS', { quantityShipped: 2, quantityReceived: 2 })] })
    expect(receivedWords(part, 1)).toMatchObject({ tone: 'warning', title: 'Received 1 of 2 · 1 still in transit' })
  })
})

describe('close short (S06c)', () => {
  it('names what has not arrived and where it goes', () => {
    const t = partly()
    expect(openLinesWords(t)).toBe('GALE-GLV-BLK-L 2 · MOSS-VEST-GRN-M 1')
    expect(closeWords(t, 'return').button).toBe('Close short · 3 back to IT-MAIN')
    expect(closeWords(t, 'lost').button).toBe('Close short · 3 lost')
  })
})

describe('suggested moves (S06d): own warehouses only, one draft per route', () => {
  const gap = (id: string, from: { id: string; code: string }, to: { id: string; code: string }, n: number): ApiGap => ({
    productId: id, sku: id.toUpperCase(), name: id, thumbnailUrl: null,
    surplusLocation: { ...from, quantity: 9 }, deficitLocation: { ...to, quantity: 0 }, suggestedTransfer: n,
  })
  const own = new Set([MAIN.id, RIC.id])
  it('drops Amazon FBA and Shopify at either end, and zero suggestions', () => {
    const rows = suggestionsOf([gap('a', MAIN, RIC, 3), gap('b', FBA, RIC, 3), gap('c', MAIN, FBA, 3), gap('d', MAIN, RIC, 0)], own)
    expect(rows.map((r) => r.productId)).toEqual(['a'])
    expect(afterWords(rows[0], 3)).toBe('IT-MAIN 9 → keeps 6 · IT-RICCIONE 0 → gets 3')
  })
  it('groups the ticked rows by route with the units typed', () => {
    const rows = suggestionsOf([gap('a', MAIN, RIC, 3), gap('b', MAIN, RIC, 4), gap('c', RIC, MAIN, 2)], own)
    const routes = routesOf(rows, (s) => (s.productId === 'b' ? 5 : s.units))
    expect(routes).toEqual([
      { from: { id: MAIN.id, code: 'IT-MAIN' }, to: { id: RIC.id, code: 'IT-RICCIONE' }, lines: [{ productId: 'a', quantity: 3 }, { productId: 'b', quantity: 5 }], units: 8 },
      { from: { id: RIC.id, code: 'IT-RICCIONE' }, to: { id: MAIN.id, code: 'IT-MAIN' }, lines: [{ productId: 'c', quantity: 2 }], units: 2 },
    ])
    expect(routesWords(routes.slice(0, 1))).toBe('1 route · IT-MAIN → IT-RICCIONE · 2 lines, 8 units · one draft per route')
    expect(routesOf(rows, () => 0)).toEqual([])
  })
})

describe('who made it: never a raw actor id', () => {
  it('a name, else the kind of actor', async () => {
    const { personWords } = await import('./transferModel')
    expect(personWords('Marco')).toBe('Marco')
    expect(personWords('a.rossi@example.test')).toBe('a.rossi')
    expect(personWords('bulk-transfer')).toBe('Bulk move')
    expect(personWords('bulk-import')).toBe('Import')
    expect(personWords('stock-transfers')).toBe('System')
    expect(personWords('system:amazon-inventory-cron')).toBe('System')
    expect(personWords('claude-mcp')).toBe('Claude')
    expect(personWords('manual-transfer')).toBe('A team member')
    expect(personWords('clx9a8b7c6d5e4f3g2h1i0jk')).toBe('A team member')
    expect(personWords('3f2b9c1e-7d4a-4c1b-9e2f-0a1b2c3d4e5f')).toBe('A team member')
    expect(personWords(null)).toBe('System')
  })
})

describe('Undo of the last receipt', () => {
  const receipt = (over: Partial<LastReceipt> = {}): LastReceipt => ({
    transferId: 't1', number: 'TR-000128', version: 6, at: 'IT-NORDHAUS', can: true, why: null, receivedAt: '2026-12-14T08:12:00Z', receivedBy: 'anna@example.test',
    lines: [
      { movementId: 'm1', units: 2, onHand: 5, onHandAfter: 3, inTransitAfter: 4, why: null, product: { sku: 'GALE-GLV-BLK-L', title: null, variant: null, thumbnailUrl: null } },
      { movementId: 'm2', units: 1, onHand: 1, onHandAfter: 0, inTransitAfter: 2, why: null, product: { sku: 'MOSS-VEST-GRN-M', title: null, variant: null, thumbnailUrl: null } },
    ], ...over,
  })
  it('🔴 is offered while pieces of the transfer stand as received; a move made at once and a closed transfer have none', () => {
    expect(hasReceipt(partly())).toBe(true)
    expect(hasReceipt(partly({ status: 'RECEIVED' }))).toBe(true)
    expect(hasReceipt(partly({ status: 'RECEIVED', readyAt: null }))).toBe(false)
    expect(hasReceipt(partly({ status: 'CLOSED' }))).toBe(false)
    expect(hasReceipt(partly({ status: 'IN_TRANSIT', lines: [line('l2', 'X', { quantityShipped: 4, inTransit: 4 })] }))).toBe(false)
  })
  it('🔴 sends exactly the receipt that was shown, with its version; a line that cannot go back holds the button with its reason', () => {
    expect(undoReceiptBody(receipt())).toEqual({ version: 6, movementIds: ['m1', 'm2'] })
    expect([receiptUnits(receipt()), undoReceiptHeld(receipt())]).toEqual([3, null])
    const stopped = receipt({ can: false, lines: [receipt().lines[0]!, { ...receipt().lines[1]!, why: '1 piece left this shelf after that.' }] })
    expect(undoReceiptHeld(stopped)).toBe('1 piece left this shelf after that.')
    expect(undoReceiptHeld(receipt({ can: false, why: 'This transfer is closed.', lines: [] }))).toBe('This transfer is closed.')
    expect(undoneWords(receipt())).toBe('3 units of TR-000128 left IT-NORDHAUS again: in transit until they are received.')
    expect(resultOf(409, { code: 'USED_SINCE', error: 'Not taken back. 1 piece left this shelf after that.' }, { verb: 'undo-receipt', transfer: partly() }))
      .toMatchObject({ kind: 'conflict', title: 'Not taken back. 1 piece left this shelf after that. Nothing was saved.' })
  })
})
