import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { ASKED_AGAIN_HEADER } from '../../../core/only-tell-hook'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER } from '../../../env'
import { createOfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'

/**
 * The Confirm of a customer's order in one window, and its way back, through the app's real routes on a throwaway PostgreSQL 17 database from
 * the migrations (the runtime login: row-level security and the guards are real), with the real Sales template (orders.manage and
 * production.print.start, no price, never product.styles.manage) and the factory-db core and shipping seeds. Every name is made up.
 *
 *   the look        says every question before the press and writes nothing; a size in words is asked with the product's sizes
 *   the Confirm     never guesses a size: a reason passes nothing, the pick does; a missing price is said, no reason is asked
 *   taken back      the order waits for the yes again with its number, its deposit and steps closed; the second yes makes them new
 *   the print       taken back until a basket is started: the baskets void, the order printable anew; a basket begun stops both
 *   the guards      a plain update is refused each time
 */
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string

const ns = 'confirm-window'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), customer: idOf('party:P1') }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
/** The person behind the session "sales": a rule may name them. */
const SALES_ID = newId()
const office = (grants: Grant[], actorId = newId()): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId, grants })
const fromTemplate = (key: string): Permission[] => {
  const template = templateOf(key)!
  return [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)]
}
const SESSIONS: Record<string, SessionContext> = {
  // The real Sales template: orders.manage and production.print.start, never product.styles.manage.
  sales: office([grant(fromTemplate('sales'))], SALES_ID),
  // Closes an order that is not settled, and cancels one.
  closer: office([grant(['orders.view', 'orders.manage', 'orders.close'])]),
  // Reads orders, may not confirm one.
  reader: office([grant(['orders.view'])]),
  // Keeps the certificates, and nothing of the orders.
  certificates: office([grant(['home.view', 'compliance.certificates.manage'])]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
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

const G = {} as { style: string; black: string; sizes: string[] }

/** A new office draft for P1 with one row: its id, version and line. */
async function draftWith(line: Json): Promise<{ id: string; version: number; lineId: string }> {
  const made = await ok('sales', 'POST', '/sales/order-requests', { companyId: A.companyA, partyId: A.customer, customerRef: `PO-${newId().slice(-8)}` }, 201)
  const id = made.request.id as string
  const added = await ok('sales', 'POST', `/sales/order-requests/${id}/custom-lines`, { version: made.request.version, line })
  return { id, version: added.request.version, lineId: (added.request.customLines as Json[]).at(-1)!.id as string }
}
const jackets = (sizes: Json[]): Json => ({ kind: 'DESCRIBED', description: 'Made-up team jackets', styleId: G.style, colourwayId: G.black, sizes })
const requestUrl = (id: string) => `/sales/order-requests/${id}`
const orderUrl = (id: string) => `/sales/orders/${id}`
const printUrl = (id: string) => `/production/orders/${id}`
const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => String(issue.path))

/** The questions of a look answered with their ticks (and the words a stop needs), as the window sends them. */
const answersOf = (look: Json) => {
  const codes = (look.questions as Json[]).map((question) => question.code as string)
  const words = (look.questions as Json[]).filter((question) => question.answer === 'WORDS')
  const ticked = (look.questions as Json[]).filter((question) => question.answer === 'TICK').map((question) => question.code as string)
  return { ...(codes.length > 0 ? { override: { reason: words.length > 0 ? 'Made-up: agreed by phone' : '', codes, ...(ticked.length > 0 ? { ticked } : {}) } } : {}), ...((look.notes as Json[]).some((note) => note.code === 'PRICE_LATER') ? { priceLater: true } : {}) }
}
/** A confirmed order of two jackets in size 50, as the window confirms it: its id. */
async function confirmedOrder(): Promise<string> {
  const draft = await draftWith(jackets([{ size: '50', quantity: 2 }]))
  const body = { version: draft.version, as: 'ORDER', promiseDate: '2099-03-01' }
  const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, body)
  expect(look.held, JSON.stringify(look)).toBeNull()
  const made = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...body, ...answersOf(look) })
  return made.made.salesOrderId as string
}
const orderNow = async (id: string): Promise<Json> => (await admin(`SELECT status::text AS status, version, number FROM "SalesOrder" WHERE id = $1`, [id]))[0]!
/** A row of a table this test's seeds have none of: what it says, every other column that must be there filled with something. */
async function bareRow(table: string, values: Json): Promise<void> {
  const all = await admin<{ name: string; type: string; udt: string; needed: boolean }>(`SELECT column_name AS name, data_type AS type, udt_name AS udt, is_nullable = 'NO' AND column_default IS NULL AS needed FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [table])
  const row: Json = { tenantId: A.tenant, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() }
  for (const { name, type, udt } of all.filter((column) => column.needed)) {
    if (type === 'USER-DEFINED') row[name] = (await admin<{ value: string }>(`SELECT enumlabel AS value FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY enumsortorder LIMIT 1`, [udt]))[0]!.value
    else row[name] ??= type === 'uuid' ? newId() : type === 'jsonb' ? {} : type === 'boolean' ? false : /int|numeric|double/.test(type) ? 1 : /time|date/.test(type) ? new Date().toISOString() : 'Made-up'
  }
  Object.assign(row, values)
  const names = all.map((column) => column.name).filter((name) => row[name] !== undefined)
  await force(`INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(', ')}) SELECT ${names.map((name) => `r."${name}"`).join(', ')} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb) r`, [JSON.stringify(row)])
}
const depositsOf = (id: string) => admin<{ id: string; status: string; amount: number }>(`SELECT id, status::text AS status, amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 ORDER BY "createdAt", id`, [id])
const basketsOf = (id: string) => admin<{ id: string; code: string; status: string }>(`SELECT b.id, b.code, b.status::text AS status FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 ORDER BY b.code`, [id])
/** Everything the look must leave as it was. */
const written = async (): Promise<Json> => (await admin(`SELECT (SELECT count(*) FROM "AuditLog")::int AS audits, (SELECT count(*) FROM "Style")::int AS styles, (SELECT count(*) FROM "SalesOrder")::int AS orders, (SELECT count(*) FROM "OutboxEvent")::int AS events, (SELECT sum("nextValue")::text FROM "NumberSeries") AS numbers`))[0]!

async function printOrder(id: string): Promise<Json> {
  const preview = await ok('sales', 'GET', `${printUrl(id)}/print-start`)
  expect(preview, JSON.stringify(preview.problems)).toMatchObject({ state: 'READY', refused: false })
  return ok('sales', 'POST', `${printUrl(id)}/print-and-start`, {
    version: preview.version,
    ...(preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}),
    ...(preview.overrideCodes.length > 0 ? { override: { reason: 'Made-up: seen', codes: preview.overrideCodes } } : {}),
  })
}

beforeAll(async () => {
  db = await migratedDatabase('confirm_window')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  await seedShipping({ db: database, namespace: ns })
  G.style = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [A.tenant]))[0]!.id
  G.black = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [A.tenant, G.style]))[0]!.id
  G.sizes = (await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [G.style]))[0]!.sizes
  // Made-up facts: the customer pays a third in advance, and site A1 makes its baskets at print.
  await force(`UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1`, [A.customer])
  await force(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = $1`, [A.siteA1])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-confirm-window-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  // The order-request routes run on the app's clock, which stands beside an office sign-in (nothing signs in here, nothing is mailed).
  const officeAuth = createOfficeAuth({ database, environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, pinPepper: LOCAL_PIN_PEPPER, webOrigin: 'http://localhost:3200', mailer: { deliver: async () => {} } })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, officeAuth, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the look at a Confirm', () => {
  it('asks a size in words with the sizes of the product, before the press, and writes nothing', async () => {
    const draft = await draftWith(jackets([{ size: 'M', quantity: 2 }]))
    const before = await written()
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
    expect(look.sizes).toEqual([{ lineId: draft.lineId, seq: 1, words: 'M', sizes: G.sizes }])
    expect((look.questions as Json[]).map((question) => question.code)).not.toContain('SIZE_NOT_NAMED')
    expect(look.held).toBeNull()
    expect(await written()).toEqual(before)
    expect((await admin(`SELECT status::text AS status, version FROM "PortalOrderRequest" WHERE id = $1`, [draft.id]))[0]).toEqual({ status: 'DRAFT', version: draft.version })
    // No price and no amount in the answer: Sales has no price right.
    expect(JSON.stringify(look)).not.toMatch(/amount|unitPrice/i)
  })
  it('the answer of a Confirm was lost: the same press and the program’s question get the first answer, one order; another press is told that it is accepted already', async () => {
    const draft = await draftWith(jackets([{ size: '50', quantity: 2 }]))
    const body = { version: draft.version, as: 'ORDER', promiseDate: '2099-03-01' }
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, body)
    const press = newId()
    const pressed = (more: Record<string, string> = {}, session = 'sales') => app.inject({ method: 'POST', url: `${requestUrl(draft.id)}/confirm`, headers: { 'x-test-session': session, 'idempotency-key': press, ...more }, payload: { ...body, ...answersOf(look) } })
    expect((await pressed({ [ASKED_AGAIN_HEADER]: '1' })).statusCode).toBe(425)
    const first = await pressed()
    expect(first.statusCode, first.body).toBe(200)
    for (const more of [{ [ASKED_AGAIN_HEADER]: '1' }, {}] as Record<string, string>[]) {
      const again = await pressed(more)
      expect(again.statusCode, again.body).toBe(200)
      expect(again.json().made).toEqual(first.json().made)
    }
    expect(await admin('SELECT count(*)::int AS n FROM "AuditLog" WHERE "idempotencyKey" = $1 AND action = $2', [press, 'portalOrdering.confirm'])).not.toEqual([{ n: 0 }])
    // Another press is told how it stands.
    const other = await refused('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...body, ...answersOf(look) }, 409)
    expect(other.message).toBe('This request was already accepted.')
  })
  it('a line without its pieces is held in words, never an error; who may not confirm gets no look', async () => {
    const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up something', styleId: G.style, colourwayId: G.black })
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
    expect(look).toMatchObject({ sizes: [], questions: [] })
    expect(look.held).toBeTruthy()
    expect((await call('reader', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })).statusCode).toBe(403)
  })
  it('what this person may not decide says who may, by name', async () => {
    const draft = await draftWith(jackets([{ size: '50', quantity: 1 }]))
    const [keeper, role, given] = [newId(), newId(), newId()]
    await force(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up Paola Products', 'ACTIVE')`, [keeper, A.tenant, `products-${keeper}@example.com`])
    await force(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'made-up-products', 'Products (test)', $3, false)`, [role, A.tenant, ['home.view', 'product.styles.manage']])
    await force(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', now() - interval '1 day')`, [given, A.tenant, keeper, role])
    await force(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [G.style])
    try {
      const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
      const stop = (look.questions as Json[]).find((question) => question.code === 'STYLE_ARCHIVED')
      expect(stop).toMatchObject({ answer: 'STOP', who: ['Made-up Paola Products'] })
      expect((look.questions as Json[]).filter((question) => question.answer !== 'STOP').every((question) => question.who === undefined)).toBe(true)
    } finally {
      await force(`UPDATE "Style" SET status = 'ACTIVE' WHERE id = $1`, [G.style])
      await force(`DELETE FROM "RoleAssignment" WHERE id = $1`, [given])
      await force(`DELETE FROM "Role" WHERE id = $1`, [role])
      await force(`DELETE FROM "User" WHERE id = $1`, [keeper])
    }
  })
})

describe('everything that stands in the way is said at once', () => {
  const lookNow = async (draft: { id: string; version: number }) => ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
  it('a line without its pieces and a product without its certificate: every stop in one look, each with its record; an address that is missing is one yes', async () => {
    const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up something', styleId: G.style, colourwayId: G.black })
    expect((await lookNow(draft)).ahead.map((stop: Json) => stop.code)).toEqual(['HELD'])
    const [was] = await admin<{ ppe: string }>(`SELECT "ppeCategory"::text AS ppe FROM "Style" WHERE id = $1`, [G.style])
    const covers = await admin<{ id: string }>(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [G.style])
    const addresses = await admin<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND "isDefaultBillTo"`, [A.customer])
    await force(`UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II' WHERE id = $1`, [G.style])
    await force(`UPDATE "CertificateCoverage" SET status = 'ARCHIVED' WHERE "styleId" = $1 AND status = 'ACTIVE'`, [G.style])
    await force(`UPDATE "PartyAddress" SET "isDefaultBillTo" = false WHERE "partyId" = $1`, [A.customer])
    try {
      const look = await lookNow(draft)
      expect(look.ahead).toMatchObject([
        { code: 'HELD', stops: 'CONFIRM', on: null },
        { code: 'CERTIFICATE', stops: 'PRINT', on: { type: 'Style', id: G.style } },
      ])
      // An order whose lines are whole: the certificate stops nothing now; the invoice address may come later, with one tick.
      const draftNow = await draftWith(jackets([{ size: '50', quantity: 1 }]))
      const whole = await lookNow(draftNow)
      expect(whole.ahead.map((stop: Json) => [stop.code, stop.stops])).toEqual([['CERTIFICATE', 'PRINT']])
      expect(whole.held).toBeNull()
      expect((whole.questions as Json[]).filter((question) => question.code.includes('ADDRESS'))).toEqual([expect.objectContaining({ code: 'INVOICE_ADDRESS_LATER', answer: 'TICK' })])
      const { made } = await ok('sales', 'POST', `${requestUrl(draftNow.id)}/confirm`, { version: draftNow.version, as: 'ORDER', promiseDate: '2099-03-01', ...answersOf(whole) })
      // The order keeps who is invoiced, and says no address that is not there.
      const [order] = await admin<{ billTo: Json }>('SELECT "billTo" FROM "SalesOrder" WHERE id = $1', [made.salesOrderId])
      expect(order!.billTo).toMatchObject({ legalName: expect.any(String) })
      expect(order!.billTo.address).toBeUndefined()
      expect(JSON.stringify(look.ahead) + JSON.stringify(whole.ahead)).not.toMatch(/amount|unitPrice/i)
    } finally {
      await force(`UPDATE "Style" SET "ppeCategory" = $2::text::"PpeCategory" WHERE id = $1`, [G.style, was!.ppe])
      for (const { id } of covers) await force(`UPDATE "CertificateCoverage" SET status = 'ACTIVE' WHERE id = $1`, [id])
      for (const { id } of addresses) await force(`UPDATE "PartyAddress" SET "isDefaultBillTo" = true WHERE id = $1`, [id])
    }
  })

  it('a leather that is not in the list of materials of its product: said before the press, with both names and the door; it stops nothing', async () => {
    const [group, kangaroo, cowhide] = [newId(), newId(), newId()]
    await bareRow('OptionGroup', { id: group, code: 'MADE-UP-LEATHER', name: 'Made-up leathers' })
    await bareRow('OptionValue', { id: kangaroo, groupId: group, code: 'KANGAROO', name: 'Kangaroo' })
    await bareRow('OptionValue', { id: cowhide, groupId: group, code: 'COWHIDE', name: 'Cowhide' })
    await bareRow('StyleOptionGroup', { styleId: G.style, groupId: group })
    const draft = await draftWith(jackets([{ size: '50', quantity: 1 }]))
    const inLeather = (value: string | null) => force(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $2 WHERE "requestId" = $1`, [draft.id, value])
    const leathers = async () => (await lookNow(draft)).ahead.filter((stop: Json) => stop.code === 'LEATHER')
    expect(await leathers()).toEqual([])
    await inLeather(kangaroo)
    const said = await leathers()
    expect(said).toEqual([{ code: 'LEATHER', stops: 'NOTHING', words: expect.stringContaining('is ordered in Kangaroo; its list of materials says'), on: { type: 'Style', id: G.style, label: expect.any(String) }, leather: { ordered: 'Kangaroo', listed: expect.stringMatching(/cowhide/i) } }])
    expect((await lookNow(draft)).held).toBeNull()
    // A row in the customer's words that gets its product only in this window: its leather in words is compared with that product's list.
    const inWords = await draftWith({ kind: 'DESCRIBED', description: 'Made-up jackets as in the picture', quantity: 1, choices: [{ topic: 'Material', options: ['Cowhide', 'Kangaroo'], picked: 'Kangaroo' }] })
    const row = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1`, [inWords.id]))[0]!.id
    const picked = await ok('sales', 'POST', `${requestUrl(inWords.id)}/confirm/look`, { version: inWords.version, as: 'ORDER', map: [{ lineId: row, into: [{ styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 1 }] }] }] })
    expect((picked.ahead as Json[]).filter((stop) => stop.code === 'LEATHER')).toMatchObject([{ on: { id: G.style }, leather: { ordered: 'Kangaroo' } }])
    // The leather the list says is no news.
    await inLeather(cowhide)
    expect(await leathers()).toEqual([])
    // A pick that puts its own leather into the list is right as it is.
    await inLeather(kangaroo)
    await bareRow('OptionEffect', { valueId: kangaroo, kind: 'BOM_REPLACE', itemId: (await admin<{ id: string }>(`SELECT id FROM "Item" WHERE "tenantId" = $1 LIMIT 1`, [A.tenant]))[0]!.id })
    expect(await leathers()).toEqual([])
  })
})

describe('an address the customer added for this order', () => {
  it('stands in the window with its words; the yes to the order is the yes to it, for the order and for a line that goes elsewhere', async () => {
    const draft = await draftWith(jackets([{ size: '50', quantity: 1 }]))
    const address = async (city: string): Promise<string> => {
      const id = newId()
      await force(`INSERT INTO "PartyAddress" (id, "tenantId", "partyId", kinds, "contactName", name, line1, "postalCode", city, country, status, "approvalStatus", "requestedAt", "requestedByUserId", "updatedAt") VALUES ($1, $2, $3, '{SHIP_TO}', 'Made-up doorkeeper', 'Made-up team', 'Made-up road 7', '12345', $4, 'IT', 'ACTIVE', 'WAITING', now(), $5, now())`, [id, A.tenant, A.customer, city, newId()])
      return id
    }
    const [whole, line] = [await address('Made-up Town'), await address('Made-up Harbour')]
    await force(`UPDATE "PortalOrderRequest" SET "shipToAddressId" = $2 WHERE id = $1`, [draft.id, whole])
    await force(`UPDATE "PortalOrderRequestLine" SET "shipToAddressId" = $2, "shipTo" = '{"name": "Made-up team", "line1": "Made-up road 7", "postalCode": "12345", "city": "Made-up Harbour", "country": "IT"}'::jsonb WHERE "requestId" = $1`, [draft.id, line])
    const states = async () => (await admin<{ state: string }>(`SELECT "approvalStatus"::text AS state FROM "PartyAddress" WHERE id = ANY($1::uuid[])`, [[whole, line]])).map((row) => row.state)
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
    expect(look.held, JSON.stringify(look)).toBeNull()
    expect(look.ahead.filter((stop: Json) => stop.stops === 'CONFIRM')).toEqual([])
    const shown = look.newAddresses as { id: string; version: number; words: string }[]
    expect(shown.map((address) => address.id)).toEqual([whole, line])
    expect(shown[0]!.words).toContain('Made-up road 7')
    expect(shown[0]!.words).toContain('Made-up doorkeeper')
    expect(look.lineAddresses).toEqual([])
    // A look writes nothing: they still wait.
    expect(await states()).toEqual(['WAITING', 'WAITING'])
    const confirm = (read?: readonly { id: string; version: number }[]) =>
      call('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { version: draft.version, as: 'ORDER', promiseDate: '2099-03-01', ...answersOf(look), ...(read ? { addressesRead: read.map(({ id, version }) => ({ id, version })) } : { addressesRead: undefined }) })
    const asks = (answer: { statusCode: number; json: () => Json }) => {
      const { error } = answer.json()
      expect(answer.statusCode, JSON.stringify(error)).toBe(409)
      return (error.issues as { path: string; message: string }[]).filter((issue) => issue.path.startsWith('address/'))
    }
    // The look did not come and the press names no address: nothing is approved unread, both are said with their words.
    expect(asks(await confirm()).map((issue) => issue.path)).toEqual([`address/${whole}/${shown[0]!.version}`, `address/${line}/${shown[1]!.version}`])
    // One of the two only: the other is asked.
    expect(asks(await confirm([shown[0]!])).map((issue) => issue.path)).toEqual([`address/${line}/${shown[1]!.version}`])
    expect(await states()).toEqual(['WAITING', 'WAITING'])
    // A colleague corrects the card while the window is open: the new words are asked before they are used.
    await force(`UPDATE "PartyAddress" SET line1 = 'Made-up road 9', version = version + 1 WHERE id = $1`, [whole])
    const [changed, ...none] = asks(await confirm(shown))
    expect(none).toEqual([])
    expect(changed).toMatchObject({ path: `address/${whole}/${shown[0]!.version + 1}`, message: expect.stringContaining('Made-up road 9') })
    expect(await states()).toEqual(['WAITING', 'WAITING'])
    // The card of the line's address is corrected too: the line ships by the words that were read, never by the copy it had.
    await force(`UPDATE "PartyAddress" SET line1 = 'Made-up road 8', version = version + 1 WHERE id = $1`, [line])
    const done = await confirm([{ id: whole, version: shown[0]!.version + 1 }, { id: line, version: shown[1]!.version + 1 }])
    expect(done.statusCode, JSON.stringify(done.json())).toBe(200)
    expect(await admin(`SELECT DISTINCT "shipTo"->>'line1' AS street, "shipToAddressId" AS address FROM "SalesOrderLine" WHERE "orderId" = $1`, [done.json().made.salesOrderId])).toEqual([{ street: 'Made-up road 8', address: line }])
    expect(await states()).toEqual(['APPROVED', 'APPROVED'])
  })
  it('an address typed at a line waits for nobody and is read in full before the press; one that stands above the button is not said twice', async () => {
    const draft = await draftWith(jackets([{ size: '50', quantity: 1 }]))
    await force(`UPDATE "PortalOrderRequestLine" SET "shipTo" = '{"name": "Made-up kiosk", "line1": "Made-up pier 4", "postalCode": "12345", "city": "Made-up Harbour", "country": "IT", "phone": "+39 000 000000"}'::jsonb WHERE "requestId" = $1`, [draft.id])
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER' })
    expect(look.newAddresses).toEqual([])
    expect(look.lineAddresses.length).toBeGreaterThan(0)
    expect(look.lineAddresses[0]).toEqual({ seq: expect.any(Number), words: 'Made-up kiosk, Made-up pier 4, 12345 Made-up Harbour, IT, +39 000 000000' })
  })
})

describe('what confirmed orders lack before their print, for who solves it', () => {
  it('one row for the product with every order that waits; nobody else is asked, and it goes when the certificate is there or the order is printed', async () => {
    const [was] = await admin<{ ppe: string }>(`SELECT "ppeCategory"::text AS ppe FROM "Style" WHERE id = $1`, [G.style])
    const covers = await admin<{ id: string }>(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [G.style])
    const [one, two] = [await confirmedOrder(), await confirmedOrder()]
    const mine = async (session: string) => ((await ok(session, 'GET', '/production/print-start/needs')).rows as Json[]).filter((row) => row.kind === 'CERTIFICATE' && row.on.id === G.style)
    expect(await mine('certificates')).toEqual([])
    await force(`UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II' WHERE id = $1`, [G.style])
    await force(`UPDATE "CertificateCoverage" SET status = 'ARCHIVED' WHERE "styleId" = $1 AND status = 'ACTIVE'`, [G.style])
    try {
      const [row] = await mine('certificates')
      expect(row!.count).toBeGreaterThanOrEqual(2)
      // Every order that waits is named (Today says "then: print" for each), and the print cannot start without it.
      expect(row).toMatchObject({ stopsPrint: true, maySolve: true })
      expect(row!.orders.map((order: Json) => order.id)).toEqual(expect.arrayContaining([one, two]))
      expect(JSON.stringify(row)).not.toMatch(/amount":\{|unitPrice|partyId/)
      // Sales confirms and prints, and does not keep the certificates: it reads the truth, that these wait and for what, and nothing else.
      const [told, ...more] = await mine('sales')
      expect(more).toEqual([])
      expect(told).toMatchObject({ kind: 'CERTIFICATE', stopsPrint: true, maySolve: false, amount: null, written: null, on: { id: G.style } })
      expect(told!.orders.map((order: Json) => order.id)).toEqual(expect.arrayContaining([one, two]))
      expect(Object.keys(told!).sort()).toEqual(['amount', 'count', 'kind', 'maySolve', 'on', 'orders', 'said', 'solvedBy', 'stopsPrint', 'written'])
      expect((await call('reader', 'GET', '/production/print-start/needs')).statusCode).toBe(403)
      await force(`UPDATE "SalesOrder" SET status = 'CANCELLED', "cancelReason" = 'Made-up', "closedAt" = now() WHERE id = ANY($1::uuid[])`, [[one, two]])
      expect((await mine('certificates'))[0]?.count ?? 0).toBe(row!.count - 2)
    } finally {
      await force(`UPDATE "Style" SET "ppeCategory" = $2::text::"PpeCategory" WHERE id = $1`, [G.style, was!.ppe])
      for (const { id } of covers) await force(`UPDATE "CertificateCoverage" SET status = 'ACTIVE' WHERE id = $1`, [id])
    }
  })
})

describe('nobody said yet if the product protects its rider', () => {
  it('Confirm says it ahead, the print asks it alone and first, and Today asks who edits the products', async () => {
    const [was] = await admin<{ ppe: string; standard: string | null; class: string | null }>(`SELECT "ppeCategory"::text AS ppe, "ppeStandard" AS standard, "ppeClass" AS class FROM "Style" WHERE id = $1`, [G.style])
    const whole = await draftWith(jackets([{ size: '50', quantity: 1 }]))
    const order = await confirmedOrder()
    const needs = async (session: string) => ((await ok(session, 'GET', '/production/print-start/needs')).rows as Json[]).filter((row) => row.on.id === G.style)
    await force(`UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II', "ppeStandard" = NULL, "ppeClass" = NULL, "protectionSaid" = false WHERE id = $1`, [G.style])
    try {
      const look = await ok('sales', 'POST', `${requestUrl(whole.id)}/confirm/look`, { version: whole.version, as: 'ORDER' })
      expect(look.ahead.map((stop: Json) => [stop.code, stop.stops])).toEqual([['PROTECTION', 'PRINT']])
      expect(look.held).toBeNull()
      const preview = await ok('sales', 'GET', `/production/orders/${order}/print-start`)
      const problems = (preview.problems as Json[]).filter((problem) => problem.product?.id === G.style && problem.class !== 'WARN')
      expect(problems.map((problem) => problem.code)).toEqual(['PROTECTION_NOT_SAID'])
      expect(problems[0]).toMatchObject({ class: 'LAW', said: { en: expect.stringContaining('Nobody said yet'), it: expect.stringContaining('protegge') } })
      expect(preview.refused).toBe(true)
      const pressed = await call('sales', 'POST', `/production/orders/${order}/print-and-start`, {})
      expect(pressed.statusCode, pressed.body).toBe(409)
      expect(pressed.body).toContain('problem/PROTECTION_NOT_SAID')
      // Whoever starts the work reads that it waits; no certificate is asked before the answer.
      expect(await needs('sales')).toMatchObject([{ kind: 'PROTECTION', stopsPrint: true, maySolve: false }])
      expect(await needs('certificates')).toEqual([])
    } finally {
      await force(`UPDATE "Style" SET "protectionSaid" = true, "ppeCategory" = $2::text::"PpeCategory", "ppeStandard" = $3, "ppeClass" = $4 WHERE id = $1`, [G.style, was!.ppe, was!.standard, was!.class])
      await force(`UPDATE "SalesOrder" SET status = 'CANCELLED', "cancelReason" = 'Made-up', "closedAt" = now() WHERE id = $1`, [order])
    }
    expect((await needs('sales')).filter((row) => row.kind === 'PROTECTION')).toEqual([])
  })
})

describe('the answer of a Confirm says what is true', () => {
  it('an order that a second person has to allow is not "confirmed": said before the press, and after it', async () => {
    const rule = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") VALUES ($1, $2, $3, 'SALES_ORDER', 'Made-up: every order', $4, $5, true, now() - interval '1 day', now())`, [rule, A.tenant, A.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'pieces', operator: 'gte', value: '1' }] }), SALES_ID])
    try {
      const draft = await draftWith(jackets([{ size: '50', quantity: 2 }]))
      const body = { version: draft.version, as: 'ORDER', promiseDate: '2099-03-01' }
      const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, body)
      expect((look.notes as Json[]).map((note) => note.code)).toContain('WAITS_YES')
      const { made } = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...body, ...answersOf(look) })
      expect(made).toMatchObject({ confirmed: false, waitsFor: 'YES', told: false })
      expect((await orderNow(made.salesOrderId)).status).toBe('PENDING_APPROVAL')
    } finally {
      await force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [rule])
    }
    // A rule about the sum of an order that has no price yet: said before the press, the order goes on until the price is there.
    const onSum = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, "tenantId", "companyId", kind, 'Made-up: from 1,000 euro', $3, "approverUserId", true, "effectiveFrom", now() FROM "ApprovalRule" WHERE id = $2`, [onSum, rule, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }] })])
    try {
      const draft = await draftWith(jackets([{ size: '50', quantity: 2 }]))
      const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, { version: draft.version, as: 'ORDER', promiseDate: '2099-03-01' })
      const codes = (look.notes as Json[]).map((note) => note.code)
      expect(codes).toContain('PRICE_LATER')
      expect(codes).toContain('YES_WHEN_PRICED')
      expect(codes).not.toContain('WAITS_YES')
    } finally {
      await force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [onSum])
    }
    const plain = await draftWith(jackets([{ size: '50', quantity: 2 }]))
    const body = { version: plain.version, as: 'ORDER', promiseDate: '2099-03-01' }
    const look = await ok('sales', 'POST', `${requestUrl(plain.id)}/confirm/look`, body)
    expect((look.notes as Json[]).map((note) => note.code).filter((code) => code !== 'PRICE_LATER')).toEqual([])
    expect((await ok('sales', 'POST', `${requestUrl(plain.id)}/confirm`, { ...body, ...answersOf(look) })).made).toMatchObject({ confirmed: true, waitsFor: null })
  })
})

describe('the Confirm never guesses a size', () => {
  it('a reason passes nothing; the size picked does, and the customer’s words stay on the line', async () => {
    const draft = await draftWith(jackets([{ size: 'M', quantity: 2 }]))
    const body = { version: draft.version, as: 'ORDER' }
    const asked = await refused('sales', 'POST', `${requestUrl(draft.id)}/confirm`, body, 409)
    expect(paths(asked)).toContain('check/SIZE_NOT_NAMED')
    const again = await refused('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...body, override: { reason: 'Made-up: just do it', codes: paths(asked).map((path) => path.split('/')[1]) } }, 409)
    expect(paths(again)).toContain('check/SIZE_NOT_NAMED')
    const picked = { ...body, sizePicks: [{ lineId: draft.lineId, words: 'M', pick: { size: G.sizes[1] } }] }
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, picked)
    expect(look.sizes).toEqual([])
    const made = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...picked, ...answersOf(look) })
    const [line] = await admin(`SELECT l."sizeText", s.size, s.quantity FROM "SalesOrderLine" l JOIN "SalesOrderLineSize" s ON s."lineId" = l.id WHERE l."orderId" = $1`, [made.made.salesOrderId])
    expect(line).toEqual({ sizeText: 'M', size: G.sizes[1], quantity: 2 })
  })
  it('"comes later" keeps the pieces without that size', async () => {
    const draft = await draftWith(jackets([{ size: 'M', quantity: 2 }]))
    const picked = { version: draft.version, as: 'ORDER', sizePicks: [{ lineId: draft.lineId, words: 'M', pick: 'LATER' }] }
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, picked)
    expect(look.questions).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SIZES_TO_FOLLOW', answer: 'TICK' })]))
    const made = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...picked, ...answersOf(look) })
    expect(await admin(`SELECT l.quantity::int AS pieces, (SELECT count(*)::int FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "SalesOrderLine" l WHERE l."orderId" = $1`, [made.made.salesOrderId])).toEqual([{ pieces: 2, sizes: 0 }])
  })
})

describe('a confirm taken back', () => {
  it('waits for the yes again with its number; the deposit closes, the second yes asks it anew; a plain update is refused', async () => {
    const id = await confirmedOrder()
    const first = await orderNow(id)
    expect(first.status).toBe('CONFIRMED')
    const asked = await depositsOf(id)
    const list = await ok('reader', 'GET', `${orderUrl(id)}/take-backs`)
    expect(list.acts[0]).toMatchObject({ kind: 'CONFIRM', told: false, door: { offered: false, held: null, stands: [], asksReason: false } })
    expect((await ok('sales', 'GET', `${orderUrl(id)}/take-backs`)).acts[0].door.offered).toBe(true)
    expect((await call('reader', 'POST', `${orderUrl(id)}/confirm/take-back`, {})).statusCode).toBe(403)

    await expect(admin(`UPDATE "SalesOrder" SET status = 'PENDING_APPROVAL' WHERE id = $1`, [id])).rejects.toThrow(/cannot move from CONFIRMED to PENDING_APPROVAL/)
    expect(await ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, { version: first.version })).toEqual({ orderId: id, number: first.number, printTakenBack: false, mailed: null })
    expect(await orderNow(id)).toMatchObject({ status: 'PENDING_APPROVAL', number: first.number })
    expect((await depositsOf(id)).map((row) => row.status)).toEqual(asked.map(() => 'CANCELLED'))
    expect(await admin(`SELECT status::text AS status FROM "SalesOrderMilestone" WHERE "orderId" = $1 AND status = 'OPEN'`, [id])).toEqual([])
    // Once: there is nothing to take back any more.
    expect((await refused('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {}, 409)).message).toContain('waits for our yes')
    // It waits for "Confirm the order…", and for no second person: the page never offers to ask one.
    expect(await ok('sales', 'GET', `${orderUrl(id)}/approval`)).toMatchObject({ status: 'PENDING_APPROVAL', waiting: false, reasons: [], may: { ask: false } })

    const waiting = await ok('sales', 'GET', `${orderUrl(id)}/confirm/look`)
    expect(waiting).toMatchObject({ held: null, promiseDate: '2099-03-01' })
    expect(await ok('sales', 'POST', `${orderUrl(id)}/confirm`, { version: waiting.version, promiseDate: '2099-04-01', ...answersOf(waiting) })).toMatchObject({ confirmed: true, waitsFor: null, told: false })
    expect(await orderNow(id)).toMatchObject({ status: 'CONFIRMED' })
    const deposits = await depositsOf(id)
    expect(deposits.filter((row) => row.status === 'OPEN').map((row) => row.amount)).toEqual(asked.map((row) => row.amount))
    // The customer is told once: the new day goes with the yes, no message of its own.
    const events = await admin<{ type: string }>(`SELECT type FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id`, [id])
    expect(events.map((event) => event.type)).not.toContain('sales_order.promise_changed')
    expect((await ok('sales', 'GET', orderUrl(id))).order.promiseDate).toBe('2099-04-01')
  })
  it('an urgent order that a rule holds asks its second person at the second yes too', async () => {
    const urgent = await confirmedOrder()
    const normal = await confirmedOrder()
    for (const id of [urgent, normal]) await ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, { version: (await orderNow(id)).version })
    await admin(`UPDATE "SalesOrder" SET "priorityLevel" = 'URGENT', "urgentReason" = 'Made-up race on Sunday' WHERE id = $1`, [urgent])
    const rule = newId()
    // It names Sales itself, who may not say its own yes: the order waits, and nobody is asked (the test's people are no real users).
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") VALUES ($1, $2, $3, 'SALES_ORDER', 'Made-up: urgent orders', $4, $5, true, now() - interval '1 day', now())`, [rule, A.tenant, A.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'priorityLevel', operator: 'eq', value: 'URGENT' }] }), SALES_ID])
    try {
      const again = async (id: string) => {
        const look = await ok('sales', 'GET', `${orderUrl(id)}/confirm/look`)
        return ok('sales', 'POST', `${orderUrl(id)}/confirm`, { version: look.version, promiseDate: '2099-04-01', ...answersOf(look) })
      }
      expect(await again(urgent)).toMatchObject({ confirmed: false, waitsFor: 'YES' })
      expect(await orderNow(urgent)).toMatchObject({ status: 'PENDING_APPROVAL' })
      expect(await again(normal)).toMatchObject({ confirmed: true, waitsFor: null })
    } finally {
      await force(`UPDATE "ApprovalRule" SET active = false WHERE id = $1`, [rule])
    }
  })
  it('its work order was released by hand and cancelled since: nothing of the work stands, so the confirm goes back', async () => {
    const id = await confirmedOrder()
    await force(`UPDATE "SalesOrder" SET status = 'IN_PRODUCTION', version = version + 1 WHERE id = $1`, [id])
    expect(await ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {})).toMatchObject({ printTakenBack: false })
    expect(await orderNow(id)).toMatchObject({ status: 'PENDING_APPROVAL' })
  })
  it('an invoice stands on it until credit notes brought it to nothing; the credit note itself never does', async () => {
    const id = await confirmedOrder()
    const [order] = await admin<{ companyId: string; partyId: string; line: string }>(`SELECT o."companyId", o."partyId", (SELECT l.id FROM "SalesOrderLine" l WHERE l."orderId" = o.id LIMIT 1) AS line FROM "SalesOrder" o WHERE o.id = $1`, [id])
    const made = async (docType: string, number: string, gross: number, creditOfId: string | null) => {
      const invoice = newId()
      const place = { companyId: order!.companyId, partyId: order!.partyId, currency: 'EUR' }
      await bareRow('Invoice', { ...place, id: invoice, docType, number, status: 'ISSUED', grossTotal: gross, creditOfId, buyerPartyId: order!.partyId })
      await bareRow('InvoiceLine', { ...place, invoiceId: invoice, salesOrderLineId: order!.line, kind: 'GOODS' })
      return invoice
    }
    const invoice = await made('TD01', 'SEED-FT-901', 10000, null)
    const back = (status: number) => (status === 200 ? ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {}) : refused('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {}, status))
    expect(paths(await back(409))).toEqual([`stands/Invoice/${invoice}`])
    await made('TD04', 'SEED-NC-901', 4000, invoice)
    expect(paths(await back(409))).toEqual([`stands/Invoice/${invoice}`])
    await made('TD04', 'SEED-NC-902', 6000, invoice)
    await back(200)
    expect(await orderNow(id)).toMatchObject({ status: 'PENDING_APPROVAL' })
  })
  it('an invoice or a payment stands on it, each by its name', async () => {
    const id = await confirmedOrder()
    const [order] = await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [id])
    const [deposit] = await depositsOf(id)
    if (deposit) await force(`UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now() WHERE id = $1`, [deposit.id])
    else await force(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", status, "paidAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 100, now(), 'NONE', 'made-up', 'PAID', now(), now())`, [newId(), A.tenant, order!.companyId, order!.partyId, id])
    const stopped = await refused('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {}, 409)
    expect(paths(stopped)[0]).toMatch(/^stands\/DepositRequest\//)
    expect(await orderNow(id)).toMatchObject({ status: 'CONFIRMED' })
  })
})

describe('the start of the work taken back', () => {
  it('until a basket is started: baskets void, work orders cancelled, the order prints anew and keeps the structure it has then', async () => {
    const id = await confirmedOrder()
    await printOrder(id)
    const baskets = await basketsOf(id)
    expect(baskets.length).toBeGreaterThan(0)
    // As the worker moves it a moment later.
    await force(`UPDATE "SalesOrder" SET status = 'IN_PRODUCTION', version = version + 1 WHERE id = $1`, [id])
    await expect(admin(`UPDATE "SalesOrder" SET status = 'CONFIRMED' WHERE id = $1`, [id])).rejects.toThrow(/cannot move from IN_PRODUCTION to CONFIRMED/)

    expect(await ok('sales', 'POST', `${printUrl(id)}/print-start/take-back`, {})).toMatchObject({ orderId: id, baskets: baskets.length })
    expect((await basketsOf(id)).every((basket) => basket.status === 'VOID')).toBe(true)
    expect(await orderNow(id)).toMatchObject({ status: 'CONFIRMED' })
    expect(await admin(`SELECT DISTINCT w.status::text AS status FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1`, [id])).toEqual([{ status: 'CANCELLED' }])
    // The ledger keeps both rows; a print is taken back once.
    const prints = await admin<{ id: string; kind: string; takesBackId: string | null }>(`SELECT id, kind::text AS kind, "takesBackId" FROM "OrderPrint" WHERE "salesOrderId" = $1 ORDER BY "createdAt", id`, [id])
    expect(prints.map((print) => print.kind)).toEqual(['FIRST', 'TAKEN_BACK'])
    expect(prints[1]!.takesBackId).toBe(prints[0]!.id)
    expect((await refused('sales', 'POST', `${printUrl(id)}/print-start/take-back`, {}, 409)).message).toContain('was not printed')

    await printOrder(id)
    expect((await ok('sales', 'GET', `${printUrl(id)}/print-start`)).state).toBe('PRINTED')
    const kept = await admin<{ printId: string; n: number }>(`SELECT "printId", count(*)::int AS n FROM "OrderLineStructureKept" WHERE "salesOrderId" = $1 GROUP BY "printId"`, [id])
    expect(kept).toHaveLength(2)
  })
  it('a confirm whose print nobody started goes back together with it', async () => {
    const id = await confirmedOrder()
    await printOrder(id)
    expect(await ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {})).toMatchObject({ printTakenBack: true })
    expect(await orderNow(id)).toMatchObject({ status: 'PENDING_APPROVAL' })
    expect((await basketsOf(id)).every((basket) => basket.status === 'VOID')).toBe(true)
  })
  it('a basket somebody moved stops both, by its code, and nothing is written', async () => {
    const id = await confirmedOrder()
    await printOrder(id)
    const [basket] = await basketsOf(id)
    const [row] = await admin<{ siteId: string; workOrderId: string }>(`SELECT "siteId", "workOrderId" FROM "Bundle" WHERE id = $1`, [basket!.id])
    await force(`INSERT INTO "BasketMove" SELECT * FROM jsonb_populate_record(NULL::"BasketMove", jsonb_build_object('id', $1::uuid, 'tenantId', $2::uuid, 'siteId', $3::uuid, 'workOrderId', $4::uuid, 'bundleId', $5::uuid, 'kind', 'FORWARD', 'groupId', $1::uuid, 'serverTime', now(), 'deviceTime', now()))`, [newId(), A.tenant, row!.siteId, row!.workOrderId, basket!.id])
    for (const url of [`${printUrl(id)}/print-start/take-back`, `${orderUrl(id)}/confirm/take-back`]) {
      const stopped = await refused('sales', 'POST', url, {}, 409)
      expect(paths(stopped)).toContain(`stands/Bundle/${basket!.id}`)
      expect(stopped.message).toContain(basket!.code)
    }
    expect((await basketsOf(id)).every((entry) => entry.status === 'ACTIVE')).toBe(true)
    const acts = (await ok('sales', 'GET', `${orderUrl(id)}/take-backs`)).acts as Json[]
    expect(acts.map((act) => act.kind).sort()).toEqual(['CONFIRM', 'PRINT'])
    expect(acts.every((act) => act.door.held !== null && act.door.stands.length > 0)).toBe(true)
  })
})

describe('the end of an order taken back', () => {
  const cancel = async (id: string, reason = 'Made-up: they changed their mind') => {
    const now = await orderNow(id)
    return ok('closer', 'POST', `${orderUrl(id)}/cancel`, { version: now.version, reason, confirmNumber: now.number })
  }
  const stepsOf = (id: string) => admin<{ id: string; status: string }>(`SELECT id, status::text AS status FROM "SalesOrderMilestone" WHERE "orderId" = $1 ORDER BY seq`, [id])
  const actOf = async (id: string, session = 'sales') => (await ok(session, 'GET', `${orderUrl(id)}/take-backs`)).acts[0]

  it('a cancel: the step it had, the same deposit and steps open again; twice; a plain update stays refused; who may not reads why', async () => {
    const id = await confirmedOrder()
    const [deposits, steps] = [await depositsOf(id), await stepsOf(id)]
    for (const round of [1, 2]) {
      await cancel(id)
      expect((await depositsOf(id)).map((row) => row.status), `round ${round}`).toEqual(deposits.map(() => 'CANCELLED'))
      expect(await actOf(id, 'reader')).toMatchObject({ kind: 'CANCEL', from: 'CONFIRMED', told: false, door: { offered: false, held: null, stands: [], asksReason: false } })
      await expect(admin(`UPDATE "SalesOrder" SET status = 'CONFIRMED', "cancelReason" = NULL, "closedAt" = NULL WHERE id = $1`, [id])).rejects.toThrow(/it never changes/)
      expect((await call('reader', 'POST', `${orderUrl(id)}/cancel/take-back`, {})).statusCode).toBe(403)
      expect(await ok('sales', 'POST', `${orderUrl(id)}/cancel/take-back`, {})).toMatchObject({ orderId: id, status: 'CONFIRMED' })
      expect(await admin(`SELECT status::text AS status, "cancelReason", "closedAt" FROM "SalesOrder" WHERE id = $1`, [id])).toEqual([{ status: 'CONFIRMED', cancelReason: null, closedAt: null }])
      expect(await depositsOf(id)).toEqual(deposits)
      expect(await stepsOf(id)).toEqual(steps)
    }
    expect((await refused('sales', 'POST', `${orderUrl(id)}/cancel/take-back`, {}, 409)).message).toContain('not cancelled')
    // It goes on like any other: its work starts.
    expect((await printOrder(id)).baskets).toBe(2)
  })
  it('an order that waited for our yes waits again', async () => {
    const id = await confirmedOrder()
    await ok('sales', 'POST', `${orderUrl(id)}/confirm/take-back`, {})
    await cancel(id)
    expect(await ok('sales', 'POST', `${orderUrl(id)}/cancel/take-back`, {})).toMatchObject({ status: 'PENDING_APPROVAL' })
    expect(await ok('sales', 'GET', `${orderUrl(id)}/confirm/look`)).toMatchObject({ held: null })
  })
  it('work the cancel took off the floor stops it, by its number; nothing is written', async () => {
    // A change of a work order names who proposed it: a real person of the factory.
    const person = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, "updatedAt") VALUES ($1, $2, $3, 'Made-up closer', 'ACTIVE', now())`, [person, A.tenant, `${person}@example.test`])
    SESSIONS.closer = office([grant(['orders.view', 'orders.manage', 'orders.close'])], person)
    const id = await confirmedOrder()
    await printOrder(id)
    await cancel(id)
    const [change] = await admin<{ workOrderId: string; number: string }>(`SELECT c."workOrderId", w.number FROM "WorkOrderChange" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."salesOrderId" = $1`, [id])
    expect(change, 'the cancel proposes its work order a change').toBeDefined()
    // As the production manager carried it out.
    await force(`UPDATE "WorkOrderChange" SET status = 'APPLIED', "decidedAt" = now(), "decidedById" = "proposedById" WHERE "salesOrderId" = $1`, [id])
    expect(await actOf(id)).toMatchObject({ kind: 'CANCEL', door: { stands: [{ type: 'WorkOrder', id: change!.workOrderId, label: change!.number }] } })
    expect(paths(await refused('sales', 'POST', `${orderUrl(id)}/cancel/take-back`, {}, 409))).toEqual([`stands/WorkOrder/${change!.workOrderId}`])
    expect((await orderNow(id)).status).toBe('CANCELLED')
    // Only proposed: it falls with the cancel, the work orders stay as they are.
    await force(`UPDATE "WorkOrderChange" SET status = 'PROPOSED', "decidedAt" = NULL, "decidedById" = NULL WHERE "salesOrderId" = $1`, [id])
    expect(await ok('closer', 'POST', `${orderUrl(id)}/cancel/take-back`, {})).toMatchObject({ status: 'CONFIRMED' }) // the step it had: no worker runs here to move it on
    expect(await admin(`SELECT DISTINCT status::text AS status FROM "WorkOrderChange" WHERE "salesOrderId" = $1`, [id])).toEqual([{ status: 'STALE' }])
  })
  it('a close by a person: open again at its step; who only reads may not', async () => {
    const id = await confirmedOrder()
    await force(`UPDATE "SalesOrder" SET status = 'SHIPPED' WHERE id = $1`, [id])
    await ok('closer', 'POST', `${orderUrl(id)}/close`, { version: (await orderNow(id)).version, reason: 'Made-up: the rest is a gift' })
    expect(await actOf(id)).toMatchObject({ kind: 'CLOSE', from: 'SHIPPED', door: { offered: true, held: null } })
    // What still waited for an answer ended with it and stays ended: counted, for the window says it before the press.
    expect((await ok('sales', 'GET', `${orderUrl(id)}/take-backs`)).asksEnded).toBe(0)
    await force(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", audience, "actorId", action, "recordType", "recordId", after, "requestId") SELECT $1, "tenantId", "companyId", 'SYSTEM', $1, 'orders.endAsks', 'SalesOrder', id, $3, 'made-up' FROM "SalesOrder" WHERE id = $2`, [newId(), id, JSON.stringify({ approvalRequestIds: [newId()], taskIds: [newId()], changeRequestIds: [newId()] })])
    expect((await ok('sales', 'GET', `${orderUrl(id)}/take-backs`)).asksEnded).toBe(3)
    await expect(admin(`UPDATE "SalesOrder" SET status = 'SHIPPED', "closedAt" = NULL WHERE id = $1`, [id])).rejects.toThrow(/it never changes/)
    expect((await call('reader', 'POST', `${orderUrl(id)}/close/take-back`, {})).statusCode).toBe(403)
    expect(await ok('sales', 'POST', `${orderUrl(id)}/close/take-back`, {})).toMatchObject({ status: 'SHIPPED' })
    expect((await refused('sales', 'POST', `${orderUrl(id)}/close/take-back`, {}, 409)).message).toContain('not closed')
  })
  it('a no to an order the customer sent: it waits for our answer again, and can be confirmed', async () => {
    const draft = await draftWith(jackets([{ size: '50', quantity: 2 }]))
    await force(`UPDATE "PortalOrderRequest" SET status = 'SENT', number = $2, "sentAt" = now(), "sentById" = "createdById" WHERE id = $1`, [draft.id, `MADE-UP-${draft.id.slice(-6)}`])
    await ok('sales', 'POST', `${requestUrl(draft.id)}/refuse`, { version: draft.version, reason: 'Made-up: we cannot make this' })
    const back = `${requestUrl(draft.id)}/refuse/take-back`
    expect(await ok('reader', 'GET', back)).toMatchObject({ refused: { told: false, door: { offered: false, held: null, asksReason: false } } })
    await expect(admin(`UPDATE "PortalOrderRequest" SET status = 'SENT', "decidedAt" = NULL, "decidedById" = NULL, "refuseReason" = NULL WHERE id = $1`, [draft.id])).rejects.toThrow(/it never changes again/)
    expect((await call('reader', 'POST', back, {})).statusCode).toBe(403)
    const answer = await ok('sales', 'POST', back, {})
    expect(await admin(`SELECT status::text AS status, "decidedAt", "refuseReason" FROM "PortalOrderRequest" WHERE id = $1`, [draft.id])).toEqual([{ status: 'SENT', decidedAt: null, refuseReason: null }])
    expect(await ok('sales', 'GET', back)).toMatchObject({ refused: null, version: answer.version })
    const body = { version: answer.version, as: 'ORDER' }
    const look = await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm/look`, body)
    expect((await ok('sales', 'POST', `${requestUrl(draft.id)}/confirm`, { ...body, ...answersOf(look) })).made.salesOrderId).toBeTruthy()
  })
})

describe('the way of one order reaches the floor', () => {
  /** The stops of each basket's printed card, by basket code. */
  const cardsOf = async (id: string): Promise<Json[]> => (await ok('sales', 'GET', `/production/orders/${id}/print-sheet`)).cards as Json[]
  const stops = (card: Json): number[] => (card.steps as Json[]).map((step) => step.departmentNumber as number)
  const lineOf = async (id: string) => (await admin<{ id: string; partyId: string }>(`SELECT id, "partyId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [id]))[0]!
  const giveWay = async (id: string, departments: string[]) => {
    const line = await lineOf(id)
    await force(`INSERT INTO "SalesOrderLineRoute" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "exceptionSteps", "exceptionReason", "exceptionById", "exceptionAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'Made-up: embossed first', $8, now(), now())`, [newId(), A.tenant, A.companyA, line.partyId, id, line.id, JSON.stringify(departments.map((departmentId) => ({ departmentId, minutes: null }))), SALES_ID])
  }
  it('each basket walks the way of its own line: a stop left out, one added at its place; the card says the same; an order with no way of its own keeps the product’s', async () => {
    const plain = await confirmedOrder()
    await printOrder(plain)
    const product = stops((await cardsOf(plain))[0]!)
    expect(product.length).toBeGreaterThan(2)
    const all = await admin<{ id: string; number: number }>(`SELECT d.id, d.number FROM "Department" d WHERE d."tenantId" = $1 AND (d."companyId" IS NULL OR d."companyId" = $2)`, [A.tenant, A.companyA])
    const idOfNumber = (number: number) => all.find((department) => department.number === number)!.id
    // A department the product does not go to, with a step to work there and a work place at this site.
    const [extra] = await admin<{ id: string; number: number }>(
      `SELECT d.id, d.number FROM "Department" d JOIN "Operation" o ON o."tenantId" = d."tenantId" AND o."departmentId" = d.id AND o."departmentDefault" AND o.status = 'ACTIVE'
        WHERE d."tenantId" = $1 AND NOT (d.number = ANY($2::int[])) AND EXISTS (SELECT 1 FROM "WorkCentre" w WHERE w."siteId" = $3 AND w.status = 'ACTIVE' AND w.kind = o."workCentreKind") ORDER BY d.number LIMIT 1`,
      [A.tenant, product, A.siteA1],
    )
    expect(extra, 'the seed has a department beside the product’s way').toBeDefined()
    const way = [product[0]!, extra!.number, ...product.slice(2)]
    const own = await confirmedOrder()
    await giveWay(own, way.map(idOfNumber))
    await printOrder(own)
    for (const card of await cardsOf(own)) expect(stops(card)).toEqual(way)
    // On the database: one skip and one add for each basket, in one act; the added step stands before the last one and is nobody else's.
    const edits = await admin<{ kind: string; bundleId: string; seq: number }>(`SELECT e.kind::text AS kind, e."bundleId", o.seq FROM "BasketRouteEdit" e JOIN "WorkOrderOperation" o ON o.id = e."operationId" WHERE e."bundleId" = ANY($1::uuid[]) ORDER BY e."bundleId", e.kind`, [(await basketsOf(own)).map((basket) => basket.id)])
    expect(edits.map((edit) => edit.kind)).toEqual((await basketsOf(own)).flatMap(() => ['SKIP', 'ADD']))
    expect(await admin(`SELECT id FROM "BasketRouteEdit" WHERE "bundleId" = ANY($1::uuid[])`, [(await basketsOf(plain)).map((basket) => basket.id)])).toEqual([])
    expect(stops((await cardsOf(plain))[0]!)).toEqual(product)
  })
  it('what the floor cannot do is said before the press, and does not stop it: every basket ends at the last stop', async () => {
    const plain = await confirmedOrder()
    await printOrder(plain)
    const product = stops((await cardsOf(plain))[0]!)
    const all = await admin<{ id: string; number: number }>(`SELECT id, number FROM "Department" WHERE "tenantId" = $1`, [A.tenant])
    const own = await confirmedOrder()
    await giveWay(own, product.slice(0, -1).map((number) => all.find((department) => department.number === number)!.id))
    const preview = await ok('sales', 'GET', `${printUrl(own)}/print-start`)
    expect(preview.problems).toContainEqual(expect.objectContaining({ code: 'WAY_LAST_STAYS', class: 'WARN' }))
    expect(preview.refused).toBe(false)
    await printOrder(own)
    for (const card of await cardsOf(own)) expect(stops(card)).toEqual(product)
  })
})

describe('late, the one rule of every page of Sales', () => {
  it('the floor’s word makes an order late before its day is over; the lists, their numbers and the order’s page say the same; an answer ends it', async () => {
    const id = await confirmedOrder()
    await printOrder(id)
    const [basket] = await basketsOf(id)
    const [site] = await admin<{ siteId: string; workOrderId: string }>(`SELECT w."siteId", b."workOrderId" FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE b.id = $1`, [basket!.id])
    const lateNow = async () => {
      const list = await ok('sales', 'GET', '/sales/orders?late=true&limit=100')
      const bar = await ok('sales', 'GET', `/sales/orders?f=${encodeURIComponent('promised:late')}&limit=100`)
      const sheet = await ok('sales', 'GET', '/sales/orders/sheet?limit=100')
      const board = await ok('sales', 'GET', '/sales/orders/board')
      const own = (await ok('sales', 'GET', orderUrl(id))).order
      const ids = (rows: Json[]) => rows.map((row) => row.id as string).sort()
      expect(ids(bar.orders)).toEqual(ids(list.orders))
      expect((board.tiles as Json[]).find((tile) => tile.key === 'late')?.count).toBe(list.orders.length)
      expect(sheet.tiles.late).toBe(list.orders.length)
      const row = (sheet.rows as Json[]).find((entry) => entry.id === id)!
      expect(row.late).toEqual(own.late)
      expect(row.news.late).toBe(own.late !== null)
      expect((list.orders as Json[]).find((entry) => entry.id === id)?.late ?? null).toEqual(own.late)
      return own.late as Json | null
    }
    expect(await lateNow()).toBeNull()
    const warning = newId()
    await force(`INSERT INTO "FloorLateWarning" (id, "tenantId", "siteId", "workOrderId", "bundleId", days, reason, state, "updatedAt") VALUES ($1, $2, $3, $4, $5, 2, 'MATERIAL', 'OPEN', now())`, [warning, A.tenant, site!.siteId, site!.workOrderId, basket!.id])
    expect(await lateNow()).toEqual({ why: 'FLOOR_SAYS', days: 2 })
    // The day that is over is a fact: it goes before what the floor expects.
    await force(`UPDATE "SalesOrder" SET "promiseDate" = (now() - interval '4 days')::date WHERE id = $1`, [id])
    expect(await lateNow()).toMatchObject({ why: 'DAY_OVER' })
    await force(`UPDATE "SalesOrder" SET "promiseDate" = '2099-03-01' WHERE id = $1`, [id])
    await force(`UPDATE "FloorLateWarning" SET state = 'KEPT', "answeredAt" = now(), "answeredById" = $2 WHERE id = $1`, [warning, SALES_ID])
    expect(await lateNow()).toBeNull()
  })
})
