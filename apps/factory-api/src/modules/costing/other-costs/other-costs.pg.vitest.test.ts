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
 * owb-pd-lm7s (S4 look match; design cost.js otherOf, walk 101 "Cost now goes up by € 6.50"): a style's other costs of one piece
 * through the app's real routes, on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and
 * …_product_other_costs_guards are real), the core, cost sheets and pricing seeds: SEED-JKT-01 (P1's own label, every company's
 * style, costed completely for company A), sessions from the test authenticator (the finance template; the screen works in A).
 *   - the wall: a person of company B only, and a person of another customer only (P3), see none of A's other costs of P1's product
 *   - the grain: without the cost grain the read and every write are 403
 *   - cost now goes up by the amount (the live components count it), and comes back when it is taken out
 *   - a name once per style and company whatever its case (409); a stale version (409); an amount above 0 and at most 99999 (400)
 *   - owr-s4-14c: a line's change and removal need costing.sheets.manage (403), are audited (before / after), and keep both walls
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/costing/other-costs`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owb-pd-lm7s-other-costs'
const id = (key: string) => seedUuid(NS, key)
const tenant = id('tenant')
const companyA = id('company:A')
const companyB = id('company:B')
const P3 = id('party:P3')
const jacket = id('product:style:JKT-01')
const revision1 = id('product:revision:JKT-01:1')
const run = randomBytes(4).toString('hex')
let keys = 0
const key = () => `t-${run}-${++keys}`

const grantOf = (permissions: readonly string[], scope: Partial<Grant> = {}): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all', ...scope })
const templateGrants = (name: string): Grant[] => {
  const role = templateOf(name)!
  return [grantOf([...role.permissions, ...role.grains.map((grain) => grainPermission(grain))])]
}
const MANAGE = ['costing.view', 'costing.sheets.manage', 'money.cost']
const SESSIONS: Record<string, SessionContext> = {
  // The screen works in company A (the seed's jacket is every company's, so its cost is A's).
  finance: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: templateGrants('finance') },
  // Every costing right but the cost grain.
  noGrain: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'costing.sheets.manage'])] },
  // The same rights over company B only.
  companyB: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyB, grants: [grantOf(MANAGE, { companies: [companyB] })] },
  // The same rights over another customer's products only (the brand wall: P1's own label is not theirs).
  otherCustomer: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(MANAGE, { parties: [P3] })] },
  // owr-s4-14c: reads the other costs (costing.view + the cost grain) and changes none (no costing.sheets.manage).
  viewer: { audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grantOf(['costing.view', 'money.cost'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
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
/** owr-s4-14c: the audit rows, read past row-level security (the throwaway database's owner login). */
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const auditOf = (costId: string) =>
  admin<{ action: string; before: Json | null; after: Json | null }>(`SELECT action, before, after FROM "AuditLog" WHERE "recordType" = 'StyleOtherCost' AND "recordId" = $1 ORDER BY at, id`, [costId])
const listUrl = `/costing/styles/${jacket}/other-costs`
const rowUrl = (costId: string) => `${listUrl}/${costId}`
const pacUrl = `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`
const costNow = async (): Promise<number> => {
  const answer = await ok('finance', 'GET', pacUrl)
  expect(answer.costNow, "the seed's jacket costs completely").not.toBeNull()
  return Number(answer.costNow)
}

beforeAll(async () => {
  db = await migratedDatabase('pd_lm7s_other_costs')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 16 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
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

describe('a style\'s other costs of one piece (owb-pd-lm7s)', () => {
  let freightId: string

  it('cost now goes up by the amount added (walk 101: "Cost now goes up by € 6.50")', async () => {
    expect((await ok('finance', 'GET', listUrl)).otherCosts).toEqual([])
    const before = await costNow()
    const added = await ok('finance', 'POST', listUrl, { name: 'Freight to the port', category: 'FREIGHT', amount: '6.50' }, 201)
    expect(added.otherCosts).toEqual([{ id: expect.any(String), name: 'Freight to the port', category: 'FREIGHT', amount: '6.5', version: 1 }])
    freightId = added.otherCosts[0].id
    expect(await costNow()).toBeCloseTo(before + 6.5, 6)
    // The live components show it as a typed line of every size (the components read names its company for a style of every company).
    const components = await ok('finance', 'GET', `/costing/styles/${jacket}/revisions/${revision1}/components?companyId=${companyA}`)
    expect(components.lines.filter((line: Json) => line.label === 'Freight to the port').map((line: Json) => [line.category, line.source, line.size, line.cost])).toEqual([['FREIGHT', 'TYPED', null, '6.5']])
    // OTHER goes in with the commissions, and counts too.
    const other = await ok('finance', 'POST', listUrl, { name: 'CE test and papers, the share of one piece', category: 'OTHER', amount: '0.40' }, 201)
    expect(other.otherCosts.map((row: Json) => [row.name, row.category, row.amount])).toEqual([
      ['Freight to the port', 'FREIGHT', '6.5'],
      ['CE test and papers, the share of one piece', 'OTHER', '0.4'],
    ])
    expect(await costNow()).toBeCloseTo(before + 6.9, 6)
  })

  it('a name once per style and company whatever its case (409), an amount above 0 and at most 99999 (400), a stale version (409)', async () => {
    const taken = await refused('finance', 'POST', listUrl, { name: 'FREIGHT TO THE PORT', category: 'DUTY', amount: '1' }, 409)
    expect(taken.message).toBe('A cost with this name is in the list already. Type another name.')
    await refused('finance', 'POST', listUrl, { name: 'Duty', category: 'DUTY', amount: '0' }, 400)
    await refused('finance', 'POST', listUrl, { name: 'Duty', category: 'DUTY', amount: '100000' }, 400)
    const changed = await ok('finance', 'PATCH', rowUrl(freightId), { version: 1, amount: '7.25', name: 'Freight to the port, by sea' })
    expect(changed.otherCosts.find((row: Json) => row.id === freightId)).toEqual({ id: freightId, name: 'Freight to the port, by sea', category: 'FREIGHT', amount: '7.25', version: 2 })
    await refused('finance', 'PATCH', rowUrl(freightId), { version: 1, amount: '8' }, 409)
    await refused('finance', 'DELETE', `${rowUrl(freightId)}?version=1`, undefined, 409)
  })

  it('the wall: company B and another customer see none of company A\'s other costs of P1\'s product', async () => {
    // Company B only: A is out of reach (404, as an unknown company); its own list of the shared style is its own (empty).
    await refused('companyB', 'GET', `${listUrl}?companyId=${companyA}`, undefined, 404)
    expect((await ok('companyB', 'GET', listUrl)).otherCosts).toEqual([])
    await refused('companyB', 'PATCH', rowUrl(freightId), { version: 2, amount: '1' }, 404)
    // Another customer's person: P1's private-label product is not found at all.
    await refused('otherCustomer', 'GET', listUrl, undefined, 404)
    await refused('otherCustomer', 'POST', listUrl, { name: 'Sneaky', category: 'OTHER', amount: '1' }, 404)
    await refused('otherCustomer', 'DELETE', `${rowUrl(freightId)}?version=2`, undefined, 404)
  })

  it('the grain: without the cost grain the read and every write are 403', async () => {
    await refused('noGrain', 'GET', listUrl, undefined, 403)
    await refused('noGrain', 'POST', listUrl, { name: 'Duty', category: 'DUTY', amount: '1' }, 403)
    await refused('noGrain', 'PATCH', rowUrl(freightId), { version: 2, name: 'Renamed' }, 403)
    await refused('noGrain', 'DELETE', `${rowUrl(freightId)}?version=2`, undefined, 403)
  })

  // owr-s4-14c (look round 2 SP-17; design cost.js:63 each line editable with ×): the per-line write path the Cost tab's rows use.
  it('owr-s4-14c: a line\'s change and its removal need costing.sheets.manage (403 without; the read stays), each audited with what it was and became; the walls hold for both', async () => {
    await refused('viewer', 'PATCH', rowUrl(freightId), { version: 2, amount: '9' }, 403)
    await refused('viewer', 'DELETE', `${rowUrl(freightId)}?version=2`, undefined, 403)
    expect((await ok('viewer', 'GET', listUrl)).otherCosts.map((row: Json) => row.name)).toContain('Freight to the port, by sea')
    // the party wall and the company wall for both writes (another customer's person: not found; company B: not found)
    await refused('otherCustomer', 'PATCH', rowUrl(freightId), { version: 2, name: 'Sneaky' }, 404)
    await refused('companyB', 'DELETE', `${rowUrl(freightId)}?version=2`, undefined, 404)
    // nothing refused changed the row
    expect((await ok('finance', 'GET', listUrl)).otherCosts.find((row: Json) => row.id === freightId)).toMatchObject({ name: 'Freight to the port, by sea', amount: '7.25', version: 2 })
    const audit = await auditOf(freightId)
    expect(audit.map((row) => row.action)).toEqual(['costing.addOtherCost', 'costing.changeOtherCost'])
    expect(audit[1]!.before).toMatchObject({ name: 'Freight to the port', category: 'FREIGHT' })
    expect(audit[1]!.after).toMatchObject({ name: 'Freight to the port, by sea', category: 'FREIGHT' })
  })

  it('taken out: the list and cost now come back', async () => {
    const before = await costNow()
    const left = await ok('finance', 'DELETE', `${rowUrl(freightId)}?version=2`)
    expect(left.otherCosts.map((row: Json) => row.name)).toEqual(['CE test and papers, the share of one piece'])
    expect(await costNow()).toBeCloseTo(before - 7.25, 6)
    // owr-s4-14c: the removal is audited with what was taken out
    const audit = await auditOf(freightId)
    expect(audit.map((row) => row.action)).toEqual(['costing.addOtherCost', 'costing.changeOtherCost', 'costing.removeOtherCost'])
    expect(audit[2]!.before).toMatchObject({ name: 'Freight to the port, by sea', category: 'FREIGHT' })
    expect(audit[2]!.after ?? null).toBeNull()
  })
})
