import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { newId } from '@nexus/factory-domain/core/ids'
import type { FastifyPluginAsync, RouteOptions } from 'fastify'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPacking } from '../../../../../../../packages/factory-db/seed/packing'
import { seed as seedPrivacy } from '../../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction } from '../../../../../../../packages/factory-db/seed/production'
import { seed as seedQuality } from '../../../../../../../packages/factory-db/seed/quality'
import { seed as seedShipping } from '../../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../../core/app'
import { routesFiles } from '../../../../core/autoload'
import { testAuthenticator, type SessionContext } from '../../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../../platform/auth/sessions/testing/harness'
import { useTestWebOrigin } from '../../../../platform/email-out/testing'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../documents/testing/compliance'

/**
 * The world of the packing phone: a throwaway PostgreSQL 17 database from the migrations (row-level security, column grants and guards are
 * real) with the app's own routes. Jackets of a seeded style are cut, put in baskets, sewn and passed by an inspector of the office with
 * one press, so they stand at Packing with their hang tag, paper and bag still to be said, exactly as in the factory. Two packers, a
 * warehouse person and a phone of each packer. Route: 10 cut, 20 sew, 30 final inspection, 40 pack. Every name and number is made up.
 */

export type Json = Record<string, any>
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type Session = 'planner' | 'sales' | 'cutter' | 'sew1' | 'docs' | 'warehouse' | 'pia' | 'omar' | 'table' | 'elsewhere' | 'worker' | 'lead' | 'otherLead' | 'hands'

const POINTS = ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED']
const PACKER: Permission[] = ['floor.work', 'production.scan', 'shipping.pack', 'print.view', 'print.labels']
const WAREHOUSE: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.settings.view', 'shipping.settings.manage', 'shipping.packaging.manage', 'shipping.ddt.issue', 'print.view', 'print.labels']

const ADDRESS = { line1: 'Via Inventata 12', postalCode: '00000', city: 'Seedville', province: 'MI', country: 'IT' }

export interface Order {
  readonly workOrder: Json
  readonly baskets: readonly Json[]
  readonly cellId: string
  readonly lineId: string
  readonly orderId: string
}

export interface World {
  readonly h: Harness
  readonly app: FastifyInstance
  readonly ids: { readonly tenant: string; readonly companyA: string; readonly siteA1: string; readonly brand: string; readonly style: string; readonly labelPrinter: string; readonly pia: string; readonly omar: string; readonly lead: string; readonly otherLead: string }
  admin<T = Json>(sql: string, values?: unknown[]): Promise<T[]>
  /** Past the guards: made-up facts only, never what a test then proves. */
  force(sql: string, values?: unknown[]): Promise<void>
  call(session: Session, method: Method, url: string, body?: unknown, key?: string): Promise<{ status: number; body: Json; text: string }>
  ok(session: Session, method: Method, url: string, body?: unknown, status?: number): Promise<Json>
  /** A 409 whose issue path names its code. */
  refusedFor(session: Session, method: Method, url: string, body: unknown, code: string): Promise<Json>
  /** A new order of black jackets, size 50, sewn in baskets of `bundleSize`; `passed`: the first ones, passed and released. */
  order(pieces: number, options?: { readonly bundleSize?: number; readonly passed?: number }): Promise<Order>
  pass(order: Order, count: number): Promise<void>
  papers(order: Order): Promise<void>
  /** The rights of the session `hands`, a worker of the site; `as`: who they are (Pia, or the leader of another team). */
  hands(permissions: readonly Permission[], as?: 'pia' | 'otherLead'): void
  shipment(order: Order, quantity: number): Promise<Json>
  close(): Promise<void>
}

/** The app's own route files, behind a plugin that shows each route as it registers. */
async function seenRoutes(root: string, see: (route: RouteOptions) => void): Promise<FastifyPluginAsync[]> {
  const spy: FastifyPluginAsync = async (instance) => {
    instance.addHook('onRoute', see)
  }
  // It must see the routes of the files after it: not encapsulated.
  Object.defineProperty(spy, Symbol.for('skip-override'), { value: true })
  const files: FastifyPluginAsync[] = []
  for (const file of routesFiles(root)) files.push(((await import(pathToFileURL(file).href)) as { default: FastifyPluginAsync }).default)
  return [spy, ...files]
}

/** `see`: called with each route of the app as it registers (a test that asks every door reads its schemas here). */
export async function packingWorld(ns: string, see?: (route: RouteOptions) => void): Promise<World> {
  useTestWebOrigin()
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
    bin: idOf('inventory:location:A1-STORE-01'),
    operatorA1: idOf('worker:A1:operator'),
    omar: newId(),
    piaPhone: newId(),
    omarPhone: newId(),
    lead: newId(),
    leadPhone: newId(),
    otherLead: newId(),
    otherLeadPhone: newId(),
    table: newId(),
    sew1: newId(),
    labelPrinter: newId(),
  }
  const TENANT: TestTenant = { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }
  const run = randomBytes(4).toString('hex')
  const h = await startHarness(ns.replaceAll('-', '_'))
  const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
  const force = async (sql: string, values: unknown[] = []): Promise<void> => {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  for (const seed of [seedCore, seedPrivacy, seedProduction, seedNumbering, seedFiles, seedQuality, seedShipping, seedPacking]) await seed({ db: h.database, namespace: ns })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA])

  // ---- people and devices
  const grant = (permissions: Permission[], more: Partial<Grant> = {}): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all', ...more })
  const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
  const floor = (actorId: string, deviceId: string, permissions: Permission[], siteId = A.siteA1): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId, siteId, deviceId, grants: [{ permissions, companies: [A.companyA], sites: [siteId], parties: 'all' }] })
  const FLOOR: Permission[] = ['floor.work', 'production.cut', 'production.bundles', 'production.scan', 'production.serials', 'inventory.issue', 'print.view', 'print.labels']
  const sessions: Record<Session, SessionContext> = {
    planner: office(['workorders.view', 'workorders.manage', 'workorders.release']),
    sales: office(['orders.view', 'orders.manage', 'orders.price.view']),
    docs: office(TRAVEL_DOCUMENT_PERMISSIONS),
    warehouse: office(WAREHOUSE),
    cutter: floor(A.operatorA1, idOf('device:A1:cutting'), FLOOR),
    sew1: floor(A.operatorA1, A.sew1, FLOOR),
    pia: floor(A.operatorA1, A.piaPhone, PACKER),
    omar: floor(A.omar, A.omarPhone, PACKER),
    table: floor(A.operatorA1, A.table, PACKER),
    elsewhere: floor(A.operatorA1, A.piaPhone, PACKER, idOf('site:A2')),
    worker: floor(A.operatorA1, A.piaPhone, ['floor.work', 'production.scan']),
    // Two team leaders who may pack; which team each leads is for the test to say.
    lead: floor(A.lead, A.leadPhone, [...PACKER, 'floor.lead']),
    otherLead: floor(A.otherLead, A.otherLeadPhone, [...PACKER, 'floor.lead']),
    // A worker at the sewing station whose rights a test gives (`hands`).
    hands: floor(A.operatorA1, A.sew1, []),
  }
  for (const [deviceId, stationId, name] of [
    [A.sew1, idOf('site:A1:station:SEW-01'), 'Sewing tablet'],
    [A.table, idOf('site:A1:station:PACK-01'), 'Packing table tablet'],
    [A.piaPhone, null, 'Phone of Pia'],
    [A.omarPhone, null, 'Phone of Omar'],
    [A.leadPhone, null, 'Phone of Lea'],
    [A.otherLeadPhone, null, 'Phone of Otto'],
  ] as const) {
    await force(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, $6, 'TABLET', 'ACTIVE', now())`, [deviceId, A.tenant, A.companyA, A.siteA1, stationId, name])
  }
  for (const [id, code, name] of [
    [A.omar, 'SEED-OMAR', 'Omar P.'],
    [A.lead, 'SEED-LEA', 'Lea L.'],
    [A.otherLead, 'SEED-OTTO', 'Otto L.'],
  ] as const)
    await force(`INSERT INTO "Worker" SELECT * FROM jsonb_populate_record(NULL::"Worker", (SELECT to_jsonb(w) || jsonb_build_object('id', $1::uuid, 'employeeCode', $3::text, 'displayName', $4::text, 'userId', NULL, 'employeeId', NULL) FROM "Worker" w WHERE w.id = $2))`, [id, A.operatorA1, code, name])
  await force(`UPDATE "Worker" SET "displayName" = 'Pia P.' WHERE id = $1`, [A.operatorA1])
  for (const id of [A.omar, A.lead, A.otherLead])
    await force(
      `INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime", "createdById")
       SELECT $1, "tenantId", "siteId", $2, "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", now(), now(), $2 FROM "WorkerNoticeAck" WHERE "workerId" = $3 LIMIT 1`,
      [newId(), id, A.operatorA1],
    )
  await admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'LBL-BOX', 'Made-up box label printer', 'LABEL_ZPL', 'FAKE', 'test-box:9100', 203, 100, 150)`, [A.labelPrinter, A.tenant, A.companyA, A.siteA1])

  const root = fileURLToPath(new URL('../../../..', import.meta.url))
  const app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, clock: h.clock, ...(see ? { routes: await seenRoutes(root, see) } : { routesRoot: root }), authenticate: testAuthenticator((request) => sessions[String(request.headers['x-test-session']) as Session] ?? null) },
  )
  let keys = 0
  const press = () => `press-${run}-${++keys}`
  const call: World['call'] = async (session, method, url, body, key) => {
    const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' || (body && typeof body === 'object' && 'clientScanId' in body) ? {} : { 'idempotency-key': key ?? press() }) }, ...(body === undefined ? {} : { payload: body as object }) })
    return { status: response.statusCode, body: (response.headers['content-type']?.toString().includes('json') ? response.json() : {}) as Json, text: response.body }
  }
  const ok: World['ok'] = async (session, method, url, body, status = 200) => {
    const answer = await call(session, method, url, body)
    if (answer.status !== status) throw new Error(`${session} ${method} ${url}: expected ${status}, got ${answer.status} ${answer.text}`)
    return answer.body
  }
  const refusedFor: World['refusedFor'] = async (session, method, url, body, code) => {
    const answer = await call(session, method, url, body)
    const path = answer.body.error?.issues?.[0]?.path
    if (answer.status !== 409 || path !== `refusal/${code}`) throw new Error(`${session} ${method} ${url}: expected 409 refusal/${code}, got ${answer.status} ${answer.text}`)
    return answer.body.error
  }

  // The inspector of the office passes baskets with one press.
  const person = await addUser(h, TENANT, { email: 'packing.inspector@example.com', role: 'quality_inspector' })
  const inspector = new Browser(h.app)
  if ((await inspector.signIn(TENANT.slug, person.email, person.password)).body.status !== 'signed_in') throw new Error('The inspector cannot sign in.')
  const secret = await enrolTotp(h, inspector)

  // ---- made-up leather, orders and baskets
  let orders = 0
  const addHide = async (n: number): Promise<string> => {
    const lotId = newId()
    const hideId = newId()
    const code = `T-${run}-H${n}`
    await admin(
      `INSERT INTO "Lot" (id, "tenantId", "companyId", "siteId", "itemId", "itemColourId", code, "dyeBatch", "qualityStatus", "qualityDecidedAt", "requiresCrViTest", "crViLimitMgKg", "crViStatus", "crViMgKg", "crViEvidence", "crViTestedAt", "receivedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, '7731', 'RELEASED', now(), true, '3.000', 'PASS', '1.100', 'LOT_REPORT', '2026-10-01', '2026-10-05T08:00:00Z')`,
      [lotId, A.tenant, A.companyA, A.siteA1, A.leather, A.leatherBLK, `T-${run}-L${n}`],
    )
    await admin(`INSERT INTO "Hide" (id, "tenantId", "siteId", "lotId", "itemId", code, area, "areaUom", "baseArea", grade, "thicknessMm") VALUES ($1, $2, $3, $4, $5, $6, '9000.0000', 'FT2', '9000.0000', 'A', '1.10')`, [hideId, A.tenant, A.siteA1, lotId, A.leather, code])
    await admin(
      `INSERT INTO "StockMove" (id, "tenantId", "companyId", "siteId", reason, "itemId", "itemColourId", "lotId", "hideId", "toLocationId", quantity, uom, "baseQuantity", "idempotencyKey", "occurredAt")
       VALUES ($1, $2, $3, $4, 'OPENING', $5, $6, $7, $8, $9, '9000.0000', 'FT2', '9000.0000', $10, now())`,
      [newId(), A.tenant, A.companyA, A.siteA1, A.leather, A.leatherBLK, lotId, hideId, A.bin, `packing-${run}-${n}`],
    )
    return code
  }
  const salesOrderLine = async (pieces: number, n: number): Promise<string> => {
    const orderId = newId()
    const lineId = newId()
    await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) =>
      client.$transaction(async (tx) => {
        await tx.salesOrder.create({
          data: { id: orderId, companyId: A.companyA, partyId: A.brand, number: `T-${run}-SO${n}`, status: 'CONFIRMED', orderDate: new Date('2026-10-20T00:00:00.000Z'), taxMode: 'IT_B2B', billTo: { legalName: 'Made-up customer', kind: 'ORGANISATION', country: 'IT', taxMode: 'IT_B2B', address: ADDRESS }, shipTo: { name: 'Made-up workshop', ...ADDRESS }, promiseDate: new Date('2026-12-10T00:00:00.000Z'), depositRequired: false },
          select: { id: true },
        })
        await tx.salesOrderLine.create({
          data: { id: lineId, companyId: A.companyA, orderId, partyId: A.brand, seq: 10, kind: 'SIZE_GRID', styleId: A.style, colourwayId: A.blk, quantity: pieces, unitPrice: '100.000000', netAmount: pieces * 10_000, vatRatePct: '22.00', vatAmount: pieces * 2_200, siteId: A.siteA1 },
          select: { id: true },
        })
        await tx.salesOrderLineSize.create({ data: { id: newId(), lineId, partyId: A.brand, size: '50', quantity: pieces }, select: { id: true } })
      }),
    )
    return lineId
  }
  const order: World['order'] = async (pieces, { bundleSize = 1, passed = pieces } = {}) => {
    orders += 1
    const hide = await addHide(orders)
    const lineId = await salesOrderLine(pieces, orders)
    const { workOrder } = await ok('planner', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: lineId, sizes: [{ size: '50', quantity: pieces }] }] }, 201)
    const released = (await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/release`, { materialOverride: { reason: 'The rest of the leather arrives next week' } })).workOrder
    await ok('cutter', 'POST', `/production/cutting/work-orders/${released.id}/cuts`, { clientEventId: press(), code: hide, lines: released.cells.map((cell: Json) => ({ workOrderSizeId: cell.id, sets: cell.quantity })) }, 201)
    const { bundles } = await ok('cutter', 'POST', `/production/bundles/work-orders/${released.id}/bundles`, { bundleSize, printerId: null }, 201)
    const operation = (seq: number) => (released.spec.operations as Json[]).find((op) => op.seq === seq)!.id
    for (const basket of bundles as Json[]) {
      await ok('cutter', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: operation(10), good: basket.quantity }, 201)
      await ok('sew1', 'POST', '/production/scans', { clientScanId: press(), code: basket.code, workOrderOperationId: operation(20), good: basket.quantity }, 201)
    }
    const [line] = await admin<{ orderId: string }>('SELECT "orderId"::text AS "orderId" FROM "SalesOrderLine" WHERE id = $1', [lineId])
    const made: Order = { workOrder: released, baskets: bundles, cellId: released.cells[0].id, lineId, orderId: line!.orderId }
    if (passed > 0) {
      await papers(made)
      await pass(made, passed)
    }
    return made
  }
  let filed = false
  const papers: World['papers'] = async (made) => {
    if (filed) return
    filed = true
    const [row] = await admin<{ r: string }>('SELECT "styleRevisionId"::text AS r FROM "WorkOrder" WHERE id = $1', [made.workOrder.id])
    for (const language of ['it', 'en']) await fileTravelDocuments(app, 'docs', A.style, row!.r, language)
  }
  const pass: World['pass'] = async (made, count) => {
    await stepUp(h, inspector, secret)
    for (const basket of made.baskets.slice(0, count)) {
      const answer = await inspector.send('POST', `/production/baskets/${basket.id}/pass-and-release`, { clientEventId: press(), points: POINTS })
      if (answer.status !== 201 || !answer.body.released) throw new Error(`pass ${basket.code}: ${answer.status} ${JSON.stringify(answer.body)}`)
    }
  }
  const shipment: World['shipment'] = async (made, quantity) => (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: made.orderId, lines: [{ workOrderSizeId: made.cellId, quantity }] }, 201)).shipment

  return {
    h,
    app,
    ids: { tenant: A.tenant, companyA: A.companyA, siteA1: A.siteA1, brand: A.brand, style: A.style, labelPrinter: A.labelPrinter, pia: A.operatorA1, omar: A.omar, lead: A.lead, otherLead: A.otherLead },
    admin,
    force,
    call,
    ok,
    refusedFor,
    order,
    pass,
    papers,
    hands: (permissions, as = 'pia') => void (sessions.hands = floor(as === 'pia' ? A.operatorA1 : A.otherLead, A.sew1, [...permissions])),
    shipment,
    async close() {
      await app.close()
      await h.close()
    },
  }
}

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
