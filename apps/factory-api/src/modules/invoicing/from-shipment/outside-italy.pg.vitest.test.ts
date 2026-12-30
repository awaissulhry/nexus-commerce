import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { PRESS_WAIT_MS } from '@nexus/factory-domain/invoicing/presses/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../../packages/factory-db/seed/money'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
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
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'
import { serverClock } from '../../../core/time'
import { processFiles } from '../../../platform/files/service'
import { createSdiRuntime, useSdi, type SdiRuntime } from '../sdi/runtime'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'
import { issuedInvoiceOf } from '../invoice-files'
import { targetFacts } from '../../payments/online/store'
import { paidBeforeOf } from '../deposit-paid'
import { dressAsIssued } from '../paper-kept'
import { autoCarryHandler } from '../../payments/auto-carry'
import { textOf } from '../../../adapters/ses/fake'
import { FakePaymentProvider } from '../../../adapters/payment-fake/fake'
import { createPaymentsRuntime, usePayments } from '../../payments/online/runtime'
import { goPress } from '../presses/go'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())
// ---- B-W2b-F43: the clock is fixed at Friday 13 Nov 2026 09:00 UTC (10:00 at the plant), in the seeds' week, and runs on from
// there: the expectations read the seeds' fixed days and failed once those days passed (a fake clock on 2026-12-07 or 2027-01-15
// found it). The routes read the same clock (serverClock); the office sign-in keeps its own movable clock.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())
// ---- end B-W2b-F43

/**
 * The invoice of a company outside Italy, on the local stack: a throwaway PostgreSQL 17 with the seeds, its company moved to Pakistan before
 * its goods leave. Two jackets go to a customer in Italy with a delivery note and have no invoice.
 *
 *   - Today says so to who may issue it and sees prices, and to nobody else; the row is gone with the invoice
 *   - each missing thing names its field: the customer's tax number, the bank account, the rate of a sale at home
 *   - one press: the number of the company's own series, 0 tax with the words of the export, a PDF, no e-invoice file; nothing Italian in
 *     the answer or on the paper
 *   - it never goes to the Italian tax office; its credit note is no Italian document either
 *   - the database holds the same: no Italian code on a line, no Italian state after the issue
 */

let h: Harness
let walls: FastifyInstance
let finance: Browser
let secret: string
let moneyA: MoneySeed
let sdi: SdiRuntime
let ddt: Json

type Json = Record<string, any>
const ns = { a: 'outside-a' } as const
const A = { tenant: seedUuid(ns.a, 'tenant'), companyA: seedUuid(ns.a, 'company:A'), companyB: seedUuid(ns.a, 'company:B'), siteA1: seedUuid(ns.a, 'site:A1'), brand: seedUuid(ns.a, 'party:P1') }
const PLANT = JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' })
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
  proforma: () => office([grant(['shipping.view', 'shipping.proforma.issue', 'orders.view', 'files.read', 'money.price'])]),
  sales: () => office([grant(['quotes.view', 'quotes.manage', 'orders.view', 'orders.manage', 'parties.view', 'money.price'])]),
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

const press = async (id: string) => (await admin(`SELECT status::text AS status, outcome, problem, "recordId", "madeRecord" FROM "MoneyPress" WHERE id = $1`, [id]))[0]!
/** The worker, when the seconds are over (or `after` them, on its own clock). */
const go = (id: string, after = PRESS_WAIT_MS + 1000) => goPress({ files: processFiles(), sdi, clock: { now: () => new Date(serverClock.now().getTime() + after) } }, callerFor(h.database, systemContext(A.tenant, newId())), id, newId())
const code = async () => stepUp(h, finance, secret)
async function ask(items: Json[], over: Json = {}, browser = finance): Promise<Json[]> {
  return (await as('POST', '/invoicing/presses/invoices', { items, ...over }, 201, browser)).results
}
/** A draft typed by hand: what the presses on a draft are tried on. */
const draft = async (): Promise<Json> =>
  (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: `${YEAR}-12-31` }, lines: [{ description: 'Made-up repair', quantity: '1', unitPrice: '100', vatRatePct: '22' }] }, 201)).invoice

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
  h = await startHarness('invoice_outside')
  await seedCore({ db: h.database, namespace: ns.a })
  await seedEmail({ db: h.database, namespace: ns.a })
  // The money seed runs the shipping seed (and those it builds on): orders, released garments, SH-0002, invoices.
  moneyA = await seedMoney({ db: h.database, namespace: ns.a })
  for (const [tenantId, companies] of [[A.tenant, [A.companyA, A.companyB]]] as const) {
    for (const companyId of companies) {
      // A made-up company in Pakistan: a name, a place, a tax number; nothing of Italy. This year's series with no last date.
      await admin(`UPDATE "Company" SET "legalName" = 'Seed Proof Leathers', "vatNumber" = NULL, "fiscalCode" = '1234567-8', "regimeFiscale" = NULL, "reaOffice" = NULL, "reaNumber" = NULL, "shareCapital" = NULL, pec = NULL, country = 'PK', "documentFooter" = NULL, "bankAccountHolder" = NULL, iban = NULL, bic = NULL, "bankName" = NULL, address = $2::jsonb WHERE id = $1`, [
        companyId,
        JSON.stringify({ line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' }),
      ])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
      await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'INVOICE', 'MAIN', $4, 'YEARLY', 'INV-{YYYY}-{N:4}', true) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId, YEAR])
    }
    await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind IN ('DDT', 'INVOICE')`, [tenantId])
    if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [tenantId])).length === 0) {
      await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenantId])
    }
    await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenantId])
  }
  // The plant whose goods leave stands where the company does.
  await admin(`UPDATE "Site" SET address = $2::jsonb WHERE "tenantId" = $1`, [A.tenant, PLANT])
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
}, 300_000)

afterAll(async () => {
  useSdi(undefined)
  usePayments(undefined)
  await walls?.close()
  await h?.close()
}, 60_000)

/** What the app keeps for itself: codes of its own that no page and no paper shows. */
const OWN_CODES = /"(?:docType|allowed|suggested|kind|code)":\s*(?:\[[^\]]*\]|"[^"]*")/g
const ITALIAN = /taglia|\bPZ\b|\bDDT\b|\bSd?I\b|\bSDI\b|\bIVA\b|\bTD\d\d\b|\bDPR\b|\bN[1-7]\.\d|[Rr]egime|RF\d\d|[Cc]odice|Partita|[Ff]attura|cortesia/
const plain = (answer: unknown): string => JSON.stringify(answer).replace(OWN_CODES, '')
/** A row changed behind the guards: what a person could have left behind. */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin(`SET session_replication_role = 'replica'`)
  try {
    await admin(sql, values)
  } finally {
    await admin(`SET session_replication_role = 'origin'`)
  }
}
const refusedBy = async (sql: string, values: unknown[]): Promise<string> => admin(sql, values).then(() => 'taken', (error: Error) => error.message)
const look = () => as('POST', '/invoicing/presses/check', { ddtIds: [ddt.id] })
const paths = (problems: Json[]) => problems.map((problem) => problem.path)
const today = async (session?: string): Promise<Json[]> => (session ? (await wall(session, 'GET', '/invoicing/to-invoice', undefined, 200)).body.rows : (await as('GET', '/invoicing/to-invoice')).rows)

async function textOfPdf(fileId: string): Promise<string> {
  const [file] = await admin(`SELECT "storeAccountId", "storageKey", "sizeBytes" FROM "StoredFile" WHERE id = $1`, [fileId])
  return pdfFlatText((await h.files.storage.read(callerFor(h.database, systemContext(A.tenant, newId())), file!.storeAccountId, file!.storageKey, Number(file!.sizeBytes)))!)
}

/** A deposit asked for the order of the two jackets. */
async function depositOf(amount: number, fiscal: 'NONE' | 'TD02' = 'NONE'): Promise<string> {
  const [order] = await admin(`SELECT l."orderId" AS id FROM "ShipmentLine" s JOIN "Ddt" d ON d."shipmentId" = s."shipmentId" JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE d.id = $1 LIMIT 1`, [ddt.id])
  const id = newId()
  await force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status) VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 20, 'EUR', $6, now(), $7::"DepositFiscalDocument", 'COMPANY_OUTSIDE_ITALY', 'OPEN')`, [id, A.tenant, A.companyA, A.brand, order!.id, amount, fiscal])
  return id
}

/** The next number of the company's own series, as the look before the press says it. */
let next = ''

describe('one wrong country never takes the Italian VAT off', () => {
  const HERE = { line1: 'Via Finta 1', postalCode: '00000', city: 'Seedville', province: 'MI', country: 'IT' }
  const THERE = { line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' }
  const italian = { vatNumber: 'IT12345670017', fiscalCode: '12345670017', regimeFiscale: 'RF01' }
  let owner: Browser
  let ownerSecret: string
  const row = async () => (await admin(`SELECT version, country, address, "vatNumber", "fiscalCode", "regimeFiscale" FROM "Company" WHERE id = $1`, [A.companyB]))[0]!
  const set = (address: object, numbers: Partial<typeof italian>) =>
    admin(`UPDATE "Company" SET country = 'IT', address = $2::jsonb, "vatNumber" = $3, "fiscalCode" = $4, "regimeFiscale" = $5 WHERE id = $1`, [A.companyB, JSON.stringify(address), numbers.vatNumber ?? null, numbers.fiscalCode ?? '1234567-8', numbers.regimeFiscale ?? null])
  const move = async (address: object, more: Json = {}) => {
    const answer = await owner.send('PATCH', `/org/companies/${A.companyB}`, { version: (await row()).version, address, ...more })
    return { status: answer.status, issues: ((answer.body as Json).error?.issues ?? []).map((issue: Json) => issue.path) as string[] }
  }

  beforeAll(async () => {
    const user = await addUser(h, { id: A.tenant, slug: ns.a, companies: [{ id: A.companyB, code: 'SCB' }] }, { email: 'olga.owner@invs-a.example.com', role: 'owner' })
    owner = new Browser(h.app)
    expect((await owner.signIn(ns.a, user.email, user.password)).status).toBe(200)
    ownerSecret = await enrolTotp(h, owner)
    h.clock.advance(6 * 60_000) // the two-factor set-up's own fresh code is over
  })

  it('is refused while anything Italian stands on the company, and asked with a fresh code when nothing does', async () => {
    await set(HERE, italian)
    await force(`UPDATE "Invoice" SET "companyId" = $2 WHERE "companyId" = $1 AND status <> 'DRAFT'`, [A.companyB, A.companyA])
    await force(`UPDATE "IntegrationAccount" SET status = 'DISABLED' WHERE provider = 'SDI' AND "companyId" = $1`, [A.companyB])
    expect(await move(THERE, { countryConfirmed: true })).toEqual({ status: 409, issues: ['country/REGIME', 'country/VAT_NUMBER'] })
    expect(await move(THERE, { regimeFiscale: null, vatNumber: null, fiscalCode: '1234567-8' })).toEqual({ status: 409, issues: ['country/CONFIRM'] })
    await set(HERE, {})
    expect(await move(THERE)).toEqual({ status: 409, issues: ['country/CONFIRM'] })
    expect(await move(THERE, { countryConfirmed: true })).toEqual({ status: 403, issues: ['stepUp'] })
    expect((await row()).address.country).toBe('IT')
    await stepUp(h, owner, ownerSecret)
    expect((await move(THERE, { countryConfirmed: true })).status).toBe(200)
    // Without crossing the border nothing is asked.
    h.clock.advance(6 * 60_000)
    expect((await move({ ...THERE, city: 'Lahore' })).status).toBe(200)
  })

  it('waits for an invoice that is being issued, and then counts it', async () => {
    await set(HERE, {})
    await stepUp(h, owner, ownerSecret)
    const { version } = await row()
    await admin('BEGIN')
    let answered = false
    try {
      await admin(`SELECT id FROM "Company" WHERE id = $1 FOR SHARE`, [A.companyB]) // as the issue holds it
      const changing = owner.send('PATCH', `/org/companies/${A.companyB}`, { version, address: THERE, countryConfirmed: true }).then((answer) => ((answered = true), answer))
      await new Promise((resolve) => setTimeout(resolve, 700))
      expect(answered).toBe(false)
      await admin('COMMIT')
      expect((await changing).status).toBe(200)
    } finally {
      if (!answered) await admin('ROLLBACK')
    }
  })

  it('is refused for good once the company has issued an invoice', async () => {
    const [one] = await admin(`SELECT id FROM "Invoice" WHERE "tenantId" = $1 AND status <> 'DRAFT' LIMIT 1`, [A.tenant])
    await force(`UPDATE "Invoice" SET "companyId" = $2 WHERE id = $1`, [one!.id, A.companyB])
    expect(await move(HERE, { countryConfirmed: true })).toEqual({ status: 409, issues: ['country/INVOICES'] })
    await force(`UPDATE "Invoice" SET "companyId" = $2 WHERE id = $1`, [one!.id, A.companyA])
  })

  it('stops the invoice too, whoever wrote the country', async () => {
    await admin(`UPDATE "Company" SET "regimeFiscale" = 'RF01', "vatNumber" = 'IT12345670017' WHERE id = $1`, [A.companyA])
    expect(paths((await look()).problems)).toEqual(expect.arrayContaining(['company/country/REGIME', 'company/country/VAT_NUMBER']))
    await admin(`UPDATE "Company" SET "regimeFiscale" = NULL, "vatNumber" = NULL WHERE id = $1`, [A.companyA])
  })
})

describe('the quote and the order count no Italian VAT', () => {
  const QUOTE = '/sales/quotes'
  /** Two pieces at 100.00 each, as a quote of today and as a new order. */
  async function priced(): Promise<{ quote: Json; order: Json }> {
    const [sku] = await admin(`SELECT k."styleId", k."colourwayId", k.size FROM "Variant" k JOIN "Style" s ON s.id = k."styleId" WHERE k."tenantId" = $1 AND k.status = 'ACTIVE' AND s.status = 'ACTIVE' ORDER BY k.id LIMIT 1`, [A.tenant])
    const goods = { styleId: sku!.styleId, colourwayId: sku!.colourwayId, sizes: [{ size: sku!.size, quantity: 2 }], unitPrice: '100' }
    const { quote } = (await wall('sales', 'POST', QUOTE, { companyId: A.companyA, partyId: A.brand }, 201)).body
    const added = (await wall('sales', 'POST', `${QUOTE}/${quote.id}/lines`, { version: quote.version, ...goods }, 201)).body
    const order = (await wall('sales', 'POST', '/sales/orders/manual/preview', { companyId: A.companyA, partyId: A.brand, lines: [goods] }, 200)).body
    return { quote: { ...added.quote.current, issues: added.quote.current.issues ?? added.quote.issues }, order: order.order }
  }

  it('to another country the tax comes with the invoice: the sum is the sum without tax, on both', async () => {
    const { quote, order } = await priced()
    expect(quote).toMatchObject({ taxMode: null, netAmount: 20_000, vatAmount: 0, grossAmount: 20_000 })
    expect(quote.issues.map((issue: Json) => issue.code)).not.toContain('VIES_NOT_PROVEN')
    expect(quote.issues.map((issue: Json) => issue.code)).not.toContain('VAT_UNDECIDED')
    expect(order).toMatchObject({ taxMode: null, netAmount: 20_000, vatAmount: 0, grossAmount: 20_000 })
  })

  it('inside its own country they count the rate the company typed, and none before it is typed', async () => {
    const [was] = await admin(`SELECT country FROM "Party" WHERE id = $1`, [A.brand])
    await force(`UPDATE "Party" SET country = 'PK' WHERE id = $1`, [A.brand])
    expect((await priced()).order).toMatchObject({ taxMode: null, vatAmount: 0, grossAmount: 20_000 })
    await admin(`UPDATE "Company" SET "homeTaxRatePct" = 18 WHERE id = $1`, [A.companyA])
    const { quote, order } = await priced()
    expect(quote).toMatchObject({ netAmount: 20_000, vatAmount: 3_600, grossAmount: 23_600 })
    expect(order).toMatchObject({ netAmount: 20_000, vatAmount: 3_600, grossAmount: 23_600 })
    await admin(`UPDATE "Company" SET "homeTaxRatePct" = NULL WHERE id = $1`, [A.companyA])
    await force(`UPDATE "Party" SET country = $2 WHERE id = $1`, [A.brand, was!.country])
  })
})

describe('where the goods start', () => {
  it('a company in Italy whose goods left from abroad goes on with a written reason: a warning, no stop', async () => {
    const [was] = await admin(`SELECT address, country, "fiscalCode" FROM "Company" WHERE id = $1`, [A.companyA])
    await admin(`UPDATE "Company" SET country = 'IT', address = '{"line1":"Via Finta 1","postalCode":"00000","city":"Seedville","province":"MI","country":"IT"}'::jsonb, "vatNumber" = 'IT12345670017', "fiscalCode" = '12345670017', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
    try {
      const seen = await look()
      expect(seen).toMatchObject({ ready: true, vatTotal: 18_480, problems: [{ code: 'GOODS_START', path: 'shipment/site', message: expect.stringContaining('the goods leave from Pakistan, the company stands in Italy') }] })
      await code()
      expect(paths((await ask([{ ddtIds: [ddt.id] }]))[0]!.problems)).toEqual(['override/GOODS_START'])
    } finally {
      await admin(`UPDATE "Company" SET country = $2, address = $3, "vatNumber" = NULL, "fiscalCode" = $4, "regimeFiscale" = NULL, "reaOffice" = NULL, "reaNumber" = NULL WHERE id = $1`, [A.companyA, was!.country, was!.address, was!.fiscalCode])
    }
  })

  it('a site without a country is asked for it, and an invoice typed by hand asks too', async () => {
    await admin(`UPDATE "Site" SET address = NULL WHERE "tenantId" = $1`, [A.tenant])
    const refused = await finance.send('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] })
    expect([refused.status, (refused.body as Json).error.issues]).toEqual([409, [{ path: 'shipment/site/country', message: expect.stringContaining('no country yet'), words: { en: expect.stringContaining('no country yet'), it: expect.stringContaining('non ha ancora un paese') } }]])
    await admin(`UPDATE "Site" SET address = '{"country":"IT"}'::jsonb WHERE "tenantId" = $1`, [A.tenant])
    const typed = await draft()
    const checked = await as('POST', '/invoicing/presses/check', { invoiceId: typed.id, version: typed.version })
    expect(checked.problems.map((problem: Json) => problem.code)).toContain('GOODS_START')
    await as('DELETE', `/invoicing/invoices/${typed.id}`, undefined, 200).catch(() => undefined)
    await admin(`UPDATE "Site" SET address = $2::jsonb WHERE "tenantId" = $1`, [A.tenant, PLANT])
  })
})

describe('before the invoice', () => {
  it('Today says the order and its sum to who may issue it and sees prices, and to nobody else', async () => {
    const row = (await today()).find((entry) => entry.pick === `ddt|${ddt.id}`)
    expect(row).toMatchObject({ number: expect.stringMatching(/\S/), companyId: A.companyA, party: { id: A.brand }, amount: 84_000, currency: 'EUR', pick: `ddt|${ddt.id}`, draftId: null })
    expect(await today('noPrice')).toEqual([])
    expect(await today('companyB')).toEqual([])
    expect((await wall('floor', 'GET', '/invoicing/to-invoice')).status).not.toBe(200)
    expect((await wall('partner', 'GET', '/invoicing/to-invoice')).status).not.toBe(200)
  })

  it('has no Italian last day', async () => {
    const mine = (await as('GET', `/invoicing/work?companyId=${A.companyA}`)).goods.rows.find((row: Json) => row.ddtId === ddt.id)
    expect(mine).toMatchObject({ until: null, daysLeft: null })
  })

  it('names what is missing by its field: the bank account, then the tax number of the customer', async () => {
    const seen = await look()
    expect(seen.problems).toEqual([expect.objectContaining({ code: 'BANK_MISSING', path: 'company/bank' })])
    expect(seen).toMatchObject({ netTotal: 84_000, vatTotal: 0, grossTotal: 84_000, taxOffice: null, dueDate: null, numberPreview: expect.stringMatching(/\d/) })
    next = seen.numberPreview
    await code()
    const [refused] = await ask([{ ddtIds: [ddt.id] }])
    expect(refused).toMatchObject({ press: null, problems: [expect.objectContaining({ path: 'override/BANK_MISSING' })] })

    const kept = await admin(`SELECT id, "vatNumber" FROM "PartyTaxIdentity" WHERE "partyId" = $1`, [A.brand])
    expect(kept.length).toBeGreaterThan(0)
    await force(`UPDATE "PartyTaxIdentity" SET "vatNumber" = NULL, "fiscalCode" = NULL WHERE "partyId" = $1`, [A.brand])
    expect((await look()).problems).toContainEqual(expect.objectContaining({ code: 'NO_TAX_NUMBER', path: 'party/taxIdentity/vatNumber' }))
    const [again] = await ask([{ ddtIds: [ddt.id] }])
    expect(paths(again!.problems)).toContain('override/NO_TAX_NUMBER')
    // The window asks it in the reader's language: the answer has both.
    expect(again!.problems.find((problem: Json) => problem.code === 'NO_TAX_NUMBER').said).toEqual({ en: expect.stringContaining('tax number is missing'), it: expect.stringContaining('Manca il numero fiscale') })
    // A small shop has none: said once, on an invoice that went to it without one.
    const went = await draft()
    await force(`UPDATE "Invoice" SET status = 'ISSUED', number = 'INV-SEED-0', "issueDate" = now(), "issuedAt" = now(), "partyId" = "buyerPartyId", "billTo" = '{"kind":"PLAIN","name":"Seed","taxNumber":null}' WHERE id = $1`, [went.id])
    expect(paths((await look()).problems)).not.toContain('party/taxIdentity/vatNumber')
    await force(`DELETE FROM "InvoiceLine" WHERE "invoiceId" = $1`, [went.id])
    await force(`DELETE FROM "Invoice" WHERE id = $1`, [went.id])
    for (const row of kept) await force(`UPDATE "PartyTaxIdentity" SET "vatNumber" = $2 WHERE id = $1`, [row.id, row.vatNumber])
  })

  it('goods handed over at home ask for the rate of the company, in the answer too, and take it once it is typed', async () => {
    const [ship] = await admin(`SELECT s.id, s."shipTo" FROM "Shipment" s JOIN "Ddt" d ON d."shipmentId" = s.id WHERE d.id = $1`, [ddt.id])
    await force(`UPDATE "Shipment" SET "shipTo" = jsonb_set("shipTo", '{country}', '"PK"') WHERE id = $1`, [ship!.id])
    const refused = await finance.send('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] })
    expect(refused.status).toBe(409)
    const error = (refused.body as Json).error
    expect(error.issues).toMatchObject([{ path: 'company/homeTaxRatePct', message: expect.stringContaining('Pakistan') }])
    expect(error.message).toContain('Pakistan')

    await admin(`UPDATE "Company" SET "homeTaxRatePct" = 18 WHERE id = $1`, [A.companyA])
    const home = await look()
    expect(home).toMatchObject({ netTotal: 84_000, vatTotal: 15_120, grossTotal: 99_120 })
    expect(home.paper.document.totals.vat).toEqual([expect.objectContaining({ rate: '18.00', nature: null, reason: 'Sales tax' })])
    // A draft made at 18 % does not go out once the company typed another rate.
    const { invoice: old } = await as('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] }, 201)
    await admin(`UPDATE "Company" SET "homeTaxRatePct" = 16 WHERE id = $1`, [A.companyA])
    const late = await as('POST', '/invoicing/presses/check', { invoiceId: old.id, version: old.version })
    expect(late).toMatchObject({ ready: false })
    expect(late.problems).toContainEqual(expect.objectContaining({ path: 'company/homeTaxRatePct/CHANGED', message: expect.stringContaining('16.00 %') }))
    await as('DELETE', `/invoicing/invoices/${old.id}?version=${old.version}`, undefined, 200)
    await force(`UPDATE "Shipment" SET "shipTo" = $2 WHERE id = $1`, [ship!.id, ship!.shipTo])
    await admin(`UPDATE "Company" SET "homeTaxRatePct" = NULL WHERE id = $1`, [A.companyA])
    expect(await refusedBy(`UPDATE "Company" SET "homeTaxRatePct" = 101 WHERE id = $1`, [A.companyA])).toContain('from 0 to 100 percent')
  })

  it('goods that start in another country than the company stop for the adviser', async () => {
    await admin(`UPDATE "Site" SET address = jsonb_set(address, '{country}', '"IT"') WHERE "tenantId" = $1`, [A.tenant])
    const refused = await finance.send('POST', '/invoicing/invoices/from-ddts', { ddtIds: [ddt.id] })
    expect([refused.status, (refused.body as Json).error.issues]).toEqual([409, [{ path: 'shipment/site', message: expect.stringContaining('the goods leave from Italy, the company stands in Pakistan'), words: { en: expect.any(String), it: expect.stringContaining('(Italia) non è quello dell\'azienda (Pakistan)') } }]])
    await admin(`UPDATE "Site" SET address = $2::jsonb WHERE "tenantId" = $1`, [A.tenant, PLANT])
  })

  it('takes an account by its number where a bank has no IBAN', async () => {
    const number = [A.companyA, 'Seed Proof Leathers', '0011-223344', 'Seed Bank']
    await admin(`UPDATE "Company" SET "bankAccountHolder" = $2, "bankAccountNumber" = $3, "bankName" = $4 WHERE id = $1`, number)
    const seen = await look()
    expect(seen.problems).toEqual([])
    expect(seen.paper.document.payment.bank).toMatchObject({ iban: null, accountNumber: '0011-223344', bankName: 'Seed Bank' })
    expect(await refusedBy(`UPDATE "Company" SET iban = 'PK36SCBL0000001123456702' WHERE id = $1`, [A.companyA])).toContain('not by both')
    expect(await refusedBy(`UPDATE "Company" SET "bankName" = NULL WHERE id = $1`, [A.companyA])).toContain('name of its bank')
    await admin(`UPDATE "Company" SET "bankAccountNumber" = NULL, iban = 'PK36SCBL0000001123456702', bic = 'SCBLPKKX' WHERE id = $1`, [A.companyA])
  })
})

describe('one press', () => {
  let issued: Json

  it('makes no deposit invoice before the invoice of the goods, also for a request that was asked under Italian law', async () => {
    const requestId = await depositOf(10_000, 'TD02')
    const paid = await as('POST', '/payments/deposit-received', { depositRequestId: requestId, amount: 10_000, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    const seen = await look()
    expect(seen.depositsFirst).toEqual([])
    expect(seen.problems).toEqual([])
    expect(await admin(`SELECT count(*)::int AS n FROM "Invoice" WHERE "depositRequestId" = $1`, [requestId])).toEqual([{ n: 0 }])
    await force(`DELETE FROM "PaymentAllocation" WHERE "paymentId" = $1`, [paid.payment.id])
    await force(`DELETE FROM "Payment" WHERE id = $1`, [paid.payment.id])
    await force(`DELETE FROM "DepositRequest" WHERE id = $1`, [requestId])
  })

  it('says on the paper what the customer paid before, taken off, and what is still to pay', async () => {
    expect((await look()).paper.document.totals.paidBefore).toBeUndefined()
    const requestId = await depositOf(20_000)
    await as('POST', '/payments/deposit-received', { depositRequestId: requestId, amount: 20_000, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    const { totals } = (await look()).paper.document
    expect(totals).toMatchObject({ grossMinor: 84_000, paidBefore: [{ day: businessDate(new Date()), amountMinor: 20_000, takenOff: true }], dueMinor: 64_000 })
  })

  it('gives the number of its own series, no tax and the words of the export; nothing Italian in the answer', async () => {
    const before = await look()
    expect(before.problems).toEqual([])
    expect(before.importVatIn).toBe('IT')
    expect(plain(before)).not.toMatch(ITALIAN)
    await admin(`UPDATE "Party" SET language = 'en' WHERE id = $1`, [A.brand])
    await code()
    const [asked] = await ask([{ ddtIds: [ddt.id] }])
    expect(asked!.problems).toEqual([])
    expect(await go(asked!.press.id)).toBe('done')
    const { recordId } = await press(asked!.press.id)
    issued = (await as('GET', `/invoicing/invoices/${recordId}`)).invoice
    expect(issued).toMatchObject({ status: 'ISSUED', number: next, netTotal: 84_000, vatTotal: 0, grossTotal: 84_000, xmlFileId: null, pdfFileId: expect.any(String), filesPending: false, stampDutyAmount: null })
    expect(issued.seller).toEqual({ kind: 'ABROAD', name: 'Seed Proof Leathers', vatNumber: null, fiscalCode: '1234567-8', address: { street: 'Plot 0, Made-up Road', city: 'Sialkot', country: 'PK' } })
    expect(issued.lines[0]).toMatchObject({ vatRatePct: '0.00', vatNature: null, vatLegalRef: 'Export of goods: 0 % tax', uom: 'PCS', size: expect.any(String) })
    expect(plain(issued)).not.toMatch(ITALIAN)
  })

  it('prints a paper that a customer reads: the export, the size in words, where to pay, the country of the customer', async () => {
    const text = await textOfPdf(issued.pdfFileId)
    for (const words of ['Invoice', 'Seed Proof Leathers', 'NTN 1234567-8', 'Sialkot, Pakistan', ', Italy', 'VAT number IT', 'Export of goods: 0 % tax', 'pieces', 'size ', 'PK36 SCBL 0000 0011 2345 6702', 'SCBLPKKX', 'Delivery note', 'Deposit paid', '€200.00', 'Still to pay', '€640.00']) expect(text).toContain(words)
    expect(text).not.toMatch(ITALIAN)
  })

  it('keeps the seller it was issued with, also on a paper drawn again after the company moved', async () => {
    await admin(`UPDATE "Company" SET "fiscalCode" = '7654321-0', address = jsonb_set(address, '{city}', '"Lahore"') WHERE id = $1`, [A.companyA])
    const again = (await as('GET', `/invoicing/invoices/${issued.id}`)).invoice
    expect(again.seller).toEqual(issued.seller)
    const found = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => issuedInvoiceOf(client, issued.id))
    const dress = dressAsIssued({ lookId: found!.lookId, kept: found!.kept, seller: found!.issued.seller })
    const drawn = 'asIssued' in dress ? dress.asIssued!.company({ legalName: 'Another', fiscalCode: '7654321-0' } as never) : null
    expect(JSON.stringify(drawn)).toContain('1234567-8')
    expect(JSON.stringify(drawn)).not.toMatch(/7654321|Lahore/)
    await admin(`UPDATE "Company" SET "fiscalCode" = '1234567-8', address = jsonb_set(address, '{city}', '"Sialkot"') WHERE id = $1`, [A.companyA])
  })

  it('is gone from Today', async () => {
    expect((await today()).filter((row) => row.pick === `ddt|${ddt.id}`)).toEqual([])
  })

  it('money in the currency of the company is booked; a deposit paid makes no invoice of its own and goes onto the invoice of the goods', async () => {
    await admin(`UPDATE "Company" SET currency = 'PKR' WHERE id = $1`, [A.companyA])
    const paid = await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount: 500_000, receivedOn: businessDate(new Date()), allocations: [], method: 'CASH' }, 201)
    expect(paid.payment).toMatchObject({ currency: 'PKR', amount: 500_000 })
    await admin(`UPDATE "Company" SET currency = 'EUR' WHERE id = $1`, [A.companyA])

    // The request was asked while Italian law still decided it (TD02): it makes no invoice now either.
    const requestId = newId()
    await force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status) VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 10, 'EUR', 10000, now(), 'TD02', 'DEPOSIT_INVOICE_IT', 'OPEN')`, [requestId, A.tenant, A.companyA, A.brand, issued.salesOrderId])
    const before = await admin(`SELECT count(*)::int AS n FROM "Invoice" WHERE "docType" = 'TD02'`)
    const got = await as('POST', '/payments/deposit-received', { depositRequestId: requestId, amount: 10_000, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    expect(got.depositInvoice).toMatchObject({ required: false })
    expect(await admin(`SELECT count(*)::int AS n FROM "Invoice" WHERE "docType" = 'TD02'`)).toEqual(before)
  })

  it('a deposit paid goes onto the invoice of the goods by itself: only the rest stays open, as its paper says', async () => {
    const open = async () => (await as('GET', `/invoicing/invoices/${issued.id}`)).invoice.openAmount as number
    expect(await open()).toBe(84_000)
    await autoCarryHandler().handle({ eventId: newId(), type: 'invoice.issued', version: 1, tenantId: A.tenant, payload: { invoiceId: issued.id } } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 })
    // The 200, and the 100 of the request that was asked while Italian law decided it: no invoice of its own comes for them, so they wait for nothing.
    expect(await open()).toBe(54_000)
    // One paid after the invoice goes onto it at once.
    const later = await depositOf(5_000)
    await as('POST', '/payments/deposit-received', { depositRequestId: later, amount: 5_000, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    expect(await open()).toBe(54_000)
    const [told] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'payment.deposit_paid' AND payload ->> 'depositRequestId' = $1`, [later])
    await autoCarryHandler().handle({ eventId: newId(), type: 'payment.deposit_paid', version: 1, tenantId: A.tenant, payload: told!.payload } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 })
    expect(await open()).toBe(49_000)
  })

  it('tells the customer in the mail what was paid before and what is still to pay', async () => {
    const sent = await as('POST', `/invoicing/invoices/${issued.id}/mail`, {}, 201)
    const [message] = await admin(`SELECT m."bodyText" AS text FROM "Message" m JOIN "EmailOutbound" o ON o."messageId" = m.id WHERE o.id = $1`, [sent.emailId])
    const text = message!.text as string
    expect(text).toMatch(/Deposit paid on .*: €200\.00\./)
    // The 200.00 of its paper, 50.00 since, and the 100.00 of an old request, which goes onto it at once.
    expect(text).toContain('In all you paid €350.00, the deposit included. Still to pay: €490.00.')
  })

  it('never goes to the Italian tax office, and Today does not ask for an e-invoice file', async () => {
    await code()
    const sent = await finance.send('POST', `/invoicing/invoices/${issued.id}/sdi/send`, {})
    expect([sent.status, JSON.stringify(sent.body)]).toEqual([409, expect.stringContaining('outside Italy')])
    const kinds = ((await as('GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'INVOICE_SDI' && item.record.id === issued.id)
    expect(kinds).toEqual([])
    expect((await as('GET', '/invoicing/e-invoicing/settings')).companies).toEqual([])
  })

  it('is credited by a paper that is no Italian document either', async () => {
    const { invoice: note } = await as('POST', `/invoicing/invoices/${issued.id}/credit-note`, { reason: 'RETURN', full: true }, 201)
    expect(note).toMatchObject({ docType: 'TD04', grossTotal: 84_000, vatTotal: 0 })
    expect(plain(note)).not.toMatch(ITALIAN)
    await code()
    const done = await as('POST', `/invoicing/invoices/${note.id}/issue`, {})
    expect(done.invoice).toMatchObject({ status: 'ISSUED', xmlFileId: null })
  })

  it('the database holds it for every login', async () => {
    const wrong = await draft()
    const [seller] = await admin(`SELECT seller FROM "Invoice" WHERE id = $1`, [issued.id])
    await admin(`UPDATE "Company" SET "regimeFiscale" = 'RF01' WHERE id = $1`, [A.companyA])
    expect(await refusedBy(`UPDATE "Invoice" SET status = 'ISSUED', number = 'INV-SEED-8', year = extract(year FROM now()), "issueDate" = now(), "issuedAt" = now(), "partyId" = "buyerPartyId", seller = $2, "numberSeriesId" = (SELECT "numberSeriesId" FROM "Invoice" WHERE id = $3) WHERE id = $1`, [wrong.id, seller!.seller, issued.id])).toMatch(/Italian tax regime/)
    await admin(`UPDATE "Company" SET "regimeFiscale" = NULL WHERE id = $1`, [A.companyA])
    expect(await refusedBy(`UPDATE "Invoice" SET status = 'ERROR' WHERE id = $1`, [issued.id])).toMatch(/outside Italy|XML/)
    const other = await draft()
    expect(other.lines[0]).toMatchObject({ vatNature: null, vatRatePct: '22.00', vatLegalRef: 'Sales tax' })
    expect(await refusedBy(`UPDATE "InvoiceLine" SET "vatRatePct" = 0, "vatNature" = 'N3.1', "vatLegalRef" = 'x' WHERE "invoiceId" = $1`, [other.id])).toContain('no Natura')
    expect(await refusedBy(`UPDATE "InvoiceLine" SET "vatLegalRef" = NULL WHERE "invoiceId" = $1`, [other.id])).toContain('reason in words')
  })
})

describe('an account by its number, not an IBAN, wherever a customer reads how to pay', () => {
  const ACCOUNT = '0011-223344'
  let requestId: string
  let invoice: Json

  /** The page behind the one-time link in the newest mail. */
  async function opened(sent: Json, page: string): Promise<Json> {
    const mail = h.ses.mails.find((entry) => entry.outboundId === sent.emailId)!
    const token = decodeURIComponent(/#token=(\S+)/.exec(textOf(mail.raw))![1]!)
    const answer = await h.app.inject({ method: 'GET', url: page, headers: { 'x-factory-link': token } })
    expect(answer.statusCode, answer.body).toBe(200)
    return answer.json() as Json
  }

  beforeAll(async () => {
    await admin(`UPDATE "Company" SET iban = NULL, "bankAccountNumber" = $2, "bankName" = 'Seed Bank' WHERE id = $1`, [A.companyA, ACCOUNT])
    ;[invoice] = (await admin(`SELECT id, "salesOrderId" FROM "Invoice" WHERE "companyId" = $1 AND number = $2`, [A.companyA, next])) as [Json]
    const [line] = await admin(`SELECT l."orderId" FROM "InvoiceLine" i JOIN "SalesOrderLine" l ON l.id = i."salesOrderLineId" WHERE i."invoiceId" = $1 LIMIT 1`, [invoice.id])
    requestId = newId()
    await force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status) VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 10, 'EUR', 10000, now(), 'NONE', 'COMPANY_OUTSIDE_ITALY', 'OPEN')`, [requestId, A.tenant, A.companyA, A.brand, line!.orderId])
  })

  it('the proforma of a deposit', async () => {
    const made = (await wall('proforma', 'POST', '/shipping/proformas', { recordType: 'DepositRequest', recordId: requestId, language: 'en' }, 201)).body.proforma
    const text = await textOfPdf(made.fileId)
    for (const words of ['Seed Bank', `Account number ${ACCOUNT}`]) expect(text).toContain(words)
  })

  it('the page where a deposit is paid', async () => {
    const page = await opened(await as('POST', `/payments/deposit-requests/${requestId}/link`, {}, 201), '/payments/link/deposit')
    expect(page.instructions.bank).toMatchObject({ iban: null, accountNumber: ACCOUNT, bankName: 'Seed Bank' })
    expect(page.instructions.text).toMatch(new RegExp(`(account number|numero di conto) ${ACCOUNT}`))
  })

  it('the page where an invoice is paid', async () => {
    usePayments(createPaymentsRuntime({ gateway: createGateway({ environment: 'test', redis: h.redis, prefix: h.redisPrefix, secrets: h.secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } }), environment: 'test', fake: new FakePaymentProvider() }))
    const other = await draft()
    await force(`UPDATE "Invoice" SET "paymentTerms" = NULL, status = 'ISSUED', number = 'INV-SEED-9', "issueDate" = now(), "issuedAt" = now(), "partyId" = "buyerPartyId", seller = (SELECT seller FROM "Invoice" WHERE id = $2) WHERE id = $1`, [other.id, invoice.id])
    const page = await opened(await as('POST', `/payments/invoices/${other.id}/link`, {}, 201), '/payments/link/pay')
    expect(page.bank.bank).toMatchObject({ iban: null, accountNumber: ACCOUNT })
    expect(page.bank.text).toMatch(new RegExp(`(account number|numero di conto) ${ACCOUNT}`))
  })
})

describe('two invoices of one order before the first took its deposit', () => {
  it('each paper says what will go onto it, and nothing is said twice', async () => {
    const [line] = await admin(`SELECT l."orderId" FROM "InvoiceLine" i JOIN "Invoice" v ON v.id = i."invoiceId" JOIN "SalesOrderLine" l ON l.id = i."salesOrderLineId" WHERE v."companyId" = $1 AND v.number = $2 LIMIT 1`, [A.companyA, next])
    for (const amount of [20_222, 20_333]) await as('POST', '/payments/deposit-received', { depositRequestId: await depositOf(amount), amount, receivedOn: businessDate(new Date()), method: 'CASH' }, 201)
    const [first, second] = [await draft(), await draft()]
    const facts = (invoice: Json, grossTotal: number) => ({ id: invoice.id as string, companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', currency: 'EUR', grossTotal, salesOrderId: line!.orderId as string })
    const said = async (invoice: Json, gross: number) => (await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => paidBeforeOf(client, facts(invoice, gross), []))).map((paid) => [paid.amountMinor, paid.takenOff])
    // 202.22 and 203.33 were paid before both. The first invoice takes the 300.00 it asks for, the other 105.55 stay for the second.
    expect(await said(first!, 30_000)).toEqual([[20_222, true], [9_778, true], [10_555, false]])
    await force(`UPDATE "Invoice" SET status = 'ISSUED', number = 'INV-SEED-10', "issueDate" = now(), "issuedAt" = now(), "partyId" = "buyerPartyId", "grossTotal" = 30000, "salesOrderId" = $2 WHERE id = $1`, [first!.id, line!.orderId])
    expect(await said(second!, 50_000)).toEqual([[10_555, true]])
    // Its pay page names a day to pay by only when its terms do.
    const payBy = async () => (await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => targetFacts(client, 'INVOICE', first!.id as string)))!.dueDate
    await force(`UPDATE "Invoice" SET "paymentTerms" = NULL WHERE id = $1`, [first!.id])
    expect(await payBy()).toBeNull()
    await force(`UPDATE "Invoice" SET "paymentTerms" = '{"installments":[{"amount":30000,"dueDate":"2027-01-31"}]}' WHERE id = $1`, [first!.id])
    expect(await payBy()).toBe('2027-01-31')
  })
})
