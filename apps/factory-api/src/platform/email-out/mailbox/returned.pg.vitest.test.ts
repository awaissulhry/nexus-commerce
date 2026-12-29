import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { mailboxAdapter } from '../../../adapters/mailbox/mailbox'
import { MadeUpMailbox, MadeUpMailServer, returnedLetter, type MadeUpLetter } from '../../../adapters/mailbox/testing'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor, command, type CommandCaller } from '../../../core/command'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { joinThread, type MailRow } from '../../email-in/sort'
import { fanOut } from '../../notifications/fan-out'
import { systemContext } from '../../outbox/system'
import { useSecrets } from '../../secrets/service'
import { ensureThread } from '../../threads/threads'
import { bounceTaskHandler } from '../delivery-status/tasks'
import { emailSendHandler, sendEmail } from '../outbound'
import { lookForReturnedMails } from './returned'

/**
 * Mails that came back to the factory's own mailbox, with the app's real routes, a throwaway database and TWO made-up servers on this
 * machine: one takes the mails, one is the mailbox they come back to, full of private letters. No real mailbox is ever opened.
 */

type Json = Record<string, any>

let h: Harness
let sending: MadeUpMailServer
let mailbox: MadeUpMailbox
let a: TestTenant
let b: TestTenant
let owner: Browser
let ownerCode: string
let sales: Browser
let ownerB: Browser
let ownerBCode: string
const partyA = newId()
const partyB = newId()

const ADDRESS = 'orders@seed-a.example'
const KEY = 'abcdefghijklmnop'
/** Words of private letters: they stand nowhere afterwards. */
const SECRET = 'the surprise for the birthday'
const rows = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await rows<T>(sql, values))[0]!
const system = (tenantId = a.id): CommandCaller => callerFor(h.database, systemContext(tenantId, newId()))
const mailOf = (id: string) => one(`SELECT * FROM "EmailOutbound" WHERE id = $1`, [id])
const state = async (browser = owner) => (await browser.get('/integrations/mailbox')).body.mailbox as Json
const later = (minutes: number) => ({ now: () => new Date(Date.now() + minutes * 60_000) })
const logged: string[] = []
const log = Object.fromEntries((['info', 'warn', 'error'] as const).map((level) => [level, (...said: unknown[]) => void logged.push(JSON.stringify(said))])) as never
const look = (minutes = 0) => lookForReturnedMails({ database: h.database, log, clock: later(minutes) })
const envelope = (row: Json): EventEnvelope => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: toUtcIso(row.occurredAt), payload: row.payload })
const letter = (raw: string, minutesAgo = 5): MadeUpLetter => ({ raw, at: new Date(Date.now() - minutesAgo * 60_000) })
const PRIVATE = [letter(`From: Ada Alba <ada@home.example>\nSubject: ${SECRET}\n\nDo not tell anybody: ${SECRET}.`), letter(`From: "mailer-daemon" <joker@home.example>\nSubject: ${SECRET}\nContent-Type: text/plain\n\n${SECRET}`), letter(`From: postmaster@seedtown.example\nSubject: ${SECRET}\nContent-Type: multipart/mixed; boundary="x"\n\n--x\nContent-Type: text/plain; name="${SECRET}.txt"\n\n${SECRET}\n--x--`)]

/** A mail from the customer's thread, written by Sales and sent by the worker. */
async function sent(to: string[], browser = sales, party = partyA, tenant = a): Promise<Json> {
  // As the page does it: the customer belongs to no single company, and the page says which one the person works in.
  const answer = await browser.post(`/threads/Party/${party}/emails`, { to, subject: 'Your quote', body: 'Hello from the thread.' }, { headers: { 'x-factory-company': tenant.companies[0]!.id } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(201)
  const id = answer.body.email.id as string
  const [event] = await rows(`SELECT * FROM "OutboxEvent" WHERE type = 'email.queued' AND subject = $1`, [id])
  await emailSendHandler(() => h.email, { clock: { now: () => new Date(Date.now() + 11_000) } }).handle(envelope(event!), { caller: system(tenant.id), attempt: 1 })
  const row = await mailOf(id)
  expect(row.status).toBe('SENT')
  return row
}
/** The worker on what the look wrote down about this mail: the sender's task. */
async function tasksOf(id: string): Promise<Json[]> {
  for (const row of await rows(`SELECT * FROM "OutboxEvent" WHERE type IN ('email.status_changed', 'email.bounce_noted') AND subject = $1`, [id])) await bounceTaskHandler().handle(envelope(row), { caller: system(), attempt: 1 })
  return rows(`SELECT t.title, t.description, u.email AS who FROM "Task" t LEFT JOIN "User" u ON u.id = t."assigneeId" WHERE t."recordId" = $1 AND t.title LIKE 'Mail%'`, [partyA])
}

beforeAll(async () => {
  sending = await MadeUpMailServer.start()
  mailbox = await MadeUpMailbox.start()
  h = await startHarness('email_returned', { mailbox: mailboxAdapter({ road: mailbox.road(sending.road()), visitMs: 3_000 }), mailboxMode: 'LIVE' })
  useSecrets(h.secrets)
  a = await addTenant(h, 'back-a')
  b = await addTenant(h, 'back-b')
  for (const [party, tenant] of [[partyA, a], [partyB, b]] as const) await rows(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, NULL, 'CLI-1', 'ORGANISATION', 'Seed Racing', '{CUSTOMER}')`, [party, tenant.id]) // a customer of every company
  const person = async (tenant: TestTenant, name: string, role: string) => {
    const user = await addUser(h, tenant, { email: `${name}@${tenant.slug}.example.com`, role })
    const browser = new Browser(h.app)
    await browser.signIn(tenant.slug, user.email, user.password)
    return { browser, code: await enrolTotp(h, browser) }
  }
  ;({ browser: owner, code: ownerCode } = await person(a, 'olga.owner', 'owner'))
  ;({ browser: sales } = await person(a, 'sara.sales', 'sales'))
  ;({ browser: ownerB, code: ownerBCode } = await person(b, 'otto.owner', 'owner'))
  await stepUp(h, owner, ownerCode)
  const made = await owner.post('/integrations/mailbox/connect', { service: 'GMAIL', address: ADDRESS, password: KEY, returned: true })
  expect(made.body.problem, JSON.stringify(made.body)).toBeNull()
  // This file writes more mails in a minute than one mailbox may send.
  await rows(`UPDATE "IntegrationAccount" SET "rateLimitBurst" = 200, "rateLimitPerMinute" = 6000 WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [a.id])
}, 180_000)

afterEach(() => {
  // Whatever a test did: nothing but the allowed was ever said to the mailbox.
  expect(mailbox.wrong).toEqual([])
})

afterAll(async () => {
  useSecrets(undefined)
  await h?.close()
  await sending?.stop()
  await mailbox?.stop()
}, 60_000)

describe('nobody looks', () => {
  it('before a person said yes; and who also keeps the connections hears it in the same line', async () => {
    const other = await addUser(h, a, { email: 'otto.other@back-a.example.com', role: 'owner' })
    await fanOut(system(), envelope(await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'CONNECTED' AND "tenantId" = $1`, [a.id])))
    expect(await rows(`SELECT "messageKey" AS key, "userId" AS who FROM "Notification" WHERE "messageKey" LIKE 'notifications.mailbox.connected%'`)).toEqual([{ key: 'notifications.mailbox.connectedLooks', who: other.id }])
    await rows(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [other.id])
  })

  it('while no mail of ours went: there is nothing that could come back', async () => {
    mailbox.reset(PRIVATE)
    expect(await look()).toEqual({ looked: 0, failed: 0 })
    expect(mailbox.told).toEqual([])
    expect((await state()).returned).toEqual({ possible: true, on: true, problem: null, lookedAt: null, found: 0 })
  })
})

describe('a mail that came back', () => {
  it('is said on the mail, its address is blocked and its sender gets a task; of the private letters nothing is known afterwards', async () => {
    const mail = await sent(['nobody@customer.example', 'good@customer.example'])
    mailbox.reset([...PRIVATE, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'nobody@customer.example', words: SECRET, inside: SECRET })), letter(returnedLetter({ mailId: '<by-hand-1@seed-a.example>', address: 'friend@home.example', inside: SECRET }))])
    logged.length = 0
    expect(await look()).toEqual({ looked: 1, failed: 0 })

    expect(await mailOf(mail.id)).toMatchObject({ status: 'BOUNCED', bounceKind: 'PERMANENT', lastError: 'came back 5.1.1' })
    expect((await rows(`SELECT address, reason, detail FROM "Suppression" WHERE "tenantId" = $1`, [a.id]))).toEqual([{ address: 'nobody@customer.example', reason: 'BOUNCE', detail: '5.1.1' }])
    const [task] = await tasksOf(mail.id)
    expect(task).toMatchObject({ who: 'sara.sales@back-a.example.com', title: expect.stringContaining('Your quote') })
    // The page: the list says why, the quote no longer says "sent".
    const list = (await owner.get('/email/delivery?notGone=true')).body
    expect(list.mails.map((entry: Json) => [entry.id, entry.status, entry.back])).toEqual([[mail.id, 'BOUNCED', 'WRONG_ADDRESS']])
    expect(list.mails[0]).toMatchObject({ blocked: true, again: null })
    expect((await state()).returned).toMatchObject({ on: true, lookedAt: expect.any(String), found: 1 })

    // Counts only, in the log and in the ledger; and nowhere a word, a subject, a name of a private letter.
    expect(logged).toEqual([JSON.stringify([{ tenantId: a.id, letters: 4, ours: 1, strangers: 1, others: 2, skipped: 0, wrong: 1, blocked: 1, full: 0, refused: 0, later: 0, notOurs: 0 }, 'looked for mails that came back'])])
    const [call] = await rows(`SELECT status, "requestSummary" AS asked, "responseSummary" AS got, error FROM "IntegrationCall" WHERE operation = 'mail.returned'`)
    expect(call).toMatchObject({ status: 'SUCCEEDED', error: null })
    expect(JSON.stringify(call!.got)).toBe(JSON.stringify({ ours: 1, others: 2, letters: 4, skipped: 0, strangers: 1 }))
    for (const table of ['IntegrationAccount', 'IntegrationCall', 'AuditLog', 'OutboxEvent', 'IdempotencyReceipt', 'EmailOutbound', 'Suppression', 'Task', 'Message', 'Notification']) {
      const text = (await rows<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "${table}" t`)).map((entry) => entry.row).join('\n')
      for (const word of [SECRET, 'ada@home.example', 'joker@home.example', 'seedtown', 'friend@home.example', 'by-hand-1', KEY]) expect(text.includes(word), `${table}: ${word}`).toBe(false)
    }
  })

  it('is looked at once, and the next mail to that address does not go', async () => {
    mailbox.told.length = 0
    expect((await look()).looked).toBe(1)
    expect(mailbox.told[2]).toMatch(/^UID SEARCH UID 106:\* /)
    expect(await rows(`SELECT 1 FROM "AuditLog" WHERE action = 'email.returned'`)).toHaveLength(1)
    const again = await sales.post(`/threads/Party/${partyA}/emails`, { to: ['nobody@customer.example'], subject: 'Once more', body: 'x' })
    expect(again.status).toBeGreaterThanOrEqual(400)
  })

  it('goes to the new address with three presses: the contact corrected, the same words sent there once, and the task is done', async () => {
    const contact = newId()
    await rows(`INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email) VALUES ($1, $2, $3, 'Ella Example', 'ella.old@customer.example')`, [contact, a.id, partyA])
    const mail = await sent(['ella.old@customer.example', 'good@customer.example'])
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'ella.old@customer.example' }))])
    await look()
    await tasksOf(mail.id)
    const inList = async () => (await sales.get('/email/delivery?notGone=true')).body.mails?.find((entry: Json) => entry.id === mail.id) ?? (await owner.get('/email/delivery?notGone=true')).body.mails.find((entry: Json) => entry.id === mail.id)
    // Nothing to press while the address is still the wrong one.
    expect(await inList()).toMatchObject({ back: 'WRONG_ADDRESS', again: null, moved: [] })
    await rows(`UPDATE "PartyContact" SET email = 'ella.new@customer.example' WHERE id = $1`, [contact])
    expect(await inList()).toMatchObject({ again: 'SEND', moved: [{ from: 'ella.old@customer.example', to: 'ella.new@customer.example' }], subject: 'Your quote' })

    const press = (body: Json) => owner.post(`/email/delivery/${mail.id}/again`, body)
    expect((await press({})).body.error.issues[0].path).toBe('refusal/ADDRESS_CHANGED') // nobody saw where it goes
    const again = await press({ newAddresses: ['ella.new@customer.example'], twice: true })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body).toMatchObject({ from: ADDRESS })
    // Only to her: the other one had it already. The one that came back stays as it was.
    expect(await mailOf(again.body.id)).toMatchObject({ status: 'QUEUED', to: ['ella.new@customer.example'], cc: [], subject: 'Your quote', createdById: expect.any(String) })
    expect((await mailOf(mail.id)).status).toBe('BOUNCED')
    expect((await one(`SELECT m."bodyText" AS text FROM "Message" m JOIN "EmailOutbound" e ON e."messageId" = m.id WHERE e.id = $1`, [again.body.id])).text).toBe('Hello from the thread.')
    expect((await rows(`SELECT status FROM "Task" WHERE id IN (SELECT "recordId" FROM "AuditLog" WHERE action = 'tasks.create' AND after->>'outboundId' = $1)`, [mail.id])).map((task) => task.status)).toEqual(['DONE'])
    // Once: it is not offered again, and a second press is refused.
    expect(await inList()).toMatchObject({ again: null })
    expect((await press({ newAddresses: ['ella.new@customer.example'], twice: true })).status).toBe(409)
  })

  it('the answer to one that names sums brings none of them into the conversation, by what it quotes', async () => {
    const { result } = await command(system(), { name: 'test.answered', input: {} }, async (tools) => {
      const record = { type: 'Party', id: partyA }
      const { outbound } = await sendEmail(tools, { record, sender: { userId: newId(), name: 'Seed', email: null }, workingIn: a.companies[0]!.id, to: ['bookkeeper@customer.example'], sendOutside: true, subject: 'It arrived', body: 'It arrived.', textWithSums: 'Dear customer,\nit arrived: 12.50 EUR.' })
      const { emailMessageId } = await tools.tx.emailOutbound.findUniqueOrThrow({ where: { id: outbound.id }, select: { emailMessageId: true } })
      const { thread } = await ensureThread(tools, record, null)
      const mail = { inReplyTo: emailMessageId, referenceIds: [], fromName: null, fromAddress: 'bookkeeper@customer.example', subject: 'Re: It arrived', receivedAt: new Date(), bodyText: 'Thank you, 12.50 is right.\n\n> Dear customer,\n> it arrived: 12.50 EUR.', bodyHtml: '<p>Thank you</p><blockquote>it arrived: 12.50 EUR.</blockquote>' }
      const joined = []
      for (const answer of [mail, { ...mail, inReplyTo: null, bodyText: 'We pay 12.50 tomorrow.', bodyHtml: null }]) joined.push((await joinThread(tools, thread, { ...answer, emailMessageId: `<${newId()}@customer.example>` } as unknown as MailRow, [], null)).messageId)
      return joined
    })
    const [answer, other] = await Promise.all(result.map((id) => one(`SELECT "bodyText" AS text, "bodyHtml" AS html FROM "Message" WHERE id = $1`, [id])))
    expect(answer).toEqual({ text: 'Thank you, 12.50 is right.\n\n> Dear customer,\n> it arrived: … EUR.', html: '<p>Thank you</p><blockquote>it arrived: … EUR.</blockquote>' })
    // A mail that quotes nothing of ours stays as it was written.
    expect(other!.text).toBe('We pay 12.50 tomorrow.')
  })

  it('one that names sums goes to the new address with them, or without them when who has it now sees no prices', async () => {
    /** The worker sends it; its words as they left, and as the customer's conversation shows them. */
    const goes = async (id: string) => {
      const event = await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.queued' AND subject = $1`, [id])
      await emailSendHandler(() => h.email, { clock: { now: () => new Date(Date.now() + 11_000) } }).handle(envelope(event), { caller: system(), attempt: 1 })
      expect((await mailOf(id)).status).toBe('SENT')
      return { left: textOf(sending.taken.at(-1)!.raw), chat: (await one(`SELECT m."bodyText" AS text FROM "Message" m JOIN "EmailOutbound" e ON e."messageId" = m.id WHERE e.id = $1`, [id])).text as string }
    }
    for (const seesPrices of [true, false]) {
      const contact = newId()
      const [old, now] = [`rita.old.${seesPrices}@customer.example`, `rita.new.${seesPrices}@customer.example`]
      await rows(`INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email) VALUES ($1, $2, $3, 'Rita Example', $4)`, [contact, a.id, partyA, old])
      const { result } = await command(system(), { name: 'test.ownWords', input: {} }, async (tools) => {
        const { outbound } = await sendEmail(tools, { record: { type: 'Party', id: partyA }, sender: { userId: newId(), name: 'Seed', email: null }, workingIn: a.companies[0]!.id, to: [old], subject: 'It arrived', body: 'It arrived.', textWithSums: 'It arrived: 12.50 EUR.' })
        return { id: outbound.id }
      })
      expect(await goes(result.id)).toMatchObject({ left: expect.stringContaining('It arrived: 12.50 EUR.'), chat: 'It arrived.' })
      mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: (await mailOf(result.id)).emailMessageId, address: old }))])
      await look()
      await rows(`UPDATE "PartyContact" SET email = $2 WHERE id = $1`, [contact, now])
      const press = async () => {
        const again = await owner.post(`/email/delivery/${result.id}/again`, { newAddresses: [now], twice: true })
        expect(again.status, JSON.stringify(again.body)).toBe(200)
        return goes(again.body.id)
      }
      const second = seesPrices ? await press() : await withLoginWithoutPrices(h.database, { tenantId: a.id, partyId: partyA, email: now }, press)
      expect(second.chat).toBe('It arrived.')
      expect(second.left.includes('12.50')).toBe(seesPrices)
      expect(second.left).toContain('It arrived')
    }
  })

  it('from a full mailbox blocks nothing: the sender hears it, and the paper no longer says "sent"', async () => {
    const mail = await sent(['ada@customer.example'])
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'ada@customer.example', code: '5.0.0', diagnostic: '552 5.2.2 The mailbox is full' }))])
    await look()
    expect(await mailOf(mail.id)).toMatchObject({ status: 'SENT', bounceKind: 'TRANSIENT', lastError: 'came back 5.2.2' })
    expect(await rows(`SELECT 1 FROM "Suppression" WHERE address = 'ada@customer.example'`)).toEqual([])
    expect((await tasksOf(mail.id)).some((task) => task.title.startsWith('Mail non consegnata'))).toBe(true)
    expect((await owner.get('/email/delivery?notGone=true')).body.mails[0]).toMatchObject({ id: mail.id, back: 'FULL', again: null })
  })

  it('"I try again for some days" is no answer yet: the mail stays sent', async () => {
    const mail = await sent(['bea@customer.example'])
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'bea@customer.example', code: '4.4.1', action: 'delayed' }))])
    await look()
    expect(await mailOf(mail.id)).toMatchObject({ status: 'SENT', bounceKind: null, lastError: null })
  })

  it('from a stranger who only says so changes nothing: another address, another factory, an old mail', async () => {
    const mail = await sent(['cora@customer.example'])
    // Factory B has the same kind of mailbox, and a mail of its own.
    await stepUp(h, ownerB, ownerBCode)
    expect((await ownerB.post('/integrations/mailbox/connect', { service: 'GMAIL', address: 'orders@seed-b.example', password: KEY })).body.problem).toBeNull()
    const theirs = await sent(['dora@customer.example'], ownerB, partyB, b)
    mailbox.reset([
      ...mailbox.letters,
      letter(returnedLetter({ mailId: mail.emailMessageId, address: 'somebody.else@customer.example' })),
      letter(returnedLetter({ mailId: theirs.emailMessageId, address: 'dora@customer.example' })),
    ])
    await look()
    expect([(await mailOf(mail.id)).status, (await mailOf(theirs.id)).status]).toEqual(['SENT', 'SENT'])
    expect(await rows(`SELECT 1 FROM "Suppression" WHERE address IN ('somebody.else@customer.example', 'dora@customer.example')`)).toEqual([])
    // B did not ask for it when it connected: nobody looks into its mailbox.
    expect((await state(ownerB)).returned).toMatchObject({ possible: true, on: false })
    expect(await rows(`SELECT 1 FROM "IntegrationCall" WHERE operation = 'mail.returned' AND "tenantId" = $1`, [b.id])).toEqual([])
  })
})

describe('whose word it is', () => {
  it('ONE number decides: a mail written by hand in a conversation that ours began came back, and ours stays sent', async () => {
    const mail = await sent(['hugo@customer.example'])
    const chain = `In-Reply-To: <by-hand-2@seed-a.example>\nReferences: ${mail.emailMessageId}\n <by-hand-2@seed-a.example>\n`
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: '<by-hand-2@seed-a.example>', address: 'hugo@customer.example', head: chain, inside: SECRET })), letter(returnedLetter({ mailId: '<by-hand-2@seed-a.example>', address: 'hugo@customer.example', head: chain, within: 'nothing' }))])
    const [first, second] = [mailbox.first + mailbox.letters.length - 2, mailbox.first + mailbox.letters.length - 1]
    await look()
    expect([mailbox.opened.get(first)?.includes('2'), mailbox.opened.get(second)?.includes('2')]).toEqual([false, false])
    expect(await mailOf(mail.id)).toMatchObject({ status: 'SENT', bounceKind: null, lastError: null })
    expect(await rows(`SELECT 1 FROM "Suppression" WHERE address = 'hugo@customer.example'`)).toEqual([])
  })

  it('another mail server blocks nobody by itself: the mail came back, the sender hears it, and a person blocks with one press', async () => {
    const mail = await sent(['ines@customer.example', 'jan@customer.example'])
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'ines@customer.example', from: 'MAILER-DAEMON@customer.example' }))])
    await look()
    expect(await mailOf(mail.id)).toMatchObject({ status: 'BOUNCED', lastError: 'came back 5.1.1' })
    const blocks = () => rows(`SELECT s.address, s.reason, u.email AS by FROM "Suppression" s LEFT JOIN "User" u ON u.id = s."createdById" WHERE s.address IN ('ines@customer.example', 'jan@customer.example')`)
    expect(await blocks()).toEqual([])
    expect((await tasksOf(mail.id)).filter((task) => /^Mail (came back|tornata indietro)/.test(task.title))).toHaveLength(1)
    const inList = async (browser = owner) => (await browser.get('/email/delivery?notGone=true')).body.mails.find((entry: Json) => entry.id === mail.id)
    expect(await inList()).toMatchObject({ back: 'WRONG_ADDRESS', blocked: false, again: 'BLOCK' })

    // Another factory does not know this mail.
    expect((await ownerB.post(`/email/delivery/${mail.id}/block`, {})).status).toBe(404)
    const pressed = await owner.post(`/email/delivery/${mail.id}/block`, {})
    expect([pressed.status, pressed.body.blocked], JSON.stringify(pressed.body)).toEqual([200, 1])
    // Only the address the letter named, and the block says who did it.
    expect(await blocks()).toEqual([{ address: 'ines@customer.example', reason: 'MANUAL', by: 'olga.owner@back-a.example.com' }])
    expect(await inList()).toMatchObject({ blocked: true, again: null })
    expect((await owner.post(`/email/delivery/${mail.id}/block`, {})).body.blocked).toBe(0)
  })

  it('no letter blocks one of our own office people, also not the mail service’s own', async () => {
    const mail = await sent(['sara.sales@back-a.example.com'])
    mailbox.reset([...mailbox.letters, letter(returnedLetter({ mailId: mail.emailMessageId, address: 'Sara.Sales@back-a.example.com' }))])
    await look()
    expect((await mailOf(mail.id)).status).toBe('BOUNCED')
    expect(await rows(`SELECT 1 FROM "Suppression" WHERE address ILIKE 'sara.sales@%'`)).toEqual([])
    expect((await owner.get('/email/delivery?notGone=true')).body.mails.find((entry: Json) => entry.id === mail.id)).toMatchObject({ blocked: false, again: null })
    expect((await owner.post(`/email/delivery/${mail.id}/block`, {})).body.blocked).toBe(0)
  })
})

describe('the switch', () => {
  it('is for who keeps the connections; off is one press and nobody looks; on asks for a fresh code, and the others hear it', async () => {
    const version = async () => (await state()).version as number
    expect((await sales.send('PUT', '/integrations/mailbox/returned', { version: await version(), on: false })).status).toBe(403)
    h.clock.advance(20 * 60_000)
    const off = await owner.put('/integrations/mailbox/returned', { version: await version(), on: false })
    expect(off.body.state.mailbox.returned, JSON.stringify(off.body)).toMatchObject({ on: false })
    mailbox.told.length = 0
    expect((await look()).looked).toBe(0)
    expect(mailbox.told).toEqual([])

    const refused = await owner.put('/integrations/mailbox/returned', { version: await version(), on: true })
    expect([refused.status, refused.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
    await stepUp(h, owner, ownerCode)
    expect((await owner.put('/integrations/mailbox/returned', { version: await version(), on: true })).body.state.mailbox.returned).toMatchObject({ on: true, problem: null })
    expect((await look()).looked).toBe(1)
    const changes = (await rows(`SELECT payload->>'change' AS change FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND "tenantId" = $1 AND payload->>'change' LIKE 'RETURNS%' ORDER BY "occurredAt", id`, [a.id])).map((row) => row.change)
    expect(changes).toEqual(['RETURNS_OFF', 'RETURNS_ON'])
  })

  it('is not there for a mailbox the app cannot read', async () => {
    await rows(`UPDATE "IntegrationAccount" SET settings = settings || '{"service": "OUTLOOK"}' WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [b.id])
    await stepUp(h, ownerB, ownerBCode)
    const theirs = await state(ownerB)
    expect(theirs.returned.possible).toBe(false)
    const refused = await ownerB.put('/integrations/mailbox/returned', { version: theirs.version, on: true })
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/CANNOT_LOOK'])
  })
})

describe('when', () => {
  it('soon after a mail every five minutes, later every half hour, after three days no more; not while it is paused', async () => {
    const counted = async (minutes: number) => (mailbox.told.length = 0, (await look(minutes)).looked)
    expect(await counted(1)).toBe(1)
    expect(await counted(6)).toBe(1)
    // The newest mail went two hours ago, the last look was a moment ago.
    await rows(`UPDATE "EmailOutbound" SET "sentAt" = "sentAt" - interval '2 hours' WHERE "tenantId" = $1 AND "sentAt" IS NOT NULL`, [a.id])
    expect(await counted(1)).toBe(0)
    expect(await counted(31)).toBe(1)
    expect(await counted(4 * 24 * 60)).toBe(0)
    expect(mailbox.told).toEqual([])
    const { accountId, version } = await state()
    await stepUp(h, owner, ownerCode)
    expect((await owner.post(`/integrations/accounts/${accountId}/pause`, { version })).status).toBe(200)
    expect(await counted(0)).toBe(0)
    expect((await owner.post(`/integrations/accounts/${accountId}/resume`, { version: (await state()).version })).status).toBe(200)
  })
})

describe('the reading door does not open', () => {
  it('"not now" stops nothing by itself; the third time, one after the other, it does', async () => {
    const kept = async () => (await one(`SELECT settings->'returned' AS r FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [a.id])).r as Json
    await sent(['emil@customer.example'])
    const no = async (answer = 'NO [UNAVAILABLE] made up: a moment') => {
      mailbox.password = 'another'
      mailbox.signInRefusal = answer
      expect((await look()).looked).toBe(1)
      return [(await state()).returned.problem, (await kept()).noes]
    }
    expect(await no()).toEqual([null, 1])
    expect(await no()).toEqual([null, 2])
    // It lets us in and refuses its letters: one alone keeps its place and is no no; the next one refused too is one.
    const made = (id: string) => letter(returnedLetter({ mailId: `<by-hand-${id}@seed-a.example>`, address: 'x@customer.example' }))
    mailbox.reset([...mailbox.letters, made('8'), made('9')])
    mailbox.noAt = 'ALL'
    const before = await kept()
    for (const [times, noes] of [[1, 0], [2, 0], [3, 1], [4, 2]] as const) {
      await look()
      const after = await kept()
      expect([after.stuck?.times, after.noes, after.problem, after.uid, after.validity]).toEqual([times, noes, null, before.uid, before.validity])
    }
    // It answers again: counted anew, also when nothing came.
    mailbox.reset([])
    await look()
    expect((await kept()).noes).toBe(0)
    expect([await no(), await no(), await no()]).toEqual([[null, 1], [null, 2], ['NOT_NOW', 0]])
    expect((await look()).looked).toBe(0)
    expect((await rows(`SELECT 1 FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'RETURNS_STOPPED'`)).length).toBe(1)
    mailbox.reset([])
    await stepUp(h, owner, ownerCode)
    expect((await owner.put('/integrations/mailbox/returned', { version: (await state()).version, on: true })).body.state.mailbox.returned).toMatchObject({ on: true, problem: null })
  })

  it('is said once and not tried again; mails still go, and a person’s press tries it anew', async () => {
    const mail = await sent(['fina@customer.example'])
    mailbox.password = 'another'
    mailbox.signInRefusal = `NO [AUTHENTICATIONFAILED] ${SECRET}`
    logged.length = 0
    expect((await look()).looked).toBe(1)
    expect((await state()).returned).toMatchObject({ on: true, problem: 'WRONG_PASSWORD' })
    expect(JSON.stringify([logged, await rows(`SELECT * FROM "IntegrationCall" WHERE operation = 'mail.returned'`), await rows(`SELECT * FROM "AuditLog"`)])).not.toContain(SECRET)
    mailbox.told.length = 0
    expect((await look()).looked).toBe(0)
    expect(mailbox.told).toEqual([])

    const event = await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'RETURNS_STOPPED' ORDER BY "occurredAt" DESC, id DESC LIMIT 1`)
    await fanOut(system(), envelope(event))
    const bell = () => rows(`SELECT u.email, n."messageKey" AS key, n."doneAt" IS NOT NULL AS done FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."messageKey" = 'notifications.mailbox.returnsStopped'`)
    expect(await bell()).toEqual([{ email: 'olga.owner@back-a.example.com', key: 'notifications.mailbox.returnsStopped', done: false }])
    // Mails go all the same.
    expect((await owner.get('/integrations/mailbox')).body.status).toBe('WORKS')
    await sent(['gina@customer.example'])

    mailbox.password = KEY
    await stepUp(h, owner, ownerCode)
    await owner.put('/integrations/mailbox/returned', { version: (await state()).version, on: true })
    await fanOut(system(), envelope(await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'RETURNS_ON' ORDER BY "occurredAt" DESC, id DESC LIMIT 1`)))
    expect((await bell())[0]!.done).toBe(true)
    mailbox.reset([letter(returnedLetter({ mailId: mail.emailMessageId, address: 'fina@customer.example', code: '5.7.1' }))])
    mailbox.first = 900
    await look()
    expect(await mailOf(mail.id)).toMatchObject({ status: 'SENT', bounceKind: 'UNDETERMINED', lastError: 'came back 5.7.1' })
  })
})
