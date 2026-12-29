import { randomBytes } from 'node:crypto'
import { labelsAfter } from '../serials/label-log'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { USUAL_LABEL_STOCK } from '@nexus/factory-domain/labels/zpl'
import { hashPin } from '@nexus/factory-domain/auth/floor/pin'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedQuality } from '../../../../../../packages/factory-db/seed/quality'
import { seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { fakePrintRelay } from '../../../adapters/print-relay/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../shipping/documents/testing/compliance'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { pdfFlatText, pdfPageCount } from '../../../platform/documents/testing/pdf-text'
import { printRelays, usePrintRelays } from '../../../platform/print/service'
import { RELEASE_WAIT_RULES } from '../../quality/final/notices'
import { packagingOpenOf } from '../../quality/final/packaging-open'
import { companyOfOne, keptStyle, saidToProtect } from '../../../platform/approvals/testing/alone'

/**
 * The final check of one basket in one press, and its quick undo, on a throwaway PostgreSQL with the app's real routes: row-level
 * security, the column grants and the database's own guards are real. Jackets of the seeded style (its certificate covers every size)
 * are cut, put in baskets of one and sewn by the seeded operator; a floor inspector signs with badge and PIN on an enrolled tablet, the
 * office inspectors with a fresh code. Route: 10 cut, 20 sew, 30 final inspection, 40 pack. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs production/baskets/check-once`.
 */

let h: Harness
let app: FastifyInstance

const ns = 'check-once'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  brand: idOf('party:P1'),
  style: idOf('production:style:JKT-02'),
  blk: idOf('production:colourway:JKT-02:BLK'),
  leather: idOf('product:item:leather'),
  leatherBLK: idOf('product:item-colour:leather:BLK'),
  protector: idOf('product:item:protector'),
  bin: idOf('inventory:location:A1-STORE-01'),
  sew1Station: idOf('site:A1:station:SEW-01'),
  qcStation: idOf('site:A1:station:QC-01'),
  packStation: idOf('site:A1:station:PACK-01'),
  cutter: idOf('device:A1:cutting'),
  operatorA1: idOf('worker:A1:operator'),
  sew1: newId(),
  qc: newId(),
  pack: newId(),
  printer: newId(),
}
const TENANT: TestTenant = { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }
const PIN = '482913'

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const FLOOR: Permission[] = ['floor.work', 'production.cut', 'production.bundles', 'production.scan', 'production.serials', 'inventory.issue', 'print.view', 'print.labels']
const floor = (deviceId: string): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId: A.operatorA1, siteId: A.siteA1, deviceId, grants: [{ permissions: FLOOR, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  planner: office([grant(['workorders.view', 'workorders.manage', 'workorders.release'])]),
  tracker: office([grant(['workorders.view', 'production.bundles.view'])]),
  // Who prints and starts an order, and releases a product as it is.
  starter: office([grant(['orders.view', 'orders.manage', 'workorders.view', 'workorders.manage', 'workorders.release', 'production.print.start', 'product.styles.view', 'product.bom.view', 'product.bom.release', 'product.release.override'])]),
  cutter: floor(A.cutter),
  sew1: floor(A.sew1),
  /** The same person, who may take a basket here by hand. */
  taker: { ...floor(A.sew1), grants: [{ permissions: [...FLOOR, 'production.baskets.move'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] } as SessionContext,
  pack: floor(A.pack),
  docs: office([grant(TRAVEL_DOCUMENT_PERMISSIONS)]),
  // Who keeps the papers, with their own Today; the same for another customer only.
  keeper: { ...office([grant([...TRAVEL_DOCUMENT_PERMISSIONS, 'home.view'])]), companyId: A.companyA } as SessionContext,
  // Who reads orders and certificates.
  certified: office([grant(['orders.view', 'compliance.certificates.view'])]),
  // Who answers what a changed product asks of its certificate.
  certifier: { ...office([grant(['compliance.certificates.view', 'compliance.certificates.manage', 'product.styles.view', 'home.view'])]), companyId: A.companyA } as SessionContext,
  otherKeeper: { ...office([grant([...TRAVEL_DOCUMENT_PERMISSIONS, 'home.view'], [newId()])]), companyId: A.companyA } as SessionContext,
  rules: office([grant(['quality.inspections.view', 'quality.settings.manage'])]),
  reverser: office([grant(['quality.inspections.view', 'quality.garments.reverse'])]),
  labels: office([grant(['compliance.certificates.view', 'compliance.labels.manage', 'product.styles.view'])]),
  // Who sets the factory up on its first day.
  setUp: office([grant(['product.styles.view', 'product.styles.manage', 'print.view', 'print.manage'])]),
  labeller: office([grant(['production.serials', 'print.view', 'print.labels'])]),
  // Two people of the office who correct counts: one asks, the other decides.
  counter1: office([grant(['production.scan.correct'])]),
  counter2: office([grant(['production.scan.correct'])]),
  // The team leader at the sewing line, who may change a basket's steps.
  leader: { ...floor(A.sew1), grants: [{ permissions: [...FLOOR, 'floor.lead', 'production.baskets.move', 'production.baskets.route', 'production.extraops.add', 'production.rework'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] } as SessionContext,
  // Who mends at the repair station.
  mender: { ...floor(A.sew1), grants: [{ permissions: [...FLOOR, 'production.repair'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] } as SessionContext,
  // One who sees the checks and may not sign them; the checks of another customer only.
  viewer: { ...office([grant(['quality.inspections.view', 'production.bundles.view'])]), companyId: A.companyA } as SessionContext,
  otherParty: { ...office([grant(['quality.inspections.view', 'production.bundles.view', 'quality.garments.release', 'quality.inspections.record'], [newId()])]), companyId: A.companyA } as SessionContext,
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `t-${run}-${++keys}`
const press = () => `press-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload, method === 'GET' ? undefined : freshKey())
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The office's Quality check page, inside company A as the web asks it. */
const inCompany = { 'x-factory-company': A.companyA }
const checkLists = async (browser: Browser): Promise<Json> => {
  const answer = await browser.get('/production/baskets/checks', { headers: inCompany })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body
}
const pathsOf = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
/** The open checks a refused release names (each comes with its fix). */
const checksOf = (error: Json): string[] => pathsOf(error).flatMap((path) => (path.startsWith('checks/') && !path.endsWith('/fix') ? [path.slice('checks/'.length)] : []))

/** A Browser call on the harness's app (the real sign-in): status checked, body returned. */
async function as(browser: Browser, method: Method, url: string, body?: unknown, status = 200, key?: string): Promise<Json> {
  const answer = await browser.send(method as 'POST', url, body, key ? { headers: { 'idempotency-key': key } } : {})
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}

// ---- the people ----------------------------------------------------------------------------------------------------------------

interface Person {
  readonly id: string
  readonly browser: Browser
  readonly secret: string
}
const signedIn = async (email: string, role: string): Promise<Person> => {
  const user = await addUser(h, TENANT, { email, role })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(TENANT.slug, user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in ${email}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return { id: user.id, browser, secret: await enrolTotp(h, browser) }
}

let inspector1: Person
let inspector2: Person
let maker: Person
let supervisor: Person
/** The tablet with a floor inspector signed in, and the inspector's worker id. */
let bench: Browser
let benchWorker: string
/** A fresh code of an office person. It moves the clock on: the tablet is touched too, so its session never ends for being idle. */
const stepped = async (person: Person) => {
  await stepUp(h, person.browser, person.secret)
  if (benchWorker) await bench.get('/production/baskets/home')
}

const roleIdOf = async (key: string) => (await admin<{ id: string }>('SELECT id::text FROM "Role" WHERE "tenantId" = $1::uuid AND key = $2', [A.tenant, key]))[0]!.id

/** An enrolled tablet at A1's inspection bench (the office makes the code, the tablet trades it). */
async function tablet(): Promise<Browser> {
  const made = await supervisor.browser.post('/auth/floor/devices', { siteId: A.siteA1, stationId: A.qcStation, name: `Bench tablet ${newId().slice(-4)}` })
  if (made.status !== 200) throw new Error(`enrol: ${made.status} ${JSON.stringify(made.body)}`)
  const browser = new Browser(h.app)
  await browser.get('/auth/csrf')
  const enrolled = await browser.post('/floor/device/enrol', { code: made.body.enrolment.code, appVersion: '1.0.0' })
  if (enrolled.status !== 200) throw new Error(`exchange: ${enrolled.status} ${JSON.stringify(enrolled.body)}`)
  return browser
}

/** A badge (through the office's route) and a PIN (written straight in, peppered) for a worker; its floor roles. */
async function credentials(workerId: string, roles: string[]): Promise<string> {
  await stepped(supervisor)
  const placed = await supervisor.browser.send('PUT' as 'POST', `/auth/floor/workers/${workerId}/roles`, { roleIds: await Promise.all(roles.map(roleIdOf)) })
  if (placed.status !== 200) throw new Error(`roles: ${placed.status} ${JSON.stringify(placed.body)}`)
  const badge = await supervisor.browser.post(`/auth/floor/workers/${workerId}/badges`)
  if (badge.status !== 200) throw new Error(`badge: ${badge.status} ${JSON.stringify(badge.body)}`)
  await admin('UPDATE "Worker" SET "pinHash" = $2, "pinMustChange" = false WHERE id = $1::uuid', [workerId, await hashPin(PIN, h.auth.pins, { logN: 12, r: 8, p: 1 })])
  return badge.body.code as string
}
/** So many minutes later, with the bench in use: a session that nobody touches ends before. */
const later = async (minutes: number) => {
  for (let left = minutes; left > 0; left -= 5) {
    h.clock.advance(Math.min(5, left) * 60_000)
    expect((await bench.get('/floor/me')).status).toBe(200)
  }
}
const pin = async (browser: Browser) => expect((await browser.post('/floor/step-up', { pin: PIN })).status).toBe(200)

// ---- made-up stock, work orders and baskets --------------------------------------------------------------------------------------

const hides: Record<string, string> = {}
const lots: Record<string, string> = {}

async function addLot(name: string, hideKeys: string[]) {
  const lotId = newId()
  lots[name] = lotId
  await admin(
    `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "dyeBatch", "qualityStatus", "qualityDecidedAt", "requiresCrViTest", "crViLimitMgKg", "crViStatus", "crViMgKg", "crViEvidence", "crViTestedAt", "receivedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, '7731', 'RELEASED', now(), true, '3.000', 'PASS', '1.100', 'LOT_REPORT', '2026-10-01', '2026-10-05T08:00:00Z')`,
    [lotId, A.tenant, A.companyA, A.siteA1, A.leather, A.leatherBLK, `T-${run}-${name}`],
  )
  for (const key of hideKeys) {
    const hideId = newId()
    hides[key] = `T-${run}-${key}`
    await admin(`INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea", grade, "thicknessMm") VALUES ($1, $2, $3, $4, $5, $6, '1000.0000', 'FT2', '1000.0000', 'A', '1.10')`, [
      hideId,
      A.tenant,
      A.siteA1,
      lotId,
      A.leather,
      hides[key],
    ])
    await admin(
      `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", "idempotencyKey", "occurredAt")
       VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, $7, $8, $9, '1000.0000', 'FT2', '1000.0000', $10, now())`,
      [newId(), A.tenant, A.companyA, A.siteA1, A.leather, A.leatherBLK, lotId, hideId, A.bin, `check-once-${run}-${key}`],
    )
  }
}

/** A CONFIRMED sales order line of company A for black SEED-JKT-02 (customer P1). */
async function salesOrderLine(pieces: number, number = 'SO'): Promise<string> {
  const orderId = newId()
  const lineId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) =>
    client.$transaction(async (tx) => {
      await tx.salesOrder.create({
        data: { id: orderId, companyId: A.companyA, partyId: A.brand, number: `T-${run}-${number}`, status: 'CONFIRMED', orderDate: new Date('2026-10-20T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer' }, shipTo: { name: 'Made-up workshop' }, promiseDate: new Date('2026-12-10T00:00:00.000Z'), depositRequired: false },
        select: { id: true },
      })
      await tx.salesOrderLine.create({
        data: { id: lineId, companyId: A.companyA, orderId, partyId: A.brand, seq: 10, kind: 'SIZE_GRID', styleId: A.style, colourwayId: A.blk, quantity: pieces, unitPrice: '100.000000', netAmount: pieces * 10_000, vatRatePct: '22.00', vatAmount: pieces * 2_200, siteId: A.siteA1 },
        select: { id: true },
      })
      for (const [size, quantity] of [
        ['50', pieces - 10],
        ['52', 10],
      ] as const) {
        await tx.salesOrderLineSize.create({ data: { id: newId(), lineId, partyId: A.brand, size, quantity }, select: { id: true } })
      }
    }),
  )
  return lineId
}
type Orders = 'alone' | 'whole' | 'refilled' | 'twice' | 'stored' | 'theirs' | 'counted' | 'sampled' | 'numbered' | 'tagged' | 'mistake' | 'suit' | 'doors' | 'worded' | 'ahead' | 'parted' | 'start' | 'sheets' | 'stuck' | 'papers' | 'floor' | 'office' | 'faults' | 'printed' | 'way' | 'back' | 'again' | 'old' | 'serial' | 'mended' | 'corrected' | 'ten' | 'hand' | 'bare' | 'plan' | 'measured' | 'recorded' | 'sizeless' | 'refused' | 'held' | 'lots' | 'round' | 'once' | 'quick' | 'apart' | 'off' | 'taken' | 'looked' | 'reworked' | 'sizes' | 'mixed'
const WO = {} as Record<Orders, Json>
const BASKETS = {} as Record<Orders, Json[]>
const cellOf = (name: Orders): string => WO[name].cells[0].id
const opOf = (name: Orders, seq: number): string => (WO[name].spec.operations as Json[]).find((op) => op.seq === seq)!.id

const report = async (session: string, name: Orders, basket: Json, seq: number, status = 201, more: Json = {}) => {
  const scan = await call(session, 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf(name, seq), good: basket.quantity, ...more })
  expect(scan.statusCode, scan.body).toBe(status)
  return scan.json() as Json
}

/**
 * A released work order of `pieces` jackets of size 50, cut and put in baskets (of one, or `bundleSize`), each sewn: they wait at the final
 * inspection. The last `untouched` baskets are only made: nobody reported a step of them. `size52`: so many of size 52 beside them.
 */
async function sewnOrder(name: Orders, line: string, pieces: number, hideKey: string, { bundleSize = 1, untouched = 0, protectors, size52 = 0 }: { bundleSize?: number; untouched?: number; protectors?: string; size52?: number } = {}) {
  const { workOrder } = await ok('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line, sizes: [{ size: '50', quantity: pieces }, ...(size52 > 0 ? [{ size: '52', quantity: size52 }] : [])] }] }, 201)
  WO[name] = (await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/release`, { materialOverride: { reason: 'The rest of the leather arrives next week' } })).workOrder
  const cut = await call('cutter', 'POST', `/production/cutting/work-orders/${WO[name].id}/cuts`, { clientEventId: press(), code: hides[hideKey], lines: WO[name].cells.map((cell: Json) => ({ workOrderSizeId: cell.id, sets: cell.quantity })) }, freshKey())
  expect(cut.statusCode, cut.body).toBe(201)
  const made = await call('cutter', 'POST', `/production/bundles/work-orders/${WO[name].id}/bundles`, { bundleSize, printerId: null }, freshKey())
  expect(made.statusCode, made.body).toBe(201)
  BASKETS[name] = made.json().bundles
  for (const basket of BASKETS[name].slice(0, BASKETS[name].length - untouched)) {
    await report('cutter', name, basket, 10)
    // A style traced garment by garment asks the lot of its protectors at the sewing.
    await report('sew1', name, basket, 20, 201, protectors ? { components: [{ code: protectors, garments: basket.quantity }] } : {})
  }
}

// ---- the check -------------------------------------------------------------------------------------------------------------------

const POINTS = ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED']
/** The points that stand on the garment label. */
const LABEL_CODES = ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE']
const PACKING = ['HANGTAGS', 'USER_INFORMATION', 'PACKAGING']
const basketRead = (browser: Browser, basket: Json) => as(browser, 'GET', `/production/baskets/${basket.id}`)
const passUrl = (basket: Json) => `/production/baskets/${basket.id}/pass-and-release`

/** The labels still to print of an order, a work order, a shipment, a basket or the company, as the office reads them. */
const owedOf = async (on: Json): Promise<Json> => as(inspector1.browser, 'GET', `/production/serials/owed?${new URLSearchParams(on as Record<string, string>).toString()}`)

/** The baskets that the first prints of an order's first size are for. */
const printedFor = async (name: Orders): Promise<string[]> => (await admin<{ b: string }>(`SELECT "bundleId"::text AS b FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = $1 AND kind = 'PRINT'`, [cellOf(name)])).map((entry) => entry.b).sort()

/** What the newest check of a basket says of its label, each answer once: good, or not on the garment. */
const labelPointsOf = async (basket: Json): Promise<unknown[]> => {
  const [check] = await admin<{ checklist: Json[] }>('SELECT checklist FROM "Inspection" WHERE "bundleId" = $1 ORDER BY "createdAt" DESC LIMIT 1', [basket.id])
  return [...new Set(check!.checklist.filter((answer) => LABEL_CODES.includes(answer.code)).map((answer) => answer.ok))]
}

/** As the upgrade leaves the sizes it finds: labels are counted from this moment on. */
const countedFromNow = async (name: Orders) => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrderSize" SET "labelsCountedFrom" = '${new Date().toISOString()}' WHERE "workOrderId" = '${WO[name].id}'; COMMIT;`)
  await new Promise((resolve) => setTimeout(resolve, 5))
}

/** The bench inspector looks at every tile and ticks it, with the points that stood on the screen (`without`: a point not good is left out). */
async function tickAll(basket: Json, without: string[] = []) {
  const { quality } = await basketRead(bench, basket)
  for (const step of quality.steps as Json[]) {
    if (step.done) continue
    const points = (step.points as Json[]).map((point) => point.code).filter((code) => !without.includes(code))
    if (step.points.length > 0 && points.length === 0) continue
    await tick(basket, quality.operationId, step.code, { points })
  }
}
const tick = (basket: Json, workOrderOperationId: string, stepCode: string, more: Json = {}, status = 201) =>
  as(bench, 'POST', '/production/checklists/tick', { clientEventId: press(), bundleId: basket.id, workOrderOperationId, stepCode, ...more }, status)
/** Packing ticks its three points at the packing table (a tick's own id is its key: none is sent beside it). */
async function packTicks(name: Orders, basket: Json) {
  for (const code of PACKING) {
    const ticked = await call('pack', 'POST', '/production/checklists/tick', { clientEventId: press(), bundleId: basket.id, workOrderOperationId: opOf(name, 40), stepCode: code, points: [code] })
    expect(ticked.statusCode, ticked.body).toBe(201)
  }
}
const pressBench = async (basket: Json, body: Json = {}, status = 201) => {
  await pin(bench)
  return as(bench, 'POST', passUrl(basket), { clientEventId: press(), ...body }, status)
}
const pressOffice = async (person: Person, basket: Json, body: Json = {}, status = 201) => {
  await stepped(person)
  return as(person.browser, 'POST', passUrl(basket), { clientEventId: press(), points: POINTS, ...body }, status)
}
/** The team leader (in the office) moves a basket by hand. */
const leaderMoves = (name: Orders, basket: Json, seq: number, kind: 'BACK' | 'FORWARD' | 'TAKEN_HERE') =>
  as(supervisor.browser, 'POST', '/production/baskets/move', { bundleIds: [basket.id], toOperationId: opOf(name, seq), kind, ...(kind === 'BACK' ? { reason: 'REDO', note: 'Zips' } : {}), clientEventId: press() }, 201, freshKey())
/** What Packing answers to its Done of a basket: the first path of the refusal, or 'taken'. */
const packed = async (name: Orders, basket: Json): Promise<string> => (await call('pack', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf(name, 40), good: 1 })).json().error?.issues?.[0]?.path ?? 'taken'
/** A mended basket that stands at Quality is carried on to Packing by a hand, both ways: the page says that nobody checked it, and Packing does not take it. Then it is back. */
const carriedOn = async (name: Orders, basket: Json) => {
  for (const hand of ['FORWARD', 'TAKEN_HERE'] as const) {
    await leaderMoves(name, basket, 40, hand)
    expect([hand, (await basketRead(bench, basket)).inspection, await packed(name, basket)]).toEqual([hand, 'NOT_CHECKED', 'refusal/NOT_CHECKED'])
    await leaderMoves(name, basket, 30, 'BACK')
  }
}
const inspectionsOf = (basket: Json) => admin<Json>('SELECT id::text, status::text, checklist, "lotSize", "overrideReason", "inspectorWorkerId"::text AS worker, "inspectorUserId"::text AS "user" FROM "Inspection" WHERE "bundleId" = $1 ORDER BY "createdAt"', [basket.id])
const releasesOf = (basket: Json) => admin<Json>('SELECT id::text, quantity, "releasedByWorkerId"::text AS worker, "releasedById"::text AS "user", "secondPersonReasons"::text[] AS reasons FROM "QualityRelease" WHERE "bundleId" = $1 ORDER BY "releasedAt"', [basket.id])
const reversalsOf = (basket: Json) => admin<Json>('SELECT v.* FROM "QualityReleaseReversal" v JOIN "QualityRelease" r ON r.id = v."releaseId" WHERE r."bundleId" = $1', [basket.id])
const registerOf = async () => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "PpeRegisterEntry"'))[0]!.n
const reportsOf = async (basket: Json, name: Orders) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [basket.id, opOf(name, 30)]))[0]!.n
const labelsOf = async (name: Orders) => (await admin<{ n: number }>(`SELECT coalesce(sum(quantity), 0)::int AS n FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = $1 AND kind = 'PRINT'`, [cellOf(name)]))[0]!.n

beforeAll(async () => {
  h = await startHarness('check_once')
  await seedCore({ db: h.database, namespace: ns })
  await seedPrivacy({ db: h.database, namespace: ns })
  await seedProduction({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await seedFiles({ db: h.database, namespace: ns })
  await seedQuality({ db: h.database, namespace: ns })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  await addLot('BIG', ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10', 'H11', 'H12', 'H13', 'H14'])
  for (const [deviceId, stationId, name] of [
    [A.sew1, A.sew1Station, 'Sewing tablet 1'],
    [A.pack, A.packStation, 'Packing tablet'],
  ] as const) {
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, $6, 'TABLET', 'ACTIVE', now())`, [deviceId, A.tenant, A.companyA, A.siteA1, stationId, name])
  }
  await admin(
    `INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'LBL-CO', 'Made-up garment label printer', 'LABEL_ZPL', 'FAKE', 'test-check-printer:9100', 203, 100, 100)`,
    [A.printer, A.tenant, A.companyA, A.siteA1],
  )
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  const line = await salesOrderLine(60)
  await sewnOrder('papers', line, 1, 'H01')
  await sewnOrder('floor', line, 5, 'H02')
  await sewnOrder('office', line, 4, 'H03')
  await sewnOrder('faults', line, 2, 'H04')
  await sewnOrder('printed', line, 2, 'H05')
  await sewnOrder('way', line, 2, 'H06')
  await sewnOrder('back', line, 5, 'H08')
  await sewnOrder('again', line, 5, 'H09')
  await sewnOrder('old', line, 2, 'H10')
  await sewnOrder('mended', line, 1, 'H11')
  await sewnOrder('corrected', line, 1, 'H12')
  await sewnOrder('ten', line, 10, 'H13', { bundleSize: 10 })
  await sewnOrder('hand', line, 3, 'H14', { untouched: 1 })
  inspector1 = await signedIn('check.one@example.com', 'quality_inspector')
  inspector2 = await signedIn('check.two@example.com', 'quality_inspector')
  maker = await signedIn('check.maker@example.com', 'quality_inspector')
  supervisor = await signedIn('check.supervisor@example.com', 'floor_supervisor')
  // The maker's office user is the seeded operator who cut and sewed every garment.
  await admin('UPDATE "Worker" SET "userId" = $2 WHERE id = $1', [A.operatorA1, maker.id])
  bench = await tablet()
  await stepped(supervisor)
  const created = await supervisor.browser.post('/auth/floor/workers', { siteId: A.siteA1, displayName: 'Made-up Bench Inspector', locale: 'en', roleIds: [await roleIdOf('floor_inspector')] })
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  // The site names its workers on the records: the inspector read the notice that says so, as the seeded operator did.
  await admin(
    `INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime", "createdById")
     SELECT $1, "tenantId", "siteId", $2, "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", now(), now(), $2 FROM "WorkerNoticeAck" WHERE "workerId" = $3 LIMIT 1`,
    [newId(), created.body.id, A.operatorA1],
  )
  const signIn = { badgeCode: await credentials(created.body.id, ['floor_inspector']), pin: PIN }
  expect((await bench.post('/floor/sign-in', signIn)).status).toBe(200)
  benchWorker = created.body.id
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

// ---- a paper is missing ------------------------------------------------------------------------------------------------------------

describe('a paper is missing: the check is signed and kept, nothing is released', () => {
  it('passes the basket, names what is missing and who adds it; the paper added, the next press only releases', async () => {
    const basket = BASKETS.papers[0]!
    // Said before anybody signs: what will be missing, who adds it, and that this reader is not one of them.
    const before = (await basketRead(bench, basket)).check.rights
    expect(before.waits.map((wait: Json) => [wait.code, wait.paper, wait.mine, wait.toldAt])).toEqual([['DOCUMENTS', true, false, null]])
    expect(before.waits[0]).toMatchObject({ styleId: A.style, papers: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] })
    expect(before.waits[0].people.length).toBeGreaterThan(0)
    // A plain Done from a tablet's queue before anybody looked: it is kept, and may be sent again.
    const queued = { action: 'REPORT', clientScanId: press(), code: basket.code, workOrderOperationId: opOf('papers', 30), good: 1 }
    const sendQueued = async () => ((await as(bench, 'POST', '/production/scans/batch', { items: [queued] })) as Json).items[0] as Json
    expect(await sendQueued()).toMatchObject({ status: 'refused', refusal: { code: 'CHECK_POINTS', final: false } })
    await tickAll(basket)
    const answer = await pressBench(basket)
    // The signed check wrote that very Done: sent again, the kept one leaves by itself, and no red line stays for work that is done.
    expect(await sendQueued()).toMatchObject({ status: 'duplicate', inspectionId: answer.inspection.id })
    expect(await admin(`SELECT count(*)::int AS n FROM "FloorScanRefusal" WHERE "clientScanId" = $1 AND "discardedAt" IS NULL`, [queued.clientScanId])).toEqual([{ n: 0 }])
    expect(answer).toMatchObject({ released: false, resumed: false, release: null, labels: { printed: 0 }, replayed: false })
    expect(answer.waits.map((wait: Json) => [wait.code, wait.paper])).toEqual([['DOCUMENTS', true]])
    expect(answer.waits[0].message).toMatch(/Declaration of Conformity/)
    expect(await reportsOf(basket, 'papers')).toBe(1)
    expect(await inspectionsOf(basket)).toEqual([expect.objectContaining({ status: 'PASSED', worker: benchWorker, user: null, lotSize: 1 })])
    expect(await releasesOf(basket)).toEqual([])
    expect(await labelsOf('papers')).toBe(0)
    // The printer is there, but nothing prints before the paper is in: nobody could look at the label, whatever was ticked.
    expect(before.labelToCome).toBe(true)
    expect(await labelPointsOf(basket)).toEqual([null])
    // Told once, to the people of the office who can clear it.
    expect((await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'quality.release_waits' AND subject = $1`, [answer.inspection.id])).length).toBe(1)
    // It stands at Packing, and says what it waits for.
    const waiting = await basketRead(bench, basket)
    expect(waiting.check.standing).toMatchObject({ mine: true, release: null, waits: [expect.objectContaining({ code: 'DOCUMENTS' })], mayRelease: false })
    // Still missing: the press releases nothing and writes nothing.
    const still = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([still.status, checksOf(still.body.error)]).toEqual([409, ['DOCUMENTS']])

    const revisionId = (await admin<{ r: string }>('SELECT "styleRevisionId"::text AS r FROM "WorkOrder" WHERE id = $1', [WO.papers.id]))[0]!.r
    // The window that adds them asks exactly what this release waits for: both papers, in both languages of the label, for the order's revision.
    const asks = `/compliance/papers-to-add?styleId=${A.style}&workOrderId=${WO.papers.id}`
    const both = [
      { kind: 'DECLARATION_OF_CONFORMITY', needed: ['it', 'en'], choices: [] },
      { kind: 'USER_INFORMATION', needed: ['it', 'en'], choices: [] },
    ]
    expect(await ok('keeper', 'GET', asks)).toMatchObject({ style: { id: A.style }, revision: { id: revisionId }, papers: both, mayAdd: true })
    // From the bell or Today, without the order: the one whose pieces wait.
    expect((await ok('keeper', 'GET', `/compliance/papers-to-add?styleId=${A.style}`)).papers).toEqual(both)
    expect((await call('viewer', 'GET', asks)).statusCode).toBe(403)
    // Today of who adds them says it, with the basket that lies still; of nobody else.
    const today = async (session: string) => ((await ok(session, 'GET', '/home/today?kind=PAPER_MISSING')).items as Json[]).map((item) => [item.record.id, item.words.sentence.key, item.words.blocks.params.baskets])
    expect(await today('keeper')).toEqual([[A.style, 'PAPER_MISSING.BOTH', basket.code]])
    expect(await today('otherKeeper')).toEqual([])
    // The bell names the papers and opens Quality check at the basket; who does not work there gets the window itself.
    const [told] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'quality.release_waits' AND subject = $1`, [answer.inspection.id])
    const system = callerFor(h.database, systemContext(A.tenant, newId()))
    const drafts = async (permissions: Permission[]) =>
      system.withClient((client) =>
        client.$transaction((tx) => RELEASE_WAIT_RULES[0]!.drafts({ ...ruleContext(tx, A.tenant, new Date()), people: async () => [A.brand], reader: async () => ({ actor: { audience: 'office', tenantId: A.tenant, userId: A.brand, grants: [grant(permissions)] } }) } as never, told!.payload)),
      )
    expect(await drafts(['home.view', 'compliance.declarations.manage', 'quality.inspections.view'])).toEqual([expect.objectContaining({ messageKey: 'notifications.quality.releaseBothPapers', anchor: `basket-check:${basket.id}`, record: expect.objectContaining({ label: basket.code }) })])
    expect(await drafts(['home.view', 'compliance.declarations.manage'])).toEqual([expect.objectContaining({ anchor: `add-paper:${A.style}` })])
    expect(await drafts(['home.view'])).toEqual([])

    // An older check of the same product that waits for something else (a second person, an undone press) does not hide it.
    const elsewhere = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "Inspection" SELECT (jsonb_populate_record(NULL::"Inspection", to_jsonb(i) || jsonb_build_object('id', '${elsewhere}', 'number', 'MADE-UP-OLD', 'workOrderId', '${WO.floor.id}', 'bundleId', '${BASKETS.floor[0]!.id}', 'decidedAt', now() - interval '9 days'))).* FROM "Inspection" i WHERE i.id = '${answer.inspection.id}';
      END $$`)
    expect((await ok('keeper', 'GET', `/compliance/papers-to-add?styleId=${A.style}`)).papers).toEqual(both)
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "Inspection" WHERE id = '${elsewhere}'; END $$`)
    // The bell rings until the last paper is in, then it is over; the release ends every one of this check.
    const bell = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "Notification" (id, "tenantId", "userId", category, "eventId", "eventType", "recordType", "recordId", "recordLabel", "messageKey", params, "updatedAt")
      VALUES ('${bell}', '${A.tenant}', '${A.brand}', 'ASSIGNMENT', gen_random_uuid(), 'quality.release_waits', 'Inspection', '${answer.inspection.id}', '${basket.code}', 'notifications.quality.releaseBothPapers', '{}', now());
      END $$`)
    const over = (payload: Json) => system.withClient((client) => client.$transaction((tx) => RELEASE_WAIT_RULES[1]!.settles!(ruleContext(tx, A.tenant, new Date()), payload)))
    await fileTravelDocuments(app, 'docs', A.style, revisionId, 'it')
    expect(await over({ styleId: A.style })).toEqual([])
    await fileTravelDocuments(app, 'docs', A.style, revisionId, 'en')
    expect(await over({ styleId: A.style })).toEqual([bell])
    expect(await over({ inspectionId: answer.inspection.id })).toEqual([bell])
    expect((await ok('keeper', 'GET', asks)).papers).toEqual([])
    expect(await today('keeper')).toEqual([])
    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: [], mayRelease: true })
    const released = await pressBench(basket)
    expect(released).toMatchObject({ released: true, resumed: true, waits: [], inspection: { id: answer.inspection.id }, labels: { printed: 1 } })
    expect(await inspectionsOf(basket)).toHaveLength(1)
    expect(await reportsOf(basket, 'papers')).toBe(1)
    expect(await releasesOf(basket)).toEqual([expect.objectContaining({ worker: benchWorker, quantity: 1, reasons: [] })])
    // The label came with the release: it is to be looked at now.
    expect((await owedOf({ workOrderId: WO.papers.id })).lines).toEqual([expect.objectContaining({ owed: 0, toLook: 1 })])
  })
})

// ---- the bench ---------------------------------------------------------------------------------------------------------------------

describe('at the bench: tick, tick, passed and released', () => {
  it('a tile is ticked with the points that stood on the screen; a tick comes off again; an open point holds the press', async () => {
    const basket = BASKETS.floor[0]!
    const { quality, check } = await basketRead(bench, basket)
    expect(check).toMatchObject({ way: { way: 'TILES' }, rights: { mayPass: true, statementNeeded: false, secondName: false, waits: [] }, standing: null })
    const tiles = (quality.steps as Json[]).filter((step) => step.points.length > 0)
    expect(tiles.flatMap((step) => step.points.map((point: Json) => point.code)).sort()).toEqual([...POINTS].sort())
    // Without its points a tick says nothing about them: refused, and what is not there is not taken off.
    const bare = await bench.send('POST', '/production/checklists/tick', { clientEventId: press(), bundleId: basket.id, workOrderOperationId: quality.operationId, stepCode: tiles[0]!.code })
    expect([bare.status, pathsOf(bare.body.error)[0]]).toEqual([409, 'refusal/CHECKLIST_POINTS'])
    const nothing = await bench.send('POST', '/production/checklists/tick', { clientEventId: press(), bundleId: basket.id, workOrderOperationId: quality.operationId, stepCode: tiles[0]!.code, outcome: 'TAKEN_OFF' })
    expect([nothing.status, pathsOf(nothing.body.error)[0]]).toEqual([409, 'refusal/CHECKLIST_NOT_TICKED'])
    await tickAll(basket)
    expect((await basketRead(bench, basket)).quality.steps.every((step: Json) => step.done)).toBe(true)
    await tick(basket, quality.operationId, tiles[0]!.code, { outcome: 'TAKEN_OFF' })
    expect((await basketRead(bench, basket)).quality.steps.find((step: Json) => step.code === tiles[0]!.code)).toMatchObject({ done: false, ticked: false })
    const held = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([held.status, pathsOf(held.body.error)[0]]).toEqual([409, 'refusal/CHECK_POINTS'])
    expect(await inspectionsOf(basket)).toEqual([])
    await tickAll(basket)
  })

  it('asks the PIN before anything is written; then one press reports, signs, prints the label and releases; the inspector is no maker', async () => {
    const basket = BASKETS.floor[0]!
    const clientEventId = press()
    await later(11)
    const noPin = await bench.send('POST', passUrl(basket), { clientEventId })
    expect([noPin.status, noPin.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
    expect(await inspectionsOf(basket)).toEqual([])
    const labels = await labelsOf('floor')

    const answer = await pressBench(basket, { clientEventId })
    expect(answer).toMatchObject({ released: true, resumed: false, garments: 1, waits: [], labels: { printed: 1, problem: null }, release: { number: expect.stringMatching(/^REL-A-/) }, inspection: { number: expect.stringMatching(/^INS-A-/) } })
    const [inspection] = await inspectionsOf(basket)
    expect(inspection).toMatchObject({ status: 'PASSED', worker: benchWorker, user: null, lotSize: 1, overrideReason: null })
    // The record holds the nine answers, and none about packing. The label was printed by this press: nobody could look at it before.
    expect((inspection!.checklist as Json[]).map((row) => [row.code, row.ok]).sort()).toEqual(POINTS.map((code) => [code, LABEL_CODES.includes(code) ? null : true]).sort())
    expect(await releasesOf(basket)).toEqual([expect.objectContaining({ worker: benchWorker, user: null, reasons: [] })])
    expect(await labelsOf('floor')).toBe(labels + 1)
    expect(await reportsOf(basket, 'floor')).toBe(1)

    // The same press again answers the first one; another press finds it released.
    expect(await as(bench, 'POST', passUrl(basket), { clientEventId }, 200)).toMatchObject({ released: true, replayed: true, release: { id: answer.release.id } })
    const second = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([second.status, pathsOf(second.body.error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])
    expect([(await inspectionsOf(basket)).length, (await releasesOf(basket)).length, await labelsOf('floor')]).toEqual([1, 1, labels + 1])
    // A released basket is not sent back before its release is taken back, not by the team leader either.
    expect(await leaderMoves('floor', basket, 20, 'BACK')).toMatchObject({ moved: 0, stay: 1, stayWords: [expect.stringMatching(/is released/)] })
  })

  it('its label is sewn in later: one press says that it is on and good, with who and when; not good, it is printed again and still looked at', async () => {
    const basket = BASKETS.floor[0]!
    const on = { workOrderSizeId: cellOf('floor'), bundleId: basket.id }
    const floorLine = async () => ((await as(bench, 'GET', `/production/serials/owed?bundleId=${basket.id}`)).lines as Json[])[0]
    expect(await floorLine()).toMatchObject({ owed: 0, toLook: 1, looked: [], may: { look: true, print: true } })
    const labels = await labelsOf('floor')
    // Not good: the reason is asked for, at most as many as are to be looked at, and one more comes out of the printer.
    await as(bench, 'POST', '/production/serials/owed/not-good', { ...on, quantity: 1, reason: '' }, 400, freshKey())
    await as(bench, 'POST', '/production/serials/owed/not-good', { ...on, quantity: 2, reason: 'It is damaged.' }, 409, freshKey())
    const key = freshKey()
    const again = { ...on, quantity: 1, reason: 'It is damaged.' }
    expect(await as(bench, 'POST', '/production/serials/owed/not-good', again, 200, key)).toEqual({ printed: 1, problem: false, waits: [], pdf: [] })
    await as(bench, 'POST', '/production/serials/owed/not-good', again, 200, key)
    const [reprint, ...more] = await admin<Json>(`SELECT reason, quantity, "bundleId"::text AS basket FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = $1 AND kind = 'REPRINT'`, [cellOf('floor')])
    expect([reprint, more]).toEqual([{ reason: 'It is damaged.', quantity: 1, basket: basket.id }, []])
    expect([await labelsOf('floor'), (await floorLine())!.toLook]).toEqual([labels, 1])
    // On and good, by the person at the bench; the office reads when, and who where its site may name people.
    const said = await as(bench, 'POST', '/production/serials/owed/looked', { ...on, quantity: 1 }, 200, freshKey())
    expect(await floorLine()).toMatchObject({ toLook: 0, looked: [{ at: said.at, quantity: 1, mine: true, by: null }] })
    expect((await owedOf({ bundleId: basket.id })).lines[0].looked).toEqual([expect.objectContaining({ at: said.at, quantity: 1, mine: false })])
    // Taken back, it is to be looked at again; and by somebody in the office, whose name stands there.
    await as(bench, 'POST', '/production/serials/owed/looked/undo', { workOrderSizeId: on.workOrderSizeId, at: said.at }, 200, freshKey())
    expect((await floorLine())!.toLook).toBe(1)
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...on, quantity: 1 }, 200)
    expect((await owedOf({ bundleId: basket.id })).lines[0]).toMatchObject({ toLook: 0, looked: [{ quantity: 1, mine: true, by: expect.any(String) }] })
    expect((await floorLine())!.looked).toEqual([expect.objectContaining({ mine: false, by: null })])
  })

  it('the quick undo: from the floor, no reason, no entry in the safety register; the basket waits at the check again and passes again', async () => {
    const basket = BASKETS.floor[0]!
    const register = await registerOf()
    const [release] = await releasesOf(basket)
    const labels = await labelsOf('floor')
    const undo = { clientEventId: press(), releaseId: release!.id }
    expect(await as(bench, 'POST', `/production/baskets/${basket.id}/release/undo`, undo, 201)).toMatchObject({ releaseId: release!.id, replayed: false })
    expect(await as(bench, 'POST', `/production/baskets/${basket.id}/release/undo`, undo, 200)).toMatchObject({ replayed: true })
    expect(await reversalsOf(basket)).toEqual([expect.objectContaining({ quiet: true, quantity: 1, reasonCode: null, reversedByWorkerId: benchWorker, reversedById: null })])
    expect(await registerOf()).toBe(register)
    const again = await basketRead(bench, basket)
    expect(again.check).toMatchObject({ way: { way: 'TILES' }, standing: null })
    expect(again.quality).toMatchObject({ atQuality: true })
    // What was looked at a moment ago still counts; a new check is signed and the label is there already.
    expect(await pressBench(basket)).toMatchObject({ released: true, resumed: false })
    expect((await inspectionsOf(basket)).map((row) => row.status)).toEqual(['PASSED', 'PASSED'])
    expect(await labelsOf('floor')).toBe(labels)
  })

  it('Packing ticks its three points before its Done; after its Done the quick undo is over, in words', async () => {
    const basket = BASKETS.floor[0]!
    const held = await report('pack', 'floor', basket, 40, 409)
    expect(pathsOf(held.error)[0]).toMatch(/^refusal\/CHECKLIST/)
    await packTicks('floor', basket)
    await report('pack', 'floor', basket, 40)
    const release = (await releasesOf(basket)).at(-1)!
    const late = await bench.send('POST', `/production/baskets/${basket.id}/release/undo`, { clientEventId: press(), releaseId: release.id })
    expect([late.status, pathsOf(late.body.error)]).toEqual([409, [`stands/Bundle/${basket.id}`]])
    expect(JSON.stringify(late.body.error)).toMatch(/went on after its check/)
    expect(await reversalsOf(basket)).toHaveLength(1)
    // The database says the same to every login.
    await expect(
      admin(
        `INSERT INTO "QualityReleaseReversal" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "releaseId", quantity, quiet, reason, "reversedByWorkerId", "reversedAt")
         SELECT $1, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", id, quantity, true, 'made up', $2, now() FROM "QualityRelease" WHERE id = $3`,
        [newId(), benchWorker, release.id],
      ),
    ).rejects.toThrow(/was reported after release/)
  })

  it('not good: back to Stitching with a word; the ticks of before count no more; mended, looked at again, passed', async () => {
    const basket = BASKETS.floor[1]!
    await tickAll(basket)
    await as(bench, 'POST', '/production/baskets/move', { bundleIds: [basket.id], toOperationId: opOf('floor', 20), kind: 'BACK', reason: 'REDO', note: 'Zips', clientEventId: press() }, 201, freshKey())
    const lists = await checkLists(inspector1.browser)
    expect(lists.notGood).toEqual([expect.objectContaining({ bundleId: basket.id, note: 'Zips' })])
    expect((lists.waiting as Json[]).map((row) => row.bundleId)).not.toContain(basket.id)
    const away = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([away.status, pathsOf(away.body.error)[0]]).toEqual([409, 'refusal/CHECK_NOT_HERE'])
    await report('sew1', 'floor', basket, 20)
    const held = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([held.status, pathsOf(held.body.error)[0]]).toEqual([409, 'refusal/CHECK_POINTS'])
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true })
    expect(await releasesOf(basket)).toHaveLength(1)
  })

  it('two presses at the same moment: one check, one release', async () => {
    const basket = BASKETS.floor[2]!
    await tickAll(basket)
    await pin(bench)
    const answers = await Promise.all([press(), press()].map((clientEventId) => bench.send('POST', passUrl(basket), { clientEventId })))
    expect(answers.map((answer) => answer.status).sort(), JSON.stringify(answers.map((answer) => answer.body))).toEqual([201, 409])
    expect([(await inspectionsOf(basket)).length, (await releasesOf(basket)).length]).toEqual([1, 1])
  })

  it('a customer who asks for a second person: the check is signed, another person releases', async () => {
    const basket = BASKETS.floor[3]!
    const rule = async (parties: string[], version: number) => ok('rules', 'PUT', '/quality/release-rule', { companyId: A.companyA, releaseFourEyes: null, secondPersonPartyIds: parties, version, ...(parties.length ? {} : { reason: 'The test is over.' }) })
    await rule([A.brand], 0)
    // Known before the press, so the button says it.
    expect((await basketRead(bench, basket)).check.rights).toMatchObject({ mayPass: true, secondName: true, waits: [] })
    await tickAll(basket)
    const answer = await pressBench(basket)
    expect(answer.waits.map((wait: Json) => [wait.code, wait.paper])).toEqual([['SECOND_PERSON', false]])
    const home = await as(bench, 'GET', '/production/baskets/home')
    expect(home.checks.waits).toEqual([expect.objectContaining({ bundleId: basket.id, size: '50', check: { state: 'SECOND_PERSON' } })])
    const same = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([same.status, checksOf(same.body.error)]).toEqual([409, ['SECOND_PERSON']])
    expect(await pressOffice(inspector1, basket)).toMatchObject({ released: true, resumed: true })
    expect(await releasesOf(basket)).toEqual([expect.objectContaining({ user: inspector1.id, worker: null, reasons: ['CUSTOMER'] })])
    await admin('UPDATE "QualitySettings" SET "secondPersonPartyIds" = ARRAY[]::uuid[] WHERE id = $1', [A.companyA])
    // Another person's release is not undone quickly by the bench.
    const [release] = await releasesOf(basket)
    const theirs = await bench.send('POST', `/production/baskets/${basket.id}/release/undo`, { clientEventId: press(), releaseId: release!.id })
    expect([theirs.status, pathsOf(theirs.body.error)[0]]).toEqual([409, 'refusal/NOT_YOURS'])
  })

  it('a quality step in a department the factory made itself (number 10): here at the bench, passed and released as any other', async () => {
    const basket = BASKETS.floor[4]!
    const own = newId()
    await admin(
      `INSERT INTO "Department" (id, "tenantId", number, name, "shortName", tone, icon, "workCentreKind", seq, "floorReady", "createdAt", "updatedAt")
       SELECT $1, "tenantId", 10, 'Made-up last look', 'Last look', tone, icon, "workCentreKind", 95, true, now(), now() FROM "Department" WHERE "tenantId" = $2 AND number = 5`,
      [own, A.tenant],
    )
    // The route step names its department; a released route is frozen, so the test writes it past the guard and puts it back.
    const [step] = await admin<{ id: string; departmentId: string }>(
      'SELECT r.id::text, r."departmentId"::text FROM "RoutingOperation" r JOIN "WorkOrderOperation" o ON r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq" WHERE o.id = $1',
      [opOf('floor', 30)],
    )
    const standsIn = (departmentId: string) =>
      h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "RoutingOperation" SET "departmentId" = '${departmentId}' WHERE id = '${step!.id}'; COMMIT;`)
    await standsIn(own)
    try {
      const read = await basketRead(bench, basket)
      expect(read.here).toMatchObject({ departmentId: own, sameDepartment: true, onRoute: true })
      expect(read.quality).toMatchObject({ atQuality: true })
      expect(read.check).toMatchObject({ way: { way: 'TILES' }, rights: { mayPass: true } })
      expect((await as(bench, 'GET', '/production/baskets/home')).here.map((row: Json) => row.bundleId)).toContain(basket.id)
      await tickAll(basket)
      expect(await pressBench(basket)).toMatchObject({ released: true, waits: [] })
    } finally {
      await standsIn(step!.departmentId)
    }
  })

  it('the home of who checks: a basket of another team that waits for the check stands there by its code; one of a restricted order is a number only', async () => {
    const basket = BASKETS.way[0]!
    const home = () => as(bench, 'GET', '/production/baskets/home')
    const rowOf = (read: Json) => (read.here as Json[]).find((row) => row.bundleId === basket.id)
    const past = (sql: string) => h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
    const [order] = await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cellOf('way')])
    const [ours, theirs, employee] = [newId(), newId(), newId()]
    const signed = BASKETS.way[1]!
    await tickAll(signed)
    await pressBench(signed)
    // The inspector is in one team, the order is with another one.
    await past(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ('${ours}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', 'Q-${run}', 'Made-up quality team'), ('${theirs}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', 'S-${run}', 'Made-up sewing team');
      UPDATE "Worker" SET "employeeId" = '${employee}' WHERE id = '${benchWorker}';
      INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ('${newId()}', '${A.tenant}', '${A.siteA1}', '${ours}', '${employee}', false, current_date - 30);
      INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ('${newId()}', '${A.tenant}', '${A.companyA}', '${A.brand}', '${A.siteA1}', '${order!.id}', '${theirs}', true)`)
    try {
      // The check is nobody's team's: it opens at once, nobody takes it from the other team first.
      expect((await basketRead(bench, basket)).restricted).toBeNull()
      const seen = await home()
      expect(rowOf(seen)).toMatchObject({ code: basket.code, size: '50', check: { state: 'TO_CHECK' } })
      expect([seen.otherTeam, seen.onlyNamed]).toEqual([0, 0])
      // Who signed one reads what became of it, though it stands at Packing now and is the other team's; one that another person signed and released stays shut.
      const after = await basketRead(bench, signed)
      expect([after.place.operationId, after.restricted, after.check.standing.release !== null]).toEqual([opOf('way', 40), null, true])
      await past(`UPDATE "Inspection" SET "inspectorWorkerId" = '${A.operatorA1}' WHERE "bundleId" = '${signed.id}'`)
      expect((await basketRead(bench, signed)).restricted).toBe('OTHER_TEAM')
      await past(`UPDATE "Inspection" SET "inspectorWorkerId" = '${benchWorker}' WHERE "bundleId" = '${signed.id}'`)
      await past(`UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = '${order!.id}'`)
      expect((await basketRead(bench, basket)).restricted).toBe('RESTRICTED')
      const hidden = await home()
      expect(rowOf(hidden)).toBeUndefined()
      expect(JSON.stringify(hidden)).not.toContain(basket.code)
      expect(hidden.onlyNamed).toBeGreaterThan(0)
    } finally {
      await past(`UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = '${order!.id}';
        DELETE FROM "OrderTeam" WHERE "salesOrderId" = '${order!.id}';
        DELETE FROM "TeamMember" WHERE "teamId" = '${ours}';
        UPDATE "Worker" SET "employeeId" = NULL WHERE id = '${benchWorker}'`)
    }
    expect(rowOf(await home())).toBeDefined()
  })
})

// ---- a check speaks of the basket as it was looked at -----------------------------------------------------------------------------------

describe('a signed check stands only while its basket is as it was looked at', () => {
  /** Passed over a small fault by the bench: signed, and it waits for a second person. */
  async function signedAndWaiting(basket: Json): Promise<string> {
    await tickAll(basket, ['ZIPS'])
    const answer = await pressBench(basket, { faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })
    expect(answer).toMatchObject({ released: false, waits: [expect.objectContaining({ code: 'SECOND_PERSON' })] })
    return answer.inspection.id
  }
  /** Release on the check's own page, as the office did before: what stops it. */
  async function stopsOnItsPage(inspectionId: string): Promise<string[]> {
    await stepped(inspector2)
    const answer = await inspector2.browser.post('/quality/releases', { inspectionId, workOrderSizeId: cellOf('back'), quantity: 1 })
    expect(answer.status, JSON.stringify(answer.body)).toBe(409)
    return pathsOf(answer.body.error)
  }

  it('sent back while it waits: no page releases it any more; the move undone, the same check stands again', async () => {
    const basket = BASKETS.back[0]!
    const inspectionId = await signedAndWaiting(basket)
    expect(await stopsOnItsPage(inspectionId)).not.toContain('checks/INSPECTION')
    const back = await leaderMoves('back', basket, 20, 'BACK')
    expect(back).toMatchObject({ moved: 1 })
    expect(await stopsOnItsPage(inspectionId)).toContain('checks/INSPECTION')
    // At Stitching nothing is said of a check: none stands, and it is not checked there.
    expect((await basketRead(bench, basket)).check).toBeNull()
    expect(pathsOf((await pressOffice(inspector2, basket, {}, 409)).error)[0]).toBe('refusal/CHECK_NOT_HERE')
    await as(supervisor.browser, 'POST', `/production/baskets/moves/${back.groupId}/undo`, { clientEventId: press() }, 201, freshKey())
    expect(await pressOffice(inspector2, basket)).toMatchObject({ released: true, resumed: true, inspection: { id: inspectionId } })
  })

  it('"Take it here" at Stitching says the same; mended, it is looked at again; the quick undo of that is in the basket\'s history', async () => {
    const basket = BASKETS.back[1]!
    const inspectionId = await signedAndWaiting(basket)
    expect(await leaderMoves('back', basket, 20, 'TAKEN_HERE')).toMatchObject({ moved: 1 })
    expect(await stopsOnItsPage(inspectionId)).toContain('checks/INSPECTION')
    await report('sew1', 'back', basket, 20)
    const again = await basketRead(bench, basket)
    expect(again.check).toMatchObject({ way: { way: 'TILES' }, standing: null })
    expect((again.quality.steps as Json[]).some((step) => step.done)).toBe(false)
    await tickAll(basket)
    const answer = await pressBench(basket)
    expect(answer).toMatchObject({ released: true, resumed: false })
    expect(answer.inspection.id).not.toBe(inspectionId)
    // Its step was reported in the first round: the press moved it on, and the quick undo takes that move back.
    await as(bench, 'POST', `/production/baskets/${basket.id}/release/undo`, { clientEventId: press(), releaseId: answer.release.id }, 201)
    expect(await admin(`SELECT "toOperationId"::text AS "to", reason FROM "BasketTrack" WHERE "bundleId" = $1 AND act = 'MOVE_UNDONE'`, [basket.id])).toEqual([{ to: opOf('back', 30), reason: expect.stringMatching(/before the next step/) }])
    expect((await basketRead(bench, basket)).quality).toMatchObject({ atQuality: true })
  })

  it('released, it goes behind its check by no hand: not back, and not by the undo of an older move', async () => {
    const basket = BASKETS.back[2]!
    await leaderMoves('back', basket, 20, 'BACK')
    const on = await leaderMoves('back', basket, 30, 'FORWARD')
    await tickAll(basket)
    // The office moved the mended basket on: nobody's Done says who mended it, so the person who signs says that they did not.
    expect((await basketRead(bench, basket)).check.rights).toMatchObject({ statementNeeded: true })
    expect(pathsOf((await pressBench(basket, {}, 409)).error)[0]).toBe('refusal/CHECK_POINTS')
    expect(await pressBench(basket, { notMakerStatement: true })).toMatchObject({ released: true })
    expect(await leaderMoves('back', basket, 20, 'TAKEN_HERE')).toMatchObject({ moved: 0, stayWords: [expect.stringMatching(/is released/)] })
    const undone = await as(supervisor.browser, 'POST', `/production/baskets/moves/${on.groupId}/undo`, { clientEventId: press() }, 201, freshKey())
    expect(undone).toMatchObject({ undone: 0, stay: 1, stayWords: [expect.stringMatching(/is released/)] })
  })

  it('a press and a move back at the same moment: released and here, or back and not released, never both', async () => {
    for (const basket of [BASKETS.back[3]!, BASKETS.back[4]!]) {
      await tickAll(basket)
      await pin(bench)
      const [pressed, moved] = await Promise.all([bench.send('POST', passUrl(basket), { clientEventId: press(), notMakerStatement: true }), leaderMoves('back', basket, 20, 'BACK')])
      const released = (await releasesOf(basket)).length
      expect([pressed!.status, released, moved!.moved]).toEqual(pressed!.status === 201 ? [201, 1, 0] : [409, 0, 1])
    }
  })
})

// ---- a basket that was released, and what happens to it after --------------------------------------------------------------------------

describe('after the release: packed, taken back, mended, checked and packed again', () => {
  const replica = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  const takenBack = async (basket: Json) => {
    const release = (await releasesOf(basket)).at(-1)!
    return ok('reverser', 'POST', `/quality/releases/${release.id}/reverse`, { quantity: release.quantity, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened on the table (made up).' }, 201)
  }
  const onHold = async (basket: Json) => ((await as(inspector1.browser, 'GET', `/quality/releases?workOrderId=${WO.again.id}&limit=50`)).releases as Json[]).filter((row) => row.bundleId === basket.id).reduce((sum, row) => sum + row.onHold, 0)
  /** Two garments of the cell on a made-up shipment, as a batch style's line says them: how many, not which. */
  const shipment = newId()
  const leaves = async () => h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => client.$transaction((tx) => packagingOpenOf(tx, shipment)))

  it('a garment found bad at Packing waits for the release to be taken back; packed again, the bag is asked again', async () => {
    const basket = BASKETS.again[0]!
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true })
    // The release speaks of every garment of the basket: none is reported bad, or sent to rework, behind it.
    const bad = await call('pack', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('again', 40), good: 0, rework: [{ reason: 'RESTITCH', quantity: 1 }] })
    expect([bad.statusCode, pathsOf(bad.json().error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])
    const mend = await call('leader', 'POST', '/production/rework', { clientEventId: press(), bundleId: basket.id, quantity: 1, reasonCode: 'RESTITCH', foundAtOperationId: opOf('again', 40), reworkAtOperationId: opOf('again', 20) }, freshKey())
    expect([mend.statusCode, pathsOf(mend.json().error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])
    await packTicks('again', basket)
    await report('pack', 'again', basket, 40)
    await takenBack(basket)
    expect(await onHold(basket)).toBe(1)
    expect(await leaderMoves('again', basket, 20, 'BACK')).toMatchObject({ moved: 1 })
    await report('sew1', 'again', basket, 20)
    // Another basket that passes lifts no hold of this one.
    const other = BASKETS.again[1]!
    await tickAll(other)
    expect(await pressBench(other)).toMatchObject({ released: true })
    expect(await onHold(basket)).toBe(1)
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true, resumed: false })
    expect(await onHold(basket)).toBe(0)
    // Packing was reported in the first round: the second Done asks the three points all the same.
    const held = await report('pack', 'again', basket, 40, 409)
    expect(pathsOf(held.error)[0]).toMatch(/^refusal\/CHECKLIST/)
    await packTicks('again', basket)
    await report('pack', 'again', basket, 40)
  })

  it('garments that leave with nobody having looked at the tag, the paper and the bag are named; ticked at Packing, nothing is asked', async () => {
    const [packed, unpacked] = BASKETS.again as [Json, Json]
    expect([(await releasesOf(packed)).length, (await releasesOf(unpacked)).length]).toEqual([2, 1])
    const line = async (quantity: number) => {
      const [cell] = await admin<Json>('SELECT c."salesOrderLineId"::text AS line, l."orderId"::text AS "order" FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cellOf('again')])
      await replica(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = '${shipment}'; DELETE FROM "Shipment" WHERE id = '${shipment}'${
        quantity === 0
          ? ''
          : `; INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, status, "shipTo", "updatedAt") VALUES ('${shipment}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.brand}', '${cell!.order}', 'T-${run}-SHP', 'PACKED', '{}', now());
             INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity, "updatedAt") VALUES ('${newId()}', '${A.tenant}', '${A.siteA1}', '${A.brand}', '${shipment}', '${WO.again.id}', '${cellOf('again')}', '${cell!.line}', '50', ${quantity}, now())`
      }`)
    }
    try {
      // One leaves: the packed one is counted as leaving first. Two leave: one of them nobody looked at.
      await line(1)
      expect(await leaves()).toBeNull()
      await line(2)
      expect(await leaves()).toMatchObject({ code: 'PACK_POINTS_NOT_TICKED', overridable: true, words: expect.stringMatching(/1 × .*50/) })
      await packTicks('again', unpacked)
      expect(await leaves()).toBeNull()
    } finally {
      await line(0)
    }
  })

  it('"undo my report" of the check does not take the report from under its release; of a check that still waits it takes the check back too', async () => {
    const basket = BASKETS.again[2]!
    await tickAll(basket, ['ZIPS'])
    const undoReport = async () => {
      const [scan] = await admin<{ id: string }>(`SELECT id::text FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT' ORDER BY "serverTime" DESC LIMIT 1`, [basket.id, opOf('again', 30)])
      return bench.send('POST', `/production/scans/${scan!.id}/undo`, { clientScanId: press() })
    }
    const first = await pressBench(basket, { faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })
    expect(first).toMatchObject({ released: false })
    const undone = await undoReport()
    expect(undone.status, JSON.stringify(undone.body)).toBe(201)
    const open = await basketRead(bench, basket)
    expect(open.check).toMatchObject({ way: { way: 'TILES' }, standing: null })
    await tickAll(basket)
    const second = await pressBench(basket)
    expect(second).toMatchObject({ released: true, resumed: false })
    expect(second.inspection.id).not.toBe(first.inspection.id)
    const refused = await undoReport()
    expect([refused.status, pathsOf(refused.body.error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])
    expect(await reportsOf(basket, 'again')).toBe(2)
  })

  it('no step of making is added behind a release; added to a basket that waits for its check, the check is not here any more', async () => {
    const [, released, , waits] = BASKETS.again as [Json, Json, Json, Json]
    const add = (basket: Json) => ok('leader', 'POST', '/production/baskets/route', { bundleIds: [basket.id], edits: [{ kind: 'ADD', departmentId: seedDepartmentId(ns, 4) }], reason: 'CUSTOMER' })
    expect(await add(released)).toMatchObject({ changed: 0, stay: 1, stayWords: [expect.stringMatching(/is released/)] })
    expect(await add(waits)).toMatchObject({ changed: 1 })
    // More sewing comes after the quality step now: the garment is checked when it is made.
    expect((await basketRead(bench, waits)).check).toBeNull()
    const refused = await bench.send('POST', passUrl(waits), { clientEventId: press() })
    expect([refused.status, pathsOf(refused.body.error)[0]]).toEqual([409, 'refusal/CHECK_NOT_HERE'])
    await ok('leader', 'POST', '/production/baskets/route/normal', { bundleIds: [waits.id] })
    await tickAll(waits)
    expect(await pressBench(waits)).toMatchObject({ released: true })
  })

  it('garments found bad at Packing are not signed again: taken back, the other eight are checked, released and packed', async () => {
    const basket = BASKETS.ten[0]!
    expect(basket.quantity).toBe(10)
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true, garments: 10 })
    await takenBack(basket)
    const packed = await call('pack', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('ten', 40), good: 8, scrap: [{ reason: 'STAIN', quantity: 2 }] })
    expect(packed.statusCode, packed.body).toBe(201)
    expect(await leaderMoves('ten', basket, 30, 'BACK')).toMatchObject({ moved: 1 })
    // What the press signs is said before it, on the phone and in the office's list.
    expect((await basketRead(bench, basket)).check.rights).toMatchObject({ mayPass: true, garments: 8 })
    expect(((await checkLists(inspector1.browser)).waiting as Json[]).find((row) => row.bundleId === basket.id)).toMatchObject({ garments: 8 })
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true, resumed: false, garments: 8 })
    expect((await inspectionsOf(basket)).map((row) => row.lotSize)).toEqual([10, 8])
    expect((await releasesOf(basket)).map((row) => row.quantity)).toEqual([10, 8])

    // Behind the new release: nothing is split off, and no count is corrected to fewer good garments.
    const split = await call('leader', 'POST', `/production/bundles/${basket.id}/split`, { quantity: 2, reason: 'HOLD', clientEventId: press() }, freshKey())
    expect([split.statusCode, pathsOf(split.json().error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])
    const asked = await ok('counter1', 'POST', '/production/scans/corrections', { scanId: packed.json().scan.id, good: 7, scrap: [{ reason: 'STAIN', quantity: 2 }], reason: 'Counted again on the table (made up).' }, 201)
    const corrected = await call('counter2', 'POST', `/production/scans/corrections/${asked.request.id}/approve`, {}, freshKey())
    expect([corrected.statusCode, pathsOf(corrected.json().error)[0]]).toEqual([409, 'refusal/BASKET_RELEASED'])

    // The basket goes on: Packing's second Done, with the bag asked again.
    await packTicks('ten', basket)
    await report('pack', 'ten', { ...basket, quantity: 8 }, 40)
    expect((await releasesOf(basket)).length).toBe(2)
  })

  it('who mended a basket once never checks it: not after somebody else mended it later, and not after a count was corrected', async () => {
    const mends = (name: Orders, basket: Json) => as(bench, 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf(name, 20), good: 1 }, 201)
    const refused = async (name: Orders, basket: Json) => {
      expect(await admin('SELECT "factory_quality_worker_made"($1, $2, $3) AS made, "factory_quality_makers_unnamed"($1, $2) AS unnamed', [A.tenant, WO[name].id, benchWorker])).toEqual([{ made: true, unnamed: false }])
      const answer = await bench.send('POST', passUrl(basket), { clientEventId: press() })
      expect([answer.status, pathsOf(answer.body.error)]).toEqual([409, ['maker']])
    }
    const mended = BASKETS.mended[0]!
    await leaderMoves('mended', mended, 20, 'BACK')
    await mends('mended', mended)
    await refused('mended', mended)
    // It comes back again, and the sewer mends it.
    await leaderMoves('mended', mended, 20, 'BACK')
    await report('sew1', 'mended', mended, 20)
    await refused('mended', mended)

    const corrected = BASKETS.corrected[0]!
    await leaderMoves('corrected', corrected, 20, 'BACK')
    await mends('corrected', corrected)
    const [sewn] = await admin<{ id: string }>(`SELECT id::text FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [corrected.id, opOf('corrected', 20)])
    // The sewer's first count, corrected by the office after the mending.
    await replica(`INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "correctsId", "goodQuantity", "workerId", "clientScanId", reason, "serverTime")
      VALUES ('${newId()}', '${A.tenant}', '${A.siteA1}', '${WO.corrected.id}', '${opOf('corrected', 20)}', '${corrected.id}', 'CORRECTION', '${sewn!.id}', 1, '${A.operatorA1}', 'correction-${run}', 'Counted again (made up).', now())`)
    await refused('corrected', corrected)
    // Another inspector, who mended nothing, checks both.
    for (const basket of [mended, corrected]) expect(await pressOffice(inspector2, basket)).toMatchObject({ released: true })
  })

  it('a mended basket the office moves on by hand makes no signed check useless, of one basket or of the whole order; the next signature says the sentence', async () => {
    const [signed, lot, moved] = BASKETS.hand as [Json, Json, Json]
    const unnamed = async () => (await admin<{ unnamed: boolean }>('SELECT "factory_quality_makers_unnamed"($1, $2) AS unnamed', [A.tenant, WO.hand.id]))[0]!.unnamed
    const lotCheck = async () => (await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.hand.id, lotSize: 1, sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }, 201)).inspection as Json
    const releaseOf = (inspectionId: string, codes: string[]) => ({ inspectionId, workOrderSizeId: cellOf('hand'), quantity: 1, override: { codes, reason: 'Labels sewn in before (made up).' } })
    // One basket is passed over a small fault and waits for the second person; another one waits with a check of the whole order.
    await tickAll(signed, ['ZIPS'])
    const waits = await pressBench(signed, { faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })
    expect(waits).toMatchObject({ released: false, waits: [expect.objectContaining({ code: 'SECOND_PERSON' })] })
    await tickAll(lot)
    await as(bench, 'POST', '/production/scans', { clientScanId: press(), code: lot.code, workOrderOperationId: opOf('hand', 30), good: 1 }, 201)
    const opened = await lotCheck()
    const decide = (inspection: Json, more: Json = {}, status = 200) => as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', checklist: POINTS.map((code) => ({ code, ok: true })), ...more }, status)
    await stepped(inspector1)
    await decide(opened)
    expect(await unnamed()).toBe(false)
    // Nobody scanned this one: the office moves it on, as it does every day. No record says anything of who made it, and nothing is asked.
    expect(await leaderMoves('hand', moved, 30, 'FORWARD')).toMatchObject({ moved: 1 })
    expect(await unnamed()).toBe(false)
    // It comes back to be mended, and the office moves it on: somebody mended it, and nobody says who.
    expect(await leaderMoves('hand', moved, 20, 'BACK')).toMatchObject({ moved: 1 })
    expect(await unnamed()).toBe(false)
    expect(await leaderMoves('hand', moved, 30, 'FORWARD')).toMatchObject({ moved: 1 })
    expect(await unnamed()).toBe(true)

    // Both were signed before it: both are released.
    expect(await pressOffice(inspector2, signed)).toMatchObject({ released: true, resumed: true, inspection: { id: waits.inspection.id } })
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', '/quality/releases', releaseOf(opened.id, ['GARMENT_LABELS_OUTSIDE']), 201)

    // The next check is signed with the sentence, or not at all; and nobody releases from it before, whatever the reason.
    await tickAll(moved)
    expect(pathsOf((await pressBench(moved, {}, 409)).error)[0]).toBe('refusal/CHECK_POINTS')
    const next = await lotCheck()
    const early = await inspector2.browser.post('/quality/releases', releaseOf(next.id, ['GARMENT_LABELS_OUTSIDE', 'RELEASE_WITHOUT_PASSED_INSPECTION']))
    expect([early.status, pathsOf(early.body.error)[0]]).toEqual([409, 'checks/INSPECTION'])
    await stepped(inspector1)
    expect(pathsOf((await decide(next, {}, 409)).error)).toEqual(['maker'])
    await decide(next, { notMakerStatement: true })
  })

  it('who sewed a part of it, or in the team of somebody else, is a maker too: refused by the app and by the database', async () => {
    const basket = BASKETS.again[4]!
    const made = async () => (await admin<{ made: boolean }>('SELECT "factory_quality_worker_made"($1, $2, $3) AS made', [A.tenant, WO.again.id, benchWorker]))[0]!.made
    expect(await made()).toBe(false)
    const [sewn] = await admin<{ id: string }>(`SELECT id::text FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [basket.id, opOf('again', 20)])
    const [member, part] = [newId(), newId()]
    await tickAll(basket)
    const refused = async () => {
      expect(await made()).toBe(true)
      const answer = await bench.send('POST', passUrl(basket), { clientEventId: press() })
      expect([answer.status, pathsOf(answer.body.error)]).toEqual([409, ['maker']])
    }
    try {
      await replica(`INSERT INTO "OperationScanMember" (id, "tenantId", "siteId", "scanId", "workerId") VALUES ('${member}', '${A.tenant}', '${A.siteA1}', '${sewn!.id}', '${benchWorker}')`)
      await refused()
      await replica(`DELETE FROM "OperationScanMember" WHERE id = '${member}'`)
      await replica(`INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "goodQuantity", "workerId", "clientScanId", "serverTime")
        VALUES ('${part}', '${A.tenant}', '${A.siteA1}', '${WO.again.id}', '${opOf('again', 20)}', '${basket.id}', 'PARTIAL', 0, '${benchWorker}', 'part-${run}', now())`)
      await refused()
    } finally {
      await replica(`DELETE FROM "OperationScanMember" WHERE id = '${member}'; DELETE FROM "OperationScan" WHERE id = '${part}'`)
    }
    expect(await made()).toBe(false)
    expect(await pressBench(basket)).toMatchObject({ released: true })
  })
})

describe('a basket released with a check of the whole order, as before, that comes back', () => {
  it('is sent to that check first: its old release is taken back, then it is checked here, and never released twice', async () => {
    const [one, two] = BASKETS.old as [Json, Json]
    for (const basket of [one, two]) {
      await tickAll(basket)
      await as(bench, 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('old', 30), good: 1 }, 201)
    }
    const opened = (await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.old.id, lotSize: 2, sampleSize: 2, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1 }, 201)).inspection
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/quality/inspections/${opened.id}/decide`, { version: opened.version, result: 'PASS', checklist: POINTS.map((code) => ({ code, ok: true })) })
    const released = (await as(inspector1.browser, 'POST', '/quality/releases', { inspectionId: opened.id, workOrderSizeId: cellOf('old'), quantity: 2, override: { codes: ['GARMENT_LABELS_OUTSIDE'], reason: 'Labels sewn in before (made up).' } }, 201)).release
    // The packaging was left to Packing: it asks it of these baskets too.
    expect(pathsOf((await report('pack', 'old', two, 40, 409)).error)[0]).toMatch(/^refusal\/CHECKLIST/)
    await leaderMoves('old', one, 20, 'BACK')
    await report('sew1', 'old', one, 20)
    expect((await basketRead(bench, one)).check.way).toEqual({ way: 'PAGE', why: 'OLD_RELEASE' })
    const refused = await pressOffice(inspector2, one, {}, 409)
    expect([pathsOf(refused.error)[0], refused.error.message]).toEqual(['refusal/CHECK_ON_ITS_PAGE', expect.stringMatching(/still counts its garments/)])
    await ok('reverser', 'POST', `/quality/releases/${released.id}/reverse`, { quantity: 1, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened (made up).' }, 201)
    expect((await basketRead(bench, one)).check.way).toEqual({ way: 'TILES', why: null })
    expect(await pressOffice(inspector2, one)).toMatchObject({ released: true })
    const [net] = await admin<{ n: number }>(`SELECT ((SELECT sum(quantity) FROM "QualityRelease" WHERE "workOrderSizeId" = $1) - (SELECT sum(quantity) FROM "QualityReleaseReversal" WHERE "workOrderSizeId" = $1))::int AS n`, [cellOf('old')])
    expect(net!.n).toBe(2)
  })
})

// ---- a fault passed over -----------------------------------------------------------------------------------------------------------

describe('a small fault: passed with words, a second person releases', () => {
  it('the same person is refused, a second person passes; the fault stays on the record in its words', async () => {
    const basket = BASKETS.faults[0]!
    await tickAll(basket, ['ZIPS'])
    const open = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([open.status, pathsOf(open.body.error)[0]]).toEqual([409, 'refusal/CHECK_POINTS'])
    const note = 'One zip was stiff; waxed, it runs well now.'
    const answer = await pressBench(basket, { faults: [{ code: 'ZIPS', note }] })
    expect(answer).toMatchObject({ released: false, waits: [expect.objectContaining({ code: 'SECOND_PERSON' })] })
    const [inspection] = await inspectionsOf(basket)
    expect(inspection!.overrideReason).toContain(note)
    expect((inspection!.checklist as Json[]).find((row) => row.code === 'ZIPS')).toMatchObject({ ok: false, note })
    const same = await bench.send('POST', passUrl(basket), { clientEventId: press() })
    expect([same.status, checksOf(same.body.error)]).toEqual([409, ['SECOND_PERSON']])
    expect(await pressOffice(inspector2, basket)).toMatchObject({ released: true, resumed: true, inspection: { id: answer.inspection.id } })
    expect(await releasesOf(basket)).toEqual([expect.objectContaining({ user: inspector2.id, reasons: ['OVERRIDE'] })])
  })

  it('a point the law asks for is never passed over', async () => {
    const basket = BASKETS.faults[1]!
    await tickAll(basket, ['CE_MARK'])
    const refused = await bench.send('POST', passUrl(basket), { clientEventId: press(), faults: [{ code: 'CE_MARK', note: 'It is hard to read.' }] })
    expect([refused.status, pathsOf(refused.body.error)[0]]).toEqual([409, 'refusal/CHECK_POINTS'])
    expect(await inspectionsOf(basket)).toEqual([])
  })
})

// ---- who made it -------------------------------------------------------------------------------------------------------------------

describe('who made the garments never checks them; who printed the order may', () => {
  it('the office user who sewed is refused, by the app and by the database', async () => {
    const basket = BASKETS.office[0]!
    const refused = await maker.browser.post(passUrl(basket), { clientEventId: press(), points: POINTS })
    expect([refused.status, pathsOf(refused.body.error)]).toEqual([409, ['maker']])
    expect(await inspectionsOf(basket)).toEqual([])
    // Checked over a small fault it waits for its release: the database refuses it from the person who sewed.
    const signed = await pressOffice(inspector1, basket, { points: POINTS.filter((code) => code !== 'ZIPS'), faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })
    expect(signed).toMatchObject({ released: false })
    await expect(
      admin(
        `INSERT INTO "QualityRelease" (id, number, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", "bundleId", quantity, "certificateIds", "releasedById", "releasedAt", "signatureSha256")
         SELECT $1, 'T-REL-1', "tenantId", "companyId", "siteId", "workOrderId", $4, id, "bundleId", 1, ARRAY[]::uuid[], $3, now(), 'x' FROM "Inspection" WHERE id = $2`,
        [newId(), signed.inspection.id, maker.id, cellOf('office')],
      ),
    ).rejects.toThrow(/who made garments of work order/)
    expect(await pressOffice(inspector2, basket)).toMatchObject({ released: true, resumed: true })
  })

  it('the baskets made when the order was printed make their printer no maker; baskets made by hand in the office do', async () => {
    const [printed, byHand] = BASKETS.printed as [Json, Json]
    const madeIn = (atPrint: boolean) =>
      admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Bundle" SET "madeAtPrint" = ${atPrint}, "createdById" = '${inspector2.id}', "deviceId" = NULL WHERE "workOrderId" = '${WO.printed.id}'; COMMIT;`)
    await madeIn(false)
    const refused = await inspector2.browser.post(passUrl(byHand), { clientEventId: press(), points: POINTS })
    expect([refused.status, pathsOf(refused.body.error)]).toEqual([409, ['maker']])
    await madeIn(true)
    expect(await pressOffice(inspector2, printed)).toMatchObject({ released: true })
    expect(await releasesOf(printed)).toEqual([expect.objectContaining({ user: inspector2.id })])
  })
})

// ---- one person alone ----------------------------------------------------------------------------------------------------------------

describe('who made the garments, alone in the company', () => {
  let world: Awaited<ReturnType<typeof companyOfOne>>
  let style: Awaited<ReturnType<typeof keptStyle>>
  /** `hint`: the refusal says that the company could switch it on for them. */
  const refusedAsMaker = async (basket: Json, hint = false) => {
    const refused = await maker.browser.post(passUrl(basket), { clientEventId: press(), points: POINTS })
    expect([refused.status, pathsOf(refused.body.error)]).toEqual([409, hint ? ['maker', 'alone'] : ['maker']])
    expect(await inspectionsOf(basket)).toEqual([])
  }
  const said = async (basket: Json) => (await admin<Json>(`SELECT i."saidAlone" AS "check", (SELECT r."saidAlone" FROM "QualityRelease" r WHERE r."inspectionId" = i.id) AS "release" FROM "Inspection" i WHERE i."bundleId" = $1`, [basket.id]))[0]

  beforeAll(async () => {
    await addLot('ALONE', ['H-ALONE'])
    await sewnOrder('alone', await salesOrderLine(20, 'SO-ALONE'), 5, 'H-ALONE')
    style = await keptStyle(admin, A.style)
    await stepped(maker)
    world = await companyOfOne(admin, { tenantId: A.tenant, companyId: A.companyA, personId: maker.id })
  }, 240_000)
  afterAll(async () => {
    await world.back()
    await style.back()
  })

  it('is refused while the company did not switch it on, whatever the garment', async () => {
    await saidToProtect(admin, A.style, false)
    await refusedAsMaker(BASKETS.alone[0]!, true)
    await saidToProtect(admin, A.style, true)
    await refusedAsMaker(BASKETS.alone[0]!)
  })

  it('is refused for a garment that protects its rider, and for one about which nobody said it, switched on or not', async () => {
    await world.switched(true)
    await saidToProtect(admin, A.style, true)
    await refusedAsMaker(BASKETS.alone[0]!)
    await saidToProtect(admin, A.style, null)
    await refusedAsMaker(BASKETS.alone[0]!)
  })

  it('checks and releases a garment that does not protect, in the same one press; both records say that one person did it', async () => {
    await saidToProtect(admin, A.style, false)
    expect(await pressOffice(maker, BASKETS.alone[0]!)).toMatchObject({ waits: [], released: true })
    expect(await said(BASKETS.alone[0]!)).toEqual({ check: true, release: true })
    expect(await world.lastSaidBy()).toBe(maker.id)
    // A small fault asks a second name for the release: there is none, and its words stay on the record.
    const note = 'One zip was stiff; waxed, it runs well now.'
    expect(await pressOffice(maker, BASKETS.alone[1]!, { points: POINTS.filter((code) => code !== 'ZIPS'), faults: [{ code: 'ZIPS', note }] })).toMatchObject({ released: true })
    expect(await said(BASKETS.alone[1]!)).toEqual({ check: true, release: true })
    expect((await inspectionsOf(BASKETS.alone[1]!))[0]!.overrideReason).toContain(note)
  })

  it('a second person who may check ends it: refused again; they check it, and nothing is said to be alone', async () => {
    await world.othersBack()
    await refusedAsMaker(BASKETS.alone[2]!)
    expect(await pressOffice(inspector1, BASKETS.alone[2]!)).toMatchObject({ released: true })
    expect(await said(BASKETS.alone[2]!)).toEqual({ check: false, release: false })
    await world.othersGone()
  })

  it('the database asks the same: no check is said alone when it was not, and none releases a garment said to protect later', async () => {
    const row = (inspectionId: string, alone: boolean) =>
      admin(
        `INSERT INTO "QualityRelease" (id, number, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", "bundleId", quantity, "certificateIds", "releasedById", "releasedAt", "signatureSha256", "saidAlone")
         SELECT $1, $2, "tenantId", "companyId", "siteId", "workOrderId", $5, id, "bundleId", 1, ARRAY[]::uuid[], $4, now(), 'x', $6 FROM "Inspection" WHERE id = $3`,
        [newId(), `T-ALONE-${newId().slice(-6)}`, inspectionId, maker.id, cellOf('alone'), alone],
      )
    // A check signed by another person waits for its release (a small fault): the maker's release is theirs only while they are alone.
    await world.othersBack()
    const waits = await pressOffice(inspector1, BASKETS.alone[3]!, { points: POINTS.filter((code) => code !== 'ZIPS'), faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })
    expect(waits).toMatchObject({ released: false })
    await expect(row(waits.inspection.id, true)).rejects.toThrow(/is said alone only for garments that do not protect/)
    await world.othersGone()
    await expect(row(waits.inspection.id, false)).rejects.toThrow(/who made garments of work order/)
    await saidToProtect(admin, A.style, true)
    await expect(row(waits.inspection.id, true)).rejects.toThrow(/is said alone only for garments that do not protect/)
    const [first] = await inspectionsOf(BASKETS.alone[0]!)
    await expect(row(first!.id, false)).rejects.toThrow(/quality:/)
    await saidToProtect(admin, A.style, false)
    await world.switched(false)
    await expect(row(waits.inspection.id, true)).rejects.toThrow(/is said alone only for garments that do not protect/)
    await world.switched(true)
  })
})

// ---- one PIN for ten minutes -----------------------------------------------------------------------------------------------------------

describe('who checks one basket after the other types the PIN once in ten minutes', () => {
  const WITHOUT = { override: { reason: 'The label is on the garment already.', codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const send = (basket: Json, body: Json = {}) => bench.send('POST', passUrl(basket), { clientEventId: press(), ...body })
  const asked = async (basket: Json, body: Json = {}) => {
    const answer = await send(basket, body)
    return [answer.status, pathsOf(answer.body.error)]
  }
  const checkUntil = async () => ((await bench.get('/floor/me')).body as Json).session.checkUntil as string | null
  const PIN_ASKED = [403, ['stepUp']]

  beforeAll(async () => {
    await addLot('QUICK', ['H42'])
    await sewnOrder('quick', await salesOrderLine(16, 'SO-QUICK'), 6, 'H42')
    const [one, two, three, four] = BASKETS.quick as [Json, Json, Json, Json]
    for (const basket of [one, two, three]) await tickAll(basket)
    await tickAll(four, ['ZIPS'])
  })

  it('good garments, one after the other: ten minutes from the PIN, not from the last check; each check keeps its name', async () => {
    const [one, two, three] = BASKETS.quick as [Json, Json, Json]
    await later(11)
    expect([await checkUntil(), await asked(one)]).toEqual([null, PIN_ASKED])
    await pin(bench)
    const until = await checkUntil()
    expect(Date.parse(until!) - h.clock.now().getTime()).toBe(10 * 60_000)
    expect((await send(one)).status).toBe(201)
    await later(9)
    expect([(await send(two)).status, await checkUntil()]).toEqual([201, until])
    expect((await inspectionsOf(two)).map((row) => row.worker)).toEqual([benchWorker])
    await later(2)
    expect([await checkUntil(), await asked(three)]).toEqual([null, PIN_ASKED])
    expect(await inspectionsOf(three)).toEqual([])
  })

  it('a point that is not quite good, or a reason, asks the PIN each time; so does every other signature', async () => {
    const [, , three, four] = BASKETS.quick as [Json, Json, Json, Json]
    await pin(bench)
    await later(3)
    expect(await checkUntil()).not.toBeNull()
    expect(await asked(three, WITHOUT)).toEqual(PIN_ASKED)
    expect(await asked(three, { notMakerStatement: true })).toEqual(PIN_ASKED)
    expect(await asked(four, { faults: [{ code: 'ZIPS', note: 'One zip was stiff; waxed, it runs well now.' }] })).toEqual(PIN_ASKED)
    expect((await bench.get('/people/myday')).status).toBe(403)
  })

  it('somebody else was on the tablet since: it is over at once', async () => {
    const three = BASKETS.quick[2]!
    expect(await checkUntil()).not.toBeNull()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "FloorSession" SELECT (jsonb_populate_record(NULL::"FloorSession", to_jsonb(f) || jsonb_build_object('id', '${newId()}', 'workerId', '${A.operatorA1}', 'tokenHash', md5(random()::text), 'pinVerifiedAt', NULL, 'startedAt', f."pinVerifiedAt" + interval '1 minute', 'lastSeenAt', f."pinVerifiedAt" + interval '1 minute', 'endedAt', f."pinVerifiedAt" + interval '2 minutes'))).* FROM "FloorSession" f WHERE f."workerId" = '${benchWorker}' AND f."endedAt" IS NULL ORDER BY f."startedAt" DESC LIMIT 1; COMMIT;`)
    expect([await checkUntil(), await asked(three)]).toEqual([null, PIN_ASKED])
    // Their own PIN opens it again.
    expect((await pressBench(three)).garments).toBe(1)
  })

  it('carried past Quality by hand, with no check: the page and Packing say so and the way back; checked, it is packed', async () => {
    const four = BASKETS.quick[3]!
    await leaderMoves('quick', four, 40, 'FORWARD')
    expect((await basketRead(bench, four)).inspection).toBe('NOT_CHECKED')
    const refused = await report('pack', 'quick', four, 40, 409)
    expect(refused.error.issues[0]).toMatchObject({ path: 'refusal/NOT_CHECKED', message: expect.stringContaining('is not checked yet') })
    expect(refused.error.issues[1].message).toContain('Take it to Quality first')
    await leaderMoves('quick', four, 30, 'BACK')
    expect((await basketRead(bench, four)).inspection).toBeNull()
    // Brought back as the page says, and not checked yet.
    expect((await report('pack', 'quick', four, 40, 409)).error.issues[0].path).toBe('refusal/NOT_CHECKED')
    await tickAll(four)
    await pressBench(four)
    expect((await basketRead(bench, four)).inspection).toBeNull()
    expect((await call('pack', 'GET', `/production/scans/card?code=${four.code}`)).json().hint?.code ?? null).not.toBe('NOT_CHECKED')
  })

  it('a worker of Packing does not take an unchecked basket from Quality: it stays on Quality\'s list, and the page says why', async () => {
    const [, , , , five] = BASKETS.quick as [Json, Json, Json, Json, Json]
    const take = async () => ok('taker', 'POST', '/production/baskets/move', { bundleIds: [five.id], toOperationId: opOf('quick', 40), kind: 'TAKEN_HERE', clientEventId: press() }, 201)
    expect(await take()).toMatchObject({ moved: 0, stayWords: [expect.stringMatching(/is not checked yet/)] })
    expect((await basketRead(bench, five)).place.operationId).toBe(opOf('quick', 30))
    // The page of somebody who stands at Packing.
    const [session] = await admin<Json>('SELECT id::text, "departmentId"::text AS department, "stationId"::text AS station FROM "FloorSession" WHERE "workerId" = $1 AND "endedAt" IS NULL ORDER BY "startedAt" DESC LIMIT 1', [benchWorker])
    const quoted = (id: string | null) => (id === null ? 'NULL' : `'${id}'`)
    const standing = (department: string | null, station: string | null) =>
      h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "FloorSession" SET "departmentId" = ${quoted(department)}, "stationId" = ${quoted(station)} WHERE id = '${session!.id}'; COMMIT;`)
    await standing(seedDepartmentId(ns, 6), null)
    try {
      const page = await basketRead(bench, five)
      expect([page.here.sameDepartment, page.here.takeHereOperationId, page.inspection]).toEqual([false, null, 'NOT_CHECKED'])
    } finally {
      await standing(session!.department, session!.station)
    }
  })

  it('nothing is packed that nobody checked, wherever it stands: at Quality, back at the sewing to be mended, mended and not looked at again', async () => {
    const [, , , , five] = BASKETS.quick as [Json, Json, Json, Json, Json]
    // It stands at Quality: the ticket at the packing station says it before the press.
    expect((await call('pack', 'GET', `/production/scans/card?code=${five.code}`)).json()).toMatchObject({ next: null, hint: { code: 'NOT_CHECKED' } })
    expect(await packed('quick', five)).toBe('refusal/NOT_CHECKED')
    await tickAll(five)
    const checked = await pressBench(five)
    await ok('reverser', 'POST', `/quality/releases/${checked.release.id}/reverse`, { quantity: 1, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened (made up).' }, 201)
    await leaderMoves('quick', five, 20, 'BACK')
    expect(await packed('quick', five)).toBe('refusal/NOT_CHECKED')
    await report('sew1', 'quick', five, 20)
    expect((await basketRead(bench, five)).place.operationId).toBe(opOf('quick', 30))
    expect(await packed('quick', five)).toBe('refusal/NOT_CHECKED')
    // The Done of before is no proof for a hand that carries it on.
    await carriedOn('quick', five)
    // Looked at again (a second Done there, no second count): Packing asks only for its own points now.
    await tickAll(five)
    await pressBench(five)
    expect(await reportsOf(five, 'quick')).toBe(1)
    expect((await basketRead(bench, five)).inspection).toBeNull()
    expect(await packed('quick', five)).not.toBe('refusal/NOT_CHECKED')
  })
})

describe('a basket that came back to Quality', () => {
  it('takes no plain Done there: the ticket and the press say that it is signed again, it stays, and the signature moves it on', async () => {
    const six = BASKETS.quick[5]!
    const done = async () => bench.send('POST', '/production/scans', { clientScanId: press(), code: six.code, workOrderOperationId: opOf('quick', 30), good: 1 })
    const ticket = () => as(bench, 'GET', `/production/scans/card?code=${six.code}`)
    // The first time a plain Done says that the step is done, once somebody looked at the garment; its release asks for the signature.
    expect(await ticket()).toMatchObject({ next: null, hint: { code: 'CHECK_POINTS' } })
    const early = await done()
    expect([early.status, pathsOf(early.body.error)[0], early.body.error.message]).toEqual([409, 'refusal/CHECK_POINTS', expect.stringMatching(/Not looked at yet: .*Zips/)])
    // Every point but one: the refusal names that one, and so does what the ticket shows for its "All good".
    await tickAll(six, ['ZIPS'])
    expect((await done()).body.error.message).toMatch(/Not looked at yet: Zips\./)
    const { look } = await ticket()
    const shown = async () => ((await as(bench, 'GET', `/production/checklists/state?code=${six.code}&workOrderOperationId=${look}`)).look as Json[]).map((tile) => [tile.code, tile.done])
    expect([look, await shown()]).toEqual([opOf('quick', 30), [['ZIPS', false], ['ARMOUR', true]]])
    await tickAll(six)
    expect(await shown()).toEqual([['ZIPS', true], ['ARMOUR', true]])
    expect((await ticket()).hint).toBeNull()
    const first = await done()
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    expect((await basketRead(bench, six)).inspection).toBeNull()
    await leaderMoves('quick', six, 20, 'BACK')
    await report('sew1', 'quick', six, 20)
    await tickAll(six)
    const again = await done()
    expect([again.status, pathsOf(again.body.error)[0]]).toEqual([409, 'refusal/SIGN_AGAIN'])
    expect(await ticket()).toMatchObject({ next: null, hint: { code: 'SIGN_AGAIN' } })
    // Who may sign it reads no stop on its page: the points and the press are there.
    const page = await basketRead(bench, six)
    expect([page.place.operationId, page.inspection, page.check.rights.mayPass]).toEqual([opOf('quick', 30), null, true])
    await pressBench(six)
    expect((await basketRead(bench, six)).place.operationId).toBe(opOf('quick', 40))
    expect(await packed('quick', six)).not.toBe('refusal/NOT_CHECKED')
  })
})

describe('garments that Quality sent to rework, and that came back good', () => {
  const quality = async (basket: Json, good: number, rework: number): Promise<Json> =>
    ((await as(bench, 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('reworked', 30), good, rework: [{ reason: 'RESTITCH', quantity: rework }] }, 201)) as Json).scan
  /** Opened from Quality's count, mended, all of them good again: ended by the team leader, or scanned in and out at the repair station. Answers the basket. */
  const mended = async (scan: Json, quantity: number, by: 'leader' | 'station'): Promise<Json> => {
    const { rework } = await ok('leader', 'POST', '/production/rework', { clientEventId: press(), sourceScanId: scan.id, reworkAtOperationId: opOf('reworked', 20), quantity }, 201)
    if (by === 'leader') {
      const started = await ok('leader', 'POST', `/production/rework/${rework.id}/start`, { version: rework.version }, 201)
      await ok('leader', 'POST', `/production/rework/${rework.id}/done`, { version: started.rework.version, good: quantity, scrap: 0 }, 201)
    } else {
      expect(await ok('mender', 'POST', `/production/repair/${rework.id}/in`, { code: rework.bundle.code }, 201)).toMatchObject({ repair: { toQuality: false } })
      // Who mended it reads where it goes now.
      expect(await ok('mender', 'POST', `/production/repair/${rework.id}/out`, { code: rework.bundle.code, good: quantity, scrap: 0 }, 201)).toMatchObject({ repair: { status: 'DONE', toQuality: true } })
    }
    return { ...rework.bundle, quantity }
  }
  const packs = (basket: Json, good: number) => call('pack', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('reworked', 40), good })
  /** The basket stands at Quality by itself; Packing sends it there; somebody looks and signs, and then Packing takes it. */
  const lookedAtAgain = async (basket: Json) => {
    expect((await basketRead(bench, basket)).place.operationId).toBe(opOf('reworked', 30))
    const early = await packs(basket, basket.quantity)
    expect([early.statusCode, pathsOf(early.json().error)[0]]).toEqual([409, 'refusal/NOT_CHECKED'])
    expect(await as(bench, 'GET', `/production/scans/card?code=${basket.code}`)).toMatchObject({ next: null, hint: { code: 'SIGN_AGAIN' } })
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ garments: basket.quantity, resumed: false })
    await packTicks('reworked', basket)
    const packed = await packs(basket, basket.quantity)
    expect(packed.statusCode, packed.body).toBe(201)
  }

  beforeAll(async () => {
    await addLot('REWORKED', ['H52'])
    await sewnOrder('reworked', await salesOrderLine(20, 'SO-REWORKED'), 10, 'H52', { bundleSize: 5 })
  })

  it('a whole basket: nobody says that a bad garment is good, and nobody packs it mended before somebody looked', async () => {
    const [basket] = BASKETS.reworked as [Json]
    const carrier = await mended(await quality(basket, 0, 5), 5, 'leader')
    expect(carrier.id).toBe(basket.id)
    // Nobody undoes the way back to Quality, not even the team leader: the garments would go on as if somebody had looked.
    const [move] = await admin<{ groupId: string }>(`SELECT "groupId"::text FROM "BasketMove" WHERE "bundleId" = $1 AND kind = 'BACK' ORDER BY "serverTime" DESC LIMIT 1`, [basket.id])
    expect(await ok('leader', 'POST', `/production/baskets/moves/${move!.groupId}/undo`, { clientEventId: press() }, 201)).toMatchObject({ undone: 0, stay: 1, stayWords: [expect.stringMatching(/is not checked yet: Quality checks it first/)] })
    await lookedAtAgain(carrier)
  })

  it('two of five: the three that were good go on, the two come back to Quality in a basket of their own', async () => {
    const [, basket] = BASKETS.reworked as [Json, Json]
    await tickAll(basket)
    const carrier = await mended(await quality(basket, 3, 2), 2, 'station')
    expect(carrier.id).not.toBe(basket.id)
    const packed = await packs(basket, 3)
    expect(packed.statusCode, packed.body).toBe(201)
    await lookedAtAgain(carrier)
  })
})

// ---- the office --------------------------------------------------------------------------------------------------------------------

describe('the office passes one or several baskets with one code', () => {
  it('asks the code first; one refused basket holds up no other; the report names no worker', async () => {
    const [, one, two, three] = BASKETS.office as [Json, Json, Json, Json]
    const baskets = [one, two, three].map((basket, index) => ({ bundleId: basket.id, clientEventId: press(), points: index === 1 ? POINTS.filter((code) => code !== 'ARMOUR_FITTED') : POINTS }))
    h.clock.advance(6 * 60_000)
    const noCode = await inspector1.browser.post('/production/baskets/pass-and-release', { baskets })
    expect([noCode.status, noCode.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
    expect(await inspectionsOf(one)).toEqual([])
    await stepped(inspector1)
    const { results } = await as(inspector1.browser, 'POST', '/production/baskets/pass-and-release', { baskets })
    expect(results.map((result: Json) => [result.bundleId, result.answer?.released ?? null, result.problem?.code ?? null])).toEqual([
      [one.id, true, null],
      [two.id, null, 'CHECK_POINTS'],
      [three.id, true, null],
    ])
    expect(await admin(`SELECT "workerId", "stationId", "deviceId", "createdById"::text AS by FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2`, [one.id, opOf('office', 30)])).toEqual([{ workerId: null, stationId: null, deviceId: null, by: inspector1.id }])
    // The office's report names no maker: another inspector may still check the rest of the order.
    expect(await pressOffice(inspector2, two)).toMatchObject({ released: true })
  })

  it('who may only look, or serves another customer, passes nothing and sees nothing of it', async () => {
    const basket = BASKETS.way[0]!
    expect((await call('viewer', 'POST', passUrl(basket), { clientEventId: press(), points: POINTS })).statusCode).toBe(403)
    expect((await call('otherParty', 'POST', passUrl(basket), { clientEventId: press(), points: POINTS })).statusCode).toBe(404)
    const seen = await ok('viewer', 'GET', '/production/baskets/checks')
    expect((seen.waiting as Json[]).map((row) => row.bundleId)).toContain(basket.id)
    expect(await ok('otherParty', 'GET', '/production/baskets/checks')).toMatchObject({ waiting: [], notGood: [], released: [] })
  })

  it('the lists: what waits, and what was released with the quick undo open only on one\'s own', async () => {
    const lists = await checkLists(inspector1.browser)
    const own = (lists.released as Json[]).find((row) => row.bundleId === BASKETS.office[1]!.id)
    expect(own).toMatchObject({ code: BASKETS.office[1]!.code, size: '50', garments: 1, undo: true })
    expect((lists.released as Json[]).find((row) => row.bundleId === BASKETS.office[2]!.id)).toMatchObject({ undo: false })
    const board = await as(inspector1.browser, 'GET', '/production/baskets/board')
    const cards = [...board.columns.flatMap((column: Json) => column.baskets ?? column.cards ?? []), ...board.readyToShip, ...board.elsewhere] as Json[]
    expect(cards.find((card) => card.bundleId === BASKETS.office[1]!.id)).toMatchObject({ qualityDone: true, qualitySkipped: null, waitsRelease: false })
  })
})

// ---- started without a garment label ---------------------------------------------------------------------------------------------------

/** The order was started with a revision that names no garment label: neither names one, for good (the database keeps them the same). */
const revisionLabel = { id: '', label: '' }
async function withoutLabel(name: Orders) {
  const [revision] = await admin<{ id: string; label: string | null }>('SELECT r.id::text, r."labelTemplateId"::text AS label FROM "WorkOrder" w JOIN "StyleRevision" r ON r.id = w."styleRevisionId" WHERE w.id = $1', [WO[name].id])
  Object.assign(revisionLabel, revision)
  await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET "labelTemplateId" = NULL WHERE id = '${WO[name].id}'; UPDATE "StyleRevision" SET "labelTemplateId" = NULL WHERE id = '${revision!.id}'; COMMIT;`)
}
const withLabelAgain = () => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StyleRevision" SET "labelTemplateId" = '${revisionLabel.label}' WHERE id = '${revisionLabel.id}'; COMMIT;`)

describe('an order that was started without a garment label: every release has an end, with a reason', () => {
  const REASON = 'The label is on the garment already.'
  const WITHOUT = { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const LABELS = expect.objectContaining({ code: 'LABELS', pass: 'GARMENT_LABELS_OUTSIDE', label: 'NO_TEMPLATE' })
  let first: Json
  let second: Json
  let third: Json
  let fourth: Json
  const overriddenOf = async (releaseId: string) =>
    (await admin<{ overridden: Json }>(`SELECT after->'overridden' AS overridden FROM "AuditLog" WHERE "recordType" = 'QualityRelease' AND "recordId" = $1`, [releaseId]))[0]?.overridden
  const checkOf = async (basket: Json) => (await inspectionsOf(basket))[0]!.id as string

  beforeAll(async () => {
    await addLot('BARE', ['H15'])
    await sewnOrder('bare', await salesOrderLine(14, 'SO-BARE'), 3, 'H15', { size52: 1 })
    // Print lets a new factory start with a revision that names no label, with a reason: the order then has none, for good.
    await withoutLabel('bare')
    const ofSize = (size: string) => BASKETS.bare.filter((basket) => basket.size === size)
    ;[first, third, fourth] = ofSize('50') as [Json, Json, Json]
    second = ofSize('52')[0]!
  }, 120_000)
  afterAll(withLabelAgain)

  // The normal order of work: every piece is checked, one after the other; then they are released.
  it('three baskets are checked: each says before the check that its label is missing, is signed, and waits', async () => {
    expect((await basketRead(bench, first)).check.rights.waits).toEqual([LABELS])
    for (const basket of [first, third]) {
      await tickAll(basket)
      expect(await pressBench(basket)).toMatchObject({ released: false, waits: [LABELS] })
    }
    expect(await pressOffice(inspector1, second)).toMatchObject({ released: false, waits: [LABELS] })
    // The record of the check says what is not there, whatever was ticked.
    for (const basket of [first, second]) {
      const [record] = await admin<{ checklist: { code: string; ok: boolean | null; note: string | null }[] }>('SELECT checklist FROM "Inspection" WHERE id = $1', [await checkOf(basket)])
      expect(record!.checklist.filter((row) => ['SIZE_LABEL', 'CE_MARK', 'CARE_LABEL'].includes(row.code)).map((row) => [row.ok, row.note])).toEqual(Array(3).fill([null, expect.stringContaining('No label')]))
      expect(record!.checklist.find((row) => row.code === 'ZIPS')!.ok).toBe(true)
    }
    // The phone says that it is not released, why, and that this person may release it with a reason.
    expect((await basketRead(bench, first)).check.standing).toMatchObject({ release: null, waits: [LABELS], mayRelease: true })
  })

  it('without a reason nothing is released: said before the PIN is asked, with the code a reason passes', async () => {
    h.clock.advance(3 * 60_000)
    const bare = await bench.send('POST', passUrl(first), { clientEventId: press() })
    expect([bare.status, pathsOf(bare.body.error)[0]]).toEqual([409, 'override/GARMENT_LABELS_OUTSIDE'])
    expect(await releasesOf(first)).toEqual([])
  })

  it("the first one is released on its check's own page, though newer checks of the order stand, also one of another size", async () => {
    const finalOf = (inspectionId: string) => as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.bare.id}?inspectionId=${inspectionId}`)
    const theirs = await finalOf(await checkOf(first))
    expect(theirs.inspectionId).toBe(await checkOf(first))
    expect(theirs.cells.map((cell: Json) => [cell.size, cell.releasable])).toEqual([['50', 1]])
    expect((await finalOf(await checkOf(second))).cells.map((cell: Json) => [cell.size, cell.releasable])).toEqual([['52', 1]])
    // Asked for no check, the newest one is the answer; it releases garments of its own basket only, so the other size is read against its own check.
    const open = await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.bare.id}`)
    expect([open.inspectionId, open.cells.map((cell: Json) => [cell.size, cell.releasable, cell.inspectionId === open.inspectionId])]).toEqual([await checkOf(second), [['50', 1, false], ['52', 1, true]]])
    await stepped(inspector2)
    const released = await inspector2.browser.post('/quality/releases', { inspectionId: await checkOf(first), workOrderSizeId: cellOf('bare'), quantity: 1, ...WITHOUT })
    expect(released.status, JSON.stringify(released.body)).toBe(201)
    expect(await releasesOf(first)).toEqual([expect.objectContaining({ user: inspector2.id, quantity: 1 })])
  })

  it('the second one on Quality check in the office, the third one from the phone, each with its reason; the records keep it', async () => {
    const office = await pressOffice(inspector1, second, WITHOUT)
    expect(office).toMatchObject({ released: true, resumed: true, waits: [], labels: { printed: 0 } })
    const phone = await pressBench(third, WITHOUT)
    expect(phone).toMatchObject({ released: true, resumed: true, waits: [] })
    for (const answer of [office, phone]) expect(await overriddenOf(answer.release.id)).toEqual({ codes: ['GARMENT_LABELS_OUTSIDE'], reason: REASON })
  })

  it('checked and released in one press, with the reason', async () => {
    await tickAll(fourth)
    expect(await pressBench(fourth, WITHOUT)).toMatchObject({ released: true, resumed: false, waits: [] })
    expect(await releasesOf(fourth)).toHaveLength(1)
    expect(await labelsOf('bare')).toBe(0)
  })

  it('"it is on the garment already": none of them is owed a label, and the reason stands on the order; the quick undo takes it back', async () => {
    const read = await owedOf({ workOrderId: WO.bare.id })
    expect(read.total).toBe(0)
    const notes = (read.lines as Json[]).flatMap((line) => line.elsewhere as Json[])
    expect(notes.map((note) => [note.quantity, note.reason])).toEqual(Array.from({ length: 4 }, () => [1, REASON]))
    const release = (await releasesOf(fourth))[0]!
    await as(bench, 'POST', `/production/baskets/${fourth.id}/release/undo`, { clientEventId: press(), releaseId: release.id }, 201)
    // Released again for another reason: now the label is owed.
    expect(await pressBench(fourth, { override: { reason: 'The label goes on before it leaves.', codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true, labels: { printed: 0 } })
    const later = await owedOf({ workOrderId: WO.bare.id })
    expect([later.total, (later.lines as Json[]).flatMap((line) => line.elsewhere as Json[]).length]).toEqual([1, 3])
  })

  it('taken back by the office: what was said of its label goes with it, and the garments that come after are asked for theirs', async () => {
    const release = (await releasesOf(third)).at(-1)!
    await ok('reverser', 'POST', `/quality/releases/${release.id}/reverse`, { quantity: 1, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened on the table (made up).' }, 201)
    const { total, lines } = await owedOf({ workOrderId: WO.bare.id })
    // The first one and the one of the other size keep their word; the fourth is owed its label still.
    expect([total, (lines as Json[]).flatMap((line) => line.elsewhere as Json[]).length]).toEqual([1, 2])
  })

  it('taken back while the order is on hold, by the office and with the quick undo: both go through as before, and the next garments are asked for their label', async () => {
    const orderIs = (set: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET ${set} WHERE id = '${WO.bare.id}'; COMMIT;`)
    const notes = async () => ((await owedOf({ workOrderId: WO.bare.id })).lines as Json[]).flatMap((line) => line.elsewhere as Json[]).length
    expect(await notes()).toBe(2)
    const [state] = await admin<{ status: string }>('SELECT status::text FROM "WorkOrder" WHERE id = $1', [WO.bare.id])
    await orderIs(`status = 'ON_HOLD', "heldFromStatus" = '${state!.status}', "holdReason" = 'A seam opened (made up)'`)
    try {
      await ok('reverser', 'POST', `/quality/releases/${(await releasesOf(second)).at(-1)!.id}/reverse`, { quantity: 1, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened on the table (made up).' }, 201)
      expect(await notes()).toBe(1)
      const own = (await releasesOf(first)).at(-1)!
      const undone = await inspector2.browser.post(`/production/baskets/${first.id}/release/undo`, { clientEventId: press(), releaseId: own.id })
      expect(undone.status, JSON.stringify(undone.body)).toBe(201)
      expect(await notes()).toBe(0)
    } finally {
      await orderIs(`status = '${state!.status}', "heldFromStatus" = NULL, "holdReason" = NULL`)
    }
    // Checked again without a word of a label: the press asks for one.
    const asked = await inspector2.browser.post(passUrl(first), { clientEventId: press(), points: POINTS })
    expect([asked.status, asked.body.released ?? pathsOf(asked.body.error)[0]]).toEqual(asked.status === 201 ? [201, false] : [409, 'override/GARMENT_LABELS_OUTSIDE'])
    expect(((await basketRead(bench, first)).check.standing ?? (await basketRead(bench, first)).check.rights).waits).toEqual([LABELS])
  })

  it('an order from before labels were counted here: nothing of it is still to print, in the house or gone; what is released from then on is', async () => {
    await countedFromNow('bare')
    expect(await owedOf({ workOrderId: WO.bare.id })).toEqual({ total: 0, toLook: 0, lines: [] })
    expect(((await owedOf({ companyId: A.companyA })).lines as Json[]).filter((line) => line.workOrder.id === WO.bare.id)).toEqual([])
    // An old garment taken back later does not lower what a new one is owed.
    const release = (await releasesOf(fourth)).at(-1)!
    await as(bench, 'POST', `/production/baskets/${fourth.id}/release/undo`, { clientEventId: press(), releaseId: release.id }, 201)
    expect(await pressBench(fourth, { override: { reason: 'The label goes on before it leaves.', codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true })
    expect((await owedOf({ workOrderId: WO.bare.id })).total).toBe(1)
  })
})

describe('a label that cannot print is no dead end: the screen says why before the press, and a reason passes it', () => {
  const REASON = 'The label goes on before it leaves.'
  const WITHOUT = { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } }
  /** The one wait of a basket, as a screen reads it: why there is no label, with its facts, and the code a reason passes it with. */
  const stuck = (label: string, why: Json | null) => [expect.objectContaining({ code: 'LABELS', pass: 'GARMENT_LABELS_OUTSIDE', label, labelWhy: why })]
  const NOTHING = { size: null, scaleId: null, profileId: null, again: null, lacks: [], open: [], languages: [], parts: [], materials: [], printer: null, label: null }
  const measures = (value: Json | null) => admin(`UPDATE "Size" s SET "bodyMeasures" = $2 FROM "Style" y WHERE y.id = $1 AND s."scaleId" = y."sizeScaleId" AND s.code = '50'`, [A.style, value === null ? null : JSON.stringify(value)])
  const printerIs = (set: string) => admin(`UPDATE "Printer" SET ${set} WHERE id = $1`, [A.printer])
  let usual: Json
  let scale: string

  beforeAll(async () => {
    ;({ m: usual, scale } = (await admin<{ m: Json; scale: string }>(`SELECT s."bodyMeasures" AS m, s."scaleId"::text AS scale FROM "Size" s JOIN "Style" y ON y."sizeScaleId" = s."scaleId" WHERE y.id = $1 AND s.code = '50'`, [A.style]))[0]!)
    await addLot('STUCK', ['H16'])
    await sewnOrder('stuck', await salesOrderLine(14, 'SO-STUCK'), 4, 'H16')
  }, 120_000)
  afterAll(async () => {
    await measures(usual)
    await printerIs(`status = 'ACTIVE', "labelHeightMm" = 100`)
  })

  it('a size that says no body measures: said before the check, after it, and at the press; the phone and the office release with a reason', async () => {
    await measures(null)
    const [phone, desk] = BASKETS.stuck as [Json, Json]
    const waits = stuck('NO_MEASURES', { ...NOTHING, size: '50', scaleId: scale })
    expect((await basketRead(bench, phone)).check.rights.waits).toEqual(waits)
    // A measure with one end only is not "no measure": the end that is missing is named.
    await measures({ chest: { min: '98', max: null, unit: 'cm' } })
    expect((await basketRead(bench, phone)).check.rights.waits).toEqual(stuck('NO_MEASURES', { ...NOTHING, size: '50', scaleId: scale, open: [{ point: 'chest', missing: 'max' }] }))
    await measures(null)
    await tickAll(phone)
    expect(await pressBench(phone)).toMatchObject({ released: false, waits })
    // The check stands and its page offers the way out: this person may release it, with a reason.
    expect((await basketRead(bench, phone)).check.standing).toMatchObject({ release: null, waits, mayRelease: true })
    // Without the reason the press says which one it needs, before the PIN is asked; never a refusal that names no way.
    h.clock.advance(3 * 60_000)
    const bare = await bench.send('POST', passUrl(phone), { clientEventId: press() })
    expect([bare.status, pathsOf(bare.body.error)[0]]).toEqual([409, 'override/GARMENT_LABELS_OUTSIDE'])
    expect(await pressBench(phone, WITHOUT)).toMatchObject({ released: true, resumed: true, waits: [], labels: { printed: 0 } })
    expect(await pressOffice(inspector1, desk, WITHOUT)).toMatchObject({ released: true, waits: [], labels: { printed: 0 } })
    await measures(usual)
  })

  it('a printer whose labels are smaller: the printer and both sizes are named; no printer at all is said as that', async () => {
    const basket = BASKETS.stuck[2]!
    await printerIs('"labelHeightMm" = 50')
    const small = stuck('PRINTER_TOO_SMALL', { ...NOTHING, printer: { id: A.printer, code: 'LBL-CO', widthMm: 100, heightMm: 50 }, label: { widthMm: '50', heightMm: '80' } })
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual(small)
    await printerIs(`status = 'PAUSED'`)
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual(stuck('NO_PRINTER', null))
    await printerIs(`status = 'ACTIVE', "labelHeightMm" = 100`)
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([])
    // A narrow label, whose bars have room in the fine steps of one printer and not in the coarse ones of the other.
    const [label] = await admin<{ id: string; w: string; h: string; number: string }>(`SELECT l.id::text AS id, l."widthMm"::text AS w, l."heightMm"::text AS h, o."batchNumber" AS number FROM "LabelTemplate" l JOIN "WorkOrder" o ON o."labelTemplateId" = l.id WHERE o.id = $1`, [WO.stuck.id])
    const labelIs = (widthMm: string, heightMm: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "LabelTemplate" SET "widthMm" = ${widthMm}, "heightMm" = ${heightMm} WHERE id = '${label!.id}'; COMMIT;`)
    const modules = (label!.number.length + 2) * 11 + 13
    const other = newId()
    try {
      await labelIs(String(Math.ceil(modules * 0.147) + 5), '200')
      await printerIs('dpi = 300, "labelHeightMm" = 200')
      // The only printer cannot print it: said before the check, not after the signature.
      expect((await basketRead(bench, basket)).check.rights.waits).toEqual(stuck('NO_ROOM', NOTHING))
      // Another one can: the press takes that one, though the first printed this site's last labels.
      await admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") SELECT $1, "tenantId", "companyId", "siteId", 'LBL-CO-2', 'Made-up second label printer', kind, relay, 'test-second:9100', 203, "labelWidthMm", 200 FROM "Printer" WHERE id = $2`, [other, A.printer])
      expect((await basketRead(bench, basket)).check.rights.waits).toEqual([])
      await tickAll(basket)
      // Its own label, and those of the two pieces of this size that went without one: they can still go on before the goods leave.
      expect(await pressBench(basket)).toMatchObject({ released: true, waits: [], labels: { printed: 3, problem: null } })
      expect(await admin(`SELECT sum(copies)::int AS labels FROM "PrintJob" WHERE "printerId" = $1`, [other])).toEqual([{ labels: 3 }])
    } finally {
      await labelIs(label!.w, label!.h)
      await printerIs('dpi = 203, "labelHeightMm" = 100')
      await admin(`UPDATE "Printer" SET status = 'ARCHIVED' WHERE id = $1`, [other])
    }
  })
})

describe('a change to the approved type that waits for its answer: no reason passes it, on no page', () => {
  const WITHOUT = { override: { reason: 'The label goes on before it leaves.', codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const HELD = [expect.objectContaining({ code: 'LABELS', label: 'CERTIFICATE', pass: null, message: expect.stringContaining('certificate') })]
  const reviewId = newId()
  const printerIs = (status: string) => admin(`UPDATE "Printer" SET status = '${status}' WHERE id = $1`, [A.printer])
  let basket: Json

  beforeAll(async () => {
    basket = BASKETS.stuck[3]!
    const revisionId = (await admin<{ r: string }>('SELECT "styleRevisionId"::text AS r FROM "WorkOrder" WHERE id = $1', [WO.stuck.id]))[0]!.r
    const certificateId = (await admin<{ c: string }>(`SELECT c."certificateId"::text AS c FROM "CertificateCoverage" c JOIN "Certificate" x ON x.id = c."certificateId" WHERE c."styleId" = $1 AND x.status = 'VALID' LIMIT 1`, [A.style]))[0]!.c
    // Another protector went into the garment, and nobody has looked at the certificate since: a fixture, not a path of the app.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "TypeChangeReview" (id, "tenantId", "styleId", "revisionId", "certificateId", changes, status) VALUES ('${reviewId}', '${A.tenant}', '${A.style}', '${revisionId}', '${certificateId}', '[]', 'OPEN'); COMMIT;`)
  })
  afterAll(async () => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "TypeChangeReview" WHERE id = '${reviewId}'; COMMIT;`)
    await printerIs('ACTIVE')
  })

  it('the quick check: said before the check; signed with the reason, nothing is released', async () => {
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual(HELD)
    await tickAll(basket)
    expect(await pressBench(basket, WITHOUT)).toMatchObject({ released: false, release: null, waits: HELD })
    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: HELD, mayRelease: false })
    for (const [person, body] of [[bench, WITHOUT], [inspector1.browser, { ...WITHOUT, points: POINTS }]] as const) {
      if (person !== bench) await stepped(inspector1)
      const refused = await person.send('POST', passUrl(basket), { clientEventId: press(), ...body })
      expect([refused.status, checksOf(refused.body.error)]).toEqual([409, ['LABELS']])
    }
    expect(await releasesOf(basket)).toEqual([])
  })

  it('a printer that is away, or an order without a label, does not hide it', async () => {
    await printerIs('PAUSED')
    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: HELD, mayRelease: false })
    await withoutLabel('stuck')
    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: HELD, mayRelease: false })
    await withLabelAgain()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET "labelTemplateId" = '${revisionLabel.label}' WHERE id = '${WO.stuck.id}'; COMMIT;`)
  })

  it("the check's own page: refused with the same words", async () => {
    await stepped(inspector2)
    const refused = await inspector2.browser.post('/quality/releases', { inspectionId: (await inspectionsOf(basket))[0]!.id, workOrderSizeId: cellOf('stuck'), quantity: 1, ...WITHOUT })
    expect([refused.status, checksOf(refused.body.error)]).toEqual([409, ['LABELS']])
    expect(refused.body.error.message).toContain('certificate')
    expect(await releasesOf(basket)).toEqual([])
  })

  it('everybody who looks reads the same reason, before anybody presses: the release, the product, Today of who answers, the order; answered, it is gone everywhere', async () => {
    const certificateId = (await admin<{ c: string }>('SELECT "certificateId"::text AS c FROM "TypeChangeReview" WHERE id = $1', [reviewId]))[0]!.c
    const inspectionId = (await inspectionsOf(basket))[0]!.id
    // The release window: the label and the certificate both say what waits; never "Done", never "no certificate".
    const checks = async () => {
      const answer = await inspector2.browser.get(`/quality/final/work-orders/${WO.stuck.id}?inspectionId=${inspectionId}`)
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      const cells = answer.body.cells as Json[]
      return Object.fromEntries((cells.find((cell) => cell.workOrderSizeId === cellOf('stuck')) ?? cells[0]!).checks.map((check: Json) => [check.code, check]))
    }
    const open = await checks()
    for (const code of ['LABELS', 'CERTIFICATE']) expect(open[code], code).toMatchObject({ state: 'OPEN', message: expect.stringMatching(/changes what certificate .* covers, and nobody checked it yet/), messageIt: expect.stringContaining('nessuno l’ha ancora controllata') })
    await stepped(inspector2)
    const refused = await inspector2.browser.post('/quality/releases', { inspectionId, workOrderSizeId: cellOf('stuck'), quantity: 1 })
    expect(refused.body.error.message).toMatch(/^The garment label of .* is not printed yet: Version \d+ changes the type certificate/)
    expect(JSON.stringify(refused.body.error)).not.toContain('No valid certificate')
    // The product's own checks, and Today of who keeps the certificates: the certificate where it is answered, with the basket that lies still.
    const blockers = async () => ((await ok('keeper', 'GET', `/product/styles/${A.style}/compliance`)).compliance.blockers as Json[]).map((check) => check.code)
    const today = async (session = 'certifier') => ((await ok(session, 'GET', '/home/today')).items as Json[]).filter((item) => JSON.stringify(item.words).includes('CERTIFICATE_CHECK')).map((item) => [item.kind, item.record.type, item.record.id, item.words.blocks.params.baskets])
    expect(await blockers()).toContain('CERTIFICATE_CHECK')
    // One row, of who may answer and of nobody else: not a second one about the product.
    expect(await today()).toEqual([['PAPER_MISSING', 'Certificate', certificateId, expect.stringContaining(basket.code)]])
    expect(await today('keeper')).toEqual([])
    // The order these pieces are for.
    const [order] = await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cellOf('stuck')])
    const waits = async (session = 'starter') => (await ok(session, 'GET', `/sales/orders/${order!.id}/production?parts=headline`)).headline.certificateWaits as Json[]
    expect(await waits()).toEqual([{ words: { en: expect.stringMatching(/changes what its certificate covers, and nobody checked it yet/), it: expect.stringContaining('nessuno') }, certificateId: null, refused: false }])
    // The number and the way there only for who may read certificates.
    const [certificate] = await admin<{ number: string }>('SELECT number FROM "Certificate" WHERE id = $1', [certificateId])
    expect(await waits('certified')).toEqual([{ words: { en: expect.stringContaining(certificate!.number), it: expect.any(String) }, certificateId, refused: false }])
    // The version has a question at another certificate too (another colour, another customer), which covers nothing of this order: the order says nothing of it.
    const other = newId()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "Certificate" SELECT (jsonb_populate_record(c, jsonb_build_object('id', '${other}', 'number', 'MADE-UP-OTHER'))).* FROM "Certificate" c WHERE id = '${certificateId}'; INSERT INTO "TypeChangeReview" (id, "tenantId", "styleId", "revisionId", "certificateId", changes, status) SELECT '${newId()}', "tenantId", "styleId", "revisionId", '${other}', changes, 'OPEN' FROM "TypeChangeReview" WHERE id = '${reviewId}'; COMMIT;`)
    expect([(await waits('certified')).map((wait) => wait.certificateId), (await today()).map((row) => row[2])]).toEqual([[certificateId], [certificateId]])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "TypeChangeReview" WHERE "certificateId" = '${other}'; DELETE FROM "Certificate" WHERE id = '${other}'; COMMIT;`)
    // The answer was no: nobody is asked any more. A certificate for this version is missing, and Today says that.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "TypeChangeReview" SET status = 'REFUSED' WHERE id = '${reviewId}'; COMMIT;`)
    expect(await today()).toEqual([])
    const missing = ((await ok('certifier', 'GET', '/home/today')).items as Json[]).filter((item) => item.words.sentence.key === 'PAPER_MISSING.CERTIFICATE').map((item) => [item.record.type, item.record.id, item.words.blocks.params.baskets])
    expect(missing).toEqual([['Style', A.style, expect.stringContaining(basket.code)]])
    expect(await waits()).toEqual([{ words: { en: expect.stringContaining('its certificate does not cover version'), it: expect.any(String) }, certificateId: null, refused: true }])
    expect((await checks()).CERTIFICATE).toMatchObject({ state: 'OPEN', fix: expect.stringContaining('adds a certificate') })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "TypeChangeReview" SET status = 'NOT_NEEDED' WHERE id = '${reviewId}'; COMMIT;`)
    expect([(await blockers()).includes('CERTIFICATE_CHECK'), await today(), await waits()]).toEqual([false, [], []])
    expect((await checks()).CERTIFICATE).toMatchObject({ state: 'OK' })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "TypeChangeReview" SET status = 'OPEN' WHERE id = '${reviewId}'; COMMIT;`)
    // It stands there from the day the order is in work, before one piece lies finished for it: said quietly, once for all orders of this version here.
    const lying = (await admin<{ id: string }>(`SELECT id::text FROM "Inspection" i WHERE status = 'PASSED' AND "bundleId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "QualityRelease" r WHERE r."inspectionId" = i.id)`)).map((row) => `'${row.id}'`).join(', ')
    const passed = (status: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Inspection" SET status = '${status}' WHERE id IN (${lying}); COMMIT;`)
    await passed('OPEN')
    const asked = async () => ((await ok('certifier', 'GET', '/home/today')).items as Json[]).filter((item) => item.words.sentence.key === 'PAPER_MISSING.CERTIFICATE_CHECK')
    const early = await asked()
    // Every order of this version is completed while baskets still wait for their check: the question stays until none is left to release.
    const orders = (await admin<{ id: string; status: string }>(`SELECT id::text, status::text FROM "WorkOrder" WHERE "styleRevisionId" = (SELECT "revisionId" FROM "TypeChangeReview" WHERE id = $1)`, [reviewId])).filter((row) => !['CLOSED', 'CANCELLED'].includes(row.status))
    const baskets = (await admin<{ id: string }>(`SELECT id::text FROM "Bundle" WHERE status = 'ACTIVE' AND "workOrderId" = ANY($1::uuid[])`, [orders.map((row) => row.id)])).map((row) => `'${row.id}'`).join(', ')
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET status = 'COMPLETED' WHERE id IN (${orders.map((row) => `'${row.id}'`).join(', ')}); COMMIT;`)
    const completed = await asked()
    // A repair has its label already, and no final check releases it: it asks nothing.
    const kinds = new Map((await admin<{ id: string; kind: string }>(`SELECT id::text, kind::text FROM "WorkOrder" WHERE id = ANY($1::uuid[])`, [orders.map((row) => row.id)])).map((row) => [row.id, row.kind]))
    const kindIs = (kindOf: (id: string) => string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${orders.map((row) => `UPDATE "WorkOrder" SET kind = '${kindOf(row.id)}' WHERE id = '${row.id}'`).join('; ')}; COMMIT;`)
    await kindIs(() => 'REPAIR')
    const repairs = await asked()
    await kindIs((id) => kinds.get(id)!)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Bundle" SET status = 'VOID' WHERE id IN (${baskets}); COMMIT;`)
    const none = await asked()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Bundle" SET status = 'ACTIVE' WHERE id IN (${baskets}); ${orders.map((row) => `UPDATE "WorkOrder" SET status = '${row.status}' WHERE id = '${row.id}'`).join('; ')}; COMMIT;`)
    await passed('PASSED')
    expect([completed.map((item) => item.record.id), repairs, none]).toEqual([[certificateId], [], []])
    expect(early.map((item) => [item.record.id, item.severity, item.words.blocks.key])).toEqual([[certificateId, 'MEDIUM', 'PAPER_MISSING.CERTIFICATE_CHECK.blocks']])
  })

  it('the first press after the upgrade prints the label of its own garment, and none for the old ones', async () => {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "TypeChangeReview" WHERE id = '${reviewId}'; COMMIT;`)
    await printerIs('ACTIVE')
    // Three garments of before: with their three labels, then as if none had ever been printed here. Neither pays for the new one, neither gets one now.
    const [old] = await admin<{ id: string }>(`SELECT id::text FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = $1 AND kind = 'PRINT'`, [cellOf('stuck')])
    await countedFromNow('stuck')
    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: [], mayRelease: true })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = '${cellOf('stuck')}' AND id <> '${old!.id}'; COMMIT;`)
    expect(await pressBench(basket)).toMatchObject({ released: true, labels: { printed: 1, problem: null } })
    expect((await owedOf({ workOrderId: WO.stuck.id })).total).toBe(0)
  })
})

describe('a label is on the basket it was printed for', () => {
  const REASON = 'The label goes on before it leaves.'
  let bare: Json
  let ahead: Json
  const row = (extra: string, bundleId: string, cell: string) =>
    `INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "createdAt", "bundleId"${extra ? ', reason' : ''}) SELECT '${newId()}', w."tenantId", w."companyId", w."siteId", w.id, '${cell}', '${extra ? 'MISSING' : 'PRINT'}', 'BATCH', 1, w."batchNumber", '${new Date(h.clock.now().getTime() - 60_000).toISOString()}', '${bundleId}'${extra ? `, '${extra}'` : ''} FROM "WorkOrder" w WHERE w.id = '${WO.ahead.id}'`

  beforeAll(async () => {
    await addLot('AHEAD', ['H21'])
    await sewnOrder('ahead', await salesOrderLine(13, 'SO-AHEAD'), 2, 'H21', { size52: 1 })
    ;[bare, ahead] = BASKETS.ahead.filter((basket) => basket.size === '50') as [Json, Json]
    // The label of the second basket was printed ahead; it still waits.
    await admin(row('', ahead.id, cellOf('ahead')))
  }, 120_000)
  afterAll(() => admin(`UPDATE "Printer" SET status = 'ACTIVE' WHERE id = $1`, [A.printer]))

  it('the label of a basket that waits does not hide that another one has none: it is asked for, and owed after the release', async () => {
    await admin(`UPDATE "Printer" SET status = 'PAUSED' WHERE id = $1`, [A.printer])
    expect((await basketRead(bench, ahead)).check.rights.waits).toEqual([])
    expect((await basketRead(bench, bare)).check.rights.waits).toEqual([expect.objectContaining({ code: 'LABELS', label: 'NO_PRINTER' })])
    await tickAll(bare)
    expect(await pressBench(bare, { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true, labels: { printed: 0 } })
    expect([(await owedOf({ workOrderId: WO.ahead.id })).total, (await owedOf({ bundleId: bare.id })).total, (await owedOf({ bundleId: ahead.id })).total]).toEqual([1, 1, 0])
    // The other one has its own label: it waits for nobody else's.
    expect((await basketRead(bench, ahead)).check.rights.waits).toEqual([])
  })

  it('the second one is released with its own label, and the same press prints the one that the first is owed', async () => {
    await admin(`UPDATE "Printer" SET status = 'ACTIVE' WHERE id = $1`, [A.printer])
    await tickAll(ahead)
    expect(await pressBench(ahead)).toMatchObject({ released: true, labels: { printed: 1, problem: null } })
    expect(await printedFor('ahead')).toEqual([bare.id, ahead.id].sort())
    expect((await owedOf({ workOrderId: WO.ahead.id })).total).toBe(0)
  })

  it('nobody looked at a label that was not there: its points are "not on this garment", and one press says later that it is on and good', async () => {
    const pointsOf = async (basket: Json) => {
      const [check] = await admin<{ checklist: Json }>('SELECT i.checklist FROM "Inspection" i WHERE i."bundleId" = $1 ORDER BY i."createdAt" DESC LIMIT 1', [basket.id])
      return Object.fromEntries((Array.isArray(check!.checklist) ? check!.checklist : check!.checklist.answers).map((answer: Json) => [answer.code, answer.ok]))
    }
    // Every tile was ticked "good" at both; the first one had no label then.
    expect(await pointsOf(bare)).toMatchObject({ CE_MARK: null, SIZE_LABEL: null, CARE_LABEL: null, ZIPS: true, ARMOUR_FITTED: true })
    expect(await pointsOf(ahead)).toMatchObject({ CE_MARK: true, SIZE_LABEL: true, ZIPS: true })
    // Its label is printed now: this one is to be looked at, the other one was.
    const cell = { workOrderSizeId: cellOf('ahead') }
    const lineOf = async (on: Json = { workOrderId: WO.ahead.id }) => (await owedOf(on)).lines.find((line: Json) => line.workOrderSizeId === cell.workOrderSizeId) as Json | undefined
    expect(await lineOf()).toMatchObject({ owed: 0, toLook: 1, looked: [], may: { look: true } })
    expect([(await lineOf({ bundleId: bare.id }))?.toLook, await lineOf({ bundleId: ahead.id })]).toEqual([1, undefined])
    // Nobody signs more, or less, than what stood on the card.
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...cell, quantity: 2 }, 409)
    const said = await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...cell, quantity: 1 }, 200)
    expect(said).toMatchObject({ quantity: 1 })
    expect(await lineOf()).toMatchObject({ toLook: 0, looked: [{ at: said.at, quantity: 1 }] })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...cell, quantity: 1 }, 409)
    // Taken back, and said again at the bench: no code is asked for a look.
    expect(await as(inspector1.browser, 'POST', '/production/serials/owed/looked/undo', { ...cell, at: said.at }, 200)).toEqual({ quantity: 1 })
    expect(await lineOf()).toMatchObject({ toLook: 1, looked: [] })
    await as(bench, 'POST', '/production/serials/owed/looked', { ...cell, bundleId: ahead.id, quantity: 1 }, 409, freshKey())
    expect(await as(bench, 'POST', '/production/serials/owed/looked', { ...cell, bundleId: bare.id, quantity: 1 }, 200, freshKey())).toMatchObject({ quantity: 1 })
    // While quality holds the order nothing is said of its labels.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET status = 'ON_HOLD', "heldFromStatus" = 'IN_PROGRESS', "holdReason" = 'Seed hold', "heldAt" = now() WHERE id = '${WO.ahead.id}'; COMMIT;`)
    const [now] = (await lineOf())!.looked as Json[]
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked/undo', { ...cell, at: now!.at }, 409)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET status = 'IN_PROGRESS', "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = '${WO.ahead.id}'; COMMIT;`)
    // It counts no label: nothing is owed more or less.
    expect((await owedOf({ workOrderId: WO.ahead.id })).total).toBe(0)
  })

  it('a garment that goes off into a basket of its own takes its label along', async () => {
    await addLot('PARTED', ['H24'])
    await sewnOrder('parted', await salesOrderLine(14, 'SO-PARTED'), 4, 'H24', { bundleSize: 2 })
    const whole = BASKETS.parted[0]!
    await admin(`INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "bundleId") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, $2, 'PRINT', 'BATCH', 2, w."batchNumber", $3 FROM "WorkOrder" w WHERE w.id = $4`, [newId(), cellOf('parted'), whole.id, WO.parted.id])
    const off = await call('sew1', 'POST', `/production/bundles/${whole.id}/split`, { quantity: 1, reason: 'REWORK', printerId: null }, freshKey())
    expect(off.statusCode, off.body).toBe(201)
    const asks = (basketId: string) => h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => labelsAfter(client as never, cellOf('parted'), { basketId, garments: 1 }))
    expect([await asks(off.json().bundle.id), await asks(whole.id)]).toEqual([{ lacks: 0, owed: 0 }, { lacks: 0, owed: 0 }])
    // Two garments were released without saying of which basket: they take both labels in the count of the size. This basket has its
    // own on it all the same, and is asked for none; what is missing is said of the size.
    const lot = newId()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO "QualityRelease" SELECT (jsonb_populate_record(q, jsonb_build_object('id', '${lot}', 'number', 'T-LOT', 'workOrderId', '${WO.parted.id}', 'workOrderSizeId', '${cellOf('parted')}', 'bundleId', NULL, 'quantity', 2, 'releasedAt', now()))).* FROM "QualityRelease" q LIMIT 1; COMMIT;`)
    const asked = [await asks(off.json().bundle.id), (await asks(whole.id)).lacks]
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "QualityRelease" WHERE id = '${lot}'; COMMIT;`)
    expect(asked).toEqual([{ lacks: 0, owed: 1 }, 0])
  })

  it('a basket with SOME labels: who takes garments off says how many of them have theirs, and only then', async () => {
    const basket = BASKETS.parted[1]!
    await admin(`INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "bundleId") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, $2, 'PRINT', 'BATCH', 1, w."batchNumber", $3 FROM "WorkOrder" w WHERE w.id = $4`, [newId(), cellOf('parted'), basket.id, WO.parted.id])
    const off = (body: Json) => call('sew1', 'POST', `/production/bundles/${basket.id}/split`, { quantity: 1, reason: 'REWORK', printerId: null, asksLabels: true, ...body }, freshKey())
    const asked = await off({})
    expect([asked.statusCode, asked.json().error.issues[0].path]).toEqual([409, 'refusal/LABELS_AT_SPLIT'])
    const made = await off({ labelled: 1 })
    expect(made.statusCode, made.body).toBe(201)
    const asks = (basketId: string) => h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => labelsAfter(client as never, cellOf('parted'), { basketId, garments: 1 }))
    // The label went with the garment that has it; the one that stays has none, and is asked for it.
    expect([(await asks(made.json().bundle.id)).lacks, (await asks(basket.id)).lacks]).toEqual([0, 1])
  })

  it('the database takes no basket of another size', async () => {
    const other = BASKETS.ahead.find((basket) => basket.size === '52')!
    await expect(admin(row('Made up', other.id, cellOf('ahead')))).rejects.toThrow(/of another size/)
  })
})

describe('a part that is split off stands where its basket stands', () => {
  /** Where a basket stands: on its page, in the office's board, and whether it is said to have come back, with the words. */
  const everyRow = (node: unknown): Json[] => (Array.isArray(node) ? node.flatMap(everyRow) : node !== null && typeof node === 'object' ? [...('bundleId' in node ? [node as Json] : []), ...Object.values(node).flatMap(everyRow)] : [])
  const seen = async (basket: Json): Promise<Json> => {
    const page = await basketRead(bench, basket)
    const row = everyRow(await ok('planner', 'GET', '/production/baskets/board')).find((one) => one.bundleId === basket.id)
    const track = (await ok('tracker', 'GET', `/production/bundles/${basket.id}`)) as Json
    return { page: page.place.operationId, board: row === undefined ? 'not there' : row.step.operationId, track: (track.progress as Json[]).filter((step) => step.state === 'HERE').map((step) => step.id), came: row?.sentBack ?? null, sentBack: page.sentBack ?? null }
  }
  const split = async (basket: Json): Promise<Json> => {
    const off = await call('leader', 'POST', `/production/bundles/${basket.id}/split`, { quantity: 1, reason: 'HOLD', clientEventId: press() }, freshKey())
    expect(off.statusCode, off.body).toBe(201)
    return off.json().bundle
  }

  beforeAll(async () => {
    await addLot('OFF', ['H61'])
    await sewnOrder('off', await salesOrderLine(18, 'SO-OFF'), 8, 'H61', { bundleSize: 2, untouched: 1 })
  }, 300_000)

  it('by its reports alone, and after it was sent back: on every page, with the reason; one Undo takes both on again', async () => {
    const [waits, back] = BASKETS.off as [Json, Json]
    const [quality, sewing] = [opOf('off', 30), opOf('off', 20)]
    const sent = await leaderMoves('off', back, 20, 'BACK')
    const itsPart = await split(waits)
    const partOfBack = await split(back)
    // (The board says the step as an object with its department: only the step is compared.)
    expect(await seen(waits)).toEqual({ page: quality, board: quality, track: [quality], came: false, sentBack: null })
    expect(await seen(itsPart)).toEqual(await seen(waits))
    expect(await seen(back)).toEqual({ page: sewing, board: sewing, track: [sewing], came: true, sentBack: { note: 'Zips' } })
    expect(await seen(partOfBack)).toEqual(await seen(back))
    // The part of the one that waits is sent back by itself; its basket stays.
    await leaderMoves('off', itsPart, 20, 'BACK')
    expect([(await seen(itsPart)).board, (await seen(waits)).board]).toEqual([sewing, quality])
    // "Sent back" was one act: its Undo takes the basket and its part on again.
    expect(await as(supervisor.browser, 'POST', `/production/baskets/moves/${sent.groupId}/undo`, { clientEventId: press() }, 201, freshKey())).toMatchObject({ undone: 2 })
    expect([await seen(back), await seen(partOfBack)]).toEqual([await seen(waits), await seen(waits)])
  })

  it('the worker who sewed it again did it once: the part it is split into counts nothing for them, also when they begin it anew', async () => {
    const basket = BASKETS.off[2]!
    const day = async (): Promise<Json> => (await ok('sew1', 'GET', '/floor/me/day')).counts
    const begin = async (which: Json) => {
      const clientScanId = press()
      const begun = await call('sew1', 'POST', '/production/terminal/start', { clientScanId, bundleId: which.id, workOrderOperationId: opOf('off', 20) }, clientScanId)
      expect(begun.statusCode, begun.body).toBe(201)
    }
    await leaderMoves('off', basket, 20, 'BACK')
    await begin(basket)
    await report('sew1', 'off', basket, 20)
    const before = await day()
    const part = { ...(await split(basket)), quantity: 1 }
    expect(await day()).toEqual(before)
    await leaderMoves('off', part, 20, 'BACK')
    await begin(part)
    expect(await day()).toEqual({ ...before, started: before.started + 1 })
  })

  it('a step that was taken out of the way of a basket is out of the way of its part', async () => {
    const basket = BASKETS.off[3]!
    await as(supervisor.browser, 'POST', '/production/baskets/route', { bundleIds: [basket.id], edits: [{ kind: 'SKIP', operationId: opOf('off', 10) }], reason: 'NOT_NEEDED' }, 200, freshKey())
    const before = await seen(basket)
    expect(before).toMatchObject({ page: opOf('off', 20), board: opOf('off', 20) })
    expect(await seen(await split(basket))).toEqual(before)
  })
})

describe('a garment made to one person, at the bench', () => {
  const replica = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  const allowed = (style: boolean, covers: string) => replica(`UPDATE "Style" SET "mtmAllowed" = ${style} WHERE id = '${A.style}'; UPDATE "CertificateCoverage" SET "allowsMadeToMeasure" = ${covers} WHERE "styleId" = '${A.style}'`)
  let before: { style: boolean; covers: string[] }

  beforeAll(async () => {
    const [style] = await admin<{ allowed: boolean }>('SELECT "mtmAllowed" AS allowed FROM "Style" WHERE id = $1', [A.style])
    before = { style: style!.allowed, covers: (await admin<{ id: string }>('SELECT id::text FROM "CertificateCoverage" WHERE "styleId" = $1 AND "allowsMadeToMeasure"', [A.style])).map((row) => row.id) }
    await addLot('SUIT', ['H28'])
    await sewnOrder('suit', await salesOrderLine(16, 'SO-SUIT'), 1, 'H28')
    await allowed(true, 'true')
  }, 120_000)
  afterAll(() => allowed(before.style, before.covers.length === 0 ? 'false' : `id IN (${before.covers.map((id) => `'${id}'`).join(', ')})`))

  it('its label prints with the measures it was cut to: they are read before the press, by nobody of the floor', async () => {
    const [size] = await admin<{ m: Record<string, { min: string; max: string }> }>(`SELECT s."bodyMeasures" AS m FROM "Size" s JOIN "Style" y ON y."sizeScaleId" = s."scaleId" WHERE y.id = $1 AND s.code = '50'`, [A.style])
    const cm = (point: string, other: string) => ({ value: size!.m[point] ? String((Number(size!.m[point].min) + Number(size!.m[point].max)) / 2) : other, unit: 'cm' })
    const [record, body] = [newId(), { chest: cm('chest', '100'), waist: cm('waist', '88'), height: cm('height', '179'), sleeve: { value: '64.5', unit: 'cm' } }]
    await admin(
      `INSERT INTO "MeasurementProfile" (id, "tenantId", "partyId", "riderName", "garmentType", revision, measurements, "takenAt", "takenBy", "privacyNoticeRef", "privacyNoticeAt") VALUES ($1, $2, $3, 'Seed Rider', 'SUIT', 1, $4::jsonb, now(), 'Seed fitter', 'seed-notice', now())`,
      [record, A.tenant, A.brand, JSON.stringify(body)],
    )
    await admin(`UPDATE "MeasurementProfile" SET "reviewStatus" = 'CONFIRMED', "reviewedAt" = now(), "reviewedById" = $2 WHERE id = $1`, [record, newId()])
    await replica(`UPDATE "WorkOrder" SET kind = 'MADE_TO_MEASURE' WHERE id = '${WO.suit.id}'; UPDATE "WorkOrderSize" SET "measurementProfileId" = '${record}' WHERE id = '${cellOf('suit')}'`)
    // The floor's own login has no right to a person's measures: a label that asked with it would not print.
    expect(await admin(`SELECT has_table_privilege('factory_floor_runtime', '"MeasurementProfile"', 'SELECT') AS may`)).toEqual([{ may: false }])
    const basket = BASKETS.suit[0]!
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([])
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true, labels: { printed: 1, problem: null } })
    const [job] = await admin<{ zpl: string }>(`SELECT zpl FROM "PrintJob" WHERE "labelKind" = 'GARMENT' AND "recordId" = $1`, [cellOf('suit')])
    expect(job!.zpl).toContain('Made to measure')
    expect(job!.zpl).toContain(`${body.chest.value} cm`)
    expect(job!.zpl).not.toMatch(/Seed Rider|64\.5 cm/)
  })
})

describe('the labels of what leaves: each basket and each shipment answers for its own', () => {
  const REASON = 'The label goes on before it leaves.'
  let [good, bare, waits, last] = [{} as Json, {} as Json, {} as Json, {} as Json]
  const printerIs = (status: 'ACTIVE' | 'PAUSED') => admin(`UPDATE "Printer" SET status = $2::"PrinterStatus" WHERE id = $1`, [A.printer, status])
  const replica = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  /** A made-up shipment with one box; the box names its baskets, but for `unnamed` garments. */
  async function box(baskets: readonly (readonly [Json, number])[], unnamed = 0, name: Orders = 'doors'): Promise<string> {
    const [shipment, parcel] = [newId(), newId()]
    const [from] = await admin<{ line: string; order: string }>('SELECT c."salesOrderLineId" AS line, l."orderId" AS "order" FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cellOf(name)])
    const own = `'${A.tenant}', '${A.siteA1}', '${A.brand}', '${shipment}'`
    await replica(
      [
        `INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, status, "shipTo", "updatedAt") VALUES ('${shipment}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.brand}', '${from!.order}', 'T-${run}-${shipment.slice(-6)}', 'PACKED', '{}', now())`,
        `INSERT INTO "Parcel" (id, "tenantId", "siteId", "partyId", "shipmentId", seq, "updatedAt") VALUES ('${parcel}', ${own}, 1, now())`,
        `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity, "updatedAt") VALUES ('${newId()}', ${own}, '${parcel}', '${WO[name].id}', '${cellOf(name)}', '${from!.line}', '50', ${baskets.reduce((sum, [, quantity]) => sum + quantity, unnamed)}, now())`,
        ...baskets.map(([basket, quantity]) => `INSERT INTO "ParcelBasket" (id, "tenantId", "siteId", "partyId", "shipmentId", "parcelId", "workOrderId", "bundleId", "workOrderSizeId", quantity) VALUES ('${newId()}', ${own}, '${parcel}', '${WO[name].id}', '${basket.id}', '${cellOf(name)}', ${quantity})`),
      ].join('; '),
    )
    return shipment
  }
  const goes = (shipment: string) => replica(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now() WHERE id = '${shipment}'`)
  const lacks = async (shipment: string) => (await owedOf({ shipmentId: shipment })).total as number
  const onBasket = async (basket: Json) => Number((await admin<{ n: string }>(`SELECT coalesce(sum(quantity), 0)::text AS n FROM "GarmentLabelPrint" WHERE "bundleId" = $1 AND kind = 'PRINT'`, [basket.id]))[0]!.n)
  let [boxes, first] = [{} as Record<'good' | 'bare' | 'waits', string>, '']

  beforeAll(async () => {
    await addLot('DOORS', ['H26', 'H27'])
    await sewnOrder('doors', await salesOrderLine(18, 'SO-DOORS'), 8, 'H26', { bundleSize: 2 })
    ;[good, bare, waits, last] = BASKETS.doors as [Json, Json, Json, Json]
    await tickAll(good)
    expect(await pressBench(good)).toMatchObject({ released: true, labels: { printed: 2 } })
    await printerIs('PAUSED')
    await tickAll(bare)
    expect(await pressBench(bare, { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true, labels: { printed: 0 } })
    boxes = { good: await box([[good, 2]]), bare: await box([[bare, 2]]), waits: await box([[waits, 2]]) }
  }, 120_000)
  afterAll(() => printerIs('ACTIVE'))

  it('a box is asked for the baskets in it: not for another one of that size, and also where nobody released them yet', async () => {
    expect([await lacks(boxes.good), await lacks(boxes.bare), await lacks(boxes.waits)]).toEqual([0, 2, 2])
    // Of a box that names no basket: as many of the size as may be without.
    first = await box([], 1)
    expect(await lacks(first)).toBe(1)
    await replica(`DELETE FROM "ParcelBasket" WHERE "shipmentId" = '${first}'; DELETE FROM "ShipmentLine" WHERE "shipmentId" = '${first}'; DELETE FROM "Parcel" WHERE "shipmentId" = '${first}'; DELETE FROM "Shipment" WHERE id = '${first}'`)
  })

  it('the bare one leaves with a reason: the good one goes on without a question, also when it is sent on from our own warehouse', async () => {
    await goes(boxes.bare)
    expect([await lacks(boxes.good), await lacks(boxes.bare)]).toEqual([0, 2])
    // Its labels came with the release: whoever lets it go is told that nobody looked at them.
    expect((await owedOf({ shipmentId: boxes.good })).toLook).toBe(2)
    await goes(boxes.good)
    expect([await lacks(boxes.good), await lacks(boxes.bare)]).toEqual([0, 2])
    expect((await owedOf({ workOrderId: WO.doors.id })).lines).toEqual([expect.objectContaining({ owed: 0, left: 2, toLook: 0 })])
  })

  it('"Print now" at the door prints what that shipment lacks, for its own baskets, before their release', async () => {
    // Bare and still here: its labels are not taken by the one that left.
    await tickAll(last)
    expect(await pressBench(last, { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true })
    const print = (body: Json) => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.doors.id, ...body }, 200, freshKey())
    // The printer is off: nothing prints, so nobody can say of a label that it is on and good, and what is missing is still said.
    expect(await print({ shipmentId: boxes.waits })).toMatchObject({ printed: 0 })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { workOrderSizeId: cellOf('doors'), shipmentId: boxes.waits, quantity: 2 }, 409)
    expect(await owedOf({ shipmentId: boxes.waits })).toMatchObject({ total: 2, toLook: 0 })
    await printerIs('ACTIVE')
    expect(await print({ shipmentId: boxes.waits })).toMatchObject({ printed: 2 })
    expect([await onBasket(waits), await onBasket(last), await onBasket(bare)]).toEqual([2, 0, 0])
    // They go before their release: their label is there now, and somebody looks at it all the same.
    expect(await owedOf({ shipmentId: boxes.waits })).toMatchObject({ total: 0, toLook: 2 })
    expect(await print({})).toMatchObject({ printed: 2 })
    expect([await onBasket(last), await onBasket(bare)]).toEqual([2, 0])
    // Printed is not on the garment yet: what is still here is looked at, and nothing that left.
    const own = await box([[last, 2]])
    expect(await owedOf({ shipmentId: own })).toMatchObject({ total: 0, toLook: 2 })
    expect(await owedOf({ shipmentId: boxes.bare })).toMatchObject({ total: 2, toLook: 0 })
    const look = { workOrderSizeId: cellOf('doors'), shipmentId: own, quantity: 2 }
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...look, quantity: 3 }, 409)
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', look, 200)
    // One shipment's press is no answer for another one of that size.
    expect([await owedOf({ shipmentId: own }), await owedOf({ shipmentId: boxes.waits })]).toMatchObject([{ total: 0, toLook: 0 }, { total: 0, toLook: 2 }])
  })

  /** Two baskets of three, released: the first with its labels where `first` says so, the other one bare. */
  async function twoBaskets(name: Orders, first: 'LABELS' | 'BARE'): Promise<[Json, Json]> {
    await printerIs('ACTIVE')
    await addLot(name.toUpperCase(), [`H-${name}`])
    await sewnOrder(name, await salesOrderLine(16, `SO-${name.toUpperCase()}`), 6, `H-${name}`, { bundleSize: 3 })
    const [a, b] = BASKETS[name] as [Json, Json]
    await tickAll(a)
    if (first === 'LABELS') expect(await pressBench(a)).toMatchObject({ released: true, labels: { printed: 3 } })
    await printerIs('PAUSED')
    for (const basket of first === 'LABELS' ? [b] : [a, b]) {
      await tickAll(basket)
      expect(await pressBench(basket, { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true, labels: { printed: 0 } })
    }
    await printerIs('ACTIVE')
    return [a, b]
  }
  const printFor = (name: Orders, on: Json = {}) => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO[name].id, ...on }, 200, freshKey())
  const lookAt = (name: Orders, shipmentId: string, quantity: number) => as(inspector1.browser, 'POST', '/production/serials/owed/looked', { workOrderSizeId: cellOf(name), shipmentId, quantity }, 200)

  it('two presses "on and good" for one shipment: the second one is of the labels that came since, and the rest of the first basket is still asked for', async () => {
    const [a, b] = await twoBaskets('twice', 'LABELS')
    // The box holds the bare basket first: nobody looks at a label that is not there.
    const [one, two] = [await box([[b, 3], [a, 2]], 0, 'twice'), await box([[a, 1]], 0, 'twice')]
    expect(await owedOf({ shipmentId: one })).toMatchObject({ total: 3, toLook: 2 })
    await lookAt('twice', one, 2)
    expect(await printFor('twice', { shipmentId: one })).toMatchObject({ printed: 3 })
    expect(await owedOf({ shipmentId: one })).toMatchObject({ total: 0, toLook: 3 })
    await lookAt('twice', one, 3)
    expect(await admin(`SELECT "bundleId"::text AS basket, sum(quantity)::int AS n FROM "GarmentLabelPrint" WHERE "shipmentId" = $1 AND kind = 'LOOKED' GROUP BY 1 ORDER BY 2`, [one])).toEqual([{ basket: a.id, n: 2 }, { basket: b.id, n: 3 }])
    expect([await owedOf({ shipmentId: one }), await owedOf({ shipmentId: two }), await owedOf({ workOrderId: WO.twice.id })]).toMatchObject([{ total: 0, toLook: 0 }, { total: 0, toLook: 1 }, { total: 0, toLook: 1 }])
  })

  it('"Print now" for goods in our own warehouse: the labels are for those, and for no others of that size', async () => {
    const [a, b] = await twoBaskets('stored', 'BARE')
    const there = await box([[a, 2]], 0, 'stored')
    await goes(there)
    await replica(`INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "arrivedAt") VALUES ('${newId()}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.brand}', '${there}', '${newId()}', now())`)
    expect([await owedOf({ shipmentId: there }), await owedOf({ workOrderId: WO.stored.id })]).toMatchObject([{ total: 2, toLook: 0 }, { total: 4 }])
    expect(await printFor('stored', { shipmentId: there })).toMatchObject({ printed: 2 })
    expect([await onBasket(a), await onBasket(b)]).toEqual([2, 0])
    // One of that basket stayed in the factory, and is as bare as the other basket.
    expect([await owedOf({ shipmentId: there }), await owedOf({ workOrderId: WO.stored.id }), await owedOf({ bundleId: a.id })]).toMatchObject([{ total: 0, toLook: 2 }, { total: 4, toLook: 0 }, { total: 1, toLook: 0 }])
    expect(await printFor('stored')).toMatchObject({ printed: 4 })
    expect([await onBasket(a), await onBasket(b)]).toEqual([3, 3])
    await lookAt('stored', there, 2)
    expect([await owedOf({ shipmentId: there }), await owedOf({ workOrderId: WO.stored.id })]).toMatchObject([{ total: 0, toLook: 0 }, { total: 0, toLook: 4 }])
  })

  it('"the customer puts its own on", said of an order or in the window at the door: no box that names its baskets asks again; one undo takes all of it back', async () => {
    const [a, b] = await twoBaskets('theirs', 'BARE')
    const boxed = [await box([[a, 3]], 0, 'theirs'), await box([[b, 3]], 0, 'theirs')] as const
    const say = (on: Json) => as(inspector1.browser, 'POST', '/production/serials/owed/elsewhere', { workOrderSizeId: cellOf('theirs'), reason: 'The customer puts its own on.', ...on }, 201, freshKey())
    const undo = (id: string) => as(inspector1.browser, 'POST', `/production/serials/owed/elsewhere/${id}/undo`, undefined, 200, freshKey())
    const both = async () => [await owedOf({ shipmentId: boxed[0] }), await owedOf({ shipmentId: boxed[1] })]
    await stepped(inspector1)
    const order = await say({ quantity: 6 })
    expect(await both()).toMatchObject([{ total: 0, toLook: 0 }, { total: 0, toLook: 0 }])
    // One press is one line, whatever number of baskets it is of.
    expect((await owedOf({ workOrderId: WO.theirs.id })).lines).toMatchObject([{ owed: 0, toLook: 0, elsewhere: [{ id: order.id, quantity: 6 }] }])
    expect(await undo(order.id)).toMatchObject({ quantity: 6 })
    expect(await both()).toMatchObject([{ total: 3, toLook: 0 }, { total: 3, toLook: 0 }])
    await stepped(inspector1)
    await say({ shipmentId: boxed[0], quantity: 3 })
    expect(await both()).toMatchObject([{ total: 0, toLook: 0 }, { total: 3, toLook: 0 }])
  })

  it('checked with the whole order: the labels printed for one box stay for it when the other box leaves bare', async () => {
    await addLot('WHOLE', ['H-whole'])
    await sewnOrder('whole', await salesOrderLine(18, 'SO-WHOLE'), 8, 'H-whole', { bundleSize: 8 })
    const [basket] = BASKETS.whole as [Json]
    await printerIs('PAUSED')
    const opened = (await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.whole.id, lotSize: 8, sampleSize: 2, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1 }, 201)).inspection
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/quality/inspections/${opened.id}/decide`, { version: opened.version, result: 'PASS', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) })
    await as(inspector1.browser, 'POST', '/quality/releases', { inspectionId: opened.id, workOrderSizeId: cellOf('whole'), quantity: 8, override: { codes: ['GARMENT_LABELS_OUTSIDE'], reason: REASON } }, 201)
    await printerIs('ACTIVE')
    const [one, two] = [await box([[basket, 4]], 0, 'whole'), await box([[basket, 4]], 0, 'whole')]
    expect(await printFor('whole', { shipmentId: two })).toMatchObject({ printed: 4 })
    await goes(one)
    expect([await owedOf({ shipmentId: one }), await owedOf({ shipmentId: two })]).toMatchObject([{ total: 4, toLook: 0 }, { total: 0, toLook: 4 }])
  })

  it('a shipment that is cancelled keeps nothing: its garments are looked at in their new box, and the others of the basket are still asked for', async () => {
    await addLot('REFILLED', ['H-refilled'])
    await sewnOrder('refilled', await salesOrderLine(18, 'SO-REFILLED'), 8, 'H-refilled', { bundleSize: 8 })
    const [basket] = BASKETS.refilled as [Json]
    await tickAll(basket)
    expect(await pressBench(basket)).toMatchObject({ released: true, labels: { printed: 8 } })
    const first = await box([[basket, 4]], 0, 'refilled')
    await lookAt('refilled', first, 4)
    await replica(`UPDATE "Shipment" SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = '${first}'`)
    const second = await box([[basket, 4]], 0, 'refilled')
    expect(await owedOf({ shipmentId: second })).toMatchObject({ total: 0, toLook: 4 })
    await lookAt('refilled', second, 4)
    await goes(second)
    const rest = await box([[basket, 4]], 0, 'refilled')
    expect([await owedOf({ shipmentId: rest }), await owedOf({ workOrderId: WO.refilled.id })]).toMatchObject([{ total: 0, toLook: 4 }, { total: 0, toLook: 4 }])
  })

  it('the customer puts its own on, or it was sewn in before: no debt, and nothing is left to look at; one that is still sewn in here is looked at', async () => {
    await printerIs('PAUSED')
    await sewnOrder('worded', await salesOrderLine(12, 'SO-WORDED'), 2, 'H27')
    for (const basket of BASKETS.worded) {
      await tickAll(basket)
      expect(await pressBench(basket, { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true })
    }
    const line = async () => (await owedOf({ workOrderId: WO.worded.id })).lines[0] as Json
    const say = async (reason: string) => as(inspector1.browser, 'POST', '/production/serials/owed/elsewhere', { workOrderSizeId: cellOf('worded'), quantity: 2, reason }, 201, freshKey())
    await stepped(inspector1)
    const { id } = await say('The customer puts its own on.')
    expect(await line()).toMatchObject({ owed: 0, toLook: 0, looked: [] })
    await as(inspector1.browser, 'POST', `/production/serials/owed/elsewhere/${id}/undo`, undefined, 200, freshKey())
    expect(await line()).toMatchObject({ owed: 2, toLook: 0 })
    const sewn = await say('It was sewn in before.')
    expect(await line()).toMatchObject({ owed: 0, toLook: 0, looked: [] })
    // Taken back, the label is not there: nobody looked at it either.
    await as(inspector1.browser, 'POST', `/production/serials/owed/elsewhere/${sewn.id}/undo`, undefined, 200, freshKey())
    expect(await line()).toMatchObject({ owed: 2, toLook: 0, looked: [] })
    await say('The customer sent labels, we sew them in.')
    expect(await line()).toMatchObject({ owed: 0, toLook: 2, looked: [] })
  })

  it('"it is on the garment already", said by mistake and taken back: its label prints later, and is looked at then', async () => {
    await addLot('MISTAKE', ['H29'])
    await sewnOrder('mistake', await salesOrderLine(11, 'SO-MISTAKE'), 1, 'H29')
    const basket = BASKETS.mistake[0]!
    await tickAll(basket)
    expect(await pressBench(basket, { override: { reason: 'The label is on the garment already.', codes: ['GARMENT_LABELS_OUTSIDE'] } })).toMatchObject({ released: true })
    // The check was signed as good, with that word.
    expect(await labelPointsOf(basket)).toEqual([true])
    const line = async () => (await owedOf({ bundleId: basket.id })).lines[0] as Json
    const [note] = (await line()).elsewhere as Json[]
    expect(await line()).toMatchObject({ owed: 0, toLook: 0 })
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/production/serials/owed/elsewhere/${note!.id}/undo`, undefined, 200, freshKey())
    expect(await line()).toMatchObject({ owed: 1, toLook: 0 })
    await printerIs('ACTIVE')
    expect(await as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.mistake.id }, 200, freshKey())).toMatchObject({ printed: 1 })
    expect(await line()).toMatchObject({ owed: 0, toLook: 1 })
  })
})

// ---- work under way the old way ------------------------------------------------------------------------------------------------------

describe('a check of the whole lot that was opened before is finished on its own page', () => {
  it('while it is open the basket says so and is not passed on its tiles; cancelled, the tiles are back', async () => {
    const basket = BASKETS.way[0]!
    const opened = await inspector1.browser.post('/quality/inspections', { workOrderId: WO.way.id, lotSize: 2, sampleSize: 2, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1, override: { reason: 'Both are sewn; counted on the table (made up).', codes: ['INSPECTION_LOT_OVER_FINISHED'] } })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    const { inspection } = opened.body as Json
    expect((await basketRead(bench, basket)).check.way).toEqual({ way: 'PAGE', why: 'OPEN_CHECK' })
    // The office's list links the page of that check.
    expect(((await checkLists(inspector1.browser)).waiting as Json[]).find((row) => row.bundleId === basket.id)).toMatchObject({ way: { way: 'PAGE', why: 'OPEN_CHECK', inspectionId: inspection.id } })
    await stepped(inspector2)
    const refused = await inspector2.browser.post(passUrl(basket), { clientEventId: press(), points: POINTS })
    expect([refused.status, pathsOf(refused.body.error)[0]]).toEqual([409, 'refusal/CHECK_ON_ITS_PAGE'])
    await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/cancel`, { version: inspection.version, reason: 'Checked basket by basket' })
    expect(await pressOffice(inspector2, basket)).toMatchObject({ released: true })
  })
})

// ---- something bad in a basket that came back, after a later step found one bad ----------------------------------------------------

describe('ten garments: one bad at the second step, back to the first, one more bad there', () => {
  let basket: Json
  let requestId: string
  let sentBack: Json
  const scan = (session: string, seq: number, good: number, bad = 0) =>
    call(session, 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: opOf('round', seq), good, ...(bad > 0 ? { scrap: [{ reason: 'STAIN', quantity: bad }] } : {}) })
  const move = (session: string, seq: number, more: Json = {}) => call(session, 'POST', '/production/baskets/move', { bundleIds: [basket.id], toOperationId: opOf('round', seq), kind: 'TAKEN_HERE', clientEventId: press(), ...more }, freshKey())
  const page = () => basketRead(bench, basket)

  beforeAll(async () => {
    await addLot('ROUND', ['H17'])
    await sewnOrder('round', await salesOrderLine(20, 'SO-ROUND'), 10, 'H17', { bundleSize: 10, untouched: 1 })
    ;[basket] = BASKETS.round as [Json]
    await report('cutter', 'round', basket, 10)
    expect((await scan('sew1', 20, 9, 1)).statusCode).toBe(201)
    sentBack = await leaderMoves('round', basket, 10, 'BACK')
  })

  it('the ask keeps this step’s own count (nine of ten) and says what is left: eight', async () => {
    expect((await page()).basket.atStep).toBe(9)
    const asked = await scan('cutter', 10, 8, 1)
    expect(asked.statusCode, asked.body).toBe(201)
    expect(asked.json()).toMatchObject({ scan: null, moved: false, countAsked: true })
    const [request] = await admin<Json>(`SELECT id::text, "goodQuantity" AS good, "scrapQuantity" AS scrap FROM "ScanCorrectionRequest" WHERE "bundleId" = $1 AND status = 'PENDING'`, [basket.id])
    expect(request).toMatchObject({ good: 9, scrap: 1 })
    requestId = request!.id
    expect((await page()).countWaits).toMatchObject({ requestId, good: 8, scrap: 1 })
  })

  it('until the answer nobody carries it on: not "Take it here", not a Done of the next step; the team leader may, with a reason', async () => {
    const taken = await move('taker', 20)
    expect([taken.statusCode, taken.json().moved, taken.json().stayWords[0]]).toEqual([201, 0, expect.stringContaining('a new count waits for the team leader')])
    const next = await scan('sew1', 20, 9)
    expect([next.statusCode, pathsOf(next.json().error)[0]]).toEqual([409, 'refusal/ASKED_ALREADY'])
    // Nor does the leader's Undo of "send it back": the basket would stand further on with its old count.
    const undone = await as(supervisor.browser, 'POST', `/production/baskets/moves/${sentBack.groupId}/undo`, { clientEventId: press() }, 201, freshKey())
    expect([undone.undone, undone.stayWords[0]]).toEqual([0, expect.stringContaining('a new count waits for the team leader')])
    expect((await page()).place.operationId).toBe(opOf('round', 10))
    const asked = await move('leader', 20)
    expect([asked.statusCode, pathsOf(asked.json().error)]).toEqual([409, ['override/COUNT_WAITS']])
    const passed = await move('leader', 20, { override: { reason: 'It is needed at the machine now (made up).', codes: ['COUNT_WAITS'] } })
    expect([passed.statusCode, passed.json().moved], passed.body).toEqual([201, 1])
    // The page there still says that a count waits.
    expect(await page()).toMatchObject({ place: { operationId: opOf('round', 20) }, countWaits: { requestId } })
  })

  it('there and back again frees nothing: the Done waits for the same answer', async () => {
    await leaderMoves('round', basket, 10, 'BACK')
    const again = await scan('cutter', 10, 9)
    expect([again.statusCode, pathsOf(again.json().error)[0]]).toEqual([409, 'refusal/ASKED_ALREADY'])
    expect((await page()).countWaits).toMatchObject({ requestId, good: 8 })
  })

  it('after the yes eight go on: at the next step, at Quality, and eight are released', async () => {
    const yes = await call('counter1', 'POST', `/production/scans/corrections/${requestId}/approve`, {}, freshKey())
    expect(yes.statusCode, yes.body).toBeLessThan(300)
    expect(await page()).toMatchObject({ place: { operationId: opOf('round', 20) }, countWaits: null, basket: { atStep: 8 } })
    const sewn = await scan('sew1', 20, 8)
    expect(sewn.json(), sewn.body).toMatchObject({ scan: null, moved: true })
    expect(await page()).toMatchObject({ place: { operationId: opOf('round', 30) }, basket: { atStep: 8 } })
    // The list says the number that the page says.
    expect(((await as(bench, 'GET', '/production/baskets/home')).here as Json[]).find((row) => row.bundleId === basket.id)).toMatchObject({ pieces: 8 })
    await tickAll(basket)
    // The team leader carried it by hand meanwhile, so the inspector says that they made none of it.
    expect(await pressBench(basket, { notMakerStatement: true })).toMatchObject({ released: true })
    expect((await releasesOf(basket)).map((row) => row.quantity)).toEqual([8])
    expect((await page()).basket.atStep).toBe(8)
  })
})

// ---- a final inspection on a page of its own ----------------------------------------------------------------------------------------

describe('baskets that wait for a final inspection on a page of its own', () => {
  let one: Json
  let two: Json
  let late: Json
  let past: Json
  let inspection: Json
  const LOT = { sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }
  const open = (more: Json) => inspector1.browser.post('/quality/inspections', { workOrderId: WO.lots.id, ...LOT, ...more })
  const pass = async (of: Json, more: Json = {}) => {
    await stepped(inspector1)
    return as(inspector1.browser, 'POST', `/quality/inspections/${of.id}/decide`, { version: of.version, result: 'PASS', checklist: POINTS.map((code) => ({ code, ok: true })), ...more })
  }
  /** Garments of the order that this passed inspection may release now. */
  const toRelease = async (of: Json) => {
    const read = await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.lots.id}?inspectionId=${of.id}`)
    return (read.cells as Json[]).reduce((sum, cell) => sum + cell.releasable, 0)
  }
  const stateOf = async (basket: Json) => {
    const read = await basketRead(bench, basket)
    return [read.place.operationId === opOf('lots', 30) ? 'QUALITY' : read.place.operationId === opOf('lots', 40) ? 'PACKING' : 'BEFORE', read.inspection]
  }

  beforeAll(async () => {
    await addLot('LOTS', ['H40'])
    await sewnOrder('lots', await salesOrderLine(14, 'SO-LOTS'), 4, 'H40', { untouched: 2 })
    ;[one, two, late, past] = BASKETS.lots as [Json, Json, Json, Json]
    await stepped(inspector1)
  })

  it('the garments that stand at the quality step count: it opens for the basket the inspector names, with no Done before and no reason', async () => {
    const opened = await open({ lotSize: 1, basketIds: [two.id] })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    inspection = (opened.body as Json).inspection
    expect(inspection.baskets).toEqual([{ bundleId: two.id, code: two.code, garments: 1 }])
    // A basket that is not at Quality, and more garments than the lot: said in words.
    expect(pathsOf((await open({ lotSize: 1, basketIds: [late.id] })).body.error)).toEqual(['body/basketIds'])
    expect(pathsOf((await open({ lotSize: 1, basketIds: [one.id, two.id] })).body.error)).toEqual(['body/basketIds'])
    // More than what is there is still asked about.
    const more = await open({ lotSize: 3 })
    expect([more.status, pathsOf(more.body.error)[0]]).toEqual([409, 'override/INSPECTION_LOT_OVER_FINISHED'])
  })

  it('until it passed no Done takes a basket out of Quality, and Packing takes none that was carried past it', async () => {
    expect(await stateOf(two)).toEqual(['QUALITY', 'WAITS'])
    const done = await bench.send('POST', '/production/scans', { clientScanId: press(), code: two.code, workOrderOperationId: opOf('lots', 30), good: 1 })
    expect([done.status, pathsOf(done.body.error)[0]]).toEqual([409, 'refusal/WAITS_INSPECTION'])
    await leaderMoves('lots', past, 40, 'FORWARD')
    expect(await stateOf(past)).toEqual(['PACKING', 'NOT_CHECKED'])
    const packed = await call('pack', 'POST', '/production/scans', { clientScanId: press(), code: past.code, workOrderOperationId: opOf('lots', 40), good: 1 })
    expect([packed.statusCode, pathsOf(packed.json().error)[0]]).toEqual([409, 'refusal/NOT_CHECKED'])
  })

  it('passed: the basket that was looked at goes on, and no other: not the older one beside it, not one that came while it ran', async () => {
    await report('cutter', 'lots', late, 10)
    await report('sew1', 'lots', late, 20)
    expect(await stateOf(late)).toEqual(['QUALITY', 'WAITS'])
    const passed = await pass(inspection)
    expect(passed.inspection).toMatchObject({ status: 'PASSED', baskets: [{ bundleId: two.id }] })
    expect(await Promise.all([one, two, late, past].map(stateOf))).toEqual([['QUALITY', 'WAITS'], ['PACKING', null], ['QUALITY', 'WAITS'], ['PACKING', 'NOT_CHECKED']])
    expect(await Promise.all([one, two, late].map((basket) => reportsOf(basket, 'lots')))).toEqual([0, 1, 0])
    // What was signed stays: the database keeps the baskets of a decided inspection.
    await expect(admin(`UPDATE "Inspection" SET "lotBaskets" = '[]'::jsonb WHERE id = $1`, [inspection.id])).rejects.toThrow(/never changes/)
  })

  it("a basket's own ticket opens the inspection of that basket: the same one again, and another for the basket beside it", async () => {
    const scan = async (basket: Json, status = 201) => (await as(inspector1.browser, 'POST', '/quality/queue/scan', { code: basket.code, stage: 'FINAL' }, status)).open.id as string
    // The company's own sampling table (made up): a lot opened from a ticket takes its sample from it.
    await admin(`INSERT INTO "AqlProfile" (id, "tenantId", "companyId", code, name, "inspectionLevel", "aqlMajor", "aqlMinor", "isDefault") VALUES ($1, $2, $3, $4, 'Made up', 'II', 2.5, 4.0, true)`, [newId(), A.tenant, A.companyA, `T-${run}-AQL`])
    const [first, again, beside] = [await scan(one), await scan(one, 200), await scan(late)]
    expect([again, beside === first]).toEqual([first, false])
    const read = async (id: string) => (await as(inspector1.browser, 'GET', `/quality/inspections/${id}`)).inspection as Json
    expect(await Promise.all([first, beside].map(async (id) => ((await read(id)).baskets as Json[]).map((basket) => basket.bundleId)))).toEqual([[one.id], [late.id]])
    // The bench's row says that both are looked at already.
    const { workOrders } = await as(inspector1.browser, 'GET', `/quality/final/work-orders?number=${WO.lots.number}`)
    expect((workOrders[0].waiting.baskets as Json[]).map((basket) => [basket.bundleId, basket.open]).sort()).toEqual([[one.id, true], [late.id, true]].sort())
    for (const id of [first, beside]) await as(inspector1.browser, 'POST', `/quality/inspections/${id}/cancel`, { version: (await read(id)).version, reason: 'Opened to look (made up).' })
  })

  it('a lot as large as all that waits needs no names; one of them that was sent back while it ran, and is there again, waits for a new one', async () => {
    const opened = await open({ lotSize: 2 })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    const both = (opened.body as Json).inspection
    expect((both.baskets as Json[]).map((basket) => basket.bundleId).sort()).toEqual([one.id, late.id].sort())
    // Sent back while the inspection ran, and back at Quality: what was changed in it nobody saw.
    await leaderMoves('lots', late, 20, 'BACK')
    await leaderMoves('lots', late, 30, 'FORWARD')
    // The team leader moved a basket by hand, so the inspector says that they made none of it.
    await pass(both, { notMakerStatement: true })
    expect(await Promise.all([one, late].map(stateOf))).toEqual([['PACKING', null], ['QUALITY', 'WAITS']])
    // Its lot was two; one garment of it stands as it was looked at, and no more is released from it.
    expect(await toRelease(both)).toBe(1)
  })

  it('one that passed comes back to be mended: it waits for an inspection opened since, not for the one before', async () => {
    expect(await toRelease(inspection)).toBe(1)
    await leaderMoves('lots', two, 30, 'BACK')
    expect(await stateOf(two)).toEqual(['QUALITY', 'WAITS'])
    expect(await toRelease(inspection)).toBe(0)
    const quantity = ((await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.lots.id}?inspectionId=${inspection.id}`)).cells[0].checks as Json[]).find((check) => check.code === 'QUANTITY')!
    expect([quantity.message, quantity.messageIt]).toEqual([expect.stringContaining('was sent back after this inspection'), expect.stringContaining('rimandato indietro')])
    // Somebody looks at it again and it does not pass: it is mended before the next look; sent back to be mended, it is looked at again.
    const wordsNow = async () => ((await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.lots.id}?inspectionId=${inspection.id}`)).cells[0].checks as Json[]).find((check) => check.code === 'QUANTITY')!
    const second = ((await open({ lotSize: 1, basketIds: [two.id] })).body as Json).inspection
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/quality/inspections/${second.id}/decide`, { version: second.version, result: 'FAIL', notMakerStatement: true, checklist: POINTS.map((code, index) => ({ code, ok: index > 0, ...(index > 0 ? {} : { note: 'A seam is open (made up).' }) })) })
    const failed = await wordsNow()
    expect([failed.message, failed.messageIt]).toEqual([expect.stringContaining('did not pass: mend it first'), expect.stringContaining('prima si ripara')])
    await leaderMoves('lots', two, 20, 'BACK')
    expect((await wordsNow()).message).toContain('was sent back after this inspection')
  })
})

// ---- two sizes, each in a basket of its own ----------------------------------------------------------------------------------------------

describe('two sizes in two baskets, each with a check of its own: the page of the order reads each size against its own', () => {
  const LOT = { sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }
  const checks: Json[] = []
  const read = async (more = '') => as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.sizes.id}${more}`)
  const cellIn = (answer: Json, size: string) => (answer.cells as Json[]).find((cell) => cell.size === size)!

  beforeAll(async () => {
    await addLot('SIZES', ['H90'])
    await sewnOrder('sizes', await salesOrderLine(14, 'SO-SIZES'), 1, 'H90', { size52: 1 })
    for (const size of ['50', '52']) {
      const basket = BASKETS.sizes.find((one) => one.size === size)!
      await stepped(inspector1)
      const { inspection } = await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.sizes.id, ...LOT, lotSize: 1, basketIds: [basket.id] }, 201)
      await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', checklist: POINTS.map((code) => ({ code, ok: true })) })
      checks.push(inspection)
    }
  })

  it('after the second check the first size can still be released, and both say which check they are read against', async () => {
    const answer = await read()
    expect(answer.inspectionId).toBe(checks[1]!.id)
    expect(cellIn(answer, '50')).toMatchObject({ inspectionId: checks[0]!.id, releasable: 1 })
    expect(cellIn(answer, '52')).toMatchObject({ inspectionId: checks[1]!.id, releasable: 1 })
    expect(JSON.stringify(cellIn(answer, '50').checks)).not.toContain('looked at 0')
    // The office opens one check: it is answered for that one alone, as before.
    const first = await read(`?inspectionId=${checks[0]!.id}`)
    expect([cellIn(first, '50').releasable, cellIn(first, '52').releasable]).toEqual([1, 0])
    expect(cellIn(first, '52').inspectionId).toBe(checks[0]!.id)
  })

  it('the newest looked at some baskets of a size: once those are released, the one that an older check looked at still can be', async () => {
    await addLot('MIXED', ['H91'])
    await sewnOrder('mixed', await salesOrderLine(14, 'SO-MIXED'), 2, 'H91', { size52: 1 })
    const [a, b] = BASKETS.mixed.filter((one) => one.size === '50')
    const c = BASKETS.mixed.find((one) => one.size === '52')!
    const made: Json[] = []
    for (const baskets of [[a!], [b!, c]]) {
      await stepped(inspector1)
      const { inspection } = await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.mixed.id, ...LOT, sampleSize: baskets.length, lotSize: baskets.length, basketIds: baskets.map((one) => one.id) }, 201)
      await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', checklist: POINTS.map((code) => ({ code, ok: true })) })
      made.push(inspection)
    }
    const of50 = async () => cellIn(await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.mixed.id}`), '50')
    expect(await of50()).toMatchObject({ inspectionId: made[1]!.id, releasable: 1 })
    const release = async (inspectionId: string) => {
      await stepped(inspector2)
      const answer = await inspector2.browser.post('/quality/releases', { inspectionId, workOrderSizeId: cellOf('mixed'), quantity: 1, override: { reason: 'The label is on the garment already (made up).', codes: ['GARMENT_LABELS_OUTSIDE'] } })
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    }
    await release(made[1]!.id)
    expect(await of50()).toMatchObject({ inspectionId: made[0]!.id, releasable: 1 })
    await release(made[0]!.id)
    expect(await of50()).toMatchObject({ releasable: 0, released: 2 })
  })
})

// ---- a garment is released once ------------------------------------------------------------------------------------------------------

describe('a garment is released once, whatever number of inspections looked at it', () => {
  const LOT = { sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }
  const WITHOUT = { override: { reason: 'The label is on the garment already.', codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const open = (person: Person, basket: Json, more: Json = {}) => person.browser.post('/quality/inspections', { workOrderId: WO.once.id, ...LOT, lotSize: basket.quantity, basketIds: [basket.id], ...more })
  const opened = async (person: Person, basket: Json, more: Json = {}) => {
    const answer = await open(person, basket, more)
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    return (answer.body as Json).inspection as Json
  }
  const pass = async (person: Person, of: Json, status = 200) => {
    await stepped(person)
    return as(person.browser, 'POST', `/quality/inspections/${of.id}/decide`, { version: of.version, result: 'PASS', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) }, status)
  }
  const release = async (person: Person, of: Json, quantity: number) => {
    await stepped(person)
    return person.browser.post('/quality/releases', { inspectionId: of.id, workOrderSizeId: cellOf('once'), quantity, ...WITHOUT })
  }
  const released = async () => (await admin<{ n: number }>(`SELECT (SELECT coalesce(sum(quantity), 0) FROM "QualityRelease" WHERE "workOrderId" = $1)::int - (SELECT coalesce(sum(v.quantity), 0) FROM "QualityReleaseReversal" v WHERE v."workOrderId" = $1)::int AS n`, [WO.once.id]))[0]!.n
  let first: Json
  let second: Json
  let third: Json
  let notLooked: Json
  let one: Json
  /** Who was first in the race for the first basket. */
  let opener: Person

  beforeAll(async () => {
    await addLot('ONCE', ['H41'])
    await sewnOrder('once', await salesOrderLine(50, 'SO-ONCE'), 20, 'H41', { bundleSize: 5, untouched: 1 })
    ;[first, second, third, notLooked] = BASKETS.once as [Json, Json, Json, Json]
  })

  it('two inspectors open the same basket at the same moment: one of them does, the other reads which inspection looks at it', async () => {
    const answers = await Promise.all([open(inspector1, first), open(inspector2, first)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 400])
    const [mine, theirs] = answers[0]!.status === 201 ? [answers[0]!, answers[1]!] : [answers[1]!, answers[0]!]
    one = (mine.body as Json).inspection
    opener = answers[0]!.status === 201 ? inspector1 : inspector2
    expect(pathsOf(theirs.body.error)).toEqual(['body/basketIds'])
    expect((theirs.body as Json).error.message).toContain(`${one.inspectionNumber} is open and looks at basket ${first.code}`)
    // Its ticket says the same, and the basket beside it is free.
    const scan = await (opener === inspector1 ? inspector2 : inspector1).browser.post('/quality/queue/scan', { code: first.code, stage: 'FINAL' })
    expect([scan.status, JSON.stringify(scan.body)]).toEqual([409, expect.stringContaining(`looks at basket ${first.code} already`)])
    const beside = await opened(inspector2, second)
    await as(inspector2.browser, 'POST', `/quality/inspections/${beside.id}/cancel`, { version: beside.version, reason: 'Opened to look (made up).' })
  })

  it('released, mended and looked at again: the old release is taken back first, on the page and in the database', async () => {
    await pass(opener, one)
    expect((await release(opener, one, 5)).status).toBe(201)
    await leaderMoves('once', first, 20, 'BACK')
    await report('sew1', 'once', first, 20)
    const again = await opened(inspector1, first)
    await pass(inspector1, again)
    const refused = await release(inspector1, again, 5)
    expect(refused.status).toBe(409)
    expect(checksOf(refused.body.error)).toContain('QUANTITY')
    const [old] = await admin<Json>('SELECT id::text, number FROM "QualityRelease" WHERE "workOrderId" = $1', [WO.once.id])
    expect(JSON.stringify(refused.body)).toContain(`Take its old release ${old!.number} back first`)
    expect(await released()).toBe(5)
    // No other door either: a row that names the second inspection is refused by the database.
    const secondRow = `INSERT INTO "QualityRelease" SELECT (jsonb_populate_record(NULL::"QualityRelease", to_jsonb(r) || jsonb_build_object('id', '${newId()}', 'number', 'REL-MADE-UP', 'inspectionId', '${again.id}'))).* FROM "QualityRelease" r WHERE r.id = '${old!.id}'`
    // (The guard that asks its number first is off for this one statement, which is rolled back as a whole.)
    await expect(admin(`DO $$ BEGIN ALTER TABLE "QualityRelease" DISABLE TRIGGER "QualityRelease_number"; ${secondRow}; END $$`)).rejects.toThrow(/a garment is released once/)
    await ok('reverser', 'POST', `/quality/releases/${old!.id}/reverse`, { quantity: 5, reasonCode: 'DEFECT_FOUND_LATER', reason: 'It was mended (made up).' }, 201)
    expect((await release(inspector1, again, 5)).status).toBe(201)
    expect(await released()).toBe(5)
  })

  it('a release that was taken back: somebody looks at the basket again, and it is no longer "looked at"', async () => {
    const [newest] = await admin<Json>('SELECT id::text FROM "QualityRelease" WHERE "workOrderId" = $1 ORDER BY "releasedAt" DESC LIMIT 1', [WO.once.id])
    await ok('reverser', 'POST', `/quality/releases/${newest!.id}/reverse`, { quantity: 5, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened (made up).' }, 201)
    const state = await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.once.id}`)
    // It stands at Packing: an inspection looks at it there, beside the two that wait at Quality.
    expect(state.waiting).toMatchObject({ past: 5, pastIds: [first.id] })
    expect((state.waiting.baskets as Json[]).map((basket) => basket.bundleId).sort()).toEqual([second.id, third.id].sort())
    const looked = await opened(inspector1, first)
    await pass(inspector1, looked)
    expect((await release(inspector1, looked, 5)).status).toBe(201)
  })

  it('split while it runs: both parts were looked at and go on, and as many garments are released as there were', async () => {
    const both = await opened(inspector1, second)
    const split = await ok('leader', 'POST', `/production/bundles/${second.id}/split`, { quantity: 2, reason: 'HOLD', clientEventId: press() }, 201)
    await pass(inspector1, both)
    const child = { ...second, id: split.bundle.id }
    const places = await Promise.all([second, child].map(async (basket) => (await basketRead(bench, basket)).place.operationId))
    expect(places).toEqual([opOf('once', 40), opOf('once', 40)])
    expect([(await release(inspector1, both, 6)).status, (await release(inspector1, both, 5)).status]).toEqual([409, 201])
  })

  it('a count corrected to fewer after the look: only the garments that are still good are released', async () => {
    const lot = await opened(inspector1, third)
    const [sewn] = await admin<{ id: string }>(`SELECT id::text FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [third.id, opOf('once', 20)])
    const asked = await ok('counter1', 'POST', '/production/scans/corrections', { scanId: sewn!.id, good: 4, scrap: [{ reason: 'STAIN', quantity: 1 }], reason: 'Counted again (made up).' }, 201)
    await ok('counter2', 'POST', `/production/scans/corrections/${asked.request.id}/approve`, {}, 201)
    await pass(inspector1, lot)
    expect([(await release(inspector1, lot, 5)).status, (await release(inspector1, lot, 4)).status]).toEqual([409, 201])
    // The one nobody looked at stands before the check, and nothing was ever released for it.
    expect((await basketRead(bench, notLooked)).place.operationId).toBe(opOf('once', 10))
    expect(await released()).toBe(14)
  })

  describe('a basket that was mended or parted, beside others that were not', () => {
    let mended: Json
    let parted: Json
    let again: Json
    let beside: Json
    const openAt = (person: Person, baskets: readonly Json[]) => person.browser.post('/quality/inspections', { workOrderId: WO.apart.id, ...LOT, lotSize: baskets.reduce((sum, basket) => sum + basket.quantity, 0), basketIds: baskets.map((basket) => basket.id) })
    const look = async (basket: Json) => {
      const answer = await openAt(inspector1, [basket])
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      const { inspection } = answer.body as Json
      await pass(inspector1, inspection)
      return inspection as Json
    }
    const releaseOf = async (of: Json, quantity: number) => {
      await stepped(inspector1)
      return inspector1.browser.post('/quality/releases', { inspectionId: of.id, workOrderSizeId: cellOf('apart'), quantity, ...WITHOUT })
    }
    const splitOff = async (basket: Json, quantity: number) => ((await ok('leader', 'POST', `/production/bundles/${basket.id}/split`, { quantity, reason: 'HOLD', clientEventId: press() }, 201)) as Json).bundle as Json
    const waiting = async () => (await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.apart.id}`)).waiting as Json

    beforeAll(async () => {
      await addLot('APART', ['H43'])
      await sewnOrder('apart', await salesOrderLine(50, 'SO-APART'), 20, 'H43', { bundleSize: 5 })
      ;[mended, parted, again, beside] = BASKETS.apart as [Json, Json, Json, Json]
    })

    it('parted while it waits: both parts wait, and one inspection looks at them', async () => {
      const part = await splitOff(parted, 2)
      const waits = (await waiting()).baskets as Json[]
      expect(waits.filter((row) => [parted.id, part.id].includes(row.bundleId)).map((row) => row.garments).sort()).toEqual([2, 3])
      const answer = await openAt(inspector1, [{ ...parted, quantity: 3 }, { ...part, quantity: 2 }])
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      const { inspection } = answer.body as Json
      await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/cancel`, { version: inspection.version, reason: 'Opened to look (made up).' })
    })

    it('sent back to be mended and parted there: nobody looked at the part as it is now, and it is not released', async () => {
      const first = await look(mended)
      await leaderMoves('apart', mended, 20, 'BACK')
      const part = await splitOff(mended, 2)
      const refused = await releaseOf(first, 2)
      expect([refused.status, checksOf(refused.body.error)]).toEqual([409, expect.arrayContaining(['QUANTITY'])])
      expect((await releaseOf(first, 1)).status).toBe(409)
      // It stands where its basket stands, at the mending, and not past the check: it comes back by itself, is looked at again, and goes on.
      expect((await waiting()).pastIds).toEqual([])
      const own = { ...part, quantity: 2 }
      expect((await basketRead(bench, own)).place.operationId).toBe(opOf('apart', 20))
      await report('sew1', 'apart', own, 20)
      expect(((await waiting()).baskets as Json[]).map((row) => row.bundleId)).toContain(part.id)
      const second = await look(own)
      const page = await basketRead(bench, own)
      expect([page.place.operationId, page.inspection]).toEqual([opOf('apart', 40), null])
      expect((await releaseOf(second, 2)).status).toBe(201)
      await packTicks('apart', own)
      await report('pack', 'apart', own, 40)
    })

    it('parted at Packing, after the look: the part was looked at with its basket, and Packing takes it', async () => {
      const waits = BASKETS.apart.find((basket) => basket.id === parted.id)!
      const whole = { ...waits, quantity: 3 }
      const looked = await look(whole)
      expect((await basketRead(bench, whole)).place.operationId).toBe(opOf('apart', 40))
      const part = { ...(await splitOff(whole, 1)), quantity: 1 }
      const page = await basketRead(bench, part)
      expect([page.place.operationId, page.inspection]).toEqual([opOf('apart', 40), null])
      expect((await releaseOf(looked, 3)).status).toBe(201)
      await packTicks('apart', part)
      await report('pack', 'apart', part, 40)
    })

    it('released, mended and looked at again beside one that waits for its release: the paper that is named is its own old one, and the other one goes', async () => {
      const first = await look(again)
      expect((await releaseOf(first, 5)).status).toBe(201)
      const [old] = await admin<Json>('SELECT id::text, number FROM "QualityRelease" WHERE "inspectionId" = $1', [first.id])
      const other = await look(beside)
      await leaderMoves('apart', again, 20, 'BACK')
      await report('sew1', 'apart', again, 20)
      const second = await look(again)
      const refused = await releaseOf(second, 5)
      expect(refused.status).toBe(409)
      expect(JSON.stringify(refused.body)).toContain(`Take its old release ${old!.number} back first`)
      expect((await releaseOf(other, 5)).status).toBe(201)
      await ok('reverser', 'POST', `/quality/releases/${old!.id}/reverse`, { quantity: 5, reasonCode: 'DEFECT_FOUND_LATER', reason: 'It was mended (made up).' }, 201)
      expect((await releaseOf(second, 5)).status).toBe(201)
    })

    it('two inspections of two baskets that failed: a second person releases both with a reason, each once', async () => {
      await addLot('TAKEN', ['H49'])
      await sewnOrder('taken', await salesOrderLine(12, 'SO-TAKEN'), 2, 'H49')
      const failed = async (basket: Json) => {
        const opened = (await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.taken.id, ...LOT, lotSize: 1, basketIds: [basket.id] }, 201)).inspection as Json
        const found = (await as(inspector1.browser, 'PUT', `/quality/inspections/${opened.id}/defects`, { version: opened.version, defects: [{ defectClass: 'MAJOR', code: 'MADE-UP', quantity: 1 }] })).inspection as Json
        await stepped(inspector1)
        const decided = await as(inspector1.browser, 'POST', `/quality/inspections/${opened.id}/decide`, { version: found.version, result: 'FAIL', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) })
        expect(decided.inspection.status).toBe('FAILED')
        return opened
      }
      const withReason = async (of: Json) => {
        await stepped(inspector2)
        return inspector2.browser.post('/quality/releases', { inspectionId: of.id, workOrderSizeId: cellOf('taken'), quantity: 1, override: { reason: 'The customer takes them as they are (made up).', codes: ['GARMENT_LABELS_OUTSIDE', 'RELEASE_WITHOUT_PASSED_INSPECTION'] } })
      }
      const [one, two] = [await failed(BASKETS.taken[0]!), await failed(BASKETS.taken[1]!)]
      const answers = [await withReason(one), await withReason(two)]
      expect(answers.map((answer) => answer.status), JSON.stringify(answers.map((answer) => answer.body))).toEqual([201, 201])
      expect((await withReason(one)).status).toBe(409)
    })
  })
})

// ---- a serial for every garment ------------------------------------------------------------------------------------------------------

describe('a style with a serial for every garment', () => {
  const serialsOf = (basket: Json) => admin<Json>('SELECT id::text, serial, status::text, "releaseId"::text AS release FROM "GarmentSerial" WHERE "bundleId" = $1', [basket.id])

  beforeAll(async () => {
    // The jacket has batch labels already, so the database keeps how it is traced: a test fixture, not a path of the app.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Style" SET "garmentTracking" = 'SERIAL' WHERE id = '${A.style}'; COMMIT;`)
    const protectors = `T-${run}-PRO`
    await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'RELEASED', now(), now())`, [newId(), A.tenant, A.companyA, A.siteA1, A.protector, protectors])
    await sewnOrder('serial', await salesOrderLine(12, 'SO-SER'), 2, 'H07', { protectors })
  })

  it('the press gives the serial and releases it; the quick undo makes it "made" again; the next press releases the same serial', async () => {
    const basket = BASKETS.serial[0]!
    await tickAll(basket)
    const first = await pressBench(basket)
    expect(first).toMatchObject({ released: true, labels: { printed: 1 } })
    const [serial] = await serialsOf(basket)
    expect(serial).toMatchObject({ status: 'RELEASED', release: first.release.id })
    // Its label came with the press, so it is looked at by its number: not good is printed again; good is one press, and the way back.
    expect(await labelPointsOf(basket)).toEqual([null])
    const line = async () => (await owedOf({ bundleId: basket.id })).lines[0] as Json
    const on = { workOrderSizeId: cellOf('serial'), bundleId: basket.id, quantity: 1 }
    expect(await line()).toMatchObject({ owed: 0, toLook: 1, looks: [{ id: serial!.id, serial: serial!.serial }] })
    await as(inspector1.browser, 'POST', '/production/serials/owed/not-good', { ...on, reason: 'It cannot be read.' }, 400, freshKey())
    expect(await as(inspector1.browser, 'POST', '/production/serials/owed/not-good', { ...on, serialIds: [serial!.id], reason: 'It cannot be read.' }, 200, freshKey())).toMatchObject({ printed: 1, problem: false })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...on, quantity: 2 }, 409)
    const said = await as(inspector1.browser, 'POST', '/production/serials/owed/looked', on, 200)
    expect(await line()).toMatchObject({ toLook: 0, looks: [], looked: [{ at: said.at, quantity: 1 }] })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked/undo', { workOrderSizeId: on.workOrderSizeId, at: said.at }, 200)
    expect(await line()).toMatchObject({ toLook: 1, looked: [] })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', on, 200)
    await as(bench, 'POST', `/production/baskets/${basket.id}/release/undo`, { clientEventId: press(), releaseId: first.release.id }, 201)
    expect(await serialsOf(basket)).toEqual([expect.objectContaining({ id: serial!.id, serial: serial!.serial, status: 'MADE' })])
    const second = await pressBench(basket)
    expect(second.released).toBe(true)
    expect(await serialsOf(basket)).toEqual([expect.objectContaining({ id: serial!.id, serial: serial!.serial, status: 'RELEASED', release: second.release.id })])
    // The label was there at this check, and its points were answered.
    expect([await labelPointsOf(basket), (await line())?.toLook ?? 0]).toEqual([[true], 0])
  })

  it('an order started before its product had a label: no reason passes it (the label carries the number); one press makes the label, and the piece is released', async () => {
    const basket = BASKETS.serial[1]!
    await withoutLabel('serial')
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([expect.objectContaining({ code: 'LABELS', label: 'NO_TEMPLATE', pass: null })])
    await tickAll(basket)
    const WITHOUT = { override: { reason: 'The label is on the garment already.', codes: ['GARMENT_LABELS_OUTSIDE'] } }
    expect(await pressBench(basket, WITHOUT)).toMatchObject({ released: false, waits: [expect.objectContaining({ code: 'LABELS', pass: null })] })

    // Only who keeps the labels makes one.
    expect((await call('rules', 'POST', '/compliance/labels/standard', { styleId: A.style }, freshKey())).statusCode).toBe(403)
    const { label, made } = await ok('labels', 'POST', '/compliance/labels/standard', { styleId: A.style }, 201)
    expect(made).toBe(true)
    const [row] = await admin<Json>('SELECT status::text, "styleId"::text AS style, languages, "makerName", "makerAddress", composition, "animalOriginPhrase" FROM "LabelTemplate" WHERE id = $1', [label.id])
    expect(row).toMatchObject({ status: 'ACTIVE', style: A.style, languages: ['it', 'en'] })
    // The product has an older label, of another revision: its next one, with what somebody typed on it.
    expect(label).toMatchObject({ code: 'SEED-LBL-JKT-02', revision: 2 })
    expect(row!.makerName).not.toBe('')
    // The same press again keeps the label it made.
    expect(await ok('labels', 'POST', '/compliance/labels/standard', { styleId: A.style }, 201)).toMatchObject({ label, made: false, missing: [], asks: [] })

    expect((await basketRead(bench, basket)).check.standing).toMatchObject({ waits: [], mayRelease: true })
    expect(await pressBench(basket)).toMatchObject({ released: true, resumed: true, labels: { printed: 1 } })
    expect(await serialsOf(basket)).toEqual([expect.objectContaining({ status: 'RELEASED' })])
    await withLabelAgain()
  })

  it('nothing else puts a released serial back: a plain update is refused, for every login', async () => {
    const [serial] = await serialsOf(BASKETS.serial[0]!)
    await expect(admin(`UPDATE "GarmentSerial" SET status = 'MADE', "releaseId" = NULL WHERE id = $1`, [serial!.id])).rejects.toThrow()
    await expect(
      h.database.withScope({ audience: 'floor', tenantId: A.tenant, siteId: A.siteA1, actorId: benchWorker }, (client) => client.garmentSerial.updateMany({ where: { id: serial!.id }, data: { status: 'MADE' } })),
    ).rejects.toThrow()
    expect((await serialsOf(BASKETS.serial[0]!))[0]!.status).toBe('RELEASED')
  })

  it('the office takes a release back later as before: with a reason, and an entry in the safety register', async () => {
    const basket = BASKETS.serial[0]!
    const register = await registerOf()
    const release = (await releasesOf(basket)).at(-1)!
    const [serial] = await serialsOf(basket)
    const taken = await ok('reverser', 'POST', `/quality/releases/${release.id}/reverse`, { quantity: 1, reasonCode: 'DEFECT_FOUND_LATER', reason: 'A seam opened on the table (made up).', serialIds: [serial!.id], serialsTo: 'MADE' }, 201)
    expect(taken.register).toMatchObject({ opened: true })
    expect(await registerOf()).toBe(register + 1)
    expect((await reversalsOf(basket)).map((row) => row.quiet).sort()).toEqual([false, true])
  })
  describe('an inspection releases the garments it looked at, and no other of their size', () => {
    const LOT = { sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }
    /** The numbers of three baskets of two garments, by basket. */
    const numbers: Json[][] = []
    const passed = async (basket: Json, garments: number) => {
      const { inspection } = await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.looked.id, ...LOT, lotSize: garments, basketIds: [basket.id] }, 201)
      await stepped(inspector1)
      await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) })
      return inspection.id as string
    }
    const release = async (inspectionId: string, named: readonly Json[]) => {
      await stepped(inspector1)
      return inspector1.browser.post('/quality/releases', { inspectionId, workOrderSizeId: cellOf('looked'), quantity: named.length, serialIds: named.map((number) => number.id) })
    }
    const ready = async () => ((await as(inspector1.browser, 'GET', `/quality/final/work-orders/${WO.looked.id}`)).cells as Json[]).find((cell) => cell.workOrderSizeId === cellOf('looked'))!
    /** A release row of one garment more, and the number named on it: the pages' own checks are passed by. */
    const byHand = (inspectionId: string, number: Json) => {
      const id = newId()
      return admin(`DO $$ BEGIN
        ALTER TABLE "QualityRelease" DISABLE TRIGGER "QualityRelease_number";
        INSERT INTO "QualityRelease" SELECT (jsonb_populate_record(NULL::"QualityRelease", to_jsonb(r) || jsonb_build_object('id', '${id}', 'number', 'REL-MADE-UP', 'quantity', 1))).* FROM "QualityRelease" r WHERE r."inspectionId" = '${inspectionId}';
        UPDATE "GarmentSerial" SET status = 'RELEASED', "releaseId" = '${id}' WHERE id = '${number.id}';
      END $$`)
    }

    beforeAll(async () => {
      const protectors = `T-${run}-PRO-LOOKED`
      await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'RELEASED', now(), now())`, [newId(), A.tenant, A.companyA, A.siteA1, A.protector, protectors])
      await addLot('LOOKED', ['H51'])
      await sewnOrder('looked', await salesOrderLine(50, 'SO-LOOKED'), 6, 'H51', { bundleSize: 2, protectors })
      const at = new Date(h.clock.now().getTime() - 1_000).toISOString()
      for (const [index, basket] of BASKETS.looked.entries()) {
        const own = [1, 2].map((of) => ({ id: newId(), serial: `T-${run}-LK${index}${of}` }))
        for (const { id, serial } of own) await admin(`INSERT INTO "GarmentSerial" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", serial, "bundleId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`, [id, A.tenant, A.siteA1, WO.looked.id, cellOf('looked'), serial, basket.id, at])
        numbers.push(own)
      }
      await admin(`INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "createdAt", "serialIds") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, $2, 'PRINT', 'SERIAL', 6, w."batchNumber", $5::timestamptz, $3::uuid[] FROM "WorkOrder" w WHERE w.id = $4`, [newId(), cellOf('looked'), numbers.flat().map((number) => number.id), WO.looked.id, at])
    })

    it('only the numbers of its baskets are listed; one of another basket is refused in words, and by the database', async () => {
      const [older, second] = [numbers[0]!, numbers[1]!]
      const inspectionId = await passed(BASKETS.looked[1]!, 2)
      expect(await ready()).toMatchObject({ releasable: 2, readySerials: second.map((number) => ({ ...number, looked: true })) })
      const refused = await release(inspectionId, [older[0]!, second[0]!])
      expect([refused.status, checksOf(refused.body.error)]).toEqual([409, ['SERIALS']])
      expect(JSON.stringify(refused.body)).toContain(`${older[0]!.serial} was not looked at in this inspection: its garment is in another basket.`)
      expect((await release(inspectionId, [second[0]!])).status).toBe(201)
      expect((await ready()).readySerials).toEqual([{ ...second[1]!, looked: true }])
      await expect(byHand(inspectionId, older[0]!)).rejects.toThrow(/did not look at/)
      expect((await release(inspectionId, [second[1]!])).status).toBe(201)
      expect((await admin<Json>(`SELECT DISTINCT status::text FROM "GarmentSerial" WHERE id = ANY ($1::uuid[])`, [older.map((number) => number.id)]))).toEqual([{ status: 'MADE' }])
    })

    it('a garment that left its basket after the numbers were given has one of them, nobody wrote which: a person reads it', async () => {
      const [whole, own] = [BASKETS.looked[2]!, numbers[2]!]
      const split = await ok('leader', 'POST', `/production/bundles/${whole.id}/split`, { quantity: 1, reason: 'HOLD', clientEventId: press() }, 201)
      const inspectionId = await passed(split.bundle, 1)
      expect(await ready()).toMatchObject({ releasable: 1, readySerials: own.map((number) => ({ ...number, looked: false })) })
      expect((await release(inspectionId, [numbers[0]![0]!])).status).toBe(409)
      expect((await release(inspectionId, [own[1]!])).status).toBe(201)
    })

    it('sent back to be mended after it passed: its numbers wait for the next look, in words', async () => {
      const [basket, own] = [BASKETS.looked[0]!, numbers[0]!]
      const inspectionId = await passed(basket, 2)
      await leaderMoves('looked', basket, 20, 'BACK')
      const refused = await release(inspectionId, own)
      expect([refused.status, checksOf(refused.body.error).includes('SERIALS')]).toEqual([409, true])
      expect(JSON.stringify(refused.body)).toContain(`${own[0]!.serial} was not looked at since it was mended.`)
    })
  })
})

// ---- the whole way of a new factory ----------------------------------------------------------------------------------------------------

describe('a new factory: from "Fill in" to the label that prints when the piece is released', () => {
  const REASON = 'The label goes on before it leaves.'
  const WITHOUT = { override: { reason: REASON, codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const OTHER_STYLE = idOf('product:style:JKT-01')
  const LOOK = expect.objectContaining({ code: 'LABELS', label: 'MEASURES_TO_CHECK', labelWhy: expect.objectContaining({ size: '50' }), pass: 'GARMENT_LABELS_OUTSIDE' })
  let orderId: string
  let printerId: string
  /** The line of one colour only (a made-up material). */
  const pocket = newId()
  const labelOfOther = async () => (await admin<{ parts: { part: string; fibres: Json[] }[] }>(`SELECT composition AS parts FROM "LabelTemplate" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [OTHER_STYLE]))[0]?.parts
  const plan = () => ok('labels', 'GET', `/compliance/labels/standard?styleId=${A.style}&companyId=${A.companyA}&orderId=${orderId}`)
  const kindsOf = (answer: Json): string[] => (answer.asks as Json[]).map((ask) => (ask.kind === 'PAPER' ? `${ask.paper} ${ask.languages.join(' ')}` : ask.kind))

  // The test's own print relay: a printer is added here without the whole process environment (FACTORY_REDIS_URL…).
  afterAll(() => usePrintRelays(undefined))

  beforeAll(async () => {
    usePrintRelays(printRelays({ FAKE: fakePrintRelay({ environment: 'test' }) }))
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Style" SET "garmentTracking" = 'BATCH' WHERE id = '${A.style}'; COMMIT;`)
    await addLot('START', ['H18'])
    const line = await salesOrderLine(13, 'SO-START')
    orderId = (await admin<{ o: string }>('SELECT "orderId"::text AS o FROM "SalesOrderLine" WHERE id = $1', [line]))[0]!.o
    await sewnOrder('start', line, 3, 'H18')
    await withoutLabel('start')
    // The order has another product, which has no label either.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', '${newId()}', 'seq', 20, 'styleId', '${OTHER_STYLE}', 'colourwayId', (SELECT id FROM "Colourway" WHERE "styleId" = '${OTHER_STYLE}' ORDER BY code LIMIT 1)))).* FROM "SalesOrderLine" l WHERE l.id = '${line}'; COMMIT;`)
    // What a factory has on its first day: no size list, no label, no paper, no label printer. A fixture, not a path of the app.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      UPDATE "SizeScale" SET status = 'ARCHIVED'; UPDATE "LabelTemplate" SET status = 'RETIRED' WHERE "styleId" = '${A.style}'; DELETE FROM "ComplianceDocument" WHERE "styleId" = '${A.style}'; UPDATE "Printer" SET status = 'ARCHIVED'; COMMIT;`)
    // The other product is made to its released version; somebody has started the next one, with a cotton lining. And one of its colours has a
    // cotton pocket lining already.
    const lines = (from: string, to: string, extra: string) => `INSERT INTO "BomLine" SELECT (jsonb_populate_record(b, jsonb_build_object('id', gen_random_uuid(), 'revisionId', '${to}') || ${extra})).* FROM "BomLine" b WHERE b."revisionId" = '${from}'`
    const [made] = await admin<{ id: string; lining: string }>(`SELECT r.id::text, (SELECT b."itemId"::text FROM "BomLine" b WHERE b."revisionId" = r.id AND b.seq = 20) AS lining FROM "StyleRevision" r WHERE r."styleId" = $1`, [OTHER_STYLE])
    const cotton = newId()
    const next = newId()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', '${cotton}', 'code', 'SEED-LIN-201', 'composition', '[{"fibre":"cotton","percent":"100"}]'::jsonb))).* FROM "Item" i WHERE i.id = '${made!.lining}';
      INSERT INTO "StyleRevision" SELECT (jsonb_populate_record(r, jsonb_build_object('id', '${next}', 'revision', 2, 'status', 'DRAFT'))).* FROM "StyleRevision" r WHERE r.id = '${made!.id}';
      UPDATE "StyleRevision" SET status = 'RELEASED', "releasedAt" = '2026-10-01T08:00:00Z' WHERE id = '${made!.id}';
      ${lines(made!.id, next, `CASE WHEN b.seq = 20 THEN jsonb_build_object('itemId', '${cotton}') ELSE '{}'::jsonb END`)};
      ${lines(made!.id, made!.id, `jsonb_build_object('id', '${pocket}', 'seq', 40, 'placement', 'Pocket lining', 'itemId', '${cotton}', 'colourwayId', (SELECT id FROM "Colourway" WHERE "styleId" = '${OTHER_STYLE}' ORDER BY code LIMIT 1))`)} AND b.seq = 20;
      COMMIT;`)
  }, 120_000)

  it('without a label a piece is released with a reason, before anything is set up', async () => {
    const basket = BASKETS.start[0]!
    const revisionId = (await admin<{ r: string }>('SELECT "styleRevisionId"::text AS r FROM "WorkOrder" WHERE id = $1', [WO.start.id]))[0]!.r
    await fileTravelDocuments(app, 'docs', A.style, revisionId, 'en')
    await tickAll(basket)
    expect(await pressBench(basket, WITHOUT)).toMatchObject({ released: true, waits: [], labels: { printed: 0 } })
  })

  it('"Fill in" makes the size lists with the body each size is for; the plan of the label names everything at once', async () => {
    expect((await ok('setUp', 'POST', '/admin/setup/fill', { sizes: true })).made).toMatchObject({ sizes: 2 })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Style" SET "sizeScaleId" = (SELECT id FROM "SizeScale" WHERE code = 'EU-44-60') WHERE id = '${A.style}'; COMMIT;`)
    const before = await plan()
    // The papers on file are English; the customer reads Italian: both are on the label, and it is said why.
    expect(before).toMatchObject({ label: null, languages: { print: ['en', 'it'], from: 'PAPERS', added: [{ language: 'it', country: null }] }, missing: [] })
    expect(kindsOf(before)).toEqual(['MEASURES_TO_CHECK', 'DECLARATION_OF_CONFORMITY it', 'USER_INFORMATION it', 'NO_PRINTER'])
    expect((before.others as Json[]).map((other) => other.styleId)).toEqual([OTHER_STYLE])
  })

  it('the printer as its window proposes it, the standard label, the papers: then nothing is open but the look at the measures', async () => {
    const stock = { dpi: USUAL_LABEL_STOCK.dpi, labelWidthMm: USUAL_LABEL_STOCK.widthMm, labelHeightMm: USUAL_LABEL_STOCK.heightMm }
    printerId = (await ok('setUp', 'POST', '/print/printers', { siteId: A.siteA1, code: 'LBL-1', name: 'Label printer 1', kind: 'LABEL_ZPL', relay: 'FAKE', relayTarget: 'LBL-1', ...stock }, 201)).printer.id
    const made = await ok('labels', 'POST', '/compliance/labels/standard', { styleId: A.style, companyId: A.companyA, orderId }, 201)
    expect(made).toMatchObject({ made: true, languages: { print: ['en', 'it'] } })
    // The same press is for the order's other product too. Its colours are not made of the same fibres: that is said, and no wrong label is made.
    expect((made.others as Json[]).map((other) => [other.styleId, other.made, other.missing])).toEqual([[OTHER_STYLE, false, ['composition/colours']]])
    expect(await ok('labels', 'GET', `/compliance/labels/standard?styleId=${OTHER_STYLE}`)).toMatchObject({ missing: expect.arrayContaining(['composition/colours']) })
    expect(await labelOfOther()).toBeUndefined()
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "BomLine" WHERE id = '${pocket}'; COMMIT;`)
    // The next press makes it, with the fibres of the version its garments are made to, in the language of the law too that the person added.
    const again = await ok('labels', 'POST', '/compliance/labels/standard', { styleId: A.style, companyId: A.companyA, orderId, languages: ['en', 'it', 'de'] }, 201)
    expect((again.others as Json[]).map((other) => [other.styleId, other.made, other.missing])).toEqual([[OTHER_STYLE, true, []]])
    expect((await labelOfOther())!.flatMap((part) => part.fibres.map((fibre) => fibre.fibre))).toEqual(['polyester'])
    expect((await admin<{ l: string[] }>(`SELECT languages AS l FROM "LabelTemplate" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [OTHER_STYLE]))[0]!.l).toContain('de')
    expect((await plan()).others).toEqual([])
    expect(kindsOf(made)).toEqual(['MEASURES_TO_CHECK', 'DECLARATION_OF_CONFORMITY it', 'USER_INFORMATION it'])
    // The piece says the same as the plan: the language that is missing, by name.
    const basket = BASKETS.start[1]!
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([expect.objectContaining({ code: 'DOCUMENTS', languages: ['it'], lacks: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'].map((paper) => ({ paper, languages: ['it'] })) }), LOOK])
    const revisionId = (await admin<{ r: string }>('SELECT "styleRevisionId"::text AS r FROM "WorkOrder" WHERE id = $1', [WO.start.id]))[0]!.r
    await fileTravelDocuments(app, 'docs', A.style, revisionId, 'it')
    expect(kindsOf(await plan())).toEqual(['MEASURES_TO_CHECK'])
    // The product's own page reads the label its garments use.
    const { compliance: page } = await ok('docs', 'GET', `/product/styles/${A.style}/compliance`)
    expect(page.revision.labelTemplate).toMatchObject({ id: made.label.id, status: 'ACTIVE' })
    expect((page.checks as Json[]).find((check) => check.code === 'LABEL_TEMPLATE')).toMatchObject({ state: 'OK' })
  })

  it('nobody looked at the measures: no label prints with them; "They are right" is one press for the list', async () => {
    const basket = BASKETS.start[1]!
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([LOOK])
    const scale = (await ok('setUp', 'GET', `/product/size-scales/${(await plan()).asks[0].scaleId}`)).scale
    expect((await ok('setUp', 'PATCH', `/product/size-scales/${scale.id}`, { version: scale.version, usualMeasures: 'ARE_RIGHT' })).scale.usualMeasures).toBe(false)
    expect(kindsOf(await plan())).toEqual([])
  })

  it('one press checks the piece, prints its label and releases it', async () => {
    const basket = BASKETS.start[1]!
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([])
    await tickAll(basket)
    // And the label of the first piece, which went without one.
    expect(await pressBench(basket)).toMatchObject({ released: true, waits: [], labels: { printed: 2, problem: null } })
    const jobs = await admin<Json>(`SELECT "printerId"::text AS printer, "labelKind"::text AS kind, copies FROM "PrintJob" WHERE "recordId" = $1`, [cellOf('start')])
    // Each basket's label is a job of its own, named in the log: its own first, then the one of the first piece.
    expect(jobs).toEqual([1, 2].map(() => ({ printer: printerId, kind: 'GARMENT', copies: 1 })))
    expect(await printedFor('start')).toEqual([basket.id, BASKETS.start[0]!.id].sort())
  })

  it('the printer goes away: the next piece says so, and is released with a reason', async () => {
    const basket = BASKETS.start[2]!
    await admin(`UPDATE "Printer" SET status = 'PAUSED' WHERE id = $1`, [printerId])
    expect((await basketRead(bench, basket)).check.rights.waits).toEqual([expect.objectContaining({ code: 'LABELS', label: 'NO_PRINTER', pass: 'GARMENT_LABELS_OUTSIDE' })])
    await tickAll(basket)
    expect(await pressBench(basket, WITHOUT)).toMatchObject({ released: true, waits: [], labels: { printed: 0 } })
  })

  // ---- the label is not forgotten ----

  const owedLine = async (on: Json) => {
    const { total, lines } = await owedOf(on)
    return { total, line: (lines as Json[]).find((line) => line.workOrderSizeId === cellOf('start')) ?? null }
  }
  const shipment = newId()

  it('the last piece has no label: it is owed one, said of the basket, the order, the company and the shipment that takes it away', async () => {
    const [cell] = await admin<Json>('SELECT c."salesOrderLineId"::text AS line FROM "WorkOrderSize" c WHERE c.id = $1', [cellOf('start')])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, status, "shipTo", "updatedAt") VALUES ('${shipment}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.brand}', '${orderId}', 'T-${run}-OWED', 'PACKED', '{}', now());
      INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity, "updatedAt") VALUES ('${newId()}', '${A.tenant}', '${A.siteA1}', '${A.brand}', '${shipment}', '${WO.start.id}', '${cellOf('start')}', '${cell!.line}', '50', 3, now()); COMMIT;`)
    for (const on of [{ workOrderId: WO.start.id }, { orderId }, { shipmentId: shipment }, { bundleId: BASKETS.start[2]!.id }, { companyId: A.companyA }]) {
      expect(await owedLine(on), JSON.stringify(on)).toMatchObject({ line: { owed: 1, left: 0, printerFailed: false, may: { print: true, elsewhere: true } } })
    }
    // Gone without it: it is not among the labels to print any more, and the order still says that one left without.
    await admin(`UPDATE "Shipment" SET status = 'SHIPPED' WHERE id = '${shipment}'`).catch(() => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Shipment" SET status = 'SHIPPED' WHERE id = '${shipment}'; COMMIT;`))
    expect(await owedLine({ workOrderId: WO.start.id })).toMatchObject({ total: 0, line: { owed: 0, left: 1 } })
    expect(await owedLine({ shipmentId: shipment })).toMatchObject({ total: 1 })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Shipment" SET status = 'PACKED' WHERE id = '${shipment}'; COMMIT;`)
  })

  it('no printer: the press says why, and nothing is forgotten; with the printer it is printed, once', async () => {
    const print = (key = freshKey()) => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.start.id }, 200, key)
    expect(await print()).toEqual({ printed: 0, problem: false, waits: [{ workOrderSizeId: cellOf('start'), label: 'NO_PRINTER', labelWhy: null }], pdf: [] })
    expect((await owedLine({ shipmentId: shipment })).total).toBe(1)
    await admin(`UPDATE "Printer" SET status = 'ACTIVE' WHERE id = $1`, [printerId])
    const key = freshKey()
    expect(await print(key)).toEqual({ printed: 1, problem: false, waits: [], pdf: [] })
    expect((await owedOf({ shipmentId: shipment })).total).toBe(0)
    expect(await print()).toEqual({ printed: 0, problem: false, waits: [], pdf: [] })
    expect(await labelsOf('start')).toBe(3)
  })

  it('the printer fails later: the label is owed again, and said so; from elsewhere it is owed no more, and the reason is undone', async () => {
    const newest = `(SELECT id FROM "PrintJob" WHERE "recordId" = '${cellOf('start')}' ORDER BY "createdAt" DESC, id DESC LIMIT 1)`
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PrintJob" SET status = 'FAILED', "failedAt" = now(), "lastError" = 'Made up' WHERE id = ${newest}; COMMIT;`)
    expect(await owedLine({ companyId: A.companyA })).toMatchObject({ line: { owed: 1, printerFailed: true } })
    // Only who may release says it, with a reason, and signs it.
    const say = { workOrderSizeId: cellOf('start'), reason: 'It was sewn in before.' }
    expect((await call('viewer', 'POST', '/production/serials/owed/elsewhere', say, freshKey())).statusCode).toBe(403)
    await stepped(inspector1)
    expect((await inspector1.browser.send('POST', '/production/serials/owed/elsewhere', { ...say, quantity: 2 }, { headers: { 'idempotency-key': freshKey() } })).status).toBe(409)
    const note = await as(inspector1.browser, 'POST', '/production/serials/owed/elsewhere', say, 201, freshKey())
    expect(note.quantity).toBe(1)
    expect(await owedLine({ orderId })).toMatchObject({ total: 0, line: { owed: 0, elsewhere: [{ id: note.id, quantity: 1, reason: 'It was sewn in before.' }] } })
    expect((await as(inspector1.browser, 'POST', `/production/serials/owed/elsewhere/${note.id}/undo`, undefined, 200, freshKey())).quantity).toBe(1)
    expect(await owedLine({ orderId })).toMatchObject({ total: 1, line: { owed: 1, elsewhere: [] } })
    // Printed again: one label for the one garment, no spare ones.
    expect(await as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.start.id, workOrderSizeId: cellOf('start') }, 200, freshKey())).toMatchObject({ printed: 1 })
    expect((await owedOf({ orderId })).total).toBe(0)
  })

  it('a failure is paid once: printed anew, then one printed again and the failed job sent again, it is still one label for each garment', async () => {
    const labelled = async () => ((await ok('labeller', 'GET', `/production/serials/work-orders/${WO.start.id}`)).cells as Json[]).find((cell) => cell.workOrderSizeId === cellOf('start'))!.labelled
    expect(await labelled()).toBe(3)
    const newest = (await admin<{ id: string }>(`SELECT id::text FROM "PrintJob" WHERE "recordId" = $1 ORDER BY "createdAt" DESC, id DESC LIMIT 1`, [cellOf('start')]))[0]!.id
    const jobIs = (status: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PrintJob" SET status = '${status}', "failedAt" = ${status === 'FAILED' ? 'now()' : 'NULL'} WHERE id = '${newest}'; COMMIT;`)
    await jobIs('FAILED')
    expect(await labelled()).toBe(2)
    expect(await as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.start.id }, 200, freshKey())).toMatchObject({ printed: 1 })
    expect(await labelled()).toBe(3)
    await ok('labeller', 'POST', `/production/serials/work-orders/${WO.start.id}/reprint`, { workOrderSizeId: cellOf('start'), count: 1, reason: 'It was damaged (made up).' }, 201)
    expect(await labelled()).toBe(3)
    await jobIs('PRINTED')
    expect([await labelled(), (await owedOf({ orderId })).total]).toEqual([3, 0])
  })

  it('the work order is closed while a garment without its label lies in the house: it is still said, and still printed; the same press again prints nothing new', async () => {
    const newest = `(SELECT id FROM "PrintJob" WHERE "recordId" = '${cellOf('start')}' ORDER BY "createdAt" DESC, id DESC LIMIT 1)`
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PrintJob" SET status = 'FAILED', "failedAt" = now() WHERE id = ${newest}; UPDATE "WorkOrder" SET status = 'CLOSED' WHERE id = '${WO.start.id}'; COMMIT;`)
    expect(await owedLine({ companyId: A.companyA })).toMatchObject({ line: { owed: 1, may: { print: true, elsewhere: true } } })
    const key = freshKey()
    const print = () => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.start.id }, 200, key)
    const jobs = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PrintJob" WHERE "recordId" = $1`, [cellOf('start')]))[0]!.n
    const before = await jobs()
    expect(await print()).toEqual({ printed: 1, problem: false, waits: [], pdf: [] })
    // The answer was lost: the same press says the same, from its receipt.
    expect(await print()).toEqual({ printed: 1, problem: false, waits: [], pdf: [] })
    expect([await jobs(), (await owedOf({ orderId })).total]).toEqual([before + 1, 0])
  })

  it('some left without a label: "Print now" prints for those that are here, once, and the order does not forget the ones that left; brought back, they are here again', async () => {
    const cell = `'${cellOf('start')}'`
    // As if none of the three had ever been printed; one of them has left.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "PrintJob" WHERE "recordId" = ${cell}; DELETE FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = ${cell};
      UPDATE "ShipmentLine" SET quantity = 1 WHERE "shipmentId" = '${shipment}'; UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now() WHERE id = '${shipment}'; COMMIT;`)
    expect(await owedLine({ orderId })).toMatchObject({ total: 2, line: { owed: 2, left: 1 } })
    const print = () => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.start.id }, 200, freshKey())
    expect(await print()).toMatchObject({ printed: 2 })
    expect(await owedLine({ orderId })).toMatchObject({ total: 0, line: { owed: 0, left: 1 } })
    expect(await print()).toMatchObject({ printed: 0 })
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Shipment" SET status = 'RETURNED', "carrierReturnReceivedAt" = now() WHERE id = '${shipment}'; COMMIT;`)
    expect(await owedLine({ orderId })).toMatchObject({ total: 1, line: { owed: 1, left: 0 } })
    expect(await print()).toMatchObject({ printed: 1 })
    expect((await owedOf({ orderId })).total).toBe(0)
  })

  it('a real server: no label printer can be added, and the whole way works: nothing asks for one, the press makes the labels as one PDF, each on a page of its own', async () => {
    usePrintRelays(printRelays({}))
    const active = (await admin<{ id: string }>(`UPDATE "Printer" SET status = 'ARCHIVED' WHERE status = 'ACTIVE' RETURNING id::text`)).map((row) => row.id)
    expect(await ok('setUp', 'GET', '/print/printers')).toMatchObject({ canAdd: false })
    expect((await call('setUp', 'POST', '/print/printers', { siteId: A.siteA1, code: 'LBL-9', name: 'Made-up', kind: 'LABEL_ZPL', relay: 'FAKE', relayTarget: 'LBL-9', dpi: 203, labelWidthMm: 100, labelHeightMm: 150 })).statusCode).toBe(400)
    expect(kindsOf(await plan())).toEqual([])
    await addLot('SHEETS', ['H-sheets'])
    await sewnOrder('sheets', await salesOrderLine(16, 'SO-SHEETS'), 6, 'H-sheets', { bundleSize: 2 })
    const [first, second, third] = BASKETS.sheets as [Json, Json, Json]
    expect((await basketRead(bench, first)).check.rights.waits).toEqual([])
    const jobs = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PrintJob" WHERE "recordId" = $1`, [cellOf('sheets')]))[0]!.n
    const fetched = (entryIds: string[], session = 'labeller') => call(session, 'POST', '/production/serials/labels/pdf', { entryIds }, freshKey())

    // The size went off the product's list after the garments were made: the basket still opens, and says what its label waits for.
    const sizeIs = (from: string, to: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrderSize" SET size = '${to}' WHERE id = '${cellOf('sheets')}' AND size = '${from}'; COMMIT;`)
    await sizeIs('50', 'OLD')
    const off = (await basketRead(bench, first)).check.rights.waits as Json[]
    await sizeIs('OLD', '50')
    expect(off.length).toBeGreaterThan(0)
    expect(off.filter((wait) => wait.code === 'LABELS').every((wait) => ['NO_MEASURES', 'CERTIFICATE'].includes(wait.label))).toBe(true)

    await tickAll(first)
    const clientEventId = press()
    await pin(bench)
    const pass = (status: number) => as(bench, 'POST', passUrl(first), { clientEventId }, status)
    const passed = await pass(201)
    expect(passed).toMatchObject({ released: true, waits: [], labels: { printed: 2, problem: null, pdf: [expect.any(String)] } })
    // The answer was lost: the same press names the same prints, and counts nothing twice.
    expect((await pass(200)).labels).toEqual(passed.labels)
    expect([await labelsOf('sheets'), await jobs()]).toEqual([2, 0])
    const file = await fetched(passed.labels.pdf)
    expect([file.statusCode, file.headers['content-type'], file.headers['cache-control']]).toEqual([200, 'application/pdf', 'no-store'])
    expect(pdfPageCount(file.rawPayload)).toBe(2)
    expect(pdfFlatText(file.rawPayload)).toContain(WO.sheets.batchNumber)
    // Fetched again it is the same labels, and no more of them.
    expect(pdfPageCount((await fetched(passed.labels.pdf)).rawPayload)).toBe(2)
    expect(await labelsOf('sheets')).toBe(2)

    // The office passes the others together; what the press answers is one print.
    await stepped(inspector1)
    const { results } = await as(inspector1.browser, 'POST', '/production/baskets/pass-and-release', { baskets: [second, third].map((basket) => ({ bundleId: basket.id, clientEventId: press(), points: POINTS })) }, 200)
    const ids = (results as Json[]).flatMap((result) => result.answer.labels.pdf as string[])
    expect(ids).toHaveLength(2)
    expect(pdfPageCount((await fetched(ids)).rawPayload)).toBe(4)

    // Who may not print them, and a print that went to a printer: not found. Later than some minutes: printed again, with the reason.
    for (const session of ['viewer', 'otherParty']) expect([403, 404], session).toContain((await fetched(ids, session)).statusCode)
    const atPrinter = (await admin<{ id: string }>(`SELECT id::text FROM "GarmentLabelPrint" WHERE "printerId" IS NOT NULL AND kind = 'PRINT' LIMIT 1`))[0]!.id
    for (const id of [atPrinter, newId()]) expect((await fetched([id])).statusCode).toBe(404)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "GarmentLabelPrint" SET "createdAt" = "createdAt" - interval '16 minutes' WHERE id = '${ids[0]}'; COMMIT;`)
    expect((await fetched([ids[0]!])).statusCode).toBe(409)
    const again = await ok('labeller', 'POST', `/production/serials/work-orders/${WO.sheets.id}/reprint`, { workOrderSizeId: cellOf('sheets'), count: 1, reason: 'The paper was torn (made up).' }, 201)
    expect(again).toMatchObject({ printerId: null, pdf: [expect.any(String)], reprinted: { job: null, problem: null } })
    expect(pdfPageCount((await fetched(again.pdf)).rawPayload)).toBe(1)
    expect([await labelsOf('sheets'), await jobs()]).toEqual([6, 0])

    // The lining's material loses its fibres, and the label never named them: said before the print, with the part and the material, and no stop for good.
    const lining = (await admin<{ id: string; composition: unknown }>(`SELECT i.id::text, i.composition FROM "BomLine" b JOIN "Item" i ON i.id = b."itemId" WHERE b."revisionId" = (SELECT "styleRevisionId" FROM "WorkOrder" WHERE id = $1) AND i.kind = 'LINING'`, [WO.sheets.id]))
    expect(lining.length).toBeGreaterThan(0)
    const template = (await admin<{ l: string }>(`SELECT "labelTemplateId"::text AS l FROM "WorkOrder" WHERE id = $1`, [WO.sheets.id]))[0]!.l ?? (await plan()).label.id
    const typed = (await admin<{ c: unknown }>(`SELECT composition AS c FROM "LabelTemplate" WHERE id = $1`, [template]))[0]!.c
    const fibresAre = (material: unknown, label: unknown) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Item" SET composition = ${material === null ? 'NULL' : `'${JSON.stringify(material)}'::jsonb`} WHERE id IN (${lining.map((row) => `'${row.id}'`).join()}); UPDATE "LabelTemplate" SET composition = '${JSON.stringify(label)}'::jsonb WHERE id = '${template}'; COMMIT;`)
        await fibresAre(null, [])
    // Released garments whose labels are away: owed again, and the press says why it prints none.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = '${cellOf('sheets')}'; COMMIT;`)
    expect((await owedOf({ workOrderId: WO.sheets.id })).total).toBe(6)
    const printNow = (key = freshKey()) => as(inspector1.browser, 'POST', '/production/serials/owed/print', { workOrderId: WO.sheets.id }, 200, key)
    const bare = await printNow()
    expect(bare).toMatchObject({ printed: 0, waits: [{ label: 'NO_FIBRES', labelWhy: { parts: ['LINING'], materials: [{ id: lining[0]!.id }] } }] })
    expect(kindsOf(await plan())).toContain('FIBRES')
    expect((await ok('docs', 'GET', `/product/styles/${A.style}/compliance`)).compliance.fibres).toMatchObject({ parts: ['LINING'] })
    // Who may print no labels says nothing here; a reason of one letter is none.
    const without = (session: string, reason: string) => call(session, 'POST', `/production/serials/work-orders/${WO.sheets.id}/without-fibres`, { reason }, freshKey())
    for (const session of ['viewer', 'otherParty']) expect([403, 404], session).toContain((await without(session, 'The fibres are on another label.')).statusCode)
    expect((await without('labeller', 'x')).statusCode).toBe(400)
    // A label that several products share takes the yes too.
    const shared = (styleId: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "LabelTemplate" SET "styleId" = ${styleId} WHERE id = '${template}'; COMMIT;`)
    if ((await admin<{ l: string | null }>(`SELECT "labelTemplateId"::text AS l FROM "WorkOrder" WHERE id = $1`, [WO.sheets.id]))[0]!.l === null) await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrder" SET "labelTemplateId" = '${template}' WHERE id = '${WO.sheets.id}'; COMMIT;`)
    await shared('NULL')
    // Two people at once: one yes, kept with its reason; then the same press prints, and the fibres filled in later stand on the label.
    const both = await Promise.all([1, 2].map(() => without('labeller', 'The fibres are on another label.')))
    expect(both.map((answer) => answer.statusCode), both.map((answer) => answer.body).join()).toEqual([200, 200])
    expect(await admin(`SELECT kind::text, reason, named, "bundleId", "recordId"::text AS label FROM "HoldPass" WHERE "workOrderId" = $1`, [WO.sheets.id])).toEqual([{ kind: 'LABEL_FIBRES', reason: 'The fibres are on another label.', named: [`LINING|FIBRES|${lining[0]!.id}`], bundleId: null, label: template }])
    expect((await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND after ? 'labelWithoutFibres' ORDER BY at LIMIT 1`, [WO.sheets.id]))[0]!.after.labelWithoutFibres).toMatchObject({ labelTemplateId: template, parts: ['LINING'] })
    const now = await printNow()
    expect(now).toMatchObject({ printed: 6, waits: [] })
    expect(pdfFlatText((await fetched(now.pdf)).rawPayload)).not.toContain('polyester')
    await fibresAre([{ fibre: 'polyester', percent: '100' }], [])
    // Nothing is missing any more: there is nothing to say yes to.
    expect((await without('labeller', 'The fibres are on another label.')).statusCode).toBe(409)
    expect(pdfFlatText((await fetched(now.pdf)).rawPayload)).toContain('100% polyester')
    // The work order gets a cotton lining in its place: the list and the label's own words speak of a material that is not in the garments.
    const cottonLining = newId()
    const substitute = newId()
    await fibresAre([{ fibre: 'polyester', percent: '100' }], [{ part: 'lining', fibres: [{ fibre: 'polyester', percent: '100' }] }])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Item" SELECT (jsonb_populate_record(i, jsonb_build_object('id', '${cottonLining}', 'code', 'SEED-LIN-COT', 'name', 'Cotton lining (made up)', 'composition', '[{"fibre":"cotton","percent":"100"}]'::jsonb))).* FROM "Item" i WHERE i.id = '${lining[0]!.id}';
      INSERT INTO "MaterialSubstitution" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", "bomLineId", "fromItemId", "toItemId", quantity, uom, "baseQuantity", reason, "ruleAnswer", status)
      SELECT '${substitute}', '${A.tenant}', '${A.siteA1}', w.id, w."styleRevisionId", b.id, b."itemId", '${cottonLining}', 1, b.uom, 1, 'Short (made up).', '{}', 'APPROVED' FROM "WorkOrder" w JOIN "BomLine" b ON b."revisionId" = w."styleRevisionId" AND b."itemId" = '${lining[0]!.id}' WHERE w.id = '${WO.sheets.id}' LIMIT 1; COMMIT;`)
    // The yes of before was for something else: it is asked again, with both materials.
    expect((await fetched(now.pdf)).statusCode).toBe(409)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "GarmentLabelPrint" WHERE "workOrderSizeId" = '${cellOf('sheets')}'; COMMIT;`)
    expect(await printNow()).toMatchObject({ printed: 0, waits: [{ label: 'NO_FIBRES', labelWhy: { parts: ['LINING'], materials: [{ id: lining[0]!.id, lacks: 'SUBSTITUTE', by: 'Cotton lining (made up)' }] } }] })
    expect((await without('labeller', 'The fibres are on another label.')).statusCode).toBe(200)
    const swapped = await printNow()
    expect(swapped).toMatchObject({ printed: 6, waits: [] })
    expect(pdfFlatText((await fetched(swapped.pdf)).rawPayload)).not.toMatch(/polyester/)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "HoldPass" WHERE "workOrderId" = $1`, [WO.sheets.id]))[0]!.n).toBe(2)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "MaterialSubstitution" WHERE id = '${substitute}'; DELETE FROM "Item" WHERE id = '${cottonLining}'; COMMIT;`)
    await fibresAre(lining[0]!.composition, typed)
    await shared(`'${A.style}'`)
    await admin(`UPDATE "Printer" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [active])
    usePrintRelays(printRelays({ FAKE: fakePrintRelay({ environment: 'test' }) }))
  })

  it('a stranger to the customer reads nothing of it', async () => {
    expect(await ok('otherParty', 'GET', `/production/serials/owed?orderId=${orderId}`)).toEqual({ total: 0, toLook: 0, lines: [] })
  })
})

// ---- a check of the whole order --------------------------------------------------------------------------------------------------------

describe('a product that is checked on a sampling plan', () => {
  const rowOf = async (basket: Json) => ((await checkLists(inspector1.browser)).waiting as Json[]).find((row) => row.bundleId === basket.id)
  const cardOf = async (basket: Json) => ((await ok('planner', 'GET', `/production/baskets/board?salesOrderId=${orderId}`)).columns as Json[]).flatMap((column) => column.baskets as Json[]).find((card) => card.bundleId === basket.id)
  const todayRows = async (person: Person) => ((await person.browser.get('/home/today?limit=200', { headers: inCompany })).body.items as Json[]).filter((item) => item.kind === 'FINAL_INSPECTION' && item.record.id === WO.plan.id)
  let orderId = ''
  let traced = 'BATCH'
  let planId = ''
  const tracedAs = (way: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Style" SET "garmentTracking" = '${way}' WHERE id = '${A.style}'; COMMIT;`)

  beforeAll(async () => {
    planId = newId()
    const [versionId, author, approver] = [newId(), inspector2.id, supervisor.id]
    await admin(`INSERT INTO "InspectionPlan" (id, "tenantId", "companyId", code, stage, name, "ownerId", "appliesTo") VALUES ($1, $2, $3, 'FIN-LOT', 'FINAL', 'Final by sample', $4, $5::jsonb)`, [planId, A.tenant, A.companyA, author, JSON.stringify([{ kind: 'STYLE', value: A.style }])])
    await admin(`INSERT INTO "InspectionPlanVersion" (id, "tenantId", "companyId", "planId", number, "authorId", "samplingMethod", "fixedSampleSize") VALUES ($1, $2, $3, $4, 1, $5, 'FIXED', 1)`, [versionId, A.tenant, A.companyA, planId, author])
    await admin(`INSERT INTO "InspectionPlanCheck" (id, "tenantId", "planVersionId", "sortOrder", code, "labelIt", "labelEn", type, "checkClass", mandatory, "photoRequired") VALUES ($1, $2, $3, 10, 'SEAMS', 'Cuciture', 'Seams', 'PASS_FAIL', 'MAJOR', true, false)`, [newId(), A.tenant, versionId])
    await admin(`UPDATE "InspectionPlanVersion" SET status = 'APPROVED', "approvedById" = $2, "approvedAt" = now(), "approvalSha256" = repeat('a', 64) WHERE id = $1`, [versionId, approver])
    await addLot('PLAN', ['H19'])
    const line = await salesOrderLine(12, 'SO-PLAN')
    orderId = (await admin<{ id: string }>('SELECT "orderId"::text AS id FROM "SalesOrderLine" WHERE id = $1', [line]))[0]!.id
    // Made as batches: no serial number is asked at the sewing.
    traced = (await admin<{ way: string }>('SELECT "garmentTracking"::text AS way FROM "Style" WHERE id = $1', [A.style]))[0]!.way
    await tracedAs('BATCH')
    await sewnOrder('plan', line, 2, 'H19')
    // Its papers (a new version of the ones there are).
    const [revision] = await admin<{ id: string }>(`SELECT id::text AS id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [A.style])
    for (const language of ['it', 'en']) await fileTravelDocuments(app, 'docs', A.style, revision!.id, language)
  })
  // The plan ends with this part: the product is checked at the bench again.
  afterAll(async () => {
    await tracedAs(traced)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "InspectionPlanVersion" SET status = 'RETIRED', "retiredAt" = now(), "retiredById" = "approvedById" WHERE "planId" = (SELECT id FROM "InspectionPlan" WHERE code = 'FIN-LOT'); COMMIT;`)
  })

  it('waits for its final inspection also when its basket stands past the quality step: in the list, on Today, on the order', async () => {
    const [packed, waiting] = BASKETS.plan as [Json, Json]
    await leaderMoves('plan', packed, 40, 'FORWARD')
    expect((await basketRead(bench, packed)).place.operationId).toBe(opOf('plan', 40))
    for (const basket of [packed, waiting]) {
      expect(await rowOf(basket)).toMatchObject({ state: 'TO_CHECK', way: { way: 'PAGE', why: 'PLAN', inspectionId: null } })
      expect(await cardOf(basket)).toMatchObject({ finalWait: 'INSPECTION', waitsRelease: false })
    }
    expect(await todayRows(inspector1)).toMatchObject([{ state: 'NOT_STARTED', category: 'ALERT', sentence: expect.stringContaining('2 pieces wait for their final inspection') }])
    // Who may not check is not asked to.
    expect(await todayRows(supervisor)).toEqual([])
    // Its ticket at the station: nothing to count or finish, and why, before anybody presses.
    const ticket = await as(bench, 'GET', `/production/scans/card?code=${waiting.code}`)
    expect(ticket).toMatchObject({ next: null, choose: [], hint: { code: 'WAITS_INSPECTION', message: expect.stringContaining(waiting.code) } })
    // And Packing does not take it while it waits.
    expect((await report('pack', 'plan', waiting, 40, 409)).error.issues[0].path).toBe('refusal/NOT_CHECKED')
  })

  it('names the check once it is open, and is back to "not started" when that one is cancelled', async () => {
    const basket = BASKETS.plan[0]!
    const opened = await inspector1.browser.post('/quality/inspections', { workOrderId: WO.plan.id, lotSize: 1, sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1, override: { reason: 'Counted on the table (made up).', codes: ['INSPECTION_LOT_OVER_FINISHED'] } })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    const { inspection } = opened.body as Json
    expect((await rowOf(basket))!.way).toEqual({ way: 'PAGE', why: 'OPEN_CHECK', inspectionId: inspection.id })
    expect(await todayRows(inspector1)).toMatchObject([{ state: 'OPEN' }])
    await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/cancel`, { version: inspection.version, reason: 'Later' })
    expect((await rowOf(basket))!.way.why).toBe('PLAN')
  })

  it('a scan that waited in the queue of a tablet is settled by the inspection: it leaves by itself, and nothing is counted twice', async () => {
    const basket = BASKETS.plan[1]!
    let seq = Math.floor(Date.now() / 1000)
    const event = (good: number) => ({ clientEventId: press(), seq: (seq += 1), kind: 'production.scan.report', occurredAt: new Date().toISOString(), workerId: benchWorker, payload: { code: basket.code, workOrderOperationId: opOf('plan', 30), good } })
    const sync = async (sent: Json) => ((await as(bench, 'POST', '/floor/sync', { events: [sent] })).events as Json[])[0]!
    const kept = (sent: Json) => admin<Json>('SELECT status::text, "discardReason" FROM "FloorRefusedAction" WHERE "clientEventId" = $1 ORDER BY "createdAt"', [sent.clientEventId])
    const reports = () => admin<{ good: number }>(`SELECT "goodQuantity" AS good FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [basket.id, opOf('plan', 30)])
    const [same, other] = [event(1), event(0)]
    expect(await sync(same)).toMatchObject({ status: 'refused', refusal: { code: 'WAITS_INSPECTION', final: false } })

    const opened = await inspector1.browser.post('/quality/inspections', { workOrderId: WO.plan.id, lotSize: 1, sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1, basketIds: [basket.id] })
    expect(opened.status, JSON.stringify(opened.body)).toBe(201)
    const { inspection } = opened.body as Json
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) })
    expect(await reports()).toEqual([{ good: 1 }])

    expect(await sync(same)).toMatchObject({ status: 'duplicate', result: { type: 'Inspection', id: inspection.id }, refusal: null })
    expect(await reports()).toEqual([{ good: 1 }])
    expect((await kept(same)).every((row) => row.status !== 'OPEN')).toBe(true)
    // One that counted something else says what the inspection did not: a person looks at it.
    expect(await sync(other)).toMatchObject({ status: 'refused' })
    // Another person's, while this one is signed in: it waits for them, nothing is refused and nothing is written in anybody's name.
    const theirs = { ...event(1), workerId: A.operatorA1 }
    expect(await sync(theirs)).toMatchObject({ status: 'waiting', result: null, refusal: { id: null, code: 'OTHER_WORKER' } })
    expect([await kept(theirs), await reports()]).toEqual([[], [{ good: 1 }]])
  })

  it('inspected, sent back, mended and carried on by a hand: Packing waits for a new inspection', async () => {
    const basket = BASKETS.plan[1]!
    await leaderMoves('plan', basket, 20, 'BACK')
    await report('sew1', 'plan', basket, 20)
    expect((await basketRead(bench, basket)).place.operationId).toBe(opOf('plan', 30))
    await carriedOn('plan', basket)
    const { inspection } = await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO.plan.id, lotSize: 1, sampleSize: 1, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 1, basketIds: [basket.id] }, 201)
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', `/quality/inspections/${inspection.id}/decide`, { version: inspection.version, result: 'PASS', notMakerStatement: true, checklist: POINTS.map((code) => ({ code, ok: true })) })
    const page = await basketRead(bench, basket)
    expect([page.place.operationId, page.inspection]).toEqual([opOf('plan', 40), null])
    expect(await packed('plan', basket)).not.toBe('refusal/NOT_CHECKED')
  })

  /** One garment of a new order, cut and sewn, and its inspection on the plan opened. */
  async function inspected(name: Orders, way: 'BATCH' | 'SERIAL', before: () => Promise<void> = async () => undefined): Promise<{ readonly id: string; readonly path: string; readonly sheet: Json }> {
    await tracedAs(way)
    const protectors = `T-${run}-PRO-${name}`
    if (way === 'SERIAL') await admin(`INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", code, "qualityStatus", "qualityDecidedAt", "receivedAt") VALUES ($1, $2, $3, $4, $5, $6, 'RELEASED', now(), now())`, [newId(), A.tenant, A.companyA, A.siteA1, A.protector, protectors])
    await addLot(name.toUpperCase(), [`H-${name}`])
    await sewnOrder(name, await salesOrderLine(11, `SO-${name.toUpperCase()}`), 1, `H-${name}`, way === 'SERIAL' ? { protectors } : {})
    await before()
    const { inspection } = await as(inspector1.browser, 'POST', '/quality/inspections', { workOrderId: WO[name].id, lotSize: 1, planId }, 201)
    const path = `/quality/inspections/${inspection.id}`
    return { id: inspection.id, path, sheet: await as(inspector1.browser, 'GET', `${path}/sheet`) }
  }
  /** Every check of the plan answered, the one garment counted, and signed as passed. */
  async function passes(path: string, from: Json): Promise<Json> {
    const answered = await as(inspector1.browser, 'PUT', `${path}/results`, { version: from.inspection.version, results: [{ checkCode: 'SEAMS', outcome: 'PASS' }] })
    const counted = await as(inspector1.browser, 'POST', `${path}/count`, { version: answered.inspection.version, inspected: 1 })
    await stepped(inspector1)
    return (await as(inspector1.browser, 'POST', `${path}/decide`, { version: counted.inspection.version, result: 'PASS' })).inspection
  }

  it.each([
    ['BATCH', 'sampled'],
    ['SERIAL', 'numbered'],
  ] as const)('no label before the inspection (%s): it asks for no number; it passes, the labels print, somebody looks at them, and the garment leaves', async (way, name) => {
    const { id, path, sheet } = await inspected(name, way)
    const cell = { workOrderSizeId: cellOf(name) }
    expect(sheet.identity).toMatchObject({ mode: way, later: true, done: true, ok: null, words: 'The labels come after this inspection. A person looks at each one when it is sewn in.' })
    // No label prints for a garment that may still fail, and there is no number to read.
    await ok('sew1', 'POST', `/production/serials/work-orders/${WO[name].id}/labels`, {}, 409)
    await as(inspector1.browser, 'POST', `${path}/identity`, { version: sheet.inspection.version, add: ['SEED-1'] }, 400)

    expect(await passes(path, sheet)).toMatchObject({ status: 'PASSED' })
    const [record] = await admin<{ checklist: Json[] }>('SELECT checklist FROM "Inspection" WHERE id = $1', [id])
    expect(record!.checklist.find((entry) => entry.code === 'IDENTITY')).toMatchObject({ ok: null, later: true })

    // Now its label prints, and it is released.
    await ok('sew1', 'POST', `/production/serials/work-orders/${WO[name].id}/labels`, {}, 201)
    const serials = await admin<{ id: string }>('SELECT id::text AS id FROM "GarmentSerial" WHERE "workOrderId" = $1', [WO[name].id])
    expect(serials).toHaveLength(way === 'SERIAL' ? 1 : 0)
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', '/quality/releases', { inspectionId: id, ...cell, quantity: 1, ...(way === 'SERIAL' ? { serialIds: serials.map((serial) => serial.id) } : {}) }, 201)
    // The signed inspection still says what it said, though the label is there.
    expect((await as(inspector1.browser, 'GET', `${path}/sheet`)).identity).toMatchObject({ later: true })

    // Nobody looked at the label yet, whatever the plan asked: once, and the garment leaves without a word.
    const owed = async (on: Json) => (await owedOf(on)) as { total: number; toLook: number }
    expect(await owed({ workOrderId: WO[name].id })).toMatchObject({ total: 0, toLook: 1 })
    const [from] = await admin<{ line: string; order: string }>('SELECT c."salesOrderLineId" AS line, l."orderId" AS "order" FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE c.id = $1', [cell.workOrderSizeId])
    const [shipment, line] = [newId(), newId()]
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, status, "shipTo", "updatedAt") VALUES ('${shipment}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.brand}', '${from!.order}', 'T-${run}-${name}', 'PACKED', '{}', now());
      INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity, "updatedAt") VALUES ('${line}', '${A.tenant}', '${A.siteA1}', '${A.brand}', '${shipment}', '${WO[name].id}', '${cell.workOrderSizeId}', '${from!.line}', '50', 1, now());
      UPDATE "GarmentSerial" SET "shipmentLineId" = '${line}' WHERE "workOrderId" = '${WO[name].id}'; COMMIT;`)
    expect(await owed({ shipmentId: shipment })).toMatchObject({ total: 0, toLook: 1 })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { ...cell, shipmentId: shipment, quantity: 1 }, 200)
    expect([await owed({ shipmentId: shipment }), await owed({ workOrderId: WO[name].id })]).toMatchObject([{ total: 0, toLook: 0 }, { total: 0, toLook: 0 }])
  })

  it('a label of a batch that was printed ahead is asked for at the inspection as before; it reads one number once, so somebody still looks at each label', async () => {
    const { path, sheet } = await inspected('tagged', 'BATCH', async () => {
      await admin(`INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "createdAt", "bundleId") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, $2, 'PRINT', 'BATCH', 1, w."batchNumber", $5::timestamptz, $3 FROM "WorkOrder" w WHERE w.id = $4`, [newId(), cellOf('tagged'), BASKETS.tagged[0]!.id, WO.tagged.id, new Date(h.clock.now().getTime() - 60_000).toISOString()])
    })
    expect(sheet.identity).toMatchObject({ mode: 'BATCH', later: false, done: false })
    const answered = await as(inspector1.browser, 'PUT', `${path}/results`, { version: sheet.inspection.version, results: [{ checkCode: 'SEAMS', outcome: 'PASS' }] })
    const counted = await as(inspector1.browser, 'POST', `${path}/count`, { version: answered.inspection.version, inspected: 1 })
    await stepped(inspector1)
    const early = await inspector1.browser.post(`${path}/decide`, { version: counted.inspection.version, result: 'PASS' })
    expect([early.status, pathsOf((early.body as Json).error)]).toEqual([400, ['body/identity']])
    const scanned = await as(inspector1.browser, 'POST', `${path}/identity`, { version: counted.inspection.version, add: [sheet.identity.batchNumber] })
    expect(scanned.identity).toMatchObject({ done: true, ok: true })
    const { inspection } = await as(inspector1.browser, 'POST', `${path}/decide`, { version: scanned.inspection.version, result: 'PASS' })
    await as(inspector1.browser, 'POST', '/quality/releases', { inspectionId: inspection.id, workOrderSizeId: cellOf('tagged'), quantity: 1 }, 201)
    expect(await owedOf({ workOrderId: WO.tagged.id })).toMatchObject({ total: 0, toLook: 1 })
    await as(inspector1.browser, 'POST', '/production/serials/owed/looked', { workOrderSizeId: cellOf('tagged'), quantity: 1 }, 200)
    expect(await owedOf({ workOrderId: WO.tagged.id })).toMatchObject({ total: 0, toLook: 0 })
  })

  it('garments with a number of their own, printed ahead: the inspection reads each of them, and nobody is asked again', async () => {
    const [serialId, serial] = [newId(), `T-${run}-SN`]
    const { path, sheet } = await inspected('counted', 'SERIAL', async () => {
      const before = new Date(h.clock.now().getTime() - 60_000).toISOString()
      await admin(`INSERT INTO "GarmentSerial" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", serial, "bundleId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`, [serialId, A.tenant, A.siteA1, WO.counted.id, cellOf('counted'), serial, BASKETS.counted[0]!.id, before])
      await admin(`INSERT INTO "GarmentLabelPrint" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", kind, tracking, quantity, "batchNumber", "createdAt", "serialIds") SELECT $1, w."tenantId", w."companyId", w."siteId", w.id, $2, 'PRINT', 'SERIAL', 1, w."batchNumber", $5::timestamptz, ARRAY[$3::uuid] FROM "WorkOrder" w WHERE w.id = $4`, [newId(), cellOf('counted'), serialId, WO.counted.id, before])
    })
    expect(sheet.identity).toMatchObject({ mode: 'SERIAL', later: false, done: false, target: 1 })
    const scanned = await as(inspector1.browser, 'POST', `${path}/identity`, { version: sheet.inspection.version, add: [serial] })
    expect(scanned.identity).toMatchObject({ done: true, ok: true })
    const inspection = await passes(path, scanned)
    await stepped(inspector1)
    await as(inspector1.browser, 'POST', '/quality/releases', { inspectionId: inspection.id, workOrderSizeId: cellOf('counted'), quantity: 1, serialIds: [serialId] }, 201)
    expect(await owedOf({ workOrderId: WO.counted.id })).toMatchObject({ total: 0, toLook: 0 })
  })
})

// ---- made to one person's measures ------------------------------------------------------------------------------------------------------

describe('made to measure: from the print to the release, the certificate is asked for that and never for a size', () => {
  const WITHOUT = { override: { reason: 'The label is on the garment already.', codes: ['GARMENT_LABELS_OUTSIDE'] } }
  const fixture = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  const covers = (sizes: string, toMeasure: boolean) => fixture(`UPDATE "CertificateCoverage" SET sizes = '${sizes}', "allowsMadeToMeasure" = ${toMeasure} WHERE "styleId" = '${A.style}'`)

  /** A confirmed order of one suit made to measure (its measures are in the order's files, or in a record). */
  async function measuredOrder(number: string, startSize: string | null, record: string | null = null): Promise<string> {
    const line = await salesOrderLine(12, number)
    await fixture(`DELETE FROM "SalesOrderLineSize" WHERE "lineId" = '${line}'; UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', "measurementProfileId" = ${record === null ? 'NULL' : `'${record}'`}, "baseSize" = ${startSize === null ? 'NULL' : `'${startSize}'`}, quantity = 1 WHERE id = '${line}'`)
    return (await admin<{ id: string }>('SELECT "orderId"::text AS id FROM "SalesOrderLine" WHERE id = $1', [line]))[0]!.id
  }
  /** Printed and started, past everything a person may pass; what cannot be passed is the answer. */
  async function start(name: Orders, orderId: string): Promise<{ readonly asked: string[]; readonly refused: Json | null }> {
    let codes: string[] = []
    for (let tries = 0; tries < 5; tries += 1) {
      const response = await call('starter', 'POST', `/production/orders/${orderId}/print-and-start`, codes.length === 0 ? {} : { materialReason: 'Made-up: it comes tomorrow', override: { reason: 'Made-up: start it all the same', codes } }, freshKey())
      if (response.statusCode < 300) {
        const [work] = await admin<{ id: string }>(`SELECT DISTINCT c."workOrderId"::text AS id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1`, [orderId])
        WO[name] = (await ok('planner', 'GET', `/production/work-orders/${work!.id}`)).workOrder
        BASKETS[name] = await admin('SELECT id::text AS id, code, quantity FROM "Bundle" WHERE "workOrderId" = $1', [work!.id])
        return { asked: codes, refused: null }
      }
      const issues = (response.json() as Json).error.issues as Json[]
      const next = [...new Set([...codes, ...issues.map((issue) => (issue.path as string).split('/').at(-1)!)])]
      if (next.length === codes.length) return { asked: codes, refused: (response.json() as Json).error }
      codes = next
    }
    throw new Error(`Still refused: ${codes.join(', ')}`)
  }
  async function sewn(name: Orders): Promise<Json> {
    const basket = BASKETS[name][0]!
    await report('cutter', name, basket, 10)
    await report('sew1', name, basket, 20)
    return basket
  }

  beforeAll(async () => {
    await fixture(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = '${A.siteA1}'; UPDATE "Style" SET "garmentTracking" = 'BATCH', "mtmAllowed" = true WHERE id = '${A.style}'`)
    // Its papers (a new version of the ones there are).
    const [revision] = await admin<{ id: string }>(`SELECT id::text AS id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [A.style])
    for (const language of ['it', 'en']) await fileTravelDocuments(app, 'docs', A.style, revision!.id, language)
  })

  it('a suit made to measure of a product with sizes: the certificate names another size and covers what is made to measure', async () => {
    await covers('{48}', true)
    const { asked } = await start('measured', await measuredOrder('SO-MTM', null))
    // Nobody wrote the size its pattern starts from: the one that is used is said, and a tick is enough.
    expect(asked).toContain('NO_START_SIZE')
    await withoutLabel('measured')
    const basket = await sewn('measured')
    expect(await pressOffice(inspector2, basket, WITHOUT)).toMatchObject({ released: true, waits: [] })
  })

  it('a certificate that does not cover it stops the print, and the final check of one that was started before, each in words', async () => {
    await covers('{}', true)
    await start('refused', await measuredOrder('SO-MTN', '50'))
    await withoutLabel('refused')
    const basket = await sewn('refused')
    await covers('{}', false)
    const { refused } = await start('measured', await measuredOrder('SO-MTO', '50'))
    expect(JSON.stringify(refused)).toContain('does not cover made-to-measure units')
    const answer = await pressOffice(inspector2, basket, WITHOUT)
    expect(answer.released).toBe(false)
    expect(JSON.stringify(answer.waits)).toContain('does not cover made-to-measure units')
  })

  it('a record of measures is compared with the covered sizes, on the floor too, whose own role may not see a body', async () => {
    const chest = (min: string, max: string) =>
      fixture(`UPDATE "Size" SET "bodyMeasures" = '{"chest":{"min":"${min}","max":"${max}","unit":"cm"}}' WHERE "scaleId" = (SELECT "sizeScaleId" FROM "Style" WHERE id = '${A.style}')`)
    // A record of the customer of the order that is there.
    const [record] = await admin<{ id: string; chest: string }>(`SELECT id::text AS id, measurements->'chest'->>'value' AS chest FROM "MeasurementProfile" WHERE "tenantId" = $1 AND "partyId" = $2 AND measurements ? 'chest' ORDER BY id LIMIT 1`, [A.tenant, A.brand])
    expect(Number(record!.chest)).toBeGreaterThan(80)
    await covers('{}', true)
    await chest('80', '120')
    await start('recorded', await measuredOrder('SO-MTQ', '50', record!.id))
    await withoutLabel('recorded')
    const basket = await sewn('recorded')
    await chest('40', '60')
    await tickAll(basket)
    const held = await pressBench(basket, WITHOUT)
    expect(held.released).toBe(false)
    // Which place on the body, and never its number: not on the floor's screens, and not in the history of refusals, which nobody can erase.
    const OUTSIDE = 'The person\'s chest is outside what the certificate covers.'
    expect(JSON.stringify(held.waits)).toContain(OUTSIDE)
    const labels = await ok('sew1', 'GET', `/production/serials/work-orders/${WO.recorded.id}`)
    expect((labels.cells as Json[]).map((cell) => cell.gate.words)).toEqual([OUTSIDE])
    const refusals = await admin<{ reason: string; explanation: Json }>('SELECT reason, explanation FROM "GateEvent" WHERE "subjectId" = $1', [WO.recorded.id])
    expect(refusals.map((row) => row.reason).join(' ')).toContain(OUTSIDE)
    for (const said of [held, labels, refusals]) expect(JSON.stringify(said)).not.toContain(`${record!.chest} cm`)
    await chest('80', '120')
    expect(await pressBench(basket, WITHOUT)).toMatchObject({ released: true, waits: [] })
  })

  it('a product without sizes', async () => {
    await covers('{}', true)
    // The label of such a product is a part of its own (compliance/labels): here it has none.
    await fixture(`UPDATE "Style" SET sizes = '{}', "baseSize" = NULL WHERE id = '${A.style}'; UPDATE "LabelTemplate" SET status = 'RETIRED' WHERE "styleId" = '${A.style}'`)
    const { asked, refused } = await start('sizeless', await measuredOrder('SO-MTP', null))
    expect(refused).toBeNull()
    // It has no size to start from: nothing is guessed, nothing is asked.
    expect(asked).not.toContain('NO_START_SIZE')
    await withoutLabel('sizeless')
    const basket = await sewn('sizeless')
    expect(await pressOffice(inspector2, basket, WITHOUT)).toMatchObject({ released: true, waits: [] })
  })
})
