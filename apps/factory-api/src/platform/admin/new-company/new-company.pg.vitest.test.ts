import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { START_KINDS } from '@nexus/factory-domain/numbering/start'
import { USUAL_PLACES } from '@nexus/factory-domain/inventory/locations/usual'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedInventory } from '../../../../../../packages/factory-db/seed/inventory'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * A second company from one window, with the app's real routes on a throwaway PostgreSQL 17 database and the roles as their templates are:
 *   1. one press makes it whole, and it takes an order at once; the Administrator's leaves out what is not theirs, and says so;
 *   2. nothing private of the first company is in it: no words of its papers, no picture, no account, no address, no footer, no people;
 *   3. what is still missing is said, each part only to who may read it;
 *   4. the way back: put away in one press with its site, open again with exactly that site; refused, with names, while an order is open.
 * Made-up names. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/new-company`.
 */

let h: Harness
let app: FastifyInstance

const NS = 'new-company'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const FIRST = idIn('company:A')
type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const one = async (sql: string, values: unknown[] = []): Promise<Json> => (await admin(sql, values))[0]!

const actor = Object.fromEntries(['owner', 'admin', 'finance', 'firstOnly', 'reader'].map((who) => [who, newId()])) as Record<string, string>
const held = (key: string): Permission[] => {
  const role = templateOf(key)!
  return [...role.permissions, ...role.grains.map((grain) => `money.${grain}` as Permission)]
}
const office = (who: string, permissions: Permission[], reach: Partial<Pick<Grant, 'companies'>> = {}): SessionContext => ({ audience: 'office', tenantId: T, actorId: actor[who]!, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all', ...reach }] })
const SESSIONS: Record<string, SessionContext> = {
  owner: office('owner', held('owner')),
  admin: office('admin', held('admin')),
  finance: office('finance', held('finance')),
  firstOnly: office('firstOnly', held('owner'), { companies: [FIRST] }),
  reader: office('reader', ['companies.view']),
}

const call = (who: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': who }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(who: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await call(who, method, url, payload)
  expect(answer.statusCode, answer.body.slice(0, 900)).toBe(status)
  return answer.json()
}
async function refused(who: string, method: 'GET' | 'POST', url: string, payload: unknown, status: number): Promise<Json> {
  const answer = await call(who, method, url, payload)
  expect(answer.statusCode, answer.body.slice(0, 900)).toBe(status)
  return answer.json().error
}

/** Words of the first company that must never be seen in another one. */
const SECRETS = { street: 'Via dei Segreti Finti 9', iban: 'IT60X0542811101000000123456', footer: 'Foot of the first company', words: 'Only the first company says this', boss: 'Seed Boss of the first' }
const NEW = { name: 'Seed B', country: 'PK', kind: 'PLANT', street: '12 Mill Road', postalCode: '51310', city: 'Sialkot', taxNumber: null, starts: [{ kind: 'INVOICE', startValue: 1 }, { kind: 'DDT', startValue: 41 }] }
let made: Json
let away: Json
let orderNumber = ''

beforeAll(async () => {
  h = await startHarness('new_company')
  await seedCore({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS })
  await seedInventory({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  for (const [who, id] of Object.entries(actor)) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, T, `${who.toLowerCase()}@seed.example`, `Seed ${who}`])
  // The first company as a company in use is: an address, an account, foot words, a colour, and a look with words of its own.
  await admin(`UPDATE "Company" SET address = $2, "bankAccountHolder" = 'Seed A', iban = $3, "documentFooter" = $4, "createdAt" = '2020-01-01' WHERE id = $1`, [FIRST, JSON.stringify({ line1: SECRETS.street, postalCode: '20121', city: 'Milano', country: 'IT' }), SECRETS.iban, SECRETS.footer])
  const draft = (await ok('owner', 'POST', '/documents/looks', { companyId: FIRST, ready: 'BAND' }, 201)).look
  const words = { id: 'own1', cells: [{ at: 0, span: 12, thing: { id: 'own1a', kind: 'text', words: { it: SECRETS.words, en: `${SECRETS.words}. ${SECRETS.boss}` }, size: 9, bold: false, italic: false, ink: 'TEXT' } }] }
  const saved = (await ok('owner', 'PUT', `/documents/looks/${draft.id}`, { version: draft.version, design: { ...draft.design, letters: 'BOOK', colour: '#7a1f1f', top: [words, ...draft.design.top] } })).look
  await ok('owner', 'POST', `/documents/looks/${draft.id}/use`, { version: saved.version, papers: ['INVOICE', 'QUOTE'] })
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('before the press', () => {
  it('the window knows what the app works out, and what this person may make', async () => {
    const owner = await ok('owner', 'GET', '/org/new-company')
    expect(owner).toMatchObject({ beside: { id: FIRST, currency: 'EUR', looks: 1 }, numbers: START_KINDS.length, places: USUAL_PLACES.length, may: { numbers: true, places: true, looks: true } })
    expect((await ok('admin', 'GET', '/org/new-company')).may).toEqual({ numbers: false, places: false, looks: true })
  })

  it('only over every company, and with the right to make sites', async () => {
    for (const who of ['finance', 'firstOnly', 'reader']) {
      await refused(who, 'GET', '/org/new-company', undefined, 403)
      await refused(who, 'POST', '/org/new-company', NEW, 403)
    }
  })

  it('a tax number that cannot be right is said before anything is made; so is a code that is taken', async () => {
    const before = await one('SELECT count(*)::int AS n FROM "Company"')
    expect((await refused('owner', 'POST', '/org/new-company', { ...NEW, country: 'IT', taxNumber: '12345670008' }, 400)).issues[0].path).toBe('body/taxNumber')
    expect((await refused('owner', 'POST', '/org/new-company', { ...NEW, country: 'IT', postalCode: '' }, 400)).issues[0].path).toBe('body/postalCode')
    const taken = (await one('SELECT code FROM "Company" WHERE id = $1', [FIRST])).code
    expect((await refused('owner', 'POST', '/org/new-company', { ...NEW, code: taken }, 409)).issues[0].path).toBe('body/code')
    expect(await one('SELECT count(*)::int AS n FROM "Company"')).toEqual(before)
  })
})

describe('one press', () => {
  it('makes the company, its site, its numbers, places, work centres, help calls and looks', async () => {
    made = await ok('owner', 'POST', '/org/new-company', NEW, 201)
    expect(made).toMatchObject({ company: { name: 'Seed B' }, site: { name: 'Seed B, Sialkot', kind: 'PLANT' }, made: { numbers: START_KINDS.length, places: USUAL_PLACES.length, looks: 1 }, left: [] })
    expect(made.company.code).toMatch(/^SB\d?$/)
    expect(made.site.code.startsWith(made.company.code)).toBe(true)
    expect(await one('SELECT "legalName", country, currency, timezone, locale, "vatNumber", iban, "documentFooter", address FROM "Company" WHERE id = $1', [made.company.id])).toEqual({
      legalName: 'Seed B', country: 'PK', currency: 'EUR', timezone: 'Asia/Karachi', locale: 'en', vatNumber: null, iban: null, documentFooter: null, address: { line1: '12 Mill Road', line2: null, postalCode: '51310', city: 'Sialkot', province: null, country: 'PK' },
    })
    expect(await one(`SELECT "startValue"::int AS first, "nextValue"::int AS next FROM "NumberSeries" WHERE "companyId" = $1 AND kind = 'DDT'`, [made.company.id])).toEqual({ first: 41, next: 41 })
    const kinds = await admin(`SELECT DISTINCT "workCentreKind"::text AS kind FROM "Department" WHERE status = 'ACTIVE' AND "companyId" IS NULL AND "workCentreKind" <> 'SUBCONTRACT'`)
    expect(made.made.workCentres).toBe(kinds.length)
    expect(await one('SELECT count(*)::int AS n FROM "WorkCentre" WHERE "siteId" = $1', [made.site.id])).toEqual({ n: kinds.length })
    expect((await one('SELECT count(*)::int AS n FROM "HelpCallType" WHERE "siteId" = $1', [made.site.id])).n).toBe(made.made.helpCalls)
    // Work centres of the other plants are left alone.
    expect(await admin(`SELECT DISTINCT "companyId" FROM "AuditLog" WHERE action = 'org.createWorkCentre' AND "requestId" = (SELECT "requestId" FROM "AuditLog" WHERE action = 'org.newCompany' AND "recordId" = $1)`, [made.company.id])).toEqual(kinds.length > 0 ? [{ companyId: made.company.id }] : [])
  })

  it('dresses its papers like the first company’s: the same letters, colour and papers, and none of its words', async () => {
    const [look] = await admin('SELECT design, papers, scope::text AS scope, "usedAt" IS NOT NULL AS used FROM "DocumentLook" WHERE "companyId" = $1', [made.company.id])
    expect(look).toMatchObject({ scope: 'EVERYBODY', used: true, papers: expect.arrayContaining(['INVOICE', 'QUOTE']), design: { letters: 'BOOK', colour: '#7a1f1f', style: 'BAND' } })
    const page = await ok('owner', 'GET', `/documents/looks?companyId=${made.company.id}`)
    expect(page.inUse).toHaveLength(1)
  })

  it('has nothing private of the first company anywhere in its own rows', async () => {
    const tables = (await admin(`SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'companyId' AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE')`)).map((row) => row.name as string)
    let seen = 0
    for (const table of [...tables, 'Company']) {
      const rows = await admin(`SELECT to_jsonb(t)::text AS row FROM "${table}" t WHERE ${table === 'Company' ? 'id' : '"companyId"'} = $1`, [made.company.id])
      seen += rows.length
      for (const { row } of rows) for (const secret of Object.values(SECRETS)) expect(row, table).not.toContain(secret)
      // Nor a row that points at the first company.
      for (const { row } of rows) expect(row, table).not.toContain(FIRST)
    }
    expect(seen).toBeGreaterThan(START_KINDS.length)
  })

  it('takes a quote and an order at once', async () => {
    const start = await ok('owner', 'GET', `/org/companies/${made.company.id}/start`)
    expect(start.takesOrders).toBe(true)
    const party = await one(`SELECT id FROM "Party" WHERE "companyId" IS NULL AND status = 'ACTIVE' AND 'CUSTOMER' = ANY(roles) ORDER BY code LIMIT 1`)
    const quote = (await ok('owner', 'POST', '/sales/quotes', { companyId: made.company.id, partyId: party.id }, 201)).quote
    expect(quote.number).toMatch(/^QT-/)
    const style = await one(`SELECT s.id AS style, c.id AS colourway, (SELECT v.size FROM "Variant" v WHERE v."styleId" = s.id AND v."colourwayId" = c.id LIMIT 1) AS size FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id WHERE EXISTS (SELECT 1 FROM "Variant" v WHERE v."colourwayId" = c.id) LIMIT 1`)
    const order = (await ok('owner', 'POST', '/sales/orders/manual', { companyId: made.company.id, partyId: party.id, lines: [{ styleId: style.style, colourwayId: style.colourway, sizes: [{ size: style.size, quantity: 2 }], unitPrice: '100' }] }, 201)).order
    expect(order.number).toMatch(/^SO-/)
    orderNumber = order.number
  })
})

describe('what is still missing', () => {
  it('is said with who may repair it; nothing of an e-invoice is asked of a company outside Italy', async () => {
    const start = await ok('owner', 'GET', `/org/companies/${made.company.id}/start`)
    expect(start).toMatchObject({ company: { name: 'Seed B', country: 'PK', status: 'ACTIVE' }, numbers: { missing: 0, may: true }, papers: { missing: ['vatNumber'], may: true }, invoices: { missing: [] }, bank: { set: false, may: true }, mail: 'NONE', letter: { set: false, may: true }, portalTerms: { set: false, may: true }, workers: 0 })
  })

  it('a person reads only the parts of their rights', async () => {
    expect(await ok('reader', 'GET', `/org/companies/${made.company.id}/start`)).toMatchObject({ takesOrders: true, numbers: null, bank: null, mail: null, letter: null, portalTerms: null, workers: null, papers: { may: false }, putAway: { may: false, standing: [] } })
    await refused('firstOnly', 'GET', `/org/companies/${made.company.id}/start`, undefined, 404)
  })

  it('an account outside the SEPA countries can be kept (Pakistan’s example of the registry)', async () => {
    const { version } = await ok('owner', 'GET', `/companies/${made.company.id}/bank-details`)
    const { bankDetailsOf } = await import('@nexus/factory-domain/sales/deposits/bank')
    const bank = bankDetailsOf({ accountHolder: 'Seed B', iban: 'PK36 SCBL 0000 0011 2345 6702', bic: null, bankName: null })
    if (!('value' in bank)) throw new Error('refused')
    // The route asks a fresh code; the rule of the table is what is tried here.
    await admin(`UPDATE "Company" SET "bankAccountHolder" = $2, iban = $3 WHERE id = $1 AND version = $4`, [made.company.id, bank.value!.accountHolder, bank.value!.iban, version])
    expect((await ok('owner', 'GET', `/org/companies/${made.company.id}/start`)).bank).toEqual({ set: true, may: true })
  })
})

describe('the Administrator, who does not keep the numbers', () => {
  it('makes a company without them and is told; the Owner’s “Fill in” makes the rest', async () => {
    away = await ok('admin', 'POST', '/org/new-company', { ...NEW, name: 'Seed Warehouse Works', kind: 'WAREHOUSE', city: 'Lahore' }, 201)
    expect(away).toMatchObject({ company: { code: 'SWW' }, made: { numbers: 0, places: 0, workCentres: 0, departments: 0, looks: 1 }, left: ['numbers', 'places'] })
    expect(await ok('admin', 'GET', `/org/companies/${away.company.id}/start`)).toMatchObject({ takesOrders: true, lawNumbers: 'MISSING', numbers: { missing: START_KINDS.length, may: false } })
    // Who can finish it is named, by their live roles: who keeps numbers at this company, never one of another company or one who left.
    const role = newId()
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'number-keeper', 'Number keeper (test)', $3, false)`, [role, T, ['numbering.manage', 'companies.view']])
    // Who keeps numbers and may not open the company, or keeps them for one customer or one site only, is not the one to ask.
    const blind = newId()
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'number-keeper-blind', 'Number keeper without companies (test)', $3, false)`, [blind, T, ['numbering.manage']])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom") VALUES ($1, $2, $3, $4, true, now() - interval '1 day')`, [newId(), T, actor.reader, blind])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "siteIds", "validFrom") VALUES ($1, $2, $3, $4, true, $5, now() - interval '1 day')`, [newId(), T, actor.firstOnly, role, [made.site.id]])
    const given = (who: string, all: boolean, companies: string[], ended = false) =>
      admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom", "endedAt") VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 day', $7)`, [newId(), T, actor[who], role, all, companies, ended ? new Date() : null])
    await given('finance', true, [])
    await given('firstOnly', false, [FIRST])
    await given('reader', true, [], true)
    const whoOf = async (as: string) => (await ok(as, 'GET', `/org/companies/${away.company.id}/start`)).who
    expect((await whoOf('admin')).numbers).toEqual([{ id: actor.finance, name: 'Seed finance' }])
    expect(await whoOf('owner')).toEqual({ numbers: [], places: [], looks: [], bank: [], notices: [], basis: [] })
    expect((await whoOf('reader')).numbers).toEqual([])
    await ok('owner', 'POST', '/admin/setup/fill', { numbers: [{ companyId: away.company.id, starts: [{ kind: 'INVOICE', startValue: 1 }, { kind: 'DDT', startValue: 1 }] }] })
    expect(await ok('admin', 'GET', `/org/companies/${away.company.id}/start`)).toMatchObject({ takesOrders: true, lawNumbers: 'THERE' })
    // Orders whose series a person closed get no number: that company takes none.
    await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "companyId" = $1 AND kind = 'SALES_ORDER'`, [away.company.id])
    expect(await ok('admin', 'GET', `/org/companies/${away.company.id}/start`)).toMatchObject({ takesOrders: false, lawNumbers: 'THERE' })
    await admin(`UPDATE "NumberSeries" SET status = 'ACTIVE' WHERE "companyId" = $1 AND kind = 'SALES_ORDER'`, [away.company.id])
    // The delivery notes closed by a person: "Fill in" makes only what never was, so it is no way out and is not offered.
    await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "companyId" = $1 AND kind = 'DDT'`, [away.company.id])
    expect(await ok('admin', 'GET', `/org/companies/${away.company.id}/start`)).toMatchObject({ takesOrders: true, lawNumbers: 'CLOSED' })
    await admin(`UPDATE "NumberSeries" SET status = 'ACTIVE' WHERE "companyId" = $1 AND kind = 'DDT'`, [away.company.id])
  })
})

describe('the way back', () => {
  const start = async (who: string, id: string) => ok(who, 'GET', `/org/companies/${id}/start`)

  it('puts away the company and its site in one press; they leave the lists; opened again both are back', async () => {
    const { version } = (await start('admin', away.company.id)).company
    const gone = await ok('admin', 'POST', `/org/companies/${away.company.id}/put-away`, { version })
    expect(gone).toMatchObject({ company: { status: 'ARCHIVED' }, sites: 1 })
    expect((await ok('owner', 'GET', '/org/companies')).companies.map((row: Json) => row.id)).not.toContain(away.company.id)
    expect(await start('admin', away.company.id)).toMatchObject({ takesOrders: false, company: { status: 'ARCHIVED' }, sites: [{ status: 'ARCHIVED' }] })
    await refused('admin', 'POST', `/org/companies/${away.company.id}/put-away`, { version: gone.company.version }, 409)
    const back = await ok('admin', 'POST', `/org/companies/${away.company.id}/open-again`, { version: gone.company.version })
    expect(back).toMatchObject({ company: { status: 'ACTIVE' }, sites: 1 })
    expect(await one('SELECT status::text AS status FROM "Site" WHERE id = $1', [away.site.id])).toEqual({ status: 'ACTIVE' })
  })

  it('a site that was closed before stays closed', async () => {
    const second = (await ok('owner', 'POST', '/org/sites', { companyId: away.company.id, code: 'OLD1', name: 'Seed old site', kind: 'OFFICE' }, 201)).site
    await ok('owner', 'PATCH', `/org/sites/${second.id}`, { version: second.version, status: 'ARCHIVED' })
    const gone = await ok('owner', 'POST', `/org/companies/${away.company.id}/put-away`, { version: (await start('owner', away.company.id)).company.version })
    await ok('owner', 'POST', `/org/companies/${away.company.id}/open-again`, { version: gone.company.version })
    expect(await one('SELECT status::text AS status FROM "Site" WHERE id = $1', [second.id])).toEqual({ status: 'ARCHIVED' })
  })

  it('refused while an order is open: it says which, to who may read orders', async () => {
    const { company, putAway } = await start('owner', made.company.id)
    expect(putAway).toMatchObject({ may: true, last: false })
    const order = putAway.standing.find((row: Json) => row.what === 'orders')
    expect(order).toMatchObject({ count: 1, names: [orderNumber] })
    const no = await refused('owner', 'POST', `/org/companies/${made.company.id}/put-away`, { version: company.version }, 409)
    expect(no.issues.find((issue: Json) => issue.path === 'standing/orders').message).toContain(orderNumber)
    // The Administrator keeps companies and reads no orders: the count, never the number.
    if (!held('admin').includes('orders.view')) expect((await start('admin', made.company.id)).putAway.standing.find((row: Json) => row.what === 'orders')).toEqual({ what: 'orders', count: 1, names: [] })
    await refused('finance', 'POST', `/org/companies/${made.company.id}/put-away`, { version: company.version }, 403)
  })

  it('goods on a shelf, a place of work and a worker keep it open too', async () => {
    const standing = (await start('owner', FIRST)).putAway.standing as Json[]
    expect(standing.map((row) => row.what)).toEqual(expect.arrayContaining(['stock', 'stations']))
    expect(standing.find((row) => row.what === 'stock')!.names.length).toBeGreaterThan(0)
    await admin(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName") VALUES ($1, $2, $3, $4, 'Seed Worker')`, [newId(), T, made.company.id, made.site.id])
    const next = await start('owner', made.company.id)
    expect(next.workers).toBe(1)
    expect(next.putAway.standing.find((row: Json) => row.what === 'workers')).toEqual({ what: 'workers', count: 1, names: ['Seed Worker'] })
  })

  it('a supplier’s bill, work at a workshop, a return and a draft keep it open too: none of them may go out of sight', async () => {
    const standing = async (id: string) => Object.fromEntries((await start('owner', id)).putAway.standing.map((row: Json) => [row.what, row]))
    const first = await standing(FIRST)
    const OPEN: Array<[string, string, string]> = [
      ['supplierInvoices', 'SupplierInvoice', `status IN ('RECEIVED', 'APPROVED', 'DISPUTED')`],
      ['outsideWork', 'SubcontractOrder', `status NOT IN ('CLOSED', 'CANCELLED')`],
      ['returns', 'ReturnAuthorisation', `status IN ('REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED')`],
      ['draftInvoices', 'Invoice', `status = 'DRAFT'`],
      ['customerOrders', 'PortalOrderRequest', `status = 'SENT'`],
      ['requests', 'Inquiry', `status IN ('NEW', 'ASSIGNED', 'NEED_INFO')`],
      ['complaints', 'Complaint', `status <> 'CLOSED'`],
      ['quotes', 'Quote', `status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT')`],
    ]
    for (const [what, table, where] of OPEN) expect(first[what]?.count ?? 0, what).toBe((await admin(`SELECT count(*)::int AS n FROM "${table}" WHERE "companyId" = $1 AND ${where}`, [FIRST]))[0]!.n)
    expect(OPEN.filter(([what]) => first[what]).length, 'the made-up world has some of them').toBeGreaterThan(0)
    const supplier = (await admin(`SELECT id FROM "Party" WHERE 'SUPPLIER' = ANY(roles) LIMIT 1`))[0]!.id
    await admin(`INSERT INTO "SupplierInvoice" (id, "tenantId", "companyId", "partyId", source, number, "issueDate", "receivedOn", currency) VALUES ($1, $2, $3, $4, 'MANUAL', 'SEED-BILL-1', now(), now(), 'EUR')`, [newId(), T, made.company.id, supplier])
    expect((await standing(made.company.id)).supplierInvoices).toMatchObject({ count: 1, names: ['SEED-BILL-1'] })
    const { company } = await start('owner', made.company.id)
    const no = await refused('owner', 'POST', `/org/companies/${made.company.id}/put-away`, { version: company.version }, 409)
    expect(no.issues.map((issue: Json) => issue.path)).toContain('standing/supplierInvoices')
  })

  it('what is still missing names the signed paper and the reason for names; who may not see a thing is told that there is one', async () => {
    expect(await start('owner', made.company.id)).toMatchObject({ dataPaper: { set: false, may: true }, basis: { sites: [made.site.name], may: true }, unseen: [] })
    // Who may only see that the company is there is told of each thing that they do not see it.
    expect((await start('reader', made.company.id)).unseen).toEqual(['numbers', 'bank', 'mail', 'notices', 'basis', 'people'])
    // Its site stands outside Italy: the reason is the letter the workers got.
    await admin(`INSERT INTO "ProductionSettings" (id, "tenantId", "companyId", "siteId", "monitoringBasis", "monitoringReference", "monitoringRecordedAt") VALUES ($1, $2, $3, $1, 'WORKERS_INFORMED', 'Seed letter 1', now()) ON CONFLICT (id) DO UPDATE SET "monitoringBasis" = 'WORKERS_INFORMED', "monitoringReference" = 'Seed letter 1', "monitoringRecordedAt" = now()`, [made.site.id, T, made.company.id])
    expect((await start('owner', made.company.id)).basis.sites).toEqual([])
  })

  it('the last company in use stays', async () => {
    const others = (await admin(`UPDATE "Company" SET status = 'ARCHIVED' WHERE status = 'ACTIVE' AND id <> $1 RETURNING id`, [away.company.id])).map((row) => row.id)
    const { company, putAway } = await start('owner', away.company.id)
    expect(putAway).toMatchObject({ last: true, standing: [] })
    expect((await refused('owner', 'POST', `/org/companies/${away.company.id}/put-away`, { version: company.version }, 409)).issues[0].path).toBe('refusal/LAST')
    await admin(`UPDATE "Company" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [others])
  })
})
