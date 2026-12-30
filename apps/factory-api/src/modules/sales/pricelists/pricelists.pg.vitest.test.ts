import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../../packages/factory-db/seed/costing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { actorOf, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import type { CheckRow } from '../../../platform/imports/registry'
import { priceListImportAdapter } from '../pricing-depth/importer'

/**
 * B-W2a-19 on the local stack, with the app's real routes (a throwaway PostgreSQL 17 database from the migrations, the
 * runtime login: row-level security, the column grants and the …_sales_w2a_guards triggers are real): the payment terms
 * library (FIN-075), the customer's commercial terms (SAL-012) and the price lists (SAL-165) with their versions, and a
 * quote that takes the customer's terms and reads its list prices. The seeds' brand customer P1 (an Italian business,
 * every company), the private rider P4 (a consumer), the jacket SEED-JKT-01 in BLK and RED (sizes 50 / 52 / 54, base size
 * 52: 290.439 a piece from the costing seed's sheet, no overhead). Prices are made up and worked out by hand below.
 * Run with `node scripts/factory/run-pg-tests.mjs pricelists`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'pricelists-seed'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const companyB = seedId('company:B')
const P1 = seedId('party:P1')
const P2 = seedId('party:P2')
const P4 = seedId('party:P4')
const jacket = seedId('product:style:JKT-01')
const BLK = seedId('product:colourway:JKT-01:BLK')
const RED = seedId('product:colourway:JKT-01:RED')
const TODAY = businessDate(new Date())
const YESTERDAY = addDays(TODAY, -1)
// The year its first versions start in: they are in force already today, on 1 January too.
const YEAR = addDays(TODAY, -2).slice(0, 4)

const grainsOf = (grains: readonly string[]): Permission[] => grains.map((grain) => `money.${grain}` as Permission)
interface Person {
  readonly actorId: string
  readonly permissions: readonly Permission[]
  readonly companies: ScopeSet
}
const fromTemplate = (key: string, companies: ScopeSet = 'all'): Person => {
  const role = templateOf(key)!
  return { actorId: newId(), permissions: [...role.permissions, ...grainsOf(role.grains)], companies }
}
const PEOPLE: Record<string, Person> = {
  // B-CP-011 (the money wall): the Owner keeps the price lists and gives them to customers; he sees every money figure.
  owner: fromTemplate('owner'),
  // Sales keeps the customers' terms and picks from the terms library. B-CP-011: it no longer keeps price lists
  // (no pricelists.manage) and sees no price nor margin % (was: keeps the lists, sees prices and margin %).
  sales: fromTemplate('sales'),
  // Finance keeps the terms library and sees every grain.
  finance: fromTemplate('finance'),
  // A buyer may edit parties but keeps no price list and sees no price.
  buyer: fromTemplate('buyer'),
  readOnly: fromTemplate('read_only'),
  // Sales over company B only.
  salesB: fromTemplate('sales', [companyB]),
  // A copy of the sales role without the price grain (a custom role may be). B-CP-011: the same as Sales now.
  salesNoPrice: { ...fromTemplate('sales'), permissions: fromTemplate('sales').permissions.filter((name) => name !== 'money.price' && name !== 'money.margin') },
}
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, person]) => {
    const grant: Grant = { permissions: [...person.permissions], companies: person.companies, sites: 'all', parties: 'all' }
    return [key, { audience: 'office', tenantId: tenant, actorId: person.actorId, grants: [grant] }]
  }),
)
// N33: a reader of the price lists limited to customer P4 (P1 is priced from PL-P1).
SESSIONS.onlyP4 = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: ['parties.view', 'pricelists.view'], companies: 'all', sites: 'all', parties: [P4] }] }
const keptTo = (party: string, permissions: readonly Permission[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties: [party] }] })
// Two roles: one over everybody, one over P4 alone: the wider one counts.
SESSIONS.twoRoles = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [...keptTo(P4, ['pricelists.view']).grants, { permissions: ['parties.view', 'pricelists.view'], companies: 'all', sites: 'all', parties: 'all' }] }
SESSIONS.onlyP1 = keptTo(P1, ['parties.view', 'pricelists.view'])
SESSIONS.keeperP4 = keptTo(P4, ['parties.view', 'parties.manage', 'pricelists.view', 'pricelists.manage', 'money.price'])
/** Everything the pages of prices and products ask, for one customer. */
const WIDE: readonly Permission[] = ['parties.view', 'pricelists.view', 'pricelists.manage', 'money.price', 'product.styles.view', 'files.read']
SESSIONS.wideP1 = keptTo(P1, WIDE)
SESSIONS.wideP4 = keptTo(P4, WIDE)
const HOUSE = 'This view mixes customers: it needs access to every customer.'
const NOT_THEIRS = "You change the price lists of your own customers. A person who keeps every customer's lists changes this one."
SESSIONS.partner = { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [{ permissions: ['parties.view', 'pricelists.view', 'paymentterms.view', 'money.price'], companies: 'all', sites: 'all', parties: [P1] }] }

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const eventsOf = async (subject: string) => (await admin<{ type: string }>('SELECT type FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])).map((event) => event.type)
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)]) : []

beforeAll(async () => {
  db = await migratedDatabase('pricelists')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCompliance({ db: database, namespace: NS }) // the product and parties seeds come with it
  await seedCosting({ db: database, namespace: NS })
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'QUOTE', 'MAIN', $4, 'YEARLY', 'Q-{YYYY}-{N:4}', false)`, [newId(), tenant, companyA, YEAR])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 120_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

const DEP10 = {
  code: 'dep10',
  name: "30% all'ordine, saldo prima della spedizione",
  nameI18n: { en: '30% with the order, the balance before shipping' },
  method: 'MP05',
  instalments: [
    { sharePct: '30', from: 'ORDER', days: 10 },
    { sharePct: '70', from: 'BEFORE_SHIPPING', days: 0 },
  ],
}
const terms = {} as { DEP10: Json; BB30FM: Json }
const lists = {} as { BASE: Json; P1: Json; GROUP: Json }

describe('the payment terms library (FIN-075)', () => {
  it('finance adds terms: code in capitals, the rules in words, the deposit they ask', async () => {
    terms.DEP10 = (await ok('finance', 'POST', '/sales/payment-terms', DEP10, 201)).terms
    expect(terms.DEP10).toMatchObject({
      companyId: null,
      code: 'DEP10',
      method: 'MP05',
      instalments: [
        { sharePct: '30', from: 'ORDER', days: 10, endOfMonth: false },
        { sharePct: '70', from: 'BEFORE_SHIPPING', days: 0, endOfMonth: false },
      ],
      deposit: { sharePct: '30', days: 10 },
      summary: { it: "Bonifico bancario: 30% entro 10 gg dall'ordine · 70% prima della spedizione", en: 'Bank transfer: 30% within 10 days of the order · 70% before shipping' },
      status: 'ACTIVE',
      customers: 0,
      version: 1,
    })
    terms.BB30FM = (await ok('finance', 'POST', '/sales/payment-terms', { companyId: companyA, code: 'BB30FM', name: 'Bonifico 30 gg d.f.f.m.', method: 'MP05', instalments: [{ sharePct: '100', from: 'INVOICE', days: 30, endOfMonth: true }], earlyPaymentDiscountPct: '2', earlyPaymentDays: 10 }, 201)).terms
    expect(terms.BB30FM).toMatchObject({ companyId: companyA, earlyPaymentDiscountPct: '2', earlyPaymentDays: 10, deposit: null, summary: { it: 'Bonifico bancario: 100% a 30 gg data fattura fine mese · sconto 2% entro 10 gg' } })
    expect(await eventsOf(terms.DEP10.id)).toEqual(['payment_terms.changed'])
    const audit = await admin(`SELECT action, after FROM "AuditLog" WHERE "recordId" = $1`, [terms.DEP10.id])
    expect(audit).toMatchObject([{ action: 'paymentTerms.create', after: { code: 'DEP10', status: 'ACTIVE' } }])
  })

  it('refuses a taken code, shares that do not total 100, and a person who may not keep the library', async () => {
    expect((await refused('finance', 'POST', '/sales/payment-terms', DEP10, 409)).message).toBe('The payment terms code DEP10 is taken.')
    const wrong = await refused('finance', 'POST', '/sales/payment-terms', { ...DEP10, code: 'X1', instalments: [{ sharePct: '30', from: 'ORDER', days: 0 }, { sharePct: '60', from: 'INVOICE', days: 30 }] }, 400)
    expect(wrong.issues).toMatchObject([{ path: 'body/instalments', message: 'The shares total 90%: they must total 100%.' }])
    await refused('sales', 'POST', '/sales/payment-terms', { ...DEP10, code: 'X2' }, 403)
    // Terms of every company are kept only by a grant over every company.
    await refused('salesB', 'GET', `/sales/payment-terms/${terms.BB30FM.id}`, undefined, 404)
  })

  it('is read by sales (to pick from it), by code; never by a partner session', async () => {
    const listed = await ok('sales', 'GET', '/sales/payment-terms')
    expect(listed.terms.map((row: Json) => row.code)).toEqual(['BB30FM', 'DEP10'])
    expect((await ok('salesB', 'GET', '/sales/payment-terms')).terms.map((row: Json) => row.code)).toEqual(['DEP10'])
    await refused('partner', 'GET', '/sales/payment-terms', undefined, 403)
  })
})

// B-CP-011 (the money wall): every price list is kept by the Owner here (was Sales: it no longer holds pricelists.manage).
describe('price lists (SAL-165): a base list, a customer list over it, dated versions', () => {
  it('the owner makes the base list with its first draft version, prices it and activates it', async () => {
    // B-CP-011: a Sales worker makes no price list any more (pricelists.manage is the price holders').
    await refused('sales', 'POST', '/sales/price-lists', { companyId: companyA, code: 'pl-sales', name: 'Listino di Sales', kind: 'BASE', validFrom: TODAY }, 403)
    lists.BASE = (await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'pl-base', name: 'Listino base', kind: 'BASE', validFrom: TODAY }, 201)).list
    expect(lists.BASE).toMatchObject({ code: 'PL-BASE', kind: 'BASE', currency: 'EUR', state: 'DRAFT', baseList: null, customers: [], versions: [{ revision: 1, status: 'DRAFT', validFrom: TODAY, validTo: null, entries: 0 }] })
    const v1 = lists.BASE.versions[0]
    const priced = await ok('owner', 'PUT', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}/entries`, { version: v1.version, entries: [{ styleId: jacket, colourwayId: null, unitPrice: '450' }] })
    // B-CP-011: the Owner sees the margin % at today's standard cost (290.439 at size 52) and the cost (was: Sales saw the
    // margin %, never the cost; design question S2 answer a, reversed by Owner O1).
    expect(priced.entries).toEqual([{ id: expect.any(String), styleId: jacket, style: { code: 'SEED-JKT-01', name: 'Seed leather jacket', status: expect.any(String) }, colourwayId: null, colourway: null, unitPrice: '450', standardCost: '290.439', marginPct: '35.458', belowFloor: false, validFrom: null, validTo: null, version: 1 }])
    const read = await ok('finance', 'GET', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}`)
    expect(read.entries[0]).toMatchObject({ unitPrice: '450', standardCost: '290.439', marginPct: '35.458' })
    // Price lists are not the buyer's; a copy of the sales role without the price grain reads no price.
    await refused('buyer', 'GET', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}`, undefined, 403)
    expect(keysOf((await ok('salesNoPrice', 'GET', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}`)).entries)).not.toContain('unitPrice')
    // B-CP-011: Sales itself reads which styles the list holds, never a price or a margin, and sends no price.
    const bySales = keysOf((await ok('sales', 'GET', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}`)).entries)
    for (const field of ['unitPrice', 'standardCost', 'marginPct', 'belowFloor']) expect(bySales).not.toContain(field)
    await refused('sales', 'PUT', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}/entries`, { version: priced.version.version, entries: [{ styleId: jacket, colourwayId: null, unitPrice: '1' }] }, 403)
    const activated = await ok('owner', 'POST', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}/activate`, { version: priced.version.version })
    expect(activated).toMatchObject({ version: { revision: 1, status: 'ACTIVE', validFrom: TODAY, validTo: null, activatedById: PEOPLE.owner!.actorId }, ended: null })
    // Its prices are fixed now.
    expect((await refused('owner', 'PUT', `/sales/price-lists/${lists.BASE.id}/versions/${v1.id}/entries`, { version: activated.version.version, entries: [{ styleId: jacket, colourwayId: null, unitPrice: '460' }] }, 409)).code).toBe('invalid_state')
    expect(await eventsOf(lists.BASE.id)).toEqual(['price_list.changed', 'price_list.version_changed', 'price_list.version_changed', 'price_list.version_activated'])
  })

  it('keeps one base list per company and currency, and refuses what cannot go live', async () => {
    expect((await refused('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-BASE-2', name: 'Again', kind: 'BASE' }, 409)).message).toMatch(/PL-BASE is the base list of this company in EUR already/)
    const group = (await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-GRP', name: 'Gruppo rivenditori', kind: 'GROUP' }, 201)).list
    const draft = group.versions[0]
    expect((await refused('owner', 'POST', `/sales/price-lists/${group.id}/versions/${draft.id}/activate`, { version: draft.version }, 409)).message).toBe('Version 1 has no prices yet: add styles before activating it.')
    const priced = await ok('owner', 'PUT', `/sales/price-lists/${group.id}/versions/${draft.id}/entries`, { version: draft.version, entries: [{ styleId: jacket, colourwayId: BLK, unitPrice: '400' }] })
    const past = await refused('owner', 'POST', `/sales/price-lists/${group.id}/versions/${draft.id}/activate`, { version: priced.version.version, validFrom: YESTERDAY }, 400)
    expect(past.issues).toMatchObject([{ path: 'body/validFrom', message: `A version is activated from today (${TODAY}) or a later day, never back in time: quotes already priced keep their version.` }])
    // A row without its price is refused, never taken as a removal; a stale version is a conflict.
    await refused('owner', 'PUT', `/sales/price-lists/${group.id}/versions/${draft.id}/entries`, { version: priced.version.version, entries: [{ styleId: jacket, colourwayId: BLK }] }, 400)
    await refused('owner', 'PUT', `/sales/price-lists/${group.id}/versions/${draft.id}/entries`, { version: 1, entries: [{ styleId: jacket, colourwayId: BLK, unitPrice: '1' }] }, 409)
    lists.GROUP = group
  })

  it("makes the customer's list over the base list, priced only in red", async () => {
    lists.P1 = (await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-P1', name: 'Listino Cliente Uno', kind: 'CUSTOMER', baseListId: lists.BASE.id }, 201)).list
    const v1 = lists.P1.versions[0]
    await ok('owner', 'PUT', `/sales/price-lists/${lists.P1.id}/versions/${v1.id}/entries`, { version: v1.version, entries: [{ styleId: jacket, colourwayId: RED, unitPrice: '430' }] })
    // Active since the start of the year (written as the database would after an activation then; the API activates
    // from today on), so the next version can start today and end this one yesterday.
    await admin(`UPDATE "PriceListVersion" SET status = 'ACTIVE', "validFrom" = $2, "activatedAt" = now(), "activatedById" = $3, version = version + 1 WHERE id = $1`, [v1.id, `${YEAR}-01-01`, PEOPLE.owner!.actorId])
    lists.P1 = (await ok('owner', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
    expect(lists.P1).toMatchObject({ state: 'IN_FORCE', baseList: { id: lists.BASE.id, code: 'PL-BASE' }, shownVersion: { revision: 1, status: 'ACTIVE' }, stylesPriced: 1 })
    expect((await ok('sales', 'GET', `/sales/price-lists/${lists.BASE.id}`)).list.fallbackOf).toEqual([{ id: lists.P1.id, code: 'PL-P1', name: 'Listino Cliente Uno', kind: 'CUSTOMER', status: 'ACTIVE' }])
    const page = await ok('readOnly', 'GET', '/sales/price-lists')
    expect(page.lists.map((row: Json) => [row.code, row.state])).toEqual([['PL-BASE', 'IN_FORCE'], ['PL-GRP', 'DRAFT'], ['PL-P1', 'IN_FORCE']])
    expect(page.tiles).toEqual({ inForce: 2, startingIn30Days: 0, endingIn30Days: 0 })
    expect((await ok('sales', 'GET', '/sales/price-lists?state=DRAFT')).lists.map((row: Json) => row.code)).toEqual(['PL-GRP']) // B-CP-011: Sales still reads the lists
    // A list never falls back to one that falls back to it.
    const base = (await ok('owner', 'GET', `/sales/price-lists/${lists.BASE.id}`)).list
    expect((await refused('owner', 'PATCH', `/sales/price-lists/${lists.BASE.id}`, { version: base.version, baseListId: lists.P1.id }, 400)).message).toBe('PL-P1 falls back to this list already: no circle.')
  })
})

describe("the customer's commercial terms (SAL-012)", () => {
  // B-CP-011: the list and the minimum order are the Owner's to give (was Sales'); Sales is refused both.
  it('the owner gives P1 its terms, list, invoicing, Incoterms and minimum order in one change', async () => {
    const before = (await ok('owner', 'GET', `/parties/${P1}/commercial-terms`)).terms
    expect(before).toMatchObject({ paymentTermsId: null, priceListId: null, invoiceTiming: 'PER_SHIPMENT', invoiceTypePreset: 'TD01', priceChain: [] })
    const notSales = await refused('sales', 'PATCH', `/parties/${P1}/commercial-terms`, { version: before.version, priceListId: lists.P1.id }, 400)
    expect(notSales.issues).toMatchObject([{ path: 'body/priceListId', message: 'You may not give customers PL-P1: that needs the right to keep price lists.' }])
    await refused('sales', 'PATCH', `/parties/${P1}/commercial-terms`, { version: before.version, minimumOrderAmount: 100_000 }, 403)
    const after = (await ok('owner', 'PATCH', `/parties/${P1}/commercial-terms`, { version: before.version, paymentTermsId: terms.DEP10.id, priceListId: lists.P1.id, invoiceTiming: 'MONTHLY', incoterm: 'DAP', preferredCarrierCode: 'brt', minimumOrderAmount: 100_000 })).terms
    expect(after).toMatchObject({
      paymentTermsId: terms.DEP10.id,
      paymentTerms: { code: 'DEP10', deposit: { sharePct: '30', days: 10 } },
      priceListId: lists.P1.id,
      priceList: { code: 'PL-P1', kind: 'CUSTOMER' },
      priceChain: [{ code: 'PL-P1' }, { code: 'PL-BASE' }],
      discountGroup: null,
      defaultDepositPct: null,
      invoiceTiming: 'MONTHLY',
      invoiceTypePreset: 'TD24',
      incoterm: 'DAP',
      preferredCarrierCode: 'brt',
      minimumOrderAmount: 100_000,
      version: before.version + 1,
    })
    expect(await eventsOf(P1)).toContain('party.updated')
    const [audit] = await admin(`SELECT action, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'parties.setCommercialTerms'`, [P1])
    expect(audit).toMatchObject({ after: { paymentTermsId: terms.DEP10.id, listId: lists.P1.id, invoiceTiming: 'MONTHLY', incoterm: 'DAP' } })
    // B-CP-011: Sales reads the terms and the list given, never the minimum order (a price).
    const seen = (await ok('sales', 'GET', `/parties/${P1}/commercial-terms`)).terms
    expect(seen).toMatchObject({ paymentTermsId: terms.DEP10.id, priceListId: lists.P1.id, incoterm: 'DAP' })
    expect(keysOf(seen)).not.toContain('minimumOrderAmount')
    // The library and the lists count their customers now.
    expect((await ok('finance', 'GET', `/sales/payment-terms/${terms.DEP10.id}`)).terms.customers).toBe(1)
    expect((await ok('sales', 'GET', `/sales/price-lists/${lists.P1.id}`)).list.customers).toMatchObject([{ id: P1, code: 'SEED-C1' }])
  })

  it('refuses what a buyer may not give or see, a list in another currency, a supplier, archived terms', async () => {
    const current = (await ok('sales', 'GET', `/parties/${P1}/commercial-terms`)).terms
    const notHis = await refused('buyer', 'PATCH', `/parties/${P1}/commercial-terms`, { version: current.version, priceListId: lists.BASE.id }, 400)
    expect(notHis.issues).toMatchObject([{ path: 'body/priceListId', message: 'Not a price list you may see.' }])
    // The minimum order is a price: a buyer can neither send nor see it.
    await refused('buyer', 'PATCH', `/parties/${P1}/commercial-terms`, { version: current.version, minimumOrderAmount: 1 }, 403)
    expect(keysOf((await ok('buyer', 'GET', `/parties/${P1}/commercial-terms`)).terms)).not.toContain('minimumOrderAmount')
    // B-CP-011: the price list and its giving are the Owner's (was Sales').
    const usd = (await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-USD', name: 'Export', kind: 'CONTRACT', currency: 'USD' }, 201)).list
    expect((await refused('owner', 'PATCH', `/parties/${P1}/commercial-terms`, { version: current.version, priceListId: usd.id }, 400)).message).toBe("PL-USD is in USD; SEED-C1's documents are in EUR.")
    const supplier = (await ok('sales', 'GET', `/parties/${P2}/commercial-terms`)).terms
    expect((await refused('sales', 'PATCH', `/parties/${P2}/commercial-terms`, { version: supplier.version, incoterm: 'EXW' }, 409)).message).toMatch(/is not a customer: commercial terms are a customer's/)
    await refused('sales', 'PATCH', `/parties/${P1}/commercial-terms`, { version: current.version, incoterm: 'XXX' }, 400)
    await refused('partner', 'GET', `/parties/${P1}/commercial-terms`, undefined, 403)
  })

  it('keeps what customers use: terms and lists are not archived under them', async () => {
    expect((await refused('finance', 'POST', `/sales/payment-terms/${terms.DEP10.id}/archive`, { version: terms.DEP10.version }, 409)).message).toBe('1 customer has DEP10 as its default payment terms: give it other terms first.')
    // B-CP-011: archiving a list is the Owner's (pricelists.manage); a Sales worker is refused.
    const p1 = (await ok('sales', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
    await refused('sales', 'POST', `/sales/price-lists/${lists.P1.id}/archive`, { version: p1.version }, 403)
    expect((await refused('owner', 'POST', `/sales/price-lists/${lists.P1.id}/archive`, { version: p1.version }, 409)).message).toBe('1 customer is priced from PL-P1: give it another list first.')
    const base = (await ok('sales', 'GET', `/sales/price-lists/${lists.BASE.id}`)).list
    expect((await refused('owner', 'POST', `/sales/price-lists/${lists.BASE.id}/archive`, { version: base.version }, 409)).message).toBe('PL-P1 falls back to PL-BASE: change it first.')
    // Archived terms are never given: BB30FM archived, then refused for a customer.
    const archived = (await ok('finance', 'POST', `/sales/payment-terms/${terms.BB30FM.id}/archive`, { version: terms.BB30FM.version })).terms
    expect(archived.status).toBe('ARCHIVED')
    const current = (await ok('sales', 'GET', `/parties/${P4}/commercial-terms`)).terms
    expect((await refused('sales', 'PATCH', `/parties/${P4}/commercial-terms`, { version: current.version, paymentTermsId: terms.BB30FM.id }, 400)).message).toBe('BB30FM is archived: give the customer active terms.')
    terms.BB30FM = (await ok('finance', 'POST', `/sales/payment-terms/${terms.BB30FM.id}/reactivate`, { version: archived.version })).terms
  })

  it('a person kept to some customers sees the lists of theirs, the lists of nobody and the list of the house; another one is not there', async () => {
    const codes = async (session: string) => (await ok(session, 'GET', '/sales/price-lists')).lists.map((row: Json) => row.code) as string[]
    const nobodys = (await ok('owner', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-NOBODY', name: 'Made-up, not given yet', kind: 'CONTRACT', baseListId: lists.BASE.id }, 201)).list
    const all = await codes('owner')
    expect(await codes('onlyP1')).toEqual(all)
    expect(await codes('twoRoles')).toEqual(all)
    expect(await codes('onlyP4')).toEqual(all.filter((code) => code !== 'PL-P1'))
    expect(await codes('onlyP4')).toEqual(expect.arrayContaining(['PL-BASE', 'PL-NOBODY']))
    const same = async (session: string, url: (listId: string) => string, method: 'GET' | 'PATCH' = 'GET', body?: Json) => {
      const [theirs, none] = [await refused(session, method, url(lists.P1.id), body, 404), await refused(session, method, url(newId()), body, 404)]
      expect(theirs.message).toBe(none.message)
    }
    await same('onlyP4', (id) => `/sales/price-lists/${id}`)
    await same('keeperP4', (id) => `/sales/price-lists/${id}`, 'PATCH', { version: 1, name: 'Made-up' })
    // The list of the house: its customers and the lists that fall back to it are said as far as the reader reaches.
    const base = async (session: string) => (await ok(session, 'GET', `/sales/price-lists/${lists.BASE.id}`)).list
    expect((await base('owner')).fallbackOf.map((row: Json) => row.code)).toEqual(['PL-NOBODY', 'PL-P1'])
    expect((await base('onlyP4')).fallbackOf.map((row: Json) => row.code)).toEqual(['PL-NOBODY'])
    expect((await ok('onlyP1', 'GET', `/sales/price-lists/${lists.P1.id}`)).list).toMatchObject({ customers: [{ id: P1 }], baseList: { code: 'PL-BASE' } })
    // A list two customers have: each reader reads their own customer's name, and that many.
    await admin('UPDATE "Party" SET "priceListId" = $2 WHERE id = $1', [P4, lists.P1.id])
    try {
      const shared = (await ok('onlyP4', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
      expect([shared.customers.map((row: Json) => row.id), (await ok('onlyP4', 'GET', '/sales/price-lists')).lists.find((row: Json) => row.code === 'PL-P1').customers]).toEqual([[P4], 1])
      expect((await ok('owner', 'GET', `/sales/price-lists/${lists.P1.id}`)).list.customers).toHaveLength(2)
    } finally {
      await admin('UPDATE "Party" SET "priceListId" = NULL WHERE id = $1', [P4])
    }
    // To give a list to their customer, and in a sheet of prices: it is not there.
    const { version } = (await ok('keeperP4', 'GET', `/parties/${P4}/commercial-terms`)).terms
    for (const priceListId of [lists.P1.id, newId()]) expect((await refused('keeperP4', 'PATCH', `/parties/${P4}/commercial-terms`, { version, priceListId }, 400)).issues).toMatchObject([{ path: 'body/priceListId', message: 'Not a price list you may see.' }])
    const row = (list: string) => ({ key: { list, style: '*', colourway: '*', validFrom: '-' }, values: {} }) as unknown as CheckRow
    const told = (session: string) => database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => priceListImportAdapter.check!(client as never, [row('PL-P1'), row('PL-NONE')], { companyId: companyA }, actorOf(SESSIONS[session] as never)))
    expect((await told('keeperP4')).map((issues) => issues[0]!.message)).toEqual(['No price list PL-P1.', 'No price list PL-NONE.'])
    expect((await told('owner'))[0]!.map((issue) => issue.message)).not.toContain('No price list PL-P1.')
    await ok('owner', 'POST', `/sales/price-lists/${nobodys.id}/archive`, { version: nobodys.version })
  })

  it('asks whose it is at every read of a list: its prices, their count, the comparison, the rules, the file, the minimums, where a product is used and the PDF', async () => {
    const at = `/sales/price-lists/${lists.BASE.id}`
    const active = (await ok('owner', 'GET', at)).list.versions.find((row: Json) => row.status === 'ACTIVE')
    const draft = (await ok('owner', 'POST', `${at}/versions`, {}, 201)).version
    const own = await ok('owner', 'GET', `${at}/versions/${draft.id}`)
    const entry = own.entries.find((row: Json) => row.styleId === jacket)
    const rules = await ok('owner', 'PUT', `${at}/versions/${draft.id}/breaks`, { version: own.version.version, breaks: [{ entryId: entry.id, minQuantity: 10, unitPrice: '1', discountPct: null }] })
    const priced = await ok('owner', 'PUT', `${at}/versions/${draft.id}/size-surcharges`, { version: rules.version.version, surcharges: [{ styleId: jacket, size: '54', amount: '15', pct: null }] })
    // The jacket is made for P1: every way to read the list of the house says as much as its page does.
    const read = async (session: string) => {
      const page = await ok(session, 'GET', `${at}/versions/${draft.id}`)
      const tab = await ok(session, 'GET', `${at}/versions/${draft.id}/rules`)
      const file = await call(session, 'GET', `${at}/versions/${draft.id}/export?format=csv`)
      const compared = await ok(session, 'GET', `${at}/versions/${draft.id}/compare?with=${active.id}`)
      const record = (await ok(session, 'GET', at)).list
      const listed = (await ok(session, 'GET', '/sales/price-lists')).lists.find((row: Json) => row.id === lists.BASE.id)
      return { page: page.entries.length, breaks: tab.breaks.length, surcharges: tab.sizeSurcharges.length, file: file.body.includes('SEED-JKT-01'), compared: compared.rows.length, counted: record.versions.find((row: Json) => row.id === draft.id).entries, listed: listed.stylesPriced }
    }
    const whole = { page: 1, breaks: 1, surcharges: 1, file: true, compared: 1, counted: 1, listed: 1 }
    expect([await read('owner'), await read('wideP1')]).toEqual([whole, whole])
    expect(await read('wideP4')).toEqual({ page: 0, breaks: 0, surcharges: 0, file: false, compared: 0, counted: 0, listed: 0 })
    // Nor is it theirs to price: as a product nobody has.
    const theirList = (await ok('wideP4', 'POST', '/sales/price-lists', { companyId: companyA, code: 'PL-WIDE4', name: 'Made-up', kind: 'CONTRACT' }, 201)).list
    const price = (styleId: string) => refused('wideP4', 'PUT', `/sales/price-lists/${theirList.id}/versions/${theirList.versions[0].id}/entries`, { version: theirList.versions[0].version, entries: [{ styleId, colourwayId: null, unitPrice: '1' }] }, 400)
    expect((await price(jacket)).issues).toEqual((await price(newId())).issues)
    const version = (await ok('owner', 'GET', at)).list.version
    expect((await refused('wideP4', 'POST', `${at}/archive`, { version }, 403)).message).toBe(HOUSE)
    // And every other write of a price: its days, its size surcharges (which would tell its sizes), its breaks by the price's own id.
    const draftOf = async () => (await ok('owner', 'GET', `/sales/price-lists/${theirList.id}`)).list.versions[0] as Json
    const theirDraft = `/sales/price-lists/${theirList.id}/versions/${theirList.versions[0].id}`
    const hidden = (await ok('owner', 'PUT', `${theirDraft}/entries`, { version: (await draftOf()).version, entries: [{ styleId: jacket, colourwayId: null, unitPrice: '450' }] })).entries[0]
    const asUnknown = async (what: string, body: (id: string) => Json, id: string) => {
      const put = async (named: string) => (await refused('wideP4', 'PUT', `${theirDraft}/${what}`, { version: (await draftOf()).version, ...body(named) }, 400)).issues
      const [theirs, none] = [await put(id), await put(newId())]
      expect(theirs, what).toEqual(none)
      expect(JSON.stringify(theirs)).not.toContain('SEED-JKT')
    }
    for (const unitPrice of ['1', null]) await asUnknown('dated-prices', (styleId) => ({ prices: [{ styleId, colourwayId: null, validFrom: null, validTo: null, unitPrice }] }), jacket)
    for (const size of ['54', 'ZZ']) await asUnknown('size-surcharges', (styleId) => ({ surcharges: [{ styleId, size, amount: '15', pct: null }] }), jacket)
    await asUnknown('breaks', (entryId) => ({ breaks: [{ entryId, minQuantity: 10, unitPrice: '1', discountPct: null }] }), hidden.id)
    expect((await ok('owner', 'GET', theirDraft)).entries).toMatchObject([{ styleId: jacket, unitPrice: '450' }])
    await ok('wideP4', 'POST', `/sales/price-lists/${theirList.id}/archive`, { version: (await ok('owner', 'GET', `/sales/price-lists/${theirList.id}`)).list.version })

    // A minimum of a list is for who sees that list.
    const minimum = (priceListId: string) => ({ companyId: companyA, priceListId, productType: 'JACKET', minQuantity: 10, per: 'ORDER', action: 'WARN' })
    const made = (await ok('owner', 'POST', '/sales/minimums', minimum(lists.P1.id), 201)).minimum
    const minimums = async (session: string) => (await ok(session, 'GET', '/sales/minimums')).minimums.map((row: Json) => row.id)
    expect([await minimums('owner'), await minimums('wideP1'), await minimums('wideP4')]).toEqual([[made.id], [made.id], []])
    expect((await call('wideP4', 'GET', `/sales/minimums/${made.id}`)).statusCode).toBe(404)
    expect((await refused('wideP4', 'POST', '/sales/minimums', minimum(lists.P1.id), 400)).issues).toEqual((await refused('wideP4', 'POST', '/sales/minimums', minimum(newId()), 400)).issues)

    // Where a product of the house is used names the lists the reader sees; the kept PDF of a list opens to who sees the list.
    const brand = (value: string | null) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET "brandPartyId" = ${value === null ? 'NULL' : `'${value}'`} WHERE id = '${jacket}'; END $$`)
    const [p1Version] = (await ok('owner', 'GET', `/sales/price-lists/${lists.P1.id}`)).list.versions
    const [file, account] = [newId(), newId()]
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [account, tenant])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storageKey", "storeAccountId", visibility, status, priced, "createdAt", "updatedAt") VALUES ('${file}', '${tenant}', '${companyA}', 'PriceListVersion', '${p1Version.id}', 'DOCUMENT', 'made-up.pdf', 'application/pdf', 3, '${'a'.repeat(64)}', 'made-up/${file}', '${account}', '{OFFICE}', 'AVAILABLE', true, now(), now()); END $$`)
    // A product's own size surcharges count in every list: of a product of no customer they are for who has every customer.
    const surcharge = (session: string, amount: string | null) => call(session, 'PUT', `/sales/styles/${jacket}/size-surcharges`, { surcharges: [{ size: '54', amount, currency: amount === null ? null : 'EUR', pct: null }] })
    expect([(await surcharge('wideP1', '7')).statusCode, (await surcharge('wideP4', '7')).statusCode]).toEqual([200, 404])
    await brand(null)
    try {
      for (const session of ['wideP1', 'wideP4']) {
        const answer = await surcharge(session, '9')
        expect([answer.statusCode, answer.json().error.message], session).toEqual([403, HOUSE])
      }
      expect((await surcharge('owner', null)).statusCode).toBe(200)
      const used = async (session: string) => (await ok(session, 'GET', `/product/styles/${jacket}/where-used`)).whereUsed.groups.find((group: Json) => group.kind === 'PRICE_LISTS').rows.map((row: Json) => row.number)
      expect(await used('wideP1')).toEqual(expect.arrayContaining(['PL-BASE', 'PL-P1']))
      const theirs = await used('wideP4')
      expect([theirs.includes('PL-BASE'), theirs.includes('PL-P1')]).toEqual([true, false])
      const files = async (session: string) => [(await ok(session, 'GET', `/files?recordType=PriceListVersion&recordId=${p1Version.id}`)).files.length, (await call(session, 'GET', `/files/${file}`)).statusCode]
      expect([await files('owner'), await files('wideP1'), await files('wideP4')]).toEqual([[1, 200], [1, 200], [0, 404]])
    } finally {
      await brand(P1)
    }
    await ok('owner', 'DELETE', `/sales/minimums/${made.id}?version=${made.version}`)
    await ok('owner', 'DELETE', `${at}/versions/${draft.id}?version=${priced.version.version}`)
  })

  it('who is kept to some customers changes the lists that price only theirs, and one they made; never the one of the house, nor one that others share', async () => {
    const read = async (id: string) => (await ok('owner', 'GET', `/sales/price-lists/${id}`)).list as Json
    const note = async (session: string, id: string, status = 200) => call(session, 'PATCH', `/sales/price-lists/${id}`, { version: (await read(id)).version, note: `Made-up ${newId()}` }).then((answer) => (expect(answer.statusCode, answer.body).toBe(status), answer.json() as Json))
    const no = async (id: string, words = NOT_THEIRS) => expect((await note('keeperP4', id, 403)).error.message).toBe(words)
    const give = (partyId: string, listId: string | null) => admin('UPDATE "Party" SET "priceListId" = $2 WHERE id = $1', [partyId, listId])
    const made = async (session: string, code: string, more: Json = {}) => (await ok(session, 'POST', '/sales/price-lists', { companyId: companyA, code, name: 'Made-up', kind: 'CONTRACT', ...more }, 201)).list as Json
    // The list of the house, each way to change it; and a new list of the house is not theirs to make.
    await no(lists.BASE.id, HOUSE)
    const base = await read(lists.BASE.id)
    const [version] = base.versions
    const house = async (method: Method, url: string, body: unknown) => expect((await refused('keeperP4', method, `/sales/price-lists${url}`, body, 403)).message, `${method} ${url}`).toBe(HOUSE)
    await house('POST', `/${base.id}/versions`, {})
    await house('POST', `/${base.id}/archive`, { version: base.version })
    await house('POST', `/${base.id}/versions/${version.id}/activate`, { version: version.version })
    await house('PATCH', `/${base.id}/versions/${version.id}`, { version: version.version, validTo: TODAY })
    await house('DELETE', `/${base.id}/versions/${version.id}?version=${version.version}`, undefined)
    await house('PUT', `/${base.id}/versions/${version.id}/entries`, { version: version.version, entries: [{ styleId: newId(), colourwayId: null, unitPrice: '1' }] })
    await house('PUT', `/${base.id}/versions/${version.id}/size-surcharges`, { version: version.version, surcharges: [{ styleId: null, size: '58', amount: '1', pct: null }] })
    await house('POST', '', { companyId: companyB, code: 'PL-HOUSE-4', name: 'Made-up', kind: 'BASE' })
    // The page says it before the press: the list of the house is held and may be given; who keeps every list, or none, reads no reason.
    const held = async (session: string, id: string) => (({ changeHeld, giveHeld }) => [changeHeld, giveHeld])((await ok(session, 'GET', `/sales/price-lists/${id}`)).list)
    expect(await Promise.all(['keeperP4', 'owner', 'sales', 'onlyP4'].map((session) => held(session, base.id)))).toEqual([['EVERY_CUSTOMER', null], [null, null], [null, null], [null, null]])
    // One they made is theirs while nobody has it, and stays theirs with their own customer; another person's is not, while nobody has it.
    const own = await made('keeperP4', 'PL-OWN4')
    await note('keeperP4', own.id)
    const other = await made('owner', 'PL-OTHER')
    await no(other.id)
    expect([await held('keeperP4', own.id), await held('keeperP4', other.id)]).toEqual([[null, null], ['NOT_THEIRS', 'NOT_THEIRS']])
    // Nor is another person's list, while nobody has it, theirs to give: by the list, and by their customer's terms.
    expect((await refused('keeperP4', 'POST', `/sales/price-lists/${other.id}/customers`, { partyIds: [P4] }, 403)).message).toBe(NOT_THEIRS)
    const { version: terms } = (await ok('keeperP4', 'GET', `/parties/${P4}/commercial-terms`)).terms
    expect((await refused('keeperP4', 'PATCH', `/parties/${P4}/commercial-terms`, { version: terms, priceListId: other.id }, 400)).issues).toMatchObject([{ path: 'body/priceListId', message: NOT_THEIRS }])
    try {
      await give(P4, own.id)
      await note('keeperP4', own.id)
      // Another customer gets it too: it is not only theirs any more.
      const before = (await read(lists.P1.id)).id
      await give(P1, own.id)
      await no(own.id)
      await note('owner', own.id)
      await give(P1, before)
      await note('keeperP4', own.id)
      // The same by the terms of one company, until those end.
      const listed = async () => (await ok('onlyP1', 'GET', '/sales/price-lists')).lists.some((row: Json) => row.id === own.id)
      const byTerms = (await ok('owner', 'PUT', `/parties/${P1}/company-terms/${companyA}`, { priceListId: own.id })).terms.companies.find((row: Json) => row.company.id === companyA).terms
      await no(own.id)
      expect(await listed()).toBe(true)
      await ok('owner', 'POST', `/parties/${P1}/company-terms/${companyA}/end`, { version: byTerms.version })
      await note('keeperP4', own.id)
      expect(await listed()).toBe(false)
      // A list of somebody else falls back to it: its prices are theirs too.
      await ok('owner', 'PATCH', `/sales/price-lists/${other.id}`, { version: (await read(other.id)).version, baseListId: own.id })
      await note('keeperP4', own.id)
      await give(P1, other.id)
      await no(own.id)
      await give(P1, before)
      // In a sheet of prices: the same words, at the list.
      const row = (list: string) => ({ key: { list, style: '*', colourway: '*', validFrom: '-' }, values: {} }) as unknown as CheckRow
      const told = (session: string) => database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => priceListImportAdapter.check!(client as never, [row('PL-BASE'), row('PL-OWN4')], { companyId: companyA }, actorOf(SESSIONS[session] as never)))
      const [ofHouse, theirs] = await told('keeperP4')
      expect(ofHouse).toEqual([{ column: 'list', message: HOUSE }])
      for (const words of [HOUSE, NOT_THEIRS]) {
        expect(theirs!.map((issue) => issue.message)).not.toContain(words)
        expect((await told('owner')).flat().map((issue) => issue.message)).not.toContain(words)
      }
      // The minimum quantities: of a list as the list, of no list as the one of the house.
      const minimum = (listId: string | null) => ({ companyId: companyA, priceListId: listId, productType: 'JACKET', minQuantity: 7, per: 'ORDER', action: 'WARN' })
      const rule = async (listId: string | null) => (await ok('owner', 'POST', '/sales/minimums', minimum(listId), 201)).minimum as Json
      const [everybodys, p1s, p4s] = [await rule(null), await rule(lists.P1.id), await rule(own.id)]
      const seen = (await ok('keeperP4', 'GET', '/sales/minimums')).minimums.map((entry: Json) => entry.id)
      expect([everybodys, p1s, p4s].map((entry) => seen.includes(entry.id))).toEqual([true, false, true])
      expect((await refused('keeperP4', 'GET', `/sales/minimums/${p1s.id}`, undefined, 404)).message).toBe((await refused('keeperP4', 'GET', `/sales/minimums/${newId()}`, undefined, 404)).message)
      await refused('keeperP4', 'PATCH', `/sales/minimums/${p1s.id}`, { version: p1s.version, minQuantity: 8 }, 404)
      expect((await refused('keeperP4', 'PATCH', `/sales/minimums/${everybodys.id}`, { version: everybodys.version, minQuantity: 8 }, 403)).message).toBe(HOUSE)
      expect((await refused('keeperP4', 'POST', '/sales/minimums', { ...minimum(null), per: 'LINE' }, 403)).message).toBe(HOUSE)
      const changed = (await ok('keeperP4', 'PATCH', `/sales/minimums/${p4s.id}`, { version: p4s.version, minQuantity: 8 })).minimum
      expect(changed.minQuantity).toBe(8)
      // Moved to a list that is not theirs, or onto everybody: refused as well.
      const same = async (priceListId: string) => (await refused('keeperP4', 'PATCH', `/sales/minimums/${p4s.id}`, { version: changed.version, priceListId }, 400)).issues
      expect(await same(lists.P1.id)).toEqual(await same(newId()))
      for (const priceListId of [null, lists.BASE.id]) expect((await refused('keeperP4', 'PATCH', `/sales/minimums/${p4s.id}`, { version: changed.version, priceListId }, 403)).message).toBe(HOUSE)
      for (const entry of [everybodys, p1s, p4s]) await admin('DELETE FROM "MoqRule" WHERE id = $1', [entry.id])
    } finally {
      await give(P1, lists.P1.id)
      await give(P4, null)
      await admin(`UPDATE "PriceList" SET status = 'ARCHIVED', "baseListId" = NULL WHERE id = ANY($1)`, [[own.id, other.id]])
    }
  })

  it('N33: the filter bar — whose list it is inside the reader\'s own customers, the state per row, the tiles without the state', async () => {
    const codes = async (session: string, f: string) => (await ok(session, 'GET', `/sales/price-lists?f=${encodeURIComponent(f)}`)).lists.map((row: Json) => row.code)
    expect(await codes('sales', `customer:${P1}`)).toEqual(['PL-P1'])
    expect(await codes('sales', 'state:DRAFT,IN_FORCE;kind:CUSTOMER')).toEqual(['PL-P1'])
    expect(await codes('sales', 'validUntil:none;state:IN_FORCE')).toEqual(['PL-BASE', 'PL-P1'])
    expect((await ok('sales', 'GET', '/sales/price-lists?f=state:DRAFT')).tiles).toEqual((await ok('sales', 'GET', '/sales/price-lists')).tiles)
    // Limited to P4: P1's name is no choice, and asking for P1 tells nothing.
    const choices = async (session: string) => (await ok(session, 'GET', `/list-filters/sales.price-lists/customer?picked=${P1}`)).choices.map((choice: Json) => choice.value)
    expect(await choices('sales')).toEqual([P1])
    expect(await choices('onlyP4')).toEqual([])
    expect(await codes('onlyP4', `customer:${P1}`)).toEqual([])
    expect((await refused('sales', 'GET', '/sales/price-lists?f=state:LOST', undefined, 400)).message).toBeTruthy()
  })
})

let quote: Json
const quoteUrl = (id: string) => `/sales/quotes/${id}`
const addLine = async (session: string, body: Json) => {
  quote = (await ok(session, 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, ...body }, 201)).quote
  return quote.lines.at(-1)
}
const grid = (rows: [string, number][]) => rows.map(([size, quantity]) => ({ size, quantity }))

describe("a quote takes the customer's terms and reads its list prices", () => {
  // B-CP-011: the quotes whose prices are read are the Owner's; a Sales worker's quote takes the list's prices unseen.
  it("is made with P1's terms (printed in its language), the deposit they ask and its list version", async () => {
    quote = (await ok('owner', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    const p1v1 = lists.P1.versions[0]
    expect(quote.current).toMatchObject({
      paymentTermsId: terms.DEP10.id,
      paymentTerms: "30% all'ordine, saldo prima della spedizione",
      depositPct: '30',
      depositKind: 'ACCONTO',
      priceList: { listId: lists.P1.id, code: 'PL-P1', versionId: p1v1.id, revision: 1 },
      // Nothing quoted yet: 1,000.00 short of P1's minimum order.
      belowMinimum: { minimum: 100_000, short: 100_000 },
    })
    // B-CP-011: Sales reads the same terms and list version, not what is short of the minimum (a price).
    const bySales = (await ok('sales', 'GET', quoteUrl(quote.id))).quote.current
    expect(bySales).toMatchObject({ paymentTermsId: terms.DEP10.id, depositPct: '30', priceList: { code: 'PL-P1', revision: 1 } })
    expect(bySales).not.toHaveProperty('belowMinimum')
    const english = (await ok('owner', 'PATCH', quoteUrl(quote.id), { version: quote.version, language: 'en' })).quote
    expect(english.current).toMatchObject({ language: 'en', paymentTerms: '30% with the order, the balance before shipping' })
    quote = (await ok('owner', 'PATCH', quoteUrl(quote.id), { version: english.version, language: 'it' })).quote
  })

  it("prices a line from the list: the colourway's own price, else the style's in the list it falls back to", async () => {
    const red = await addLine('owner', { styleId: jacket, colourwayId: RED, sizes: grid([['50', 1], ['52', 3], ['54', 2]]) })
    expect(red).toMatchObject({ listUnitPrice: '430', unitPrice: '430', netAmount: 6 * 43_000 })
    const black = await addLine('owner', { styleId: jacket, colourwayId: BLK, sizes: grid([['52', 2]]) })
    expect(black).toMatchObject({ listUnitPrice: '450', unitPrice: '450', netAmount: 90_000 })
    const discounted = await addLine('owner', { styleId: jacket, colourwayId: BLK, sizes: grid([['54', 1]]), discountPct: '10' })
    expect(discounted).toMatchObject({ listUnitPrice: '450', unitPrice: '405', discountPct: '10' })
    // A hand price keeps the list price beside it (the discount rule reads it).
    const byHand = await addLine('owner', { styleId: jacket, colourwayId: RED, sizes: grid([['50', 1]]), unitPrice: '400' })
    expect(byHand).toMatchObject({ listUnitPrice: '430', unitPrice: '400' })
    expect(quote.current.belowMinimum).toBeNull()
    // A line at its list price that changes colour moves to the new colour's list price.
    const moved = (await ok('owner', 'PATCH', `${quoteUrl(quote.id)}/lines/${red.id}`, { version: quote.version, colourwayId: BLK })).quote
    quote = moved
    expect(moved.lines.find((line: Json) => line.id === red.id)).toMatchObject({ listUnitPrice: '450', unitPrice: '450' })
    // B-CP-011: a Sales worker reads the lines without a price and sends neither a hand price nor a discount (the price grain).
    for (const line of (await ok('sales', 'GET', quoteUrl(quote.id))).quote.lines) for (const field of ['listUnitPrice', 'unitPrice', 'netAmount', 'discountPct']) expect(line).not.toHaveProperty(field)
    await refused('sales', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: RED, sizes: grid([['50', 1]]), unitPrice: '400' }, 403)
    await refused('sales', 'POST', `${quoteUrl(quote.id)}/lines`, { version: quote.version, styleId: jacket, colourwayId: BLK, sizes: grid([['54', 1]]), discountPct: '10' }, 403)
  })

  it('keeps its list version when the next one goes live; a new quote takes the new one', async () => {
    // B-CP-011: the next version is the Owner's (was Sales').
    const draft = (await ok('owner', 'POST', `/sales/price-lists/${lists.P1.id}/versions`, { note: 'Next season' }, 201)).version
    expect(draft).toMatchObject({ revision: 2, status: 'DRAFT', entries: 1 })
    const raised = await ok('owner', 'PUT', `/sales/price-lists/${lists.P1.id}/versions/${draft.id}/entries`, { version: draft.version, entries: [{ styleId: jacket, colourwayId: RED, unitPrice: '445' }, { styleId: jacket, colourwayId: null, unitPrice: '440' }] })
    const compared = await ok('owner', 'GET', `/sales/price-lists/${lists.P1.id}/versions/${draft.id}/compare?with=${lists.P1.versions[0].id}`)
    expect(compared).toMatchObject({ changed: 2, rows: [{ colourwayId: null, before: null, after: '440', change: 'ADDED' }, { colourwayId: RED, before: '430', after: '445', change: 'CHANGED', changePct: '3.49' }] })
    // One draft at a time.
    expect((await refused('owner', 'POST', `/sales/price-lists/${lists.P1.id}/versions`, {}, 409)).message).toBe('Version 2 is a draft already: edit its prices, or delete it first.')
    const live = await ok('owner', 'POST', `/sales/price-lists/${lists.P1.id}/versions/${draft.id}/activate`, { version: raised.version.version, validFrom: TODAY })
    expect(live).toMatchObject({ version: { revision: 2, status: 'ACTIVE', validFrom: TODAY, validTo: null }, ended: { revision: 1, validTo: YESTERDAY } })
    const record = (await ok('owner', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
    expect(record.versions.map((version: Json) => [version.revision, version.status, version.validFrom, version.validTo])).toEqual([[2, 'ACTIVE', TODAY, null], [1, 'ACTIVE', `${YEAR}-01-01`, YESTERDAY]])
    // An active version's start is fixed; its end never reaches into the next version.
    await refused('owner', 'PATCH', `/sales/price-lists/${lists.P1.id}/versions/${record.versions[1].id}`, { version: record.versions[1].version, validFrom: `${YEAR}-02-01` }, 409)
    // The open quote keeps version 1: red at 430.
    const kept = await addLine('owner', { styleId: jacket, colourwayId: RED, sizes: grid([['52', 1]]) })
    expect(kept).toMatchObject({ listUnitPrice: '430' })
    expect(quote.current.priceList).toMatchObject({ revision: 1 })
    // B-CP-011: a new quote by a Sales worker takes the new version; its lines take the list's prices unseen (the Owner reads them).
    const fresh = (await ok('sales', 'POST', '/sales/quotes', { companyId: companyA, partyId: P1 }, 201)).quote
    expect(fresh.current.priceList).toMatchObject({ revision: 2 })
    quote = fresh
    const redLine = await addLine('sales', { styleId: jacket, colourwayId: RED, sizes: grid([['52', 1]]) })
    const blackLine = await addLine('sales', { styleId: jacket, colourwayId: BLK, sizes: grid([['52', 1]]) })
    for (const line of [redLine, blackLine]) for (const field of ['listUnitPrice', 'unitPrice']) expect(line).not.toHaveProperty(field)
    const priced = (await ok('owner', 'GET', quoteUrl(quote.id))).quote.lines as Json[]
    expect(priced.find((line) => line.id === redLine.id)).toMatchObject({ listUnitPrice: '445' })
    expect(priced.find((line) => line.id === blackLine.id)).toMatchObject({ listUnitPrice: '440' })
  })

  it("prices a consumer's quote from the company's base list, VAT included", async () => {
    quote = (await ok('owner', 'POST', '/sales/quotes', { companyId: companyA, partyId: P4 }, 201)).quote // B-CP-011: the Owner's (prices read)
    expect(quote.current).toMatchObject({ priceBasis: 'GROSS', paymentTermsId: null, priceList: { code: 'PL-BASE' } })
    // 450 net at 22% VAT.
    expect(await addLine('owner', { styleId: jacket, colourwayId: BLK, sizes: grid([['52', 1]]) })).toMatchObject({ listUnitPrice: '549', unitPrice: '549' })
  })

  it("fixes the rules of terms in use, never their names", async () => {
    const current = (await ok('finance', 'GET', `/sales/payment-terms/${terms.DEP10.id}`)).terms
    const fixed = await refused('finance', 'PATCH', `/sales/payment-terms/${terms.DEP10.id}`, { version: current.version, instalments: [{ sharePct: '40', from: 'ORDER', days: 10 }, { sharePct: '60', from: 'BEFORE_SHIPPING', days: 0 }] }, 409)
    expect(fixed.message).toMatch(/^DEP10 is used by 2 quote versions and 0 orders: its payment method, instalments and early-payment discount stay as they are/)
    const renamed = (await ok('finance', 'PATCH', `/sales/payment-terms/${terms.DEP10.id}`, { version: current.version, name: "Acconto 30% all'ordine, saldo prima della spedizione" })).terms
    expect(renamed).toMatchObject({ name: "Acconto 30% all'ordine, saldo prima della spedizione", version: current.version + 1, instalments: current.instalments })
  })
})

describe('a customer\'s list with its "From" day (B-W2b-16: PartyPriceListAssignment)', () => {
  it('the Customers tab says since when; the history row follows every change of the list, one change a day', async () => {
    const record = (await ok('sales', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
    // P1 got PL-P1 today through its commercial terms: its open row says so.
    expect(record.customers).toEqual([expect.objectContaining({ id: P1, code: 'SEED-C1', from: TODAY, fromSource: 'ROW' })])
    expect(await admin(`SELECT "priceListId", "validFrom"::text AS "validFrom", "validTo" FROM "PartyPriceListAssignment" WHERE "partyId" = $1`, [P1])).toEqual([{ priceListId: lists.P1.id, validFrom: TODAY, validTo: null }])
    // A second change on the same day is refused in words (the history keeps one list per day); a later day too.
    // B-CP-011: giving a list to customers is the Owner's (pricelists.manage); a Sales worker is refused.
    await refused('sales', 'POST', `/sales/price-lists/${lists.BASE.id}/customers`, { partyIds: [P1] }, 403)
    const again = await refused('owner', 'POST', `/sales/price-lists/${lists.BASE.id}/customers`, { partyIds: [P1] }, 409)
    expect(again.issues).toMatchObject([{ path: 'body/validFrom', message: `SEED-C1 has had PL-P1 since ${TODAY}: a customer's list changes at most once a day (its history keeps one list per day). Give the new list from ${addDays(TODAY, 1)}.` }])
    expect((await refused('owner', 'POST', `/sales/price-lists/${lists.BASE.id}/customers`, { partyIds: [P1], validFrom: addDays(TODAY, 3) }, 400)).issues[0].path).toBe('body/validFrom')
  })

  it('a customer given its list before W2b has no row: the tab says no day; the first change writes the missing row, then ends it', async () => {
    // Planted as a W2a write left it: the list on the party, no history row, no audit row.
    await admin(`UPDATE "Party" SET "priceListId" = $2 WHERE id = $1`, [P4, lists.P1.id])
    const record = (await ok('sales', 'GET', `/sales/price-lists/${lists.P1.id}`)).list
    expect(record.customers.find((row: Json) => row.id === P4)).toMatchObject({ from: null, fromSource: null })
    const removed = (await ok('owner', 'POST', `/sales/price-lists/${lists.P1.id}/customers/remove`, { partyIds: [P4] })).list // B-CP-011: the Owner's (pricelists.manage)
    expect(removed.customers.map((row: Json) => row.id)).toEqual([P1])
    const rows = await admin(`SELECT "priceListId", "validFrom"::text AS "validFrom", "validTo"::text AS "validTo" FROM "PartyPriceListAssignment" WHERE "partyId" = $1`, [P4])
    expect(rows).toHaveLength(1)
    // Written from the day the customer was made (no audit row), ended the day before today (today when made today).
    expect(rows[0]).toMatchObject({ priceListId: lists.P1.id, validTo: rows[0]!.validFrom === TODAY ? TODAY : YESTERDAY })
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action LIKE 'priceLists.assign%' ORDER BY at, id`, [P4])).toEqual([{ action: 'priceLists.assignmentBackfilled' }, { action: 'priceLists.assign' }])
  })
})
