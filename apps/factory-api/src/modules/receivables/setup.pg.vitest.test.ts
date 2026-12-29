import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../packages/factory-db/seed/reasons'
import { seed as seedReceivables } from '../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor, type CommandCaller } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../platform/outbox/system'
import { fireDueTimers } from '../../platform/timers/fire'
import { onTimerFired, runLadder } from './ladder'
import { useReceivablesClock } from './store'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * What a person sets once about late customers, through the app's real routes on a throwaway PostgreSQL 17: the short facts of the money
 * topics by role and by country; the steps with the company's own words; who the Owner's switch holds back (the ladder's reminders, in the
 * API and in the database, never one a person wrote by hand, with steps or without); the switch itself (the Owner's, a fresh code); the
 * small-difference rule of a company that has no settings yet; two people at the same settings.
 * Run with `node scripts/factory/run-pg-tests.mjs receivables/setup`.
 */

type Json = Record<string, any>
const NS = 'receivables-setup'
const key = (name: string) => seedUuid(NS, name)
const ids = { tenant: key('tenant'), companyA: key('company:A'), companyB: key('company:B'), P1: key('party:P1'), finance: newId() }
const TENANT: TestTenant = { id: ids.tenant, slug: NS, companies: [{ id: ids.companyA, code: 'A' }, { id: ids.companyB, code: 'B' }] }

const grant = (permissions: readonly string[], companies: Grant['companies'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies, sites: 'all', parties: 'all' })
const office = (actorId: string, grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: ids.tenant, actorId, grants })
const fromTemplate = (name: string, actorId = newId()) => {
  const role = templateOf(name)!
  return office(actorId, [grant([...role.permissions, ...role.grains.map((g) => `money.${g}`)])])
}
const SESSIONS: Record<string, SessionContext> = {
  finance: fromTemplate('finance', ids.finance),
  second: fromTemplate('finance'),
  sales: fromTemplate('sales'),
  buyer: fromTemplate('buyer'),
  companyB: office(newId(), [grant(['invoices.view', 'receivables.view'], [ids.companyB])]),
}

let h: Harness
let app: FastifyInstance

let system: CommandCaller
let owner: { browser: Browser; secret: string }
let serial = 0
const clock = { at: new Date('2026-12-10T09:00:00.000Z') }
const idem = () => `rst-${randomBytes(4).toString('hex')}-${++serial}`

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown): Promise<LightMyRequestResponse> =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method !== 'GET' ? { 'idempotency-key': idem() } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const ok = async (response: Promise<LightMyRequestResponse>, status = 200): Promise<Json> => {
  const answer = await response
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json() as Json
}
const refusal = async (response: Promise<LightMyRequestResponse>, status: number): Promise<string[]> => {
  const answer = await response
  expect(answer.statusCode, answer.body).toBe(status)
  return (answer.json().error.issues ?? []).map((issue: Json) => issue.path)
}
const asOwner = async (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<{ status: number; body: Json }> => {
  const answer = await owner.browser.send(method as 'POST', url, body, method === 'GET' ? {} : { headers: { 'idempotency-key': idem() } })
  return { status: answer.status, body: answer.body as Json }
}
const outbox = async (type: string) => admin<{ id: string; payload: Json }>(`SELECT id, payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY id`, [ids.tenant, type])

/** The scheduler's tick of the date timers, then the worker's ladder handler for each timer that fired (once each). */
const handled = new Set<string>()
async function fireAndHandle(): Promise<number> {
  await fireDueTimers({ database: h.database, log: { info() {}, warn() {}, error() {} }, clock: { now: () => clock.at } })
  let prepared = 0
  for (const event of await outbox('timer.fired')) {
    if (handled.has(event.id)) continue
    handled.add(event.id)
    prepared += (await onTimerFired(system, event.payload))?.prepared.length ?? 0
  }
  return prepared
}

beforeAll(async () => {
  h = await startHarness('receivables_setup')
  await seedCore({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedEmail({ db: h.database, namespace: NS })
  await seedReceivables({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [ids.tenant])
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'fiona@example.com', 'Fiona Neri', 'ACTIVE')`, [ids.finance, ids.tenant])
  // The letterhead's c.c. art. 2250 data (made up), as the documents need it.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000000000', "fiscalCode" = '00000000000', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`, [ids.companyA, JSON.stringify({ line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' })])
  await h.database.withScope({ audience: 'office', tenantId: ids.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  const user = await addUser(h, TENANT, { email: `owner-${randomBytes(3).toString('hex')}@example.test`, role: 'owner' })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(TENANT.slug, user.email, user.password)
  if (signed.body.status !== 'signed_in') throw new Error(`owner sign-in: ${signed.status} ${JSON.stringify(signed.body)}`)
  owner = { browser, secret: await enrolTotp(h, browser) }
  useReceivablesClock({ now: () => clock.at })
  system = callerFor(h.database, systemContext(ids.tenant, `receivables-test-${newId()}`))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 300_000)

afterAll(async () => {
  useReceivablesClock(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

const settings = async (session = 'finance') => ok(call(session, 'GET', `/receivables/settings?companyId=${ids.companyA}`))
const put = (session: string, version: number | undefined, ladder: Json[], over: Json = {}) =>
  call(session, 'PUT', '/receivables/settings', { companyId: ids.companyA, ...(version === undefined ? {} : { version }), ladder, lateInterestMode: 'NONE', recoveryChargeAmount: null, minimumAmount: null, ...over })
const topics = (session: string, companyId = ids.companyA) => call(session, 'GET', `/invoicing/settings/topics?companyId=${companyId}`)

describe('the money topics: one short fact each, by right and by country', () => {
  it('finance reads them all; sales no bank account and no amount; the buyer and another company nothing', async () => {
    const all = await ok(topics('finance'))
    expect(all).toMatchObject({ companyId: ids.companyA, currency: 'EUR', inItaly: true })
    expect(all.topics).toMatchObject({ reminders: { on: false, steps: 3, ready: false, maySwitch: false, mayManage: true }, differences: { amount: null }, suppliers: { currency: 'EUR', twoPeopleAbove: expect.any(Number) } })
    expect(all.topics.bank).not.toBeNull()
    expect(all.topics.taxOffice).toEqual({ linked: expect.any(Boolean), practice: expect.any(Boolean), accountant: false, stopped: null })
    const sales = (await ok(topics('sales'))).topics
    expect(sales.bank).toBeNull()
    expect(sales.suppliers).toBeNull()
    expect(sales.differences).toEqual({})
    expect(sales.reminders).toMatchObject({ maySwitch: false, mayManage: false })
    expect((await topics('buyer')).statusCode).toBe(403)
    expect((await topics('companyB')).statusCode).toBe(404)
  })

  it('a company outside Italy has no tax office topic: no file is made for it', async () => {
    await admin(`UPDATE "Company" SET address = jsonb_set(address, '{country}', '"PK"') WHERE id = $1`, [ids.companyA])
    expect(await ok(topics('finance'))).toMatchObject({ inItaly: false, topics: { taxOffice: null } })
    await admin(`UPDATE "Company" SET address = jsonb_set(address, '{country}', '"IT"') WHERE id = $1`, [ids.companyA])
  })
})

describe('the steps, their words, and who the switch holds back', () => {
  it("a company's first change makes its own row; of two people at the same version the second is told", async () => {
    expect((await settings()).source).toBe('TENANT')
    const mine = await ok(put('finance', undefined, [{ offsetDays: 7, action: 'EMAIL', template: 'LATE_7', ownText: { it: 'Forse vi è sfuggita questa fattura:', en: null } }]))
    expect(mine).toMatchObject({ source: 'COMPANY', effective: { version: 2, remindersEnabled: false, ladder: [{ level: 1, offsetDays: 7, ownText: { it: 'Forse vi è sfuggita questa fattura:', en: null } }] }, switch: { on: false, blockers: [], mayChange: false } })
    const raced = await Promise.all([put('finance', 2, mine.effective.ladder.map((step: Json) => ({ offsetDays: 8, action: step.action, template: step.template, ownText: step.ownText }))), put('second', 2, [{ offsetDays: 9, action: 'EMAIL' }])])
    expect(raced.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
    expect((await settings()).effective.version).toBe(3)
    await ok(put('finance', 3, [{ offsetDays: 7, action: 'EMAIL', template: 'LATE_7', ownText: { it: 'Forse vi è sfuggita questa fattura:', en: null } }]))
  })

  it("the ladder writes with the company's words; while the switch is off it cannot leave: not by the API, not by the database", async () => {
    const [seededOne] = (await ok(call('finance', 'GET', '/receivables/reminders'))).reminders
    await ok(call('finance', 'POST', `/receivables/reminders/${seededOne.id}/cancel`, { version: seededOne.version, reason: 'Starting again' }))
    await runLadder({ database: h.database, log: { info() {}, warn() {}, error() {} } as never })
    await fireAndHandle()
    const [made] = (await ok(call('finance', 'GET', '/receivables/reminders'))).reminders
    expect(made).toMatchObject({ level: 1, byHand: false, status: 'PREPARED', language: 'it' })
    expect(made.text.body).toContain('Forse vi è sfuggita questa fattura:')
    expect(made.text.body).toContain('FT-2026-00001')
    expect(await refusal(call('finance', 'POST', `/receivables/reminders/${made.id}/approve`, { version: made.version, send: true }), 409)).toEqual(['reminder/SWITCHED_OFF'])
    const approved = (await ok(call('finance', 'POST', `/receivables/reminders/${made.id}/approve`, { version: made.version }))).reminder
    await expect(admin(`UPDATE "PaymentReminder" SET status = 'SENT', "sentAt" = now() WHERE id = $1`, [made.id])).rejects.toThrow(/switched off/)
    await ok(call('finance', 'POST', `/receivables/reminders/${made.id}/cancel`, { version: approved.version, reason: 'By hand instead' }))
  })

  it('without any step a person still reminds by hand, and it goes while the switch is off', async () => {
    await ok(put('finance', (await settings()).effective.version, []))
    const byHand = (await ok(call('finance', 'POST', '/receivables/reminders', { companyId: ids.companyA, partyId: ids.P1 }), 201)).reminder
    expect(byHand).toMatchObject({ level: 1, byHand: true, action: 'EMAIL', step: null, status: 'PREPARED' })
    expect(byHand.held.map((held: Json) => held.code)).not.toContain('SWITCHED_OFF')
    const sent = (await ok(call('finance', 'POST', `/receivables/reminders/${byHand.id}/approve`, { version: byHand.version, send: true }))).reminder
    expect(sent).toMatchObject({ status: 'SENT', email: { to: [expect.stringContaining('@')] } })
    expect((await outbox('payment_reminder.sent')).map((event) => event.payload.reminderId)).toEqual([byHand.id])
    // One a day is enough. The day after, the second time in the firmer words.
    const again = (await ok(call('finance', 'POST', '/receivables/reminders', { companyId: ids.companyA, partyId: ids.P1 }), 201)).reminder
    expect(again).toMatchObject({ level: 2, byHand: true })
    expect(again.text.subject).toContain('Secondo sollecito')
    const second = () => call('finance', 'POST', `/receivables/reminders/${again.id}/approve`, { version: again.version, send: true })
    expect(await refusal(second(), 409)).toEqual(['reminder/SENT_TODAY'])
    const pressed = clock.at
    clock.at = new Date(clock.at.getTime() + 86_400_000)
    // The first mail still waits to go: they would come together.
    expect(await refusal(second(), 409)).toEqual(['reminder/SENT_TODAY'])
    await admin('ALTER TABLE "EmailOutbound" DISABLE TRIGGER USER')
    await admin(`UPDATE "EmailOutbound" SET status = 'SENT', "sentAt" = $2 WHERE "recordId" = $1`, [byHand.id, pressed])
    await admin('ALTER TABLE "EmailOutbound" ENABLE TRIGGER USER')
    expect((await ok(second())).reminder.status).toBe('SENT')
  })

  it('30 / 60 / 90 days, the first part late: a reminder by hand asks for that part and says its days; before that it asks for nothing', async () => {
    // The seeds' invoice of 610.00 with 410.00 open, its days parted: 100.00 of what is open is late, 150.00 and 160.00 come later.
    const [sample] = await admin(`SELECT id, "grossTotal", "paymentTerms" FROM "Invoice" WHERE "tenantId" = $1 AND number = 'FT-2026-00001'`, [ids.tenant])
    const terms = async (value: Json) => {
      await admin('ALTER TABLE "Invoice" DISABLE TRIGGER USER')
      await admin(`UPDATE "Invoice" SET "paymentTerms" = $2::jsonb WHERE id = $1`, [sample!.id, JSON.stringify(value)])
      await admin('ALTER TABLE "Invoice" ENABLE TRIGGER USER')
    }
    const part = (amount: number, dueDate: string) => ({ method: 'MP05', amount, dueDate })
    await terms({ condition: 'TP02', installments: [part(sample!.grossTotal - 31_000, '2026-12-01'), part(15_000, '2026-12-31'), part(16_000, '2027-01-30')] })
    const ask = (over: Json = {}) => call('finance', 'POST', '/receivables/reminders', { companyId: ids.companyA, partyId: ids.P1, invoiceIds: [sample!.id], ...over })
    const reminder = (await ok(ask(), 201)).reminder
    expect(reminder.amountDue).toBe(10_000)
    expect(reminder.oldestDueDate).toBe('2026-12-01')
    expect(reminder.text.body).toContain('100,00')
    expect(reminder.text.body).not.toContain('410,00')
    expect(reminder.held.map((held: Json) => held.code)).not.toContain('CHANGED')
    // The second part's day passes while it waits: it asks what it asked, so it is not stale.
    clock.at = new Date('2027-01-02T09:00:00.000Z')
    expect((await ok(call('finance', 'GET', `/receivables/reminders/${reminder.id}`))).reminder.held.map((held: Json) => held.code)).not.toContain('CHANGED')
    clock.at = new Date('2026-12-11T09:00:00.000Z')
    await ok(call('finance', 'POST', `/receivables/reminders/${reminder.id}/cancel`, { version: reminder.version, reason: 'Made-up' }))
    clock.at = new Date('2026-11-20T09:00:00.000Z')
    expect(await refusal(ask(), 409)).toEqual(['reminder/NOTHING_LATE'])
    clock.at = new Date('2026-12-11T09:00:00.000Z')
    await terms(sample!.paymentTerms)
  })

  it("the switch is the Owner's with a fresh code; finance may not; off again needs no code", async () => {
    await ok(put('finance', (await settings()).effective.version, [{ offsetDays: 7, action: 'EMAIL' }, { offsetDays: 21, action: 'EMAIL' }, { offsetDays: 45, action: 'CALL' }]))
    const version = (await settings()).effective.version
    expect((await call('finance', 'PUT', '/receivables/settings/switch', { companyId: ids.companyA, on: true, version })).statusCode).toBe(403)
    expect((await asOwner('PUT', '/receivables/settings/switch', { companyId: ids.companyA, on: true, version })).status).toBe(403)
    await stepUp(h, owner.browser, owner.secret)
    const on = await asOwner('PUT', '/receivables/settings/switch', { companyId: ids.companyA, on: true, version })
    expect(on).toMatchObject({ status: 200, body: { switch: { on: true } } })
    expect((await ok(topics('finance'))).topics.reminders).toMatchObject({ on: true, steps: 3 })
    const off = await asOwner('PUT', '/receivables/settings/switch', { companyId: ids.companyA, on: false, version: version + 1 })
    expect(off).toMatchObject({ status: 200, body: { switch: { on: false } } })
  })
})

describe('small differences', () => {
  const rule = (companyId: string) => ok(call('finance', 'GET', `/payments/write-offs/tolerance?companyId=${companyId}`))
  const set = (body: Json) => asOwner('PUT', '/payments/write-offs/tolerance', { companyId: ids.companyB, ...body })
  it("how much is the Owner's word, with a fresh code, and never above 50.00: not by the API, not by the database; finance closes them and does not say how much", async () => {
    await stepUp(h, owner.browser, owner.secret)
    expect((await rule(ids.companyB)).company).toBeNull()
    const made = await set({ amount: 100 })
    expect(made).toMatchObject({ status: 200, body: { tolerance: { inForce: { amount: 100, source: 'COMPANY' }, most: 5000, mayChange: true } } })
    const { version } = made.body.tolerance.company
    for (const session of ['finance', 'sales']) expect((await call(session, 'PUT', '/payments/write-offs/tolerance', { companyId: ids.companyB, amount: 100, version })).statusCode, session).toBe(403)
    expect(await rule(ids.companyB)).toMatchObject({ mayChange: false })
    expect(await set({ amount: 5001, version })).toMatchObject({ status: 400, body: { error: { issues: [{ path: 'body/amount' }] } } })
    await expect(admin(`UPDATE "ReceivablesSettings" SET "writeOffToleranceAmount" = 5001 WHERE id = $1`, [ids.companyB])).rejects.toThrow(/at most 50.00/)
    expect(await set({ amount: 500, version: version - 1 })).toMatchObject({ status: 409, body: { error: { issues: [{ path: 'body/version' }] } } })
    expect((await set({ amount: 5000, version })).status).toBe(200)
    expect((await set({ amount: 0, version: version + 1 })).body.tolerance.inForce).toEqual({ amount: 0, source: 'COMPANY' })
    // A code from long ago is none.
    h.clock.advance(3_600_000)
    expect(await set({ amount: 100, version: version + 2 })).toMatchObject({ status: 403, body: { error: { issues: [{ path: 'stepUp' }] } } })
  })

  it('a rule from before that says more counts as 50.00, and the other settings beside it still change', async () => {
    await admin('ALTER TABLE "ReceivablesSettings" DISABLE TRIGGER "ReceivablesSettings_write_off_most"')
    await admin(`UPDATE "ReceivablesSettings" SET "writeOffToleranceAmount" = 5000000 WHERE id = $1`, [ids.companyB])
    await admin('ALTER TABLE "ReceivablesSettings" ENABLE TRIGGER "ReceivablesSettings_write_off_most"')
    expect((await rule(ids.companyB)).inForce).toEqual({ amount: 5000, source: 'COMPANY' })
    expect((await admin(`SELECT "factory_bank_write_off_tolerance"($1, $2) AS amount`, [ids.tenant, ids.companyB]))[0]).toEqual({ amount: 5000 })
    await admin(`UPDATE "ReceivablesSettings" SET "writeOffToleranceAmount" = "writeOffToleranceAmount", "minimumAmount" = 200 WHERE id = $1`, [ids.companyB])
  })
})
