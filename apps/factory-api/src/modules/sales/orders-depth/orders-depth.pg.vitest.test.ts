import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import type { FactoryDatabase } from '@nexus/factory-db'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { SHEET_TYPES } from '@nexus/factory-domain/imports/job'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor, type CommandCaller } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'
import { createGateway } from '../../../platform/gateway/gateway'
import { applyPlan, planImport } from '../../../platform/imports/worker'
import { systemContext } from '../../../platform/outbox/system'
import { notTrueAnyMore } from '../../../platform/email-out/mailbox/still-true'
import { confirmationMailChanged } from './confirmation-mail'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'

/**
 * Orders in depth (B-W2b-303; SAL-201, SAL-205, SAL-207, SAL-208, SAL-215, SAL-277; SO1:01, SO1:02) on the local stack with the
 * app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and every
 * guard is real), tenant A from EVERY seed (SEED-C1 with company A: PO number required, a credit limit with the credit rule OFF;
 * the seasons FW27, SS28 and FW26 closed; the approvals seed's SALES_ORDER rule OFF). Test sessions hold the role templates'
 * grants; the approver is a person with the finance role assignment. A FAKE file store and the seeded FAKE mail account.
 * Every name and number is made up.
 *
 * What it walks: seasons (list for a style picker, make, refusals, change, close and reopen; a quote's draft and an order name
 * one; a closed one refused; a copy keeps it); priority (urgent with its reason, refusals, a selection); an order waiting for a
 * yes (a SALES_ORDER rule on → PENDING_APPROVAL with its request; the asker refused; Finance's yes → CONFIRMED and
 * sales_order.status_changed; a no → CANCELLED with the reason; asked again after a withdrawal); the office's order of an
 * accepted quote (the season carried; a size outside the released scope refused, SO1:02; an amendment refused likewise);
 * several orders from one (a whole line with its delivery address, sizes of another; the order keeps the rest without a
 * re-acceptance; refusals); the confirmation (made once per contents, out of date after a printed change, sent on the
 * thread, refused while waiting); the sheet import (dry run, an error row in words, the apply, an order imported twice refused).
 * B-CP-011 (the money wall): the sales role holds no price grain, so the orders and quote lines typed with a price are the
 * Owner's (a Sales body that sends one is refused 403); Sales still sets priority and seasons, splits, cancels and imports.
 * B-CP-015: the confirmation shows prices, so the Owner makes and mails it (Sales: 403 PRICED_DOCUMENT, one case each).
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders-depth/`.
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'

const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'orders-depth-303'
const sid = (key: string) => seedUuid(NS, key)
const A = { tenant: sid('tenant'), companyA: sid('company:A'), companyB: sid('company:B') }

const PEOPLE = { sales: newId(), sales2: newId(), finance: newId(), owner: newId(), reader: newId() } as const
type Person = keyof typeof PEOPLE
const ROLE_OF: Record<Person, string> = { sales: 'sales', sales2: 'sales', finance: 'finance', owner: 'owner', reader: 'read_only' }

function grantsOf(role: string): Grant[] {
  const template = templateOf(role)!
  return [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }]
}
const SESSIONS: Record<string, SessionContext> = {}

let h: Harness
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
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
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `w2b303-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': freshKey() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const paths = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
const outbox = async (type: string, subject?: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ${subject ? 'AND subject = $3' : ''} ORDER BY "occurredAt", id`, subject ? [A.tenant, type, subject] : [A.tenant, type])).map((row) => row.payload)
const system = (): CommandCaller => callerFor(h.database, systemContext(A.tenant, `test-${run}-${++keys}`))
const orderRow = (orderId: string) => one<Json>(`SELECT id, number, status::text AS status, version, "quoteVersionId", "seasonId", "priorityLevel"::text AS "priorityLevel", "urgentReason", "cancelReason", "netAmount", "grossAmount", "confirmationVersion", "confirmationSentAt", "shipTo", "customerRef" FROM "SalesOrder" WHERE id = $1`, [orderId])
const tasksOf = (orderId: string) => admin<Json>(`SELECT id, status::text AS status, "requestedById", version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 ORDER BY "requestedAt", id`, [orderId])

let p1: string
let financeRoleId: string
const S = { fw27: '', ss28: '', fw26: '' }
let blk: { styleId: string; colourwayId: string; sizes: string[]; revisionId: string | null }
let red: { styleId: string; colourwayId: string; sizes: string[] }
let jkt02: { styleId: string; colourwayId: string; sizes: string[] }

const typed = (customerRef: string, extra: Json = {}) => ({
  companyId: A.companyA,
  partyId: p1,
  customerRef,
  lines: [
    { styleId: blk.styleId, colourwayId: blk.colourwayId, unitPrice: '100', sizes: blk.sizes.slice(0, 2).map((size) => ({ size, quantity: 3 })) },
    { styleId: red.styleId, colourwayId: red.colourwayId, unitPrice: '110', sizes: red.sizes.slice(0, 1).map((size) => ({ size, quantity: 2 })) },
  ],
  ...extra,
})

beforeAll(async () => {
  h = await startHarness('orders_depth_w2b303')
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: h.database, namespace: NS })
  }
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  const roleIds = new Map((await admin<{ id: string; key: string }>(`SELECT id, key FROM "Role" WHERE "tenantId" = $1`, [A.tenant])).map((row) => [row.key, row.id]))
  financeRoleId = roleIds.get('finance')!
  for (const [person, role] of Object.entries(ROLE_OF) as Array<[Person, string]>) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [PEOPLE[person], A.tenant, `w2b303-${person}-${run}@example.com`, `Made-up ${person}`])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), A.tenant, PEOPLE[person], roleIds.get(role)])
    SESSIONS[person] = { audience: 'office', tenantId: A.tenant, actorId: PEOPLE[person], grants: grantsOf(role) }
  }
  p1 = (await one<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-C1'`, [A.tenant])).id
  // Company A's letterhead (c.c. art. 2250: the confirmation PDF prints it; made-up numbers).
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
  // SEED-JKT-02 (P1's own label, its revision RELEASED) in BLK: the quote of the released-scope test.
  jkt02 = await one(`SELECT s.id AS "styleId", c.id AS "colourwayId", (SELECT array_agg(v.size ORDER BY v.size) FROM "Variant" v WHERE v."colourwayId" = c.id AND v.status = 'ACTIVE') AS sizes FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id WHERE s."tenantId" = $1 AND s.code = 'SEED-JKT-02' AND c.code = 'BLK'`, [A.tenant])
  for (const code of ['FW27', 'SS28', 'FW26'] as const) S[code.toLowerCase() as keyof typeof S] = (await one<{ id: string }>(`SELECT id FROM "Season" WHERE "tenantId" = $1 AND "companyId" = $2 AND code = $3`, [A.tenant, A.companyA, code])).id
  // SEED-SO-0001's two size-grid lines (the jacket in BLK and RED, sizes offered), typed again on made-up orders.
  const lines = await admin<{ styleId: string; colourwayId: string; code: string; revisionId: string | null; sizes: string[] }>(
    `SELECT l."styleId", l."colourwayId", c.code, l."styleRevisionId" AS "revisionId", (SELECT array_agg(s.size ORDER BY s.size) FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes
       FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE o."tenantId" = $1 AND o.number = 'SEED-SO-0001' ORDER BY l.seq`,
    [A.tenant],
  )
  blk = lines.find((line) => line.code === 'BLK')!
  red = lines.find((line) => line.code === 'RED')!
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-orders-depth-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await h?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

// ---- seasons (SAL-277; SO1:01) --------------------------------------------------------------------------------------------

describe('seasons per company (SAL-277)', () => {
  let made: Json

  it('lists the seasons with their state and the styles that carry the code (the style picker reads it); finance keeps them', async () => {
    const list = await ok('sales', 'GET', `/sales/seasons?companyId=${A.companyA}`)
    expect(list.seasons.map((row: Json) => [row.code, row.status])).toEqual(expect.arrayContaining([['FW27', 'OPEN'], ['SS28', 'OPEN'], ['FW26', 'CLOSED']]))
    expect(list.seasons.find((row: Json) => row.code === 'FW27').styles).toBeGreaterThan(0)
    expect(list.mayManage).toBe(false)
    expect((await ok('finance', 'GET', `/sales/seasons?companyId=${A.companyA}&status=OPEN`)).seasons.every((row: Json) => row.status === 'OPEN')).toBe(true)
  })

  it('makes a season (code unique per company); refuses bad dates, a twin code and a writer without sales settings', async () => {
    made = (await ok('finance', 'POST', '/sales/seasons', { companyId: A.companyA, code: 'SS29', name: 'Spring-Summer 2029 (made-up)', startsOn: '2029-03-01', endsOn: '2029-08-31', orderBookClosesOn: '2028-10-31' }, 201)).season
    expect(made).toMatchObject({ code: 'SS29', status: 'OPEN', state: 'OPEN', mayManage: true, styles: 0, orders: 0 })
    expect(paths(await no('finance', 'POST', '/sales/seasons', { companyId: A.companyA, code: 'SS30', name: 'X', startsOn: '2030-03-01', endsOn: '2030-01-01' }, 400))).toEqual(['body/endsOn'])
    expect((await no('finance', 'POST', '/sales/seasons', { companyId: A.companyA, code: 'ss29', name: 'Twin', startsOn: '2029-03-01', endsOn: '2029-08-31' }, 409)).message).toMatch(/has a season ss29 already|has a season SS29 already/i)
    await no('sales', 'POST', '/sales/seasons', { companyId: A.companyA, code: 'SS31', name: 'No', startsOn: '2031-03-01', endsOn: '2031-08-31' }, 403)
    expect(await outbox('season.changed', made.id)).toEqual([expect.objectContaining({ code: 'SS29', change: 'MADE' })])
  })

  it('changes it at its version (the code stays), closes and reopens it', async () => {
    const changed = (await ok('finance', 'PATCH', `/sales/seasons/${made.id}`, { version: made.version, name: 'SS29 (made-up, renamed)' })).season
    expect(changed).toMatchObject({ code: 'SS29', name: 'SS29 (made-up, renamed)', version: made.version + 1 })
    await no('finance', 'PATCH', `/sales/seasons/${made.id}`, { version: made.version, name: 'Stale' }, 409)
    const closed = (await ok('finance', 'POST', `/sales/seasons/${made.id}/close`, { version: changed.version })).season
    expect(closed).toMatchObject({ status: 'CLOSED', state: 'CLOSED', closedBy: 'Made-up finance' })
    const reopened = (await ok('finance', 'POST', `/sales/seasons/${made.id}/reopen`, { version: closed.version })).season
    expect(reopened).toMatchObject({ status: 'OPEN', closedAt: null })
    expect((await outbox('season.changed', made.id)).map((row) => row.change)).toEqual(['MADE', 'CHANGED', 'CLOSED', 'REOPENED'])
  })

  it("a quote's draft names an open season; a closed one is refused in words; a copy keeps it", async () => {
    const q2 = await one<Json>(`SELECT q.id, q.version, q."partyId" FROM "Quote" q WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0002'`, [A.tenant])
    const set = await ok('sales', 'PUT', `/sales/quotes/${q2.id}/season`, { version: q2.version, seasonId: S.ss28 })
    expect(set.season).toMatchObject({ quoteId: q2.id, seasonId: S.ss28, code: 'SS28' })
    const closed = await no('sales', 'PUT', `/sales/quotes/${q2.id}/season`, { version: q2.version + 1, seasonId: S.fw26 }, 409)
    expect(closed.message).toBe('Season FW26 is closed: name an open season, or reopen it first.')
    expect(paths(await no('sales', 'PUT', `/sales/quotes/${q2.id}/season`, { version: q2.version + 1, seasonId: sid('intake:season:B:FW27') }, 400))).toEqual(['body/seasonId'])
    const copy = await ok('sales', 'POST', `/sales/quotes/${q2.id}/duplicate`, {}, 201)
    const copied = await one<Json>(`SELECT v."seasonId" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q.id = $1`, [copy.quote.id])
    expect(copied.seasonId).toBe(S.ss28)
    expect(await outbox('quote.season_changed', q2.id)).toEqual([expect.objectContaining({ seasonId: S.ss28, code: 'SS28', partyId: q2.partyId /* B-SA-004b: the quote's own customer */ })])
  })
})

// ---- priority (SAL-207) ---------------------------------------------------------------------------------------------------

let orderA: Json
let orderB: Json

describe('priority and the urgent flag (SAL-207)', () => {
  it('a typed order names its season and priority; urgent needs its reason', async () => {
    // B-CP-011: the seller may not send the typed prices (refused, nothing made); the Owner types the orders.
    await no('sales', 'POST', '/sales/orders/manual', typed('PO-303-A', { seasonId: S.fw27, priorityLevel: 'HIGH' }), 403)
    expect(paths(await no('owner', 'POST', '/sales/orders/manual', typed('PO-303-A', { priorityLevel: 'URGENT' }), 400))).toEqual(['body/urgentReason'])
    expect((await no('owner', 'POST', '/sales/orders/manual', typed('PO-303-A', { seasonId: S.fw26 }), 409)).message).toBe('Season FW26 is closed: name an open season, or reopen it first.')
    orderA = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-303-A', { seasonId: S.fw27, priorityLevel: 'HIGH' }), 201)).order
    expect(await orderRow(orderA.id)).toMatchObject({ status: 'CONFIRMED', seasonId: S.fw27, priorityLevel: 'HIGH', urgentReason: null })
    orderB = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-303-B'), 201)).order
  })

  it('sets the level at the version read, the reason with URGENT only; the record and the list read it', async () => {
    const row = await orderRow(orderA.id)
    expect(paths(await no('sales', 'PUT', `/sales/orders/${orderA.id}/priority`, { version: row.version, priorityLevel: 'LOW', urgentReason: 'Not with LOW' }, 400))).toEqual(['body/urgentReason'])
    const set = await ok('sales', 'PUT', `/sales/orders/${orderA.id}/priority`, { version: row.version, priorityLevel: 'URGENT', urgentReason: 'Made-up race on Sunday', priority: 5 })
    expect(set.priority).toMatchObject({ changed: true, priorityLevel: 'URGENT', urgentReason: 'Made-up race on Sunday', priority: 5, version: row.version + 1 })
    await no('sales', 'PUT', `/sales/orders/${orderA.id}/priority`, { version: row.version, priorityLevel: 'LOW' }, 409)
    await no('reader', 'PUT', `/sales/orders/${orderA.id}/priority`, { version: row.version + 1, priorityLevel: 'LOW' }, 403)
    expect(await outbox('sales_order.priority_changed', orderA.id)).toEqual([expect.objectContaining({ from: 'HIGH', to: 'URGENT', priority: 5, urgent: true })])
    const depth = await ok('reader', 'GET', `/sales/orders/${orderA.id}/depth`)
    expect(depth).toMatchObject({ priority: { level: 'URGENT', urgentReason: 'Made-up race on Sunday', number: 5 }, season: { code: 'FW27' }, waiting: null })
    const rows = await ok('reader', 'GET', `/sales/orders/depth?orderIds=${orderA.id},${orderB.id}`)
    expect(rows.orders.map((entry: Json) => [entry.number, entry.priority.level, entry.season?.code ?? null])).toEqual([
      [orderA.number, 'URGENT', 'FW27'],
      [orderB.number, 'NORMAL', null],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
  })

  it('"Set priority" on a selection: one command, a closed order named with why', async () => {
    const result = await ok('sales', 'POST', '/sales/orders/priority', { orderIds: [orderA.id, orderB.id], priorityLevel: 'HIGH' })
    expect(result).toMatchObject({ priorityLevel: 'HIGH', changed: expect.arrayContaining([orderA.id, orderB.id]), skipped: [], unknown: 0 })
    expect((await orderRow(orderA.id)).urgentReason).toBeNull()
    expect(paths(await no('sales', 'POST', '/sales/orders/priority', { orderIds: [orderA.id], priorityLevel: 'URGENT' }, 400))).toEqual(['body/urgentReason'])
  })
})

// ---- the confirmation (SAL-208) ---------------------------------------------------------------------------------------------

describe('the order confirmation (SAL-208)', () => {
  it('keeps version 1; the same contents give it back; a printed change makes it out of date', async () => {
    // B-CP-011: the confirmation shows prices (B-CP-015): as Sales worker making it is 403 in words, nothing made; the Owner makes it.
    const bySales = await no('sales', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 403)
    expect(bySales.issues).toMatchObject([{ path: 'refusal/PRICED_DOCUMENT', message: 'It shows prices: it is made by someone who sees prices.' }])
    expect(await outbox('sales_order.confirmation_made', orderA.id)).toEqual([])
    const first = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 201)
    expect(first).toMatchObject({ made: true, version: 1, confirmation: { upToDate: true, sentAt: null, versions: [expect.objectContaining({ version: 1, number: `${orderA.number} v1`, sent: false })] } })
    const file = await one<Json>(`SELECT "recordType", "recordId", "contentType", visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [first.fileId])
    expect(file).toMatchObject({ recordType: 'SalesOrder', recordId: orderA.id, contentType: 'application/pdf' })
    expect(file.visibility).toEqual(expect.arrayContaining(['OFFICE', 'PARTNER']))
    const again = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 201)
    expect(again).toMatchObject({ made: false, version: 1, fileId: first.fileId })
    const row = await orderRow(orderA.id)
    await ok('sales', 'PUT', `/sales/orders/${orderA.id}/season`, { version: row.version, seasonId: S.ss28 })
    expect((await ok('reader', 'GET', `/sales/orders/${orderA.id}/confirmation`)).confirmation.upToDate).toBe(false)
    expect(await outbox('sales_order.confirmation_made', orderA.id)).toEqual([expect.objectContaining({ version: 1, fileId: first.fileId })])
  })

  it('a letterhead that is not complete is said when the confirmation is read, before anybody presses Send', async () => {
    expect((await ok('reader', 'GET', `/sales/orders/${orderA.id}/confirmation`)).confirmation.letterheadMissing).toBe(false)
    await admin(`UPDATE "Company" SET "reaNumber" = NULL WHERE id = $1`, [A.companyA])
    try {
      expect((await ok('reader', 'GET', `/sales/orders/${orderA.id}/confirmation`)).confirmation.letterheadMissing).toBe(true)
      await no('owner', 'POST', `/sales/orders/${orderA.id}/confirmation/send`, { to: ['buyer.p1@example.com'], language: 'en' }, 409)
    } finally {
      await admin(`UPDATE "Company" SET "reaNumber" = '0000001' WHERE id = $1`, [A.companyA])
    }
  })

  it('a line in another colour: the confirmation names it, and what a person typed at the end of our words stays, with a word to look', async () => {
    const words = await one<{ code: string; it: string; black: string; red: string }>(
      `SELECT s.code, COALESCE(s."nameI18n"->>'it', s.name) AS it, b.name AS black, r.name AS red FROM "Style" s, "Colourway" b, "Colourway" r WHERE s.id = $1 AND b.id = $2 AND r.id = $3`,
      [blk.styleId, blk.colourwayId, red.colourwayId],
    )
    const ours = (colour: string) => `${words.code} ${words.it} - ${colour}`
    const cases = [
      { typed: undefined, after: ours(words.red), looks: false },
      { typed: `${ours(words.black)}, made to measure`, after: `${ours(words.red)}, made to measure`, looks: false },
      { typed: `${ours(words.black)} - size 60 out of the chart, made to measure`, after: `${ours(words.red)} - size 60 out of the chart, made to measure`, looks: false },
      { typed: `${ours(words.black)}, red zip`, after: `${ours(words.red)}, red zip`, looks: true },
      { typed: `${words.code} for Anna - ${words.black}`, after: `${words.code} for Anna - ${words.black}`, looks: true },
    ]
    for (const [index, { typed: description, after, looks }] of cases.entries()) {
      const sizes = red.sizes.slice(0, 1).map((size) => ({ size, quantity: 2 }))
      const made = (await ok('owner', 'POST', '/sales/orders/manual', typed(`PO-COLOUR-${index}`, { language: 'it', lines: [{ styleId: blk.styleId, colourwayId: blk.colourwayId, unitPrice: '100', sizes, description }] }), 201)).order
      const [line] = await admin<{ id: string; description: string }>('SELECT id, description FROM "SalesOrderLine" WHERE "orderId" = $1', [made.id])
      expect(line!.description).toBe(description ?? ours(words.black))
      const change = async () => ({ version: (await orderRow(made.id)).version, reason: 'Made-up: red.', lines: [{ id: line!.id, colourwayId: red.colourwayId, sizes }] })
      const warned = await no('owner', 'POST', `/sales/orders/${made.id}/amendments`, await change(), 409)
      expect(warned.issues[0].words.it.includes(`restano: "${after}"`), after).toBe(looks)
      await ok('owner', 'POST', `/sales/orders/${made.id}/amendments`, { ...(await change()), override: { reason: 'Made-up: the customer wants red.', codes: ['LINE_OTHER_COLOURWAY'] } }, 201)
      const { fileId } = await ok('owner', 'POST', `/sales/orders/${made.id}/confirmation`, {}, 201)
      const file = await one<{ storeAccountId: string; storageKey: string; sizeBytes: number }>('SELECT "storeAccountId", "storageKey", "sizeBytes" FROM "StoredFile" WHERE id = $1', [fileId])
      const paper = pdfFlatText((await processFiles().storage.read(system(), file.storeAccountId, file.storageKey, Number(file.sizeBytes)))!)
      // The words of our own are in the paper's language; what a person typed stays as it is.
      expect(paper).toContain(after.replace(' - size 60 out of the chart', ' - taglia 60 fuori misura').replace(', made to measure', ', su misura'))
      if (!looks) expect(paper).not.toContain(` - ${words.black}`)
    }
  })

  it('sends a new version on the order thread (the FAKE mail account), then sentAt and the version together', async () => {
    // B-CP-011: as Sales worker mailing it is 403 in words (nothing made or mailed); the Owner sends it.
    const bySales = await no('sales', 'POST', `/sales/orders/${orderA.id}/confirmation/send`, { to: ['buyer.p1@example.com'] }, 403)
    expect(bySales.issues).toMatchObject([{ path: 'refusal/PRICED_DOCUMENT', message: 'It shows prices: it is sent by someone who sees prices.' }])
    expect(await outbox('sales_order.confirmation_sent', orderA.id)).toEqual([])
    const sent = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation/send`, { to: ['buyer.p1@example.com'] }, 201)
    expect(sent).toMatchObject({ version: 2, made: true, confirmation: { sentVersion: 2, upToDate: true } })
    expect(sent.confirmation.sentAt).not.toBeNull()
    const outbound = await one<Json>(`SELECT subject, "recordType", "recordId", "to" FROM "EmailOutbound" WHERE id = $1`, [sent.outboundId])
    expect(outbound).toMatchObject({ recordType: 'SalesOrder', recordId: orderA.id, to: ['buyer.p1@example.com'] })
    // Q2b = A (next round PR-12, D6): the mail names the customer's own number and the version ("#12 v2"), never the office's SO-…;
    // the office's versions list keeps the office's ("SO-… v1", above).
    const { customerSeq } = await one<{ customerSeq: number }>(`SELECT "customerSeq" FROM "SalesOrder" WHERE id = $1`, [orderA.id])
    expect(outbound.subject).toContain(`#${customerSeq} v2`)
    expect(outbound.subject).not.toContain(orderA.number)
    const pdf = await one<{ originalName: string }>(`SELECT f."originalName" FROM "GeneratedDocument" g JOIN "StoredFile" f ON f.id = g."fileId" WHERE g."recordType" = 'SalesOrder' AND g."recordId" = $1 AND g.version = 2`, [orderA.id])
    expect(pdf.originalName).toBe(`Conferma d'ordine #${customerSeq} v2.pdf`)
    expect(await orderRow(orderA.id)).toMatchObject({ confirmationVersion: 2 })
    expect(await outbox('sales_order.confirmation_sent', orderA.id)).toEqual([expect.objectContaining({ version: 2, outboundId: sent.outboundId })])
    await no('reader', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 403)
  })

  // ── B-OC-014 (order changes tab R10): every send, not only the last ──
  it('B-OC-014: a second version sent (made in English) — both read sent, two sends newest first, with their addresses and who sent them', async () => {
    const again = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation/send`, { to: ['buyer.p1@example.com'], language: 'en' }, 201)
    expect(again).toMatchObject({ version: 3, made: true, confirmation: { sentVersion: 3 } })
    const read = (await ok('reader', 'GET', `/sales/orders/${orderA.id}/confirmation`)).confirmation
    expect(read.versions.map((version: Json) => [version.version, version.sent])).toEqual([[3, true], [2, true], [1, false]])
    expect(read.sends).toEqual([
      { version: 3, at: expect.any(String), to: ['buyer.p1@example.com'], by: 'Made-up owner' },
      { version: 2, at: expect.any(String), to: ['buyer.p1@example.com'], by: 'Made-up owner' },
    ])
    expect(Date.parse(read.sends[0].at)).toBeGreaterThanOrEqual(Date.parse(read.sends[1].at))
  })

  // ── oc-fx5 (order changes walk problem 14): a send the order itself records, with no audit row for it ──
  it('the order’s own last send counts when no audit row covers its version (SEED-SO-W39-02, sent by the seeds): no addresses, nobody named', async () => {
    const seeded = await one<{ id: string; confirmationSentAt: Date; confirmationVersion: number }>(`SELECT id, "confirmationSentAt", "confirmationVersion" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-W39-02'`, [A.tenant])
    expect(seeded.confirmationVersion).toBe(1)
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = 'orders.sendConfirmation' AND "recordId" = $1`, [seeded.id])).toEqual([])
    const read = (await ok('reader', 'GET', `/sales/orders/${seeded.id}/confirmation`)).confirmation
    expect(read).toMatchObject({ sentVersion: 1, sentAt: seeded.confirmationSentAt.toISOString() })
    expect(read.sends).toEqual([{ version: 1, at: seeded.confirmationSentAt.toISOString(), to: [], by: null }])
    expect(read.versions.find((version: Json) => version.version === 1)).toMatchObject({ sent: true })
    // An order whose sends all have their audit rows gets no second row for its last one (orderA above: v3 and v2, nothing more).
    expect((await ok('reader', 'GET', `/sales/orders/${orderA.id}/confirmation`)).confirmation.sends.map((send: Json) => send.version)).toEqual([3, 2])
  })
  // ── end oc-fx5 ──
  // ── end B-OC-014 ──

  // owr-s2-fx4 (the owr-s2-fx3 leak, the document side): SalesOrderLine.note is the office's floor note ("For the floor — no
  // prices"). The confirmation is the customer's document: the note is not in what it prints, so a floor note written on a line
  // changes nothing — the same contents give the same version and file back (the fingerprint holds everything printed).
  it('owr-s2-fx4: a floor note on a line is never printed — the confirmation gives the same version and file back', async () => {
    const before = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 201)
    const line = await one<{ id: string; note: string | null }>(`SELECT id, note FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [orderA.id])
    // Written around the guards (the office writes a line's note through its amendment): what is printed is tested.
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "SalesOrderLine" SET note = $2 WHERE id = $1`, [line.id, 'FX4 floor note: stitch the cuffs twice, for the floor only'])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    try {
      expect(await one(`SELECT note FROM "SalesOrderLine" WHERE id = $1`, [line.id])).toEqual({ note: 'FX4 floor note: stitch the cuffs twice, for the floor only' })
      const after = await ok('owner', 'POST', `/sales/orders/${orderA.id}/confirmation`, {}, 201)
      expect(after).toMatchObject({ made: false, version: before.version, fileId: before.fileId })
    } finally {
      await admin('SET session_replication_role = replica')
      try {
        await admin(`UPDATE "SalesOrderLine" SET note = $2 WHERE id = $1`, [line.id, line.note])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
  })
})

// ---- an order waiting for a yes (SAL-205) -----------------------------------------------------------------------------------

let ruleId: string

describe('orders waiting for a yes (SAL-205)', () => {
  let waiting: Json

  it('lists SALES_ORDER as a registered kind; with no rule on an order goes on as today', async () => {
    const kinds = await ok('owner', 'GET', '/approvals/kinds')
    expect(kinds.kinds.find((kind: Json) => kind.kind === 'SALES_ORDER')).toMatchObject({ recordType: 'SalesOrder', label: { en: 'Sales order' } })
    expect(kinds.notRegistered).not.toContain('SALES_ORDER')
    expect((await orderRow(orderB.id)).status).toBe('CONFIRMED')
  })

  it('a rule on: a typed order is made PENDING_APPROVAL with its request; its confirmation waits; the asker may not decide', async () => {
    const rule = (await ok('owner', 'POST', '/approvals/rules', { kind: 'SALES_ORDER', companyId: A.companyA, name: 'Every order over 1 (made-up)', condition: { combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gt', value: '1' }] }, approver: { roleId: financeRoleId }, sequence: 3, dueHours: 24 }, 201)).rule
    ruleId = rule.id
    await ok('owner', 'PUT', `/approvals/rules/${rule.id}`, { version: rule.version, active: true })
    // B-CP-011: the Owner types the order (its prices), so the Owner is the asker here.
    waiting = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-303-W1'), 201)).order
    expect(waiting.status).toBe('PENDING_APPROVAL')
    const tasks = await tasksOf(waiting.id)
    expect(tasks).toEqual([expect.objectContaining({ status: 'PENDING', requestedById: PEOPLE.owner })])
    const state = await ok('owner', 'GET', `/sales/orders/${waiting.id}/approval`)
    expect(state).toMatchObject({ waiting: true, reasons: [expect.objectContaining({ reason: 'REQUEST_PENDING' })], creditHold: null, may: { ask: false, withdraw: true } })
    expect(state.requests[0]).toMatchObject({ status: 'PENDING', approver: 'Finance', mine: true })
    // B-CP-011: the confirmation is a price holder's (B-CP-015); the Owner's is held while the order waits.
    expect((await no('owner', 'POST', `/sales/orders/${waiting.id}/confirmation`, {}, 409)).message).toMatch(/waits for a yes/)
    const own = await call('owner', 'POST', `/approvals/tasks/${tasks[0]!.id}/approve`, { version: tasks[0]!.version })
    expect([403, 409]).toContain(own.statusCode)
  })

  it("Finance's yes: CONFIRMED and sales_order.status_changed {PENDING_APPROVAL → CONFIRMED}", async () => {
    const [task] = await tasksOf(waiting.id)
    await ok('finance', 'POST', `/approvals/tasks/${task!.id}/approve`, { version: task!.version })
    expect((await orderRow(waiting.id)).status).toBe('CONFIRMED')
    expect(await outbox('sales_order.status_changed', waiting.id)).toEqual([expect.objectContaining({ from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person' })])
  })

  it('a no cancels the waiting order with the reason; a withdrawn request is asked again by another person', async () => {
    // B-CP-011: the typed prices are the Owner's (the asker of these requests).
    const second = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-303-W2'), 201)).order
    const [task] = await tasksOf(second.id)
    await ok('finance', 'POST', `/approvals/tasks/${task!.id}/reject`, { version: task!.version, reasonCode: 'NEEDS_CHANGES', reason: 'Made-up: the customer wants other sizes.' })
    expect(await orderRow(second.id)).toMatchObject({ status: 'CANCELLED', cancelReason: 'Turned down (sales order request)' })
    // What was typed is said among us: in the history, for who has the order in hand; the cancel's reason (the customer's asks repeat it) has no word of it.
    const typedWords = 'Made-up: the customer wants other sizes.'
    expect(((await ok('sales2', 'GET', `/sales/orders/${second.id}/log?limit=50`)).rows as Json[]).map((row) => row.reason)).toContain(typedWords)
    expect((await ok('sales2', 'GET', `/sales/orders/${second.id}/approval`)).requests[0].reason).toBe(typedWords)
    const third = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-303-W3'), 201)).order
    // owr-ov-a5 (BLOCKS A29): sales2 did not ask it; the sales template decides requests (approvals.decide): a warning, not a refusal.
    expect(paths(await no('sales2', 'POST', `/sales/orders/${third.id}/approval/withdraw`, {}, 409))).toEqual(['override/WITHDRAW_OTHERS_REQUEST'])
    expect((await ok('owner', 'POST', `/sales/orders/${third.id}/approval/withdraw`, { words: 'Made-up: asked too early.' })).withdrawn).toBe(1)
    const state = await ok('sales2', 'GET', `/sales/orders/${third.id}/approval`)
    expect(state).toMatchObject({ waiting: true, reasons: [expect.objectContaining({ reason: 'NO_REQUEST' })], may: { ask: true } })
    const asked = await ok('sales2', 'POST', `/sales/orders/${third.id}/approval`, { note: 'Made-up: sizes checked.' }, 201)
    expect((await tasksOf(third.id)).map((row) => row.status)).toEqual(['WITHDRAWN', 'PENDING'])
    expect((await no('sales2', 'POST', `/sales/orders/${third.id}/approval`, {}, 409)).message).toBe('A yes is asked on this order already.')
    // Cancelled while waiting (W1's cancel): its request can no longer be approved (the order is not waiting any more).
    await ok('sales', 'POST', `/sales/orders/${third.id}/cancel`, { version: (await orderRow(third.id)).version, reason: 'Made-up: the customer withdrew.' })
    const pending = (await tasksOf(third.id)).find((row) => row.id === asked.taskId)!
    const late = await call('finance', 'POST', `/approvals/tasks/${pending.id}/approve`, { version: pending.version })
    expect(late.statusCode).toBe(409)
    // The rule off again for what follows.
    const rule = await one<{ version: number }>(`SELECT version FROM "ApprovalRule" WHERE id = $1`, [ruleId])
    await ok('owner', 'PUT', `/approvals/rules/${ruleId}`, { version: rule.version, active: false })
  })

  let noRequest: Json

  it("owr-ov-a5 (BLOCKS A29): one who decides requests takes another person's request back with a reason; others as before", async () => {
    const rule = await one<{ version: number }>(`SELECT version FROM "ApprovalRule" WHERE id = $1`, [ruleId])
    await ok('owner', 'PUT', `/approvals/rules/${ruleId}`, { version: rule.version, active: true })
    const order = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-OV5-W4'), 201)).order
    await ok('owner', 'POST', `/sales/orders/${order.id}/approval/withdraw`, {})
    await ok('sales2', 'POST', `/sales/orders/${order.id}/approval`, { note: 'Made-up: sizes checked.' }, 201)
    // sales2 asked it; the Owner did not, and decides requests (approvals.decide): the door is open, the kit's 409 without a reason.
    expect((await ok('owner', 'GET', `/sales/orders/${order.id}/approval`)).may.withdraw).toBe(true)
    const warned = await no('owner', 'POST', `/sales/orders/${order.id}/approval/withdraw`, {}, 409)
    expect(paths(warned)).toEqual(['override/WITHDRAW_OTHERS_REQUEST'])
    expect(warned.issues[0].message).toMatch(/asked for this yes: you take the request back for them/)
    // A wrong code is no pass either.
    expect(paths(await no('owner', 'POST', `/sales/orders/${order.id}/approval/withdraw`, { override: { reason: 'Made-up: away.', codes: ['OTHER'] } }, 409))).toEqual(['override/WITHDRAW_OTHERS_REQUEST'])
    const reason = 'Made-up: Sam is away; the customer changed the sizes.'
    expect((await ok('owner', 'POST', `/sales/orders/${order.id}/approval/withdraw`, { override: { reason, codes: ['WITHDRAW_OTHERS_REQUEST'] } })).withdrawn).toBe(1)
    const [task] = await admin(`SELECT status::text AS status, "withdrawnById", "requestedById" FROM "ApprovalTask" WHERE "recordId" = $1 ORDER BY "requestedAt" DESC LIMIT 1`, [order.id])
    expect(task).toEqual({ status: 'WITHDRAWN', withdrawnById: PEOPLE.owner, requestedById: PEOPLE.sales2 })
    const [audit] = await admin(`SELECT after, reason FROM "AuditLog" WHERE action = 'orders.withdrawApproval' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [order.id])
    expect(audit).toMatchObject({ reason, after: expect.objectContaining({ overridden: { codes: ['WITHDRAW_OTHERS_REQUEST'], reason } }) })
    // The person who asked takes back their own without a warning; one who may not manage the order never takes it back.
    await ok('owner', 'POST', `/sales/orders/${order.id}/approval`, {}, 201)
    await no('reader', 'POST', `/sales/orders/${order.id}/approval/withdraw`, {}, 403)
    await ok('owner', 'POST', `/sales/orders/${order.id}/approval/withdraw`, {})
    noRequest = order
  })

  it('owr-ov-a5 (BLOCKS A28, a bug): no rule asks a yes any more — asking lets the waiting order go on (CONFIRMED, W1 event)', async () => {
    const rule = await one<{ version: number }>(`SELECT version FROM "ApprovalRule" WHERE id = $1`, [ruleId])
    await ok('owner', 'PUT', `/approvals/rules/${ruleId}`, { version: rule.version, active: false })
    expect((await orderRow(noRequest.id)).status).toBe('PENDING_APPROVAL')
    expect(await ok('sales2', 'POST', `/sales/orders/${noRequest.id}/approval`, {}, 201)).toEqual({ taskId: null, confirmed: true, waitsFor: null })
    expect((await orderRow(noRequest.id)).status).toBe('CONFIRMED')
    expect(await outbox('sales_order.status_changed', noRequest.id)).toEqual([expect.objectContaining({ from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person' })])
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'orders.approvalYes' AND "recordId" = $1`, [noRequest.id])
    expect(audit!.after).toMatchObject({ status: 'CONFIRMED', noRule: true })
  })
})

// ---- the office's order of an accepted quote (SO1:02, SAL-277) -----------------------------------------------------------------

let fromQuote: Json

describe("the office's order of an accepted quote: the season goes with it; a cell outside the released scope is a WARNING (SO1:02 → owr-s4-ov4a, BLOCKS A23)", () => {
  let versionId: string

  it('a size the released revision does not cover no longer refuses the order (A23: its work order waits for the release); made with the season', async () => {
    let quote = (await ok('sales', 'POST', '/sales/quotes', { companyId: A.companyA, partyId: p1, customerRef: 'PO-303-Q' }, 201)).quote
    // B-CP-011: the lines typed with a price are the Owner's.
    quote = (await ok('owner', 'POST', `/sales/quotes/${quote.id}/lines`, { version: quote.version, styleId: jkt02.styleId, colourwayId: jkt02.colourwayId, unitPrice: '100', sizes: jkt02.sizes.slice(0, 2).map((size) => ({ size, quantity: 2 })) }, 201)).quote
    quote = (await ok('owner', 'POST', `/sales/quotes/${quote.id}/lines`, { version: quote.version, styleId: red.styleId, colourwayId: red.colourwayId, unitPrice: '110', sizes: red.sizes.slice(0, 2).map((size) => ({ size, quantity: 1 })) }, 201)).quote
    await ok('sales', 'PUT', `/sales/quotes/${quote.id}/season`, { version: quote.version, seasonId: S.fw27 })
    versionId = quote.current.id
    const accepted = await one<Json>(`SELECT v."billTo", v."shipTo" FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId" WHERE q."tenantId" = $1 AND q.number = 'SEED-Q-0001'`, [A.tenant])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [versionId, accepted.billTo, accepted.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [quote.id])
    const line = await one<{ revisionId: string | null; scope: string[] }>(`SELECT l."styleRevisionId" AS "revisionId", r."releasedSizes" AS scope FROM "QuoteLine" l LEFT JOIN "StyleRevision" r ON r.id = l."styleRevisionId" WHERE l."versionId" = $1 ORDER BY l.seq LIMIT 1`, [versionId])
    expect(line.revisionId).not.toBeNull()
    // The released revision covers only the first size now (made-up narrowing; put back below).
    await force(`UPDATE "StyleRevision" SET "releasedSizes" = $2 WHERE id = $1`, [line.revisionId, [jkt02.sizes[0]]])
    fromQuote = (await ok('sales', 'POST', '/sales/orders', { quoteVersionId: versionId }, 201)).order
    await force(`UPDATE "StyleRevision" SET "releasedSizes" = $2 WHERE id = $1`, [line.revisionId, line.scope])
    expect(await orderRow(fromQuote.id)).toMatchObject({ status: 'CONFIRMED', quoteVersionId: versionId, seasonId: S.fw27, customerRef: 'PO-303-Q' })
  })

  it('an amendment that adds a size outside the released scope is no problem either (A23: a WARNING)', async () => {
    const line = await one<{ revisionId: string; scope: string[] }>(`SELECT l."styleRevisionId" AS "revisionId", r."releasedSizes" AS scope FROM "SalesOrderLine" l JOIN "StyleRevision" r ON r.id = l."styleRevisionId" WHERE l."orderId" = $1 ORDER BY l.seq LIMIT 1`, [fromQuote.id])
    const lines = await admin<Json>(`SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [fromQuote.id])
    await force(`UPDATE "StyleRevision" SET "releasedSizes" = $2 WHERE id = $1`, [line.revisionId, [jkt02.sizes[0]]])
    const row = await orderRow(fromQuote.id)
    const preview = await ok('sales', 'POST', `/sales/orders/${fromQuote.id}/amendments/preview`, { version: row.version, reason: 'Made-up: one more in the second size.', lines: [{ id: lines[0]!.id, sizes: jkt02.sizes.slice(0, 2).map((size) => ({ size, quantity: 3 })) }, { id: lines[1]!.id }] })
    expect(JSON.stringify(preview.problems ?? [])).not.toMatch(/released/i)
    await force(`UPDATE "StyleRevision" SET "releasedSizes" = $2 WHERE id = $1`, [line.revisionId, line.scope])
  })
})

// ---- several orders from one (SAL-201) ----------------------------------------------------------------------------------------

describe('several orders from one quote (SAL-201)', () => {
  it('splits a whole line (to another delivery address) and some sizes of another into two orders; the order keeps the rest', async () => {
    const before = await orderRow(fromQuote.id)
    const lines = await admin<Json>(`SELECT id, seq, "colourwayId" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [fromQuote.id])
    const address = await one<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND status = 'ACTIVE' AND ("approvalStatus" IS NULL OR "approvalStatus" = 'APPROVED') ORDER BY "createdAt", id LIMIT 1`, [p1])
    const split = await ok(
      'sales',
      'POST',
      `/sales/orders/${fromQuote.id}/split`,
      { version: before.version, parts: [{ lines: [{ lineId: lines[1]!.id }], shipToAddressId: address.id, customerRef: 'PO-303-Q-2' }, { lines: [{ lineId: lines[0]!.id, sizes: [{ size: jkt02.sizes[1], quantity: 1 }] }], promiseDate: '2099-01-15' }] },
      201,
    )
    expect(split.orders).toHaveLength(2)
    expect(split.amendment.revision).toBe(1)
    const [second, third] = await Promise.all(split.orders.map((entry: Json) => orderRow(entry.id)))
    expect(second).toMatchObject({ status: 'CONFIRMED', quoteVersionId: fromQuote.quoteVersionId ?? before.quoteVersionId, seasonId: S.fw27, customerRef: 'PO-303-Q-2' })
    expect(third).toMatchObject({ status: 'CONFIRMED', quoteVersionId: before.quoteVersionId, customerRef: 'PO-303-Q' })
    const after = await orderRow(fromQuote.id)
    expect(after.netAmount + second!.netAmount + third!.netAmount).toBe(before.netAmount)
    const kept = await admin<Json>(`SELECT l.seq, s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 ORDER BY l.seq, s.size`, [fromQuote.id])
    expect(kept.map((row) => [row.seq, row.size, row.quantity])).toEqual([[10, jkt02.sizes[0], 2], [10, jkt02.sizes[1], 1]])
    const amendment = await one<Json>(`SELECT revision, "reacceptanceNeeded", reason FROM "SalesOrderAmendment" WHERE "orderId" = $1`, [fromQuote.id])
    expect(amendment).toMatchObject({ revision: 1, reacceptanceNeeded: false })
    expect(amendment.reason).toContain(split.orders[0].number)
    expect(await outbox('sales_order.split', fromQuote.id)).toEqual([expect.objectContaining({ newOrderIds: split.orders.map((entry: Json) => entry.id), revision: 1 })])
    const depth = await ok('reader', 'GET', `/sales/orders/${fromQuote.id}/depth`)
    expect(depth.sameQuote.map((entry: Json) => entry.id).sort()).toEqual(split.orders.map((entry: Json) => entry.id).sort())
  })

  it('refuses in words: everything moved, more than the order has, a stale version', async () => {
    const row = await orderRow(fromQuote.id)
    const lines = await admin<Json>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [fromQuote.id])
    expect((await no('sales', 'POST', `/sales/orders/${fromQuote.id}/split`, { version: row.version, parts: [{ lines: [{ lineId: lines[0]!.id }] }] }, 400)).message).toBe('The order keeps at least one line: move less, or change the order itself.')
    expect(paths(await no('sales', 'POST', `/sales/orders/${fromQuote.id}/split`, { version: row.version, parts: [{ lines: [{ lineId: lines[0]!.id, sizes: [{ size: jkt02.sizes[0], quantity: 9 }] }] }] }, 400))).toEqual(['body/parts/0/lines/0/sizes/0/quantity'])
    await no('sales', 'POST', `/sales/orders/${fromQuote.id}/split`, { version: row.version - 1, parts: [{ lines: [{ lineId: lines[0]!.id, sizes: [{ size: jkt02.sizes[0], quantity: 1 }] }] }] }, 409)
    await no('reader', 'POST', `/sales/orders/${fromQuote.id}/split`, { version: row.version, parts: [{ lines: [{ lineId: lines[0]!.id, sizes: [{ size: jkt02.sizes[0], quantity: 1 }] }] }] }, 403)
  })
})

// ---- F-CA-S3 (ca-s S.3; R-B11): the confirmation's default recipient is never an archived contact --------------------------

describe("the confirmation's default recipient (R-B11)", () => {
  it('an archived quote contact: the oldest ACTIVE orders contact with an e-mail gets the confirmation', async () => {
    const left = `left.buyer.${run}@example.com`
    const added = await ok('sales', 'POST', `/parties/${p1}/contacts`, { name: 'Made-up Buyer Who Left', email: left, roles: ['ORDERS'] }, 201)
    const contact = (added.party.contacts as Json[]).find((row) => row.email === left)!
    // The order's quote names that contact (made up past the guards), then the contact leaves (archived on the People tab).
    const row = await orderRow(fromQuote.id)
    await force(`UPDATE "Quote" SET "contactId" = $2 WHERE id = (SELECT "quoteId" FROM "QuoteVersion" WHERE id = $1)`, [row.quoteVersionId, contact.id])
    await ok('sales', 'PATCH', `/parties/${p1}/contacts/${contact.id}`, { version: contact.version, status: 'ARCHIVED' })
    const sent = await ok('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, {}, 201)
    const outbound = await one<Json>(`SELECT "to" FROM "EmailOutbound" WHERE id = $1`, [sent.outboundId])
    // SEED-C1's buyer: its oldest ACTIVE ORDERS contact with an e-mail (the seeds'), never the archived one.
    expect(outbound.to).toEqual(['buyer.p1@example.com'])
  })
})
describe('a confirmation and who sees prices', () => {
  it('named by hand, as a copy too: refused with the name; by itself it goes to another person', async () => {
    const buyer = 'buyer.p1@example.com'
    await withLoginWithoutPrices(h.database, { tenantId: A.tenant, partyId: p1, email: buyer }, async () => {
      const count = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "recordId" = $1`, [fromQuote.id])).n
      const before = await count()
      for (const body of [{ to: [buyer] }, { to: ['made-up.accounts@example.com'], cc: [buyer.toUpperCase()] }]) {
        const refused = await no('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, body, 409)
        expect(refused.issues).toMatchObject([{ path: 'refusal/NO_PRICES', message: (await one<{ name: string }>(`SELECT name FROM "PartyContact" WHERE "partyId" = $1 AND email = $2 AND status = 'ACTIVE' ORDER BY name, id LIMIT 1`, [p1, buyer])).name }])
      }
      expect(await count()).toBe(before)
      // What the window reads before the press: the person, and who may give their login another role.
      expect(await ok('owner', 'GET', `/parties/${p1}/contacts/no-prices?companyId=${A.companyA}`)).toEqual({ people: [{ contactId: expect.any(String), name: expect.any(String), email: buyer }], mayChange: true })
      const byItself = await call('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, {})
      if (byItself.statusCode === 201) expect((await one<Json>(`SELECT "to" FROM "EmailOutbound" WHERE id = $1`, [byItself.json().outboundId])).to).not.toContain(buyer)
      else expect(byItself.json().error.issues[0].path).toBe('body/to')
    })
    expect(await ok('owner', 'GET', `/parties/${p1}/contacts/no-prices?companyId=${A.companyA}`)).toMatchObject({ people: [] })
  })
})
describe('a confirmation whose mail did not go', () => {
  it('is "not sent" again, says why beside it, and is "sent" again when the same mail goes after all', async () => {
    const before = await one<Json>(`SELECT "confirmationSentAt", "confirmationVersion" FROM "SalesOrder" WHERE id = $1`, [fromQuote.id])
    const sent = await ok('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, { to: ['buyer.p1@example.com'] }, 201)
    const said = async () => {
      const row = await one<Json>(`SELECT "confirmationSentAt" AS at, "confirmationVersion" AS version FROM "SalesOrder" WHERE id = $1`, [fromQuote.id])
      return { at: row.at, version: row.version, mail: (await ok('owner', 'GET', `/email/paper-mail/SalesOrder/${fromQuote.id}`)).mail }
    }
    const mail = (sql: string) => force(`UPDATE "EmailOutbound" SET ${sql} WHERE id = $1`, [sent.outboundId])
    const heard = () => confirmationMailChanged(system(), fromQuote.id, sent.outboundId as string)
    const queued = await said()
    expect(queued).toMatchObject({ version: sent.version, mail: { id: sent.outboundId, state: 'GOES', code: null } })
    // Nobody is sure: a person decides, nothing is taken back.
    await mail(`status = 'FAILED', "failedAt" = now(), "failureCode" = 'NOT_SURE', "lastError" = 'made up'`)
    expect(await heard()).toBeNull()
    expect(await said()).toMatchObject({ at: queued.at, mail: { state: 'NOT_SURE' } })
    await mail(`"failureCode" = 'ADDRESS_REFUSED'`)
    expect(await heard()).toBe('TAKEN_BACK')
    expect(await said()).toMatchObject({ at: before.confirmationSentAt, version: before.confirmationVersion, mail: { state: 'NOT_GONE', code: 'ADDRESS_REFUSED' } })
    expect(await heard()).toBeNull() // the same news twice
    await mail(`status = 'SENT', "sentAt" = now(), "failedAt" = NULL, "failureCode" = NULL, "lastError" = NULL`)
    expect(await heard()).toBe('SENT')
    expect(await said()).toMatchObject({ version: sent.version, mail: { state: 'WENT', code: null } })
    // It waits, and the order is changed meanwhile: it would confirm what is no longer agreed, with no newer paper made yet.
    const carried = await one<Json>(`SELECT * FROM "EmailOutbound" WHERE id = $1`, [sent.outboundId])
    const asked = () => system().withClient(async (client) => notTrueAnyMore(client, carried as never, new Date()))
    expect(await asked()).toBeNull()
    const { seasonId } = await one<Json>(`SELECT "seasonId" FROM "SalesOrder" WHERE id = $1`, [fromQuote.id])
    await force(`UPDATE "SalesOrder" SET "seasonId" = $2 WHERE id = $1`, [fromQuote.id, seasonId === S.ss28 ? S.fw27 : S.ss28])
    expect(await asked()).toBe('OLD_PAPER')
    await force(`UPDATE "SalesOrder" SET "seasonId" = $2 WHERE id = $1`, [fromQuote.id, seasonId])
    // Two more sendings and both fail, the older first: the order goes back to the one that went, not to the older failure.
    const [second, third] = [await ok('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, { to: ['buyer.p1@example.com'] }, 201), await ok('owner', 'POST', `/sales/orders/${fromQuote.id}/confirmation/send`, { to: ['buyer.p1@example.com'] }, 201)]
    const wentAt = (await one<Json>(`SELECT "queuedAt", "sentAt" FROM "EmailOutbound" WHERE id = $1`, [sent.outboundId])).queuedAt as Date
    for (const failed of [second, third]) {
      await force(`UPDATE "EmailOutbound" SET status = 'FAILED', "failedAt" = now(), "failureCode" = 'ADDRESS_REFUSED', "lastError" = 'made up' WHERE id = $1`, [failed.outboundId])
      await confirmationMailChanged(system(), fromQuote.id, failed.outboundId as string)
    }
    expect((await said()).at).toEqual(wentAt)
    // Never taken back for a mail that went: the database holds it for every login.
    await expect(admin(`UPDATE "SalesOrder" SET "confirmationSentAt" = NULL, "confirmationVersion" = NULL WHERE id = $1`, [fromQuote.id])).rejects.toThrow(/never goes back/)
    // Another customer's person sees nothing of it.
    SESSIONS.otherCustomer = { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['threads.read', 'orders.view'] as Permission[], companies: 'all', sites: 'all', parties: [newId()] }] }
    expect((await call('otherCustomer', 'GET', `/email/paper-mail/SalesOrder/${fromQuote.id}`)).statusCode).toBe(404)
  })
})
// ---- F-CA-S3 end ---------------------------------------------------------------------------------------------------------------

// ---- import orders from a sheet (SAL-215) -------------------------------------------------------------------------------------

const sha256 = (body: Buffer): string => createHash('sha256').update(body).digest('hex')
async function upload(session: string, body: Buffer): Promise<Json> {
  const started = await call(session, 'POST', '/imports', { importerKey: 'sales.orders', companyId: A.companyA, file: { originalName: 'orders.csv', contentType: SHEET_TYPES.csv, sizeBytes: body.length, sha256: sha256(body) } })
  expect(started.statusCode, started.body).toBe(201)
  const { job, upload: presigned } = started.json() as { job: Json; upload: { url: string; headers: Record<string, string> } }
  const sent = await app.inject({ method: 'PUT', url: presigned.url, headers: presigned.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  expect((await call(session, 'POST', `/files/${job.fileId}/complete`)).statusCode).toBe(200)
  await planImport(system(), job.id, { lastAttempt: true })
  return (await call(session, 'GET', `/imports/${job.id}`)).json().job
}
const rowsOf = async (session: string, jobId: string): Promise<Json[]> => (await call(session, 'GET', `/imports/${jobId}/rows`)).json().rows

describe('import orders from a sheet (SAL-215)', () => {
  const sheet = () =>
    Buffer.from(
      [
        'Ordine;Cliente;Modello;Colore;Taglia;Quantità;PO cliente;Stagione',
        `1;SEED-C1;${'?'};BLK;${blk.sizes[0]};2;PO-303-IMP;FW27`,
        `1;SEED-C1;${'?'};BLK;${blk.sizes[1]};3;PO-303-IMP;FW27`,
        `2;SEED-C1;${'?'};RED;${red.sizes[0]};1;PO-303-IMP-2;FW26`,
      ].join('\r\n'),
      'utf8',
    )
  let body: Buffer

  it('the dry run plans one order per reference and names a closed season in words', async () => {
    const style = await one<{ code: string }>(`SELECT code FROM "Style" WHERE id = $1`, [blk.styleId])
    body = Buffer.from(sheet().toString('utf8').replaceAll('?', style.code), 'utf8')
    const job = await upload('sales', body)
    expect(job).toMatchObject({ status: 'PLANNED', rowCount: 3, createCount: 2, errorCount: 1 })
    const rows = await rowsOf('sales', job.id)
    expect(rows[2]!.errors[0].message).toBe('Season FW26 is closed: name an open season.')
    const applied = await call('sales', 'POST', `/imports/${job.id}/apply`, { version: job.version })
    expect(applied.statusCode, applied.body).toBe(200)
    await applyPlan(system(), job.id, { lastAttempt: true })
    const order = await one<Json>(`SELECT id, status::text AS status, "seasonId", "internalNote" FROM "SalesOrder" WHERE "tenantId" = $1 AND "customerRef" = 'PO-303-IMP'`, [A.tenant])
    expect(order).toMatchObject({ status: 'CONFIRMED', seasonId: S.fw27 })
    const sizes = await admin<Json>(`SELECT s.size, s.quantity FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 ORDER BY s.size`, [order.id])
    expect(sizes.map((row) => [row.size, row.quantity])).toEqual([[blk.sizes[0], 2], [blk.sizes[1], 3]])
    expect(await admin(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "customerRef" = 'PO-303-IMP-2'`, [A.tenant])).toEqual([])
  })

  // owr-b-67 (BLOCKS.md A7; the Owner 12-04: "everything should be able to be overridden"): the PO number used before is a WARNING
  // with "Import anyway…" (a reason, the audit), for orders.manage + imports.apply; the good orders go through without a reason.
  const again = () => {
    const style = body.toString('utf8').split('\r\n')[1]!.split(';')[2]!
    return Buffer.from(`${body.toString('utf8')}\r\n3;SEED-C1;${style};BLK;${blk.sizes[0]};1;PO-303-IMP-3;FW27`, 'utf8')
  }
  const ordersWith = async (po: string): Promise<number> => (await admin(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "customerRef" = $2`, [A.tenant, po])).length

  it('owr-b-67 (A7): the same sheet again WARNS on the PO number; Apply writes the good order only and skips the warned rows', async () => {
    const job = await upload('sales', again())
    expect(job).toMatchObject({ status: 'PLANNED', rowCount: 4, createCount: 3, errorCount: 1, warningCount: 2, overrideCodes: [], overrideReason: null })
    const rows = await rowsOf('sales', job.id)
    expect(rows.map((row) => row.action)).toEqual(['CREATE', 'CREATE', 'ERROR', 'CREATE'])
    expect(rows[0]!.errors).toBeNull()
    expect(rows[0]!.warnings).toEqual([{ column: 'customerPo', code: 'ORDER_PO_USED', overridable: true, message: expect.stringMatching(/^SEED-C1's order PO-303-IMP is SO-\S+ already: the sheet was imported before, or the customer's order number is another order's\.$/), words: { en: rows[0]!.warnings[0].message, it: expect.stringMatching(/^L’ordine PO-303-IMP di SEED-C1 c’è già: è SO-\S+\. /) } }])
    // the KEEP neighbour: a closed season still refuses (ERROR), never a warning
    expect(rows[2]!.errors[0].message).toBe('Season FW26 is closed: name an open season.')
    expect(rows[2]!.warnings).toBeNull()
    expect(rows[3]!.warnings).toBeNull()
    expect((await call('sales', 'GET', `/imports/${job.id}/rows?warned=true`)).json().rows.map((row: Json) => row.rowNumber)).toEqual([rows[0]!.rowNumber, rows[1]!.rowNumber])
    await ok('sales', 'POST', `/imports/${job.id}/apply`, { version: job.version })
    await applyPlan(system(), job.id, { lastAttempt: true })
    const after = await rowsOf('sales', job.id)
    expect(after.map((row) => [row.outcome, row.note])).toEqual([['SKIPPED', 'needs_override'], ['SKIPPED', 'needs_override'], [null, null], ['APPLIED', null]])
    expect(await ordersWith('PO-303-IMP')).toBe(1)
    expect(await ordersWith('PO-303-IMP-3')).toBe(1)
    expect((await call('sales', 'GET', `/imports/${job.id}`)).json().job).toMatchObject({ status: 'APPLIED', appliedCount: 1, skippedCount: 2 })
  })

  it('a price in the file is without VAT, as one that is typed: a private customer\'s order takes it with theirs', async () => {
    const mode = await one<{ mode: string }>(`SELECT t."taxMode"::text AS mode FROM "PartyTaxIdentity" t JOIN "Party" p ON p.id = t."partyId" WHERE p.code = 'SEED-C1' AND p."tenantId" = $1`, [A.tenant])
    const become = (to: string) => admin(`UPDATE "PartyTaxIdentity" SET "taxMode" = $2::"PartyTaxMode" WHERE "partyId" IN (SELECT id FROM "Party" WHERE code = 'SEED-C1' AND "tenantId" = $1)`, [A.tenant, to])
    const style = body.toString('utf8').split('\r\n')[1]!.split(';')[2]!
    const priced = (po: string) => Buffer.from(['Ordine;Cliente;Modello;Colore;Taglia;Quantità;PO cliente;Stagione;Prezzo', `1;SEED-C1;${style};BLK;${blk.sizes[0]};2;${po};FW27;100`].join('\r\n'), 'utf8')
    const priceOf = async (po: string): Promise<number> => {
      const job = await upload('owner', priced(po))
      expect(job, JSON.stringify(await rowsOf('owner', job.id))).toMatchObject({ status: 'PLANNED', errorCount: 0 })
      await ok('owner', 'POST', `/imports/${job.id}/apply`, { version: job.version })
      await applyPlan(system(), job.id, { lastAttempt: true })
      return Number((await one<{ price: string }>(`SELECT l."unitPrice"::text AS price FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE o."tenantId" = $1 AND o."customerRef" = $2`, [A.tenant, po])).price)
    }
    expect(await priceOf('PO-PRICED-1')).toBe(100)
    await become('IT_B2C')
    try {
      expect(await priceOf('PO-PRICED-2')).toBe(122)
    } finally {
      await become(mode.mode)
    }
  })

  it('owr-b-67 (A7): "Import anyway…" — a reason naming ORDER_PO_USED makes the warned orders; the audit carries it', async () => {
    const job = await upload('sales', again())
    // PO-303-IMP-3 was made by the import before: now it warns too
    expect(job).toMatchObject({ createCount: 3, errorCount: 1, warningCount: 3 })
    const reason = 'The customer sends this PO in two deliveries (made-up)'
    // a code the job does not pass → refused as today, the job's warning listed as may-be-passed
    const unnamed = await no('sales', 'POST', `/imports/${job.id}/apply`, { version: job.version, override: { codes: ['OTHER_CODE'], reason } }, 409)
    expect(unnamed.issues).toEqual([{ path: 'override/ORDER_PO_USED', message: expect.stringMatching(/PO-303-IMP is SO-/), words: { en: unnamed.issues[0].message, it: expect.stringMatching(/PO-303-IMP di SEED-C1 c’è già: è SO-/) } }])
    // a reason under 3 characters → 400 (the kit's field)
    await no('sales', 'POST', `/imports/${job.id}/apply`, { version: job.version, override: { codes: ['ORDER_PO_USED'], reason: 'ok' } }, 400)
    // the right is the act's (orders.manage + imports.apply): a reader may not apply, reason or not
    expect([403, 404]).toContain((await call('reader', 'POST', `/imports/${job.id}/apply`, { version: job.version, override: { codes: ['ORDER_PO_USED'], reason } })).statusCode)
    const asked = (await ok('sales', 'POST', `/imports/${job.id}/apply`, { version: job.version, override: { codes: ['ORDER_PO_USED'], reason } })).job
    expect(asked).toMatchObject({ status: 'APPLYING', overrideCodes: ['ORDER_PO_USED'], overrideReason: reason })
    const apply = await one<Json>(`SELECT after, reason FROM "AuditLog" WHERE action = 'imports.apply' AND "recordId" = $1`, [job.id])
    expect(apply.after.overridden).toEqual({ codes: ['ORDER_PO_USED'], reason })
    await applyPlan(system(), job.id, { lastAttempt: true })
    const after = await rowsOf('sales', job.id)
    expect(after.map((row) => row.outcome)).toEqual(['APPLIED', 'APPLIED', null, 'APPLIED'])
    expect(await ordersWith('PO-303-IMP')).toBe(2)
    expect(await ordersWith('PO-303-IMP-3')).toBe(2)
    const made = await admin<Json>(`SELECT after, reason FROM "AuditLog" WHERE action = 'orders.imported' AND after->>'importJobId' = $1 ORDER BY after->>'reference'`, [job.id])
    expect(made.map((row) => [row.after.reference, row.after.overridden, row.reason])).toEqual([
      ['1', { codes: ['ORDER_PO_USED'], reason }, reason],
      ['3', { codes: ['ORDER_PO_USED'], reason }, reason],
    ])
    const batch = await one<Json>(`SELECT after FROM "AuditLog" WHERE action = 'imports.applyBatch' AND "recordId" = $1`, [job.id])
    expect(batch.after).toMatchObject({ applied: 3, skipped: 0, overriddenRows: [after[0]!.rowNumber, after[1]!.rowNumber, after[3]!.rowNumber] })
  })
})

// ── owr-ov-a39a48 (design/finish-audit-2026-12-03 BLOCKS A39, a bug): an order waiting for a yes is amended ──
describe('owr-ov-a39a48 (BLOCKS A39): an order waiting for a yes is amended; the yes asked on the old order is asked again', () => {
  it('a quantity lowered while it waits (nothing made or shipped); the request asked before is STALE at the yes; asked again, the yes confirms it', async () => {
    const rule = await one<{ version: number }>(`SELECT version FROM "ApprovalRule" WHERE id = $1`, [ruleId])
    await ok('owner', 'PUT', `/approvals/rules/${ruleId}`, { version: rule.version, active: true })
    try {
      const made = (await ok('owner', 'POST', '/sales/orders/manual', typed('PO-A39-W1'), 201)).order
      expect(made.status).toBe('PENDING_APPROVAL')
      const [asked] = await tasksOf(made.id)
      expect(asked).toMatchObject({ status: 'PENDING' })
      const order = (await ok('owner', 'GET', `/sales/orders/${made.id}`)).order
      // The record's "Amend order" is open while it waits (the API's daily action).
      expect(order.dailyActions.find((entry: Json) => entry.action === 'amend')).toMatchObject({ allowed: true, held: null })
      const before = await orderRow(made.id)
      const line = order.lines[0]
      const sizes = line.sizes.map((size: Json, index: number) => ({ size: size.size, quantity: size.quantity - (index === 0 ? 1 : 0) }))
      const amended = await ok('owner', 'POST', `/sales/orders/${made.id}/amendments`, { version: order.version, reason: 'Made-up: one jacket less, to fit the credit.', lines: order.lines.map((entry: Json) => (entry.id === line.id ? { id: entry.id, sizes } : { id: entry.id })) }, 201)
      expect(amended.amendment).toMatchObject({ revision: 1 })
      const after = await orderRow(made.id)
      expect(after.status).toBe('PENDING_APPROVAL')
      expect(Number(after.netAmount)).toBeLessThan(Number(before.netAmount))
      expect(await one(`SELECT sum(quantity)::int AS n FROM "SalesOrderLine" WHERE "orderId" = $1`, [made.id])).toEqual({ n: 7 })
      // The request was asked on the order as it was: Finance's yes finds it changed (STALE, committed) and confirms nothing.
      const stale = await call('finance', 'POST', `/approvals/tasks/${asked!.id}/approve`, { version: asked!.version })
      expect(stale.statusCode, stale.body).toBe(409)
      expect((stale.json() as Json).error.issues.map((issue: Json) => issue.path)).toEqual(['refusal/STALE'])
      expect((await tasksOf(made.id)).map((task) => task.status)).toEqual(['STALE'])
      expect((await orderRow(made.id)).status).toBe('PENDING_APPROVAL')
      // Asked again on the new order's facts: the yes lets it go on.
      const again = await ok('sales2', 'POST', `/sales/orders/${made.id}/approval`, { note: 'Made-up: one less, the credit fits.' }, 201)
      const pending = (await tasksOf(made.id)).find((task) => task.id === again.taskId)!
      expect(pending).toMatchObject({ status: 'PENDING' })
      await ok('finance', 'POST', `/approvals/tasks/${pending.id}/approve`, { version: pending.version })
      expect((await orderRow(made.id)).status).toBe('CONFIRMED')
    } finally {
      const now = await one<{ version: number }>(`SELECT version FROM "ApprovalRule" WHERE id = $1`, [ruleId])
      await ok('owner', 'PUT', `/approvals/rules/${ruleId}`, { version: now.version, active: false })
    }
  })
})
// ── end owr-ov-a39a48 ──
