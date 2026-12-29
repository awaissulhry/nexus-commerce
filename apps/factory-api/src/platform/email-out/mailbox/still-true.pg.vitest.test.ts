import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedEmail } from '../../../../../../packages/factory-db/seed/email'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReceivables, type ReceivablesSeed } from '../../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { mailboxAdapter } from '../../../adapters/mailbox/mailbox'
import { MadeUpMailServer } from '../../../adapters/mailbox/testing'
import { callerFor, command } from '../../../core/command'
import { applySystemRoleChanges, systemRoleChanges } from '../../auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { useSecrets } from '../../secrets/service'
import { notSentTask, notSentTaskIdOf } from '../delivery-status/tasks'
import { deliverOutbound, emailSendHandler, sendEmail } from '../outbound'
import { runMailboxQueue } from './queue'
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * A mail that waited for the mailbox, or that is sent again, is asked whether it is still true: with the seeds' customer, contact,
 * invoice and payment reminder (made-up data), a real database, the app's routes and a made-up mail server. Nothing leaves this machine.
 */

type Json = Record<string, any>
const NS = 'still-true'
const key = (name: string) => seedUuid(NS, name)
const ADDRESS = 'orders@seed-a.example'
const CONTACT = 'accounts.p1@example.com'
const log = { info: () => undefined, warn: () => undefined, error: () => undefined }
const TOMORROW = { now: () => new Date(Date.now() + 25 * 3_600_000) }

let h: Harness
let server: MadeUpMailServer
let seeded: ReceivablesSeed
let owner: Browser
const rows = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const mailOf = async (id: string) => (await rows(`SELECT * FROM "EmailOutbound" WHERE id = $1`, [id]))[0]!
const shown = async (id: string) => (await owner.get('/email/delivery?notGone=true')).body.mails.find((mail: Json) => mail.id === id)

async function work(id: string, clock: { now(): Date }): Promise<void> {
  const [row] = await rows(`SELECT * FROM "OutboxEvent" WHERE type = 'email.queued' AND subject = $1 ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [id])
  await emailSendHandler(() => h.email, { clock }).handle({ eventId: row!.id, type: row!.type, version: row!.version, context: row!.context, tenantId: row!.tenantId, companyId: row!.companyId, siteId: row!.siteId, subject: row!.subject, correlationId: row!.correlationId, causationId: row!.causationId, source: row!.source, occurredAt: toUtcIso(row!.occurredAt), payload: row!.payload }, { caller: callerFor(h.database, systemContext(row!.tenantId, newId())), attempt: 1 })
}

/** Written on the record while the day is full: it waits. */
async function waits(record: { type: string; id: string }, to: string, more: Json = {}): Promise<string> {
  await rows(`UPDATE "IntegrationAccount" SET settings = settings || jsonb_build_object('limitHitAt', $2::text) WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [key('tenant'), new Date().toISOString()])
  const answer = await owner.post(`/threads/${record.type}/${record.id}/emails`, { to: [to], subject: 'About your account', body: 'Please look at this.', ...more })
  expect(answer.status, JSON.stringify(answer.body)).toBe(201)
  await work(answer.body.email.id, { now: () => new Date(Date.now() + 11_000) })
  expect(await mailOf(answer.body.email.id)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT' })
  return answer.body.email.id as string
}

/** The day opens: what waited leaves, if it is still true. */
async function dayOpens(id: string): Promise<Json> {
  server.reset()
  expect(await runMailboxQueue({ database: h.database, log, clock: TOMORROW })).toMatchObject({ gone: 1, failed: 0 })
  await work(id, TOMORROW)
  return mailOf(id)
}
/** An order of the customer P1. */
const order = async () => ({ type: 'SalesOrder', id: (await rows(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND status <> 'CANCELLED' ORDER BY id LIMIT 1`, [key('tenant'), key('party:P1')]))[0]!.id as string })
const again = async (id: string) => {
  const answer = await owner.post(`/email/delivery/${id}/again`, {})
  return [answer.status, answer.body.error?.issues[0].path ?? null]
}

beforeAll(async () => {
  server = await MadeUpMailServer.start()
  h = await startHarness('email_still_true', { mailbox: mailboxAdapter({ road: server.road(), visitMs: 3_000 }), mailboxMode: 'LIVE' })
  useSecrets(h.secrets)
  for (const seed of [seedCore, seedNumbering, seedReasons, seedFiles, seedEmail]) await seed({ db: h.database, namespace: NS })
  seeded = await seedReceivables({ db: h.database, namespace: NS })
  const tenant = { id: key('tenant'), slug: NS, companies: [{ id: key('company:A'), code: 'A' }, { id: key('company:B'), code: 'B' }] }
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  const user = await addUser(h, tenant, { email: 'olga.owner@still-true.example.com', role: 'owner' })
  owner = new Browser(h.app)
  await owner.signIn(tenant.slug, user.email, user.password)
  await stepUp(h, owner, await enrolTotp(h, owner))
  const connected = await owner.post('/integrations/mailbox/connect', { service: 'GMAIL', address: ADDRESS, password: 'abcdefghijklmnop' })
  expect(connected.body, JSON.stringify(connected.body)).toMatchObject({ problem: null })
}, 300_000)

afterAll(async () => {
  useSecrets(undefined)
  await h?.close()
  await server?.stop()
}, 60_000)

describe('a mail that waited', () => {
  it('leaves the next day when nothing changed', async () => {
    const [reminder] = await rows(`SELECT id FROM "PaymentReminder" WHERE "tenantId" = $1`, [key('tenant')])
    const id = await waits({ type: 'PaymentReminder', id: reminder!.id }, CONTACT)
    expect(await dayOpens(id)).toMatchObject({ status: 'SENT' })
    expect(server.taken.map((mail) => mail.to)).toEqual([[CONTACT]])
  })

  it('stays as it was through a new password for the same mailbox, and so does the limit; then it goes', async () => {
    const id = await waits(await order(), CONTACT)
    const before = await mailOf(id)
    const mailbox = async () => (await rows(`SELECT "credentialsSecretId", settings FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [key('tenant')]))[0]!
    const old = await mailbox()
    server.reset({ password: 'ponmlkjihgfedcba' })
    const changed = await owner.post('/integrations/mailbox/connect', { service: 'GMAIL', address: ADDRESS, password: 'ponm lkji hgfe dcba' })
    expect(changed.body, JSON.stringify(changed.body)).toMatchObject({ problem: null, gone: 0, state: { status: 'RESTS', queue: { waiting: { count: 1, for: 'DAILY_LIMIT' } } } })
    // Somebody whose window was opened for another mailbox (a colleague connected this one meanwhile) replaces nothing.
    for (const was of ['other@seed-a.example', null]) {
      const late = await owner.post('/integrations/mailbox/connect', { service: 'GMAIL', address: 'other@seed-a.example', password: 'ponmlkjihgfedcba', was })
      expect([late.status, late.body.error.issues[0].path], String(was)).toEqual([409, 'refusal/CHANGED'])
    }
    expect((await owner.get('/integrations/mailbox')).body.mailbox.address).toBe(ADDRESS)
    const now = await mailbox()
    expect(now.credentialsSecretId).not.toBe(old.credentialsSecretId)
    expect(await rows(`SELECT id FROM "SecretValue" WHERE id = $1`, [old.credentialsSecretId])).toEqual([])
    expect(now.settings.dailyLimit).toBe(old.settings.dailyLimit)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT', waitingSince: before.waitingSince })
    server.reset()
    expect((await owner.post('/integrations/mailbox/connect', { service: 'GMAIL', address: ADDRESS, password: 'abcdefghijklmnop' })).body.problem).toBeNull() // the password of the other tests
    expect(await dayOpens(id)).toMatchObject({ status: 'SENT' })
  })

  it('asks for no money that was paid meanwhile, and not on "Send again" either', async () => {
    const [reminder] = await rows(`SELECT id, "partyId", "companyId" FROM "PaymentReminder" WHERE "tenantId" = $1`, [key('tenant')])
    const id = await waits({ type: 'PaymentReminder', id: reminder!.id }, CONTACT)
    const paymentId = newId()
    await rows(`INSERT INTO "Payment" (id, "tenantId", "companyId", "partyId", amount, currency, "receivedOn", "externalRef") VALUES ($1, $2, $3, $4, 41000, 'EUR', '2026-12-09', 'MADE-UP-PAID')`, [paymentId, key('tenant'), reminder!.companyId, reminder!.partyId])
    await rows(`INSERT INTO "PaymentAllocation" (id, "tenantId", "companyId", "partyId", "paymentId", "invoiceId", amount, "createdAt") VALUES ($1, $2, $3, $4, $5, $6, 41000, '2026-12-09T09:00:00Z')`, [newId(), key('tenant'), reminder!.companyId, reminder!.partyId, paymentId, seeded.money.sampleInvoiceId])
    expect(await dayOpens(id)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_DUE', waitingFor: null })
    expect(server.taken).toEqual([])
    expect(await shown(id)).toMatchObject({ code: 'NOT_DUE', again: null, mayStop: false })
    expect(await again(id)).toEqual([409, 'refusal/NOT_DUE'])
    expect(server.taken).toEqual([])
  })

  it('says the same as a later one only when the sums are the same too: the conversation shows neither', async () => {
    const written = async (sum: string) => {
      const { result } = await command(callerFor(h.database, systemContext(key('tenant'), newId())), { name: 'test.withSums', input: {} }, async (tools) => {
        const { outbound } = await sendEmail(tools, { record: { type: 'Party', id: key('party:P1') }, sender: { userId: newId(), name: 'Seed', email: null }, workingIn: key('company:A'), to: [CONTACT], subject: 'It arrived', body: 'It arrived.', textWithSums: `It arrived: ${sum} EUR.` })
        return { id: outbound.id }
      })
      return result.id
    }
    for (const [later, goes] of [['99.00', { status: 'SENT' }], ['12.50', { status: 'FAILED', failureCode: 'SENT_ANEW' }]] as const) {
      await rows(`UPDATE "IntegrationAccount" SET settings = settings || jsonb_build_object('limitHitAt', $2::text) WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [key('tenant'), new Date().toISOString()])
      const id = await written('12.50')
      await work(id, { now: () => new Date(Date.now() + 11_000) })
      expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT' })
      const next = await written(later)
      server.reset()
      expect(await runMailboxQueue({ database: h.database, log, clock: TOMORROW })).toMatchObject({ gone: 1 })
      await work(id, TOMORROW)
      expect(await mailOf(id), later).toMatchObject(goes)
      await work(next, TOMORROW)
    }
  })

  it('is not sent again to a person whose login shows no prices by now, when it names sums', async () => {
    const [invoice] = await rows(`SELECT id FROM "Invoice" WHERE "tenantId" = $1 AND "buyerPartyId" = $2 AND "issuedAt" IS NOT NULL ORDER BY id LIMIT 1`, [key('tenant'), key('party:P1')])
    server.reset({ refuse: { [CONTACT]: '550 5.1.1 The account does not exist.' } })
    const answer = await owner.post(`/threads/Invoice/${invoice!.id}/emails`, { to: [CONTACT], subject: 'What is due', body: '410,00 EUR are due.' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    await work(answer.body.email.id, TOMORROW)
    expect(await mailOf(answer.body.email.id)).toMatchObject({ status: 'FAILED' })
    server.reset()
    await withLoginWithoutPrices(h.database, { tenantId: key('tenant'), partyId: key('party:P1'), email: CONTACT }, async () => {
      expect(await again(answer.body.email.id)).toEqual([409, 'refusal/SEES_NO_PRICES'])
    })
    expect(server.taken).toEqual([])
    expect((await again(answer.body.email.id))[0]).toBe(200)
  })

  it('does not reach a person who is no contact of the customer any more', async () => {
    const id = await waits(await order(), CONTACT)
    await rows(`UPDATE "PartyContact" SET status = 'ARCHIVED' WHERE "tenantId" = $1 AND email = $2`, [key('tenant'), CONTACT])
    expect(await dayOpens(id)).toMatchObject({ status: 'FAILED', failureCode: 'CONTACT_GONE' })
    expect(await again(id)).toEqual([409, 'refusal/CONTACT_GONE'])
    expect(server.taken).toEqual([])
    await rows(`UPDATE "PartyContact" SET status = 'ACTIVE' WHERE "tenantId" = $1 AND email = $2`, [key('tenant'), CONTACT])
  })

  it('still goes to a person who got it from nobody: the same words sent to another one, or only to one of the two, are not theirs', async () => {
    const SECOND = 'second.person@example.com'
    const send = async (to: string[], body: string) => {
      const answer = await owner.post(`/threads/SalesOrder/${(await order()).id}/emails`, { to, subject: 'The same paper', body, sendOutside: true })
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      return answer.body.email.id as string
    }
    const held = async (to: string[], body: string) => {
      const id = await send(to, body)
      await rows(`UPDATE "EmailOutbound" SET "waitingFor" = 'DAILY_LIMIT', "waitingSince" = now() WHERE id = $1`, [id])
      return id
    }
    // To the first person; meanwhile the office sends the same to the second one only.
    server.reset()
    const first = await held([CONTACT], 'The same words for two people.')
    await work(await send([SECOND], 'The same words for two people.'), TOMORROW)
    expect(await dayOpens(first)).toMatchObject({ status: 'SENT' })
    // To both; meanwhile to the first one only: the second one would get nothing.
    const both = await held([CONTACT, SECOND], 'Again for both.')
    await work(await send([CONTACT], 'Again for both.'), TOMORROW)
    expect(await dayOpens(both)).toMatchObject({ status: 'SENT' })
    // To both; meanwhile to each of them, in two mails: now it would arrive twice.
    const twice = await held([CONTACT, SECOND], 'Once more for both.')
    await work(await send([CONTACT], 'Once more for both.'), TOMORROW)
    await work(await send([SECOND], 'Once more for both.'), TOMORROW)
    expect(await dayOpens(twice)).toMatchObject({ status: 'FAILED', failureCode: 'SENT_ANEW' })
  })

  it('does not go to a colleague in copy who left the factory', async () => {
    const left = newId()
    await rows(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, 'cleo.colleague@example.com', 'Cleo Colleague', 'ACTIVE')`, [left, key('tenant')])
    const id = await waits(await order(), CONTACT, { cc: ['cleo.colleague@example.com'] })
    await rows(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [left])
    expect(await dayOpens(id)).toMatchObject({ status: 'FAILED', failureCode: 'CONTACT_GONE' })
    expect(server.taken).toEqual([])
  })

  it('does not go to the old address of a person whose address was put right', async () => {
    const id = await waits(await order(), CONTACT)
    await rows(`UPDATE "PartyContact" SET email = 'accounts.right@example.com' WHERE "tenantId" = $1 AND email = $2`, [key('tenant'), CONTACT])
    expect(await dayOpens(id)).toMatchObject({ status: 'FAILED', failureCode: 'ADDRESS_CHANGED' })
    // Both are shown; without the person's word it goes to neither, and never to the old one.
    expect(await shown(id)).toMatchObject({ again: 'SEND', moved: [{ from: CONTACT, to: 'accounts.right@example.com' }] })
    expect(await again(id)).toEqual([409, 'refusal/ADDRESS_CHANGED'])
    expect(server.taken).toEqual([])
    expect((await owner.post(`/email/delivery/${id}/again`, { newAddresses: ['one.nobody.saw@example.com'] })).status).toBe(409) // it changed again since the look
    // The old address is blocked too (it bounced once): that is no reason to hold back the new one.
    await rows(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES ($1, $2, $3, 'BOUNCE', now())`, [newId(), key('tenant'), CONTACT])
    expect((await shown(id)).again).toBe('SEND')
    expect((await owner.post(`/email/delivery/${id}/again`, { newAddresses: ['accounts.right@example.com'] })).status).toBe(200)
    await rows(`UPDATE "Suppression" SET "liftedAt" = now(), "liftedById" = (SELECT id FROM "User" WHERE "tenantId" = $1 AND email LIKE 'olga.owner%'), "liftReason" = 'Made up.' WHERE "tenantId" = $1 AND address = $2`, [key('tenant'), CONTACT])
    await work(id, TOMORROW)
    expect(server.taken.map((mail) => mail.to)).toEqual([['accounts.right@example.com']])
    expect(await mailOf(id)).toMatchObject({ status: 'SENT', to: ['accounts.right@example.com'] })
    // A mail that failed for a wrong letter: the office puts the contact right and sends it again.
    server.reset({ refuse: { 'accounts.right@example.com': '550 5.1.1 The account does not exist.' } })
    const answer = await owner.post(`/threads/SalesOrder/${(await order()).id}/emails`, { to: ['accounts.right@example.com'], subject: 'A wrong letter', body: 'Hello.' })
    await work(answer.body.email.id, TOMORROW)
    expect(await mailOf(answer.body.email.id)).toMatchObject({ status: 'FAILED', failureCode: 'ADDRESS_REFUSED' })
    await rows(`UPDATE "PartyContact" SET email = $2 WHERE "tenantId" = $1 AND email = 'accounts.right@example.com'`, [key('tenant'), CONTACT])
    expect(await again(answer.body.email.id)).toEqual([409, 'refusal/ADDRESS_CHANGED'])
    await expect(rows(`UPDATE "EmailOutbound" SET status = 'QUEUED', "failedAt" = NULL, "failureCode" = NULL, "to" = '{one@example.com,two@example.com}' WHERE id = $1`, [answer.body.email.id])).rejects.toThrow(/same people/)
  })

  it('never goes to an address that is another customer\'s now, unless a person had allowed exactly that', async () => {
    const id = await waits(await order(), 'moved@example.com')
    await rows(`INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email) VALUES ($1, $2, $3, 'Mo Moved', 'moved@example.com')`, [newId(), key('tenant'), key('party:P2')])
    expect(await dayOpens(id)).toMatchObject({ status: 'FAILED', failureCode: 'OTHER_CUSTOMER' })
    expect(await again(id)).toEqual([409, 'refusal/OTHER_CUSTOMER'])
    expect(server.taken).toEqual([])
    const allowed = await waits(await order(), 'moved@example.com', { sendOutside: true })
    expect(await dayOpens(allowed)).toMatchObject({ status: 'SENT' })
  })
})

describe('a mail that did not go', () => {
  it('is a task for who sent it, with what to do; done when the same mail goes; none for what they were told already', async () => {
    const system = callerFor(h.database, systemContext(key('tenant'), newId()))
    const run = (id: string) => notSentTask(system, key('tenant'), id)
    const task = async (id: string) => (await rows(`SELECT t.status, t.title, t.description, t."recordType", u.email AS who FROM "Task" t LEFT JOIN "User" u ON u.id = t."assigneeId" WHERE t.id = $1`, [notSentTaskIdOf(id)]))[0]
    const send = async (words: string) => {
      const answer = await owner.post(`/threads/SalesOrder/${(await order()).id}/emails`, { to: [CONTACT], subject: 'Your delivery day', body: words })
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      await work(answer.body.email.id, TOMORROW)
      return answer.body.email.id as string
    }
    server.reset({ refuse: { [CONTACT]: '550 5.1.1 The account does not exist.' } })
    const id = await send('It comes on Friday.')
    expect((await mailOf(id)).failureCode).toBe('ADDRESS_REFUSED')
    expect(await run(id)).toBe('MADE')
    expect(await task(id)).toMatchObject({ status: 'OPEN', recordType: 'SalesOrder', who: 'olga.owner@still-true.example.com' })
    expect((await task(id))!.title).toMatch(/^(Mail did not go|Email non partita): Your delivery day \(/)
    expect((await task(id))!.description).toMatch(/wrong letter|lettera sbagliata/)
    expect(await run(id)).toBeNull() // the same news twice
    // Sent again and refused again: the same task; then it goes, and the task is done by itself.
    expect((await owner.post(`/email/delivery/${id}/again`, {})).status).toBe(200)
    await work(id, TOMORROW)
    expect([await run(id), (await task(id))!.status]).toEqual([null, 'OPEN'])
    server.reset()
    expect((await owner.post(`/email/delivery/${id}/again`, {})).status).toBe(200)
    await work(id, TOMORROW)
    expect([await run(id), (await task(id))!.status]).toEqual(['DONE', 'DONE'])
    // A mail with a link that did not go (nobody at the screen): a few words written by hand are not it, one more with a link is.
    const withLink = async (words: string, refuse: boolean) => {
      server.reset(refuse ? { refuse: { [CONTACT]: '550 5.1.1 The account does not exist.' } } : {})
      const answer = await owner.post(`/threads/SalesOrder/${(await order()).id}/emails`, { to: [CONTACT], subject: 'Your papers', body: words })
      const mailId = answer.body.email.id as string
      await deliverOutbound(h.email, system, mailId, { retry: false, clock: refuse ? { now: () => new Date(Date.now() + 11_000) } : TOMORROW, build: async () => 'Subject: made up\r\n\r\nA link.' })
      // As its module writes it: made in memory, never the worker's.
      await rows(`SET session_replication_role = replica`)
      await rows(`DELETE FROM "OutboxEvent" WHERE type = 'email.queued' AND subject = $1`, [mailId])
      await rows(`SET session_replication_role = DEFAULT`)
      return mailId
    }
    const lost = await withLink('With a link kept nowhere.', true)
    expect(await run(lost)).toBeNull() // read on the screen
    expect(await notSentTask(system, key('tenant'), lost, { absent: true })).toBe('MADE')
    server.reset()
    const note = await send('It follows, sorry.')
    expect([(await mailOf(note)).status, await run(lost), (await task(lost))!.status]).toEqual(['SENT', null, 'OPEN'])
    expect(await mailOf(await withLink('With a new link.', false))).toMatchObject({ status: 'SENT', failureCode: null })
    expect([await run(lost), (await task(lost))!.status]).toEqual(['DONE', 'DONE'])
    // A person disconnected the mailbox and read how many did not go: no task for each.
    const other = await send('And this one waits.')
    await rows(`SET session_replication_role = replica`)
    await rows(`UPDATE "EmailOutbound" SET status = 'FAILED', "failedAt" = now(), "failureCode" = 'DISCONNECTED', "textKept" = true, "sentAt" = NULL, "sesMessageId" = NULL WHERE id = $1`, [other])
    await rows(`SET session_replication_role = DEFAULT`)
    expect(await run(other)).toBeNull()
  })
})
