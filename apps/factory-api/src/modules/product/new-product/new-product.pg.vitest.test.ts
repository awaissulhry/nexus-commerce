import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCompliance } from '../../../../../../packages/factory-db/seed/compliance'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * "A new product" through the app's real routes on a throwaway PostgreSQL 17 (the runtime logins, row-level security and every guard are
 * real) and the factory-db seeds: SEED-JKT-02, a jacket of customer P1 in use, under a certificate. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/product/new-product`.
 *
 *   like one we make   one press makes it and puts it into use; what is empty stays empty; one try is one product; Undo
 *   who                a designer makes a draft and the production manager gets a card; the certificate is said by who may say it
 *   a design           the draft of an order is filled, never one more product; what somebody typed is never written over
 *   the walls          another customer's product, design and list; no amount in any answer
 */

let h: Harness
let app: FastifyInstance

const NS = 'new-product'
const idOf = (key: string): string => seedUuid(NS, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), p1: idOf('party:P1'), p2: idOf('party:P2'), mario: newId(), quinn: newId() }

const permissionsOf = (key: string): readonly Permission[] => ROLE_TEMPLATES.find((role) => role.key === key && role.audience === 'office')!.permissions
const office = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties }] })
const SESSIONS: Record<string, SessionContext> = {
  owner: office(permissionsOf('owner')),
  manager: office(permissionsOf('production_manager')),
  designer: office(permissionsOf('designer')),
  otherDesigner: office(permissionsOf('designer')),
  sales: office(permissionsOf('sales')),
  onlyP2: office(permissionsOf('production_manager'), [A.p2]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(sql, values)
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `np-${run}-${String(++keys).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = freshKey()) => app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const URL_NEW = '/product/new-product'
const ALL = ['COLOURS', 'ROUTING', 'BOM', 'LABELS', 'MEASUREMENTS']
const like = (name: string, extra: Json = {}): Json => ({ fromStyleId: jacket, name, brandPartyId: null, parts: ALL, ...extra })
const styleRow = async (id: string) => (await admin(`SELECT s.status::text, s."brandPartyId"::text AS brand, s."copiedFromStyleId"::text AS "from", s.name, s.code, (SELECT count(*)::int FROM "StyleRevision" r WHERE r."styleId" = s.id AND r.status = 'RELEASED') AS released, (SELECT count(*)::int FROM "BomLine" b WHERE b."styleId" = s.id) AS materials, (SELECT count(*)::int FROM "RoutingOperation" o WHERE o."styleId" = s.id) AS steps, (SELECT count(*)::int FROM "Colourway" c WHERE c."styleId" = s.id) AS colours, (SELECT count(*)::int FROM "Variant" v WHERE v."styleId" = s.id) AS skus FROM "Style" s WHERE s.id = $1`, [id]))[0]!
const products = async (): Promise<number> => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "Style" WHERE "tenantId" = $1', [A.tenant]))[0]!.n
const pathsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(pathsOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...pathsOf(item)]) : [])
const MONEY = /amount|unitPrice|price|cost|money|currency|margin/i

let jacket = ''
let source: Json = {}

/** The empty draft an order's Confirm makes for one customer. */
async function draftOf(party: string, name: string): Promise<string> {
  const id = newId()
  const columns = '"tenantId", "companyId", "productType", "sizeScaleId", sizes, "baseSize", "ppeCategory", "protectionSaid", "ppeStandard", "ppeClass", "productTypeProfileId"'
  await replica(`INSERT INTO "Style" (id, code, name, status, "brandPartyId", "createdAt", "updatedAt", ${columns}) SELECT $1, $2, $3, 'DRAFT', $4, now(), now(), ${columns} FROM "Style" WHERE id = $5`, [id, `ORD-${run}-${++keys}`.toUpperCase(), name, party, jacket])
  await replica(`INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "createdAt", "updatedAt") VALUES ($1, $2, $3, 1, 'DRAFT', now(), now())`, [newId(), A.tenant, id])
  return id
}
async function person(id: string, name: string, role: string): Promise<void> {
  const [row] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Role" WHERE "tenantId" = $1 AND key = $2 AND audience = 'OFFICE'`, [A.tenant, role])
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", locale, status, audience) VALUES ($1, $2, $3, $4, 'en', 'ACTIVE', 'OFFICE')`, [id, A.tenant, `${role}.${run}@example.test`, name])
  await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], '{}'::uuid[], now() - interval '1 day')`, [newId(), A.tenant, id, row!.id])
}

beforeAll(async () => {
  h = await startHarness('new_product')
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  await person(A.mario, 'Mario Made-up', 'production_manager')
  await person(A.quinn, 'Quinn Made-up', 'quality_inspector')
  jacket = (await admin<{ id: string }>(`SELECT id::text AS id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [A.tenant]))[0]!.id
  source = await styleRow(jacket)
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) })
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('like one we make', () => {
  it('one press: a copy with its sizes, colours, route and materials, in use at once, for whom it is said; the app makes the code', async () => {
    const answer = await ok('manager', 'POST', URL_NEW, like('Race jacket 2027'), 201)
    expect(answer).toMatchObject({ released: true, stops: [], askFailed: false, asked: [], mayUndo: true, copied: { steps: source.steps, materials: source.materials, colours: source.colours } })
    const row = await styleRow(answer.product.id)
    expect(row).toMatchObject({ status: 'ACTIVE', brand: null, from: jacket, name: 'Race jacket 2027', released: 1, steps: source.steps, materials: source.materials, colours: source.colours })
    expect(row.skus).toBeGreaterThan(0)
    expect(row.code).toMatch(/^[A-Z0-9][A-Z0-9._-]*$/)
    expect(pathsOf(answer).filter((path) => MONEY.test(path))).toEqual([])
    // The product it was copied from is what it was.
    expect(await styleRow(jacket)).toEqual(source)
  })

  it('for the plain customer whose order or quote asks for it: theirs alone; without that word a brand has to be picked', async () => {
    const plain = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles, status, country) VALUES ($1, $2, $3, 'ORGANISATION', 'Made-up club', '{CUSTOMER}', 'ACTIVE', 'IT')`, [plain, A.tenant, `CLUB-${run}`])
    const made = await ok('manager', 'POST', URL_NEW, like('Club jacket', { brandPartyId: plain, ownCustomer: true }), 201)
    expect(await styleRow(made.product.id)).toMatchObject({ brand: plain, name: 'Club jacket' })
    expect((await call('manager', 'POST', URL_NEW, like('Club jacket two', { brandPartyId: plain }))).statusCode).toBe(400)
  })

  it('in use without a label of its own (the other product’s is that one’s): the standard one, made after, closes the point', async () => {
    const made = (await ok('manager', 'POST', URL_NEW, like('Jacket to label', { brandPartyId: A.p1 }), 201)).product.id as string
    expect(await styleRow(made)).toMatchObject({ status: 'ACTIVE' })
    const labelOpen = async () => ((await ok('owner', 'GET', `${URL_NEW}/${made}/open`)).things as Json[]).some((thing) => thing.code === 'LABEL')
    expect(await labelOpen()).toBe(true)
    await ok('owner', 'POST', '/compliance/labels/standard', { styleId: made }, 201)
    expect(await labelOpen()).toBe(false)
  })

  it('a lost answer sent again is the same product', async () => {
    const [before, key] = [await products(), freshKey()]
    const first = await ok('manager', 'POST', URL_NEW, like('Twice pressed'), 201, key)
    expect((await ok('manager', 'POST', URL_NEW, like('Twice pressed'), 201, key)).product.id).toBe(first.product.id)
    expect(await products()).toBe(before + 1)
  })

  it('protective clothing without its materials stays a draft (the law asks its leather), and says why', async () => {
    const answer = await ok('manager', 'POST', URL_NEW, like('No leather yet', { parts: ['COLOURS'] }), 201)
    expect(answer).toMatchObject({ released: false, stops: [{ code: 'NO_LEATHER' }] })
    const open = await ok('manager', 'GET', `${URL_NEW}/${answer.product.id}/open`)
    expect((open.things as Json[]).find((thing) => thing.code === 'LEATHER')).toMatchObject({ stops: 'RELEASE', mine: true })
  })

  it('else what is left out stays empty and stops nobody: no material, no route (it takes the normal one)', async () => {
    // The same product, for a moment other goods: no protective clothing, so no law asks its leather.
    const [was] = await admin<{ name: string; names: string | null; type: string; standard: string | null; level: string | null }>('SELECT name, "nameI18n"::text AS names, "productType"::text AS type, "ppeStandard" AS standard, "ppeClass" AS level FROM "Style" WHERE id = $1', [jacket])
    await replica(`UPDATE "Style" SET name = 'Mug (made up)', "nameI18n" = NULL, "productType" = 'OTHER', "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [jacket])
    const answer = await ok('manager', 'POST', URL_NEW, like('Mug, only the sizes', { parts: ['COLOURS'] }), 201).finally(() => replica(`UPDATE "Style" SET name = $5, "nameI18n" = $6::jsonb, "productType" = $4::"ProductType", "ppeCategory" = 'CATEGORY_II', "ppeStandard" = $2, "ppeClass" = $3 WHERE id = $1`, [jacket, was!.standard, was!.level, was!.type, was!.name, was!.names]))
    expect(answer.stops).toEqual([])
    expect(answer).toMatchObject({ released: true, copied: { materials: 0, steps: 0, label: false } })
    const row = await styleRow(answer.product.id)
    expect(row).toMatchObject({ status: 'ACTIVE', materials: 0 })
    expect(row.steps).toBeGreaterThan(0)
    const open = await ok('manager', 'GET', `${URL_NEW}/${answer.product.id}/open`)
    expect((open.things as Json[]).find((thing) => thing.code === 'MATERIALS')).toMatchObject({ stops: 'NOTHING', mine: true })
  })

  it('a kind has its usual way: a product of it with no route of its own goes through the kind’s departments, in their order', async () => {
    const departments = await admin<{ id: string }>(`SELECT d.id::text AS id FROM "Department" d WHERE d."tenantId" = $1 AND d."companyId" IS NULL AND d.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM "Operation" o WHERE o."departmentId" = d.id AND o."departmentDefault" AND o.status = 'ACTIVE') ORDER BY d.number DESC LIMIT 3`, [A.tenant])
    expect(departments).toHaveLength(3)
    const way = [departments[1]!.id, departments[2]!.id, departments[0]!.id]
    const template = newId()
    await admin(`INSERT INTO "RouteTemplate" (id, "tenantId", name) VALUES ($1, $2, 'Made-up bags')`, [template, A.tenant])
    for (const [index, department] of way.entries()) await admin(`INSERT INTO "RouteTemplateStep" (id, "tenantId", "templateId", seq, "departmentId", minutes) VALUES ($1, $2, $3, $4, $5, $6)`, [newId(), A.tenant, template, index + 1, department, index === 0 ? '7.5' : null])
    const { type } = await ok('manager', 'POST', '/product/types', { code: 'TEST-BAG-WAY', name: 'Made-up bags', productType: 'OTHER', routeTemplateId: template }, 201)
    expect(type.route).toEqual({ own: { id: template, name: 'Made-up bags' }, inUse: { id: template, name: 'Made-up bags' } })
    const [was] = await admin<{ name: string; names: string | null; type: string; standard: string | null; level: string | null }>('SELECT name, "nameI18n"::text AS names, "productType"::text AS type, "ppeStandard" AS standard, "ppeClass" AS level FROM "Style" WHERE id = $1', [jacket])
    await replica(`UPDATE "Style" SET name = 'Mug (made up)', "nameI18n" = NULL, "productType" = 'OTHER', "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [jacket])
    const answer = await ok('manager', 'POST', URL_NEW, like('Mug of that kind', { parts: ['COLOURS'], kindId: type.id }), 201).finally(() => replica(`UPDATE "Style" SET name = $5, "nameI18n" = $6::jsonb, "productType" = $4::"ProductType", "ppeCategory" = 'CATEGORY_II', "ppeStandard" = $2, "ppeClass" = $3 WHERE id = $1`, [jacket, was!.standard, was!.level, was!.type, was!.name, was!.names]))
    const steps = await admin<{ department: string; minutes: string }>(`SELECT "departmentId"::text AS department, "standardMinutes"::text AS minutes FROM "RoutingOperation" WHERE "styleId" = $1 ORDER BY seq`, [answer.product.id])
    expect(steps.map((step) => step.department)).toEqual(way)
    // With its minutes; where the ready route has none, the product's page says so.
    expect(steps.map((step) => Number(step.minutes))).toEqual(way.map((_, index) => (index === 0 ? 7.5 : 0)))
    expect(((await ok('manager', 'GET', `${URL_NEW}/${answer.product.id}/open`)).things as Json[]).map((thing) => thing.code)).toContain('MINUTES')
    // A closed ready route gives nothing: the kind goes the normal way again, and nobody may pick it.
    await admin(`UPDATE "RouteTemplate" SET status = 'CLOSED' WHERE id = $1`, [template])
    expect((await ok('manager', 'GET', `/product/types/${type.id}`)).type.route).toEqual({ own: { id: template, name: 'Made-up bags' }, inUse: null })
    expect((await call('manager', 'POST', '/product/types', { code: 'TEST-BAG-2', name: 'Another', productType: 'OTHER', routeTemplateId: template })).statusCode).toBe(400)
  })

  it('riding clothing made like another product does not take its "no": nobody said yet if it protects, and it stays a draft until somebody does', async () => {
    const { type } = await ok('manager', 'POST', '/product/types', { code: 'TEST-VEST-ASK', name: 'Made-up vests two', productType: 'VEST' }, 201)
    const [was] = await admin<{ name: string; names: string | null; type: string; standard: string | null; level: string | null }>('SELECT name, "nameI18n"::text AS names, "productType"::text AS type, "ppeStandard" AS standard, "ppeClass" AS level FROM "Style" WHERE id = $1', [jacket])
    const make = async (source: string, name: string) => {
      await replica(`UPDATE "Style" SET "productType" = $2::"ProductType", "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [jacket, source])
      const answer = await ok('manager', 'POST', URL_NEW, like(name, { parts: ['COLOURS', 'ROUTING'], kindId: type.id }), 201).finally(() => replica(`UPDATE "Style" SET name = $5, "nameI18n" = $6::jsonb, "productType" = $4::"ProductType", "ppeCategory" = 'CATEGORY_II', "ppeStandard" = $2, "ppeClass" = $3 WHERE id = $1`, [jacket, was!.standard, was!.level, was!.type, was!.name, was!.names]))
      const [row] = await admin<{ category: string; said: boolean }>('SELECT "ppeCategory"::text AS category, "protectionSaid" AS said FROM "Style" WHERE id = $1', [answer.product.id])
      return { answer, row }
    }
    const goods = await make('OTHER', 'A vest like a T-shirt')
    expect(goods.row).toEqual({ category: 'CATEGORY_II', said: false })
    expect(goods.answer.released).toBe(false)
    expect(((await ok('manager', 'GET', `${URL_NEW}/${goods.answer.product.id}/open`)).things as Json[])[0]).toMatchObject({ code: 'PROTECTION', stops: 'LAW', mine: true })
    // Like another vest of which somebody declared it: that was said about the other one.
    expect((await make('VEST', 'A vest like a vest')).row).toEqual({ category: 'CATEGORY_II', said: false })
  })

  it('without a colour there is nothing to make: it stays a draft, and says why', async () => {
    const answer = await ok('manager', 'POST', URL_NEW, like('No colour yet', { parts: ['ROUTING'] }), 201)
    expect(answer.released).toBe(false)
    expect(answer.stops.length).toBeGreaterThan(0)
    expect(await styleRow(answer.product.id)).toMatchObject({ status: 'DRAFT', colours: 0, released: 0 })
  })

  it('a kind that is not there is refused in words; nothing is made', async () => {
    const before = await products()
    expect((await call('manager', 'POST', URL_NEW, like('No such kind', { kindId: newId() }))).statusCode).toBe(400)
    expect(await products()).toBe(before)
  })
})

describe('Undo', () => {
  it('the archive, by who made it or who may archive; nobody else', async () => {
    const { product } = await ok('designer', 'POST', URL_NEW, like('Taken back'), 201)
    expect((await call('otherDesigner', 'POST', `${URL_NEW}/${product.id}/undo`, {})).statusCode).toBe(403)
    const key = freshKey()
    await ok('designer', 'POST', `${URL_NEW}/${product.id}/undo`, {}, 200, key)
    await ok('designer', 'POST', `${URL_NEW}/${product.id}/undo`, {}, 200, key)
    expect((await styleRow(product.id)).status).toBe('ARCHIVED')
    const other = await ok('designer', 'POST', URL_NEW, like('Taken back by the manager'), 201)
    await ok('manager', 'POST', `${URL_NEW}/${other.product.id}/undo`, {})
  })

  it('an order names it: it stays, 409 in words', async () => {
    const { product } = await ok('manager', 'POST', URL_NEW, like('Ordered already'), 201)
    const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'SalesOrderLine' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'styleId', 'seq')`)).map((row) => `"${row.name}"`).join(', ')
    await replica(`INSERT INTO "SalesOrderLine" (id, "styleId", seq, ${columns}) SELECT $1, $2, 900, ${columns} FROM "SalesOrderLine" WHERE "tenantId" = $3 LIMIT 1`, [newId(), product.id, A.tenant])
    const refused = await call('manager', 'POST', `${URL_NEW}/${product.id}/undo`, {})
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.message).toContain('An order names this product already')
    expect((await styleRow(product.id)).status).toBe('ACTIVE')
  })
})

describe('who may do what', () => {
  it('a designer makes a draft; the production manager gets ONE card due today, and nobody gets a right by it', async () => {
    const offer = await ok('designer', 'GET', URL_NEW)
    expect(offer.may).toEqual({ release: false, certificate: false })
    const answer = await ok('designer', 'POST', URL_NEW, like('A designer’s jacket', { asks: [{ what: 'RELEASE', title: 'Look and put it into use' }] }), 201)
    expect(answer).toMatchObject({ released: false, stops: [], asked: [{ what: 'RELEASE', name: 'Mario Made-up' }], askFailed: false })
    expect(await styleRow(answer.product.id)).toMatchObject({ status: 'DRAFT', released: 0 })
    const tasks = await admin(`SELECT "assigneeId"::text AS who, "dueDate"::text AS due, title FROM "Task" WHERE "recordId" = $1`, [answer.product.id])
    expect(tasks).toEqual([{ who: A.mario, due: businessDate(new Date()), title: 'Look and put it into use' }])
    const open = await ok('designer', 'GET', `${URL_NEW}/${answer.product.id}/open`)
    expect((open.things as Json[]).find((thing) => thing.code === 'RELEASE')).toMatchObject({ mine: false, who: 'Mario Made-up', ask: 'RELEASE', stops: 'ASKS' })
  })

  it('who may release is not asked to ask: the card is left out', async () => {
    const answer = await ok('manager', 'POST', URL_NEW, like('No card needed', { asks: [{ what: 'RELEASE', title: 'Not needed' }] }), 201)
    expect(answer.asked).toEqual([])
    expect(await admin('SELECT id FROM "Task" WHERE "recordId" = $1', [answer.product.id])).toEqual([])
  })

  it('Sales makes no product', async () => {
    expect((await call('sales', 'POST', URL_NEW, like('Not theirs'))).statusCode).toBe(403)
  })

  it('the certificate: off unless said; the production manager and the designer may not say it, the Owner may, never wider than the first one', async () => {
    const before = await products()
    for (const session of ['manager', 'designer']) expect((await call(session, 'POST', URL_NEW, like('Covered by nobody', { certificate: true }))).statusCode, session).toBe(403)
    expect(await products()).toBe(before)
    const plain = await ok('owner', 'POST', URL_NEW, like('Not said'), 201)
    expect(plain.copied.certificates).toEqual([])
    expect(await admin('SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1', [plain.product.id])).toEqual([])
    const law = async (id: string) => ((await ok('owner', 'GET', `${URL_NEW}/${id}/open`)).things as Json[]).find((thing) => thing.code === 'CERTIFICATE')
    expect(await law(plain.product.id)).toMatchObject({ stops: 'LAW', mine: true })

    // The source is put under the seed's certificate for one size only.
    const [certificate] = await admin<{ id: string; number: string }>(`SELECT id::text AS id, number FROM "Certificate" WHERE "tenantId" = $1 AND status = 'VALID' ORDER BY number LIMIT 1`, [A.tenant])
    const [first] = (await admin<{ sizes: string[] }>('SELECT sizes FROM "Style" WHERE id = $1', [jacket]))[0]!.sizes
    await admin(`DELETE FROM "CertificateCoverage" WHERE "styleId" = $1`, [jacket]).catch(() => undefined)
    await replica(`DELETE FROM "CertificateCoverage" WHERE "styleId" = $1`, [jacket])
    await replica(`INSERT INTO "CertificateCoverage" (id, "tenantId", "certificateId", "styleId", sizes, "allowsMadeToMeasure", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, false, now(), now())`, [newId(), A.tenant, certificate!.id, jacket, [first]])
    const said = await ok('owner', 'POST', URL_NEW, like('Said by the Owner', { certificate: true }), 201)
    expect(said.copied.certificates).toEqual([certificate!.number])
    expect(await admin('SELECT sizes, "allowsMadeToMeasure" AS mtm, status::text FROM "CertificateCoverage" WHERE "styleId" = $1', [said.product.id])).toEqual([{ sizes: [first], mtm: false, status: 'ACTIVE' }])
    // One size of several is covered: the law still stops the print of the others.
    expect(await law(said.product.id)).toMatchObject({ stops: 'LAW' })
    expect(said.certificateWaits).toBeNull()

    // It is said of the thing: a draft can still get another leather, and a copy without the materials is not the same thing.
    const covered = async (id: string) => admin('SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1', [id])
    const draft = await ok('owner', 'POST', URL_NEW, like('Still a draft', { parts: ['ROUTING'], certificate: true }), 201)
    expect(draft).toMatchObject({ released: false, certificateWaits: 'NOT_IN_USE', copied: { certificates: [] } })
    expect(await covered(draft.product.id)).toEqual([])
    const [was] = await admin<{ name: string; names: string | null; type: string; standard: string | null; level: string | null }>('SELECT name, "nameI18n"::text AS names, "productType"::text AS type, "ppeStandard" AS standard, "ppeClass" AS level FROM "Style" WHERE id = $1', [jacket])
    await replica(`UPDATE "Style" SET name = 'Mug (made up)', "nameI18n" = NULL, "productType" = 'OTHER', "ppeCategory" = 'NOT_PPE', "ppeStandard" = NULL, "ppeClass" = NULL WHERE id = $1`, [jacket])
    const other = await ok('owner', 'POST', URL_NEW, like('Mug without its materials', { parts: ['COLOURS'], certificate: true }), 201).finally(() => replica(`UPDATE "Style" SET name = $5, "nameI18n" = $6::jsonb, "productType" = $4::"ProductType", "ppeCategory" = 'CATEGORY_II', "ppeStandard" = $2, "ppeClass" = $3 WHERE id = $1`, [jacket, was!.standard, was!.level, was!.type, was!.name, was!.names]))
    expect(other).toMatchObject({ released: true, certificateWaits: 'OTHER_PARTS', copied: { certificates: [] } })
    expect(await covered(other.product.id)).toEqual([])
  })

  it('a question about the certificate goes to Quality', async () => {
    const answer = await ok('manager', 'POST', URL_NEW, like('Asked about', { asks: [{ what: 'CERTIFICATE', title: 'Does the certificate cover it too?' }] }), 201)
    expect(answer).toMatchObject({ released: true, asked: [{ what: 'CERTIFICATE', name: 'Quinn Made-up' }] })
  })
})

describe('from a customer’s design', () => {
  it('stands in the window and under "New from orders", with the app’s guess; filled it is in use, its own name and customer stay, and there is no more product than before', async () => {
    const design = await draftOf(A.p1, 'Winter jacket Bora')
    const offer = await ok('manager', 'GET', `${URL_NEW}?designId=${design}`)
    expect((offer.designs as Json[]).find((row) => row.id === design)).toMatchObject({ name: 'Winter jacket Bora', customer: { id: A.p1 }, order: null })
    // An order of one customer asks for this customer's designs only, however many of the others wait.
    const ofCustomer = async (customerId: string) => ((await ok('manager', 'GET', `${URL_NEW}?customerId=${customerId}`)).designs as Json[]).map((row) => row.id)
    expect(await ofCustomer(A.p1)).toContain(design)
    expect(await ofCustomer(A.p2)).not.toContain(design)
    expect(offer.guess).not.toBeNull()
    expect((offer.products as Json[]).some((product) => product.id === offer.guess)).toBe(true)
    const waiting = await ok('manager', 'GET', '/product/styles?fromOrders=true&status=ALL&limit=200')
    expect((waiting.styles as Json[]).map((row) => row.id)).toContain(design)
    expect((waiting.styles as Json[]).every((row) => row.status === 'DRAFT' && row.brand)).toBe(true)
    expect(await ok('manager', 'GET', `${URL_NEW}/${design}/open`)).toMatchObject({ waits: true, like: null })

    const before = await products()
    const answer = await ok('manager', 'POST', `${URL_NEW}/${design}/fill`, { fromStyleId: jacket, parts: ['ROUTING', 'BOM', 'LABELS'] })
    expect(answer).toMatchObject({ mayUndo: false, product: { id: design, name: 'Winter jacket Bora' }, copied: { steps: source.steps } })
    expect(await products()).toBe(before)
    expect(await styleRow(design)).toMatchObject({ brand: A.p1, name: 'Winter jacket Bora', from: jacket, steps: source.steps })
    expect(((await ok('manager', 'GET', '/product/styles?fromOrders=true&status=ALL&limit=200')).styles as Json[]).map((row) => row.id)).not.toContain(design)
    expect(await ok('manager', 'GET', `${URL_NEW}/${design}/open`)).toMatchObject({ waits: false, like: { id: jacket } })
    // Filled already: what stands in it is never written over.
    const again = await call('manager', 'POST', `${URL_NEW}/${design}/fill`, { fromStyleId: jacket, parts: ['BOM'] })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.issues[0].path).toMatch(/^refusal\/(NOT_DRAFT|HAS_PARTS)$/)
  })

  it('a designer fills it too, and it stays a draft until somebody looks', async () => {
    const design = await draftOf(A.p1, 'Filled by a designer')
    expect(await ok('designer', 'POST', `${URL_NEW}/${design}/fill`, { fromStyleId: jacket, parts: ['ROUTING', 'BOM'] })).toMatchObject({ released: false })
    expect(await styleRow(design)).toMatchObject({ status: 'DRAFT', released: 0, steps: source.steps })
  })

  it('a product in use, or itself, is no design to fill', async () => {
    const design = await draftOf(A.p1, 'Not itself')
    for (const [target, from, code] of [[jacket, design, 'NOT_DRAFT'], [design, design, 'SAME_PRODUCT']] as const) {
      const refused = await call('manager', 'POST', `${URL_NEW}/${target}/fill`, { fromStyleId: from, parts: ['BOM'] })
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refused.json().error.issues[0].path).toBe(`refusal/${code}`)
    }
  })
})

describe('the walls', () => {
  it('another customer’s product and design are not there, not copied, not filled, not read; no amount in any answer', async () => {
    const design = await draftOf(A.p1, 'Not for the others')
    const offer = await ok('onlyP2', 'GET', URL_NEW)
    const seen = [...(offer.products as Json[]), ...(offer.designs as Json[])]
    expect(seen.map((row) => row.id)).not.toContain(jacket)
    expect(seen.map((row) => row.id)).not.toContain(design)
    expect(seen.every((row) => row.customer === null || row.customer.id === A.p2)).toBe(true)
    expect((await call('onlyP2', 'GET', `${URL_NEW}?designId=${design}`)).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', URL_NEW, like('Stolen'))).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', `${URL_NEW}/${design}/fill`, { fromStyleId: jacket, parts: ['BOM'] })).statusCode).toBe(404)
    for (const url of [`${URL_NEW}/${jacket}/open`, `${URL_NEW}/${design}/open`]) expect((await call('onlyP2', 'GET', url)).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', `${URL_NEW}/${jacket}/undo`, {})).statusCode).toBe(404)
    expect((await call('onlyP2', 'POST', `${URL_NEW}/${jacket}/ask`, { what: 'RELEASE', title: 'Not theirs' })).statusCode).toBe(404)
    expect(((await ok('onlyP2', 'GET', '/product/styles?fromOrders=true&status=ALL')).styles as Json[]).map((row) => row.id)).not.toContain(design)
    for (const session of ['owner', 'manager', 'designer']) for (const url of [URL_NEW, `${URL_NEW}/${jacket}/open`]) expect(pathsOf(await ok(session, 'GET', url)).filter((path) => MONEY.test(path)), `${session} ${url}`).toEqual([])
  })

  it('a product made like another customer’s says no name of it: not on its page, not in what is open', async () => {
    // Another customer of the same company, with a person of theirs only.
    const [other] = await admin<{ id: string }>(`SELECT p.id::text AS id FROM "Party" p JOIN "Style" s ON s.id = $1 WHERE p."tenantId" = $2 AND p.id <> s."brandPartyId" AND (p."companyId" IS NULL OR p."companyId" = s."companyId") ORDER BY p.code LIMIT 1`, [jacket, A.tenant])
    await replica(`UPDATE "Party" SET roles = ARRAY(SELECT DISTINCT unnest(roles || '{BRAND}'::"PartyRole"[])) WHERE id = $1`, [other!.id])
    SESSIONS.onlyOther = office(permissionsOf('production_manager'), [other!.id])
    const copy = await ok('owner', 'POST', URL_NEW, like('For the other one', { brandPartyId: other!.id }), 201)
    const [source] = await admin<{ code: string; name: string }>('SELECT code, name FROM "Style" WHERE id = $1', [jacket])
    const page = await ok('onlyOther', 'GET', `/product/styles/${copy.product.id}`)
    const open = await ok('onlyOther', 'GET', `${URL_NEW}/${copy.product.id}/open`)
    expect(page.style.copiedFrom).toBeNull()
    expect(open.like).toBeNull()
    for (const answer of [page, open]) for (const words of [source!.code, source!.name, jacket]) expect(JSON.stringify(answer), words).not.toContain(words)
    // Who sees both reads it.
    expect((await ok('owner', 'GET', `/product/styles/${copy.product.id}`)).style.copiedFrom).toMatchObject({ styleId: jacket })
  })

  it('a colour made for one customer never comes along to another', async () => {
    await replica(`INSERT INTO "Colourway" (id, "tenantId", "styleId", code, name, status, "brandPartyId", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'P1ONLY', 'Only for one', 'ACTIVE', $4, now(), now())`, [newId(), A.tenant, jacket, A.p1])
    const [everybody, own] = [await ok('owner', 'POST', URL_NEW, like('For everybody'), 201), await ok('owner', 'POST', URL_NEW, like('For the same one', { brandPartyId: A.p1 }), 201)]
    const coloursOf = async (id: string) => (await admin<{ code: string }>('SELECT code FROM "Colourway" WHERE "styleId" = $1', [id])).map((row) => row.code)
    expect(await coloursOf(everybody.product.id)).not.toContain('P1ONLY')
    expect(await coloursOf(own.product.id)).toContain('P1ONLY')
  })
})
