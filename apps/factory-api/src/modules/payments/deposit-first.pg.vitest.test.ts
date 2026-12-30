import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../packages/factory-db/seed/money'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../platform/outbox/system'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../shipping/documents/testing/compliance'
import { processFiles } from '../../platform/files/service'
import { paidBeforeOf } from '../invoicing/deposit-paid'
import { moneyOfMail } from '../invoicing/presses/mail'
import { runMoneySweep } from '../invoicing/presses/sweep'
import { readInvoice } from '../invoicing/store'
import { autoCarryHandler } from './auto-carry'
import { allocatedDepositInvoiceHandler } from './deposit-invoice'
import { openInvoices } from '../receivables/store'
import { orderInvoicesOpen } from './deposit-waiting'
import { paidBeforeOn } from './paid-before'
// The seeds as written, and the clock in their week (it runs on from there).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())

/**
 * "Pay before shipping": the money of a deposit is written down, the goods leave, their invoice is made, all within the minutes the deposit's
 * own invoice waits. On the local stack: a throwaway PostgreSQL 17 with the seeds, a finance person signed in with a code, the warehouse that
 * packs and ships, and the worker's own handler on the very event each payment wrote. Two orders, two jackets each way.
 *
 *   - the goods' invoice makes the deposit's invoice first and takes it off, in one act; the worker finds it made; nothing goes twice
 *   - looked at before the press: both numbers as they will be, nothing written
 *   - a person who may not issue invoices, or a draft of the deposit's invoice: the goods' invoice waits, in words, and nothing is written
 *   - goods that left in those minutes do not take the deposit's invoice away: the worker makes it when they are over
 *   - a draft made before the deposit was paid says so before it goes, and goes only with a reason
 *   - the goods' invoice went before the deposit's money was read: that money goes onto it, never on a second invoice, and has a way back
 */

type Json = Record<string, any>
const ns = 'first-a'
const A = { tenant: seedUuid(ns, 'tenant'), companyA: seedUuid(ns, 'company:A'), brand: seedUuid(ns, 'party:P1') }
const TODAY = () => businessDate(new Date())
const YESTERDAY = () => businessDate(new Date(Date.now() - 86_400_000))
const ids = { two: newId(), one: newId() }
let h: Harness
let walls: FastifyInstance
let finance: Browser
let secret: string
let money: MoneySeed
/** The delivery note of the second order's one jacket. */
let ofOne: Json

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function as(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await finance.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, () => SessionContext> = {
  warehouse: () => office(['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'files.read']),
  quality: () => office(TRAVEL_DOCUMENT_PERMISSIONS),
  drafter: () => office(['invoices.view', 'invoices.manage', 'money.price']),
  owner: () => office(['receivables.view', 'receivables.collections.switch']),
}
async function wall(session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}

const counts = async () => (await admin(`SELECT (SELECT count(*)::int FROM "Invoice" WHERE "tenantId" = $1) AS invoices, (SELECT "nextValue"::int FROM "NumberSeries" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'INVOICE' AND "scopeKey" = $3) AS next`, [A.tenant, A.companyA, TODAY().slice(0, 4)]))[0]!
const numberOf = (value: number) => `FT-${TODAY().slice(0, 4)}-${String(value).padStart(5, '0')}`
const depositInvoices = (requestId: string) => admin(`SELECT id, status::text AS status, number, "grossTotal" FROM "Invoice" WHERE "depositRequestId" = $1 AND "docType" = 'TD02' ORDER BY number`, [requestId])
/** The money of a deposit written down by hand: its own invoice waits ten minutes. */
async function pay(requestId: string, amount: number, reference: string, receivedOn = TODAY()): Promise<string> {
  const { payment } = await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount, currency: 'EUR', receivedOn, externalRef: reference, notTheSame: true, allocations: [{ depositRequestId: requestId, amount }] }, 201)
  return payment.id
}
/** The worker on that payment, its ten minutes over. */
async function worker(paymentId: string): Promise<void> {
  const [row] = await admin(`SELECT id, payload, source FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'paymentId' = $1`, [paymentId])
  await allocatedDepositInvoiceHandler().handle({ eventId: row!.id, type: 'payment.allocated', payload: row!.payload, source: row!.source } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
}
/** Packed, its delivery note made, gone. `open`: a deposit of the order still waits for its money, which is asked before the goods leave. */
async function ship(shipmentId: string, open = false): Promise<Json> {
  expect((await wall('warehouse', 'POST', `/shipping/packing/${shipmentId}/pack`, {})).shipment.status).toBe('PACKED')
  const leaving = { ship: true, carrier: { name: 'Seed Express' } }
  if (open) expect((await wall('warehouse', 'POST', `/shipping/shipments/${shipmentId}/ddt`, leaving, 409)).error.issues.map((issue: Json) => issue.path)).toEqual(['warning/PAYMENT_DUE_AT_SHIP'])
  const left = await wall('warehouse', 'POST', `/shipping/shipments/${shipmentId}/ddt`, { ...leaving, ...(open ? { overrides: ['PAYMENT_DUE_AT_SHIP'] } : {}) }, 201)
  expect(left.shipment.status).toBe('SHIPPED')
  return left.ddt
}

beforeAll(async () => {
  h = await startHarness('deposit_first')
  await seedCore({ db: h.database, namespace: ns })
  money = await seedMoney({ db: h.database, namespace: ns })
  // Made-up legal data and this year's series with no last date.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`, [A.companyA, JSON.stringify({ line1: 'Via Esempio 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' })])
  for (const [kind, scope, reset, pattern, fiscal] of [['SHIPMENT', 'ALL', 'NEVER', 'SH-{N:5}', false], ['DDT', TODAY().slice(0, 4), 'YEARLY', '{N}/{YYYY}', true], ['INVOICE', TODAY().slice(0, 4), 'YEARLY', 'FT-{YYYY}-{N:5}', true]] as const) {
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, $4::"NumberKind", 'MAIN', $5, $6::"NumberReset", $7, $8) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA, kind, scope, reset, pattern, fiscal])
  }
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind IN ('DDT', 'INVOICE')`, [A.tenant])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  // The first order: the two jackets that are released, 840.00 net, and a deposit of 300.00. The second: one jacket of it ships, a deposit of 200.00.
  const { quality } = money.shipping
  await admin(`UPDATE "SalesOrderLineSize" SET quantity = 2 WHERE "lineId" = $1`, [quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrderLine" SET quantity = 2, "netAmount" = 84000, "vatAmount" = 18480 WHERE id = $1`, [quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrder" SET "netAmount" = 84000, "vatAmount" = 18480, "grossAmount" = 102480 WHERE id = $1`, [quality.serialSalesOrderId])
  for (const [id, orderId, amount] of [[ids.two, quality.serialSalesOrderId, 30000], [ids.one, quality.production.salesOrderId, 20000]] as const) {
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 30, 'EUR', $6, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT')`, [id, A.tenant, A.companyA, A.brand, orderId, amount])
  }
  const user = await addUser(h, { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'fiona.finance@first-a.example.com', role: 'finance' })
  finance = new Browser(h.app)
  expect((await finance.signIn(ns, user.email, user.password)).status).toBe(200)
  secret = await enrolTotp(h, finance)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null), logger: false },
  )
  await fileTravelDocuments(walls, 'quality', quality.serialStyleId, quality.serialRevisionId)
  await fileTravelDocuments(walls, 'quality', quality.production.styleId, quality.production.revisionId)
}, 300_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('paid, shipped and invoiced within the ten minutes', () => {
  let ddt: Json
  let payment = ''

  it('the money is written down, then the two jackets leave', async () => {
    payment = await pay(ids.two, 30000, 'TRN-FIRST-0001')
    expect(await admin('SELECT status::text AS status FROM "DepositRequest" WHERE id = $1', [ids.two])).toEqual([{ status: 'PAID' }])
    expect(await depositInvoices(ids.two)).toEqual([])
    const shipmentId = money.shipping.draftShipmentId
    const [, first, second] = money.shipping.quality.serialIds
    const serials = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[first, second]])).map((row) => [row.id, row.serial]))
    const added = (await wall('warehouse', 'POST', `/shipping/shipments/${shipmentId}/lines`, { lines: [{ workOrderSizeId: money.shipping.quality.serialCellId, quantity: 1 }] })).shipment
    const parcel = (await wall('warehouse', 'POST', `/shipping/packing/${shipmentId}/parcels`, {}, 201)).parcelId
    await wall('warehouse', 'PUT', `/shipping/packing/${shipmentId}/lines/${added.lines.find((line: Json) => line.parcelId === null).id}/parcel`, { parcelId: parcel })
    for (const [parcelId, serial, weight] of [[money.shipping.draftParcelId, serials[first!], '1.85'], [parcel, serials[second!], '2.15']]) {
      await wall('warehouse', 'POST', `/shipping/packing/${shipmentId}/serials`, { serial, parcelId })
      await wall('warehouse', 'PATCH', `/shipping/packing/${shipmentId}/parcels/${parcelId}`, { grossWeightKg: weight })
    }
    ddt = await ship(shipmentId)
  })

  it('a person who may not issue invoices is told that the deposit goes first and when; nothing is written', async () => {
    const before = await counts()
    const { error } = await wall('drafter', 'POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 409)
    expect(error.issues).toEqual([expect.objectContaining({ path: 'refusal/DEPOSIT_INVOICE_WAITS', words: { en: expect.stringMatching(/in about (9|10) minutes/), it: expect.stringContaining('minuti') } })])
    expect(await counts()).toEqual(before)
  })

  it('a draft of the deposit’s own invoice goes first too: said, and nothing is written', async () => {
    const drafted = (await as('POST', '/invoicing/invoices/deposit-draft', { depositRequestId: ids.two }, 201)).invoice
    const before = await counts()
    expect((await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 409)).error.issues[0].path).toBe('refusal/DEPOSIT_INVOICE_DRAFT')
    expect(await counts()).toEqual(before)
    await as('DELETE', `/invoicing/invoices/${drafted.id}`)
  })

  it('looked at before the press: the two numbers as they will be and the sum without the deposit; nothing is written', async () => {
    const before = await counts()
    const look = await as('POST', '/invoicing/presses/check', { ddtIds: [ddt.id] })
    expect(look).toMatchObject({ depositsFirst: [{ number: numberOf(before.next), gross: 30000 }], numberPreview: numberOf(before.next + 1), grossTotal: 72480 })
    expect(await counts()).toEqual(before)
  })

  it('the press makes the deposit’s invoice and takes it off the goods’ invoice; the worker makes no second one; Undo leaves the deposit’s', async () => {
    const before = await counts()
    await stepUp(h, finance, secret)
    const [asked] = (await as('POST', '/invoicing/presses/invoices', { items: [{ ddtIds: [ddt.id], seen: { goods: 84000 } }], mail: false, taxOffice: false }, 201)).results
    expect(asked.problems).toEqual([])
    const [own, ...more] = await depositInvoices(ids.two)
    expect([own, more]).toEqual([expect.objectContaining({ status: 'ISSUED', number: numberOf(before.next), grossTotal: 30000 }), []])
    const goods = await as('GET', `/invoicing/invoices/${asked.press.recordId}`)
    expect(goods.invoice).toMatchObject({ status: 'DRAFT', grossTotal: 72480 })
    expect(goods.invoice.lines.map((line: Json) => [line.kind, line.depositInvoiceId])).toEqual([['GOODS', null], ['DEPOSIT_DEDUCTION', own!.id]])
    await worker(payment)
    await worker(payment)
    expect(await depositInvoices(ids.two)).toHaveLength(1)
    await as('POST', `/invoicing/presses/${asked.press.id}/undo`)
    // The goods wait again; their next draft takes the same deposit off.
    const again = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 201)).invoice
    expect(again).toMatchObject({ grossTotal: 72480 })
    expect(await depositInvoices(ids.two)).toHaveLength(1)
    await stepUp(h, finance, secret)
    expect((await as('POST', `/invoicing/invoices/${again.id}/issue`, {})).invoice).toMatchObject({ status: 'ISSUED', number: numberOf(before.next + 1) })
    // This company has no connection to the tax office: its papers are nowhere until somebody says that they went another way.
    const gaps = async () => (await as('GET', `/invoicing/orders/${money.shipping.quality.serialSalesOrderId}/settlement`)).settlement.gaps
    expect(await gaps()).toContain('AT_SDI')
    await as('POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [again.id, own!.id], sent: true })
    expect(await gaps()).not.toContain('AT_SDI')
    await as('POST', '/invoicing/invoices/sent-elsewhere', { invoiceIds: [again.id], sent: false })
    expect(await gaps()).toContain('AT_SDI')
  })
})

describe('paid and shipped within the ten minutes, invoiced later', () => {
  let ddt: Json
  let draft: Json

  it('goods that left while it waited do not take the deposit’s invoice away: the worker makes it', async () => {
    const payment = await pay(ids.one, 12000, 'TRN-FIRST-0002')
    const { production } = money.shipping.quality
    const { shipment } = await wall('warehouse', 'POST', '/shipping/shipments', { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: production.cellIds['BLK-52'], quantity: 1 }] }, 201)
    const { parcelId } = await wall('warehouse', 'POST', `/shipping/packing/${shipment.id}/parcels`, { grossWeightKg: '2.5' }, 201)
    await wall('warehouse', 'PUT', `/shipping/packing/${shipment.id}/lines/${shipment.lines[0].id}/parcel`, { parcelId })
    ddt = await ship(shipment.id, true)
    ofOne = ddt
    expect(await depositInvoices(ids.one)).toEqual([])
    await worker(payment)
    expect(await depositInvoices(ids.one)).toEqual([expect.objectContaining({ status: 'ISSUED', grossTotal: 12000 })])
    draft = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 201)).invoice
    expect(draft).toMatchObject({ grossTotal: 48800 - 12000 })
  })

  it('a draft made before the rest was paid does not take it off: it says so, and goes only with a reason', async () => {
    expect((await as('GET', `/invoicing/invoices/${draft.id}/checks`)).problems).toEqual([])
    // The bank's day is yesterday: paid before the goods left, written down after.
    const payment = await pay(ids.one, 8000, 'TRN-FIRST-0003', YESTERDAY())
    const waits = await as('GET', `/invoicing/invoices/${draft.id}/checks`)
    expect(waits.problems).toEqual([expect.objectContaining({ code: 'DEPOSIT_NOT_OFF', message: expect.stringContaining('80.00 EUR') })])
    await worker(payment)
    const [, second] = await depositInvoices(ids.one)
    expect((await as('GET', `/invoicing/invoices/${draft.id}/checks`)).problems).toEqual([expect.objectContaining({ code: 'DEPOSIT_NOT_OFF', message: expect.stringContaining(second!.number) })])
    await stepUp(h, finance, secret)
    expect((await as('POST', `/invoicing/invoices/${draft.id}/issue`, {}, 409)).error.issues).toEqual([expect.objectContaining({ path: 'override/DEPOSIT_NOT_OFF' })])
    // Made again, both come off by themselves.
    await as('DELETE', `/invoicing/invoices/${draft.id}`)
    const again = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 201)).invoice
    expect(again.lines.filter((line: Json) => line.kind === 'DEPOSIT_DEDUCTION').map((line: Json) => line.grossAmount)).toEqual([-12000, -8000])
    expect((await as('GET', `/invoicing/invoices/${again.id}/checks`)).problems).toEqual([])
  })
})

describe('the job of a deposit’s invoice is lost', () => {
  it('fifteen minutes later the sweep makes it, once; money of a minute ago is left to its own step', async () => {
    const request = newId()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 30, 'EUR', 9000, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT')`, [request, A.tenant, A.companyA, A.brand, money.shipping.quality.production.salesOrderId])
    await pay(request, 9000, 'TRN-FIRST-0009', YESTERDAY())
    const sweep = (minutes: number) => runMoneySweep({ database: h.database, log: { info() {}, error() {} }, runtime: () => ({ files: processFiles(), sdi: undefined as never, clock: { now: () => new Date(Date.now() + minutes * 60_000) } }) })
    await sweep(1)
    expect(await depositInvoices(request)).toEqual([])
    await sweep(16)
    await sweep(17)
    expect(await depositInvoices(request)).toEqual([expect.objectContaining({ status: 'ISSUED', grossTotal: 9000 })])
  })
})

describe('a normal morning: the goods are invoiced, then the money of the deposit is read', () => {
  const orderId = () => money.shipping.quality.production.salesOrderId
  let goods: Json
  const deposit = async (amount: number, pct = 10): Promise<string> => {
    const id = newId()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', ${pct}, 'EUR', $6, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT')`, [id, A.tenant, A.companyA, A.brand, orderId(), amount])
    return id
  }
  const state = async (id: string) => (await admin('SELECT status::text AS status, (SELECT coalesce(sum(amount), 0)::int FROM "PaymentAllocation" WHERE "depositRequestId" = $1) AS held FROM "DepositRequest" WHERE id = $1', [id]))[0]
  const openItem = async (id: string) => (await as('GET', `/payments/open-items?companyId=${A.companyA}&partyId=${A.brand}`)).items.find((item: Json) => item.id === id)
  const openOn = async (order: string): Promise<number> => (await callerFor(h.database, systemContext(A.tenant, newId())).withClient((db) => orderInvoicesOpen(db, { companyId: A.companyA, partyId: A.brand, orderId: order }))).reduce((sum, invoice) => sum + invoice.open, 0)
  const later = async (minutes: number, work: () => Promise<unknown>) => {
    const now = Date.now()
    vi.setSystemTime(new Date(now + minutes * 60_000))
    try {
      await work()
    } finally {
      vi.setSystemTime(new Date(now))
    }
  }

  it('money that came after the goods left: said before their invoice goes, no invoice of its own, and it goes onto theirs by itself', async () => {
    // The delivery of the one jacket; its draft of before goes, and is made again below.
    const [draft] = await admin(`SELECT DISTINCT "invoiceId" AS id FROM "InvoiceLine" WHERE "ddtId" = $1`, [ofOne.id])
    await as('DELETE', `/invoicing/invoices/${draft!.id}`)
    const request = await deposit(4000)
    const payment = await pay(request, 4000, 'TRN-FIRST-0010')
    await worker(payment)
    expect(await depositInvoices(request)).toEqual([])
    expect(await state(request)).toEqual({ status: 'PAID', held: 4000 })
    expect((await as('POST', '/invoicing/invoices/deposit-draft', { depositRequestId: request }, 409)).error.issues[0].path).toBe('refusal/ON_GOODS_INVOICE')
    const look = await as('POST', '/invoicing/presses/check', { ddtIds: [ofOne.id] })
    expect(look).toMatchObject({ paidBefore: 4000, depositsFirst: [] })
    goods = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ofOne.id] }, 201)).invoice
    // (Three deposits come off; each rounds its VAT.)
    expect(Math.abs(goods.grossTotal - (48800 - 12000 - 8000 - 9000))).toBeLessThanOrEqual(2)
    await stepUp(h, finance, secret)
    await as('POST', `/invoicing/invoices/${goods.id}/issue`, {})
    const issued = () => autoCarryHandler().handle({ eventId: newId(), type: 'invoice.issued', payload: { invoiceId: goods.id } } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
    // Written down minutes ago: it may still be taken back, so it stays; its own step moves it when they are over.
    await issued()
    expect(await state(request)).toEqual({ status: 'PAID', held: 4000 })
    await later(11, issued)
    expect(await state(request)).toEqual({ status: 'PAID', held: 0 })
    expect((await openItem(goods.id)).openAmount).toBe(goods.grossTotal - 4000)
  })

  it('yesterday’s money, read when the invoice has its number: onto that invoice, no second one, once', async () => {
    const before = await counts()
    const request = await deposit(5000)
    expect(await openItem(request)).toMatchObject({ goodsInvoice: expect.stringMatching(/^FT-/), goodsLeftOn: TODAY() })
    const payment = await pay(request, 5000, 'TRN-FIRST-0011', YESTERDAY())
    expect((await openItem(goods.id)).depositToCarry).toEqual([{ depositRequestId: request, amount: 5000 }])
    await worker(payment)
    await worker(payment)
    expect(await counts()).toEqual(before)
    expect(await state(request)).toEqual({ status: 'PAID', held: 0 })
    expect((await openItem(goods.id)).openAmount).toBe(goods.grossTotal - 9000)
    // One press takes it back: the invoice is open again and the deposit is asked for again.
    await as('POST', `/payments/${payment}/take-back`, { reason: 'Of another customer' })
    expect((await openItem(goods.id)).openAmount).toBe(goods.grossTotal - 4000)
    expect(await state(request)).toEqual({ status: 'OPEN', held: 0 })
  })

  it('a deposit paid in two parts after its goods were invoiced is paid; one part goes back: it asks for that part, never for all of it again', async () => {
    const open = (await openItem(goods.id)).openAmount
    const request = await deposit(3000)
    const right = await pay(request, 1000, 'TRN-FIRST-0014', YESTERDAY())
    await worker(right)
    // The first part is on the goods' invoice and counts as paid here: only the rest is asked, wherever it is asked.
    expect((await openItem(goods.id)).openAmount).toBe(open - 1000)
    expect(await state(request)).toEqual({ status: 'OPEN', held: 0 })
    expect(await openItem(request)).toMatchObject({ amount: 3000, openAmount: 2000 })
    const refused = await finance.send('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 3000, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: 'TRN-FIRST-0018', notTheSame: true, allocations: [{ depositRequestId: request, amount: 3000 }] })
    expect(refused.status).toBe(409)
    const wrong = await pay(request, 2000, 'TRN-FIRST-0015', YESTERDAY())
    expect((await state(request))!.status).toBe('PAID')
    await worker(wrong)
    expect((await openItem(goods.id)).openAmount).toBe(open - 3000)
    expect(await openItem(request)).toBeUndefined()
    await as('POST', `/payments/${wrong}/take-back`, { reason: 'Of another customer' })
    expect((await openItem(goods.id)).openAmount).toBe(open - 1000)
    expect(await state(request)).toEqual({ status: 'OPEN', held: 0 })
    expect((await openItem(request)).openAmount).toBe(2000)
    await as('POST', `/payments/${right}/take-back`, { reason: 'Of another customer too' })
    expect((await openItem(goods.id)).openAmount).toBe(open)
    expect((await openItem(request)).openAmount).toBe(3000)
  })

  it('a deposit bigger than what is open there, for goods still to come: onto that invoice as far as it is open, the rest an invoice of its own', async () => {
    const [order] = await admin('SELECT "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId()])
    expect(order!.gross).toBeGreaterThan(48800 + 20000)
    const open = await openOn(orderId())
    expect(open).toBeGreaterThan(0)
    expect(open).toBeLessThan(20000)
    const request = await deposit(20000)
    const payment = await pay(request, 20000, 'TRN-FIRST-0012', YESTERDAY())
    await worker(payment)
    expect(await state(request)).toEqual({ status: 'PAID', held: 20000 - open })
    expect((await depositInvoices(request)).map((row) => row.grossTotal)).toEqual([20000 - open])
    expect(await openOn(orderId())).toBe(0)
    // The worker again: nothing goes twice.
    await worker(payment)
    expect((await depositInvoices(request)).length).toBe(1)
  })

  const goodsInvoice = async (): Promise<string> =>
    (await admin(`SELECT i.id FROM "Invoice" i JOIN "InvoiceLine" l ON l."invoiceId" = i.id JOIN "SalesOrderLine" o ON o.id = l."salesOrderLineId" WHERE i."docType" = 'TD01' AND i.status = 'ISSUED' AND o."orderId" = $1 LIMIT 1`, [money.shipping.quality.serialSalesOrderId]))[0]!.id as string
  async function advance(orderId: string, amount: number, fiscalDocument: 'TD02' | 'NONE' = 'TD02'): Promise<string> {
    const id = newId()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', $6, '2026-12-01', $7::"DepositFiscalDocument", 'MADE_UP')`, [id, A.tenant, A.companyA, A.brand, orderId, amount, fiscalDocument])
    return id
  }

  it('half a deposit was paid when all goods are invoiced: that half goes onto the invoice, and only the invoice asks for the rest', async () => {
    const { serialSalesOrderId } = money.shipping.quality
    const half = (fiscalDocument: 'TD02' | 'NONE') => advance(serialSalesOrderId, 20111, fiscalDocument)
    const invoice = { id: await goodsInvoice() }
    const open = (await openItem(invoice.id)).openAmount
    const issued = () => autoCarryHandler().handle({ eventId: newId(), type: 'invoice.issued', payload: { invoiceId: invoice.id } } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
    // With an invoice of its own: its step, ten minutes later, moves what was paid and the request stops asking.
    const own = await half('TD02')
    const paid = await pay(own, 10111, 'TRN-FIRST-0016', YESTERDAY())
    expect(await state(own)).toEqual({ status: 'OPEN', held: 10111 })
    await issued()
    expect(await state(own)).toEqual({ status: 'OPEN', held: 10111 })
    await later(11, () => worker(paid))
    expect(await depositInvoices(own)).toEqual([])
    expect(await state(own)).toEqual({ status: 'WAIVED', held: 0 })
    // The order says where it is: in the invoice of the goods. Nobody gave it away.
    const { order } = await as('GET', `/sales/orders/${serialSalesOrderId}`)
    expect(order.chain.depositRequests.find((row: Json) => row.id === own)).toMatchObject({ status: 'WAIVED', onInvoice: true })
    expect((await openItem(invoice.id)).openAmount).toBe(open - 10111)
    // One that never has an invoice of its own: at the issue of the goods' invoice, while the company's switch is on.
    const switched = await admin(`UPDATE "ReceivablesSettings" SET "depositAutoCarryOn" = true WHERE "tenantId" = $1 AND "companyId" = $2 RETURNING id`, [A.tenant, A.companyA])
    if (switched.length === 0) await admin(`INSERT INTO "ReceivablesSettings" (id, "tenantId", "companyId", "depositAutoCarryOn") VALUES ($1, $2, $1, true)`, [A.companyA, A.tenant])
    const none = await half('NONE')
    await pay(none, 5111, 'TRN-FIRST-0017', YESTERDAY())
    expect((await openItem(invoice.id)).depositToCarry).toEqual([{ depositRequestId: none, amount: 5111 }])
    await later(11, issued)
    expect(await state(none)).toEqual({ status: 'WAIVED', held: 0 })
    expect((await openItem(invoice.id)).openAmount).toBe(open - 10111 - 5111)
    expect(await openItem(none)).toBeUndefined()
  })

  it('two parts of a deposit and room for one and a bit: that much goes onto the invoice, the rest waits; the same money is said on one invoice only', async () => {
    const { serialSalesOrderId } = money.shipping.quality
    const invoice = await goodsInvoice()
    // A credit note for goods that came back, and money of today: 50.00 is left open.
    await stepUp(h, finance, secret)
    const note = (await as('POST', `/invoicing/invoices/${invoice}/credit-note`, { reason: 'RETURN', amount: 30000, amountBasis: 'GROSS', vatRatePct: '22' }, 201)).invoice
    await as('POST', `/invoicing/invoices/${note.id}/issue`, {})
    const open = (await openItem(invoice)).openAmount
    await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: open - 5000, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: 'TRN-FIRST-0020', notTheSame: true, allocations: [{ invoiceId: invoice, amount: open - 5000 }] }, 201)
    const request = await advance(serialSalesOrderId, 9000)
    const [fits, waits] = [await pay(request, 4000, 'TRN-FIRST-0022', YESTERDAY()), await pay(request, 5000, 'TRN-FIRST-0023', YESTERDAY())]
    const said = (id: string, grossTotal: number) => callerFor(h.database, systemContext(A.tenant, newId())).withClient(async (db) => (await paidBeforeOn(db, { id, companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', currency: 'EUR', grossTotal }, [serialSalesOrderId])).paid.filter((row) => row.depositRequestId === request).map((row) => [row.paymentId, row.amount, row.takenOff]))
    expect(await said(invoice, 102480)).toEqual([[fits, 4000, true], [waits, 1000, true], [waits, 4000, false]])
    // A newer invoice of the same order: only what the older one does not take.
    expect(await said(newId(), 200000)).toEqual([[waits, 4000, true]])
    await worker(waits)
    // More than is owed: no invoice of its own, it waits for a person.
    expect(await depositInvoices(request)).toEqual([])
    expect(await state(request)).toEqual({ status: 'PAID', held: 4000 })
    expect(await openOn(serialSalesOrderId)).toBe(0)
  })

  it('goods that came back are not goods to invoice again: money read after their credit note gets no second invoice, it waits', async () => {
    const request = await advance(money.shipping.quality.serialSalesOrderId, 20000)
    await worker(await pay(request, 20000, 'TRN-FIRST-0021', YESTERDAY()))
    expect(await depositInvoices(request)).toEqual([])
    expect(await state(request)).toEqual({ status: 'PAID', held: 20000 })
  })

  describe('the first part delivery is paid from the deposit as far as its invoice goes, the rest stays for the next one', () => {
    const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
    let seq = 0
    /** An issued invoice of the order for that sum (its goods are not looked at here). */
    const invoiceOf = async (gross: number): Promise<string> => {
      const made = (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: '2026-12-31' }, lines: [{ description: 'Made-up part delivery', quantity: '1', unitPrice: '100', vatRatePct: '22' }] }, 201)).invoice
      const client = h.db.admin
      await client.query(`SET session_replication_role = 'replica'`)
      await client.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issueDate" = '2026-11-13'::date + ($5 * interval '1 day'), "issuedAt" = now(), "partyId" = "buyerPartyId", "grossTotal" = $3, "salesOrderId" = $4 WHERE id = $1`, [made.id, `T-PART-${++seq}`, gross, orderId(), seq])
      await client.query(`SET session_replication_role = 'origin'`)
      return made.id as string
    }
    const issued = (invoiceId: string) => autoCarryHandler().handle({ eventId: newId(), type: 'invoice.issued', payload: { invoiceId } } as never, { caller: system(), attempt: 1 } as never)
    const mail = (invoiceId: string) => system().withClient(async (db) => moneyOfMail(db, (await readInvoice(db, invoiceId))!))
    const openOf = async (invoiceId: string) => (await openItem(invoiceId))?.openAmount ?? 0
    const parts = (paymentId: string) => admin(`SELECT amount::int AS amount, ("invoiceId" IS NOT NULL) AS on_invoice FROM "PaymentAllocation" a WHERE "paymentId" = $1 AND "reversalOfId" IS NULL AND NOT EXISTS (SELECT 1 FROM "PaymentAllocation" r WHERE r."reversalOfId" = a.id) ORDER BY amount DESC`, [paymentId])

    it('a deposit of 300.00, a first part of 200.00, a second of 500.00: nothing to pay on the first, 400.00 on the second', async () => {
      const first = await invoiceOf(20000)
      // What the order's other deposits still keep (their own invoices are not taken off yet).
      const other = (await mail(first)).kept
      const request = await advance(orderId(), 30000, 'NONE')
      const payment = await pay(request, 30000, 'TRN-FIRST-0030', YESTERDAY())
      // Before anything moved the mail says the same.
      expect(await mail(first)).toEqual({ open: 20000, paid: 0, before: 20000, kept: other + 10000, stays: 'NEXT', credited: 0 })
      // The Italian paper says it too: its deposit stands on no invoice of its own.
      expect((await system().withClient(async (db) => paidBeforeOf(db, (await readInvoice(db, first))!, []))).map((row) => [row.amountMinor, row.takenOff])).toEqual([[20000, true], [10000, false]])
      // Two workers at once: it goes one time.
      await Promise.allSettled([issued(first), issued(first)])
      expect(await parts(payment)).toEqual([{ amount: 20000, on_invoice: true }, { amount: 10000, on_invoice: false }])
      expect([await openOf(first), await state(request)]).toEqual([0, { status: 'PAID', held: 10000 }])
      expect(await mail(first)).toEqual({ open: 0, paid: 20000, before: 0, kept: other + 10000, stays: 'NEXT', credited: 0 })
      const second = await invoiceOf(50000)
      expect(await mail(second)).toEqual({ open: 50000, paid: 0, before: 10000, kept: other, stays: 'NEXT', credited: 0 })
      await issued(second)
      expect([await openOf(second), await state(request)]).toEqual([40000, { status: 'PAID', held: 0 }])
      expect(await mail(second)).toEqual({ open: 40000, paid: 10000, before: 0, kept: other, stays: 'NEXT', credited: 0 })

      // One step back, off the FIRST invoice: that money lies on the deposit again, and never goes onto that invoice by itself any more.
      const [onFirst] = await admin(`SELECT id FROM "PaymentAllocation" WHERE "invoiceId" = $1 AND amount > 0`, [first])
      await as('POST', `/payments/${payment}/allocations/${onFirst!.id}/reverse`, { note: 'Made-up: the wrong invoice' })
      expect([await openOf(first), await openOf(second), await state(request), await openItem(request)]).toEqual([20000, 40000, { status: 'PAID', held: 20000 }, undefined])
      expect(await mail(first)).toMatchObject({ before: 0, kept: other })
      // The first asks for all of its money again: its reminders do not wait for the deposit; the other one's do.
      const waits = async (id: string) => (await system().withClient((db) => openInvoices(db, { companyId: A.companyA, partyId: A.brand, asOf: '2026-12-31' }))).find((row) => row.id === id)?.depositToCarry
      expect([await waits(first), await waits(second)]).toEqual([false, true])
      expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'payments.backOnDeposit' AND after->>'depositRequestId' = $1`, [request]))[0]!.n).toBe(1)
      await issued(first)
      // Its order's next open invoice takes it.
      expect([await openOf(first), await openOf(second), await state(request)]).toEqual([20000, 20000, { status: 'PAID', held: 0 }])
      // A person who names the first one may.
      const [onSecond] = await admin(`SELECT id FROM "PaymentAllocation" a WHERE "invoiceId" = $1 AND amount = 20000 AND NOT EXISTS (SELECT 1 FROM "PaymentAllocation" r WHERE r."reversalOfId" = a.id)`, [second])
      await as('POST', `/payments/${payment}/allocations/${onSecond!.id}/reverse`, { note: 'Made-up: the first one was right' })
      await as('POST', `/payments/deposit-requests/${request}/carry`, { invoiceId: first })
      expect([await openOf(first), await openOf(second), await state(request)]).toEqual([0, 40000, { status: 'PAID', held: 0 }])
      // The whole payment back: nothing of it stays anywhere.
      await as('POST', `/payments/${payment}/take-back`, { reason: 'Made-up: typed for another customer' })
      expect([await openOf(first), await openOf(second), await state(request), (await openItem(request)).openAmount]).toEqual([20000, 50000, { status: 'OPEN', held: 0 }, 30000])
      expect(await parts(payment)).toEqual([])
      expect((await admin(`SELECT status::text AS status FROM "Payment" WHERE id = $1`, [payment]))[0]!.status).toBe('VOIDED')
    })

    it('taken back while a part of it is on the invoice and the rest on the deposit', async () => {
      const request = await advance(orderId(), 80000, 'NONE')
      const before = await openOn(orderId())
      expect(before).toBeLessThan(80000)
      const payment = await pay(request, 80000, 'TRN-FIRST-0031', YESTERDAY())
      await autoCarryHandler().handle({ eventId: newId(), type: 'payment.deposit_paid', payload: { depositRequestId: request, orderId: orderId() } } as never, { caller: system(), attempt: 1 } as never)
      expect([await openOn(orderId()), await state(request)]).toEqual([0, { status: 'PAID', held: 80000 - before }])
      await as('POST', `/payments/${payment}/take-back`, { reason: 'Made-up: typed for another customer' })
      expect([await openOn(orderId()), await state(request)]).toEqual([before, { status: 'OPEN', held: 0 }])
    })

    it('undone on the order: all of the deposit\'s money comes back, also what moved onto the invoice; money of another payment stays', async () => {
      const request = await advance(orderId(), 80000, 'NONE')
      const before = await openOn(orderId())
      const [wrong, right] = [await pay(request, 60000, 'TRN-FIRST-0035', YESTERDAY()), await pay(request, 20000, 'TRN-FIRST-0036', YESTERDAY())]
      await autoCarryHandler().handle({ eventId: newId(), type: 'payment.deposit_paid', payload: { depositRequestId: request, orderId: orderId() } } as never, { caller: system(), attempt: 1 } as never)
      expect([await openOn(orderId()), await state(request)]).toEqual([0, { status: 'PAID', held: 80000 - before }])
      // The plan names each payment once, with all of it.
      const listed = async () => ((await as('GET', `/sales/orders/${orderId()}/schedule`)).requests as Json[]).find((row) => row.id === request)!.payments.map((row: Json) => [row.paymentId, row.amount, row.undo.may])
      expect(await listed()).toEqual([[wrong, 60000, true], [right, 20000, true]])
      const undone = (await as('POST', `/payments/${wrong}/undo`, { depositRequestId: request, reason: 'Made-up: money of another customer' })).undone
      expect(undone.voided).toBe(true)
      expect(await parts(wrong)).toEqual([])
      const rest = (await parts(right)).reduce((sum: number, row: Json) => sum + row.amount, 0)
      expect([rest, (await state(request))!.status, await listed()]).toEqual([20000, 'OPEN', [[right, 20000, true]]])
      expect((await openItem(request)).openAmount).toBe(60000)
      await as('POST', `/payments/${right}/undo`, { depositRequestId: request, reason: 'Made-up: that one too' })
      expect([await openOn(orderId()), await state(request)]).toEqual([before, { status: 'OPEN', held: 0 }])
    })

    it('a half that comes after the invoice goes onto it too, and the deposit asks for its other half', async () => {
      const request = await advance(orderId(), 30000, 'NONE')
      const before = await openOn(orderId())
      const payment = await pay(request, 12000, 'TRN-FIRST-0032', YESTERDAY())
      const [event] = await admin(`SELECT id, payload FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'paymentId' = $1`, [payment])
      await autoCarryHandler().handle({ eventId: event!.id, type: 'payment.allocated', payload: event!.payload } as never, { caller: system(), attempt: 1 } as never)
      expect([await openOn(orderId()), await state(request), (await openItem(request)).openAmount]).toEqual([before - 12000, { status: 'OPEN', held: 0 }, 18000])
    })
  })

  describe('when all goods of an order are invoiced', () => {
    const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
    const event = (type: string, payload: Json) => autoCarryHandler().handle({ eventId: newId(), type, payload } as never, { caller: system(), attempt: 1 } as never)
    const force = async (sql: string, values: unknown[]) => {
      await h.db.admin.query(`SET session_replication_role = 'replica'`)
      try {
        await h.db.admin.query(sql, values)
      } finally {
        await h.db.admin.query(`SET session_replication_role = 'origin'`)
      }
    }
    /** A copy of a row with other values. */
    const copy = (table: string, from: string, over: Json) => force(`INSERT INTO "${table}" SELECT (jsonb_populate_record(NULL::"${table}", to_jsonb(t) || $2::jsonb)).* FROM "${table}" t WHERE id = $1`, [from, JSON.stringify(over)])
    interface Line { id: string; quantity: number; net: number; kind?: 'FEE'; closedShort?: number }
    let seq = 0
    const orderOf = async (lines: Line[]): Promise<string> => {
      const { serialSalesOrderId, serialSalesOrderLineId } = money.shipping.quality
      const id = newId()
      const net = lines.reduce((sum, line) => sum + line.net, 0)
      await copy('SalesOrder', serialSalesOrderId, { id, number: `SO-ALL-${++seq}`, customerSeq: 9000 + seq, netAmount: net, vatAmount: net * 0.22, grossAmount: net * 1.22 })
      for (const [index, line] of lines.entries()) await copy('SalesOrderLine', serialSalesOrderLineId, { id: line.id, orderId: id, seq: index + 1, ...(line.kind ? { kind: line.kind, feeKind: 'DEVELOPMENT' } : { kind: 'SIZE_GRID' }), quantity: line.quantity, closedShortQuantity: line.closedShort ?? null, netAmount: line.net, vatAmount: line.net * 0.22 })
      return id
    }
    /** An issued invoice of these pieces. */
    const billed = async (order: string, lines: { of: string; quantity: number; net: number; kind?: 'SERVICE' }[]): Promise<string> => {
      const made = (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: '2026-12-31' }, lines: lines.map((line, index) => ({ description: `Made-up line ${index + 1}`, quantity: String(line.quantity), unitPrice: (line.net / line.quantity / 100).toFixed(2), vatRatePct: '22' })) }, 201)).invoice
      for (const [index, line] of lines.entries()) await force(`UPDATE "InvoiceLine" SET "salesOrderLineId" = $3, kind = $4::"InvoiceLineKind" WHERE "invoiceId" = $1 AND seq = $2`, [made.id, index + 1, line.of, line.kind ?? 'GOODS'])
      await force(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issueDate" = '2026-11-13', "issuedAt" = now(), "partyId" = "buyerPartyId", "salesOrderId" = $3 WHERE id = $1`, [made.id, `T-ALL-${++seq}`, order])
      return made.id as string
    }
    const askedFor = async (order: string) => (await as('GET', `/payments/open-items?companyId=${A.companyA}&partyId=${A.brand}`)).items.filter((item: Json) => item.orderId === order).map((item: Json) => [item.target, item.openAmount])

    it('a fee on the same invoice is a part of the order: the deposit stops asking', async () => {
      const [jackets, fee] = [newId(), newId()]
      const order = await orderOf([{ id: jackets, quantity: 10, net: 100_000 }, { id: fee, quantity: 1, net: 20_000, kind: 'FEE' }])
      const request = await advance(order, 30000)
      const goods = await billed(order, [{ of: jackets, quantity: 10, net: 100_000 }])
      await event('invoice.issued', { invoiceId: goods })
      // The fee is still to come: the deposit is asked for.
      expect((await state(request))!.status).toBe('OPEN')
      const last = await billed(order, [{ of: fee, quantity: 1, net: 20_000, kind: 'SERVICE' }])
      await event('invoice.issued', { invoiceId: last })
      expect(await state(request)).toEqual({ status: 'WAIVED', held: 0 })
      expect(await askedFor(order)).toEqual([['INVOICE', 122_000], ['INVOICE', 24_400]])
    })

    it('pieces that will never be made are not waited for: no invoice of a deposit for them', async () => {
      const line = newId()
      const order = await orderOf([{ id: line, quantity: 10, net: 100_000, closedShort: 3 }])
      const [asked, late] = [await advance(order, 30000), await advance(order, 20000)]
      const invoice = await billed(order, [{ of: line, quantity: 7, net: 70_000 }])
      // The invoice is paid whole, and money for a deposit is read after it.
      await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 85_400, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: 'TRN-FIRST-0040', notTheSame: true, allocations: [{ invoiceId: invoice, amount: 85_400 }] }, 201)
      await worker(await pay(late, 20000, 'TRN-FIRST-0041', YESTERDAY()))
      expect(await depositInvoices(late)).toEqual([])
      expect(await state(late)).toEqual({ status: 'PAID', held: 20000 })
      await event('invoice.issued', { invoiceId: invoice })
      expect(await state(asked)).toEqual({ status: 'WAIVED', held: 0 })
      expect(await askedFor(order)).toEqual([])
    })

    it('half a deposit without an invoice of its own goes onto the last invoice whatever the switch says', async () => {
      const line = newId()
      const order = await orderOf([{ id: line, quantity: 10, net: 100_000 }])
      const request = await advance(order, 30000, 'NONE')
      await pay(request, 10000, 'TRN-FIRST-0042', YESTERDAY())
      // An "off" that nobody chose (a row from before the deposits went by themselves) counts for nothing; a person's word does.
      const settings = async () => wall('owner', 'GET', `/receivables/collections/settings?companyId=${A.companyA}`)
      await admin(`UPDATE "ReceivablesSettings" SET "depositAutoCarryOn" = false WHERE "tenantId" = $1`, [A.tenant])
      expect((await settings()).depositAutoCarryOn).toBe(true)
      await wall('owner', 'PUT', '/receivables/collections/settings', { companyId: A.companyA, version: (await settings()).version, depositAutoCarryOn: false })
      expect((await settings()).depositAutoCarryOn).toBe(false)
      // A later word for all companies does not take the company's own word away.
      await wall('owner', 'PUT', '/receivables/collections/settings', { companyId: null, depositAutoCarryOn: true })
      expect((await settings()).depositAutoCarryOn).toBe(false)
      try {
        const first = await billed(order, [{ of: line, quantity: 4, net: 40_000 }])
        await event('invoice.issued', { invoiceId: first })
        expect(await state(request)).toEqual({ status: 'OPEN', held: 10000 })
        const last = await billed(order, [{ of: line, quantity: 6, net: 60_000 }])
        await event('invoice.issued', { invoiceId: last })
        expect(await state(request)).toEqual({ status: 'WAIVED', held: 0 })
        // 1,220.00 in all, 100.00 paid: nothing is asked twice.
        expect((await askedFor(order)).reduce((sum: number, [, open]: [string, number]) => sum + open, 0)).toBe(112_000)
      } finally {
        await admin(`UPDATE "ReceivablesSettings" SET "depositAutoCarryOn" = true WHERE "tenantId" = $1`, [A.tenant])
      }
    })

    it('what stays is for the next invoice while goods are still to come, also when the deposit was invoiced for all; never "more than the order asks" while an invoice is open', async () => {
      const mail = (invoiceId: string) => system().withClient(async (db) => moneyOfMail(db, (await readInvoice(db, invoiceId))!))
      // All of it paid in advance, with an invoice of its own; then a first part goes out.
      const jackets = newId()
      const ahead = await orderOf([{ id: jackets, quantity: 10, net: 100_000 }])
      const whole = await advance(ahead, 122_000)
      await worker(await pay(whole, 122_000, 'TRN-FIRST-0044', YESTERDAY()))
      expect((await depositInvoices(whole)).map((row) => row.grossTotal)).toEqual([122_000])
      const part = await mail(await billed(ahead, [{ of: jackets, quantity: 4, net: 40_000 }]))
      expect([part.kept > 0, part.stays]).toEqual([true, 'NEXT'])
      // All goods invoiced, and the deposit taken off that invoice again, one step back.
      const coats = newId()
      const order = await orderOf([{ id: coats, quantity: 10, net: 100_000 }])
      const request = await advance(order, 30_000, 'NONE')
      const payment = await pay(request, 30_000, 'TRN-FIRST-0045', YESTERDAY())
      const invoice = await billed(order, [{ of: coats, quantity: 10, net: 100_000 }])
      await event('invoice.issued', { invoiceId: invoice })
      const [placed] = await admin(`SELECT id FROM "PaymentAllocation" WHERE "invoiceId" = $1 AND amount = 30000`, [invoice])
      await as('POST', `/payments/${payment}/allocations/${placed!.id}/reverse`, { note: 'Made-up: not on this one' })
      expect(await mail(invoice)).toMatchObject({ open: 122_000, before: 0, kept: 30_000, stays: 'NOT_HERE' })
      // The invoice is paid by other money: now it is more than the order asks.
      await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 122_000, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: 'TRN-FIRST-0046', notTheSame: true, allocations: [{ invoiceId: invoice, amount: 122_000 }] }, 201)
      expect(await mail(invoice)).toMatchObject({ open: 0, kept: 30_000, stays: 'OVER' })
    })

    describe('money on a deposit that no invoice takes any more is freed by a person (deposit-free)', () => {
      const waiting = async (requestId: string) => (await as('GET', `/invoicing/work?companyId=${A.companyA}`)).free.rows.filter((row: Json) => row.depositRequestId === requestId)
      const free = (requestId: string, status = 200) => as('POST', `/payments/deposit-requests/${requestId}/free`, {}, status)
      const stop = async (requestId: string) => (await free(requestId, 409)).error.issues[0].path
      const unplaced = async (paymentId: string) => (await as('GET', `/payments/${paymentId}`)).payment.unallocated
      let reference = 60
      const payInvoice = (invoiceId: string, amount: number) => as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: `TRN-FIRST-00${reference++}`, notTheSame: true, allocations: [{ invoiceId, amount }] }, 201)
      /** An order of 1,220.00 whose goods are invoiced and paid by other money, and what lies on its deposit beside it. */
      const paidTwice = async (document: 'NONE' | 'TD02', amount: number) => {
        const line = newId()
        const order = await orderOf([{ id: line, quantity: 10, net: 100_000 }])
        const request = await advance(order, amount, document)
        const invoice = await billed(order, [{ of: line, quantity: 10, net: 100_000 }])
        await payInvoice(invoice, 122_000)
        const payment = await pay(request, amount, `TRN-FIRST-00${reference++}`, YESTERDAY())
        return { order, request, invoice, payment }
      }

      it('one without an invoice of its own: said on the page, freed once, and nobody asks for it again', async () => {
        const { order, request, payment } = await paidTwice('NONE', 30_000)
        expect(await waiting(request)).toEqual([expect.objectContaining({ amount: 30_000, mayFree: true })])
        // Two people at once: one frees it, the other one reads why not.
        const answers = await Promise.all([1, 2].map(() => finance.send('POST', `/payments/deposit-requests/${request}/free`, {})))
        expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
        expect(await state(request)).toEqual({ status: 'WAIVED', held: 0 })
        expect(await unplaced(payment)).toBe(30_000)
        expect(await waiting(request)).toEqual([])
        expect(await askedFor(order)).toEqual([])
        expect(await stop(request)).toBe('free/NOT_OPEN')
        // It is money like any other: on a deposit of another order it gets that deposit's own invoice.
        const other = await advance(await orderOf([{ id: newId(), quantity: 10, net: 100_000 }]), 30_000)
        await as('POST', `/payments/${payment}/allocations`, { allocations: [{ depositRequestId: other, amount: 30_000 }] })
        const [placed] = await admin(`SELECT id, payload, source FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'targetId' = $1`, [other])
        await allocatedDepositInvoiceHandler().handle({ eventId: placed!.id, type: 'payment.allocated', payload: placed!.payload, source: placed!.source } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
        expect((await depositInvoices(other)).map((row) => row.grossTotal)).toEqual([30_000])
      })

      it('one with an invoice of its own keeps what that invoice says; only the rest is free', async () => {
        const { request, payment } = await paidTwice('TD02', 50_000)
        // Its own invoice says 300.00 of the 500.00.
        const [like] = await admin(`SELECT id FROM "Invoice" WHERE "docType" = 'TD02' AND status <> 'DRAFT' AND "tenantId" = $1 LIMIT 1`, [A.tenant])
        const own = newId()
        await copy('Invoice', like!.id, { id: own, depositRequestId: request, status: 'DRAFT', number: null, year: null, issueDate: null, issuedAt: null, grossTotal: 30_000 })
        expect(await stop(request)).toBe('free/DRAFT')
        await force(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issueDate" = '2026-11-13', "issuedAt" = now() WHERE id = $1`, [own, `T-FREE-${++seq}`])
        // A credit note on it, its money left where it was: no more is free for that.
        await copy('Invoice', own, { id: newId(), docType: 'TD04', creditOfId: own, depositRequestId: null, number: `T-FREE-${++seq}`, grossTotal: 10_000 })
        expect(await waiting(request)).toEqual([expect.objectContaining({ amount: 20_000 })])
        expect(await free(request)).toMatchObject({ amount: 20_000, payments: [{ paymentId: payment, amount: 20_000 }] })
        expect(await state(request)).toEqual({ status: 'WAIVED', held: 30_000 })
        expect(await unplaced(payment)).toBe(20_000)
        expect((await depositInvoices(request)).map((row) => row.grossTotal)).toEqual([30_000])
        // What stays is no new money: nobody is told that it was paid again.
        expect(await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'paymentId' = $1`, [payment])).toEqual([{ n: 1 }])
      })

      it('while something may still take it, it stays, with why, and nothing is written', async () => {
        const line = newId()
        const order = await orderOf([{ id: line, quantity: 10, net: 100_000 }])
        const request = await advance(order, 30_000, 'NONE')
        await pay(request, 30_000, `TRN-FIRST-00${reference++}`, YESTERDAY())
        expect(await stop(request)).toBe('free/GOODS_LEFT')
        const invoice = await billed(order, [{ of: line, quantity: 10, net: 100_000 }])
        expect(await stop(request)).toBe('free/PLACE_FIRST')
        expect(await waiting(request)).toEqual([])
        await payInvoice(invoice, 122_000)
        await force(`UPDATE "Invoice" SET status = 'REJECTED' WHERE id = $1`, [invoice])
        expect(await stop(request)).toBe('free/REFUSED')
        expect(await state(request)).toEqual({ status: 'PAID', held: 30_000 })
      })

      it('the whole payment can still be taken back after it was freed', async () => {
        const { order, request, payment } = await paidTwice('NONE', 30_000)
        await free(request)
        await as('POST', `/payments/${payment}/take-back`, { reason: 'Made-up: it was not theirs' })
        expect((await admin(`SELECT status::text AS status FROM "Payment" WHERE id = $1`, [payment]))[0]).toEqual({ status: 'VOIDED' })
        expect(await state(request)).toEqual({ status: 'WAIVED', held: 0 })
        expect(await askedFor(order)).toEqual([])
      })
    })

    it('"pay before shipping" holds until the goods are gone, or until the invoice is paid', async () => {
      const step = async (order: string): Promise<string> => {
        const [milestone] = await admin(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "partyId", "orderId", seq, kind, amount, status) VALUES ($1, $2, $3, $4, $5, 1, 'BEFORE_SHIPPING', 122000, 'OPEN') RETURNING id`, [newId(), A.tenant, A.companyA, A.brand, order])
        return milestone!.id as string
      }
      const statusOf = async (id: string) => (await admin(`SELECT status::text AS status FROM "SalesOrderMilestone" WHERE id = $1`, [id]))[0]!.status
      const [sent, paid] = [newId(), newId()]
      const [toSend, toPay] = [await orderOf([{ id: sent, quantity: 10, net: 100_000 }]), await orderOf([{ id: paid, quantity: 10, net: 100_000 }])]
      const [held, open] = [await step(toSend), await step(toPay)]
      const [first, second] = [await billed(toSend, [{ of: sent, quantity: 10, net: 100_000 }]), await billed(toPay, [{ of: paid, quantity: 10, net: 100_000 }])]
      for (const invoiceId of [first, second]) await event('invoice.issued', { invoiceId })
      expect([await statusOf(held), await statusOf(open)]).toEqual(['OPEN', 'OPEN'])
      // One the tax office refused is not paid: it holds as well.
      const refused = newId()
      const toRepair = await orderOf([{ id: refused, quantity: 10, net: 100_000 }])
      const still = await step(toRepair)
      const third = await billed(toRepair, [{ of: refused, quantity: 10, net: 100_000 }])
      await force(`UPDATE "Invoice" SET status = 'REJECTED' WHERE id = $1`, [third])
      await event('invoice.issued', { invoiceId: third })
      expect(await statusOf(still)).toBe('OPEN')
      // One is paid; the other one's goods leave.
      const { payment } = await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 122_000, currency: 'EUR', receivedOn: YESTERDAY(), externalRef: 'TRN-FIRST-0043', notTheSame: true, allocations: [{ invoiceId: second, amount: 122_000 }] }, 201)
      await event('payment.allocated', { paymentId: payment.id, target: 'INVOICE', targetId: second })
      expect([await statusOf(held), await statusOf(open)]).toEqual(['OPEN', 'WAIVED'])
      const [left] = await admin(`SELECT s.id, l.id AS line FROM "Shipment" s JOIN "ShipmentLine" l ON l."shipmentId" = s.id WHERE s."tenantId" = $1 AND s.status = 'SHIPPED' LIMIT 1`, [A.tenant])
      const shipment = newId()
      await copy('Shipment', left!.id, { id: shipment, number: `SH-ALL-${++seq}`, salesOrderId: toSend })
      await copy('ShipmentLine', left!.line, { id: newId(), shipmentId: shipment, salesOrderLineId: sent, quantity: 10 })
      await event('shipment.status_changed', { shipmentId: shipment, to: 'SHIPPED' })
      expect(await statusOf(held)).toBe('WAIVED')
    })
  })
})
