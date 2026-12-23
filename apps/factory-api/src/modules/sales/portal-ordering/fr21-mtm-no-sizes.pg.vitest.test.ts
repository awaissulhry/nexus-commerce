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
import { toMeasureOf } from '../../production/baskets/to-measure'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'

/**
 * FR-2 (fix round 2026-12-21, R2 #14; rule R3 — "a business stop is a warning + do it anyway"): Sales confirms a made-to-measure row of a
 * product with NO sizes (the practice data's ST-0011: sizes {}) as an order. Before, the order line asked the product for a size and a SKU
 * (line-checks/target-overrides SIZE_NOT_OFFERED, `check/…` for a person who may not manage the products): a dead end for Sales. Now a
 * made-to-measure piece is not a SKU — the line asks no size and no SKU, keeps its people's base sizes as its rows, the product never
 * changes; Print and start makes the cells and warns SIZE_RANGE (the door that exists: production/print-start/start.ts). A STANDARD line of
 * the same product keeps its stop SIZE_NOT_OFFERED with who can. The same rule holds for a new line the customer asks AFTER Confirm
 * (sales/line-asks/office.ts confirmAsks → plannedAsks → the order's amendment): a made-to-measure ask keeps its base-size row, a standard
 * ask keeps the honest stop.
 *
 * Through the app's real routes, as the real Sales template (orders.manage, production.print.start; never product.styles.manage): an office
 * draft for customer P1 → its made-to-measure row of P1's own label SEED-JKT-02 in black, three people with their base sizes (50, 52, 52)
 * → Confirm as an order (ONE 409, then with a reason) → Print and start. A throwaway PostgreSQL 17 database from the migrations (the runtime
 * login: row-level security and the guards are real); the factory-db core and shipping seeds. Made up: SEED-JKT-02 has no size range here
 * (its rows untouched otherwise) and its certificate names its sizes (so only the range speaks at print, as vid PR-17's case); the
 * customer's new-line asks after Confirm are written straight into OrderLineAsk as the portal writes them (born ASKED at version 1).
 * WRITTEN, NOT RUN (Owner rule: tests at the end). Run with `node scripts/factory/run-pg-tests.mjs fr21-mtm-no-sizes`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string

const ns = 'fr21-mtm-no-sizes'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), customer: idOf('party:P1') }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const fromTemplate = (key: string): Permission[] => {
  const template = templateOf(key)!
  return [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)]
}
const SESSIONS: Record<string, SessionContext> = {
  // The real Sales template: orders.manage and production.print.start, never product.styles.manage.
  sales: office([grant(fromTemplate('sales'))]),
  manager: office([grant(fromTemplate('planner'))]),
  measures: office([grant([...fromTemplate('planner'), 'sales.measurements.view'])]),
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

const G = {} as { style: string; black: string; sizes: string[]; covers: string[] }
/** The product as it stands: its range, state and version; its SKUs; the product audit rows of it and its colours. */
async function productNow(): Promise<Json> {
  const [style] = await admin(`SELECT sizes, status::text AS status, version FROM "Style" WHERE id = $1`, [G.style])
  const skus = await admin(`SELECT id, "colourwayId", size, status::text AS status FROM "Variant" WHERE "styleId" = $1 ORDER BY id`, [G.style])
  const colourways = await admin(`SELECT id, status::text AS status, version FROM "Colourway" WHERE "styleId" = $1 ORDER BY id`, [G.style])
  const [audits] = await admin<{ n: number }>(
    `SELECT count(*)::int AS n FROM "AuditLog" WHERE action LIKE 'product.styles.%' AND ("recordId" = $1 OR "recordId" IN (SELECT id FROM "Colourway" WHERE "styleId" = $1))`,
    [G.style],
  )
  return { style, skus, colourways, productAudits: audits!.n }
}

/** A new office draft for P1 with one custom row (and its people): the draft's id and version. */
async function draftWith(line: Json, people: Json[] = []): Promise<{ id: string; version: number; lineId: string }> {
  const made = await ok('sales', 'POST', '/sales/order-requests', { companyId: A.companyA, partyId: A.customer, customerRef: `PO-FR21-${newId().slice(0, 8)}` }, 201)
  const id = made.request.id as string
  const added = await ok('sales', 'POST', `/sales/order-requests/${id}/custom-lines`, { version: made.request.version, line })
  const lineId = (added.request.customLines as Json[]).at(-1)!.id as string
  if (people.length === 0) return { id, version: added.request.version, lineId }
  const roster = await ok('sales', 'POST', `/sales/order-requests/${id}/lines/${lineId}/people`, { version: added.request.version, people })
  return { id, version: roster.request.version, lineId }
}
const confirmOf = (id: string) => `/sales/order-requests/${id}/confirm`
const REASON = 'Made-up: the riders race next week; made to measure from their base sizes'
/** The codes that would ask the product for a size or a SKU (never asked of a made-to-measure line). */
const SIZE_CODES = ['SIZE_NOT_OFFERED', 'SIZE_NOT_IN_RANGE', 'SIZE_ON_LINE_ONLY', 'SIZE_NOT_NAMED']

/** A confirmed order of P1 with one made-to-measure line (one rider in base size 54), made as test 2 makes its order: its id. */
async function orderOfOneRider(): Promise<string> {
  const draft = await draftWith({ kind: 'MADE_TO_MEASURE', description: 'Made-up race suit for our test rider', styleId: G.style, colourwayId: G.black }, [
    { name: 'Made-up Rider Quattro', measureBy: 'SIZE', size: '54' },
  ])
  const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
  const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^override\//, ''))
  const confirmed = await ok('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } })
  return confirmed.made.salesOrderId as string
}

/**
 * The customer's new-line ask on a confirmed order, as the portal writes it (made up: straight into the table, born ASKED at version 1).
 * FR-EC: its client key is the whole id (a time-ordered id's first 8 characters are the same for asks made within a minute: the order's
 * unique client key refused the second).
 */
async function askOn(orderId: string, cells: { kind: 'DESCRIBED' | 'MADE_TO_MEASURE'; description: string; size?: string; quantity?: number }): Promise<string> {
  const id = newId()
  const order = (await admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!
  await admin(
    `INSERT INTO "OrderLineAsk" (id, "tenantId", "companyId", "partyId", "orderId", "clientKey", status, kind, "styleId", "colourwayId", description, size, quantity)
     VALUES ($1, $2, $3, $4, $5, $6, 'ASKED', $7::"PortalDraftLineKind", $8, $9, $10, $11, $12)`,
    [id, A.tenant, order.companyId, order.partyId, orderId, `fr21-${id}`, cells.kind, G.style, G.black, cells.description, cells.size ?? null, cells.quantity ?? null],
  )
  return id
}
const asksUrl = (orderId: string) => `/sales/orders/${orderId}/line-asks/confirm`
const askNow = async (id: string): Promise<Json> => (await admin(`SELECT status::text AS status, version, "salesOrderLineId" FROM "OrderLineAsk" WHERE id = $1`, [id]))[0]!

/** A press that may meet warnings: ONE 409 of warnings only (never a size or SKU of the product), then the same press with a reason. */
async function pressedPast(url: string, body: Json): Promise<Json> {
  const first = await call('sales', 'POST', url, body)
  if (first.statusCode === 200) return first.json()
  expect(first.statusCode, first.body).toBe(409)
  const paths = (first.json().error.issues as Json[]).map((issue) => String(issue.path))
  expect(paths.every((path) => path.startsWith('override/')), first.body).toBe(true)
  for (const code of SIZE_CODES) expect(paths.some((path) => path.endsWith(`/${code}`)), code).toBe(false)
  return ok('sales', 'POST', url, { ...body, override: { reason: REASON, codes: paths.map((path) => path.slice('override/'.length)) } })
}

beforeAll(async () => {
  db = await migratedDatabase('fr21_mtm_no_sizes')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  await seedShipping({ db: database, namespace: ns })
  G.style = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [A.tenant]))[0]!.id
  G.black = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [A.tenant, G.style]))[0]!.id
  G.sizes = (await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [G.style]))[0]!.sizes
  // Made up: the product has no size range at all (ST-0011's case in the practice data); its SKUs stay as they are.
  await force(`UPDATE "Style" SET sizes = '{}' WHERE id = $1`, [G.style])
  // The law stays hard at print: a certificate that covers "the style's sizes" (none now) is made to name them (made up), so only the
  // range speaks — as vid PR-17's SIZE_RANGE case in print-start.pg.
  G.covers = (await admin<{ id: string }>(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND cardinality(sizes) = 0`, [G.style])).map((row) => row.id)
  await force(`UPDATE "CertificateCoverage" SET sizes = $2 WHERE id = ANY($1::uuid[])`, [G.covers, G.sizes])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-fr21-mtm-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  // FR-EC (fix wave 2026-12-21): the app carries an office sign-in, as every test app of the order-request routes does (the sessions stay
  // the test's; nothing signs in or sends mail): New order, Confirm and the line asks run on the app's clock (platform/portal/tasks/clock
  // appClock) and answered 503 "Office sign-in is not configured" without one.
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

describe('FR-2 — Sales confirms a made-to-measure row of a product with no sizes; Print and start makes it', () => {
  it('a STANDARD row of the product with no sizes keeps its stop SIZE_NOT_OFFERED with who can — never passed, nothing written', async () => {
    const before = await productNow()
    const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up team jackets', styleId: G.style, colourwayId: G.black, quantity: 2, sizes: [{ size: '50', quantity: 2 }] })
    const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
    const stop = (asked.issues as Json[]).find((issue) => issue.path === 'check/SIZE_NOT_OFFERED')
    expect(stop, JSON.stringify(asked.issues)).toBeDefined()
    expect(stop!.message).toBe('SEED-JKT-02 has no size yet in colourway BLK: a person who manages the products adds its sizes first.')
    // A reason naming it passes nothing (a stop, not a warning).
    const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
    const again = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } }, 409)
    expect((again.issues as Json[]).map((issue) => issue.path)).toContain('check/SIZE_NOT_OFFERED')
    expect((await admin(`SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1`, [draft.id]))[0]).toEqual({ status: 'DRAFT' })
    expect(await productNow()).toEqual(before)
  })

  it('the made-to-measure row: ONE 409 of warnings only (no size, no SKU asked); with a reason an order line keeps its base-size rows; the product as it was; one audit row', async () => {
    const before = await productNow()
    expect(before.style.sizes).toEqual([])
    const draft = await draftWith({ kind: 'MADE_TO_MEASURE', description: 'Made-up race suits for our riders', styleId: G.style, colourwayId: G.black }, [
      { name: 'Made-up Rider Uno', measureBy: 'SIZE', size: '50' },
      { name: 'Made-up Rider Due', measureBy: 'SIZE', size: '52' },
      { name: 'Made-up Rider Tre', measureBy: 'SIZE', size: '52' },
    ])

    // No reason: ONE 409 — every issue a warning Sales may pass (made to measure as an order among them), none a size or SKU of the product.
    const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
    const paths = (asked.issues as Json[]).map((issue) => String(issue.path))
    expect(paths, JSON.stringify(asked.issues)).toContain('override/MTM_AS_ORDER')
    expect(paths.every((path) => path.startsWith('override/')), JSON.stringify(asked.issues)).toBe(true)
    for (const code of ['SIZE_NOT_OFFERED', 'SIZE_NOT_IN_RANGE', 'SIZE_ON_LINE_ONLY']) expect(paths.some((path) => path.endsWith(`/${code}`)), code).toBe(false)
    expect((await admin(`SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1`, [draft.id]))[0]).toEqual({ status: 'DRAFT' })

    // With the reason: the order, its line by the people's base sizes (50 × 1, 52 × 2) — sizes the product does not have.
    const codes = paths.map((path) => path.slice('override/'.length))
    const confirmed = await ok('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } })
    expect(confirmed.request.status).toBe('ACCEPTED')
    expect(confirmed.made).toMatchObject({ as: 'ORDER', quoteId: null, salesOrderId: expect.any(String) })
    const orderId = confirmed.made.salesOrderId as string
    const lines = await admin<{ id: string; seq: number; kind: string; pieces: number }>(`SELECT id, seq, kind::text AS kind, quantity::int AS pieces FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])
    expect(lines.map((line) => [line.kind, line.pieces])).toEqual([['SIZE_GRID', 3]])
    expect(await admin(`SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size`, [lines[0]!.id])).toEqual([{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }])
    expect((await admin(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]).toEqual({ status: 'CONFIRMED' })
    // Sales never changes the product: no size, no SKU, no product audit row.
    expect(await productNow()).toEqual(before)
    // One audit row of the order made, with what was gone past and why.
    const made = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.makeManual' AND "recordId" = $1`, [orderId])
    expect(made).toHaveLength(1)
    expect(made[0]!.after.overridden).toMatchObject({ reason: REASON })
    expect(made[0]!.after.overridden.codes).toContain('MTM_AS_ORDER')

    // FR-EC (end check df161602d2; compliance/gates/facts.ts): the release gate answers the work order's cell (BLK 50) with its
    // certificate even though the product has no size of its own. The law stays hard: a certificate that covers only "the style's
    // sizes" (none) covers no cell of it — the print is refused (LAW), never passed by a reason.
    expect(G.covers.length).toBeGreaterThan(0)
    await force(`UPDATE "CertificateCoverage" SET sizes = '{}' WHERE id = ANY($1::uuid[])`, [G.covers])
    try {
      const lawful = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
      // Review N14: the changed gate itself refuses (requirement CERT-COVERAGE), not only W1's own CERTIFICATE check; the certificate is said
      // once, in the gate's words;
      // review S1: its fix names the true door for a product with no sizes (add its sizes first; a coverage names only the style's own).
      const gate = (lawful.problems as { code: string; class: string; words: string }[]).filter((problem) => problem.code === 'COMPLIANCE_GATE' || problem.code === 'CERTIFICATE')
      expect(lawful.refused, JSON.stringify(lawful.problems)).toBe(true)
      const cell = gate.find((problem) => problem.words.includes('does not cover size 50'))
      expect(cell, JSON.stringify(gate)).toMatchObject({ class: 'LAW', params: { noSizes: 1 } })
      expect(gate).toHaveLength(1)
      expect(cell!.words).toContain('add its colourways and sizes, then cover them')
      expect(cell!.words).not.toContain('cover this colourway and size')
    } finally {
      await force(`UPDATE "CertificateCoverage" SET sizes = $2 WHERE id = ANY($1::uuid[])`, [G.covers, G.sizes])
    }

    // Print and start: the work order is made; each base size out of the (empty) range is a SIZE_RANGE warning (never WORK_ORDERS).
    const preview = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
    const problems = preview.problems as { code: string; class: string; params?: Json }[]
    expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
    expect(preview, JSON.stringify(problems)).toMatchObject({ state: 'READY', refused: false })
    expect(preview.overrideCodes).toContain('SIZE_RANGE')
    const sized = problems.filter((problem) => problem.code === 'SIZE_RANGE')
    expect(sized.every((problem) => problem.class === 'WARN')).toBe(true)
    expect(sized.map((problem) => problem.params).sort((a, b) => String(a!.size).localeCompare(String(b!.size)))).toEqual([
      { line: lines[0]!.seq, size: '50', range: '' },
      { line: lines[0]!.seq, size: '52', range: '' },
    ])
    const version = (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.version
    const material = preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}
    const pressed = await refused('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version, ...material }, 409)
    expect((pressed.issues as Json[]).map((issue) => issue.path)).toContain('problem/SIZE_RANGE')
    const printed = await ok('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version, ...material, override: { reason: REASON, codes: preview.overrideCodes } })
    const cells = await admin<{ workOrderId: string; size: string; quantity: number }>(`SELECT c."workOrderId", c.size, c.quantity FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = $1 ORDER BY c.size`, [lines[0]!.id])
    expect(cells.map((cell) => [cell.size, cell.quantity])).toEqual([['50', 1], ['52', 2]])
    expect(printed.workOrders.map((row: Json) => row.id)).toContain(cells[0]!.workOrderId)
    expect((await admin(`SELECT status::text AS status FROM "WorkOrder" WHERE id = $1`, [cells[0]!.workOrderId]))[0]).toEqual({ status: 'RELEASED' })
    // The product is still as it was after the print too.
    expect(await productNow()).toEqual(before)
  })

  it('AFTER Confirm: a standard ask keeps its honest stop; made-to-measure asks become lines that keep their base-size row; Print and start warns SIZE_RANGE', async () => {
    const before = await productNow()
    const orderId = await orderOfOneRider()

    // A STANDARD ask of the product with no sizes (size 50, two pieces): the stop SIZE_NOT_OFFERED with who can — a reason passes nothing.
    // FR-EC (end check df161602d2): the order's amendment answers a stop among its problems as it always has, 400 validation_failed
    // naming every problem (sales/orders/amend.ts `invalid`), not the draft Confirm's 409 — the stop and its words are the promise.
    const standard = await askOn(orderId, { kind: 'DESCRIBED', description: 'Made-up two more team jackets', size: '50', quantity: 2 })
    const asked = await refused('sales', 'POST', asksUrl(orderId), { asks: [{ askId: standard, version: 1 }] }, 400)
    expect(asked.code).toBe('validation_failed')
    const stop = (asked.issues as Json[]).find((issue) => issue.path === 'check/SIZE_NOT_OFFERED')
    expect(stop, JSON.stringify(asked.issues)).toBeDefined()
    expect(stop!.message).toBe('SEED-JKT-02 has no size yet in colourway BLK: a person who manages the products adds its sizes first.')
    const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
    const again = await refused('sales', 'POST', asksUrl(orderId), { asks: [{ askId: standard, version: 1 }], override: { reason: REASON, codes } }, 400)
    expect((again.issues as Json[]).map((issue) => issue.path)).toContain('check/SIZE_NOT_OFFERED')
    expect(await askNow(standard)).toEqual({ status: 'ASKED', version: 1, salesOrderLineId: null })
    expect(await admin(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])).toHaveLength(1)
    expect(await productNow()).toEqual(before)

    // Two MADE-TO-MEASURE asks (an ask of one holds no size): the office types the first rider's base size (50); the second has none
    // typed, so it is made in the product's base size (52). Neither is a size of the (empty) range: no size and no SKU is asked of it.
    const typed = await askOn(orderId, { kind: 'MADE_TO_MEASURE', description: 'Made-up race suit for a new rider' })
    const untyped = await askOn(orderId, { kind: 'MADE_TO_MEASURE', description: 'Made-up race suit for another new rider' })
    const done = await pressedPast(asksUrl(orderId), { asks: [{ askId: typed, version: 1, size: '50' }, { askId: untyped, version: 1 }] })
    expect((done.confirmed.lines as Json[]).map((line) => line.askId)).toEqual([typed, untyped])
    const lines = await admin<{ id: string; seq: number; kind: string; pieces: number; sizeText: string | null }>(
      `SELECT id, seq, kind::text AS kind, quantity::int AS pieces, "sizeText" FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`,
      [orderId],
    )
    expect(lines.map((line) => [line.kind, line.pieces])).toEqual([['SIZE_GRID', 1], ['SIZE_GRID', 1], ['SIZE_GRID', 1]])
    const [first, fifty, base] = lines as [(typeof lines)[0], (typeof lines)[0], (typeof lines)[0]]
    expect((done.confirmed.lines as Json[]).map((line) => line.lineId)).toEqual([fifty.id, base.id])
    expect(await admin(`SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [fifty.id])).toEqual([{ size: '50', quantity: 1 }])
    expect(await admin(`SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [base.id])).toEqual([{ size: '52', quantity: 1 }])
    expect(['Made to measure', 'Su misura']).toContain(base.sizeText)
    expect(await askNow(typed)).toMatchObject({ status: 'CONFIRMED', salesOrderLineId: fifty.id })
    expect(await askNow(untyped)).toMatchObject({ status: 'CONFIRMED', salesOrderLineId: base.id })
    expect(await askNow(standard)).toEqual({ status: 'ASKED', version: 1, salesOrderLineId: null })
    // Sales never changes the product: no size, no SKU, no product audit row.
    expect(await productNow()).toEqual(before)

    // Print and start: each base size out of the (empty) range is a SIZE_RANGE warning (never WORK_ORDERS); with a reason, the cells.
    const preview = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
    const problems = preview.problems as { code: string; class: string; params?: Json }[]
    expect(problems.map((problem) => problem.code), JSON.stringify(problems)).not.toContain('WORK_ORDERS')
    expect(preview, JSON.stringify(problems)).toMatchObject({ state: 'READY', refused: false })
    const sized = problems.filter((problem) => problem.code === 'SIZE_RANGE')
    expect(sized.every((problem) => problem.class === 'WARN')).toBe(true)
    expect(sized.map((problem) => problem.params).sort((a, b) => Number(a!.line) - Number(b!.line))).toEqual([
      { line: first.seq, size: '54', range: '' },
      { line: fifty.seq, size: '50', range: '' },
      { line: base.seq, size: '52', range: '' },
    ])
    const version = (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.version
    const material = preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}
    const pressed = await refused('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version, ...material }, 409)
    expect((pressed.issues as Json[]).map((issue) => issue.path)).toContain('problem/SIZE_RANGE')
    await ok('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version, ...material, override: { reason: REASON, codes: preview.overrideCodes } })
    const cells = await admin<{ line: string; size: string; quantity: number; status: string }>(
      `SELECT c."salesOrderLineId" AS line, c.size, c.quantity, w.status::text AS status FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c."salesOrderLineId" = ANY($1::uuid[]) ORDER BY c.size`,
      [[fifty.id, base.id]],
    )
    expect(cells.map((cell) => [cell.line, cell.size, cell.quantity, cell.status])).toEqual([
      [fifty.id, '50', 1, 'RELEASED'],
      [base.id, '52', 1, 'RELEASED'],
    ])
    expect(await productNow()).toEqual(before)
  })

  /** Printed with every tick the window asks: the work orders of the order's lines. */
  async function printedWith(orderId: string, by: 'sales' | 'manager' = 'sales'): Promise<{ preview: Json; cells: { line: number; size: string; quantity: number; workOrderId: string; status: string }[] }> {
    const preview = await ok(by, 'GET', `/production/orders/${orderId}/print-start`)
    expect(preview, JSON.stringify(preview.problems)).toMatchObject({ state: 'READY', refused: false })
    const version = (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.version
    await ok(by, 'POST', `/production/orders/${orderId}/print-and-start`, { version, ...(preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}), ...(preview.overrideCodes.length > 0 ? { override: { reason: REASON, codes: preview.overrideCodes } } : {}) })
    const cells = await admin<{ line: number; size: string; quantity: number; workOrderId: string; status: string }>(
      `SELECT l.seq AS line, c.size, c.quantity, c."workOrderId", w.status::text AS status FROM "SalesOrderLine" l JOIN "WorkOrderSize" c ON c."salesOrderLineId" = l.id JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE l."orderId" = $1 ORDER BY l.seq, c.size`,
      [orderId],
    )
    return { preview, cells }
  }
  /** The made-up certificate covers what is made to measure, or not. */
  const covered = (yes: boolean) => force('UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = $2 WHERE "styleId" = $1', [G.style, yes])
  const codesOf = (preview: Json): string[] => (preview.problems as { code: string }[]).map((problem) => problem.code)
  const sizesNow = (orderId: string) => admin(`SELECT l.seq, l.quantity::int AS pieces, (SELECT json_agg(json_build_array(s.size, s.quantity) ORDER BY s.size) FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "SalesOrderLine" l WHERE l."orderId" = $1 AND NOT l."takenOut" ORDER BY l.seq`, [orderId])

  it('typed with no size at all: each piece is a line of its own "to measure", asks no size later, and starts with the print; the missing measures are a tick', async () => {
    const before = await productNow()
    const draft = await draftWith({ kind: 'MADE_TO_MEASURE', description: 'Made-up race suits by phone', styleId: G.style, colourwayId: G.black }, [
      { name: 'Made-up Rider Sette', measureBy: 'LATER' },
      { name: 'Made-up Rider Otto', measureBy: 'LATER' },
      { name: 'Made-up Rider Nove', measureBy: 'SIZE', size: '50' },
    ])
    const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
    const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
    expect(codes, JSON.stringify(asked.issues)).not.toContain('SIZES_TO_FOLLOW')
    const confirmed = await ok('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } })
    const orderId = confirmed.made.salesOrderId as string
    expect((await sizesNow(orderId)).map((line) => [line.pieces, line.sizes])).toEqual([[1, [['50', 1]]], [1, [['MTM', 1]]], [1, [['MTM', 1]]]])

    // The law stays: a certificate that says nothing of made to measure stops it.
    await covered(false)
    const lawful = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
    expect((lawful.problems as Json[]).filter((problem) => problem.class === 'LAW').map((problem) => String(problem.words).includes('made-to-measure'))).toContain(true)
    await covered(true)
    const { preview, cells } = await printedWith(orderId)
    expect(codesOf(preview)).not.toContain('SIZES_TO_FOLLOW')
    expect((preview.problems as Json[]).filter((problem) => problem.code === 'MEASUREMENTS').map((problem) => [problem.class, problem.params, problem.who])).toEqual([['WARN', { line: 20 }, 'Made-up Rider Sette'], ['WARN', { line: 30 }, 'Made-up Rider Otto']])
    // One garment for one person: its own work order, so its own basket.
    expect(cells.map((cell) => [cell.line, cell.size, cell.quantity, cell.status])).toEqual([[10, '50', 1, 'RELEASED'], [20, 'MTM', 1, 'RELEASED'], [30, 'MTM', 1, 'RELEASED']])
    expect(new Set(cells.map((cell) => cell.workOrderId)).size).toBe(3)
    expect(await productNow()).toEqual(before)
  })

  it('an order that was confirmed with no size on it before: its print says "to measure" on the line and starts it, nobody picks a size', async () => {
    await covered(true)
    const orderId = await orderOfOneRider()
    const [line] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [line!.id])
    await force(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [G.style]) // a product that is only made to measure
    expect(await sizesNow(orderId)).toMatchObject([{ pieces: 1, sizes: null }])
    const look = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
    expect(codesOf(look)).not.toContain('SIZES_TO_FOLLOW')
    // The look writes nothing.
    expect(await sizesNow(orderId)).toMatchObject([{ sizes: null }])
    const { cells } = await printedWith(orderId)
    expect(cells.map((cell) => [cell.size, cell.quantity, cell.status])).toEqual([['MTM', 1, 'RELEASED']])
    expect(await sizesNow(orderId)).toMatchObject([{ sizes: [['MTM', 1]] }])
  })

  it('printed before, its piece left behind with no size: "made to measure" for its size on Lines, then its work order', async () => {
    await covered(true)
    const draft = await draftWith({ kind: 'MADE_TO_MEASURE', description: 'Made-up suits, one was left behind', styleId: G.style, colourwayId: G.black }, [
      { name: 'Made-up Rider Undici', measureBy: 'SIZE', size: '54' },
      { name: 'Made-up Rider Dodici', measureBy: 'LATER' },
    ])
    const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
    const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
    const orderId = (await ok('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } })).made.salesOrderId as string
    const lines = await admin<{ id: string; seq: number; version: number }>(`SELECT id, seq, version FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])
    // As it was: the line has no size, and the print left it behind.
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [lines[1]!.id])
    await force(`UPDATE "Style" SET "mtmAllowed" = false WHERE id = $1`, [G.style])
    const printed = await printedWith(orderId)
    expect(codesOf(printed.preview)).toContain('SIZES_TO_FOLLOW')
    expect(printed.cells.map((cell) => cell.line)).toEqual([10])
    const change = async (sizes: Json[]) => ({ version: (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.version, lines: [{ id: lines[0]!.id }, { id: lines[1]!.id, sizes }] })
    const url = `/sales/orders/${orderId}/amendments`
    // Of a product that is not made to measure it is no size.
    await refused('sales', 'POST', url, await change([{ size: 'MTM', quantity: 1 }]), 400)
    await force(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [G.style])
    await ok('sales', 'POST', url, await change([{ size: 'MTM', quantity: 1 }]), 201)
    expect((await sizesNow(orderId)).map((line) => line.sizes)).toEqual([[['54', 1]], [['MTM', 1]]])
    // "Make work orders for this line…", as the print window says it.
    const made = await ok('manager', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: lines[1]!.id }] }, 201)
    expect(await admin(`SELECT c.size, c.quantity FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = $1`, [lines[1]!.id]), JSON.stringify(made).slice(0, 300)).toEqual([{ size: 'MTM', quantity: 1 }])
  })

  const versionOf = async (orderId: string): Promise<number> => (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.version
  it('several people never share one line: an older order of three stops at the print and says what to do; a new row of several becomes a row each', async () => {
    await covered(true)
    const orderId = await orderOfOneRider()
    const [line] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])
    await force(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [line!.id])
    await force(`UPDATE "SalesOrderLine" SET quantity = 3 WHERE id = $1`, [line!.id])
    await force(`UPDATE "Style" SET "mtmAllowed" = true WHERE id = $1`, [G.style])
    const stopped = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
    expect(stopped.refused).toBe(true)
    const stop = (stopped.problems as Json[]).find((problem) => problem.code === 'SEVERAL_TO_MEASURE')
    expect(stop, JSON.stringify(stopped.problems)).toMatchObject({ class: 'STRUCTURE', params: { line: 10, count: 3 }, said: { en: expect.stringContaining('has 3 pieces and is made to measure'), it: expect.stringContaining('ha 3 capi ed è su misura') } })
    const material = stopped.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}
    await refused('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version: await versionOf(orderId), ...material, override: { reason: REASON, codes: [...stopped.overrideCodes, 'SEVERAL_TO_MEASURE'] } }, 409)
    expect(await sizesNow(orderId)).toMatchObject([{ pieces: 3, sizes: null }])

    // On Lines: one piece stays, one new row says the other two. Each is its own line at the end; nothing is counted twice.
    const url = `/sales/orders/${orderId}/amendments`
    const two = { styleId: G.style, colourwayId: G.black, sizes: [{ size: 'MTM', quantity: 2 }] }
    const several = await refused('sales', 'POST', url, { version: await versionOf(orderId), lines: [{ id: line!.id, sizes: [{ size: 'MTM', quantity: 3 }] }] }, 400)
    expect((several.issues as Json[]).map((issue) => [issue.path, issue.message])).toEqual([['body/lines/0/sizes', 'Made to measure, one row for each person: type 1 and add a row for each of the others.']])
    const detail = { newLine: 1, customerNote: 'Made-up: the two of them on Friday' }
    const divided = async () => ({ version: await versionOf(orderId), lines: [{ id: line!.id, sizes: [{ size: 'MTM', quantity: 1 }] }, two], lineDetails: [detail] })
    // What the two new ones ask, they ask once.
    expect((await ok('sales', 'POST', `${url}/preview`, await divided())).problems.map((problem: Json) => problem.path)).toEqual(['override/PRICE_TO_FOLLOW'])
    await ok('sales', 'POST', url, { ...(await divided()), override: { reason: REASON, codes: ['PRICE_TO_FOLLOW'] } }, 201)
    expect((await sizesNow(orderId)).map((row) => [row.pieces, row.sizes])).toEqual([[1, [['MTM', 1]]], [1, [['MTM', 1]]], [1, [['MTM', 1]]]])
    const added = await admin<{ note: string; price: number; source: string | null }>(`SELECT "customerNote" AS note, "unitPrice"::float AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE "orderId" = $1 AND id <> $2`, [orderId, line!.id])
    expect(added.map((row) => row.note)).toEqual([detail.customerNote, detail.customerNote])
    expect(added[1]).toEqual(added[0])
    // One piece more on a line of one person is another person.
    await refused('sales', 'POST', url, { version: await versionOf(orderId), lines: (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])).map((row, place) => (place === 0 ? { id: row.id, sizes: [{ size: 'MTM', quantity: 2 }] } : { id: row.id })) }, 400)
    const { cells } = await printedWith(orderId)
    expect(new Set(cells.map((cell) => cell.workOrderId)).size).toBe(3)
  })

  describe('a sheet of measures cuts one garment, up to the basket and the printed page', () => {
    /** A made-up page of measures on a record, in the state a finished upload leaves it. */
    async function sheetOn(recordType: 'PortalOrderRequestLine' | 'SalesOrderLine', recordId: string, name: string): Promise<string> {
      const id = newId()
      const [account] = await admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant])
      await force(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'DOCUMENT', 'MEASUREMENTS', $6, 'application/pdf', 4000, repeat('a', 64), $7, $8, 'AVAILABLE', '{OFFICE,PARTNER}', $9, now(), now())`,
        [id, A.tenant, A.companyA, recordType, recordId, `${name}.pdf`, account!.id, `t/${A.tenant}/c/${A.companyA}/2026/${id}`, A.customer],
      )
      return id
    }
    /** A draft of one row counted by person; `riders`: a name with its size, or with its sheet. */
    async function counted(kind: 'DESCRIBED' | 'MADE_TO_MEASURE', riders: Readonly<Record<string, string | null>>): Promise<{ id: string; version: number; lineId: string; files: Record<string, string> }> {
      const draft = await draftWith({ kind, description: 'Made-up team suits as last year', styleId: G.style, colourwayId: G.black, ...(kind === 'DESCRIBED' ? { byPerson: true } : {}) })
      const files: Record<string, string> = {}
      for (const [name, size] of Object.entries(riders)) if (size === null) files[name] = await sheetOn('PortalOrderRequestLine', draft.lineId, name)
      const people = Object.entries(riders).map(([name, size]) => ({ name: `Made-up ${name}`, ...(size === null ? { measureBy: 'SHEET', measurementFileId: files[name] } : { measureBy: 'SIZE', size }) }))
      const roster = await ok('sales', 'POST', `/sales/order-requests/${draft.id}/lines/${draft.lineId}/people`, { version: draft.version, people })
      return { ...draft, version: roster.request.version, files }
    }
    async function confirmed(draft: { id: string; version: number }, map?: Json[], waits: readonly string[] = []): Promise<{ orderId: string; warnings: string[] }> {
      const body = { version: draft.version, as: 'ORDER', ...(map ? { map } : {}) }
      const asked = await call('sales', 'POST', confirmOf(draft.id), body)
      const codes = asked.statusCode === 200 ? [] : (asked.json().error.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
      expect(codes.includes('SIZES_TO_FOLLOW'), 'who has a sheet waits for no size').toBe(waits.includes('SIZES_TO_FOLLOW'))
      const answer = asked.statusCode === 200 ? asked.json() : await ok('sales', 'POST', confirmOf(draft.id), { ...body, override: { reason: REASON, codes } })
      return { orderId: answer.made.salesOrderId, warnings: (answer.made.warnings as { en: string }[]).map((words) => words.en) }
    }
    /** Each line after the print: its size, the page of measures printed with it, and for a garment cut to a body whether the floor finds its paper in the basket. */
    async function floorOf(orderId: string, by: 'sales' | 'manager' = 'sales'): Promise<[string, string | null, 'plain' | 'paper' | 'no paper'][]> {
      await printedWith(orderId, by)
      const rows = await admin<{ line: string; cell: string; size: string }>(`SELECT l.id AS line, c.id AS cell, c.size FROM "SalesOrderLine" l JOIN "WorkOrderSize" c ON c."salesOrderLineId" = l.id WHERE l."orderId" = $1 ORDER BY l.seq, c.size`, [orderId])
      const { pages } = await ok('measures', 'GET', `/production/orders/${orderId}/print-sheet`)
      const names = new Map((await admin<{ id: string; name: string }>(`SELECT id, "originalName" AS name FROM "StoredFile" WHERE category = 'MEASUREMENTS'`)).map((file) => [file.id, file.name.replace('.pdf', '')]))
      return database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => {
        const cut = await toMeasureOf(client, rows.map((row) => row.cell))
        return rows.map((row) => [row.size, names.get((pages as Json[]).find((page) => page.kind === 'MEASUREMENTS' && page.salesOrderLineId === row.line)?.fileId) ?? null, cut.has(row.cell) ? (cut.get(row.cell)!.paper ? 'paper' : 'no paper') : 'plain'])
      })
    }
    const inSizes = async (work: () => Promise<void>) => {
      await covered(true)
      await force(`UPDATE "Style" SET sizes = $2, "mtmAllowed" = true WHERE id = $1`, [G.style, G.sizes])
      try { await work() } finally { await force(`UPDATE "Style" SET sizes = '{}' WHERE id = $1`, [G.style]) }
    }

    it('a row in words counted by person: Anna in size 50 and Bo with a sheet: only Bo’s suit is cut to it', () =>
      inSizes(async () => {
        const draft = await counted('DESCRIBED', { Anna: '50', Bo: null })
        // The window says before the press that a garment of this row is made to measure: nobody wrote so in it.
        const look = await ok('sales', 'POST', `${confirmOf(draft.id)}/look`, { version: draft.version, as: 'ORDER' })
        expect((look.notes as Json[]).filter((note) => note.code === 'BECOMES_MEASURED')).toEqual([{ code: 'BECOMES_MEASURED', who: [], seqs: [1] }])
        const { orderId, warnings } = await confirmed(draft)
        // The office's page names whose each line is to a reader of measurements, and says nothing of it to anybody else.
        const people = async (session: string) => ((await ok(session, 'GET', `/sales/orders/${orderId}`)).order.lines as Json[]).map((line) => line.madeFor)
        expect(await people('sales')).toEqual([{ names: ['Made-up Anna'], count: 1 }, { names: ['Made-up Bo'], count: 1 }])
        expect(await people('manager')).toEqual([null, null])
        expect(warnings.filter((words) => words.includes('of measures'))).toEqual([])
        expect(await floorOf(orderId)).toEqual([['50', null, 'plain'], ['MTM', 'Bo', 'paper']])
      }))

    it('the office types a size of ours for two riders with a sheet each: a line each, each cut to its own', () =>
      inSizes(async () => {
        const draft = await counted('MADE_TO_MEASURE', { Cleo: null, Dan: null })
        const { orderId } = await confirmed(draft, [{ lineId: draft.lineId, into: [{ styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 2 }] }] }])
        expect(await floorOf(orderId)).toEqual([['50', 'Cleo', 'paper'], ['50', 'Dan', 'paper']])
      }))

    it('who prints without the right to read measures prints no sheet: the floor is told to look for it, and the print keeps only its pages', () =>
      inSizes(async () => {
        const draft = await counted('MADE_TO_MEASURE', { Hal: null })
        const { orderId } = await confirmed(draft)
        // Before the press the window says so: the line, and nothing of the file or of whose it is.
        const kept = async (session: string) => ((await ok(session, 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).filter((problem) => problem.code === 'SHEET_KEPT_BACK')
        const [said, ...more] = await kept('manager')
        expect(said).toMatchObject({ class: 'WARN', params: { line: expect.any(Number) }, said: { en: expect.stringMatching(/^Line \d+ has a sheet of measures\. You may not print it\. Ask .+\.$/) } })
        expect([more, await kept('sales')]).toEqual([[], []])
        expect(JSON.stringify(said)).not.toMatch(/Hal/)
        expect(await floorOf(orderId, 'manager')).toEqual([['MTM', 'Hal', 'no paper']])
        const [print] = await admin<{ id: string; pages: Json[] }>(`SELECT id, pages FROM "OrderPrint" WHERE "salesOrderId" = $1`, [orderId])
        expect(print!.pages).toEqual([])
        // Opened later by who may read measures, that print shows what it printed, so no sheet comes out that nobody kept; "Print again" has it, as its first
        // print, and then the floor finds the paper.
        const sheetsOf = async (query = '') => ((await ok('measures', 'GET', `/production/orders/${orderId}/print-sheet${query}`)).pages as Json[]).filter((page) => page.kind === 'MEASUREMENTS')
        expect(await sheetsOf(`?printId=${print!.id}`)).toEqual([])
        const [offered] = await sheetsOf()
        const again = await ok('measures', 'POST', `/production/orders/${orderId}/prints`, { reason: 'ONE_MORE_COPY', pages: [{ salesOrderLineId: offered!.salesOrderLineId, page: 1, kind: 'MEASUREMENTS' }], cards: [] }, 201)
        expect(await sheetsOf(`?printId=${again.printId}`)).toMatchObject([{ printNo: 1 }])
        const [cell] = await admin<{ id: string }>(`SELECT c.id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1`, [orderId])
        expect(await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => (await toMeasureOf(client, [cell!.id])).get(cell!.id))).toEqual({ paper: true })
      }))

    it('two sizes for two riders with a sheet: nobody can know, so both are cut plain, the Confirm says it and the print asks', () =>
      inSizes(async () => {
        const draft = await counted('MADE_TO_MEASURE', { Eva: null, Fred: null })
        const { orderId, warnings } = await confirmed(draft, [{ lineId: draft.lineId, into: [{ styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 1 }] }] }])
        expect(warnings).toContain('2 sheets of measures lie on the order and on no line: no garment is cut to them. Put each on the line of its person.')
        const preview = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
        expect((preview.problems as Json[]).filter((problem) => problem.code === 'MEASUREMENTS').map((problem) => [problem.class, problem.params])).toEqual([['WARN', { sheets: 2 }]])
        expect(await floorOf(orderId)).toEqual([['50', null, 'plain'], ['52', null, 'plain']])
      }))

    it('THE NET holds a work order that was prepared before the print too: prepared, the sheet laid on its line, printed: it stops', () =>
      inSizes(async () => {
        const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up team jackets, prepared', styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 2 }] })
        const { orderId } = await confirmed(draft)
        const [line] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])
        await ok('manager', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line!.id }] }, 201)
        const codes = async () => ((await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).filter((problem) => ['SEVERAL_TO_MEASURE', 'SEVERAL_SHEETS', 'MEASUREMENTS'].includes(problem.code)).map((problem) => problem.code)
        expect(await codes()).toEqual([])
        await sheetOn('SalesOrderLine', line!.id, 'Ivo')
        expect(await codes()).toEqual(['SEVERAL_TO_MEASURE'])
        const preview = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
        await refused('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version: await versionOf(orderId), ...(preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}), override: { reason: REASON, codes: [...preview.overrideCodes, 'SEVERAL_TO_MEASURE'] } }, 409)
      }))

    it('a line that waits for its sizes is left out of the print; what its product lacks by law is said now, and stops nothing', () =>
      inSizes(async () => {
        const { orderId } = await confirmed(await draftWith({ kind: 'DESCRIBED', description: 'Made-up jackets, sizes later', styleId: G.style, colourwayId: G.black, quantity: 2 }), undefined, ['SIZES_TO_FOLLOW'])
        const said = async () => ((await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).filter((problem) => ['SIZES_TO_FOLLOW', 'CERTIFICATE_LATER'].includes(problem.code))
        expect((await said()).map((problem) => problem.code)).toEqual(['SIZES_TO_FOLLOW'])
        const covers = (await admin<{ id: string }>(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [G.style])).map((row) => row.id)
        await force(`UPDATE "CertificateCoverage" SET status = 'ARCHIVED' WHERE id = ANY($1::uuid[])`, [covers])
        try {
          expect(await said()).toMatchObject([{ code: 'SIZES_TO_FOLLOW' }, { code: 'CERTIFICATE_LATER', class: 'WARN', product: { id: G.style }, said: { it: expect.stringContaining('certificato valido') } }])
        } finally {
          await force(`UPDATE "CertificateCoverage" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [covers])
        }
      }))

    it('THE NET holds every page that is printed: a work order released by hand before the print; a page of measures printed again', () =>
      inSizes(async () => {
        const made = async (pieces: number): Promise<{ orderId: string; lineId: string }> => {
          const { orderId } = await confirmed(await draftWith({ kind: 'DESCRIBED', description: 'Made-up team jackets, released', styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: pieces }] }))
          return { orderId, lineId: (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId]))[0]!.id }
        }
        const stopsOf = async (orderId: string) => ((await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).map((problem) => problem.code as string).filter((code) => code.startsWith('SEVERAL_'))
        // Released by hand: nothing of the line is open and nothing of it starts, but its pages are printed with the first print.
        const byHand = await made(2)
        await ok('manager', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: byHand.lineId }] }, 201)
        await force(`UPDATE "WorkOrder" SET status = 'RELEASED', "releasedAt" = now() WHERE id IN (SELECT "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1)`, [byHand.lineId])
        expect(await stopsOf(byHand.orderId)).toEqual([])
        await sheetOn('SalesOrderLine', byHand.lineId, 'Jan')
        expect(await stopsOf(byHand.orderId)).toEqual(['SEVERAL_TO_MEASURE'])
        // Printed, then a second sheet: its page is not printed again until somebody looked whose it is; its design page is.
        const again = await made(1)
        await sheetOn('SalesOrderLine', again.lineId, 'Kim')
        await printedWith(again.orderId)
        const page = { reason: 'LOST', pages: [{ salesOrderLineId: again.lineId, page: 1, kind: 'MEASUREMENTS' }], cards: [] }
        await ok('measures', 'POST', `/production/orders/${again.orderId}/prints`, page, 201)
        await sheetOn('SalesOrderLine', again.lineId, 'Lou')
        const held = await refused('measures', 'POST', `/production/orders/${again.orderId}/prints`, page, 409)
        expect((held.issues as Json[]).map((issue) => [issue.path, issue.words?.it])).toEqual([['refusal/SEVERAL_SHEETS', expect.stringContaining('2 schede misure')]])
      }))

    it('THE NET: a sheet laid on a line by hand: with several pieces, or beside another sheet, the print stops, whatever is ticked', () =>
      inSizes(async () => {
        const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up team jackets', styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 2 }] })
        const { orderId } = await confirmed(draft)
        const [line] = await admin<{ id: string; seq: number }>(`SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])
        await sheetOn('SalesOrderLine', line!.id, 'Gina')
        const stops = async () => {
          const preview = await ok('sales', 'GET', `/production/orders/${orderId}/print-start`)
          const found = (preview.problems as Json[]).filter((problem) => problem.code.startsWith('SEVERAL_')).map((problem) => [problem.code, problem.class, problem.params])
          if (found.length > 0) await refused('sales', 'POST', `/production/orders/${orderId}/print-and-start`, { version: await versionOf(orderId), ...(preview.needsMaterialReason ? { materialReason: 'Made-up: leather on its way' } : {}), override: { reason: REASON, codes: [...preview.overrideCodes, 'SEVERAL_TO_MEASURE', 'SEVERAL_SHEETS'] } }, 409)
          return found
        }
        expect(await stops()).toEqual([['SEVERAL_TO_MEASURE', 'STRUCTURE', { line: 10, count: 2 }]])
        const second = await sheetOn('SalesOrderLine', line!.id, 'Hugo')
        expect(await stops()).toEqual([['SEVERAL_TO_MEASURE', 'STRUCTURE', { line: 10, count: 2 }], ['SEVERAL_SHEETS', 'STRUCTURE', { line: 10, count: 2 }]])
        await ok('sales', 'POST', `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), lines: [{ id: line!.id, sizes: [{ size: '50', quantity: 1 }] }] }, 201)
        expect(await stops()).toEqual([['SEVERAL_SHEETS', 'STRUCTURE', { line: 10, count: 2 }]])
        await force(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = $1`, [second])
        expect(await stops()).toEqual([])
        expect(await floorOf(orderId)).toEqual([['50', 'Gina', 'paper']])
      }))
  })

  it('a size in words that the office answers with "made to measure" is a line for each piece too, and keeps the words', async () => {
    await force(`UPDATE "Style" SET sizes = $2, "mtmAllowed" = true WHERE id = $1`, [G.style, G.sizes])
    try {
      const draft = await draftWith({ kind: 'DESCRIBED', description: 'Made-up suits as last year', styleId: G.style, colourwayId: G.black, sizes: [{ size: '50', quantity: 1 }, { size: 'as the sample', quantity: 2 }] })
      const body = { version: draft.version, as: 'ORDER', sizePicks: [{ lineId: draft.lineId, words: 'as the sample', pick: 'MADE_TO_MEASURE' }] }
      const asked = await refused('sales', 'POST', confirmOf(draft.id), body, 409)
      const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
      const orderId = (await ok('sales', 'POST', confirmOf(draft.id), { ...body, override: { reason: REASON, codes } })).made.salesOrderId as string
      expect((await sizesNow(orderId)).map((row) => [row.pieces, row.sizes])).toEqual([[1, [['50', 1]]], [1, [['MTM', 1]]], [1, [['MTM', 1]]]])
      expect((await admin<{ words: string | null }>(`SELECT "sizeText" AS words FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [orderId])).map((row) => row.words)).toEqual([null, 'as the sample', 'as the sample'])
    } finally {
      await force(`UPDATE "Style" SET sizes = '{}' WHERE id = $1`, [G.style])
    }
  })

  it('a product that has sizes and is made to measure too: the piece is "to measure" and starts; no size is guessed for it', async () => {
    await covered(true)
    await force(`UPDATE "Style" SET sizes = $2 WHERE id = $1`, [G.style, G.sizes])
    try {
      const draft = await draftWith({ kind: 'MADE_TO_MEASURE', description: 'Made-up jacket to measure', styleId: G.style, colourwayId: G.black }, [{ name: 'Made-up Rider Dieci', measureBy: 'LATER' }])
      const asked = await refused('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER' }, 409)
      const codes = (asked.issues as Json[]).map((issue) => String(issue.path).replace(/^(override|check)\//, ''))
      const confirmed = await ok('sales', 'POST', confirmOf(draft.id), { version: draft.version, as: 'ORDER', override: { reason: REASON, codes } })
      const { cells } = await printedWith(confirmed.made.salesOrderId as string)
      expect(cells.map((cell) => [cell.size, cell.quantity, cell.status])).toEqual([['MTM', 1, 'RELEASED']])
    } finally {
      await force(`UPDATE "Style" SET sizes = '{}' WHERE id = $1`, [G.style])
    }
  })
})
// ── end FR-2 ──
