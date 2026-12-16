/** ISR v2 K (tables) — the other lines of a movement's document, on real SQL (PGlite). */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const list = async (query: Record<string, unknown>) => {
  const { listStockMovementsPage } = await import('./stock-movement-query.service.js')
  return inside(() => listStockMovementsPage(query))
}
const ids: Record<string, string> = {}
const notes = (page: { movements: any[] }) => page.movements.map((m) => m.notes).sort()

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    const at = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'D-MAIN', name: 'Main' } })).id
    for (const sku of ['D-A', 'D-B']) ids[sku] = (await db.product.create({ data: { sku, name: `Name ${sku}`, basePrice: '10.00' } })).id
    const order = (await db.order.create({ data: { channel: 'AMAZON', channelOrderId: 'D-ORDER', status: 'PENDING', totalPrice: '10.00', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {} } })).id
    ids.order = order
    let n = 0
    const move = (sku: string, note: string, more: Record<string, unknown>) => db.stockMovement.create({
      data: { productId: ids[sku], locationId: at, change: 1, balanceAfter: 1, reason: 'MANUAL_ADJUSTMENT', notes: note, createdAt: new Date(Date.UTC(2026, 11, 1, 10, n++)), ...more },
    })
    await move('D-A', 't1-a-out', { reason: 'TRANSFER_OUT', referenceType: 'StockTransfer', referenceId: 't1' })
    await move('D-B', 't1-b-out', { reason: 'TRANSFER_OUT', referenceType: 'StockTransfer', referenceId: 't1' })
    await move('D-A', 't1-a-in', { reason: 'TRANSFER_IN', referenceType: 'StockTransfer', referenceId: 't1' })
    await move('D-A', 't2-a-out', { reason: 'TRANSFER_OUT', referenceType: 'StockTransfer', referenceId: 't2' })
    await move('D-A', 'by-hand', {})
    await move('D-A', 'fba-read', { referenceType: 'AmazonFBASync', referenceId: 'D-A' })
    await move('D-B', 'fba-read-2', { referenceType: 'AmazonFBASync', referenceId: 'D-A' })
    await move('D-A', 'order-a', { reason: 'ORDER_PLACED', referenceType: 'ORDER', referenceId: order, orderId: order })
    await move('D-B', 'order-b', { reason: 'ORDER_PLACED', referenceType: 'StockReservation', referenceId: 'hold-1', orderId: order })
    await move('D-B', 'return-b', { reason: 'RETURN_RESTOCKED', referenceType: 'Return', referenceId: 'r1', orderId: order })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('a movement and its document', () => {
  it('says how many other lines the document has; a movement by hand or an FBA read stands alone', async () => {
    const page = await list({})
    const documents = Object.fromEntries(page.movements.map((m: any) => [m.notes, m.document]))
    expect(documents).toEqual({
      't1-a-out': { key: 'StockTransfer:t1', others: 2 }, 't1-b-out': { key: 'StockTransfer:t1', others: 2 }, 't1-a-in': { key: 'StockTransfer:t1', others: 2 },
      't2-a-out': { key: 'StockTransfer:t2', others: 0 },
      'by-hand': null, 'fba-read': null, 'fba-read-2': null,
      'order-a': { key: `Order:${ids.order}`, others: 1 }, 'order-b': { key: `Order:${ids.order}`, others: 1 },
      'return-b': { key: 'Return:r1', others: 0 },
    })
  })

  it('the count does not change with a filter', async () => {
    const page = await list({ productId: ids['D-B'], reason: 'TRANSFER_OUT' })
    expect(page.movements.map((m: any) => m.document)).toEqual([{ key: 'StockTransfer:t1', others: 2 }])
  })

  it('document= reads exactly the lines the count names', async () => {
    const transfer = await list({ document: 'StockTransfer:t1' })
    expect(notes(transfer)).toEqual(['t1-a-in', 't1-a-out', 't1-b-out'])
    expect(transfer.total).toBe(3)
    expect(notes(await list({ document: `Order:${ids.order}` }))).toEqual(['order-a', 'order-b'])
    expect(notes(await list({ document: 'Return:r1' }))).toEqual(['return-b'])
    expect(notes(await list({ document: 'StockTransfer:t1', productId: ids['D-B'] }))).toEqual(['t1-b-out'])
  })

  it('refuses a key that names no document', async () => {
    for (const document of ['nope', 'AmazonFBASync:D-A', 'StockTransfer:', ':t1']) await expect(list({ document })).rejects.toThrow('document is not valid')
  })
})
