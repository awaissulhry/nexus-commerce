/**
 * Stock › Transfers, "Undo" of the last receipt (transfer-receipt-undo.service.ts), through the real routes and real SQL: the pieces are
 * in transit again, once, and only while every one of them is still there. Business profiles are ON; business B never sees A's transfer.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const [A, B] = ['ws_receipt_a', 'ws_receipt_b']
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const sql = async (text: string, params: unknown[] = []) => (await database.db.query(text, params)).rows as any[]

describe('Undo of the last receipt of a transfer', () => {
  let app: FastifyInstance
  const loc = { main: '', outlet: '' }
  const call = async (method: 'GET' | 'POST', url: string, payload?: unknown, business = A) => {
    const r = await app.inject({ method, url: `/api/stock/${url}`, headers: { 'x-business': business }, ...(payload === undefined ? {} : { payload: payload as never }) })
    return { status: r.statusCode, body: r.json() as any }
  }
  const ok = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await call(method, url, payload)
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBeLessThan(300)
    return r.body
  }
  const inA = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)

  const product = async (onHand: number) => {
    const id = randomUUID()
    await sql(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,'Test jacket',10,$4,now())`, [id, A, `T-UNDO-${id.slice(0, 6)}`, onHand])
    await sql(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), A, loc.main, id, onHand])
    return id
  }
  const shipped = async (lines: Array<{ productId: string; quantity: number }>) => {
    const { transfer } = await ok('POST', 'transfer-orders', { sourceLocationId: loc.main, destinationLocationId: loc.outlet, lines })
    await ok('POST', `transfer-orders/${transfer.id}/ready`, {})
    return (await ok('POST', `transfer-orders/${transfer.id}/ship`, {})).transfer
  }
  const receive = async (t: any, quantities: number[]) => (await ok('POST', `transfer-orders/${t.id}/receive`, { lines: t.lines.map((l: any, i: number) => ({ lineId: l.id, quantity: quantities[i] })).filter((l: any) => l.quantity > 0) })).transfer
  const look = async (id: string) => (await ok('GET', `transfer-orders/${id}/last-receipt`)).receipt
  const undo = async (id: string, receipt: any) => call('POST', `transfer-orders/${id}/undo-receipt`, { version: receipt.version, movementIds: receipt.lines.map((l: any) => l.movementId) })
  const at = async (productId: string, locationId = loc.outlet) => (await sql(`SELECT quantity, available FROM "StockLevel" WHERE "productId"=$1 AND "locationId"=$2`, [productId, locationId]))[0]
  const step = (productId: string, change: number, reason: string) => inA(async () => (await import('../stock-movement.service.js')).applyStockMovement({ productId, locationId: loc.outlet, change, reason: reason as never, actor: 'TEST' }))

  beforeAll(async () => {
    database = await formulaDatabase()
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    for (const id of [A, B]) await sql(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','receipt',$1,now())`, [id])
    for (const [key, code] of [['main', 'IT-MAIN'], ['outlet', 'IT-OUTLET']] as const) {
      loc[key] = randomUUID()
      await sql(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$2,'WAREHOUSE',$3,$3,now())`, [loc[key], A, code])
    }
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { withWorkspace({ workspaceId: String(request.headers['x-business']), actorUserId: null, membershipId: null, roleKeys: [] }, done) })
    await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await app?.close()
    await database?.close()
  })

  it('🔴 the last press goes back whole, one mirrored movement for each first one; a second press finds nothing', async () => {
    const [jacket, gloves] = [await product(10), await product(10)]
    const t = await shipped([{ productId: jacket, quantity: 5 }, { productId: gloves, quantity: 4 }])
    await receive(t, [2, 0])
    await receive(t, [3, 4])
    const receipt = await look(t.id)
    expect(receipt).toMatchObject({ can: true, at: 'IT-OUTLET', number: t.number })
    // The second press only: 3 jackets and 4 gloves, not the 2 jackets of the first one.
    expect(receipt.lines.map((l: any) => [l.units, l.onHand, l.onHandAfter, l.inTransitAfter]).sort()).toEqual([[3, 5, 2, 3], [4, 4, 0, 4]])

    const done = await undo(t.id, receipt)
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.transfer).toMatchObject({ status: 'PARTLY_RECEIVED', receivedAt: null, inTransit: 7 })
    expect([await at(jacket), await at(gloves)]).toEqual([{ quantity: 2, available: 2 }, { quantity: 0, available: 0 }])
    const again = await undo(t.id, receipt)
    expect([again.status, again.body.code]).toEqual([409, 'STALE_VERSION'])
    const twice = await call('POST', `transfer-orders/${t.id}/undo-receipt`, { movementIds: receipt.lines.map((l: any) => l.movementId) })
    expect([twice.status, twice.body.code]).toEqual([409, 'RECEIPT_CHANGED'])
    expect(await at(jacket)).toEqual({ quantity: 2, available: 2 })

    // Both stay in the ledger, on the same transfer; the audit row names the first one, as Change history reads it.
    const moves = await sql(`SELECT id, change, reason, "cogsCents" FROM "StockMovement" WHERE "referenceId"=$1 AND "productId"=$2 AND "locationId"=$3 ORDER BY "createdAt"`, [t.id, jacket, loc.outlet])
    expect(moves.map((m) => [m.change, m.reason, m.cogsCents])).toEqual([[2, 'TRANSFER_IN', null], [3, 'TRANSFER_IN', null], [-3, 'TRANSFER_OUT', null]])
    expect((await sql(`SELECT metadata FROM "AuditLog" WHERE "entityType"='Undo' AND "entityId"=$1`, [`stock:${moves[1].id}`]))[0].metadata.movementId).toBe(moves[2].id)

    // The receipt before it is the last one now.
    const first = await look(t.id)
    expect(first.lines.map((l: any) => l.units)).toEqual([2])
    expect((await undo(t.id, first)).body.transfer.status).toBe('IN_TRANSIT')
    expect(await look(t.id)).toMatchObject({ can: false, lines: [] })
    // And the pieces can be received again.
    expect((await receive(t, [5, 4])).status).toBe('RECEIVED')
    expect(await at(jacket)).toEqual({ quantity: 5, available: 5 })
  })

  it('🔴 refused with its reason when a piece left, the shelf was counted, or pieces are reserved; a later receipt is no reason', async () => {
    const sold = await product(10), counted = await product(10), held = await product(10), more = await product(10)
    const t = await shipped([{ productId: sold, quantity: 3 }])
    await receive(t, [3])
    await step(sold, -1, 'ORDER_PLACED')
    const receipt = await look(t.id)
    expect(receipt).toMatchObject({ can: false })
    expect(receipt.lines[0].why).toBe('1 piece left this shelf after that.')
    const no = await undo(t.id, receipt)
    expect([no.status, no.body.code, no.body.error]).toEqual([409, 'USED_SINCE', 'Not taken back. 1 piece left this shelf after that.'])
    expect(await at(sold)).toEqual({ quantity: 2, available: 2 })

    const c = await shipped([{ productId: counted, quantity: 3 }])
    await receive(c, [3])
    await step(counted, 1, 'INVENTORY_COUNT')
    expect((await look(c.id)).lines[0].why).toMatch(/counted/)

    const h = await shipped([{ productId: held, quantity: 3 }])
    await receive(h, [3])
    await sql(`UPDATE "StockLevel" SET reserved=2, available=1 WHERE "productId"=$1 AND "locationId"=$2`, [held, loc.outlet])
    expect((await look(h.id)).lines[0].why).toBe('Only 1 piece is free here now. The others are reserved.')

    const m = await shipped([{ productId: more, quantity: 3 }])
    await receive(m, [3])
    const other = await shipped([{ productId: more, quantity: 2 }])
    await receive(other, [2])
    expect((await look(m.id)).can).toBe(true)
    // A later receipt that was taken back took its own pieces.
    expect((await undo(other.id, await look(other.id))).status).toBe(200)
    expect((await look(m.id)).can).toBe(true)
    expect((await undo(m.id, await look(m.id))).status).toBe(200)
    expect(await at(more)).toEqual({ quantity: 0, available: 0 })
  })

  it('a closed transfer and a move that was made at once have no Undo; another business finds no transfer', async () => {
    const p = await product(10)
    const t = await shipped([{ productId: p, quantity: 5 }])
    await receive(t, [2])
    const receipt = await look(t.id)
    expect((await call('GET', `transfer-orders/${t.id}/last-receipt`, undefined, B)).status).toBe(404)
    expect((await call('POST', `transfer-orders/${t.id}/undo-receipt`, { version: receipt.version, movementIds: receipt.lines.map((l: any) => l.movementId) }, B)).status).toBe(404)
    await ok('POST', `transfer-orders/${t.id}/close`, { mode: 'return' })
    expect((await look(t.id)).why).toMatch(/closed/)
    expect((await undo(t.id, receipt)).body.code).toBe('WRONG_STATUS')
    await inA(async () => (await import('../stock-level.service.js')).transferStock({ productId: p, fromLocationId: loc.main, toLocationId: loc.outlet, quantity: 1, actor: 'TEST' }))
    const [instant] = await sql(`SELECT id FROM "StockTransfer" WHERE "readyAt" IS NULL AND status='RECEIVED'`)
    expect((await look(instant.id)).why).toMatch(/at once/)
    expect(await at(p)).toEqual({ quantity: 3, available: 3 })
  })
})
