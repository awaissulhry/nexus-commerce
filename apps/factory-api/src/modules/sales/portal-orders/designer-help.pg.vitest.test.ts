import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../../platform/search/partner/testing/world'
import { DESIGNER_HELP_ASK, NO_DESIGNER_FOR_YOU } from './designer-help'

/**
 * owr-s1-p2 (FINISH PORTAL H9; P/core.js:746 `designHelp`) on the local stack with every base seed and the real portal sign-in by code:
 * customer A = the seed's P1 (its buyer reads Italian; its order and its sent request SEED-RQ-0001), customer B = the seed's P3 (a buyer of
 * its own). "Ask the factory designer" = ONE press:
 *   - no Factory designer named for the customer: 409 in the person's words, nothing written (no follow, no message, no audit row);
 *   - named: the designer follows the order (RecordFollower), ONE audit row `orders.designer.give` by CUSTOMER, the person's words in the
 *     order's chat in its own language, and the order read says HELP ("The designer helps"); the same key twice writes nothing more;
 *   - a Draft / Sent order: the same, and its read says `designerHelps: true`;
 *   - the wall: customer B on A's order / request is 404, nothing written.
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-orders/designer-help`.
 */

type Json = Record<string, any>
let h: Harness
let world: PartnerWorld
let buyerA: Browser
let buyerB: Browser
const NS = 's1p2'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Made-up Berta Buyer' }
const dina = { id: newId(), name: 'Made-up Dina Designer' }
let orderA = ''
let sentA = ''
let serial = 0

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const key = () => `s1p2-key-${++serial}`
const press = (browser: Browser, path: string, idempotencyKey = key()) => browser.send('POST', path, {}, { headers: { 'idempotency-key': idempotencyKey } })
const follows = (recordId: string) => admin<{ userId: string }>(`SELECT "userId" FROM "RecordFollower" WHERE "recordId" = $1 AND "userId" = $2`, [recordId, dina.id])
const asks = (recordId: string) => admin<{ bodyText: string; authorKind: string }>(`SELECT m."bodyText", m."authorKind"::text AS "authorKind" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."bodyText" IN ($2, $3) ORDER BY m.at, m.id`, [recordId, DESIGNER_HELP_ASK.it, DESIGNER_HELP_ASK.en])
const audits = (recordId: string) => admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'orders.designer.give' ORDER BY at, id`, [recordId])
const slot = (partyId: string, designerId: string | null) =>
  inTenant(h, world, (client) => client.portalSettings.update({ where: { id: partyId }, data: { factoryDesignerId: designerId, factoryDesignerSetAt: designerId ? new Date() : null, factoryDesignerBackupId: null }, select: { id: true } }))

beforeAll(async () => {
  h = await startHarness('s1p2_designer_help')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  await inTenant(h, world, async (client) => {
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    for (const roleKey of ['customer-buyer', 'partner-comment']) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: betaBuyer.id, roleId: role.id, allCompanies: true, partyIds: [P3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
    // The customer's Factory designer: an active office person (the slot names a person, never a role).
    await client.user.create({ data: { id: dina.id, email: `${dina.id.slice(-12)}.${NS}@example.com`, displayName: dina.name, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  })
  buyerA = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, betaBuyer)
  const list = await buyerA.get('/portal/sales-orders')
  expect(list.status, JSON.stringify(list.body)).toBe(200)
  const open = (list.body.items as Json[]).map((item) => item.id as string)
  const rows = await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE id = ANY($1::uuid[]) AND status NOT IN ('CLOSED', 'CANCELLED') ORDER BY id LIMIT 1`, [open])
  orderA = rows[0]!.id
  sentA = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = 'SEED-RQ-0001'`, [world.tenantId]))[0]!.id
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-p2 (H9): "Ask the factory designer" — one press', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no Factory designer for the customer: 409 in the person’s words (Italian), nothing written', async () => {
    await slot(world.p1, null)
    const refused = await press(buyerA, `/portal/sales-orders/${orderA}/designer-help`)
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(JSON.stringify(refused.body)).toContain(NO_DESIGNER_FOR_YOU.it)
    expect(await follows(orderA)).toEqual([])
    expect(await asks(orderA)).toEqual([])
    expect(await audits(orderA)).toEqual([])
  })

  it('an order: the designer follows it, ONE audit row by CUSTOMER, the words in its chat, the read says HELP; the same key twice: nothing more', async () => {
    await slot(world.p1, dina.id)
    const once = key()
    const asked = await press(buyerA, `/portal/sales-orders/${orderA}/designer-help`, once)
    expect(asked.status, JSON.stringify(asked.body)).toBe(200)
    expect(asked.body).toMatchObject({ added: true, messageId: expect.any(String) })
    expect(await follows(orderA)).toHaveLength(1)
    expect(await asks(orderA)).toEqual([{ bodyText: DESIGNER_HELP_ASK.it, authorKind: expect.stringMatching(/PARTY|PARTNER|USER/) }])
    const rows = await audits(orderA)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.after).toMatchObject({ userId: dina.id, added: true, by: 'CUSTOMER' })
    const read = await buyerA.get(`/portal/sales-orders/${orderA}`)
    expect(read.status).toBe(200)
    if (read.body.order.designApproval === null) expect(read.body.order.design).toBe('HELP')
    const again = await press(buyerA, `/portal/sales-orders/${orderA}/designer-help`, once)
    expect(again.status).toBe(200)
    expect(await follows(orderA)).toHaveLength(1)
    expect(await asks(orderA)).toHaveLength(1)
    expect(await audits(orderA)).toHaveLength(1)
  })

  it('a Draft / Sent order: the same, and its read says designerHelps', async () => {
    await slot(world.p1, dina.id)
    const before = await buyerA.get(`/portal/order-requests/${sentA}`)
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    expect(before.body.request.designerHelps).toBe(false)
    // owr-s1-p4 (S2's handover; owr-portal-fb): the request read names the customer's share level, as its order read does.
    expect(before.body.request.productionLevel).toBe((await buyerA.get(`/portal/sales-orders/${orderA}`)).body.productionLevel)
    const asked = await press(buyerA, `/portal/order-requests/${sentA}/designer-help`)
    expect(asked.status, JSON.stringify(asked.body)).toBe(200)
    expect(await follows(sentA)).toHaveLength(1)
    expect(await asks(sentA)).toHaveLength(1)
    const after = await buyerA.get(`/portal/order-requests/${sentA}`)
    expect(after.body.request.designerHelps).toBe(true)
  })

  it('the wall: customer B on A’s order or request is 404, nothing written', async () => {
    await slot(world.p1, dina.id)
    const marks = { follows: (await follows(orderA)).length + (await follows(sentA)).length, asks: (await asks(orderA)).length + (await asks(sentA)).length }
    expect((await press(buyerB, `/portal/sales-orders/${orderA}/designer-help`)).status).toBe(404)
    expect((await press(buyerB, `/portal/order-requests/${sentA}/designer-help`)).status).toBe(404)
    expect((await follows(orderA)).length + (await follows(sentA)).length).toBe(marks.follows)
    expect((await asks(orderA)).length + (await asks(sentA)).length).toBe(marks.asks)
  })
})
