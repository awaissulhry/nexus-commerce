import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../../packages/factory-db/seed/money'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'
import { orderHandlers } from '../orders/handlers'
import { followOrder } from '../orders/moves'

/**
 * One order confirmed with "price later", walked to its end through the app's real routes on a throwaway PostgreSQL 17: its two jackets leave and
 * arrive without a price, the price comes then, once, and the order is invoiced and paid. Then a second one whose price went up with nobody
 * asked: its invoice waits for the customer's yes, or for the words of who sets prices that they agreed elsewhere. Every name and amount is made up.
 */
let h: Harness
let walls: FastifyInstance
let owner: Browser
let secret: string
let money: MoneySeed

const NS = 'later'
const A = { tenant: seedUuid(NS, 'tenant'), companyA: seedUuid(NS, 'company:A'), companyB: seedUuid(NS, 'company:B'), brand: seedUuid(NS, 'party:P1') }
const YEAR = businessDate(new Date()).slice(0, 4)
const S: Record<string, any> = {}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
async function as(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await owner.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `later-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'shipping.ship.undo', 'shipping.delivery.undo', 'files.read']
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const SESSIONS: Record<string, () => SessionContext> = { warehouse: () => office([grant(SHIPPING)]), quality: () => office([grant(TRAVEL_DOCUMENT_PERMISSIONS)]) }
async function warehouse(method: 'POST' | 'PUT' | 'PATCH', url: string, payload: unknown, status = 200): Promise<Json> {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': 'warehouse' }, payload: payload as object })
  expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status)
  return response.json() as Json
}
const orderNow = (id: string) => one<{ status: string; net: number; gross: number }>('SELECT status::text AS status, "netAmount"::int AS net, "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [id])
/** The worker's step: the order follows its shipments. */
const follow = (orderId: string) => followOrder(callerFor(h.database, systemContext(A.tenant, newId())), orderId, { what: 'a shipment moved (test)' })
/** The worker's step with the newest event of the shipment, as the queue hands it over. */
async function followEvent(shipmentId: string): Promise<void> {
  const event = await one<{ id: string; payload: Json }>(`SELECT id, payload FROM "OutboxEvent" WHERE type = 'shipment.status_changed' AND subject = $1 ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [shipmentId])
  const handler = orderHandlers().find((row) => row.name === 'sales.ordersFollowShipments')!
  await handler.handle({ eventId: event.id, type: 'shipment.status_changed', version: 1, tenantId: A.tenant, companyId: A.companyA, source: 'test', payload: event.payload } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
}
const priceOf = (id: string) => as('GET', `/sales/order-price/ORDER/${id}`)
const bodyAt = (view: Json, price: string, more: Json = {}) => ({ lines: view.lines.map((line: Json) => ({ lineId: line.lineId, version: line.version, price })), ask: false, ...more })

beforeAll(async () => {
  h = await startHarness('price_later_walk')
  await seedCore({ db: h.database, namespace: NS })
  money = await seedMoney({ db: h.database, namespace: NS })
  for (const companyId of [A.companyA, A.companyB]) {
    await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`, [companyId, JSON.stringify({ line1: 'Via Esempio 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' })])
    for (const [kind, scope, reset, pattern, fiscal] of [
      ['SHIPMENT', 'ALL', 'NEVER', 'SH-{N:5}', false],
      ['DDT', YEAR, 'YEARLY', '{N}/{YYYY}', true],
      ['INVOICE', YEAR, 'YEARLY', 'FT-{YYYY}-{N:5}', true],
    ] as const)
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, '${kind}', 'MAIN', $4, '${reset}', $5, $6) ON CONFLICT DO NOTHING`, [newId(), A.tenant, companyId, scope, pattern, fiscal])
  }
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind IN ('DDT', 'INVOICE')`, [A.tenant])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0)
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [A.tenant])
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))

  // The order of the walk: two jackets made, confirmed with their price to come.
  S.order = money.shipping.quality.serialSalesOrderId
  S.line = money.shipping.quality.serialSalesOrderLineId
  await force(`UPDATE "SalesOrderLineSize" SET quantity = 2, "unitPrice" = NULL WHERE "lineId" = $1`, [S.line])
  await force(`UPDATE "SalesOrderLine" SET quantity = 2, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceToFollow" = true WHERE id = $1`, [S.line])
  await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [S.order])

  const user = await addUser(h, { id: A.tenant, slug: NS, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'olga.owner@later.example.com', role: 'owner' })
  owner = new Browser(h.app)
  const signedIn = await owner.signIn(NS, user.email, user.password)
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200)
  secret = await enrolTotp(h, owner)
  walls = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null), logger: false })
  await fileTravelDocuments(walls, 'quality', money.shipping.quality.serialStyleId, money.shipping.quality.serialRevisionId)
  await fileTravelDocuments(walls, 'quality', money.shipping.quality.production.styleId, money.shipping.quality.production.revisionId)
}, 240_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

/** The row of a delivery in the list of invoices to make: `noPrice` keeps it from looking ready. */
const toInvoice = async (ddtId: string): Promise<Json> => (await as('GET', '/invoicing/work')).goods.rows.find((row: Json) => row.ddtId === ddtId)

describe('confirmed with "price later": shipped, delivered, priced, invoiced, paid', () => {
  it('the goods leave and arrive without a price: it is asked once where they leave, without a sum, and stops nobody', async () => {
    const shipment = money.shipping.draftShipmentId
    const [, second, third] = money.shipping.quality.serialIds
    const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[second, third]])).map((row) => [row.id, row.serial]))
    const added = (await warehouse('POST', `/shipping/shipments/${shipment}/lines`, { lines: [{ workOrderSizeId: money.shipping.quality.serialCellId, quantity: 1 }] })).shipment
    const parcel = (await warehouse('POST', `/shipping/packing/${shipment}/parcels`, {}, 201)).parcelId
    await warehouse('PUT', `/shipping/packing/${shipment}/lines/${added.lines.find((line: Json) => line.parcelId === null).id}/parcel`, { parcelId: parcel })
    for (const [serial, parcelId] of [[codes[second!], money.shipping.draftParcelId], [codes[third!], parcel]] as const) {
      await warehouse('POST', `/shipping/packing/${shipment}/serials`, { serial, parcelId })
      await warehouse('PATCH', `/shipping/packing/${shipment}/parcels/${parcelId}`, { grossWeightKg: '1.85' })
    }
    await warehouse('POST', `/shipping/packing/${shipment}/pack`, {})
    const asked = await warehouse('POST', `/shipping/shipments/${shipment}/ddt`, { ship: true, carrier: { name: 'Seed Express' } }, 409)
    expect(asked.error.issues).toMatchObject([{ path: 'warning/PRICE_TO_FOLLOW', message: expect.not.stringMatching(/\d/) }])
    S.ddt = (await warehouse('POST', `/shipping/shipments/${shipment}/ddt`, { ship: true, carrier: { name: 'Seed Express' }, overrides: ['PRICE_TO_FOLLOW'] }, 201)).ddt
    await warehouse('POST', `/shipping/shipments/${shipment}/own-transport/events`, { status: 'DELIVERED', reason: 'Made-up: signed by hand.' }, 201)
    await follow(S.order)
    expect((await orderNow(S.order)).status).toBe('DELIVERED')
    // Who sets prices has it on Today: the goods left, nothing can be invoiced.
    expect((await as('GET', '/sales/order-price/waiting')).rows).toContainEqual(expect.objectContaining({ kind: 'ORDER', recordId: S.order, state: 'MISSING', left: true }))
  }, 60_000)

  it('the shipment taken back takes the order back with it, step by step; it leaves and arrives again', async () => {
    const shipment = money.shipping.draftShipmentId
    const undo = (what: 'delivered' | 'shipped', code: string) => warehouse('POST', `/shipping/shipments/${shipment}/undo-${what}`, { override: { reason: 'Made-up: the wrong van.', codes: [code] } })
    await undo('delivered', 'DELIVERY_UNDO')
    // A plain update is refused: only the follow of an undone shipment moves it back.
    await expect(admin(`UPDATE "SalesOrder" SET status = 'SHIPPED', "deliveredAt" = NULL WHERE id = $1`, [S.order])).rejects.toThrow(/cannot move from DELIVERED to SHIPPED/)
    await followEvent(shipment)
    expect(await one('SELECT status::text AS status, "deliveredAt" FROM "SalesOrder" WHERE id = $1', [S.order])).toEqual({ status: 'SHIPPED', deliveredAt: null })
    await undo('shipped', 'SHIP_UNDO')
    await followEvent(shipment)
    expect(['READY', 'IN_PRODUCTION', 'CONFIRMED']).toContain((await orderNow(S.order)).status)
    await warehouse('POST', `/shipping/shipments/${shipment}/ship`, { overrides: ['PRICE_TO_FOLLOW'] })
    await warehouse('POST', `/shipping/shipments/${shipment}/own-transport/events`, { status: 'DELIVERED', reason: 'Made-up: signed by hand.' }, 201)
    await follow(S.order)
    expect((await orderNow(S.order)).status).toBe('DELIVERED')
  }, 60_000)

  it('its invoice waits, in words, and names the order whose price is missing', async () => {
    const refusal = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [S.ddt.id] }, 409)).error
    expect(refusal.issues[0]).toMatchObject({ path: `check/PRICE_TO_FOLLOW/${S.order}`, label: 'SEED-SO-0003' })
    expect(refusal.message).toMatch(/It has no price yet\.$/)
    expect(await toInvoice(S.ddt.id)).toMatchObject({ noPrice: true })
  })

  it('the first price comes now: the order has its sum, no deposit is asked for goods that are gone', async () => {
    const view = await priceOf(S.order)
    expect(view).toMatchObject({ open: true, state: { state: 'MISSING', missing: 1 }, lines: [{ price: null, open: true }] })
    const set = await as('PUT', `/sales/order-price/ORDER/${S.order}`, bodyAt(view, '420'))
    expect(set).toMatchObject({ undo: false, view: { open: false, state: { state: 'SET' }, lines: [{ open: false }], invoiceWaits: null } })
    expect(await orderNow(S.order)).toMatchObject({ status: 'DELIVERED', net: 84000 })
    expect(await toInvoice(S.ddt.id)).toMatchObject({ noPrice: false, amount: 84000 })
    expect((await admin('SELECT id FROM "DepositRequest" WHERE "orderId" = $1', [S.order])).length).toBe(0)
    expect((await admin(`SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1`, [S.order])).length).toBe(0)
  })

  it('and only once: a price that stands is fixed, in the page’s words and in the database', async () => {
    const again = (await as('PUT', `/sales/order-price/ORDER/${S.order}`, bodyAt(await priceOf(S.order), '500'), 409)).error
    expect(again.message).toBe(PRICES_WRITE_WORDS.frozenLine.en)
    await expect(admin('UPDATE "SalesOrderLine" SET "unitPrice" = 500 WHERE id = $1', [S.line])).rejects.toThrow(/its lines change only while/)
    await expect(admin('UPDATE "SalesOrderLine" SET quantity = 3 WHERE id = $1', [S.line])).rejects.toThrow(/its lines change only while/)
  })

  it('invoiced and paid', async () => {
    const draft = (await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [S.ddt.id] }, 201)).invoice
    await stepUp(h, owner, secret)
    const issued = (await as('POST', `/invoicing/invoices/${draft.id}/issue`, {})).invoice
    expect(issued).toMatchObject({ status: 'ISSUED', netTotal: 84000 })
    await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: issued.grossTotal, receivedOn: businessDate(new Date()), externalRef: 'TRN-LATER-0001', allocations: [{ invoiceId: issued.id }] }, 201)
    expect((await as('GET', `/invoicing/invoices/${issued.id}`)).invoice.paymentStatus ?? 'PAID').toBe('PAID')
  }, 60_000)
})

describe('a price that went up with nobody asked', () => {
  it('its invoice waits; "they said yes elsewhere" lets it go, taken back it waits again', async () => {
    const production = money.shipping.quality.production
    const order = production.salesOrderId
    const view = await priceOf(order)
    const up = await as('PUT', `/sales/order-price/ORDER/${order}`, { lines: view.lines.map((line: Json) => ({ lineId: line.lineId, version: line.version, price: String(Number(line.price) + 10) })), ask: false })
    expect(up.view.invoiceWaits).toBe('WENT_UP')
    const made = (await warehouse('POST', '/shipping/shipments', { salesOrderId: order, lines: [{ workOrderSizeId: production.cellIds['BLK-52'], quantity: 1 }] }, 201)).shipment
    const parcel = (await warehouse('POST', `/shipping/packing/${made.id}/parcels`, { grossWeightKg: '2.5' }, 201)).parcelId
    await warehouse('PUT', `/shipping/packing/${made.id}/lines/${made.lines[0].id}/parcel`, { parcelId: parcel })
    await warehouse('POST', `/shipping/packing/${made.id}/pack`, {})
    const { ddt } = await warehouse('POST', `/shipping/shipments/${made.id}/ddt`, { ship: true, carrier: { name: 'Seed Express' } }, 201)
    const invoice = (status: number) => as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, status)
    expect((await invoice(409)).error.issues[0].path).toBe(`check/PRICE_NOT_AGREED/${order}`)
    // The list of invoices to make says the same as the press: not ready while the customer did not agree.
    expect(await toInvoice(ddt.id)).toMatchObject({ noPrice: true })
    const agree = () => as('POST', `/sales/order-price/ORDER/${order}/agreed`, { reason: 'Agreed by phone with the buyer (made-up).' })
    const first = await agree()
    expect(first.view).toMatchObject({ invoiceWaits: null, state: { state: 'YES' }, agreedElsewhere: { words: 'Agreed by phone with the buyer (made-up).' } })
    expect(await toInvoice(ddt.id)).toMatchObject({ noPrice: false })
    expect((await as('POST', `/sales/order-price/ORDER/${order}/agreed/take-back`, { agreedId: first.agreedId })).view.invoiceWaits).toBe('WENT_UP')
    await as('POST', `/sales/order-price/ORDER/${order}/agreed/take-back`, { agreedId: first.agreedId }, 409)
    await invoice(409)
    await agree()
    await invoice(201)
  }, 60_000)
})
