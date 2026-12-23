import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { useSecrets } from '../../../platform/secrets/service'

/**
 * WHO HEARS THAT THE FACTORY'S OWN BANK ACCOUNT CHANGED (./bank.ts; platform/notifications/rules/bank-account.ts), on the local stack, through the
 * real page's route with a fresh code: every Owner of that company, in the bell and by mail at once, also who switched every notice off; the
 * person who did it, that the Owners were told; nobody else, and no Owner of another company. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/deposits`.
 */

vi.setConfig({ testTimeout: 120_000 })

// The IBAN registry's documented examples: valid check digits, no real accounts.
const EXAMPLE_IBAN_IT = 'IT60X0542811101000000123456'
const EXAMPLE_IBAN_DE = 'DE89370400440532013000'

type Json = Record<string, any>
let h: Harness
let tenant: TestTenant
let finance: Browser
let financeCode: string
let companyA = ''
const ids: Record<string, string> = {}
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const mailOf = (who: string) => `${who}@bank-told.example.com`

async function person(who: string, role: string, companyIds: string[] | 'all', locale: 'it' | 'en' = 'en') {
  const user = await addUser(h, tenant, { email: mailOf(who), role })
  ids[who] = user.id
  await admin(`UPDATE "User" SET locale = $2, "displayName" = $3 WHERE id = $1`, [user.id, locale, `Made-up ${who}`])
  if (companyIds !== 'all') {
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "RoleAssignment" SET "allCompanies" = false, "companyIds" = $2::uuid[] WHERE "userId" = $1`, [user.id, companyIds])
    await admin('SET session_replication_role = DEFAULT')
  }
  return user
}
/** Saves the account as the page does, then what the worker does with it. What each person was told, and the mails. */
const done = new Set<string>()
async function save(browser: Browser, secret: string, bank: { accountHolder: string | null; iban: string | null; bic?: string | null; bankName?: string | null }) {
  await stepUp(h, browser, secret)
  const url = `/companies/${companyA}/bank-details`
  const read = await browser.get(url)
  const answer = await browser.send('PUT' as 'POST', url, { version: read.body.version, bic: null, bankName: null, ...bank })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const before = h.ses.mails.length
  const [event] = (await admin(`SELECT * FROM "OutboxEvent" WHERE type = 'company.bank_details_changed' AND "tenantId" = $1`, [tenant.id])).filter((row) => !done.has(row.id))
  done.add(event!.id)
  await fanOut(callerFor(h.database, systemContext(tenant.id, `test-${newId()}`)), { eventId: event!.id, type: event!.type, version: event!.version, context: event!.context, tenantId: event!.tenantId, companyId: event!.companyId, siteId: null, subject: event!.subject, correlationId: event!.correlationId, causationId: event!.causationId, source: event!.source, occurredAt: event!.occurredAt.toISOString(), payload: event!.payload })
  const told = await admin<{ userId: string; messageKey: string; params: Json; readAt: Date | null; anchor: string; category: string }>(`SELECT "userId", "messageKey", params, "readAt", anchor, category::text AS category FROM "Notification" WHERE "eventId" = $1`, [event!.id])
  const name = (id: string) => Object.entries(ids).find(([, value]) => value === id)?.[0] ?? id
  return { payload: event!.payload as Json, told: Object.fromEntries(told.map((row) => [name(row.userId), row])), mails: h.ses.mails.slice(before) }
}

beforeAll(async () => {
  h = await startHarness('bank_told')
  h.clock.set(new Date())
  useSecrets(h.secrets)
  tenant = await addTenant(h, 'bank-told', 2)
  companyA = tenant.companies[0]!.id
  await person('owner', 'owner', 'all')
  await person('quiet', 'owner', [companyA], 'it')
  await person('elsewhere', 'owner', [tenant.companies[1]!.id])
  await person('sales', 'sales', 'all')
  await person('admin', 'admin', 'all')
  const user = await person('finance', 'finance', 'all')
  finance = new Browser(h.app)
  expect((await finance.signIn(tenant.slug, user.email, user.password)).status).toBe(200)
  financeCode = await enrolTotp(h, finance)
  // One Owner switched every kind of notice off, everywhere.
  for (const event of ['MENTIONED', 'ASSIGNED', 'APPROVAL_WAITING', 'APPROVAL_DECIDED', 'FOLLOWING_CHANGED', 'AREA_ALERT', 'MAIL_ASSIGNED'])
    for (const channel of ['IN_APP', 'EMAIL', 'PUSH']) await admin(`INSERT INTO "NotificationPreference" (id, "tenantId", "userId", key, event, channel, cadence) VALUES ($1, $2, $3, $4, $5, $6, 'OFF')`, [newId(), tenant.id, ids.quiet, `pref:${ids.quiet}:${event}:${channel}`, event, channel])
}, 300_000)

afterAll(async () => {
  useSecrets(undefined)
  await h?.close()
})

describe('the factory’s own bank account changes', () => {
  it('Finance changes it: every Owner of that company hears it at once, bell and mail, with who, when and the last four; Finance, that they were told', async () => {
    await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_IT })
    const { told, mails } = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_DE })
    expect(Object.keys(told).sort()).toEqual(['finance', 'owner', 'quiet'])
    const what = `…${EXAMPLE_IBAN_IT.slice(-4)} → …${EXAMPLE_IBAN_DE.slice(-4)}`
    for (const who of ['owner', 'quiet']) expect(told[who], who).toMatchObject({ messageKey: 'notifications.bank.changed', category: 'ALERT', anchor: `bank:${companyA}`, readAt: null, params: { actorId: ids.finance, what, time: expect.stringMatching(/^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/) } })
    expect(told.finance).toMatchObject({ messageKey: 'notifications.bank.byYou', readAt: null, params: { what } })
    // One mail each, also to who switched everything off; in their language; never the whole number.
    expect(mails.map((mail) => mail.to[0]).sort()).toEqual([mailOf('finance'), mailOf('owner'), mailOf('quiet')])
    const text = Object.fromEntries(mails.map((mail) => [mail.to[0]!.split('@')[0]!, textOf(mail.raw)]))
    expect(text.owner).toContain('Made-up finance changed the bank account of')
    expect(text.owner).toContain(what)
    expect(text.owner).toContain('Open the bank account: ')
    expect(text.owner).toContain(`/w/${tenant.companies[0]!.code}/finance/settings`)
    expect(text.owner).toContain('This mail always comes: it cannot be switched off.')
    expect(text.quiet).toContain('Made-up finance ha cambiato il conto bancario di')
    expect(text.quiet).toContain('non si può disattivare')
    expect(text.finance).toContain('Every Owner was told. Was it not you?')
    for (const mail of Object.values(text)) for (const iban of [EXAMPLE_IBAN_IT, EXAMPLE_IBAN_DE]) expect(mail).not.toContain(iban)
  })

  it('another account that ends with the same four is a change; a name alone says that the number is the same; a removal says so', async () => {
    const named = await save(finance, financeCode, { accountHolder: 'Somebody else', iban: EXAMPLE_IBAN_DE })
    expect(named.told.owner).toMatchObject({ messageKey: 'notifications.bank.details', params: { what: `…${EXAMPLE_IBAN_DE.slice(-4)}` } })
    const gone = await save(finance, financeCode, { accountHolder: null, iban: null })
    expect(gone.told.owner).toMatchObject({ messageKey: 'notifications.bank.removed', params: { what: `…${EXAMPLE_IBAN_DE.slice(-4)}` } })
    const first = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_IT })
    expect(first.told.owner).toMatchObject({ messageKey: 'notifications.bank.set', params: { what: `…${EXAMPLE_IBAN_IT.slice(-4)}` } })
    expect(first.mails).toHaveLength(3)
  })

  it('no Owner is there any more: the administrators over every company hear it, never nobody', async () => {
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY($1::uuid[])`, [[ids.owner, ids.quiet]])
    await admin('SET session_replication_role = DEFAULT')
    const { told, mails } = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_DE })
    expect(Object.keys(told).sort()).toEqual(['admin', 'finance'])
    expect(mails.map((mail) => mail.to[0]).sort()).toEqual([mailOf('admin'), mailOf('finance')])
  })
})
