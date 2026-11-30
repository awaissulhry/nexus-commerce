import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { Dec } from '@nexus/factory-domain/tax/decimal'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCostSheets } from '../../../../../../packages/factory-db/seed/cost-sheets'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { NO_COST_GRAIN_WORDS } from './read'

/**
 * owr-s4-5a steps 1.3 + 1.4 (C9) on the local stack, with the app's real routes and the runtime login: the cost sheets seed (the
 * jacket SEED-JKT-01 revision 1 DRAFT, complete inputs for company A, its cowhide SEED-LEA-100 at 4.20 a ft²) and the pricing seed.
 * The cowhide line is marked the main material, a made-up kangaroo at 12.00 a ft² is added and the product's leathers set to
 * cowhide + kangaroo. GET …/leather-costs: the main leather's cost now is the cost sheet's own (the SAME number price against cost
 * and Keep read), the kangaroo dearer; the sums are Decimal strings; refused without the cost grain (403 in words); another
 * customer's product not found; office only. Keep keeps ONE total (S4 lead answer 2): after it, the main leather's standard is the
 * kept total (KEPT), the kangaroo's the kept total + its own cost today, worked out on read. Made-up people and figures.
 * Run with `node scripts/factory/run-pg-tests.mjs costing/leather-costs`. Written, not run (Owner rule: checks at the end).
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s4-5a-leather-costs'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const siteA = id('site:A1')
const partyP1 = id('party:P1')
const jacket = id('product:style:JKT-01')
const revision1 = id('product:revision:JKT-01:1')
const cowhide = id('product:item:leather')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `lc-${run}-${++keys}`

const grantOf = (permissions: readonly string[], parties: ScopeSet = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const templateGrants = (name: string): Grant[] => {
  const role = templateOf(name)!
  return [grantOf([...role.permissions, ...role.grains.map((grain) => grainPermission(grain))])]
}
const owner = newId()
const SESSIONS: Record<string, SessionContext> = {
  maker: {
    audience: 'office',
    tenantId: tenant,
    actorId: newId(),
    companyId: companyA,
    grants: [grantOf(['product.styles.view', 'product.styles.manage', 'product.bom.view', 'product.bom.manage', 'product.materials.view', 'product.materials.manage', 'product.materials.cost', 'money.cost'])],
  },
  costs: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'money.cost'])] },
  // A production manager's reach: costing.view without the cost grain.
  noCost: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'product.styles.view'])] },
  // An office person limited to another customer: the jacket (brand P1's) is not found.
  otherBrand: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'money.cost'], [newId()])] },
  floor: { audience: 'floor', tenantId: tenant, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: ['floor.work', 'home.view', 'costing.view', 'money.cost'] as Permission[], companies: [companyA], sites: [siteA], parties: 'all' }] },
  partner: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: partyP1, grants: [grantOf(['costing.view', 'money.cost', 'portal.catalogue.view'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const costsUrl = `/costing/styles/${jacket}/leather-costs?revisionId=${revision1}`
const pacUrl = `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`
const keepUrl = `/costing/styles/${jacket}/revisions/${revision1}/keep`
const DECIMAL = /^-?\d+(\.\d{1,6})?$/

let kangaroo: string

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_5a_leather_costs')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  await database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: new Date(), actorId: newId() }))
  // The owner: a real user with the owner role (Keep's approval reads the people), working in company A.
  const roles = new Map((await admin<{ id: string; key: string }>('SELECT id, key FROM "Role" WHERE "tenantId" = $1', [tenant])).map((row) => [row.key, row.id]))
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [owner, tenant, `owr-s4-5a-owner-${run}@example.com`, 'Made-up owner'])
  await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), tenant, owner, roles.get('owner')])
  SESSIONS.owner = { audience: 'office', tenantId: tenant, actorId: owner, companyId: companyA, grants: templateGrants('owner') }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )

  // The cowhide line is the main material; a made-up kangaroo (no leather basis: the BOM's area with its wastage) at 12.00 a ft².
  const { bom } = await ok('maker', 'GET', `/product/styles/${jacket}/revisions/${revision1}/bom`)
  const line = bom.lines.find((entry: Json) => entry.item.id === cowhide)
  await ok('maker', 'PATCH', `/product/styles/${jacket}/revisions/${revision1}/bom/lines/${line.id}`, { version: bom.revision.version, isMain: true })
  kangaroo = (
    await ok(
      'maker',
      'POST',
      '/product/materials',
      {
        code: 'T-KAN-10',
        name: 'Made-up kangaroo 1.0 mm',
        kind: 'LEATHER',
        baseUom: 'FT2',
        purchaseUom: 'HIDE',
        purchaseFactor: '30',
        consumptionUom: 'FT2',
        animalSpecies: 'kangaroo',
        tannage: 'CHROME',
        grade: 'A',
        finish: 'full grain',
        thicknessMinMm: '0.9',
        thicknessMaxMm: '1.1',
        requiresCrViTest: true,
        crViLimitMgKg: '3',
        standardCost: '12.00',
      },
      201,
    )
  ).material.id
  const leathers = await ok('maker', 'GET', `/product/styles/${jacket}/leathers`)
  await ok('maker', 'PUT', `/product/styles/${jacket}/leathers`, { version: leathers.version, itemIds: [cowhide, kangaroo] })
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the cost per leather (owr-s4-5a 1.3)', () => {
  it('refused without the cost grain (403 in words); another customer\'s product is not found; office only', async () => {
    const noCost = await call('noCost', 'GET', costsUrl)
    expect(noCost.statusCode, noCost.body).toBe(403)
    expect(noCost.json().error.message).toBe(NO_COST_GRAIN_WORDS)
    expect((await call('otherBrand', 'GET', costsUrl)).statusCode).toBe(404)
    for (const session of ['floor', 'partner']) expect((await call(session, 'GET', costsUrl)).statusCode).toBe(403)
  })

  it('the main leather costs what the cost sheet costs (the SAME number as price against cost); the kangaroo is dearer; Decimal strings', async () => {
    const answer = await ok('costs', 'GET', costsUrl)
    expect(answer).toMatchObject({ styleId: jacket, companyId: companyA, currency: 'EUR', baseSize: '52', kept: null })
    expect(answer.leathers.map((row: Json) => [row.itemId, row.main])).toEqual([
      [cowhide, true],
      [kangaroo, false],
    ])
    const [cow, kan] = answer.leathers
    expect(cow.costNow, "the seed's jacket costs completely").not.toBeNull()
    expect(kan.costNow).not.toBeNull()
    for (const row of answer.leathers) {
      expect(typeof row.costNow).toBe('string')
      expect(row.costNow).toMatch(DECIMAL)
      expect(row).toMatchObject({ standard: null, from: null, workedOut: false, missing: [] })
    }
    expect(new Dec(kan.costNow).gt(cow.costNow)).toBe(true)
    const pac = await ok('owner', 'GET', pacUrl)
    expect(cow.costNow).toBe(pac.costNow)
  })

  it('owr-s4-5 step 2: none kept, the rough standard of its kind stands in (ROUGH); the kangaroo = it + its own cost (worked out)', async () => {
    const typeId = newId()
    const [style] = await admin<{ productType: string; productTypeProfileId: string | null }>('SELECT "productType"::text AS "productType", "productTypeProfileId" FROM "Style" WHERE id = $1', [jacket])
    await admin(`INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "roughStandardCost") VALUES ($1, $2, 'S45-ROUGH', 'Made-up jackets', $3::"ProductType", 35000)`, [typeId, tenant, style!.productType])
    await admin('UPDATE "Style" SET "productTypeProfileId" = $1 WHERE id = $2', [typeId, jacket])
    const answer = await ok('costs', 'GET', costsUrl)
    const [cow, kan] = answer.leathers
    expect(cow).toMatchObject({ main: true, standard: '350', from: 'ROUGH', workedOut: false })
    const own = new Dec(kan.costNow).minus(cow.costNow)
    expect(kan).toMatchObject({ main: false, from: 'ROUGH', workedOut: true })
    expect(new Dec(kan.standard).minus('350').minus(own).abs().lte('0.000001')).toBe(true)
    // Back as it was: the Keep below reads the kept standard.
    await admin('UPDATE "Style" SET "productTypeProfileId" = $1 WHERE id = $2', [style!.productTypeProfileId, jacket])
  })
})

describe('Keep keeps ONE total; another leather is worked out on read (owr-s4-5a 1.4)', () => {
  it('after a Keep: the main leather = the kept total (KEPT); the kangaroo = the kept total + its own cost today (worked out)', async () => {
    // The owner keeps a cost alone (the company's own switch; the keep PG test proves the four eyes otherwise).
    const current = (await ok('owner', 'GET', `/costing/settings?companyId=${companyA}`)).settings
    const body = current.company
      ? { companyId: companyA, overheadPct: current.company.overheadPct, overheadFromTenant: current.company.overheadFromTenant, version: current.company.version }
      : { companyId: companyA, overheadPct: '0', overheadFromTenant: true }
    await ok('owner', 'PUT', '/costing/settings', { ...body, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone (made up).' })
    const before = await ok('costs', 'GET', costsUrl)
    const [cowNow, kanNow] = before.leathers
    const kept = await ok('owner', 'POST', keepUrl, { reason: 'First standard (made up).', expectedTotal: cowNow.costNow })
    expect(kept.mode).toBe('KEPT')

    const answer = await ok('costs', 'GET', costsUrl)
    expect(answer.kept).toMatchObject({ version: kept.kept.version })
    const [cow, kan] = answer.leathers
    const pac = await ok('owner', 'GET', pacUrl)
    expect(cow).toMatchObject({ main: true, standard: pac.kept.amount, from: 'KEPT', workedOut: false })
    // The kangaroo's own cost today (its cost now − the main leather's), on top of the ONE kept total.
    const own = new Dec(kanNow.costNow).minus(cowNow.costNow)
    expect(kan).toMatchObject({ main: false, from: 'KEPT', workedOut: true })
    expect(new Dec(kan.standard).minus(pac.kept.amount).minus(own).abs().lte('0.000001')).toBe(true)
    expect(kan.standard).toMatch(DECIMAL)
    // Keep wrote ONE kind of standard (the product's finished items), nothing per leather: no new storage.
    const breakdowns = await admin<{ breakdown: Json }>(`SELECT s.breakdown FROM "StandardCost" s JOIN "Item" i ON i.id = s."itemId" JOIN "Variant" v ON v.id = i."variantId" WHERE v."styleId" = $1 AND s.status = 'FROZEN' AND s.breakdown->>'basis' = 'KEEP'`, [jacket])
    expect(breakdowns.length).toBeGreaterThan(0)
    for (const row of breakdowns) expect(Object.keys(row.breakdown)).not.toContain('byLeather')
  })
})
