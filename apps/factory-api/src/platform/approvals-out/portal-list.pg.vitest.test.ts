import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { type Browser, notBehindSystemClock, startHarness, type Harness } from '../auth/sessions/testing/harness'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'

/**
 * The list of what the factory asks a customer (GET /portal/approvals) when there is more than one answer holds, and the questions of ONE order.
 * On the local stack with every base seed (a throwaway PostgreSQL 17: row-level security and the partner role's grants are real); the people are
 * signed in to the portal by e-mail code. The seed's P1 has the orders, P3 is another customer. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/approvals-out/portal-list`.
 *
 *   1  a hundred and thirty questions: a hundred, and `next` says there are more; `after` reads on; none twice, none lost, the soonest first
 *   2  one order's questions, also when a hundred others are due before them: on the order, on its line, on the Draft order it came from
 *   3  walls: an order's id opens nothing to another customer; who sees no prices neither reads a price question nor learns that there is one
 */

let h: Harness
let world: PartnerWorld
let buyer: Browser
let viewer: Browser
let other: Browser
const NS = 'plist'
const P3 = seedUuid(NS, 'party:P3')
const otherBuyer: Person = { id: newId(), email: `berta.list.${NS}@brand-beta.example`, name: 'Berta Buyer' }
const DAY_MS = 86_400_000
const MANY = 130

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

let start = 0
let busy = ''
let quiet = ''
const asked: Record<'order' | 'line' | 'draft' | 'price', string> = { order: '', line: '', draft: '', price: '' }

/** A question as the office's own act writes it, due so many days from the start. */
async function plant(kind: string, recordType: string, recordId: string, days: number): Promise<string> {
  const id = newId()
  await admin(
    `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalKind", $8, $9, 'OPEN', 1, $10, $10)`,
    [id, world.tenantId, world.companyA, recordType, recordId, world.p1, kind, `Made-up question ${kind} ${days}`, new Date(start + days * DAY_MS), new Date(start)],
  )
  return id
}

async function list(browser: Browser, query: Record<string, string> = {}): Promise<{ readonly state: string; readonly next: string | null; readonly items: readonly Json[] }> {
  const answer = await browser.get(`/portal/approvals?${new URLSearchParams({ state: 'OPEN', ...query })}`)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body as never
}
const idsOf = (page: { readonly items: readonly Json[] }): string[] => page.items.map((item) => item.id as string)

beforeAll(async () => {
  h = await startHarness('portal_list')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  start = h.clock.now().getTime()
  await inTenant(h, world, async (client) => {
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: otherBuyer.id, email: otherBuyer.email, displayName: otherBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: 'customer-buyer' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: otherBuyer.id, roleId: role.id, allCompanies: true, partyIds: [P3], validFrom: new Date(start - 60_000) }, select: { id: true } })
  })
  const orders = await admin<{ id: string }>(`SELECT o.id FROM "SalesOrder" o WHERE o."tenantId" = $1 AND o."partyId" = $2 AND EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."orderId" = o.id) ORDER BY o.number`, [world.tenantId, world.p1])
  expect(orders.length).toBeGreaterThan(1)
  // Only this file's own questions are counted.
  await admin(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "withdrawnAt" = $2, "withdrawnById" = $3, version = version + 1 WHERE "tenantId" = $1 AND status = 'OPEN'`, [world.tenantId, new Date(start), world.officeId])
  const came = await admin<{ id: string; salesOrderId: string }>(`SELECT id, "salesOrderId" FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND "salesOrderId" IS NOT NULL ORDER BY number LIMIT 1`, [world.tenantId, world.p1])
  quiet = came[0]!.salesOrderId
  busy = orders.find((order) => order.id !== quiet)!.id
  const line = (await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [quiet]))[0]!
  // A hundred and thirty on one order; those of the other order are due after all of them.
  for (let n = 0; n < MANY; n++) await plant('COLOUR', 'SalesOrder', busy, 1 + n / 10)
  asked.order = await plant('ARTWORK', 'SalesOrder', quiet, 20)
  asked.line = await plant('PROOF', 'SalesOrderLine', line.id, 21)
  asked.draft = await plant('ARTWORK', 'PortalOrderRequest', came[0]!.id, 22)
  asked.price = await plant('ORDER_PRICE', 'SalesOrder', quiet, 23)
  buyer = await signIn(h, world, world.people.buyer)
  viewer = await signIn(h, world, world.people.viewer)
  other = await signIn(h, world, otherBuyer)
}, 900_000)

beforeEach(() => {
  freshGuard(h)
  notBehindSystemClock(h.clock)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('what the factory asks a customer, when there is much of it', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a hundred at a time, and it says that there are more: none twice, none lost, the soonest first', async () => {
    const first = await list(buyer)
    expect(first.items).toHaveLength(100)
    expect(first.next).toBe(first.items.at(-1)!.id)
    const rest = await list(buyer, { after: first.next! })
    expect(rest.next).toBeNull()
    const all = [...idsOf(first), ...idsOf(rest)]
    expect(all).toHaveLength(MANY + 4)
    expect(new Set(all).size).toBe(all.length)
    const due = [...first.items, ...rest.items].map((item) => item.dueAt as string)
    expect(due).toEqual([...due].sort())
    // What was asked last is not in the first hundred: the reason why the pages read on.
    expect(idsOf(first)).not.toContain(asked.order)
  })

  it('one order’s questions, whole, also when a hundred others are due before them', async () => {
    const page = await list(buyer, { order: quiet })
    expect(idsOf(page)).toEqual([asked.order, asked.line, asked.draft, asked.price])
    expect(page.items.map((item) => item.order)).toEqual(Array.from({ length: 4 }, () => ({ kind: 'order', id: quiet })))
    expect(page.next).toBeNull()
    const long = await list(buyer, { order: busy })
    expect(long.items).toHaveLength(100)
    const more = await list(buyer, { order: busy, after: long.next! })
    expect([long.items.length + more.items.length, more.next]).toEqual([MANY, null])
    expect(idsOf(await list(buyer, { order: newId() }))).toEqual([])
  })

  it('an order’s id opens nothing to another customer', async () => {
    const doors: Record<string, string>[] = [{ order: quiet }, { order: busy }, { after: asked.order }]
    for (const query of doors) expect(await list(other, query)).toEqual({ state: 'OPEN', next: null, items: [] })
  })

  it('who sees no prices reads no question about one, and is not told that there is one', async () => {
    const page = await list(viewer, { order: quiet })
    expect(idsOf(page)).toEqual([asked.order, asked.line, asked.draft])
    expect(JSON.stringify(page)).not.toContain('ORDER_PRICE')
    // Only the price question is left after the third: to the viewer the list has ended, to the buyer it has not.
    expect(await list(viewer, { after: asked.draft })).toEqual({ state: 'OPEN', next: null, items: [] })
    expect(idsOf(await list(buyer, { after: asked.draft }))).toEqual([asked.price])
  })

  it('an order’s questions among very many others: an answer stops after some hundreds, says where, and the next one goes on', async () => {
    // Questions that are on no order's own record are looked into one by one: three hundred and ten of them are due before this order's.
    for (let n = 0; n < 310; n++) await plant('COLOUR', 'LabDip', newId(), 0.1 + n / 10_000)
    const first = await list(buyer, { order: quiet })
    expect(first.items).toEqual([])
    expect(first.next).not.toBeNull()
    const found: string[] = []
    let reads = 0
    for (let after: string | null = first.next; after !== null; reads++) {
      const page = await list(buyer, { order: quiet, after })
      found.push(...idsOf(page))
      after = page.next
    }
    expect(found).toEqual([asked.order, asked.line, asked.draft, asked.price])
    expect(reads).toBe(1)
  })
})
