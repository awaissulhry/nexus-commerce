/**
 * ISR v2 — two Claude tools racing the page, on a REAL multi-connection PostgreSQL, through the one door (call-tool.ts).
 *
 *   update-shipment  a label is bought while a carrier change or a cancel waits for its yes: the change is refused, the
 *                    shipment keeps the carrier the label is bought with. One rule with the page (shipment.service.ts).
 *   transfer-stock   an order reserves units while a move waits for its yes: a reserved unit never moves.
 *
 *   POST /api/stock/transfer  the product window's Move dialog: the same rule as the tool, the server's words in the answer.
 *
 * Each race runs twice: the other side commits BEFORE the approved run starts, and while the run is between its own check
 * and its write. The second is forced, not hoped for: the other side keeps its row lock until PostgreSQL shows the tool
 * waiting for it. Only the condition inside the write can refuse then.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs supplies one); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
    }),
  }
})
vi.mock('../../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, readinessQueue: queue,
    redis: { connection: null },
  }
})

import type { UserPrincipal } from '../call-tool.js'
import type { ToolChange } from '../tool-types.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const principal: UserPrincipal = {
  kind: 'user', userId: 'u-races', label: 'tool races', via: 'claude', workspace: business,
  permissions: { isOwner: false, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) },
}
type Out = { ok: boolean; error?: string; preview?: any; data?: any; change?: ToolChange }

describe.skipIf(!serverUrl)(`update-shipment and transfer-stock race the page (needs ${CONCURRENT_PG_ENV})`, () => {
  let door: typeof import('../call-tool.js')
  let attempts: typeof import('../../fulfillment/label-attempt.js')
  const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
  const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const preview = async (tool: string, args: Record<string, unknown>) => (await door.callTool(principal, tool, args)).raw as Out
  const run = async (tool: string, args: Record<string, unknown>, approvedPreview: unknown) => (await door.executeTool(principal, tool, args, { approvedPreview })).raw as Out
  const approved = async (tool: string, args: Record<string, unknown>) => {
    const asked = await preview(tool, args)
    expect(asked.error, 'the preview is clean').toBeUndefined()
    return asked.preview
  }
  const undoOf = async (tool: string, change: ToolChange) => (await import('../tool-registry.js')).getTool(tool)!.undo!.request(change) as { tool: string; args: Record<string, unknown> }

  /**
   * The other side writes (`statements`) and keeps its locks; `work` starts; only when PostgreSQL shows a backend waiting
   * for a lock does the other side commit. So `work` has read the old state and writes onto the new one.
   */
  const commitsUnder = async (statements: Array<[sql: string, params: unknown[]]>, work: () => Promise<Out>): Promise<Out> => {
    const other = await database.pool.connect()
    try {
      await other.query('BEGIN')
      for (const [sql, params] of statements) await other.query(sql, params)
      const [{ pid }] = (await other.query('SELECT pg_backend_pid() AS pid')).rows
      const answer = work()
      let waiting = false
      for (let i = 0; i < 200 && !waiting; i++) {
        waiting = (await q(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))`, [pid])).length > 0
        if (!waiting) await new Promise((r) => setTimeout(r, 25))
      }
      await other.query('COMMIT')
      const out = await answer
      expect(waiting, 'the tool was held between its check and its write').toBe(true)
      return out
    } catch (error) {
      await other.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      other.release()
    }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_quantity_nonneg" CHECK ("quantity" >= 0)`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_reserved_nonneg" CHECK ("reserved" >= 0)`)
    await q(`CREATE UNIQUE INDEX "StockLevel_loc_prod_novar_unique" ON "StockLevel" ("workspaceId", "locationId", "productId") WHERE "variationId" IS NULL`)
    for (const code of ['IT-MAIN', 'IT-RICCIONE']) {
      await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE',$1,$1,now())`, [code, WS])
    }
    door = await import('../call-tool.js')
    attempts = await import('../../fulfillment/label-attempt.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  describe('update-shipment while a label is bought', () => {
    const SERVICE = { carrierCode: 'SENDCLOUD', serviceCode: 'old-service', serviceName: 'Old service' }
    let id = ''
    const rowOf = async (shipmentId = id) => (await q(
      `SELECT status::text AS status, "carrierCode"::text AS "carrierCode", "serviceCode", "serviceName", "labelAttemptId", version FROM "Shipment" WHERE id = $1`, [shipmentId]))[0]!
    const change = { action: 'service', carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: 'new-service', serviceName: 'New service' }
    const asks = (step: Record<string, unknown> = change) => ({ shipments: [{ shipmentId: id, ...step }] })
    const opensAttempt = (shipmentId = id): [string, unknown[]] => [
      `UPDATE "Shipment" SET "labelAttemptId" = $2, "labelAttemptAt" = now() WHERE id = $1`, [shipmentId, randomUUID()]]
    const getsLabel = (): [string, unknown[]] => [
      `UPDATE "Shipment" SET "labelUrl" = 'https://label.example.test/' || id || '.pdf', "sendcloudParcelId" = id WHERE id = $1`, [id]]

    const aShipment = () => inside(async () => {
      const key = randomUUID().slice(0, 8)
      const order = await database.client.order.create({
        data: {
          channel: 'EBAY', channelOrderId: `TEST-RACE-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00',
          customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, purchaseDate: new Date('2026-04-01T10:00:00Z'),
          items: { create: [{ sku: `TEST-SKU-RACE-${key}`, quantity: 1, price: '20.00' }] },
        } as never,
      })
      return (await database.client.shipment.create({ data: { orderId: order.id, status: 'PACKED', weightGrams: 900, ...SERVICE } as never })).id as string
    })
    beforeEach(async () => { id = await aShipment() })

    /** The shipment is exactly what the label is bought for. */
    const untouched = async () => {
      const row = await rowOf()
      expect(row).toMatchObject({ status: 'PACKED', ...SERVICE, version: 1 })
      return row
    }
    const BUYING = /label is being bought/i
    const WHAT_TO_DO = /wait.*void/i

    it('CONTROL — nobody buys a label: the carrier and service change once, and the undo puts them back', async () => {
      const before = (await rowOf()).version
      const done = await run('update-shipment', asks(), await approved('update-shipment', asks()))
      expect(done).toMatchObject({ ok: true, data: { updated: 1 } })
      expect(await rowOf()).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: 'new-service', version: before + 1 })
      const undo = await undoOf('update-shipment', done.change!)
      expect((await run(undo.tool, undo.args, await approved(undo.tool, undo.args))).ok).toBe(true)
      expect(await rowOf()).toMatchObject(SERVICE)
    })

    for (const [name, step] of [['a carrier change', change], ['a cancel', { action: 'cancel' }]] as const) {
      it(`${name}: the purchase starts between the preview and the yes → refused in plain words, the shipment as it was`, async () => {
        const yes = await approved('update-shipment', asks(step))
        const claim = await inside(() => attempts.claimLabelAttempt(id, 'SENDCLOUD'))
        expect(claim.ok).toBe(true)
        const done = await run('update-shipment', asks(step), yes)
        expect(done.ok).toBe(false)
        expect(done.error).toMatch(BUYING)
        expect(done.error).toMatch(WHAT_TO_DO)
        expect(done.change).toBeUndefined()
        expect((await untouched()).labelAttemptId).toBe(claim.attemptId)
      })

      it(`${name}: the purchase starts between the run's own check and its write → refused, the shipment as it was`, async () => {
        const yes = await approved('update-shipment', asks(step))
        const done = await commitsUnder([opensAttempt()], () => run('update-shipment', asks(step), yes))
        expect(done.ok).toBe(false)
        expect(done.error).toMatch(BUYING)
        expect(done.error).toMatch(WHAT_TO_DO)
        expect((await untouched()).labelAttemptId).not.toBeNull()
      })

      it(`${name}: the label itself lands under the write → refused with "void", the shipment as it was`, async () => {
        const yes = await approved('update-shipment', asks(step))
        const done = await commitsUnder([getsLabel()], () => run('update-shipment', asks(step), yes))
        expect(done.ok).toBe(false)
        expect(done.error).toMatch(/has a label.*void/i)
        await untouched()
      })

      it(`${name}: asked while a label is being bought → no request is made`, async () => {
        await inside(() => attempts.claimLabelAttempt(id, 'SENDCLOUD'))
        const asked = await preview('update-shipment', asks(step))
        expect(asked.ok).toBe(false)
        expect(asked.error).toMatch(BUYING)
        expect(asked.error).toMatch(WHAT_TO_DO)
      })
    }

    it('the undo of a carrier change is refused too while a label is bought with the new carrier', async () => {
      const done = await run('update-shipment', asks(), await approved('update-shipment', asks()))
      const undo = await undoOf('update-shipment', done.change!)
      const yes = await approved(undo.tool, undo.args)
      const undone = await commitsUnder([opensAttempt()], () => run(undo.tool, undo.args, yes))
      expect(undone.ok).toBe(false)
      expect(undone.error).toMatch(BUYING)
      expect(await rowOf()).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: 'new-service' })
    })

    it('two shipments, one under purchase: the other changes, the answer names the refused one, the undo holds only what ran', async () => {
      const free = await aShipment()
      const args = { shipments: [{ shipmentId: free, ...change }, { shipmentId: id, ...change }] }
      const yes = await approved('update-shipment', args)
      const done = await commitsUnder([opensAttempt()], () => run('update-shipment', args, yes))
      expect(done.ok).toBe(true)
      expect(done.data.updated).toBe(1)
      expect(done.data.failed).toEqual([{ id, error: expect.stringMatching(BUYING) }])
      expect((await undoOf('update-shipment', done.change!)).args).toEqual({ shipments: [{ shipmentId: free, action: 'service', ...SERVICE }] })
      await untouched()
      expect(await rowOf(free)).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING' })
    })

    it('the page has the same rule: its own service change is refused under the same race, with the same code', async () => {
      const { setShipmentService } = await import('../../fulfillment/shipment.service.js')
      const answer = await commitsUnder([opensAttempt()], () => inside(() => setShipmentService(id, { carrierCode: 'MANUAL' }, { warn: () => {}, error: () => {} } as never)) as never) as any
      expect(answer).toMatchObject({ status: 409, body: { code: 'LABEL_IN_PROGRESS' } })
      await untouched()
    })
  })

  describe('transfer-stock while an order reserves', () => {
    let productId = ''
    let sku = ''
    const aProduct = async (onHand: number) => {
      const pid = randomUUID()
      const name = `TEST-SKU-TR-${pid.slice(0, 8)}`
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [pid, WS, name, onHand])
      await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,'IT-MAIN',$3,$4,0,$4,now())`, [randomUUID(), WS, pid, onHand])
      return { productId: pid, sku: name }
    }
    beforeEach(async () => { ({ productId, sku } = await aProduct(5)) })

    const move = (quantity: number, from = 'IT-MAIN', to = 'IT-RICCIONE', pid = productId) => ({ productId: pid, fromLocation: from, toLocation: to, quantity })
    /** What an order's hold writes, under the same lock as every stock writer (stock-lock.ts). */
    const reserves = (units: number, at = 'IT-MAIN'): Array<[string, unknown[]]> => [
      [`SELECT id FROM "Product" WHERE id = $1 FOR NO KEY UPDATE`, [productId]],
      [`UPDATE "StockLevel" SET reserved = reserved + $2, available = available - $2 WHERE "productId" = $1 AND "locationId" = $3`, [productId, units, at]],
    ]
    const levels = async (pid = productId) => Object.fromEntries((await q(
      `SELECT "locationId" AS at, quantity, reserved, available FROM "StockLevel" WHERE "productId" = $1`, [pid])).map((r) => [r.at, [r.quantity, r.reserved, r.available]]))
    const traces = async () => ({
      movements: (await q(`SELECT 1 FROM "StockMovement" WHERE "productId" = $1`, [productId])).length,
      transfers: (await q(`SELECT 1 FROM "StockTransferLine" WHERE "productId" = $1`, [productId])).length,
    })

    it('CONTROL — nobody reserves: all 5 move, and the undo brings them back', async () => {
      const done = await run('transfer-stock', { items: [move(5)] }, await approved('transfer-stock', { items: [move(5)] }))
      expect(done).toMatchObject({ ok: true, data: { moved: 1, units: 5 } })
      expect(await levels()).toEqual({ 'IT-MAIN': [0, 0, 0], 'IT-RICCIONE': [5, 0, 5] })
      const undo = await undoOf('transfer-stock', done.change!)
      expect((await run(undo.tool, undo.args, await approved(undo.tool, undo.args))).ok).toBe(true)
      expect(await levels()).toEqual({ 'IT-MAIN': [5, 0, 5], 'IT-RICCIONE': [0, 0, 0] })
    })

    it('the order reserves between the preview and the yes → nothing moves; the answer names the SKU and the free units', async () => {
      const yes = await approved('transfer-stock', { items: [move(5)] })
      const { placeHold } = await import('../../stock/stock-hold.service.js')
      await inside(() => placeHold({ productId, locationId: 'IT-MAIN', quantity: 2, reason: 'MANUAL_HOLD', actor: 'test' }))
      const before = await traces()
      const done = await run('transfer-stock', { items: [move(5)] }, yes)
      expect(done.ok).toBe(false)
      expect(done.error).toContain(sku)
      expect(done.error).toMatch(/only 3 /i)
      expect(await levels()).toEqual({ 'IT-MAIN': [5, 2, 3] })
      expect(await traces()).toEqual(before)
    })

    it('the order reserves between the run\'s own check and its write → nothing moves; the answer names the SKU and the free units', async () => {
      const yes = await approved('transfer-stock', { items: [move(5)] })
      const done = await commitsUnder(reserves(2), () => run('transfer-stock', { items: [move(5)] }, yes))
      expect(done.ok).toBe(false)
      expect(done.change).toBeUndefined()
      expect(done.error).toContain(sku)
      expect(done.error).toMatch(/only 3 free/i)
      expect(await levels()).toEqual({ 'IT-MAIN': [5, 2, 3] })
      expect(await traces()).toEqual({ movements: 0, transfers: 0 })
    })

    it('units are reserved but enough stay free → the free ones move, the reserved ones stay', async () => {
      const yes = await approved('transfer-stock', { items: [move(3)] })
      const done = await commitsUnder(reserves(2), () => run('transfer-stock', { items: [move(3)] }, yes))
      expect(done).toMatchObject({ ok: true, data: { moved: 1, units: 3 } })
      expect(await levels()).toEqual({ 'IT-MAIN': [2, 2, 0], 'IT-RICCIONE': [3, 0, 3] })
    })

    it('the undo is the same move back: units reserved at the other warehouse meanwhile stay there', async () => {
      const done = await run('transfer-stock', { items: [move(5)] }, await approved('transfer-stock', { items: [move(5)] }))
      const undo = await undoOf('transfer-stock', done.change!)
      const yes = await approved(undo.tool, undo.args)
      const undone = await commitsUnder(reserves(1, 'IT-RICCIONE'), () => run(undo.tool, undo.args, yes))
      expect(undone.ok).toBe(false)
      expect(undone.error).toContain(sku)
      expect(undone.error).toMatch(/only 4 free/i)
      expect(await levels()).toEqual({ 'IT-MAIN': [0, 0, 0], 'IT-RICCIONE': [5, 1, 4] })
    })

    it('two products, one reserved under the write: the other moves, the answer names the refused SKU, the undo holds only what moved', async () => {
      const other = await aProduct(4)
      const args = { items: [move(4, 'IT-MAIN', 'IT-RICCIONE', other.productId), move(5)] }
      const yes = await approved('transfer-stock', args)
      const done = await commitsUnder(reserves(1), () => run('transfer-stock', args, yes))
      expect(done).toMatchObject({ ok: true, data: { moved: 1, units: 4 } })
      expect(done.data.failed).toEqual([expect.stringMatching(new RegExp(`${sku}.*only 4 free`, 'i'))])
      expect((await undoOf('transfer-stock', done.change!)).args.items).toEqual([move(4, 'IT-RICCIONE', 'IT-MAIN', other.productId)])
      expect(await levels()).toEqual({ 'IT-MAIN': [5, 1, 4] })
    })

    it('two bin moves at once: the second waits for the first, so no unit is lost and no bin goes below 0', async () => {
      const [a, b] = [randomUUID(), randomUUID()]
      for (const [id, code] of [[a, `A-${a.slice(0, 6)}`], [b, `B-${b.slice(0, 6)}`]]) await q(`INSERT INTO "StockBin" (id, "workspaceId", "locationId", code, "updatedAt") VALUES ($1,$2,'IT-MAIN',$3,now())`, [id, WS, code])
      const [{ id: level }] = await q(`SELECT id FROM "StockLevel" WHERE "productId" = $1`, [productId])
      for (const [bin, units] of [[a, 5], [b, 0]]) await q(`INSERT INTO "StockBinQuantity" (id, "workspaceId", "stockLevelId", "binId", quantity) VALUES ($1,$2,$3,$4,$5)`, [randomUUID(), WS, level, bin, units])
      const person: Array<[string, unknown[]]> = [
        [`SELECT id FROM "Product" WHERE id = $1 FOR NO KEY UPDATE`, [productId]],
        [`UPDATE "StockBinQuantity" SET quantity = quantity - 2 WHERE "binId" = $1`, [a]],
        [`UPDATE "StockBinQuantity" SET quantity = quantity + 2 WHERE "binId" = $1`, [b]],
      ]
      const bins = async () => (await q(`SELECT quantity FROM "StockBinQuantity" WHERE "binId" = ANY($1::text[]) ORDER BY "binId" = $2 DESC`, [[a, b], a])).map((r) => r.quantity)
      const bin = (quantity: number) => ({ action: 'bins', items: [{ productId, fromLocation: 'IT-MAIN', fromBin: `A-${a.slice(0, 6)}`, toBin: `B-${b.slice(0, 6)}`, quantity }] })
      const yes = await approved('transfer-stock', bin(2))
      expect(await commitsUnder(person, () => run('transfer-stock', bin(2), yes))).toMatchObject({ ok: true, data: { units: 2 } })
      expect(await bins()).toEqual([1, 4])
      const late = await approved('transfer-stock', bin(1))
      expect(await commitsUnder(person.slice(0, 1).concat([[`UPDATE "StockBinQuantity" SET quantity = 0 WHERE "binId" = $1`, [a]]]), () => run('transfer-stock', bin(1), late))).toMatchObject({ ok: false, error: expect.stringContaining('holds 0 units') })
      expect(await bins()).toEqual([0, 4])
    })

    describe('the page: POST /api/stock/transfer (the Move dialog)', () => {
      let app: FastifyInstance
      beforeAll(async () => {
        app = Fastify()
        app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
        await app.register((await import('../../../routes/stock.routes.js')).default, { prefix: '/api' })
        await app.ready()
      }, 120_000)
      afterAll(async () => { await app?.close() })
      const press = async (quantity: number, from = 'IT-MAIN', to = 'IT-RICCIONE') => {
        const r = await app.inject({ method: 'POST', url: '/api/stock/transfer', payload: { productId, fromLocationId: from, toLocationId: to, quantity } })
        return { status: r.statusCode, ...JSON.parse(r.body) } as any
      }

      it('CONTROL — nobody reserves: all 5 move', async () => {
        expect(await press(5)).toMatchObject({ status: 200, ok: true })
        expect(await levels()).toEqual({ 'IT-MAIN': [0, 0, 0], 'IT-RICCIONE': [5, 0, 5] })
      })

      it('the order reserved after the dialog opened → nothing moves; the answer says how many are free', async () => {
        for (const [sql, params] of reserves(2)) await q(sql, params)
        const answer = await press(5)
        expect(answer.status).toBe(400)
        expect(answer.error).toMatch(/^Only 3 free at the source now .*5 asked\. Nothing moved/)
        expect(await levels()).toEqual({ 'IT-MAIN': [5, 2, 3] })
        expect(await traces()).toEqual({ movements: 0, transfers: 0 })
      })

      it('the order reserves under the press → nothing moves; the free ones still move on the next press', async () => {
        const answer = await commitsUnder(reserves(2), () => press(5)) as any
        expect(answer.status).toBe(400)
        expect(answer.error).toMatch(/^Only 3 free at the source now/)
        expect(await levels()).toEqual({ 'IT-MAIN': [5, 2, 3] })
        expect(await traces()).toEqual({ movements: 0, transfers: 0 })
        expect(await press(3)).toMatchObject({ status: 200, ok: true })
        expect(await levels()).toEqual({ 'IT-MAIN': [2, 2, 0], 'IT-RICCIONE': [3, 0, 3] })
      })

      it('moving them back is the same press: units reserved at the other warehouse stay there', async () => {
        expect((await press(5)).status).toBe(200)
        const answer = await commitsUnder(reserves(1, 'IT-RICCIONE'), () => press(5, 'IT-RICCIONE', 'IT-MAIN')) as any
        expect(answer.status).toBe(400)
        expect(answer.error).toMatch(/^Only 4 free at the source now/)
        expect(await levels()).toEqual({ 'IT-MAIN': [0, 0, 0], 'IT-RICCIONE': [5, 1, 4] })
      })
    })
  })
})
