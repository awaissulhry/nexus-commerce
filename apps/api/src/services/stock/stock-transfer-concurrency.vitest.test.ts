/**
 * Stock W2-3 — transfer orders racing themselves on a REAL multi-connection PostgreSQL.
 *
 * Every state change of a transfer starts with a compare-and-swap on its `version` (the row lock it takes serialises two
 * changes of one transfer; the loser is refused before it writes anything). Measured here:
 *   - two Ship presses at once, and five: the units leave the source once (one TRANSFER_OUT per line), one press wins;
 *   - a receive racing a close: whichever order they land in, every unit is counted once (source + destination + in
 *     transit = the start), the line never receives or loses more than was shipped, and the levels match the ledger;
 *   - a cancel racing a ship: one wins; no hold is left behind and no unit is lost;
 *   - two Undo presses on one receipt take it back once, and an Undo racing a sale of the same pieces never goes under 0.
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL (NEXUS_TEST_CONCURRENT_PG_URL; scripts/run-real-postgres-tests.mjs supplies
 * one). PGlite serialises every transaction, so no race could happen there. Without a server the suite SKIPS with that
 * reason; it never pretends to have measured anything.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
// Post-commit BullMQ adds must not reach a real Redis (a local .env may name the shared one).
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return {
    addJobSafely: vi.fn(async () => undefined),
    outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue,
    redis: { connection: null },
  }
})
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) =>
  withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`Stock W2-3 — transfer orders racing (needs ${CONCURRENT_PG_ENV})`, () => {
  let service: typeof import('./stock-transfer.service.js')
  const loc = { a: '', b: '' }

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await database.pool.query(sql, params)).rows as T[]

  const seedProduct = async (atA: number) => {
    const productId = randomUUID()
    const sku = `TEST-SKU-W23-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [productId, WS, sku, atA])
    await q(
      `INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt")
       VALUES ($1,$2,$3,$4,$5,0,$5,now())`,
      [randomUUID(), WS, loc.a, productId, atA],
    )
    return productId
  }

  /** ONE statement, so one snapshot: on hand at both warehouses, reserved at the source, the line's counts, the ledger. */
  const snapshot = async (productId: string, transferId: string) => {
    const [row] = await q<{ a: number; reservedA: number; b: number; shipped: number; received: number; lost: number; status: string; ledgerA: number; ledgerB: number; outs: number; openHolds: number }>(
      `SELECT COALESCE((SELECT quantity FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2), 0)::int AS a,
              COALESCE((SELECT reserved FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2), 0)::int AS "reservedA",
              COALESCE((SELECT quantity FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $3), 0)::int AS b,
              (SELECT "quantityShipped" FROM "StockTransferLine" WHERE "transferId" = $4 AND "productId" = $1)::int AS shipped,
              (SELECT "quantityReceived" FROM "StockTransferLine" WHERE "transferId" = $4 AND "productId" = $1)::int AS received,
              (SELECT "quantityLost" FROM "StockTransferLine" WHERE "transferId" = $4 AND "productId" = $1)::int AS lost,
              (SELECT status::text FROM "StockTransfer" WHERE id = $4) AS status,
              (SELECT COALESCE(SUM(change), 0) FROM "StockMovement" WHERE "productId" = $1 AND "locationId" = $2)::int AS "ledgerA",
              (SELECT COALESCE(SUM(change), 0) FROM "StockMovement" WHERE "productId" = $1 AND "locationId" = $3)::int AS "ledgerB",
              (SELECT count(*) FROM "StockMovement" WHERE "productId" = $1 AND reason = 'TRANSFER_OUT')::int AS outs,
              (SELECT count(*) FROM "StockReservation" r JOIN "StockLevel" l ON l.id = r."stockLevelId"
                WHERE l."productId" = $1 AND r."releasedAt" IS NULL AND r."consumedAt" IS NULL)::int AS "openHolds"`,
      [productId, loc.a, loc.b, transferId],
    )
    return row
  }

  const draft = (productId: string, quantity: number) =>
    inBusiness(() => service.createTransfer({ sourceLocationId: loc.a, destinationLocationId: loc.b, lines: [{ productId, quantity }], actor: 'TEST' }))
  const ship = (id: string, version?: number) => inBusiness(() => service.shipTransfer(id, { version, actor: 'TEST' }))
  const codeOf = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason as { code?: string }).code ?? String(r.reason) : 'ok')

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    loc.a = randomUUID()
    loc.b = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [loc.a, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','TEST-W23-B','Second',now())`, [loc.b, WS])
    service = await import('./stock-transfer.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('CONTROL — create, ready, ship, receive one after the other: the harness counts right', async () => {
    const p = await seedProduct(10)
    const t = await draft(p, 4)
    await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
    expect(await snapshot(p, t.id)).toMatchObject({ a: 10, reservedA: 4, b: 0, status: 'READY', openHolds: 1 })
    await ship(t.id)
    await inBusiness(() => service.receiveTransfer(t.id, { lines: [{ lineId: t.lines[0]!.id, quantity: 4 }], actor: 'TEST' }))
    expect(await snapshot(p, t.id)).toMatchObject({ a: 6, reservedA: 0, b: 4, shipped: 4, received: 4, lost: 0, status: 'RECEIVED', ledgerA: -4, ledgerB: 4, outs: 1, openHolds: 0 })
  }, 60_000)

  it('R1 — two Ship presses at once on the same version: the units leave once, one press is refused STALE_VERSION', async () => {
    const p = await seedProduct(10)
    const t = await draft(p, 6)
    const ready = await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
    const results = await Promise.allSettled([ship(t.id, ready.version), ship(t.id, ready.version)])
    expect(results.map(codeOf).sort()).toEqual(['STALE_VERSION', 'ok'])
    expect(await snapshot(p, t.id)).toMatchObject({ a: 4, reservedA: 0, b: 0, shipped: 6, status: 'IN_TRANSIT', ledgerA: -6, outs: 1, openHolds: 0 })
  }, 60_000)

  it('R2 — five Ship presses at once without a version: one ships, the others are refused, the units leave once', async () => {
    const p = await seedProduct(10)
    const t = await draft(p, 3)
    await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => ship(t.id)))
    const codes = results.map(codeOf)
    expect(codes.filter((c) => c === 'ok')).toHaveLength(1)
    for (const c of codes.filter((c) => c !== 'ok')) expect(['STALE_VERSION', 'WRONG_STATUS']).toContain(c)
    expect(await snapshot(p, t.id)).toMatchObject({ a: 7, reservedA: 0, shipped: 3, status: 'IN_TRANSIT', ledgerA: -3, outs: 1, openHolds: 0 })
  }, 60_000)

  it('R3 — a receive racing a close (return): whichever lands first, every unit is counted once and the levels match the ledger', async () => {
    for (let round = 0; round < 4; round++) {
      const p = await seedProduct(10)
      const t = await draft(p, 5)
      await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
      await ship(t.id)
      const results = await Promise.allSettled([
        inBusiness(() => service.receiveTransfer(t.id, { lines: [{ lineId: t.lines[0]!.id, quantity: 2 }], actor: 'TEST' })),
        inBusiness(() => service.closeTransfer(t.id, { mode: 'return', actor: 'TEST' })),
      ])
      for (const r of results) if (r.status === 'rejected') expect(['STALE_VERSION', 'WRONG_STATUS']).toContain(codeOf(r))
      const s = await snapshot(p, t.id)
      const inTransit = s.status === 'IN_TRANSIT' || s.status === 'PARTLY_RECEIVED' ? s.shipped - s.received - s.lost : 0
      expect(s.a + s.b + inTransit).toBe(10)
      expect(s.received + s.lost).toBeLessThanOrEqual(s.shipped)
      expect(s.a).toBe(10 + s.ledgerA)
      expect(s.b).toBe(s.ledgerB)
      expect(s.b).toBe(s.received)
      const [receive, close] = results.map(codeOf)
      if (close === 'ok') expect(s).toMatchObject({ status: 'CLOSED', a: 10 - s.received, b: s.received })
      else expect(s).toMatchObject({ status: 'PARTLY_RECEIVED', a: 5, b: 2, received: 2 })
      expect(receive === 'ok' || close === 'ok').toBe(true)
    }
  }, 120_000)

  it('R4 — a cancel racing a ship: one wins; no hold is left behind and no unit is lost', async () => {
    for (let round = 0; round < 4; round++) {
      const p = await seedProduct(10)
      const t = await draft(p, 4)
      await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
      const results = await Promise.allSettled([ship(t.id), inBusiness(() => service.cancelTransfer(t.id, { actor: 'TEST' }))])
      const codes = results.map(codeOf)
      expect(codes.filter((c) => c === 'ok')).toHaveLength(1)
      const s = await snapshot(p, t.id)
      expect(s.openHolds).toBe(0)
      expect(s.reservedA).toBe(0)
      if (codes[0] === 'ok') expect(s).toMatchObject({ status: 'IN_TRANSIT', a: 6, shipped: 4, outs: 1 })
      else expect(s).toMatchObject({ status: 'CANCELLED', a: 10, shipped: 0, outs: 0 })
    }
  }, 120_000)

  it('R5 — two Undo presses on one receipt at once take it back once; an Undo racing a sale: one of them wins', async () => {
    const { readLastReceipt, undoLastReceipt } = await import('./transfer-receipt-undo.service.js')
    const { applyStockMovement } = await import('../stock-movement.service.js')
    for (let round = 0; round < 3; round++) {
      const p = await seedProduct(10)
      const t = await draft(p, 4)
      await inBusiness(() => service.readyTransfer(t.id, { actor: 'TEST' }))
      await ship(t.id)
      const receive = () => inBusiness(() => service.receiveTransfer(t.id, { lines: [{ lineId: t.lines[0]!.id, quantity: 4 }], actor: 'TEST' }))
      const undo = async () => {
        const seen = await inBusiness(() => readLastReceipt(t.id))
        return () => inBusiness(() => undoLastReceipt(t.id, { version: round === 0 ? undefined : seen.version, movementIds: seen.lines.map((l) => l.movementId), actor: 'TEST', userId: null }))
      }
      await receive()
      const press = await undo()
      const results = await Promise.allSettled([press(), press()])
      expect(results.map(codeOf).filter((c) => c === 'ok')).toHaveLength(1)
      expect(await snapshot(p, t.id)).toMatchObject({ a: 6, b: 0, received: 0, status: 'IN_TRANSIT', ledgerB: 0 })

      await receive()
      const again = await undo()
      const race = await Promise.allSettled([again(), inBusiness(() => applyStockMovement({ productId: p, locationId: loc.b, change: -1, reason: 'WRITE_OFF', actor: 'TEST' }))])
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const end = await snapshot(p, t.id)
      expect(end.b).toBe(end.ledgerB)
      expect([end.b, end.received]).toEqual(race[0].status === 'fulfilled' ? [0, 0] : [3, 4])
    }
  }, 120_000)
})
