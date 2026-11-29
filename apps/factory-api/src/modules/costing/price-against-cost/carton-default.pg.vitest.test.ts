import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCostSheets } from '../../../../../../packages/factory-db/seed/cost-sheets'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owb-pd-f5: the carton's garments per carton from its packaging default (PackagingDefault.garmentsPerCarton) through the app's real
 * routes, on a throwaway PostgreSQL 17 database from the migrations and the core, cost sheets and pricing seeds (SEED-JKT-01, every
 * company's style, costed completely for company A; no packaging default yet), the owner's template (the screen works in A).
 *   - the CHECK refuses 0 and 10 001 (and the route's own bounds); only a carton default says it
 *   - a product with a carton default and no number typed: missing while the default says none; a known cost now once it does
 *     (its cost ÷ the garments)
 *   - Keep and price against cost agree: Keep takes the cost now price against cost read (no TOTAL_MOVED), and its version keeps
 *     the carton's share
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs costing/price-against-cost/carton-default`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owb-pd-f5-carton-default'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const jacket = id('product:style:JKT-01')
const revision1 = id('product:revision:JKT-01:1')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `t-${run}-${++keys}`

const grantOf = (permissions: readonly string[]): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' })
const templateGrants = (name: string): Grant[] => {
  const role = templateOf(name)!
  return [grantOf([...role.permissions, ...role.grains.map((grain) => grainPermission(grain))])]
}
const SESSIONS: Record<string, SessionContext> = {}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': 'owner', ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const pacUrl = `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`
const costNow = async (): Promise<string | null> => (await ok('GET', pacUrl)).costNow

beforeAll(async () => {
  db = await migratedDatabase('pd_f5_carton')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  // The owner, a real office person of the tenant (Keep approves alone in its name).
  const ownerId = newId()
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up owner', 'ACTIVE')`, [ownerId, tenant, `pd-f5-owner-${run}@example.com`])
  SESSIONS.owner = { audience: 'office', tenantId: tenant, actorId: ownerId, companyId: companyA, grants: templateGrants('owner') }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe("the carton's garments per carton from its packaging default (owb-pd-f5)", () => {
  let before: number
  let defaultId: string

  it('a carton default with no number: the share is missing; once the default says it, cost now is known with nothing typed', async () => {
    const plain = await costNow()
    expect(plain, "the seed's jacket costs completely").not.toBeNull()
    before = Number(plain)
    const carton = (await ok('POST', '/shipping/packaging/types', { companyId: companyA, kind: 'CARTON', name: `Made-up export carton ${run}`, cost: { perUnit: '1.20', currency: 'EUR' } }, 201)).type
    const made = (await ok('POST', '/shipping/packaging/defaults', { companyId: companyA, packagingTypeId: carton.id, styleId: jacket }, 201)).default
    expect(made.garmentsPerCarton).toBeNull()
    defaultId = made.id
    expect(await costNow(), 'how many garments a carton holds is not said yet').toBeNull()
    const changed = (await ok('PATCH', `/shipping/packaging/defaults/${defaultId}`, { version: made.version, garmentsPerCarton: 12 })).default
    expect(changed.garmentsPerCarton).toBe(12)
    // 1.20 ÷ 12 = 0.10 a garment.
    expect(Number(await costNow())).toBeCloseTo(before + 0.1, 6)
  })

  it('the CHECK refuses 0 and 10 001; the route keeps to 1 to 10 000; only a carton default says it', async () => {
    await expect(admin(`UPDATE "PackagingDefault" SET "garmentsPerCarton" = 0 WHERE id = $1`, [defaultId])).rejects.toThrow(/PackagingDefault_garments_per_carton_range/)
    await expect(admin(`UPDATE "PackagingDefault" SET "garmentsPerCarton" = 10001 WHERE id = $1`, [defaultId])).rejects.toThrow(/PackagingDefault_garments_per_carton_range/)
    const now = (await ok('GET', `/shipping/packaging/defaults?companyId=${companyA}&styleId=${jacket}`)).defaults.find((row: Json) => row.id === defaultId)
    expect((await call('PATCH', `/shipping/packaging/defaults/${defaultId}`, { version: now.version, garmentsPerCarton: 10001 })).statusCode).toBe(400)
    const bag = (await ok('POST', '/shipping/packaging/types', { companyId: companyA, kind: 'POLYBAG', name: `Made-up polybag ${run}`, cost: { perUnit: '0.05', currency: 'EUR' } }, 201)).type
    const refused = await call('POST', '/shipping/packaging/defaults', { companyId: companyA, packagingTypeId: bag.id, styleId: jacket, garmentsPerCarton: 5 })
    expect(refused.statusCode, refused.body).toBe(400)
    expect(refused.json().error.message).toBe('Only a carton default says how many garments one carton holds.')
  })

  it('Keep and price against cost agree: Keep takes the cost now it read, keeps it, and its version keeps the carton share', async () => {
    // The owner keeps costs alone in company A (no second person in this database).
    await ok('PUT', '/costing/settings', { companyId: companyA, overheadPct: '0', overheadFromTenant: true, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone (made up).' })
    const read = await costNow()
    expect(read).not.toBeNull()
    const kept = await ok('POST', `/costing/styles/${jacket}/revisions/${revision1}/keep`, { reason: 'The carton default is said (made up).', expectedTotal: read })
    expect(kept.mode).toBe('KEPT')
    expect(Number(kept.kept.amount)).toBeCloseTo(Number(read), 6)
    // Price against cost reads the same kept amount, and the cost now is still the same number.
    const after = await ok('GET', pacUrl)
    expect(Number(after.kept.amount)).toBeCloseTo(Number(read), 2)
    expect(after.costNow).toBe(read)
    const lines = await admin<{ label: string; unitCost: string }>(`SELECT label, "unitCost"::text AS "unitCost" FROM "CostSheetLine" WHERE "costSheetId" = $1 AND category = 'PACKAGING'`, [kept.costSheetId])
    expect(lines.some((line) => line.label.endsWith(": one garment's share") && Number(line.unitCost) === 0.1)).toBe(true)
  })
})
