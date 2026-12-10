/**
 * Lot expiry alert: with NEXUS_LOT_EXPIRY_NOTIFY=1 the daily scan tells the business's owners in the bell —
 * one notice per lot and stage, never repeated; more than 20 lots → one summary for the day. Off → log only,
 * as before. Real SQL (PGlite with the production schema).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const q = (sql: string, params: unknown[] = []) => database.db.query(sql, params)
const DAY = 86_400_000
const OWNER = 'lot-owner-1'
const OWNER_2 = 'lot-owner-2'
const MEMBER = 'lot-member'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayText = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
const IN_60_DAYS = new Date(Date.now() + 60 * DAY)
const AGO_3_DAYS = new Date(Date.now() - 3 * DAY)
const flagBefore = process.env.NEXUS_LOT_EXPIRY_NOTIFY

let job: typeof import('./lot-expiry-alert.job.js')
let productId = ''
let sku = ''

const aLot = (lotNumber: string, expiresAt: Date | null, unitsRemaining: number) => inside(async () =>
  (await db().lot.create({ data: { productId, lotNumber, expiresAt, unitsReceived: 10, unitsRemaining } })).id as string)

const notices = () => inside(async () => db().notification.findMany({
  where: { type: { startsWith: 'lot-' } },
  select: { userId: true, type: true, severity: true, title: true, body: true, entityType: true, entityId: true, href: true },
  orderBy: [{ entityId: 'asc' }, { userId: 'asc' }],
}))

beforeAll(async () => {
  database = await formulaDatabase()
  job = await import('./lot-expiry-alert.job.js')
  await q(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES
    ($1,'o1@test.local','Owner','active',CURRENT_TIMESTAMP),
    ($2,'o2@test.local','Owner Two','active',CURRENT_TIMESTAMP),
    ($3,'m@test.local','Member','active',CURRENT_TIMESTAMP)`, [OWNER, OWNER_2, MEMBER])
  await q(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES
    ($1,'This business','active',$2,'lot-expiry-this',CURRENT_TIMESTAMP) ON CONFLICT (id) DO NOTHING`, [LEGACY_WORKSPACE_ID, OWNER])
  await q(`INSERT INTO "Role" (id, key, name, permissions, "updatedAt") VALUES ('role-owner-lot','OWNER','Owner',ARRAY[]::text[],CURRENT_TIMESTAMP)
    ON CONFLICT (key) DO NOTHING`)
  const ownerRoleId = (await q(`SELECT id FROM "Role" WHERE key = 'OWNER' LIMIT 1`)).rows[0] as { id: string }
  const addMember = async (id: string, userId: string, owner: boolean) => {
    await q(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1,$2,$3,'active',CURRENT_TIMESTAMP)`, [id, LEGACY_WORKSPACE_ID, userId])
    if (owner) await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") VALUES ($1,$2)`, [id, ownerRoleId.id])
  }
  await addMember('lm-owner', OWNER, true)
  await addMember('lm-owner-2', OWNER_2, true)
  await addMember('lm-member', MEMBER, false)
  sku = `TEST-LOT-${randomUUID().slice(0, 8)}`
  productId = await inside(async () => (await db().product.create({
    data: { sku, name: sku, basePrice: 10, productType: 'COAT', fulfillmentMethod: 'FBM' },
  })).id)
}, 180_000)

afterEach(async () => {
  if (flagBefore === undefined) delete process.env.NEXUS_LOT_EXPIRY_NOTIFY
  else process.env.NEXUS_LOT_EXPIRY_NOTIFY = flagBefore
})
afterAll(async () => {
  await database?.close?.()
})

describe('lot-expiry-alert', () => {
  let expiringId = ''
  let expiredId = ''

  it('flag off: logs only — no notice, the run output as before', async () => {
    delete process.env.NEXUS_LOT_EXPIRY_NOTIFY
    expiringId = await aLot('LOT-2026-11', IN_60_DAYS, 4)
    expiredId = await aLot('LOT-OLD', AGO_3_DAYS, 1)
    const recalledId = await aLot('LOT-RECALLED', new Date(Date.now() + 5 * DAY), 3)
    await inside(() => db().lotRecall.create({ data: { lotId: recalledId, reason: 'test' } }))
    await aLot('LOT-EMPTY', new Date(Date.now() + 5 * DAY), 0)

    await inside(() => job.runLotExpiryAlertOnce(365))

    expect(await notices()).toEqual([])
    const run = await inside(() => db().cronRun.findFirst({ where: { jobName: 'lot-expiry-alert' }, orderBy: { startedAt: 'desc' } }))
    expect(run.outputSummary).toBe('horizon=365d lots=2 products=1')
    expect(job.getLotExpiryAlertStatus().lastSummary).toEqual({
      [LEGACY_WORKSPACE_ID]: expect.objectContaining({ withinDays: 365, lotCount: 2, productCount: 1 }),
    })
  })

  it('flag on: expiring and expired notices reach the owners only; recalled and empty lots are skipped', async () => {
    process.env.NEXUS_LOT_EXPIRY_NOTIFY = '1'
    await inside(() => job.runLotExpiryAlertOnce(365))

    const rows = await notices()
    const expiring = (userId: string) => ({ userId, type: 'lot-expiring', severity: 'warn', title: `Lot LOT-2026-11 of ${sku} expires on ${dayText(IN_60_DAYS)} · 4 units left`, body: null, entityType: 'Lot', entityId: expiringId, href: '/fulfillment/stock/lots' })
    const gone = (userId: string) => ({ userId, type: 'lot-expired', severity: 'danger', title: `Lot LOT-OLD of ${sku} expired on ${dayText(AGO_3_DAYS)} · 1 unit left`, body: null, entityType: 'Lot', entityId: expiredId, href: '/fulfillment/stock/lots' })
    expect(rows).toHaveLength(4)
    expect(rows).toEqual(expect.arrayContaining([expiring(OWNER), expiring(OWNER_2), gone(OWNER), gone(OWNER_2)]))
    expect(rows.some((r: { userId: string }) => r.userId === MEMBER)).toBe(false)
    const run = await inside(() => db().cronRun.findFirst({ where: { jobName: 'lot-expiry-alert' }, orderBy: { startedAt: 'desc' } }))
    expect(run.outputSummary).toBe('horizon=365d lots=2 products=1 notices=4')
  })

  it('a second run sends nothing new, even after the notices were read', async () => {
    process.env.NEXUS_LOT_EXPIRY_NOTIFY = '1'
    await inside(() => db().notification.updateMany({ where: { type: { startsWith: 'lot-' } }, data: { readAt: new Date() } }))
    await inside(() => job.runLotExpiryAlertOnce(365))
    expect(await notices()).toHaveLength(4)
  })

  it('more than 20 lots: one summary for the day, not repeated by a second run', async () => {
    process.env.NEXUS_LOT_EXPIRY_NOTIFY = '1'
    await inside(() => db().notification.deleteMany({ where: { type: { startsWith: 'lot-' } } }))
    for (let i = 0; i < 20; i++) await aLot(`LOT-BULK-${i}`, new Date(Date.now() + (i + 1) * DAY), 2)
    // 20 new + LOT-OLD = 21 lots within 30 days, one of them expired (LOT-2026-11 is 60 days out).

    await inside(() => job.runLotExpiryAlertOnce(30))
    await inside(() => job.runLotExpiryAlertOnce(30))

    const day = new Date().toISOString().slice(0, 10)
    const rows = await notices()
    const summary = (userId: string) => ({ userId, type: 'lot-expiry-summary', severity: 'danger', title: '21 lots expire within 30 days', body: '1 already expired', entityType: 'LotExpirySweep', entityId: `lot-expiry-summary:${day}`, href: '/fulfillment/stock/lots' })
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(expect.arrayContaining([summary(OWNER), summary(OWNER_2)]))
  })
})
