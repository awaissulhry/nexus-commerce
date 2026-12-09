/**
 * Outbound R1 — the three FBA removal tables (FbaRemovalOrder, FbaRemovalLine, FbaRemovalShipment) on a real
 * PostgreSQL with the production schema and every business policy (PGlite), business profiles ON.
 *
 *   isolation   a removal one business stores is invisible to another, through Prisma AND raw SQL
 *   one row     one removal per (account, merchant order id), one line per SKU, one parcel per key — each per business
 *   references  a line or parcel cannot point at another business's removal (reference guard)
 *   cascade     deleting a removal deletes its lines and parcels
 *
 * Values are made up (public repo).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const A = 'r1_removal_alpha'
const B = 'r1_removal_bravo'
const scope = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const inA = <T>(work: () => Promise<T>) => withWorkspace(scope(A), work)
const inB = <T>(work: () => Promise<T>) => withWorkspace(scope(B), work)
const db = () => database.client
const removal = { connectionId: 'conn_test_1', marketplaceId: 'MKT_TEST', merchantOrderId: 'NX-TEST0001', disposition: 'RETURN' }

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  for (const id of [A, B]) {
    await database.db.query(
      `INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`,
      [id],
    )
  }
}, 120_000)

afterAll(async () => {
  vi.unstubAllEnvs()
  await database?.close()
}, 30_000)

describe('R1 — the FBA removal tables', () => {
  it('a removal starts as a Nexus DRAFT at version 1 in the business of the context; one per account and order id', async () => {
    const row = await inA(() => db().fbaRemovalOrder.create({ data: removal }))
    expect(row).toMatchObject({ workspaceId: A, source: 'NEXUS', status: 'DRAFT', version: 1, deletedAt: null })
    await expect(inA(() => db().fbaRemovalOrder.create({ data: removal }))).rejects.toMatchObject({ code: 'P2002' })
    expect(await inA(() => db().fbaRemovalOrder.findUnique({
      where: { connectionId_merchantOrderId: { connectionId: 'conn_test_1', merchantOrderId: 'NX-TEST0001' } },
    }))).toMatchObject({ id: row.id })
    // Another business may use the same account id and order id: the key is per business.
    expect(await inB(() => db().fbaRemovalOrder.create({ data: removal }))).toMatchObject({ workspaceId: B })
  })

  it('lines (one per SKU) and parcels (one per key) hang off the removal', async () => {
    const r = await inA(() => db().fbaRemovalOrder.findFirstOrThrow({ where: { merchantOrderId: 'NX-TEST0001' } }))
    await inA(() => db().fbaRemovalLine.create({ data: { removalId: r.id, sku: 'SKU-A', sellableQty: 2, unsellableQty: 1 } }))
    await expect(inA(() => db().fbaRemovalLine.create({ data: { removalId: r.id, sku: 'SKU-A' } }))).rejects.toMatchObject({ code: 'P2002' })
    const parcel = await inA(() => db().fbaRemovalShipment.create({
      data: { removalId: r.id, amazonShipmentKey: '0123456789abcdef', carrier: 'TEST_CARRIER', trackingNumber: 'TRK0001', lines: [{ sku: 'SKU-A', fnsku: null, condition: 'SELLABLE', qty: 2 }] },
    }))
    expect(parcel).toMatchObject({ workspaceId: A, inboundShipmentId: null })
    await expect(inA(() => db().fbaRemovalShipment.create({ data: { removalId: r.id, amazonShipmentKey: '0123456789abcdef' } })))
      .rejects.toMatchObject({ code: 'P2002' })
  })

  it("another business sees none of A's rows, through Prisma and raw SQL, and cannot point a line or parcel at A's removal", async () => {
    const aRemoval = await inA(() => db().fbaRemovalOrder.findFirstOrThrow({ where: { merchantOrderId: 'NX-TEST0001' } }))
    expect(await inB(() => db().fbaRemovalLine.count())).toBe(0)
    expect(await inB(() => db().fbaRemovalShipment.count())).toBe(0)
    expect(await inB(() => db().fbaRemovalOrder.findMany({ where: { id: aRemoval.id } }))).toEqual([])
    const raw = await inB(() => db().$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "FbaRemovalOrder" WHERE id = '${aRemoval.id}'`))
    expect(Number(raw[0]!.n)).toBe(0)
    await expect(inB(() => db().fbaRemovalLine.create({ data: { removalId: aRemoval.id, sku: 'SKU-X' } }))).rejects.toThrow()
    await expect(inB(() => db().fbaRemovalShipment.create({ data: { removalId: aRemoval.id, amazonShipmentKey: 'feedfacefeedface' } }))).rejects.toThrow()
  })

  it('deleting a removal deletes its lines and parcels', async () => {
    const r = await inA(() => db().fbaRemovalOrder.findFirstOrThrow({ where: { merchantOrderId: 'NX-TEST0001' } }))
    await inA(() => db().fbaRemovalOrder.delete({ where: { id: r.id } }))
    expect(await inA(() => db().fbaRemovalLine.count())).toBe(0)
    expect(await inA(() => db().fbaRemovalShipment.count())).toBe(0)
  })
})
