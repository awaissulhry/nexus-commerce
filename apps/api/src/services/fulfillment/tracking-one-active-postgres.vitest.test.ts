/**
 * Outbound T10b — at most ONE active tracking upload (PENDING, IN_FLIGHT, FAILED) per shipment and channel, on a REAL
 * multi-connection PostgreSQL. History rows (SUCCESS, DEAD_LETTER) stay unlimited.
 *
 * Before: the writer read "is there a row?" and then created one, outside any lock, so two writers at the same moment
 * (a carrier scan and Mark shipped, two send-missing presses) could both create a PENDING row and the channel got the
 * tracking twice. Now the partial unique index "TrackingMessageLog_one_active_per_shipment_channel" (migration
 * *_tracking_one_active) holds the rule, and the writer answers the loser "already queued".
 *
 * The first test rehearses that migration on seeded duplicates, as `prisma migrate deploy` runs it (one transaction).
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
    }),
  }
})

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const MIGRATIONS = new URL('../../../../../packages/database/prisma/migrations/', import.meta.url)
const MIGRATION = new URL(`${readdirSync(MIGRATIONS).find((d) => d.endsWith('_tracking_one_active'))}/migration.sql`, MIGRATIONS)

describe.skipIf(!serverUrl)(`Outbound T10b — one active tracking upload per shipment and channel (needs ${CONCURRENT_PG_ENV})`, () => {
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  /** An order on `channel` with one shipment that left; returns the shipment id. */
  const aShipment = async (key: string, channel = 'EBAY') => {
    const oid = randomUUID()
    const sid = randomUUID()
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt")
      VALUES ($1,$2,$3::"OrderChannel",$4,'IT','SHIPPED',20,'Test Buyer','buyer@example.test','{"CountryCode":"IT"}'::jsonb,now())`, [oid, WS, channel, `TEST-T10B-${key}-${oid.slice(0, 8)}`])
    await q(`INSERT INTO "Shipment" (id, "workspaceId", "orderId", status, "trackingNumber", "shippedAt", "updatedAt") VALUES ($1,$2,$3,'SHIPPED',$4,now(),now())`,
      [sid, WS, oid, `TEST-TRACK-${key}`])
    return sid
  }
  const aLog = async (shipmentId: string, channel: string, status: string, createdAt: string) => {
    const id = randomUUID()
    await q(`INSERT INTO "TrackingMessageLog" (id, "workspaceId", "shipmentId", channel, marketplace, status, "nextAttemptAt", "requestPayload", "createdAt", "updatedAt")
      VALUES ($1,$2,$3,$4::"OrderChannel",'IT',$5::"TrackingMessageStatus",now(),'{}'::jsonb,$6,$6)`, [id, WS, shipmentId, channel, status, createdAt])
    return id
  }
  const logs = (shipmentId: string) => q<{ id: string; channel: string; status: string; lastError: string | null; lastErrorCode: string | null; nextAttemptAt: Date | null }>(
    `SELECT id, channel::text AS channel, status::text AS status, "lastError", "lastErrorCode", "nextAttemptAt" FROM "TrackingMessageLog" WHERE "shipmentId" = $1 ORDER BY "createdAt", id`, [shipmentId])
  const active = async (shipmentId: string) => (await logs(shipmentId)).filter((r) => ['PENDING', 'IN_FLIGHT', 'FAILED'].includes(r.status))

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 the migration on seeded duplicates: the newest active row stays, older active rows are retired, history and other channels untouched; then the index holds; a second run fails cleanly and changes nothing', async () => {
    // The database as before the migration: without its key, so that duplicates can stand there.
    await q('DROP INDEX "TrackingMessageLog_one_active_per_shipment_channel"')
    const dup = await aShipment('dup')
    const sentOld = await aLog(dup, 'EBAY', 'SUCCESS', '2026-11-01T09:00:00Z')
    const deadOld = await aLog(dup, 'EBAY', 'DEAD_LETTER', '2026-11-01T09:30:00Z')
    const pending = await aLog(dup, 'EBAY', 'PENDING', '2026-11-01T10:00:00Z')
    const failed = await aLog(dup, 'EBAY', 'FAILED', '2026-11-02T10:00:00Z')
    const newest = await aLog(dup, 'EBAY', 'IN_FLIGHT', '2026-11-03T10:00:00Z')
    const sentNew = await aLog(dup, 'EBAY', 'SUCCESS', '2026-11-04T10:00:00Z')
    const otherChannel = await aLog(dup, 'SHOPIFY', 'PENDING', '2026-11-01T10:00:00Z')
    const lone = await aShipment('lone')
    const loneRow = await aLog(lone, 'EBAY', 'FAILED', '2026-11-01T10:00:00Z')
    const historyBefore = await q(`SELECT * FROM "TrackingMessageLog" WHERE id = ANY($1) ORDER BY id`, [[sentOld, deadOld, sentNew, otherChannel, newest, loneRow]])

    await database.pool.query(readFileSync(MIGRATION, 'utf8'))

    const byId = Object.fromEntries((await logs(dup)).map((r) => [r.id, r]))
    for (const retired of [pending, failed]) {
      expect(byId[retired]).toMatchObject({ status: 'DEAD_LETTER', lastError: 'duplicate — superseded', lastErrorCode: 'DUPLICATE', nextAttemptAt: null })
    }
    expect((await active(dup)).map((r) => [r.id, r.channel])).toEqual([[otherChannel, 'SHOPIFY'], [newest, 'EBAY']])
    // History, the other channel, the newest active row and a lone row: byte for byte as before.
    expect(await q(`SELECT * FROM "TrackingMessageLog" WHERE id = ANY($1) ORDER BY id`, [[sentOld, deadOld, sentNew, otherChannel, newest, loneRow]])).toEqual(historyBefore)
    expect((await q(`SELECT tgenabled FROM pg_trigger WHERE tgrelid = '"TrackingMessageLog"'::regclass AND tgname = 'nexus_workspace_references'`))[0]).toEqual({ tgenabled: 'O' })
    expect(await q(`SELECT indexdef FROM pg_indexes WHERE indexname = 'TrackingMessageLog_one_active_per_shipment_channel'`)).toHaveLength(1)

    // A second active row is refused by the database itself; history rows are not limited.
    await expect(aLog(dup, 'EBAY', 'PENDING', '2026-11-05T10:00:00Z')).rejects.toMatchObject({ code: '23505', constraint: 'TrackingMessageLog_one_active_per_shipment_channel' })
    await aLog(dup, 'EBAY', 'SUCCESS', '2026-11-05T10:00:00Z')
    await aLog(dup, 'EBAY', 'DEAD_LETTER', '2026-11-05T10:00:00Z')

    // A second run stops at the index and, being one transaction, changes nothing.
    const allBefore = await q(`SELECT * FROM "TrackingMessageLog" ORDER BY id`)
    await expect(database.pool.query(readFileSync(MIGRATION, 'utf8'))).rejects.toMatchObject({ code: '42P07' })
    expect(await q(`SELECT * FROM "TrackingMessageLog" ORDER BY id`)).toEqual(allBefore)
  })

  it('🔴 five uploads of one shipment queued at once (scan and Mark shipped racing): one active row; the others "already queued", no throw', async () => {
    const { enqueueTrackingUpload } = await import('./tracking-upload.service.js')
    const sid = await aShipment('race')
    const outcomes = await Promise.all(Array.from({ length: 5 }, (_, i) => inside(() =>
      enqueueTrackingUpload(sid, { shippedAt: new Date(), trackingNumber: 'TEST-TRACK-race', carrierCode: 'MANUAL' }, { explicit: i % 2 === 0 }))))
    expect(outcomes.filter((o) => o.queued)).toHaveLength(1)
    for (const o of outcomes.filter((x) => !x.queued)) expect(o).toMatchObject({ queued: false, reason: expect.stringMatching(/^its tracking upload is already queued/) })
    expect((await logs(sid)).map((r) => r.status)).toEqual(['PENDING'])
  })

  it('🔴 retry: a DEAD_LETTER row with an active sibling is refused ALREADY_QUEUED; two dead rows of one shipment retried at once wake one', async () => {
    const { retryTrackingUploads } = await import('./tracking-upload-read.service.js')
    const sib = await aShipment('sib')
    const dead = await aLog(sib, 'EBAY', 'DEAD_LETTER', '2026-11-01T10:00:00Z')
    await aLog(sib, 'EBAY', 'FAILED', '2026-11-02T10:00:00Z')
    expect(await inside(() => retryTrackingUploads([dead], 'test-user-t10b'))).toEqual({ requeued: 0, skipped: [{ id: dead, reason: 'ALREADY_QUEUED' }] })
    expect((await logs(sib))[0]).toMatchObject({ id: dead, status: 'DEAD_LETTER' })

    const two = await aShipment('two')
    const a = await aLog(two, 'EBAY', 'DEAD_LETTER', '2026-11-01T10:00:00Z')
    const b = await aLog(two, 'EBAY', 'DEAD_LETTER', '2026-11-02T10:00:00Z')
    const answers = await Promise.all([inside(() => retryTrackingUploads([a], 'test-user-t10b')), inside(() => retryTrackingUploads([b], 'test-user-t10b'))])
    expect(answers.reduce((n, x) => n + x.requeued, 0)).toBe(1)
    expect(answers.flatMap((x) => x.skipped.map((s) => s.reason))).toEqual(['ALREADY_QUEUED'])
    expect((await active(two)).map((r) => r.status)).toEqual(['PENDING'])
    expect(await q(`SELECT 1 FROM "AuditLog" WHERE "entityId" = ANY($1) AND action = 'tracking-upload-retry'`, [[a, b]])).toHaveLength(1)
  })
})
