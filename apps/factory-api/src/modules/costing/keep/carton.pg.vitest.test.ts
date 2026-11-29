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
import { seed as seedPacking } from '../../../../../../packages/factory-db/seed/packing'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'

/**
 * owb-pd-f4 on the local stack with the app's real routes: the garments per carton of the live cost. The packing seed gives SEED-JKT-01
 * a default carton (company A's 60x40x40), so its cost now needs how many garments the carton holds — a number no column keeps. With
 * none kept the cost now is honestly "not known yet" (CARTON_PIECES), on the Cost tab and in price against cost alike. Typed under
 * More it counts (a what-if) and Keep writes the number it used; from then on the Cost tab, price against cost and Keep read the
 * style's newest kept number with nothing typed, and agree. A number typed under More still wins. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs costing/keep/carton`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owb-pd-f4-carton'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const jacket = id('product:style:JKT-01')
const revision1 = id('product:revision:JKT-01:1')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `t-${run}-${++keys}`

const finance = newId()
const SESSIONS: Record<string, SessionContext> = {}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const pacUrl = `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`
const keepUrl = `/costing/styles/${jacket}/revisions/${revision1}/keep`
const componentsUrl = (typed?: number) => `/costing/styles/${jacket}/revisions/${revision1}/components?companyId=${companyA}${typed === undefined ? '' : `&piecesPerCarton=${typed}`}`
/** The Cost tab's cost now: the components' base-size total (null while a part is missing). */
const costNowOf = (components: Json): string | null => {
  const cell = (components.split as Json[]).find((entry) => entry.size === components.style.baseSize)
  return cell?.complete ? cell.total : null
}

beforeAll(async () => {
  db = await migratedDatabase('owb_pd_f4_carton')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  await seedPacking({ db: database, namespace: NS })
  await database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: new Date(), actorId: newId() }))
  const role = (await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'finance'`, [tenant]))[0]!.id
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up finance', 'ACTIVE')`, [finance, tenant, `pd-f4-finance-${run}@example.com`])
  await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], now() - interval '30 days')`, [newId(), tenant, finance, role])
  const template = templateOf('finance')!
  const grant: Grant = { permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain))] as Permission[], companies: 'all', sites: 'all', parties: 'all' }
  // The screen works in company A (the seed's jacket is every company's, so its cost is A's).
  SESSIONS.finance = { audience: 'office', tenantId: tenant, actorId: finance, companyId: companyA, grants: [grant] }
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

describe('the garments per carton of the live cost (owb-pd-f4)', () => {
  it('none kept: the cost now is not known yet — the Cost tab asks how many garments the carton holds, price against cost has no cost now', async () => {
    const components = await ok('finance', 'GET', componentsUrl())
    expect(components.piecesPerCarton).toBeNull()
    expect(components.missing.map((entry: Json) => entry.code)).toContain('CARTON_PIECES')
    expect(costNowOf(components)).toBeNull()
    expect((await ok('finance', 'GET', pacUrl)).costNow).toBeNull()
  })

  it('typed under More it counts, Keep writes the number it used; then the three reads agree with nothing typed, and a typed number still wins', async () => {
    const typed = await ok('finance', 'GET', componentsUrl(12))
    expect(typed.piecesPerCarton).toBe(12)
    expect(typed.missing.map((entry: Json) => entry.code)).not.toContain('CARTON_PIECES')
    const seen = costNowOf(typed)
    expect(seen).not.toBeNull()
    // Keep with the number the cost now was read with: the version keeps it.
    const kept = await ok('finance', 'POST', keepUrl, { reason: 'The carton holds 12 (made up).', expectedTotal: seen, piecesPerCarton: 12 })
    const [sheet] = await admin<{ pieces: number | null }>(`SELECT (inputs->'components'->>'piecesPerCarton')::int AS pieces FROM "CostSheet" WHERE id = $1`, [kept.costSheetId])
    expect(sheet!.pieces).toBe(12)

    // Nothing typed: the Cost tab and price against cost read the kept 12, and the same cost now.
    const plain = await ok('finance', 'GET', componentsUrl())
    expect(plain.piecesPerCarton).toBe(12)
    expect(plain.missing.map((entry: Json) => entry.code)).not.toContain('CARTON_PIECES')
    expect(Number(costNowOf(plain))).toBe(Number(seen))
    const pac = await ok('finance', 'GET', pacUrl)
    expect(Number(pac.costNow)).toBe(Number(seen))

    // A number typed under More still wins (a what-if): more garments share the carton, the cost now is lower.
    const whatIf = await ok('finance', 'GET', componentsUrl(24))
    expect(whatIf.piecesPerCarton).toBe(24)
    expect(Number(costNowOf(whatIf))).toBeLessThan(Number(seen))
  })

  it('Keep with nothing typed counts with the kept number: the cost now as read is accepted, not refused as missing', async () => {
    const seen = costNowOf(await ok('finance', 'GET', componentsUrl()))
    const response = await call('finance', 'POST', keepUrl, { reason: 'Again (made up).', expectedTotal: seen })
    // Kept already today (KEPT_TODAY) or the same as kept: refused for that, never for a missing carton number.
    const issues = (response.json().error?.issues ?? []).map((issue: Json) => String(issue.path))
    expect(issues).not.toContain('refusal/MISSING_PARTS')
    expect(issues.some((path: string) => path.startsWith('missing/'))).toBe(false)
  })
})
