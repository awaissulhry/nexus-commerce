import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedSizesDepth, type SizesDepthSeed } from '../../../../../../packages/factory-db/seed/sizes-depth'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owb-pd4s s.1 and s.2 (S4 products; web A's list and Sizes tab) through the app's real routes, on a throwaway PostgreSQL 17
 * database from the migrations and the core and sizes seeds: SEED-JKT-01 (P1's own label: made for a customer; DRAFT revision 1 with
 * its live measurement spec and its shoulder, back and elbow protectors), the product seed's SEED-KS-01 "Knee slider, molded" (our
 * range: no customer), sessions from the test authenticator.
 *   - s.1 `GET /product/styles?family=`: OUR_RANGE returns only styles of no customer, FOR_CUSTOMER only styles made for one; with
 *     every other filter (a customer's brandPartyId with OUR_RANGE: none); a word of neither: 400.
 *   - s.2 Sales reads Sizes: a person with only product.styles.view reads the size table (the measurement spec, its points' how-to
 *     words) and the protectors; every write stays refused (403); a person with neither right: 403.
 * Every code is made up. Not run in the build (Owner rule: checks at the end).
 */

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'

const NS = 'owb-pd4s-reads'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const P1 = idOf('party:P1')

const PEOPLE: Record<string, readonly Permission[]> = {
  // Sales: the product's own right only (no BOM).
  sales: ['product.styles.view'],
  bom: ['product.styles.view', 'product.bom.view'],
  // Neither right of the Sizes tab.
  nobody: ['orders.view'],
  // owr-s4-f1: who keeps the product types and gives a product its type.
  keeper: ['product.styles.view', 'product.styles.manage', 'product.settings.manage'],
  // owr-s4-f10: who keeps the products and reads their cost.
  owner: ['product.styles.view', 'product.styles.manage', 'costing.view'],
}
const SESSIONS: Record<string, SessionContext> = Object.fromEntries(
  Object.entries(PEOPLE).map(([key, permissions]) => {
    const grant: Grant = { permissions: [...permissions], companies: 'all', sites: 'all', parties: 'all' }
    return [key, { audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant] }]
  }),
)

// N33: reaches one customer who has no product of its own.
SESSIONS.elsewhere = { audience: 'office', tenantId: tenant, actorId: newId(), grants: [{ permissions: ['product.styles.view'], companies: 'all', sites: 'all', parties: [newId()] }] }

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seed: SizesDepthSeed

const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': newId() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: Method, url: string, payload: unknown, status: number): Promise<void> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
}
const list = async (session: string, query: string): Promise<Json> => ok(session, 'GET', `/product/styles?status=ALL&limit=200${query}`)
const specUrl = () => `/product/styles/${seed.jacket.styleId}/revisions/${seed.jacket.revisionId}/measurement-spec`
const protectorsUrl = () => `/product/styles/${seed.jacket.styleId}/revisions/${seed.jacket.revisionId}/protectors`

beforeAll(async () => {
  db = await migratedDatabase('owb_pd4s_reads')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  seed = await seedSizesDepth({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('s.1 the family filter of the office list (GET /product/styles?family=)', () => {
  it('each value returns only its family, with every other filter; a word of neither is refused', async () => {
    const all = await list('sales', '')
    const codes = (answer: Json): string[] => answer.styles.map((row: Json) => row.code)
    expect(codes(all)).toEqual(expect.arrayContaining(['SEED-JKT-01', 'SEED-KS-01']))

    const ours = await list('sales', '&family=OUR_RANGE')
    expect(ours.styles.length).toBeGreaterThan(0)
    expect(ours.styles.every((row: Json) => row.family === 'OUR_RANGE')).toBe(true)
    expect(codes(ours)).toContain('SEED-KS-01')
    expect(codes(ours)).not.toContain('SEED-JKT-01')

    const theirs = await list('sales', '&family=FOR_CUSTOMER')
    expect(theirs.styles.length).toBeGreaterThan(0)
    expect(theirs.styles.every((row: Json) => row.family === 'FOR_CUSTOMER')).toBe(true)
    expect(codes(theirs)).toContain('SEED-JKT-01')
    expect(codes(theirs)).not.toContain('SEED-KS-01')

    // The two families are the whole list, and nothing else.
    expect(ours.count + theirs.count).toBe(all.count)
    // With every other filter: a customer's own styles are never our range; made for that customer: SEED-JKT-01.
    expect((await list('sales', `&family=OUR_RANGE&brandPartyId=${P1}`)).count).toBe(0)
    expect(codes(await list('sales', `&family=FOR_CUSTOMER&brandPartyId=${P1}`))).toContain('SEED-JKT-01')
    expect(codes(await list('sales', '&family=OUR_RANGE&productType=OTHER'))).toContain('SEED-KS-01')
    await refused('sales', 'GET', '/product/styles?family=BOTH', undefined, 400)
  })
})

describe('N33: the filter bar of Products (GET /product/styles?f=) and its choices', () => {
  const codes = (answer: Json): string[] => answer.styles.map((row: Json) => row.code)

  it('the family, the customer and the older terms agree; Draft and Ready for release share the drafts, with nothing left over', async () => {
    expect(codes(await list('sales', '&f=family:OUR_RANGE'))).toEqual(codes(await list('sales', '&family=OUR_RANGE')))
    expect(codes(await list('sales', `&f=customer:${P1}`))).toEqual(codes(await list('sales', `&brandPartyId=${P1}`)))
    expect((await list('sales', '&f=family:OUR_RANGE,FOR_CUSTOMER')).count).toBe((await list('sales', '')).count)
    const [both, open, ready] = await Promise.all(['status:DRAFT,READY', 'status:DRAFT', 'status:READY'].map((f) => list('sales', `&f=${f}`)))
    expect(both!.styles.every((row: Json) => row.status === 'DRAFT')).toBe(true)
    expect(open!.count + ready!.count).toBe(both!.count)
    expect(codes(ready!)).toEqual(codes(await list('sales', '&ready=true')))
    expect(codes(await list('sales', '&f=status:READY,ACTIVE'))).toEqual([...codes(ready!), ...codes(await list('sales', '&f=status:ACTIVE'))].sort())
    for (const f of ['brand:1', 'status:WAITING', 'customer:me']) await refused('sales', 'GET', `/product/styles?f=${f}`, undefined, 400)
  })

  it('the choices are those of the styles the person sees: a person of one customer never reads another', async () => {
    const customers = async (session: string): Promise<string[]> => (await ok(session, 'GET', '/list-filters/products.styles/customer')).choices.map((choice: Json) => choice.value)
    expect(await customers('sales')).toContain(P1)
    expect(await customers('elsewhere')).toEqual([])
    expect((await list('elsewhere', `&f=customer:${P1}`)).count).toBe(0)
    await refused('nobody', 'GET', '/list-filters/products.styles/customer', undefined, 403)
  })
})

describe('owr-s4-f1 the type chips: the list by a product type of the factory\'s own (GET /product/styles?productTypeProfileId=)', () => {
  it('returns only the styles of that type; an unknown type none; a word that is no id is refused', async () => {
    // Two made-up types of the factory's own, each given to one seed product (the type's kind = the product's).
    const made = async (code: string, name: string, productType: string): Promise<Json> => (await ok('keeper', 'POST', '/product/types', { code, name, productType, requiredAttributes: [] }, 201)).type
    const molded = await made('F1-PARTS', 'Molded part', 'OTHER')
    const touring = await made('F1-JKT', 'Touring jacket', 'JACKET')
    const all = await list('keeper', '')
    const give = async (code: string, typeId: string) => {
      const row = all.styles.find((entry: Json) => entry.code === code)
      const style = (await ok('keeper', 'GET', `/product/styles/${row.id}`)).style
      await ok('keeper', 'PUT', `/product/styles/${row.id}/type`, { version: style.version, typeId })
    }
    await give('SEED-KS-01', molded.id)
    await give('SEED-JKT-01', touring.id)
    const codes = (answer: Json): string[] => answer.styles.map((row: Json) => row.code)
    const parts = await list('sales', `&productTypeProfileId=${molded.id}`)
    expect(codes(parts)).toContain('SEED-KS-01')
    expect(parts.styles.every((row: Json) => row.typeName === 'Molded part')).toBe(true)
    expect(codes(parts)).not.toContain('SEED-JKT-01')
    expect(codes(await list('sales', `&productTypeProfileId=${touring.id}`))).toEqual(['SEED-JKT-01'])
    expect((await list('sales', `&productTypeProfileId=${newId()}`)).count).toBe(0)
    await refused('sales', 'GET', '/product/styles?productTypeProfileId=JACKET', undefined, 400)
  })
})

// owr-s4-f10 (finish walk W4, the lead 2026-12-03; prototype prod.js:71-73): a released revision freezes how the product is sized.
describe('owr-s4-f10 W4 a released product\'s sizes are frozen (PATCH /product/styles/:id)', () => {
  const FROZEN = 'Its version is released: how the product is sized is frozen. Start the next version, or change it anyway with a reason.'
  it('refuses made to measure, the range and the base size without a reason once the newest revision is released; another fact still changes', async () => {
    const trousers = (await ok('owner', 'GET', `/product/styles/${seed.trousers.styleId}`)).style
    const other = trousers.sizes.find((size: string) => size !== trousers.baseSize)
    for (const patch of [{ mtmAllowed: !trousers.mtmAllowed }, { sizes: trousers.sizes.filter((size: string) => size !== other) }, { baseSize: other }]) {
      const answer = await call('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: trousers.version, ...patch })
      expect(answer.statusCode, JSON.stringify(patch)).toBe(409)
      expect(answer.json().error.message).toBe(FROZEN)
    }
    const again = (await ok('owner', 'GET', `/product/styles/${trousers.id}`)).style
    expect(again.sizes).toEqual(trousers.sizes)
    expect((await ok('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: again.version, season: 'FW29' })).style.season).toBe('FW29')
  })
  // The Owner (2026-12-04): "everything should be able to be overridden" — "Change anyway" with a written reason, kept in the audit.
  it('changes it anyway with a written reason (3 characters or more)', async () => {
    const trousers = (await ok('owner', 'GET', `/product/styles/${seed.trousers.styleId}`)).style
    const other = trousers.sizes.find((size: string) => size !== trousers.baseSize)
    const sizes = trousers.sizes.filter((size: string) => size !== other)
    // owr-s4-eb (the override kit): the 409 lists the stop to pass (override/SIZES_FROZEN); a reason too short is refused (400).
    const asked = await call('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: trousers.version, sizes })
    expect(asked.json().error.issues).toEqual([{ path: 'override/SIZES_FROZEN', message: FROZEN, words: { en: 'Its version is released: how the product is sized is frozen. Start the next version, or change it anyway with a reason.', it: 'La sua versione è rilasciata: le taglie del prodotto sono fissate. Inizia la versione nuova, oppure cambiale comunque con un motivo.' } }])
    expect((await call('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: trousers.version, sizes, override: { reason: 'x', codes: ['SIZES_FROZEN'] } })).statusCode).toBe(400)
    const reason = 'The customer drops one size (made up).'
    const changed = (await ok('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: trousers.version, sizes, override: { reason, codes: ['SIZES_FROZEN'] } })).style
    expect(changed.sizes).toEqual(sizes)
    const audit = (await db.admin.query(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND "recordType" = 'Style' ORDER BY at DESC LIMIT 1`, [trousers.id])).rows as { after: Json }[]
    expect(audit[0]!.after.overridden).toEqual({ codes: ['SIZES_FROZEN'], reason })
  })
  it('one more size and nothing else is a tick: no words, in both languages', async () => {
    const trousers = (await ok('owner', 'GET', `/product/styles/${seed.trousers.styleId}`)).style
    const scale = ((await ok('owner', 'GET', '/product/size-scales?limit=200')).scales as Json[]).find((one) => one.id === trousers.sizeScale.id)!
    const added = (scale.codes as string[]).find((size) => !trousers.sizes.includes(size))!
    const body = { version: trousers.version, sizes: [...trousers.sizes, added] }
    const asked = await call('owner', 'PATCH', `/product/styles/${trousers.id}`, body)
    expect(asked.json().error.issues).toEqual([{ path: 'override/SIZE_ADDED', message: expect.stringContaining(`${added}: new`), words: { en: expect.any(String), it: expect.stringContaining(`${added}: nuova`) } }])
    const more = (await ok('owner', 'PATCH', `/product/styles/${trousers.id}`, { ...body, override: { reason: '', codes: ['SIZE_ADDED'], ticked: ['SIZE_ADDED'] } })).style
    expect(more.sizes).toContain(added)
    // With another base size it is no plain "one more".
    expect((await call('owner', 'PATCH', `/product/styles/${trousers.id}`, { version: more.version, sizes: trousers.sizes })).json().error.issues[0].path).toBe('override/SIZES_FROZEN')
  })
})

// owr-s4-f10 (finish walk W2; prototype cost.js:55-56, :75): a made-to-measure product is costed in ONE size, the middle of its scale.
describe('owr-s4-f10 W2 a made-to-measure product is costed in its middle size (GET …/cost-sheet)', () => {
  it('with a range: the range; made to measure without one: ONE size, the middle of its scale', async () => {
    const url = `/costing/styles/${seed.jacket.styleId}/revisions/${seed.jacket.revisionId}/cost-sheet`
    const jacket = (await ok('owner', 'GET', `/product/styles/${seed.jacket.styleId}`)).style
    expect((await ok('owner', 'GET', url)).sheet.sizes).toEqual(jacket.sizes)
    const scale = (await ok('owner', 'GET', `/product/size-scales/${jacket.sizeScale.id}`)).scale
    const codes = (scale.sizes as Json[]).filter((size) => size.status === 'ACTIVE').map((size) => size.code)
    const mtm = (await ok('owner', 'PATCH', `/product/styles/${jacket.id}`, { version: jacket.version, mtmAllowed: true, sizes: [], baseSize: null })).style
    expect(mtm.sizes).toEqual([])
    expect((await ok('owner', 'GET', url)).sheet.sizes).toEqual([codes[Math.floor(codes.length / 2)]])
  })
})

describe('s.2 Sales reads the Sizes tab with product.styles.view', () => {
  it('reads the size table with its how-to words and the protectors, as the BOM reader does', async () => {
    const spec = (await ok('sales', 'GET', specUrl())).spec
    const asBom = (await ok('bom', 'GET', specUrl())).spec
    expect(spec.points.length).toBeGreaterThan(0)
    expect(spec.points.map((point: Json) => [point.code, point.howTo])).toEqual(asBom.points.map((point: Json) => [point.code, point.howTo]))
    expect(spec.points.every((point: Json) => 'howTo' in point)).toBe(true)
    // A point's own how-to words (the library) read with the product's right as before.
    const point = (await ok('sales', 'GET', `/product/points-of-measure/${seed.pointIds.backLen}`)).point
    expect(point).toHaveProperty('howTo')

    const protectors = (await ok('sales', 'GET', protectorsUrl())).protectors
    expect(protectors.placements.map((placement: Json) => placement.pocket).sort()).toEqual(['BACK', 'ELBOW', 'SHOULDER'])
  })

  it('every write stays refused; a person with neither right reads nothing', async () => {
    const spec = (await ok('bom', 'GET', specUrl())).spec
    await refused('sales', 'PUT', `${specUrl()}/cells`, { version: spec.spec.version, cells: [{ pointOfMeasureId: seed.pointIds.chestW, size: '52', nominal: '60' }] }, 403)
    await refused('sales', 'POST', protectorsUrl(), { pocket: 'KNEE', protectorItemId: seed.protectorIds.limb }, 403)
    await refused('nobody', 'GET', specUrl(), undefined, 403)
    await refused('nobody', 'GET', protectorsUrl(), undefined, 403)
    // Another style id: not found, as before.
    await refused('sales', 'GET', `/product/styles/${newId()}/revisions/${seed.jacket.revisionId}/measurement-spec`, undefined, 404)
  })
})
