import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import { PARTNER_LIVE_EVENTS } from '@nexus/factory-domain/portal/notifications/live'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from './progress'

/**
 * The order page and the orders list, the customer's side (owner round 2026-12-17, Session 3 PR 2; contract § 5), through the real app
 * and the real portal sign-in by code — the harness of owr-reads.pg (the factory-db seeds up to shipping: the brand P1 with its orders;
 * P1's buyer and designer, another customer's buyer). Facts of the office's door are planted with the database's rules off.
 *   - PP-1 N32 the message: the customer's own words and files; the factory is never a person; another customer: 404.
 *   - PP-2 N15 not read: a file and a message of the factory turn the row bold, an internal note never; opened → quiet, for that person only;
 *          the party's other person keeps its own; another customer marks nothing of it, alone (404) or in a many (0).
 *   - PP-3 N14 the one count: each ask +1 when asked, −1 when answered, on the list, the order and Home alike; our counter-offer waits for
 *          THEM (not "you asked"); the designer reads no deposit; another customer's count never moves.
 *   - PP-4 N9 the picture: set by them, named on their side; "The factory" for the office; the event routed to their party only.
 * Every name is made up. Not run in the build (Owner rule: PG tests at the very end).
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 's3-portal-order-page'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const people = { buyer: 'bea.buyer@s3-page.example.com', designer: 'dora.designer@s3-page.example.com', other: 'otto.buyer@s3-page-two.example.com' }
type Who = keyof typeof people
const browsers = {} as Record<Who, Browser>
const OFFICE = newId()
const A = { so: '', sent: '' }
const B = { sent: '' }

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

const call = (who: Who, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> => browsers[who].send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(who: Who, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

/** Rows written with the database's rules off (replica): the office's door. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

const rowsOf = async (who: Who): Promise<Json[]> => (await ok(who, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items
const rowOf = async (who: Who, id: string): Promise<Json> => (await rowsOf(who)).find((row) => row.id === id)!
const orderOf = (who: Who, id: string): Promise<Json> => ok(who, 'GET', `/portal/sales-orders/${id}`)
const homeOf = async (who: Who): Promise<number | null> => ((await ok(who, 'GET', '/portal/home')).counts as Json[]).find((count) => count.key === 'orders.waits_for_you')!.value

/** A sent order of the browser's party with one described line; its id. */
async function sentOrder(who: Who, subject: string, note: string): Promise<string> {
  const made = await ok(who, 'POST', '/portal/order-requests', { source: 'PICKER', subject, note }, 201)
  const lined = await ok(who, 'POST', `/portal/order-requests/${made.request.id}/custom-lines`, { version: made.request.version, line: { description: 'Made-up suit, red', quantity: 2 } })
  await ok(who, 'POST', `/portal/order-requests/${made.request.id}/send`, { version: lined.request.version })
  return made.request.id
}

/** A file the factory shares with the customer on the order. */
const factoryFile = (orderId: string, name: string) => {
  const id = newId()
  return {
    sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "createdById", "createdAt", "updatedAt")
          VALUES ($1, $2, $3, 'SalesOrder', $4, 'DOCUMENT', $5, 'application/pdf', 100, repeat('a', 64), $6, $7, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $8, now(), $9, now(), now())`,
    values: [id, T, companyA, orderId, name, newId(), `t/${T}/orders/${id}`, P1, OFFICE],
  }
}
async function factoryMessage(orderId: string, audience: 'PARTNER' | 'OFFICE'): Promise<void> {
  const [found] = await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrder' AND "recordId" = $2`, [T, orderId])
  const thread = found?.id ?? newId()
  await planted([
    ...(found ? [] : [{ sql: `INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, $6, now(), now())`, values: [thread, T, companyA, P1, orderId, randomBytes(24).toString('hex')] }]),
    {
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorId", "bodyText", at, "createdAt") VALUES ($1, $2, $3, $4, $5::"MessageDirection", $6::"MessageAudience", 'APP', 'USER', $7, 'Made-up words', now(), now())`,
      values: [newId(), T, thread, audience === 'PARTNER' ? P1 : null, audience === 'PARTNER' ? 'OUTBOUND' : 'INTERNAL_NOTE', audience, OFFICE],
    },
    { sql: `UPDATE "Thread" SET "lastMessageAt" = now() WHERE id = $1`, values: [thread] },
  ])
}
const approval = (id: string, recordType: string, recordId: string, kind: string) => ({
  sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalKind", 'Made-up: is it right?', now() + interval '5 days', 'OPEN', 1, now(), now())`,
  values: [id, T, companyA, recordType, recordId, P1, kind],
})

beforeAll(async () => {
  h = await startHarness('s3_order_page')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true }, // a ready default sender: else no sign-in code is mailed
    })
    const settings = await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true, version: true } })
    if (settings) await client.portalSettings.update({ where: { id: P1 }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  // The Buyer as the portal gives it (its capabilities by default, `Can approve` among them); the designer without `Can approve` (walk T5/T17).
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-approve'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const who of Object.keys(people) as Who[]) browsers[who] = await signedIn(people[who])
  await planted([{ sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, 's3.office@example.com', 'Made-up office person', 'ACTIVE', 'OFFICE')`, values: [OFFICE, T] }])
  A.sent = await sentOrder('buyer', 'Made-up: suits for March', 'Ciao,\nmade-up words of brand A')
  B.sent = await sentOrder('other', 'Made-up B order', 'Made-up words of brand B')
  A.so = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T]))[0]!.id
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  forgetProgress()
  await h?.close()
})

describe('PP-1 the message', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('their own words and lines on the Sent order, its first words on the list; another customer reads none of it', async () => {
    const { request } = await ok('buyer', 'GET', `/portal/order-requests/${A.sent}`)
    expect(request.message).toMatchObject({ subject: 'Made-up: suits for March', text: 'Ciao,\nmade-up words of brand A', lines: [{ words: 'Made-up suit, red' }], sentAt: expect.any(String), sentBy: { side: 'CUSTOMER', name: 'bea.buyer' }, files: [] })
    expect((await rowOf('buyer', A.sent)).snippet).toBe('Ciao, made-up words of brand A')
    expect((await call('other', 'GET', `/portal/order-requests/${A.sent}`)).status).toBe(404)
    expect(JSON.stringify(await rowsOf('other'))).not.toContain('brand A')
  })
})

describe('PP-2 not read', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a file and a message of the factory make the row bold; an internal note does not; opening it quiets it for that person only', async () => {
    await ok('buyer', 'POST', `/portal/sales-orders/${A.so}/seen`)
    expect((await rowOf('buyer', A.so)).unread).toBe(false)
    await factoryMessage(A.so, 'OFFICE')
    expect((await rowOf('buyer', A.so)).unread).toBe(false)
    await planted([factoryFile(A.so, 'made-up-page.pdf')])
    expect(await rowOf('buyer', A.so)).toMatchObject({ unread: true, news: { newFiles: 1 } })
    await factoryMessage(A.so, 'PARTNER')
    expect(await rowOf('buyer', A.so)).toMatchObject({ unread: true, news: { newFiles: 1, newMessages: expect.any(Number) } })
    expect(await ok('buyer', 'POST', `/portal/sales-orders/${A.so}/seen`)).toEqual({ marked: 1 })
    expect(await rowOf('buyer', A.so)).toMatchObject({ unread: false, news: { newFiles: 0 } })
    expect((await rowOf('designer', A.so)).unread).toBe(true)
  })

  it('a copy of another customer\'s file on their order is no news to them: not bold, not counted (the content wall)', async () => {
    await ok('buyer', 'POST', `/portal/sales-orders/${A.so}/seen`)
    const foreign = factoryFile(B.sent, 'made-up-of-brand-b.pdf')
    const copy = factoryFile(A.so, 'made-up-copy.pdf')
    await planted([
      foreign,
      { sql: `UPDATE "StoredFile" SET "recordType" = 'PortalOrderRequest', "partyId" = $2 WHERE id = $1`, values: [foreign.values[0], world.partyId] },
      copy,
      { sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [copy.values[0], foreign.values[0]] },
    ])
    expect(await rowOf('buyer', A.so)).toMatchObject({ unread: false, news: { newFiles: 0 } })
  })

  it('by hand, one and many; another customer marks nothing of it', async () => {
    expect(await ok('buyer', 'POST', '/portal/sales-orders/unread-many', { ids: [A.so, A.sent, B.sent] })).toEqual({ marked: 2 })
    expect((await rowOf('buyer', A.so)).unread).toBe(true)
    expect(await ok('buyer', 'POST', '/portal/sales-orders/seen-many', { ids: [A.so, A.sent] })).toEqual({ marked: 2 })
    expect(await ok('buyer', 'POST', `/portal/order-requests/${A.sent}/unread`)).toEqual({ marked: 1 })
    expect((await rowOf('buyer', A.sent)).unread).toBe(true)
    const walled = await call('other', 'POST', `/portal/sales-orders/${A.so}/seen`)
    const unknown = await call('other', 'POST', `/portal/sales-orders/${newId()}/seen`)
    expect([walled.status, walled.body.error.message]).toEqual([404, unknown.body.error.message])
    expect((await call('other', 'POST', `/portal/order-requests/${A.sent}/unread`)).status).toBe(404)
    expect(await ok('other', 'POST', '/portal/sales-orders/seen-many', { ids: [A.so, A.sent] })).toEqual({ marked: 0 })
    expect(await admin(`SELECT 1 FROM "OrderSeen" s JOIN "User" u ON u.id = s."personId" WHERE u.email = $1 AND (s."salesOrderId" = $2 OR s."requestId" = $3)`, [people.other, A.so, A.sent])).toEqual([])
  })
})

describe('PP-3 the one count', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const counts = async (who: Who): Promise<{ forYou: number; onOther: number }> => {
    const row = await rowOf(who, A.so)
    const { waits } = await orderOf(who, A.so)
    expect(row.waitCounts).toEqual({ forYou: waits.forYou.length, onOther: waits.onOther.length })
    return row.waitCounts
  }
  const others = async () => ({ rows: (await rowsOf('other')).map((row) => row.waitCounts), home: await homeOf('other') })

  it('a design to approve and a deposit to pay: +1 when asked (the deposit once its day comes), −1 when answered; the designer reads no deposit; B never moves', async () => {
    const before = { buyer: await counts('buyer'), designer: await counts('designer'), home: (await homeOf('buyer'))!, other: await others() }
    const [design, deposit] = [newId(), newId()]
    await planted([approval(design, 'SalesOrder', A.so, 'ARTWORK')])
    expect(await counts('buyer')).toEqual({ forYou: before.buyer.forYou + 1, onOther: before.buyer.onOther })
    expect(await homeOf('buyer')).toBe(before.home + 1)
    // End check (walk T5/T17): a person who may not answer it (no portal.approve) is not told the design is its turn.
    const withDesign = await counts('designer')
    expect(withDesign).toEqual(before.designer)
    await planted([{ sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 'EUR', 30000, CURRENT_DATE + 5, 'NONE', 'test.deposit.EU_B2B_VIES' FROM "SalesOrder" WHERE id = $2`, values: [deposit, A.so] }])
    // End check (walk T4): its day is ahead — later on Money, so not "your turn" yet; on its day it is.
    expect(await counts('buyer')).toEqual({ forYou: before.buyer.forYou + 1, onOther: before.buyer.onOther })
    await planted([{ sql: `UPDATE "DepositRequest" SET "dueDate" = CURRENT_DATE WHERE id = $1`, values: [deposit] }])
    expect(await counts('buyer')).toEqual({ forYou: before.buyer.forYou + 2, onOther: before.buyer.onOther })
    expect(await counts('designer')).toEqual(withDesign)
    expect(JSON.stringify((await orderOf('designer', A.so)).waits)).not.toContain(deposit)
    expect((await orderOf('designer', A.so)).waits.forYou.map((row: Json) => row.kind)).not.toEqual(expect.arrayContaining(['DEPOSIT']))
    expect(await others()).toEqual(before.other)
    await planted([
      { sql: `UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = now() WHERE id = $1`, values: [design] },
      { sql: `UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now() WHERE id = $1`, values: [deposit] },
    ])
    expect(await counts('buyer')).toEqual(before.buyer)
    expect(await homeOf('buyer')).toBe(before.home)
  })

  it('a counter-offer they must answer is for THEM, not "you asked"', async () => {
    const before = await counts('buyer')
    const chip = async (): Promise<number> => ((await rowOf('buyer', A.so)).waits as Json[]).find((wait) => wait.kind === 'ASKED')?.count ?? 0
    const asked = await chip()
    const [ask, offer] = [newId(), newId()]
    await planted([{ sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, status, "createdById") SELECT $1, "tenantId", "companyId", "partyId", id, 'CHANGE', 'OPEN', $3 FROM "SalesOrder" WHERE id = $2`, values: [ask, A.so, newId()] }])
    expect(await counts('buyer')).toEqual({ forYou: before.forYou, onOther: before.onOther + 1 })
    expect(await chip()).toBe(asked + 1)
    await planted([approval(offer, 'OrderChangeRequest', ask, 'COUNTER_OFFER'), { sql: `UPDATE "OrderChangeRequest" SET status = 'COUNTERED', "counterApprovalId" = $2, "counteredAt" = now(), "counteredById" = $3 WHERE id = $1`, values: [ask, offer, OFFICE] }])
    expect(await counts('buyer')).toEqual({ forYou: before.forYou + 1, onOther: before.onOther })
    expect(await chip()).toBe(asked)
    expect((await orderOf('buyer', A.so)).waits.forYou).toContainEqual(expect.objectContaining({ kind: 'COUNTER', door: { to: 'CHANGE_REQUEST', id: ask } }))
    await planted([{ sql: `UPDATE "OrderChangeRequest" SET status = 'REFUSED', "answeredAt" = now() WHERE id = $1`, values: [ask] }])
    expect(await counts('buyer')).toEqual(before)
  })
})

describe('PP-4 the picture', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('their own person by name, the office as "The factory"; the event is their party\'s alone, the file never in it', async () => {
    const page = factoryFile(A.so, 'made-up-picture.pdf')
    await planted([page])
    const { order } = await orderOf('buyer', A.so)
    await ok('buyer', 'POST', `/portal/sales-orders/${A.so}/picture`, { fileId: page.values[0], version: order.version })
    expect(await orderOf('buyer', A.so)).toMatchObject({ pictureSetBy: { side: 'CUSTOMER', name: 'bea.buyer' }, pictureSetAt: expect.any(String) })
    const [event] = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.picture_set' ORDER BY "occurredAt" DESC LIMIT 1`, [T])
    expect(event!.payload).toEqual({ orderId: A.so, number: 'SEED-SO-0002', partyId: P1 })
    expect(PARTNER_LIVE_EVENTS['sales_order.picture_set']).toMatchObject({ partyFrom: 'payload', fields: ['orderId'] })
    expect(EVENT_CATALOGUE.types()).toContain('sales_order.picture_set')
    await planted([{ sql: `UPDATE "SalesOrder" SET "pictureSetById" = $2 WHERE id = $1`, values: [A.so, OFFICE] }])
    const read = await orderOf('buyer', A.so)
    expect(read.pictureSetBy).toEqual({ side: 'FACTORY', name: 'The factory' })
    expect(JSON.stringify(read)).not.toContain('Made-up office person')
  })
})

// Next round 2026-12-18 (D3, walk T6): the page of a shipped order that never had a production part asked the production read, which
// 404s. The order read says `hasProduction` (production/brand/facts hasProductionPart — the production read's own rule), after the
// partner read: another customer's order is not found, with nothing of it.
describe('next round D3: the order read says whether the order has a production part', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('kept: yes; shipped without its production row: no, and the production read 404s; with its row: yes; brand B: not found', async () => {
    const [order] = await admin<{ id: string; status: string }>(`SELECT o.id, o.status FROM "SalesOrder" o WHERE o."tenantId" = $1 AND o."partyId" = $2 AND NOT EXISTS (SELECT 1 FROM "BrandOrderProduction" p WHERE p."salesOrderId" = o.id) ORDER BY o.number LIMIT 1`, [T, P1])
    expect(order, 'an order of P1 without a production row').toBeDefined()
    const statusTo = (status: string) => planted([{ sql: `UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, values: [order!.id, status] }])
    try {
      await statusTo('IN_PRODUCTION')
      expect((await orderOf('buyer', order!.id)).hasProduction).toBe(true)
      await statusTo('SHIPPED')
      forgetProgress()
      expect((await orderOf('buyer', order!.id)).hasProduction).toBe(false)
      expect((await call('buyer', 'GET', `/portal/production/${order!.id}`)).status).toBe(404)
      // A shipped order keeps its production row as history: then it has one, and the production read answers past the rule.
      await planted([
        {
          sql: `INSERT INTO "BrandOrderProduction" (id, "tenantId", "companyId", "partyId", "salesOrderId", key) SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, 'brand-production:' || o.id FROM "SalesOrder" o WHERE o.id = $2`,
          values: [newId(), order!.id],
        },
      ])
      expect((await orderOf('buyer', order!.id)).hasProduction).toBe(true)
      expect((await call('buyer', 'GET', `/portal/production/${order!.id}`)).status).not.toBe(404)
      // The brand wall: brand B's buyer finds no such order, and no word of its production.
      const other = await call('other', 'GET', `/portal/sales-orders/${order!.id}`)
      expect(other.status).toBe(404)
      expect(JSON.stringify(other.body)).not.toContain('hasProduction')
    } finally {
      await statusTo(order!.status)
    }
  })
})
