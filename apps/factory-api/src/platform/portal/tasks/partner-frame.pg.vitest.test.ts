import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { unsubscribeToken } from '@nexus/factory-domain/portal/notifications/mail'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor, command } from '../../../core/command'
import type { Log } from '../../../core/queue'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard, inWorld, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../auth/portal/testing/portal'
import { addRole, addTenant, addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { runPartnerDigests } from '../notifications/digest'
import { partnerFanOut, partnerFanOutEvents } from '../notifications/fan-out'
import { unsubscribeKeyOf } from '../notifications/mail'
import { remindPartnerTasks } from './reminders'
import { closeTasksInCommand, openTaskInCommand } from './store'

/**
 * Tasks and notifications for partners on the local stack (B-W2b-167; COL-043, PLT-148, COL-063), through the real app: the
 * office asks a customer for a document; the one task list shows it to the people whose role acts on it (never another
 * party's, never before the first visit); the fan-out tells them, by e-mail as their settings say (transactional topics locked
 * on, the unsubscribe link in every mail); done in the portal with Undo; the office cancels, reopens, moves the date; the
 * reminder job and the daily summary; Home's counts and badges; the hand-over of a colleague's requests. Mail goes to the FAKE
 * mailbox only.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let other: string
let sales: Browser
let readOnly: Browser
const SLUG = 'portal-frame-a'
const lines: string[] = []
const log: Log = { info: (_fields, message) => void lines.push(message), warn: (_fields, message) => void lines.push(message), error: (_fields, message) => void lines.push(message) }

const people = { buyer: 'bea.buyer@brand-alpha.example', viewer: 'vic.viewer@brand-alpha.example', admin: 'ada.admin@brand-alpha.example', otherBuyer: 'oscar@brand-beta.example' }
const ids: Record<keyof typeof people, string> = { buyer: '', viewer: '', admin: '', otherBuyer: '' }

/** A partner person of a party with template roles over every company of the tenant (as an accepted invitation gives). */
async function partnerPerson(email: string, partyId: string, roleKeys: string[], partnerKind: 'CUSTOMER' | 'SUPPLIER' | 'SUBCONTRACTOR' | 'GUEST' = 'CUSTOMER'): Promise<string> {
  const id = newId()
  await inWorld(h, world, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind, /* A guest login always has its last day. */ accessUntil: partnerKind === 'GUEST' ? new Date(h.clock.now().getTime() + 30 * 86_400_000) : null }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
}

async function signedIn(email: string, acknowledge = true): Promise<Browser> {
  const browser = await portalBrowser(h)
  // One new code a minute per address: the clock moves on first.
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: SLUG, company: 'C1', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: SLUG, company: 'C1', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  if (acknowledge) {
    const terms = await browser.get('/portal/terms?locale=en')
    expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  }
  return browser
}

const outbox = async (type: string) => (await h.db.admin.query('SELECT id, type, payload, "companyId" FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [tenant.id, type])).rows as { id: string; type: string; payload: Record<string, unknown>; companyId: string | null }[]
const system = () => callerFor(h.database, systemContext(tenant.id, `test-${newId()}`))

/** What the worker would do: every partner-relevant event made so far through the fan-out (a replay makes nothing). */
async function fanOutAll(): Promise<number> {
  let made = 0
  for (const type of partnerFanOutEvents()) {
    for (const row of await outbox(type)) made += await partnerFanOut(system(), { eventId: row.id, type: row.type, tenantId: tenant.id, companyId: row.companyId, siteId: null, payload: row.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
  }
  return made
}

const mailsTo = (email: string, template: string) => h.ses.mails.filter((mail) => mail.templateKey === template && mail.to[0] === email)
const notificationsOf = async (userId: string) => (await h.db.admin.query('SELECT id, "partyId", category, "messageKey", "readAt" FROM "Notification" WHERE "userId" = $1 ORDER BY "createdAt", id', [userId])).rows
const deliveriesOf = async (notificationId: string) => (await h.db.admin.query('SELECT channel, outcome, "emailOutboundId", detail FROM "NotificationDelivery" WHERE "notificationId" = $1', [notificationId])).rows

beforeAll(async () => {
  h = await startHarness('portal_frame')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  tenant = await addTenant(h, SLUG, 2)
  world = await portalWorld(h, tenant)
  other = newId()
  await inWorld(h, world, async (client) => {
    await client.party.create({ data: { id: other, code: `P${other.slice(-6)}`, kind: 'ORGANISATION', legalName: 'Brand Beta S.r.l.', roles: ['CUSTOMER'] }, select: { id: true } })
    await client.portalSettings.create({ data: { id: other, partyId: other, portalOn: true }, select: { id: true } })
  })
  ids.buyer = await partnerPerson(people.buyer, world.partyId, ['customer-buyer', 'partner-comment', 'partner-upload', 'partner-approve'])
  ids.viewer = await partnerPerson(people.viewer, world.partyId, ['customer-viewer'])
  ids.admin = await partnerPerson(people.admin, world.partyId, ['customer-admin', 'partner-comment', 'partner-upload', 'partner-approve'])
  ids.otherBuyer = await partnerPerson(people.otherBuyer, other, ['customer-buyer', 'partner-comment', 'partner-upload', 'partner-approve'])
  const seller = await addUser(h, tenant, { email: 'sam.sales@portal-frame-a.example', role: 'sales' })
  sales = new Browser(h.app)
  await sales.signIn(SLUG, seller.email, seller.password)
  // B-CP-011: Sales sees no prices or margins any more, but its role still asks two-factor (requireMfa): both people here prove
  // two-factor on the session.
  await enrolTotp(h, sales)
  const reader = await addUser(h, tenant, { email: 'rita.readonly@portal-frame-a.example' })
  await addRole(h, tenant, reader.id, 'read_only')
  readOnly = new Browser(h.app)
  await readOnly.signIn(SLUG, reader.email, reader.password)
  await enrolTotp(h, readOnly)
}, 180_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

const ask = (body: Record<string, unknown>, partyId = world.partyId, browser = sales) => browser.post(`/partners/${partyId}/tasks`, { kind: 'UPLOAD_DOCUMENT', recordType: 'Party', recordId: partyId, companyId: world.companyId, dueAt: new Date(h.clock.now().getTime() + 3 * 86_400_000).toISOString(), ...body })

describe('the one task list (COL-043)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let buyer: Browser
  let taskId: string

  it('the office asks a customer for a document; refused for another kind, another party, without the permission', async () => {
    const asked = await ask({})
    expect(asked.status, JSON.stringify(asked.body)).toBe(200)
    expect(asked.body).toMatchObject({ made: true, task: { kind: 'UPLOAD_DOCUMENT', status: 'OPEN', askedBy: 'sam sales', record: { type: 'Party', id: world.partyId }, area: 'documents', due: 'SOON', version: 1 } })
    taskId = asked.body.task.id
    expect((await outbox('partner_task.opened')).map((row) => row.payload)).toEqual([expect.objectContaining({ taskId, partyId: world.partyId, kind: 'UPLOAD_DOCUMENT', byOffice: true })])
    expect((await ask({ kind: 'CONFIRM_PO' })).status).toBe(400)
    expect((await ask({ recordId: other })).status).toBe(400)
    expect((await ask({ dueAt: new Date(h.clock.now().getTime() - 60_000).toISOString() })).status).toBe(400)
    expect((await ask({}, world.partyId, readOnly)).status).toBe(403)
    const list = await sales.get(`/partners/${world.partyId}/tasks`)
    expect(list.status).toBe(200)
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual([taskId])
    expect((await readOnly.get(`/partners/${world.partyId}/tasks`)).status).toBe(200)
  })

  it('shows the request to the people whose role acts on it, never before the first visit, never to another party', async () => {
    const early = await signedIn(people.buyer, false)
    expect((await early.get('/portal/tasks')).status).toBe(403)
    buyer = await signedIn(people.buyer)
    const mine = await buyer.get('/portal/tasks')
    expect(mine.status, JSON.stringify(mine.body)).toBe(200)
    expect(mine.body.items).toHaveLength(1)
    expect(mine.body.items[0]).toMatchObject({ id: taskId, verb: { en: 'Upload', it: 'Carica' }, canMarkDone: true, canUndo: false, askedBy: null })
    // Who of us asked: only once the owner gave this person to the customer (its chat names them by the same rule).
    await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => {
      const seller = await client.partnerTask.findUniqueOrThrow({ where: { id: taskId }, select: { askedById: true } })
      await client.partyOfficePerson.create({ data: { id: newId(), companyId: world.companyId, partyId: world.partyId, userId: seller.askedById! }, select: { id: true } })
    })
    expect((await buyer.get('/portal/tasks')).body.items[0]).toMatchObject({ id: taskId, askedBy: 'sam sales' })
    expect(mine.body.items[0].link).toMatch(new RegExp(`^/p/P[0-9a-f]{6}/open/Party/${world.partyId}#task%3A${taskId}$`))
    expect(mine.body.badges).toEqual([expect.objectContaining({ area: 'documents', count: 1, words: { it: '1 richiesti', en: '1 requested' } })])
    expect(mine.body.counts).toEqual({ open: 1, overdue: 0, dueSoon: 1, mine: 0 })
    const viewer = await signedIn(people.viewer)
    expect((await viewer.get('/portal/tasks')).body.items).toEqual([])
    const stranger = await signedIn(people.otherBuyer)
    expect((await stranger.get('/portal/tasks')).body.items).toEqual([])
    expect((await stranger.post(`/portal/tasks/${taskId}/done`, { version: 1 })).status).toBe(404)
    expect((await viewer.post(`/portal/tasks/${taskId}/done`, { version: 1 })).status).toBe(404)
    // An office session never opens a portal route, nor a portal session an office one.
    expect((await sales.get('/portal/tasks')).status).toBe(401)
    expect((await buyer.get(`/partners/${world.partyId}/tasks`)).status).toBe(401)
  })

  it('marks it done in the portal with Undo by the same person within 10 minutes', async () => {
    const done = await buyer.post(`/portal/tasks/${taskId}/done`, { version: 1 })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.task).toMatchObject({ status: 'DONE', canUndo: true, canMarkDone: false })
    const row = (await h.db.admin.query('SELECT status, "doneById", version FROM "PartnerTask" WHERE id = $1', [taskId])).rows[0]
    expect(row).toEqual({ status: 'DONE', doneById: ids.buyer, version: 2 })
    expect((await buyer.get('/portal/tasks')).body.items).toEqual([])
    expect((await buyer.get('/portal/tasks?state=DONE')).body.items.map((item: { id: string }) => item.id)).toEqual([taskId])
    const admin = await signedIn(people.admin)
    expect((await admin.post(`/portal/tasks/${taskId}/undo`)).status).toBe(409)
    expect((await buyer.post(`/portal/tasks/${taskId}/undo`)).status).toBe(200)
    expect((await h.db.admin.query('SELECT status, "doneById", "closedAt" FROM "PartnerTask" WHERE id = $1', [taskId])).rows[0]).toEqual({ status: 'OPEN', doneById: null, closedAt: null })
    expect((await outbox('partner_task.reopened')).map((row) => row.payload)).toEqual([expect.objectContaining({ taskId, byPartner: true })])
    // Late: 11 minutes after a new done, Undo is refused.
    await buyer.post(`/portal/tasks/${taskId}/done`, { version: 3 })
    h.clock.advance(11 * 60_000)
    expect((await buyer.post(`/portal/tasks/${taskId}/undo`)).status).toBe(409)
  })

  it('the office reopens, moves the date and cancels; a stale version is refused; a cancelled request is not for the portal', async () => {
    expect((await sales.post(`/partner-tasks/${taskId}/reopen`, { version: 3 })).status).toBe(409)
    const reopened = await sales.post(`/partner-tasks/${taskId}/reopen`, { version: 4 })
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200)
    const moved = await sales.send('PATCH' as never, `/partner-tasks/${taskId}`, { version: 5, dueAt: new Date(h.clock.now().getTime() + 10 * 86_400_000).toISOString() })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    expect(moved.body.task).toMatchObject({ status: 'OPEN', due: 'LATER', version: 6 })
    const cancelled = await sales.post(`/partner-tasks/${taskId}/cancel`, { version: 6 })
    expect(cancelled.body.task).toMatchObject({ status: 'CANCELLED' })
    expect((await buyer.post(`/portal/tasks/${taskId}/done`, { version: 7 })).status).toBe(409)
    expect((await readOnly.post(`/partner-tasks/${taskId}/reopen`, { version: 7 })).status).toBe(403)
  })
})

// owr-s3-21: an approval's task keeps ONE label, written in the language the office asked in; it filled both languages of the
// task's words, so an English reader read Italian. Each reader now reads its own language: the task list and Home are built when
// read and follow the person's own language (POST /portal/me/locale); a notice keeps ONE label — its reader's, as the fan-out
// writes it (an English reader's row English, an Italian reader's row Italian; no label in a notice's params); the office reads
// both — and customer B reads nothing of it. The request is made up (written past its guards: test data only) on a record that
// keeps its label (a style); the customer's own numbers are order-news.pg's and task-labels.vitest's cases. It runs before the
// mail tests, leaves no open request behind and both people in English again.
describe('owr-s3-21: an approval asked in Italian reads in each reader’s own language', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const IT = 'Campione · JKT-RACE Made-up jacket'
  const EN = 'Sample · JKT-RACE Made-up jacket'
  // Videos 2026-12-20 PR-5 (#1618): the partner's Italian says "voi", the office's keeps "tu".
  const words = { it: `Approvate ${IT}`, en: `Approve ${EN}` }
  const officeWords = { it: `Approva ${IT}`, en: `Approve ${EN}` }

  it('the list and Home in the person’s language, a notice in its reader’s; the office in both; nothing for another party', async () => {
    const english = await signedIn(people.buyer)
    const italian = await signedIn(people.admin)
    // The admin reads Italian (the person's own language, by the portal's own route); the buyer stays English.
    expect((await italian.post('/portal/me/locale', { locale: 'it' })).status).toBe(200)
    try {
      const requestId = newId()
      await h.db.admin.query(`DO $$ BEGIN
        SET LOCAL session_replication_role = replica;
        INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt")
        VALUES ('${requestId}', '${tenant.id}', '${world.companyId}', 'Style', '${newId()}', '${world.partyId}', 'SAMPLE', 'Made-up: is the sample right?', now() + interval '5 days', now(), now());
      END $$`)
      // The task as approvals-out opens it: "<kind's name> · <record>" in the language asked in (Italian); no due date (no reminder).
      const opened = await command(system(), { name: 'partnerTasks.open', input: { requestId } }, async (tools) => ({
        taskId: (await openTaskInCommand(tools, { companyId: world.companyId, partyId: world.partyId, kind: 'APPROVE', record: { type: 'ApprovalRequest', id: requestId, label: IT }, sourceKey: `ApprovalRequest:${requestId}`, dueAt: null, askedBy: null })).task.id,
      }))
      const taskId = opened.result.taskId
      expect(await fanOutAll()).toBeGreaterThanOrEqual(2)
      // ONE label on each reader's notice, in that reader's own language — never the language asked in; no label in its params.
      const stored = (await h.db.admin.query('SELECT "userId", "partyId", "recordLabel", params FROM "Notification" WHERE "recordType" = \'ApprovalRequest\' AND "recordId" = $1', [requestId])).rows as { userId: string; partyId: string; recordLabel: string; params: Record<string, unknown> }[]
      expect(stored.map((row) => `${row.userId} ${row.recordLabel}`).sort()).toEqual([`${ids.buyer} ${EN}`, `${ids.admin} ${IT}`].sort())
      for (const row of stored) {
        expect(row.partyId).toBe(world.partyId)
        expect(Object.keys(row.params).sort()).toEqual(['dueAt', 'kind', 'taskId'])
      }

      const mine = async (browser: Browser) => {
        const list = await browser.get('/portal/tasks')
        expect(list.status, JSON.stringify(list.body)).toBe(200)
        return list.body.items.find((item: { id: string }) => item.id === taskId)
      }
      const told = async (browser: Browser) => (await browser.get('/portal/notifications')).body.items.find((item: { record: { id: string } }) => item.record.id === requestId)

      // The ENGLISH reader: English, although it was asked in Italian; both languages of the words differ.
      const forEnglish = await mine(english)
      expect(forEnglish.record).toEqual({ type: 'ApprovalRequest', id: requestId, label: EN, words: { it: IT, en: EN } })
      expect(forEnglish.words).toEqual(words)
      expect(forEnglish.words.en).not.toContain('Campione')
      expect(forEnglish).toMatchObject({ yours: null, detail: null })
      const home = await english.get('/portal/home')
      expect(home.body.waiting.find((item: { id: string }) => item.id === taskId)).toMatchObject({ record: { label: EN, words: { it: IT, en: EN } }, words })
      const bell = await told(english)
      expect(bell).toMatchObject({ messageKey: 'portal.task.opened', record: { type: 'ApprovalRequest', id: requestId, label: EN } })
      expect(bell.sentence.en).toContain(`asks you: Approve ${EN}`)

      // The ITALIAN reader of the same task: Italian — the list, and the notice as it was told.
      const forItalian = await mine(italian)
      expect(forItalian.record).toEqual({ type: 'ApprovalRequest', id: requestId, label: IT, words: { it: IT, en: EN } })
      expect(forItalian.words).toEqual(words)
      const theirBell = await told(italian)
      expect(theirBell).toMatchObject({ messageKey: 'portal.task.opened', record: { type: 'ApprovalRequest', id: requestId, label: IT } })
      expect(theirBell.sentence.it).toContain(`vi chiede: Approvate ${IT}`)

      // The task list is built when read: it follows a person's language at once (the buyer reads Italian, then English again).
      try {
        expect((await english.post('/portal/me/locale', { locale: 'it' })).status).toBe(200)
        expect((await mine(english)).record.label).toBe(IT)
      } finally {
        await english.post('/portal/me/locale', { locale: 'en' })
      }
      expect((await mine(english)).record.label).toBe(EN)

      // The office: each language in its own words; the label the task keeps (as asked) stays its one text.
      const office = await sales.get(`/partners/${world.partyId}/tasks`)
      expect(office.status, JSON.stringify(office.body)).toBe(200)
      const asked = office.body.items.find((item: { id: string }) => item.id === taskId)
      expect(asked.record).toEqual({ type: 'ApprovalRequest', id: requestId, label: IT, words: { it: IT, en: EN } })
      expect(asked.words).toEqual(officeWords)

      // WALL: customer B reads nothing of A's request (list, Home, bell).
      const stranger = await signedIn(people.otherBuyer)
      for (const url of ['/portal/tasks', '/portal/home', '/portal/notifications']) {
        const answer = await stranger.get(url)
        expect(answer.status, url).toBe(200)
        for (const marker of [taskId, requestId, 'JKT-RACE']) expect(JSON.stringify(answer.body), url).not.toContain(marker)
      }
      expect(await notificationsOf(ids.otherBuyer)).toEqual([])

      // The office withdraws it (its answer reads the same words): nothing waits for the tests below.
      const cancelled = await sales.post(`/partner-tasks/${taskId}/cancel`, { version: 1 })
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200)
      expect(cancelled.body.task).toMatchObject({ status: 'CANCELLED', words: officeWords, record: { label: IT, words: { it: IT, en: EN } } })
      expect((await english.get('/portal/tasks')).body.items).toEqual([])
    } finally {
      // The tests below read these people's mails and summaries in English.
      await italian.post('/portal/me/locale', { locale: 'en' })
    }
  })
})

describe('notifications, e-mail settings and summaries (PLT-148, COL-063)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let buyer: Browser
  let taskId: string

  it('locks order, delivery and invoice mail on; one switch turns the rest off; a preview has no settings', async () => {
    buyer = await signedIn(people.buyer)
    const read = await buyer.get('/portal/email-settings')
    expect(read.status).toBe(200)
    expect(read.body.topics.find((entry: { topic: string }) => entry.topic === 'INVOICES')).toMatchObject({ frequency: 'INSTANT', locked: true, reason: { en: 'Needed to run your orders.' } })
    expect(read.body.topics.find((entry: { topic: string }) => entry.topic === 'DOCUMENTS')).toMatchObject({ frequency: 'DAILY', locked: false, stored: false })
    expect((await buyer.send('PUT' as never, '/portal/email-settings', { topics: [{ topic: 'INVOICES', frequency: 'OFF' }] })).status).toBe(400)
    const off = await buyer.send('PUT' as never, '/portal/email-settings', { nonEssential: 'OFF' })
    expect(off.status, JSON.stringify(off.body)).toBe(200)
    expect(off.body.nonEssentialOff).toBe(true)
    const instant = await buyer.send('PUT' as never, '/portal/email-settings', { nonEssential: 'DAILY', topics: [{ topic: 'DOCUMENTS', frequency: 'INSTANT' }] })
    expect(instant.body.topics.find((entry: { topic: string }) => entry.topic === 'DOCUMENTS')).toMatchObject({ frequency: 'INSTANT', stored: true })
    // Saving what is there already changes nothing and is still a good answer.
    expect((await buyer.send('PUT' as never, '/portal/email-settings', { topics: [{ topic: 'DOCUMENTS', frequency: 'INSTANT' }] })).status).toBe(200)
    // One row per person and topic, however often it is saved.
    expect((await h.db.admin.query('SELECT topic, count(*)::int AS n FROM "PartnerEmailPreference" WHERE "userId" = $1 GROUP BY topic HAVING count(*) > 1', [ids.buyer])).rows).toEqual([])
    expect((await outbox('partner_email.settings_changed')).length).toBeGreaterThanOrEqual(2)
  })

  it("tells the request's people (as it happens for an instant topic, with both links), not the others; the bell reads and marks read", async () => {
    await fanOutAll()
    h.ses.mails.length = 0
    const asked = await ask({})
    taskId = asked.body.task.id
    expect(await fanOutAll()).toBeGreaterThanOrEqual(2)
    const buyerRows = await notificationsOf(ids.buyer)
    const fresh = buyerRows.filter((row: { messageKey: string }) => row.messageKey === 'portal.task.opened').at(-1)
    expect(fresh).toMatchObject({ partyId: world.partyId, category: 'ASSIGNMENT' })
    expect((await notificationsOf(ids.viewer)).filter((row: { messageKey: string }) => row.messageKey === 'portal.task.opened')).toEqual([])
    expect(await notificationsOf(ids.otherBuyer)).toEqual([])
    // DOCUMENTS as it happens: one mail with the record's link, Manage e-mails and the unsubscribe link.
    const mails = mailsTo(people.buyer, 'portal.notification')
    expect(mails).toHaveLength(1)
    const text = textOf(mails[0]!.raw)
    expect(text).toContain('asks you: Upload the document we asked for on')
    expect(text).toMatch(/\/p\/P[0-9a-f]{6}\?dialog=email-settings/)
    expect(text).toContain('/p/unsubscribe#token=pu1.')
    expect(await deliveriesOf(fresh.id)).toEqual([expect.objectContaining({ channel: 'EMAIL', outcome: 'SENT' })])
    // The admin's DOCUMENTS are daily (the default): no mail now.
    expect(mailsTo(people.admin, 'portal.notification')).toEqual([])
    // A replayed event makes nothing.
    expect(await fanOutAll()).toBe(0)
    const bell = await buyer.get('/portal/notifications')
    expect(bell.status).toBe(200)
    expect(bell.body.items[0]).toMatchObject({ messageKey: 'portal.task.opened', read: false, sentence: { en: expect.stringContaining('asks you: Upload') } })
    expect((await buyer.get('/portal/notifications/counts')).body.unread).toBeGreaterThanOrEqual(1)
    const stranger = await signedIn(people.otherBuyer)
    expect((await stranger.post('/portal/notifications/read', { ids: [fresh.id] })).body).toEqual({ changed: 0, unknown: [fresh.id] })
    expect((await buyer.post('/portal/notifications/read', { all: true })).status).toBe(200)
    expect((await buyer.get('/portal/notifications/counts')).body.unread).toBe(0)
  })

  it('the unsubscribe link of a mail turns non-essential mail off without a session; a token we did not make is refused', async () => {
    const token = decodeURIComponent(/#token=(\S+)/.exec(textOf(mailsTo(people.buyer, 'portal.notification').at(-1)!.raw))![1]!)
    const anonymous = await portalBrowser(h)
    const preview = await anonymous.post('/portal/unsubscribe/preview', { token })
    expect(preview.status, JSON.stringify(preview.body)).toBe(200)
    expect(preview.body).toMatchObject({ email: expect.stringMatching(/^b•+@brand-alpha\.example$/), alreadyOff: false })
    expect((await anonymous.post('/portal/unsubscribe', { token }, { csrf: false })).status).toBe(403)
    const done = await anonymous.post('/portal/unsubscribe', { token })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect((await buyer.get('/portal/email-settings')).body.nonEssentialOff).toBe(true)
    expect((await anonymous.post('/portal/unsubscribe/preview', { token: token.replace(/.$/, (char) => (char === 'A' ? 'B' : 'A')) })).status).toBe(404)
    expect((await outbox('partner_email.settings_changed')).at(-1)?.payload).toMatchObject({ userId: ids.buyer, byLink: true })
  })

  it('the unsubscribe link names the mails that stay: an order’s for a supplier, none for an accountant', async () => {
    const staysFor = async (role: 'SUPPLIER' | 'CONSULTANT', kind: 'SUPPLIER' | 'GUEST', email: string, roleKey: string) => {
      const partyId = newId()
      await inWorld(h, world, (client) => client.party.create({ data: { id: partyId, code: `P${partyId.slice(-6)}`, kind: 'ORGANISATION', legalName: `Made-up ${role}`, roles: [role] }, select: { id: true } }))
      const token = unsubscribeToken(unsubscribeKeyOf(h.auth.secrets), tenant.id, await partnerPerson(email, partyId, [roleKey], kind))
      const anonymous = await portalBrowser(h)
      const preview = await anonymous.post('/portal/unsubscribe/preview', { token })
      expect(preview.status, JSON.stringify(preview.body)).toBe(200)
      const done = await anonymous.post('/portal/unsubscribe', { token })
      expect(done.status, JSON.stringify(done.body)).toBe(200)
      return [preview.body.stays, done.body.stays]
    }
    expect(await staysFor('SUPPLIER', 'SUPPLIER', 'sue.stays@tannery.example', 'supplier-orders')).toEqual([['ORDERS'], ['ORDERS']])
    expect(await staysFor('CONSULTANT', 'GUEST', 'gus.stays@advisers.example', 'guest-accountant')).toEqual([[], []])
  })

  it('reminds of a request due within 2 days once, and the daily summary carries what was not mailed, once a day', async () => {
    expect(await remindPartnerTasks({ database: h.database, log, clock: h.clock })).toBe(0)
    h.clock.advance(2 * 86_400_000)
    expect(await remindPartnerTasks({ database: h.database, log, clock: h.clock })).toBe(1)
    expect(await remindPartnerTasks({ database: h.database, log, clock: h.clock })).toBe(0)
    expect((await outbox('partner_task.reminded')).map((row) => row.payload.taskId)).toEqual([taskId])
    await fanOutAll()
    const reminders = (await notificationsOf(ids.admin)).filter((row: { messageKey: string }) => row.messageKey === 'portal.task.reminded')
    expect(reminders).toHaveLength(1)
    // The admin's settings are the defaults: daily. The next working day at 08:30 Rome: one summary.
    const now = h.clock.now()
    const next = new Date(now.getTime() + 86_400_000)
    while (![1, 2, 3, 4, 5].includes(new Date(next.toLocaleString('en-US', { timeZone: 'Europe/Rome' })).getDay())) next.setTime(next.getTime() + 86_400_000)
    const day = next.toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })
    h.clock.set(new Date(`${day}T07:30:00Z`))
    const first = await runPartnerDigests({ database: h.database, log, clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    expect(first.sent).toBeGreaterThanOrEqual(1)
    const summary = mailsTo(people.admin, 'portal.digest')
    expect(summary).toHaveLength(1)
    expect(textOf(summary[0]!.raw)).toContain('Reminder: Upload the document we asked for on')
    expect(await deliveriesOf(reminders[0]!.id)).toEqual([expect.objectContaining({ channel: 'EMAIL_DIGEST', outcome: 'SENT' })])
    await runPartnerDigests({ database: h.database, log, clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    expect(mailsTo(people.admin, 'portal.digest')).toHaveLength(1)
    // The buyer unsubscribed: no summary for them.
    expect(mailsTo(people.buyer, 'portal.digest')).toEqual([])
  })

  it("Home: what waits, the rail's badges and the counts; the hand-over says which requests stay with others", async () => {
    const admin = await signedIn(people.admin)
    const home = await admin.get('/portal/home')
    expect(home.status, JSON.stringify(home.body)).toBe(200)
    expect(home.body).toMatchObject({ kind: 'CUSTOMER', waiting: [expect.objectContaining({ id: taskId })], badges: [expect.objectContaining({ area: 'documents', count: 1 })] })
    expect(home.body.counts.find((count: { key: string }) => count.key === 'tasks.open')).toMatchObject({ value: 1 })
    expect(home.body.counts.find((count: { key: string }) => count.key === 'notifications.unread').value).toBeGreaterThanOrEqual(1)
    const handover = await admin.get(`/portal/tasks/handover/${ids.buyer}`)
    expect(handover.status, JSON.stringify(handover.body)).toBe(200)
    expect(handover.body).toMatchObject({ open: 1, kept: 1, alone: [], colleagues: [expect.objectContaining({ id: ids.admin, count: 1 })] })
    const viewer = await signedIn(people.viewer)
    expect((await viewer.get(`/portal/tasks/handover/${ids.buyer}`)).status).toBe(403)
    expect((await admin.get(`/portal/tasks/handover/${ids.otherBuyer}`)).status).toBe(404)
  })
})

// B-W2b-F17: an approval's badge sits where the person's partner kind can see it — a customer's on Quotes & samples, a
// supplier's or a workshop's on Home (the one page of theirs that lists it), never on an area their rail has not.
describe('approval badges per partner kind (B-W2b-F17)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A partner's party of a kind, with its portal on. */
  async function partyOf(role: 'SUPPLIER' | 'SUBCONTRACTOR', name: string): Promise<string> {
    const partyId = newId()
    await inWorld(h, world, async (client) => {
      await client.party.create({ data: { id: partyId, code: `P${partyId.slice(-6)}`, kind: 'ORGANISATION', legalName: name, roles: [role] }, select: { id: true } })
      await client.portalSettings.create({ data: { id: partyId, partyId, portalOn: true }, select: { id: true } })
    })
    return partyId
  }
  /** An approval asked of the party (as B-W2b-184's ask opens it), made up. */
  async function approvalAsked(partyId: string, label: string): Promise<void> {
    const requestId = newId()
    await command(system(), { name: 'partnerTasks.open', input: { requestId } }, async (tools) => {
      await openTaskInCommand(tools, { companyId: world.companyId, partyId, kind: 'APPROVE', record: { type: 'ApprovalRequest', id: requestId, label }, sourceKey: `ApprovalRequest:${requestId}`, dueAt: null, askedBy: null })
      return { requestId }
    })
  }
  const approveBadge = (body: { badges: { area: string; kinds: Record<string, number> }[] }) => body.badges.filter((badge) => badge.kinds.APPROVE).map((badge) => badge.area)

  it('a supplier and a workshop count theirs on Home; a customer on Quotes & samples', async () => {
    const tannery = await partyOf('SUPPLIER', 'Made-up Tannery S.r.l.')
    const workshop = await partyOf('SUBCONTRACTOR', 'Made-up Workshop S.n.c.')
    await partnerPerson('olga.orders@tannery.example', tannery, ['supplier-orders', 'partner-approve'], 'SUPPLIER')
    await partnerPerson('jon.jobs@workshop.example', workshop, ['subcontractor-jobs', 'partner-approve'], 'SUBCONTRACTOR')
    await approvalAsked(tannery, 'Made-up leather lot · sample 1')
    await approvalAsked(workshop, 'Made-up job · proof 1')
    await approvalAsked(world.partyId, 'Made-up artwork · proof 1')

    const supplier = await (await signedIn('olga.orders@tannery.example')).get('/portal/tasks')
    expect(supplier.status, JSON.stringify(supplier.body)).toBe(200)
    expect(approveBadge(supplier.body)).toEqual(['home'])
    expect(supplier.body.items.filter((item: { kind: string }) => item.kind === 'APPROVE').map((item: { area: string }) => item.area)).toEqual(['home'])
    const job = await (await signedIn('jon.jobs@workshop.example')).get('/portal/home')
    expect(approveBadge(job.body)).toEqual(['home'])
    const customer = await (await signedIn(people.buyer)).get('/portal/tasks')
    expect(approveBadge(customer.body)).toEqual(['quotes'])
  })
})

// owr-s3-22 (F1 § S3): the portal's task read says the kind of the approval a task answers (its code; the web words it), so the web
// no longer reads the kind out of the label's words. WALL: the kind comes from the party's OWN approval rows only — a portal person of
// party B never gets the kind of party A's task (nor the task), and a task that answers no approval has no kind at all. Its tasks are
// opened and closed as the system (the office's session of this file has ended by now); it leaves no open task behind.
describe('owr-s3-22: the portal task read says an approval’s kind — only on the party’s own approvals', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A task opened as the system (approvals-out's way; an office ask's `Ask:` source for a document). */
  const opened = async (task: { partyId: string; kind: 'APPROVE' | 'UPLOAD_DOCUMENT'; record: { type: string; id: string; label: string }; sourceKey: string }): Promise<string> =>
    (await command(system(), { name: 'partnerTasks.open', input: { sourceKey: task.sourceKey } }, async (tools) => ({
      taskId: (await openTaskInCommand(tools, { companyId: world.companyId, ...task, dueAt: null, askedBy: null })).task.id,
    }))).result.taskId
  /** An approval asked of a party (a style's colour or leather), and its task. */
  async function approvalAsked(partyId: string, kind: 'COLOUR' | 'LEATHER', label: string): Promise<{ requestId: string; taskId: string }> {
    const requestId = newId()
    await h.db.admin.query(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt")
      VALUES ('${requestId}', '${tenant.id}', '${world.companyId}', 'Style', '${newId()}', '${partyId}', '${kind}', 'Made-up: is it right?', now() + interval '5 days', now(), now());
    END $$`)
    return { requestId, taskId: await opened({ partyId, kind: 'APPROVE', record: { type: 'ApprovalRequest', id: requestId, label }, sourceKey: `ApprovalRequest:${requestId}` }) }
  }

  it('A reads its approval’s kind, a document request has none; B gets its own kind and never A’s (list and Home)', async () => {
    const ofA = await approvalAsked(world.partyId, 'COLOUR', 'Colour · JKT-RACE Made-up jacket')
    const ofB = await approvalAsked(other, 'LEATHER', 'Leather · JKT-TOUR Made-up jacket')
    const uploadKey = `Ask:${newId()}`
    const uploadId = await opened({ partyId: world.partyId, kind: 'UPLOAD_DOCUMENT', record: { type: 'Party', id: world.partyId, label: 'Made-up registration' }, sourceKey: uploadKey })
    try {
      const buyer = await signedIn(people.buyer)
      const stranger = await signedIn(people.otherBuyer)
      const itemsOf = async (browser: Browser, url: '/portal/tasks' | '/portal/home') => {
        const answer = await browser.get(url)
        expect(answer.status, JSON.stringify(answer.body)).toBe(200)
        return { body: JSON.stringify(answer.body), items: (url === '/portal/tasks' ? answer.body.items : answer.body.waiting) as { id: string; approval?: string }[] }
      }

      for (const url of ['/portal/tasks', '/portal/home'] as const) {
        // A: its approval says its kind; its document request says none (no key at all); nothing of B's.
        const forA = await itemsOf(buyer, url)
        expect(forA.items.find((item) => item.id === ofA.taskId), url).toMatchObject({ kind: 'APPROVE', approval: 'COLOUR' })
        expect(forA.items.find((item) => item.id === uploadId), url).toMatchObject({ kind: 'UPLOAD_DOCUMENT' })
        expect(forA.items.find((item) => item.id === uploadId), url).not.toHaveProperty('approval')
        for (const marker of [ofB.taskId, ofB.requestId, '"LEATHER"', 'JKT-TOUR']) expect(forA.body, `${url} ${marker}`).not.toContain(marker)

        // WALL: B reads its own approval's kind, and nothing of A's — neither the task, nor its request, nor its kind.
        const forB = await itemsOf(stranger, url)
        expect(forB.items.find((item) => item.id === ofB.taskId), url).toMatchObject({ kind: 'APPROVE', approval: 'LEATHER' })
        for (const marker of [ofA.taskId, ofA.requestId, uploadId, '"COLOUR"', 'JKT-RACE']) expect(forB.body, `${url} ${marker}`).not.toContain(marker)
      }
    } finally {
      // Nothing of this case stays open (its own three tasks only, by their sources).
      await command(system(), { name: 'partnerTasks.cancel', input: {} }, async (tools) => {
        for (const [recordType, recordId, sourceKey] of [['ApprovalRequest', ofA.requestId, `ApprovalRequest:${ofA.requestId}`], ['ApprovalRequest', ofB.requestId, `ApprovalRequest:${ofB.requestId}`], ['Party', world.partyId, uploadKey]] as const) {
          expect(await closeTasksInCommand(tools, { recordType, recordId, sourceKey, status: 'CANCELLED', doneById: null }), sourceKey).toBe(1)
        }
        return {}
      })
    }
  })
})
