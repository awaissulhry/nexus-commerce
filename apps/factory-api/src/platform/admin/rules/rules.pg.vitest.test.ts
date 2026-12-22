import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ROLE_TEMPLATES, templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { FACTORY_RULES, RULE_IDS } from '@nexus/factory-domain/org/rules'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * Every rule of a company in one read, with the app's real routes on a throwaway PostgreSQL 17 database and the roles as their templates:
 *   1. each rule stands once, in the list's order; a company nobody touched has the usual answers, and nothing says who changed them;
 *   2. a rule changed on its own page is "changed", with the person and the moment; the usual answer again is "not changed";
 *   3. each role finds only the rules their role reads on their own page, and no amount they may not see; another company is not there.
 * Made-up names. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/rules`.
 */

let h: Harness
let app: FastifyInstance
const NS = 'rules-list'
const T = seedUuid(NS, 'tenant')
const A = seedUuid(NS, 'company:A')
const B = seedUuid(NS, 'company:B')
type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
let site = ''
let otherSite = ''

const officeRoles = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const actor = Object.fromEntries([...officeRoles.map((role) => role.key), 'onlyB', 'nobody'].map((who) => [who, newId()])) as Record<string, string>
const held = (key: string): Permission[] => {
  const role = templateOf(key)!
  return [...role.permissions, ...role.grains.map((grain) => `money.${grain}` as Permission)]
}
const office = (who: string, permissions: Permission[], companies: Grant['companies'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId: actor[who]!, grants: [{ permissions, companies, sites: 'all', parties: 'all' }], stepUp: true }) as unknown as SessionContext
let sessions: Record<string, SessionContext> = {}

const call = (who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': who }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<Json> {
  const answer = await call(who, method, url, payload)
  expect(answer.statusCode, `${method} ${url} ${answer.body.slice(0, 700)}`).toBeLessThan(300)
  return answer.json()
}
const list = (who: string, companyId = A, at: string | null = site) => ok(who, 'GET', `/admin/rules?companyId=${companyId}${at ? `&siteId=${at}` : ''}`)
const rule = (answer: Json, id: string): Json => answer.rules.find((entry: Json) => entry.id === id)

beforeAll(async () => {
  h = await startHarness('rules_list')
  await seedCore({ db: h.database, namespace: NS })
  sessions = { ...Object.fromEntries(officeRoles.map((role) => [role.key, office(role.key, held(role.key))])), onlyB: office('onlyB', held('owner'), [B]), nobody: office('nobody', ['companies.view']) }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => sessions[String(request.headers['x-test-session'])] ?? null) },
  )
  for (const [who, id] of Object.entries(actor)) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, T, `${who.toLowerCase()}@seed.example`, `Seed ${who}`])
  site = (await admin('SELECT id FROM "Site" WHERE "companyId" = $1 ORDER BY code LIMIT 1', [A]))[0]!.id
  otherSite = (await admin('SELECT id FROM "Site" WHERE "companyId" = $1 ORDER BY code LIMIT 1', [B]))[0]!.id
  // Whatever the seed set by hand is not what this test is about.
  for (const table of ['ProductionSettings', 'QualitySettings', 'InventorySettings', 'SalesSettings', 'PurchasingSettings', 'PayablesSettings', 'ReceivablesSettings', 'PlanningSettings', 'PlantSettings', 'ProductSettings', 'PeopleSettings']) await admin(`DELETE FROM "${table}" WHERE "tenantId" = $1`, [T])
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('a company nobody touched', () => {
  it('has every rule once, in the order of the list, each with the usual answer', async () => {
    const answer = await list('owner')
    expect(answer.rules.map((entry: Json) => entry.id)).toEqual([...RULE_IDS])
    // Two answers are not the usual one without a row: a site from before today makes no basket and runs no plan by itself.
    expect(answer.rules.filter((entry: Json) => entry.changed).map((entry: Json) => entry.id).filter((id: string) => !['basketsAtPrint', 'morningRun', 'cutOff', 'carriedBy'].includes(id))).toEqual([])
    for (const entry of answer.rules) expect([entry.changedAt, entry.changedBy], entry.id).toEqual([null, null])
    expect(rule(answer, 'quoteMargin')).toMatchObject({ now: null, usual: null, margin: { nowPct: '20', usualPct: '20' }, mayChange: true })
    expect(rule(answer, 'adjustYes')).toMatchObject({ now: null, cost: { now: null } })
  })

  it('without a site only the rules of the company; a site of another company is not found', async () => {
    const answer = await list('owner', A, null)
    expect(answer.rules.map((entry: Json) => entry.id)).toEqual(FACTORY_RULES.filter((entry) => !entry.site).map((entry) => entry.id))
    expect((await call('owner', 'GET', `/admin/rules?companyId=${A}&siteId=${otherSite}`)).statusCode).toBe(404)
  })
})

describe('a rule changed on its own page', () => {
  it('is changed here, with the person and the moment; one changed back is not', async () => {
    const before = (await list('owner')).changed
    const first = await ok('production_manager', 'POST', `/production/settings/${site}/floor-rules`, { quantityGuard: 'WARN', scrapApprovalLimit: 3 })
    await ok('owner', 'PUT', '/people/attendance/settings', { companyId: A, version: null, earlyClockInFromShiftStart: true, lateGraceMinutes: 5, overtimeUnitMinutes: 15, roundingMinutes: 0, autoClockOutAfterMinutes: null, fixedBreaks: true })
    await ok('owner', 'PUT', '/inventory/rules/adjustment-approval', { companyId: A, version: 0, amount: 50_000 })
    const answer = await list('owner')
    expect(rule(answer, 'tooMany')).toMatchObject({ now: 'WARN', usual: 'STRICT', changed: true, changedBy: { name: 'Seed production_manager' }, mayChange: true })
    expect(rule(answer, 'scrapLimit')).toMatchObject({ now: 3, usual: null, changed: true, changedBy: { name: 'Seed production_manager' } })
    expect(Date.now() - Date.parse(rule(answer, 'tooMany').changedAt)).toBeLessThan(120_000)
    expect(rule(answer, 'lateMinutes')).toMatchObject({ now: 5, usual: 0, changed: true, changedBy: { name: 'Seed owner' } })
    expect(rule(answer, 'adjustYes')).toMatchObject({ now: null, cost: { now: 50_000, currency: 'EUR' }, changed: true, changedBy: { name: 'Seed owner' } })
    expect(rule(answer, 'stepSkipped')).toMatchObject({ changed: false, changedBy: null, changedAt: null })
    expect(answer.changed).toBe(before + 4)

    await ok('owner', 'POST', `/production/settings/${site}/floor-rules`, { quantityGuard: 'STRICT', version: first.version })
    const after = await list('owner')
    expect(rule(after, 'tooMany')).toMatchObject({ now: 'STRICT', changed: false, changedBy: null })
    // The other answer of the same row keeps the person who gave it.
    expect(rule(after, 'scrapLimit').changedBy.name).toBe('Seed production_manager')
    expect(after.changed).toBe(before + 3)
  })
})

describe('who finds what', () => {
  it('each role finds exactly the rules their role reads on their own page', async () => {
    const reads: Array<[string, string[]]> = [
      [`/sales/settings?companyId=${A}`, ['quoteDiscount', 'quoteDays', 'quoteReminders']],
      [`/sales/returns/policy?companyId=${A}`, ['returnDays', 'returnFee']],
      [`/purchasing/reminders/settings?companyId=${A}`, ['supplierReminders']],
      [`/payables/remittance/settings?companyId=${A}`, ['paymentMail']],
      [`/receivables/collections/settings?companyId=${A}`, ['moneyInMail']],
      [`/production/settings/${site}/floor-rules`, ['tooMany', 'bundleSize', 'oneShade']],
      [`/quality/rules?companyId=${A}`, ['whoReleases']],
      [`/product/settings?companyId=${A}`, ['productStates']],
      [`/inventory/rules?companyId=${A}`, ['backDays', 'countYes']],
      [`/shipping/settings/${site}`, ['cutOff']],
      [`/planning/settings/${site}`, ['planWeeks']],
      [`/people/attendance/settings?companyId=${A}`, ['earlyIn']],
      [`/people/privacy/companies/${A}`, ['smallestGroup']],
      [`/people/efficiency/review/rule?companyId=${A}`, ['standardPercent']],
      [`/plant/settings/lock?siteId=${site}`, ['lockReport']],
      [`/quality/settings?companyId=${A}`, ['leatherReport']],
    ]
    let none = 0
    for (const role of officeRoles) {
      const answer = await list(role.key)
      const ids = new Set(answer.rules.map((entry: Json) => entry.id))
      for (const [url, expected] of reads) {
        const status = (await call(role.key, 'GET', url)).statusCode
        if (status !== 200) none += 1
        for (const id of expected) expect(ids.has(id), `${role.key} ${id} (${status} ${url})`).toBe(status === 200)
      }
    }
    expect(none).toBeGreaterThan(20)
  }, 240_000)

  it('no amount for somebody who may not see that money: the rule is not there at all', async () => {
    for (const role of officeRoles) {
      const text = JSON.stringify(await list(role.key))
      const grains = new Set<string>(role.grains)
      if (!grains.has('cost')) expect(text, role.key).not.toContain('50000')
      if (!grains.has('cost')) expect(text, role.key).not.toContain('adjustYes')
      if (!grains.has('margin')) expect(text, role.key).not.toContain('nowPct')
    }
    expect(officeRoles.some((role) => !(role.grains as readonly string[]).includes('cost'))).toBe(true)
  })

  it('another company is not there, and somebody without any of the rights has an empty list', async () => {
    expect((await list('onlyB', A)).rules).toEqual([])
    expect((await list('onlyB', B, otherSite)).rules.length).toBe(RULE_IDS.length)
    expect(rule(await list('onlyB', B, otherSite), 'lateMinutes').now).toBe(0)
    expect(await list('nobody')).toEqual({ rules: [], changed: 0 })
  })
})
