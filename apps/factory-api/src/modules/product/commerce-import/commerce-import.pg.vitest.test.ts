import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Grant, type Permission, type ScopeSet } from '@nexus/factory-domain/core/permissions'
import { SHEET_TYPES } from '@nexus/factory-domain/imports/job'
import { usualMeasuresOf } from '@nexus/factory-domain/product/sizes/usual'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor, type CommandCaller } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { useImporters } from '../../../platform/imports/registry'
import { applyPlan, planImport } from '../../../platform/imports/worker'
import { systemContext } from '../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { commerceStylesImportAdapter } from './importer'

/**
 * Start a style from a Nexus Commerce product (B-W2b-209; PRD-265) on the local stack, through the app's real routes: a
 * throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the product guards are
 * real), the product seed (a tenant-wide jacket on the scale SEED-EU-JKT 48-56, its SKUs SEED-JKT-01-<colour>-<size>),
 * sessions from the test authenticator, the gateway on the local Redis under this file's own prefix and the local file
 * store in a temporary folder. The export file is a made-up Commerce export: every code, name and barcode is invented
 * (barcodes with the in-store GS1 prefix 200). Run with `node scripts/factory/run-pg-tests.mjs modules/product/commerce-import`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string

const NS = 'commerce-import-seed'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')

const IMPORTS: Permission[] = ['imports.view', 'imports.run', 'imports.apply', 'files.upload', 'files.read']
const STYLES: Permission[] = ['product.styles.view', 'product.styles.manage']

interface Person {
  readonly permissions: readonly Permission[]
  readonly companies: ScopeSet
  readonly parties?: readonly string[]
}
const PEOPLE: Record<string, Person> = {
  product: { permissions: [...STYLES, ...IMPORTS, 'audit.read'], companies: 'all' },
  companyOne: { permissions: [...STYLES, ...IMPORTS], companies: [companyA] },
  oneCustomer: { permissions: [...STYLES, ...IMPORTS], companies: 'all', parties: [newId()] },
  otherCompany: { permissions: [...STYLES, ...IMPORTS], companies: [seedId('company:B')] },
  applier: { permissions: ['imports.view', 'imports.apply'], companies: 'all' },
  viewer: { permissions: ['product.styles.view'], companies: 'all' },
  planner: { permissions: ['workorders.view'], companies: 'all' },
}
const IDS: Record<string, string> = Object.fromEntries(Object.keys(PEOPLE).map((key) => [key, newId()]))
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, person]) => {
    const grant: Grant = { permissions: [...person.permissions], companies: person.companies, sites: 'all', parties: person.parties ?? 'all' }
    return [key, { audience: 'office', tenantId: tenant, actorId: IDS[key]!, grants: [grant] }]
  }),
)

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
const system = (): CommandCaller => callerFor(database, systemContext(tenant, newId()))

beforeAll(async () => {
  db = await migratedDatabase('commerce_import')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-commerce-import-test-'))
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  // A list is taken by itself only when its name says nothing that the product does not say.
  await admin(`UPDATE "SizeScale" SET name = 'EU jacket 48-56' WHERE code = 'SEED-EU-JKT'`)
  await admin(`UPDATE "Size" SET "bodyMeasures" = NULL WHERE "scaleId" IN (SELECT id FROM "SizeScale" WHERE code = 'SEED-EU-JKT')`)
  await admin(
    `INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)
     ON CONFLICT DO NOTHING`,
    [newId(), tenant],
  )
  for (const [key, person] of Object.entries(PEOPLE)) {
    const roleId = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [IDS[key], tenant, `${key}@example.com`, key])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains) VALUES ($1, $2, $3, $4, $5, '{}')`, [roleId, tenant, `custom.${key.toLowerCase()}`, key, person.permissions])
    await admin(
      `INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, $5, $6, $7, now() - interval '1 day')`,
      [newId(), tenant, IDS[key], roleId, person.companies === 'all', person.companies === 'all' ? [] : person.companies, person.parties ?? []],
    )
  }
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  useImporters([commerceStylesImportAdapter])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 120_000)

afterAll(async () => {
  useImporters(undefined)
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

/** A ZIP of these files, as they are (nothing packed). */
function zipOf(files: readonly (readonly [string, Buffer])[]): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let at = 0
  for (const [name, body] of files) {
    const title = Buffer.from(name)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt32LE(crc32(body), 14)
    head.writeUInt32LE(body.length, 18)
    head.writeUInt32LE(body.length, 22)
    head.writeUInt16LE(title.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt32LE(crc32(body), 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(body.length, 24)
    entry.writeUInt16LE(title.length, 28)
    entry.writeUInt32LE(at, 42)
    parts.push(head, title, body)
    directory.push(entry, title)
    at += 30 + title.length + body.length
  }
  const list = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, list, end])
}

const sha256 = (body: Buffer): string => createHash('sha256').update(body).digest('hex')
const csv = (lines: string[]): Buffer => Buffer.from(lines.join('\r\n'), 'utf8')
const start = (session: string, body: Buffer, fields: Json = {}) =>
  call(session, 'POST', '/imports', { importerKey: 'product.commerceStyles', file: { originalName: 'commerce-export.csv', contentType: SHEET_TYPES.csv, sizeBytes: body.length, sha256: sha256(body) }, ...fields })
async function upload(session: string, body: Buffer, fields: Json = {}): Promise<Json> {
  const started = await start(session, body, fields)
  expect(started.statusCode, started.body).toBe(201)
  const { job, upload: presigned } = started.json() as { job: Json; upload: { url: string; headers: Record<string, string> } }
  const sent = await app.inject({ method: 'PUT', url: presigned.url, headers: presigned.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  expect((await call(session, 'POST', `/files/${job.fileId}/complete`)).statusCode).toBe(200)
  await planImport(system(), job.id, { lastAttempt: true })
  return (await call(session, 'GET', `/imports/${job.id}`)).json().job
}
const rowsOf = async (session: string, jobId: string): Promise<Json[]> => (await call(session, 'GET', `/imports/${jobId}/rows`)).json().rows
async function apply(session: string, job: Json): Promise<Json> {
  const response = await call(session, 'POST', `/imports/${job.id}/apply`, { version: job.version })
  expect(response.statusCode, response.body).toBe(200)
  await applyPlan(system(), job.id, { lastAttempt: true })
  return (await call(session, 'GET', `/imports/${job.id}`)).json().job
}
const styleByCode = async (code: string): Promise<Json> => {
  const [row] = await admin<{ id: string }>('SELECT id FROM "Style" WHERE code = $1', [code])
  return (await call('product', 'GET', `/product/styles/${row!.id}`)).json().style
}

// A made-up Commerce export as Commerce writes it (English headers, the family's own row first).
const HEADER = 'SKU;Parent SKU;Name;Color;Size;EAN;Category;Season'
const EXPORT = [
  HEADER,
  'DEMO-TOUR;;Giacca Touring Demo;;;;Giacche moto;FW27',
  'DEMO-TOUR-NER-50;DEMO-TOUR;Giacca Touring Demo - Nero - 50;Nero;50;2009001000017;;',
  'DEMO-TOUR-NER-52;DEMO-TOUR;Giacca Touring Demo - Nero - 52;Nero;52;2009001000024;;',
  'DEMO-TOUR-GRA-50;DEMO-TOUR;Giacca Touring Demo - Grigio antracite - 50;Grigio antracite;50;2009001000031;;',
  'DEMO-TOUR-GRA-52;DEMO-TOUR;Giacca Touring Demo - Grigio antracite - 52;Grigio antracite;52;;;',
]

describe('the sources (Owner answer 11-09: an export file only)', () => {
  it('says the file is on and the live read of Commerce is OFF, waiting for the Owner', async () => {
    const response = await call('viewer', 'GET', '/product/commerce-import')
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().commerceImport).toEqual({
      importerKey: 'product.commerceStyles',
      maxRows: 10_000,
      formats: ['csv', 'xlsx', 'zip'],
      sources: [
        { source: 'EXPORT_FILE', state: 'ON', reasonCode: null },
        { source: 'LIVE_READ', state: 'OFF', reasonCode: 'OWNER_WORD' },
      ],
    })
    expect((await call('planner', 'GET', '/product/commerce-import')).statusCode).toBe(403)
  })
})

describe('a Commerce family becomes a draft style (PRD-265)', () => {
  let styleId = ''

  it('plans the family in a dry run that writes nothing, then applies exactly the plan', async () => {
    const job = await upload('product', csv(EXPORT), { companyId: companyA })
    expect(job).toMatchObject({ status: 'PLANNED', rowCount: 5, createCount: 5, unchangedCount: 0, errorCount: 0 })
    expect(await admin('SELECT id FROM "Style" WHERE code = $1', ['DEMO-TOUR'])).toEqual([])
    const rows = await rowsOf('product', job.id)
    expect(rows[2]).toMatchObject({ action: 'CREATE', after: { sku: 'DEMO-TOUR-NER-52', style: 'DEMO-TOUR', colourCode: 'NERO', size: '52', gtin: '2009001000024' } })

    const applied = await apply('product', job)
    expect(applied).toMatchObject({ status: 'APPLIED', appliedCount: 5, skippedCount: 0 })
    const style = await styleByCode('DEMO-TOUR')
    styleId = style.id
    expect(style).toMatchObject({ code: 'DEMO-TOUR', name: 'Giacca Touring Demo', productType: 'JACKET', season: 'FW27', status: 'DRAFT', companyId: companyA, sizes: ['50', '52'], baseSize: null })
    // The file says nothing about its protection, so nobody said it yet: kept closed, never "not protective".
    expect(style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false, ppeStandard: null })
    // Colourways made together are listed by code (the style page's order).
    expect(style.colourways.map((colourway: Json) => [colourway.code, colourway.name])).toEqual([['GRIGIO_ANTRA', 'Grigio antracite'], ['NERO', 'Nero']])
    const skus = await admin<{ sku: string; gtin: string | null; size: string }>('SELECT sku, gtin, size FROM "Variant" WHERE "styleId" = $1 ORDER BY sku', [styleId])
    expect(skus).toEqual([
      { sku: 'DEMO-TOUR-GRA-50', gtin: '2009001000031', size: '50' },
      { sku: 'DEMO-TOUR-GRA-52', gtin: null, size: '52' },
      { sku: 'DEMO-TOUR-NER-50', gtin: '2009001000017', size: '50' },
      { sku: 'DEMO-TOUR-NER-52', gtin: '2009001000024', size: '52' },
    ])
    const [facts] = await admin<{ lifecycle: string }>('SELECT lifecycle::text FROM "Style" WHERE id = $1', [styleId])
    expect(facts!.lifecycle).toBe('CONCEPT')
    const revisions = (await call('product', 'GET', `/product/styles/${styleId}/revisions`)).json().revisions
    expect(revisions).toMatchObject([{ revision: 1, status: 'DRAFT', changeNote: 'Started from the Nexus Commerce export (family DEMO-TOUR).' }])
    const events = (await admin<{ type: string }>('SELECT type FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [styleId])).map((event) => event.type)
    expect(events).toEqual(['style.created', 'style.skus_changed', 'style.revision_created'])
    const history: Json[] = (await (await call('product', 'GET', `/audit/Style/${styleId}`)).json()).entries
    expect(history.find((entry) => entry.after?.startedFrom)).toMatchObject({ action: 'product.styles.commerceImport', after: { startedFrom: { source: 'NEXUS_COMMERCE_EXPORT', family: 'DEMO-TOUR', importJobId: job.id } } })

    // The result step: the styles the job started, as the caller may see them.
    const started = (await call('product', 'GET', `/product/commerce-import/jobs/${job.id}`)).json()
    expect(started).toEqual({ jobId: job.id, status: 'APPLIED', styles: [{ id: styleId, code: 'DEMO-TOUR', name: 'Giacca Touring Demo', status: 'DRAFT', lifecycle: 'CONCEPT', started: true, skus: 4 }], hidden: 0 })
    expect((await call('viewer', 'GET', `/product/commerce-import/jobs/${job.id}`)).statusCode).toBe(404)
  })

  it('takes the shop’s own export: a ZIP of two workbooks that cut a family in two, words and keys above, "2XL" for our size', async () => {
    const keys = ['sku', 'version', 'family', 'action:family', 'parentSku', 'action:parentSku', 'name', 'action:name', 'productType', 'action:productType', 'brand', 'color', 'action:color', 'ean', 'gtin', 'size', 'upc']
    const words = ['SKU', 'version', 'Family code', 'Action · Family code', 'Parent SKU', 'Action · Parent SKU', 'Name', 'Action · Name', 'Product type', 'Action · Product type', 'Brand', 'Colore', 'Action · Colore', 'EAN', 'GTIN', 'Taglia', 'UPC']
    const row = (sku: string, parent: string | null, name: string, colour: string | null, size: string | null, ean: string | null) => [sku, 2, parent ? null : 'MOTO_APPAREL', 'SET', parent, 'SET', name, 'SET', parent ? null : 'OUTERWEAR', 'SET', 'Seed Shop', colour, 'SET', ean, null, size, null]
    const book = async (...rows: unknown[][]) => {
      const workbook = new ExcelJS.Workbook()
      workbook.addWorksheet('Instructions').addRow(['Start here', 'Catalog workbook'])
      const products = workbook.addWorksheet('Products')
      for (const cells of [words, keys, ...rows]) products.addRow(cells)
      return Buffer.from(await workbook.xlsx.writeBuffer())
    }
    const parts = [
      await book(row('SEED ZIP/1', null, 'Giacca Seed Zip', null, null, null), row('SEED-ZIP-1-48', 'SEED ZIP/1', 'Giacca Seed Zip Nero 48', 'Nero', '48', '2009001000055')),
      await book(row('SEED-ZIP-1-50', 'SEED ZIP/1', 'Giacca Seed Zip Nero 50', 'Nero', 'Taglia 50', '2009001000062'), row('SEED-ZIP-2', null, 'Seed ohne', null, null, null), row('SEED-ZIP-2-A', 'SEED-ZIP-2', 'Seed A', 'Nero', '7XL', null)),
    ]
    const body = zipOf([['manifest.json', Buffer.from('{}')], ['nexus-catalog-editing-001.xlsx', parts[0]!], ['nexus-catalog-editing-002.xlsx', parts[1]!]])
    const job = await upload('product', body, { companyId: companyA, file: { originalName: 'nexus-catalog-editing.zip', contentType: 'application/zip', sizeBytes: body.length, sha256: sha256(body) } })
    expect(job, JSON.stringify(job)).toMatchObject({ status: 'PLANNED', rowCount: 5, errorCount: 0 })
    // A size that no list holds is no reason to refuse: its list comes with it, and is said before anything is written.
    expect(job.layout.notes).toContainEqual({ code: 'SIZE_LISTS', count: 1, names: ['7XL'] })
    const applied = await apply('product', job)
    expect(applied).toMatchObject({ status: 'APPLIED', skippedCount: 0 })
    const [made] = await admin<{ code: string; brandPartyId: string | null }>(`SELECT code, "brandPartyId" FROM "Style" WHERE name = 'Giacca Seed Zip'`)
    // The shop's own label is no customer we make for.
    expect(made!.brandPartyId).toBeNull()
    expect(await styleByCode(made!.code)).toMatchObject({ productType: 'JACKET', sizes: ['48', '50'], protectionSaid: false })
    const again = await upload('product', body, { companyId: companyA, file: { originalName: 'nexus-catalog-editing.zip', contentType: 'application/zip', sizeBytes: body.length, sha256: sha256(body) } })
    expect(again).toMatchObject({ createCount: 0, unchangedCount: 5 })
  })

  it('keeps what the shop calls a product where only that says that it protects, and the list says it beside the name', async () => {
    const sheet = csv(['sku,version,parentSku,name,productType,color,size,ean', 'SEED-RP-42,1,,Race Pro Seed,boots,Nero,ONE,', 'SEED-PS,1,,Protettore spalla Seed,accessories,Nero,,', 'SEED-MG,1,,Tazza Seed,mugs,Nero,,'])
    const job = await upload('product', sheet, { companyId: companyA })
    expect(job, JSON.stringify(job)).toMatchObject({ status: 'PLANNED', errorCount: 0 })
    await apply('product', job)
    const [boots] = await admin<{ description: string; type: string }>(`SELECT description, "productType"::text AS type FROM "Style" WHERE name = 'Race Pro Seed'`)
    expect(boots).toEqual({ description: 'boots', type: 'OTHER' })
    const listed = (await call('product', 'GET', '/product/styles?q=Seed&limit=100')).json().styles as { name: string; alsoCalled?: string }[]
    const called = (name: string) => listed.find((row) => row.name === name)
    expect([called('Race Pro Seed')?.alsoCalled, called('Protettore spalla Seed')?.alsoCalled, called('Tazza Seed')?.alsoCalled]).toEqual(['boots', undefined, undefined])
    expect((await admin(`SELECT 1 FROM "Style" WHERE name IN ('Protettore spalla Seed', 'Tazza Seed') AND description IS NULL`)).length).toBe(2)
  })

  it('makes the lists of sizes that the file needs, once, in their order, each size by a safe code with the shop’s words beside it', async () => {
    const line = (parent: string, name: string, type: string, sizes: string[]) => [`${parent},1,,${name},${type},,,`, ...sizes.map((size, index) => `${parent}-${index + 1},1,${parent},${name},,Nero,${size},`)]
    const sheet = csv(['sku,version,parentSku,name,productType,color,size,ean', ...line('SL-BOOT', 'Stivali Lista', 'boots', ['38', '36', '37', '39']), ...line('SL-TOUR', 'Stivali Lista Tour', 'boots', ['37', '38']), ...line('SL-SOCK', 'Calze Lista', 'socks', ['43-46', '39-42']), ...line('SL-KID', 'Giacca Lista Bimbo', 'kids', ['6-8 anni', '8-10 anni'])])
    const before = (await admin('SELECT id FROM "SizeScale"')).length
    const job = await upload('product', sheet, { companyId: companyA })
    expect(job, JSON.stringify(job)).toMatchObject({ status: 'PLANNED', errorCount: 0 })
    expect(job.layout.notes).toContainEqual({ code: 'SIZE_LISTS', count: 3, names: ['Boots 36 to 39', 'Socks 39-42 to 43-46', '6-8 to 8-10 anni'] })
    // The check writes nothing.
    expect((await admin('SELECT id FROM "SizeScale"')).length).toBe(before)
    expect(await apply('product', job)).toMatchObject({ status: 'APPLIED', skippedCount: 0 })
    const made = await admin<{ name: string; code: string; sizes: string[]; labels: (string | null)[]; owner: string; measured: boolean }>(
      `SELECT s.name, s.code, array_agg(z.code ORDER BY z.seq) AS sizes, array_agg(z.label ORDER BY z.seq) AS labels, s."companyId" AS owner, bool_or(z."bodyMeasures" IS NOT NULL) AS measured FROM "SizeScale" s JOIN "Size" z ON z."scaleId" = s.id WHERE s.name IN ('Boots 36 to 39', 'Socks 39-42 to 43-46', '6-8 to 8-10 anni') GROUP BY s.id ORDER BY s.name`,
    )
    expect(made).toEqual([
      { name: '6-8 to 8-10 anni', code: '6-8-8-10-ANNI', sizes: ['6_8Y', '8_10Y'], labels: [null, null] /* years are said in the reader's language */, owner: companyA, measured: false },
      { name: 'Boots 36 to 39', code: 'BOOTS-36-39', sizes: ['36', '37', '38', '39'], labels: [null, null, null, null], owner: companyA, measured: false },
      { name: 'Socks 39-42 to 43-46', code: 'SOCKS-39-42-43-46', sizes: ['39_42', '43_46'], labels: ['39-42', '43-46'], owner: companyA, measured: false },
    ])
    // Two products share the boots; their ranges stand in the order of the list, and the SKUs keep the shop's codes.
    expect(await admin(`SELECT name, sizes FROM "Style" WHERE name LIKE 'Stivali Lista%' ORDER BY name`)).toEqual([{ name: 'Stivali Lista', sizes: ['36', '37', '38', '39'] }, { name: 'Stivali Lista Tour', sizes: ['37', '38'] }])
    expect(await admin(`SELECT sku, size FROM "Variant" WHERE sku LIKE 'SL-SOCK-%' ORDER BY sku`)).toEqual([{ sku: 'SL-SOCK-1', size: '43_46' }, { sku: 'SL-SOCK-2', size: '39_42' }])
    // The same file again: nothing new, no second list.
    const again = await upload('product', sheet, { companyId: companyA })
    expect(again).toMatchObject({ createCount: 0, errorCount: 0 })
    expect((again.layout.notes as { code: string }[]).some((note) => note.code === 'SIZE_LISTS')).toBe(false)
    expect((await admin('SELECT id FROM "SizeScale"')).length).toBe(before + 3)
  })

  it('the write takes the lists the check named, in a file of many parts: boots first, then women, men and who is not said', async () => {
    const family = (parent: string, name: string, type: string, sizes: string[], colours: string[]) => [
      `${parent},1,,${name},${type},,,`,
      ...colours.flatMap((colour, at) => sizes.map((size) => `${parent}-${at}-${size.replace(/[^0-9A-Z]/g, '')},1,${parent},${name},,${colour},${size},`)),
    ]
    const range = (first: number, last: number, step: number) => Array.from({ length: (last - first) / step + 1 }, (_, index) => String(first + index * step))
    const COLOURS = ['Nero', 'Rosso', 'Blu', 'Verde', 'Giallo', 'Grigio', 'Viola', 'Bianco', 'Rosa', 'Beige', 'Marrone', 'Oro']
    const sheet = csv([
      'sku,version,parentSku,name,productType,color,size,ean',
      ...family('MP-BOOT', 'Stivali Parti', 'boots', range(36, 47, 1), COLOURS),
      ...family('MP-MAN', 'Giacca Uomo Parti', 'jacket', range(44, 60, 2), COLOURS),
      ...family('MP-LADY', 'Giacca Donna Parti', 'jacket', range(38, 46, 2), COLOURS),
      ...family('MP-LADY2', 'Giacca Donna Parti Due', 'jacket', ['44', '46'], COLOURS),
      ...family('MP-ALL', 'Giacca Parti', 'jacket', range(38, 46, 2), COLOURS),
      ...family('MP-US', 'Giacca Uomo Parti US', 'jacket', ['US 44', 'US 46'], COLOURS),
    ])
    // The usual list for men, as "Fill in the usual things" makes it.
    const usual = newId()
    await admin(`INSERT INTO "SizeScale" (id, "tenantId", "companyId", code, name, "usualMeasures", "updatedAt") SELECT $1, "tenantId", id, 'MP-44-60', '44 to 60', true, now() FROM "Company" WHERE id = $2`, [usual, companyA])
    for (const [seq, size] of range(44, 60, 2).entries())
      await admin(`INSERT INTO "Size" (id, "tenantId", "scaleId", code, seq, "bodyMeasures", "updatedAt") SELECT $1, "tenantId", id, $3, $4, $5::jsonb, now() FROM "SizeScale" WHERE id = $2`, [newId(), usual, size, seq + 1, JSON.stringify(usualMeasuresOf(size))])
    const job = await upload('product', sheet, { companyId: companyA })
    expect(job, JSON.stringify(job).slice(0, 600)).toMatchObject({ status: 'PLANNED', errorCount: 0 })
    expect(job.rowCount).toBeGreaterThan(300)
    const names = ['Boots 36 to 47', '38 to 46, women', '38 to 46', 'US 44 to US 46, men']
    expect(job.layout.notes).toContainEqual({ code: 'SIZE_LISTS', count: names.length, names: expect.arrayContaining(names) })
    expect(await apply('product', job)).toMatchObject({ status: 'APPLIED', skippedCount: 0 })
    const of = await admin<{ code: string; list: string }>(`SELECT s.code, z.name AS list FROM "Style" s JOIN "SizeScale" z ON z.id = s."sizeScaleId" WHERE s.code LIKE 'MP-%' ORDER BY s.code`)
    expect(Object.fromEntries(of.map((row) => [row.code, row.list]))).toEqual({ 'MP-ALL': '38 to 46', 'MP-BOOT': 'Boots 36 to 47', 'MP-LADY': '38 to 46, women', 'MP-LADY2': '38 to 46, women', 'MP-MAN': '44 to 60', 'MP-US': 'US 44 to US 46, men' })
    // Only the list for men has measures: a label of the others asks for them.
    expect(await admin(`SELECT DISTINCT s.name FROM "SizeScale" s JOIN "Size" z ON z."scaleId" = s.id JOIN "Style" t ON t."sizeScaleId" = s.id WHERE t.code LIKE 'MP-%' AND z."bodyMeasures" IS NOT NULL`)).toEqual([{ name: '44 to 60' }])
  })

  it('says which products are not in, and of which not all is in: also when a row is refused by itself', async () => {
    const sheet = csv(['sku,version,parentSku,name,productType,color,size,ean', 'CAP 1/RED,1,,Cappellino Rosso,caps,Rosso,ONE,', 'T-ALL,1,,Tuta Intera,suit,,,', 'T-ALL-48,1,T-ALL,Tuta Intera,,Nero,48,', 'T-ALL-M,1,T-ALL,Tuta Intera,,Nero,MTM,'])
    const job = await upload('product', sheet, { companyId: companyA })
    expect(job, JSON.stringify(job)).toMatchObject({ status: 'PLANNED', errorCount: 2 })
    expect(job.layout.notes).toContainEqual({ code: 'PRODUCTS', count: 2 })
    expect(job.layout.notes).toContainEqual({ code: 'REFUSED', count: 1, names: ['Cappellino Rosso'] })
    expect(job.layout.notes).toContainEqual({ code: 'PARTLY', count: 1, names: ['Tuta Intera'] })
    expect((await rowsOf('product', job.id)).map((row: Json) => JSON.stringify(row.errors ?? [])).join()).toContain('“MTM” means made to measure')
  })

  it('no parent, no colour, no size: products all the same, in one size that is made once', async () => {
    // A company without a list of one size: the first product that needs it makes it.
    await admin(`UPDATE "SizeScale" SET status = 'ARCHIVED' WHERE id IN (SELECT "scaleId" FROM "Size" WHERE code = 'ONE')`)
    const sheet = csv(['sku,version,parentSku,name,productType,color,size,ean', 'SEED-CAP,1,,Seed Cap,HAT,,,', 'SEED-MUG,1,,Seed Mug,HAT,,,2009001000079', 'SEED-CARE,1,,Seed Care,HAT,,,', 'SEED-CARE-1,1,SEED-CARE,Seed Care 1,,Blue,,'])
    const job = await upload('product', sheet, { companyId: companyA })
    expect(job, JSON.stringify(job)).toMatchObject({ status: 'PLANNED', rowCount: 4, errorCount: 0 })
    expect(job.layout.notes).toEqual([{ code: 'PRODUCTS', count: 3 }, { code: 'NO_PARENT', count: 2 }, { code: 'NO_COLOUR', count: 2 }, { code: 'ONE_SIZE', count: 3 }])
    expect(await apply('product', job)).toMatchObject({ status: 'APPLIED', appliedCount: 4, skippedCount: 0 })
    const cap = await styleByCode('SEED-CAP')
    expect(cap).toMatchObject({ name: 'Seed Cap', sizes: ['ONE'], protectionSaid: false })
    expect(cap.colourways.map((entry: Json) => entry.name)).toEqual(['–'])
    expect((await admin(`SELECT DISTINCT "sizeScaleId" FROM "Style" WHERE code IN ('SEED-CAP', 'SEED-MUG', 'SEED-CARE')`)).length).toBe(1)
    expect((await admin(`SELECT code FROM "SizeScale" WHERE code LIKE 'ONE-SIZE%'`)).length).toBe(1)
    expect(await upload('product', sheet, { companyId: companyA })).toMatchObject({ createCount: 0, errorCount: 0, unchangedCount: 4 })
  })

  it('a file of the shop that cannot make products is refused in words that name the right one; a ZIP is no sheet for another import', async () => {
    const job = await upload('product', csv(['SKU,Name,Brand,Type,Status,Base price,Stock,EAN,UPC', 'SEED-9-M,Seed M,Seed Shop,HAT,ACTIVE,9.00,1,,']), { companyId: companyA })
    expect(job.status).toBe('FAILED')
    expect(JSON.stringify(job.issues)).toContain('press “Import & export”, then “Export existing products”')
  })

  it('changes nothing when the same file is imported again', async () => {
    const job = await upload('product', csv(EXPORT), { companyId: companyA })
    expect(job).toMatchObject({ status: 'PLANNED', rowCount: 5, createCount: 0, unchangedCount: 5, errorCount: 0 })
  })

  it("adds a new colour and size to the style it started while it is still a concept", async () => {
    const job = await upload('product', csv([...EXPORT, 'DEMO-TOUR-ROS-54;DEMO-TOUR;Giacca Touring Demo - Rosso - 54;Rosso;54;2009001000048;;']), { companyId: companyA })
    expect(job).toMatchObject({ status: 'PLANNED', createCount: 1, unchangedCount: 5, errorCount: 0 })
    expect(await apply('product', job)).toMatchObject({ status: 'APPLIED', appliedCount: 1 })
    const style = await styleByCode('DEMO-TOUR')
    expect(style.sizes).toEqual(['50', '52', '54'])
    expect(style.colourways.map((colourway: Json) => colourway.code)).toEqual(['GRIGIO_ANTRA', 'NERO', 'ROSSO'])
    expect(style.name).toBe('Giacca Touring Demo')
    const started = (await call('product', 'GET', `/product/commerce-import/jobs/${job.id}`)).json()
    expect(started.styles).toMatchObject([{ code: 'DEMO-TOUR', started: false, skus: 1 }])
  })

  it('a code answers its style, whatever customer that is of: a person kept to some customers starts no such import', async () => {
    const refused = await start('oneCustomer', csv(['Any;Column', 'x;y']))
    expect([refused.statusCode, refused.json().error.issues]).toMatchObject([403, [{ path: 'importerKey', message: EVERY_PARTY_WORDS.en }]])
  })

  it('refuses in words: past development, a SKU on another cell, a size no scale holds, a tenant-wide job by a one-company person', async () => {
    await admin(`UPDATE "Style" SET lifecycle = 'SAMPLING' WHERE id = $1`, [styleId])
    const late = await upload('product', csv([...EXPORT, 'DEMO-TOUR-ROS-56;DEMO-TOUR;x;Rosso;56;;;']), { companyId: companyA })
    expect(late).toMatchObject({ createCount: 0, unchangedCount: 5, errorCount: 1 })
    expect((await rowsOf('product', late.id)).find((row) => row.action === 'ERROR')!.errors).toEqual([
      { column: 'style', message: 'Style DEMO-TOUR is past development (sampling): add its new colours and sizes on the style itself.', words: { en: 'Style DEMO-TOUR is past development (sampling): add its new colours and sizes on the style itself.', it: 'Il modello DEMO-TOUR non è più in sviluppo: aggiungi i colori e le taglie nuovi nella sua pagina.' } },
    ])

    const other = await upload(
      'product',
      csv([HEADER, 'DEMO-PNT;;Pantalone Demo;;;;Pantaloni;', 'SEED-JKT-01-BLK-50;DEMO-PNT;x;Nero;50;;;', 'DEMO-PNT-NER-99;DEMO-PNT;x;Nero;99;;;']),
      { companyId: companyA },
    )
    expect(other).toMatchObject({ createCount: 0, errorCount: 3 })
    expect(other.layout.notes).toEqual([{ code: 'REFUSED', count: 1, names: ['Pantalone Demo'] }])
    const refused = await rowsOf('product', other.id)
    expect(refused[1]!.errors[0].message).toContain('SKU SEED-JKT-01-BLK-50 is on style SEED-JKT-01 (colourway BLK, size 50) already')
    expect(refused[2]!.errors[0].message).toContain('is started whole or not at all')
    expect(await admin('SELECT id FROM "Style" WHERE code = $1', ['DEMO-PNT'])).toEqual([])

    // A job for every company needs the right over every company.
    expect((await start('companyOne', csv(EXPORT))).statusCode).toBeGreaterThanOrEqual(400)
  })
})

describe('"Take this import back"', () => {
  /** Made-up socks in sizes no list has: the import makes the list. The second file is the corrected one. */
  const KEYS = 'sku,version,parentSku,name,productType,color,size,ean'
  const family = (parent: string, name: string, cells: readonly (readonly [string, string, string?])[]) => [
    `${parent},1,,${name},socks,,,`,
    ...cells.map(([color, size, ean]) => `${parent}-${color.toUpperCase()}-${size},1,${parent},${name},,${color},${size},${ean ?? ''}`),
  ]
  const ONE = family('TB-ONE', 'Calze Uno Demo', [['Nero', '27-30', '2009001000109'], ['Nero', '31-34']])
  const TWO = family('TB-TWO', 'Calze Due Demo', [['Nero', '27-30'], ['Rosso', '31-34']])
  const sheet = (...families: string[][]) => csv([KEYS, ...families.flat()])
  const bringIn = async (...families: string[][]) => apply('product', await upload('product', sheet(...families), { companyId: companyA }))
  const look = async (job: Json, session = 'product') => (await call(session, 'GET', `/imports/${job.id}/take-back`)).json().takeBack as Json
  const press = async (way: 'take-back' | 'bring-back', job: Json, session = 'product') => {
    const { version } = (await call('product', 'GET', `/imports/${job.id}`)).json().job
    return call(session, 'POST', `/imports/${job.id}/${way}`, { version })
  }
  /** After every press: no SKU is on whose colour is away or whose size is not of the product, and no product is here with a list that is away. */
  const whole = async () => {
    expect(await admin(`SELECT v.sku FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" JOIN "Colourway" c ON c.id = v."colourwayId" WHERE v.status = 'ACTIVE' AND s.status <> 'ARCHIVED' AND s.name LIKE 'Calze %' AND (c.status <> 'ACTIVE' OR NOT v.size = ANY(s.sizes))`)).toEqual([])
    expect(await admin(`SELECT s.code FROM "Style" s JOIN "SizeScale" z ON z.id = s."sizeScaleId" WHERE s.status <> 'ARCHIVED' AND z.status <> 'ACTIVE' AND s.name LIKE 'Calze %'`)).toEqual([])
  }
  const done = async (way: 'take-back' | 'bring-back', job: Json): Promise<Json> => {
    const response = await press(way, job)
    expect(response.statusCode, response.body).toBe(200)
    await whole()
    return response.json()
  }
  const force = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  const styles = () => admin<{ id: string; code: string; status: string; sizes: string[] }>(`SELECT id::text, code, status::text, sizes FROM "Style" WHERE name LIKE 'Calze % Demo' ORDER BY code`)
  const skus = (styleId: string) => admin<{ sku: string; gtin: string | null; status: string }>('SELECT sku, gtin, status::text FROM "Variant" WHERE "styleId" = $1 ORDER BY sku', [styleId])
  const lists = () => admin<{ code: string; status: string }>(`SELECT code, status::text FROM "SizeScale" WHERE name LIKE 'Socks 27-30%' ORDER BY status, code`)
  let first: Json
  let one = ''
  let two = ''

  it('says before the press what goes; who may not apply an import may not press', async () => {
    first = await bringIn(ONE, TWO)
    expect(first).toMatchObject({ status: 'APPLIED', canTakeBack: true, takenBackAt: null })
    const [a, b] = await styles()
    ;[one, two] = [a!.id, b!.id]
    expect(await look(first)).toEqual({ state: 'READY', may: true, at: null, products: 2, lists: 1, skus: 0, options: 0, names: [{ id: one, code: 'TB-ONE', name: 'Calze Uno Demo' }, { id: two, code: 'TB-TWO', name: 'Calze Due Demo' }], changed: [], changedCount: 0, stays: [], staysCount: 0, lost: [], rest: null })
    expect((await call('viewer', 'GET', `/imports/${first.id}/take-back`)).statusCode).toBe(403)
    expect((await press('take-back', first, 'viewer')).statusCode).toBe(403)
    // An import they may not see is one nobody knows, at each of the three doors as at the import itself: who is kept to some customers, who is of
    // another company, and who may apply imports but sees no products.
    for (const who of ['oneCustomer', 'otherCompany', 'applier']) {
      const answers = [await call(who, 'GET', `/imports/${first.id}`), await call(who, 'GET', `/imports/${first.id}/take-back`), await press('take-back', first, who), await press('bring-back', first, who)]
      expect(answers.map((answer) => [answer.statusCode, answer.json().error.code]), who).toEqual(answers.map(() => [404, 'not_found']))
    }
    // One that nobody has at all answers the same.
    for (const way of ['take-back', 'bring-back']) expect((await call('product', 'POST', `/imports/${newId()}/${way}`, { version: 1 })).statusCode).toBe(404)
    // The look writes nothing; an import that was only checked has nothing to take back.
    expect((await styles()).map((style) => style.status)).toEqual(['DRAFT', 'DRAFT'])
    const checked = await upload('product', sheet(family('TB-NOT', 'Calze Mai Demo', [['Nero', '27-30']])), { companyId: companyA })
    expect([checked.canTakeBack, (await call('product', 'GET', `/imports/${checked.id}/take-back`)).statusCode]).toEqual([false, 409])
  })

  it('what nobody used goes and its codes are free; what is used stays and says why; the way back brings all of it as it was', async () => {
    const prices = newId()
    await force(`INSERT INTO "PriceListEntry" (id, "tenantId", "versionId", "styleId", "unitPrice") VALUES ('${prices}', '${tenant}', '${newId()}', '${two}', 10)`)
    const before = { one: await skus(one), two: await skus(two), list: await lists() }
    expect(await look(first)).toMatchObject({ products: 1, lists: 0, stays: [{ kind: 'PRODUCT', code: 'TB-TWO', why: 'PRICE' }, { kind: 'LIST', why: 'LIST_USED' }], staysCount: 2 })
    const taken = await done('take-back', first)
    expect(taken).toMatchObject({ job: { takenBackAt: expect.any(String) }, takeBack: { state: 'TAKEN', products: 1, staysCount: 2 } })
    const [gone] = await admin<{ code: string; status: string }>('SELECT code, status::text FROM "Style" WHERE id = $1', [one])
    expect(gone).toEqual({ status: 'ARCHIVED', code: expect.stringMatching(/^TB-ONE-[0-9A-F]{7}$/) })
    expect((await skus(one)).every((row) => row.gtin === null && /-[0-9A-F]{7}$/.test(row.sku))).toBe(true)
    expect([await skus(two), await lists()]).toEqual([before.two, before.list])
    expect((await press('take-back', first)).statusCode).toBe(409)
    expect((await call('product', 'GET', '/imports?importerKey=product.commerceStyles')).json().jobs.find((job: Json) => job.id === first.id).takenBackAt).toBe(taken.job.takenBackAt)

    // Reopened later it still says what comes back.
    expect(await look(first)).toMatchObject({ state: 'TAKEN', products: 1, names: [{ code: 'TB-ONE' }], stays: [{ code: 'TB-TWO', why: 'PRICE' }, { why: 'LIST_USED' }], lost: [] })
    expect(await done('bring-back', first)).toMatchObject({ job: { takenBackAt: null }, takeBack: { state: 'READY', products: 1, lost: [] } })
    expect((await styles()).map((style) => [style.code, style.status])).toEqual([['TB-ONE', 'DRAFT'], ['TB-TWO', 'DRAFT']])
    expect(await skus(one)).toEqual(before.one)
    await force(`DELETE FROM "PriceListEntry" WHERE id = '${prices}'`)
  })

  it('after it the corrected file comes in like new; then the old one cannot come back, and says so', async () => {
    await call('product', 'PATCH', `/product/styles/${one}`, { version: (await styleByCode('TB-ONE')).version, season: 'Demo 27' })
    expect(await look(first)).toMatchObject({ products: 2, lists: 1, changed: [{ id: one, code: 'TB-ONE' }], changedCount: 1 })
    expect(await done('take-back', first)).toMatchObject({ takeBack: { products: 2, lists: 1, stays: [] } })
    expect(await lists()).toEqual([{ status: 'ARCHIVED', code: expect.stringMatching(/-[0-9A-F]{7}$/) }])

    const right = await bringIn(family('TB-ONE', 'Calze Uno Demo', [['Blu', '27-30', '2009001000109'], ['Nero', '31-34']]))
    expect(right).toMatchObject({ status: 'APPLIED', appliedCount: 3, skippedCount: 0, errorCount: 0 })
    // Its list of sizes too, by the same name and code as the first time.
    const named = () => admin<{ name: string; code: string }>(`SELECT name, code FROM "SizeScale" WHERE name LIKE 'Socks 27-30%' AND status = 'ACTIVE' ORDER BY name`)
    expect((await lists()).map((list) => list.status)).toEqual(['ACTIVE', 'ARCHIVED'])
    expect(await named()).toEqual([{ name: 'Socks 27-30 to 31-34', code: 'SOCKS-27-30-31-34' }])
    expect(await look(first)).toMatchObject({ state: 'TAKEN', products: 1, names: [{ code: 'TB-TWO' }], lost: [{ code: 'TB-ONE', why: 'CODE_TAKEN' }] })
    // Brought back beside the right file: the product that comes keeps its own list, which gets a name of its own.
    expect(await done('bring-back', first)).toMatchObject({ job: { takenBackAt: null }, takeBack: { state: 'READY', products: 1, lost: [{ code: 'TB-ONE' }], rest: null } })
    expect(await named()).toEqual([{ name: 'Socks 27-30 to 31-34', code: 'SOCKS-27-30-31-34' }, { name: 'Socks 27-30 to 31-34 (2)', code: 'SOCKS-27-30-31-34-2' }])
    await done('take-back', first)
    expect((await named()).map((list) => list.code)).toEqual(['SOCKS-27-30-31-34'])
    // The corrected one goes too: now all of the first can come again, with its list, its barcode and what somebody changed on it.
    await done('take-back', right)
    expect(await done('bring-back', first)).toMatchObject({ takeBack: { products: 2, lost: [] } })
    expect((await named()).map((list) => list.name)).toEqual(['Socks 27-30 to 31-34'])
    expect(await styleByCode('TB-ONE')).toMatchObject({ id: one, status: 'DRAFT', season: 'Demo 27' })
    expect((await skus(one)).map((row) => row.gtin)).toContain('2009001000109')
    expect((await press('bring-back', right)).json().error.code).toBe('conflict')
    expect((await press('bring-back', first)).statusCode).toBe(409)
  })

  it('of a product that was there only what the import added goes; the product stays for the import that made it while another added to it', async () => {
    const MORE = family('TB-ONE', 'Calze Uno Demo', [['Nero', '27-30', '2009001000109'], ['Nero', '31-34'], ['Nero', '35-38'], ['Verde', '27-30', '2009001000116']])
    // The list has no 35-38: a size it needs is one of the list first.
    const [list] = await admin<{ id: string; version: number }>(`SELECT id::text, version FROM "SizeScale" WHERE name LIKE 'Socks 27-30%' AND status = 'ACTIVE'`)
    expect((await call('product', 'POST', `/product/size-scales/${list!.id}/sizes`, { version: list!.version, sizes: [{ code: '35_38', label: '35-38' }] })).statusCode).toBeLessThan(300)
    const before = { sizes: (await styleByCode('TB-ONE')).sizes, skus: await skus(one) }
    const second = await bringIn(MORE)
    expect(second).toMatchObject({ status: 'APPLIED', appliedCount: 2 })
    const after = { sizes: (await styleByCode('TB-ONE')).sizes, skus: await skus(one) }
    expect(await look(first)).toMatchObject({ products: 1, stays: [{ code: 'TB-ONE', why: 'ADDED' }, { kind: 'LIST', why: 'LIST_USED' }] })
    expect(await look(second)).toMatchObject({ state: 'READY', products: 0, skus: 2, stays: [] })

    await done('take-back', second)
    const left = await styleByCode('TB-ONE')
    expect([left.sizes, (await skus(one)).filter((row) => row.status === 'ACTIVE')]).toEqual([before.sizes, before.skus])
    expect(left.colourways.filter((colour: Json) => colour.status === 'ACTIVE').map((colour: Json) => colour.name)).toEqual(['Nero'])
    // Nobody else added to it any more: the first import may take it. (The list was changed by hand: it stays.)
    expect(await look(first)).toMatchObject({ products: 2, lists: 0, stays: [{ kind: 'LIST', why: 'LIST_CHANGED' }] })

    await done('bring-back', second)
    expect([(await styleByCode('TB-ONE')).sizes, await skus(one)]).toEqual([after.sizes, after.skus])
    // Taken back and brought in again by the same file: the cell comes on again, one SKU for one cell.
    await done('take-back', second)
    expect(await bringIn(MORE)).toMatchObject({ status: 'APPLIED', appliedCount: 2, errorCount: 0 })
    expect((await skus(one)).filter((row) => row.status === 'ACTIVE')).toEqual(after.skus)
    expect((await press('bring-back', second)).statusCode).toBe(409)
  })

  it('switched on again by hand, a product has its own codes again, and its list of sizes', async () => {
    const third = await bringIn(family('TB-SIX', 'Calze Sei Demo', [['Nero', '15-18', '2009001000123'], ['Nero', '19-22']]))
    const { id } = await styleByCode('TB-SIX')
    const before = await skus(id)
    await done('take-back', third)
    const { version } = (await call('product', 'GET', `/product/styles/${id}`)).json().style
    const back = await call('product', 'POST', `/product/styles/${id}/reactivate`, { version })
    expect([back.statusCode, back.json().style?.code]).toEqual([200, 'TB-SIX'])
    expect(await skus(id)).toEqual(before)
    expect(await admin(`SELECT z.status::text FROM "SizeScale" z JOIN "Style" s ON s."sizeScaleId" = z.id WHERE s.id = $1`, [id])).toEqual([{ status: 'ACTIVE' }])
  })

  describe('several imports of the same products', () => {
    const jobs: Record<string, Json> = {}
    const line = (parent: string, name: string, color: string, size: string, ean = '') => `${parent}-${color.toUpperCase()}-${size},1,${parent},${name},,${color},${size},${ean}`
    const head = (parent: string, name: string) => `${parent},1,,${name},socks,,,`
    /** Every row of these products as it stands, without what only counts the changes. */
    const rowsNow = async () => ({
      styles: await admin(`SELECT code, status::text, sizes FROM "Style" WHERE name LIKE 'Calze % Prova' ORDER BY id`),
      colours: await admin(`SELECT c.code, c.status::text FROM "Colourway" c JOIN "Style" s ON s.id = c."styleId" WHERE s.name LIKE 'Calze % Prova' ORDER BY c.id`),
      skus: await admin(`SELECT v.sku, v.gtin, v.size, v.status::text FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" WHERE s.name LIKE 'Calze % Prova' ORDER BY v.id`),
      lists: await admin(`SELECT z.code, z.name, z.status::text FROM "SizeScale" z WHERE z.id IN (SELECT "sizeScaleId" FROM "Style" WHERE name LIKE 'Calze % Prova') ORDER BY z.id`),
    })
    let start: Awaited<ReturnType<typeof rowsNow>>
    const orders = <T,>(of: readonly T[]): T[][] => (of.length < 2 ? [[...of]] : of.flatMap((first, at) => orders([...of.slice(0, at), ...of.slice(at + 1)]).map((rest) => [first, ...rest])))

    beforeAll(async () => {
      // A makes a product and one more, with a list of three sizes. B and C each add a colour to the first, B also a size of the list; B makes one with the same list.
      const A = csv([KEYS, head('TC-ONE', 'Calze Uno Prova'), line('TC-ONE', 'Calze Uno Prova', 'Nero', '23-26', '2009001000208'), line('TC-ONE', 'Calze Uno Prova', 'Nero', '27-30'), head('TC-TWO', 'Calze Due Prova'), ...['23-26', '27-30', '31-34'].map((size) => line('TC-TWO', 'Calze Due Prova', 'Nero', size))])
      const B = csv([KEYS, head('TC-ONE', 'Calze Uno Prova'), line('TC-ONE', 'Calze Uno Prova', 'Rosso', '31-34', '2009001000215'), line('TC-ONE', 'Calze Uno Prova', 'Nero', '31-34'), head('TC-SIX', 'Calze Sei Prova'), ...['23-26', '27-30', '31-34'].map((size) => line('TC-SIX', 'Calze Sei Prova', 'Nero', size))])
      const C = csv([KEYS, head('TC-ONE', 'Calze Uno Prova'), line('TC-ONE', 'Calze Uno Prova', 'Blu', '23-26', '2009001000222')])
      for (const [name, body] of [['A', A], ['B', B], ['C', C]] as const) {
        const job = await upload('product', body, { companyId: companyA })
        expect(job.errorCount, JSON.stringify(await rowsOf('product', job.id))).toBe(0)
        jobs[name] = await apply('product', job)
        expect(jobs[name], name).toMatchObject({ status: 'APPLIED', skippedCount: 0 })
      }
      start = await rowsNow()
      expect(start.lists).toHaveLength(1)
    })

    /** Presses each in this order; who may not go yet waits for the others, as the page says. Answers how often something had to wait. */
    async function all(way: 'take-back' | 'bring-back', order: readonly string[]): Promise<void> {
      let left = [...order]
      for (let turn = 0; left.length > 0 && turn < 6; turn += 1) {
        const waits: string[] = []
        for (const name of left) {
          const response = await press(way, jobs[name]!)
          expect([200, 409], response.body).toContain(response.statusCode)
          await whole()
          const now = await look(jobs[name]!)
          const open = way === 'take-back' ? now.state !== 'TAKEN' || now.rest !== null || now.staysCount > 0 : now.state === 'TAKEN' || now.rest !== null || now.lost.length > 0
          if (open) waits.push(name)
        }
        left = waits
      }
      expect(left, `${way} ${order.join()}`).toEqual([])
    }

    it('in every order of taking and bringing back, all of it goes, and all of it is there again as it was', async () => {
      const every = orders(['A', 'B', 'C'])
      for (const [at, take] of every.entries()) {
        // Each order of taking with two of bringing back, and each of these twice (all 36 pairs were run once by hand).
        for (const bring of [every[at]!, every[(at + 3) % every.length]!]) {
          await all('take-back', take)
          const away = await rowsNow()
          expect(away.styles.map((row) => row.status), take.join()).toEqual(['ARCHIVED', 'ARCHIVED', 'ARCHIVED'])
          expect([...away.styles, ...away.colours, ...away.lists].filter((row) => /^TC-|^SOCKS-23-26-31-34$/.test(String(row.code)) && !/-[0-9A-F]{7}$/.test(String(row.code)))).toEqual([])
          expect(away.skus.every((row) => row.gtin === null && /-[0-9A-F]{7}$/.test(String(row.sku))), take.join()).toBe(true)
          await all('bring-back', bring)
          expect(await rowsNow(), `${take.join()} then ${bring.join()}`).toEqual(start)
        }
      }
    }, 120_000)

    it('also one of them alone, while the others are in place', async () => {
      for (const [take, bring] of [[['B', 'C'], ['B', 'C']], [['B', 'C'], ['C', 'B']], [['C', 'B'], ['B', 'C']], [['B'], ['B']], [['C'], ['C']]] as const) {
        for (const name of take) await done('take-back', jobs[name]!)
        for (const name of bring) await done('bring-back', jobs[name]!)
        expect(await rowsNow(), `${take.join()} then ${bring.join()}`).toEqual(start)
      }
    })

    it('a part whose product is away waits and is said; what can come does not wait for it, and the part comes later with one press', async () => {
      for (const name of ['B', 'C', 'A']) await done('take-back', jobs[name]!)
      // Only a part: nothing can come.
      expect(await look(jobs['C']!)).toMatchObject({ state: 'TAKEN', products: 0, skus: 0, lost: [{ code: 'TC-ONE', why: 'PRODUCT_AWAY' }] })
      const waits = await press('bring-back', jobs['C']!)
      expect([waits.statusCode, waits.json().error.message]).toEqual([409, expect.stringContaining('Bring that one back first')])
      // A product of its own beside it: that one comes at once.
      expect(await look(jobs['B']!)).toMatchObject({ state: 'TAKEN', products: 1, names: [{ code: 'TC-SIX' }], lost: [{ code: 'TC-ONE', why: 'PRODUCT_AWAY' }] })
      expect(await done('bring-back', jobs['B']!)).toMatchObject({ job: { takenBackAt: null }, takeBack: { state: 'READY', products: 1, rest: null, lost: [{ code: 'TC-ONE', why: 'PRODUCT_AWAY' }] } })
      await done('bring-back', jobs['A']!)
      expect(await look(jobs['B']!)).toMatchObject({ state: 'READY', rest: { products: 0, skus: 2 }, lost: [] })
      for (const name of ['B', 'C']) await done('bring-back', jobs[name]!)
      expect(await look(jobs['B']!)).toMatchObject({ rest: null, lost: [] })
      expect(await rowsNow()).toEqual(start)
    })

    it('a cell waits for its colour and its size, where another import added these', async () => {
      const bring = async (...lines: string[]) => apply('product', await upload('product', csv([KEYS, ...lines]), { companyId: companyA }))
      const [name, other] = ['Calze Nove Rete', 'Calze Dieci Rete']
      await bring(head('TD-ONE', name), line('TD-ONE', name, 'Nero', '23-26'), head('TD-TWO', other), ...['23-26', '27-30', '31-34'].map((size) => line('TD-TWO', other, 'Nero', size)))
      const colours = await bring(head('TD-ONE', name), line('TD-ONE', name, 'Rosso', '31-34'))
      const cells = await bring(head('TD-ONE', name), line('TD-ONE', name, 'Rosso', '23-26'), line('TD-ONE', name, 'Nero', '31-34'), line('TD-ONE', name, 'Blu', '23-26'))
      expect([colours.appliedCount, cells.appliedCount]).toEqual([1, 3])
      const now = () => admin(`SELECT v.sku, v.status::text, v.gtin, c.code, c.status::text AS colour, s.sizes FROM "Variant" v JOIN "Style" s ON s.id = v."styleId" JOIN "Colourway" c ON c.id = v."colourwayId" WHERE s.name = '${name}' ORDER BY v.id`)
      const before = await now()
      await done('take-back', cells)
      await done('take-back', colours)
      expect(await done('bring-back', cells)).toMatchObject({ takeBack: { state: 'READY', skus: 1, lost: [{ code: 'TD-ONE', why: 'PART_AWAY' }] } })
      await done('bring-back', colours)
      expect(await look(cells)).toMatchObject({ rest: { skus: 2 }, lost: [] })
      await done('bring-back', cells)
      expect(await now()).toEqual(before)

      // The other way round: the red one stays while a cell of the other import is in it, and goes when that is gone.
      expect(await done('take-back', colours)).toMatchObject({ takeBack: { state: 'TAKEN', rest: null } })
      await done('take-back', cells)
      expect(await look(colours)).toMatchObject({ state: 'TAKEN', rest: { products: 0, skus: 0, options: 2 } })
      await done('take-back', colours)
      expect((await admin(`SELECT c.name, s.sizes FROM "Colourway" c JOIN "Style" s ON s.id = c."styleId" WHERE s.name = '${name}' AND c.status = 'ACTIVE'`))).toEqual([{ name: 'Nero', sizes: ['23_26'] }])
      for (const job of [cells, colours, cells]) await done('bring-back', job)
      expect(await now()).toEqual(before)
    })

    it('of a product that was there, what a paper, a pattern or a file names stays, and is said', async () => {
      const [product] = await admin<{ id: string; rosso: string; revision: string }>(`SELECT s.id::text, c.id::text AS rosso, r.id::text AS revision FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id AND c.name = 'Rosso' JOIN "StyleRevision" r ON r."styleId" = s.id WHERE s.code = 'TC-ONE'`)
      const { id, rosso, revision } = product!
      const with1 = async (table: string, values: Readonly<Record<string, string>>, work: () => Promise<void>) => {
        const row = newId()
        const all: Record<string, string> = { id: `'${row}'`, '"tenantId"': `'${tenant}'`, ...values }
        await force(`INSERT INTO "${table}" (${Object.keys(all).join()}) VALUES (${Object.values(all).join()})`)
        await work()
        await force(`DELETE FROM "${table}" WHERE id = '${row}'`)
      }
      const of = { '"styleId"': `'${id}'` }
      expect(await look(jobs['B']!)).toMatchObject({ products: 1, skus: 2, stays: [{ kind: 'LIST' }] })
      // A size that only the cutting pattern names: its cells stay, and so does the size.
      await with1('PatternPiece', { ...of, '"revisionId"': `'${revision}'`, sizes: `ARRAY['31_34']`, seq: '1', name: `'Piece'`, quantity: '1' }, async () => {
        expect(await look(jobs['B']!)).toMatchObject({ products: 1, skus: 0, stays: [{ kind: 'PART', code: 'TC-ONE', count: 2, why: 'MATERIALS' }, { kind: 'LIST' }] })
      })
      // A price for the size.
      await with1('SizeSurcharge', { ...of, size: `'31_34'` }, async () => {
        expect(await look(jobs['B']!)).toMatchObject({ skus: 0, stays: [{ kind: 'PART', count: 2, why: 'PRICE' }, { kind: 'LIST' }] })
      })
      // A picture of the red one: only the red cell stays.
      await with1('StyleImage', { ...of, '"colourwayId"': `'${rosso}'`, '"fileId"': `'${newId()}'`, kind: `(enum_range(NULL::"StyleImageKind"))[1]` }, async () => {
        expect(await look(jobs['B']!)).toMatchObject({ skus: 1, stays: [{ kind: 'PART', count: 1, why: 'PICTURE' }, { kind: 'LIST' }] })
      })
      // A certificate is a safety paper: nothing of the product changes under it.
      await with1('CertificateCoverage', { ...of, '"certificateId"': `'${newId()}'`, '"colourwayIds"': `ARRAY['${rosso}']::uuid[]`, sizes: `ARRAY['31_34']` }, async () => {
        expect(await look(jobs['B']!)).toMatchObject({ skus: 0, stays: [{ kind: 'PART', count: 2, why: 'PAPER' }, { kind: 'LIST' }] })
      })
      // A tech pack is a paper of the VERSION, and names the product by no key.
      await with1('GeneratedDocument', { '"recordType"': `'StyleRevision'`, '"recordId"': `'${revision}'`, '"companyId"': `'${companyA}'`, kind: `(enum_range(NULL::"GeneratedDocumentKind"))[1]`, version: '1', fingerprint: `'made-up'`, language: `'en'`, '"fileId"': `'${newId()}'` }, async () => {
        const six = await look(jobs['A']!)
        expect(six.stays.find((entry: Json) => entry.code === 'TC-ONE')).toMatchObject({ why: 'PAPER' })
      })
      expect(await rowsNow()).toEqual(start)
    })

    it('a product that was archived by hand gives its codes free too, and comes back archived', async () => {
      const { id, version } = await styleByCode('TC-SIX')
      expect((await call('product', 'POST', `/product/styles/${id}/archive`, { version })).statusCode).toBe(200)
      expect(await look(jobs['B']!)).toMatchObject({ products: 1, names: [{ code: 'TC-SIX' }] })
      await done('take-back', jobs['B']!)
      expect(await admin(`SELECT 1 FROM "Style" WHERE code = 'TC-SIX'`)).toEqual([])
      await done('bring-back', jobs['B']!)
      expect(await admin(`SELECT status::text FROM "Style" WHERE code = 'TC-SIX'`)).toEqual([{ status: 'ARCHIVED' }])
    })
  })
})
