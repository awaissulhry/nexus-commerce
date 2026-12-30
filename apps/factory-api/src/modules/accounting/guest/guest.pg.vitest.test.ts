import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// B-W2b-F45: the year an export is numbered in.
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { fanOut } from '../../../platform/notifications/fan-out'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { addPartner, freshGuard, mailedCode, portalBrowser, portalWorld, startByLink, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'

/**
 * Accountant access on the local stack (B-W2b-201; FIN-158, PLT-022; design portal.guest.accountant, SCR-268, and its
 * office half on Finance › Close), through the real app: a real office sign-in with two-factor and step-up, a real portal
 * sign-in by e-mail code. Tenant A from the factory-db seeds up to accounting (September 2026 exported as EXP-2026-0001
 * with three empty journals and HARD-locked; FT-2026-00001 of 28 October and the deposit FT-2026-00003 of 29 October,
 * XML only; the supplier invoice 2026/0412 received on 13 November; October's export a DRAFT). Made up here: an adviser
 * firm (the CONSULTANT role) of company A, its accountants, one customer buyer, the bytes of FT-2026-00001's XML.
 *
 *   - B-CP-011 (the money wall, Owner O3): the accountant sees our prices, so only the Owner gives access (finance is refused
 *     in words) and only the Owner moves its end later; finance moves it earlier and ends it;
 *   - the Owner gives access (step-up; the firm's portal switched on, the invitation mailed, the Owner follows the firm);
 *   - the accountant signs in: September handed over, October not yet (PERIOD_NOT_SHARED);
 *   - finance exports October: the accountant sees its journals, both sales e-invoices and the Intrastat file, no amount;
 *   - they hear of it once: one bell, one mail with one button; a month that changed says so with its export; what is still open
 *     stands beside the month and in the zip, in the office's words; somebody whose access ended hears nothing;
 *   - a download and two zips, each in the audit log; refused: another period's file, a file of no period, a period not
 *     handed over, another party's person, the accountant on another portal page;
 *   - the end of access moved, then ended now (sessions end); an access that ends by its date ends by itself.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/accounting/guest`.
 */

type Json = Record<string, any>
let h: Harness
let world: PortalWorld
let finance: Browser
let financeSecret: string
// B-CP-011: only the Owner gives the accountant access (and a later end of it).
let owner: Browser
let ownerSecret: string
let viewer: Browser
const NS = 'accounting-guest-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const firmId = newId()
const people = { accountant: 'anna.conti@studio-prova.example', second: 'bruno.conti@studio-prova.example', buyer: 'bianca@brand-alpha.example' }
let accountantId = ''
let accountant: Browser

const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const office = <R>(work: (client: any) => Promise<R>): Promise<R> => h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, work)
const MONEY = /cost|margin|price|amount|total|wage|vat|net/i
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([name, item]) => [name, ...keysOf(item)]) : [])
const inAYear = () => new Date(h.clock.now().getTime() + 30 * 86_400_000).toISOString()
// B-W2b-F45: October's batch number, read from the seed's numbered batches when finance exports it.
let octoberNumber = ''
let october: Json
const WORDS = 'Made-up explanation for the test.'

/** What the worker does with the export's event: the notices and mails it made (0: told already, or nobody to tell). */
async function tell(exportId: string): Promise<number> {
  const [event] = await admin(`SELECT * FROM "OutboxEvent" WHERE type = 'accounting_export.exported' AND subject = $1`, [exportId])
  const made = await partnerFanOut(callerFor(h.database, systemContext(T, 'accountant-hears')), { ...event, eventId: event!.id } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
  await h.auth.settled()
  return made
}
/** The subjects of those mails, newest last. */
const subjectsTo = async (email: string) => (await admin<{ subject: string }>(`SELECT subject FROM "EmailOutbound" WHERE "templateKey" = 'portal.notification' AND $1 = ANY("to") ORDER BY "createdAt", id`, [email])).map((row) => row.subject)
const newsTo = (email: string) => h.ses.mails.filter((mail) => mail.templateKey === 'portal.notification' && mail.to[0] === email)

async function asFinance(method: 'POST' | 'PATCH', url: string, body: Json): Promise<{ status: number; body: any }> {
  await stepUp(h, finance, financeSecret)
  return finance.send(method as 'POST', url, body)
}

async function asOwner(method: 'POST' | 'PATCH', url: string, body: Json): Promise<{ status: number; body: any }> {
  await stepUp(h, owner, ownerSecret)
  return owner.send(method as 'POST', url, body)
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

const ok = async (answer: Promise<{ status: number; body: any }>, status = 200): Promise<any> => {
  const done = await answer
  expect(done.status, JSON.stringify(done.body)).toBe(status)
  return done.body
}
const problem = async (answer: Promise<{ status: number; body: any }>, status: number): Promise<string[]> => {
  const done = await answer
  expect(done.status, JSON.stringify(done.body)).toBe(status)
  return (done.body?.error?.issues ?? []).map((issue: Json) => issue.path)
}

/** The entries of a zip (local headers in order), inflated. */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  let at = 0
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const method = bytes.readUInt16LE(at + 8)
    const packed = bytes.readUInt32LE(at + 18)
    const nameLength = bytes.readUInt16LE(at + 26)
    const extra = bytes.readUInt16LE(at + 28)
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8')
    const data = bytes.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + packed)
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data))
    at += 30 + nameLength + extra + packed
  }
  return out
}

beforeAll(async () => {
  h = await startHarness('accounting_guest')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedAccounting({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-guest', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.party.create({ data: { id: firmId, companyId: companyA, code: 'STUDIO-PROVA', kind: 'ORGANISATION', legalName: 'Studio Prova Commercialisti (made up)', tradeName: 'Studio Prova', roles: ['CONSULTANT'] }, select: { id: true } })
  })
  // The company's portal terms and a made-up customer (Brand Alpha) with its portal on.
  world = await portalWorld(h, TENANT)
  const financeUser = await addUser(h, TENANT, { email: 'fiona.finance@example.com', role: 'finance' })
  await admin(`UPDATE "User" SET "displayName" = 'Fiona Neri' WHERE id = $1`, [financeUser.id])
  finance = new Browser(h.app)
  await finance.signIn(NS, financeUser.email, financeUser.password)
  financeSecret = await enrolTotp(h, finance)
  const ownerUser = await addUser(h, TENANT, { email: 'olga.owner@example.com', role: 'owner' })
  await admin(`UPDATE "User" SET "displayName" = 'Olga Rossi' WHERE id = $1`, [ownerUser.id])
  owner = new Browser(h.app)
  await owner.signIn(NS, ownerUser.email, ownerUser.password)
  ownerSecret = await enrolTotp(h, owner)
  const viewerUser = await addUser(h, TENANT, { email: 'rita.reader@example.com', role: 'read_only' })
  viewer = new Browser(h.app)
  await viewer.signIn(NS, viewerUser.email, viewerUser.password)
}, 240_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('the Owner gives the accountant access (FIN-158, PLT-022; B-CP-011)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lists the firm with nobody yet; refuses without step-up, without the permission, without an end, for a non-adviser', async () => {
    const before = await ok(finance.get(`/accounting/accountants?companyId=${companyA}`))
    expect(before.firms.map((firm: Json) => [firm.party.name, firm.portalOn, firm.people.length])).toContainEqual(['Studio Prova', false, 0])
    expect(before.may.manage).toBe(true)
    // B-CP-011 (follow-up 13): the list says before the click who gives the access — finance manages it, the Owner gives it.
    expect(before.may).toEqual({ manage: true, give: false })
    expect(await ok(owner.get(`/accounting/accountants?companyId=${companyA}`))).toMatchObject({ may: { manage: true, give: true }, rulesMissing: null })
    expect(before.downloads).toEqual([])
    const body = { companyId: companyA, partyId: firmId, email: people.accountant, displayName: 'Anna Conti', locale: 'it', accessUntil: inAYear() }
    h.clock.advance(6 * 60_000)
    expect((await finance.post('/accounting/accountants', body)).status).toBe(403)
    expect((await viewer.post('/accounting/accountants', body)).status).toBe(403)
    expect((await ok(viewer.get(`/accounting/accountants?companyId=${companyA}`))).may).toEqual({ manage: false, give: false })
    const { accessUntil: _end, ...noEnd } = body
    expect((await asFinance('POST', '/accounting/accountants', noEnd)).status).toBe(400)
    expect(await problem(asFinance('POST', '/accounting/accountants', { ...body, partyId: world.partyId }), 409)).toEqual(['partyId'])
    // B-CP-011 (Owner O3): the accountant sees our prices: finance (a price role itself) does not give it; nothing is written.
    const refused = await asFinance('POST', '/accounting/accountants', body)
    expect(refused.status, JSON.stringify(refused.body)).toBe(403)
    expect(refused.body.error.issues).toMatchObject([{ path: 'roleKey/onlyOwnerGivesPrices', message: 'Only the Owner gives a role that sees prices.' }])
    expect((await admin(`SELECT count(*)::int AS n FROM "User" WHERE email = $1`, [people.accountant]))[0]!.n).toBe(0)
    const [settings] = await admin(`SELECT "portalOn" FROM "PortalSettings" WHERE id = $1`, [firmId])
    expect(settings?.portalOn ?? false).toBe(false)
  })

  it('switches the firm’s portal on, invites the accountant, mails the sign-in page, and follows the firm', async () => {
    const answer = await ok(asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: firmId, email: people.accountant, displayName: 'Anna Conti', locale: 'it', accessUntil: inAYear() }), 201)
    expect(answer).toMatchObject({ delivery: 'sent', portalSwitchedOn: true, invitation: { email: people.accountant } })
    accountantId = answer.invitation.userId
    const mails = h.ses.mails.filter((mail) => mail.templateKey === 'auth.portal_invitation' && mail.to[0] === people.accountant)
    expect(mails).toHaveLength(1)
    const [settings] = await admin(`SELECT "portalOn" FROM "PortalSettings" WHERE id = $1`, [firmId])
    expect(settings).toEqual({ portalOn: true })
    const [user] = await admin(`SELECT "partnerKind", status, "accessUntil" IS NOT NULL AS "ends" FROM "User" WHERE id = $1`, [accountantId])
    expect(user).toEqual({ partnerKind: 'GUEST', status: 'INVITED', ends: true })
    expect((await admin(`SELECT count(*)::int AS n FROM "RecordFollower" WHERE "recordType" = 'Party' AND "recordId" = $1`, [firmId]))[0]!.n).toBe(1)
    expect((await admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE type = 'partner_user.invited' AND subject = $1`, [accountantId]))[0]!.n).toBe(1)
    const listed = await ok(finance.get(`/accounting/accountants?companyId=${companyA}`))
    const firm = listed.firms.find((entry: Json) => entry.party.id === firmId)
    expect(firm).toMatchObject({ portalOn: true, people: [{ displayName: 'Anna Conti', status: 'INVITED', endsSoon: false }] })
  })
})

describe('the accountant’s room (SCR-268)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('signs in and sees September handed over; October is not yet', async () => {
    accountant = await signedIn(people.accountant)
    // The sign-ins move this test's clock on; an export and a notice ask with the server's own who has access: their role began before both.
    await admin(`UPDATE "RoleAssignment" SET "validFrom" = "validFrom" - interval '1 hour' WHERE "userId" = $1`, [accountantId])
    const overview = await ok(accountant.get('/portal/accounting'))
    // B-CP-011: the Owner gave it.
    expect(overview.access).toMatchObject({ firm: { id: firmId, name: 'Studio Prova' }, company: { id: companyA, code: 'SCA' }, givenBy: 'Olga Rossi', preview: false, endsSoon: false })
    expect(overview.access.accessUntil).not.toBeNull()
    expect(overview.months).toEqual([{ month: '2026-09', lock: { level: 'HARD', lockedAt: expect.any(String) }, batches: 1, exportIds: [expect.any(String)] }])
    expect(overview.choices).toEqual({ months: ['2026-09'], quarters: ['2026-Q3'], years: ['2026'] })
    expect(overview.latest).toBe('2026-09')
    expect(await problem(accountant.get('/portal/accounting/periods/2026-10'), 409)).toEqual(['problem/PERIOD_NOT_SHARED'])
    expect((await accountant.get('/portal/accounting/periods/2026-13')).status).toBe(400)
    const september = await ok(accountant.get('/portal/accounting/periods/2026-09'))
    expect(september.exports.map((batch: Json) => [batch.number, batch.amendedBy, batch.files.map((file: Json) => file.package)])).toEqual([['EXP-2026-0001', null, ['SALES_JOURNAL', 'PURCHASES_JOURNAL', 'PAYMENTS']]])
    expect(september.invoices).toEqual([])
    // B-W2b-426: the VAT registers are made (an export carries them): nothing is said to come later.
    expect(september.later).toBeUndefined()
  })

  it('reads October once finance exported it: journals, both sales e-invoices, the Intrastat file — files only, no amount', async () => {
    const month = await ok(finance.get(`/accounting/periods/2026-10?companyId=${companyA}`))
    const packages = ['SALES_JOURNAL', 'PURCHASES_JOURNAL', 'PAYMENTS', 'INTRASTAT']
    const explanations = (month.checks as Json[]).filter((check) => !check.passed).map((check) => ({ code: check.code, explanation: WORDS }))
    // B-W2b-F45: the batch takes the next number of the company's ACCOUNTING_EXPORT series in the year it is made (yearly):
    // after the seed's EXP-2026-0001, EXP-2026-0002 in 2026 and EXP-2027-0001 in 2027 — read from the batches numbered so far.
    const year = businessDate(new Date()).slice(0, 4)
    const [numbered] = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AccountingExport" WHERE "companyId" = $1 AND number LIKE $2`, [companyA, `EXP-${year}-%`])
    octoberNumber = `EXP-${year}-${String(numbered!.n + 1).padStart(4, '0')}`
    expect(month.nextNumber).toBe(octoberNumber)
    // B-W2b-F45 end
    const exported = await ok(finance.post('/accounting/exports', { companyId: companyA, month: '2026-10', packages, explanations }), 201)
    expect(exported.export.number).toBe(octoberNumber)
    // The office reads who has it now: nobody hands files over to them.
    expect(exported.export.seenBy).toEqual(['Anna Conti'])
    october = exported.export

    const overview = await ok(accountant.get('/portal/accounting'))
    expect(overview.months.map((entry: Json) => entry.month)).toEqual(['2026-10', '2026-09'])
    expect(overview.latest).toBe('2026-10')
    const month10 = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    expect(month10.period).toMatchObject({ key: '2026-10', kind: 'MONTH', months: [{ month: '2026-10', shared: true, lock: null }] })
    // B-W2b-F45: October's number, read above.
    expect(month10.exports.map((batch: Json) => [batch.number, batch.files.map((file: Json) => file.package)])).toEqual([[octoberNumber, ['SALES_JOURNAL', 'PURCHASES_JOURNAL', 'PAYMENTS']]])
    expect(month10.registers.map((row: Json) => [row.package, row.exportNumber, row.current])).toEqual([['INTRASTAT', octoberNumber, true]])
    expect(month10.invoices.map((row: Json) => [row.side, row.kind, row.number, row.state, row.xml !== null, row.pdf])).toEqual([
      ['SALES', 'INVOICE', 'FT-2026-00001', 'DELIVERED', true, null],
      ['SALES', 'DEPOSIT', 'FT-2026-00003', 'DELIVERED', true, null],
    ])
    expect(keysOf(month10).filter((name) => MONEY.test(name))).toEqual([])
    // Files only: every listed file is a batch's, an invoice's or a supplier invoice's — never another record's.
    const ids = [...month10.exports.flatMap((batch: Json) => batch.files.map((file: Json) => file.file.id)), ...month10.registers.map((row: Json) => row.file.id), ...month10.invoices.flatMap((row: Json) => [row.xml?.id, row.pdf?.id].filter(Boolean))]
    const types = await admin<{ recordType: string }>(`SELECT DISTINCT "recordType" FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [ids])
    expect(types.map((row) => row.recordType).sort()).toEqual(['AccountingExport', 'Invoice'])
    // A quarter covers its handed-over months only, and names the others.
    const q4 = await ok(accountant.get('/portal/accounting/periods/2026-Q4'))
    expect(q4.period.months.map((entry: Json) => [entry.month, entry.shared])).toEqual([['2026-10', true], ['2026-11', false], ['2026-12', false]])
    expect(q4.invoices.map((row: Json) => row.number)).toEqual(['FT-2026-00001', 'FT-2026-00003'])
  })

  it('hears of it once: one bell and one mail with one button, which open October; the words the office wrote for them stand there', async () => {
    expect(await tell(october.id)).toBe(1)
    expect(await tell(october.id)).toBe(0)
    const mails = newsTo(people.accountant)
    expect(mails).toHaveLength(1)
    expect(await subjectsTo(people.accountant)).toEqual([expect.stringMatching(/^È pronto ottobre 2026: i file contabili di /)])
    const text = textOf(mails[0]!.raw)
    expect(text).toContain(`/p/STUDIO-PROVA/open/AccountingExport/${october.id}`)
    expect(text.match(/\/open\//g)).toHaveLength(1)
    expect(text).not.toMatch(/€|EUR|Fiona|vostri ordini/)
    expect(newsTo(people.buyer)).toEqual([])
    const bell = await ok(accountant.get('/portal/notifications?limit=20'))
    expect(bell.unread).toBe(1)
    expect(bell.items).toEqual([expect.objectContaining({ link: `/p/STUDIO-PROVA/open/AccountingExport/${october.id}`, record: { type: 'AccountingExport', id: october.id, label: 'ottobre 2026' }, read: false })])
    // Their settings say the same, and stay theirs to change.
    const settings = await ok(accountant.get('/portal/email-settings'))
    expect(settings.topics.find((entry: Json) => entry.topic === 'DOCUMENTS')).toMatchObject({ frequency: 'INSTANT', stored: false, locked: false })

    const { period } = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const failing = (october.checks as Json[]).filter((check) => !check.passed)
    expect(failing.length).toBeGreaterThan(0)
    expect(period.months[0].open).toEqual(failing.map((check) => ({ code: check.code, count: check.count, explanation: WORDS, number: octoberNumber, writtenAt: october.exportedAt })))
  })

  it('N33 F4: the bar keeps the period’s e-invoices only — the exports, the registers, the counts and the zips stay the whole period’s', async () => {
    const term = (f: string) => `/portal/accounting/periods/2026-10?f=${encodeURIComponent(f)}`
    const whole = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const deposits = await ok(accountant.get(term('kind:DEPOSIT')))
    expect(deposits.invoices.map((row: Json) => row.number)).toEqual(['FT-2026-00003'])
    expect(deposits.exports).toEqual(whole.exports)
    expect(deposits.registers).toEqual(whole.registers)
    expect(deposits.counts).toEqual(whole.counts)
    expect((await ok(accountant.get(term('state:EMAIL,MANUAL')))).invoices).toEqual([])
    expect((await ok(accountant.get(term('issued>=2026-10-29;issued<=2026-10-31')))).invoices.map((row: Json) => row.number)).toEqual(['FT-2026-00003'])
    // The other party is never a filter (nor anything the list does not have): refused in words, never a wider list.
    expect(await problem(accountant.get(term(`party:${newId()}`)), 400)).toEqual(['query/f'])
    expect((await accountant.get(term('amount>=1'))).status).toBe(400)
  })

  it('downloads a file through a 60-second link, the download in the audit log', async () => {
    const october = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const sales = october.exports[0].files.find((file: Json) => file.package === 'SALES_JOURNAL')
    const answer = await ok(accountant.post(`/portal/accounting/files/${sales.file.id}/download`, { period: '2026-10' }))
    expect(answer.file).toEqual({ id: sales.file.id, name: sales.file.name })
    const bytes = await h.app.inject({ method: 'GET', url: answer.download.url })
    expect(bytes.statusCode).toBe(200)
    expect(createHash('sha256').update(bytes.rawPayload).digest('hex')).toBe(sales.file.sha256)
    const rows = await admin(`SELECT "actorId", audience, "companyId", after FROM "AuditLog" WHERE action = 'portal.accountingDownload' AND "recordId" = $1`, [sales.file.id])
    expect(rows).toEqual([{ actorId: accountantId, audience: 'PARTNER', companyId: companyA, after: expect.objectContaining({ period: '2026-10', what: 'SALES_JOURNAL', number: /* B-W2b-F45 */ octoberNumber }) }])
  })

  it('refuses another period’s file, a file of no period, a period not handed over (PERIOD, FILE refusals)', async () => {
    const october = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const octoberFile = october.exports[0].files[0].file.id
    expect(await problem(accountant.post(`/portal/accounting/files/${octoberFile}/download`, { period: '2026-09' }), 409)).toEqual(['problem/FILE_NOT_IN_PERIOD'])
    expect(await problem(accountant.post(`/portal/accounting/files/${octoberFile}/download`, { period: '2026-11' }), 409)).toEqual(['problem/PERIOD_NOT_SHARED'])
    expect(await problem(accountant.post(`/portal/accounting/files/${newId()}/download`, { period: '2026-10' }), 409)).toEqual(['problem/FILE_NOT_IN_PERIOD'])
    // The supplier invoice of 13 November: its month is not handed over, so the quarter does not list or give it.
    const [supplierXml] = await admin<{ xmlFileId: string }>(`SELECT "xmlFileId" FROM "SupplierInvoice" WHERE "tenantId" = $1 AND "xmlFileId" IS NOT NULL LIMIT 1`, [T])
    expect(await problem(accountant.post(`/portal/accounting/files/${supplierXml!.xmlFileId}/download`, { period: '2026-Q4' }), 409)).toEqual(['problem/FILE_NOT_IN_PERIOD'])
    expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'portal.accountingDownload'`))[0]!.n).toBe(1)
  })

  it('zips the period’s XML (a missing object named in the index) and the whole quarter, each zip in the audit log', async () => {
    const october = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const first = october.invoices.find((row: Json) => row.number === 'FT-2026-00001').xml
    // The seed keeps the rows of its XML files, not their bytes: put FT-2026-00001's (made up) in the FAKE store.
    const [stored] = await admin<{ storageKey: string; contentType: string }>(`SELECT "storageKey", "contentType" FROM "StoredFile" WHERE id = $1`, [first.id])
    const xml = Buffer.from('<?xml version="1.0"?><FatturaElettronica><Esempio>FT-2026-00001 (made up)</Esempio></FatturaElettronica>')
    await h.files.local!.put({ account: { mode: 'FAKE' } } as never, { key: stored!.storageKey, contentType: stored!.contentType, body: xml, sha256: createHash('sha256').update(xml).digest('hex') })

    const zip = await accountant.post('/portal/accounting/zip', { period: '2026-10', what: 'XML' })
    expect(zip.status, String(zip.body).slice(0, 300)).toBe(200)
    expect(zip.response.headers['content-type']).toContain('application/zip')
    expect(String(zip.response.headers['content-disposition'])).toContain('SCA_2026-10_xml.zip')
    const entries = unzip(zip.response.rawPayload)
    expect([...entries.keys()]).toEqual(['index.csv', `e-invoices/sales/${first.name}`])
    expect(entries.get(`e-invoices/sales/${first.name}`)!.equals(xml)).toBe(true)
    const index = entries.get('index.csv')!.toString('utf8')
    expect(index).toContain('FT-2026-00001')
    expect(index).toContain('FT-2026-00003')
    expect(index).toContain('no: not in the file store')

    h.clock.advance(1_000)
    const quarter = await accountant.post('/portal/accounting/zip', { period: '2026-Q4', what: 'PERIOD' })
    expect(quarter.status).toBe(200)
    const names = [...unzip(quarter.response.rawPayload).keys()]
    expect(names.slice(0, 2)).toEqual(['index.csv', 'cosa-era-aperto.txt'])
    const said = unzip(quarter.response.rawPayload).get('cosa-era-aperto.txt')!.toString('utf8')
    expect(said).toContain('ottobre 2026')
    expect(said).toContain(WORDS)
    expect(names.filter((name) => name.startsWith('exports/'))).toHaveLength(3)
    expect(names.filter((name) => name.startsWith('registers/'))).toHaveLength(1)
    expect(names).toContain(`e-invoices/sales/${first.name}`)

    expect(await problem(accountant.post('/portal/accounting/zip', { period: '2026-10', what: 'FILES', fileIds: [newId()] }), 409)).toEqual(['problem/FILE_NOT_IN_PERIOD'])
    expect(await problem(accountant.post('/portal/accounting/zip', { period: '2026-11', what: 'PERIOD' }), 409)).toEqual(['problem/PERIOD_NOT_SHARED'])
    const zips = await admin(`SELECT "actorId", after FROM "AuditLog" WHERE action = 'portal.accountingZip' ORDER BY at, id`)
    expect(zips.map((row) => [row.actorId, row.after.period, row.after.what])).toEqual([
      [accountantId, '2026-10', 'XML'],
      [accountantId, '2026-Q4', 'PERIOD'],
    ])
    // The office sees who downloaded what.
    const listed = await ok(finance.get(`/accounting/accountants?companyId=${companyA}`))
    expect(listed.downloads.map((row: Json) => [row.person, row.firm, row.what, row.period])).toEqual([
      ['Anna Conti', 'Studio Prova', 'ZIP', '2026-Q4'],
      ['Anna Conti', 'Studio Prova', 'ZIP', '2026-10'],
      ['Anna Conti', 'Studio Prova', 'FILE', '2026-10'],
    ])
    expect(listed.firms.find((entry: Json) => entry.party.id === firmId).people[0]).toMatchObject({ status: 'ACTIVE', lastSignInAt: expect.any(String) })
  })

  it('a month that changed since: told once more, with the number of the export that holds the change', async () => {
    await admin(
      `INSERT INTO "Payment" (id, "tenantId", "companyId", "partyId", amount, currency, "receivedOn", "externalRef", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 12000, 'EUR', '2026-10-31', 'MADE-UP-LATE-1', $5, $5)`,
      [newId(), T, companyA, seedUuid(NS, 'party:P1'), new Date('2026-10-31T10:00:00.000Z')],
    )
    const month = await ok(finance.get(`/accounting/periods/2026-10?companyId=${companyA}`))
    const explanations = (month.checks as Json[]).filter((check) => !check.passed).map((check) => ({ code: check.code, explanation: 'It closes in November (made up).' }))
    const again = (await ok(finance.post('/accounting/exports', { companyId: companyA, month: '2026-10', packages: ['PAYMENTS'], supersedesId: october.id, explanations }), 201)).export
    expect(again.seenBy).toEqual(['Anna Conti'])
    expect(await tell(again.id)).toBe(1)
    expect(newsTo(people.accountant)).toHaveLength(2)
    expect((await subjectsTo(people.accountant))[1]).toMatch(new RegExp(`^Qualcosa è cambiato in ottobre 2026: i nuovi file di .* sono in ${again.number}$`))
    const { months } = await ok(accountant.get('/portal/accounting'))
    expect(months.find((entry: Json) => entry.month === '2026-10')).toMatchObject({ batches: 2, exportIds: [october.id, again.id] })
    // The newest word on each point counts; what the second export did not look at keeps the word of the first.
    const { period } = await ok(accountant.get('/portal/accounting/periods/2026-10'))
    const open = new Map((period.months[0].open as Json[]).map((point) => [point.code, point]))
    for (const check of explanations) expect(open.get(check.code)).toMatchObject({ explanation: 'It closes in November (made up).', number: again.number })

    // Later the VAT registers, which no export of October carried yet: more files, and nothing they hold has changed.
    const asked = (await ok(finance.get(`/accounting/periods/2026-10?companyId=${companyA}`))).checks as Json[]
    const more = (await ok(finance.post('/accounting/exports', { companyId: companyA, month: '2026-10', packages: ['VAT_REGISTERS'], supersedesId: again.id, explanations: asked.filter((check) => !check.passed).map((check) => ({ code: check.code, explanation: 'As before (made up).' })) }), 201)).export
    expect(await tell(more.id)).toBe(1)
    expect((await subjectsTo(people.accountant))[2]).toMatch(new RegExp(`^Ci sono altri file per ottobre 2026: .* li ha aggiunti in ${more.number}$`))
  })

  it('another party’s person has no room; the accountant has no other portal page', async () => {
    const buyerId = newId()
    await office(async (client) => {
      await client.user.create({ data: { id: buyerId, email: people.buyer, displayName: 'Bianca', locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: world.partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: 'customer-buyer' } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: buyerId, roleId: role.id, allCompanies: true, partyIds: [world.partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    })
    const buyer = await signedIn(people.buyer)
    expect((await buyer.get('/portal/accounting')).status).toBe(403)
    expect((await buyer.get('/portal/accounting/periods/2026-10')).status).toBe(403)
    expect((await accountant.get('/portal/customer-documents')).status).toBe(403)
    expect((await accountant.get('/portal/purchase-orders')).status).toBeGreaterThanOrEqual(403)
    // The office's routes are not the accountant's.
    expect((await accountant.get(`/accounting/exports?companyId=${companyA}`)).status).toBeGreaterThanOrEqual(401)
  })
})

describe('the accountant asks, and somebody hears it', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const system = () => callerFor(h.database, systemContext(T, `test-${newId()}`))
  /** The worker's part, run here: each message once for the office, once for the portal. */
  const heard = new Set<string>()
  const told = async () => {
    for (const event of await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' ORDER BY id`, [T])) {
      if (heard.has(event.id)) continue
      heard.add(event.id)
      const envelope = { eventId: event.id, type: event.type, tenantId: T, companyId: event.companyId, siteId: null, payload: event.payload } as never
      await fanOut(system(), envelope)
      await partnerFanOut(system(), envelope, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    }
  }
  const bells = (email: string) => admin(`SELECT n."messageKey", n.anchor, n.params FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE u.email = $1 AND n."recordType" = 'Party' AND n."recordId" = $2 ORDER BY n."createdAt"`, [email, firmId])
  const rowsOf = async (browser: Browser) => (await ok(browser.get(`/home/today?companyId=${companyA}`))).items.filter((item: Json) => item.kind === 'OUTSIDE_ASKS')
  const chatsOf = async (browser: Browser) => (await ok(browser.get('/chat/conversations?tab=ALL'))).rows.map((chat: Json) => chat.key.recordId)
  let sales: Browser

  beforeAll(async () => {
    const user = await addUser(h, TENANT, { email: 'sara.sales@example.com', role: 'sales' })
    sales = new Browser(h.app)
    await sales.signIn(NS, user.email, user.password)
    await enrolTotp(h, sales) // without it their roles would hold nothing yet, and every wall below would be no proof
    // The sign-ins above moved the test's clock on: the roles given by it are in force by the server's too.
    await admin(`UPDATE "RoleAssignment" SET "validFrom" = now() - interval '1 day' WHERE "tenantId" = $1`, [T])
  })

  it('rings once for who answers it, stands on their Today and among their chats; nobody else sees it', async () => {
    for (const body of ['Made-up: which month is next?', 'Made-up: and the registers?']) {
      await ok(accountant.post(`/portal/threads/Party/${firmId}/messages`, { body }), 201)
      await told()
    }
    // The Owner gave the access and follows the firm: the follower's own notice for each message, never this one too.
    expect((await bells('olga.owner@example.com')).map((bell) => bell.messageKey)).toEqual(['notifications.following.mail_in', 'notifications.following.mail_in'])
    expect(await bells('fiona.finance@example.com')).toEqual([expect.objectContaining({ messageKey: 'notifications.outsideAsks', anchor: expect.stringMatching(/^chat:/), params: expect.objectContaining({ title: 'Studio Prova' }) })])
    expect([await bells('rita.reader@example.com'), await bells('sara.sales@example.com')]).toEqual([[], []])

    for (const browser of [finance, owner]) {
      expect(await rowsOf(browser)).toEqual([expect.objectContaining({ record: { type: 'Party', id: firmId, label: 'Studio Prova' }, state: 'OWN' })])
      expect(await chatsOf(browser)).toContain(firmId)
    }
    // Who only reads the accounting reads it (and has no Today); without that right it is not there, by any door.
    expect(await rowsOf(sales)).toEqual([])
    expect([(await chatsOf(viewer)).includes(firmId), (await chatsOf(sales)).includes(firmId)]).toEqual([true, false])
    expect([(await sales.get(`/threads/Party/${firmId}`)).status, (await sales.get(`/chat/threads/Party/${firmId}/people`)).status]).toEqual([404, 404])
    expect((await sales.post(`/threads/Party/${firmId}/replies`, { body: 'Made-up' })).status).toBe(404)
  })

  it('the answer stands on the accountant’s page, rings there and goes by mail; the row is gone', async () => {
    const mails = h.ses.mails.length
    const sent = await finance.post(`/threads/Party/${firmId}/replies`, { body: 'Made-up: November comes on Monday.' })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    await told()
    expect(JSON.stringify(await ok(accountant.get(`/portal/threads/Party/${firmId}`)))).toContain('November comes on Monday')
    expect((await bells(people.accountant)).map((bell) => bell.messageKey)).toEqual(['portal.message.posted'])
    expect(h.ses.mails.slice(mails).length).toBeGreaterThan(0)
    expect([await rowsOf(finance), await rowsOf(owner)]).toEqual([[], []])
  })
})

describe('the end of access (PLT-022)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('moves the end, then ends it now: the accountant’s session ends at once', async () => {
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "User" WHERE id = $1`, [accountantId]))[0]!.version
    const later = new Date(h.clock.now().getTime() + 60 * 86_400_000).toISOString()
    // B-CP-011: a later end sees our prices longer: only the Owner; finance is refused in words and nothing moves.
    const refused = await asFinance('PATCH', `/accounting/accountants/${accountantId}`, { companyId: companyA, version: await version(), accessUntil: later })
    expect(refused.status, JSON.stringify(refused.body)).toBe(403)
    expect(refused.body.error.issues).toMatchObject([{ path: 'accessUntil/onlyOwnerGivesPrices', message: 'Only the Owner gives a role that sees prices.' }])
    const moved = await ok(asOwner('PATCH', `/accounting/accountants/${accountantId}`, { companyId: companyA, version: await version(), accessUntil: later }))
    expect(moved.accessUntil).toBe(later)
    expect((await accountant.get('/portal/accounting')).body.access.accessUntil).toBe(later)
    // An earlier end lowers it: finance may.
    const earlier = new Date(h.clock.now().getTime() + 50 * 86_400_000).toISOString()
    expect((await ok(asFinance('PATCH', `/accounting/accountants/${accountantId}`, { companyId: companyA, version: await version(), accessUntil: earlier }))).accessUntil).toBe(earlier)
    const ended = await ok(asFinance('POST', `/accounting/accountants/${accountantId}/end`, { companyId: companyA, version: await version(), reason: 'The engagement ended (made up).' }))
    expect(ended).toMatchObject({ status: 'DEACTIVATED' })
    expect(ended.sessionsEnded).toBeGreaterThanOrEqual(1)
    // Nobody has the months now: the office is told to hand the files over itself, and no mail goes.
    expect((await ok(finance.get(`/accounting/exports/${october.id}`))).export.seenBy).toEqual([])
    expect((await accountant.get('/portal/accounting')).status).toBe(401)
    expect((await asFinance('POST', `/accounting/accountants/${accountantId}/end`, { companyId: companyA, version: await version() })).status).toBe(409)
  })

  it('an access that ends by its date ends by itself', async () => {
    const soon = new Date(h.clock.now().getTime() + 5 * 60_000).toISOString()
    const answer = await ok(asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: firmId, email: people.second, displayName: 'Bruno Conti', locale: 'en', accessUntil: soon }), 201)
    expect(answer.portalSwitchedOn).toBe(false)
    const second = await signedIn(people.second)
    expect((await second.get('/portal/accounting')).status).toBe(200)
    h.clock.advance(6 * 60_000)
    expect((await second.get('/portal/accounting')).status).toBe(401)
  })
})

describe('while no mail can go', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a firm nobody wrote down yet: its name is enough, and the access makes the rest; a supplier of that name becomes an adviser too', async () => {
    const give = (over: Record<string, unknown>) => asOwner('POST', '/accounting/accountants', { companyId: companyA, displayName: 'Carla Prova', locale: 'it', accessUntil: inAYear(), ...over })
    const rolesOf = async (name: string) => (await admin(`SELECT id, roles::text[] AS roles FROM "Party" WHERE "legalName" = $1 ORDER BY "createdAt"`, [name])) as { id: string; roles: string[] }[]
    expect((await give({ email: 'nobody@studio-nuovo.example' })).status).toBe(400)
    expect((await give({ email: 'nobody@studio-nuovo.example', partyId: firmId, firmName: 'Studio Nuovo di Prova' })).status).toBe(400)
    await ok(give({ email: 'carla@studio-nuovo.example', firmName: 'Studio Nuovo di Prova' }), 201)
    const [made, ...more] = await rolesOf('Studio Nuovo di Prova')
    expect(more).toEqual([])
    expect(made!.roles).toEqual(['CONSULTANT'])
    // A second person of the same firm, named the same way: the same firm.
    await ok(give({ email: 'dario@studio-nuovo.example', displayName: 'Dario Prova', firmName: 'studio nuovo di prova' }), 201)
    expect(await rolesOf('Studio Nuovo di Prova')).toHaveLength(1)
    const { firms } = (await ok(owner.get(`/accounting/accountants?companyId=${companyA}`))) as { firms: { party: { id: string }; portalOn: boolean; people: unknown[] }[] }
    expect(firms.find((firm) => firm.party.id === made!.id)).toMatchObject({ portalOn: true, people: [expect.anything(), expect.anything()] })
    // One that sends us bills already stays our supplier, as it is: the accountant gets a firm of its own, with its own talk with us.
    const supplier = '00000000-0000-4000-8000-00000000c0de'
    await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country) SELECT $1, "tenantId", "companyId", 'STU-FORN', 'ORGANISATION', 'Studio Fornitore di Prova', '{SUPPLIER}', 'ACTIVE', 'IT' FROM "Party" WHERE id = $2`, [supplier, made!.id])
    await ok(give({ email: 'elsa@studio-fornitore.example', displayName: 'Elsa Prova', firmName: 'Studio Fornitore di Prova' }), 201)
    const two = await rolesOf('Studio Fornitore di Prova')
    expect(two.map((row) => row.roles)).toEqual([['SUPPLIER'], ['CONSULTANT']])
    expect((await admin(`SELECT "partyId" FROM "User" WHERE email = 'elsa@studio-fornitore.example'`))[0]!.partyId).toBe(two[1]!.id)
    // A second person of that firm comes to the accountant's own firm, never to the supplier.
    await ok(give({ email: 'gina@studio-fornitore.example', displayName: 'Gina Prova', firmName: 'Studio Fornitore di Prova' }), 201)
    expect(await rolesOf('Studio Fornitore di Prova')).toHaveLength(2)
    // A customer of that name, the same.
    await admin(`UPDATE "Party" SET roles = '{CUSTOMER}', "legalName" = 'Cliente di Prova' WHERE id = $1`, [supplier])
    await ok(give({ email: 'fabio@cliente-prova.example', displayName: 'Fabio Prova', firmName: 'Cliente di Prova' }), 201)
    expect((await rolesOf('Cliente di Prova')).map((row) => row.roles)).toEqual([['CUSTOMER'], ['CONSULTANT']])
    // Told apart in our lists.
    expect(await admin(`SELECT "tradeName" FROM "Party" WHERE "legalName" = 'Cliente di Prova' AND roles::text[] = '{CONSULTANT}'`)).toEqual([{ tradeName: 'Cliente di Prova (commercialista)' }])
    // And nobody makes one of a customer by its record: who has its portal would read what the accountant asks.
    await admin(`UPDATE "Party" SET roles = '{CUSTOMER,CONSULTANT}' WHERE id = $1`, [supplier])
    expect(await problem(give({ email: 'ida@cliente-prova.example', displayName: 'Ida Prova', partyId: supplier }), 409)).toEqual(['roleKey'])
    await admin(`UPDATE "Party" SET roles = '{CUSTOMER}' WHERE id = $1`, [supplier])
  })

  it('the Owner gets the invitation’s own link to give by hand: it works for 7 days, not for 15 minutes, and once', async () => {
    const at = h.clock.now()
    const mail = (on: boolean) => admin(`UPDATE "EmailIdentity" SET "isDefault" = $2 WHERE "tenantId" = $1`, [T, on])
    await mail(false)
    try {
      const mails = h.ses.mails.length
      const answer = await ok(asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: firmId, email: 'berta.prova@studio-prova.example', displayName: 'Berta Prova', locale: 'en', accessUntil: inAYear() }), 201)
      expect(answer.delivery).toBe('link')
      expect(answer.link).toMatch(/\/p\/welcome#token=pi1\./)
      expect(h.ses.mails.length).toBe(mails)
      const token = answer.link.split('#token=')[1]!
      // No row keeps it: only its hash.
      for (const table of ['AuditLog', 'IdempotencyReceipt', 'Invitation', 'PortalSignInCode', 'OutboxEvent']) expect((await admin(`SELECT count(*)::int AS n FROM "${table}" t WHERE t::text LIKE $1`, [`%${token.split('.').pop()}%`]))[0]!.n, table).toBe(0)

      h.clock.advance(6 * 24 * 60 * 60_000)
      freshGuard(h)
      const used = await startByLink(await portalBrowser(h), token)
      expect(used.status, JSON.stringify(used.body)).toBe(200)
      expect(used.body.status).toBe('signed_in')
      expect((await startByLink(await portalBrowser(h), token)).status).toBe(404)
    } finally {
      await mail(true)
      h.clock.set(at)
      freshGuard(h)
    }
  })

  it('somebody who never came in gets a new link from their row; told rightly when they are invited twice', async () => {
    // A code of this minute may be used already.
    h.clock.advance(5 * 60_000)
    await admin(`UPDATE "EmailIdentity" SET "isDefault" = false WHERE "tenantId" = $1`, [T])
    try {
      // Somebody who never came in and lost the link: a new one from their row, by the Owner alone, and the old one stops.
      const lost = await ok(asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: firmId, email: 'lina.prova@studio-prova.example', displayName: 'Lina Prova', locale: 'it', accessUntil: inAYear() }), 201)
      const twice = await asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: firmId, email: 'lina.prova@studio-prova.example', displayName: 'Lina Prova', locale: 'it', accessUntil: inAYear() })
      expect([twice.status, twice.body.error.issues[0].path]).toEqual([409, 'refusal/STILL_INVITED'])
      expect((await ok(owner.get(`/accounting/accountants?companyId=${companyA}`))).mailReady).toBe(false)
      const place = `/accounting/accountants/${lost.invitation.userId}/invitation`
      expect((await asFinance('POST', place, { companyId: companyA })).status).toBe(403)
      const anew = await ok(asOwner('POST', place, { companyId: companyA }))
      expect(anew).toMatchObject({ delivery: 'link', invitation: { accessUntil: lost.invitation.accessUntil } })
      expect(anew.link).not.toBe(lost.link)
      freshGuard(h)
      expect((await startByLink(await portalBrowser(h), lost.link.split('#token=')[1]!)).status).toBe(404)
      freshGuard(h)
      expect((await startByLink(await portalBrowser(h), anew.link.split('#token=')[1]!)).status).toBe(200)
    } finally {
      await admin(`UPDATE "EmailIdentity" SET "isDefault" = true WHERE "tenantId" = $1`, [T])
      freshGuard(h)
    }
  })
})

describe('a customer or a supplier that was written down as an adviser too', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // The clock went back at the end of the test before: a code of this minute may be used already.
  beforeAll(() => h.clock.advance(5 * 60_000))
  /** An office person who is given one party alone. */
  async function givenOnly(email: string, role: string, partyId: string): Promise<Browser> {
    const user = await addUser(h, TENANT, { email, role })
    await admin(`UPDATE "RoleAssignment" SET "partyIds" = ARRAY[$2]::uuid[] WHERE "userId" = $1`, [user.id, partyId])
    const browser = new Browser(h.app)
    await browser.signIn(NS, user.email, user.password)
    await enrolTotp(h, browser)
    return browser
  }
  const give = (firmName: string, email: string) => asOwner('POST', '/accounting/accountants', { companyId: companyA, firmName, email, displayName: 'Made-up Person', locale: 'it', accessUntil: inAYear() })

  it('a preview of its portal shows the accountant’s room only to who may read the company’s books', async () => {
    const [supplier] = await admin(`SELECT id FROM "Party" WHERE 'SUPPLIER' = ANY(roles) AND NOT roles::text[] && ARRAY['CUSTOMER', 'BRAND', 'CONSULTANT'] AND ("companyId" = $1 OR "companyId" IS NULL) ORDER BY code LIMIT 1`, [companyA])
    for (const id of [world.partyId, supplier!.id]) await admin(`UPDATE "Party" SET roles = array_append(roles, 'CONSULTANT') WHERE id = $1`, [id])
    const places = ['/portal/accounting', '/portal/accounting/periods/2026-10']
    for (const [email, role, partyId] of [['only.alpha@example.com', 'sales', world.partyId], ['only.supplier@example.com', 'buyer', supplier!.id]] as const) {
      const person = await givenOnly(email, role, partyId)
      await ok(person.post(`/partners/${partyId}/preview`, { companyId: companyA }))
      expect((await person.get('/portal/me')).status, role).toBe(200)
      for (const place of places) expect((await person.get(place)).status, `${role} ${place}`).toBe(403)
    }
    await ok(owner.post(`/partners/${world.partyId}/preview`, { companyId: companyA }))
    for (const place of places) await ok(owner.get(place))
  })

  it('who is given one party reads of no other firm, its people or its downloads', async () => {
    const [supplier] = await admin(`SELECT id FROM "Party" WHERE roles::text[] @> ARRAY['SUPPLIER', 'CONSULTANT'] LIMIT 1`)
    const all = await ok(finance.get(`/accounting/accountants?companyId=${companyA}`))
    expect(all.firms.length).toBeGreaterThan(2)
    expect(all.downloads.length).toBeGreaterThan(0)
    const own = await ok((await givenOnly('only.books@example.com', 'finance', supplier!.id)).get(`/accounting/accountants?companyId=${companyA}`))
    expect(own.firms.map((firm: Json) => firm.party.id)).toEqual([supplier!.id])
    expect(own.downloads).toEqual([])
  })

  it('the firm of our accountant sent us its own bill and is our supplier too: a colleague comes to the same firm, and a new link goes', async () => {
    const mine = { companyId: companyA, displayName: 'Made-up Person', locale: 'it', accessUntil: inAYear() }
    const first = await ok(asOwner('POST', '/accounting/accountants', { ...mine, firmName: 'Studio con Fattura', email: 'one@studio-fattura.example' }), 201)
    await admin(`UPDATE "Party" SET roles = '{CONSULTANT,SUPPLIER}' WHERE "legalName" = 'Studio con Fattura'`)
    await ok(asOwner('POST', '/accounting/accountants', { ...mine, firmName: 'Studio con Fattura', email: 'two@studio-fattura.example' }), 201)
    await ok(asOwner('POST', `/accounting/accountants/${first.invitation.userId}/invitation`, { companyId: companyA }))
    expect(await admin(`SELECT count(DISTINCT p.id)::int AS firms, count(u.id)::int AS people FROM "Party" p JOIN "User" u ON u."partyId" = p.id WHERE p."legalName" = 'Studio con Fattura'`)).toEqual([{ firms: 1, people: 2 }])
  })

  it('where an accountant came in, nobody is invited as a customer or a supplier, also after their access ended', async () => {
    const invite = (kind: string, roleKey: string, email: string) => asOwner('POST', `/partners/${firmId}/people`, { companyId: companyA, kind, roleKey, email, displayName: 'Made-up Person', locale: 'it' })
    await admin(`UPDATE "Party" SET roles = '{CONSULTANT,SUPPLIER,CUSTOMER}' WHERE id = $1`, [firmId])
    for (const [kind, roleKey] of [['SUPPLIER', 'supplier-orders'], ['CUSTOMER', 'customer-viewer']] as const) expect(await problem(invite(kind, roleKey, `${roleKey}@studio-prova.example`), 409), kind).toEqual(['kind'])
    const people = await admin<{ id: string }>(`UPDATE "User" SET status = 'DEACTIVATED' WHERE "partyId" = $1 RETURNING id`, [firmId])
    expect(people.length).toBeGreaterThan(0)
    expect(await problem(invite('SUPPLIER', 'supplier-orders', 'orders@studio-prova.example'), 409)).toEqual(['kind'])
    await admin(`UPDATE "Party" SET roles = '{CONSULTANT}' WHERE id = $1`, [firmId])
    // And no accountant where a customer's person can still sign in, though the record says adviser now.
    const [customer] = await admin<{ roles: string[] }>(`SELECT roles::text[] AS roles FROM "Party" WHERE id = $1`, [world.partyId])
    await addPartner(h, world, 'berta.buyer@brand-alpha.example')
    await admin(`UPDATE "Party" SET roles = '{CONSULTANT}' WHERE id = $1`, [world.partyId])
    expect(await problem(asOwner('POST', '/accounting/accountants', { companyId: companyA, partyId: world.partyId, email: 'late@brand-alpha.example', displayName: 'Made-up Person', locale: 'it', accessUntil: inAYear() }), 409)).toEqual(['kind'])
    await admin(`UPDATE "Party" SET roles = $2::"PartyRole"[] WHERE id = $1`, [world.partyId, customer!.roles])
  })

  it('the accountant of a brand’s name gets a firm of its own; the brand stays as it is', async () => {
    await office((client) => client.party.create({ data: { id: newId(), companyId: companyA, code: 'MADE-UP-BRAND', kind: 'ORGANISATION', legalName: 'Made-up Brand S.r.l.', roles: ['BRAND'] }, select: { id: true } }))
    await ok(give('Made-up Brand S.r.l.', 'books@made-up-brand.example'), 201)
    expect((await admin(`SELECT roles::text[] AS roles FROM "Party" WHERE "legalName" = 'Made-up Brand S.r.l.' ORDER BY "createdAt"`)).map((row) => row.roles)).toEqual([['BRAND'], ['CONSULTANT']])
  })
})
