import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { validateXML } from 'xmllint-wasm'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { fifteenthOfNextMonth } from '@nexus/factory-domain/invoicing/fatturapa/format'
import { dueDateOf } from '@nexus/factory-domain/sales/terms/terms'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../../packages/factory-db/seed/money'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { DATED } from '../../../platform/alerts/evaluators'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'
import { transportToCome } from '../../sales/orders/transport'
import { ddtDeadlines } from './deadlines'
// B-W2b-GB02 (G148): an order's settlement after a change outside the money module.
import { settleAfterChangesHandler } from './settle-handler'
import { readDdts } from './store'
import { oneDay } from '../../../core/today'

/**
 * Invoicing every day (B-W2a-54; FIN-058 partial invoicing, FIN-059 one invoice for many shipments, FIN-060 charge lines,
 * FIN-065 invoice deadline timers) on the local stack: a throwaway PostgreSQL 17 database from the migrations (the runtime
 * login: row-level security, the grants and the …_money_guards / …_money_w2a_guards triggers are real), the factory-db
 * seeds of two tenants, the real office sign-in (finance steps up to issue), a second app on the same database with test
 * sessions (the warehouse that ships, the walls). Seed Customer One is set to be invoiced MONTHLY with library terms
 * "30 days end of month"; SO-0003 gets a payment schedule (its deposit and the balance before shipping). Two shipments of
 * two orders leave today: SH-0002 (2 jackets of SO-0003) and SO-0002's BLK 52; their freight is set as the shipping module
 * records it. Every name, number and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs invoicing/from-shipment/daily`.
 */

let h: Harness
let walls: FastifyInstance
let finance: Browser
let secret: string
let moneyA: MoneySeed

const ns = { a: 'invd-a', b: 'invd-b' } as const
const A = { tenant: seedUuid(ns.a, 'tenant'), companyA: seedUuid(ns.a, 'company:A'), companyB: seedUuid(ns.a, 'company:B'), siteA1: seedUuid(ns.a, 'site:A1'), brand: seedUuid(ns.a, 'party:P1') }
const B = { tenant: seedUuid(ns.b, 'tenant'), companyA: seedUuid(ns.b, 'company:A'), brand: seedUuid(ns.b, 'party:P1') }
const YEAR = businessDate(new Date()).slice(0, 4)
const TODAY = () => businessDate(new Date())
const MONTH = () => TODAY().slice(0, 7)
const ids = { depositSo3: newId(), depositSo2: newId(), terms: newId(), depositStep: newId(), balanceStep: newId(), invoiceStep: newId() }
const S: Record<string, any> = {}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

async function as(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await finance.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const refused = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body: unknown, status: number): Promise<Json> => (await as(method, url, body, status)).error

const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.ddt.cancel', 'files.read']
const MONEY: Permission[] = ['invoices.view', 'invoices.manage', 'payments.view', 'payments.record', 'money.price']
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (tenantId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
const SESSIONS: Record<string, () => SessionContext> = {
  warehouse: () => office(A.tenant, [grant(SHIPPING)]),
  quality: () => office(A.tenant, [grant(TRAVEL_DOCUMENT_PERMISSIONS)]),
  noPrice: () => office(A.tenant, [grant(['invoices.view', 'invoices.manage'])]),
  companyB: () => office(A.tenant, [grant(MONEY, [A.companyB])]),
  otherTenant: () => office(B.tenant, [grant(MONEY)]),
  floor: () => ({ audience: 'floor', tenantId: A.tenant, actorId: newId(), siteId: A.siteA1, deviceId: newId(), grants: [grant(MONEY)] }),
  partner: () => ({ audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.brand, grants: [grant(MONEY)] }),
}
async function wall(session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, status?: number): Promise<Json> {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  if (status !== undefined) expect(response.statusCode, response.body).toBe(status)
  return { status: response.statusCode, body: response.json() as Json }
}

const FIXTURES = new URL('../../../../../../packages/factory-domain/src/invoicing/fatturapa/__fixtures__/', import.meta.url)
const DSIG = 'xmldsig-core-schema.xsd'
async function xsdErrors(xml: string): Promise<string[]> {
  const schema = readFileSync(new URL('Schema_VFPR12_v1.2.3.xsd', FIXTURES), 'utf8')
    .replace(/^﻿/, '')
    .replace('schemaLocation="http://www.w3.org/TR/2002/REC-xmldsig-core-20020212/xmldsig-core-schema.xsd"', `schemaLocation="${DSIG}"`)
  const result = await validateXML({ xml: [{ fileName: 'invoice.xml', contents: xml }], schema: [{ fileName: 'fatturapa.xsd', contents: schema }], preload: [{ fileName: DSIG, contents: readFileSync(new URL(DSIG, FIXTURES), 'utf8') }] })
  return result.errors.map((error) => error.rawMessage)
}
async function downloaded(fileId: string): Promise<string> {
  const presigned = await as('GET', `/files/${fileId}/download`)
  const fetched = await h.app.inject({ method: 'GET', url: presigned.download.url })
  expect(fetched.statusCode).toBe(200)
  return fetched.rawPayload.toString('utf8')
}
async function issue(invoiceId: string, status = 200): Promise<Json> {
  await stepUp(h, finance, secret)
  return as('POST', `/invoicing/invoices/${invoiceId}/issue`, {}, status)
}
const invoiceSeriesNext = async (): Promise<number> => (await admin<{ next: number }>(`SELECT "nextValue" AS next FROM "NumberSeries" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'INVOICE' AND "scopeKey" = $3`, [A.tenant, A.companyA, YEAR]))[0]!.next
const orderIds = async (): Promise<string[]> => Promise.all([S.shipmentA, S.shipmentB].map(async (id) => (await admin<{ id: string }>('SELECT "salesOrderId" AS id FROM "Shipment" WHERE id = $1', [id]))[0]!.id))
const transportOf = (orderId: string) =>
  callerFor(h.database, systemContext(A.tenant, newId())).withClient(async (db) => transportToCome(db, await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true, status: true, currency: true, netAmount: true } })))
const setFreight = (shipmentId: string, amount: number | null) => admin(`UPDATE "Shipment" SET "freightCharge" = $2 WHERE id = $1`, [shipmentId, amount])

beforeAll(async () => {
  h = await startHarness('invoicing_daily')
  for (const namespace of [ns.a, ns.b]) await seedCore({ db: h.database, namespace })
  moneyA = await seedMoney({ db: h.database, namespace: ns.a })
  await seedMoney({ db: h.database, namespace: ns.b })
  for (const [tenantId, companies] of [
    [A.tenant, [A.companyA, A.companyB]],
    [B.tenant, [B.companyA]],
  ] as const) {
    for (const companyId of companies) {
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
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))

  // SO-0003 amended to the two jackets made, with a 30% deposit request; SO-0002 with its own (not paid here).
  const so3 = moneyA.shipping.quality.serialSalesOrderId
  await admin(`UPDATE "SalesOrderLineSize" SET quantity = 2 WHERE "lineId" = $1`, [moneyA.shipping.quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrderLine" SET quantity = 2, "netAmount" = 84000, "vatAmount" = 18480 WHERE id = $1`, [moneyA.shipping.quality.serialSalesOrderLineId])
  await admin(`UPDATE "SalesOrder" SET "netAmount" = 84000, "vatAmount" = 18480, "grossAmount" = 102480 WHERE id = $1`, [so3])
  const request = `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 30, 'EUR', $6, '2026-12-31', 'TD02', 'DEPOSIT_INVOICE_IT')`
  await admin(request, [ids.depositSo3, A.tenant, A.companyA, A.brand, so3, 30000])
  await admin(request, [ids.depositSo2, A.tenant, A.companyA, A.brand, moneyA.shipping.quality.production.salesOrderId, 20000])
  // SO-0003's payment schedule (B-W2a-30): the deposit (its request), the balance before shipping, one more on the invoice.
  const step = `INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, "depositRequestId") VALUES ($1, $2, $3, $4, $5, $6, $7::"SalesMilestoneKind", $8, $9)`
  await admin(step, [ids.depositStep, A.tenant, A.companyA, so3, A.brand, 10, 'DEPOSIT', 30000, ids.depositSo3])
  await admin(step, [ids.balanceStep, A.tenant, A.companyA, so3, A.brand, 20, 'BEFORE_SHIPPING', 50000, null])
  await admin(step, [ids.invoiceStep, A.tenant, A.companyA, so3, A.brand, 30, 'ON_INVOICE', 22480, null])
  // Seed Customer One: invoiced once a month, on library terms "bank transfer 30 days end of month".
  await admin(`INSERT INTO "PaymentTerms" (id, "tenantId", code, name, method, instalments) VALUES ($1, $2, 'DAILY30FM', 'Bonifico 30 gg d.f.f.m.', 'MP05', '[{"sharePct":"100.0000","from":"INVOICE","days":30,"endOfMonth":true}]'::jsonb)`, [ids.terms, A.tenant])
  await admin(`UPDATE "Party" SET "invoiceTiming" = 'MONTHLY', "paymentTermsId" = $2 WHERE id = $1`, [A.brand, ids.terms])

  const user = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'fina.daily@invd-a.example.com', role: 'finance' })
  finance = new Browser(h.app)
  const signedIn = await finance.signIn(ns.a, user.email, user.password)
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200)
  secret = await enrolTotp(h, finance)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null), logger: false },
  )
  await fileTravelDocuments(walls, 'quality', moneyA.shipping.quality.serialStyleId, moneyA.shipping.quality.serialRevisionId)
  await fileTravelDocuments(walls, 'quality', moneyA.shipping.quality.production.styleId, moneyA.shipping.quality.production.revisionId)
}, 240_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('the deposit milestone: its TD02 names the step and pays in advance (TP03)', () => {
  it('the deposit is received: its TD02 line names the order DEPOSIT step; its terms are an advance paid today', async () => {
    await stepUp(h, finance, secret)
    const answer = await as('POST', '/payments/deposit-received', { depositRequestId: ids.depositSo3, amount: 30000, receivedOn: TODAY(), externalRef: 'TRN-W254-0001' }, 201)
    S.td02 = answer.depositInvoice.invoice
    expect(S.td02).toMatchObject({ docType: 'TD02', status: 'ISSUED', grossTotal: 30000, paymentTerms: { condition: 'TP03', installments: [{ method: 'MP05', amount: 30000, dueDate: TODAY() }], source: { kind: 'ADVANCE' } } })
    expect(S.td02.lines).toEqual([expect.objectContaining({ kind: 'GOODS', milestoneId: ids.depositStep, chargeKind: null })])
    const xml = await downloaded(S.td02.xmlFileId)
    expect(await xsdErrors(xml)).toEqual([])
    expect(xml).toContain('<CondizioniPagamento>TP03</CondizioniPagamento>')
  })

  it('a step is invoiced through its deposit request only: the deposit has nothing paid left, the others say why', async () => {
    expect((await refused('POST', '/invoicing/invoices/from-milestone', { milestoneId: ids.depositStep }, 409)).message).toBe('Nothing paid on this deposit request is waiting for a deposit invoice.')
    // B-W2a-F2: a before-shipping step is invoiced through its own request; this one (written before) has none yet.
    expect((await refused('POST', '/invoicing/invoices/from-milestone', { milestoneId: ids.balanceStep }, 409)).message).toContain(`this step of order SEED-SO-0003 has none yet. Finance opens it for payment first (B-OM-018; POST /sales/orders/${moneyA.shipping.quality.serialSalesOrderId}/schedule/${ids.balanceStep}/request)`)
    expect((await refused('POST', '/invoicing/invoices/from-milestone', { milestoneId: ids.invoiceStep }, 409)).message).toContain('falls due with the invoice of the shipped goods')
    expect((await refused('POST', '/invoicing/invoices/from-milestone', { milestoneId: newId() }, 404)).message).toBe('Payment schedule step not found.')
    expect((await wall('otherTenant', 'POST', '/invoicing/invoices/from-milestone', { milestoneId: ids.balanceStep })).status).toBe(404)
  })
})

describe('two shipments of two orders leave today; the customer is invoiced monthly', () => {
  it('SH-0002 (2 jackets of SO-0003) and SO-0002 BLK 52 ship with their DDTs; the shipping module records their freight', async () => {
    const sh2 = moneyA.shipping.draftShipmentId
    const [, second, third] = moneyA.shipping.quality.serialIds
    const codes = Object.fromEntries((await admin<{ id: string; serial: string }>('SELECT id, serial FROM "GarmentSerial" WHERE id = ANY($1::uuid[])', [[second, third]])).map((row) => [row.id, row.serial]))
    const added = (await wall('warehouse', 'POST', `/shipping/shipments/${sh2}/lines`, { lines: [{ workOrderSizeId: moneyA.shipping.quality.serialCellId, quantity: 1 }] }, 200)).body.shipment
    const p2 = (await wall('warehouse', 'POST', `/shipping/packing/${sh2}/parcels`, {}, 201)).body.parcelId
    const loose = added.lines.find((line: Json) => line.parcelId === null)
    await wall('warehouse', 'PUT', `/shipping/packing/${sh2}/lines/${loose.id}/parcel`, { parcelId: p2 }, 200)
    for (const [serial, parcelId, weight] of [
      [codes[second!], moneyA.shipping.draftParcelId, '1.85'],
      [codes[third!], p2, '2.15'],
    ] as const) {
      await wall('warehouse', 'POST', `/shipping/packing/${sh2}/serials`, { serial, parcelId }, 200)
      await wall('warehouse', 'PATCH', `/shipping/packing/${sh2}/parcels/${parcelId}`, { grossWeightKg: weight }, 200)
    }
    expect((await wall('warehouse', 'POST', `/shipping/packing/${sh2}/pack`, {}, 200)).body.shipment.status).toBe('PACKED')
    // owb- (order workflow, S3 ss1 step 1.4; R39 (a)): SO-0003's balance before shipping is open: the goods leave with the warning passed on.
    S.ddtA = (await wall('warehouse', 'POST', `/shipping/shipments/${sh2}/ddt`, { ship: true, carrier: { name: 'Seed Express' }, overrides: ['PAYMENT_DUE_AT_SHIP'] }, 201)).body.ddt
    const production = moneyA.shipping.quality.production
    const sb = (await wall('warehouse', 'POST', '/shipping/shipments', { salesOrderId: production.salesOrderId, lines: [{ workOrderSizeId: production.cellIds['BLK-52'], quantity: 1 }] }, 201)).body.shipment
    const parcel = (await wall('warehouse', 'POST', `/shipping/packing/${sb.id}/parcels`, { grossWeightKg: '2.5' }, 201)).body.parcelId
    await wall('warehouse', 'PUT', `/shipping/packing/${sb.id}/lines/${sb.lines[0].id}/parcel`, { parcelId: parcel }, 200)
    expect((await wall('warehouse', 'POST', `/shipping/packing/${sb.id}/pack`, {}, 200)).body.shipment.status).toBe('PACKED')
    // SO-0002's deposit still waits for its money: asked before the goods leave, and passed on.
    expect((await wall('warehouse', 'POST', `/shipping/shipments/${sb.id}/ddt`, { ship: true, carrier: { name: 'Seed Express' } }, 409)).body.error.issues.map((issue: Json) => issue.path)).toEqual(['warning/PAYMENT_DUE_AT_SHIP'])
    S.ddtB = (await wall('warehouse', 'POST', `/shipping/shipments/${sb.id}/ddt`, { ship: true, carrier: { name: 'Seed Express' }, overrides: ['PAYMENT_DUE_AT_SHIP'] }, 201)).body.ddt
    S.shipmentA = sh2
    S.shipmentB = sb.id
    await setFreight(sh2, 1500)
    await setFreight(sb.id, 900)
  }, 60_000)

  it('the order says what the transport will add before its invoice: what its deliveries charge; or the price of the site that ships', async () => {
    const [first, second] = await orderIds()
    expect(await transportOf(first!)).toEqual({ amount: 1500, per: 'ALL' })
    expect(await transportOf(second!)).toEqual({ amount: 900, per: 'ALL' })
    // Nothing of it left yet: the rule of its site.
    await admin(`UPDATE "Shipment" SET "freightCharge" = NULL, "freightBasis" = NULL WHERE id = $1`, [S.shipmentB])
    await admin(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1 AND status <> 'PARTLY_SHIPPED'`, [second])
    const before = await admin('SELECT "siteId", "freightRule"::text AS rule, "freightAmount" AS amount, "freightFreeFrom" AS free FROM "ShippingSettings" WHERE "tenantId" = $1', [A.tenant])
    const rule = (kind: string, amount: number | null, free: number | null) => admin(`UPDATE "ShippingSettings" SET "freightRule" = $2::"FreightRule", "freightAmount" = $3, "freightFreeFrom" = $4 WHERE "tenantId" = $1`, [A.tenant, kind, amount, free])
    await rule('PER_SHIPMENT', 1200, null)
    expect(await transportOf(second!)).toEqual({ amount: 1200, per: 'DELIVERY' })
    await rule('PER_PARCEL', 700, null)
    expect(await transportOf(second!)).toEqual({ amount: 700, per: 'BOX' })
    await rule('PER_SHIPMENT', 1200, 1)
    expect(await transportOf(second!)).toBeNull()
    for (const row of before) await admin(`UPDATE "ShippingSettings" SET "freightRule" = $2::"FreightRule", "freightAmount" = $3, "freightFreeFrom" = $4 WHERE "siteId" = $1`, [row.siteId, row.rule, row.amount, row.free])
    await setFreight(S.shipmentB, 900)
  })

  it("shipped, not invoiced: the customer's preset (monthly, TD24), each DDT's own deadline and its freight", async () => {
    const queue = await as('GET', `/invoicing/shipped-not-invoiced?partyId=${A.brand}`)
    const customer = queue.customers.find((entry: Json) => entry.partyId === A.brand && entry.companyId === A.companyA)
    expect(customer).toMatchObject({ invoiceTiming: 'MONTHLY', preset: 'TD24' })
    const deferredBy = fifteenthOfNextMonth(TODAY())
    for (const [ddt, freight] of [
      [S.ddtA, 1500],
      [S.ddtB, 900],
    ] as const) {
      const row = customer.ddts.find((entry: Json) => entry.ddtId === ddt.id)
      expect(row).toMatchObject({ deadline: { docType: 'TD24', dueBy: deferredBy }, immediate: { docType: 'TD01', dueBy: addDays(TODAY(), 12) }, freight: { amount: freight, currency: 'EUR', billed: false } })
    }
    const month = customer.months.find((entry: Json) => entry.month === MONTH())
    expect(month).toMatchObject({ suggested: 'TD24', allowed: ['TD24'], deadline: { docType: 'TD24', dueBy: deferredBy } })
  })

  it('the deferred invoices due: one group for the month, both DDTs, value and freight to bill; the tile counts it', async () => {
    const due = await as('GET', `/invoicing/deferred?partyId=${A.brand}`)
    const group = due.groups.find((entry: Json) => entry.month === MONTH() && entry.partyId === A.brand)
    expect(group).toMatchObject({ companyId: A.companyA, invoiceTiming: 'MONTHLY', freightAmount: 2400, drafts: [], deadline: { docType: 'TD24', dueBy: fifteenthOfNextMonth(TODAY()) } })
    expect(group.ddts.map((ddt: Json) => ddt.ddtId).sort()).toEqual([S.ddtA.id, S.ddtB.id].sort())
    expect(group.valueAmount).toBe(84000 + 40000)
    expect(due.counts.groups).toBeGreaterThanOrEqual(1)
  })

  it('the date timers count down to the preset deadline: monthly the 15th; per shipment the DDT 12 days', async () => {
    const at = new Date()
    const rows = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => readDdts(client, { id: { in: [S.ddtA.id, S.ddtB.id] } }))
    const monthly = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => ddtDeadlines(client, rows, oneDay(TODAY())))
    expect(monthly.get(S.ddtA.id)).toMatchObject({ docType: 'TD24', dueBy: fifteenthOfNextMonth(TODAY()) })
    // The engine's DATE source for B-W2a-33's INVOICE_DEADLINE rule reads the same day.
    const dated = await callerFor(h.database, systemContext(A.tenant, `test-${newId()}`)).withClient(async (client) => DATED.INVOICE_DEADLINE!(client as never, { companyId: A.companyA, siteId: null, threshold: {} }, at))
    expect(dated.find((record) => record.recordId === S.ddtA.id)).toMatchObject({ recordType: 'Ddt', date: fifteenthOfNextMonth(TODAY()) })
    await admin(`UPDATE "Party" SET "invoiceTiming" = 'PER_SHIPMENT' WHERE id = $1`, [A.brand])
    const perShipment = await callerFor(h.database, systemContext(A.tenant, `test-${newId()}`)).withClient(async (client) => DATED.INVOICE_DEADLINE!(client as never, { companyId: A.companyA, siteId: null, threshold: {} }, at))
    expect(perShipment.find((record) => record.recordId === S.ddtA.id)).toMatchObject({ date: addDays(TODAY(), 12) })
    await admin(`UPDATE "Party" SET "invoiceTiming" = 'MONTHLY' WHERE id = $1`, [A.brand])
  })
})

describe('partial invoicing per shipment (FIN-058) with charge lines (FIN-060)', () => {
  it('a part of DDT A: one jacket now, its freight, the deposit deducted; TD24 by the preset; the terms of the customer', async () => {
    const line = moneyA.shipping.quality.serialSalesOrderLineId
    const over = await refused('POST', '/invoicing/invoices/from-ddts', { ddtIds: [S.ddtA.id], lines: [{ ddtId: S.ddtA.id, salesOrderLineId: line, size: '52', quantity: 3 }] }, 409)
    expect(over.issues).toMatchObject([{ path: 'body/lines/0/quantity', message: `DDT ${S.ddtA.number} size 52: 2 left to invoice (shipped 2, invoiced 0, in drafts 0); asked 3.` }])
    const made = await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [S.ddtA.id], lines: [{ ddtId: S.ddtA.id, salesOrderLineId: line, size: '52', quantity: 1 }] }, 201)
    expect(made.choice).toMatchObject({ docType: 'TD24', suggested: 'TD24', allowed: ['TD01', 'TD24'] })
    expect(made.choice.words).toContain('The customer is invoiced once a month')
    expect(made.freight).toEqual([])
    S.part = made.invoice
    expect(S.part).toMatchObject({ docType: 'TD24', status: 'DRAFT', salesOrderId: moneyA.shipping.quality.serialSalesOrderId, netTotal: 18910, grossTotal: 23070, deadline: { docType: 'TD24', dueBy: fifteenthOfNextMonth(TODAY()) } })
    expect(S.part.lines.map((entry: Json) => [entry.kind, entry.chargeKind, entry.quantity, entry.netAmount, entry.ddtId])).toEqual([
      ['GOODS', null, '1.0000', 42000, S.ddtA.id],
      ['CHARGE', 'FREIGHT', '1.0000', 1500, S.ddtA.id],
      ['DEPOSIT_DEDUCTION', null, '1.0000', -24590, null],
    ])
    expect(S.part.lines[1]).toMatchObject({ description: `Spese di trasporto DDT n. ${S.ddtA.number} del ${TODAY().split('-').reverse().join('/')}`, vatRatePct: '22.00', salesOrderLineId: null, size: null })
    expect(S.part.paymentTerms).toMatchObject({ condition: 'TP02', installments: [{ method: 'MP05', amount: 23070, dueDate: dueDateOf(TODAY(), { days: 30, endOfMonth: true }) }], source: { kind: 'TERMS', termsId: ids.terms, code: 'DAILY30FM' } })
    // The rest stays shipped, not invoiced (1 jacket in no draft); its freight is on the draft.
    const row = (await as('GET', `/invoicing/shipped-not-invoiced?partyId=${A.brand}`)).customers.flatMap((entry: Json) => entry.ddts).find((entry: Json) => entry.ddtId === S.ddtA.id)
    expect(row.lines[0]).toMatchObject({ shipped: '2', invoiced: '0', inDraft: '1', notInvoiced: '2' })
    expect(row.freight).toMatchObject({ billed: true })
  })

  it('charge lines are typed on the draft: their kind said, their VAT the goods; a charge bills no order line', async () => {
    const lines = S.part.lines.filter((entry: Json) => entry.kind !== 'DEPOSIT_DEDUCTION').map((entry: Json) => ({
      kind: entry.kind,
      chargeKind: entry.chargeKind,
      description: entry.description,
      quantity: entry.quantity,
      uom: entry.uom,
      unitPrice: entry.unitPrice,
      salesOrderLineId: entry.salesOrderLineId,
      size: entry.size,
      ddtId: entry.ddtId,
    }))
    const noKind = await refused('PUT', `/invoicing/invoices/${S.part.id}/lines`, { lines: [...lines, { kind: 'CHARGE', description: 'Imballo', quantity: '1', unitPrice: '8' }] }, 400)
    expect(noKind.issues).toMatchObject([{ path: 'body/lines/2/chargeKind', message: 'Say what the charge bills: FREIGHT, PACKAGING, SAMPLES, FEE or OTHER.' }])
    const withSize = await refused('PUT', `/invoicing/invoices/${S.part.id}/lines`, { lines: [...lines, { kind: 'CHARGE', chargeKind: 'FEE', description: 'Urgenza', quantity: '1', unitPrice: '8', salesOrderLineId: moneyA.shipping.quality.serialSalesOrderLineId, size: '52' }] }, 400)
    expect(withSize.issues[0].path).toBe('body/lines/2/salesOrderLineId')
    const goodsKind = await refused('PUT', `/invoicing/invoices/${S.part.id}/lines`, { lines: [...lines, { kind: 'GOODS', chargeKind: 'FEE', description: 'Urgenza', quantity: '1', unitPrice: '8' }] }, 400)
    expect(goodsKind.issues[0].message).toBe('Only a charge line (kind CHARGE) says what charge it is.')
    const replaced = await as('PUT', `/invoicing/invoices/${S.part.id}/lines`, { lines: [...lines, { kind: 'CHARGE', chargeKind: 'PACKAGING', description: 'Imballo speciale', quantity: '1', unitPrice: '8', ddtId: S.ddtA.id }] })
    expect(replaced.invoice.lines.map((entry: Json) => [entry.kind, entry.chargeKind, entry.netAmount, entry.vatRatePct])).toEqual([
      ['GOODS', null, 42000, '22.00'],
      ['CHARGE', 'FREIGHT', 1500, '22.00'],
      ['CHARGE', 'PACKAGING', 800, '22.00'],
      ['DEPOSIT_DEDUCTION', null, -24590, '22.00'],
    ])
    expect(replaced.invoice).toMatchObject({ netTotal: 19710, grossTotal: 24046, paymentTerms: { installments: [{ amount: 24046 }] } })
    S.part = replaced.invoice
  })

  it("at issue the freight is the shipment's: a changed figure is refused in words, then the TD24 is issued", async () => {
    await setFreight(S.shipmentA, 1800)
    const checks = await as('GET', `/invoicing/invoices/${S.part.id}/checks`)
    expect(checks.ready).toBe(false)
    expect(checks.problems).toEqual([expect.objectContaining({ code: 'CHARGE_FREIGHT_CHANGED', path: 'lines/1/unitPrice', message: expect.stringContaining('is now 18.00 EUR; line 2 bills 15.00 EUR') })])
    const before = await invoiceSeriesNext()
    expect((await issue(S.part.id, 409)).error.issues).toEqual([expect.objectContaining({ path: 'lines/1/unitPrice' })])
    expect(await invoiceSeriesNext()).toBe(before)
    await setFreight(S.shipmentA, 1500)
    const issued = await issue(S.part.id)
    expect(issued).toMatchObject({ filesPending: false, invoice: { status: 'ISSUED', docType: 'TD24', grossTotal: 24046, deadline: null } })
    expect(issued.invoice.paymentTerms).toMatchObject({ installments: [{ dueDate: dueDateOf(issued.invoice.issueDate, { days: 30, endOfMonth: true }) }] })
    const xml = await downloaded(issued.invoice.xmlFileId)
    expect(await xsdErrors(xml)).toEqual([])
    expect(xml).toContain('<Descrizione>Imballo speciale</Descrizione>')
    expect(xml).toContain(`<NumeroDDT>${S.ddtA.number}</NumeroDDT>`)
    expect(xml).toContain('<ImportoTotaleDocumento>240.46</ImportoTotaleDocumento>')
    expect(xml).toContain('<IBAN>')
    S.part = issued.invoice
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'invoices.fromDdts' AND "recordId" = $1`, [S.part.id])
    expect(audit[0]!.after).toMatchObject({ part: true, preset: 'TD24', freight: [S.ddtA.id] })
  })
})

describe('one invoice for many shipments (FIN-059): the month of the customer in one TD24', () => {
  // ---- B-W2b-GB02 (G147; B-W2a-54's gap): a GROSS invoice's freight is the shipment's too, with the line's VAT.
  it("a GROSS invoice's freight line is checked against the shipment's freight with its VAT", async () => {
    const typed = async (unitPrice: string) =>
      (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', priceBasis: 'GROSS', lines: [{ kind: 'CHARGE', chargeKind: 'FREIGHT', description: 'Trasporto', quantity: '1', unitPrice, ddtId: S.ddtB.id }] }, 201)).invoice
    // DDT B's freight is 9.00 EUR without VAT: a line of 9.00 EUR with VAT bills less than it.
    const short = await typed('9')
    expect(short).toMatchObject({ priceBasis: 'GROSS' })
    const refusedChecks = await as('GET', `/invoicing/invoices/${short.id}/checks`)
    expect(refusedChecks.problems).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'CHARGE_FREIGHT_CHANGED', path: 'lines/0/unitPrice', message: expect.stringContaining('is now 9.00 EUR without VAT (10.98 EUR with 22% VAT); line 1 bills 9.00 EUR with VAT') })]),
    )
    await as('DELETE', `/invoicing/invoices/${short.id}`, {})
    // 10.98 EUR with 22 % VAT is the shipment's freight: no freight problem.
    const right = await typed('10.98')
    expect((await as('GET', `/invoicing/invoices/${right.id}/checks`)).problems.filter((problem: Json) => String(problem.code).startsWith('CHARGE_FREIGHT'))).toEqual([])
    await as('DELETE', `/invoicing/invoices/${right.id}`, {})
  })
  // ---- end B-W2b-GB02

  it('the deferred draft takes every DDT of the month still to invoice: the jacket left, BLK 52, the freight not billed yet', async () => {
    const answer = await as('POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() }, 201)
    expect(answer.choice).toMatchObject({ docType: 'TD24' })
    expect(answer.freight).toEqual([{ ddtId: S.ddtA.id, number: S.ddtA.number, reason: `The freight of DDT ${S.ddtA.number} is on invoice ${S.part.number} already.` }])
    S.month = answer.invoice
    expect(S.month).toMatchObject({ docType: 'TD24', salesOrderId: null, netTotal: 82900, grossTotal: 101138 })
    expect(S.month.lines.map((entry: Json) => [entry.kind, entry.chargeKind, entry.ddtId, entry.netAmount])).toEqual([
      ['GOODS', null, S.ddtA.id, 42000],
      ['GOODS', null, S.ddtB.id, 40000],
      ['CHARGE', 'FREIGHT', S.ddtB.id, 900],
    ])
    expect(S.month.paymentTerms).toMatchObject({ source: { kind: 'TERMS', termsId: ids.terms } })
    const due = await as('GET', `/invoicing/deferred?partyId=${A.brand}`)
    expect(due.groups.find((entry: Json) => entry.month === MONTH() && entry.partyId === A.brand)).toMatchObject({ drafts: [S.month.id], freightAmount: 0 })
    expect((await refused('POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() }, 409)).message).toContain('in a draft invoice already')
    expect((await refused('POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: '2001-01' }, 409)).message).toBe('No DDT of 2001-01 of this customer waits for an invoice (shipped, not cancelled).')
  })

  it('too late: said by its own name; one press makes an ordinary invoice of today of it, one for each delivery, and what a customs paper names stays that draft', async () => {
    const [first, second] = [S.ddtA, S.ddtB].sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }))
    const days = await admin<{ id: string; day: string }>(`SELECT id, "documentDate"::text AS day FROM "Ddt" WHERE id = ANY($1::uuid[])`, [[S.ddtA.id, S.ddtB.id]])
    const move = async (dayOf: (id: string) => string) => {
      await admin('ALTER TABLE "Ddt" DISABLE TRIGGER USER')
      for (const { id } of days) await admin('UPDATE "Ddt" SET "documentDate" = $2::date WHERE id = $1', [id, dayOf(id)])
      await admin('ALTER TABLE "Ddt" ENABLE TRIGGER USER')
    }
    const normal = (id: string, status = 200) => as('POST', `/invoicing/invoices/${id}/normal-now`, {}, status)
    const checks = async (id: string) => (await as('GET', `/invoicing/invoices/${id}/checks`)).problems.map((problem: Json) => problem.code)
    // In time it stays a collective invoice.
    expect((await normal(S.month.id, 409)).error.message).toContain('still in time')
    await move(() => new Date(Date.parse(`${TODAY()}T00:00:00Z`) - 75 * 86_400_000).toISOString().slice(0, 10))
    expect(await checks(S.month.id)).toContain('COLLECTIVE_LATE')
    expect(await checks(S.month.id)).not.toContain('FATTURAPA')

    // The customs paper of the second delivery names the draft: it cannot be deleted, and says why by name.
    const paper = newId()
    const [shipment] = await admin<{ id: string; siteId: string }>('SELECT s.id, s."siteId" FROM "Shipment" s JOIN "Ddt" d ON d."shipmentId" = s.id WHERE d.id = $1', [second!.id])
    await admin(`INSERT INTO "CustomsDeclaration" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "invoiceId") VALUES ($1, $2, $3, $4, $5, $6, $7)`, [paper, A.tenant, A.companyA, shipment!.siteId, A.brand, shipment!.id, S.month.id])
    expect((await refused('DELETE', `/invoicing/invoices/${S.month.id}`, {}, 409)).issues).toEqual([expect.objectContaining({ path: 'draft/CUSTOMS' })])

    const answer = await normal(S.month.id)
    expect(answer.invoice).toMatchObject({ id: S.month.id, docType: 'TD01', status: 'DRAFT', causale: null })
    expect(answer.invoice.salesOrderId).toBeTruthy()
    expect([...new Set(answer.invoice.lines.map((line: Json) => line.ddtId).filter(Boolean))]).toEqual([second!.id])
    expect(answer.others).toHaveLength(1)
    const other = (await as('GET', `/invoicing/invoices/${answer.others[0]}`)).invoice
    expect(other).toMatchObject({ docType: 'TD01', status: 'DRAFT' })
    expect([...new Set(other.lines.map((line: Json) => line.ddtId).filter(Boolean))]).toEqual([first!.id])
    // Not a cent more or less than before, on the two together.
    expect(answer.invoice.netTotal + other.netTotal).toBe(S.month.netTotal)
    for (const id of [answer.invoice.id, other.id]) expect(await checks(id)).toEqual([])
    // Pressed again: it is none any more.
    expect((await normal(S.month.id, 409)).error.message).toContain('no collective invoice')

    // Back to the month in time, for what follows.
    await admin('ALTER TABLE "CustomsDeclaration" DISABLE TRIGGER USER')
    await admin('DELETE FROM "CustomsDeclaration" WHERE id = $1', [paper])
    await admin('ALTER TABLE "CustomsDeclaration" ENABLE TRIGGER USER')
    for (const id of [answer.invoice.id, other.id]) await as('DELETE', `/invoicing/invoices/${id}`, {})
    await move((id) => days.find((row) => row.id === id)!.day)
    S.month = (await as('POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() }, 201)).invoice
    expect(S.month).toMatchObject({ docType: 'TD24', netTotal: 82900 })
  })

  it('too late, and a person had changed it: their price, their words and their charge go along, to the cent', async () => {
    const days = await admin<{ id: string; day: string }>(`SELECT id, "documentDate"::text AS day FROM "Ddt" WHERE id = ANY($1::uuid[])`, [[S.ddtA.id, S.ddtB.id]])
    const move = async (dayOf: (id: string) => string) => {
      await admin('ALTER TABLE "Ddt" DISABLE TRIGGER USER')
      for (const { id } of days) await admin('UPDATE "Ddt" SET "documentDate" = $2::date WHERE id = $1', [id, dayOf(id)])
      await admin('ALTER TABLE "Ddt" ENABLE TRIGGER USER')
    }
    // 10 % off the jacket of the first delivery, other words on its line, and a charge that names no delivery.
    const typed = S.month.lines
      .filter((line: Json) => line.kind !== 'DEPOSIT_DEDUCTION')
      .map((line: Json) => ({ kind: line.kind, description: line.ddtId === S.ddtA.id ? 'Racing jacket, second choice' : line.description, itemCode: line.itemCode, quantity: line.quantity, unitPrice: line.unitPrice, uom: line.uom, ...(line.ddtId === S.ddtA.id ? { discountPct: '10' } : {}), vatRatePct: line.vatRatePct, vatNature: line.vatNature, vatLegalRef: line.vatLegalRef, salesOrderLineId: line.salesOrderLineId, size: line.size, ddtId: line.ddtId, ...(line.chargeKind ? { chargeKind: line.chargeKind } : {}) }))
    const changed = (await as('PUT', `/invoicing/invoices/${S.month.id}/lines`, { lines: [...typed, { kind: 'SERVICE', description: 'Special boxes, agreed by phone', quantity: '1', unitPrice: '50.00' }] })).invoice
    expect(changed.netTotal).toBe(83700)
    await as('PATCH', `/invoicing/invoices/${S.month.id}`, { internalNote: 'Made up: they were told on the phone' })
    await move(() => new Date(Date.parse(`${TODAY()}T00:00:00Z`) - 75 * 86_400_000).toISOString().slice(0, 10))

    const answer = await as('POST', `/invoicing/invoices/${S.month.id}/normal-now`, {})
    const other = (await as('GET', `/invoicing/invoices/${answer.others[0]}`)).invoice
    expect(answer.invoice.netTotal + other.netTotal).toBe(83700)
    const parts = [answer.invoice, other]
    const jacket = parts.flatMap((part: Json) => part.lines).filter((line: Json) => line.ddtId === S.ddtA.id)
    expect(jacket).toEqual([expect.objectContaining({ description: 'Racing jacket, second choice', netAmount: 37800 })])
    // What names no delivery stays on this one, and the answer says so.
    expect(answer.stayed).toEqual(['Special boxes, agreed by phone'])
    expect(answer.invoice.lines.map((line: Json) => line.description)).toContain('Special boxes, agreed by phone')
    for (const part of parts) expect(part).toMatchObject({ docType: 'TD01', causale: null, internalNote: 'Made up: they were told on the phone', paymentTerms: { source: { kind: 'TERMS', termsId: ids.terms } } })
    expect([...new Set(other.lines.map((line: Json) => line.ddtId))]).toHaveLength(1)

    for (const part of parts) await as('DELETE', `/invoicing/invoices/${part.id}`, {})
    await move((id) => days.find((row) => row.id === id)!.day)
    S.month = (await as('POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() }, 201)).invoice
    expect(S.month).toMatchObject({ docType: 'TD24', netTotal: 82900 })
  })

  it('too late, for goods that left with a delivery note on paper: the draft becomes an ordinary one as it is', async () => {
    const typed = (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD24', lines: [{ kind: 'SERVICE', description: 'Goods of a paper note, made up', quantity: '2', unitPrice: '30' }] }, 201)).invoice
    const cite = (day: string) => admin(`UPDATE "Invoice" SET "documentRefs" = $2::jsonb WHERE id = $1`, [typed.id, JSON.stringify([{ kind: 'DDT', number: 'PAPER-7', date: day }])])
    expect((await as('POST', `/invoicing/invoices/${typed.id}/normal-now`, {}, 404)).error.message).toContain('names no delivery note')
    await cite(TODAY())
    expect((await as('POST', `/invoicing/invoices/${typed.id}/normal-now`, {}, 409)).error.message).toContain('still in time')
    await cite(new Date(Date.parse(`${TODAY()}T00:00:00Z`) - 75 * 86_400_000).toISOString().slice(0, 10))
    const answer = await as('POST', `/invoicing/invoices/${typed.id}/normal-now`, {})
    expect(answer).toMatchObject({ others: [], stayed: [], invoice: { id: typed.id, docType: 'TD01', netTotal: 6000 } })
    expect(answer.invoice.documentRefs).toEqual([expect.objectContaining({ kind: 'DDT', number: 'PAPER-7' })])
    await as('DELETE', `/invoicing/invoices/${typed.id}`, {})
  })

  it('issued: one XSD-valid TD24 citing both DDTs, each line on its DDT', async () => {
    const issued = await issue(S.month.id)
    const xml = await downloaded(issued.invoice.xmlFileId)
    expect(await xsdErrors(xml)).toEqual([])
    expect(xml).toContain(`<NumeroDDT>${S.ddtA.number}</NumeroDDT>`)
    expect(xml).toContain(`<NumeroDDT>${S.ddtB.number}</NumeroDDT>`)
    expect(xml).toContain('<ImportoTotaleDocumento>1011.38</ImportoTotaleDocumento>')
    S.month = issued.invoice
    // On its invoice now: nothing more is to come, and the order's total holds it.
    const [first] = await orderIds()
    expect(await transportOf(first!)).toBeNull()
    const queue = await as('GET', `/invoicing/shipped-not-invoiced?partyId=${A.brand}`)
    expect(queue.customers.flatMap((entry: Json) => entry.ddts).filter((entry: Json) => entry.ddtId === S.ddtA.id || entry.ddtId === S.ddtB.id)).toEqual([])
  })

  it("a shipment's freight is billed once: a typed invoice billing DDT B's freight again is refused at issue", async () => {
    const typed = (
      await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', lines: [{ kind: 'CHARGE', chargeKind: 'FREIGHT', description: 'Trasporto', quantity: '1', unitPrice: '9', ddtId: S.ddtB.id }] }, 201)
    ).invoice
    expect(typed.paymentTerms).toMatchObject({ source: { kind: 'TERMS' } })
    expect((await issue(typed.id, 409)).error.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'lines/0', message: `The freight of DDT ${S.ddtB.number} is invoiced already (${S.month.number}): a shipment's freight is billed once.` })]))
    await as('DELETE', `/invoicing/invoices/${typed.id}`, {})
  })
})

// ---- B-W2b-GB02 (G148; B-W1-51's gaps): goods that left WITHOUT a DDT are in the list and get their immediate invoice;
// a change made outside the money module announces the order's settlement.
describe('goods shipped without a DDT, and the settlement after a shipment or an order change', () => {
  const force = async (sql: string, values: unknown[] = []) => {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const noDdt = newId()
  const noDdtLine = newId()

  it('a shipment that left without a DDT is in shipped-not-invoiced with its 12 days, and gets its TD01 draft once', async () => {
    // A copy of SO-0002's BLK 52 shipment that left yesterday without a DDT (made-up; written past the shipping guards).
    const yesterday = addDays(TODAY(), -1)
    await force(
      `INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, status, "shipTo", "ddtRequired", "packedAt", "shippedAt")
       SELECT $1, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", 'SH-GB02', 'SHIPPED', "shipTo", false, $2::timestamptz, $2::timestamptz FROM "Shipment" WHERE id = $3`,
      [noDdt, `${yesterday}T10:00:00.000Z`, S.shipmentB],
    )
    await force(
      `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity)
       SELECT $1, "tenantId", "siteId", "partyId", $2, "workOrderId", "workOrderSizeId", "salesOrderLineId", size, 1 FROM "ShipmentLine" WHERE "shipmentId" = $3 LIMIT 1`,
      [noDdtLine, noDdt, S.shipmentB],
    )
    const queue = await as('GET', `/invoicing/shipped-not-invoiced?partyId=${A.brand}`)
    const shipment = queue.customers.flatMap((customer: Json) => customer.shipments).find((entry: Json) => entry.shipmentId === noDdt)
    expect(shipment).toMatchObject({ number: 'SH-GB02', shippedOn: yesterday, drafts: [], deadline: { docType: 'TD01', dueBy: addDays(yesterday, 12), daysLeft: 11, state: 'OPEN' } })
    expect(shipment.lines).toEqual([expect.objectContaining({ shipped: '1', invoiced: '0', inDraft: '0', notInvoiced: '1' })])
    expect(shipment.valueAmount).toBeGreaterThan(0)
    // A shipment with a DDT is refused in words.
    expect((await refused('POST', '/invoicing/invoices/from-shipment', { shipmentId: S.shipmentB }, 409)).message).toMatch(/travels with a DDT: invoice its DDT/)
    const draft = await as('POST', '/invoicing/invoices/from-shipment', { shipmentId: noDdt }, 201)
    expect(draft.invoice).toMatchObject({ docType: 'TD01', status: 'DRAFT', causale: 'Fattura immediata: merce spedita senza DDT (spedizione SH-GB02)' })
    const goods = draft.invoice.lines.filter((line: Json) => line.kind === 'GOODS')
    expect(goods).toEqual([expect.objectContaining({ ddtId: null, salesOrderLineId: shipment.lines[0].salesOrderLineId, size: shipment.lines[0].size, quantity: '1.0000' })])
    // Its goods are in a draft now: the list says so, and a second draft is refused in words.
    const again = (await as('GET', `/invoicing/shipped-not-invoiced?partyId=${A.brand}`)).customers.flatMap((customer: Json) => customer.shipments).find((entry: Json) => entry.shipmentId === noDdt)
    expect(again).toMatchObject({ drafts: [draft.invoice.id], lines: [expect.objectContaining({ inDraft: '1', notInvoiced: '1' })] })
    expect((await refused('POST', '/invoicing/invoices/from-shipment', { shipmentId: noDdt }, 409)).message).toBe('The goods of shipment SH-GB02 are in a draft invoice already: issue or delete it.')
    // Another company's reader does not find it.
    expect((await wall('companyB', 'POST', '/invoicing/invoices/from-shipment', { shipmentId: noDdt })).status).toBe(404)
    await as('DELETE', `/invoicing/invoices/${draft.invoice.id}`, {})
  })

  it("a change outside the money module announces the order's settlement once (order.unsettled), and a repeat nothing", async () => {
    const order = moneyA.shipping.quality.production.salesOrderId
    // Its history last said "settled" (as if an earlier allocation settled it); the shipment that left made it owe again.
    await admin(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, 'SYSTEM', $4, 'invoices.orderSettled', 'SalesOrder', $5, '{"settled":true}'::jsonb, 'gb02-test')`,
      [newId(), A.tenant, A.companyA, newId(), order],
    )
    const events = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'order.unsettled' AND subject = $2`, [A.tenant, order]))[0]!.n
    const before = await events()
    const caller = callerFor(h.database, systemContext(A.tenant, `gb02-${newId()}`))
    const handler = settleAfterChangesHandler()
    await handler.handle({ eventId: newId(), type: 'shipment.status_changed', version: 1, tenantId: A.tenant, payload: { shipmentId: noDdt, number: 'SH-GB02', to: 'SHIPPED' } } as never, { caller, attempt: 1 })
    expect(await events()).toBe(before + 1)
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action IN ('invoices.orderSettled', 'invoices.orderUnsettled') ORDER BY id DESC LIMIT 1`, [order])).toEqual([{ action: 'invoices.orderUnsettled' }])
    // The same event again, and an amendment with nothing new: nothing more is announced.
    await handler.handle({ eventId: newId(), type: 'shipment.status_changed', version: 1, tenantId: A.tenant, payload: { shipmentId: noDdt, number: 'SH-GB02', to: 'SHIPPED' } } as never, { caller, attempt: 1 })
    await handler.handle({ eventId: newId(), type: 'sales_order.amended', version: 1, tenantId: A.tenant, payload: { orderId: order } } as never, { caller, attempt: 1 })
    expect(await events()).toBe(before + 1)
    // A move that does not touch the money (PACKED) reads nothing.
    await handler.handle({ eventId: newId(), type: 'shipment.status_changed', version: 1, tenantId: A.tenant, payload: { shipmentId: noDdt, number: 'SH-GB02', to: 'PACKED' } } as never, { caller, attempt: 1 })
    expect(await events()).toBe(before + 1)
    // The made-up shipment goes again (the next tests count SO-0002's shipped goods).
    await force(`DELETE FROM "ShipmentLine" WHERE id = $1`, [noDdtLine])
    await force(`DELETE FROM "Shipment" WHERE id = $1`, [noDdt])
  })
})
// ---- end B-W2b-GB02

describe('the order settled with a line closed short (B-W2a-30)', () => {
  it('SO-0002 closes its BLK line short: its pieces never shipped are done', async () => {
    const order = moneyA.shipping.quality.production.salesOrderId
    const before = (await as('GET', `/invoicing/orders/${order}/settlement`)).settlement
    const blk = before.lines.filter((line: Json) => line.toShip > 0)[0]
    expect(blk).toBeDefined()
    const [line] = await admin<{ quantity: number }>(`SELECT quantity FROM "SalesOrderLine" WHERE id = $1`, [blk.salesOrderLineId])
    const shipped = before.lines.filter((entry: Json) => entry.salesOrderLineId === blk.salesOrderLineId).reduce((sum: number, entry: Json) => sum + entry.shipped, 0)
    await admin(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = $2, "closedShortAt" = now(), "closedShortById" = $3, "closeShortReason" = 'Customer takes what shipped' WHERE id = $1`, [blk.salesOrderLineId, line!.quantity - shipped, newId()])
    const after = (await as('GET', `/invoicing/orders/${order}/settlement`)).settlement
    const closed = after.lines.filter((entry: Json) => entry.salesOrderLineId === blk.salesOrderLineId)
    expect(closed.every((entry: Json) => entry.toShip === 0)).toBe(true)
    expect(closed.reduce((sum: number, entry: Json) => sum + entry.closedShort, 0)).toBe(line!.quantity - shipped)
  })
})

describe('the walls: office only, the price grain, tenants and companies', () => {
  it('floor and portal sessions are refused the new routes', async () => {
    for (const session of ['floor', 'partner']) {
      expect((await wall(session, 'GET', '/invoicing/deferred')).status).toBe(403)
      expect((await wall(session, 'POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() })).status).toBe(403)
      expect((await wall(session, 'POST', '/invoicing/invoices/from-milestone', { milestoneId: ids.depositStep })).status).toBe(403)
    }
  })

  it('without the price grain the deferred list keeps no amount; another company and tenant see none of it', async () => {
    const plain = (await wall('noPrice', 'GET', '/invoicing/deferred', undefined, 200)).body
    for (const group of plain.groups) {
      expect(group).not.toHaveProperty('valueAmount')
      expect(group).not.toHaveProperty('freightAmount')
    }
    const line = (await wall('noPrice', 'GET', `/invoicing/invoices/${S.part.id}`, undefined, 200)).body.invoice.lines[1]
    expect(line).toMatchObject({ kind: 'CHARGE', chargeKind: 'FREIGHT' })
    expect(line).not.toHaveProperty('unitPrice')
    expect((await wall('companyB', 'GET', '/invoicing/deferred', undefined, 200)).body.groups).toEqual([])
    expect((await wall('companyB', 'POST', '/invoicing/invoices/deferred', { companyId: A.companyA, partyId: A.brand, month: MONTH() })).status).toBe(404)
    // Tenant B has a DDT of its own (the shipping seed's 144, dated 2026-10-30, per shipment): past its 12 days and before
    // the 15th of the next month it is on B's own list (a TD24 is still in time). The wall: none of tenant A's is.
    const otherTenant = (await wall('otherTenant', 'GET', '/invoicing/deferred', undefined, 200)).body.groups as Json[]
    expect(otherTenant.filter((group) => group.companyId !== B.companyA || group.partyId !== B.brand)).toEqual([])
    expect((await wall('noPrice', 'POST', '/invoicing/invoices/from-ddts', { ddtIds: [S.ddtA.id], lines: [{ ddtId: S.ddtA.id, salesOrderLineId: newId(), size: '52', quantity: 1 }] })).status).toBe(409)
  })
})
