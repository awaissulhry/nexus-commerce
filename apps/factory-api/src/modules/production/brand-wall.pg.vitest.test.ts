import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance, FastifyPluginAsync } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import type { MigratedDatabase } from '@nexus/factory-db/testing'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS } from '@nexus/factory-domain/core/permissions'
import { techPackCodeOf } from '@nexus/factory-domain/product/techpack/scan'
// The factory-db seeding helpers are no package export: a test reads them where they live.
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { routesFiles } from '../../core/autoload'
import { buildApp } from '../../core/app'
import { testAuthenticator } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import type { Gateway } from '../../platform/gateway/gateway'
import { useGateway } from '../../platform/gateway/service'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { customerTraces, type CustomerTraces } from './testing/customer-traces'
import { OWN_STYLE_CODE, productionTwoBrands, twoBrandIds, twoBrandSessions, walkWorkOrderRoutes, workOrderModels, type OfficeSession, type ProductionTwoBrands } from './testing/two-brands'
import { createWallSweep, EXEMPT, isOffice, UUID, type Finding, type Json, type Method } from './testing/wall-sweep'

/**
 * B-PR-10 — THE BRAND-WALL SWEEP (production plan §2 "Proof": "a sweep of every route, reads AND writes, that touches work
 * orders"; Appendix D PW-10 "writes with another brand's ids (bulk edit, Hold N, Release N, Travellers N, cut order)"). Owner rule
 * 2026-11-16: "One brand must not be able to see anything related to any other brand. But we, as the production unit, should be
 * able to see it all. And manage it all as well."
 *
 * 1. The manifest walker (./testing/two-brands.ts walkWorkOrderRoutes) lists EVERY route of any method whose handler reads
 *    WorkOrder, WorkOrderSize or a model that names one of them — from the schema, the routes files and the code, never a hand
 *    list. fix-pr-8: the sweep no longer stops there — it calls EVERY office route the app registers (its manifest audiences
 *    include office; the mail log and the stock card leaked while outside the walker's list); EXEMPT names each one left out
 *    and why (only a factory-wide route that refuses a person limited to some customers, or one that needs an outside service).
 * 2. Each swept route is called as `office.p2` — every office permission, limited to brand B — with brand A's ids in its address,
 *    its query and its body (A = the seeds' customer P1: every seed file runs, so A owns work orders in every state with their
 *    bundles, scans, cuts, inspections, holds, NCRs, CAPAs, shipments, returns, repairs, subcontract orders …), and again with
 *    a fresh id in place of each of A's (an unknown record):
 *      - A's answer is word for word the unknown one's (status and words; the request id and the asked ids aside), or a
 *        403 in EVERY_PARTY words: another customer's record is not found, a view that mixes customers needs every customer;
 *      - a write with A's ids is refused (never 2xx while the unknown one is refused) and writes no audit row about A;
 *      - no answer names anything of A (the threads' marker scan: names, codes, numbers, references, ids — the ids p2 itself
 *        sent are left out) — also on a route whose request names nothing of A (a list, a board, a report).
 *    The production unit (`office.all`, the same permissions, every customer) reads the same GET addresses: how many it reaches
 *    is printed (the sweep proves the wall on real records, not on ids that exist nowhere).
 * 3. The named leftovers of B-PR-04…09 (CAPA, the styles list, the subcontract orders' own list, the MPS screen, planning
 *    allocation, what-ifs, day sheets, the run log, the warehouse exports) have their own tests below, with each decision.
 *
 * On the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login, on the
 * shared harness of platform/auth/sessions/testing), every seed file in name order (as `npm run seed`), the production two-brand
 * harness (A's and B's draft work orders through the real route, a mixed one made before the rule) and, fix-pr-8, the golden
 * production world's traces of A (./testing/customer-traces.ts: its portal people's sign-in mails, a mail from its order's
 * thread) beside the seeds' (its portal people, stock moves of its work orders, files, threads). Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/brand-wall`.
 * B-PR-36: the sweep's engine (requests from the routes' own schemas, the comparison, the scan) lives in ./testing/wall-sweep.ts,
 * unchanged, so the production golden flow re-runs the same sweep on its own world at the end.
 */

const ns = 'pr10-brand-wall'
const ids = twoBrandIds(ns)
const SRC = fileURLToPath(new URL('../..', import.meta.url))
const SCHEMA_DIR = fileURLToPath(new URL('../../../../../packages/factory-db/prisma/schema', import.meta.url))
const SEED_DIR = fileURLToPath(new URL('../../../../../packages/factory-db/seed', import.meta.url))
/** Every permission an office role can hold, money grains included (the sweep reads every field there is). */
const OFFICE_PERMISSIONS = FACTORY_PERMISSIONS.all.filter((definition) => definition.link === undefined && definition.partner === undefined).map((definition) => definition.name)
const SESSIONS: Record<string, OfficeSession> = twoBrandSessions(ids.tenantId, ids.a, ids.b, OFFICE_PERMISSIONS)
const sweeper = createWallSweep({ ids, sessions: SESSIONS, reportPrefix: process.env.FACTORY_PR10_SWEEP_REPORT })

// fix-pr-8: the seeds' owner, a real office person over every customer (a mail from a thread names its sender).
SESSIONS['office.owner'] = { audience: 'office', tenantId: ids.tenantId, actorId: seedUuid(ns, 'actor'), grants: [{ permissions: OFFICE_PERMISSIONS, companies: 'all', sites: 'all', parties: 'all' }] }

let h: Harness
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let w: ProductionTwoBrands
let traces: CustomerTraces

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]

// ---- set-up ------------------------------------------------------------------------------------------------------------------

beforeAll(async () => {
  // fix-pr-8: the golden production world's harness (platform/auth/sessions/testing, urgency-world.ts's base): its sign-in
  // mails go through the e-mail runtime and its files to a local store, so A's people's mails are real rows.
  h = await startHarness('pr10_brand_wall')
  h.clock.set(new Date())
  db = h.db
  database = h.database
  // Every seed file in name order, as `npm run seed` (factory-db cli.ts): A (P1) owns records of every kind.
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: ns })
  }
  const plugins: FastifyPluginAsync[] = [sweeper.routeSpy]
  for (const file of routesFiles(SRC)) plugins.push(((await import(pathToFileURL(file).href)) as { default: FastifyPluginAsync }).default)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: { max: 1_000_000, perAddressMax: 1_000_000, timeWindowMs: 60_000 } },
    { database, officeAuth: h.auth, routes: plugins, authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  w = await productionTwoBrands({ db, database, app, namespace: ns })
  expect(w.a.partyId).toBe(ids.a)
  // fix-pr-8: the golden production world's traces of A beside the seeds' (A's people's sign-in mails, an order mail).
  traces = await customerTraces({ h, app, tenant: ns, companyCode: 'SCA', session: 'office.owner', partyId: ids.a, salesOrderId: w.a.salesOrderId })
  // For the sweep: the harness's own file store and mail (FAKE accounts: a file a route makes is kept in its temporary folder, a
  // mail goes to the fake mailbox — fix-pr-8: a route that makes a PDF is swept too), and no process gateway: a refusal answers
  // before it is reached; a route that reaches it is an outside service (EXEMPT names each one).
  useGateway(new Proxy({}, { get: () => () => { throw new Error('the sweep has no gateway') } }) as Gateway)
  await sweeper.prepare({ db, app, w, srcRoot: SRC, schemaDir: SCHEMA_DIR })
}, 900_000)

afterAll(async () => {
  useGateway(undefined)
  useAbuseGuard(undefined)
  await app?.close()
  await h?.close()
})

describe('B-PR-10 the brand-wall sweep', () => {
  it('the walker lists every route that reads a work order; the sweep calls every office route; the world holds every kind of A’s traces', () => {
    const walked = sweeper.walked()
    const keys = new Set(walked.map((route) => route.key))
    // Every route it lists is a registered route with a manifest entry; every registered route was looked at.
    for (const route of walked) expect(sweeper.routes.has(route.key), route.key).toBe(true)
    const everyRoute = walkWorkOrderRoutes({ srcRoot: SRC, schemaDir: SCHEMA_DIR, all: true })
    for (const key of sweeper.routes.keys()) if (!['GET /health', 'GET /ready'].includes(key) && !key.includes('/local-files')) expect(everyRoute.some((route) => route.key === key), key).toBe(true)
    // The models: WorkOrder, WorkOrderSize and their children.
    const names = workOrderModels(SCHEMA_DIR).map((model) => model.name)
    for (const name of ['WorkOrder', 'WorkOrderSize', 'Bundle', 'OperationScan', 'CutLog', 'Inspection', 'ShipmentLine', 'ScheduleSlot', 'SubcontractOrder']) expect(names).toContain(name)
    // Routes it must find, whatever the code's layout.
    for (const key of ['GET /production/work-orders/:workOrderId', 'GET /production/work-orders/travellers', 'POST /views/bulk/apply', 'POST /quality/holds', 'POST /production/cut-orders', 'GET /quality/capa', 'GET /purchasing/subcontracting/orders', 'GET /planning/allocation', 'GET /planning/schedule/day-sheets']) expect(keys.has(key), key).toBe(true)
    sweeper.report('walked', walked.map((route) => ({ key: route.key, file: route.file, via: route.via, audiences: sweeper.routes.get(route.key)?.manifest.audiences ?? null })))
    // fix-pr-8: every office route the app registers is swept, or EXEMPT with its reason — a route added later by itself.
    const swept = new Set([...sweeper.swept('read'), ...sweeper.swept('write')].map((route) => `${route.method} ${route.url}`))
    const office = [...sweeper.routes.values()].filter((route) => isOffice(route)).map((route) => `${route.method} ${route.url}`)
    expect(office.filter((key) => !swept.has(key) && !EXEMPT[key])).toEqual([])
    for (const key of Object.keys(EXEMPT)) expect(sweeper.routes.has(key), `EXEMPT ${key} is a registered route`).toBe(true)
    // B-OO-006 (order overview N5): the one Lift for N work orders is met by the sweep by itself — swept as a write, never EXEMPT.
    expect(swept.has('POST /production/work-orders/holds/lift')).toBe(true)
    expect(EXEMPT['POST /production/work-orders/holds/lift']).toBeUndefined()
    // B-MS-005 (set the stage by hand, R11): its set and its clear are met by the sweep by themselves — swept as writes, never EXEMPT.
    for (const key of ['PUT /production/brand-orders/:orderId/stage', 'DELETE /production/brand-orders/:orderId/stage']) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-PT (order production tab, 13-backend §7): every route the Production tab reads or opens is met by the sweep by itself —
    // swept, never EXEMPT (a customer-limited person gets the same not-found as an unknown id).
    for (const key of [
      'GET /sales/orders/:orderId/production',
      'GET /production/issues',
      'GET /sales/orders/:orderId/files',
      'POST /sales/orders/:orderId/files/:fileId/open',
      'GET /production/work-orders/readiness',
      'GET /production/brand-orders/:orderId/health',
    ]) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-OC (order changes tab, 13-backend §7): every route the Changes tab reads, asks or acts on is met by the sweep by itself —
    // swept, never EXEMPT (a customer-limited person gets the same not-found as an unknown id): the waiting list and Still to do
    // (S1: B-OC-002…008), the customer's new yes asked on a revision (B-OC-001), the change story and the agreement (S2).
    for (const key of [
      'GET /sales/orders/:orderId/production',
      'GET /production/brand-requests',
      'POST /sales/orders/:orderId/still-to-do/tasks/:taskId/done',
      'POST /approvals-out',
      'GET /sales/orders/:orderId',
      'GET /sales/orders/:orderId/changes',
      'GET /sales/orders/:orderId/told/changes',
      'GET /sales/orders/:orderId/confirmation',
      'GET /sales/quotes/:quoteId/versions',
      'GET /sales/orders/:orderId/freeze',
    ]) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-OM (order money tab, 13-backend §4): every route the Money tab reads is met by the sweep by itself — swept, never EXEMPT
    // (a customer-limited person gets the same not-found as an unknown id): the plan (B-OM-004), the settlement with its TD02 /
    // TD04 rows (B-OM-001, 003), the order's money (B-OM-002), the price check's source (B-OM-006), the margin's freight (B-OM-007).
    // PR S2: the hand commands, their preview, Open for payment (now the money plan's right) and the undo of a payment.
    // PR S3: the price accept, the hand cost lines and the target.
    for (const key of [
      'GET /sales/orders/:orderId/schedule',
      'POST /sales/orders/:orderId/money-plan',
      'POST /sales/orders/:orderId/money-plan/preview',
      'POST /sales/orders/:orderId/schedule/:milestoneId/request',
      'POST /payments/:paymentId/undo',
      'GET /invoicing/orders/:orderId/settlement',
      'GET /sales/orders/:orderId',
      'GET /sales/orders/:orderId/price-check',
      'GET /costing/margins/orders/:orderId',
      // B-OM-020, B-OM-021 (PR S3): the price accept and its take-back, the hand cost lines and the target.
      'POST /sales/orders/:orderId/price-check/accept',
      'DELETE /sales/orders/:orderId/price-check/accept',
      'POST /costing/margins/orders/:orderId/cost-lines',
      'POST /costing/margins/orders/:orderId/cost-lines/:lineId/remove',
      'PUT /costing/margins/orders/:orderId/target',
    ]) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-OS (order shipments tab, 13-backend §4): every route the Shipments tab reads is met by the sweep by itself — swept, never
    // EXEMPT (a customer-limited person gets the same not-found as an unknown id). PR S1: the order read's rows and buckets
    // (B-OS-001, 002) and the backorder they share, the deliveries (B-OS-003), the links (B-OS-004), what may come back from one
    // shipment (B-OS-005). PR S2: the commands — split into several (B-OS-010), the move targets, move, merge, take-off (B-OS-011 …
    // 013), hand over at a time (B-OS-014), delivered by hand (B-OS-015), the expected arrival (B-OS-016), travels without a DDT
    // (B-OS-017). PR S3: the tracking per parcel in the one tracking command (B-OS-022) and the transport view that lists the parcels;
    // the list and its search find the numbers typed by hand (B-OS-023).
    for (const key of [
      'GET /sales/orders/:orderId',
      'GET /shipping/orders/:salesOrderId/backorder',
      'GET /sales/orders/:orderId/deliveries',
      'GET /sales/orders/:orderId/links',
      'GET /sales/returns/returnable',
      // ── PR S2 ──
      'POST /shipping/shipments/:shipmentId/split',
      'GET /shipping/shipments/:shipmentId/move-targets',
      'POST /shipping/shipments/:shipmentId/move',
      'POST /shipping/shipments/:shipmentId/merge',
      'POST /shipping/shipments/:shipmentId/orders/:salesOrderId/take-off',
      'POST /shipping/shipments/:shipmentId/ship',
      'POST /shipping/shipments/:shipmentId/own-transport/events',
      'PUT /shipping/shipments/:shipmentId/eta',
      'PUT /shipping/shipments/:shipmentId/ddt-required',
      // ── PR S3 ──
      'PUT /shipping/shipments/:shipmentId/own-transport/tracking',
      'GET /shipping/shipments/:shipmentId/own-transport',
      'GET /shipping/shipments',
    ]) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-OF (order files tab, 13-backend §4): every route the Files tab reads or acts on is met by the sweep by itself — swept, never
    // EXEMPT (a customer-limited person gets the same not-found as an unknown id; another order's ask: "File ask not found."). PR S2:
    // the order's files read that now carries its asks (B-OF-033) and the ask commands — make, change, reassign, cancel, answer,
    // accept, ask again, ask for an update (B-OF-031). The tablet's asks (GET /production/floor-notes/asks) are a floor route. PR S3:
    // below.
    for (const key of [
      'GET /sales/orders/:orderId/files',
      'POST /sales/orders/:orderId/file-asks',
      'PATCH /sales/orders/:orderId/file-asks/:askId',
      'POST /sales/orders/:orderId/file-asks/:askId/reassign',
      'POST /sales/orders/:orderId/file-asks/:askId/cancel',
      'POST /sales/orders/:orderId/file-asks/:askId/answer',
      'POST /sales/orders/:orderId/file-asks/:askId/accept',
      'POST /sales/orders/:orderId/file-asks/:askId/ask-again',
      'POST /sales/orders/:orderId/file-asks/:askId/chase',
      // ── PR S3: the window's choices (B-OF-035); a whole document deleted, a rename (B-OF-010, 011); the changed upload (B-OF-014), price
      // mark (B-OF-012, 013) and sharing (B-OF-014 c, 015).
      'GET /sales/orders/:orderId/file-asks/choices',
      'POST /files/:fileId/delete-document',
      'POST /files/:fileId/rename',
      'POST /files',
      'POST /files/:fileId/priced',
      'PUT /files/:fileId/visibility',
    ]) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // B-CQ (customer page › Quotes & incoming, 13-backend §10): the two new routes — the before-order counts (a customer-limited person
    // gets the same "Customer not found." as an unknown id) and the portal orders' small pictures (another customer's id is simply
    // absent) — are met by the sweep by themselves: swept, never EXEMPT.
    for (const key of ['GET /sales/before-order/counts', 'POST /sales/order-requests/pictures']) {
      expect(swept.has(key), key).toBe(true)
      expect(EXEMPT[key], key).toBeUndefined()
    }
    // ---- end B-CQ
    expect(sweeper.routes.get('GET /production/floor-notes/asks')?.manifest.audiences).toEqual(['floor'])
    expect(swept.size).toBeGreaterThan(walked.length)
    // The golden production world's traces of A, here too: its portal people and their mails, stock moves of its work orders,
    // its files and threads (fix-pr-7 found the mail log and the stock card leaks only where they were).
    expect(traces).toEqual({ portalPeople: expect.any(Number), mails: expect.any(Number), stockMoves: expect.any(Number), files: expect.any(Number), threads: expect.any(Number) })
    for (const [kind, count] of Object.entries(traces)) expect(count, `A's ${kind}`).toBeGreaterThan(0)
    sweeper.report('summary', { officeRoutes: office.length, swept: swept.size, walked: walked.length, exempt: EXEMPT, traces, ambiguous: sweeper.ambiguous() })
    // fx-3: the walk over every routes file and what it calls is slow by nature (seconds alone, past 5 s on a 2-core runner).
  }, SLOW_TEST_TIMEOUT_MS)

  it('every office GET, called by brand B with brand A ids: as unknown, empty or 403 EVERY_PARTY, never a word of A', async () => {
    const findings: Finding[] = []
    for (const route of sweeper.swept('read')) for (const variant of sweeper.variantsOf(route)) findings.push(...(await sweeper.sweep(route, variant)))
    const reads = sweeper.called.filter((call) => call.route.startsWith('GET '))
    sweeper.report('reads', { findings, failures: sweeper.failures, called: reads, neverReached: sweeper.neverReached(), unresolved: sweeper.unresolved() })
    const reached = reads.filter((call) => call.named > 0 && call.all !== null && call.all >= 200 && call.all < 300).length
    console.log(`B-PR-10 GET sweep: ${reads.length} calls; ${reached} named A's records the production unit reads`)
    console.log(`B-PR-10 GET sweep: never reached: ${sweeper.neverReached().length} routes (their names are in the report)`)
    expect(findings).toEqual([])
  }, 1_800_000)

  // ---- the named leftovers of B-PR-04…09, each with its decision ----------------------------------------------------------------

  /** One call as a session, its status and body (the sweep's answers are not needed here). */
  const as = async (session: string, method: Method, url: string, payload?: unknown): Promise<{ status: number; body: Json }> => {
    const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': newId() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
    let body: Json = {}
    try {
      body = response.json() as Json
    } catch {
      body = {}
    }
    return { status: response.statusCode, body }
  }
  const everyCustomerOnly = async (url: string, method: Method = 'GET', payload?: unknown, everyCustomerReads = method === 'GET'): Promise<void> => {
    const limited = await as('office.p2', method, url, payload)
    expect([limited.status, limited.body.error?.message], `${method} ${url}`).toEqual([403, EVERY_PARTY_WORDS.en])
    if (everyCustomerReads) expect((await as('office.all', method, url, payload)).status, `${method} ${url} (every customer)`).toBe(200)
  }
  const idsIn = (body: unknown): Set<string> => new Set(JSON.stringify(body).match(UUID) ?? [])

  it('CAPA: a CAPA of another customer, or one answering another customer’s NCR, is neither listed nor found', async () => {
    const hidden = await admin<{ id: string }>(
      `SELECT c.id FROM "Capa" c WHERE c."customerId" = $1
       UNION SELECT s."capaId" FROM "CapaSource" s JOIN "Nonconformance" n ON n.id = s."recordId" JOIN "WorkOrder" o ON o.id = n."workOrderId" WHERE s."recordType" = 'Nonconformance' AND o."partyId" = $1`,
      [ids.a],
    )
    expect(hidden.length, 'the seeds hold a CAPA of A’s').toBeGreaterThan(0)
    const listed = idsIn((await as('office.p2', 'GET', '/quality/capa?view=all')).body)
    const all = idsIn((await as('office.all', 'GET', '/quality/capa?view=all')).body)
    for (const { id } of hidden) {
      expect(listed.has(id), `CAPA ${id} listed to brand B`).toBe(false)
      expect(all.has(id), `CAPA ${id} listed to the production unit`).toBe(true)
      expect((await as('office.p2', 'GET', `/quality/capa/${id}`)).status).toBe(404)
      expect((await as('office.all', 'GET', `/quality/capa/${id}`)).status).toBe(200)
    }
  })

  it('the styles list: another customer’s private-label styles are neither listed nor found; our own collection stays everyone’s', async () => {
    const privateOfA = await admin<{ id: string; code: string }>(`SELECT id, code FROM "Style" WHERE "brandPartyId" = $1 AND "tenantId" = $2`, [ids.a, ids.tenantId])
    expect(privateOfA.length).toBeGreaterThan(0)
    const ofB = (await as('office.p2', 'GET', `/product/styles?status=ALL&brandPartyId=${ids.a}`)).body
    const ofAll = (await as('office.all', 'GET', `/product/styles?status=ALL&brandPartyId=${ids.a}`)).body
    expect((ofB.styles as unknown[]).length).toBe(0)
    for (const style of privateOfA) {
      expect(idsIn(ofB).has(style.id), style.code).toBe(false)
      expect(idsIn(ofAll).has(style.id), style.code).toBe(true)
      expect((await as('office.p2', 'GET', `/product/styles/${style.id}`)).status).toBe(404)
    }
    expect(idsIn((await as('office.p2', 'GET', `/product/styles?status=ALL&q=${OWN_STYLE_CODE}`)).body).has(w.styleId), 'our own collection').toBe(true)
  })

  // ── B-OL-033 (order lines plan, 18 F1): the style search for an order ("Add a style") ──
  it('B-OL-033: the style search for an order lists our own collection and that customer’s own styles only; another customer’s order is not found', async () => {
    const privateOfA = await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "brandPartyId" = $1 AND "tenantId" = $2`, [ids.a, ids.tenantId])
    expect(privateOfA.length).toBeGreaterThan(0)
    // Brand B's order, read by the production unit: never one of A's private styles; our own collection is offered.
    const forB = await as('office.all', 'GET', `/product/styles?status=ALL&limit=200&forOrder=${w.b.salesOrderId}`)
    expect(forB.status).toBe(200)
    for (const style of privateOfA) expect(idsIn(forB.body).has(style.id), `A's style ${style.id} offered for B's order`).toBe(false)
    expect((forB.body.styles as Json[]).some((row) => row.id === w.styleId), 'our own collection').toBe(true)
    expect((forB.body.styles as Json[]).every((row) => Array.isArray(row.colourways)), 'each row names its colourways').toBe(true)
    // A's own order offers A's own styles.
    const forA = await as('office.all', 'GET', `/product/styles?status=ALL&limit=200&forOrder=${w.a.salesOrderId}`)
    expect(privateOfA.some((style) => idsIn(forA.body).has(style.id))).toBe(true)
    // A person limited to brand B asking with A's order: word for word the answer to an unknown order, never a style of A's.
    const asked = await as('office.p2', 'GET', `/product/styles?status=ALL&forOrder=${w.a.salesOrderId}`)
    const unknown = await as('office.p2', 'GET', `/product/styles?status=ALL&forOrder=${newId()}`)
    expect([asked.status, asked.body.error?.message]).toEqual([404, unknown.body.error?.message])
    expect(unknown.status).toBe(404)
    for (const style of privateOfA) expect(idsIn(asked.body).has(style.id)).toBe(false)
    // B's own order, for B's own person: its own styles and ours, never A's.
    const own = await as('office.p2', 'GET', `/product/styles?status=ALL&limit=200&forOrder=${w.b.salesOrderId}`)
    expect(own.status).toBe(200)
    for (const style of privateOfA) expect(idsIn(own.body).has(style.id)).toBe(false)
  })
  // ── end B-OL-033 ──

  it('the subcontract orders’ own list: an order for another customer’s work order is hidden even from a person who reaches its workshop', async () => {
    const orders = await admin<{ id: string; partyId: string }>(`SELECT s.id, s."partyId" FROM "SubcontractOrder" s JOIN "WorkOrder" o ON o.id = s."workOrderId" WHERE o."partyId" = $1`, [ids.a])
    expect(orders.length).toBeGreaterThan(0)
    // A person limited to brand B AND the workshops: the workshop dimension alone let A's orders through.
    SESSIONS['office.p2w'] = { ...SESSIONS['office.p2']!, grants: [{ permissions: OFFICE_PERMISSIONS, companies: 'all', sites: 'all', parties: [ids.b, ...new Set(orders.map((order) => order.partyId))] }] }
    const listed = idsIn((await as('office.p2w', 'GET', '/purchasing/subcontracting/orders?open=false&limit=200')).body)
    for (const order of orders) {
      expect(listed.has(order.id)).toBe(false)
      expect((await as('office.p2w', 'GET', `/purchasing/subcontracting/orders/${order.id}`)).status).toBe(404)
      expect((await as('office.all', 'GET', `/purchasing/subcontracting/orders/${order.id}`)).status).toBe(200)
    }
  })

  // ── fix-pr-3 ──
  it('approvals: a request on what we buy from customer A (A also supplies) is neither listed nor found by brand B; the production unit reads it', async () => {
    // The seeds' PO2 is a draft purchase order to the brand P1 (= A) for its own branded protectors, waiting for a yes.
    const tasks = await admin<{ id: string }>(`SELECT t.id FROM "ApprovalTask" t JOIN "PurchaseOrder" p ON p.id = t."recordId" WHERE t."recordType" = 'PurchaseOrder' AND p."partyId" = $1 AND t."tenantId" = $2`, [ids.a, ids.tenantId])
    expect(tasks.length, 'the seeds hold a request on a purchase order to A').toBeGreaterThan(0)
    const limited = await as('office.p2', 'GET', '/approvals/tasks?status=ALL&limit=200')
    const all = await as('office.all', 'GET', '/approvals/tasks?status=ALL&limit=200')
    expect([limited.status, all.status]).toEqual([200, 200])
    expect(sweeper.scanForA(JSON.stringify(limited.body))).toEqual([])
    for (const { id } of tasks) {
      expect(idsIn(limited.body).has(id), `request ${id} listed to brand B`).toBe(false)
      expect(idsIn(all.body).has(id), `request ${id} listed to the production unit`).toBe(true)
      expect((await as('office.p2', 'GET', `/approvals/tasks/${id}`)).status).toBe(404)
      expect((await as('office.all', 'GET', `/approvals/tasks/${id}`)).status).toBe(200)
    }
  })
  // ── end fix-pr-3 ──

  it('the MPS screen, planning allocation, what-ifs, day sheets and the run log need every customer; the change list shows only reached work orders', async () => {
    await everyCustomerOnly(`/planning/strategy?siteId=${w.siteId}`)
    await everyCustomerOnly(`/planning/allocation?siteId=${w.siteId}`)
    await everyCustomerOnly(`/planning/allocation/workshops?siteId=${w.siteId}`)
    await everyCustomerOnly(`/planning/schedule/what-ifs?siteId=${w.siteId}`)
    await everyCustomerOnly(`/planning/schedule/day-sheets/paper?siteId=${w.siteId}`, 'GET', undefined, false)
    const run = (await admin<{ id: string }>(`SELECT id FROM "PlanningRun" WHERE "siteId" = $1 ORDER BY "startedAt" DESC LIMIT 1`, [w.siteId]))[0]
    if (run) await everyCustomerOnly(`/planning/runs/${run.id}/log`)
    const changes = (await as('office.p2', 'GET', `/planning/schedule/changes?siteId=${w.siteId}`)).body
    expect(sweeper.scanForA(JSON.stringify(changes))).toEqual([])
  })

  // fix-pr-7 (found by the B-PR-36 golden flow's sweep: a person limited to B read the sign-in and order mails of A's people, their
  // records and addresses): the mail log and the blocked addresses are every customer's mail.
  it('fix-pr-7: the mail log and the blocked addresses need every customer', async () => {
    await everyCustomerOnly('/email/delivery')
    await everyCustomerOnly('/email/blocked')
  })

  it('the warehouse is one stock for every customer: its ledger, stock and their exports need every customer; a work order’s own kit stays its customer’s', async () => {
    await everyCustomerOnly(`/inventory/ledger?siteId=${w.siteId}`)
    await everyCustomerOnly(`/inventory/stock?siteId=${w.siteId}`)
    await everyCustomerOnly(`/inventory/reservations?siteId=${w.siteId}`)
    await everyCustomerOnly(`/inventory/remnants?siteId=${w.siteId}`)
    const body = (listKey: string) => ({ listKey, format: 'CSV', query: `site=${w.siteId}`, columns: [{ key: 'when', label: 'When' }], title: 'Warehouse', locale: 'en' })
    for (const listKey of ['warehouse.moves', 'warehouse.stock', 'warehouse.lots', 'warehouse.hides', 'warehouse.locations']) {
      const refused = await as('office.p2', 'POST', '/exports', body(listKey))
      expect([refused.status, refused.body.error?.message], listKey).toEqual([403, EVERY_PARTY_WORDS.en])
    }
    // fix-pr-7 (found by the B-PR-36 golden flow's sweep): a figure's explanation, the stock card, is the warehouse's too — the
    // issue of a hide to A's work order named A's work order number and the move to a person limited to B.
    const issued = (await admin<{ siteId: string; itemId: string }>(`SELECT m."siteId"::text AS "siteId", m."itemId"::text AS "itemId" FROM "StockMove" m JOIN "WorkOrder" o ON o.id = m."workOrderId" WHERE o."partyId" = $1 ORDER BY m.id LIMIT 1`, [ids.a]))[0]
    expect(issued, 'the seeds issue a hide to a work order of A').toBeDefined()
    await everyCustomerOnly(`/inventory/stock/card?siteId=${issued!.siteId}&itemId=${issued!.itemId}`)
    // B's own work order (the seeds' SEED-WO-B001, brand two's): its kit and pick list stay B's to work.
    const own = (await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "partyId" = $1 AND status = 'IN_PROGRESS' LIMIT 1`, [ids.b]))[0]
    if (own) expect((await as('office.p2', 'GET', `/inventory/kits/${own.id}`)).status).toBe(200)
    const ofA = (await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "partyId" = $1 AND status = 'IN_PROGRESS' LIMIT 1`, [ids.a]))[0]!
    expect((await as('office.p2', 'GET', `/inventory/kits/${ofA.id}`)).status).toBe(404)
  })

  // ── fix-pr-8: a person limited to some customers still does its OWN work ─────────────────────────────────────────────────────
  // Every route the wide sweep closed by FILTERING (not by needing every customer) still shows a limited person its own
  // customer's rows: here `office.p1`, every office permission limited to A, reads A's records on each of them (B, the sweep's
  // reader, does not; the production unit reads all). The routes closed as views that mix customers (403 EVERY_PARTY) are
  // listed in build notes fix-pr-8 (b).
  it('fix-pr-8 (a): a person limited to a customer still reads that customer’s own rows on every route the sweep filtered', async () => {
    const rows = async (sql: string, values: unknown[] = [ids.a]) => admin<Json>(sql, values)
    const first = async (sql: string, values?: unknown[]) => (await rows(sql, values))[0]
    const ofA = `SELECT id FROM "Style" WHERE "brandPartyId" = $1`
    const aStyles = (await rows(ofA)).map((row) => String(row.id))
    const style = String((await first(`SELECT s.id FROM "Style" s WHERE s."brandPartyId" = $1 AND EXISTS (SELECT 1 FROM "StyleRevision" r WHERE r."styleId" = s.id) ORDER BY s.code DESC LIMIT 1`))?.id)
    const companyA = String((await first(`SELECT id FROM "Company" WHERE code = 'SCA' AND "tenantId" = $1`, [ids.tenantId]))?.id)
    const problems: string[] = []
    /** As office.p1: the answer's status, and that it names `wanted` (one of the ids, when given). */
    const check = async (label: string, url: string, wanted: readonly (string | null | undefined)[] | null) => {
      const answer = await as('office.p1', 'GET', url)
      const text = JSON.stringify(answer.body)
      if (answer.status !== 200) problems.push(`${label}: ${url} answered ${answer.status} ${text.slice(0, 200)}`)
      else if (wanted !== null && !wanted.some((id) => typeof id === 'string' && text.includes(id))) problems.push(`${label}: ${url} names none of A's ${wanted.filter(Boolean).length} record(s)`)
    }
    const claim = await first(`SELECT c.id FROM "SustainabilityClaim" c JOIN "Style" s ON s.id = c."styleId" WHERE s."brandPartyId" = $1 LIMIT 1`)
    await check('claims', '/compliance/claims?state=all', [claim?.id])
    await check('claim choices', '/compliance/claims/choices', aStyles)
    const request = await first(`SELECT id FROM "SupplierDeclarationRequest" WHERE "partyId" = $1 LIMIT 1`)
    await check('declarations asked', '/compliance/declarations-asked', [request?.id])
    await check('declaration asked', `/compliance/declarations-asked/${request?.id}`, [request?.id])
    await check('operators of a style', `/compliance/rules/operators/resolve?styleId=${style}`, [style])
    await check('standards watch', '/compliance/rules/standard-changes', aStyles)
    const rule = await first(`SELECT id FROM "SubstanceRule" WHERE "customerPartyId" = $1 LIMIT 1`)
    await check('substance rules', '/compliance/substances/rules?status=ALL', [rule?.id])
    await check('substances of a style', `/compliance/substances/styles/${style}/evaluation`, [style])
    await check('textile rules of a style', `/compliance/textile-rules/styles/${style}`, [style])
    await check('type changes of a style', `/compliance/type-changes/styles/${style}`, [style])
    const label = await first(`SELECT id FROM "LabelTemplate" WHERE "makerPartyId" = $1 OR "styleId" IN (${ofA}) LIMIT 1`)
    await check('labels', '/compliance/labels', [label?.id])
    await check('cost sheets of a style', `/costing/cost-sheets?styleId=${style}`, [style])
    const place = await first(`SELECT id FROM "Location" WHERE "partyId" = $1 LIMIT 1`)
    await check('a customer’s place', `/inventory/locations/${place?.id}/label`, [place?.id])
    await check('transfer options', '/inventory/transfer-orders/options', [place?.id])
    const item = await first(`SELECT i.id, i.code FROM "Item" i JOIN "Variant" v ON v.id = i."variantId" WHERE v."styleId" IN (${ofA}) LIMIT 1`)
    await check('item parameters', `/planning/item-parameters?siteId=${w.siteId}&q=${encodeURIComponent(String(item?.code))}&limit=50`, [item?.id])
    await check('die styles', '/plant/dies/styles', aStyles)
    const table = await first(`SELECT id FROM "PieceRateTable" WHERE "styleId" IN (${ofA}) LIMIT 1`)
    await check('piece-rate tables', '/people/piece-rates/tables?includeArchived=true', [table?.id])
    const step = await first(`SELECT "operationId" AS id, "styleId" FROM "RoutingOperation" WHERE "styleId" IN (${ofA}) LIMIT 1`)
    await check('an operation where used', `/product/operations/${step?.id}`, [step?.styleId])
    const prepack = await first(`SELECT id FROM "Prepack" WHERE "styleId" IN (${ofA}) LIMIT 1`)
    await check('a prepack', `/product/prepacks/${prepack?.id}`, [prepack?.id])
    await check('branding-set brands', '/product/branding-sets/brands', [ids.a])
    await check('sample-order choices', `/purchasing/sample-orders/choices?companyId=${companyA}`, aStyles)
    await check('safety contacts', `/safety/organisation/contacts?companyId=${companyA}`, [ids.a])
    const measured = await first(`SELECT "measurementTemplateId" AS id, id AS "styleId" FROM "Style" WHERE "brandPartyId" = $1 AND "measurementTemplateId" IS NOT NULL LIMIT 1`)
    await check('measurement template where used', `/product/measurement-templates/${measured?.id}/where-used`, [measured?.styleId])
    const price = await first(`SELECT e."versionId" AS id, v."listId", e."styleId" FROM "PriceListEntry" e JOIN "PriceListVersion" v ON v.id = e."versionId" WHERE e."styleId" IN (${ofA}) LIMIT 1`)
    await check('a price-list version', `/sales/price-lists/${price?.listId}/versions/${price?.id}`, [price?.styleId])
    await check('size surcharges of a style', `/sales/styles/${style}/size-surcharges`, [style])
    const template = await first(`SELECT "templateId" AS id FROM "QuoteTemplateLine" WHERE "styleId" IN (${ofA}) LIMIT 1`)
    await check('quote templates', '/sales/quote-templates?status=ALL', [template?.id])
    await check('a quote template', `/sales/quote-templates/${template?.id}`, [template?.id])
    const report = await first(`SELECT r.id FROM "ProductSafetyReport" r JOIN "AccidentLogEntry" e ON e."reportId" = r.id WHERE r."styleId" IN (${ofA}) LIMIT 1`)
    await check('the accident log', '/sales/safety-reports/accident-log', [report?.id])
    // A record's own history, by both doors; the custom fields of A's work order.
    const history = await as('office.p1', 'GET', `/audit/WorkOrder/${w.a.workOrderId}`)
    if (!((history.body.entries as unknown[] | undefined)?.length)) problems.push(`audit history of A's work order: ${history.status}, no entry`)
    const named = await as('office.p1', 'GET', `/audit?recordType=WorkOrder&recordId=${w.a.workOrderId}`)
    if (!((named.body.entries as unknown[] | undefined)?.length)) problems.push(`audit log naming A's work order: ${named.status}, no entry`)
    // fix-pr-11: the address takes the record type's key (platform/fields/records.ts CUSTOM_RECORD_KEYS), not its model name.
    await check('custom fields of a work order', `/fields/values/WORK_ORDER/${w.a.workOrderId}`, [w.a.workOrderId])
    const alertRule = await first(`SELECT id FROM "AlertRule" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [ids.tenantId])
    await check('alert routes’ customers', `/alerts/rules/${alertRule?.id}/routes`, [ids.a])
    expect(problems).toEqual([])
  })

  // ── The reads the sweep never reached: their address carries a scanned code, a measure or a list's name, not an id it can find.
  // Each asked by name here, with a record of A behind it: the production unit (and A's own person) reads it, brand B does not.
  describe('the reads the sweep has no address for', () => {
    const tenant = ids.tenantId
    const asked = async (session: string, url: string) => {
      const answer = await as(session, 'GET', url)
      return { status: answer.status, text: JSON.stringify(answer.body), body: answer.body as Json }
    }
    /** Both read it, brand B gets the answer of an unknown record. */
    const onlyA = async (url: string, unknown: string, names: string, readers: readonly string[] = ['office.all', 'office.p1']) => {
      for (const session of readers) {
        const seen = await asked(session, url)
        expect(seen.status, `${session} ${url}: ${seen.text.slice(0, 200)}`).toBe(200)
        expect(seen.text, `${session} ${url}`).toContain(names)
      }
      const shut = await asked('office.p2', url)
      expect(shut.status, `office.p2 ${url}: ${shut.text.slice(0, 200)}`).toBe(404)
      expect(shut.text).not.toContain(names)
      expect(shut.body.error.message).toBe((await asked('office.p2', unknown)).body.error.message)
    }

    /** A row whose own rules need a whole story behind it (its file, its posting): only its reading is asked here. */
    const plant = async (sql: string, values: unknown[]) => {
      await db.admin.query('BEGIN')
      await db.admin.query(`SET LOCAL session_replication_role = 'replica'`)
      await db.admin.query(sql, values)
      await db.admin.query('COMMIT')
    }

    /** A photo of a write-off, as the module keeps it. */
    const plantPhoto = async (writeOffId: string) => {
      const [like] = await admin(`SELECT "storeAccountId" FROM "StoredFile" WHERE "tenantId" = $1 LIMIT 1`, [tenant])
      const id = newId()
      await plant(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storageKey", "storeAccountId", visibility, status, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'StockWriteOff', $4, 'PHOTO', 'made-up-write-off.jpg', 'image/jpeg', 3, repeat('a', 64), $5, $6, '{OFFICE}', 'AVAILABLE', now(), now())`,
        [id, tenant, w.companyId, writeOffId, `made-up/${id}`, like!.storeAccountId],
      )
      return id
    }

    it('the code on a tech pack’s page: another customer’s product is an unknown code', async () => {
      const [revision] = await admin(`SELECT r.id, r.revision, s.code FROM "StyleRevision" r JOIN "Style" s ON s.id = r."styleId" WHERE s."brandPartyId" = $1 AND s."tenantId" = $2 ORDER BY s.code LIMIT 1`, [ids.a, tenant])
      const [file] = await admin(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "companyId" = $2 LIMIT 1`, [tenant, w.companyId])
      const paper = newId()
      await plant(
        `INSERT INTO "GeneratedDocument" (id, "tenantId", "companyId", "recordType", "recordId", kind, version, fingerprint, language, layout, "fileId") VALUES ($1, $2, $3, 'StyleRevision', $4, 'TECH_PACK', 991, repeat('a', 64), 'it', 'full', $5)`,
        [paper, tenant, w.companyId, revision!.id, file!.id],
      )
      await onlyA(`/product/tech-packs/scan/${encodeURIComponent(techPackCodeOf(paper))}`, `/product/tech-packs/scan/${encodeURIComponent(techPackCodeOf(newId()))}`, String(revision!.code))
    })

    it('escalating an NCR: its number, title and CAPA are no other customer’s to read, nor its NCR theirs to add', async () => {
      const [ncr] = await admin(`SELECT n.id, n.number FROM "Nonconformance" n JOIN "WorkOrder" o ON o.id = n."workOrderId" WHERE o."partyId" = $1 LIMIT 1`, [ids.a])
      expect(ncr, 'the seeds hold an NCR of A’s').toBeDefined()
      const ask = (id: string) => `/quality/capa/escalate?recordType=Nonconformance&ids=${id}`
      await onlyA(ask(String(ncr!.id)), ask(newId()), String(ncr!.number))
      // The same record, asked to be added to a CAPA of their own.
      const added = await as('office.p2', 'POST', '/quality/capa', { companyId: w.companyId, type: 'CAPA', title: 'A made-up action', dueOn: '2099-01-01', sources: [{ recordType: 'Nonconformance', recordId: ncr!.id }] })
      expect([added.status, added.body.error?.issues?.map((issue: Json) => issue.message)], JSON.stringify(added.body).slice(0, 400)).toEqual([400, ['Not an NCR you can see.']])
      expect(JSON.stringify(added.body)).not.toContain(String(ncr!.number))
    })

    it('the stored day totals mix every customer: refused in words to who is kept to some', async () => {
      const day = '2001-02-03'
      const site = w.siteId
      for (const [measure, siteId] of [['orders.value', null], ['production.output_pieces', site], ['receipts.lines', site]] as const) {
        await admin(
          `INSERT INTO "FactDaily" (id, "tenantId", "companyId", "siteId", day, "measureKey", key, value, "priceAmount", currency, "rebuiltAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
          [newId(), tenant, w.companyId, siteId, day, measure, `fact:${w.companyId}:${siteId ?? 'all'}:all:${day}:${measure}`, siteId ? 424242 : null, siteId ? null : 424242, siteId ? null : 'EUR'],
        )
      }
      const facts = (measure: string, more = '') => `/insights/facts?measure=${measure}&from=${day}&to=${day}${more}`
      for (const url of [facts('orders.value'), facts('production.output_pieces'), facts('orders.value', `&companyId=${w.companyId}`), facts('production.output_pieces', `&siteId=${site}`)]) {
        expect((await asked('office.all', url)).text, url).toContain('424242')
        const shut = await asked('office.p2', url)
        expect([shut.status, shut.body.error?.message], url).toEqual([403, 'These totals mix customers: they need access to every customer.'])
        expect(shut.text).not.toContain('424242')
      }
      // How many lines came in from suppliers names no customer: as before.
      expect((await asked('office.p2', facts('receipts.lines'))).text).toContain('424242')
      await admin(`DELETE FROM "FactDaily" WHERE day = $1 AND "tenantId" = $2`, [day, tenant])
    })

    it('an own sample of another customer’s private product: not in the list, its choices, its counts nor by its address', async () => {
      const [style] = await admin(`SELECT s.id, s.sizes[1] AS size FROM "Style" s WHERE s."brandPartyId" = $1 AND s."tenantId" = $2 AND cardinality(s.sizes) > 0 AND EXISTS (SELECT 1 FROM "StyleRevision" r WHERE r."styleId" = s.id) ORDER BY s.code DESC LIMIT 1`, [ids.a, tenant])
      const before = (await asked('office.p2', '/sales/samples/rounds')).body.counts.ALL as number
      const made = await as('office.owner', 'POST', '/sales/samples/rounds', { styleId: style!.id, companyId: w.companyId, kind: 'FIT', cells: [{ size: style!.size, quantity: 1 }] })
      expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(201)
      const { id: round, number } = made.body.round as { id: string; number: string }
      for (const session of ['office.all', 'office.p1']) {
        expect((await asked(session, `/sales/samples/rounds?q=${number}`)).text, session).toContain(round)
        expect((await asked(session, '/list-filters/products.samples/product?limit=50')).text, session).toContain(String(style!.id))
      }
      await onlyA(`/sales/samples/rounds/${round}`, `/sales/samples/rounds/${newId()}`, number)
      const list = await asked('office.p2', '/sales/samples/rounds')
      expect(list.text).not.toContain(round)
      expect(list.text).not.toContain(String(style!.id))
      expect(list.body.counts.ALL).toBe(before)
      expect((await asked('office.p2', '/list-filters/products.samples/product?limit=50')).text).not.toContain(String(style!.id))
    })

    it('a scanned hide: the last work order that cut it is named only to who reaches it', async () => {
      const [cut] = await admin(
        `SELECT h.code, o.number FROM "Hide" h JOIN LATERAL (SELECT c."workOrderId" FROM "CutLog" c WHERE c."hideId" = h.id AND c."reversalOfId" IS NULL ORDER BY c."serverTime" DESC, c.id DESC LIMIT 1) l ON true JOIN "WorkOrder" o ON o.id = l."workOrderId" WHERE o."partyId" = $1 LIMIT 1`,
        [ids.a],
      )
      expect(cut, 'the seeds hold a hide cut for A').toBeDefined()
      const url = `/production/cutting/hides?code=${encodeURIComponent(String(cut!.code))}`
      for (const session of ['office.all', 'office.p1']) expect((await asked(session, url)).body.lastCut.workOrderNumber, session).toBe(cut!.number)
      const ofB = await asked('office.p2', url)
      expect([ofB.status, ofB.body.lastCut?.workOrderNumber]).toEqual([200, ''])
      expect(ofB.text).not.toContain(String(cut!.number))
    })

    it('a write-off of a customer’s own material: not found for who does not reach that customer', async () => {
      const [stock] = await admin(`SELECT m."itemId", m.uom::text AS uom, l.id AS lot FROM "StockMove" m JOIN "Lot" l ON l.id = m."lotId" WHERE m."siteId" = $1 AND m."hideId" IS NULL AND l."ownerPartyId" IS NULL LIMIT 1`, [w.siteId])
      const [place] = await admin(`SELECT id FROM "Location" WHERE "siteId" = $1 AND "partyId" IS NULL LIMIT 1`, [w.siteId])
      const [lot, move, group] = [newId(), newId(), newId()]
      await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "ownerPartyId") VALUES ($1, $2, $3, $4, $5, 'MADE-UP-LOT-OF-A', $6)`, [lot, tenant, w.companyId, w.siteId, stock!.itemId, ids.a])
      await plant(
        `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "lotId", "fromLocationId", quantity, uom, "baseQuantity", note, "reasonCode", "postingDate", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'SCRAP', $5, $6, $7, 1, $8::"Uom", 1, 'DAMAGED: made-up words about A', 'DAMAGED', current_date, $9, now())`,
        [move, tenant, w.companyId, w.siteId, stock!.itemId, lot, place!.id, stock!.uom, `inventory.writeOff:${group}:1`],
      )
      await onlyA(`/inventory/write-offs/${move}`, `/inventory/write-offs/${newId()}`, 'made-up words about A')
      // Its photos open to the same people, on its page and by their own address.
      const photo = await plantPhoto(move)
      for (const session of ['office.all', 'office.p1']) expect((await asked(session, `/inventory/write-offs/${move}`)).body.writeOff.photos.map((row: Json) => row.id), session).toEqual([photo])
      await onlyA(`/files/${photo}`, `/files/${newId()}`, 'made-up-write-off.jpg')
      // A second lot of our own in the same write-off, and the first one taken back: it stays that one customer's.
      await plant(
        `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "lotId", "fromLocationId", quantity, uom, "baseQuantity", note, "reasonCode", "postingDate", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'SCRAP', $5, $6, $7, 1, $8::"Uom", 1, 'DAMAGED: made-up words about A', 'DAMAGED', current_date, $9, now())`,
        [newId(), tenant, w.companyId, w.siteId, stock!.itemId, stock!.lot, place!.id, stock!.uom, `inventory.writeOff:${group}:2`],
      )
      await plant(
        `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "lotId", "toLocationId", quantity, uom, "baseQuantity", note, "reasonCode", "postingDate", "reversalOfId", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'SCRAP', $5, $6, $7, 1, $8::"Uom", 1, 'DAMAGED: made-up words about A', 'DAMAGED', current_date, $9, $10, now())`,
        [newId(), tenant, w.companyId, w.siteId, stock!.itemId, lot, place!.id, stock!.uom, move, `made-up-reversal:${group}`],
      )
      await onlyA(`/inventory/write-offs/${move}`, `/inventory/write-offs/${newId()}`, 'made-up words about A')
      await onlyA(`/files/${photo}`, `/files/${newId()}`, 'made-up-write-off.jpg')
    })

    it('a write-off of a customer’s own product: neither it nor its photos are found by who does not reach that customer; one of our own stock is everybody’s', async () => {
      const [place] = await admin(`SELECT id FROM "Location" WHERE "siteId" = $1 AND "partyId" IS NULL LIMIT 1`, [w.siteId])
      const item = async (brand: string | null) =>
        (await admin(`SELECT i.id, i."baseUom"::text AS uom FROM "Item" i LEFT JOIN "Variant" v ON v.id = i."variantId" LEFT JOIN "Style" s ON s.id = v."styleId" WHERE i."tenantId" = $1 AND s."brandPartyId" IS NOT DISTINCT FROM $2::uuid LIMIT 1`, [tenant, brand]))[0]
      const written = async (items: readonly (Json | undefined)[], words: string) => {
        const [group, moves] = [newId(), items.map(() => newId())]
        for (const [index, id] of moves.entries()) {
          await plant(
            `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "fromLocationId", quantity, uom, "baseQuantity", note, "reasonCode", "postingDate", "idempotencyKey", "occurredAt") VALUES ($1, $2, $3, $4, 'SCRAP', $5, $6, 1, $7::"Uom", 1, $8, 'DAMAGED', current_date, $9, now())`,
            [id, tenant, w.companyId, w.siteId, items[index]!.id, place!.id, items[index]!.uom, `DAMAGED: ${words}`, `inventory.writeOff:${group}:${index + 1}`],
          )
        }
        return { id: moves[0]!, photo: await plantPhoto(moves[0]!) }
      }
      const [ofA, ofNobody] = [await item(ids.a), await item(null)]
      expect([ofA, ofNobody].every(Boolean), 'the seeds hold a product of A in stock terms, and a material').toBe(true)
      // The first line is ours, the second one A's: all its goods count.
      const mixed = await written([ofNobody, ofA], 'made-up words about a jacket of A')
      await onlyA(`/inventory/write-offs/${mixed.id}`, `/inventory/write-offs/${newId()}`, 'made-up words about a jacket of A')
      await onlyA(`/files/${mixed.photo}`, `/files/${newId()}`, 'made-up-write-off.jpg')
      const house = await written([ofNobody], 'made-up words about a glue')
      for (const session of ['office.all', 'office.p1', 'office.p2']) {
        expect((await asked(session, `/inventory/write-offs/${house.id}`)).body.writeOff.photos.map((row: Json) => row.id), session).toEqual([house.photo])
        expect((await asked(session, `/files/${house.photo}`)).status, session).toBe(200)
      }
    })
  })

  // fix-pr-8: the write sweep runs last — it calls EVERY office write, so the named checks above read the world before it.
  it('PW-10: every office write, called by brand B with brand A ids, is refused as unknown and writes no row about A', async () => {
    const findings: Finding[] = []
    for (const route of sweeper.swept('write')) findings.push(...(await sweeper.sweep(route)))
    sweeper.report('writes', { findings, failures: sweeper.failures, called: sweeper.called.filter((call) => !call.route.startsWith('GET ')), unresolved: sweeper.unresolved() })
    expect(findings).toEqual([])
  }, 1_800_000)
})
