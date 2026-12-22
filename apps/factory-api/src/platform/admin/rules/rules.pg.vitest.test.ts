import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ROLE_TEMPLATES, templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { FACTORY_RULES, RULE_IDS, sameAnswer, type RuleId } from '@nexus/factory-domain/org/rules'
import { DEFAULT_MINIMUM_GROUP } from '@nexus/factory-domain/people/privacy/groups'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
import { backToUsual } from './back'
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
    // Nobody changed one, so none says so. What is not usual without anybody: a site from before today makes no basket and runs no plan by itself.
    expect(answer.rules.filter((entry: Json) => entry.changed)).toEqual([])
    expect(answer.changed).toBe(0)
    expect(answer.rules.filter((entry: Json) => entry.fromStart).map((entry: Json) => entry.id).filter((id: string) => !['basketsAtPrint', 'morningRun', 'cutOff', 'carriedBy'].includes(id))).toEqual([])
    for (const entry of answer.rules) expect([entry.changedAt, entry.changedBy, entry.times], entry.id).toEqual([null, null, 0])
    expect(rule(answer, 'quoteMargin')).toMatchObject({ now: null, usual: null, margin: { nowPct: '20', usualPct: '20' }, mayChange: true })
    expect(rule(answer, 'adjustYes')).toMatchObject({ now: null, cost: { now: null } })
  })

  it('a warehouse has no morning run, and that is usual there', async () => {
    const warehouse = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'WHX', 'Seed warehouse X', 'WAREHOUSE')`, [warehouse, T, A])
    expect(rule(await list('owner', A, warehouse), 'morningRun')).toMatchObject({ now: null, usual: null, changed: false, fromStart: false })
    expect(rule(await list('owner'), 'morningRun').usual).not.toBeNull()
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
    // Put back: usual again, and the list still says that it was changed and by whom.
    expect(rule(after, 'tooMany')).toMatchObject({ now: 'STRICT', changed: false, times: 2, changedBy: { name: 'Seed owner' }, mineAt: rule(after, 'tooMany').changedAt })
    // Each reader reads their own last change of it.
    expect(rule(await list('production_manager'), 'tooMany').mineAt < rule(after, 'tooMany').mineAt).toBe(true)
    expect(rule(await list('planner'), 'tooMany')?.mineAt ?? null).toBeNull()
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

  it('no rule about money for somebody who may not see that money: not its name, not its amount, not that or by whom it was changed', async () => {
    // Each of the money rules has another answer than the usual one, given by the owner.
    await ok('owner', 'PUT', '/sales/settings', { companyId: A, marginFloorPct: '31', discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: null })
    await admin(`UPDATE "SalesSettings" SET "marginFloorPct" = 32 WHERE id = $1`, [A])
    const MONEY = { quoteMargin: 'margin', adjustYes: 'cost', costKeeper: 'cost', smallRest: 'price' } as const
    for (const role of officeRoles) {
      const answer = await list(role.key)
      const held = new Set<string>(role.grains)
      for (const [id, grain] of Object.entries(MONEY)) if (!held.has(grain)) expect(rule(answer, id), `${role.key} ${id}`).toBeUndefined()
      expect(answer.changed, `${role.key}: the count says no more than the rows`).toBe(answer.rules.filter((entry: Json) => entry.changed).length)
    }
    expect(rule(await list('owner'), 'quoteMargin')).toMatchObject({ changed: true, margin: { nowPct: '32' } })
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

describe('the list says what the work does', () => {
  it('who changed it: only in the row the answer comes from, not a later change for every company', async () => {
    const asked = `/payables/settings?companyId=${A}`
    const own = (await ok('owner', 'GET', asked)).company
    await ok('finance', 'PUT', '/payables/settings', { companyId: A, ...(own ? { version: own.version } : {}), quantityTolerancePct: '3' })
    const group = (await ok('owner', 'GET', asked)).tenant
    await ok('owner', 'PUT', '/payables/settings', { companyId: null, ...(group ? { version: group.version } : {}), quantityTolerancePct: '9' })
    expect(rule(await list('owner'), 'invoiceQuantity')).toMatchObject({ now: '3.0000', changed: true, changedBy: { name: 'Seed finance' }, times: 1 })
    // The other company follows the one for every company, and that is the owner's.
    expect(rule(await list('owner', B, otherSite), 'invoiceQuantity')).toMatchObject({ now: '9.0000', changed: true, changedBy: { name: 'Seed owner' }, mayGoBack: false })
    const { version } = (await ok('owner', 'GET', asked)).tenant
    await ok('owner', 'PUT', '/payables/settings', { companyId: null, version, quantityTolerancePct: null })
  })

  it('a role, a carrier or a kind of material with another answer is said, with how many', async () => {
    for (const key of ['sales', 'finance']) await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, $3, $3, '{}', false)`, [newId(), T, key])
    await admin(`UPDATE "SalesSettings" SET "marginFloorByRole" = '{"sales": "10", "finance": "32"}' WHERE id = $1`, [A])
    expect(rule(await list('owner'), 'quoteMargin')).toMatchObject({ margin: { nowPct: '32' }, others: { of: 'roles', count: 1 } })
    for (const [day, carrier] of [['MONDAY', 'SEED1'], ['TUESDAY', 'SEED1'], ['MONDAY', 'SEED2']]) await admin(`INSERT INTO "CarrierCutOff" (id, "tenantId", "companyId", "siteId", "carrierCode", weekday, "cutOffTime") VALUES ($1, $2, $3, $4, $5, $6, '14:00')`, [newId(), T, A, site, carrier, day])
    expect(rule(await list('owner'), 'cutOff').others).toEqual({ of: 'carriers', count: 2 })
    expect(rule(await list('owner'), 'materialMore').others).toBeUndefined()
    await admin(`INSERT INTO "ProductSettings" (id, "tenantId", "companyId", "consumptionToleranceByKind") VALUES ($1, $2, $3, '{"LEATHER": {"rule": "MATCH"}}')`, [A, T, A])
    expect(rule(await list('owner'), 'materialMore').others).toEqual({ of: 'kinds', count: 1 })
  })
})

describe('back to the usual', () => {
  let codes = 0
  const how = () => ({ stepUp: () => void (codes += 1), key: newId() })
  const press = (who: string, ruleId: string, undo: boolean, companyId = B, at = otherSite) =>
    backToUsual(callerFor(h.database, { ...sessions[who]!, requestId: newId() } as RequestContext), { rule: ruleId as RuleId, companyId, siteId: at, undo }, how())

  it('every rule the list may take back gets the usual answer through its own part, and Undo gives the one before', async () => {
    // Company B gave every rule another answer, in its own rows.
    const row = (table: string, id: string, values: Record<string, unknown>) =>
      admin(`INSERT INTO "${table}" (id, "tenantId", ${Object.keys(values).map((name) => `"${name}"`).join(', ')}) VALUES ($1, $2, ${Object.keys(values).map((_, index) => `$${index + 3}`).join(', ')})`, [id, T, ...Object.values(values)])
    const company = { companyId: B }
    const ofSite = { companyId: B, siteId: otherSite }
    await row('SalesSettings', B, { ...company, marginFloorPct: 25, discountLimitPct: 5, defaultValidityDays: 10, defaultDepositPct: 40, quoteRemindersEnabled: true, fittingRemindersEnabled: true, returnWindowDays: 14, returnGoodsDueDays: 10, returnFreightPaidBy: 'COMPANY', returnRestockingFeePct: 10 })
    await row('PurchasingSettings', B, { ...company, confirmationRemindersEnabled: true, leatherAreaTolerancePct: 7, confirmByHours: 24, reminderCadenceDays: 3 })
    await row('PayablesSettings', B, { ...company, remittanceMailOn: true })
    await row('ReceivablesSettings', B, { ...company, paymentNoticeToCustomerOn: true })
    await row('QualitySettings', B, { ...company, crViEvidenceRule: 'LOT_REPORT_REQUIRED', releaseFourEyes: 'ALWAYS', placerMayRelease: true, stopAtRejectNumber: true, benchUndoSeconds: 30 })
    await row('InventorySettings', B, { ...company, backDatingDays: 3, lowStockAlerts: false, counterNotApprover: false, receiverNotMatcher: false, separationOffReason: 'One person at night', adjustmentApprovalAmount: 70_000 })
    await row('PeopleSettings', B, { ...company, earlyClockInFromShiftStart: false, lateGraceMinutes: 5, overtimeUnitMinutes: 30, roundingMinutes: 15, autoClockOutAfterMinutes: 60, fixedBreaks: true, minimumGroupSize: DEFAULT_MINIMUM_GROUP + 2, standardReviewPercent: 40, standardReviewMinBundles: 9 })
    await admin('DELETE FROM "ProductionSettings" WHERE id = $1', [otherSite])
    await row('ProductionSettings', otherSite, { ...ofSite, standardBundleSize: 5, quantityGuard: 'WARN', skippedOperationRule: 'WARN', scrapApprovalLimit: 3, bundleCodeMode: 'COUPON_PER_OPERATION', stuckBundleHours: 9, qualificationRule: 'STRICT', shadeRule: 'OFF', hidePhotoRequired: true, basketsAtPrint: false })
    await row('PlantSettings', otherSite, { ...ofSite, hazardReportOnLock: false })
    await row('PlanningSettings', otherSite, { ...ofSite, horizonWeeks: 20, dayBucketWeeks: 3, weekBucketWeeks: 10, defaultEfficiencyPct: 70, scheduledRunTime: '03:15' })

    const start = await list('owner', B, otherSite)
    const able = start.rules.filter((entry: Json) => entry.mayGoBack).map((entry: Json) => entry.id)
    // Not from the list: more than one value, an amount, or a rule its page keeps with an address.
    expect(start.rules.filter((entry: Json) => (entry.changed || entry.fromStart) && !entry.mayGoBack).map((entry: Json) => entry.id).sort()).toEqual(['adjustYes', 'quoteMargin'])
    expect(able.length).toBeGreaterThan(35)
    for (const id of able) {
      const before = rule(await list('owner', B, otherSite), id)
      const gone = await press('owner', id, false)
      expect(gone, id).toMatchObject({ changed: false, mayGoBack: false })
      expect(sameAnswer(gone.now, before.usual), id).toBe(true)
      const again = await press('owner', id, true)
      expect(again, `undo ${id}`).toMatchObject({ changed: true, changedBy: { name: 'Seed owner' } })
      expect(sameAnswer(again.now, before.now), `undo ${id}: ${JSON.stringify(again.now)}`).toBe(true)
    }
    // Everything else of each row stayed: the list is as it was, but for who changed it last.
    const end = await list('owner', B, otherSite)
    const answers = (from: Json) => from.rules.map((entry: Json) => [entry.id, entry.now === null ? null : String(entry.now), entry.cost?.now ?? entry.margin?.nowPct ?? null])
    expect(answers(end)).toEqual(answers(start))
    // A safety rule or a switch that lets more through asked for a fresh code, as on its page.
    expect(codes).toBeGreaterThan(5)
  }, 240_000)

  it('over the route: who may only read is refused; nobody takes back the press of another person, or an old answer', async () => {
    const ask = { rule: 'lateMinutes', companyId: B, siteId: otherSite }
    const reader = officeRoles.find((role) => role.permissions.includes('people.attendance.view' as never) && !role.permissions.includes('people.attendance.settings' as never))!
    expect((await call(reader.key, 'POST', '/admin/rules/back', ask)).statusCode).toBe(403)
    expect((await call('nobody', 'POST', '/admin/rules/back', ask)).statusCode).toBe(404)
    expect((await ok('owner', 'POST', '/admin/rules/back', ask)).rule).toMatchObject({ now: 0, changed: false, mayGoBack: false })
    // Not theirs to undo: the last change is the owner's.
    expect((await call('onlyB', 'POST', '/admin/rules/back', { ...ask, undo: true })).statusCode).toBe(409)
    expect((await ok('owner', 'POST', '/admin/rules/back', { ...ask, undo: true })).rule).toMatchObject({ now: 5, changed: true })
    expect((await call('owner', 'POST', '/admin/rules/back', { ...ask, undo: true })).statusCode).toBe(409)
    // A rule that is usual already: nothing is written.
    const trail = async () => (await admin(`SELECT count(*)::int AS n FROM "AuditLog"`))[0]!.n
    const n = await trail()
    await ok('owner', 'POST', '/admin/rules/back', { rule: 'planWeekly', companyId: A, siteId: site })
    expect(await trail()).toBe(n)
  })
})
