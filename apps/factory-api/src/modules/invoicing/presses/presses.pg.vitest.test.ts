import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PRESS_ROW_MS, PRESS_WAIT_MS } from '@nexus/factory-domain/invoicing/presses/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../../packages/factory-db/seed/money'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedReceivables } from '../../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { FakeSdi } from '../../../adapters/sdi/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { createGateway } from '../../../platform/gateway/gateway'
import { systemContext } from '../../../platform/outbox/system'
import { proveKept } from '../../../platform/outbox/testing-worker'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'
import { serverClock } from '../../../core/time'
import { deliverOutbound, emailSendHandler, threadMailBuilder } from '../../../platform/email-out/outbound'
import { processFiles } from '../../../platform/files/service'
import { createSdiRuntime, useSdi, type SdiRuntime } from '../sdi/runtime'
import { portalWorld } from '../../../platform/auth/portal/testing/portal'
import { NOT_CARRIED } from '../../../platform/portal/notifications/digest'
import { mailPaperNewsAfterAll, paperMailNotGoneHandler, partnerFanOut, partnerFanOutEvents } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { assertReadPrices, whoMayReadPrices, withoutPrices } from '../../../platform/portal/tasks/price-sight'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import { onlinePaymentHandlers as paymentFollowUpHandlers } from '../../payments/online/follow-up'
import { goPress, pressHandlers } from './go'
import { runMoneySweep } from './sweep'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())
// ---- B-W2b-F43: the clock is fixed at Friday 13 Nov 2026 09:00 UTC (10:00 at the plant), in the seeds' week, and runs on from
// there: the expectations read the seeds' fixed days and failed once those days passed (a fake clock on 2026-12-07 or 2027-01-15
// found it). The routes read the same clock (serverClock); the office sign-in keeps its own movable clock.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())
// ---- end B-W2b-F43

/**
 * Money acts that wait on the server (./ask.ts, ./undo.ts, ./go.ts) on the local stack: a throwaway PostgreSQL 17 with the seeds, two finance
 * people signed in with codes, the local file store, FAKE mail and FAKE tax office. Two jackets left with a delivery note and have no invoice.
 *
 *   - the look before the press: its sums, its number, its paper; nothing is written
 *   - the press: no code, no press; a draft and no number while it waits; Undo takes the draft away and frees the goods
 *   - the worker, when the seconds are over: the number, in the name of who pressed; the PDF by mail to the customer; once, also when it runs
 *     twice; Undo is refused then
 *   - Undo and the worker in the same moment: one of them, never both
 *   - what comes in between: the draft changed, the right was taken away, somebody was faster: no number, and the reason
 *   - no mailbox: the number stands, the mail is "not sent" and said so until one goes; a link to the paper opens it without any mail
 *   - a reminder: the same waiting, the person's own text, in their name
 *   - the walls: amounts and paper only with the price right; another company, the floor and a partner nothing
 */

const S: Record<string, any> = {}
let h: Harness
let walls: FastifyInstance
let finance: Browser
let secret: string
let second: Browser
let secondId: string
let secondSecret: string
let moneyA: MoneySeed
let sdi: SdiRuntime
let ddt: Json

type Json = Record<string, any>
const ns = { a: 'press-a' } as const
const A = { tenant: seedUuid(ns.a, 'tenant'), companyA: seedUuid(ns.a, 'company:A'), companyB: seedUuid(ns.a, 'company:B'), siteA1: seedUuid(ns.a, 'site:A1'), brand: seedUuid(ns.a, 'party:P1') }
const YEAR = businessDate(new Date()).slice(0, 4)
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

async function as(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, status = 200, browser = finance): Promise<Json> {
  const answer = await browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'files.read']
const MONEY: Permission[] = ['invoices.view', 'invoices.manage', 'invoices.issue', 'money.price']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const SESSIONS: Record<string, () => SessionContext> = {
  warehouse: () => office([grant(SHIPPING)]),
  quality: () => office([grant(TRAVEL_DOCUMENT_PERMISSIONS)]),
  noPrice: () => office([grant(['invoices.view', 'invoices.manage'])]),
  companyB: () => office([grant(MONEY, [A.companyB])]),
  floor: () => ({ audience: 'floor', tenantId: A.tenant, actorId: newId(), siteId: A.siteA1, deviceId: newId(), grants: [grant(MONEY)] }),
  partner: () => ({ audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.brand, grants: [grant(MONEY)] }),
}
async function wall(session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, status?: number): Promise<Json> {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  if (status !== undefined) expect(response.statusCode, response.body).toBe(status)
  return { status: response.statusCode, body: response.json() as Json }
}

const counts = async () => (await admin(`SELECT (SELECT count(*)::int FROM "Invoice" WHERE "tenantId" = $1) AS invoices, (SELECT count(*)::int FROM "MoneyPress" WHERE "tenantId" = $1) AS presses, (SELECT "nextValue" FROM "NumberSeries" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'INVOICE' AND "scopeKey" = $3) AS next`, [A.tenant, A.companyA, YEAR]))[0]!
const press = async (id: string) => (await admin(`SELECT status::text AS status, outcome, problem, "recordId", "madeRecord" FROM "MoneyPress" WHERE id = $1`, [id]))[0]!
const invoice = async (id: string) => (await admin(`SELECT status::text AS status, number, "issuedById", "pdfFileId" FROM "Invoice" WHERE id = $1`, [id]))[0]
const mails = async (recordId: string) => admin(`SELECT o."to", o.subject, o."createdById", cardinality(m."attachmentFileIds")::int AS papers FROM "EmailOutbound" o JOIN "Message" m ON m.id = o."messageId" WHERE o."recordId" = $1 ORDER BY o."queuedAt"`, [recordId])
/** The worker, when the wait is over (a press of several rows waits longer than one row alone), on its own clock. */
const go = (id: string, after = PRESS_WAIT_MS + 60_000) => goPress({ files: processFiles(), sdi, clock: { now: () => new Date(serverClock.now().getTime() + after) } }, callerFor(h.database, systemContext(A.tenant, newId())), id, newId())
/** The worker's own handler on its last try. */
const lastTry = async (id: string) => {
  const [event] = await admin(`SELECT id, payload FROM "OutboxEvent" WHERE type = 'money_press.asked' AND payload->>'pressId' = $1`, [id])
  const handler = pressHandlers({ runtime: () => ({ files: processFiles(), sdi, clock: { now: () => new Date(serverClock.now().getTime() + PRESS_WAIT_MS + 1000) } }) }).find((entry) => entry.name === 'invoicing.pressGo')!
  return handler.handle({ eventId: event!.id, type: 'money_press.asked', payload: event!.payload } as never, { caller: callerFor(h.database, systemContext(A.tenant, 'press-last')), attempt: handler.attempts! })
}
const code = async () => stepUp(h, finance, secret)
async function ask(items: Json[], over: Json = {}, browser = finance): Promise<Json[]> {
  // To the customer only, unless a test says otherwise: left out, the company's link decides.
  return (await as('POST', '/invoicing/presses/invoices', { items, taxOffice: false, ...over }, 201, browser)).results
}
/** The delivery notes whose goods wait for an invoice, no draft on them. */
const goods = async (): Promise<string[]> => (await as('GET', '/invoicing/shipped-not-invoiced')).customers.flatMap((customer: Json) => customer.ddts.filter((row: Json) => row.drafts.length === 0).map((row: Json) => row.ddtId))
/** A draft typed by hand: what the presses on a draft are tried on. */
const draft = async (companyId = A.companyA, browser = finance): Promise<Json> =>
  (await as('POST', '/invoicing/invoices', { companyId, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: `${YEAR}-12-31` }, lines: [{ description: 'Made-up repair', quantity: '1', unitPrice: '100', vatRatePct: '22' }] }, 201, browser)).invoice

async function packAndShip(shipmentId: string, parcels: { lineIds?: string[]; serial?: string; parcelId?: string; weight: string }[]): Promise<Json> {
  for (const parcel of parcels) {
    if (parcel.serial) await wall('warehouse', 'POST', `/shipping/packing/${shipmentId}/serials`, { serial: parcel.serial, parcelId: parcel.parcelId }, 200)
    await wall('warehouse', 'PATCH', `/shipping/packing/${shipmentId}/parcels/${parcel.parcelId}`, { grossWeightKg: parcel.weight }, 200)
  }
  expect((await wall('warehouse', 'POST', `/shipping/packing/${shipmentId}/pack`, {}, 200)).body.shipment.status).toBe('PACKED')
  const issued = (await wall('warehouse', 'POST', `/shipping/shipments/${shipmentId}/ddt`, { ship: true, carrier: { name: 'Seed Express' } }, 201)).body
  expect(issued.shipment.status).toBe('SHIPPED')
  return issued.ddt
}

beforeAll(async () => {
  h = await startHarness('money_presses')
  await seedCore({ db: h.database, namespace: ns.a })
  await seedEmail({ db: h.database, namespace: ns.a })
  // The money seed runs the shipping seed (and those it builds on): orders, released garments, SH-0002, invoices.
  moneyA = await seedMoney({ db: h.database, namespace: ns.a })
  await seedReceivables({ db: h.database, namespace: ns.a })
  for (const [tenantId, companies] of [[A.tenant, [A.companyA, A.companyB]]] as const) {
    for (const companyId of companies) {
      // Made-up legal data (c.c. art. 2250, FatturaPA CedentePrestatore) and this year's series with no last date.
      await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`, [
        companyId,
        JSON.stringify({ line1: 'Via Esempio 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }),
      ])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'INVOICE', 'MAIN', $4, 'YEARLY', 'FT-{YYYY}-{N:5}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
    }
    await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind IN ('DDT', 'INVOICE')`, [tenantId])
    if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [tenantId])).length === 0) {
      await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenantId])
    }
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenantId])
  }
  // Tenant A's system roles (the finance template), as tenant set-up makes them.
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))

  // SO-0003 amended to the two jackets WO-0003 released (CONFIRMED: its lines may change), and a 30% deposit (TD02).
  const so3 = moneyA.shipping.quality.serialSalesOrderId
  await admin(`UPDATE "SalesOrderLineSize" SET quantity = 2 WHERE "lineId" = $1`, [moneyA.shipping.quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrderLine" SET quantity = 2, "netAmount" = 84000, "vatAmount" = 18480 WHERE id = $1`, [moneyA.shipping.quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrder" SET "netAmount" = 84000, "vatAmount" = 18480, "grossAmount" = 102480 WHERE id = $1`, [so3])
  const user = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'fiona.finance@invs-a.example.com', role: 'finance' })
  finance = new Browser(h.app)
  const signedIn = await finance.signIn(ns.a, user.email, user.password)
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200)
  secret = await enrolTotp(h, finance)

  const gateway = createGateway({ environment: 'test', redis: h.redis, prefix: h.redisPrefix, secrets: h.secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  sdi = createSdiRuntime({ gateway, fake: new FakeSdi({ answerAfterMs: 0 }) })
  useSdi(sdi)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null), logger: false },
  )
  // PPE leaves only with its styles' signed DoC and user information on file (B-W1-49): both jackets' revisions.
  await fileTravelDocuments(walls, 'quality', moneyA.shipping.quality.serialStyleId, moneyA.shipping.quality.serialRevisionId)
  await fileTravelDocuments(walls, 'quality', moneyA.shipping.quality.production.styleId, moneyA.shipping.quality.production.revisionId)
  // Two jackets leave with their delivery note: goods without an invoice.
  const sh2 = moneyA.shipping.draftShipmentId
  const [, one, two] = moneyA.shipping.quality.serialIds
  const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[one, two]])).map((row) => [row.id, row.serial]))
  const added = (await wall('warehouse', 'POST', `/shipping/shipments/${sh2}/lines`, { lines: [{ workOrderSizeId: moneyA.shipping.quality.serialCellId, quantity: 1 }] }, 200)).body.shipment
  const p2 = (await wall('warehouse', 'POST', `/shipping/packing/${sh2}/parcels`, {}, 201)).body.parcelId
  const loose = added.lines.find((line: Json) => line.parcelId === null)
  await wall('warehouse', 'PUT', `/shipping/packing/${sh2}/lines/${loose.id}/parcel`, { parcelId: p2 }, 200)
  ddt = await packAndShip(sh2, [
    { serial: codes[one!], parcelId: moneyA.shipping.draftParcelId, weight: '1.85' },
    { serial: codes[two!], parcelId: p2, weight: '2.15' },
  ])

  const other = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'second.finance@invs-a.example.com', role: 'finance' })
  secondId = other.id
  second = new Browser(h.app)
  await second.signIn(ns.a, other.email, other.password)
  secondSecret = await enrolTotp(h, second)
}, 300_000)

afterAll(async () => {
  useSdi(undefined)
  await walls?.close()
  await h?.close()
}, 60_000)

describe('what waits, the four numbers, the papers by number', () => {
  it('goods that left stand in To do with their sum and their last day; a draft of them stands under drafts instead', async () => {
    const work = await as('GET', `/invoicing/work?companyId=${A.companyA}`)
    const mine = work.goods.rows.find((row: Json) => row.ddtId === ddt.id)
    expect(mine).toMatchObject({ key: `ddt|${ddt.id}`, party: { id: A.brand }, pieces: '2', amount: 84_000, currency: 'EUR', noPrice: false, terms: expect.any(String), until: expect.any(String) })
    expect(work.goods.count).toBeGreaterThanOrEqual(1)
    expect(work.drafts.rows.map((row: Json) => row.docType)).toContain('TD01')
    for (const group of ['refused', 'said', 'late']) expect(work[group], group).toMatchObject({ count: expect.any(Number) })
    const made = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 201)).invoice
    const after = await as('GET', `/invoicing/work?companyId=${A.companyA}`)
    expect(after.goods.rows.some((row: Json) => row.ddtId === ddt.id)).toBe(false)
    expect(after.drafts.rows.find((row: Json) => row.id === made.id)).toMatchObject({ pieces: '2', gross: made.grossTotal, startedBy: expect.any(String), until: mine.until })
    await as('DELETE', `/invoicing/invoices/${made.id}`)
  })

  it('a customer who says "I paid" stands in To do until somebody answers', async () => {
    const orderId = moneyA.shipping.quality.serialSalesOrderId
    const [order] = await admin(`SELECT "companyId", "partyId", number FROM "SalesOrder" WHERE id = $1`, [orderId])
    const noticeId = newId()
    await admin(`INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn", note) VALUES ($1, $2, $3, $4, $5, 60000, 'EUR', '2026-11-12', 'Made-up: paid yesterday')`, [noticeId, A.tenant, order!.companyId, order!.partyId, orderId])
    expect((await as('GET', '/invoicing/work')).said).toEqual({ count: 1, rows: [expect.objectContaining({ id: noticeId, version: 1, order: { id: orderId, number: order!.number }, amount: 60_000, note: 'Made-up: paid yesterday' })] })
    await as('POST', `/sales/orders/${orderId}/payment-notices/${noticeId}/answer`, { version: 1, state: 'DISMISSED' })
    expect((await as('GET', '/invoicing/work')).said.count).toBe(0)
  })

  it('an invoice past its day is late, with how often it was reminded and the reminder that waits', async () => {
    const [sample] = await admin(`SELECT id FROM "Invoice" WHERE id = (SELECT "invoiceIds"[1] FROM "PaymentReminder" WHERE "tenantId" = $1 LIMIT 1)`, [A.tenant])
    const before = await as('GET', '/invoicing/numbers')
    const late = (await as('GET', '/invoicing/work')).late
    // The clock of this file stands before the day it is due: it is owed, it is not late.
    expect(late.rows.some((row: Json) => row.id === sample!.id)).toBe(false)
    const now = Date.now()
    vi.setSystemTime(new Date(now + 20 * 86_400_000))
    const later = (await as('GET', '/invoicing/work')).late
    const sums = await as('GET', '/invoicing/numbers')
    vi.setSystemTime(new Date(now))
    expect(later.rows.find((row: Json) => row.id === sample!.id)).toMatchObject({ open: 41_000, lateOpen: 41_000, daysLate: expect.any(Number), reminded: 0, reminder: { action: 'EMAIL', status: 'PREPARED' } })
    expect(sums.owed.lateCustomers).toBeGreaterThan(0)
    expect(before.owed).toMatchObject({ sums: [{ currency: 'EUR', amount: expect.any(Number) }], invoices: expect.any(Number) })
  })

  it('the four numbers: each with the right of its own page, amounts only with the price or the cost right', async () => {
    const all = await as('GET', `/invoicing/numbers?companyId=${A.companyA}`)
    expect(all).toMatchObject({ owed: { sums: expect.any(Array), late: expect.any(Array) }, cameIn: { month: expect.stringMatching(/^\d{4}-\d{2}$/), sums: expect.any(Array) }, toPay: { by: expect.any(String), sums: expect.any(Array) } })
    const [received] = await admin(`SELECT coalesce(sum(amount), 0)::int AS sum FROM "Payment" WHERE "companyId" = $1 AND status = 'RECEIVED' AND currency = 'EUR' AND "receivedOn" >= ($2 || '-01')::date`, [A.companyA, all.cameIn.month])
    expect(all.cameIn.sums.find((row: Json) => row.currency === 'EUR')?.amount ?? 0).toBe(received!.sum)
    expect((await wall('noPrice', 'GET', '/invoicing/numbers', undefined, 200)).body).toMatchObject({ owed: null, cameIn: null, toPay: null })
    const blind = (await wall('noPrice', 'GET', '/invoicing/work', undefined, 200)).body
    expect(blind).toMatchObject({ said: null, late: null, remindersOn: [] })
    for (const row of blind.goods.rows) expect(row.amount).toBeUndefined()
    for (const row of blind.drafts.rows) expect(row.gross).toBeUndefined()
    expect((await wall('companyB', 'GET', '/invoicing/work', undefined, 200)).body.goods.rows.every((row: Json) => row.companyId === A.companyB)).toBe(true)
    for (const session of ['floor', 'partner']) for (const url of ['/invoicing/work', '/invoicing/numbers', '/invoicing/order-papers?q=SO']) expect((await wall(session, 'GET', url)).status, `${session} ${url}`).toBe(403)
  })

  it('the papers of an order are found by its number, by a delivery note and by an invoice', async () => {
    const [order] = await admin(`SELECT id, number FROM "SalesOrder" WHERE id = $1`, [moneyA.shipping.quality.serialSalesOrderId])
    expect((await as('GET', `/invoicing/order-papers?q=${encodeURIComponent(order!.number)}`)).orders).toContainEqual(expect.objectContaining({ id: order!.id, foundBy: 'ORDER' }))
    expect((await as('GET', `/invoicing/order-papers?q=${encodeURIComponent(ddt.number)}`)).orders).toContainEqual(expect.objectContaining({ id: order!.id, foundBy: 'DDT', found: ddt.number }))
    const byInvoice = await as('GET', '/invoicing/order-papers?q=FT-2026-00001')
    expect(byInvoice.orders.length + byInvoice.invoices.length).toBeGreaterThan(0)
    expect((await wall('companyB', 'GET', `/invoicing/order-papers?q=${encodeURIComponent(order!.number)}`, undefined, 200)).body).toMatchObject({ orders: [], invoices: [] })
  })
})

describe('goods that left: look, press, undo, the number', () => {
  it('the look before the press shows the invoice as it comes and writes nothing', async () => {
    const before = await counts()
    const seen = await as('POST', '/invoicing/presses/check', { ddtIds: [ddt.id] })
    expect(seen).toMatchObject({ companyId: A.companyA, party: { id: A.brand }, currency: 'EUR', numberPreview: `FT-${YEAR}-${String(before.next).padStart(5, '0')}`, ready: true, mail: { problem: null, contacts: [{ email: 'accounts.p1@example.com' }] } })
    expect(seen.grossTotal).toBe(seen.netTotal + seen.vatTotal)
    expect(seen.orders).toHaveLength(1)
    expect(seen.paper.document.number).toBe(seen.numberPreview)
    expect(seen.taxOffice).toBe('practice')
    expect(await counts()).toEqual(before)
    expect(await goods()).toContain(ddt.id)
  })

  it('a deposit without an invoice of its own that they paid already is said before the press', async () => {
    const request = newId()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 30000, '2026-12-01', 'NONE', 'NO_DEPOSIT_INVOICE')`, [request, A.tenant, A.companyA, A.brand, moneyA.shipping.quality.serialSalesOrderId])
    const { payment } = await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 30000, currency: 'EUR', receivedOn: '2026-11-13', externalRef: 'TRN-PRESS-DEPOSIT', allocations: [{ depositRequestId: request, amount: 30000 }] }, 201)
    expect(await as('POST', '/invoicing/presses/check', { ddtIds: [ddt.id] })).toMatchObject({ paidBefore: 30000, depositsFirst: [] })
    await as('POST', `/payments/${payment.id}/take-back`, { reason: 'Only for this look' })
    expect((await as('POST', '/invoicing/presses/check', { ddtIds: [ddt.id] })).paidBefore).toBe(0)
    await admin(`UPDATE "DepositRequest" SET status = 'CANCELLED', "statusNote" = 'Only for this look' WHERE id = $1`, [request])
  })

  it('no fresh code, no press', async () => {
    await admin(`UPDATE "Session" SET "stepUpAt" = NULL WHERE "tenantId" = $1`, [A.tenant]).catch(() => undefined)
    const answer = await second.send('POST', '/invoicing/presses/invoices', { items: [{ ddtIds: [ddt.id] }] })
    expect(answer.status).toBe(403)
    expect((await counts()).presses).toBe(0)
  })

  it('a press waits: a draft, no number; Undo takes the draft away and the goods stand in the list again; twice is refused in words', async () => {
    const before = await counts()
    await code()
    const [row] = await ask([{ ddtIds: [ddt.id] }])
    expect(row).toMatchObject({ problems: [], press: { kind: 'INVOICE_SEND', status: 'WAITING', madeRecord: true, mayUndo: true, late: false, askedBy: { name: expect.any(String) }, mail: { state: null } } })
    expect(await invoice(row!.press.recordId)).toMatchObject({ status: 'DRAFT', number: null })
    expect(await goods()).not.toContain(ddt.id)
    expect((await as('GET', `/invoicing/presses?companyId=${A.companyA}`)).presses.map((entry: Json) => entry.id)).toEqual([row!.press.id])
    // The worker is asked too early: nothing happens.
    await expect(go(row!.press.id, 0)).rejects.toThrow(/its time has not come/)
    expect((await as('POST', `/invoicing/presses/${row!.press.id}/undo`)).press).toMatchObject({ status: 'TAKEN_BACK', mayUndo: false })
    expect(await invoice(row!.press.recordId)).toBeUndefined()
    expect(await goods()).toContain(ddt.id)
    expect((await as('POST', `/invoicing/presses/${row!.press.id}/undo`, {}, 409)).error.issues[0].path).toBe('undo/TAKEN_BACK')
    expect(await go(row!.press.id)).toBe('nothing')
    expect(await counts()).toEqual({ ...before, presses: before.presses + 1 })
  })

  it('the sum that was seen goes with the press: another price since then is refused, and nothing is made', async () => {
    const orderLine = moneyA.shipping.quality.serialSalesOrderLineId
    const price = async (unit: string) => {
      await admin('ALTER TABLE "SalesOrderLine" DISABLE TRIGGER USER')
      await admin(`UPDATE "SalesOrderLine" SET "unitPrice" = $2 WHERE id = $1`, [orderLine, unit])
      await admin('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER USER')
    }
    const [{ unitPrice }] = (await admin(`SELECT "unitPrice"::text AS "unitPrice" FROM "SalesOrderLine" WHERE id = $1`, [orderLine])) as [Json]
    const theirs = { ddtIds: [ddt.id] }
    const seen = await as('POST', '/invoicing/presses/check', theirs)
    const listed = (await as('GET', '/invoicing/work')).goods.rows.find((row: Json) => row.ddtId === ddt.id)
    await price('999.00')
    const before = await counts()
    await code()
    for (const sums of [{ gross: seen.grossTotal }, { goods: listed.amount }]) {
      const [row] = await ask([{ ...theirs, seen: sums }], { mail: false })
      expect(row).toMatchObject({ press: null, problems: [{ code: 'SEEN_CHANGED', path: 'press/SEEN_CHANGED' }] })
    }
    expect(await counts()).toEqual(before)
    await price(unitPrice)
    const [again] = await ask([{ ...theirs, seen: { gross: seen.grossTotal, goods: listed.amount } }], { mail: false })
    expect(again!.problems).toEqual([])
    await as('POST', `/invoicing/presses/${again!.press.id}/undo`)
  })

  it('when the seconds are over: the number in the name of who pressed, the paper by mail, once; then Undo is refused', async () => {
    const before = await counts()
    await code()
    const [row] = await ask([{ ddtIds: [ddt.id] }], { message: 'Thank you for your order.', taxOffice: true })
    expect(await go(row!.press.id)).toBe('done')
    const made = await invoice(row!.press.recordId)
    const me = (await as('GET', '/auth/office/me')).user.id
    expect(made).toMatchObject({ number: `FT-${YEAR}-${String(before.next).padStart(5, '0')}`, issuedById: me, pdfFileId: expect.any(String) })
    expect(await press(row!.press.id)).toMatchObject({ status: 'DONE', outcome: { number: made!.number, mail: { state: 'QUEUED', to: ['accounts.p1@example.com'] }, taxOffice: { state: 'SENT' } } })
    expect(await mails(row!.press.recordId)).toEqual([{ to: ['accounts.p1@example.com'], subject: expect.stringContaining(made!.number), createdById: me, papers: 1 }])
    // The paper the app made keeps its name in the mail: the customer sees which invoice it is.
    const [outbound] = await admin(`SELECT id FROM "EmailOutbound" WHERE "recordId" = $1`, [row!.press.recordId])
    const system = callerFor(h.database, systemContext(A.tenant, newId()))
    expect(await deliverOutbound(h.email, system, outbound!.id, { retry: true, clock: { now: () => new Date(Date.now() + 60_000) }, build: threadMailBuilder(h.email, system) })).toBe('sent')
    const raw = h.ses.mails.at(-1)!.raw
    expect(raw).toMatch(new RegExp(`filename="[^"]*${made!.number}[^"]*\\.pdf"`))
    expect(raw).not.toContain('File 1')
    // Again, as a job that comes twice: nothing.
    expect(await go(row!.press.id)).toBe('nothing')
    expect((await counts()).next).toBe(before.next + 1)
    expect(await mails(row!.press.recordId)).toHaveLength(1)
    expect((await as('POST', `/invoicing/presses/${row!.press.id}/undo`, {}, 409)).error.issues[0].path).toBe('undo/ACTED')
    expect((await as('GET', '/invoicing/presses')).presses).toEqual([])
    S.issued = row!.press.recordId
  })
})

describe('what comes between the press and its time', () => {
  it('Undo and the worker in the same moment: one of them wins, never both', async () => {
    for (let round = 0; round < 6; round++) {
      const one = await draft()
      await code()
      const [row] = await ask([{ invoiceId: one.id, version: one.version }], { mail: false })
      const [undone, went] = await Promise.all([finance.send('POST', `/invoicing/presses/${row!.press.id}/undo`, {}), go(row!.press.id)])
      const now = await press(row!.press.id)
      const numbered = (await invoice(one.id))!.number !== null
      expect(numbered).toBe(now.status === 'DONE')
      expect(undone.status).toBe(numbered ? 409 : 200)
      expect(went).toBe(numbered ? 'done' : 'nothing')
      // A draft that stood there before stays when the press is taken back.
      if (!numbered) expect(await invoice(one.id)).toMatchObject({ status: 'DRAFT' })
    }
  })

  it('the day changed since it was looked at, or while it waited over midnight: no number, and it says so', async () => {
    await code()
    const mine = await draft()
    const [seen] = await ask([{ invoiceId: mine.id, version: mine.version, seenDay: '2026-11-12' }], { mail: false })
    expect(seen).toMatchObject({ press: null, problems: [{ code: 'DAY_CHANGED' }] })
    const [asked] = await ask([{ invoiceId: mine.id, version: mine.version, seenDay: '2026-11-13' }], { mail: false })
    expect(asked!.problems).toEqual([])
    const now = Date.now()
    vi.setSystemTime(new Date(now + 86_400_000))
    try {
      await go(asked!.press.id, 0)
    } finally {
      vi.setSystemTime(new Date(now))
    }
    expect(await press(asked!.press.id)).toMatchObject({ status: 'REFUSED', problem: [{ code: 'DAY_CHANGED' }] })
    expect(await invoice(mine.id)).toMatchObject({ status: 'DRAFT', number: null })
    await as('DELETE', `/invoicing/invoices/${mine.id}`)
  })

  it('goods at a price of zero go only with a reason', async () => {
    await code()
    const free = (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: `${YEAR}-12-31` }, lines: [{ description: 'Made-up gift', quantity: '1', unitPrice: '0' }, { description: 'Made-up repair', quantity: '1', unitPrice: '100' }] }, 201)).invoice
    const [stopped] = await ask([{ invoiceId: free.id, version: free.version }], { mail: false })
    expect(stopped).toMatchObject({ press: null, problems: [{ path: 'override/PRICE_ZERO' }] })
    const [asked] = await ask([{ invoiceId: free.id, version: free.version }], { mail: false, override: { reason: 'A gift of ours', codes: ['PRICE_ZERO'] } })
    expect(asked!.problems).toEqual([])
    await go(asked!.press.id)
    expect(await press(asked!.press.id)).toMatchObject({ status: 'DONE' })
  })

  it('two people press on the same draft: one press', async () => {
    const one = await draft()
    await code()
    await stepUp(h, second, secondSecret)
    const answers = (await Promise.all([ask([{ invoiceId: one.id, version: one.version }]), ask([{ invoiceId: one.id, version: one.version }], {}, second)])).flat()
    expect(answers.filter((row) => row.press !== null)).toHaveLength(1)
    expect(answers.find((row) => row.press === null)!.problems).toHaveLength(1)
    expect(await admin(`SELECT 1 FROM "MoneyPress" WHERE "recordId" = $1`, [one.id])).toHaveLength(1)
    await as('POST', '/invoicing/presses/undo', { pressIds: answers.flatMap((row) => (row.press ? [row.press.id] : [])) })
  })

  it('the draft changed, or the right is gone: no number, the reason is kept and listed until the draft is dealt with', async () => {
    const before = await counts()
    const one = await draft()
    await code()
    const [row] = await ask([{ invoiceId: one.id, version: one.version }])
    const now = (await as('GET', `/invoicing/invoices/${one.id}`)).invoice
    await as('PATCH', `/invoicing/invoices/${one.id}`, { version: now.version, causale: 'Changed after the press' })
    expect(await go(row!.press.id)).toBe('refused')
    expect(await press(row!.press.id)).toMatchObject({ status: 'REFUSED', problem: [{ code: 'CHANGED' }] })
    const listed = (await as('GET', '/invoicing/presses')).presses
    expect(listed).toEqual([expect.objectContaining({ id: row!.press.id, status: 'REFUSED', problems: [expect.objectContaining({ code: 'CHANGED' })] })])
    await as('DELETE', `/invoicing/invoices/${one.id}`)
    expect((await as('GET', '/invoicing/presses')).presses).toEqual([])

    const two = await draft()
    await stepUp(h, second, secondSecret)
    const [mine] = await ask([{ invoiceId: two.id, version: two.version }], {}, second)
    await admin(`UPDATE "RoleAssignment" SET "validTo" = now() - interval '1 minute', "validFrom" = now() - interval '2 days' WHERE "userId" = $1`, [secondId])
    expect(await go(mine!.press.id)).toBe('refused')
    expect(await press(mine!.press.id)).toMatchObject({ status: 'REFUSED', problem: [{ code: 'NO_RIGHT' }] })
    await admin(`UPDATE "RoleAssignment" SET "validTo" = NULL WHERE "userId" = $1`, [secondId])
    expect((await counts()).next).toBe(before.next)
    await as('DELETE', `/invoicing/invoices/${two.id}`)
  })

  it('several at once: a row that cannot go says why, the others go; Undo takes the waiting ones back', async () => {
    const one = await draft()
    const two = await draft()
    await code()
    const rows = await ask([{ invoiceId: one.id, version: one.version }, { ddtIds: [ddt.id] }, { invoiceId: two.id, version: two.version }], { mail: false })
    expect(rows.map((row) => row.press === null)).toEqual([false, true, false])
    expect(rows[1]!.problems[0].message).toMatch(/nothing|invoiced|draft/i)
    await go(rows[0]!.press.id)
    const answer = await as('POST', '/invoicing/presses/undo', { pressIds: [rows[0]!.press.id, rows[2]!.press.id] })
    expect(answer).toMatchObject({ takenBack: 1, refused: [{ id: rows[0]!.press.id, code: 'ACTED', number: expect.stringContaining('FT-') }] })
  })

  it('twenty at once go in ONE moment: when the answer is back every row still has its ten seconds, and one Undo takes them all back', async () => {
    const drafts: Json[] = []
    for (let index = 0; index < 20; index += 1) drafts.push(await draft())
    await code()
    const asked = await as('POST', '/invoicing/presses/invoices', { items: drafts.map((row) => ({ invoiceId: row.id, version: row.version })), mail: false }, 201)
    const back = Date.now()
    const going = asked.results.map((row: Json) => row.press)
    expect(going.every(Boolean), JSON.stringify(asked.results.map((row: Json) => row.problems))).toBe(true)
    expect(new Set(going.map((row: Json) => row.goesAt)).size).toBe(1)
    expect(asked.waitSeconds).toBe(10)
    // The screen counts what is left of the wait, and the server keeps room for the Undo itself.
    expect(new Date(going[0].goesAt).getTime() - back).toBeGreaterThan(asked.waitSeconds * 1000 + 19 * PRESS_ROW_MS / 2)
    expect(await as('POST', '/invoicing/presses/undo', { pressIds: going.map((row: Json) => row.id) })).toEqual({ takenBack: 20, refused: [] })
    expect(Date.now()).toBeLessThan(new Date(going[0].goesAt).getTime())
  }, 120_000)

  it('an error nobody expected on one row is that row\'s answer: the others go, and the page hears of all of them', async () => {
    const [one, two, three] = [await draft(), await draft(), await draft()]
    await admin(`CREATE FUNCTION test_press_breaks() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."recordId" = '${two.id}' THEN RAISE EXCEPTION 'broken pipe' USING ERRCODE = 'XX000'; END IF; RETURN NEW; END $$`)
    await admin(`CREATE TRIGGER test_press_breaks BEFORE INSERT ON "MoneyPress" FOR EACH ROW EXECUTE FUNCTION test_press_breaks()`)
    try {
      await code()
      const rows = await ask([one, two, three].map((row) => ({ invoiceId: row.id, version: row.version })), { mail: false })
      expect(rows.map((row) => row.press === null)).toEqual([false, true, false])
      expect(rows[1]!.problems).toEqual([expect.objectContaining({ code: 'INTERNAL_ERROR' })])
      expect(JSON.stringify(rows[1]!.problems)).not.toContain('broken pipe')
      // The same of an Undo: what can be taken back is, and the row that broke is named.
      expect(await as('POST', '/invoicing/presses/undo', { pressIds: [rows[0]!.press.id, rows[2]!.press.id] })).toEqual({ takenBack: 2, refused: [] })
    } finally {
      await admin('DROP TRIGGER test_press_breaks ON "MoneyPress"')
      await admin('DROP FUNCTION test_press_breaks()')
    }
  })
})

describe('an invoice that is not at the tax office', () => {
  const waits = async (id: string): Promise<Json | undefined> => (await as('GET', '/invoicing/work')).notSent.rows.find((row: Json) => row.id === id)
  const issued = async (over: Json): Promise<Json> => {
    const one = await draft()
    await code()
    const [row] = await ask([{ invoiceId: one.id, version: one.version }], { mail: false, ...over })
    expect(row!.problems).toEqual([])
    expect(await waits(one.id)).toBeUndefined()
    await go(row!.press.id)
    return one
  }
  const link = async (state: string) => admin(`UPDATE "IntegrationAccount" SET status = $2 WHERE "tenantId" = $1 AND provider = 'SDI'`, [A.tenant, state])

  it('nobody asked for it, or the sending was refused before it began: a row with why and its last day; sent, it goes', async () => {
    const one = await issued({})
    const today = businessDate(new Date())
    const row = await waits(one.id)
    expect(row).toMatchObject({ number: expect.stringContaining('FT-'), why: 'NOT_ASKED', problem: null, issueDate: today, daysLeft: 12, gross: expect.any(Number) })
    // The one that went to the tax office with its press waits for nobody.
    expect(await waits(S.issued)).toBeUndefined()
    // To the customer only, on purpose, while the link is paused: it is not the bookkeeper's, it waits here for whoever sends it.
    const other = await draft()
    await code()
    await link('PAUSED')
    try {
      const [asked] = await ask([{ invoiceId: other.id, version: other.version }], { mail: false })
      expect(await go(asked!.press.id)).toBe('done')
      expect(await waits(other.id)).toMatchObject({ why: 'NOT_ASKED', problem: null })
      // A send that failed after the number was taken says so.
      await admin(`SET session_replication_role = 'replica'`)
      await admin(`UPDATE "MoneyPress" SET outcome = outcome || '{"taxOffice":{"state":"NOT_SENT","problem":"PAUSED"}}'::jsonb WHERE id = $1`, [asked!.press.id])
      await admin(`SET session_replication_role = 'origin'`)
    } finally {
      await link('ACTIVE')
    }
    expect(await waits(other.id)).toMatchObject({ why: 'NOT_SENT', problem: 'PAUSED' })
    await code()
    await as('POST', `/invoicing/invoices/${other.id}/sdi/send`, {})
    expect(await waits(other.id)).toBeUndefined()
  })

  it('several with one press: each goes to the tax office as its own company is linked; a paused link, or two, is no "not linked"', async () => {
    const ready = async () => {
      const row = await draft()
      return { invoiceId: row.id as string, version: row.version as number }
    }
    const [one, two, three] = [await ready(), await ready(), await ready()]
    const leftOut = { mail: false, taxOffice: undefined }
    const numbers = async () => (await counts()).next
    const before = await numbers()
    const customerOnly = (id: string) => admin(`SELECT after FROM "AuditLog" WHERE action = 'invoices.customerOnly' AND "recordId" = $1`, [id])
    await code()
    const refused = async (rows: Json[], code: string) => {
      expect(rows.map((row) => [row.press, row.problems[0].code])).toEqual(rows.map(() => [null, code]))
      expect(await numbers()).toBe(before)
      for (const row of [one, two]) expect((await invoice(row.invoiceId))!.status).toBe('DRAFT')
    }
    await link('PAUSED')
    const second = newId()
    try {
      expect((await as('POST', '/invoicing/presses/check', { invoiceId: one.invoiceId })).taxOffice).toBe('paused')
      expect((await as('GET', `/invoicing/settings/topics?companyId=${A.companyA}`)).topics.taxOffice).toMatchObject({ linked: false, stopped: 'paused' })
      await refused(await ask([one, two], leftOut), 'LINK_PAUSED')
      await refused(await ask([one, two], { mail: false, taxOffice: true }), 'LINK_PAUSED')
      await link('ACTIVE')
      await admin(`INSERT INTO "IntegrationAccount" SELECT (jsonb_populate_record(NULL::"IntegrationAccount", to_jsonb(t) || $2::jsonb)).* FROM "IntegrationAccount" t WHERE "tenantId" = $1 AND provider = 'SDI' AND "companyId" = $3 LIMIT 1`, [A.tenant, JSON.stringify({ id: second, code: 'sdi-second' }), A.companyA])
      await refused(await ask([one, two], leftOut), 'LINK_SEVERAL')
      await admin(`DELETE FROM "IntegrationAccount" WHERE id = $1`, [second])
      // Paused in the seconds between the press and its moment: refused, and no number is taken.
      const [late] = await ask([three], leftOut)
      await link('PAUSED')
      expect(await go(late!.press.id)).toBe('refused')
      expect(await press(late!.press.id)).toMatchObject({ status: 'REFUSED', problem: [expect.objectContaining({ code: 'LINK_PAUSED' })] })
      expect(await numbers()).toBe(before)
      // "To the customer only" is a person's word, and it is written down.
      const [only] = await ask([{ ...three, version: (await as('GET', `/invoicing/invoices/${three.invoiceId}`)).invoice.version }], { mail: false, taxOffice: false })
      expect(only!.problems).toEqual([])
      expect(await customerOnly(three.invoiceId)).toEqual([{ after: { taxOffice: false, link: 'paused' } }])
      await as('POST', `/invoicing/presses/${only!.press.id}/undo`)
    } finally {
      await admin(`DELETE FROM "IntegrationAccount" WHERE id = $1`, [second])
      await link('ACTIVE')
    }
    const fresh = { ...three, version: (await as('GET', `/invoicing/invoices/${three.invoiceId}`)).invoice.version }
    const all = await ask([one, two, fresh], leftOut)
    for (const row of all) {
      expect(await go(row.press.id)).toBe('done')
      expect(await press(row.press.id)).toMatchObject({ status: 'DONE', outcome: { taxOffice: { state: 'SENT' } } })
    }
    expect(await customerOnly(one.invoiceId)).toEqual([])
    expect((await as('GET', '/invoicing/presses')).presses.filter((row: Json) => [one, two, three].some((mine) => mine.invoiceId === row.recordId))).toEqual([])
  })

  it('two companies in one press: each invoice goes as its own company is linked, and one company’s paused link holds only its own', async () => {
    const boss = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }, { email: 'both.companies@press-a.example.com', role: 'owner' })
    const owner = new Browser(h.app)
    await owner.signIn(ns.a, boss.email, boss.password)
    const bossSecret = await enrolTotp(h, owner)
    const made = async (companyId: string) => {
      const row = await draft(companyId, owner)
      return { companyId, goods: { invoiceId: row.id as string, version: row.version as number } }
    }
    const pressed = async (rows: { goods: Json }[]) => {
      await stepUp(h, owner, bossSecret)
      return ask(rows.map((row) => row.goods), { mail: false, taxOffice: undefined }, owner)
    }
    expect((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE provider = 'SDI' AND "companyId" = $1`, [A.companyB]))).toEqual([])
    // A is linked, B is not: one press, two answers.
    const [a1, b1] = [await made(A.companyA), await made(A.companyB)]
    const first = await pressed([b1, a1])
    expect(first.map((row) => row.problems)).toEqual([[], []])
    for (const row of first) expect(await go(row.press.id)).toBe('done')
    expect((await press(first[0]!.press.id)).outcome.taxOffice).toBeUndefined()
    expect((await press(first[1]!.press.id)).outcome.taxOffice).toMatchObject({ state: 'SENT' })
    // Its bookkeeper sends B's: it waits here for nobody.
    await as('POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [b1.goods.invoiceId], sent: true }, 200, owner)
    // Now B is linked and A's link is paused: B's goes there, A's waits and takes no number.
    const account = newId()
    const [a2, b2] = [await made(A.companyA), await made(A.companyB)]
    await admin(`INSERT INTO "IntegrationAccount" SELECT (jsonb_populate_record(NULL::"IntegrationAccount", to_jsonb(t) || $2::jsonb)).* FROM "IntegrationAccount" t WHERE provider = 'SDI' AND "companyId" = $1 LIMIT 1`, [A.companyA, JSON.stringify({ id: account, code: 'sdi-b', companyId: A.companyB })])
    try {
      await admin(`UPDATE "IntegrationAccount" SET status = 'PAUSED' WHERE provider = 'SDI' AND "companyId" = $1`, [A.companyA])
      const [held, goes] = await pressed([a2, b2])
      expect([held!.press, held!.problems[0].code]).toEqual([null, 'LINK_PAUSED'])
      expect(await go(goes!.press.id)).toBe('done')
      expect((await press(goes!.press.id)).outcome.taxOffice).toMatchObject({ state: 'SENT' })
      expect(await invoice(a2.goods.invoiceId)).toMatchObject({ status: 'DRAFT', number: null })
    } finally {
      await admin(`UPDATE "IntegrationAccount" SET status = 'ACTIVE' WHERE provider = 'SDI' AND "companyId" = $1`, [A.companyA])
      await admin(`UPDATE "IntegrationAccount" SET status = 'DISABLED' WHERE id = $1`, [account])
    }
  })

  it('the invoice of a deposit that nobody sent goes with the invoice that takes it off, and before it', async () => {
    const orderId = moneyA.shipping.quality.production.salesOrderId
    const requestId = newId()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 10, 'EUR', 12200, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT' FROM "SalesOrder" WHERE id = $2`, [requestId, orderId])
    await code()
    const paid = await as('POST', '/payments/deposit-received', { depositRequestId: requestId, amount: 12_200, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    const deposit = paid.depositInvoice.invoice as Json
    expect(deposit).toMatchObject({ docType: 'TD02', status: 'ISSUED' })
    expect(await waits(deposit.id)).toMatchObject({ why: 'NOT_ASKED' })
    // An invoice of goods that takes it off (its line written by hand), and its press after the number: only the sending is left.
    const goodsInvoice = await issued({})
    const pattern = await draft()
    const [first] = await ask([{ invoiceId: pattern.id, version: pattern.version }], { mail: false, taxOffice: true })
    await as('POST', `/invoicing/presses/${first!.press.id}/undo`)
    const pressId = newId()
    const row = (table: string, from: string, over: Json) => admin(`INSERT INTO "${table}" SELECT (jsonb_populate_record(NULL::"${table}", to_jsonb(t) || $2::jsonb)).* FROM "${table}" t WHERE id = $1`, [from, JSON.stringify(over)])
    const [line] = await admin(`SELECT id FROM "InvoiceLine" WHERE "invoiceId" = $1`, [goodsInvoice.id])
    await admin(`SET session_replication_role = 'replica'`)
    try {
      await row('InvoiceLine', line!.id, { id: newId(), seq: 99, kind: 'DEPOSIT_DEDUCTION', depositInvoiceId: deposit.id, netAmount: 0, grossAmount: 0 })
      await row('MoneyPress', first!.press.id, { id: pressId, recordId: goodsInvoice.id, status: 'ACTED', takenBackAt: null, takenBackById: null, actedAt: new Date().toISOString(), outcome: { number: goodsInvoice.number } })
    } finally {
      await admin(`SET session_replication_role = 'origin'`)
    }
    expect(await go(pressId)).toBe('done')
    expect(await press(pressId)).toMatchObject({ status: 'DONE', outcome: { taxOffice: { state: 'SENT' } } })
    const sent = await admin(`SELECT "invoiceId" FROM "SdiSubmission" WHERE "invoiceId" = ANY($1::uuid[]) ORDER BY "createdAt", id`, [[deposit.id, goodsInvoice.id]])
    expect(sent.map((entry) => entry.invoiceId)).toEqual([deposit.id, goodsInvoice.id])
    expect(await waits(deposit.id)).toBeUndefined()
  })

  it('sent from its own page the deposit’s invoice goes first as well, also after a send that failed; one the tax office refused keeps it here', async () => {
    const replica = async (sql: string, values: unknown[]) => {
      await admin(`SET session_replication_role = 'replica'`)
      try {
        await admin(sql, values)
      } finally {
        await admin(`SET session_replication_role = 'origin'`)
      }
    }
    /** An issued invoice of goods that takes off a deposit's issued invoice, which stands at the tax office as `status` says. */
    const pair = async (status: 'ERROR' | 'REJECTED') => {
      const requestId = newId()
      await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") SELECT $1, "tenantId", "companyId", "partyId", id, 'ACCONTO', 10, 'EUR', 6100, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT' FROM "SalesOrder" WHERE id = $2`, [requestId, moneyA.shipping.quality.production.salesOrderId])
      await code()
      const deposit = (await as('POST', '/payments/deposit-received', { depositRequestId: requestId, amount: 6_100, receivedOn: businessDate(new Date()), externalRef: `TRN-SDI-${status}`, notTheSame: true }, 201)).depositInvoice.invoice as Json
      const goods = await issued({})
      await replica(`INSERT INTO "InvoiceLine" SELECT (jsonb_populate_record(NULL::"InvoiceLine", to_jsonb(t) || $2::jsonb)).* FROM "InvoiceLine" t WHERE "invoiceId" = $1 LIMIT 1`, [goods.id, JSON.stringify({ id: newId(), seq: 99, kind: 'DEPOSIT_DEDUCTION', depositInvoiceId: deposit.id, netAmount: 0, grossAmount: 0 })])
      await replica(`UPDATE "Invoice" SET status = $2::"InvoiceStatus" WHERE id = $1`, [deposit.id, status])
      return { deposit, goods }
    }
    const sends = async (ids: string[]) => (await admin(`SELECT "invoiceId" FROM "SdiSubmission" WHERE "invoiceId" = ANY($1::uuid[]) ORDER BY "createdAt", id`, [ids])).map((entry) => entry.invoiceId)
    const failed = await pair('ERROR')
    expect((await as('GET', `/invoicing/invoices/${failed.goods.id}/sdi`)).sdi.depositsFirst).toEqual([{ id: failed.deposit.id, number: failed.deposit.number, refused: false }])
    await code()
    const answer = await as('POST', `/invoicing/invoices/${failed.goods.id}/sdi/send`, {})
    expect(answer.sdi.depositsFirst).toEqual([])
    expect(await sends([failed.deposit.id, failed.goods.id])).toEqual([failed.deposit.id, failed.goods.id])
    const refused = await pair('REJECTED')
    expect((await as('GET', `/invoicing/invoices/${refused.goods.id}/sdi`)).sdi.depositsFirst).toMatchObject([{ number: refused.deposit.number, refused: true }])
    await code()
    const no = await as('POST', `/invoicing/invoices/${refused.goods.id}/sdi/send`, {}, 409)
    expect(JSON.stringify(no)).toContain('sdi/DEPOSIT_REFUSED')
    expect(await sends([refused.deposit.id, refused.goods.id])).toEqual([])
  })

  it('"It went another way" takes one or several away, and gives them back; not by who does not make invoices, not for a draft', async () => {
    const [one, two] = [await issued({}), await issued({})]
    const say = (body: Json, status = 200) => as('POST', '/invoicing/invoices/sent-elsewhere', body, status)
    expect((await say({ invoiceIds: [one.id, two.id], sent: true })).changed.sort()).toEqual([one.id, two.id].sort())
    expect([await waits(one.id), await waits(two.id)]).toEqual([undefined, undefined])
    expect((await say({ invoiceIds: [one.id, two.id], sent: true })).changed).toEqual([])
    await say({ invoiceIds: [one.id, two.id], sent: false })
    expect(await waits(two.id)).toBeDefined()
    await say({ invoiceIds: [(await draft()).id], sent: true }, 409)
    expect((await wall('companyB', 'POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [one.id], sent: true })).status).toBe(404)
  })

  it('the days are the company\'s: 5 there, 5 on the row; a company abroad has no such row', async () => {
    const one = await issued({})
    await admin(`INSERT INTO "CompanyEInvoiceSettings" (id, "tenantId", "companyId", "sendWithinDays") VALUES ($1, $2, $1, 5) ON CONFLICT (id) DO UPDATE SET "sendWithinDays" = 5`, [A.companyA, A.tenant])
    expect(await waits(one.id)).toMatchObject({ daysLeft: 5 })
    await expect(admin(`UPDATE "CompanyEInvoiceSettings" SET "sendWithinDays" = 31 WHERE id = $1`, [A.companyA])).rejects.toThrow(/1 to 30 days/)
    const [company] = await admin(`SELECT country, address FROM "Company" WHERE id = $1`, [A.companyA])
    await admin(`UPDATE "Company" SET country = 'PK', address = address || '{"country":"PK"}'::jsonb WHERE id = $1`, [A.companyA])
    expect((await as('GET', '/invoicing/work')).notSent.count).toBe(0)
    await admin(`UPDATE "Company" SET country = $2, address = $3::jsonb WHERE id = $1`, [A.companyA, company!.country, JSON.stringify(company!.address)])
  })

  it('"our accountant gives them in", once for the company: only what is issued in that time goes with them; nothing nobody sent vanishes; twice only with a yes', async () => {
    const boss = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }, { email: 'who.owner@press-a.example.com', role: 'owner' })
    const owner = new Browser(h.app)
    await owner.signIn(ns.a, boss.email, boss.password)
    const bossSecret = await enrolTotp(h, owner)
    const rules = async (body: Json) => {
      await stepUp(h, owner, bossSecret)
      return (await as('PUT', `/invoicing/e-invoicing/settings/${A.companyA}/rules`, body, 200, owner)).company
    }
    const again = (id: string, body: Json, status: number) => as('POST', `/invoicing/invoices/${id}/sdi/send`, body, status)
    const before = await issued({})
    const kept = await issued({})
    const refusedOne = await issued({})
    expect(await waits(before.id)).toBeDefined()
    // The days are saved too (their word is in the event's list).
    expect((await rules({ sendWithinDays: 7 })).sendWithinDays).toBe(7)
    // One the tax office refused: a person of ours repairs it, whoever gives in the next ones.
    await admin('ALTER TABLE "Invoice" DISABLE TRIGGER USER')
    await admin(`UPDATE "Invoice" SET status = 'REJECTED' WHERE id = $1`, [refusedOne.id])
    await admin('ALTER TABLE "Invoice" ENABLE TRIGGER USER')
    // What the app has not sent yet: a person says who gives these in, of the number they saw.
    const seen = async () => ((await as('GET', '/invoicing/e-invoicing/settings', undefined, 200, owner)).companies as Json[]).find((row) => row.companyId === A.companyA)!.notSent
    const waiting = await seen()
    expect(waiting.count).toBeGreaterThanOrEqual(2)
    await stepUp(h, owner, bossSecret)
    const unsaid = await as('PUT', `/invoicing/e-invoicing/settings/${A.companyA}/rules`, { accountantSends: true }, 409, owner)
    expect(unsaid.error.issues[0].path).toBe('refusal/NOT_SENT')
    expect(unsaid.error.message).toContain(`${waiting.count} invoices are not at the tax office yet`)
    await as('PUT', `/invoicing/e-invoicing/settings/${A.companyA}/rules`, { accountantSends: true, notSent: { who: 'APP', count: waiting.count + 1 } }, 409, owner)
    // One went with a person's own word; the others stay with the app and stay in To do.
    await as('POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [before.id], sent: true })
    expect((await rules({ accountantSends: true, notSent: { who: 'APP', count: waiting.count - 1 } })).accountantSends).toBe(true)
    expect(await waits(before.id)).toBeUndefined()
    expect(await waits(kept.id)).toBeDefined()
    const mine = await draft()
    expect(await as('POST', '/invoicing/presses/check', { invoiceId: mine.id })).toMatchObject({ taxOffice: 'accountant', depositsUnsent: [] })
    const during = await issued({})
    expect(await waits(during.id)).toBeUndefined()
    // It would be there twice: the press asks, and goes only with a yes.
    await code()
    expect((await as('GET', `/invoicing/invoices/${during.id}/sdi`)).sdi.wentAnotherWay).toBe(true)
    expect((await again(during.id, {}, 409)).error.issues[0].path).toBe('sdi/WENT_ANOTHER_WAY')
    expect((await again(during.id, { again: true }, 200)).sdi.sends).toHaveLength(1)
    // What the app kept goes from here, whoever gives in the new ones.
    expect((await again(kept.id, {}, 200)).sdi.sends).toHaveLength(1)
    // The app takes it over: only what was issued in that time went with the accountant.
    const second = await issued({})
    await rules({ accountantSends: false })
    const after = await issued({})
    expect([await waits(second.id), (await waits(after.id))?.why]).toEqual([undefined, 'NOT_ASKED'])
    expect((await invoice(refusedOne.id))!.status).toBe('REJECTED')
    expect((await as('GET', '/invoicing/work')).refused.rows.map((row: Json) => row.id)).toContain(refusedOne.id)
    // Once more, and everything that waits goes with the accountant: what went in the first time is written down, and stays gone.
    const rest = await seen()
    await rules({ accountantSends: true, notSent: { who: 'ACCOUNTANT', count: rest.count } })
    expect((await as('GET', '/invoicing/work')).notSent.count).toBe(0)
    await rules({ accountantSends: false })
    expect([await waits(second.id), await waits(after.id)]).toEqual([undefined, undefined])
    // Each of them has its way back.
    await as('POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [after.id], sent: false })
    expect(await waits(after.id)).toBeDefined()
    // A person's word counts only while it waits: sent from here and refused, it is ours to repair, and the next send asks nothing.
    const now = async (sql: string, values: unknown[]) => {
      for (const table of ['Invoice', 'SdiSubmission']) await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
      await admin(sql, values)
      for (const table of ['Invoice', 'SdiSubmission']) await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
    }
    const another = async (id: string) => (await as('GET', `/invoicing/invoices/${id}/sdi`)).sdi.wentAnotherWay
    expect(await another(before.id)).toBe(true)
    await now(`UPDATE "Invoice" SET status = 'REJECTED' WHERE id = $1`, [before.id])
    expect(await another(before.id)).toBe(false)
    await now(`UPDATE "Invoice" SET status = 'ISSUED' WHERE id = $1`, [before.id])
    // One that a send of ours has at this moment is not asked: it is said, and the app finishes it.
    const asked = await seen()
    await now(`UPDATE "SdiSubmission" SET status = 'SENDING' WHERE "invoiceId" = $1`, [kept.id])
    await now(`UPDATE "Invoice" SET status = 'ISSUED' WHERE id = $1`, [kept.id])
    expect(await seen()).toEqual({ ...asked, onTheWay: [(await invoice(kept.id))!.number] })
  })
})

describe('what the queue lost', () => {
  const sweep = (after: number) => runMoneySweep({ database: h.database, log: { info() {}, error() {} }, runtime: () => ({ files: processFiles(), sdi, clock: { now: () => new Date(serverClock.now().getTime() + after) } }) })
  it('a press whose job never ran goes with the sweep, once, and its mail once; before its time it is left alone', async () => {
    await code()
    const mine = await draft()
    const [asked] = await ask([{ invoiceId: mine.id, version: mine.version }], { mail: true })
    expect(asked!.problems).toEqual([])
    await sweep(PRESS_WAIT_MS)
    expect(await press(asked!.press.id)).toMatchObject({ status: 'WAITING' })
    await sweep(PRESS_WAIT_MS + 120_000)
    await sweep(PRESS_WAIT_MS + 180_000)
    await go(asked!.press.id)
    expect(await press(asked!.press.id)).toMatchObject({ status: 'DONE', outcome: { mail: { state: 'QUEUED' } } })
    expect((await invoice(mine.id))!.number).toMatch(/^FT-/)
    expect(await mails(mine.id)).toHaveLength(1)
    // Days later the mail comes back: the invoice stands in To do until one goes.
    const open = async () => (await as('GET', '/invoicing/presses')).presses.find((row: Json) => row.recordId === mine.id)
    expect(await open()).toBeUndefined()
    await admin('ALTER TABLE "EmailOutbound" DISABLE TRIGGER USER')
    await admin(`UPDATE "EmailOutbound" SET status = 'BOUNCED' WHERE "recordId" = $1`, [mine.id])
    expect(await open()).toMatchObject({ status: 'DONE', mail: { state: 'NOT_SENT', problem: 'CAME_BACK' } })
    await admin(`UPDATE "EmailOutbound" SET status = 'SENT' WHERE "recordId" = $1`, [mine.id])
    await admin('ALTER TABLE "EmailOutbound" ENABLE TRIGGER USER')
    expect(await open()).toBeUndefined()
  })

  it('killed between the number and the mail: the sweep finishes it with one mail', async () => {
    await code()
    const mine = await draft()
    const [asked] = await ask([{ invoiceId: mine.id, version: mine.version }], { mail: true })
    const files = processFiles()
    // The machine stops while the paper is being made: the number is taken, nothing followed.
    const broken = { ...files, storage: undefined } as never
    await goPress({ files: broken, sdi, clock: { now: () => new Date(serverClock.now().getTime() + PRESS_WAIT_MS + 1000) } }, callerFor(h.database, systemContext(A.tenant, newId())), asked!.press.id, newId()).catch(() => undefined)
    expect((await press(asked!.press.id)).status).toBe('ACTED')
    expect(await mails(mine.id)).toEqual([])
    await sweep(PRESS_WAIT_MS + 120_000)
    await sweep(PRESS_WAIT_MS + 180_000)
    expect((await press(asked!.press.id)).status).toBe('DONE')
    expect(await mails(mine.id)).toHaveLength(1)
  })
})

describe('without a mailbox', () => {
  it('the number stands, the mail is not sent and stands in the list until one goes; a link opens the paper', async () => {
    await admin(`UPDATE "EmailIdentity" SET status = 'DISABLED' WHERE "tenantId" = $1 AND "companyId" = $2`, [A.tenant, A.companyA])
    const one = await draft()
    expect((await as('POST', '/invoicing/presses/check', { invoiceId: one.id })).mail.problem).toBe('NO_MAILBOX')
    await code()
    const [row] = await ask([{ invoiceId: one.id, version: one.version }])
    await go(row!.press.id)
    expect(await press(row!.press.id)).toMatchObject({ status: 'DONE', outcome: { mail: { state: 'NOT_SENT', problem: 'NO_MAILBOX' } } })
    expect((await as('GET', '/invoicing/presses')).presses).toEqual([expect.objectContaining({ id: row!.press.id, status: 'DONE', mail: expect.objectContaining({ state: 'NOT_SENT', problem: 'NO_MAILBOX' }) })])
    expect((await as('GET', `/invoicing/invoices/${one.id}/mail`))).toMatchObject({ problem: 'NO_MAILBOX', maySend: false, sent: [] })
    // It stands in the list of what waits for a mailbox, to the customer's person for invoices; an invoice whose mail nobody asked for does not.
    const chief = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }, { email: 'chief.owner@press-a.example.com', role: 'owner' })
    const chiefs = new Browser(h.app)
    await chiefs.signIn(ns.a, chief.email, chief.password)
    await enrolTotp(h, chiefs)
    const waits = async () => ((await as('GET', '/integrations/mailbox/waited', undefined, 200, chiefs)).papers as Json[]).filter((paper) => paper.kind === 'INVOICE')
    const quiet = await draft()
    const [without] = await ask([{ invoiceId: quiet.id, version: quiet.version }], { mail: false })
    expect((await waits()).map((paper) => paper.id)).not.toContain(quiet.id) // it still waits for its Undo
    await go(without!.press.id)
    const listed = await waits()
    expect(listed.map((paper) => paper.id)).not.toContain(quiet.id)
    expect(listed.filter((paper) => paper.id === one.id)).toEqual([expect.objectContaining({ kind: 'INVOICE', number: (await invoice(one.id))!.number, to: 'accounts.p1@example.com', newLink: false, blocked: false })])
    // The same one, if no mail had ever left from this company before it: then nobody could have asked.
    const later = async (by: string) => {
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "EmailOutbound" SET "sentAt" = "sentAt" + $2::interval WHERE "companyId" = $1 AND "sentAt" IS NOT NULL`, [A.companyA, by])
      await admin('SET session_replication_role = DEFAULT')
    }
    await later('2 years')
    expect((await waits()).map((paper) => paper.id)).toEqual(expect.arrayContaining([one.id, quiet.id]))
    await later('-2 years')
    expect((await as('POST', `/invoicing/invoices/${one.id}/mail`, {}, 409)).error.issues[0].path).toBe('mail/NO_MAILBOX')

    const link = await as('POST', `/invoicing/invoices/${one.id}/paper-link`, {}, 201)
    const token = String(link.url).split('#token=')[1]!
    const opened = await h.app.inject({ method: 'GET', url: '/link/files', headers: { 'x-factory-link': token } })
    expect(opened.statusCode, opened.body).toBe(200)
    expect(opened.json().files).toHaveLength(1)

    await admin(`UPDATE "EmailIdentity" SET status = 'ACTIVE' WHERE "tenantId" = $1 AND "companyId" = $2`, [A.tenant, A.companyA])
    // Who sees no prices gets no invoice: the next person by itself, and by hand it is said which way is open.
    await withLoginWithoutPrices(h.database, { tenantId: A.tenant, partyId: A.brand, email: 'accounts.p1@example.com' }, async () => {
      const [accounts] = await admin<{ id: string }>(`SELECT id FROM "PartyContact" WHERE "partyId" = $1 AND email = 'accounts.p1@example.com'`, [A.brand])
      const next = (await as('GET', `/invoicing/invoices/${one.id}/mail`)).contacts as { id: string; email: string }[]
      expect(next.map((contact) => contact.email)).not.toContain('accounts.p1@example.com')
      expect((await as('POST', `/invoicing/invoices/${one.id}/mail`, { contactId: accounts!.id }, 409)).error.issues[0].path).toBe('mail/NO_PRICES')
      const rest = async (emails: readonly string[]): Promise<void> => {
        const [email, ...others] = emails
        if (email) return withLoginWithoutPrices(h.database, { tenantId: A.tenant, partyId: A.brand, email }, () => rest(others))
        expect(await as('GET', `/invoicing/invoices/${one.id}/mail`)).toMatchObject({ contacts: [], problem: 'NO_PRICES', maySend: false })
      }
      await rest([...new Set(next.map((contact) => contact.email))])
    })
    expect((await as('POST', `/invoicing/invoices/${one.id}/mail`, { message: 'Here it is.' }, 201)).to).toEqual(['accounts.p1@example.com'])
    expect((await as('GET', '/invoicing/presses')).presses).toEqual([])
    expect((await as('GET', `/invoicing/invoices/${one.id}/mail`)).sent).toHaveLength(1)
    expect((await waits()).map((paper) => paper.id)).not.toContain(one.id)
  })
})

describe('a reminder waits the same way', () => {
  it('goes with the text of who pressed, in their name; taken back before, it still waits for a person', async () => {
    // One a person wrote: it may leave while the ladder is switched off.
    const waiting = (await as('GET', '/receivables/reminders?view=toApprove')).reminders.find((row: Json) => row.action === 'EMAIL')
    // The seeds left money of this customer on no invoice: who presses says why it goes all the same.
    const override = { reason: 'Made-up: that money is for another order', codes: ['HOLD_UNPLACED_PAYMENT'] }
    const [first] = (await as('POST', '/invoicing/presses/reminders', { items: [{ id: waiting.id, version: waiting.version }], override }, 201)).results
    expect(first, JSON.stringify(first.problems)).toMatchObject({ problems: [], press: { kind: 'REMINDER_SEND', status: 'WAITING' } })
    await as('POST', `/invoicing/presses/${first.press.id}/undo`)
    expect((await as('GET', `/receivables/reminders/${waiting.id}`)).reminder).toMatchObject({ status: 'PREPARED', version: waiting.version })
    const [again] = (await as('POST', '/invoicing/presses/reminders', { items: [{ id: waiting.id, version: waiting.version, subject: 'About your invoice', body: 'Did you pay already?' }], override }, 201)).results
    expect(await go(again.press.id)).toBe('done')
    const sent = (await as('GET', `/receivables/reminders/${waiting.id}`)).reminder
    expect(sent).toMatchObject({ status: 'SENT', text: { subject: 'About your invoice', body: 'Did you pay already?' }, approvedBy: { id: (await as('GET', '/auth/office/me')).user.id } })
    expect(await mails(waiting.id)).toHaveLength(1)
    expect((await as('POST', `/invoicing/presses/${again.press.id}/undo`, {}, 409)).error.issues[0].path).toBe('undo/ACTED')
  })

  describe('what holds it', () => {
    let invoiceId: string
    let orderId: string
    /** A fresh reminder by hand for the invoice that is owed. */
    const waiting = async (): Promise<Json> => (await as('POST', '/receivables/reminders', { companyId: A.companyA, partyId: A.brand, invoiceIds: [invoiceId] }, 201)).reminder
    const send = async (reminder: Json, over: Json = {}): Promise<Json> => (await as('POST', '/invoicing/presses/reminders', { items: [{ id: reminder.id, version: reminder.version }], ...over }, 201)).results[0]
    const cancel = async (reminder: Json) => as('POST', `/receivables/reminders/${reminder.id}/cancel`, { version: (await as('GET', `/receivables/reminders/${reminder.id}`)).reminder.version, reason: 'Made-up: not this one' })
    const says = async (): Promise<string> => {
      const noticeId = newId()
      const [order] = await admin(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [orderId])
      await admin(`INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn") VALUES ($1, $2, $3, $4, $5, 41000, 'EUR', '2026-11-12')`, [noticeId, A.tenant, order!.companyId, order!.partyId, orderId])
      return noticeId
    }
    const notHere = async (noticeId: string) => as('POST', `/sales/orders/${orderId}/payment-notices/${noticeId}/answer`, { version: 1, state: 'DISMISSED' })
    /** Which holds a press names, and that nothing waits and nothing went. */
    const heldBy = async (reminder: Json): Promise<string[]> => {
      const row = await send(reminder)
      expect(row.press).toBeNull()
      expect((await as('GET', `/receivables/reminders/${reminder.id}`)).reminder.status).toBe('PREPARED')
      return row.problems.map((problem: Json) => problem.path)
    }

    // Some days later the invoice is past its day: only then is there something to remind of.
    const before = Date.now()
    afterAll(() => vi.setSystemTime(new Date(before)))
    beforeAll(async () => {
      // The mails of that day left on that day (no worker sends them here).
      await admin('ALTER TABLE "EmailOutbound" DISABLE TRIGGER USER')
      await admin(`UPDATE "EmailOutbound" SET status = 'SENT', "sentAt" = $1 WHERE "recordType" = 'PaymentReminder' AND status = 'QUEUED'`, [new Date()])
      await admin('ALTER TABLE "EmailOutbound" ENABLE TRIGGER USER')
      vi.setSystemTime(new Date(Date.now() + 20 * 86_400_000))
      invoiceId = (await admin(`SELECT "invoiceIds"[1] AS id FROM "PaymentReminder" WHERE "tenantId" = $1 LIMIT 1`, [A.tenant]))[0]!.id
      orderId = moneyA.shipping.quality.production.salesOrderId
    })

    it('money of the customer that is on no invoice holds it; so does a dispute, and no reason passes that one', async () => {
      const reminder = await waiting()
      const paymentId = newId()
      await admin(`INSERT INTO "Payment" (id, "tenantId", "companyId", "partyId", amount, currency, "receivedOn", "externalRef") VALUES ($1, $2, $3, $4, 5000, 'EUR', '2026-11-12', 'TEST-HOLD-50')`, [paymentId, A.tenant, A.companyA, A.brand])
      expect(await heldBy(reminder)).toContain('override/HOLD_UNPLACED_PAYMENT')
      const stop = (await as('POST', '/receivables/stops', { invoiceId, reason: 'DISPUTE', note: 'Made-up: the sleeves' }, 201)).stop
      expect(await heldBy(reminder)).toContain('check/HOLD_STOP_DISPUTE')
      const over = await send(reminder, { override: { reason: 'Made-up: send it all the same', codes: ['HOLD_STOP_DISPUTE', 'HOLD_UNPLACED_PAYMENT'] } })
      expect(over.press).toBeNull()
      await as('POST', `/receivables/stops/${stop.id}/lift`, { version: stop.version })
      await cancel(reminder)
    })

    it('what comes in while it waits holds it too: refused with why, never stuck, and no mail', async () => {
      const reminder = await waiting()
      const { press: waits } = await send(reminder, { override: { reason: 'Made-up: old money', codes: ['HOLD_UNPLACED_PAYMENT'] } })
      expect(waits).toMatchObject({ status: 'WAITING' })
      const noticeId = await says()
      expect(await go(waits.id)).toBe('refused')
      expect(await press(waits.id)).toMatchObject({ status: 'REFUSED', problem: [expect.objectContaining({ code: 'HOLD_SAID_PAID' })] })
      expect(await mails(reminder.id)).toEqual([])
      await notHere(noticeId)
      await cancel(reminder)
    })

    it('a rule of the database that says no ends the press as refused; an error that never ends does so with the last try', async () => {
      const passed = { override: { reason: 'Made-up: old money', codes: ['HOLD_UNPLACED_PAYMENT'] } }
      const boom = async (how: string) => {
        await admin(`CREATE OR REPLACE FUNCTION test_reminder_breaks() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION ${how}; END $$`)
        await admin(`DROP TRIGGER IF EXISTS test_reminder_breaks ON "PaymentReminder"`)
        await admin(`CREATE TRIGGER test_reminder_breaks AFTER UPDATE OF status ON "PaymentReminder" FOR EACH ROW WHEN (NEW.status = 'APPROVED') EXECUTE FUNCTION test_reminder_breaks()`)
      }
      try {
        const first = await waiting()
        const { press: ruled } = await send(first, passed)
        await boom(`'receivables: reminder % is not sent today', NEW."id" USING ERRCODE = 'check_violation'`)
        expect(await go(ruled.id)).toBe('refused')
        expect(await press(ruled.id)).toMatchObject({ status: 'REFUSED', problem: [expect.objectContaining({ code: 'DATABASE_RULE' })] })
        await boom(`'broken pipe' USING ERRCODE = 'XX000'`)
        const { press: broken } = await send((await as('GET', `/receivables/reminders/${first.id}`)).reminder, passed)
        await expect(go(broken.id)).rejects.toThrow()
        expect(await press(broken.id)).toMatchObject({ status: 'WAITING' })
        await expect(lastTry(broken.id)).rejects.toThrow()
        expect(await press(broken.id)).toMatchObject({ status: 'REFUSED', problem: [expect.objectContaining({ code: 'FAILED' })] })
        expect(await mails(first.id)).toEqual([])
        await admin(`DROP TRIGGER test_reminder_breaks ON "PaymentReminder"`)
        await cancel(first)
      } finally {
        await admin(`DROP TRIGGER IF EXISTS test_reminder_breaks ON "PaymentReminder"`)
        await admin('DROP FUNCTION IF EXISTS test_reminder_breaks()')
      }
    })

    it('"I paid" of the customer holds it at the press; a person who knows better says why, and that stays in the history', async () => {
      const reminder = await waiting()
      const noticeId = await says()
      expect(await heldBy(reminder)).toContain('override/HOLD_SAID_PAID')
      const passed = await send(reminder, { override: { reason: 'Made-up: the bank says no', codes: ['HOLD_SAID_PAID', 'HOLD_UNPLACED_PAYMENT'] } })
      expect(passed.press, JSON.stringify(passed.problems)).toMatchObject({ status: 'WAITING' })
      expect(await go(passed.press.id)).toBe('done')
      expect(await mails(reminder.id)).toHaveLength(1)
      const [said] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'receivables.send' AND "recordId" = $1`, [reminder.id])
      expect(said!.after.overridden).toMatchObject({ reason: 'Made-up: the bank says no', codes: expect.arrayContaining(['HOLD_SAID_PAID']) })
      await notHere(noticeId)
    })
  })
})

describe('one paper, one piece of news for its customer', () => {
  const people = { sameAddress: 'accounts.p1@example.com', pays: 'fina.finance@seed-racing.example', looks: 'vito.viewer@seed-racing.example', buys: 'made-up.buys@brand-p.example.com' }
  const ids = {} as Record<keyof typeof people, string>
  const done = new Set<string>()
  const partnerEvents = ['invoice.issued', 'partner_task.opened', 'thread.message_posted', 'email.outbound_left']
  /** What the worker does with every event so far: the request to pay follows the paper, then the customer's bell and mails. */
  const work = async (tell = true) => {
    for (;;) {
      const rows = (await admin<{ id: string; type: string; payload: Json; companyId: string | null }>(`SELECT id, type, payload, "companyId" FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2) ORDER BY "occurredAt", id`, [A.tenant, partnerEvents])).filter((row) => !done.has(row.id))
      if (rows.length === 0) return
      for (const row of rows) {
        done.add(row.id)
        if (!tell) continue
        const system = callerFor(h.database, systemContext(A.tenant, newId()))
        const event = { eventId: row.id, type: row.type, tenantId: A.tenant, companyId: row.companyId, siteId: null, payload: row.payload }
        for (const handler of paymentFollowUpHandlers().filter((entry) => entry.events.includes(row.type))) await handler.handle(event as never, { caller: system, attempt: 1 } as never)
        if (partnerFanOutEvents().includes(row.type)) await partnerFanOut(system, event as never, { unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
      }
    }
  }
  const news = async (who: keyof typeof people, recordId: string) => (await admin(`SELECT "messageKey", params FROM "Notification" WHERE "userId" = $1 AND "recordId" = $2 ORDER BY "createdAt", id`, [ids[who], recordId])) as { messageKey: string; params: Json }[]
  const mailed = async (who: keyof typeof people, about: string) => (await admin<{ subject: string }>(`SELECT subject FROM "EmailOutbound" WHERE $1 = ANY("to") AND subject LIKE '%' || $2 || '%' ORDER BY "createdAt"`, [people[who], about])).map((row) => row.subject)
  const pressed = async (row: Json, over: Json = {}) => {
    await code()
    const [asked] = await ask([{ invoiceId: row.id, version: row.version }], { mail: true, ...over })
    expect(asked!.press, JSON.stringify(asked!.problems)).toMatchObject({ status: 'WAITING' })
    expect(await go(asked!.press.id)).toBe('done')
    await work()
    return (await invoice(row.id))!.number as string
  }

  beforeAll(async () => {
    await portalWorld(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'SCA' }] })
    await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
      await client.portalSettings.upsert({ where: { id: A.brand }, create: { id: A.brand, partyId: A.brand, portalOn: true }, update: { portalOn: true } })
      for (const [who, roleKey] of [['sameAddress', 'customer-finance'], ['pays', 'customer-finance'], ['looks', 'customer-viewer'], ['buys', 'customer-buyer']] as const) {
        ids[who] = newId()
        await client.user.create({ data: { id: ids[who], email: people[who], displayName: who, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: A.brand, partnerKind: 'CUSTOMER' }, select: { id: true } })
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: A.tenant, key: roleKey } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: ids[who], roleId: role.id, allCompanies: true, partyIds: [A.brand], validFrom: new Date(Math.min(Date.now(), h.clock.now().getTime()) - 86_400_000) }, select: { id: true } })
      }
    })
    await work(false) // what came before is not this part's news
  })

  it('who sees no prices: the role says it, for a customer’s login only; who is invited or rests counts too', async () => {
    const at = { partyId: A.brand, companyId: A.companyA }
    await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
      const held = async () => [...(await withoutPrices(client, at, [...Object.values(people), 'made-up.nobody@example.com']))]
      expect(await held()).toEqual([people.looks])
      // Who is still theirs counts: invited, or resting. Who left is a plain contact again.
      for (const status of ['INVITED', 'SUSPENDED'] as const) {
        await client.user.update({ where: { id: ids.looks }, data: { status }, select: { id: true } })
        expect(await held(), status).toEqual([people.looks])
      }
      await client.user.update({ where: { id: ids.looks }, data: { status: 'DEACTIVATED' }, select: { id: true } })
      expect(await held()).toEqual([])
      await client.user.update({ where: { id: ids.looks }, data: { status: 'ACTIVE' }, select: { id: true } })
      // A contact without a login was never told "no prices"; the others keep their order.
      expect(await whoMayReadPrices(client, at, [{ email: 'made-up.nobody@example.com' }, { email: people.looks.toUpperCase() }, { email: people.pays }])).toEqual([{ email: 'made-up.nobody@example.com' }, { email: people.pays }])
      await expect(assertReadPrices(client, at, [people.pays, people.looks])).rejects.toMatchObject({ issues: [{ path: 'refusal/NO_PRICES', message: expect.any(String) }] })
    })
  })

  it('an invoice: who pays hears it once, with its day; the request stands on their Home; who has the paper by mail gets no second mail', async () => {
    const one = await draft()
    const number = await pressed(one)
    expect(await news('pays', one.id)).toEqual([{ messageKey: 'portal.invoice.issued', params: { toPay: true, toPayBy: expect.any(String) } }])
    expect(await admin(`SELECT status::text AS status FROM "PartnerTask" WHERE "recordId" = $1 AND kind = 'PAY_INVOICE'`, [one.id])).toEqual([{ status: 'OPEN' }])
    expect(await mailed('pays', number)).toEqual([`Invoice ${number} was issued: please pay it by 31 Dec`])
    // The invoice itself went to this address, with its PDF: that is their one mail.
    expect(await mailed('sameAddress', number)).toEqual([expect.stringMatching(new RegExp(`^(Invoice|Fattura) ${number}$`))])
    expect((await news('sameAddress', one.id)).map((row) => row.messageKey)).toEqual(['portal.invoice.issued'])
    // Who sees the prices and may not pay is told, and asked for nothing.
    expect(await news('buys', one.id)).toEqual([{ messageKey: 'portal.invoice.issued', params: { toPay: true, toPayBy: expect.any(String), pays: false } }])
    expect(await mailed('buys', number)).toEqual([`Invoice ${number} was issued: to be paid by 31 Dec`])
    // No price right, no news of money.
    expect(await news('looks', one.id)).toEqual([])
    S.toCredit = { ...one, number }
  })

  it('a credit note: named as one, with the invoice it lowers; no "pay" and no "new message" beside it', async () => {
    const note = (await as('POST', `/invoicing/invoices/${S.toCredit.id}/credit-note`, { reason: 'PRICE_REDUCTION', reasonText: 'Made-up: agreed', amount: 1000, amountBasis: 'NET' }, 201)).invoice
    const number = await pressed(note)
    expect(await news('pays', note.id)).toEqual([{ messageKey: 'portal.credit_note.issued', params: { ofInvoice: S.toCredit.number, forReturn: null } }])
    expect(await news('pays', S.toCredit.id)).toHaveLength(1)
    expect(await mailed('pays', number)).toEqual([`Credit note ${number} was issued: it lowers invoice ${S.toCredit.number}`])
    expect(await mailed('sameAddress', number)).toEqual([expect.stringMatching(new RegExp(`^(Credit note|Nota di credito) ${number}$`))])
  })

  it('a company on another clock: the news, the request and the invoice name the same day to pay', async () => {
    for (const zone of ['Asia/Karachi', 'America/New_York']) {
      await admin(`UPDATE "Company" SET timezone = $1 WHERE id = $2`, [zone, A.companyA])
      try {
        const one = await draft()
        const number = await pressed(one)
        expect(await mailed('pays', number), zone).toEqual([`Invoice ${number} was issued: please pay it by 31 Dec`])
        // The end of that day on the company's clock, as its pages say it.
        expect(await admin(`SELECT to_char("dueAt" AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI') AS due FROM "PartnerTask" WHERE "recordId" = $1 AND kind = 'PAY_INVOICE'`, [one.id, zone]), zone).toEqual([{ due: `${YEAR}-12-31 23:59` }])
        expect(await admin(`SELECT "paymentTerms"->'installments'->0->>'dueDate' AS due FROM "Invoice" WHERE id = $1`, [one.id]), zone).toEqual([{ due: `${YEAR}-12-31` }])
      } finally {
        await admin(`UPDATE "Company" SET timezone = 'Europe/Rome' WHERE id = $1`, [A.companyA])
      }
    }
  })

  it('words typed beside the paper are a message of their own; a paper nobody mails is told by the news alone', async () => {
    const spoken = await draft()
    await pressed(spoken, { message: 'Made-up: our bank account is new.' })
    expect((await news('pays', spoken.id)).map((row) => row.messageKey).sort()).toEqual(['portal.invoice.issued', 'portal.message.posted'])
    const quiet = await draft()
    const number = await pressed(quiet, { mail: false })
    expect((await news('sameAddress', quiet.id)).map((row) => row.messageKey)).toEqual(['portal.invoice.issued'])
    expect(await mailed('sameAddress', number)).toEqual([`Invoice ${number} was issued: please pay it by 31 Dec`])
  })

  it('the mail with the paper does not go: their news goes by mail after all, once; read in the bell before, no mail', async () => {
    const after = (invoiceId: string) => mailPaperNewsAfterAll(callerFor(h.database, systemContext(A.tenant, newId())), invoiceId, { unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const fails = async (invoiceId: string) => admin(`UPDATE "EmailOutbound" SET status = 'FAILED', "failedAt" = now(), "lastError" = 'Made-up: refused' WHERE "recordId" = $1`, [invoiceId])
    const one = await draft()
    const number = await pressed(one)
    const own = expect.stringMatching(new RegExp(`^(Invoice|Fattura) ${number}$`))
    expect(await after(one.id), 'it still goes').toBe(0)
    await fails(one.id)
    const handler = paperMailNotGoneHandler({ cookieSecret: () => LOCAL_COOKIE_SECRET })
    const failed = { eventId: newId(), type: 'email.status_changed', payload: { recordType: 'Invoice', recordId: one.id, status: 'FAILED' } }
    await handler.handle(failed as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
    expect(await mailed('sameAddress', number)).toEqual([own, `Invoice ${number} was issued: please pay it by 31 Dec`])
    expect(await after(one.id), 'once').toBe(0)
    expect(await mailed('pays', number)).toHaveLength(1)
    // The news fails too: the next summary carries it.
    const lost = await draft()
    const third = await pressed(lost)
    await fails(lost.id)
    const waits = () => callerFor(h.database, systemContext(A.tenant, newId())).withClient((client) => client.notification.count({ where: { recordId: lost.id, userId: ids.sameAddress, ...NOT_CARRIED } }))
    expect(await waits()).toBe(0)
    h.ses.failNext = { httpStatus: 400, message: 'Made-up: refused' }
    await after(lost.id)
    expect(await waits(), third).toBe(1)
    const read = await draft()
    const second = await pressed(read)
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [read.id])
    await fails(read.id)
    expect(await after(read.id)).toBe(0)
    expect(await mailed('sameAddress', second)).toHaveLength(1)
  })
})

describe('the walls', () => {
  it('no amount and no paper without the price right; another company, the floor and a partner nothing', async () => {
    const one = await draft()
    const blind = (await wall('noPrice', 'POST', '/invoicing/presses/check', { invoiceId: one.id }, 200)).body
    for (const field of ['netTotal', 'vatTotal', 'grossTotal', 'paper']) expect(blind[field], field).toBeUndefined()
    expect(blind.mail.problem).toBe('NO_RIGHT')
    expect((await wall('companyB', 'POST', '/invoicing/presses/check', { invoiceId: one.id })).status).toBe(404)
    expect((await wall('companyB', 'GET', `/invoicing/invoices/${S.issued}/mail`)).status).toBe(404)
    expect((await wall('companyB', 'GET', '/invoicing/presses', undefined, 200)).body.presses).toEqual([])
    for (const session of ['floor', 'partner']) for (const [method, url, body] of [['GET', '/invoicing/presses', undefined], ['POST', '/invoicing/presses/check', { invoiceId: one.id }], ['POST', `/invoicing/invoices/${S.issued}/paper-link`, {}]] as const) expect((await wall(session, method, url, body)).status, `${session} ${url}`).toBe(403)
    expect((await wall('noPrice', 'POST', '/invoicing/presses/invoices', { items: [{ invoiceId: one.id, version: one.version }] })).status).toBe(403)
  })
  it('the database keeps a press as it was pressed', async () => {
    const [any] = await admin(`SELECT id FROM "MoneyPress" WHERE status = 'DONE' LIMIT 1`)
    await expect(admin(`UPDATE "MoneyPress" SET status = 'WAITING' WHERE id = $1`, [any!.id])).rejects.toThrow(/cannot move/)
    await expect(admin(`UPDATE "MoneyPress" SET "goesAt" = now() WHERE id = $1`, [any!.id])).rejects.toThrow(/never changes/)
    await expect(admin(`DELETE FROM "MoneyPress" WHERE id = $1`, [any!.id])).rejects.toThrow(/never deleted/)
  })
})

describe('a person at the message with Undo, with the real worker and queue', () => {
  it('the invoice waits, over a new start of the server too: one number, one mail', async () => {
    const one = await draft()
    await code()
    await proveKept(h, {
      who: finance,
      somebodyElse: second,
      handlers: [...pressHandlers({ runtime: () => ({ files: processFiles(), sdi, clock: serverClock }) }), emailSendHandler(() => h.email)],
      act: async () => {
        const answer = await finance.post('/invoicing/presses/invoices', { items: [{ invoiceId: one.id, version: one.version }], taxOffice: false })
        expect(answer.status, JSON.stringify(answer.body)).toBe(201)
        return String(answer.response.headers['x-request-id'])
      },
      went: async () => {
        const number = (await invoice(one.id))!.number as string | null
        const [sent] = await admin(`SELECT count(*)::int AS mails FROM "EmailOutbound" WHERE "recordId" = $1 AND status = 'SENT'`, [one.id])
        // A number without its mail yet is on its way; a mail without a number never is.
        return number === null ? sent!.mails * 100 : sent!.mails
      },
    })
    expect((await invoice(one.id))!.number).toMatch(/^FT-/)
  }, 90_000)
})
