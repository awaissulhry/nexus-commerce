import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedQuality } from '../../../../../../packages/factory-db/seed/quality'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts' // fx-7

/**
 * Styles, colourways, size scales and the colour x size SKU matrix on the local stack (B-W1-11; features PRD-001,
 * PRD-002, PRD-004, PRD-005, PRD-022, PRD-047, PRD-048, PRD-270), with the app's real routes: a throwaway PostgreSQL 17
 * database from the migrations (the runtime login, so row-level security and the product triggers are real) and
 * sessions from the test authenticator. Every style, brand, colour and barcode here is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs styles`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const tenantA = newId()
const tenantB = newId()
const companyA1 = newId()
const companyA2 = newId()
const brand = newId()
const customer = newId()
const blackLibrary = newId()
const redLibrary = newId()
const jacketTemplate = newId()
const glovesTemplate = newId()

const VIEW = 'product.styles.view'
const MANAGE = 'product.styles.manage'
const READS: Permission[] = ['audit.read', 'threads.read', 'threads.post']

interface Person {
  readonly tenantId: string
  readonly permissions: readonly Permission[]
  readonly companies: ScopeSet
}
const PEOPLE: Record<string, Person> = {
  maker: { tenantId: tenantA, permissions: [VIEW, MANAGE, ...READS], companies: 'all' },
  viewer: { tenantId: tenantA, permissions: [VIEW, 'audit.read'], companies: 'all' },
  companyOne: { tenantId: tenantA, permissions: [VIEW, MANAGE], companies: [companyA1] },
  materialsOnly: { tenantId: tenantA, permissions: ['product.materials.view', 'product.materials.manage'], companies: 'all' },
  otherTenant: { tenantId: tenantB, permissions: [VIEW, MANAGE], companies: 'all' },
}
const IDS: Record<string, string> = Object.fromEntries(Object.keys(PEOPLE).map((key) => [key, newId()]))
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, person]) => {
    const grant: Grant = { permissions: [...person.permissions], companies: person.companies, sites: 'all', parties: 'all' }
    return [key, { audience: 'office', tenantId: person.tenantId, actorId: IDS[key]!, grants: [grant] }]
  }),
)
// F-CT-S1 (customer terms lane): the style search of a customer's requirement — a reader of every customer, and a person
// whose grant is limited to the brand's own customer record.
const CUSTOMER_READS: Permission[] = [VIEW, 'parties.view']
SESSIONS.customers = { audience: 'office', tenantId: tenantA, actorId: newId(), grants: [{ permissions: CUSTOMER_READS, companies: 'all', sites: 'all', parties: 'all' }] }
SESSIONS.brandOnly = { audience: 'office', tenantId: tenantA, actorId: newId(), grants: [{ permissions: CUSTOMER_READS, companies: 'all', sites: 'all', parties: [brand] }] }
// gh-s4 (glitch hunt ST-1): a person who keeps the products of the brand only (the right to make them, limited to that customer).
SESSIONS.brandMaker = { audience: 'office', tenantId: tenantA, actorId: newId(), grants: [{ permissions: [VIEW, MANAGE], companies: 'all', sites: 'all', parties: [brand] }] }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: 'POST' | 'PUT' | 'PATCH', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const historyOf = async (recordType: string, id: string): Promise<any[]> => (await ok('maker', 'GET', `/audit/${recordType}/${id}`)).entries
const eventsOf = async (subject: string) => admin<{ type: string; payload: Json }>('SELECT type, payload FROM "OutboxEvent" WHERE subject = $1 ORDER BY "occurredAt", id', [subject])

/** A made-up EU jacket scale with body measures, and a letter scale. */
const EU = {
  code: 'eu-46-58',
  name: 'EU 46-58 (made up)',
  sizes: ['46', '48', '50', '52', '54', '56', '58'].map((code, index) => ({
    code,
    label: index === 3 ? '52 (L)' : undefined,
    bodyMeasures: { chest: { min: String(92 + index * 4), max: String(95 + index * 4), unit: 'cm' } },
  })),
}

let euScale: Json
let jacket: Json

beforeAll(async () => {
  db = await migratedDatabase('styles')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const [tenantId, slug, companies] of [
    [tenantA, 'styles-a', [companyA1, companyA2]],
    [tenantB, 'styles-b', []],
  ] as const) {
    await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenantId, slug])
    for (const [index, companyId] of companies.entries()) {
      await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [companyId, tenantId, `${slug}-${index + 1}`])
    }
  }
  await admin(
    `INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, status) VALUES
       ($1, $3, 'BRAND-1', 'ORGANISATION', 'Marchio Esempio S.r.l.', '{CUSTOMER,BRAND}', 'ACTIVE'),
       ($2, $3, 'CUST-1', 'ORGANISATION', 'Cliente Esempio S.p.A.', '{CUSTOMER}', 'ACTIVE')`,
    [brand, customer, tenantA],
  )
  await admin(`INSERT INTO "Colour" (id, "tenantId", code, name, hex) VALUES ($1, $3, 'BLK', 'Black', '#111111'), ($2, $3, 'RED', 'Red', '#B00020')`, [blackLibrary, redLibrary, tenantA])
  await admin(
    `INSERT INTO "MeasurementTemplate" (id, "tenantId", code, name, "productType") VALUES ($1, $3, 'JACKET', 'Jacket measures', 'JACKET'), ($2, $3, 'GLOVES', 'Glove measures', 'GLOVES')`,
    [jacketTemplate, glovesTemplate, tenantA],
  )
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the size scale library (PRD-047)', () => {
  it('creates a scale with its ordered sizes and body measures', async () => {
    euScale = (await ok('maker', 'POST', '/product/size-scales', EU, 201)).scale
    expect(euScale).toMatchObject({ code: 'EU-46-58', companyId: null, codes: ['46', '48', '50', '52', '54', '56', '58'], styleCount: 0, status: 'ACTIVE', version: 1, measureUnits: { chest: 'cm' } })
    expect(euScale.sizes[3]).toMatchObject({ code: '52', label: '52 (L)', seq: 4, bodyMeasures: { chest: { min: '104', max: '107', unit: 'cm' } }, inUse: false })
    expect((await eventsOf(euScale.id)).map((event) => event.type)).toEqual(['size_scale.created'])
  })

  it('refuses a size code twice, the SKU separator in a code, and two units for one point', async () => {
    const twice = await refused('maker', 'POST', '/product/size-scales', { code: 'X1', name: 'x', sizes: [{ code: 'S' }, { code: 's' }] }, 400)
    expect(twice.issues).toMatchObject([{ path: 'body/sizes/1/code', message: 'The scale has size S already.' }])
    expect((await refused('maker', 'POST', '/product/size-scales', { code: 'X2', name: 'x', sizes: [{ code: 'S-M' }] }, 400)).code).toBe('validation_failed')
    const units = await refused('maker', 'POST', '/product/size-scales', { code: 'X3', name: 'x', sizes: [{ code: 'S', bodyMeasures: { chest: { min: '90', max: '94', unit: 'cm' } } }, { code: 'M', bodyMeasures: { chest: { min: '38', max: '40', unit: 'in' } } }] }, 400)
    expect(units.issues).toMatchObject([{ path: 'body/sizes/1/bodyMeasures/chest/unit', message: 'The scale measures chest in cm: use cm in every size.' }])
    expect((await refused('maker', 'POST', '/product/size-scales', { ...EU, name: 'Again' }, 409)).message).toBe('The size scale code EU-46-58 is taken.')
  })

  it('the usual body measures: written in one press where they are for every size, said until somebody looked at them, and taken back', async () => {
    const path = (id: string) => `/product/size-scales/${id}`
    const made = (await ok('maker', 'POST', '/product/size-scales', { code: 'USUAL-1', name: 'Usual', sizes: [{ code: '50', bodyMeasures: { chest: { min: '99', max: '103', unit: 'cm' } } }, { code: '52' }] }, 201)).scale
    expect(made.usualMeasures).toBe(false)
    const filled = (await ok('maker', 'PATCH', path(made.id), { version: made.version, usualMeasures: 'FILL_IN' })).scale
    // What somebody wrote stays; the size without any gets the usual ones.
    expect(filled.usualMeasures).toBe(true)
    expect(filled.sizes.map((size: { bodyMeasures: { chest: { min: string } } }) => size.bodyMeasures.chest.min)).toEqual(['99', '102'])
    const right = (await ok('maker', 'PATCH', path(made.id), { version: filled.version, usualMeasures: 'ARE_RIGHT' })).scale
    expect(right.usualMeasures).toBe(false)
    expect((await ok('maker', 'PATCH', path(made.id), { version: right.version, usualMeasures: 'TO_CHECK' })).scale.usualMeasures).toBe(true)
    // Its own numbers in the last size that said the usual ones: the list is the maker's, and nothing of it waits any more.
    const listed = (await ok('maker', 'GET', path(made.id))).scale
    const last = (await ok('maker', 'PATCH', `${path(made.id)}/sizes/${listed.sizes[1].id}`, { version: listed.sizes[1].version, bodyMeasures: { chest: { min: '88', max: '92', unit: 'cm' } } })).scale
    expect(last.usualMeasures).toBe(false)
    // A list with a size these numbers are not for is the maker's own: nothing of it is filled.
    const own = (await ok('maker', 'POST', '/product/size-scales', { code: 'USUAL-2', name: 'Own', sizes: [{ code: '38' }, { code: '50' }] }, 201)).scale
    await refused('maker', 'PATCH', path(own.id), { version: own.version, usualMeasures: 'FILL_IN' }, 409)
    expect((await ok('maker', 'GET', path(own.id))).scale.sizes.every((size: { bodyMeasures: unknown }) => size.bodyMeasures === null)).toBe(true)
    // A measure with one end only is refused, and the end that is missing is named.
    const half = await refused('maker', 'POST', '/product/size-scales', { code: 'USUAL-3', name: 'Half', sizes: [{ code: '50', bodyMeasures: { chest: { min: '98', max: null, unit: 'cm' } } }] }, 400)
    expect(half.issues.map((issue: { path: string }) => issue.path)).toEqual(['body/sizes/0/bodyMeasures/chest/max'])
    // Put away: the lists below are the ones of the other tests.
    for (const id of [made.id, own.id]) await ok('maker', 'POST', `${path(id)}/archive`, { version: (await ok('maker', 'GET', path(id))).scale.version })
  })

  it('edits an unused scale freely: code, order, size codes', async () => {
    const letters = (await ok('maker', 'POST', '/product/size-scales', { code: 'LT', name: 'Letters', sizes: [{ code: 'M' }, { code: 'S' }, { code: 'L' }] }, 201)).scale
    const renamed = (await ok('maker', 'PATCH', `/product/size-scales/${letters.id}`, { version: 1, code: 'LETTERS', name: 'Letters S-L' })).scale
    expect(renamed).toMatchObject({ code: 'LETTERS', name: 'Letters S-L', version: 2 })
    const ordered = (await ok('maker', 'PUT', `/product/size-scales/${letters.id}/order`, { version: 2, codes: ['S', 'M', 'L'] })).scale
    expect(ordered.codes).toEqual(['S', 'M', 'L'])
    expect((await refused('maker', 'PUT', `/product/size-scales/${letters.id}/order`, { version: 3, codes: ['S', 'M'] }, 400)).issues).toMatchObject([{ path: 'body/codes', message: 'List every size of the scale once; missing: L.' }])
    const large = ordered.sizes.find((size: Json) => size.code === 'L')
    const xl = (await ok('maker', 'PATCH', `/product/size-scales/${letters.id}/sizes/${large.id}`, { version: large.version, code: 'xl', label: 'Extra large' })).scale
    expect(xl.codes).toEqual(['S', 'M', 'XL'])
    expect((await historyOf('Size', large.id)).map((entry) => entry.action)).toEqual(['product.styles.updateSize', 'product.styles.createScale'])
  })
})

describe('a style with 2 colourways x 3 sizes (PRD-001, PRD-004, PRD-005, PRD-048)', () => {
  it('creates the style with its colourways and range, then generates 6 SKUs, each unique', async () => {
    jacket = (
      await ok(
        'maker',
        'POST',
        '/product/styles',
        {
          code: 'gt-jkt-01',
          name: 'Giacca touring (made up)',
          nameI18n: { it: 'Giacca touring', en: 'Touring jacket' },
          productType: 'JACKET',
          season: 'FW27',
          brandPartyId: brand,
          sizeScaleId: euScale.id,
          sizes: ['54', '50', '52'],
          baseSize: '52',
          ppeCategory: 'CATEGORY_II',
          ppeStandard: 'en 17092-4:2020',
          colourways: [
            { code: 'blk', name: 'Black', colourId: blackLibrary, description: 'Black leather, grey lining.' },
            { code: 'RED', name: 'Red', colourId: redLibrary },
          ],
        },
        201,
      )
    ).style
    expect(jacket).toMatchObject({
      code: 'GT-JKT-01',
      status: 'DRAFT',
      sizes: ['50', '52', '54'],
      baseSize: '52',
      ppeStandard: 'EN 17092-4:2020',
      ppeClass: 'A',
      tracking: 'LOT',
      brand: { id: brand, code: 'BRAND-1', name: 'Marchio Esempio S.r.l.' },
      sizeScale: { id: euScale.id, code: 'EU-46-58' },
      colourwayCount: 2,
      skuCount: 0,
      revisionState: 'NONE',
      matrix: { generated: false, missing: 6 },
    })
    expect(jacket.range.map((size: Json) => [size.code, size.label])).toEqual([['50', null], ['52', '52 (L)'], ['54', null]])
    expect(jacket.colourways.map((colourway: Json) => [colourway.code, colourway.colour?.hex])).toEqual([['BLK', '#111111'], ['RED', '#B00020']])
    expect(jacket.warnings.map((warning: Json) => warning.code)).toEqual(['SKUS_MISSING'])

    const preview = await ok('maker', 'POST', `/product/styles/${jacket.id}/skus/generate`, { dryRun: true })
    expect(preview.skus).toHaveLength(6)
    expect(await admin('SELECT id FROM "Variant" WHERE "styleId" = $1', [jacket.id])).toEqual([])

    const generated = await ok('maker', 'POST', `/product/styles/${jacket.id}/skus/generate`, {})
    expect(generated.skus.map((entry: Json) => entry.sku)).toEqual(['GT-JKT-01-BLK-50', 'GT-JKT-01-BLK-52', 'GT-JKT-01-BLK-54', 'GT-JKT-01-RED-50', 'GT-JKT-01-RED-52', 'GT-JKT-01-RED-54'])
    jacket = generated.style
    expect(jacket).toMatchObject({ skuCount: 6, matrix: { generated: true, missing: 0 }, warnings: [] })
    expect(jacket.matrix.rows[1].cells.map((cell: Json) => cell.sku.sku)).toEqual(['GT-JKT-01-RED-50', 'GT-JKT-01-RED-52', 'GT-JKT-01-RED-54'])
    expect(jacket.colourways.map((colourway: Json) => [colourway.offeredSizes, colourway.inUse])).toEqual([[['50', '52', '54'], true], [['50', '52', '54'], true]])
    const rows = await admin<{ sku: string }>('SELECT sku FROM "Variant" WHERE "styleId" = $1', [jacket.id])
    expect(new Set(rows.map((row) => row.sku)).size).toBe(6)
    // Generating again makes nothing.
    expect((await ok('maker', 'POST', `/product/styles/${jacket.id}/skus/generate`, {})).skus).toEqual([])
    expect((await eventsOf(jacket.id)).map((event) => event.type)).toEqual(['style.created', 'style.skus_changed'])
    expect((await eventsOf(jacket.id))[1]!.payload).toEqual({ styleId: jacket.id, code: 'GT-JKT-01', created: 6, archived: 0, restored: 0, updated: 0 })
    expect((await historyOf('Variant', jacket.skus[0].id))[0]).toMatchObject({ action: 'product.styles.generateSkus', after: { sku: 'GT-JKT-01-BLK-50', size: '50', status: 'ACTIVE' } })
    // The scale is in use now.
    expect((await ok('viewer', 'GET', `/product/size-scales/${euScale.id}`)).scale).toMatchObject({ styleCount: 1 })
  })

  it('creates a style with its SKUs at once when asked', async () => {
    const trousers = (
      await ok('maker', 'POST', '/product/styles', { code: 'GT-TRS-01', name: 'Pantaloni (made up)', productType: 'TROUSERS', sizeScaleId: euScale.id, sizes: ['50', '52'], colourways: [{ code: 'BLK', name: 'Black' }], generateSkus: true }, 201)
    ).style
    expect(trousers.skus.map((entry: Json) => entry.sku)).toEqual(['GT-TRS-01-BLK-50', 'GT-TRS-01-BLK-52'])
    // Nobody said if they protect their rider: not said yet, kept closed; and no list of a category names them.
    expect(trousers).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false, ppeStandard: null, tracking: 'LOT' })
  })

  it('refuses sizes outside the scale, a base size outside the range, a wrong PPE class, a non-brand and a template of another type', async () => {
    const base = { code: 'GT-BAD-1', name: 'x', productType: 'JACKET', sizeScaleId: euScale.id }
    expect((await refused('maker', 'POST', '/product/styles', { ...base, sizes: ['50', '60'] }, 400)).issues).toMatchObject([{ path: 'body/sizes/1', message: "The style's size scale has no size 60." }])
    expect((await refused('maker', 'POST', '/product/styles', { ...base, sizes: ['50'], baseSize: '52' }, 400)).issues).toMatchObject([{ path: 'body/baseSize', message: 'The base size is one of the range: 50.' }])
    expect((await refused('maker', 'POST', '/product/styles', { ...base, ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-3:2020', ppeClass: 'A' }, 400)).issues).toMatchObject([{ path: 'body/ppeClass', message: 'EN 17092-3:2020 is class AA.' }])
    expect((await refused('maker', 'POST', '/product/styles', { ...base, brandPartyId: customer }, 400)).issues).toMatchObject([{ path: 'body/brandPartyId', message: 'This party is not a brand (give it the BRAND role first).' }])
    expect((await refused('maker', 'POST', '/product/styles', { ...base, mtmAllowed: true, measurementTemplateId: glovesTemplate }, 400)).issues).toMatchObject([
      { path: 'body/measurementTemplateId', message: 'This measurement template is for gloves, not jacket.' },
    ])
    expect((await refused('maker', 'POST', '/product/styles', { ...base, colourways: [{ code: 'BLK-1', name: 'x' }] }, 400)).code).toBe('validation_failed')
    expect((await refused('maker', 'POST', '/product/styles', { ...base, code: 'gt-jkt-01' }, 409)).message).toBe('The style code GT-JKT-01 is taken.')
    expect(await admin('SELECT code FROM "Style" WHERE code = $1', ['GT-BAD-1'])).toEqual([])
  })

  it('moves the SKUs with the range: a new size gets them, a size taken out has them archived, never deleted', async () => {
    const wider = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, sizes: ['50', '52', '54', '56'] })).style
    expect(wider.skus.filter((entry: Json) => entry.size === '56').map((entry: Json) => entry.sku)).toEqual(['GT-JKT-01-BLK-56', 'GT-JKT-01-RED-56'])
    expect(wider.skuCount).toBe(8)
    const narrower = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: wider.version, sizes: ['50', '52', '56'] })).style
    expect(narrower.skuCount).toBe(6)
    expect(narrower.skus.filter((entry: Json) => entry.size === '54').map((entry: Json) => [entry.status, entry.offered])).toEqual([['ARCHIVED', false], ['ARCHIVED', false]])
    expect(await admin('SELECT count(*)::int AS n FROM "Variant" WHERE "styleId" = $1', [jacket.id])).toEqual([{ n: 8 }])
    const back = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: narrower.version, sizes: ['50', '52', '54', '56'] })).style
    expect(back.skus.filter((entry: Json) => entry.size === '54').map((entry: Json) => entry.status)).toEqual(['ACTIVE', 'ACTIVE'])
    expect(back.skuCount).toBe(8)
    const [entry] = (await historyOf('Style', jacket.id)).filter((row) => row.action === 'product.styles.update' && row.after.skus)
    expect(entry.after.skus).toEqual({ created: [], archived: [], restored: ['GT-JKT-01-BLK-54', 'GT-JKT-01-RED-54'] })
    // The base size cannot leave the range while it is the base size.
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: back.version, sizes: ['50', '54'] }, 400)).issues[0].path).toBe('body/baseSize')
    jacket = back
  })

  it('keeps the code and the scale of a style with SKUs', async () => {
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, code: 'GT-JKT-99' }, 409)).message).toBe('The style has SKUs, which start with its code: its code stays GT-JKT-01.')
    const letters = (await ok('viewer', 'GET', '/product/size-scales?q=LETTERS')).scales[0]
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, sizeScaleId: letters.id, sizes: ['S'], baseSize: 'S' }, 409)).message).toBe(
      'The style has SKUs in sizes of its scale: its size scale stays.',
    )
  })
})

describe('colourways (PRD-004) and SKU cells (PRD-005)', () => {
  it('adds a colourway with its SKUs in the range, archives it (its SKUs off) and restores it', async () => {
    const added = (await ok('maker', 'POST', `/product/styles/${jacket.id}/colourways`, { code: 'wht', name: 'White' }, 201)).style
    const white = added.colourways.find((colourway: Json) => colourway.code === 'WHT')
    expect(added.skus.filter((entry: Json) => entry.colourwayId === white.id).map((entry: Json) => entry.sku)).toEqual(['GT-JKT-01-WHT-50', 'GT-JKT-01-WHT-52', 'GT-JKT-01-WHT-54', 'GT-JKT-01-WHT-56'])
    expect(added.version).toBe(jacket.version)
    expect((await refused('maker', 'POST', `/product/styles/${jacket.id}/colourways`, { code: 'WHT', name: 'White' }, 409)).message).toBe('The style has colourway WHT already.')

    const archived = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/colourways/${white.id}`, { version: white.version, status: 'ARCHIVED' })).style
    expect(archived.skus.filter((entry: Json) => entry.colourwayId === white.id).map((entry: Json) => entry.status)).toEqual(['ARCHIVED', 'ARCHIVED', 'ARCHIVED', 'ARCHIVED'])
    expect(archived.matrix.rows.find((row: Json) => row.code === 'WHT').cells.every((cell: Json) => !cell.offered)).toBe(true)
    expect((await refused('maker', 'POST', `/product/styles/${jacket.id}/colourways`, { code: 'WHT', name: 'White' }, 409)).message).toBe('The style had colourway WHT; restore it instead.')
    const restored = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/colourways/${white.id}`, { version: white.version + 1, status: 'ACTIVE', name: 'Bianco' })).style
    expect(restored.skus.filter((entry: Json) => entry.colourwayId === white.id).every((entry: Json) => entry.status === 'ACTIVE')).toBe(true)
    expect(restored.colourways.find((colourway: Json) => colourway.id === white.id)).toMatchObject({ name: 'Bianco', status: 'ACTIVE', version: white.version + 2 })
    expect((await historyOf('Colourway', white.id)).map((entry) => entry.action)).toEqual(['product.styles.updateColourway', 'product.styles.updateColourway', 'product.styles.addColourway'])
    // Stale version.
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}/colourways/${white.id}`, { version: white.version, name: 'x' }, 409)).issues).toMatchObject([{ path: 'version', message: `The current version is ${white.version + 2}.` }])
    jacket = restored
  })

  it('never changes the code of a used colourway, but does of an unused one', async () => {
    const black = jacket.colourways.find((colourway: Json) => colourway.code === 'BLK')
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}/colourways/${black.id}`, { version: black.version, code: 'NERO' }, 409)).message).toMatch(/^Colourway BLK is in use/)
    const draft = (await ok('maker', 'POST', '/product/styles', { code: 'GT-VST-01', name: 'Gilet (made up)', productType: 'VEST', sizeScaleId: euScale.id, colourways: [{ code: 'GRY', name: 'Grey' }] }, 201)).style
    const grey = draft.colourways[0]
    const renamed = (await ok('maker', 'PATCH', `/product/styles/${draft.id}/colourways/${grey.id}`, { version: grey.version, code: 'ANT', name: 'Anthracite' })).style
    expect(renamed.colourways[0]).toMatchObject({ code: 'ANT', name: 'Anthracite', inUse: false })
  })

  it('switches one cell off and on, only a cell the style offers', async () => {
    const cell = jacket.skus.find((entry: Json) => entry.sku === 'GT-JKT-01-RED-56')
    const off = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${cell.id}`, { version: cell.version, status: 'ARCHIVED' })).style
    expect(off.skus.find((entry: Json) => entry.id === cell.id)).toMatchObject({ status: 'ARCHIVED', offered: true })
    expect(off.colourways.find((colourway: Json) => colourway.code === 'RED').offeredSizes).toEqual(['50', '52', '54'])
    // A cell switched off stays off when the SKUs are generated again.
    expect((await ok('maker', 'POST', `/product/styles/${jacket.id}/skus/generate`, {})).skus).toEqual([])
    const on = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${cell.id}`, { version: cell.version + 1, status: 'ACTIVE' })).style
    expect(on.skus.find((entry: Json) => entry.id === cell.id).status).toBe('ACTIVE')
    // A size out of the range: its SKU stays off.
    const narrowed = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: on.version, sizes: ['50', '52', '54'] })).style
    const outside = narrowed.skus.find((entry: Json) => entry.sku === 'GT-JKT-01-BLK-56')
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${outside.id}`, { version: outside.version, status: 'ACTIVE' }, 409)).code).toBe('invalid_state')
    jacket = narrowed
  })

  it('sets a GTIN with its check digit, in one canonical form, once in the tenant', async () => {
    const [first, second] = jacket.skus.filter((entry: Json) => entry.status === 'ACTIVE')
    const wrong = await refused('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${first.id}`, { version: first.version, gtin: '2001234567891' }, 400)
    expect(wrong.issues).toMatchObject([{ path: 'body/gtin', message: 'The last digit of the GTIN is not its check digit: it was mistyped.' }])
    const set = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${first.id}`, { version: first.version, gtin: '02001234567893' })).style
    expect(set.skus.find((entry: Json) => entry.id === first.id).gtin).toBe('2001234567893')
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${second.id}`, { version: second.version, gtin: '2001 2345 6789 3' }, 409)).message).toBe(
      `GTIN 2001234567893 is on SKU ${first.sku} already.`,
    )
    const cleared = (await ok('maker', 'PATCH', `/product/styles/${jacket.id}/skus/${first.id}`, { version: first.version + 1, gtin: null })).style
    expect(cleared.skus.find((entry: Json) => entry.id === first.id).gtin).toBeNull()
    const [entry] = await historyOf('Variant', first.id)
    expect(entry).toMatchObject({ action: 'product.styles.updateSku', before: { gtin: '2001234567893' }, after: { gtin: null } })
    jacket = (await ok('maker', 'GET', `/product/styles/${jacket.id}`)).style
  })
})

describe('size codes in use (PRD-047)', () => {
  it('never changes the code of a size a style names, and keeps a used scale in its order; sizes are still added', async () => {
    const scale = (await ok('maker', 'GET', `/product/size-scales/${euScale.id}`)).scale
    const fifty = scale.sizes.find((size: Json) => size.code === '50')
    const fortySix = scale.sizes.find((size: Json) => size.code === '46')
    expect(fifty.inUse).toBe(true)
    expect(fortySix.inUse).toBe(false)
    expect((await refused('maker', 'PATCH', `/product/size-scales/${euScale.id}/sizes/${fifty.id}`, { version: fifty.version, code: '50R' }, 409)).message).toMatch(/^Size 50 is in use/)
    expect((await refused('maker', 'PATCH', `/product/size-scales/${euScale.id}`, { version: scale.version, code: 'EU-NEW' }, 409)).message).toMatch(/use this scale: its code stays EU-46-58\.$/)
    expect((await refused('maker', 'PUT', `/product/size-scales/${euScale.id}/order`, { version: scale.version, codes: [...scale.codes].reverse() }, 409)).message).toMatch(/its order stays/)
    // An unused size of a used scale: its code may change, and its label and measures always.
    const renamed = (await ok('maker', 'PATCH', `/product/size-scales/${euScale.id}/sizes/${fortySix.id}`, { version: fortySix.version, code: '46S', label: 'Slim 46', bodyMeasures: null })).scale
    expect(renamed.sizes[0]).toMatchObject({ code: '46S', label: 'Slim 46', bodyMeasures: null })
    const added = (await ok('maker', 'POST', `/product/size-scales/${euScale.id}/sizes`, { version: renamed.version, before: '46S', sizes: [{ code: '44' }] }, 201)).scale
    expect(added.codes).toEqual(['44', '46S', '48', '50', '52', '54', '56', '58'])
    expect((await refused('maker', 'POST', `/product/size-scales/${euScale.id}/sizes`, { version: added.version, sizes: [{ code: '60', bodyMeasures: { chest: { min: '40', max: '42', unit: 'in' } } }] }, 400)).issues).toMatchObject([
      { path: 'body/sizes/0/bodyMeasures/chest/unit', message: 'The scale measures chest in cm: use cm in every size.' },
    ])
    // An archived size stays in the styles that have it, but is not added to a range.
    const fiftyEight = added.sizes.find((size: Json) => size.code === '58')
    await ok('maker', 'PATCH', `/product/size-scales/${euScale.id}/sizes/${fiftyEight.id}`, { version: fiftyEight.version, status: 'ARCHIVED' })
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, sizes: [...jacket.sizes, '58'] }, 400)).issues).toMatchObject([
      { path: 'body/sizes/3', message: 'Size 58 is archived in the scale: it is no longer added to a range.' },
    ])
    expect((await refused('maker', 'POST', `/product/size-scales/${euScale.id}/sizes`, { version: added.version, sizes: [{ code: '58' }] }, 409)).message).toBe('The scale had size 58; restore it instead.')
  })
})

describe('revisions (A1 §2.5)', () => {
  it('starts a DRAFT revision shell, one at a time', async () => {
    const created = (await ok('maker', 'POST', `/product/styles/${jacket.id}/revisions`, { changeNote: 'First specification' }, 201)).revision
    expect(created).toMatchObject({ revision: 1, status: 'DRAFT', changeNote: 'First specification', releasedAt: null, version: 1, createdById: IDS.maker })
    expect((await refused('maker', 'POST', `/product/styles/${jacket.id}/revisions`, {}, 409)).message).toBe('Version 1 is still a draft: change it, or release or abandon it, before starting another.')
    expect((await ok('viewer', 'GET', `/product/styles/${jacket.id}/revisions`)).revisions.map((entry: Json) => [entry.revision, entry.status])).toEqual([[1, 'DRAFT']])
    const style = (await ok('viewer', 'GET', `/product/styles/${jacket.id}`)).style
    expect(style).toMatchObject({ revisionState: 'DRAFT', completeness: { colourways: true, sizeRange: true, baseSize: true, skus: true, releasedRevision: false } })
    expect((await eventsOf(jacket.id)).at(-1)).toEqual({ type: 'style.revision_created', payload: { styleId: jacket.id, code: 'GT-JKT-01', revisionId: created.id, revision: 1 } })
    // A style is ACTIVE only with a released revision (the release is the BOM step's).
    await admin(`UPDATE "StyleRevision" SET status = 'OBSOLETE' WHERE id = $1`, [created.id])
    const second = (await ok('maker', 'POST', `/product/styles/${jacket.id}/revisions`, {}, 201)).revision
    expect(second.revision).toBe(2)
  })
})

describe('lists, archive, idempotency and the walls', () => {
  it('lists with a search and filters, and pages', async () => {
    const page = async (query: string) => (await ok('viewer', 'GET', `/product/styles${query}`)) as Json
    expect((await page('?q=touring')).styles.map((row: Json) => row.code)).toEqual(['GT-JKT-01'])
    expect((await page('?productType=jacket,vest')).styles.map((row: Json) => row.code)).toEqual(['GT-JKT-01', 'GT-VST-01'])
    expect((await page('?ppeCategory=CATEGORY_II')).styles.map((row: Json) => row.code)).toEqual(['GT-JKT-01'])
    expect((await page(`?brandPartyId=${brand}`)).styles.map((row: Json) => row.code)).toEqual(['GT-JKT-01'])
    expect((await page('?season=fw27')).styles[0]).toMatchObject({ code: 'GT-JKT-01', colourwayCount: 3, skuCount: 9, revisionState: 'DRAFT' })
    const first = await page('?limit=2')
    expect(first.count).toBe(3)
    const second = await page(`?limit=2&cursor=${first.nextCursor}`)
    expect([...first.styles, ...second.styles].map((row: Json) => row.code)).toEqual(['GT-JKT-01', 'GT-TRS-01', 'GT-VST-01'])
    expect(second.nextCursor).toBeNull()
    expect((await call('viewer', 'GET', '/product/styles?productType=SHOES')).statusCode).toBe(400)
    expect((await ok('viewer', 'GET', '/product/size-scales')).scales.map((row: Json) => row.code)).toEqual(['EU-46-58', 'LETTERS'])
  })

  it('lists the styles whose draft revision waits for its release, with the revision numbers on each row (SCR-040)', async () => {
    const page = async (query: string) => (await ok('viewer', 'GET', `/product/styles${query}`)) as Json
    const waiting = await page('?draftRevision=true')
    expect(waiting.styles.map((row: Json) => row.code)).toEqual(['GT-JKT-01'])
    expect(waiting.count).toBe(1)
    // Revision 1 was made obsolete above; revision 2 is the open draft.
    expect(waiting.styles[0]).toMatchObject({ revisionState: 'DRAFT', releasedRevision: null, draftRevision: 2 })
    expect((await page('?draftRevision=false')).styles.map((row: Json) => row.code)).toEqual(['GT-TRS-01', 'GT-VST-01'])
    expect((await page('?draftRevision=false')).styles[0]).toMatchObject({ releasedRevision: null, draftRevision: null })
    expect((await ok('viewer', 'GET', `/product/styles/${jacket.id}`)).style).toMatchObject({ releasedRevision: null, draftRevision: 2 })
    expect((await call('viewer', 'GET', '/product/styles?draftRevision=maybe')).statusCode).toBe(400)
  })

  it('lists the colour library a colourway picks from: active by code, searched, scoped to the tenant', async () => {
    expect((await ok('viewer', 'GET', '/product/colours')).colours).toEqual([
      { id: blackLibrary, companyId: null, code: 'BLK', name: 'Black', hex: '#111111', status: 'ACTIVE' },
      { id: redLibrary, companyId: null, code: 'RED', name: 'Red', hex: '#B00020', status: 'ACTIVE' },
    ])
    expect((await ok('viewer', 'GET', '/product/colours?q=re')).colours.map((row: Json) => row.code)).toEqual(['RED'])
    expect((await ok('otherTenant', 'GET', '/product/colours')).colours).toEqual([])
    expect((await call('materialsOnly', 'GET', '/product/colours')).statusCode).toBe(403)
  })

  it('archives a style out of new use, read only until it is reactivated (PRD-022)', async () => {
    const vest = (await ok('viewer', 'GET', '/product/styles?q=GT-VST-01')).styles[0]
    const archived = (await ok('maker', 'POST', `/product/styles/${vest.id}/archive`, { version: vest.version, reason: 'Dropped from the collection (made up)' })).style
    expect(archived.status).toBe('ARCHIVED')
    expect((await ok('viewer', 'GET', '/product/styles?q=GT-VST-01')).styles).toEqual([])
    expect((await ok('viewer', 'GET', '/product/styles?q=GT-VST-01&status=ALL')).styles).toHaveLength(1)
    expect((await refused('maker', 'PATCH', `/product/styles/${vest.id}`, { version: archived.version, name: 'x' }, 409)).code).toBe('invalid_state')
    expect((await refused('maker', 'POST', `/product/styles/${vest.id}/colourways`, { code: 'X', name: 'x' }, 409)).code).toBe('invalid_state')
    expect((await refused('maker', 'POST', `/product/styles/${vest.id}/revisions`, {}, 409)).message).toBe('This style is archived: reactivate it before starting a version.')
    const back = (await ok('maker', 'POST', `/product/styles/${vest.id}/reactivate`, { version: archived.version })).style
    expect(back).toMatchObject({ status: 'DRAFT', version: archived.version + 1 })
    expect((await refused('maker', 'POST', `/product/styles/${vest.id}/reactivate`, { version: back.version }, 409)).code).toBe('invalid_state')
    const [entry] = (await historyOf('Style', vest.id)).filter((row) => row.action === 'product.styles.archive')
    expect(entry).toMatchObject({ before: { status: 'DRAFT' }, after: { status: 'ARCHIVED' }, reason: 'Dropped from the collection (made up)' })
    // Nothing deletes a style, a colourway or a SKU: the runtime login has no DELETE grant.
    await expect(database.withScope({ audience: 'office', tenantId: tenantA, actorId: IDS.maker! }, (client) => client.variant.deleteMany({ where: { styleId: jacket.id } }))).rejects.toThrow(/permission denied/i)
    expect(await admin('SELECT count(*)::int AS n FROM "Variant" WHERE "styleId" = $1', [jacket.id])).toEqual([{ n: 12 }])
  })

  it('answers a repeated request from its receipt', async () => {
    const body = { code: 'GT-GLV-01', name: 'Guanti (made up)', productType: 'GLOVES', sizeScaleId: euScale.id, ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 13594:2015', ppeClass: '1kp' }
    const key = { 'idempotency-key': `styles-${newId()}` }
    const first = await call('maker', 'POST', '/product/styles', body, key)
    const second = await call('maker', 'POST', '/product/styles', body, key)
    expect(first.statusCode, first.body).toBe(201)
    expect(second.json().style.id).toBe(first.json().style.id)
    expect(first.json().style).toMatchObject({ ppeClass: '1KP', ppeStandard: 'EN 13594:2015' })
    expect(await admin('SELECT id FROM "Style" WHERE code = $1', ['GT-GLV-01'])).toHaveLength(1)
  })

  it('keeps companies and tenants apart, and needs product.styles.*', async () => {
    // A person whose grant reaches company 1 only: its own styles and the tenant-wide ones, nothing of company 2.
    expect((await refused('companyOne', 'POST', '/product/styles', { code: 'C0-1', name: 'x', productType: 'OTHER', sizeScaleId: euScale.id }, 403)).message).toBe('A style for every company is changed only by a role over every company.')
    const own = (await ok('companyOne', 'POST', '/product/styles', { code: 'C1-1', name: 'x', productType: 'OTHER', sizeScaleId: euScale.id, companyId: companyA1 }, 201)).style
    const other = (await ok('maker', 'POST', '/product/styles', { code: 'C2-1', name: 'x', productType: 'OTHER', sizeScaleId: euScale.id, companyId: companyA2 }, 201)).style
    expect(own.companyId).toBe(companyA1)
    expect((await call('companyOne', 'GET', `/product/styles/${other.id}`)).statusCode).toBe(404)
    expect((await call('companyOne', 'PATCH', `/product/styles/${other.id}`, { version: 1, name: 'y' })).statusCode).toBe(404)
    expect((await refused('companyOne', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, name: 'y' }, 403)).message).toBe('A style for every company is changed only by a role over every company.')
    const codes = (await ok('companyOne', 'GET', '/product/styles?limit=200&status=ALL')).styles.map((row: Json) => row.code)
    expect(codes).toContain('C1-1')
    expect(codes).toContain('GT-JKT-01')
    expect(codes).not.toContain('C2-1')
    // A company-2 scale is not for a company-1 style.
    const scale2 = (await ok('maker', 'POST', '/product/size-scales', { code: 'C2-SC', name: 'x', companyId: companyA2, sizes: [{ code: 'U' }] }, 201)).scale
    expect((await refused('maker', 'POST', '/product/styles', { code: 'C1-2', name: 'x', productType: 'OTHER', sizeScaleId: scale2.id, sizes: ['U'], companyId: companyA1 }, 400)).issues).toMatchObject([
      { path: 'body/sizeScaleId', message: "This size scale belongs to another company than the style's." },
    ])
    expect((await call('companyOne', 'GET', `/product/size-scales/${scale2.id}`)).statusCode).toBe(404)

    // Another tenant sees none of it; the same codes are free there.
    expect((await call('otherTenant', 'GET', `/product/styles/${jacket.id}`)).statusCode).toBe(404)
    expect((await call('otherTenant', 'GET', `/product/size-scales/${euScale.id}`)).statusCode).toBe(404)
    expect((await call('otherTenant', 'PATCH', `/product/styles/${jacket.id}/skus/${jacket.skus[0].id}`, { version: 1, gtin: null })).statusCode).toBe(404)
    expect(await ok('otherTenant', 'GET', '/product/styles')).toMatchObject({ styles: [], count: 0 })
    const theirScale = (await ok('otherTenant', 'POST', '/product/size-scales', EU, 201)).scale
    expect((await refused('otherTenant', 'POST', '/product/styles', { code: 'GT-JKT-01', name: 'x', productType: 'JACKET', sizeScaleId: euScale.id }, 400)).issues).toMatchObject([{ path: 'body/sizeScaleId', message: 'No such size scale.' }])
    const theirs = (await ok('otherTenant', 'POST', '/product/styles', { code: 'GT-JKT-01', name: 'x', productType: 'JACKET', sizeScaleId: theirScale.id, sizes: ['50'], colourways: [{ code: 'BLK', name: 'Black' }], generateSkus: true }, 201)).style
    expect(theirs.skus.map((entry: Json) => entry.sku)).toEqual(['GT-JKT-01-BLK-50'])

    // Without product.styles.* nothing is reached.
    expect((await call('materialsOnly', 'GET', '/product/styles')).statusCode).toBe(403)
    expect((await call('materialsOnly', 'POST', '/product/size-scales', EU)).statusCode).toBe(403)
    expect((await call('viewer', 'POST', '/product/styles', { code: 'V-1', name: 'x', productType: 'OTHER', sizeScaleId: euScale.id })).statusCode).toBe(403)
  })

  // F-CT-S1 (customer terms lane, S1 — Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand").
  it("forCustomer lists our own styles and that customer's only; a person limited to A asking for B gets 404", async () => {
    const brandTwo = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, status) VALUES ($1, $2, 'BRAND-2', 'ORGANISATION', 'Secondo Marchio Esempio S.r.l.', '{CUSTOMER,BRAND}', 'ACTIVE')`, [brandTwo, tenantA])
    await ok('maker', 'POST', '/product/styles', { code: 'B2-JKT-01', name: 'Second brand jacket (made up)', productType: 'JACKET', sizeScaleId: euScale.id, brandPartyId: brandTwo }, 201)
    const codesFor = async (session: string, customerId: string): Promise<string[]> => (await ok(session, 'GET', `/product/styles?forCustomer=${customerId}&status=ALL&limit=200`)).styles.map((row: Json) => row.code)
    // Without the filter a reader of every brand meets both brands' jackets.
    const every = (await ok('customers', 'GET', '/product/styles?status=ALL&limit=200')).styles.map((row: Json) => row.code)
    expect(every).toEqual(expect.arrayContaining(['GT-JKT-01', 'B2-JKT-01', 'GT-TRS-01']))
    // The brand's requirement: its own jacket and our own collection, never the second brand's.
    const forBrand = await codesFor('customers', brand)
    expect(forBrand).toEqual(expect.arrayContaining(['GT-JKT-01', 'GT-TRS-01']))
    expect(forBrand).not.toContain('B2-JKT-01')
    const forBrandTwo = await codesFor('customers', brandTwo)
    expect(forBrandTwo).toEqual(expect.arrayContaining(['B2-JKT-01', 'GT-TRS-01']))
    expect(forBrandTwo).not.toContain('GT-JKT-01')
    // A customer with no styles of its own: our own collection only.
    const forCustomer = await codesFor('customers', customer)
    expect(forCustomer).toContain('GT-TRS-01')
    expect(forCustomer).not.toContain('GT-JKT-01')
    expect(forCustomer).not.toContain('B2-JKT-01')
    // The count is the filtered one.
    expect((await ok('customers', 'GET', `/product/styles?forCustomer=${customer}&status=ALL&limit=1`)).count).toBe(forCustomer.length)
    // A person limited to the brand: its own search answers; another customer's is not found, in the words of an unknown one.
    expect(await codesFor('brandOnly', brand)).toEqual(expect.arrayContaining(['GT-JKT-01', 'GT-TRS-01']))
    const other = await call('brandOnly', 'GET', `/product/styles?forCustomer=${brandTwo}`)
    expect(other.statusCode).toBe(404)
    expect(other.json().error.message).toBe('Party not found.')
    expect(other.body).not.toContain('B2-JKT-01')
    expect((await call('brandOnly', 'GET', `/product/styles?forCustomer=${newId()}`)).json().error.message).toBe('Party not found.')
    // Without parties.view no customer is read: no search for one.
    expect((await call('viewer', 'GET', `/product/styles?forCustomer=${brand}`)).statusCode).toBe(404)
    expect((await call('otherTenant', 'GET', `/product/styles?forCustomer=${brand}`)).statusCode).toBe(404)
    expect((await call('customers', 'GET', '/product/styles?forCustomer=not-an-id')).statusCode).toBe(400)
    // s2-lines-tabs (D7): one style as a customer's order may take it: no colour (nor its SKUs) made for another customer.
    const range = (await ok('customers', 'GET', '/product/styles?q=GT-TRS-01&status=ALL')).styles[0] as Json
    const [theirs, everyones] = [newId(), newId()]
    for (const [id, code, party] of [[theirs, 'B2-TEAL', brandTwo], [everyones, 'SAND-D7', null]] as const) await admin(`INSERT INTO "Colourway" (id, "tenantId", "styleId", code, name, status, "brandPartyId", "updatedAt") VALUES ($1, $2, $3, $4, $4, 'ACTIVE', $5, now())`, [id, tenantA, range.id, code, party])
    const coloursFor = async (query: string) => ((await ok('customers', 'GET', `/product/styles/${range.id}${query}`)).style.colourways as Json[]).map((row) => row.id as string)
    expect(await coloursFor('')).toEqual(expect.arrayContaining([theirs, everyones]))
    expect(await coloursFor(`?forCustomer=${brandTwo}`)).toEqual(expect.arrayContaining([theirs, everyones]))
    const others = await ok('customers', 'GET', `/product/styles/${range.id}?forCustomer=${brand}`)
    expect((others.style.colourways as Json[]).map((row) => row.id)).toContain(everyones)
    expect(JSON.stringify(others)).not.toContain('B2-TEAL')
    const second = (await ok('customers', 'GET', '/product/styles?q=B2-JKT-01&status=ALL')).styles[0] as Json
    expect((await call('customers', 'GET', `/product/styles/${second.id}?forCustomer=${brand}`)).statusCode).toBe(404)
    expect((await call('brandOnly', 'GET', `/product/styles/${range.id}?forCustomer=${brandTwo}`)).statusCode).toBe(404)
  })

  // gh-s4 (glitch hunt ST-1, B-PR-10 on the writes): a person limited to one brand made, re-branded or copied a product into ANOTHER
  // brand (whose portal then served it), since only the right over the company was asked. Now refused in the words of an unknown brand.
  it('a person limited to one brand makes, re-brands or copies no product into another brand, nor out of its brand (ST-1)', async () => {
    const brandThree = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, status) VALUES ($1, $2, 'BRAND-3', 'ORGANISATION', 'Terzo Marchio Esempio S.r.l.', '{CUSTOMER,BRAND}', 'ACTIVE')`, [brandThree, tenantA])
    const unknownBrand = [{ path: 'body/brandPartyId', message: 'No such brand.' }]
    const jacketOf = (code: string, brandPartyId: string | null) => ({ code, name: 'Brand jacket (made up)', productType: 'JACKET', sizeScaleId: euScale.id, brandPartyId })
    // Its own brand: made.
    const made = (await ok('brandMaker', 'POST', '/product/styles', jacketOf('BM-JKT-01', brand), 201)).style
    expect(made.brand.id).toBe(brand)
    // Another brand: refused as an unknown one, nothing made.
    expect((await refused('brandMaker', 'POST', '/product/styles', jacketOf('BM-JKT-02', brandThree), 400)).issues).toMatchObject(unknownBrand)
    expect(await admin('SELECT id FROM "Style" WHERE code = $1', ['BM-JKT-02'])).toEqual([])
    // Given to another brand, or taken out of its brand (every customer's people would see it): refused.
    expect((await refused('brandMaker', 'PATCH', `/product/styles/${made.id}`, { version: made.version, brandPartyId: brandThree }, 400)).issues).toMatchObject(unknownBrand)
    expect((await refused('brandMaker', 'PATCH', `/product/styles/${made.id}`, { version: made.version, brandPartyId: null }, 400)).issues).toMatchObject([
      { path: 'body/brandPartyId', message: "A product without a brand is seen by every customer's people: only a role over every customer takes a product out of its brand." },
    ])
    // Copied into another brand, or out of its brand: refused, nothing made.
    expect((await refused('brandMaker', 'POST', `/product/styles/${made.id}/duplicate`, { code: 'BM-JKT-03', name: 'Copy (made up)', brandPartyId: brandThree }, 400)).issues).toMatchObject(unknownBrand)
    expect((await refused('brandMaker', 'POST', `/product/styles/${made.id}/duplicate`, { code: 'BM-JKT-04', name: 'Copy (made up)', brandPartyId: null }, 400)).issues[0].path).toBe('body/brandPartyId')
    expect(await admin('SELECT id FROM "Style" WHERE code IN ($1, $2)', ['BM-JKT-03', 'BM-JKT-04'])).toEqual([])
    expect(await admin('SELECT "brandPartyId" FROM "Style" WHERE id = $1', [made.id])).toEqual([{ brandPartyId: brand }])
    // A person over every customer still gives it to another brand.
    expect((await ok('maker', 'PATCH', `/product/styles/${made.id}`, { version: made.version, brandPartyId: brandThree })).style.brand.id).toBe(brandThree)
  })

  it('gives a style its record thread (COL-001): its company, and its brand as the party', async () => {
    const posted = await call('maker', 'POST', `/threads/Style/${jacket.id}/notes`, { body: 'Check the knee armour pocket on the sample (made up).' })
    expect(posted.statusCode, posted.body).toBe(201)
    expect(await admin('SELECT "recordType", "companyId", "partyId" FROM "Thread" WHERE "recordId" = $1', [jacket.id])).toEqual([{ recordType: 'Style', companyId: null, partyId: brand }])
    const timeline = await call('maker', 'GET', `/threads/Style/${jacket.id}/timeline`)
    expect(timeline.statusCode, timeline.body).toBe(200)
    // The thread is shared with the brand: the style keeps its brand.
    const current = (await ok('maker', 'GET', `/product/styles/${jacket.id}`)).style
    expect((await refused('maker', 'PATCH', `/product/styles/${jacket.id}`, { version: current.version, brandPartyId: null }, 409)).message).toMatch(/^The style's thread is shared with its brand/)
  })
})

describe('the seed style (packages/factory-db seed/product.ts)', () => {
  it('passes the style rules: a PATCH of it is accepted (EN 17092-3 is class AA), and the seed stays idempotent', async () => {
    const core = await seedCore({ db: database, namespace: 'styles-seed' })
    const seeded = await seedProduct({ db: database, namespace: 'styles-seed' })
    await seedProduct({ db: database, namespace: 'styles-seed' })
    SESSIONS.seeded = { audience: 'office', tenantId: core.tenantId, actorId: core.actorId, grants: [{ permissions: [VIEW, MANAGE], companies: 'all', sites: 'all', parties: 'all' }] }
    const style = (await ok('seeded', 'GET', `/product/styles/${seeded.styleId}`)).style
    expect(style).toMatchObject({ code: 'SEED-JKT-01', ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA', matrix: { generated: true, missing: 0 } })
    const patched = (await ok('seeded', 'PATCH', `/product/styles/${seeded.styleId}`, { version: style.version, name: 'Seed leather jacket (edited)' })).style
    expect(patched).toMatchObject({ name: 'Seed leather jacket (edited)', ppeClass: 'AA', version: style.version + 1 })
  })
})

// fx-7: slow by nature (many board reads and writes / its own seeding), past vitest's 5 s on GitHub's 2-core runner; no assertion changed.
describe('garment numbering per style (Q31): PUT /product/styles/:styleId/garment-tracking', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('is set while nothing was numbered: version-guarded, audited, announced; refused without the permission', async () => {
    const made = (
      await ok('maker', 'POST', '/product/styles', { code: 'GT-NUM-01', name: 'Numbered jacket (made up)', productType: 'JACKET', sizeScaleId: euScale.id, sizes: ['50', '52'], colourways: [{ code: 'BLK', name: 'Black' }] }, 201)
    ).style
    expect(made.garmentTracking).toBe('BATCH')
    const url = `/product/styles/${made.id}/garment-tracking`
    expect((await refused('viewer', 'PUT', url, { version: made.version, tracking: 'SERIAL' }, 403)).code).toBe('forbidden')
    expect((await refused('maker', 'PUT', url, { version: made.version, tracking: 'LOT' }, 400)).issues[0].path).toBe('body/tracking')
    const serial = (await ok('maker', 'PUT', url, { version: made.version, tracking: 'SERIAL' })).style
    expect(serial).toMatchObject({ garmentTracking: 'SERIAL', version: made.version + 1 })
    // An older version is refused; the same choice again writes nothing.
    expect((await refused('maker', 'PUT', url, { version: made.version, tracking: 'BATCH' }, 409)).code).toBe('conflict')
    expect((await ok('maker', 'PUT', url, { version: serial.version, tracking: 'SERIAL' })).style).toMatchObject({ garmentTracking: 'SERIAL', version: serial.version })
    expect((await historyOf('Style', made.id))[0]).toMatchObject({ action: 'product.styles.setGarmentTracking', before: { garmentTracking: 'BATCH' }, after: { garmentTracking: 'SERIAL' } })
    expect((await eventsOf(made.id)).filter((event) => event.type === 'style.updated')).toEqual([{ type: 'style.updated', payload: { styleId: made.id, code: 'GT-NUM-01', fields: ['garmentTracking'] } }])
  })

  it('stays once a work order numbered garments (labels, serials, releases): 409 in words before the database refuses it', async () => {
    const namespace = 'styles-numbered'
    const core = await seedCore({ db: database, namespace })
    await seedPrivacy({ db: database, namespace })
    await seedProduction({ db: database, namespace })
    await seedNumbering({ db: database, namespace })
    await seedFiles({ db: database, namespace })
    const quality = await seedQuality({ db: database, namespace })
    SESSIONS.numbered = { audience: 'office', tenantId: core.tenantId, actorId: core.actorId, grants: [{ permissions: [VIEW, MANAGE], companies: 'all', sites: 'all', parties: 'all' }] }
    const style = (await ok('numbered', 'GET', `/product/styles/${quality.serialStyleId}`)).style
    expect(style).toMatchObject({ code: 'SEED-JKT-03', garmentTracking: 'SERIAL' })
    const refusal = await refused('numbered', 'PUT', `/product/styles/${style.id}/garment-tracking`, { version: style.version, tracking: 'BATCH' }, 409)
    expect(refusal.message).toMatch(/^Style SEED-JKT-03 has work orders with .*serials given.*: its garments stay numbered by serial \(Q31\)\. Another numbering is a new style\.$/)
    expect(await admin('SELECT "garmentTracking"::text AS tracking, version FROM "Style" WHERE id = $1', [style.id])).toEqual([{ tracking: 'SERIAL', version: style.version }])
    // The database holds the same rule for every login.
    await expect(admin(`UPDATE "Style" SET "garmentTracking" = 'BATCH' WHERE id = $1`, [style.id])).rejects.toThrow(/no longer changes \(Q31\)/)
  })

  it('a product with pieces out there stops being protective only by who keeps the declarations, with a reason that is kept; before the first piece riding clothing asks the same, other goods are an edit', async () => {
    const numbered = SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>
    const session = (permissions: Permission[]): SessionContext => ({ ...numbered, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as SessionContext
    SESSIONS.editor = session([VIEW, MANAGE, 'product.styles.editRule.override'])
    SESSIONS.declarer = session([VIEW, MANAGE, 'product.styles.editRule.override', 'compliance.declarations.manage'])
    const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => issue.path)
    const [{ id }] = (await admin(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-03'`, [numbered.tenantId])) as [{ id: string }]
    const now = async () => (await ok('declarer', 'GET', `/product/styles/${id}`)).style
    const style = await now()
    expect(style.ppeCategory).not.toBe('NOT_PPE')
    const none = { ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null }
    expect(paths(await refused('editor', 'PATCH', `/product/styles/${id}`, { version: style.version, ...none }, 409))).toContain('check/PROTECTION_GOES')
    // A step down to category I: no certificate would be asked any more. The same stop, and it says so.
    const down = { ppeCategory: 'CATEGORY_I', ppeStandard: null, ppeClass: null }
    expect(paths(await refused('editor', 'PATCH', `/product/styles/${id}`, { version: style.version, ...down }, 409))).toContain('check/PROTECTION_GOES')
    const lower = await refused('declarer', 'PATCH', `/product/styles/${id}`, { version: style.version, ...down }, 409)
    expect((lower.issues as Json[]).find((issue) => issue.path === 'override/PROTECTION_GOES')!.message).toMatch(/certificate/)
    const asked = await refused('declarer', 'PATCH', `/product/styles/${id}`, { version: style.version, ...none }, 409)
    expect(paths(asked)).toContain('override/PROTECTION_GOES')
    const codes = paths(asked).map((path) => path.replace('override/', ''))
    // The other stops passed, this one not: it is asked still.
    if (codes.length > 1) expect(paths(await refused('declarer', 'PATCH', `/product/styles/${id}`, { version: style.version, ...none, override: { reason: 'Made-up reason, long enough.', codes: codes.filter((code) => code !== 'PROTECTION_GOES') } }, 409))).toContain('override/PROTECTION_GOES')
    const gone = (await ok('declarer', 'PATCH', `/product/styles/${id}`, { version: style.version, ...none, override: { reason: 'It was entered wrongly: it has no protectors (made-up).', codes } })).style
    expect(gone.ppeCategory).toBe('NOT_PPE')
    const [kept] = await admin(`SELECT to_jsonb(a) AS row FROM "AuditLog" a WHERE "recordId" = $1 AND "recordType" = 'Style' ORDER BY "at" DESC, id DESC LIMIT 1`, [id])
    expect(kept!.row).toMatchObject({ before: { ppeCategory: style.ppeCategory }, after: { ppeCategory: 'NOT_PPE' } })
    expect(JSON.stringify(kept!.row)).toContain('It was entered wrongly')
    // Back again: this stop never asks.
    const back = await call('editor', 'PATCH', `/product/styles/${id}`, { version: gone.version, ppeCategory: style.ppeCategory, ppeStandard: style.ppeStandard, ppeClass: style.ppeClass })
    expect(back.body).not.toContain('PROTECTION_GOES')
    // A product nobody made or ordered yet.
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [numbered.tenantId])
    const fresh = (await ok('editor', 'POST', '/product/styles', { code: 'PPE-NEW-01', name: 'New jacket (made up)', productType: 'JACKET', sizeScaleId: scale!.id, sizes: [], ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA' }, 201)).style
    // Sold before this app: no order, no work, no stock, but a paper names it (an entry of the register, planted).
    const entry = newId()
    const planted = async (sql: string, values: unknown[]) => {
      await admin('BEGIN')
      await admin('SET LOCAL session_replication_role = replica')
      const rows = await admin(sql, values)
      await admin('COMMIT')
      return rows
    }
    expect(await planted(`INSERT INTO "PpeRegisterEntry" SELECT (jsonb_populate_record(NULL::"PpeRegisterEntry", to_jsonb(r) || jsonb_build_object('id', $1::text, 'reference', 'TEST-REG-1', 'styleId', $2::text))).* FROM "PpeRegisterEntry" r WHERE r."tenantId" = $3 LIMIT 1 RETURNING id`, [entry, fresh.id, numbered.tenantId])).toHaveLength(1)
    expect(paths(await refused('editor', 'PATCH', `/product/styles/${fresh.id}`, { version: fresh.version, ...none }, 409))).toContain('check/PROTECTION_GOES')
    await planted(`DELETE FROM "PpeRegisterEntry" WHERE id = $1`, [entry])
    // No piece and no paper any more: riding clothing asks all the same, after its "yes" too; a step down as well.
    for (const change of [none, down]) {
      expect(paths(await refused('editor', 'PATCH', `/product/styles/${fresh.id}`, { version: fresh.version, ...change }, 409))).toEqual(['check/PROTECTION_GOES'])
      expect((await refused('declarer', 'PATCH', `/product/styles/${fresh.id}`, { version: fresh.version, ...change }, 409)).message).toContain('These usually protect the rider')
    }
    expect((await ok('declarer', 'PATCH', `/product/styles/${fresh.id}`, { version: fresh.version, ...none, override: { reason: 'A fashion jacket (made up).', codes: ['PROTECTION_GOES'] } })).style.ppeCategory).toBe('NOT_PPE')
    // Harmless goods of which nobody made a piece: an edit.
    const rucksack = (await ok('editor', 'POST', '/product/styles', { code: 'PPE-NEW-02', name: 'Mug (made up)', productType: 'OTHER', sizeScaleId: scale!.id, sizes: [], ppeCategory: 'CATEGORY_II' }, 201)).style
    expect((await ok('editor', 'PATCH', `/product/styles/${rucksack.id}`, { version: rucksack.version, ...none })).style.ppeCategory).toBe('NOT_PPE')
  })

  it('other goods with "no" that become riding clothing: the question is open again, and the same "no" said with it asks the right and a reason', async () => {
    const { tenantId } = SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [tenantId])
    const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => issue.path)
    const goods = async (code: string, ppeCategory = 'NOT_PPE') => (await ok('editor', 'POST', '/product/styles', { code, name: `Mug ${code} (made up)`, productType: 'OTHER', sizeScaleId: scale!.id, sizes: [], ppeCategory }, 201)).style as Json
    const patch = (style: Json, change: object) => ({ version: style.version, ...change })
    const row = async (id: string) => (await admin(`SELECT "ppeCategory"::text AS category, "protectionSaid" AS said, "productType"::text AS type FROM "Style" WHERE id = $1`, [id]))[0]

    // Only the type: nobody is asked, nobody said it for a jacket.
    const first = await goods('TURN-01')
    expect((await ok('editor', 'PATCH', `/product/styles/${first.id}`, patch(first, { productType: 'JACKET' }))).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    const [kept] = await admin(`SELECT to_jsonb(a) AS row FROM "AuditLog" a WHERE "recordId" = $1 AND action = 'product.styles.update'`, [first.id])
    expect((kept!.row as Json).after).toMatchObject({ productType: 'JACKET', protectionSaid: false })

    // With an answer that says less, for the type it becomes: as riding clothing is asked.
    const second = await goods('TURN-02')
    for (const ppeCategory of ['NOT_PPE', 'CATEGORY_I']) {
      expect(paths(await refused('editor', 'PATCH', `/product/styles/${second.id}`, patch(second, { productType: 'VEST', ppeCategory }), 409))).toEqual(['check/PROTECTION_GOES'])
      expect(paths(await refused('declarer', 'PATCH', `/product/styles/${second.id}`, patch(second, { productType: 'VEST', ppeCategory }), 409))).toEqual(['override/PROTECTION_GOES'])
    }
    expect(await row(second.id)).toEqual({ category: 'NOT_PPE', said: true, type: 'OTHER' })
    expect((await ok('declarer', 'PATCH', `/product/styles/${second.id}`, patch(second, { productType: 'VEST', ppeCategory: 'NOT_PPE', override: { reason: 'For staff in a shop (made up).', codes: ['PROTECTION_GOES'] } }))).style).toMatchObject({ ppeCategory: 'NOT_PPE', protectionSaid: true })
    // "Yes" takes nothing away; Category I counts as protective and stays said.
    const third = await goods('TURN-03')
    expect((await ok('editor', 'PATCH', `/product/styles/${third.id}`, patch(third, { productType: 'GLOVES', ppeCategory: 'CATEGORY_II' }))).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: true })
    const fourth = await goods('TURN-04', 'CATEGORY_I')
    expect((await ok('editor', 'PATCH', `/product/styles/${fourth.id}`, patch(fourth, { productType: 'JACKET' }))).style).toMatchObject({ ppeCategory: 'CATEGORY_I', protectionSaid: true })

    // Pieces are out there (it came from the shop): the running work goes on as it began, and the question is open.
    const sold = await goods('TURN-05')
    await admin(`INSERT INTO "AuditLog" SELECT (jsonb_populate_record(NULL::"AuditLog", to_jsonb(a) || jsonb_build_object('id', $1::text, 'action', 'product.styles.commerceImport'))).* FROM "AuditLog" a WHERE a."recordId" = $2 AND a.action = 'product.styles.create'`, [newId(), sold.id])
    await ok('editor', 'PATCH', `/product/styles/${sold.id}`, patch(sold, { productType: 'JACKET' }))
    expect(await row(sold.id)).toEqual({ category: 'NOT_PPE', said: false, type: 'JACKET' })
  })

  it('riding clothing made with "no" from the start asks the right and a reason that is kept; a kind that says "no" says it for no jacket', async () => {
    const { tenantId } = SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [tenantId])
    const body = (code: string, more: object) => ({ code, name: `${code} (made up)`, productType: 'JACKET', sizeScaleId: scale!.id, sizes: [], ...more })
    const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => issue.path)
    for (const ppeCategory of ['NOT_PPE', 'CATEGORY_I']) {
      expect(paths(await refused('editor', 'POST', '/product/styles', body('NO-01', { ppeCategory }), 409))).toEqual(['check/PROTECTION_GOES'])
      expect(paths(await refused('declarer', 'POST', '/product/styles', body('NO-01', { ppeCategory }), 409))).toEqual(['override/PROTECTION_GOES'])
    }
    const reason = 'For walking, not for riding (made up).'
    const made = (await ok('declarer', 'POST', '/product/styles', body('NO-01', { ppeCategory: 'NOT_PPE', override: { reason, codes: ['PROTECTION_GOES'] } }), 201)).style as Json
    expect(made).toMatchObject({ ppeCategory: 'NOT_PPE', protectionSaid: true })
    const [kept] = await admin(`SELECT to_jsonb(a) AS row FROM "AuditLog" a WHERE "recordId" = $1 AND action = 'product.styles.create'`, [made.id])
    expect(JSON.stringify(kept!.row)).toContain(reason)
    // It was said about this one, for its own materials: a copy is not said yet, whoever makes it. A "yes" comes along, and so does the "no" of harmless goods.
    const copyOf = async (source: Json, code: string) => {
      const answer = await ok('editor', 'POST', `/product/styles/${source.id}/duplicate`, { code, name: `Mug ${code} (made up)` }, 201)
      const [row] = await admin(`SELECT "ppeCategory"::text AS category, "protectionSaid" AS said FROM "Style" WHERE "tenantId" = $1 AND code = $2`, [tenantId, code])
      expect(answer).toBeTruthy()
      return row
    }
    expect(await copyOf(made, 'NO-01-COPY')).toEqual({ category: 'CATEGORY_II', said: false })
    const yes = (await ok('editor', 'POST', '/product/styles', body('YES-01', { ppeCategory: 'CATEGORY_II' }), 201)).style as Json
    expect(await copyOf(yes, 'YES-01-COPY')).toEqual({ category: 'CATEGORY_II', said: true })
    const cap = (await ok('editor', 'POST', '/product/styles', body('CAP-01', { name: 'Mug (made up)', productType: 'OTHER', ppeCategory: 'NOT_PPE' }), 201)).style as Json
    expect(await copyOf(cap, 'CAP-01-COPY')).toEqual({ category: 'NOT_PPE', said: true })
    // "Later": a kind that brings "yes" with its standard does not answer for the person, nor does a category beside it.
    const sure = newId()
    await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory", "defaultPpeStandard", "defaultPpeClass", "createdAt", "updatedAt") VALUES ($1, $2, 'KIND-SURE', 'KIND-SURE', 'JACKET', 'CATEGORY_II', 'EN 17092-3:2020', 'AA', now(), now())`, [sure, tenantId])
    const later = { productTypeProfileId: sure, protectionSaid: false }
    for (const [code, more] of [['LATER-01', later], ['LATER-02', { ...later, ppeCategory: 'NOT_PPE' }], ['LATER-03', { ...later, ppeStandard: 'EN 17092-3:2020' }]] as const) {
      expect((await ok('editor', 'POST', '/product/styles', body(code, more), 201)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false, ppeStandard: null, ppeClass: null })
    }
    // Who says nothing about it takes the kind's own word, as before.
    expect((await ok('editor', 'POST', '/product/styles', body('SURE-01', { productTypeProfileId: sure }), 201)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: true, ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA' })
    expect((await refused('editor', 'POST', '/product/styles', body('LATER-04', { protectionSaid: true }), 400)).code).toBe('validation_failed')

    // The factory's own kind of jackets says "no": it is no declaration, so the product is not said yet. A kind of other goods says it for a mug.
    for (const [productType, code, said] of [['JACKET', 'NO-02', { ppeCategory: 'CATEGORY_II', protectionSaid: false }], ['OTHER', 'NO-03', { ppeCategory: 'NOT_PPE', protectionSaid: true }]] as const) {
      const kind = newId()
      await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory", "createdAt", "updatedAt") VALUES ($1, $2, $3, $3, $4::"ProductType", 'NOT_PPE', now(), now())`, [kind, tenantId, `KIND-${code}`, productType])
      expect((await ok('editor', 'POST', '/product/styles', body(code, { name: 'Mug (made up)', productType, productTypeProfileId: kind }), 201)).style).toMatchObject(said)
    }
  })

  it('the name counts as the kind does: a protector or boots among the other goods, and a name that tells nothing, are never "not protective" by the way: one by one, as a copy, by their kind, or by a new name', async () => {
    const { tenantId } = SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [tenantId])
    const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => issue.path)
    const body = (code: string, name: string, more: object = {}) => ({ code, name, productType: 'OTHER', sizeScaleId: scale!.id, sizes: [], ...more })
    const make = async (code: string, name: string, more: object = {}) => (await ok('editor', 'POST', '/product/styles', body(code, name, more), 201)).style as Json
    const none = { ppeCategory: 'NOT_PPE' }
    const why = (reason: string) => ({ override: { reason, codes: ['PROTECTION_GOES'] } })
    const row = async (code: string) => (await admin(`SELECT "ppeCategory"::text AS category, "protectionSaid" AS said FROM "Style" WHERE "tenantId" = $1 AND code = $2`, [tenantId, code]))[0]

    // Made with "no" from the start: the right and a reason, as for a jacket. Goods that are harmless for sure: an edit, as before.
    for (const [index, name] of ['Protettore spalla livello 2', 'Back protector insert', 'Stivali Tour', 'Race Pro 2'].entries()) {
      expect(paths(await refused('editor', 'POST', '/product/styles', body(`NAME-0${index}`, name, none), 409)), name).toEqual(['check/PROTECTION_GOES'])
      expect(paths(await refused('declarer', 'POST', '/product/styles', body(`NAME-0${index}`, name, none), 409)), name).toEqual(['override/PROTECTION_GOES'])
    }
    expect(await make('NAME-MUG', 'Tazza', none)).toMatchObject({ ...none, protectionSaid: true })
    // A kind of other goods that says "no" says it for the mug, not for the protector: that one is not said yet.
    const kind = newId()
    await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory", "createdAt", "updatedAt") VALUES ($1, $2, 'KIND-GOODS', 'KIND-GOODS', 'OTHER', 'NOT_PPE', now(), now())`, [kind, tenantId])
    expect(await make('NAME-10', 'Tazza', { productTypeProfileId: kind })).toMatchObject({ ...none, protectionSaid: true })
    for (const [code, name] of [['NAME-11', 'Protettore spalla'], ['NAME-12', 'Race Pro 2']] as const) expect(await make(code, name, { productTypeProfileId: kind }), name).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    // The kind's own name tells what a silent name does not: a T-shirt; and a pair of boots, also with the kind's "no".
    for (const [code, called, expected] of [['NAME-13', 'T-shirt', { ...none, protectionSaid: true }], ['NAME-14', 'Boots', { ppeCategory: 'CATEGORY_II', protectionSaid: false }]] as const) {
      const own = newId()
      await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'OTHER', 'NOT_PPE', now(), now())`, [own, tenantId, `KIND-${code}`, called])
      expect(await make(code, 'Estate 2027', { productTypeProfileId: own }), called).toMatchObject(expected)
      // The copy keeps its kind, and so what it says.
      const [source] = await admin(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2`, [tenantId, code])
      await ok('editor', 'POST', `/product/styles/${source!.id}/duplicate`, { code: `${code}-C`, name: 'Estate 2028' }, 201)
      expect(await row(`${code}-C`), called).toEqual({ category: expected.ppeCategory, said: expected.protectionSaid })
    }
    // Another kind later: what was said about a T-shirt is no answer for boots, nor for a kind that tells nothing; a mug stays a mug.
    const change = async (code: string, to: string) => {
      const [style] = await admin(`SELECT id, version FROM "Style" WHERE "tenantId" = $1 AND code = $2`, [tenantId, code])
      const [type] = await admin(`SELECT id FROM "ProductTypeProfile" WHERE "tenantId" = $1 AND code = $2`, [tenantId, to])
      await ok('editor', 'PUT', `/product/styles/${style!.id}/type`, { version: style!.version, typeId: type!.id })
      return row(code)
    }
    expect(await change('NAME-13-C', 'KIND-NAME-14')).toEqual({ category: 'CATEGORY_II', said: false })
    expect(await change('NAME-10', 'KIND-NAME-13')).toEqual({ category: 'NOT_PPE', said: true })
    // The kind itself gets another name: the answers that leaned on the old one are open, each with its row in the history; the mug keeps its own.
    await make('NAME-15', 'Estate 2029', { productTypeProfileId: (await admin(`SELECT id FROM "ProductTypeProfile" WHERE "tenantId" = $1 AND code = 'KIND-NAME-13'`, [tenantId]))[0]!.id })
    expect(await row('NAME-15')).toEqual({ category: 'NOT_PPE', said: true })
    const [type] = await admin(`SELECT id, version FROM "ProductTypeProfile" WHERE "tenantId" = $1 AND code = 'KIND-NAME-13'`, [tenantId])
    SESSIONS.settings = { ...(SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>), grants: [{ permissions: [VIEW, MANAGE, 'product.settings.manage'], companies: 'all', sites: 'all', parties: 'all' }] } as SessionContext
    // One that is archived, and one with pieces out there (it came from the shop).
    const [old, sold] = [await make('NAME-16', 'Estate 2030', { productTypeProfileId: type!.id }), await make('NAME-17', 'Estate 2031', { productTypeProfileId: type!.id })]
    await ok('editor', 'POST', `/product/styles/${old.id}/archive`, { version: old.version })
    await admin(`INSERT INTO "AuditLog" SELECT (jsonb_populate_record(NULL::"AuditLog", to_jsonb(a) || jsonb_build_object('id', $1::text, 'action', 'product.styles.commerceImport'))).* FROM "AuditLog" a WHERE a."recordId" = $2 AND a.action = 'product.styles.create'`, [newId(), sold.id])
    await ok('settings', 'PATCH', `/product/types/${type!.id}`, { version: type!.version, name: 'Accessories' })
    for (const code of ['NAME-13', 'NAME-15', 'NAME-16', 'NAME-17']) {
      expect(await row(code), code).toEqual({ category: code === 'NAME-17' ? 'NOT_PPE' : 'CATEGORY_II', said: false })
      expect(await admin(`SELECT a.id FROM "AuditLog" a JOIN "Style" s ON s.id::text = a."recordId"::text WHERE s."tenantId" = $1 AND s.code = $2 AND a.action = 'product.types.update'`, [tenantId, code]), code).toHaveLength(1)
    }
    expect(await row('NAME-10')).toEqual({ category: 'NOT_PPE', said: true })
    // Another kind for one product, or none: the "no" that leaned on it goes too.
    const free = newId()
    await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory", "createdAt", "updatedAt") VALUES ($1, $2, 'KIND-TEE', 'T-shirt', 'OTHER', 'NOT_PPE', now(), now())`, [free, tenantId])
    await make('NAME-18', 'Estate 2032', { productTypeProfileId: free })
    expect([await row('NAME-18'), await change('NAME-18', 'KIND-GOODS')]).toEqual([{ category: 'NOT_PPE', said: true }, { category: 'CATEGORY_II', said: false }])

    // A copy: of goods under the name of a protector, or of a protector that was declared, under any name: it gets its own answer.
    const mug = await make('NAME-20', 'Tazza', none)
    const declared = (await ok('declarer', 'POST', '/product/styles', body('NAME-21', 'Protettore da mostra', { ...none, ...why('A dummy for the shop window (made up).') }), 201)).style as Json
    for (const [source, code, name, said] of [[mug, 'NAME-22', 'Tazza grande', true], [mug, 'NAME-23', 'Protettore ginocchio', false], [declared, 'NAME-24', 'Pezzo da mostra', false]] as const) {
      await ok('editor', 'POST', `/product/styles/${source.id}/duplicate`, { code, name }, 201)
      expect(await row(code), code).toEqual({ category: said ? 'NOT_PPE' : 'CATEGORY_II', said })
    }

    // A new name: the "no" said about a mug is no answer for a protector. Said again with it, it is asked; and so it is for one nobody spoke about.
    const renamed = await make('NAME-30', 'Tazza', none)
    expect((await ok('editor', 'PATCH', `/product/styles/${renamed.id}`, { version: renamed.version, name: 'Tazza blu' })).style).toMatchObject({ ...none, protectionSaid: true })
    const [{ version }] = (await admin(`SELECT version FROM "Style" WHERE id = $1`, [renamed.id])) as [{ version: number }]
    const both = { version, name: 'Protettore gomito', ...none }
    expect(paths(await refused('editor', 'PATCH', `/product/styles/${renamed.id}`, both, 409))).toEqual(['check/PROTECTION_GOES'])
    expect((await ok('editor', 'PATCH', `/product/styles/${renamed.id}`, { version, name: 'Protettore gomito' })).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    const open = await make('NAME-31', 'Ricambio')
    for (const name of ['Paraschiena', 'Ricambio schiena']) {
      const from = name === 'Paraschiena' ? open : await make('NAME-32', 'Paraschiena')
      expect(paths(await refused('editor', 'PATCH', `/product/styles/${from.id}`, { version: from.version, name, ...none }, 409)), name).toEqual(['check/PROTECTION_GOES'])
    }
    // Declared with a reason it stays said, also when its name is written better.
    const better = (await ok('editor', 'PATCH', `/product/styles/${declared.id}`, { version: declared.version, name: 'Protettore da mostra 2' })).style
    expect(better).toMatchObject({ ...none, protectionSaid: true })
  })

  it('a product in work that nobody spoke about yet: a new name is a new name; the answer asks the right and the reason, and no change order', async () => {
    const tenantId = (SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>).tenantId
    const [{ id }] = (await admin(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-03'`, [tenantId])) as [{ id: string }]
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL, "protectionSaid" = false WHERE id = '${id}'; END $$`)
    const numbered = SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>
    SESSIONS.plainDeclarer = { ...numbered, grants: [{ permissions: [VIEW, MANAGE, 'compliance.declarations.manage'], companies: 'all', sites: 'all', parties: 'all' }] } as SessionContext
    const now = async () => (await ok('editor', 'GET', `/product/styles/${id}`)).style as Json
    const named = (await ok('editor', 'PATCH', `/product/styles/${id}`, { version: (await now()).version, name: 'Another name (made up)' })).style
    expect(named).toMatchObject({ name: 'Another name (made up)', ppeCategory: 'NOT_PPE', protectionSaid: false })
    const paths = (error: Json): string[] => (error.issues as Json[]).map((issue) => issue.path)
    const none = { version: named.version, ppeCategory: 'NOT_PPE' }
    expect(paths(await refused('editor', 'PATCH', `/product/styles/${id}`, none, 409))).toEqual(['check/PROTECTION_GOES'])
    expect(paths(await refused('plainDeclarer', 'PATCH', `/product/styles/${id}`, none, 409))).toEqual(['override/PROTECTION_GOES'])
    const said = (await ok('plainDeclarer', 'PATCH', `/product/styles/${id}`, { ...none, override: { reason: 'Cotton only (made up).', codes: ['PROTECTION_GOES'] } })).style
    expect(said).toMatchObject({ ppeCategory: 'NOT_PPE', protectionSaid: true })
  })

  it('a "no" from before the rule, without a reason, about what can protect: one list of them, answered once more; a reason or a "yes" ends it', async () => {
    const tenantId = (SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>).tenantId
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [tenantId])
    const made = async (code: string, name: string) => ((await ok('editor', 'POST', '/product/styles', { code, name, productType: 'OTHER', sizeScaleId: scale!.id, sizes: [] }, 201)).style as Json).id as string
    const [boots, estate, mug] = [await made('OLD-01', 'Race Boots (made up)'), await made('OLD-02', 'Estate Forte (made up)'), await made('OLD-03', 'Mug (made up)')]
    // As such an answer stands in an old database: said, and no reason anywhere.
    const quickNo = (ids: string[]) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL, "protectionSaid" = true WHERE id IN (${ids.map((id) => `'${id}'`).join()}); END $$`)
    await quickNo([boots, estate, mug])
    const list = async () => ((await ok('editor', 'GET', '/product/styles?status=OPEN&f=ppe%3ANO_CAN_PROTECT&limit=200')).styles as Json[]).filter((row) => row.code.startsWith('OLD-')).map((row) => [row.code, row.unsureNo])
    const all = async () => new Map(((await ok('editor', 'GET', '/product/styles?q=OLD-0&limit=200')).styles as Json[]).map((row) => [row.code, row.unsureNo]))
    // The mug is harmless by its name: nobody looks at it again. The row says it too, so the list can ask.
    expect(await list()).toEqual([['OLD-01', true], ['OLD-02', true]])
    expect(await all()).toEqual(new Map([['OLD-01', true], ['OLD-02', true], ['OLD-03', undefined]]))
    // And so does each product's own page.
    const page = async (id: string) => ((await ok('editor', 'GET', `/product/styles/${id}`)).style as Json).unsureNo
    expect([await page(boots), await page(estate), await page(mug)]).toEqual([true, true, undefined])
    const say = (session: string, styleIds: string[], protects: boolean, more: object = {}) => call(session, 'POST', '/product/styles/say-protection', { styleIds, protects, ...more })
    const body = (response: { body: string }): Json => JSON.parse(response.body) as Json
    // The "no" is a declaration now: its right, and a reason. A sure "no" is answered already.
    expect(body(await say('editor', [boots], false)).error.issues.map((issue: Json) => issue.path)).toEqual(['check/PROTECTION_GOES'])
    expect(body(await say('declarer', [boots], false)).error.issues.map((issue: Json) => issue.path)).toEqual(['override/PROTECTION_GOES'])
    expect(body(await say('declarer', [mug], true))).toMatchObject({ said: [], left: [{ because: 'SAID' }] })
    const reason = { override: { reason: 'Rain boots for the garden (made up).', codes: ['PROTECTION_GOES'] } }
    const no = body(await say('declarer', [boots], false, reason))
    expect(no).toMatchObject({ said: [{ code: 'OLD-01' }], left: [] })
    expect(await list()).toEqual([['OLD-02', true]])
    expect(await page(boots)).toBeUndefined()
    // Undo: the first "no" stands again, without its reason, and it is on the list again.
    expect(await ok('declarer', 'POST', '/product/styles/say-protection/undo', { styles: no.said.map(({ id, version }: Json) => ({ id, version })) })).toMatchObject({ open: [], stands: [{ code: 'OLD-01' }], kept: [] })
    expect(await list()).toEqual([['OLD-01', true], ['OLD-02', true]])
    // "Yes": who edits says it. Its Undo opens the question; it never goes back to "not protective" by itself.
    const yes = body(await say('editor', [estate], true))
    expect(yes).toMatchObject({ said: [{ code: 'OLD-02' }], left: [] })
    expect((await ok('editor', 'GET', `/product/styles/${estate}`)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: true })
    expect(await ok('editor', 'POST', '/product/styles/say-protection/undo', { styles: yes.said.map(({ id, version }: Json) => ({ id, version })) })).toMatchObject({ open: [{ code: 'OLD-02' }], stands: [], kept: [] })
    expect((await ok('editor', 'GET', `/product/styles/${estate}`)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    expect(await list()).toEqual([['OLD-01', true]])
    // A reason that was kept on the product's own page counts as well.
    const { version } = (await ok('declarer', 'GET', `/product/styles/${estate}`)).style as Json
    await ok('declarer', 'PATCH', `/product/styles/${estate}`, { version, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null, ...reason })
    expect(await list()).toEqual([['OLD-01', true]])
  })

  it('"does it protect the rider?" is answered for many in one press: running work needs who keeps the declarations and a reason; "Undo" opens the question again', async () => {
    const tenantId = (SESSIONS.numbered! as Extract<SessionContext, { audience: 'office' }>).tenantId
    const [scale] = await admin(`SELECT id FROM "SizeScale" WHERE "tenantId" = $1 LIMIT 1`, [tenantId])
    const silent = async (code: string) => (await ok('editor', 'POST', '/product/styles', { code, name: `Mug ${code} (made up)`, productType: 'OTHER', sizeScaleId: scale!.id, sizes: [] }, 201)).style as Json
    const [tee, polo, cap] = [await silent('ASK-01'), await silent('ASK-02'), await silent('ASK-03')]
    const waiting = async () => (await ok('editor', 'GET', '/product/styles?f=ppe%3ANOT_SAID&limit=200')).styles.map((row: Json) => row.code) as string[]
    expect(tee).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    expect(await waiting()).toEqual(expect.arrayContaining(['ASK-01', 'ASK-02', 'ASK-03']))
    // One that was in work before: kept as not protective, not said.
    const [{ id: worked }] = (await admin(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-03'`, [tenantId])) as [{ id: string }]
    const past = (set: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET ${set} WHERE id = '${worked}'; END $$`)
    await past(`"ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL, "protectionSaid" = false`)
    const say = (session: string, styleIds: string[], protects: boolean, more: object = {}) => call(session, 'POST', '/product/styles/say-protection', { styleIds, protects, ...more })
    const body = (response: { body: string }): Json => JSON.parse(response.body) as Json

    // Who only reads answers nothing.
    expect((await say('viewer', [tee.id], false)).statusCode).toBeGreaterThanOrEqual(403)
    // What nobody can tell from its name is no quick "no", neither for many nor on its own page.
    const dark = (await ok('editor', 'POST', '/product/styles', { code: 'ASK-07', name: 'Race Pro 2 (made up)', productType: 'OTHER', sizeScaleId: scale!.id, sizes: [] }, 201)).style as Json
    expect(body(await say('editor', [dark.id], false)).error.message).toContain('The name does not say if these protect: Race Pro 2 (made up)')
    expect((await refused('editor', 'PATCH', `/product/styles/${dark.id}`, { version: dark.version, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null }, 409)).message).toContain('The name does not say if these protect')
    expect(body(await say('editor', [dark.id], true)).said).toHaveLength(1)
    // Who edits: the two nobody made; the one in work stays open for who keeps the declarations, and is named.
    const first = await say('editor', [tee.id, polo.id, worked], false)
    expect(first.statusCode, first.body).toBe(200)
    expect(body(first).said.map((row: Json) => row.code)).toEqual(['ASK-01', 'ASK-02'])
    expect(body(first).left).toMatchObject([{ id: worked, because: 'DECLARATIONS' }])
    expect((await ok('editor', 'GET', `/product/styles/${tee.id}`)).style).toMatchObject({ ppeCategory: 'NOT_PPE', protectionSaid: true, version: body(first).said[0].version })
    // Alone it is a stop, in words; a second answer changes nothing.
    expect(body(await say('editor', [worked], false)).error.issues.map((issue: Json) => issue.path)).toEqual(['check/PROTECTION_GOES'])
    expect(body(await say('editor', [tee.id], true))).toMatchObject({ said: [], left: [{ id: tee.id, because: 'SAID' }] })

    // Undo: the question is open again, and only for what did not change since.
    const answered = body(first).said.map((row: Json) => ({ id: row.id, version: row.version }))
    await ok('editor', 'PATCH', `/product/styles/${polo.id}`, { version: answered[1].version, name: 'Polo (made up)' })
    expect(await ok('declarer', 'GET', `/product/styles/${tee.id}`)).toBeTruthy()
    const back = await ok('editor', 'POST', '/product/styles/say-protection/undo', { styles: answered })
    expect([back.open.map((row: Json) => row.code), back.kept.map((row: Json) => row.code)]).toEqual([['ASK-01'], ['ASK-02']])
    expect((await ok('editor', 'GET', `/product/styles/${tee.id}`)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: false })
    expect(await refused('editor', 'POST', '/product/styles/say-protection/undo', { styles: answered }, 409)).toBeTruthy()

    // Who keeps the declarations: one reason for the press, kept on every product of it.
    expect(body(await say('declarer', [tee.id, worked], false)).error.issues.map((issue: Json) => issue.path)).toEqual(['override/PROTECTION_GOES'])
    const reason = 'Cotton only, no protector (made up).'
    const both = body(await say('declarer', [tee.id, worked], false, { override: { reason, codes: ['PROTECTION_GOES'] } }))
    expect(both).toMatchObject({ said: [{ code: 'ASK-01' }, { code: 'SEED-JKT-03' }], left: [] })
    const kept = await admin(`SELECT to_jsonb(a) AS row FROM "AuditLog" a WHERE action = 'product.styles.sayProtection' AND "recordId" = $1 ORDER BY "at" DESC, id DESC LIMIT 1`, [worked])
    expect(kept[0]!.row).toMatchObject({ before: { ppeCategory: 'NOT_PPE', protectionSaid: false }, after: { ppeCategory: 'NOT_PPE', protectionSaid: true } })
    expect(JSON.stringify(kept[0]!.row)).toContain(reason)

    // Riding clothing, and what came from the shop (its pieces were sold there): a declaration too, before the first piece here.
    const jacket = (await ok('editor', 'POST', '/product/styles', { code: 'ASK-04', name: 'ASK-04 (made up)', productType: 'JACKET', sizeScaleId: scale!.id, sizes: [] }, 201)).style as Json
    const shop = await silent('ASK-05')
    await admin(`INSERT INTO "AuditLog" (id, "tenantId", at, audience, "actorId", "requestId", action, "recordType", "recordId", after) SELECT gen_random_uuid(), "tenantId", now(), (enum_range(NULL::"AuditAudience"))[1], gen_random_uuid(), 'made-up', 'product.styles.commerceImport', 'Style', id, '{}' FROM "Style" WHERE id = $1`, [shop.id])
    const later = await silent('ASK-06')
    const mixed = await say('editor', [jacket.id, shop.id, later.id], false)
    expect(body(mixed)).toMatchObject({ said: [{ code: 'ASK-06' }], left: [{ code: 'ASK-04', because: 'DECLARATIONS' }, { code: 'ASK-05', because: 'DECLARATIONS' }] })
    // The same on the product's own page.
    expect(((await refused('editor', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, ppeCategory: 'NOT_PPE' }, 409)).issues as Json[]).map((issue) => issue.path)).toEqual(['check/PROTECTION_GOES'])
    expect(((await refused('editor', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, ppeCategory: 'NOT_PPE', productType: 'OTHER' }, 409)).issues as Json[]).map((issue) => issue.path)).toContain('check/PROTECTION_GOES')
    expect(body(await say('declarer', [jacket.id, shop.id], false, { override: { reason, codes: ['PROTECTION_GOES'] } }))).toMatchObject({ said: [{ code: 'ASK-04' }, { code: 'ASK-05' }], left: [] })

    // The last answer is another person's: it is not taken back with one's own Undo.
    SESSIONS.other = { ...(SESSIONS.editor as Extract<SessionContext, { audience: 'office' }>), actorId: newId() }
    const mine = body(mixed).said[0] as Json
    await ok('editor', 'POST', '/product/styles/say-protection/undo', { styles: [{ id: mine.id, version: mine.version }] })
    const theirs = body(await say('other', [later.id], true)).said[0] as Json
    expect((await refused('editor', 'POST', '/product/styles/say-protection/undo', { styles: [{ id: theirs.id, version: theirs.version }] }, 409)).code).toBe('conflict')
    expect((await ok('other', 'POST', '/product/styles/say-protection/undo', { styles: [{ id: theirs.id, version: theirs.version }] })).open).toMatchObject([{ code: 'ASK-06' }])
    await say('editor', [later.id], false)

    // Yes: it stays kept as it was, and nobody is asked again.
    expect(body(await say('editor', [cap.id], true))).toMatchObject({ said: [{ code: 'ASK-03' }], left: [] })
    expect((await ok('editor', 'GET', `/product/styles/${cap.id}`)).style).toMatchObject({ ppeCategory: 'CATEGORY_II', protectionSaid: true })
    expect((await waiting()).filter((code) => code.startsWith('ASK-') || code === 'SEED-JKT-03')).toEqual([])
  })
})

describe('a product for one customer', () => {
  it('is made for the plain customer whose order or quote asks for it; one that is no customer is refused all the same', async () => {
    const base = { code: 'GT-OWN-1', name: 'Made-up: their own', productType: 'JACKET', sizeScaleId: euScale.id, sizes: ['50'] }
    const own = (await ok('maker', 'POST', '/product/styles', { ...base, brandPartyId: customer, ownCustomer: true }, 201)).style
    expect(own).toMatchObject({ code: 'GT-OWN-1' })
    expect(await admin('SELECT "brandPartyId"::text AS brand FROM "Style" WHERE id = $1', [own.id])).toEqual([{ brand: customer }])
    await admin(`UPDATE "Party" SET roles = '{SUPPLIER}' WHERE id = $1`, [customer])
    try {
      expect((await refused('maker', 'POST', '/product/styles', { ...base, code: 'GT-OWN-2', brandPartyId: customer, ownCustomer: true }, 400)).issues).toMatchObject([{ path: 'body/brandPartyId', message: 'This party is not a customer.' }])
    } finally {
      await admin(`UPDATE "Party" SET roles = '{CUSTOMER}' WHERE id = $1`, [customer])
    }
  })
})
