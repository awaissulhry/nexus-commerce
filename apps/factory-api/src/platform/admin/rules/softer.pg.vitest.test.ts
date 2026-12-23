import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { sameAnswer } from '@nexus/factory-domain/org/rules'
import { WATCHED_RULES } from '@nexus/factory-domain/org/softer'
import { saveSeparation } from '../../../modules/inventory/counts-depth/separation'
import { putPayablesSettings } from '../../../modules/payables/settings'
import { changeSettings } from '../../../modules/people/privacy/privacy'
import { saveReleaseRule } from '../../../modules/quality/final/rule'
import { saveHoldSettings } from '../../../modules/quality/holds/settings'
import { saveDuties } from '../../../modules/quality/rules/duties'
import { saveCutoffs } from '../../../modules/sales/change-requests/settings'
import { saveMarginFloors } from '../../../modules/sales/price-waterfall/floors'
import { savePolicy } from '../../../modules/sales/returns/policy'
import { saveSalesSettings } from '../../../modules/sales/quotes/settings'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
import { fanOut, fanOutEvents } from '../../notifications/fan-out'
import { foundOf } from './read'
import { systemContext } from '../../outbox/system'
import { readableText } from '../../../testing/readable'
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * The Owner's bell for a rule of law, of safety or of money that got softer, on a throwaway PostgreSQL 17 database: the real saves of the
 * rules' own parts, then the worker's fan-out on what they wrote.
 *   1. one line to each Owner who reaches the company, never to who did it; it says what is let through now, never an amount;
 *   2. a stricter answer, or the same again, is nobody's news;
 *   3. every page that changes such a rule is heard, once for one save;
 *   4. a limit for supplier invoices that goes up asks for a fresh code, one that goes down does not.
 * Made-up names. Run with `node scripts/factory/run-pg-tests.mjs platform/admin/rules/softer`.
 */

type Json = Record<string, any>
const NS = 'rules-softer'
const T = seedUuid(NS, 'tenant')
const A = seedUuid(NS, 'company:A')
const B = seedUuid(NS, 'company:B')
let h: Harness
let app: FastifyInstance
let site = ''
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]

const PEOPLE = { otto: newId(), olga: newId(), bea: newId(), finn: newId() }
type Person = keyof typeof PEOPLE
/** Otto and Olga are Owners of everything; Bea is Owner of the other company only; Finn keeps the money and is no Owner. */
const ROLE: Record<Person, string> = { otto: 'owner', olga: 'owner', bea: 'owner', finn: 'finance' }
const permissionsOf = (key: string): Permission[] => [...templateOf(key)!.permissions, ...templateOf(key)!.grains.map((grain) => `money.${grain}` as Permission)]
const contextOf = (who: Person): SessionContext => ({ audience: 'office', tenantId: T, actorId: PEOPLE[who], grants: [{ permissions: permissionsOf(ROLE[who]), companies: who === 'bea' ? [B] : 'all', sites: 'all', parties: 'all' }] })
const callerOf = (who: Person) => callerFor(h.database, { ...contextOf(who), requestId: newId() } as RequestContext)
const save = async (who: Person, method: 'PUT' | 'POST', url: string, payload: unknown): Promise<Json> => {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': who }, payload: payload as object })
  expect(answer.statusCode, `${url} ${answer.body.slice(0, 500)}`).toBeLessThan(300)
  return answer.json()
}

let seen = new Set<string>()
/** The worker's turn on every event since the last one; who was told what. */
async function told(): Promise<Record<string, Json>> {
  const events = (await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2) ORDER BY id`, [T, fanOutEvents()])).filter((row) => !seen.has(row.id))
  const before = new Set((await admin(`SELECT id FROM "Notification"`)).map((row) => row.id))
  for (const row of events) {
    seen.add(row.id)
    await fanOut(callerFor(h.database, systemContext(T, `test-${newId()}`)), { ...row, eventId: row.id, occurredAt: new Date(row.occurredAt).toISOString() } as never)
  }
  const made = (await admin(`SELECT id, "userId", category, "messageKey", params, "recordLabel", anchor, "actorId" FROM "Notification" WHERE "messageKey" LIKE 'notifications.rules.%'`)).filter((row) => !before.has(row.id))
  const names = Object.fromEntries(Object.entries(PEOPLE).map(([name, id]) => [id, name]))
  expect(new Set(made.map((row) => row.userId)).size, 'one line each').toBe(made.length)
  return Object.fromEntries(made.map((row) => [names[row.userId]!, row]))
}

beforeAll(async () => {
  h = await startHarness('rules_softer')
  await seedCore({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => { const who = String(request.headers['x-test-session']); return who in PEOPLE ? contextOf(who as Person) : null }) },
  )
  site = (await admin('SELECT id FROM "Site" WHERE "companyId" = $1 ORDER BY code LIMIT 1', [A]))[0]!.id
  for (const table of ['SalesSettings', 'PayablesSettings', 'InventorySettings', 'ProductionSettings', 'QualitySettings', 'PeopleSettings']) await admin(`DELETE FROM "${table}"`)
  for (const key of ['owner', 'finance'])
    if (!(await admin('SELECT id FROM "Role" WHERE key = $1', [key]))[0]) await admin(`INSERT INTO "Role" (id, "tenantId", key, name, audience, system, permissions, "requireMfa") VALUES ($1, $2, $3, $3, 'OFFICE', true, $4, false)`, [newId(), T, key, permissionsOf(key)])
  for (const [who, id] of Object.entries(PEOPLE)) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, T, `${who}@seed.example`, `Seed ${who}`])
    const role = (await admin('SELECT id FROM "Role" WHERE key = $1', [ROLE[who as Person]]))[0]!.id
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom") VALUES ($1, $2, $3, $4, $5, $6::uuid[], now() - interval '1 day')`, [newId(), T, id, role, who !== 'bea', who === 'bea' ? [B] : []])
  }
  await told()
}, 300_000)
afterAll(async () => {
  await app?.close()
  await h?.close()
})

describe('a rule gets softer', () => {
  it('a supplier invoice may ask more: a fresh code first, then a line to both Owners of that company, without the figure', async () => {
    let codes = 0
    const limits = (body: Json) => putPayablesSettings(callerOf('finn'), { companyId: A, ...body } as never, { stepUp: () => void (codes += 1) })
    const first = await limits({ priceTolerancePct: '50' })
    expect(codes).toBe(1)
    const lines = await told()
    expect(Object.keys(lines).sort()).toEqual(['olga', 'otto'])
    expect(lines.otto).toMatchObject({ category: 'ALERT', messageKey: 'notifications.rules.softer.invoicePrice', anchor: 'rule:invoicePrice', actorId: PEOPLE.finn, params: { actorId: PEOPLE.finn } })
    expect(readableText(lines)).not.toContain('50')
    // Lower again, and the other limit as it is: no code, nobody's news.
    const second = await limits({ version: (first.company as Json).version, priceTolerancePct: '10' })
    expect(codes).toBe(1)
    expect(await told()).toEqual({})
    // Without the code nothing is saved.
    const no = putPayablesSettings(callerOf('finn'), { companyId: A, version: (second.company as Json).version, quantityTolerancePct: '5' } as never, { stepUp: () => { throw new Error('no code') } })
    await expect(no).rejects.toThrow('no code')
    expect((await admin('SELECT "quantityTolerancePct" AS q FROM "PayablesSettings" WHERE id = $1', [A]))[0]!.q).toBeNull()
  })

  it('who did it hears nothing; the other Owner does; an Owner of another company does not', async () => {
    const settings = { companyId: A, marginFloorPct: '20', discountLimitPct: '30', defaultValidityDays: 30, defaultDepositPct: '30' }
    let codes = 0
    await saveSalesSettings(callerOf('otto'), settings as never, undefined, () => void (codes += 1))
    expect(codes).toBe(1)
    const lines = await told()
    expect(Object.keys(lines)).toEqual(['olga'])
    expect(lines.olga).toMatchObject({ messageKey: 'notifications.rules.softer.quoteDiscount' })
  })

  it('a rule of a site, by its page: the line names the site; back to strict is nobody’s news', async () => {
    const rules = (qualificationRule: string) => save('olga', 'POST', `/production/settings/${site}/floor-rules`, { qualificationRule })
    await rules('FREE')
    const lines = await told()
    expect(Object.keys(lines)).toEqual(['otto'])
    expect(lines.otto!.recordLabel).toBe((await admin('SELECT name FROM "Site" WHERE id = $1', [site]))[0]!.name)
    await rules('STRICT')
    expect(await told()).toEqual({})
  })

  it('several by one save: one line with how many; for every company it names the group', async () => {
    await saveSeparation(callerOf('otto'), { companyId: null, version: 0, counterNotApprover: false, receiverNotMatcher: false, reason: 'Seed night shift' }, { stepUp: () => {} })
    const lines = await told()
    // Bea reaches the other company only, and it follows the rule for every company: they hear it too, on the company they reach.
    expect(Object.keys(lines).sort()).toEqual(['bea', 'olga'])
    expect((await admin(`SELECT "companyId" AS c, "recordId" AS r FROM "Notification" WHERE id = $1`, [lines.bea!.id]))[0]).toEqual({ c: B, r: B })
    expect(lines.bea).toMatchObject({ messageKey: 'notifications.rules.softerMany', params: { count: 2 } })
    expect(lines.olga).toMatchObject({ messageKey: 'notifications.rules.softerMany', params: { count: 2 }, anchor: 'rule:changed', recordLabel: (await admin('SELECT name FROM "Tenant" WHERE id = $1', [T]))[0]!.name })
  })

  it('a company whose own row is there for another card follows the rule for every company: its Owner hears it; with its own answer they do not', async () => {
    const forAll = async (counterNotApprover: boolean) => {
      const version = (await admin(`SELECT version FROM "InventorySettings" WHERE id = $1`, [T]))[0]!.version
      await saveSeparation(callerOf('otto'), { companyId: null, version, counterNotApprover, receiverNotMatcher: false, ...(counterNotApprover ? {} : { reason: 'Seed night shift' }) } as never, { stepUp: () => {} })
      return told()
    }
    await admin(`INSERT INTO "InventorySettings" (id, "tenantId", "companyId", "lowStockAlerts") VALUES ($1, $2, $1, false)`, [B, T])
    await forAll(true)
    expect(Object.keys(await forAll(false)).sort()).toEqual(['bea', 'olga'])
    await admin(`UPDATE "InventorySettings" SET "counterNotApprover" = true WHERE id = $1`, [B])
    await forAll(true)
    expect(Object.keys(await forAll(false))).toEqual(['olga'])
    await admin(`UPDATE "InventorySettings" SET "counterNotApprover" = NULL WHERE id = $1`, [B])
  })

  const none = { stepUp: () => {} }
  const versionOf = async (table: string, id: string) => (await admin(`SELECT version FROM "${table}" WHERE id = $1`, [id]))[0]?.version as number | undefined
  const customer = async () => {
    const id = newId()
    await admin(`INSERT INTO "Party" (id, "tenantId", code, kind, roles, "legalName") VALUES ($1, $2, $3, 'ORGANISATION', '{CUSTOMER}', 'Seed Racing')`, [id, T, `SEED-${id.slice(-6)}`])
    return id
  }

  it('who releases and who lets go, on each of the three pages that ask it: one line each time, also from the card that tells three pages', async () => {
    const one = await customer()
    const release = async (body: Json) => saveReleaseRule(callerOf('otto'), { companyId: A, version: (await versionOf('QualitySettings', A)) ?? 0, reason: 'Seed peak week', ...body } as never, none)
    await release({ releaseFourEyes: 'ALWAYS', secondPersonPartyIds: [one] })
    expect(await told()).toEqual({})
    await release({ releaseFourEyes: 'WHEN_REQUIRED', secondPersonPartyIds: [one] })
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.whoReleases', anchor: 'rule:whoReleases' } })
    // A customer off the list of those who always want a second person.
    await release({ releaseFourEyes: 'WHEN_REQUIRED', secondPersonPartyIds: [] })
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.whoReleases' } })
    await saveHoldSettings(callerOf('otto'), { companyId: A, version: (await versionOf('QualitySettings', A))!, placerMayRelease: true, reason: 'Seed peak week' }, none)
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.whoLetsGo' } })
    const duties = async (body: Json) => saveDuties(callerOf('otto'), { companyId: B, version: (await versionOf('QualitySettings', B)) ?? 0, reason: 'Seed peak week', ...body } as never, none)
    await duties({ releaseFourEyes: 'ALWAYS', fourEyesConditions: ['CUSTOMER', 'OVERRIDE'], secondPersonPartyIds: [one], placerMayRelease: false })
    expect(await told()).toEqual({})
    await duties({ releaseFourEyes: 'WHEN_REQUIRED', fourEyesConditions: ['OVERRIDE'], secondPersonPartyIds: [], placerMayRelease: true })
    expect((await admin(`SELECT DISTINCT type FROM "OutboxEvent" WHERE subject = $1 AND type LIKE 'quality.%rule%'`, [B])).length).toBe(3)
    const lines = await told()
    expect(Object.keys(lines).sort()).toEqual(['bea', 'olga'])
    expect(lines.olga).toMatchObject({ messageKey: 'notifications.rules.softerMany', params: { count: 2 } })
  })

  it('the lowest margin of one role, a return that costs less, one more role that sees a person’s figures: each has its line', async () => {
    await saveMarginFloors(callerOf('otto'), { companyId: A, version: (await versionOf('SalesSettings', A))!, floors: { finance: '0' } })
    const lines = await told()
    expect(Object.keys(lines)).toEqual(['olga'])
    expect(lines.olga).toMatchObject({ messageKey: 'notifications.rules.softer.quoteMarginRole', anchor: 'rule:quoteMargin' })
    await saveMarginFloors(callerOf('otto'), { companyId: A, version: (await versionOf('SalesSettings', A))!, floors: { finance: '30' } })
    expect(await told()).toEqual({})
    const returns = async (restockingFeePct: string) => savePolicy(callerOf('otto'), { companyId: A, version: await versionOf('SalesSettings', A), windowDays: 14, goodsDueDays: 14, freightPaidBy: null, conditions: null, restockingFeePct })
    await returns('20')
    expect(await told()).toEqual({})
    await returns('5')
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.returnFee' } })
    const figures = async (figureRoleKeys: string[]) => changeSettings(callerOf('otto'), A, { minimumGroupSize: 5, figureRoleKeys, reason: 'Seed peak week', version: await versionOf('PeopleSettings', A) }, none)
    await figures(['owner'])
    await told()
    await figures(['finance', 'owner'])
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.figureRoles', anchor: 'rule:smallestGroup' } })
  })

  it('the first own quote rules of a company take the fee and the limits of a cancel along: nothing gets softer unseen', async () => {
    const quotes = { marginFloorPct: '20', discountLimitPct: '15', defaultValidityDays: 30, defaultDepositPct: '30' }
    await saveSalesSettings(callerOf('otto'), quotes as never)
    await saveCutoffs(callerOf('otto'), { version: (await versionOf('SalesSettings', T))!, cancelCutoffStatus: 'IN_PRODUCTION', cancelCutoffDays: 10, changeCutoffStatus: 'READY', cancelFeePct: '15' }, undefined, { now: () => new Date() })
    await told()
    expect(await versionOf('SalesSettings', B)).toBeUndefined()
    const { settings } = await saveSalesSettings(callerOf('otto'), { companyId: B, ...quotes, discountLimitPct: '12' } as never)
    expect(await told()).toEqual({})
    expect((await admin('SELECT "cancelFeePct"::text AS fee, "cancelCutoffStatus" AS cancel, "cancelCutoffDays" AS days, "changeCutoffStatus" AS change, version FROM "SalesSettings" WHERE id = $1', [B]))[0]).toEqual({ fee: '15.0000', cancel: 'IN_PRODUCTION', days: 10, change: 'READY', version: (settings as Json).version })
    // The next save with the answered version goes through.
    await saveSalesSettings(callerOf('otto'), { companyId: B, ...quotes, version: (settings as Json).version } as never)
    expect(await told()).toMatchObject({ olga: { messageKey: 'notifications.rules.softer.quoteDiscount' } })
  })

  it('every watched rule is looked for under the name its own part writes into the history, and held against the answer its part starts with', async () => {
    const found = new Map((await foundOf(callerOf('otto'), { companyId: A, siteId: site })).map((rule) => [rule.id, rule]))
    for (const rule of WATCHED_RULES) {
      const own = found.get(rule.id)
      expect(own?.trail.type, rule.id).toBe(rule.table)
      // The sum beside the percent of one rule: the list shows the percent.
      if (rule.path === 'differenceToleranceAmount') continue
      expect(own?.trail.paths, rule.id).toContain(rule.written ?? rule.path)
      const usual = own?.margin ? own.margin.usualPct : own?.usual
      expect(sameAnswer(usual ?? null, rule.usual), `${rule.id}: ${String(usual)} is not ${String(rule.usual)}`).toBe(true)
    }
  })
})
