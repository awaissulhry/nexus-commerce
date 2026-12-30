import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant, type TestUser } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { proveKept } from '../../../platform/outbox/testing/worker'
import { emailSendHandler } from '../../../platform/email-out/outbound'
import { sendApproved } from '../po-approvals/approved-send'
import { orderGoes, orderGoesHandler } from './going'

/**
 * "Send the order" in one press on the local stack: a throwaway PostgreSQL 17 database from the migrations, the real app and office
 * sign-in, the FAKE mailbox and the worker's handler called as the worker calls it after the wait. What is asked for becomes an order, goes
 * by mail or by phone, and is taken back in time without anybody outside hearing it. Every name, number and price is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/purchasing/order-now`.
 */

let h: Harness
let walls: FastifyInstance
let buyer: Browser
let buyerUser: TestUser

const NS = 'order-now'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const lining = seedId('product:item:lining')
const liningGRY = seedId('product:item-colour:lining:GRY')
const FAKE_VAT = '12345670009'
const today = () => businessDate(new Date())
const place = { companyId: companyA, siteId: siteA1, supplierId: P2 }

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (): string => `order-now-${++counter}-${newId()}`
async function as(method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await buyer.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  // Orders, but may not see what things cost.
  blind: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view', 'purchasing.manage', 'purchasing.send'])] }),
  // Prepares orders, does not send them.
  helper: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view', 'purchasing.manage', 'money.cost'])] }),
  // A real person: the database keeps who approved a supplier.
  approver: () => ({ audience: 'office', tenantId: tenant, actorId: buyerUser.id, grants: [grant(['purchasing.view', 'purchasing.manage', 'purchasing.send', 'money.cost', 'parties.view', 'parties.manage', 'purchasing.suppliers.status'])] }),
  owner: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['approvals.view', 'approvals.rules.manage', 'money.cost'])] }),
  // Works in the other company only.
  elsewhere: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: ['tasks.manage'], companies: [seedId('company:B')], sites: 'all', parties: 'all' }] }),
  reader: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view'])] }),
  asker: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['tasks.manage'])] }),
  // The stock's page and the plan's count: every customer.
  stock: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['inventory.stock.view', 'inventory.adjust', 'planning.view', 'planning.run'])] }),
  always: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['planning.view', 'planning.items.manage'])] }),
  // Kept to this supplier: no customer.
  kept: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view'], [P2])] }),
}
const wall = async (session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> => {
  const answer = await walls.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key() }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json()
}

const eventsOf = async (type: string, subject: string) => admin<{ id: string; occurredAt: Date; payload: Json }>('SELECT id, "occurredAt", payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id', [type, subject])
const system = () => callerFor(h.database, systemContext(tenant, `test-order-now-${newId()}`))
const envelopeOf = (row: Json) =>
  ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload }) as Parameters<typeof fanOut>[1]
const statusOf = async (id: string) => (await admin<{ status: string }>(`SELECT status::text AS status FROM "PurchaseOrder" WHERE id = $1`, [id]))[0]!.status
/** The worker's job of an order's newest press, as it runs when the wait is over. */
async function goes(orderId: string) {
  const event = (await eventsOf('purchase_order.going', orderId)).at(-1)!
  return orderGoes(system(), { eventId: event.id, occurredAt: event.occurredAt.toISOString(), payload: event.payload })
}
/** Somebody asks for grey lining. */
async function ask(quantity = '12'): Promise<Json> {
  return (await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: lining, itemColourId: liningGRY, quantity, uom: 'M', needDate: addDays(today(), 20), reason: 'For the winter run (made-up).' }, 201)).request
}
const requestOf = async (id: string) => (await admin<{ status: string; line: string | null; version: number }>(`SELECT status::text AS status, "purchaseOrderLineId" AS line, version FROM "PurchaseRequest" WHERE id = $1`, [id]))[0]!
const press = (asked: Json, how: string, over: Json = {}) => ({ ...place, lines: [{ request: { kind: 'ASKED', id: asked.id, version: asked.version }, quantity: '20', uom: 'M', unitPrice: '3.10' }], needDate: addDays(today(), 20), how, ...over })

beforeAll(async () => {
  h = await startHarness('order_now')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     VALUES ($1, $2, $3, 'CONVERSATION', 'mail.seed-a.example.com', 'acquisti@mail.seed-a.example.com', 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $4, 'SUCCESS', 'SUCCESS', true)`,
    [newId(), tenant, companyA, ses],
  )
  await admin(`UPDATE "Company" SET "vatNumber" = $2, "fiscalCode" = $3, "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA, `IT${FAKE_VAT}`, FAKE_VAT])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  buyerUser = await addUser(h, seedTenant, { email: 'berta.buyer@seed-a.example.com', role: 'buyer' })
  buyer = new Browser(h.app)
  expect((await buyer.signIn(NS, buyerUser.email, buyerUser.password)).status).toBe(200)
  await enrolTotp(h, buyer)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('the window', () => {
  it('fills in the number, the day and the way; a price only for who may see costs', async () => {
    const asked = await ask()
    const body = { ...place, requests: [{ kind: 'ASKED', id: asked.id }] }
    const seen = await as('POST', '/purchasing/order-now/window', body)
    expect(seen).toMatchObject({ supplier: { id: P2 }, mail: { ready: true, why: null }, contact: { email: expect.stringContaining('@') }, held: [], lines: [{ request: { kind: 'ASKED', id: asked.id, version: asked.version }, uom: expect.any(String), quantity: expect.any(String), askedBy: expect.any(String), orders: [] }] })
    expect(seen.lines[0]).toHaveProperty('unitPrice')
    const blind = await wall('blind', 'POST', '/purchasing/order-now/window', body)
    expect(JSON.stringify(blind)).not.toMatch(/unitPrice|expectedAmount|netAmount/)
    await wall('reader', 'POST', '/purchasing/order-now/window', body, 403)
    const things = await as('GET', `/purchasing/order-now/things?companyId=${companyA}&supplierId=${P2}`)
    expect(things.things.length).toBeGreaterThan(0)
  })

  it('finds a material nobody sells us yet, for a supplier who never sold it', async () => {
    const bare = newId()
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-PATCH-1', 'name', 'Seed patch, round', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1', 'defaultSupplierId', NULL, 'supplierArticleCode', NULL))).* FROM "Item" i WHERE i.id = $2`, [bare, lining])
    const found = await as('GET', `/purchasing/order-now/things?companyId=${companyA}&supplierId=${P2}&q=round`)
    expect(found.things).toMatchObject([{ item: { id: bare, code: 'SEED-PATCH-1' }, colour: null, uom: 'PCS', sold: false }])
    // A page that knows the thing asks for that one, whatever else has its code in the name.
    expect((await as('GET', `/purchasing/order-now/things?companyId=${companyA}&supplierId=${P2}&itemId=${bare}`)).things).toEqual(found.things)
  })

  it('proposes a day the supplier can keep: the need, else the first day they can bring it, and says when it is needed', async () => {
    // Nobody knows how long it takes, and nothing is needed: no day is proposed, least of all today.
    await admin(`UPDATE "Party" SET "leadTimeDays" = NULL WHERE id = $1`, [P2])
    expect(await as('POST', '/purchasing/order-now/window', { ...place, requests: [] })).toMatchObject({ needDate: null, neededOn: null, usualDays: null })
    await admin(`UPDATE "Party" SET "leadTimeDays" = 14 WHERE id = $1`, [P2])
    const empty = await as('POST', '/purchasing/order-now/window', { ...place, requests: [] })
    expect(empty).toMatchObject({ needDate: addDays(today(), empty.usualDays ?? 0), neededOn: null, usualDays: 14 })
    const days = { request: async (inDays: number) => (await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: lining, itemColourId: liningGRY, quantity: '3', uom: 'M', needDate: addDays(today(), inDays), reason: 'Made-up need.' }, 201)).request }
    const soon = await days.request(1)
    const hurry = await as('POST', '/purchasing/order-now/window', { ...place, requests: [{ kind: 'ASKED', id: soon.id }] })
    expect(hurry).toMatchObject({ neededOn: addDays(today(), 1), needDate: addDays(today(), hurry.usualDays) })
    const later = await days.request(90)
    const calm = await as('POST', '/purchasing/order-now/window', { ...place, requests: [{ kind: 'ASKED', id: later.id }] })
    expect(calm).toMatchObject({ neededOn: addDays(today(), 90), needDate: addDays(today(), 90) })
    // Days they are closed do not count: four of them, four days later.
    const calendar = newId()
    await admin(`INSERT INTO "WorkCalendar" (id, "tenantId", scope, "companyId", "partyId", name, "timeZone") SELECT $1, $2, 'SUPPLIER', "companyId", id, 'Seed supplier calendar', 'Europe/Rome' FROM "Party" WHERE id = $3`, [calendar, tenant, P2])
    for (const ahead of [2, 3, 4, 5]) await admin(`INSERT INTO "CalendarDay" (id, "tenantId", "calendarId", date, kind, name) VALUES ($1, $2, $3, $4::date, 'CLOSURE', 'Made-up closed day')`, [newId(), tenant, calendar, addDays(today(), ahead)])
    expect((await as('POST', '/purchasing/order-now/window', { ...place, requests: [{ kind: 'ASKED', id: soon.id }] })).needDate).toBe(addDays(today(), hurry.usualDays + 4))
    await admin(`DELETE FROM "CalendarDay" WHERE "calendarId" = $1`, [calendar])
  })
})

describe('one press', () => {
  it('makes a draft with the numbers of the window and tells the worker; taken back in time, the thing is on the list again and nobody was told', async () => {
    const asked = await ask()
    const mails = h.ses.mails.length
    const pressed = await as('POST', '/purchasing/order-now', press(asked, 'MAIL', { note: 'The grey ones first (made-up).' }), 201)
    expect(pressed).toMatchObject({ order: { status: 'DRAFT', number: expect.any(String) }, going: { how: 'MAIL', goesAt: expect.any(String) }, waitsForYes: null, chat: null })
    const line = (await admin(`SELECT quantity::text AS quantity, uom::text AS uom, "unitPrice"::text AS price FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1`, [pressed.order.id]))[0]
    expect(line).toEqual({ quantity: '20.0000', uom: 'M', price: '3.100000' })
    expect((await requestOf(asked.id)).status).toBe('CONVERTED')
    // The person who asked hears it only when the order went.
    expect((await eventsOf('purchase_requests.status_changed', asked.id)).map((event) => event.payload.to)).toEqual([])

    const back = await as('POST', `/purchasing/orders/${pressed.order.id}/back`, { back: 'LIST' })
    expect(back).toMatchObject({ order: { status: 'CANCELLED' }, back: 'LIST', things: 1 })
    expect(await requestOf(asked.id)).toMatchObject({ status: 'OPEN', line: null })
    expect(await goes(pressed.order.id)).toBe('SETTLED')
    expect(await statusOf(pressed.order.id)).toBe('CANCELLED')
    expect(h.ses.mails.length).toBe(mails)
    // It can be ordered again: forward after back.
    const again = await as('POST', '/purchasing/order-now', press({ id: asked.id, version: (await requestOf(asked.id)).version }, 'PHONE'), 201)
    expect(await goes(again.order.id)).toBe('SENT')
    expect((await requestOf(asked.id)).status).toBe('CONVERTED')
  })

  it('by mail: it leaves after the wait with the word and the link, names no customer order, and the person who asked hears it', async () => {
    const asked = await ask()
    const pressed = await as('POST', '/purchasing/order-now', press(asked, 'MAIL', { note: 'The grey ones first (made-up).' }), 201)
    expect(await goes(pressed.order.id)).toBe('SENT')
    expect(await statusOf(pressed.order.id)).toBe('SENT')
    const mail = textOf(h.ses.mails.at(-1)!.raw)
    expect(mail).toContain(pressed.order.number)
    expect(mail).toContain('The grey ones first (made-up).')
    expect(mail).toContain('#token=')
    expect(mail).not.toContain('SEED-SO-')
    expect((await eventsOf('purchase_requests.status_changed', asked.id)).map((event) => event.payload.to)).toEqual(['CONVERTED'])
    // The same job once more sends nothing twice.
    const mails = h.ses.mails.length
    expect(await goes(pressed.order.id)).toBe('SETTLED')
    expect(h.ses.mails.length).toBe(mails)
    // Too late: the order is named, with where to change it.
    const late = await as('POST', `/purchasing/orders/${pressed.order.id}/back`, { back: 'LIST' }, 409)
    expect(late.error.issues[0]).toMatchObject({ path: `stands/PurchaseOrder/${pressed.order.id}`, label: pressed.order.number })
  })

  it('by phone and by WhatsApp nothing leaves the app; WhatsApp gets the text in the supplier\'s language, without a price', async () => {
    const mails = h.ses.mails.length
    const phone = await as('POST', '/purchasing/order-now', press(await ask(), 'PHONE'), 201)
    expect(await goes(phone.order.id)).toBe('SENT')
    const chat = await as('POST', '/purchasing/order-now', press(await ask(), 'WHATSAPP'), 201)
    expect(chat.chat.text).toContain(chat.order.number)
    expect(chat.chat.text).not.toMatch(/3[.,]10|SEED-SO-/)
    expect(await goes(chat.order.id)).toBe('SENT')
    // The tab was closed before the text was sent: the same text once more, as long as nobody answered; an order by phone has none.
    expect((await as('GET', `/purchasing/orders/${chat.order.id}/chat`)).text).toBe(chat.chat.text)
    await as('GET', `/purchasing/orders/${phone.order.id}/chat`, undefined, 409)
    expect(((await as('GET', '/purchasing/ordered')).orders as Json[]).filter((row) => [chat.order.id, phone.order.id].includes(row.id)).map((row) => [row.id === chat.order.id, row.chat]).sort()).toEqual([[false, false], [true, true]])
    expect(h.ses.mails.length).toBe(mails)
    expect(await admin(`SELECT "confirmBy", "confirmLinkId" FROM "PurchaseOrder" WHERE id = ANY($1::uuid[])`, [[phone.order.id, chat.order.id]])).toEqual([
      { confirmBy: null, confirmLinkId: null },
      { confirmBy: null, confirmLinkId: null },
    ])
  })

  it('our own company has no numbers for the paper: each one it lacks is named at its field, also for an order by phone', async () => {
    await admin(`UPDATE "Company" SET "vatNumber" = NULL, "fiscalCode" = NULL, "reaNumber" = NULL WHERE id = $1`, [companyA])
    try {
      const { error } = await as('POST', '/purchasing/order-now', press(await ask(), 'PHONE'), 409)
      expect((error.issues as Json[]).map((issue) => issue.path)).toEqual(['companyId', 'company/vatNumber', 'company/fiscalCode', 'company/rea'])
    } finally {
      await admin(`UPDATE "Company" SET "vatNumber" = $2, "fiscalCode" = $3, "reaNumber" = '0000001' WHERE id = $1`, [companyA, `IT${FAKE_VAT}`, FAKE_VAT])
    }
  })

  it('a thing without a price asks for a yes first, then goes "as agreed"', async () => {
    const asked = await ask()
    const body = press(asked, 'PHONE')
    body.lines[0]!.unitPrice = null as never
    const refused = await as('POST', '/purchasing/order-now', body, 409)
    expect(refused.error.issues.map((issue: Json) => issue.path)).toEqual(['override/LINE_NOT_PRICED'])
    expect((await requestOf(asked.id)).status).toBe('OPEN')
    const pressed = await as('POST', '/purchasing/order-now', { ...body, override: { reason: 'Price as agreed (made-up).', codes: ['LINE_NOT_PRICED'] } }, 201)
    expect(await goes(pressed.order.id)).toBe('SENT')
  })

  it('saved for later it waits as a draft; from there it goes with the same Undo and stays a draft when taken back', async () => {
    const saved = await as('POST', '/purchasing/order-now', { ...place, lines: [{ itemId: lining, itemColourId: liningGRY, quantity: '5', uom: 'M' }], needDate: addDays(today(), 9), how: 'LATER' }, 201)
    expect(saved).toMatchObject({ order: { status: 'DRAFT' }, going: null })
    const going = await as('POST', `/purchasing/orders/${saved.order.id}/go`, { version: saved.order.version, how: 'PHONE', override: { reason: 'Price as agreed (made-up).', codes: ['LINE_NOT_PRICED'] } })
    expect(going.going.how).toBe('PHONE')
    expect(await as('POST', `/purchasing/orders/${saved.order.id}/back`, { back: 'DRAFT' })).toMatchObject({ order: { status: 'DRAFT' }, back: 'DRAFT' })
    expect(await goes(saved.order.id)).toBe('SETTLED')
    expect(await statusOf(saved.order.id)).toBe('DRAFT')
    // Changed by somebody in those seconds: it does not go, and the person who pressed is told on its conversation.
    const order = (await as('GET', `/purchasing/orders/${saved.order.id}`)).order
    await as('POST', `/purchasing/orders/${saved.order.id}/go`, { version: order.version, how: 'PHONE', override: { reason: 'Price as agreed (made-up).', codes: ['LINE_NOT_PRICED'] } })
    await admin(`UPDATE "PurchaseOrder" SET version = version + 1 WHERE id = $1`, [saved.order.id])
    expect(await goes(saved.order.id)).toBe('HELD')
    expect(await eventsOf('purchase_order.going_held', saved.order.id)).toHaveLength(1)
  })

  it('REFUSED at the wait: the person is closed, or loses the right, before it goes: nothing is sent and a colleague who may send is told', async () => {
    const mails = h.ses.mails.length
    const colleague = await addUser(h, { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }, { email: 'carla.colleague@seed-a.example.com', role: 'buyer' })
    const mentioned = async (orderId: string) =>
      (await admin<{ userId: string }>(`SELECT m."userId" FROM "MessageMention" m JOIN "Message" s ON s.id = m."messageId" JOIN "Thread" t ON t.id = s."threadId" WHERE t."recordId" = $1`, [orderId])).map((row) => row.userId)
    const people = [
      { off: `UPDATE "User" SET status = 'SUSPENDED' WHERE id = $1`, on: `UPDATE "User" SET status = 'ACTIVE' WHERE id = $1` },
      { off: `UPDATE "RoleAssignment" SET "validTo" = now() - interval '1 minute', "validFrom" = now() - interval '2 days' WHERE "userId" = $1`, on: `UPDATE "RoleAssignment" SET "validTo" = NULL WHERE "userId" = $1` },
    ]
    for (const person of people) {
      const pressed = await as('POST', '/purchasing/order-now', press(await ask(), 'MAIL'), 201)
      await admin(person.off, [buyerUser.id])
      try {
        expect(await goes(pressed.order.id)).toBe('HELD')
      } finally {
        await admin(person.on, [buyerUser.id])
      }
      expect(await statusOf(pressed.order.id)).toBe('DRAFT')
      expect((await eventsOf('purchase_order.going_held', pressed.order.id)).map((event) => event.payload.codes)).toEqual([['PERSON_MAY_NOT']])
      expect(await mentioned(pressed.order.id)).toEqual([colleague.id])
      // Their notice says who and what, in their own language; the note says why, in the company's.
      const [told] = await admin<{ says: Json }>(`SELECT payload->'says' AS says FROM "OutboxEvent" WHERE type = 'thread.user_mentioned' AND payload->>'recordId' = $1`, [pressed.order.id])
      expect(told!.says).toEqual({ key: 'notifications.purchasing.notGone', supplier: expect.stringMatching(/\S/) })
      const [row] = await admin<Json>(`SELECT * FROM "OutboxEvent" WHERE type = 'thread.user_mentioned' AND payload->>'recordId' = $1`, [pressed.order.id])
      expect(await fanOut(system(), envelopeOf(row!))).toBe(1)
      expect(await admin(`SELECT "userId", category, "messageKey", params->>'supplier' AS supplier FROM "Notification" WHERE "recordId" = $1`, [pressed.order.id])).toEqual([{ userId: colleague.id, category: 'MENTION', messageKey: 'notifications.purchasing.notGone', supplier: told!.says.supplier }])
      // It asks for a step: looking at the note does not end it, the order's going does.
      const waits = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'notifications.purchasing.notGone' AND "doneAt" IS NULL`, [pressed.order.id]))[0]!.n
      expect(await waits()).toBe(1)
      const [why] = await admin<{ bodyText: string }>(`SELECT s."bodyText" FROM "Message" s JOIN "Thread" t ON t.id = s."threadId" WHERE t."recordId" = $1 AND s."authorKind" = 'SYSTEM' AND s.direction = 'INTERNAL_NOTE' ORDER BY s."createdAt" DESC LIMIT 1`, [pressed.order.id])
      expect(why!.bodyText).toMatch(/^L'ordine PO-\S+ non è partito per il fornitore: .+ ha premuto "Invia" e non può più inviare ordini\./)
      // The colleague's list shows it as not sent: the buyer (or they) sends it from there.
      expect((await as('GET', '/purchasing/ordered')).orders.find((row: Json) => row.id === pressed.order.id)?.state).toBe('NOT_SENT')
      // Somebody cancels it: nothing is to be done any more, and the notice is over by itself.
      const { version } = (await as('GET', `/purchasing/orders/${pressed.order.id}`)).order
      await as('POST', `/purchasing/orders/${pressed.order.id}/cancel`, { version, reason: 'Not needed any more' })
      const [cancelled] = await admin<Json>(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type = 'purchase_order.cancelled'`, [pressed.order.id])
      await fanOut(system(), envelopeOf(cancelled!))
      expect(await waits()).toBe(0)
    }
    expect(h.ses.mails.length).toBe(mails)
  })

  it('REFUSED: who may only prepare lets nothing go, a reader makes nothing, a day that is past', async () => {
    const asked = await ask()
    await wall('helper', 'POST', '/purchasing/order-now', press(asked, 'MAIL'), 403)
    await wall('reader', 'POST', '/purchasing/order-now', press(asked, 'LATER'), 403)
    await as('POST', '/purchasing/order-now', press(asked, 'MAIL', { needDate: addDays(today(), -1) }), 400)
    // A person who may not see costs sends no price.
    await wall('blind', 'POST', '/purchasing/order-now', press(asked, 'PHONE'), 403)
    expect((await wall('helper', 'POST', '/purchasing/order-now', press(asked, 'LATER'), 201)).going).toBeNull()
  })

  it('the database lets a request open again only while its line is on a draft or a cancelled order', async () => {
    const asked = await ask()
    const pressed = await as('POST', '/purchasing/order-now', press(asked, 'PHONE'), 201)
    expect(await goes(pressed.order.id)).toBe('SENT')
    await expect(admin(`UPDATE "PurchaseRequest" SET status = 'OPEN', "convertedAt" = NULL, "convertedById" = NULL, "purchaseOrderLineId" = NULL WHERE id = $1`, [asked.id])).rejects.toThrow(/opens again only while/)
  })
})

describe('what a person asked for never vanishes with the order', () => {
  const told = async (id: string) => (await eventsOf('purchase_requests.status_changed', id)).map((event) => event.payload.to)
  const versionOf = async (id: string) => (await admin<{ version: number }>(`SELECT version FROM "PurchaseOrder" WHERE id = $1`, [id]))[0]!.version
  const cancel = async (id: string) => as('POST', `/purchasing/orders/${id}/cancel`, { version: await versionOf(id), reason: 'Not from them (made-up).' })

  it('while a rule still asks a yes the asker hears nothing; cancelled then, it is to buy again; sent after the yes, they hear it once', async () => {
    const [role] = await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'finance'`, [tenant])
    const rule = (await wall('owner', 'POST', '/approvals/rules', { kind: 'PURCHASE_ORDER', companyId: companyA, name: 'Every order (made-up)', condition: { combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gt', value: '1' }] }, approver: { roleId: role!.id }, sequence: 5, dueHours: 24 }, 201)).rule
    const on = (await wall('owner', 'PUT', `/approvals/rules/${rule.id}`, { version: rule.version, active: true })).rule
    try {
      const asked = await ask()
      const waits = await as('POST', '/purchasing/order-now', press(asked, 'MAIL'), 201)
      expect(await goes(waits.order.id)).toBe('ASKED')
      expect(await statusOf(waits.order.id)).toBe('PENDING_APPROVAL')
      expect(await told(asked.id)).toEqual([])
      await cancel(waits.order.id)
      expect(await requestOf(asked.id)).toMatchObject({ status: 'OPEN', line: null })

      // The other way: the yes comes, the worker sends it, and only then the asker hears it, once.
      const second = await ask()
      const goesLater = await as('POST', '/purchasing/order-now', press(second, 'MAIL'), 201)
      expect(await goes(goesLater.order.id)).toBe('ASKED')
      const colleague = await addUser(h, { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }, { email: 'fiona.finance@seed-a.example.com', role: 'finance' })
      const finance = new Browser(h.app)
      expect((await finance.signIn(NS, colleague.email, colleague.password)).status).toBe(200)
      await enrolTotp(h, finance)
      const [task] = await admin<{ id: string }>(`SELECT id FROM "ApprovalTask" WHERE "recordId" = $1 AND status = 'PENDING'`, [goesLater.order.id])
      const seen = (await finance.send('GET' as 'POST', `/approvals/tasks/${task!.id}`)).body as Json
      const yes = await finance.send('POST', `/approvals/tasks/${task!.id}/approve`, { version: seen.task.version, comment: 'Yes (made-up).' }, { headers: { 'idempotency-key': key() } })
      expect(yes.status, JSON.stringify(yes.body)).toBe(200)
      expect(await told(second.id)).toEqual([])
      const event = (await eventsOf('purchase_order.approved', goesLater.order.id)).at(-1)!
      expect(await sendApproved(system(), { eventId: newId(), payload: event.payload })).toBe('SENT')
      expect(await told(second.id)).toEqual(['CONVERTED'])
      expect(await sendApproved(system(), { eventId: newId(), payload: event.payload })).toBe('SETTLED')
      expect(await told(second.id)).toEqual(['CONVERTED'])
    } finally {
      await wall('owner', 'PUT', `/approvals/rules/${rule.id}`, { version: on.version, active: false })
    }
  })

  it('declined by the supplier, or sent and called off: it is to buy again', async () => {
    for (const declined of [true, false]) {
      const asked = await ask()
      const pressed = await as('POST', '/purchasing/order-now', press(asked, 'PHONE'), 201)
      expect(await goes(pressed.order.id)).toBe('SENT')
      expect(await told(asked.id)).toEqual(['CONVERTED'])
      if (declined) await admin(`UPDATE "PurchaseOrder" SET status = 'DECLINED', "declinedAt" = now(), "declineReason" = 'They have none (made-up).', version = version + 1 WHERE id = $1`, [pressed.order.id])
      await cancel(pressed.order.id)
      expect(await requestOf(asked.id)).toMatchObject({ status: 'OPEN', line: null })
      expect(await told(asked.id)).toEqual(['CONVERTED', 'OPEN'])
    }
  })

  it('only its line is cancelled on an order that goes on: that one is to buy again, the other stays ordered', async () => {
    const [stays, leaves] = [await ask(), await ask('7')]
    const lineFor = (asked: Json, quantity: string) => ({ request: { kind: 'ASKED', id: asked.id, version: asked.version }, quantity, uom: 'M', unitPrice: '3.10' })
    const pressed = await as('POST', '/purchasing/order-now', press(stays, 'PHONE', { lines: [lineFor(stays, '20'), lineFor(leaves, '7')] }), 201)
    expect(await goes(pressed.order.id)).toBe('SENT')
    const [kept, gone] = [(await requestOf(stays.id)).line!, (await requestOf(leaves.id)).line!]
    expect(kept).not.toBe(gone)
    // While the line is still ordered the database keeps it so.
    const byHand = `UPDATE "PurchaseRequest" SET status = 'OPEN', "convertedAt" = NULL, "convertedById" = NULL, "purchaseOrderLineId" = NULL WHERE id = $1`
    await expect(admin(byHand, [leaves.id])).rejects.toThrow(/opens again only while/)
    await as('POST', `/purchasing/orders/${pressed.order.id}/lines/cancel`, { version: await versionOf(pressed.order.id), lineIds: [gone], reason: 'They have only one of the two (made-up).' })
    expect(await requestOf(leaves.id)).toMatchObject({ status: 'OPEN', line: null })
    expect(await told(leaves.id)).toEqual(['CONVERTED', 'OPEN'])
    expect(await requestOf(stays.id)).toMatchObject({ status: 'CONVERTED', line: kept })
    expect(await told(stays.id)).toEqual(['CONVERTED'])
    // It is bought again as any other, and the first order's own end does not touch it.
    const again = await as('POST', '/purchasing/order-now', press({ id: leaves.id, version: (await requestOf(leaves.id)).version }, 'PHONE'), 201)
    expect(await goes(again.order.id)).toBe('SENT')
    await cancel(pressed.order.id)
    expect(await requestOf(stays.id)).toMatchObject({ status: 'OPEN', line: null })
    expect((await requestOf(leaves.id)).status).toBe('CONVERTED')
  })
})

describe('something that is not in the list of materials', () => {
  it('is asked for in words; the buyer names the material, then it is ordered as any other', async () => {
    await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: null, quantity: '4', uom: 'PCS', needDate: addDays(today(), 5), reason: 'One tin left (made-up).' }, 400)
    const asked = (await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: null, description: 'Glue for patches (made-up)', quantity: '4', uom: 'PCS', needDate: addDays(today(), 5), reason: 'One tin left (made-up).' }, 201)).request
    expect(asked).toMatchObject({ item: null, description: 'Glue for patches (made-up)', status: 'OPEN' })
    const before = await as('GET', '/purchasing/buying/counts')
    await wall('reader', 'POST', `/purchasing/ask-to-buy/${asked.id}/material`, { version: asked.version, itemId: lining, itemColourId: liningGRY, uom: 'M' }, 403)
    const named = (await as('POST', `/purchasing/ask-to-buy/${asked.id}/material`, { version: asked.version, itemId: lining, itemColourId: liningGRY, uom: 'M', quantity: '4' })).request
    expect(named).toMatchObject({ item: { id: lining }, description: 'Glue for patches (made-up)', uom: 'M' })
    expect((await as('GET', '/purchasing/buying/counts')).toBuy).toBe(before.toBuy)
    await as('POST', `/purchasing/ask-to-buy/${asked.id}/material`, { version: named.version, itemId: lining, uom: 'M' }, 409)
  })
})

describe('the tab "Ordered"', () => {
  it('says what waits for whom and what comes when; no money without the cost right, no order of a customer the reader does not reach', async () => {
    const list = await as('GET', '/purchasing/ordered')
    const phone = list.orders.find((row: Json) => row.state === 'WAITS_THEM' && !row.mailed)
    expect(phone).toMatchObject({ things: 1, first: [{ name: expect.any(String), quantity: '20.0000', uom: 'M' }], comes: { from: 'WANTED' }, daysLate: 0, waiting: expect.any(Array) })
    expect(list.orders.some((row: Json) => row.state === 'WAITS_THEM' && row.mailed && row.answerBy)).toBe(true)
    expect(list.orders.some((row: Json) => row.state === 'NOT_SENT')).toBe(true)
    expect(list.orders[0]).toHaveProperty('netAmount')
    expect(list.orders.every((row: Json) => !['CANCELLED', 'CLOSED', 'RECEIVED'].includes(row.status))).toBe(true)
    const reader = await wall('reader', 'GET', '/purchasing/ordered')
    expect(JSON.stringify(reader)).not.toContain('netAmount')
    const kept = await wall('kept', 'GET', '/purchasing/ordered')
    expect(kept.orders.length).toBeGreaterThan(0)
    expect(kept.orders.every((row: Json) => row.waiting === null)).toBe(true)
  })

  it('what came whole stays in sight for two weeks: it waits for its test, and for the invoice of the supplier', async () => {
    const [receipt] = await admin<{ id: string; order: string }>(`SELECT r.id, r."purchaseOrderId" AS "order" FROM "GoodsReceipt" r JOIN "GoodsReceiptLine" l ON l."receiptId" = r.id JOIN "Lot" t ON t."receiptLineId" = l.id WHERE r."tenantId" = $1 AND r."purchaseOrderId" IS NOT NULL AND r.status = 'POSTED' LIMIT 1`, [tenant])
    const setDay = async (days: number, quality: string, note: string | null = null) => {
      await h.db.admin.query('BEGIN')
      await h.db.admin.query('SET LOCAL session_replication_role = replica')
      await h.db.admin.query(`UPDATE "GoodsReceipt" SET "postedAt" = now() - make_interval(days => $2) WHERE "purchaseOrderId" = $1`, [receipt!.order, days])
      await h.db.admin.query(`UPDATE "PurchaseOrder" SET status = 'RECEIVED' WHERE id = $1`, [receipt!.order])
      await h.db.admin.query(`UPDATE "Lot" SET "qualityStatus" = $2::"LotQualityStatus", "qualityNote" = $3 WHERE "receiptLineId" IN (SELECT l.id FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" r ON r.id = l."receiptId" WHERE r."purchaseOrderId" = $1)`, [receipt!.order, quality, note])
      await h.db.admin.query('COMMIT')
    }
    await setDay(2, 'QUARANTINE')
    const mine = async (answer: Json) => (answer.came as Json[]).find((row) => row.id === receipt!.order)
    expect(await mine(await as('GET', '/purchasing/ordered'))).toMatchObject({ waitsTest: true, invoice: expect.any(Boolean), cameOn: addDays(today(), -2), things: expect.any(Number) })
    // Who does not read supplier invoices is not told of one.
    expect(await mine(await wall('reader', 'GET', '/purchasing/ordered'))).toMatchObject({ waitsTest: true, invoice: null })
    // Bad goods wait for no test.
    await setDay(2, 'BLOCKED', 'Made-up fault')
    expect(await mine(await as('GET', '/purchasing/ordered'))).toMatchObject({ waitsTest: false })
    await setDay(20, 'RELEASED')
    expect(await mine(await as('GET', '/purchasing/ordered'))).toBeUndefined()
  })

  it('names the colleagues who may order, for a person who asks one of them', async () => {
    const { people } = await wall('asker', 'GET', `/purchasing/who-may?act=BUY&companyId=${companyA}`)
    expect(people.map((person: Json) => person.id)).toContain(buyerUser.id)
    // The people of a company are named only to who works there.
    await wall('elsewhere', 'GET', `/purchasing/who-may?act=BUY&companyId=${companyA}`, undefined, 403)
    expect((await wall('asker', 'GET', `/purchasing/who-may?act=SALES&companyId=${companyA}`)).people.map((person: Json) => person.id)).not.toContain(buyerUser.id)
  })
})

describe('what is still to buy has one answer', { timeout: 180_000 }, () => {
  const ZIP = newId()
  /** Straight into the rows, past the triggers: only what no page can do. */
  const replica = async (sql: string, values: unknown[]) => {
    await h.db.admin.query('BEGIN')
    await h.db.admin.query('SET LOCAL session_replication_role = replica')
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  }
  const count = () => wall('stock', 'POST', '/planning/runs', { siteId: siteA1 }, 201)
  const queue = async () => as('GET', '/purchasing/requests?status=OPEN&limit=500')
  const listed = async (): Promise<Json[]> => (await queue()).requests.filter((row: Json) => row.item.id === ZIP)
  const stock = async (): Promise<Json> => wall('stock', 'GET', `/inventory/now/item?siteId=${siteA1}&itemId=${ZIP}`)
  const cover = async (): Promise<Json> => (await stock()).cover
  const order = (row: Json, how: string) => as('POST', '/purchasing/order-now', { ...place, lines: [{ request: { kind: row.kind, id: row.refId, version: row.version }, quantity: row.quantity, uom: row.uom, unitPrice: '1.20' }], needDate: addDays(today(), 40), how }, 201)
  /** The order goes away and the app counts again: the thing is to buy as before. */
  const gone = async (orderId: string) => {
    await replica(`UPDATE "PurchaseOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up.' WHERE id = $1`, [orderId])
    await count()
  }

  beforeAll(async () => {
    // A zip on the released list of the seed's jacket and on its open work order, three for each piece; nobody has one.
    const line = newId()
    const workOrder = seedId('production:work-order:WO-0001')
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-ZIP-60', 'name', 'Seed zip black, 60 cm', 'kind', 'TRIM', 'tracking', 'NONE', 'baseUom', 'PCS', 'purchaseUom', 'PCS', 'purchaseFactor', '1', 'consumptionUom', 'PCS', 'consumptionFactor', '1', 'standardCost', '1.2', 'defaultSupplierId', $3::text, 'minOrderQty', NULL, 'orderMultiple', NULL))).* FROM "Item" i WHERE i.id = $2`, [ZIP, lining, P2])
    await replica(
      `INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(b) || jsonb_build_object('id', $1::text, 'seq', 90, 'itemId', $2::text, 'itemColourId', NULL, 'qty', '3', 'uom', 'PCS', 'wastagePct', '0', 'colourDependent', false, 'sizeDependent', false, 'placement', 'Front'))).* FROM "BomLine" b WHERE b.id = (SELECT "bomLineId" FROM "WorkOrderMaterial" WHERE "workOrderId" = $3 AND "itemId" = $4 LIMIT 1)`,
      [line, ZIP, workOrder, lining],
    )
    await replica(
      `INSERT INTO "WorkOrderMaterial" SELECT (jsonb_populate_record(NULL::"WorkOrderMaterial", to_jsonb(m) || jsonb_build_object('id', gen_random_uuid()::text, 'bomLineId', $1::text, 'itemId', $2::text, 'itemColourId', NULL, 'quantity', (3 * s.quantity)::text, 'baseQuantity', (3 * s.quantity)::text, 'uom', 'PCS'))).* FROM "WorkOrderMaterial" m JOIN "WorkOrderSize" s ON s.id = m."workOrderSizeId" WHERE m."workOrderId" = $3 AND m."itemId" = $4`,
      [line, ZIP, workOrder, lining],
    )
    await count()
  }, 180_000)

  it('ordered for a day after the need it is on its way: no page asks for it again, also when the app counted once more', async () => {
    const [row, ...others] = await listed()
    const before = await cover()
    expect(others).toEqual([])
    expect(Number(before.toBuy)).toBeGreaterThan(0)
    expect(row).toMatchObject({ kind: 'PLAN', hold: null, quantity: before.toBuy, cover: { toBuy: before.toBuy }, plan: { toBuy: before.toBuy } })
    const seen = await as('POST', '/purchasing/order-now/window', { ...place, requests: [{ kind: 'PLAN', id: row!.refId }] })
    expect(seen.lines).toMatchObject([{ quantity: before.toBuy }])
    const pressed = await order(row!, 'PHONE')
    expect(await goes(pressed.order.id)).toBe('SENT')
    expect(await listed()).toEqual([])
    await count()
    const after = await queue()
    expect(after.requests.filter((entry: Json) => entry.item.id === ZIP)).toEqual([])
    expect(after.counted).toContainEqual({ siteId: siteA1, at: expect.any(String) })
    expect(await cover()).toMatchObject({ comes: before.toBuy, comesOn: addDays(today(), 40), late: '0.0000', written: '0.0000', toBuy: '0.0000' })
    // The plan's own page does not draft it a second time either.
    const [again] = await admin<{ id: string; version: number }>(`SELECT r.id, r.version FROM "MaterialRequirement" r JOIN "PlanningRun" p ON p.id = r."runId" WHERE r."itemId" = $1 AND r.decision = 'OPEN' AND p.status = 'DONE'`, [ZIP])
    expect((await as('POST', '/purchasing/from-plan', { lines: [{ id: again!.id, version: again!.version }] }, 409)).error.message).toContain('nothing to buy')
    await gone(pressed.order.id)
    expect(await listed()).toMatchObject([{ quantity: before.toBuy }])
  })

  it('an order that nobody sent, or that waits for a yes, is said with its number', async () => {
    const [row] = await listed()
    const { toBuy } = await cover()
    const saved = await order(row!, 'LATER')
    const written = (waitsYes: boolean) => ({ comes: '0.0000', written: toBuy, orders: [{ id: saved.order.id, number: saved.order.number, waitsYes }], toBuy: '0.0000' })
    expect(await cover()).toMatchObject(written(false))
    await count()
    expect(await listed()).toEqual([])
    await replica(`UPDATE "PurchaseOrder" SET status = 'PENDING_APPROVAL' WHERE id = $1`, [saved.order.id])
    expect(await cover()).toMatchObject(written(true))
    await gone(saved.order.id)
  })

  it('what somebody asked for says what the orders still miss, and what was ordered since; not to who is kept to some parties', async () => {
    const { toBuy } = await cover()
    await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: ZIP, quantity: '90', uom: 'PCS', needDate: addDays(today(), 20), reason: 'Made-up need.' }, 201)
    const both = await listed()
    expect(both.map((row) => row.kind).sort()).toEqual(['ASKED', 'PLAN'])
    expect(both.find((row) => row.kind === 'ASKED')).toMatchObject({ quantity: '90.0000', asked: { orderedSince: null, forOrders: toBuy } })
    const pressed = await order(both.find((row) => row.kind === 'PLAN')!, 'PHONE')
    expect(await goes(pressed.order.id)).toBe('SENT')
    await count()
    expect(await listed()).toMatchObject([{ kind: 'ASKED', cover: { toBuy: '0.0000' }, asked: { orderedSince: { orders: [{ id: pressed.order.id, number: pressed.order.number }] }, forOrders: null } }])
    const kept = (await wall('kept', 'GET', '/purchasing/requests?status=OPEN&limit=500')) as Json
    const theirs = (kept.requests as Json[]).filter((row) => row.item.id === ZIP)
    expect(theirs).toMatchObject([{ kind: 'ASKED', cover: null, asked: { orderedSince: { orders: [] }, forOrders: null } }])
    expect([kept.counted, JSON.stringify(theirs).includes(pressed.order.number)]).toEqual([[], false])
    await gone(pressed.order.id)
  })

  it('new ones the supplier was asked for are said on the row, by name only to who reaches every customer', async () => {
    expect((await listed()).map((row) => row.replacement)).toEqual((await listed()).map(() => null))
    const claim = newId()
    await replica(
      `INSERT INTO "SupplierClaim" (id, "tenantId", "companyId", "siteId", number, "partyId", kind, "foundAt", reason, remedy, status, "sentAt", "sentById", "updatedAt") VALUES ($1, $2, $3, $4, 'SEED-RC-0090', $5, 'CLAIM', 'RECEIPT', 'Made-up fault', 'REPLACEMENT', 'SENT', now(), $6, now())`,
      [claim, tenant, companyA, siteA1, P2, buyerUser.id],
    )
    await replica(`INSERT INTO "SupplierClaimLine" (id, "tenantId", "siteId", "partyId", "claimId", seq, "itemId", quantity, uom, "baseQuantity", "updatedAt") VALUES ($1, $2, $3, $4, $5, 10, $6, '4', 'PCS', '4', now())`, [newId(), tenant, siteA1, P2, claim, ZIP])
    const rows = await listed()
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.replacement).toEqual({ supplier: expect.stringMatching(/\S/) })
    const theirs = ((await wall('kept', 'GET', '/purchasing/requests?status=OPEN&limit=500')).requests as Json[]).filter((row) => row.item.id === ZIP)
    expect(theirs.map((row) => row.replacement)).toEqual(theirs.map(() => ({ supplier: null })))
    // The window says it too, before anybody orders it twice.
    const seen = await as('POST', '/purchasing/order-now/window', { ...place, supplierId: rows[0]!.supplier.id, requests: rows.slice(0, 1).map((row) => ({ kind: row.kind, id: row.refId })) })
    expect(seen.lines).toMatchObject([{ replacement: rows[0]!.replacement }])
    await replica(`UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Made-up.' WHERE id = $1`, [claim])
    expect((await listed()).every((row) => row.replacement === null)).toBe(true)
  })

  it('two buyers press at the same moment for a thing that is on no list: one order is made, the other is asked once and goes on with a tick', async () => {
    const glue = newId()
    await admin(`INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $1::text, 'code', 'SEED-GLUE-1', 'name', 'Seed glue'))).* FROM "Item" i WHERE id = $2`, [glue, ZIP])
    const body = (over: Json = {}) => ({ ...place, lines: [{ itemId: glue, quantity: '4', uom: 'PCS', unitPrice: '2.00' }], needDate: addDays(today(), 20), how: 'LATER', ...over })
    const first = () => buyer.post('/purchasing/order-now', body(), { headers: { 'idempotency-key': key() } }).then((answer) => ({ status: answer.status, body: answer.body as Json }))
    const second = () => walls.inject({ method: 'POST', url: '/purchasing/order-now', headers: { 'x-test-session': 'helper', 'idempotency-key': key() }, payload: body() }).then((answer) => ({ status: answer.statusCode, body: answer.json() as Json }))
    // Half a piece is not sold: it says which whole ones, and nothing is ordered.
    const half = await buyer.post('/purchasing/order-now', body({ lines: [{ itemId: glue, quantity: '3.5', uom: 'PCS', unitPrice: '2.00' }] }), { headers: { 'idempotency-key': key() } })
    expect([half.status, (half.body as Json).error.issues[0]]).toMatchObject([400, { path: 'body/lines/0/quantity', words: { en: 'Only whole ones: 3 or 4.', it: 'Solo numeri interi: 3 o 4.' } }])
    const both = await Promise.all([first(), second()])
    expect(both.map((answer) => answer.status).sort(), JSON.stringify(both.map((answer) => answer.body))).toEqual([201, 409])
    const made = both.find((answer) => answer.status === 201)!.body.order
    const issue = both.find((answer) => answer.status === 409)!.body.error.issues[0]
    expect(issue).toMatchObject({ path: 'override/JUST_ORDERED', message: expect.stringContaining(made.number), words: { it: expect.stringContaining('arriva due volte') } })
    expect(issue.message).toContain('Seed glue on an order that did not go yet')
    const orders = async () => (await admin<{ n: number }>(`SELECT count(DISTINCT "purchaseOrderId")::int AS n FROM "PurchaseOrderLine" WHERE "itemId" = $1`, [glue]))[0]!.n
    expect(await orders()).toBe(1)
    // Somebody else, on purpose: with the tick it goes.
    await wall('helper', 'POST', '/purchasing/order-now', body({ override: { reason: '', codes: ['JUST_ORDERED'] } }), 201)
    expect(await orders()).toBe(2)
    // An hour later nobody is asked.
    await admin(`SET session_replication_role = 'replica'`)
    await admin(`UPDATE "PurchaseOrderLine" SET "createdAt" = "createdAt" - interval '61 minutes' WHERE "itemId" = $1`, [glue])
    await admin('SET session_replication_role = DEFAULT')
    await wall('helper', 'POST', '/purchasing/order-now', body(), 201)
  })

  it('goods that came and wait for their check are stock tomorrow: the number "always" asks for nothing more, and says them while it still does', async () => {
    await wall('always', 'PUT', '/planning/always', { siteId: siteA1, itemId: lining, itemColourId: liningGRY, always: '500000' })
    const shelf = async () => (await queue()).requests.find((row: Json) => row.kind === 'REORDER' && row.item.id === lining && row.colour?.id === liningGRY) as Json | undefined
    const before = (await shelf())!
    expect(before.reorder).toMatchObject({ waiting: '0.0000', triggered: true })
    const [bin] = await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' ORDER BY code LIMIT 1`, [siteA1])
    const came = async (code: string, quantity: string) => {
      const lot = newId()
      await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'RELEASED', now(), now())`, [lot, tenant, companyA, siteA1, lining, liningGRY, code])
      await wall('stock', 'POST', '/inventory/adjustments', { siteId: siteA1, itemId: lining, itemColourId: liningGRY, lotId: lot, locationId: bin!.id, direction: 'IN', quantity, note: 'Made-up lot.' }, 201)
      await replica(`UPDATE "Lot" SET "qualityStatus" = 'QUARANTINE' WHERE id = $1`, [lot])
      return lot
    }
    await came('SEED-WAITS-1', '100')
    const some = (await shelf())!
    expect(some.reorder).toMatchObject({ usable: before.reorder.usable, waiting: '100.0000' })
    expect(Number(before.reorder.quantity) - Number(some.reorder.quantity)).toBe(100)
    const all = await came('SEED-WAITS-2', '500000')
    expect(await shelf()).toBeUndefined()
    // Found bad: it is asked for again.
    await replica(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [all])
    expect((await shelf())!.reorder).toMatchObject({ waiting: '100.0000', quantity: some.reorder.quantity })
  })

  it('bad pieces at the hold place are no stock and cover nothing, beside good ones too, also where a material has no lots', async () => {
    const before = await stock()
    const place = async (kind: string) => (await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = $2::"LocationKind" ORDER BY code LIMIT 1`, [siteA1, kind]))[0]!.id
    const comes = async (locationId: string, quantity: string) => wall('stock', 'POST', '/inventory/adjustments', { siteId: siteA1, itemId: ZIP, locationId, direction: 'IN', quantity, note: 'Made-up pieces.' }, 201)
    await comes(await place('QUARANTINE'), '4')
    const after = await stock()
    expect(after.numbers).toMatchObject({ onHold: '4.0000', missing: before.numbers.missing })
    expect(after.cover).toEqual(before.cover)
    // The plan's list of the stock it may not use names them: a material without lots, so no lot and no hold of one.
    const blocked = async () => ((await wall('always', 'GET', `/planning/unusable-stock?siteId=${siteA1}`)).lines as Json[]).filter((line) => line.item.id === ZIP)
    expect(await blocked()).toMatchObject([{ quantity: '4.0000', reason: 'QUALITY_HOLD', held: true, lot: null, hide: null, hold: null }])
    // Five good ones: these five are not missing any more, and the four stay what they are.
    await comes(await place('BIN'), '5')
    const less = (Number(before.numbers.missing) - 5).toFixed(4)
    expect(await stock()).toMatchObject({ numbers: { onHold: '4.0000', missing: less }, cover: { toBuy: less } })
    // Somebody asks for it: the line says what is here already, to who reaches every customer.
    const wish = (await as('POST', '/purchasing/ask-to-buy', { siteId: siteA1, itemId: ZIP, quantity: '3', uom: 'PCS', needDate: addDays(today(), 20), reason: 'For the winter run (made-up).' }, 201)).request
    const asked = (rows: readonly Json[]) => rows.find((row) => row.kind === 'ASKED' && row.refId === wish.id)?.asked
    expect(asked(await listed())).toMatchObject({ here: { usable: '5.0000', waiting: '0.0000' } })
    expect(asked((await wall('kept', 'GET', '/purchasing/requests?status=OPEN&limit=500')).requests)).toMatchObject({ here: null })
    // "You want so many always" counts the good ones only.
    await wall('always', 'PUT', '/planning/always', { siteId: siteA1, itemId: ZIP, itemColourId: null, always: '6' })
    expect((await listed()).find((row) => row.kind === 'REORDER')).toMatchObject({ reorder: { usable: '5.0000', triggered: true } })
    await count()
    expect((await listed()).find((row) => row.kind === 'PLAN')).toMatchObject({ quantity: less })
  })
  it('what is here and waits for its check is for the order that needs it first: the line names the last order, with its day', async () => {
    // A second order of the same jacket, wanted much later.
    const [source] = await admin<Json>(`SELECT * FROM "SalesOrder" WHERE id = $1`, [seedId('production:sales-order:SO-0002')])
    const late = newId()
    await replica(`INSERT INTO "SalesOrder" SELECT (jsonb_populate_record(NULL::"SalesOrder", to_jsonb(o) || jsonb_build_object('id', $1::text, 'number', 'SEED-SO-LATE', 'quoteVersionId', NULL, 'customerRef', 'SEED-LATE', 'customerSeq', NULL, 'status', 'CONFIRMED', 'promiseDate', current_date + 200, 'requestedDate', current_date + 200))).* FROM "SalesOrder" o WHERE o.id = $2`, [late, source!.id])
    for (const line of await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [source!.id])) {
      const copy = newId()
      await replica(`INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', $1::text, 'orderId', $2::text, 'quoteLineId', NULL, 'promiseDate', current_date + 200))).* FROM "SalesOrderLine" l WHERE l.id = $3`, [copy, late, line.id])
      await replica(`INSERT INTO "SalesOrderLineSize" SELECT (jsonb_populate_record(NULL::"SalesOrderLineSize", to_jsonb(s) || jsonb_build_object('id', gen_random_uuid()::text, 'lineId', $1::text))).* FROM "SalesOrderLineSize" s WHERE s."lineId" = $2`, [copy, line.id])
    }
    await count()
    const planned = async () => (await listed()).find((row) => row.kind === 'PLAN')!
    const before = await planned()
    expect(before.plan.orders.length).toBeGreaterThan(1)
    expect(before.plan.orders.map((order: Json) => order.number)).toContain('SEED-SO-LATE')
    // Of all that is missing everything but two lies here and waits for its check.
    const [lot, bin] = [newId(), (await admin<{ id: string }>(`SELECT id FROM "Location" WHERE "siteId" = $1 AND kind = 'BIN' ORDER BY code LIMIT 1`, [siteA1]))[0]!.id]
    await replica(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "qualityStatus", "receivedAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'SEED-ZIP-WAITS', 'QUARANTINE', now(), now())`, [lot, tenant, companyA, siteA1, ZIP])
    const waits = Number(before.plan.toBuy) - 2
    await replica(`INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "lotId", "toLocationId", quantity, uom, "baseQuantity", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, $7, $8, 'PCS', $8, $9, now())`, [newId(), tenant, companyA, siteA1, ZIP, lot, bin, waits, key()])
    const after = await planned()
    expect(after).toMatchObject({ plan: { toBuy: '2.0000', orders: [{ number: 'SEED-SO-LATE' }] }, cover: { onHold: waits.toFixed(4), toBuy: '2.0000' } })
    expect(after.needDate > before.needDate, `${before.needDate} → ${after.needDate}`).toBe(true)
    expect(after.orderBy.date > before.orderBy.date).toBe(true)
    // The window asks for it before the day the jackets are promised: their making takes its own working days.
    const seen = await as('POST', '/purchasing/order-now/window', { ...place, requests: [{ kind: after.kind, id: after.refId }] })
    expect(seen.making).toEqual({ promised: after.needDate, days: expect.any(Number) })
    expect(seen.making.days).toBeGreaterThan(1)
    expect(seen).toMatchObject({ neededOn: seen.needDate, lines: [{ needDate: seen.needDate }] })
    expect(seen.needDate <= addDays(after.needDate, -seen.making.days), `${seen.needDate} for ${after.needDate}`).toBe(true)
    expect(seen.needDate > addDays(after.needDate, -seen.making.days * 2 - 7)).toBe(true)
    // Found bad, it helps nobody: every order is named again, for the first day.
    await replica(`UPDATE "Lot" SET "qualityStatus" = 'BLOCKED', "qualityNote" = 'Made-up fault' WHERE id = $1`, [lot])
    expect(await planned()).toMatchObject({ needDate: before.needDate, plan: { toBuy: before.plan.toBuy, orders: before.plan.orders } })
  })
  it('a potential supplier is approved in the window, once, by who may; then no order asks why', async () => {
    const seen = async (session: string) => (await wall(session, 'POST', '/purchasing/order-now/window', { ...place, requests: [] })).potential
    // What the send of an order to it asks: the supplier's state, or nothing of it.
    const draft = (await as('POST', '/purchasing/order-now', { ...place, lines: [{ itemId: ZIP, quantity: '5', uom: 'PCS', unitPrice: '2.00' }], needDate: addDays(today(), 30), how: 'LATER' }, 201)).order
    const asked = async () => JSON.stringify(await as('GET', `/purchasing/orders/${draft.id}/send-check`)).includes('still a prospect')
    // Made in place: the party itself is a potential one.
    await replica(`UPDATE "Party" SET status = 'PROSPECT', "supplierStatus" = 'PROSPECT' WHERE id = $1`, [P2])
    expect(await seen('approver')).toEqual({ of: 'PARTY', mayApprove: true, version: expect.any(Number) })
    expect(await seen('helper')).toMatchObject({ of: 'PARTY', mayApprove: false })
    expect(await asked()).toBe(true)
    await wall('helper', 'POST', `/parties/${P2}/activate`, { version: (await seen('approver')).version }, 403)
    await wall('approver', 'POST', `/parties/${P2}/activate`, { version: (await seen('approver')).version })
    expect(await seen('approver')).toBeNull()
    expect(await asked()).toBe(false)
    // Approved on the supplier's side only, as it was pressed once: the party is still asked for.
    await replica(`UPDATE "Party" SET status = 'PROSPECT', "supplierStatus" = 'APPROVED' WHERE id = $1`, [P2])
    expect(await seen('approver')).toMatchObject({ of: 'PARTY' })
    await wall('approver', 'POST', `/parties/${P2}/activate`, { version: (await seen('approver')).version })
    // Blocked before it was ever approved: no press here lifts that.
    await replica(`UPDATE "Party" SET status = 'PROSPECT', "supplierStatus" = 'BLOCKED', "supplierStatusReason" = 'Made-up.' WHERE id = $1`, [P2])
    expect(await seen('approver')).toBeNull()
    await replica(`UPDATE "Party" SET status = 'ACTIVE', "supplierStatus" = 'APPROVED', "supplierStatusReason" = NULL WHERE id = $1`, [P2])
    // An active party whose status with us is a potential one.
    await replica(`UPDATE "Party" SET "supplierStatus" = 'PROSPECT' WHERE id = $1`, [P2])
    expect(await seen('approver')).toMatchObject({ of: 'SUPPLIER', mayApprove: true })
    const yes = async (session: string, status?: number) => wall(session, 'POST', `/purchasing/suppliers/${P2}/status`, { version: (await seen('approver')).version, status: 'APPROVED', reason: null }, status)
    await yes('helper', 403)
    await yes('approver')
    expect(await seen('approver')).toBeNull()
    expect(await asked()).toBe(false)
  })
})

describe('a person at the message with Undo, with the real worker and queue', () => {
  let other: Browser
  const pressed = async (): Promise<{ order: Json; request: string }> => {
    const asked = await ask()
    const answer = await buyer.send('POST', '/purchasing/order-now', press(asked, 'MAIL'), { headers: { 'idempotency-key': key() } })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    return { order: answer.body.order, request: String(answer.response.headers['x-request-id']) }
  }
  const kept = async (undo?: (orderId: string) => Promise<void>) => {
    let order: Json = {}
    await proveKept(h, {
      who: buyer,
      somebodyElse: other,
      handlers: [orderGoesHandler(), emailSendHandler(() => h.email)],
      act: async () => {
        const made = await pressed()
        order = made.order
        return made.request
      },
      went: async () => h.ses.mails.filter((mail) => textOf(mail.raw).includes(order.number)).length,
      ...(undo ? { undo: () => undo(order.id) } : {}),
    })
    return order
  }
  beforeAll(async () => {
    const colleague = await addUser(h, { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }, { email: 'bruno.buyer@seed-a.example.com', role: 'buyer' })
    other = new Browser(h.app)
    expect((await other.signIn(NS, colleague.email, colleague.password)).status).toBe(200)
    await enrolTotp(h, other)
  })

  it('the order waits, over a new start of the server too, and goes to the supplier once', async () => {
    const order = await kept()
    expect(await statusOf(order.id)).toBe('SENT')
  }, 60_000)

  it('taken back while it waits, after its own twelve seconds: the supplier hears nothing', async () => {
    const order = await kept(async (id) => void (await as('POST', `/purchasing/orders/${id}/back`, { back: 'LIST' })))
    expect(await statusOf(order.id)).toBe('CANCELLED')
  }, 60_000)
})
