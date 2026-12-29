/**
 * "Orders were made in the night": the notice of the automatic orders to suppliers.
 *
 * 🔴 WHAT THIS GUARDS (27 December 2026). It was written with fields that the table does not have, for nobody, and the error was swallowed:
 * no person ever heard of an order that waited for them. Now it is saved, once a night, for the people of this business who may send orders
 * to suppliers, with a link to Purchase orders › To send. It mails nobody and names no cost. PGlite. Every name and number is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any, mails: 0 }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(fixture.database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
vi.mock('./email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async () => { fixture.mails++; return { ok: true, provider: 'mock', dryRun: true } } }))
vi.mock('./replenishment/suggestions.service.js', () => ({ recomputeStoredRecommendations: vi.fn(async () => ({ products: 1, stored: 1 })) }))

import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { runAutoPoSweep } from './auto-po.service.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => fixture.database.client
const notices = () => inside(() => db().notification.findMany({ orderBy: { userId: 'asc' } })) as Promise<Array<Record<string, any>>>
let n = 0
/** A size that runs out, at a supplier who may get orders by itself: 9 pieces at 71.37. */
const need = () => inside(async () => {
  const sku = `NIGHT-${++n}`
  const product = await db().product.create({ data: { sku, name: 'Test jacket', basePrice: 100 } as never })
  const supplier = await db().supplier.create({ data: { name: `Test factory ${n}`, autoTriggerEnabled: true, defaultCurrency: 'EUR' } as never })
  await db().replenishmentRecommendation.create({ data: { productId: product.id, sku, status: 'ACTIVE', velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 20, leadTimeSource: 'SUPPLIER_DEFAULT', safetyDays: 7, totalAvailable: 0, inboundWithinLeadTime: 0, effectiveStock: 0, reorderPoint: 30, reorderQuantity: 9, urgency: 'CRITICAL', needsReorder: true, isManufactured: false, preferredSupplierId: supplier.id, unitCostCents: 7137, unitCostCurrency: 'EUR' } as never })
})
const night = (triggeredBy: 'cron' | 'manual' = 'cron', dryRun = false) => inside(() => runAutoPoSweep({ triggeredBy, dryRun }))

beforeAll(async () => {
  fixture.database = await formulaDatabase()
  const people: Array<[string, string, string[], 'active' | 'revoked', string]> = [
    ['owner', 'OWNER', [], 'active', LEGACY_WORKSPACE_ID], ['buyer', 'TEST_BUYER', ['po.view', 'po.create'], 'active', LEGACY_WORKSPACE_ID], ['reader', 'TEST_READER', ['po.view', 'orders.view'], 'active', LEGACY_WORKSPACE_ID],
    ['gone', 'OWNER', [], 'revoked', LEGACY_WORKSPACE_ID], ['neighbour', 'OWNER', [], 'active', 'another-business'],
  ]
  const { db: sql } = fixture.database
  await sql.query(`INSERT INTO "Workspace" (id, name, "createdByUserId", "creationKey", "updatedAt") VALUES ('another-business', 'Another test business', 'test', 'another-business', now())`)
  for (const [who, key, rights, status, business] of people) {
    await sql.query(`INSERT INTO "Role" (id, key, name, description, permissions, "isSystem", "requireMfa", "createdAt", "updatedAt") VALUES ($1::text, $1::text, $1::text, '', string_to_array($2, ' '), true, false, now(), now()) ON CONFLICT DO NOTHING`, [key, rights.join(' ')])
    await sql.query(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ($1::text, $1::text || '@example.test', $1::text, 'active', now())`, [who])
    await sql.query(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1, $2, $3, $4, now())`, [`member-${who}`, business, who, status])
    await sql.query(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") SELECT $1, id FROM "Role" WHERE key = $2`, [`member-${who}`, key])
  }
})
afterAll(async () => { await fixture.database?.close() })
beforeEach(async () => { fixture.mails = 0; await inside(() => db().notification.deleteMany()) })

describe('the notice of the automatic orders', () => {
  it('🔴 is saved for the people who may send orders, with a link, without a cost, and mails nobody', async () => {
    await need()
    expect(await night()).toMatchObject({ posCreated: 1, errorCount: 0 })
    const told = await notices()
    expect(told.map((one) => one.userId)).toEqual(['buyer', 'owner'])
    expect(told[0]).toMatchObject({
      type: 'auto-po-drafts', severity: 'info', readAt: null, title: '1 order to a supplier was made in the night',
      body: '9 pieces. Nothing was sent yet. Look at it in Purchase orders › To send.', href: '/fulfillment/replenishment/purchase-orders?view=to-send',
    })
    expect(JSON.stringify(told.map(({ id: _id, createdAt: _at, ...one }) => one))).not.toMatch(/71[.,]?37|642[.,]?33|€|EUR|cost/i)
    expect(fixture.mails).toBe(0)
  })

  it('🔴 once a night: a second run of the same night rings no second time, also when the first one was read', async () => {
    await need(); await need()
    await night()
    expect((await notices())[0]).toMatchObject({ title: '2 orders to suppliers were made in the night', body: '18 pieces. Nothing was sent yet. Look at them in Purchase orders › To send.' })
    await inside(() => db().notification.updateMany({ data: { readAt: new Date() } }))
    await need()
    expect((await night()).posCreated).toBe(1)
    expect(await notices()).toHaveLength(2)
  })

  it('a night without an order, a look before (dry run) and a press of a person say nothing', async () => {
    await night()
    await need()
    await night('cron', true)
    expect((await night('manual')).posCreated).toBe(1)
    expect(await notices()).toEqual([])
  })

  it('🔴 a notice that cannot be saved is no secret: the run says so, and its orders stay', async () => {
    await need()
    const { db: sql } = fixture.database
    await sql.query('ALTER TABLE "Notification" RENAME TO "NotificationGone"')
    try {
      const run = await night()
      expect(run.posCreated).toBe(1)
      expect(run.notes.join('\n')).toContain('the notice for the team could not be saved')
    } finally { await sql.query('ALTER TABLE "NotificationGone" RENAME TO "Notification"') }
  })
})
