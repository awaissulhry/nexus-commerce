import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, businessDayRange } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor, command } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut, partnerFanOutEvents } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { remindPartnerTasks } from '../../../platform/portal/tasks/reminders'
import { openTaskInCommand } from '../../../platform/portal/tasks/store'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { SOURCES } from '../../insights/sources'
import { decideReturn } from '../returns/decide'
import { gradeReturn, receiveReturn } from '../returns/dock'
import { cancelReturn, changeHeader, changeLine, createReturn } from '../returns/rma'
import { authoriseReturn, rejectReturn } from './office'
import { followReturnGoods, returnGoodsHandlers } from './send-task'

/**
 * Somebody is told of a return, on the local stack through the real portal and the real acts of the office and the dock: the customer's ask
 * stands on the office's Today until our yes or no; our yes, our no, a new day and the answer after the check reach the customer at once (bell
 * and mail, in their language, by their own number); their Home says "send it back" until the goods are sent, with one reminder before the day.
 * Every name, number and address is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-returns`.
 */

let h: Harness
const NS = 'return-news-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

const people = { buyer: 'bianca.buyer@seed-racing.example', viewer: 'vito.viewer@seed-racing.example', other: 'otto.buyer@brand-alpha.example' }
const browsers = {} as Record<keyof typeof people, Browser>
const userIds = {} as Record<keyof typeof people, string>
let officeId = ''

let keyCount = 0
const post = (browser: Browser, url: string, body: unknown = {}) => browser.post(url, body, { headers: { 'idempotency-key': `told-${process.pid}-${++keyCount}` } })
const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.receive', 'sales.returns.inspect', 'orders.view', 'orders.manage', 'money.price' as Permission]
const grantsAt = (parties: 'all' | string[]) => [{ permissions: OFFICE, companies: 'all' as const, sites: 'all' as const, parties }]
const officeCaller = (parties: 'all' | string[] = 'all') => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: grantsAt(parties) })
const system = () => callerFor(h.database, systemContext(T, `told-${newId()}`))

async function partnerPerson(email: string, partyId: string, roleKeys: string[], locale: 'it' | 'en'): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale, status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(Math.min(h.clock.now().getTime(), Date.now()) - 60_000) }, select: { id: true } })
    }
  })
  return id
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
async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

/** What the worker does with every event so far, in its order: the task follows the return, then the office's and the partner's bells and mails. */
const done = new Set<string>()
async function work(): Promise<void> {
  const follow = returnGoodsHandlers()
  for (;;) {
    const rows = (await admin<{ id: string; type: string; payload: Json; companyId: string | null }>('SELECT id, type, payload, "companyId" FROM "OutboxEvent" WHERE "tenantId" = $1 ORDER BY "occurredAt", id', [T])).filter((row) => !done.has(row.id))
    if (rows.length === 0) return
    for (const row of rows) {
      done.add(row.id)
      const event = { eventId: row.id, type: row.type, tenantId: T, companyId: row.companyId, siteId: null, payload: row.payload } as never
      for (const handler of follow.filter((entry) => entry.events.includes(row.type))) await handler.handle(event, { caller: system() } as never)
      if (['return_request.sent', 'partner_task.closed', 'return.authorised', 'return.status_changed'].includes(row.type)) await fanOut(system(), event, [])
      if (partnerFanOutEvents().includes(row.type)) await partnerFanOut(system(), event, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    }
  }
}

const newsOf = (userId: string, returnId: string) => admin<{ messageKey: string; recordLabel: string; params: Json }>('SELECT "messageKey", "recordLabel", params FROM "Notification" WHERE "userId" = $1 AND "recordId" = $2 ORDER BY "createdAt", id', [userId, returnId])
const keysOf = async (userId: string, returnId: string) => (await newsOf(userId, returnId)).map((row) => row.messageKey)
/** The office's bells about it that still wait. */
const bellsOf = async (returnId: string) => (await admin<{ messageKey: string }>('SELECT "messageKey" FROM "Notification" WHERE "userId" = $1 AND "recordId" = $2 AND "doneAt" IS NULL ORDER BY "createdAt"', [officeId, returnId])).map((row) => row.messageKey)
const taskOf = (returnId: string) => one<{ id: string; status: string; dueAt: Date | null; version: number; remindedAt: Date | null } | undefined>(`SELECT id, status::text, "dueAt", version, "remindedAt" FROM "PartnerTask" WHERE "recordId" = $1 AND kind = 'SEND_GOODS_BACK'`, [returnId])
const mailsTo = (email: string) => h.ses.mails.filter((mail) => mail.to[0] === email && mail.templateKey === 'portal.notification').map((mail) => textOf(mail.raw))
const today = () => businessDate(h.clock.now())
const versionOf = async (returnId: string) => (await one<{ version: number }>('SELECT version FROM "ReturnAuthorisation" WHERE id = $1', [returnId])).version
const waiting = async (parties: 'all' | string[] = 'all', now = h.clock.now()) => (await SOURCES.RETURN_REQUEST!({ caller: officeCaller(parties), viewer: { actor: { audience: 'office', tenantId: T, grants: grantsAt(parties) }, now, userId: officeId } } as never)).candidates

/** Holds the return's row until `work` waits at it twice, so both run in the same moment; then what they answered. */
async function atOnce<T>(returnId: string, run: () => Promise<T>): Promise<T[]> {
  let both: Promise<T[]> | null = null
  await admin('BEGIN')
  try {
    await admin('SELECT id FROM "ReturnAuthorisation" WHERE id = $1 FOR UPDATE', [returnId])
    both = Promise.all([run(), run()])
    both.catch(() => undefined)
    let waitingNow = 0
    for (let turn = 0; turn < 100 && waitingNow < 2; turn += 1) {
      await admin('SELECT pg_stat_clear_snapshot()') // one transaction keeps its first look otherwise
      waitingNow = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).n
      if (waitingNow < 2) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(waitingNow).toBe(2)
  } finally {
    await admin('COMMIT')
  }
  return both!
}
/** Another mail of ours about this record that went to this address a moment ago (a copy of one we sent). */
async function mailedAbout(record: { type: string; id: string }, email: string, status: 'SENT' | 'FAILED' | 'WITHDRAWN'): Promise<void> {
  await admin('SET session_replication_role = replica')
  await admin(
    `INSERT INTO "EmailOutbound" SELECT (jsonb_populate_record(NULL::"EmailOutbound", to_jsonb(mail) || jsonb_build_object('id', $1::text, 'recordType', $2::text, 'recordId', $3::text, 'to', jsonb_build_array($4::text), 'status', $5::text, 'emailMessageId', $1::text, 'sesMessageId', NULL, 'templateKey', 'thread.message_posted', 'createdAt', now()))).* FROM (SELECT * FROM "EmailOutbound" WHERE "tenantId" = $6 ORDER BY "createdAt" LIMIT 1) mail`,
    [newId(), record.type, record.id, email, status, T],
  )
  await admin('SET session_replication_role = DEFAULT')
}

/** The buyer asks to send one piece back. */
async function ask(outcomeWanted: string): Promise<Json> {
  const offer = await ok(browsers.buyer, '/portal/returns/returnable')
  const item = offer.items.find((entry: Json) => entry.canReturn >= 1)
  const reason = offer.reasons.find((entry: Json) => !entry.needsNote) ?? offer.reasons[0]
  const sent = await post(browsers.buyer, '/portal/returns', { lines: [{ invoiceLineId: item.invoiceLineId, salesOrderLineId: item.salesOrderLineId, size: item.size, quantity: 1, reasonCode: reason.code, reasonNote: 'The seam opened.' }], outcomeWanted })
  expect(sent.status, JSON.stringify(sent.body)).toBe(201)
  return sent.body.return as Json
}
const backTasks = async (browser: Browser) => ((await ok(browser, '/portal/tasks')).items as Json[]).filter((task) => task.kind === 'SEND_GOODS_BACK')

beforeAll(async () => {
  h = await startHarness('return_news')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  userIds.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'], 'en')
  userIds.viewer = await partnerPerson(people.viewer, P1, ['customer-viewer'], 'it')
  userIds.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'], 'en')
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  // The first visit's page sends the summary that stands chosen on it: once a day.
  for (const name of ['buyer', 'viewer'] as const) expect((await browsers[name].put('/portal/email-settings', { nonEssential: 'DAILY' })).status).toBe(200)
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'claims-desk-told', 'Claims desk (test)', $3, false)`, [newId(), T, ['home.view', ...OFFICE.filter((entry) => !entry.startsWith('money.'))]])
  officeId = (await addUser(h, tenant, { email: 'sara.sales.told@example.com', role: 'claims-desk-told' })).id
  await work()
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('a return: somebody is told', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let asked: Json
  let number = ''

  it('the customer asks: the request stands on the office’s Today until somebody answered, urgent from the next day', async () => {
    asked = await ask('REPAIR')
    number = asked.number
    await work()
    const [row, ...more] = await waiting()
    expect(more).toEqual([])
    expect(row).toMatchObject({ kind: 'RETURN_REQUEST', severity: 'MEDIUM', record: { type: 'ReturnAuthorisation', id: asked.id }, scope: { partyId: P1 } })
    expect(row!.sentence).toMatchObject({ key: 'RETURN_REQUEST.ASKED', params: { count: 1 } })
    expect((await waiting('all', new Date(h.clock.now().getTime() + 24 * 3_600_000)))[0]).toMatchObject({ severity: 'HIGH' })
    // Somebody limited to another customer reads nothing of it.
    expect(await waiting([newId()])).toEqual([])
    expect(await bellsOf(asked.id)).toEqual(['notifications.returns.customerAsks'])
    // No news to the customer yet: they asked, nobody answered.
    expect(await keysOf(userIds.buyer, asked.id)).toEqual([])
  })

  it('our yes: gone from Today; the customer hears it at once, with what goes back, where to and until which day', async () => {
    const before = mailsTo(people.buyer).length
    const answer = await authoriseReturn(officeCaller(), asked.id, { version: await versionOf(asked.id), goodsDueBy: addDays(today(), 20) })
    await work()
    expect(await waiting()).toEqual([])
    expect(await bellsOf(asked.id)).toEqual([])
    expect(await newsOf(userIds.buyer, asked.id)).toEqual([{ messageKey: 'portal.return.authorised', recordLabel: number, params: expect.objectContaining({ yourKind: 'RETURN', yourSeq: Number(number.slice(1)) }) }])
    const mails = mailsTo(people.buyer).slice(before)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toContain(`We approved your return ${number.slice(1)}: please send the goods back (by `)
    expect(mails[0]).toContain('What goes in the parcel:')
    expect(mails[0]).toContain(`1 × ${asked.request.lines[0].description}`)
    expect(mails[0]).toMatch(/Send to: \S/)
    expect(mails[0]).toContain(`Write ${number} clearly on the parcel.`)
    expect(mails[0]).toContain(`/open/ReturnAuthorisation/${asked.id}`)
    // Never our own number, and nobody of another customer, and not who only looks (they cannot send it).
    expect(mails[0]).not.toContain(answer.return.number)
    expect(await keysOf(userIds.other, asked.id)).toEqual([])
    expect(await keysOf(userIds.viewer, asked.id)).toEqual([])
    // The same events again tell nobody twice.
    done.clear()
    await work()
    expect(await keysOf(userIds.buyer, asked.id)).toEqual(['portal.return.authorised'])
  })

  it('Home says it until the goods are sent; the return’s page keeps its own words and has the address', async () => {
    expect(await taskOf(asked.id)).toMatchObject({ status: 'OPEN', dueAt: new Date(businessDayRange(addDays(today(), 20)).end.getTime() - 1) })
    const [task] = await backTasks(browsers.buyer)
    expect(task).toMatchObject({ canMarkDone: true, area: 'returns', words: { en: `Send back return ${number}`, it: `Rispedite il reso ${number}` } })
    expect(await backTasks(browsers.other)).toEqual([])
    const page = (await ok(browsers.buyer, `/portal/returns/${asked.id}`)).return
    expect(page.next).toMatchObject({ forYou: true, code: 'SEND_IT_BACK' })
    expect(page.progress.sendTo).toBeTruthy()
    expect(page.progress).toHaveProperty('sendToAddress')
  })

  it('a new day: the task moves and the customer reads it; the same day again says nothing', async () => {
    const day = addDays(today(), 10)
    await changeHeader(officeCaller(), asked.id, { version: await versionOf(asked.id), goodsDueBy: day })
    await work()
    expect((await taskOf(asked.id))!.dueAt).toEqual(new Date(businessDayRange(day).end.getTime() - 1))
    expect(await keysOf(userIds.buyer, asked.id)).toEqual(['portal.return.authorised', 'portal.return.new_day'])
    expect(mailsTo(people.buyer).at(-1)).toContain(`A new day for your return ${number.slice(1)}: please send the goods back (by `)
  })

  it('one reminder within two days before the day, never a second one', async () => {
    const remind = () => remindPartnerTasks({ database: h.database, log: { info: () => undefined, error: () => undefined, warn: () => undefined, debug: () => undefined } as never, clock: h.clock })
    await remind()
    await work()
    expect(await keysOf(userIds.buyer, asked.id)).not.toContain('portal.task.reminded')
    const real = h.clock.now()
    h.clock.set(new Date((await taskOf(asked.id))!.dueAt!.getTime() - 30 * 3_600_000))
    await remind()
    await work()
    expect((await keysOf(userIds.buyer, asked.id)).filter((entry) => entry === 'portal.task.reminded')).toHaveLength(1)
    for (const days of [2, 10, 20]) {
      h.clock.advance(days * 24 * 3_600_000)
      await remind()
    }
    await work()
    expect((await keysOf(userIds.buyer, asked.id)).filter((entry) => entry === 'portal.task.reminded')).toHaveLength(1)
    h.clock.set(real)
  })

  it('"Mark as sent": off their Home, the page says it, the office hears it; the goods at our door change nothing for them', async () => {
    const [task] = await backTasks(browsers.buyer)
    const marked = await post(browsers.buyer, `/portal/tasks/${task!.id}/done`, { version: task!.version })
    expect(marked.status, JSON.stringify(marked.body)).toBe(200)
    await work()
    expect(await backTasks(browsers.buyer)).toEqual([])
    expect((await ok(browsers.buyer, `/portal/returns/${asked.id}`)).return).toMatchObject({ next: { forYou: false, code: 'ON_ITS_WAY' }, progress: { saidSent: true } })
    // We ask them something meanwhile: the next step is their answer, and that the goods left stays said.
    const question = newId()
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    await past(`INSERT INTO "PartnerTask" SELECT (jsonb_populate_record(NULL::"PartnerTask", to_jsonb(t) || jsonb_build_object('id', '${question}', 'kind', 'UPLOAD_DOCUMENT', 'status', 'OPEN', 'doneAt', NULL, 'doneById', NULL, 'sourceKey', 'MadeUp:${question}'))).* FROM "PartnerTask" t WHERE t.id = '${task!.id}'`)
    expect((await ok(browsers.buyer, `/portal/returns/${asked.id}`)).return).toMatchObject({ next: { forYou: true, code: 'ANSWER_US' }, progress: { saidSent: true } })
    await past(`DELETE FROM "PartnerTask" WHERE id = '${question}'`)
    expect(await keysOf(officeId, asked.id)).toEqual(['notifications.returns.customerAsks', 'notifications.returns.customerSent'])
    expect(await bellsOf(asked.id)).toEqual(['notifications.returns.customerSent'])
    // A new day of ours does not ask again for what they sent.
    await changeHeader(officeCaller(), asked.id, { version: await versionOf(asked.id), goodsDueBy: addDays(today(), 12) })
    await work()
    expect(await taskOf(asked.id)).toMatchObject({ status: 'DONE' })
  })

  it('the answer after the check: what the piece gets, in the reader’s words, to who sees returns; never the grade, the cause or our note', async () => {
    const line = (await one<{ id: string }>('SELECT id FROM "ReturnLine" WHERE "returnId" = $1', [asked.id])).id
    // Asked on the portal's test clock, some minutes ahead of the dock's: put it in the past, as it is in life.
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "ReturnAuthorisation" SET "requestedAt" = now() - interval '1 day' WHERE id = $1`, [asked.id])
    await admin('SET session_replication_role = DEFAULT')
    await receiveReturn(officeCaller(), asked.id, { version: await versionOf(asked.id), parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: line, quantity: 1 }] } as never)
    await work()
    // It is here: told once, after the warehouse's own Undo (hereNoticeWaitMs), as a bell; the mail may wait for their summary.
    const mailsBefore = mailsTo(people.buyer).length
    expect((await keysOf(userIds.buyer, asked.id)).at(-1)).toBe('portal.return.here')
    expect(mailsTo(people.buyer)).toHaveLength(mailsBefore)
    await gradeReturn(officeCaller(), asked.id, { version: await versionOf(asked.id), lines: [{ lineId: line, grade: 'DAMAGED', cause: 'WEAR', conditionNote: 'Inner note: zip torn.' }] } as never)
    await decideReturn(officeCaller(), asked.id, { version: await versionOf(asked.id), lines: [{ lineId: line, disposition: 'REPAIR' }] } as never)
    await work()
    expect((await keysOf(userIds.buyer, asked.id)).filter((entry) => entry === 'portal.return.answered')).toHaveLength(1)
    expect(await bellsOf(asked.id)).toEqual([])
    const [mail] = mailsTo(people.buyer).slice(-1)
    expect(mail).toContain(`We checked your return ${number.slice(1)}: we repair it and send it back`)
    expect(mail).not.toMatch(/Inner note|zip torn|DAMAGED|defect/i)
    // "It is here: we look at it now" is over: tomorrow's summary does not say it after today's answer.
    expect(await admin(`SELECT id FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'portal.return.here' AND "doneAt" IS NULL`, [asked.id])).toEqual([])
    // The viewer hears the result, in Italian.
    expect(await keysOf(userIds.viewer, asked.id)).toEqual(['portal.return.here', 'portal.return.answered'])
    expect(mailsTo(people.viewer).at(-1)).toContain(`Abbiamo controllato il vostro reso ${number.slice(1)}: lo ripariamo e ve lo rispediamo`)
    expect(await keysOf(userIds.other, asked.id)).toEqual([])
  })

  it('our no carries our words; one that is only a report needs nothing back; a cancel after our yes says "do not send"', async () => {
    // Switched off is off: the bell says it, no mail goes.
    expect((await browsers.viewer.put('/portal/email-settings', { nonEssential: 'OFF' })).status).toBe(200)
    const no = await ask('CREDIT')
    await rejectReturn(officeCaller(), no.id, { version: await versionOf(no.id), reason: 'Outside the days we agreed.' })
    await work()
    expect(await keysOf(userIds.buyer, no.id)).toEqual(['portal.return.refused'])
    expect(mailsTo(people.buyer).at(-1)).toContain('Outside the days we agreed.')
    expect(await taskOf(no.id)).toBeUndefined()

    const stopped = await ask('REPAIR')
    // Only asked for: the office says no with its words, it does not cancel silently.
    await expect(cancelReturn(officeCaller(), stopped.id, { version: await versionOf(stopped.id), reason: 'x' })).rejects.toThrow(/say no with Reject/)
    await authoriseReturn(officeCaller(), stopped.id, { version: await versionOf(stopped.id) })
    await work()
    await cancelReturn(officeCaller(), stopped.id, { version: await versionOf(stopped.id), reason: 'Agreed on the phone.' })
    await work()
    expect(await keysOf(userIds.buyer, stopped.id)).toEqual(['portal.return.authorised', 'portal.return.cancelled'])
    expect(await taskOf(stopped.id)).toMatchObject({ status: 'CANCELLED' })

    // Their own cancel is no news to them, and it takes the task away.
    const own = await ask('REPAIR')
    await authoriseReturn(officeCaller(), own.id, { version: await versionOf(own.id) })
    await work()
    expect((await post(browsers.buyer, `/portal/returns/${own.id}/cancel`, { version: await versionOf(own.id) })).status).toBe(200)
    await work()
    expect(await keysOf(userIds.buyer, own.id)).toEqual(['portal.return.authorised'])
    expect(await taskOf(own.id)).toMatchObject({ status: 'CANCELLED' })

    const told = await ask('REPAIR')
    await admin(`UPDATE "ReturnLine" SET "outcomeWanted" = 'NOTICE_ONLY' WHERE "returnId" = $1`, [told.id])
    expect((await waiting()).map((row) => row.sentence.key)).toEqual(['RETURN_REQUEST.TOLD'])
    await authoriseReturn(officeCaller(), told.id, { version: await versionOf(told.id) })
    await work()
    expect(await keysOf(userIds.buyer, told.id)).toEqual(['portal.return.nothing_back'])
    expect(await taskOf(told.id)).toBeUndefined()
    // Told that nothing comes back: they wait for our next step, so the cancel is told, without a word about goods.
    await cancelReturn(officeCaller(), told.id, { version: await versionOf(told.id), reason: 'Agreed on the phone.' })
    await work()
    expect(await keysOf(userIds.buyer, told.id)).toEqual(['portal.return.nothing_back', 'portal.return.called_off'])
  })

  it('two events of one return at the same moment: one opens the task, the other finds nothing left to do and writes nothing', async () => {
    const both = await ask('REPAIR')
    await authoriseReturn(officeCaller(), both.id, { version: await versionOf(both.id) })
    // Both plan to open the task, and both wait at the return's lock.
    const did = await atOnce(both.id, () => followReturnGoods(system(), both.id))
    expect(did.map(String).sort()).toEqual(['null', 'open'])
    expect(await admin(`SELECT id FROM "PartnerTask" WHERE "recordId" = $1 AND kind = 'SEND_GOODS_BACK'`, [both.id])).toHaveLength(1)
    expect(await admin(`SELECT id FROM "AuditLog" WHERE "recordId" = $1 AND action = 'portalReturns.goodsTask'`, [both.id])).toHaveLength(1)
    // The piece may come back again for the next one.
    await cancelReturn(officeCaller(), both.id, { version: await versionOf(both.id), reason: 'Agreed on the phone.' })
    await work()
    expect(await taskOf(both.id)).toMatchObject({ status: 'CANCELLED' })
  })

  it('our yes is mailed also when another mail about the return just went; an order’s own mail still counts, one that failed does not', async () => {
    const spoken = await ask('REPAIR')
    await mailedAbout({ type: 'ReturnAuthorisation', id: spoken.id }, people.buyer, 'SENT')
    await authoriseReturn(officeCaller(), spoken.id, { version: await versionOf(spoken.id) })
    const before = mailsTo(people.buyer).length
    await work()
    expect(mailsTo(people.buyer)).toHaveLength(before + 1)
    expect(mailsTo(people.buyer).at(-1)).toContain('please send the goods back')
    await cancelReturn(officeCaller(), spoken.id, { version: await versionOf(spoken.id), reason: 'Agreed on the phone.' })
    await work()

    // An ask on an order is said by the order's own mail too: that one counts when it went, and not when it failed or was taken back.
    const order = await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T])
    for (const [status, mails] of [['FAILED', 1], ['WITHDRAWN', 1], ['SENT', 0]] as const) {
      await mailedAbout({ type: 'SalesOrder', id: order.id }, people.buyer, status)
      const count = mailsTo(people.buyer).length
      await command(system(), { name: 'test.ask', input: { status } }, async (tools) => {
        await openTaskInCommand(tools, { companyId: companyA, partyId: P1, kind: 'SEND_MEASUREMENTS', record: { type: 'SalesOrder', id: order.id, label: 'SEED-SO-0002' }, sourceKey: `Ask:${newId()}`, dueAt: null, askedBy: null })
        return null
      })
      await work()
      expect(mailsTo(people.buyer).length - count, status).toBe(mails)
    }
  })

  it('a row changed after our yes: the customer hears when our last word about sending is no longer true, and the task follows', async () => {
    const row = await ask('REPAIR')
    const lineId = (await one<{ id: string }>('SELECT id FROM "ReturnLine" WHERE "returnId" = $1', [row.id])).id
    const wish = async (value: 'REPAIR' | 'REPLACE' | 'NOTICE_ONLY') => {
      await changeLine(officeCaller(), row.id, lineId, { version: await versionOf(row.id), wish: value })
      await work()
      return keysOf(userIds.buyer, row.id)
    }
    // Before our yes nothing was said: nothing to put right.
    expect(await wish('NOTICE_ONLY')).toEqual([])
    await authoriseReturn(officeCaller(), row.id, { version: await versionOf(row.id) })
    await work()
    expect(await keysOf(userIds.buyer, row.id)).toEqual(['portal.return.nothing_back'])
    expect(await wish('REPAIR')).toEqual(['portal.return.nothing_back', 'portal.return.now_send'])
    expect(mailsTo(people.buyer).at(-1)).toContain('What goes in the parcel:')
    expect(await taskOf(row.id)).toMatchObject({ status: 'OPEN' })
    // Still something to send: our last word stands.
    expect(await wish('REPLACE')).toHaveLength(2)
    expect(await wish('NOTICE_ONLY')).toEqual(['portal.return.nothing_back', 'portal.return.now_send', 'portal.return.now_nothing'])
    expect(await taskOf(row.id)).toMatchObject({ status: 'CANCELLED' })
    // Our last word was "send nothing": they wait for our next step, so a cancel is told, without a word about goods.
    await cancelReturn(officeCaller(), row.id, { version: await versionOf(row.id), reason: 'Agreed on the phone.' })
    await work()
    expect((await keysOf(userIds.buyer, row.id)).slice(3)).toEqual(['portal.return.called_off'])
    expect(mailsTo(people.buyer).at(-1)).toMatch(/We cancelled your return \d+\n/)
  })

  it('the office makes one: the customer hears it at once; with the parcel at our door already, nobody asks them to send it', async () => {
    const offer = await ok(browsers.buyer, '/portal/returns/returnable')
    const item = offer.items.find((entry: Json) => entry.canReturn >= 2) ?? offer.items.find((entry: Json) => entry.canReturn >= 1)
    const reason = offer.reasons.find((entry: Json) => !entry.needsNote) ?? offer.reasons[0]
    const body = { companyId: companyA, partyId: P1, lines: [{ ...(item.invoiceLineId ? { invoiceLineId: item.invoiceLineId } : { salesOrderLineId: item.salesOrderLineId, size: item.size }), quantity: 1, reasonCode: reason.code, reasonNote: 'By phone.' }] }
    const here = (await createReturn(officeCaller(), { ...body, goodsHere: true } as never)).return
    expect(here).toMatchObject({ status: 'AUTHORISED', goodsDueBy: null })
    await work()
    expect(await keysOf(userIds.buyer, here.id)).toEqual([])
    expect(await taskOf(here.id)).toBeUndefined()
    expect((await ok(browsers.buyer, `/portal/returns/${here.id}`)).return).toMatchObject({ status: 'RECEIVED', next: { forYou: false, code: 'WE_INSPECT' }, progress: { instructions: false } })
    expect((await ok(browsers.buyer, '/portal/returns/grid?tab=ALL')).cases.find((entry: Json) => entry.id === here.id)).toMatchObject({ next: { code: 'WE_INSPECT' } })
    await receiveReturn(officeCaller(), here.id, { version: await versionOf(here.id), parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: here.lines[0]!.id, quantity: 1 }] } as never)
    // Two boxes received in the same moment are told once.
    const receipt = await one<{ id: string; payload: Json; companyId: string }>(`SELECT id, payload, "companyId" FROM "OutboxEvent" WHERE type = 'return.received' AND subject = $1`, [here.id])
    const said = await atOnce(here.id, () => partnerFanOut(system(), { eventId: newId(), type: 'return.received', tenantId: T, companyId: receipt.companyId, siteId: null, payload: receipt.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) }))
    expect(said.filter((made) => made > 0)).toHaveLength(1)
    await work()
    expect(await keysOf(userIds.buyer, here.id)).toEqual(['portal.return.here'])
  })
})
