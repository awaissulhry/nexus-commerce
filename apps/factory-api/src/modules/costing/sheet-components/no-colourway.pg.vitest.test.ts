import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCostSheets } from '../../../../../../packages/factory-db/seed/cost-sheets'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { isNoColourway, noColourway, NO_COLOURWAY_WORDS } from './refusals'

/**
 * owr-s4-15c (look round 3 SP-16) — a product with no active colourway (the product seed's SEED-KS-01, a draft of our range with no
 * colourway) through the app's real routes, on a throwaway PostgreSQL 17 database from the migrations and the core + cost sheets seeds,
 * the owner's template (the screen works in company A):
 *   - the live components answer 404 with the same words AND the issue path `refusal/NO_COLOURWAY` (the Cost tab says what is
 *     missing and where to add it — never "something went wrong on the server")
 *   - price against cost does NOT fail: 200, no cost now, the agreed prices as they are (none for this product)
 *   - the cost in each leather answers the same 404 with the same refusal code
 *   - the refusal helper: a not-found DomainError with that path; any other not-found is not it
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs costing/sheet-components/no-colourway`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s4-15c-no-colourway'
const id = (key: string) => seedUuid(NS, key)
/** The product seed's later rows have ids of eight f's (product.ts `lastId`). */
const lastId = (key: string) => `ffffffff${id(key).slice(8)}`
const tenant = id('tenant')
const companyA = id('company:A')
const slider = lastId('product:style:KS-01')
const sliderRevision = lastId('product:revision:KS-01:1')
const run = randomBytes(4).toString('hex')

const grantOf = (permissions: readonly string[]): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' })
const templateGrants = (name: string): Grant[] => {
  const role = templateOf(name)!
  return [grantOf([...role.permissions, ...role.grains.map((grain) => grainPermission(grain))])]
}
const SESSIONS: Record<string, SessionContext> = {}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': 'owner' } })

beforeAll(async () => {
  db = await migratedDatabase('s4_15c_no_colourway')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  const ownerId = newId()
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, 'Made-up owner', 'ACTIVE')`, [ownerId, tenant, `s4-15c-owner-${run}@example.com`])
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

describe('a product with no active colourway (owr-s4-15c, SP-16)', () => {
  it('the seed holds the case: SEED-KS-01 with its revision and no active colourway', async () => {
    const [style] = await admin<{ code: string }>(`SELECT code FROM "Style" WHERE id = $1`, [slider])
    expect(style?.code).toBe('SEED-KS-01')
    expect(await admin(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [slider])).toHaveLength(0)
  })

  it('the live components: 404 with the same words and the issue path refusal/NO_COLOURWAY', async () => {
    const response = await get(`/costing/styles/${slider}/revisions/${sliderRevision}/components?companyId=${companyA}`)
    expect(response.statusCode, response.body).toBe(404)
    const error = response.json().error
    expect(error.code).toBe('not_found')
    expect(error.message).toBe(NO_COLOURWAY_WORDS)
    expect(error.issues).toMatchObject([{ path: 'refusal/NO_COLOURWAY', message: NO_COLOURWAY_WORDS }])
  })

  it('price against cost does not fail: 200, no cost now, its agreed prices as they are (none here)', async () => {
    const response = await get(`/costing/styles/${slider}/price-against-cost?revisionId=${sliderRevision}`)
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body.costNow).toBeNull()
    expect(body.kept).toBeNull()
    expect(body.rows).toEqual([])
    expect(body.lowestPriceForTarget).toBeNull()
  })

  it('the cost in each leather: the same 404 with the same refusal code (the screen words it, never a server fault)', async () => {
    const response = await get(`/costing/styles/${slider}/leather-costs?revisionId=${sliderRevision}&companyId=${companyA}`)
    expect(response.statusCode, response.body).toBe(404)
    expect(response.json().error.issues).toMatchObject([{ path: 'refusal/NO_COLOURWAY', message: NO_COLOURWAY_WORDS }])
  })

  it('the refusal helper: a not-found DomainError at refusal/NO_COLOURWAY; another not-found or another code is not it', () => {
    const refusal = noColourway()
    expect(refusal).toBeInstanceOf(DomainError)
    expect(refusal.code).toBe('not_found')
    expect(isNoColourway(refusal)).toBe(true)
    expect(isNoColourway(new NotFoundError(NO_COLOURWAY_WORDS))).toBe(false)
    expect(isNoColourway(new DomainError('conflict', NO_COLOURWAY_WORDS, [{ path: 'refusal/NO_COLOURWAY', message: NO_COLOURWAY_WORDS }]))).toBe(false)
    expect(isNoColourway(new Error(NO_COLOURWAY_WORDS))).toBe(false)
  })
})
