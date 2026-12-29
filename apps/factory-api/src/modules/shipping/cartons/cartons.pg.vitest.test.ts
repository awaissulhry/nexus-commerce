import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedPacking, type PackingSeed } from '../../../../../../packages/factory-db/seed/packing'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { forgetLogos } from '../../../platform/branding/logo'
import { useEmail } from '../../../platform/email-out/service'
import { useTestWebOrigin } from '../../../platform/email-out/testing'
import { useFiles, type FilesRuntime } from '../../../platform/files/service'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'

/**
 * Packing in depth (B-W2b-384; LOG-003, LOG-007, LOG-008, LOG-010, LOG-013; Rule 1: packers scan every garment) on the local
 * stack, with the app's real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level
 * security, the column grants, W1's shipping triggers and B-W2b-364's …_packing_w2b_guards are real), the factory-db seeds up
 * to packing (company A's cartons, defaults and mark templates; SH-0002 being packed with its carton contents), sessions from
 * the test authenticator. Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/shipping/cartons`.
 *
 *   packaging   types (the cost a cost: dropped without the grain, refused from a writer without it), defaults per style or
 *               size run, the customer's mark template; one live per scope, a switched-off type refused in words
 *   scan        a shipment of WO-0001's BLK 52 × 3 and BLK 54 × 2: SKU, barcode and batch scans into the bench's carton,
 *               counted per size; a wrong style, colour or size, an unknown code, an extra piece refused with their codes
 *   close       contents, the default packaging, the weight, "1 of 1", the marks on a 100 × 150 label printer (the customer's
 *               English template); a second carton makes it "1 of 2" and its marks due; a garment taken out reopens a carton
 *   box labels  (2026-12-22) a template's rows, own rows, logos and QR switch; the values typed on a shipment print and make the
 *               closed boxes' labels due again; the brand wall over templates, logos and values
 *   hold        a shipment on hold takes nothing into its cartons (its reason in words), then packs once released
 *   serial      SH-0002 (W1's serial route leaves the serial out of its carton): W1's pack is a 409 in words, never a 500;
 *               the serial's scan puts it into its carton with when and who, and the shipment packs
 *   changed     (fix wave 2) garments moved between boxes, a line's quantity, a box's weight or size after its label was printed: the
 *               label is due again or the box open again, and no scan stays on a box without its garment
 *   bench       (fix wave 3) a label not printed yet, or to print again; the office's "to print" ends when the goods left; the floor
 *               packs garments beyond their release with the shipment's own reason (scan, take out, place, queued), never without one
 *   offline     a queued scan applied through floor-sync: a wrong one refused with its code, the tablet told it is final
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let shippingA: ShippingSeed
let packingA: PackingSeed

const ns = 'cartons-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), brand: idOf('party:P1'), operator: idOf('worker:A1:operator') }

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const DEVICE = newId()
const floor = (permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1, deviceId: DEVICE, grants: [grant(permissions, [A.companyA], [A.siteA1])] })
const SHIPPING: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.settings.view', 'print.view', 'print.labels']
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grant([...SHIPPING, 'shipping.packaging.manage'])]),
  // The cost grain too (FIN-011: what one carton costs us).
  costs: office([grant(['shipping.settings.view', 'shipping.packaging.manage', 'money.cost'])]),
  viewer: office([grant(['shipping.view'])]),
  // B-W2b-GF6: the packaging is read with shipping.settings.view (the right Carriers & shipping opens with).
  settingsViewer: office([grant(['shipping.settings.view'])]),
  settingsKeeper: office([grant(['shipping.settings.view', 'shipping.settings.manage'])]),
  companyB: office([grant(['shipping.settings.view', 'shipping.packaging.manage'], [A.companyB])]),
  // May ship a batch style's garments before their release (with a reason).
  unreleased: office([grant([...SHIPPING, 'shipping.unreleased.override'])]),
  packer: floor(['floor.work', 'shipping.pack', 'print.view', 'print.labels']),
  // Box labels: the office of one other customer only, another tenant's office, and the customer's own portal.
  otherCustomer: office([{ permissions: [...SHIPPING, 'shipping.packaging.manage'], companies: 'all', sites: 'all', parties: [idOf('party:P4')] }]),
  otherTenant: { audience: 'office', tenantId: newId(), actorId: newId(), grants: [grant([...SHIPPING, 'shipping.packaging.manage'])] },
  portal: { audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.brand, grants: [] },
  // The role templates as they are (unchanged by B-W2b-GF6): the administrator keeps Carriers & shipping (shipping.settings.view,
  // no shipping.view); the planner sees shipments (shipping.view) but not the shipping settings.
  administrator: office([grant([...templateOf('admin')!.permissions])]),
  planner: office([grant([...templateOf('planner')!.permissions])]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
let keys = 0
const run = randomBytes(4).toString('hex')
const key = () => `cartons-test-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    // A floor write always carries an Idempotency-Key (a resent tap packs once).
    headers: { 'x-test-session': session, ...(method !== 'GET' && SESSIONS[session]!.audience === 'floor' ? { 'idempotency-key': key() } : {}) },
    ...(payload === undefined ? {} : { payload: payload as object }),
  })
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
/** A refusal of the bench: a 409 whose issue path names its code. */
const refusedFor = async (session: string, url: string, payload: unknown, code: string) => {
  const error = await refused(session, 'POST', url, payload, 409)
  expect(error.issues?.[0]?.path, error.message).toBe(`refusal/${code}`)
  return error
}

const ids: Record<string, string> = {}
/** WO-0001's cells by colour and size (SEED-SO-0002 orders BLK 50 1, 52 2, 54 1 and RED 50, 52, 54 one each). */
const cells: Record<string, string> = {}
const cell = (key: string) => cells[key]!
const skuOf = async (style: string, colour: string, size: string) =>
  (await admin<{ sku: string; gtin: string | null }>(`SELECT v.sku, v.gtin FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" JOIN "Colourway" c ON c.id = v."colourwayId" WHERE s.code = $1 AND c.code = $2 AND v.size = $3 AND v."tenantId" = $4`, [style, colour, size, A.tenant]))[0]!

beforeAll(async () => {
  // The labels' QR code carries the web's address.
  useTestWebOrigin()
  db = await migratedDatabase('cartons')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  shippingA = await seedShipping({ db: database, namespace: ns })
  packingA = await seedPacking({ db: database, namespace: ns })
  // The tenant's file store (fake), for the label logos of the box labels tests.
  await seedFiles({ db: database, namespace: ns })
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA])
  // Made-up releases (the seed's facts, past the guards): what SEED-SO-0002 still orders of WO-0001 (SH-0001 took BLK 50 and
  // RED 52; one of BLK 52's two releases was reversed) is released: BLK 52 one more, BLK 54, RED 50 and RED 54 one each.
  const passed = (await admin<{ inspectionId: string; workOrderId: string }>(`SELECT "inspectionId", "workOrderId" FROM "QualityRelease" WHERE "workOrderSizeId" = $1 LIMIT 1`, [shippingA.quality.production.cellIds['BLK-52']]))[0]!
  for (const row of await admin<{ id: string; colour: string; size: string }>(`SELECT ws.id, c.code AS colour, ws.size FROM "WorkOrderSize" ws JOIN "Colourway" c ON c.id = ws."colourwayId" WHERE ws."workOrderId" = $1`, [passed.workOrderId])) {
    cells[`${row.colour}-${row.size}`] = row.id
  }
  await admin('SET session_replication_role = replica')
  try {
    for (const [n, key] of ['BLK-52', 'BLK-54', 'RED-50', 'RED-54'].entries()) {
      await admin(
        `INSERT INTO "QualityRelease" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", number, "inspectionId", quantity, "releasedAt", "signatureSha256") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, now() - interval '1 hour', $9)`,
        [newId(), A.tenant, A.companyA, A.siteA1, passed.workOrderId, cell(key), `TEST-REL-${n + 1}`, passed.inspectionId, 'a'.repeat(64)],
      )
    }
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
  // A made-up barcode (GTIN-13) on SEED-JKT-02 BLK 52 (this seed chain gives none).
  await admin(`UPDATE "Variant" SET gtin = '2009999990017' WHERE "tenantId" = $1 AND sku = 'SEED-JKT-02-BLK-52'`, [A.tenant])
  // The packing bench's tablet (made up), and a label printer of A1 with labels tall enough for the marks (the seed's is 100 × 50).
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'Test packing tablet', 'TABLET', 'ACTIVE', now())`, [DEVICE, A.tenant, A.companyA, A.siteA1])
  ids.printer = newId()
  await admin(
    `INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'LBL-MARKS', 'Test marks printer', 'LABEL_ZPL', 'FAKE', 'test-marks:9100', 203, 100, 150)`,
    [ids.printer, A.tenant, A.companyA, A.siteA1],
  )
  // And one with the scan labels' 100 × 50 stock: too small for the marks.
  ids.smallPrinter = newId()
  await admin(
    `INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'LBL-SMALL', 'Test small label printer', 'LABEL_ZPL', 'FAKE', 'test-small:9100', 203, 100, 50)`,
    [ids.smallPrinter, A.tenant, A.companyA, A.siteA1],
  )
  redis = testRedis()
  connection = redis.connect()
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  useEmail(undefined)
  await app?.close()
  connection?.disconnect()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
}, 60_000)

describe('packaging types, defaults and mark templates (LOG-008, LOG-013)', () => {
  it('keeps a carton type; the cost is a cost: dropped without the grain, refused from a writer without it', async () => {
    const created = await ok('warehouse', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'CARTON', name: 'Test carton 50x40x30', innerLengthCm: '50', innerWidthCm: '40', innerHeightCm: '30', tareKg: '0.6', maxWeightKg: '20' }, 201)
    expect(created.type).toMatchObject({ kind: 'CARTON', name: 'Test carton 50x40x30', innerLengthCm: '50.00', tareKg: '0.6000', maxWeightKg: '20.0000', active: true })
    expect(created.type).not.toHaveProperty('cost')
    ids.testCarton = created.type.id
    const withCost = await call('warehouse', 'PATCH', `/shipping/packaging/types/${ids.testCarton}`, { cost: { perUnit: '1.10', currency: 'EUR' } })
    expect(withCost.statusCode).toBeGreaterThanOrEqual(400)
    const costed = await ok('costs', 'PATCH', `/shipping/packaging/types/${ids.testCarton}`, { version: 1, cost: { perUnit: '1.10', currency: 'EUR' } })
    expect(costed.type.cost).toEqual({ perUnit: '1.100000', currency: 'EUR' })
    const listed = (await ok('settingsViewer', 'GET', `/shipping/packaging/types?companyId=${A.companyA}&kind=CARTON`)).types as Json[]
    expect(listed.map((type) => type.name)).toEqual(expect.arrayContaining(['Seed carton 60x40x40', 'Test carton 50x40x30']))
    expect(listed.every((type) => !('cost' in type))).toBe(true)
  })

  it('refuses a wrong type in words at its field, a second of the same name, and who may not keep them', async () => {
    const pallet = await refused('warehouse', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'PALLET', name: 'Test pallet' }, 400)
    expect(pallet.issues).toMatchObject([{ path: 'body/palletKind', message: 'A pallet says its kind (EUR or OTHER).' }])
    expect((await refused('warehouse', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'CARTON', name: 'Test carton 50x40x30' }, 409)).message).toBe('The company has a packaging type named "Test carton 50x40x30" already.')
    await refused('settingsViewer', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'CARTON', name: 'Viewer carton' }, 403)
    await refused('companyB', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'CARTON', name: 'Other company carton' }, 404)
    await refused('packer', 'GET', '/shipping/packaging/types', undefined, 403)
  })

  // B-W2b-GF6 (the Owner on B-W2b-F56): the Owner's test server answered the administrator 403 on the Packaging card's reads.
  it('lets the administrator (shipping.settings.view, no shipping.view) read the packaging, and holds a shipments-only role in words', async () => {
    expect(templateOf('admin')!.permissions).toContain('shipping.settings.view')
    expect(templateOf('admin')!.permissions).not.toContain('shipping.view')
    const types = (await ok('administrator', 'GET', `/shipping/packaging/types?companyId=${A.companyA}`)).types as Json[]
    expect(types.map((type) => type.name)).toEqual(expect.arrayContaining(['Seed carton 60x40x40', 'Test carton 50x40x30']))
    expect(types.every((type) => !('cost' in type))).toBe(true)
    expect((await ok('administrator', 'GET', `/shipping/packaging/defaults?companyId=${A.companyA}`)).defaults).toEqual(expect.any(Array))
    expect((await ok('administrator', 'GET', `/shipping/packaging/mark-templates?companyId=${A.companyA}`)).templates).toEqual(expect.any(Array))
    // It reads, it does not keep: a write is refused (no shipping.packaging.manage).
    expect((await refused('administrator', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'CARTON', name: 'Admin carton' }, 403)).message).toBe('You may not do this.')
    expect(templateOf('planner')!.permissions).toContain('shipping.view')
    expect(templateOf('planner')!.permissions).not.toContain('shipping.settings.view')
    for (const url of ['/shipping/packaging/types', '/shipping/packaging/defaults', '/shipping/packaging/mark-templates']) {
      const held = await refused('planner', 'GET', `${url}?companyId=${A.companyA}`, undefined, 403)
      expect(held, url).toMatchObject({ code: 'forbidden', message: 'You may not do this.' })
    }
  })

  it("keeps one live default per style run; a switched-off type is never a default's", async () => {
    const style = (await admin<{ id: string; sizeScaleId: string }>(`SELECT id, "sizeScaleId" FROM "Style" WHERE code = 'SEED-JKT-02' AND "tenantId" = $1`, [A.tenant]))[0]!
    ids.style = style.id
    const created = await ok('warehouse', 'POST', '/shipping/packaging/defaults', { companyId: A.companyA, packagingTypeId: ids.testCarton, styleId: style.id, sizeScaleId: style.sizeScaleId, fromSize: '52', toSize: '54' }, 201)
    expect(created.default).toMatchObject({ kind: 'CARTON', packagingTypeName: 'Test carton 50x40x30', style: { code: 'SEED-JKT-02' }, fromSize: '52', toSize: '54', active: true })
    expect((await refused('warehouse', 'POST', '/shipping/packaging/defaults', { companyId: A.companyA, packagingTypeId: packingA.packagingTypeIds.carton, styleId: style.id, sizeScaleId: style.sizeScaleId, fromSize: '52', toSize: '54' }, 409)).message).toMatch(/is live for this style or size run already/)
    const off = await ok('warehouse', 'POST', '/shipping/packaging/types', { companyId: A.companyA, kind: 'BOX', name: 'Test old box', active: false }, 201)
    expect((await refused('warehouse', 'POST', '/shipping/packaging/defaults', { companyId: A.companyA, packagingTypeId: off.type.id, styleId: style.id }, 400)).issues).toMatchObject([{ path: 'body/packagingTypeId', message: 'Choose a packaging type in use.' }])
    expect((await refused('warehouse', 'POST', '/shipping/packaging/defaults', { companyId: A.companyA, packagingTypeId: ids.testCarton, styleId: style.id, sizeScaleId: style.sizeScaleId, fromSize: '54', toSize: '50' }, 400)).issues).toMatchObject([{ path: 'body/toSize', message: 'The run goes from a size to one not before it.' }])
  })

  it("keeps the customer's mark template (one live per customer), and refuses a wrong field or language", async () => {
    expect((await refused('warehouse', 'POST', '/shipping/packaging/mark-templates', { companyId: A.companyA, partyId: A.brand, fields: ['SHIP_TO'], language: 'en' }, 409)).message).toBe('This customer has a live mark template already: change it, or switch it off first.')
    const changed = await ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`, { fields: ['CARTON_NUMBER', 'CUSTOMER_ORDER', 'STYLE', 'SIZES', 'QUANTITY', 'BATCH', 'GROSS_WEIGHT', 'SHIP_TO'], language: 'en' })
    expect(changed.template).toMatchObject({ partyId: A.brand, party: { legalName: expect.any(String) }, language: 'en', fields: ['CARTON_NUMBER', 'CUSTOMER_ORDER', 'STYLE', 'SIZES', 'QUANTITY', 'BATCH', 'GROSS_WEIGHT', 'SHIP_TO'] })
    await refused('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`, { language: 'ENG' }, 400)
    await refused('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`, { fields: ['SHIP_TO', 'SHIP_TO'] }, 400)
    const listed = (await ok('settingsViewer', 'GET', `/shipping/packaging/mark-templates?companyId=${A.companyA}&active=true`)).templates as Json[]
    expect(listed.map((template) => template.partyId).sort()).toEqual([A.brand, null].sort())
  })
})

describe('scan each garment into a carton (LOG-007, LOG-010; Rule 1)', () => {
  const url = () => `/shipping/packing/${ids.shipment}`

  it('starts with the size grid ordered against packed and no carton', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: shippingA.quality.production.salesOrderId, lines: [{ workOrderSizeId: cell('BLK-52'), quantity: 2 }, { workOrderSizeId: cell('BLK-54'), quantity: 1 }] }, 201)
    ids.shipment = shipment.id
    ids.number = shipment.number
    const bench = await ok('packer', 'GET', `${url()}/cartons`)
    expect(bench.grid).toEqual([expect.objectContaining({ styleCode: 'SEED-JKT-02', colourwayCode: 'BLK', serialTracked: false, sizes: [expect.objectContaining({ size: '52', ordered: 2, packed: 0 }), expect.objectContaining({ size: '54', ordered: 1, packed: 0 })] })])
    expect(bench).toMatchObject({ cartons: [], openCartonId: null, hold: null, problems: ['NOT_SCANNED'] })
    expect(bench.packagingTypes.map((type: Json) => type.name)).toEqual(expect.arrayContaining(['Seed carton 60x40x40', 'Seed EUR pallet', 'Test carton 50x40x30']))
    expect(bench.packagingTypes.every((type: Json) => !('cost' in type) && type.kind !== 'POLYBAG')).toBe(true)
    // The default for SEED-JKT-02 size 52 (this test's run 52-54).
    expect(bench.suggestedPackagingTypeId).toBe(ids.testCarton)
  })

  it('takes a barcode, a batch label with its size and a SKU; the first scan opens a carton', async () => {
    const gtin52 = (await skuOf('SEED-JKT-02', 'BLK', '52')).gtin!
    const first = await ok('warehouse', 'POST', `${url()}/scan`, { code: gtin52 })
    expect(first.scan).toMatchObject({ kind: 'SKU', cellId: cell('BLK-52'), cartonSeq: 1, serialId: null, newCarton: true })
    ids.carton1 = first.scan.parcelId
    const batch = (await admin<{ batchNumber: string }>(`SELECT wo."batchNumber" FROM "WorkOrder" wo JOIN "WorkOrderSize" ws ON ws."workOrderId" = wo.id WHERE ws.id = $1`, [cell('BLK-52')]))[0]!.batchNumber
    expect((await refusedFor('packer', `${url()}/scan`, { code: batch }, 'SIZE_NEEDED')).message).toBe(`Batch ${batch} has BLK 52, BLK 54 left on this shipment: choose the colour and size.`)
    expect((await ok('packer', 'POST', `${url()}/scan`, { code: batch, cellId: cell('BLK-54') })).scan).toMatchObject({ kind: 'BATCH', cellId: cell('BLK-54'), parcelId: ids.carton1, newCarton: false })
    const third = await ok('warehouse', 'POST', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'BLK', '52')).sku.toLowerCase() })
    expect(third.scan).toMatchObject({ kind: 'SKU', cellId: cell('BLK-52'), parcelId: ids.carton1, newCarton: false })
    expect(third.bench.grid[0].sizes).toEqual([expect.objectContaining({ size: '52', ordered: 2, packed: 2 }), expect.objectContaining({ size: '54', ordered: 1, packed: 1 })])
    const carton = third.bench.cartons[0]
    expect(carton).toMatchObject({ id: ids.carton1, seq: 1, closed: false, garments: 3, packagingType: null })
    expect(carton.contents.map((content: Json) => [content.size, content.quantity, content.batchNumber])).toEqual([['52', 2, batch], ['54', 1, batch]])
    expect(third.bench.problems).toEqual(['CARTON_OPEN'])
    // W1's lines stay true: the cell's garments in carton 1 are one line in it.
    const lines = await admin<{ size: string; quantity: number; parcelId: string | null }>(`SELECT size, quantity, "parcelId" FROM "ShipmentLine" WHERE "shipmentId" = $1 ORDER BY size`, [ids.shipment])
    expect(lines).toEqual([{ size: '52', quantity: 2, parcelId: ids.carton1 }, { size: '54', quantity: 1, parcelId: ids.carton1 }])
  })

  it('refuses in words, by its code, a wrong style, colour or size, an unknown code and an extra piece', async () => {
    expect((await refusedFor('warehouse', `${url()}/scan`, { code: (await skuOf('SEED-JKT-01', 'BLK', '52')).sku }, 'WRONG_STYLE')).message).toBe('Style SEED-JKT-01 is not on this shipment.')
    expect((await refusedFor('warehouse', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'RED', '52')).sku }, 'WRONG_COLOUR')).message).toBe('SEED-JKT-02 in RED is not on this shipment.')
    expect((await refusedFor('warehouse', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'BLK', '50')).sku }, 'WRONG_SIZE')).message).toBe('SEED-JKT-02 BLK size 50 is not on this shipment.')
    await refusedFor('packer', `${url()}/scan`, { code: 'NOPE-0000' }, 'UNKNOWN_CODE')
    expect((await refusedFor('warehouse', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'BLK', '52')).sku }, 'EXTRA_PIECE')).message).toBe('All 2 of SEED-JKT-02 BLK size 52 on this shipment are in cartons already: this one is an extra piece.')
    const audits = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'shipping.scanIntoCarton' AND "recordId" = $1`, [ids.shipment])
    expect(audits[0]!.n).toBe(3)
  })
})

describe('Close carton: its contents, packaging, weight, "n of N" and marks (LOG-010, LOG-013, LOG-008)', () => {
  const url = () => `/shipping/packing/${ids.shipment}`

  it('closes carton 1 in the default packaging, "1 of 1", and prints its marks in the customer\'s language on the label printer', async () => {
    const closed = await ok('packer', 'POST', `${url()}/cartons/${ids.carton1}/close`, { grossWeightKg: '9.5', printerId: ids.printer })
    expect(closed.closed).toEqual({ parcelId: ids.carton1, cartonNumber: 1, cartonCount: 1, packagingTypeId: ids.testCarton, garments: 3, warnings: [] })
    expect(closed.marks).toMatchObject({ printed: true, jobIds: [expect.any(String)], problem: null })
    expect(closed.bench.cartons[0]).toMatchObject({ closed: true, cartonNumber: 1, cartonCount: 1, marksCurrent: true, grossWeightKg: '9.5000', netWeightKg: '8.9000', packagingType: { name: 'Test carton 50x40x30' } })
    expect(closed.bench.problems).toEqual([])
    const portal = (await admin<{ slug: string; code: string }>(`SELECT t.slug, c.code FROM "Company" c JOIN "Tenant" t ON t.id = c."tenantId" WHERE c.id = $1`, [A.companyA]))[0]!
    const escaped = (text: string) => encodeURIComponent(text).replaceAll('_', '_5F')
    Object.assign(ids, { slug: escaped(portal.slug), companyCode: escaped(portal.code) })
    const job = (await admin<{ labelKind: string; recordType: string; scanId: string; zpl: string }>(`SELECT "labelKind", "recordType", "scanId", zpl FROM "PrintJob" WHERE id = $1`, [closed.marks.jobIds[0]]))[0]!
    expect(job).toMatchObject({ labelKind: 'CARTON', recordType: 'Parcel', scanId: `${ids.number}-1` })
    // The box label (2026-12-22): "1 / 1", a cell per size, and the QR code that opens this box.
    expect(job.zpl).toContain('^FD1 / 1^FS')
    for (const cellText of ['52', '54']) expect(job.zpl).toContain(`^FD${cellText}^FS`)
    expect(job.zpl).toMatch(new RegExp(`\\^BQN,2,\\d+\\^FH\\^FDMA,https?://[^\\^]*/box/${ids.number}-1\\?p=${ids.slug}_7E${ids.companyCode}\\^FS`))
    expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE subject = $1 AND type = 'shipping.carton_packed'`, [ids.shipment])).toHaveLength(1)
    // A closed carton takes no more garments.
    await refusedFor('warehouse', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'BLK', '54')).sku, parcelId: ids.carton1 }, 'CARTON_CLOSED')
  })

  it('a second carton makes carton 1 "1 of 2" (its marks due); marks too tall for a small label say so; the due marks print', async () => {
    await ok('warehouse', 'POST', `/shipping/shipments/${ids.shipment}/lines`, { lines: [{ workOrderSizeId: cell('RED-50'), quantity: 1 }] })
    const second = await ok('warehouse', 'POST', `${url()}/scan`, { code: (await skuOf('SEED-JKT-02', 'RED', '50')).sku })
    expect(second.scan).toMatchObject({ cartonSeq: 2, newCarton: true })
    ids.carton2 = second.scan.parcelId
    expect(second.bench.cartons[0]).toMatchObject({ cartonNumber: 1, cartonCount: 2, marksCurrent: false })
    expect(second.bench.problems).toEqual(['CARTON_OPEN', 'MARKS_NOT_PRINTED'])
    // Closed, but its marks do not fit 100 × 50 labels: said in words, printed later.
    const closed = await ok('packer', 'POST', `${url()}/cartons/${ids.carton2}/close`, { packagingTypeId: packingA.packagingTypeIds.carton, grossWeightKg: '3.2', printerId: ids.smallPrinter })
    expect(closed.closed).toMatchObject({ cartonNumber: 2, cartonCount: 2, packagingTypeId: packingA.packagingTypeIds.carton })
    expect(closed.marks).toMatchObject({ printed: false, jobIds: [], problem: { code: 'validation_failed', message: expect.stringMatching(/^These marks need a label at least 76 mm wide and \d+ mm high/) } })
    const printed = await ok('packer', 'POST', `${url()}/cartons/marks/print`, { printerId: ids.printer }, 201)
    expect(printed.jobs.map((job: Json) => job.parcelId).sort()).toEqual([ids.carton1, ids.carton2].sort())
    expect((await ok('packer', 'GET', `${url()}/cartons`)).problems).toEqual([])
    expect((await refused('packer', 'POST', `${url()}/cartons/marks/print`, { printerId: ids.printer }, 409)).message).toBe("No carton's marks are due: close a carton first, or name the cartons to print again.")
  })

  it('a garment taken out goes back to its loose line; a carton that is empty then goes away, and the next scan begins it anew', async () => {
    const red50 = (await skuOf('SEED-JKT-02', 'RED', '50')).sku
    const out = await ok('packer', 'POST', `${url()}/cartons/${ids.carton2}/take-out`, { code: red50 })
    expect(out.takenOut).toMatchObject({ parcelId: ids.carton2, cartonSeq: 2, reopened: true })
    // Carton 1 is alone again: its label said "1 / 2".
    expect(out.bench.cartons).toEqual([expect.objectContaining({ id: ids.carton1, closed: true, cartonCount: 1, marksCurrent: false })])
    expect(out.bench.problems).toEqual(['NOT_SCANNED', 'MARKS_NOT_PRINTED'])
    await refusedFor('packer', `${url()}/cartons/${ids.carton1}/take-out`, { code: red50 }, 'NOT_IN_CARTON')
    ids.carton2 = (await ok('warehouse', 'POST', `${url()}/scan`, { code: red50 })).scan.parcelId
    const closed = await ok('packer', 'POST', `${url()}/cartons/${ids.carton2}/close`, { packagingTypeId: packingA.packagingTypeIds.carton, grossWeightKg: '3.2', printerId: ids.printer })
    expect(closed.closed).toMatchObject({ cartonNumber: 2, cartonCount: 2, packagingTypeId: packingA.packagingTypeIds.carton })
    expect(closed.marks.printed).toBe(true)
    expect((await ok('packer', 'POST', `${url()}/cartons/marks/print`, { printerId: ids.printer }, 201)).jobs.map((job: Json) => job.parcelId)).toEqual([ids.carton1])
    expect((await ok('packer', 'GET', `${url()}/cartons`)).problems).toEqual([])
  })
})

describe('box labels (2026-12-22): rows, own rows, logos, the QR code, the values typed on a shipment; the brand wall', () => {
  const templateUrl = () => `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`
  const valuesUrl = () => `/shipping/shipments/${ids.shipment}/mark-values`
  const P4 = idOf('party:P4')
  const LOGO = 'Choose a PNG or JPEG picture'
  /** A made-up stored picture (a copy of the seed's office file, past the guards; no bytes: a label leaves it out). */
  async function picture(changes: Json): Promise<string> {
    const id = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(f) || $1::jsonb FROM "StoredFile" f WHERE f.id = $2))`, [
        JSON.stringify({ id, storageKey: `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, kind: 'PHOTO', originalName: 'seed-logo.png', contentType: 'image/png', sizeBytes: 2048, status: 'AVAILABLE', companyId: A.companyA, partyId: null, ...changes }),
        idOf('files:office'),
      ])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    return id
  }
  const field = (name: string, more: Json = {}) => ({ kind: 'FIELD', field: name, on: true, name: null, big: false, ...more })

  it('keeps rows in order, own rows with ids of their own, logos and the switch; the fields follow; `fields` alone still works', async () => {
    ids.ownLogo = await picture({ recordType: 'Company', recordId: A.companyA })
    ids.brandLogo = await picture({ recordType: 'Party', recordId: A.brand })
    const rows = [field('CARTON_NUMBER', { big: true }), { kind: 'OWN', on: true, name: 'Season', text: null, perShipment: true, big: false }, { kind: 'OWN', on: true, name: '', text: 'Keep dry. Max 5 boxes high.', perShipment: false, big: false }, field('CUSTOMER_ORDER', { name: ' PO ' }), field('BATCH', { on: false }), field('SIZES')]
    const { template } = await ok('warehouse', 'PATCH', templateUrl(), { rows, logos: [{ fileId: ids.ownLogo }, { fileId: ids.brandLogo }], showCode: false })
    expect(template).toMatchObject({ fields: ['CARTON_NUMBER', 'CUSTOMER_ORDER', 'SIZES'], logos: [{ fileId: ids.ownLogo, name: 'seed-logo.png' }, { fileId: ids.brandLogo, name: 'seed-logo.png' }], showCode: false, language: 'en' })
    expect(template.rows.map((row: Json) => [row.kind, row.field ?? row.name, row.name])).toEqual([['FIELD', 'CARTON_NUMBER', null], ['OWN', 'Season', 'Season'], ['OWN', '', ''], ['FIELD', 'CUSTOMER_ORDER', 'PO'], ['FIELD', 'BATCH', null], ['FIELD', 'SIZES', null]])
    ids.season = template.rows[1].id
    expect(ids.season).toMatch(/^[A-Za-z0-9_-]{1,40}$/)
    // Another change keeps the rows, the ids and the logos.
    const on = (await ok('warehouse', 'PATCH', templateUrl(), { showCode: true })).template
    expect(on).toMatchObject({ rows: template.rows, logos: template.logos, showCode: true })
    // As before the rows (an old screen): the fields, all on.
    const old = (await ok('warehouse', 'POST', '/shipping/packaging/mark-templates', { companyId: A.companyA, partyId: P4, fields: ['SHIP_TO', 'STYLE'], language: 'it' }, 201)).template
    expect(old).toMatchObject({ fields: ['SHIP_TO', 'STYLE'], logos: [], showCode: true, rows: [{ id: 'SHIP_TO', kind: 'FIELD', on: true, name: null, big: false }, { id: 'STYLE', kind: 'FIELD', on: true, name: null, big: false }] })
    ids.otherTemplate = old.id
    // Nothing is required.
    expect((await ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${old.id}`, { rows: [], showCode: false })).template).toMatchObject({ rows: [], fields: [], showCode: false })
    // A template kept before the rows existed reads as its fields.
    await admin(`UPDATE "ShippingMarkTemplate" SET rows = NULL, fields = ARRAY['SHIP_TO']::"ShippingMarkField"[] WHERE id = $1`, [old.id])
    const listed = (await ok('settingsViewer', 'GET', `/shipping/packaging/mark-templates?companyId=${A.companyA}&active=true`)).templates as Json[]
    expect(listed.find((entry) => entry.id === old.id)!.rows).toEqual([{ id: 'SHIP_TO', ...field('SHIP_TO') }])
  })

  it('refuses in words, at its place, a field twice, an own row without text or name, both shapes at once', async () => {
    const paths = async (body: Json) => (await refused('warehouse', 'PATCH', templateUrl(), body, 400)).issues.map((issue: Json) => issue.path)
    expect(await paths({ rows: [field('STYLE', { id: 'a' }), field('STYLE', { id: 'b' })] })).toEqual(['body/rows/1/field'])
    expect(await paths({ rows: [{ kind: 'OWN', on: true, name: '', text: null, perShipment: true, big: false }] })).toEqual(['body/rows/0/name'])
    expect(await paths({ rows: [{ kind: 'OWN', on: true, name: 'Care', text: ' ', perShipment: false, big: false }] })).toEqual(['body/rows/0/text'])
    expect(await paths({ rows: [], fields: ['STYLE'] })).toEqual(['body/fields'])
  })

  it("the brand wall: a customer's logo never goes on another customer's label or the default; no other company's, no document", async () => {
    const pdf = await picture({ recordType: 'Company', recordId: A.companyA, contentType: 'application/pdf' })
    const companyB = await picture({ recordType: 'Company', recordId: A.companyB, companyId: A.companyB })
    for (const [template, fileId] of [[ids.otherTemplate, ids.brandLogo], [packingA.markTemplateIds.defaultA, ids.brandLogo], [ids.otherTemplate, pdf], [ids.otherTemplate, companyB], [ids.otherTemplate, newId()]]) {
      const error = await refused('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${template}`, { logos: [{ fileId }] }, 400)
      expect(error.issues).toMatchObject([{ path: 'body/logos/0/fileId', message: expect.stringContaining(LOGO) }])
    }
    // The database says it too, whoever writes.
    await expect(admin(`UPDATE "ShippingMarkTemplate" SET "logoFileId" = $1 WHERE id = $2`, [ids.brandLogo, ids.otherTemplate])).rejects.toThrow(/its company's own or its own customer's/)
  })

  it('a value typed on the shipment prints on its boxes and makes every closed box due again; the same value again changes nothing', async () => {
    // The label got other rows and logos above: the labels printed of these closed boxes show the old ones.
    expect((await ok('warehouse', 'GET', valuesUrl())).due.map((box: Json) => box.number)).toEqual([1, 2])
    await ok('packer', 'POST', `/shipping/packing/${ids.shipment}/cartons/marks/print`, { printerId: ids.printer }, 201)
    const before = await ok('warehouse', 'GET', valuesUrl())
    expect(before).toMatchObject({ shipment: { id: ids.shipment, number: ids.number }, editable: true, values: [{ rowId: ids.season, name: 'Season', value: null }], due: [] })
    const saved = await ok('warehouse', 'PUT', valuesUrl(), { version: before.shipment.version, values: [{ rowId: ids.season, value: ' SS27 ' }] })
    expect(saved.values).toEqual([{ rowId: ids.season, name: 'Season', value: 'SS27' }])
    expect(saved.due).toEqual([{ parcelId: ids.carton1, number: 1 }, { parcelId: ids.carton2, number: 2 }])
    expect((await ok('packer', 'GET', `/shipping/packing/${ids.shipment}/cartons`)).problems).toEqual(['MARKS_NOT_PRINTED'])
    const audit = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'shipping.saveMarkValues' AND "recordId" = $1`, [ids.shipment])
    expect(audit.map((row) => row.after)).toEqual([expect.objectContaining({ markValues: { [ids.season!]: 'SS27' }, changed: [ids.season], boxesDue: 2 })])
    // The floor prints what the office typed (it never reads the values themselves).
    const printed = await ok('packer', 'POST', `/shipping/packing/${ids.shipment}/cartons/marks/print`, { printerId: ids.printer }, 201)
    expect(printed.jobs).toHaveLength(2)
    const zpl = (await admin<{ zpl: string }>(`SELECT zpl FROM "PrintJob" WHERE id = $1`, [printed.jobs[0].jobId]))[0]!.zpl
    expect(zpl).toContain('SS27')
    expect(zpl).toContain('Keep dry')
    expect((await ok('warehouse', 'PUT', valuesUrl(), { values: [{ rowId: ids.season, value: 'SS27' }] })).due).toEqual([])
    expect((await refused('warehouse', 'PUT', valuesUrl(), { version: before.shipment.version, values: [] }, 409)).code).toBeTruthy()
  })

  it("prints each customer's boxes with its own label only: another customer's template and logo never appear, on the printer or in the PDF", async () => {
    const theirLogo = await picture({ recordType: 'Party', recordId: P4 })
    const theirTemplate = `/shipping/packaging/mark-templates/${ids.otherTemplate}`
    await ok('warehouse', 'PATCH', theirTemplate, { rows: [{ kind: 'OWN', on: true, name: '', text: 'ONLY-FOR-CUSTOMER-FOUR', perShipment: false, big: false }], logos: [{ fileId: theirLogo }] })
    const keyOf = async (fileId: string) => (await admin<{ storageKey: string }>(`SELECT "storageKey" FROM "StoredFile" WHERE id = $1`, [fileId]))[0]!.storageKey
    const [ownKey, brandKey, theirKey] = [await keyOf(ids.ownLogo!), await keyOf(ids.brandLogo!), await keyOf(theirLogo)]
    // Every logo has real bytes in the (made-up) store: only the wall keeps the other customer's off the label.
    const bytes = await sharp({ create: { width: 90, height: 30, channels: 3, background: '#000000' } }).extend({ top: 5, bottom: 5, left: 5, right: 5, background: '#ffffff' }).png().toBuffer()
    const asked = new Set<string>()
    const read = async (_caller: unknown, _accountId: string, key: string) => (asked.add(key), bytes)
    useFiles({ storage: { read } } as unknown as FilesRuntime)
    const print = async () => {
      asked.clear()
      forgetLogos()
      const jobs = (await ok('packer', 'POST', `/shipping/packing/${ids.shipment}/cartons/marks/print`, { printerId: ids.printer, parcelIds: [ids.carton1] }, 201)).jobs as Json[]
      const zpl = (await admin<{ zpl: string }>(`SELECT zpl FROM "PrintJob" WHERE id = $1`, [jobs[0]!.jobId]))[0]!.zpl
      const pdf = await call('warehouse', 'POST', `/shipping/packing/${ids.shipment}/cartons/marks/pdf`, { parcelIds: [ids.carton1] })
      expect(pdf.statusCode, pdf.body).toBe(200)
      return { zpl, logos: zpl.split('^GFA,').length - 1, pdfLogos: pdf.rawPayload.toString('latin1').match(/\/Subtype \/Image\b/g)?.length ?? 0 }
    }
    try {
      // With its own template: its two logos.
      const own = await print()
      expect(own).toMatchObject({ logos: 2, pdfLogos: 2 })
      expect(own.zpl).toContain('Keep dry')
      expect(own.zpl).not.toContain('ONLY-FOR-CUSTOMER-FOUR')
      expect([...asked].sort()).toEqual([ownKey, brandKey].sort())
      // Without one: the company's default, still nothing of the other customer's.
      await ok('warehouse', 'PATCH', templateUrl(), { active: false })
      const byDefault = await print()
      expect(byDefault).toMatchObject({ logos: 0, pdfLogos: 0 })
      expect(byDefault.zpl).not.toContain('ONLY-FOR-CUSTOMER-FOUR')
      expect(byDefault.zpl).not.toContain('Keep dry')
      expect(asked.has(theirKey)).toBe(false)
    } finally {
      await ok('warehouse', 'PATCH', templateUrl(), { active: true })
      useFiles(undefined)
      forgetLogos()
    }
  })

  it('refuses a value of no such row and one too long', async () => {
    expect((await refused('warehouse', 'PUT', valuesUrl(), { values: [{ rowId: 'nope', value: 'x' }] }, 400)).issues[0].path).toBe('body/values/0/rowId')
    expect((await refused('warehouse', 'PUT', valuesUrl(), { values: [{ rowId: ids.season, value: 'x'.repeat(121) }] }, 400)).issues[0].path).toBe('body/values/0/value')
  })

  it('walls: a viewer, the floor and the portal are refused; another customer, company or tenant finds nothing', async () => {
    const body = { values: [{ rowId: ids.season, value: 'x' }] }
    for (const [session, status] of [['viewer', 403], ['packer', 403], ['portal', 403], ['otherCustomer', 404], ['otherTenant', 404]] as const) {
      await refused(session, 'GET', valuesUrl(), undefined, status)
      await refused(session, 'PUT', valuesUrl(), body, status)
    }
    for (const session of ['packer', 'portal']) {
      await refused(session, 'GET', `/shipping/packaging/mark-templates?companyId=${A.companyA}`, undefined, 403)
      await refused(session, 'PATCH', templateUrl(), { rows: [] }, 403)
    }
    for (const session of ['otherCustomer', 'otherTenant', 'companyB']) expect((await refused(session, 'PATCH', templateUrl(), { rows: [] }, 404)).message).toBe('Mark template not found.')
    const seen = (await ok('otherCustomer', 'GET', `/shipping/packaging/mark-templates?companyId=${A.companyA}`)).templates as Json[]
    expect(seen.some((template) => template.partyId === A.brand)).toBe(false)
    expect(JSON.stringify(seen)).not.toContain(ids.brandLogo)
    // The column itself is closed to the floor.
    await expect(database.withScope({ audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1 }, (client) => client.shipment.findFirst({ select: { markValues: true } }))).rejects.toThrow()
  })
})

describe('a hold stops packing; once released the shipment packs (LOG-017 rows of B-W2b-364, by the bench)', () => {
  it('refuses a scan into a held shipment with the reason in words; W1 refuses its pack in words, never a 500', async () => {
    const holdId = newId()
    const placedAt = new Date(Date.now() - 60_000)
    await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) =>
      client.shipmentHold.create({ data: { id: holdId, siteId: A.siteA1, partyId: A.brand, shipmentId: ids.shipment!, reason: 'BALANCE_UNPAID', placedAt }, select: { id: true } }),
    )
    const bench = await ok('packer', 'GET', `/shipping/packing/${ids.shipment}/cartons`)
    expect(bench.hold).toMatchObject({ reason: 'BALANCE_UNPAID' })
    expect((await refusedFor('packer', `/shipping/packing/${ids.shipment}/scan`, { code: 'ANY-CODE' }, 'ON_HOLD')).message).toBe('This shipment is on hold (the balance is not paid): nothing goes into its cartons, and it is not packed, until the hold is released.')
    const pack = await refused('packer', 'POST', `/shipping/packing/${ids.shipment}/pack`, {}, 409)
    expect(pack.message).toMatch(/hold/)
    await database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) =>
      client.shipmentHold.update({ where: { id: holdId }, data: { releasedAt: new Date(), releaseWords: 'Paid (made-up test).' }, select: { id: true } }),
    )
    const packed = await ok('packer', 'POST', `/shipping/packing/${ids.shipment}/pack`, {})
    expect(packed.shipment).toMatchObject({ status: 'PACKED' })
    await refusedFor('packer', `/shipping/packing/${ids.shipment}/scan`, { code: 'ANY-CODE' }, 'NOT_DRAFT')
  })

  it("reads the cartons in the office (shipping.view), their marks as a PDF for any printer; the floor never reads the office's view", async () => {
    const cartons = await ok('viewer', 'GET', `/shipping/shipments/${ids.shipment}/cartons`)
    expect(cartons.cartons.map((carton: Json) => [carton.cartonNumber, carton.garments, carton.contents.map((content: Json) => `${content.size}x${content.quantity}`).join(' ')])).toEqual([
      [1, 3, '52x2 54x1'],
      [2, 1, '50x1'],
    ])
    await refused('packer', 'GET', `/shipping/shipments/${ids.shipment}/cartons`, undefined, 403)
    const response = await call('warehouse', 'POST', `/shipping/packing/${ids.shipment}/cartons/marks/pdf`, { parcelIds: [ids.carton1] })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.headers['content-type']).toMatch(/application\/pdf/)
    expect(response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
  })
})

describe("a serial in its carton (LOG-003): W1's pack of a serial in no carton is a 409 in words, never a 500", () => {
  it('SH-0002: the serial packed by W1 lies in no carton; its scan puts it into its carton with when and who; then it packs', async () => {
    const shipmentId = packingA.shipmentId
    const serial = (await admin<{ id: string; serial: string }>(`SELECT id, serial FROM "GarmentSerial" WHERE "workOrderSizeId" = $1 AND status = 'RELEASED' AND "shipmentLineId" IS NULL ORDER BY serial LIMIT 1`, [shippingA.quality.serialCellId]))[0]!
    await ok('packer', 'POST', `/shipping/packing/${shipmentId}/serials`, { serial: serial.serial })
    await ok('packer', 'PATCH', `/shipping/packing/${shipmentId}/parcels/${packingA.parcelId}`, { grossWeightKg: '1.9' })
    const pack = await refused('packer', 'POST', `/shipping/packing/${shipmentId}/pack`, {}, 409)
    expect(pack).toMatchObject({ code: 'conflict', issues: [{ path: 'packing/SERIALS_NOT_IN_CARTONS' }] })
    expect(pack.message).toMatch(/^Each serial lies in the carton of its line: 1 serial\(s\) are in no carton/)
    expect((await ok('packer', 'GET', `/shipping/packing/${shipmentId}/cartons`)).problems).toContain('SERIALS_NOT_IN_CARTONS')

    const scanned = await ok('packer', 'POST', `/shipping/packing/${shipmentId}/scan`, { code: serial.serial, occurredAt: new Date(Date.now() - 120_000).toISOString() })
    expect(scanned.scan).toMatchObject({ kind: 'SERIAL', serialId: serial.id, parcelId: packingA.parcelId, newCarton: false })
    const row = (await admin<{ parcelId: string; packedById: string; packedAt: Date }>(`SELECT "parcelId", "packedById", "packedAt" FROM "GarmentSerial" WHERE id = $1`, [serial.id]))[0]!
    expect(row).toMatchObject({ parcelId: packingA.parcelId, packedById: A.operator })
    expect(Date.now() - row.packedAt.getTime()).toBeGreaterThan(60_000)
    expect(scanned.bench.cartons[0].contents[0].serials).toEqual([expect.objectContaining({ id: serial.id, serial: serial.serial })])
    // Its contents stay one garment: the scan gave the serial its carton, it did not count it twice.
    expect(scanned.bench.cartons[0].garments).toBe(1)
    await refusedFor('packer', `/shipping/packing/${shipmentId}/scan`, { code: serial.serial }, 'ALREADY_PACKED')
    expect((await ok('packer', 'POST', `/shipping/packing/${shipmentId}/pack`, {})).shipment).toMatchObject({ status: 'PACKED' })
  })
})

describe('a shipment packed only in the office (box labels, 2026-12-22): its boxes were never closed at the bench', () => {
  const url = () => `/shipping/packing/${ids.officeShipment}`
  const print = (session: string, status: number, body: Json = {}) => call(session, 'POST', `${url()}/cartons/marks/print`, { printerId: ids.printer, ...body }).then((response) => (expect(response.statusCode, response.body).toBe(status), response.json()))
  const due = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${ids.officeShipment}/mark-values`)).due
  const parcelRow = async () => (await admin(`SELECT "cartonNumber", "cartonCount", "marksPrintedAt" FROM "Parcel" WHERE id = $1`, [ids.officeBox]))[0]!
  const zplOf = async (jobId: string) => (await admin<{ zpl: string }>(`SELECT zpl FROM "PrintJob" WHERE id = $1`, [jobId]))[0]!.zpl
  /** Past the guards: the shipment as it stands from before a box took its number at "Mark packed". */
  async function force(sql: string, values: unknown[]) {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }

  // Its garment is free again for the tests after these.
  afterAll(() => force(`UPDATE "Shipment" SET status = 'CANCELLED', "shippedAt" = NULL WHERE id = $1`, [ids.officeShipment]))

  it("in a DRAFT the office prints a box with goods in it; the bench still closes it first, and it stays the bench's to scan into", async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: shippingA.quality.production.salesOrderId, lines: [{ workOrderSizeId: cell('RED-54'), quantity: 1 }] }, 201)
    Object.assign(ids, { officeShipment: shipment.id, officeNumber: shipment.number })
    ids.officeBox = (await ok('warehouse', 'POST', `${url()}/parcels`, { grossWeightKg: '4.2' }, 201)).parcelId
    // Empty: nothing to print.
    expect(await due()).toEqual([])
    await ok('warehouse', 'PUT', `${url()}/lines/${shipment.lines[0].id}/parcel`, { parcelId: ids.officeBox })
    expect(await due()).toEqual([{ parcelId: ids.officeBox, number: 1 }])

    expect((await print('packer', 409, { parcelIds: [ids.officeBox] })).error.message).toMatch(/^Carton 1 is not closed/)
    await print('packer', 409)
    const { jobs } = await print('warehouse', 201)
    expect(await zplOf(jobs[0].jobId)).toMatch(/\^FDBox\^FS[^]*\^FD1\^FS[^]*\^FDof 1\^FS/)
    // Nobody chose the product's name for this customer: every stranger on the way reads a box.
    expect(await zplOf(jobs[0].jobId)).not.toMatch(/JKT|jacket|giacca/i)
    expect(await parcelRow()).toEqual({ cartonNumber: null, cartonCount: null, marksPrintedAt: expect.any(Date) })
    expect(await due()).toEqual([])
    expect((await ok('packer', 'GET', `${url()}/cartons`)).cartons[0]).toMatchObject({ closed: false, marksPrintedBefore: true })
  })

  it('the office reads what lies in a box, whoever put it there; the bench reads what it scanned', async () => {
    const seen = async (session: Parameters<typeof ok>[0], path: string) => {
      const { cartons, grid, problems } = await ok(session, 'GET', path)
      const packed = (grid as { sizes: { packed: number }[] }[]).flatMap((row) => row.sizes).reduce((sum, size) => sum + size.packed, 0)
      return { garments: cartons[0].garments, inIt: cartons[0].contents.map((content: { size: string; quantity: number }) => `${content.size} x ${content.quantity}`), packed, problems }
    }
    expect(await seen('warehouse', `/shipping/shipments/${ids.officeShipment}/cartons`)).toEqual({ garments: 1, inIt: ['54 x 1'], packed: 1, problems: [] })
    expect(await seen('packer', `${url()}/cartons`)).toEqual({ garments: 0, inIt: [], packed: 0, problems: ['NOT_SCANNED'] })
  })

  it('"Mark packed" gives it "n of N" and its label printed in the draft stays good; so it does unpacked and packed again', async () => {
    expect((await ok('warehouse', 'POST', `${url()}/pack`, {})).shipment.status).toBe('PACKED')
    expect(await parcelRow()).toEqual({ cartonNumber: 1, cartonCount: 1, marksPrintedAt: expect.any(Date) })
    expect(await due()).toEqual([])
    const jobs = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${ids.officeShipment}/label-jobs`)).parcels[0].jobs as Json[]
    expect(await jobs()).toEqual([expect.objectContaining({ kind: 'MARKS', reprintable: true })])
    await ok('warehouse', 'POST', `${url()}/unpack`, {})
    expect(await parcelRow()).toEqual({ cartonNumber: null, cartonCount: null, marksPrintedAt: expect.any(Date) })
    await ok('warehouse', 'POST', `${url()}/pack`, {})
    expect(await due()).toEqual([])
    // Another weight: the label printed before says the old one.
    await ok('warehouse', 'PATCH', `${url()}/parcels/${ids.officeBox}`, { grossWeightKg: '4.4' })
    expect(await due()).toEqual([{ parcelId: ids.officeBox, number: 1 }])
    const again = await print('warehouse', 201)
    const listed = await jobs()
    expect(listed.find((job) => job.jobId === again.jobs[0].jobId)).toMatchObject({ reprintable: true })
    expect(listed.filter((job) => job.reprintable)).toHaveLength(1)
  })

  it('one packed before that has no number: due, found by its code, numbered with its first print', async () => {
    await force(`UPDATE "Parcel" SET "cartonNumber" = NULL, "cartonCount" = NULL, "marksPrintedAt" = NULL WHERE id = $1`, [ids.officeBox])
    expect(await due()).toEqual([{ parcelId: ids.officeBox, number: 1 }])
    const found = await ok('viewer', 'GET', `/shipping/queue/search?q=${encodeURIComponent(`${ids.officeNumber}-1`)}`)
    expect(found.shipments).toEqual([expect.objectContaining({ id: ids.officeShipment, matchedBy: ['CARTON'] })])
    const { jobs } = await print('warehouse', 201)
    expect(await zplOf(jobs[0].jobId)).toMatch(/\^FDBox\^FS[^]*\^FD1\^FS[^]*\^FDof 1\^FS/)
    expect(await parcelRow()).toEqual({ cartonNumber: 1, cartonCount: 1, marksPrintedAt: expect.any(Date) })
  })

  it('one that left without a number: the office prints it, its row stays shut, and it is due until then; the floor does not', async () => {
    await force(`UPDATE "Parcel" SET "cartonNumber" = NULL, "cartonCount" = NULL, "marksPrintedAt" = NULL WHERE id = $1`, [ids.officeBox])
    await force(`UPDATE "Shipment" SET status = 'SHIPPED', "shippedAt" = now() WHERE id = $1`, [ids.officeShipment])
    expect(await due()).toEqual([{ parcelId: ids.officeBox, number: 1 }])
    await print('packer', 409, { parcelIds: [ids.officeBox] })
    const pdf = await call('warehouse', 'POST', `${url()}/cartons/marks/pdf`, { parcelIds: [ids.officeBox] })
    expect(pdf.statusCode, pdf.body).toBe(200)
    expect(await due()).toEqual([])
    const { jobs } = await print('warehouse', 201, { parcelIds: [ids.officeBox] })
    expect(await zplOf(jobs[0].jobId)).toMatch(/\^FDBox\^FS[^]*\^FD1\^FS[^]*\^FDof 1\^FS/)
    expect(await parcelRow()).toEqual({ cartonNumber: null, cartonCount: null, marksPrintedAt: null })
    const listed = (await ok('warehouse', 'GET', `/shipping/shipments/${ids.officeShipment}/label-jobs`)).parcels[0].jobs as Json[]
    expect(listed.find((job) => job.jobId === jobs[0].jobId)).toMatchObject({ reprintable: true })
  })
})

describe('a scan kept on the tablet while offline (floor-sync shipping.carton.scan)', () => {
  it('applies it through the bench; the barcode of a hang tag is refused with its code and words, final', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: shippingA.quality.production.salesOrderId, lines: [{ workOrderSizeId: cell('RED-54'), quantity: 1 }] }, 201)
    let seq = 0
    const event = (body: Json) => ({ clientEventId: `evt-${run}-${++keys}`, seq: ++seq, kind: 'shipping.carton.scan', occurredAt: new Date(Date.now() - 30_000).toISOString(), payload: { shipmentId: shipment.id, ...body } })
    const { batchNumber } = (await admin<{ batchNumber: string }>(`SELECT wo."batchNumber" FROM "WorkOrder" wo JOIN "WorkOrderSize" ws ON ws."workOrderId" = wo.id WHERE ws.id = $1`, [cell('RED-54')]))[0]!
    const answer = await ok('packer', 'POST', '/floor/sync', { events: [event({ code: (await skuOf('SEED-JKT-02', 'RED', '54')).sku }), event({ code: batchNumber, cellId: cell('RED-54') })] })
    expect(answer.events).toEqual([
      expect.objectContaining({ kind: 'shipping.carton.scan', status: 'refused', refusal: expect.objectContaining({ code: 'CARD_NEEDED', message: expect.stringContaining('scan the card of its basket'), final: true }) }),
      expect.objectContaining({ kind: 'shipping.carton.scan', status: 'accepted', result: { type: 'Parcel', id: expect.any(String) } }),
    ])
    const bench = await ok('packer', 'GET', `/shipping/packing/${shipment.id}/cartons`)
    expect(bench.grid[0].sizes).toEqual([expect.objectContaining({ size: '54', ordered: 1, packed: 1 })])
  })
})

describe('a change in the office after a label was printed (box labels, fix wave 2): the label is due again, no scan stays on a box without its garment', () => {
  const url = () => `/shipping/packing/${ids.moved}`
  const print = () => ok('warehouse', 'POST', `${url()}/cartons/marks/print`, { printerId: ids.printer }, 201)
  const due = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${ids.moved}/mark-values`)).due.map((box: Json) => box.number)
  const lineIn = async (size: string, parcelId: string | null) =>
    (await admin<{ id: string; quantity: number }>(`SELECT id, quantity FROM "ShipmentLine" WHERE "shipmentId" = $1 AND size = $2 AND "parcelId" IS NOT DISTINCT FROM $3::uuid`, [ids.moved, size, parcelId]))[0]!
  const place = (lineId: string, body: Json) => ok('warehouse', 'PUT', `${url()}/lines/${lineId}/parcel`, body)
  const boxes = async () => (await ok('packer', 'GET', `${url()}/cartons`)).cartons.map((box: Json) => ({ closed: box.closed, garments: box.garments, current: box.marksCurrent }))
  /** Scans whose box is not the box of their line, or more than the line holds. */
  const strayScans = () => admin(`SELECT c.id FROM "ParcelLine" c JOIN "ShipmentLine" l ON l.id = c."shipmentLineId" WHERE c."shipmentId" = $1 AND (c."parcelId" IS DISTINCT FROM l."parcelId" OR c.quantity > l.quantity)`, [ids.moved])
  const scan = (size: string, body: Json = {}) => skuOf('SEED-JKT-02', 'BLK', size).then(({ sku }) => ok('warehouse', 'POST', `${url()}/scan`, { code: sku, ...body }))
  const close = (parcelId: string) => ok('packer', 'POST', `${url()}/cartons/${parcelId}/close`, { packagingTypeId: ids.testCarton, grossWeightKg: '5', printerId: ids.printer })

  beforeAll(async () => {
    // The first shipment's garments are free again (past the guards).
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [ids.shipment])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: shippingA.quality.production.salesOrderId, lines: [{ workOrderSizeId: cell('BLK-52'), quantity: 2 }, { workOrderSizeId: cell('BLK-54'), quantity: 1 }] }, 201)
    ids.moved = shipment.id
    ids.boxA = (await scan('52')).scan.parcelId
    await scan('52')
    await close(ids.boxA!)
    ids.boxB = (await scan('54')).scan.parcelId
    // Box 1's label says its number only, box 2's says "2 / 2": nothing prints twice.
    await close(ids.boxB!)
  })

  it('starts with two closed boxes, their labels printed', async () => {
    expect(await boxes()).toEqual([{ closed: true, garments: 2, current: true }, { closed: true, garments: 1, current: true }])
    expect(await due()).toEqual([])
  })

  it('weight or size changed: its label is due, the other box keeps its own; the same values again change nothing', async () => {
    const change = (body: Json) => ok('warehouse', 'PATCH', `${url()}/parcels/${ids.boxA}`, body)
    await change({ grossWeightKg: '5.0' })
    expect(await due()).toEqual([])
    await change({ grossWeightKg: '5.5' })
    expect(await due()).toEqual([1])
    await print()
    await change({ lengthCm: '50', widthCm: '40', heightCm: '30' })
    expect(await due()).toEqual([1])
    await print()
    await change({ grossWeightKg: '5.5000', lengthCm: '50.0', widthCm: '40', heightCm: '30' })
    expect(await due()).toEqual([])
    expect(await boxes()).toEqual([{ closed: true, garments: 2, current: true }, { closed: true, garments: 1, current: true }])
  })

  it('one of two garments moved: the old box keeps its one scan and its label is due; the new box is open until the garment is scanned', async () => {
    await place((await lineIn('52', ids.boxA!)).id, { parcelId: ids.boxB, quantity: 1 })
    expect(await strayScans()).toEqual([])
    expect(await boxes()).toEqual([{ closed: true, garments: 1, current: false }, { closed: false, garments: 1, current: false }])
    expect(await due()).toEqual([1])
    await scan('52', { parcelId: ids.boxB })
    await close(ids.boxB!)
    await print()
    expect(await boxes()).toEqual([{ closed: true, garments: 1, current: true }, { closed: true, garments: 2, current: true }])
  })

  it('all of a scanned line moved onto the same garments of another box: it joins them, and the empty box is open again', async () => {
    await place((await lineIn('52', ids.boxA!)).id, { parcelId: ids.boxB })
    expect(await strayScans()).toEqual([])
    expect(await lineIn('52', ids.boxB!)).toMatchObject({ quantity: 2 })
    expect(await boxes()).toEqual([{ closed: false, garments: 0, current: false }, { closed: false, garments: 2, current: false }])
    await scan('52', { parcelId: ids.boxB })
    await close(ids.boxB!)
  })

  it('a whole line moved to an empty box, and out of every box: its scans go; the shipment still packs, both labels due', async () => {
    await place((await lineIn('54', ids.boxB!)).id, { parcelId: ids.boxA })
    expect(await strayScans()).toEqual([])
    expect(await boxes()).toEqual([{ closed: false, garments: 0, current: false }, { closed: true, garments: 2, current: false }])
    // The office packs without scanning, in no more clicks than before.
    await ok('warehouse', 'PATCH', `${url()}/parcels/${ids.boxA}`, { grossWeightKg: '3' })
    expect((await ok('warehouse', 'POST', `${url()}/pack`, {})).shipment.status).toBe('PACKED')
    expect(await due()).toEqual([1, 2])
    await print()
    // Weighed again once PACKED.
    await ok('warehouse', 'PATCH', `${url()}/parcels/${ids.boxB}`, { grossWeightKg: '6' })
    expect(await due()).toEqual([2])
    await ok('warehouse', 'POST', `${url()}/unpack`, {})
    await place((await lineIn('52', ids.boxB!)).id, { parcelId: null })
    expect(await strayScans()).toEqual([])
    expect((await boxes())[1]).toEqual({ closed: false, garments: 0, current: false })
    await place((await lineIn('52', null)).id, { parcelId: ids.boxB })
  })

  it('a quantity changed on a line in a closed box: fewer takes the scans along and the label is due; more opens the box', async () => {
    await scan('52', { parcelId: ids.boxB })
    await scan('52', { parcelId: ids.boxB })
    await close(ids.boxB!)
    // The office's own box kept its label through "Mark packed" and back: nothing on it changed.
    expect(await due()).toEqual([])
    const line = await lineIn('52', ids.boxB!)
    const quantity = (n: number) => ok('warehouse', 'PATCH', `/shipping/shipments/${ids.moved}/lines/${line.id}`, { quantity: n })
    await quantity(2)
    expect((await boxes())[1]).toEqual({ closed: true, garments: 2, current: true })
    await quantity(1)
    expect(await strayScans()).toEqual([])
    expect((await boxes())[1]).toEqual({ closed: true, garments: 1, current: false })
    await quantity(2)
    expect((await boxes())[1]).toEqual({ closed: false, garments: 1, current: false })
  })

  it('a line with its scanned serial moved to another box: the serial stays on the line, but is scanned again in the new box', async () => {
    const serialUrl = `/shipping/packing/${packingA.shipmentId}`
    await ok('warehouse', 'POST', `${serialUrl}/unpack`, {})
    const serialOf = async () => (await admin<{ serial: string; shipmentLineId: string; parcelId: string | null; packedAt: Date | null; packedById: string | null }>(`SELECT g.serial, g."shipmentLineId", g."parcelId", g."packedAt", g."packedById" FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l.id = g."shipmentLineId" WHERE l."shipmentId" = $1`, [packingA.shipmentId]))[0]!
    const before = await serialOf()
    expect(before.parcelId).toBe(packingA.parcelId)
    const { parcelId } = await ok('warehouse', 'POST', `${serialUrl}/parcels`, { grossWeightKg: '2' }, 201)
    await ok('warehouse', 'PUT', `${serialUrl}/lines/${before.shipmentLineId}/parcel`, { parcelId })
    expect(await serialOf()).toEqual({ ...before, parcelId: null, packedAt: null, packedById: null })
    expect(await admin(`SELECT 1 FROM "ParcelLine" WHERE "shipmentId" = $1`, [packingA.shipmentId])).toEqual([])
    const scanned = await ok('packer', 'POST', `${serialUrl}/scan`, { code: before.serial, parcelId })
    expect(scanned.scan).toMatchObject({ kind: 'SERIAL', parcelId })
    expect((await serialOf()).parcelId).toBe(parcelId)
  })
})

describe('the bench (box labels, fix wave 3): not printed yet or again; what left has nothing to print; garments beyond their release', () => {
  const at = (shipmentId: string) => `/shipping/packing/${shipmentId}`
  const bench = (shipmentId: string) => ok('packer', 'GET', `${at(shipmentId)}/cartons`)
  const order = () => shippingA.quality.production.salesOrderId
  async function force(sql: string, values: unknown[]) {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }

  const template = () => `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`
  let rows: Json[] = []
  beforeAll(async () => {
    // The garments of the shipment before are free again.
    await force(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [ids.moved])
    // The customer's label names the address from here on.
    const { templates } = await ok('warehouse', 'GET', '/shipping/packaging/mark-templates')
    rows = [...templates.find((entry: Json) => entry.id === packingA.markTemplateIds.brandP1).rows, { kind: 'FIELD', field: 'SHIP_TO', on: true, name: null, big: true }]
    await ok('warehouse', 'PATCH', template(), { rows })
  })

  it('whatever a label printed in the draft shows and then changes makes it due, in the draft already', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: shippingA.quality.production.salesOrderId, lines: [{ workOrderSizeId: cell('RED-50'), quantity: 1 }, { workOrderSizeId: cell('BLK-54'), quantity: 1 }] }, 201)
    const at = `/shipping/packing/${shipment.id}`
    const line = (size: string) => shipment.lines.find((entry: Json) => entry.size === size).id
    const box = (await ok('warehouse', 'POST', `${at}/parcels`, { grossWeightKg: '4' }, 201)).parcelId
    await ok('warehouse', 'PUT', `${at}/lines/${line('50')}/parcel`, { parcelId: box })
    const dueNow = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${shipment.id}/mark-values`)).due.map((entry: Json) => entry.number)
    const printAll = () => ok('warehouse', 'POST', `${at}/cartons/marks/print`, { printerId: ids.printer }, 201)
    /** Printed and good, then `change`: these boxes are due. */
    const after = async (what: string, change: () => Promise<unknown>, numbers = [1]) => {
      if ((await dueNow()).length > 0) await printAll()
      expect(await dueNow(), `before: ${what}`).toEqual([])
      await change()
      expect(await dueNow(), what).toEqual(numbers)
    }

    // Its first label is not printed yet, and may be on its way in this second: the box tells such a print that it is out of date.
    const version = async () => (await admin<{ version: number }>('SELECT version FROM "Parcel" WHERE id = $1', [box]))[0]!.version
    const first = await version()
    await ok('warehouse', 'PATCH', template(), { showCode: false })
    expect(await version()).toBeGreaterThan(first)
    await ok('warehouse', 'PATCH', template(), { showCode: true })

    await printAll()
    await ok('warehouse', 'PATCH', `${at}/parcels/${box}`, { grossWeightKg: '4' })
    expect(await dueNow(), 'the same weight').toEqual([])
    await after('another weight', () => ok('warehouse', 'PATCH', `${at}/parcels/${box}`, { grossWeightKg: '4.5' }))
    await after('a size', () => ok('warehouse', 'PATCH', `${at}/parcels/${box}`, { lengthCm: '60', widthCm: '40', heightCm: '30' }))
    await after('garments put in', () => ok('warehouse', 'PUT', `${at}/lines/${line('54')}/parcel`, { parcelId: box }))
    let second = ''
    await after('a box added: "of 2"', async () => (second = (await ok('warehouse', 'POST', `${at}/parcels`, { grossWeightKg: '2' }, 201)).parcelId))
    await after('a box removed: "of 1"', () => ok('warehouse', 'DELETE', `${at}/parcels/${second}`))
    await after('a value typed for the label', () => ok('warehouse', 'PUT', `/shipping/shipments/${shipment.id}/mark-values`, { values: [{ rowId: ids.season, value: 'SS28' }] }))
    await after('a line taken off the shipment', () => ok('warehouse', 'DELETE', `/shipping/shipments/${shipment.id}/lines/${line('54')}`))
    const [address] = await admin<{ id: string }>(`SELECT a.id FROM "PartyAddress" a JOIN "Shipment" s ON s."partyId" = a."partyId" WHERE s.id = $1 AND a.status = 'ACTIVE' AND 'SHIP_TO' = ANY (a.kinds) LIMIT 1`, [shipment.id])
    const other = newId()
    await force(`INSERT INTO "PartyAddress" SELECT * FROM jsonb_populate_record(NULL::"PartyAddress", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::text, 'line1', 'Seed Harbour Road 7', 'isDefault', false) FROM "PartyAddress" a WHERE id = $2))`, [other, address!.id])
    await after('another address', () => ok('warehouse', 'PATCH', `/shipping/shipments/${shipment.id}`, { shipToAddressId: other }))
    await after('its label template', () => ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`, { showCode: false }))
    await ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.brandP1}`, { showCode: true })

    // Garments scanned into it at the bench: the bench closes it, and prints it with its new contents.
    await ok('warehouse', 'POST', `/shipping/shipments/${shipment.id}/lines`, { lines: [{ workOrderSizeId: cell('BLK-54'), quantity: 1 }] }, 200)
    await printAll()
    await ok('warehouse', 'POST', `${at}/scan`, { code: (await skuOf('SEED-JKT-02', 'BLK', '54')).sku, parcelId: box })
    const [row] = await admin(`SELECT "marksPrintedAt" FROM "Parcel" WHERE id = $1`, [box])
    expect(row).toEqual({ marksPrintedAt: null })
    // Changed and not printed again: due after "Mark packed" too.
    await force(`DELETE FROM "ParcelLine" WHERE "parcelId" = $1`, [box])
    await ok('warehouse', 'POST', `${at}/pack`, {})
    expect(await dueNow()).toEqual([1])
    await force(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [shipment.id])
  })

  it('a box closed at the bench: another address, another sender or another look of the label makes its printed label due, packed too', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: order(), lines: [{ workOrderSizeId: cell('RED-50'), quantity: 1 }] }, 201)
    const { scan } = await ok('warehouse', 'POST', `${at(shipment.id)}/scan`, { code: (await skuOf('SEED-JKT-02', 'RED', '50')).sku })
    await ok('packer', 'POST', `${at(shipment.id)}/cartons/${scan.parcelId}/close`, { packagingTypeId: ids.testCarton, grossWeightKg: '3', printerId: ids.printer })
    const dueNow = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${shipment.id}/mark-values`)).due.map((entry: Json) => entry.number)
    const print = async (): Promise<string> => {
      const { jobs } = await ok('packer', 'POST', `${at(shipment.id)}/cartons/marks/print`, { printerId: ids.printer }, 201)
      return (await admin<{ zpl: string }>('SELECT zpl FROM "PrintJob" WHERE id = $1', [jobs[0].jobId]))[0]!.zpl
    }
    /** The printed label is good; after the change the office and the bench both say that it is not. */
    const makesDue = async (what: string, change: () => Promise<unknown>) => {
      expect(await dueNow(), `before: ${what}`).toEqual([])
      await change()
      expect(await dueNow(), what).toEqual([1])
      expect((await bench(shipment.id)).cartons[0], what).toMatchObject({ closed: true, marksCurrent: false, marksPrintedBefore: true })
      return print()
    }
    const keepsGood = async (what: string, change: () => Promise<unknown>) => {
      await change()
      expect(await dueNow(), what).toEqual([])
    }
    const [first] = await admin<{ id: string }>(`SELECT a.id FROM "PartyAddress" a JOIN "Shipment" s ON s."partyId" = a."partyId" WHERE s.id = $1 AND a.status = 'ACTIVE' AND 'SHIP_TO' = ANY (a.kinds) LIMIT 1`, [shipment.id])
    const second = newId()
    await force(`INSERT INTO "PartyAddress" SELECT * FROM jsonb_populate_record(NULL::"PartyAddress", (SELECT to_jsonb(a) || jsonb_build_object('id', $1::text, 'line1', 'Seed Harbour Road 77', 'isDefault', false) FROM "PartyAddress" a WHERE id = $2))`, [second, first!.id])
    const sendTo = (id: string) => () => ok('warehouse', 'PATCH', `/shipping/shipments/${shipment.id}`, { shipToAddressId: id })
    await sendTo(first!.id)()
    if ((await dueNow()).length > 0) await print()
    expect(await makesDue('another address', sendTo(second))).toContain('Seed Harbour Road 77')
    await keepsGood('the same address again', sendTo(second))
    await ok('packer', 'POST', `${at(shipment.id)}/pack`, {})
    expect(await makesDue('another address of a packed box', sendTo(first!.id))).not.toContain('Seed Harbour Road 77')

    const asKept = (await ok('warehouse', 'GET', '/shipping/packaging/mark-templates')).templates.find((entry: Json) => entry.id === packingA.markTemplateIds.brandP1).rows
    const { settings } = await ok('settingsKeeper', 'GET', `/shipping/settings/${A.siteA1}`)
    const sender = async (line1: string) => {
      const { settings: now } = await ok('settingsKeeper', 'GET', `/shipping/settings/${A.siteA1}`)
      const kept = Object.fromEntries(['returnAddress', 'integrationAccountId', 'defaultCarrierCode', 'defaultServiceCode', 'defaultTransportBy', 'defaultGoodsAppearance', 'labelPrinterId', 'documentPrinterId', 'cutOffTime'].map((key) => [key, now[key]]))
      return ok('settingsKeeper', 'PUT', `/shipping/settings/${A.siteA1}`, { ...kept, version: now.version, senderAddress: { ...now.senderAddress, line1 } })
    }
    try {
      await keepsGood('another sender, whom this label does not name', () => sender('Via Seme 5'))
      await keepsGood('the label saved without a change', () => ok('warehouse', 'PATCH', template(), { rows: asKept }))
      await keepsGood('another look of the label of the other customers', () => ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.defaultA}`, { showCode: false }))
      expect(await makesDue('the sender put on its label', () => ok('warehouse', 'PATCH', template(), { rows: [...asKept, { kind: 'FIELD', field: 'SENDER', on: true, name: null, big: false }] }))).toContain('Via Seme 5')
      expect(await makesDue('another sender', () => sender('Via Seme 6'))).toContain('Via Seme 6')
      await makesDue('its label switched off', () => ok('warehouse', 'PATCH', template(), { active: false }))
      await keepsGood('another look of a label nobody prints with', () => ok('warehouse', 'PATCH', template(), { showCode: false }))
      await makesDue('its label switched on', () => ok('warehouse', 'PATCH', template(), { active: true, showCode: true }))
    } finally {
      await ok('warehouse', 'PATCH', template(), { rows: asKept })
      await ok('warehouse', 'PATCH', `/shipping/packaging/mark-templates/${packingA.markTemplateIds.defaultA}`, { showCode: true })
      await sender(settings.senderAddress.line1)
      await force(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [shipment.id])
    }
  })

  it('a box closed without a printer was never printed; a printed one whose weight changed was printed before', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: order(), lines: [{ workOrderSizeId: cell('RED-50'), quantity: 1 }] }, 201)
    Object.assign(ids, { first: shipment.id, firstNumber: shipment.number })
    const { scan } = await ok('warehouse', 'POST', `${at(ids.first!)}/scan`, { code: (await skuOf('SEED-JKT-02', 'RED', '50')).sku })
    ids.firstBox = scan.parcelId
    const closed = await ok('packer', 'POST', `${at(ids.first!)}/cartons/${ids.firstBox}/close`, { packagingTypeId: ids.testCarton, grossWeightKg: '3', print: false })
    expect(closed.bench.cartons[0]).toMatchObject({ closed: true, marksCurrent: false, marksPrintedBefore: false })
    const scanned = async () => (await ok('packer', 'GET', `/shipping/cartons/scan?code=${ids.firstNumber}-1`)).carton
    expect(await scanned()).toMatchObject({ marksCurrent: false, marksPrintedBefore: false })
    await ok('packer', 'POST', `${at(ids.first!)}/cartons/marks/print`, { printerId: ids.printer }, 201)
    expect((await bench(ids.first!)).cartons[0]).toMatchObject({ marksCurrent: true, marksPrintedBefore: true })
    await ok('warehouse', 'PATCH', `${at(ids.first!)}/parcels/${ids.firstBox}`, { grossWeightKg: '3.5' })
    expect((await bench(ids.first!)).cartons[0]).toMatchObject({ marksCurrent: false, marksPrintedAt: null, marksPrintedBefore: true })
    expect(await scanned()).toMatchObject({ marksCurrent: false, marksPrintedBefore: true })
  })

  it('a label made as a PDF only (no label printer) counts as printed before, at the bench and by its code, once it is out of date', async () => {
    const { shipment } = await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: order(), lines: [{ workOrderSizeId: cell('BLK-54'), quantity: 1 }] }, 201)
    const { sku } = await skuOf('SEED-JKT-02', 'BLK', '54')
    const { scan } = await ok('warehouse', 'POST', `${at(shipment.id)}/scan`, { code: sku })
    const close = (grossWeightKg: string) => ok('packer', 'POST', `${at(shipment.id)}/cartons/${scan.parcelId}/close`, { packagingTypeId: ids.testCarton, grossWeightKg, print: false })
    expect((await close('3')).bench.cartons[0]).toMatchObject({ marksCurrent: false, marksPrintedBefore: false })
    expect((await call('packer', 'POST', `${at(shipment.id)}/cartons/marks/pdf`, {})).statusCode).toBe(200)
    expect((await bench(shipment.id)).cartons[0]).toMatchObject({ marksCurrent: true, marksPrintedBefore: true })
    // In every answer of the bench, and in the office's.
    expect((await close('3.5')).bench.cartons[0]).toMatchObject({ marksPrintedAt: null, marksPrintedBefore: true })
    expect((await bench(shipment.id)).cartons[0]).toMatchObject({ marksCurrent: false, marksPrintedBefore: true })
    expect((await ok('warehouse', 'GET', `/shipping/shipments/${shipment.id}/cartons`)).cartons[0]).toMatchObject({ marksPrintedBefore: true })
    expect((await ok('packer', 'GET', `/shipping/cartons/scan?code=${shipment.number}-1`)).carton).toMatchObject({ marksCurrent: false, marksPrintedBefore: true })
    expect((await ok('packer', 'POST', `${at(shipment.id)}/cartons/${scan.parcelId}/take-out`, { code: sku })).bench.cartons[0]).toMatchObject({ marksPrintedBefore: true })
    expect((await ok('warehouse', 'POST', `${at(shipment.id)}/scan`, { code: sku })).bench.cartons[0]).toMatchObject({ marksPrintedBefore: true })
    await force(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [shipment.id])
  })

  it('a numbered box that left with an outdated label: the office is told of nothing to print, as nothing there prints', async () => {
    const card = async () => (await ok('warehouse', 'GET', `/shipping/shipments/${ids.first}/cartons`)).problems
    expect(await card()).toEqual(['MARKS_NOT_PRINTED'])
    await force(`UPDATE "Shipment" SET status = 'SHIPPED', "packedAt" = now(), "shippedAt" = now() WHERE id = $1`, [ids.first])
    expect((await ok('warehouse', 'GET', `/shipping/shipments/${ids.first}/mark-values`)).due).toEqual([])
    expect(await card()).toEqual([])
  })

  it("the floor packs garments beyond their release with the shipment's own reason: scanned, taken out, placed, queued; without one it is told why", async () => {
    const blk = cell('BLK-52')
    const reason = 'Made-up: the customer waits, quality looks tomorrow.'
    const [{ left }] = (await admin<{ left: number }>(
      `SELECT ((SELECT coalesce(sum(quantity), 0) FROM "QualityRelease" WHERE "workOrderSizeId" = $1)
             - (SELECT coalesce(sum(quantity), 0) FROM "QualityReleaseReversal" WHERE "workOrderSizeId" = $1)
             - (SELECT coalesce(sum(l.quantity), 0) FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" WHERE l."workOrderSizeId" = $1 AND s.status <> 'CANCELLED'))::int AS left`,
      [blk],
    )) as [{ left: number }]
    expect(left).toBeGreaterThanOrEqual(2)
    const plain = (await ok('warehouse', 'POST', '/shipping/shipments', { salesOrderId: order(), lines: [{ workOrderSizeId: blk, quantity: 1 }] }, 201)).shipment
    const passed = (await ok('unreleased', 'POST', '/shipping/shipments', { salesOrderId: order(), lines: [{ workOrderSizeId: blk, quantity: left + 3 }], override: { reason, codes: ['SHIP_UNRELEASED', 'SHIP_OVER_ORDERED'] } }, 201)).shipment
    // Set-up only: a line beyond its release on a shipment that carries no reason.
    await admin(`WITH pass AS (SELECT "factory_override_allow"(ARRAY['SHIP_UNRELEASED'], 'made-up set-up') AS ok) UPDATE "ShipmentLine" SET quantity = 2, version = version + 1 FROM pass WHERE id = $1`, [plain.lines[0].id])

    // "Released by quality" stands on the bench only while it is true.
    expect(await bench(passed.id)).toMatchObject({ allReleased: false })
    expect(await bench(ids.first!)).toMatchObject({ allReleased: true })

    // On the floor a piece without a card goes in by its batch and its line of the list (the barcode of its hang tag names no garment).
    const { batchNumber } = (await admin<{ batchNumber: string }>(`SELECT wo."batchNumber" FROM "WorkOrder" wo JOIN "WorkOrderSize" ws ON ws."workOrderId" = wo.id WHERE ws.id = $1`, [blk]))[0]!
    const piece = { code: batchNumber, cellId: blk }
    const { scan } = await ok('packer', 'POST', `${at(passed.id)}/scan`, piece)
    expect(scan).toMatchObject({ cartonSeq: 1, newCarton: true })
    const audit = async (action: string) => (await admin<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE action = $2 AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [passed.id, action]))[0]!
    expect((await audit('shipping.scanIntoCarton')).after.overridden).toEqual({ codes: ['SHIP_UNRELEASED'], reason })
    await ok('packer', 'POST', `${at(passed.id)}/scan`, piece)
    await ok('packer', 'POST', `${at(passed.id)}/cartons/${scan.parcelId}/take-out`, piece)
    const loose = (await admin<{ id: string }>(`SELECT id FROM "ShipmentLine" WHERE "shipmentId" = $1 AND "parcelId" IS NULL`, [passed.id]))[0]!
    await ok('packer', 'PUT', `${at(passed.id)}/lines/${loose.id}/parcel`, { parcelId: scan.parcelId, quantity: 1 })
    const sync = await ok('packer', 'POST', '/floor/sync', {
      events: [{ clientEventId: `evt-${run}-${++keys}`, seq: 1000 + keys, kind: 'shipping.carton.scan', occurredAt: new Date(Date.now() - 30_000).toISOString(), payload: { shipmentId: passed.id, ...piece } }],
    })
    expect(sync.events).toEqual([expect.objectContaining({ status: 'accepted' })])

    // The rule stands: another shipment's reason passes nothing here.
    const words = /^Only released garments ship: .* No reason on this shipment passed them: ask quality to release them first\.$/
    const told = await refused('packer', 'POST', `${at(plain.id)}/scan`, piece, 409)
    expect(told.message).toMatch(words)
    // By its code: the tablet says it in the worker's language.
    expect(told.issues).toMatchObject([{ path: 'refusal/BEYOND_RELEASE', message: told.message }])
    expect((await refused('warehouse', 'POST', `${at(plain.id)}/scan`, piece, 409)).message).toMatch(words)
  })
})
