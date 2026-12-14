/**
 * FBA v3 FB-6 — supply alert settings, snoozes and deliveries on a REAL PostgreSQL through the workspace-scoped client:
 * one settings row per business (a second save updates it), another business never reads them (row-level security),
 * a snooze is one row per person + SKU, and the delivery's unique key is the dedupe (a second claim of the same alert
 * gets null). The migration's CHECKs refuse words the code never writes.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `sas-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`supply alerts on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./supply-alert-settings.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  let productId = ''
  let otherHook = ''

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./supply-alert-settings.service.js')
    // The test database is built from schema.prisma, which has no CHECKs: add the migration's own CHECK lines.
    const migration = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214e_supply_alerts/migration.sql', import.meta.url), 'utf8')
    for (const line of migration.split('\n').filter((l) => /^ALTER TABLE "SupplyAlert\w+" ADD CONSTRAINT "\w+_check" CHECK/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
    productId = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,'SAS-1','SAS-1',10,0,now())`, [productId, WS])
    otherHook = randomUUID()
    await q(`INSERT INTO "NotificationWebhook" (id, "workspaceId", label, url, "secretHash", "secretPrefix", events, "updatedAt") VALUES ($1,$2,'Other','https://hooks.example.com/o','v1:x','abcd1234',ARRAY['SUPPLY_STATUS'],now())`, [otherHook, OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('settings: defaults, then one row per business; another business still reads its defaults', async () => {
    expect((await inBusiness(WS, () => svc.readSupplyAlertSettings())).source).toBe('DEFAULTS')
    await inBusiness(WS, () => svc.saveSupplyAlertSettings({ digestAt: '08:00', levels: { LOW: { email: true } } }, null))
    const saved = await inBusiness(WS, () => svc.saveSupplyAlertSettings({ quietFrom: '21:00' }, null))
    expect(saved.source).toBe('BUSINESS')
    expect(saved.settings).toMatchObject({ digestAt: '08:00', quietFrom: '21:00', quietTo: '07:30', timeZone: 'Europe/Rome' })
    expect(saved.settings.levels.LOW).toMatchObject({ inApp: true, email: true, webhook: true })
    expect(await q('SELECT count(*)::int AS n FROM "SupplyAlertSetting" WHERE "workspaceId" = $1', [WS])).toEqual([{ n: 1 }])

    const other = await inBusiness(OTHER_WS, () => svc.readSupplyAlertSettings())
    expect(other.source).toBe('DEFAULTS')
    expect(other.settings.digestAt).toBe('07:30')
    const audit = await q(`SELECT action FROM "AuditLog" WHERE "entityType" = 'SupplyAlertSetting'`)
    expect(audit.length).toBeGreaterThanOrEqual(2)
  })

  it('a webhook of another business cannot be picked', async () => {
    const err = await inBusiness(WS, () => svc.saveSupplyAlertSettings({ webhookId: otherHook }, null)).catch((e) => e)
    expect(err).toBeInstanceOf(svc.SupplyAlertError)
    expect(err.message).toMatch(/no such webhook/)
  })

  it('snooze: one row per person + SKU (a second replaces the first); only that business sees it', async () => {
    await inBusiness(WS, () => svc.snoozeSku('u-1', productId, { for: '1d' }))
    const muted = await inBusiness(WS, () => svc.snoozeSku('u-1', productId, { for: 'mute' }))
    expect(muted.snooze).toMatchObject({ productId, sku: 'SAS-1', mode: 'MUTE', until: null })
    expect(await q('SELECT mode FROM "SupplyAlertSnooze" WHERE "productId" = $1', [productId])).toEqual([{ mode: 'MUTE' }])
    expect((await inBusiness(WS, () => svc.listMySnoozes('u-1'))).snoozes).toHaveLength(1)
    expect((await inBusiness(WS, () => svc.listMySnoozes('u-2'))).snoozes).toHaveLength(0)
    expect((await inBusiness(OTHER_WS, () => svc.listMySnoozes('u-1'))).snoozes).toHaveLength(0)
    // The SKU is not the other business's: 404, nothing written.
    const err = await inBusiness(OTHER_WS, () => svc.snoozeSku('u-1', productId, { for: '1d' })).catch((e) => e)
    expect(err).toMatchObject({ status: 404 })
    // "Until it changes" needs a level, and this SKU has none published yet.
    expect(await inBusiness(WS, () => svc.snoozeSku('u-2', productId, { for: 'level-change' })).catch((e) => e)).toMatchObject({ status: 409, code: 'NO_LEVEL' })
    expect(await inBusiness(WS, () => svc.unsnoozeSku('u-1', productId))).toEqual({ ok: true, removed: 1 })
    expect(await inBusiness(WS, () => svc.unsnoozeSku('u-1', productId))).toEqual({ ok: true, removed: 0 })
  })

  it('delivery dedupe: the same alert claimed twice is one row; another channel or business is its own', async () => {
    const claim = { kind: 'LEVEL_CHANGE' as const, channel: 'EMAIL' as const, recipient: 'buyer@example.com', productId, sku: 'SAS-1', fromLevel: 'CRITICAL' as const, level: 'OUT' as const, eventId: 'ev-1', dayKey: '2026-12-14' }
    const first = await inBusiness(WS, () => svc.claimDelivery(claim))
    expect(first).toMatchObject({ dedupeKey: `level:${productId}:OUT:ev-1`, status: 'PENDING' })
    expect(await inBusiness(WS, () => svc.claimDelivery(claim))).toBeNull()
    expect(await inBusiness(WS, () => svc.claimDelivery({ ...claim, channel: 'WEBHOOK', recipient: 'wh-1' }))).not.toBeNull()
    // Two claims at once: exactly one wins.
    const race = await Promise.all([1, 2].map(() => inBusiness(WS, () => svc.claimDelivery({ ...claim, eventId: 'ev-2' }))))
    expect(race.filter(Boolean)).toHaveLength(1)
    // The same key in another business is that business's own row; neither list shows the other's.
    expect(await inBusiness(OTHER_WS, () => svc.claimDelivery(claim))).not.toBeNull()
    const mine = await inBusiness(WS, () => svc.listDeliveries({}))
    expect(mine.deliveries).toHaveLength(3)
    expect((await inBusiness(OTHER_WS, () => svc.listDeliveries({}))).deliveries).toHaveLength(1)
    expect((await inBusiness(WS, () => svc.listDeliveries({ channel: 'WEBHOOK' }))).deliveries).toHaveLength(1)
    const page = await inBusiness(WS, () => svc.listDeliveries({ limit: '2' }))
    expect(page.deliveries).toHaveLength(2)
    expect((await inBusiness(WS, () => svc.listDeliveries({ limit: '2', cursor: page.nextCursor }))).deliveries).toHaveLength(1)
  })

  it('the CHECKs refuse words the code never writes', async () => {
    await expect(q(`INSERT INTO "SupplyAlertDelivery" (id, "workspaceId", kind, channel, "dayKey", "dedupeKey", status, "updatedAt") VALUES ($1,$2,'LEVEL_CHANGE','EMAIL','2026-12-14','x','DELIVERED',now())`, [randomUUID(), WS]))
      .rejects.toThrow(/SupplyAlertDelivery_status_check/)
    await expect(q(`INSERT INTO "SupplyAlertSnooze" (id, "workspaceId", "userId", "productId", mode, "updatedAt") VALUES ($1,$2,'u','p','UNTIL',now())`, [randomUUID(), WS]))
      .rejects.toThrow(/SupplyAlertSnooze_until_check/)
  })
})
