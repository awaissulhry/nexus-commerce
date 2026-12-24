import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { runAlarmsAgain } from '../../../platform/notifications/preferences/alarms'
import { testBrowser, testVapid } from '../../../platform/notifications/push/testing'
import { createPushRuntime, FakePushService, usePush } from '../../../platform/notifications/push/service'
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
const SECOND_IBAN = 'GB82WEST12345698765432'

type Json = Record<string, any>
let h: Harness
let tenant: TestTenant
let finance: Browser
let ownerHere: Browser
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
  const first = await person('owner', 'owner', 'all')
  ownerHere = new Browser(h.app)
  expect((await ownerHere.signIn(tenant.slug, first.email, first.password)).status).toBe(200)
  await enrolTotp(h, ownerHere)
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
    expect(text.owner).toContain(`/w/${tenant.companies[0]!.code}/finance/settings?topic=bank`)
    expect(text.owner).toContain('This mail always comes: it cannot be switched off.')
    expect(text.quiet).toContain('Made-up finance ha cambiato il conto bancario di')
    expect(text.quiet).toContain('non si può disattivare')
    expect(text.finance).toContain('Not you? Put the account back now, then change your password, and call an Owner: they were told')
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

  it('one more account of the company, and papers that name another one: the same people, each with its own words and its own page', async () => {
    const said = async (type: string, payload: Json) => {
      const [from, eventId] = [h.ses.mails.length, newId()]
      await fanOut(callerFor(h.database, systemContext(tenant.id, `test-${newId()}`)), { eventId, type, tenantId: tenant.id, companyId: companyA, occurredAt: new Date().toISOString(), payload } as never)
      const rows = await admin<{ userId: string; messageKey: string }>(`SELECT "userId", "messageKey" FROM "Notification" WHERE "eventId" = $1`, [eventId])
      return { keys: Object.fromEntries(rows.map((row) => [Object.entries(ids).find(([, id]) => id === row.userId)![0], row.messageKey])), text: textOf(h.ses.mails.slice(from).find((mail) => mail.to[0] === mailOf('owner'))!.raw) }
    }
    const added = await said('bank_account.added', { bankAccountId: newId(), companyId: companyA, ends: '4321', byId: ids.finance })
    expect(added.keys).toEqual({ owner: 'notifications.bank.added', quiet: 'notifications.bank.added', finance: 'notifications.bank.addedByYou' })
    expect(added.text).toContain('Made-up finance added a bank account to')
    expect(added.text).toContain('…4321')
    expect(added.text).toContain(`/w/${tenant.companies[0]!.code}/finance/bank`)
    const papers = await said('document_look.account_named', { lookId: newId(), companyId: companyA, revision: 2, ends: ['4321', '8765'], byId: ids.finance })
    expect(papers.keys).toEqual({ owner: 'notifications.bank.onPapers', quiet: 'notifications.bank.onPapers', finance: 'notifications.bank.onPapersByYou' })
    expect(papers.text).toContain('…4321, …8765')
    expect(papers.text).toContain(`/w/${tenant.companies[0]!.code}/admin/documents?company=${companyA}`)
  })

  it('at night the phone rings all the same; a mail that did not go is tried again until it went, once, in the first turn of the mailbox', async () => {
    const push = new FakePushService()
    usePush(createPushRuntime({ vapid: testVapid(), transport: push, quiet: async () => true }))
    try {
      const on = await ownerHere.send('POST', '/notifications/push/devices', { label: 'Made-up phone', endpoint: `https://fcm.googleapis.com/fcm/send/${newId()}`, keys: testBrowser().keys })
      expect(on.status, JSON.stringify(on.body)).toBeLessThan(300)
      h.ses.failNext = { httpStatus: 400, message: 'Made-up: the mailbox is silent' }
      const { told, mails } = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_DE })
      expect(push.sent).toHaveLength(1)
      expect(mails).toHaveLength(Object.keys(told).length - 1)
      const failed = async () => admin(`SELECT id, status::text AS status, "templateKey" FROM "EmailOutbound" WHERE "templateKey" = 'alarm.bank_account' AND status = 'FAILED' AND "tenantId" = $1`, [tenant.id])
      const [lost] = await failed()
      expect(lost).toBeTruthy()
      const log = { error: (_: unknown, words: string) => expect.fail(words) }
      const at = (minutes: number) => ({ database: h.database, log, clock: { now: () => new Date(Date.now() + minutes * 60_000) } })
      expect(await runAlarmsAgain(at(1)), 'not every minute').toEqual({ tried: 0, mailed: 0 })
      h.ses.failNext = { httpStatus: 400, message: 'Made-up: still silent' }
      expect(await runAlarmsAgain(at(6))).toEqual({ tried: 1, mailed: 0 })
      const before = h.ses.mails.length
      expect(await runAlarmsAgain(at(12))).toEqual({ tried: 1, mailed: 1 })
      expect(h.ses.mails).toHaveLength(before + 1)
      expect(await failed()).toHaveLength(2)
      expect(h.ses.mails.at(-1)!.to[0]).toBe(await admin(`SELECT "to"[1] AS address FROM "EmailOutbound" WHERE id = $1`, [lost!.id]).then(([row]) => row!.address))
      expect(await runAlarmsAgain(at(60)), 'it went: never again').toEqual({ tried: 0, mailed: 0 })
      expect(push.sent, 'the phone rang once').toHaveLength(1)
    } finally {
      usePush(undefined)
    }
  })

  it('an Owner no mail reaches: the others read it on Today and at the name in Settings, until the news is read in the app', async () => {
    const mine = async () => (await ownerHere.get('/home/today?limit=200&kind=OWNER_UNREACHED')).body.items.map((item: Json) => [item.record.id, item.state, item.severity])
    const named = async () => (({ noMail, newsMissed }) => ({ noMail, newsMissed }))((await ownerHere.get('/auth/users')).body.users.find((user: Json) => user.id === ids.quiet))
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "tenantId" = $1`, [tenant.id])
    expect([await mine(), await named()]).toEqual([[], { noMail: null, newsMissed: null }])

    // The address is blocked: nothing was missed yet.
    await admin(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES ($1, $2, $3, 'BOUNCE', now())`, [newId(), tenant.id, mailOf('quiet')])
    expect(await mine()).toEqual([[ids.quiet, 'BLOCKED', 'MEDIUM']])
    expect(await named()).toMatchObject({ noMail: { why: 'BLOCKED' }, newsMissed: null })

    // The account changes: their mail does not go; half an hour later it is said, first.
    const { mails, told } = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: SECOND_IBAN })
    expect(told.quiet).toBeTruthy()
    expect(mails.map((mail) => mail.to[0])).not.toContain(mailOf('quiet'))
    expect((await mine())[0]![1], 'a mail may take some time').toBe('BLOCKED')
    const later = async (who = ids.quiet) => {
      await admin('SET session_replication_role = replica')
      await admin(`UPDATE "Notification" SET "createdAt" = "createdAt" - interval '31 minutes' WHERE "userId" = $1 AND "readAt" IS NULL`, [who])
      await admin('SET session_replication_role = DEFAULT')
    }
    await later()
    expect(await mine()).toEqual([[ids.quiet, 'NEWS', 'HIGH']])
    expect(await named()).toMatchObject({ noMail: { why: 'BLOCKED' }, newsMissed: { company: expect.any(String) } })
    // The wall: who may only read the list of people gets the person, and an empty answer to both.
    const reads = await person('reads', 'read_only', 'all')
    const reader = new Browser(h.app)
    expect((await reader.signIn(tenant.slug, reads.email, reads.password)).status).toBe(200)
    const list = await reader.get('/auth/users')
    expect(list.status, JSON.stringify(list.body).slice(0, 300)).toBe(200)
    expect(list.body.users.find((user: Json) => user.id === ids.quiet)).toMatchObject({ email: mailOf('quiet'), noMail: null, newsMissed: null })
    expect(list.body.users.filter((user: Json) => user.noMail !== null || user.newsMissed !== null)).toEqual([])
    expect((await reader.get('/home/today?limit=200&kind=OWNER_UNREACHED')).body.items ?? []).toEqual([])
    // Whoever got the mail stands nowhere; the block lifted, the missed news still does; read in the app, all is well.
    await admin(`UPDATE "Suppression" SET "liftedAt" = now(), "liftedById" = $2, "liftReason" = 'Made-up: right again' WHERE address = $1`, [mailOf('quiet'), ids.owner])
    expect(await mine()).toEqual([[ids.quiet, 'NEWS', 'HIGH']])
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "userId" = $1`, [ids.quiet])
    expect([await mine(), await named()]).toEqual([[], { noMail: null, newsMissed: null }])

    // It went, and came back later.
    const again = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_IT })
    expect(again.mails.map((mail) => mail.to[0])).toContain(mailOf('quiet'))
    await admin(`UPDATE "EmailOutbound" SET status = 'BOUNCED', "bouncedAt" = now(), "bounceKind" = 'PERMANENT' WHERE id = (SELECT id FROM "EmailOutbound" WHERE "recordId" = $1 AND status = 'SENT' ORDER BY "queuedAt" DESC LIMIT 1)`, [ids.quiet])
    expect(await mine()).toEqual([[ids.quiet, 'CAME_BACK', 'MEDIUM']])
    await later()
    expect(await mine()).toEqual([[ids.quiet, 'NEWS', 'HIGH']])
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "userId" = $1`, [ids.quiet])
    expect(await mine()).toEqual([[ids.quiet, 'CAME_BACK', 'MEDIUM']])
    // Refused by the other mail server: the mail stays "sent", and it did not arrive all the same.
    const refused = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_DE })
    expect(refused.mails.map((mail) => mail.to[0])).toContain(mailOf('quiet'))
    expect(await mine(), 'a mail of today proves nothing yet').toEqual([[ids.quiet, 'CAME_BACK', 'MEDIUM']])
    await admin(`UPDATE "EmailOutbound" SET "bounceKind" = 'UNDETERMINED' WHERE id = (SELECT id FROM "EmailOutbound" WHERE "recordId" = $1 AND status = 'SENT' ORDER BY "queuedAt" DESC LIMIT 1)`, [ids.quiet])
    await later()
    expect(await mine()).toEqual([[ids.quiet, 'NEWS', 'HIGH']])
    // The one it is about is not sent to tell themselves.
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "userId" = $1`, [ids.quiet])
    const own = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_IT })
    expect(own.told.owner).toBeTruthy()
    await admin(`UPDATE "EmailOutbound" SET "bounceKind" = 'TRANSIENT' WHERE id = (SELECT id FROM "EmailOutbound" WHERE "recordId" = $1 AND status = 'SENT' ORDER BY "queuedAt" DESC LIMIT 1)`, [ids.owner])
    await later(ids.owner)
    expect((await mine()).filter((row: unknown[]) => row[0] === ids.owner)).toEqual([[ids.owner, 'CAME_BACK', 'MEDIUM']])
    // Finance looks after no sign-in.
    expect((await finance.get('/home/today?limit=200&kind=OWNER_UNREACHED')).body.items ?? []).toEqual([])
  })

  it('stands alone in the bell: a small change right after it never covers it', async () => {
    const rows = await admin<{ id: string; groupKey: string }>(`SELECT id, "groupKey" FROM "Notification" WHERE "userId" = $1 AND "messageKey" LIKE 'notifications.bank.%'`, [ids.owner])
    expect(rows.length).toBeGreaterThan(3)
    for (const row of rows) expect(row.groupKey).toBe(row.id)
  })

  it('no Owner is there any more: the administrators over every company hear it, never nobody', async () => {
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY($1::uuid[])`, [[ids.owner, ids.quiet]])
    await admin('SET session_replication_role = DEFAULT')
    const { told, mails } = await save(finance, financeCode, { accountHolder: 'Made-up works', iban: EXAMPLE_IBAN_DE })
    expect(Object.keys(told).sort()).toEqual(['admin', 'finance'])
    // Nobody to call: the sentence names nobody.
    expect(told.finance).toMatchObject({ messageKey: 'notifications.bank.byYouAlone' })
    expect(mails.map((mail) => mail.to[0]).sort()).toEqual([mailOf('admin'), mailOf('finance')])
  })
})
