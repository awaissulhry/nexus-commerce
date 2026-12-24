import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { NEW_DESIGN_ON_FLOOR_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { createGateway } from '../../../platform/gateway/gateway'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { floorFilesAtPrint } from '../../sales/orders/floor-designs'
import { orderHandlers } from '../../sales/orders/handlers'

/**
 * The picture of a basket: the design of its OWN line. One order holds a red and a black suit, each line with its own A4 PDF: the red baskets show
 * the red PDF, the black ones the black PDF, on the phone and on the board and on the printed card, also when the product has a front picture of its own. What the floor may open is shared at the print for
 * every line and again when a design or the order's picture changes; an old design is taken from the floor. The real routes, the real guards of the
 * database, one throwaway database. Every name, file and number is made up.
 */

let h: Harness
let app: FastifyInstance
let redis: TestRedis
let localRoot = ''
let store = ''

const ns = 'basket-picture'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), operator: idOf('worker:A1:operator'), lead: idOf('worker:A1:lead'), phone: newId(), session: newId(), tablet: newId() }

const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId, siteId: A.siteA1, deviceId, grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, companyId: A.companyA, actorId: idOf('actor'), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as unknown as SessionContext
const sales = templateOf('sales')!
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.tablet, A.lead, ['floor.work', 'floor.lead', 'production.scan']),
  sales: office([...sales.permissions, ...sales.grains.map((grain) => grainPermission(grain) as Permission), 'files.manage' as Permission]),
  manager: office(['production.bundles.view', 'workorders.view', 'files.read', 'production.baskets.move', 'quality.inspections.view', 'shipping.view', 'shipping.plan']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a made-up fact). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
let keys = 0
const call = (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `bp-${++keys}-${ns}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}
interface MadeOrder {
  readonly id: string
  readonly companyId: string
  readonly red: string
  readonly black: string
}
/** SEED-SO-0002 (a red and a black line of one style) copied as `number`, CONFIRMED, nothing printed. */
async function orderOf(number: string): Promise<MadeOrder> {
  const salt = number.toLowerCase()
  await admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE "tenantId" = '${A.tenant}' AND number = 'SEED-SO-0002';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)};
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "quoteLineId" = NULL;
    UPDATE o SET id = ${v4('id', salt)}, number = '${number}', "quoteVersionId" = NULL, "customerRef" = '${number}-PO', "customerSeq" = NULL, status = 'CONFIRMED';
    INSERT INTO "SalesOrder" SELECT * FROM o;
    INSERT INTO "SalesOrderLine" SELECT * FROM l;
    INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`)
  const [order] = await admin<{ id: string; companyId: string }>(`SELECT id::text AS id, "companyId"::text AS "companyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number])
  const lines = await admin<{ id: string; code: string }>(`SELECT l.id::text AS id, c.code FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1`, [order!.id])
  return { ...order!, red: lines.find((line) => line.code === 'RED')!.id, black: lines.find((line) => line.code === 'BLK')!.id }
}

/** A made-up file in the state a finished upload leaves it: AVAILABLE, for the office only. */
async function fileOn(order: MadeOrder, record: { readonly type: 'SalesOrder' | 'SalesOrderLine'; readonly id: string }, name: string, change: { readonly contentType?: string; readonly category?: string | null; readonly priced?: boolean; readonly at?: Date } = {}): Promise<string> {
  const id = newId()
  const contentType = change.contentType ?? 'application/pdf'
  await replica(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced, "availableAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 4000, $10, $11, $12, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $13, $14, $14, $14)`,
    [id, A.tenant, order.companyId, record.type, record.id, contentType.startsWith('image/') ? 'PHOTO' : 'DOCUMENT', change.category === undefined ? 'ARTWORK' : change.category, name, contentType, createHash('sha256').update(id).digest('hex'), store, `t/${A.tenant}/c/${order.companyId}/2026/${newId()}`, change.priced ?? false, change.at ?? new Date()],
  )
  return id
}
const sharing = async (id: string) => (await admin<{ visibility: string[]; floorSiteId: string | null }>(`SELECT visibility::text[] AS visibility, "floorSiteId"::text AS "floorSiteId" FROM "StoredFile" WHERE id = $1`, [id]))[0]!
const ON_FLOOR = { visibility: ['OFFICE', 'FLOOR'], floorSiteId: idOf('site:A1') }
const OFFICE_ONLY = { visibility: ['OFFICE'], floorSiteId: null }

/** The worker's handlers of an event, as the worker service runs them. */
async function happened(type: string, payload: Json): Promise<void> {
  for (const handler of orderHandlers().filter((one) => (one.events as readonly string[]).includes(type) && one.name === 'production.floorDesigns')) {
    await handler.handle({ eventId: newId(), type, tenantId: A.tenant, payload } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
  }
}
const uploaded = (file: string, record: { readonly type: string; readonly id: string }) => happened('file.available', { fileId: file, recordType: record.type, recordId: record.id, kind: 'DOCUMENT', partyId: null })

async function print(order: MadeOrder): Promise<void> {
  const [row] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
  await ok('sales', 'POST', `/production/orders/${order.id}/print-and-start`, { version: row!.version, materialReason: 'Test: leather on its way' })
}
const basketsOf = (lineId: string) => admin<{ id: string; code: string }>(`SELECT b.id::text AS id, b.code FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE c."salesOrderLineId" = $1 ORDER BY b.code`, [lineId])
/** The printed cards of a line's baskets. */
const cardsOf = async (order: MadeOrder, lineId: string) => ((await ok('sales', 'GET', `/production/orders/${order.id}/print-sheet`)).cards as Json[]).filter((card) => card.salesOrderLineId === lineId)
/** Each basket of the home with the file its picture is. */
async function homePictures(): Promise<Map<string, Json>> {
  const home = await ok('worker', 'GET', '/production/baskets/home')
  return new Map([...home.here, ...home.comingNext, ...home.given].map((row: Json) => [row.bundleId, row]))
}

beforeAll(async () => {
  h = await startHarness('basket_picture')
  await seedCore({ db: h.database, namespace: ns })
  await seedShipping({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await replica(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = $1`, [A.siteA1])
  const [cutting] = await admin<{ id: string }>('SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND number = 2', [A.tenant])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.tablet, A.tenant, A.companyA, A.siteA1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "departmentId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.session, A.tenant, A.siteA1, A.phone, A.operator, cutting!.id, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.session])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  store = (await admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-basket-picture-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await h?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('one order, a red and a black suit, a PDF each', () => {
  let order: MadeOrder
  let red = ''
  let black = ''

  beforeAll(async () => {
    order = await orderOf('SO-TWO-SUITS')
    red = await fileOn(order, { type: 'SalesOrderLine', id: order.red }, 'Seed Customer One red suit.pdf')
    black = await fileOn(order, { type: 'SalesOrderLine', id: order.black }, 'Seed Customer One black suit.pdf')
    // The order's own picture is the red one, as a sales person leaves it.
    await replica(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1`, [order.id, red, newId()])
    await print(order)
  })

  it('the print shares the design of EVERY line with the floor', async () => {
    expect(await sharing(red)).toEqual(ON_FLOOR)
    expect(await sharing(black)).toEqual(ON_FLOOR)
  })

  it('on the phone each basket shows its own line’s design, a PDF with its address, never the other suit', async () => {
    const rows = await homePictures()
    for (const [lineId, fileId] of [[order.red, red], [order.black, black]] as const) {
      const baskets = await basketsOf(lineId)
      expect(baskets.length).toBeGreaterThan(0)
      for (const basket of baskets) {
        expect(rows.get(basket.id)?.picture).toMatchObject({ fileId, contentType: 'application/pdf', src: expect.stringContaining('/local-files?token=') })
        expect((await ok('worker', 'GET', `/production/baskets/${basket.id}`)).picture).toMatchObject({ fileId, contentType: 'application/pdf' })
      }
    }
  })

  it('the Design desk shows the design of the basket that is asked about, not the order’s one picture', async () => {
    const [type] = await admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'ASK_LOGO'`, [A.siteA1])
    const [basket] = await basketsOf(order.black)
    const [work] = await admin<{ id: string }>('SELECT "workOrderId"::text AS id FROM "Bundle" WHERE id = $1', [basket!.id])
    const { call: asked } = await ok('worker', 'POST', '/production/calls/station', { typeId: type!.id, bundleId: basket!.id, workOrderId: work!.id, clientEventId: `picture-ask-${newId()}` }, 201)
    const row = ((await ok('sales', 'GET', '/design-desk')).floor as Json[]).find((entry) => entry.callId === asked.id)
    // The order's own picture is the red suit's: the desk showed that one.
    expect(row).toMatchObject({ orderId: order.id, picture: { fileId: black, contentType: 'application/pdf', of: 'LINE', src: expect.stringContaining('/local-files?token=') } })
    expect(row!.label).toBeTruthy()
    await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = $1`, [asked.id])
  })

  it('the design page carries the whole design of the line, and says it is the line’s', async () => {
    const [basket] = await basketsOf(order.black)
    const sheet = await ok('worker', 'GET', `/production/baskets/${basket!.id}/design`)
    expect(sheet.design).toMatchObject({ fileId: black, contentType: 'application/pdf', of: 'LINE', since: null, src: expect.stringContaining('/local-files?token=') })
  })

  it('no name of a file reaches the floor: it can hold the customer’s name', async () => {
    const [basket] = await basketsOf(order.black)
    for (const url of ['/production/baskets/home', `/production/baskets/${basket!.id}`, `/production/baskets/${basket!.id}/design`]) {
      const body = (await call('worker', 'GET', url)).body
      expect(body).not.toContain('Seed Customer One')
      expect(decodeURIComponent(body.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'))).not.toContain('black suit')
    }
  })

  it('a new design on the black line: the floor gets it, the old one is taken away, the basket says since when; the red suit stays', async () => {
    const line = { type: 'SalesOrderLine', id: order.black } as const
    const next = await fileOn(order, line, 'black suit 2.pdf')
    await uploaded(next, line)
    expect(await sharing(next)).toEqual(ON_FLOOR)
    expect(await sharing(black)).toEqual(OFFICE_ONLY)
    expect(await sharing(red)).toEqual(ON_FLOOR)
    const rows = await homePictures()
    for (const basket of await basketsOf(order.black)) {
      expect(rows.get(basket.id)).toMatchObject({ picture: { fileId: next }, flags: { newDesign: true } })
      const sheet = await ok('worker', 'GET', `/production/baskets/${basket.id}/design`)
      expect(sheet.design).toMatchObject({ fileId: next, since: expect.any(String) })
    }
    for (const basket of await basketsOf(order.red)) expect(rows.get(basket.id)).toMatchObject({ picture: { fileId: red }, flags: { newDesign: false } })
    // A late repeat of the same event changes nothing.
    const [before] = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog"`)
    await uploaded(next, line)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog"`))[0]).toEqual(before)
  })
})

describe('one order, two products and two colours: every place shows the right one', () => {
  /** Each picture of an answer, by the basket (or the order line) its object names, wherever it stands in it. */
  function picturesIn(answer: unknown, key: string, out = new Map<string, Set<string | null>>()): Map<string, Set<string | null>> {
    if (Array.isArray(answer)) for (const one of answer) picturesIn(one, key, out)
    else if (answer !== null && typeof answer === 'object') {
      const row = answer as Json
      if (typeof row[key] === 'string' && 'picture' in row) out.set(row[key], (out.get(row[key]) ?? new Set()).add(row.picture?.fileId ?? null))
      for (const value of Object.values(row)) picturesIn(value, key, out)
    }
    return out
  }

  it('the red suit, the black suit and the jackets: phone, office, printed card, final check and package each show the design of the line', async () => {
    const order = await orderOf('SO-SUITS-AND-JACKETS')
    // Another product of the same customer's order: the red line, its work order and its baskets once more, as another style.
    const [other] = await admin<{ styleId: string; colourwayId: string }>(
      `SELECT c."styleId"::text AS "styleId", c.id::text AS "colourwayId" FROM "Colourway" c JOIN "Style" t ON t.id = c."styleId"
        WHERE c."tenantId" = $1 AND c."styleId" <> (SELECT "styleId" FROM "SalesOrderLine" WHERE id = $2) ORDER BY t.code, c.code LIMIT 1`,
      [A.tenant, order.red],
    )
    expect(other, 'the seed has a second product').toBeDefined()
    const designs = { red: await fileOn(order, { type: 'SalesOrderLine', id: order.red }, 'red.pdf'), black: await fileOn(order, { type: 'SalesOrderLine', id: order.black }, 'black.pdf') }
    await replica(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1`, [order.id, designs.red, newId()])
    await print(order)
    const [work] = await admin<{ id: string }>(`SELECT DISTINCT c."workOrderId"::text AS id FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = $1`, [order.red])
    const jackets = newId()
    const [workOrder, again] = [newId(), 'jackets']
    await replica(`INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', $2::uuid, 'seq', 90, 'styleId', $3::uuid, 'colourwayId', $4::uuid, 'styleRevisionId', NULL))).* FROM "SalesOrderLine" l WHERE l.id = $1`, [order.red, jackets, other!.styleId, other!.colourwayId])
    await replica(`INSERT INTO "SalesOrderLineSize" SELECT (jsonb_populate_record(NULL::"SalesOrderLineSize", to_jsonb(z) || jsonb_build_object('id', ${v4('z.id', again)}, 'lineId', $2::uuid))).* FROM "SalesOrderLineSize" z WHERE z."lineId" = $1`, [order.red, jackets])
    await replica(`INSERT INTO "WorkOrder" SELECT (jsonb_populate_record(NULL::"WorkOrder", to_jsonb(w) || jsonb_build_object('id', $2::uuid, 'number', w.number || '-J', 'batchNumber', NULL, 'styleId', $3::uuid))).* FROM "WorkOrder" w WHERE w.id = $1`, [work!.id, workOrder, other!.styleId])
    await replica(`INSERT INTO "WorkOrderOperation" SELECT (jsonb_populate_record(NULL::"WorkOrderOperation", to_jsonb(o) || jsonb_build_object('id', ${v4('o.id', again)}, 'workOrderId', $2::uuid))).* FROM "WorkOrderOperation" o WHERE o."workOrderId" = $1`, [work!.id, workOrder])
    await replica(`INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(NULL::"WorkOrderSize", to_jsonb(c) || jsonb_build_object('id', ${v4('c.id', again)}, 'workOrderId', $2::uuid, 'styleId', $3::uuid, 'colourwayId', $4::uuid, 'salesOrderLineId', $5::uuid))).* FROM "WorkOrderSize" c WHERE c."workOrderId" = $1 AND c."salesOrderLineId" = $6`, [work!.id, workOrder, other!.styleId, other!.colourwayId, jackets, order.red])
    await replica(`INSERT INTO "Bundle" SELECT (jsonb_populate_record(NULL::"Bundle", to_jsonb(b) || jsonb_build_object('id', ${v4('b.id', again)}, 'code', b.code || '9', 'workOrderId', $2::uuid, 'workOrderSizeId', ${v4('b."workOrderSizeId"', again)}))).* FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" WHERE c."salesOrderLineId" = $1`, [order.red, workOrder])
    for (const [index, basket] of (await basketsOf(jackets)).entries()) await replica('UPDATE "Bundle" SET code = $2 WHERE id = $1', [basket.id, formatScanId({ type: 'BUNDLE', tenantTag: tenantTag(A.tenant), ref: 987_000 + index })])
    const jacket = await fileOn(order, { type: 'SalesOrderLine', id: jackets }, 'jacket.pdf')
    await uploaded(jacket, { type: 'SalesOrderLine', id: jackets })

    const right = new Map<string, string>()
    for (const [lineId, fileId] of [[order.red, designs.red], [order.black, designs.black], [jackets, jacket]] as const) {
      const baskets = await basketsOf(lineId)
      expect(baskets.length).toBeGreaterThan(0)
      for (const basket of baskets) right.set(basket.id, fileId)
    }
    const shows = (place: string, answer: unknown) => {
      const found = picturesIn(answer, 'bundleId')
      for (const [bundleId, fileId] of right) expect([place, bundleId, [...(found.get(bundleId) ?? [])]]).toEqual([place, bundleId, [fileId]])
    }
    // The phone: the list, and each basket with its design page.
    shows('phone', await ok('worker', 'GET', '/production/baskets/home'))
    for (const [bundleId, fileId] of right) {
      expect((await ok('worker', 'GET', `/production/baskets/${bundleId}`)).picture.fileId).toBe(fileId)
      expect((await ok('worker', 'GET', `/production/baskets/${bundleId}/design`)).design.fileId).toBe(fileId)
      // The office's page of the same basket.
      expect((await ok('manager', 'GET', `/production/baskets/${bundleId}`)).picture.fileId).toBe(fileId)
    }
    shows('office board', await ok('manager', 'GET', `/production/baskets/board?salesOrderId=${order.id}`))
    shows('leader’s board', await ok('lead', 'GET', `/production/baskets/board?scope=floor`))
    // The order's page: "Progress by line" and each basket of it take the picture of the line.
    const lines = picturesIn(await ok('sales', 'GET', `/sales/orders/${order.id}`), 'id')
    for (const [lineId, fileId] of [[order.red, designs.red], [order.black, designs.black], [jackets, jacket]] as const) expect(['order page', lineId, [...(lines.get(lineId) ?? [])]]).toEqual(['order page', lineId, [fileId]])
    // The printed card (its field is the file's id).
    const sheet = await ok('sales', 'GET', `/production/orders/${order.id}/print-sheet`)
    shows('card', (sheet.cards as Json[]).map((card) => ({ bundleId: card.bundleId, picture: { fileId: card.pictureFileId } })))
    // The final check: every basket brought to the quality step.
    for (const id of [work!.id, workOrder]) {
      const [quality] = await admin<{ id: string }>(`SELECT o.id::text AS id FROM "WorkOrderOperation" o JOIN "WorkCentre" w ON w.id = o."workCentreId" WHERE o."workOrderId" = $1 AND w.kind = 'INSPECTION' ORDER BY o.seq LIMIT 1`, [id])
      const bundles = (await admin<{ id: string }>(`SELECT id::text AS id FROM "Bundle" WHERE "workOrderId" = $1`, [id])).map((row) => row.id)
      const moved = await call('manager', 'POST', '/production/baskets/move', { bundleIds: bundles, toOperationId: quality!.id, kind: 'FORWARD', clientEventId: newId() })
      expect(moved.statusCode, moved.body).toBeLessThan(300)
    }
    shows('final check', await ok('manager', 'GET', '/production/baskets/checks'))
    // The package: the pieces of the customer, by their order line.
    const [party] = await admin<{ partyId: string }>(`SELECT "partyId"::text AS "partyId" FROM "SalesOrder" WHERE id = $1`, [order.id])
    const pieces = picturesIn(await ok('manager', 'GET', `/shipping/packages/pieces?companyId=${order.companyId}&partyId=${party!.partyId}`), 'salesOrderLineId')
    for (const [lineId, fileId] of [[order.red, designs.red], [order.black, designs.black], [jackets, jacket]] as const) expect(['package', lineId, [...(pieces.get(lineId) ?? [])]]).toEqual(['package', lineId, [fileId]])
  })
})

describe('the picture of the order, set after the print', () => {
  it('an order with no design: the picture the office sets later reaches the floor at once, on every basket', async () => {
    const order = await orderOf('SO-LATE-PICTURE')
    await print(order)
    const [basket] = await basketsOf(order.red)
    const before = (await ok('worker', 'GET', `/production/baskets/${basket!.id}/design`)).design
    expect(before === null || before.of === 'PRODUCT').toBe(true)
    const picture = await fileOn(order, { type: 'SalesOrder', id: order.id }, 'suit.png', { contentType: 'image/png', category: null })
    const [row] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
    await ok('sales', 'POST', `/sales/orders/${order.id}/picture`, { fileId: picture, version: row!.version })
    expect(await sharing(picture)).toEqual(ON_FLOOR)
    for (const lineId of [order.red, order.black]) {
      for (const each of await basketsOf(lineId)) expect((await ok('worker', 'GET', `/production/baskets/${each.id}/design`)).design).toMatchObject({ fileId: picture, of: 'ORDER', since: expect.any(String) })
    }
    // Another picture: the first one leaves the floor.
    const second = await fileOn(order, { type: 'SalesOrder', id: order.id }, 'suit 2.png', { contentType: 'image/png', category: null })
    const [now] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
    await ok('sales', 'POST', `/sales/orders/${order.id}/picture`, { fileId: second, version: now!.version })
    expect([await sharing(picture), await sharing(second)]).toEqual([OFFICE_ONLY, ON_FLOOR])
  })

  it('an order of two products: its one picture can be the other product, so no basket, card or page of a piece shows it as its own', async () => {
    const order = await orderOf('SO-TWO-PRODUCTS')
    const picture = await fileOn(order, { type: 'SalesOrder', id: order.id }, 'gloves.png', { contentType: 'image/png', category: null })
    const [row] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
    await ok('sales', 'POST', `/sales/orders/${order.id}/picture`, { fileId: picture, version: row!.version })
    await print(order)
    const [basket] = await basketsOf(order.red)
    const design = async () => (await ok('worker', 'GET', `/production/baskets/${basket!.id}/design`)).design
    expect(await design()).toMatchObject({ fileId: picture, of: 'ORDER' }) // one product, two colours: the order's picture is a picture of it
    expect(await sharing(picture)).toEqual(ON_FLOOR)
    const changed = (how: 'amended' | 'split') => happened(`sales_order.${how}`, { orderId: order.id })
    await replica(`UPDATE "SalesOrderLine" SET "styleId" = (SELECT id FROM "Style" WHERE "tenantId" = $2 AND id <> "SalesOrderLine"."styleId" ORDER BY id LIMIT 1) WHERE id = $1`, [order.black, A.tenant])
    const now = await design()
    expect(now === null || now.of === 'PRODUCT').toBe(true)
    expect(now?.fileId).not.toBe(picture)
    expect((await homePictures()).get(basket!.id)?.picture?.fileId ?? null).not.toBe(picture)
    // The floor gives it back when the order's lines changed.
    await changed('amended')
    expect(await sharing(picture)).toEqual(OFFICE_ONLY)

    // The window of the print says the same: no line gets the order's picture. And another picture of the order is no new design of a basket.
    const system = callerFor(h.database, systemContext(A.tenant, newId()))
    const lines = [order.red, order.black].map((id) => ({ id, quoteLineId: null }))
    expect(await system.withClient((db) => floorFilesAtPrint(db, order, lines))).toEqual([])
    const told = async () => (await admin(`SELECT 1 FROM "AuditLog" WHERE "recordType" = 'SalesOrderLine' AND "recordId" = ANY($1::uuid[]) AND action = $2`, [[order.red, order.black], NEW_DESIGN_ON_FLOOR_ACTION])).length
    const before = await told()
    const second = await fileOn(order, { type: 'SalesOrder', id: order.id }, 'gloves 2.png', { contentType: 'image/png', category: null })
    const [again] = await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [order.id])
    await ok('sales', 'POST', `/sales/orders/${order.id}/picture`, { fileId: second, version: again!.version })
    expect(await told()).toBe(before)
    expect((await design())?.fileId).not.toBe(second)
    expect(await sharing(second)).toEqual(OFFICE_ONLY)

    // A charge, or a line that was taken out, is no second product.
    await replica(`UPDATE "SalesOrderLine" SET "takenOut" = true WHERE id = $1`, [order.black])
    await changed('split')
    expect(await sharing(second)).toEqual(ON_FLOOR)
    expect(await design()).toMatchObject({ fileId: second, of: 'ORDER' })
    expect(await system.withClient((db) => floorFilesAtPrint(db, order, lines.slice(0, 1)))).toMatchObject([{ fileId: second, of: 'ORDER', lineIds: [order.red] }])
  })
})

describe('what never goes to the floor', () => {
  it('a design with prices stays in the office, and the basket does not borrow the other suit’s picture', async () => {
    const order = await orderOf('SO-PRICED-DESIGN')
    const red = await fileOn(order, { type: 'SalesOrderLine', id: order.red }, 'red.pdf')
    const priced = await fileOn(order, { type: 'SalesOrderLine', id: order.black }, 'black with prices.pdf', { priced: true })
    await replica(`UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = now(), "pictureSetById" = $3 WHERE id = $1`, [order.id, red, newId()])
    await print(order)
    expect(await sharing(priced)).toEqual(OFFICE_ONLY)
    const [basket] = await basketsOf(order.black)
    const sheet = await ok('worker', 'GET', `/production/baskets/${basket!.id}/design`)
    expect(sheet.design?.fileId ?? null).not.toBe(priced)
    expect(sheet.design?.fileId ?? null).not.toBe(red)
    expect((await cardsOf(order, order.black)).map((card) => card.pictureFileId)).not.toContain(priced)
    expect((await cardsOf(order, order.black)).map((card) => card.pictureFileId)).not.toContain(red)
  })

  it('the office took a design off the floor: it stays off when another file of the order changes', async () => {
    const order = await orderOf('SO-HELD-BACK')
    const red = await fileOn(order, { type: 'SalesOrderLine', id: order.red }, 'red.pdf')
    await print(order)
    const [file] = await admin<{ version: number }>(`SELECT version FROM "StoredFile" WHERE id = $1`, [red])
    await ok('sales', 'PUT', `/files/${red}/visibility`, { visibility: ['OFFICE'], floorSiteId: null, partyId: null, version: file!.version })
    const line = { type: 'SalesOrderLine', id: order.black } as const
    const black = await fileOn(order, line, 'black.pdf')
    await uploaded(black, line)
    expect([await sharing(red), await sharing(black)]).toEqual([OFFICE_ONLY, ON_FLOOR])
  })

  it('an order that is not on the floor shares nothing', async () => {
    const order = await orderOf('SO-NOT-PRINTED')
    const line = { type: 'SalesOrderLine', id: order.red } as const
    const red = await fileOn(order, line, 'red.pdf')
    await uploaded(red, line)
    expect(await sharing(red)).toEqual(OFFICE_ONLY)
  })
})

describe('the printed card and the piece in the print window: the design of the line first, else the product’s own picture', () => {
  let order: MadeOrder
  let red = ''
  let black = ''
  const pieceOf = async (lineId: string) => ((await ok('sales', 'GET', `/production/orders/${order.id}/print-start`)).pages as Json[]).find((page) => page.salesOrderLineId === lineId)!
  const pictureOnCards = async (lineId: string, of = order) => [...new Set((await cardsOf(of, lineId)).map((card) => card.pictureFileId))]

  beforeAll(async () => {
    order = await orderOf('SO-CARD-FRONT')
    red = await fileOn(order, { type: 'SalesOrderLine', id: order.red }, 'red.pdf')
    black = await fileOn(order, { type: 'SalesOrderLine', id: order.black }, 'black.pdf')
    await print(order)
  })

  it('the product has no front picture: the card shows the design of its line, and the piece its design page', async () => {
    expect([await pictureOnCards(order.red), await pictureOnCards(order.black)]).toEqual([[red], [black]])
    expect(await pieceOf(order.red)).toMatchObject({ fileId: red, picture: null })
  })

  it('the product has a front picture in the red colour: the card, the piece and the phone still show the design of the line; a line without a design shows the front', async () => {
    const front = await fileOn(order, { type: 'SalesOrder', id: order.id }, 'front.png', { contentType: 'image/png', category: null })
    await replica(
      `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "colourwayId", "fileId", kind, seq, view)
       SELECT $1, "tenantId", "styleId", NULL, "colourwayId", $2, 'PHOTO', 0, 'FRONT' FROM "SalesOrderLine" WHERE id = $3`,
      [newId(), front, order.red],
    )
    expect([await pictureOnCards(order.red), await pictureOnCards(order.black)]).toEqual([[red], [black]])
    expect(await pieceOf(order.red)).toMatchObject({ fileId: red, picture: null })
    const bare = await orderOf('SO-CARD-BARE')
    const pieces = (await ok('sales', 'GET', `/production/orders/${bare.id}/print-start`)).pages as Json[]
    expect(pieces.find((page) => page.salesOrderLineId === bare.red)).toMatchObject({ fileId: null, picture: { fileId: front, contentType: 'image/png' } })
    await print(bare)
    expect(await pictureOnCards(bare.red, bare)).toEqual([front])
    expect((await pieceOf(order.black)).picture).toBeNull()
    const [basket] = await basketsOf(order.red)
    expect((await ok('worker', 'GET', `/production/baskets/${basket!.id}`)).picture.fileId).toBe(red)
  })

  it('an order with no design of a product whose picture has no side marked: phone and card show that picture, not an empty shirt; a back never stands for it', async () => {
    const plain = await orderOf('SO-PLAIN')
    await print(plain)
    const [basket] = await basketsOf(plain.black)
    const shown = async () => (await ok('worker', 'GET', `/production/baskets/${basket!.id}`)).picture?.fileId ?? null
    const styleImage = async (fileId: string, view: 'BACK' | null, isMain: boolean) =>
      replica(`INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "colourwayId", "fileId", kind, seq, view, "isMain") SELECT $1, "tenantId", "styleId", NULL, NULL, $2, 'PHOTO', 5, $4::"StyleImageView", $5 FROM "SalesOrderLine" WHERE id = $3`, [newId(), fileId, plain.black, view, isMain])
    const back = await fileOn(plain, { type: 'SalesOrder', id: plain.id }, 'back.png', { contentType: 'image/png', category: null })
    await styleImage(back, 'BACK', false)
    const before = await shown()
    expect(before).not.toBe(back)
    const main = await fileOn(plain, { type: 'SalesOrder', id: plain.id }, 'main.png', { contentType: 'image/png', category: null })
    await styleImage(main, null, true)
    expect([await shown(), await pictureOnCards(plain.black, plain)]).toEqual([main, [main]])
    // An order with its own design keeps it.
    expect([await pictureOnCards(order.black)]).toEqual([[black]])
  })
})
