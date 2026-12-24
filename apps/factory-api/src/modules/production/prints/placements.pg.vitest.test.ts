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
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { placedOf } from './placements'

/**
 * Place the scan code (owb- order workflow, S3 ss2b; settle L8; design § 5f; factory-db ScanCodePlacement of wave owb-ssw) on the local
 * stack with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (ScanCodePlacement's guard is real), the
 * factory-db shipping seed, a made-up copy of SEED-SO-0002 (SO-PLACE-1) with a made-up design PDF on its first line, printed and started
 * by Sales; two office designers made up (one followed onto the order, one not); owb-ss-f1d: a made-up measurement sheet on the line and
 * one who prints without the measurements right. Every name and number is made up. WRITTEN, NOT RUN
 * (Owner rule: tests at the end). Run with `node scripts/factory/run-pg-tests.mjs placements`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let seedA: ShippingSeed

const ns = 'placements'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1') }
const DESIGNER_ON = newId()
const DESIGNER_OFF = newId()

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const fromTemplate = (key: string): Permission[] => {
  const template = templateOf(key)!
  return [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)]
}
const SESSIONS: Record<string, SessionContext> = {
  sales: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(fromTemplate('sales'))] },
  designerOn: { audience: 'office', tenantId: A.tenant, actorId: DESIGNER_ON, grants: [grant(fromTemplate('designer'))] },
  designerOff: { audience: 'office', tenantId: A.tenant, actorId: DESIGNER_OFF, grants: [grant(fromTemplate('designer'))] },
  // owb-ss-f1d: one who prints but does not read measurements (no sales.measurements.view): the sheet has no measurement page for him.
  printer: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(['production.print.start'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}
const ids: Record<string, string> = {}

beforeAll(async () => {
  db = await migratedDatabase('placements')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  seedA = await seedShipping({ db: database, namespace: ns })
  const salt = 'so-place-1'
  await admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE id = '${seedA.quality.production.salesOrderId}';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o);
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)};
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "quoteLineId" = NULL;
    UPDATE o SET id = ${v4('id', salt)}, number = 'SO-PLACE-1', "quoteVersionId" = NULL, "customerRef" = 'SO-PLACE-1-PO', "customerSeq" = NULL, status = 'CONFIRMED';
    INSERT INTO "SalesOrder" SELECT * FROM o; INSERT INTO "SalesOrderLine" SELECT * FROM l; INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`)
  const order = (await admin<{ id: string; partyId: string }>(`SELECT id, "partyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SO-PLACE-1'`, [A.tenant]))[0]!
  ids.order = order.id
  ids.line = (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, [order.id]))[0]!.id
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  // The line's design page: a made-up PDF filed as ARTWORK on the order line (only the row matters).
  ids.file = newId()
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, category, "availableAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'SalesOrderLine', $4, 'DOCUMENT', 'mockup.pdf', 'application/pdf', 4000, repeat('d', 64), $5, $6, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], 'ARTWORK', now(), now(), now())`,
    [ids.file, A.tenant, A.companyA, ids.line, store, `t/${A.tenant}/c/${A.companyA}/2026/${ids.file}`],
  )
  // Two office designers (made up); one is put on the order (a follower ADDED by an office person, named, as S2's people writer does).
  const adder = newId()
  await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: adder }, async (client) => {
    for (const [id, email] of [[DESIGNER_ON, 'dina.on@factory-a.example.com'], [DESIGNER_OFF, 'dario.off@factory-a.example.com']] as const) {
      await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
    }
    await client.recordFollower.create({ data: { id: newId(), recordType: 'SalesOrder', recordId: order.id, userId: DESIGNER_ON, reason: 'ADDED', createdById: adder }, select: { id: true } })
  })
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-placements-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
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

const url = () => `/production/orders/${ids.order}/placements/${ids.line}`
const A4 = { pageWidthMm: 210, pageHeightMm: 297 }

describe('b.1 Place the scan code: the rules and who', () => {
  it('smaller than 20 mm or off the page is refused (400); a designer not on the order gets the not-found of an unknown one', async () => {
    const small = await call('sales', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 10, yMm: 10, sizeMm: 19, ...A4 })
    expect(small.statusCode, small.body).toBe(400)
    expect(small.json().error.issues[0].path).toBe('body/sizeMm')
    const off = await call('sales', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 200, yMm: 10, sizeMm: 20, ...A4 })
    expect(off.statusCode, off.body).toBe(400)
    expect(off.json().error.issues[0].path).toBe('body/xMm')
    const unknown = await call('designerOff', 'GET', `/production/orders/${newId()}/placements`)
    const walled = await call('designerOff', 'GET', `/production/orders/${ids.order}/placements`)
    expect([unknown.statusCode, walled.statusCode]).toEqual([404, 404])
    expect(walled.json().error.message).toBe(unknown.json().error.message)
    expect((await call('designerOff', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 10, yMm: 10, sizeMm: 25, ...A4 })).statusCode).toBe(404)
    // Not a design file of the line.
    expect((await call('sales', 'PUT', url(), { fileId: newId(), page: 1, xMm: 10, yMm: 10, sizeMm: 25, ...A4 })).json().error.issues[0].path).toBe('body/fileId')
  })

  it('the designer on the order places it; a second save moves it at its version (one row); ONE audit row each', async () => {
    const placed = await ok('designerOn', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 175.5, yMm: 12, sizeMm: 25, ...A4 })
    expect(placed).toMatchObject({ salesOrderLineId: ids.line, fileId: ids.file, page: 1, xMm: 175.5, yMm: 12, sizeMm: 25, version: 1, placedBy: { name: 'dina.on' } })
    const stale = await call('sales', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 150, yMm: 12, sizeMm: 25, ...A4, version: 9 })
    expect(stale.statusCode, stale.body).toBe(409)
    const moved = await ok('sales', 'PUT', url(), { fileId: ids.file, page: 1, xMm: 150, yMm: 20, sizeMm: 30, ...A4, version: placed.version })
    expect(moved).toMatchObject({ xMm: 150, yMm: 20, sizeMm: 30, version: 2 })
    expect(await admin(`SELECT count(*)::int AS n FROM "ScanCodePlacement" WHERE "salesOrderLineId" = $1`, [ids.line])).toEqual([{ n: 1 }])
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'production.placeScanCode' AND "recordType" = 'ScanCodePlacement'`)).toEqual([{ n: 2 }])
    const read = await ok('designerOn', 'GET', `/production/orders/${ids.order}/placements`)
    expect(read.placements).toEqual([expect.objectContaining({ xMm: 150, yMm: 20, sizeMm: 30, version: 2 })])
    // owb-ss-f1d (fix list 13): the designer on the order reads the design pages here (he reads no print-start preview); not printed yet.
    // owr-s3-25 (25A): the designer reads no work order — the number under the code is the design's form (the order's number, the line's place)
    expect(read.pages).toEqual([{ salesOrderLineId: ids.line, label: expect.any(String), fileId: ids.file, contentType: 'application/pdf', workOrderNumber: null, codeNumber: expect.stringMatching(/^SO-PLACE-1-\d+$/) }])
    expect(read.printed).toBe(false)
  })
})

describe('b.2 the preview, the sheet and the Design desk read the place', () => {
  it('the preview counts it; placedOf gives the desk 1 of 1', async () => {
    const preview = await ok('sales', 'GET', `/production/orders/${ids.order}/print-start`)
    expect(preview.placed).toEqual({ done: 1, of: 1 })
    expect((preview.pages as Json[]).find((page) => page.salesOrderLineId === ids.line)).toMatchObject({ fileId: ids.file, placed: true })
    const desk = await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => placedOf(client, { orderIds: [ids.order!] }))
    expect(desk.get(ids.order!)).toEqual({ done: 1, of: 1 })
  })

  it('the sheet carries the saved place on the design page', async () => {
    const version = (await admin<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [ids.order]))[0]!.version
    await ok('sales', 'POST', `/production/orders/${ids.order}/print-and-start`, { version, materialReason: 'Test: leather on its way' })
    const sheet = await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)
    expect((sheet.pages as Json[]).find((page) => page.salesOrderLineId === ids.line)).toMatchObject({ kind: 'DESIGN', fileId: ids.file, page: 1, placement: { xMm: 150, yMm: 20, sizeMm: 30 } })
    expect((await ok('designerOn', 'GET', `/production/orders/${ids.order}/placements`)).printed).toBe(true)
  })

  it('owb-ss-f1d (fix list 1 + 2): the line\'s measurement page follows its design page, for a reader of measurements only; a card picture says its type', async () => {
    // A made-up measurement sheet (a PDF) on the line, filed as body data (only the row matters).
    const sheetFile = newId()
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    await admin(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, category, "availableAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'SalesOrderLine', $4, 'DOCUMENT', 'sizes.pdf', 'application/pdf', 3000, repeat('e', 64), $5, $6, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], 'MEASUREMENTS', now(), now(), now())`,
      [sheetFile, A.tenant, A.companyA, ids.line, store, `t/${A.tenant}/c/${A.companyA}/2026/${sheetFile}`],
    )
    const sheet = await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)
    const ofLine = (sheet.pages as Json[]).filter((page) => page.salesOrderLineId === ids.line)
    expect(ofLine.map((page) => [page.kind, page.fileId])).toEqual([['DESIGN', ids.file], ['MEASUREMENTS', sheetFile]])
    expect(ofLine[1]).toMatchObject({ page: 1, contentType: 'application/pdf', qr: ofLine[0]!.qr, placement: null, printNo: 1 })
    // One who prints without the measurements right: the design page only, never the sheet's id.
    const plain = await ok('printer', 'GET', `/production/orders/${ids.order}/print-sheet`)
    expect((plain.pages as Json[]).map((page) => page.kind)).not.toContain('MEASUREMENTS')
    expect(JSON.stringify(plain)).not.toContain(sheetFile)
    // The cards: each picture with its content type (the line's design PDF is drawn from its first page).
    const cards = sheet.cards as Json[]
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => (card.pictureFileId === null) === (card.pictureContentType === null))).toBe(true)
    expect(cards.filter((card) => card.pictureFileId === ids.file).every((card) => card.pictureContentType === 'application/pdf')).toBe(true)
  })
})

// ---- owr-s3-6 (COVERAGE O2, O3): a measurement page's scan code, and Print again offering the measurement page ---------------------
describe('owr-s3-6: measurement pages — the code placed on its own row, printed again with the design pages', () => {
  const sheetOf = async (): Promise<string> =>
    (await admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 AND "recordType" = 'SalesOrderLine' AND "recordId" = $2 AND category = 'MEASUREMENTS' ORDER BY "createdAt" DESC, id LIMIT 1`, [A.tenant, ids.line]))[0]!.id

  it('Place the scan code: the measurement page and its place, a reader of measurements only; refused in words; ONE audit row of ids and mm', async () => {
    const sheet = await sheetOf()
    const read = await ok('sales', 'GET', `/production/orders/${ids.order}/placements`)
    expect((read.measurementPages as Json[]).find((page) => page.salesOrderLineId === ids.line)).toMatchObject({ fileId: sheet, contentType: 'application/pdf' })
    expect(read.measurementPlacements).toEqual([])
    // One who prints without the measurements right: no measurement page, and no place on one.
    const plain = await ok('printer', 'GET', `/production/orders/${ids.order}/placements`)
    expect(plain).toMatchObject({ measurementPages: [], measurementPlacements: [] })
    const body = { fileId: sheet, page: 1, xMm: 10, yMm: 12, sizeMm: 25, pageWidthMm: 210, pageHeightMm: 297 }
    const url = `/production/orders/${ids.order}/measurement-placements/${ids.line}`
    expect((await call('printer', 'PUT', url, body)).statusCode).toBe(403)
    expect((await call('sales', 'PUT', url, { ...body, fileId: ids.file })).statusCode).toBe(400) // the design file is not the sheet
    expect((await call('sales', 'PUT', url, { ...body, page: 2 })).statusCode).toBe(400)
    expect((await call('sales', 'PUT', url, { ...body, sizeMm: 15 })).statusCode).toBe(400)
    const placed = await ok('sales', 'PUT', url, body)
    expect(placed).toMatchObject({ salesOrderLineId: ids.line, fileId: sheet, page: 1, xMm: 10, yMm: 12, sizeMm: 25, version: 1 })
    expect((await ok('sales', 'PUT', url, { ...body, xMm: 20, version: 1 })).version).toBe(2)
    expect(await admin(`SELECT count(*)::int AS n FROM "MeasurementPagePlacement" WHERE "salesOrderLineId" = $1`, [ids.line])).toEqual([{ n: 1 }])
    // The design page's table holds no row of the sheet (ScanCodePlacement keeps a code off body data).
    expect(await admin(`SELECT count(*)::int AS n FROM "ScanCodePlacement" WHERE "fileId" = $1`, [sheet])).toEqual([{ n: 0 }])
    const audit = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'production.placeMeasurementScanCode' AND "recordType" = 'MeasurementPagePlacement' ORDER BY at`)
    expect(audit).toHaveLength(2)
    expect(Object.keys(audit[0]!.after).sort()).toEqual(['fileId', 'page', 'salesOrderId', 'salesOrderLineId', 'sizeMm', 'xMm', 'yMm'])
    // The sheet draws the code where it was saved on the measurement page; the design page keeps its own place.
    const printed = await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)
    const ofLine = (printed.pages as Json[]).filter((page) => page.salesOrderLineId === ids.line)
    expect(ofLine.find((page) => page.kind === 'MEASUREMENTS')).toMatchObject({ placement: { xMm: 20, yMm: 12, sizeMm: 25 } })
    expect(ofLine.find((page) => page.kind === 'DESIGN')).toMatchObject({ placement: { xMm: 150, yMm: 20, sizeMm: 30 } })
  })

  it('Print again offers the measurement page: kept with its kind, its own print number; refused to one who does not read measurements', async () => {
    const sheet = await sheetOf()
    const before = (await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)).pages as Json[]
    const designNo = before.find((page) => page.salesOrderLineId === ids.line && page.kind === 'DESIGN')!.printNo
    const refused = await call('printer', 'POST', `/production/orders/${ids.order}/prints`, { reason: 'LOST', pages: [{ salesOrderLineId: ids.line, page: 1, kind: 'MEASUREMENTS' }], cards: [] })
    expect(refused.statusCode).toBe(400)
    // Several pieces on the line of one sheet: none of them is cut to it again before somebody looked whose it is.
    const pieces = async (count: number): Promise<void> => {
      await db.admin.query('BEGIN')
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query('UPDATE "SalesOrderLine" SET quantity = $2 WHERE id = $1', [ids.line, count])
      await db.admin.query('COMMIT')
    }
    const [{ was }] = (await admin<{ was: number }>('SELECT quantity::int AS was FROM "SalesOrderLine" WHERE id = $1', [ids.line])) as [{ was: number }]
    expect(was).toBeGreaterThan(1)
    const held = await call('sales', 'POST', `/production/orders/${ids.order}/prints`, { reason: 'LOST', pages: [{ salesOrderLineId: ids.line, page: 1, kind: 'MEASUREMENTS' }], cards: [] })
    expect([held.statusCode, held.json().error.issues.map((issue: Json) => issue.path)]).toEqual([409, ['refusal/SEVERAL_TO_MEASURE']])
    await pieces(1)
    const again = await ok('sales', 'POST', `/production/orders/${ids.order}/prints`, { reason: 'LOST', pages: [{ salesOrderLineId: ids.line, page: 1, kind: 'MEASUREMENTS' }], cards: [] }, 201)
    const stored = (await admin<{ pages: Json[] }>(`SELECT pages FROM "OrderPrint" WHERE id = $1`, [again.printId]))[0]!.pages
    expect(stored).toEqual([{ salesOrderLineId: ids.line, page: 1, kind: 'MEASUREMENTS' }])
    const printed = await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet?printId=${again.printId}`)
    expect(printed.pages).toEqual([expect.objectContaining({ kind: 'MEASUREMENTS', salesOrderLineId: ids.line, fileId: sheet, page: 1, printNo: 1 })])
    // The first print had no sheet of measures (it came to the line after it): this is the sheet's own first print. The design page's number did not move.
    const now = (await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)).pages as Json[]
    expect(now.find((page) => page.salesOrderLineId === ids.line && page.kind === 'MEASUREMENTS')!.printNo).toBe(1)
    expect(now.find((page) => page.salesOrderLineId === ids.line && page.kind === 'DESIGN')!.printNo).toBe(designNo)
    await pieces(was)
  })
})

// ---- owr-s3-25 (25A, 26A; the Owner's yes of 2026-12-02 02:59): the number a page's code carries, and the garment picture ----------
describe('owr-s3-25: the page\'s work order number before the print; the garment picture on the card and the piece, by the floor\'s rule', () => {
  /** A made-up picture of the line's style, marked FRONT, through the admin login with the triggers off (a released revision's style). */
  async function frontPicture(over: { readonly companyId: string | null; readonly priced: boolean; readonly colourwayId: string | null }): Promise<string> {
    const style = (await admin<{ styleId: string }>(`SELECT "styleId" FROM "SalesOrderLine" WHERE id = $1`, [ids.line]))[0]!.styleId
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    const file = newId()
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced, "availableAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'Style', $4, 'PHOTO', 'front.png', 'image/png', 2000, repeat('f', 64), $5, $6, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $7, now(), now(), now())`,
        [file, A.tenant, over.companyId, style, store, `t/${A.tenant}/2026/${file}`, over.priced],
      )
      await db.admin.query(`INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "colourwayId", "fileId", kind, seq, view) VALUES ($1, $2, $3, NULL, $4, $5, 'PHOTO', 0, 'FRONT')`, [newId(), A.tenant, style, over.colourwayId, file])
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    return file
  }
  const lineColour = async () => (await admin<{ colourwayId: string }>(`SELECT "colourwayId" FROM "SalesOrderLine" WHERE id = $1`, [ids.line]))[0]!.colourwayId
  const cardsOfLine = async () => ((await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)).cards as Json[]).filter((card) => card.salesOrderLineId === ids.line)
  const pageOfLine = async () => ((await ok('sales', 'GET', `/production/orders/${ids.order}/print-start`)).pages as Json[]).find((page) => page.salesOrderLineId === ids.line)!

  it('25A: once the line\'s work order is made, the preview\'s page names what stands under its code — the print sheet\'s own', async () => {
    const sheet = await ok('sales', 'GET', `/production/orders/${ids.order}/print-sheet`)
    const printed = (sheet.pages as Json[]).find((page) => page.salesOrderLineId === ids.line && page.kind === 'DESIGN')!
    // Its one basket's own code, else its work order's number (with the line's, where the work order makes other lines too).
    const own = (sheet.cards as Json[]).filter((card) => card.salesOrderLineId === ids.line)
    if (own.length === 1) expect([printed.qr, printed.codeWords]).toEqual([own[0]!.code, own[0]!.basketNo])
    else expect(String(printed.qr).startsWith(printed.workOrderNumber)).toBe(true)
    // No two lines of the order share a code while each has baskets of its own.
    const designs = (sheet.pages as Json[]).filter((page) => page.kind === 'DESIGN' && (sheet.cards as Json[]).some((card) => card.salesOrderLineId === page.salesOrderLineId))
    expect(new Set(designs.map((page) => page.qr)).size).toBe(designs.length)
    expect((await pageOfLine()).workOrderNumber).toBe(printed.workOrderNumber)
    expect((await pageOfLine()).codeNumber).toBe(printed.codeWords)
    // The placements read says the same to one who prints; the designer on the order reads no work order: the design's form, the
    // order's number and the line's place among its goods lines.
    const forSales = ((await ok('sales', 'GET', `/production/orders/${ids.order}/placements`)).pages as Json[]).find((page) => page.salesOrderLineId === ids.line)!
    expect(forSales).toMatchObject({ workOrderNumber: printed.workOrderNumber, codeNumber: printed.codeWords })
    const place = (await admin<{ place: number }>(`SELECT count(*)::int AS place FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' AND seq <= (SELECT seq FROM "SalesOrderLine" WHERE id = $2)`, [ids.order, ids.line]))[0]!.place
    const forDesigner = ((await ok('designerOn', 'GET', `/production/orders/${ids.order}/placements`)).pages as Json[]).find((page) => page.salesOrderLineId === ids.line)!
    expect(forDesigner).toMatchObject({ workOrderNumber: null, codeNumber: `SO-PLACE-1-${place}` })
  })

  it('26A: a priced FRONT picture, another company\'s and another colour version\'s never reach the card or the piece; none: the design page', async () => {
    const colour = await lineColour()
    const other = (await admin<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = (SELECT "styleId" FROM "SalesOrderLine" WHERE id = $1) AND id <> $2 ORDER BY id LIMIT 1`, [ids.line, colour]))[0]?.id ?? null
    const priced = await frontPicture({ companyId: A.companyA, priced: true, colourwayId: colour })
    const theirs = await frontPicture({ companyId: idOf('company:B'), priced: false, colourwayId: colour })
    const otherColour = other ? await frontPicture({ companyId: A.companyA, priced: false, colourwayId: other }) : null
    const cards = await cardsOfLine()
    expect(cards.length).toBeGreaterThan(0)
    const seen = JSON.stringify({ cards, page: await pageOfLine() })
    for (const never of [priced, theirs, otherColour].filter((file): file is string => file !== null)) expect(seen).not.toContain(never)
    // No picture the floor may read: each card keeps the line's design page; the piece has none.
    expect(cards.every((card) => card.pictureFileId === ids.file)).toBe(true)
    expect((await pageOfLine()).picture).toBeNull()
  })

  it('26A: the design of its own line stands on the card before the product\'s FRONT picture of its colour version; a line without a design: that FRONT, on the card and the piece', async () => {
    const mine = await frontPicture({ companyId: A.companyA, priced: false, colourwayId: await lineColour() })
    const withDesign = await cardsOfLine()
    expect(withDesign.length).toBeGreaterThan(0)
    expect(withDesign.every((card) => card.pictureFileId === ids.file)).toBe(true)
    expect((await pageOfLine()).picture).toBeNull()
    // The design goes away.
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = $1`, [ids.file])
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    const cards = await cardsOfLine()
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => card.pictureFileId === mine && card.pictureContentType === 'image/png')).toBe(true)
    expect((await pageOfLine()).picture).toEqual({ fileId: mine, contentType: 'image/png' })
  })

  it('which page of the approved drawing is which product: the designer on the order reads it and opens the file; one who is not on it finds nothing', async () => {
    const ask = newId()
    const file = newId()
    const [so] = await admin<{ partyId: string }>(`SELECT "partyId"::text AS "partyId" FROM "SalesOrder" WHERE id = $1`, [ids.order])
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, "answeredAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Test: is this design right?', now() + interval '3 days', 'APPROVED', now())`, [ask, A.tenant, A.companyA, ids.order, so!.partyId])
      await admin(
        `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'ApprovalRequest', $4, 'DOCUMENT', 'drawing.pdf', 'application/pdf', 4000, repeat('f', 64), $5, $6, 'AVAILABLE', '{OFFICE,PARTNER}'::"FileAudience"[], $7, now(), now(), now())`,
        [file, A.tenant, A.companyA, ask, store, `t/${A.tenant}/c/${A.companyA}/2026/${file}`, so!.partyId],
      )
      const url = `/production/orders/${ids.order}/drawing-pages`
      const read = await ok('designerOn', 'GET', url)
      // This made-up row has no file in the store: no page can be taken out of it.
      expect(read.files).toMatchObject([{ fileId: file, name: 'drawing.pdf', contentType: 'application/pdf', locked: true, for: expect.arrayContaining([(read.lines as Json[])[0]!.salesOrderLineId]) }])
      expect((read.lines as Json[]).map((line) => line.salesOrderLineId)).toContain(ids.line)
      expect((await ok('designerOn', 'GET', `/files/${file}`)).file).toMatchObject({ id: file })
      expect((await call('designerOff', 'GET', url)).statusCode).toBe(404)
      expect((await call('designerOff', 'PUT', url, { seen: read.seen, pages: [{ salesOrderLineId: ids.line, fileId: file, page: 1 }] })).statusCode).toBe(404)
    } finally {
      await admin(`DELETE FROM "StoredFile" WHERE id = $1`, [file])
      await admin(`DELETE FROM "ApprovalRequest" WHERE id = $1`, [ask])
      await admin('SET session_replication_role = DEFAULT')
    }
  })
})
