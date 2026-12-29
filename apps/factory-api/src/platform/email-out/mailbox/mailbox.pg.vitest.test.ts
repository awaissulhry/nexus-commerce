import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { OWN_MAILBOX_REPLY_DOMAIN, turnLimit } from '@nexus/factory-domain/email/mailbox'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { mailboxAdapter } from '../../../adapters/mailbox/mailbox'
import { MadeUpMailServer } from '../../../adapters/mailbox/testing'
import { headerOf, textOf } from '../../../adapters/ses/fake'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../auth/sessions/testing/harness'
import { GatewayCallFailed } from '../../gateway/gateway'
import { fanOut } from '../../notifications/fan-out'
import { systemContext } from '../../outbox/system'
import { useSecrets } from '../../secrets/service'
import { useThreadRecords, type RecordScope } from '../../threads/records'
import { deliverOutbound, emailSendHandler, NO_SENDER_ISSUE, threadMailBuilder } from '../outbound'
import { recordStop, runMailboxQueue } from './queue'

/**
 * The factory's own mailbox on the local stack, with the app's real routes and real sessions, a throwaway database (row-level
 * security and the guards are real) and a MADE-UP mail server on this machine: the account is LIVE, so everything but the road
 * outside is what a live server runs. No mail leaves this machine. `Quote` is a made-up record type with a party.
 */

type Json = Record<string, any>

let h: Harness
let server: MadeUpMailServer
let a: TestTenant
let b: TestTenant
let owner: Browser
let ownerCode: string
let sales: Browser
let ownerB: Browser
let ownerBCode: string
const partyA = newId()
const quoteA = newId()
const quoteB = newId()

const ADDRESS = 'orders@seed-a.example'
const KEY = 'abcdefghijklmnop'
const NEW_KEY = 'ponmlkjihgfedcba'
const LATER = { now: () => new Date(Date.now() + 11_000) }

const rows = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await rows<T>(sql, values))[0]!
const system = (tenantId = a.id): CommandCaller => callerFor(h.database, systemContext(tenantId, newId()))
const account = (tenantId = a.id) => one(`SELECT * FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [tenantId])
const mailOf = (id: string) => one(`SELECT * FROM "EmailOutbound" WHERE id = $1`, [id])
const state = async (browser = owner) => (await browser.get('/integrations/mailbox')).body as Json
const connect = (browser: Browser, body: Json = {}) => browser.post('/integrations/mailbox/connect', { service: 'GMAIL', address: ADDRESS, password: 'abcd efgh ijkl mnop', ...body })
const log = { info: () => undefined, warn: () => undefined, error: () => undefined }

/** Sends a mail from the quote's thread, as a person does; the mail's id. */
async function write(to: string, text = 'Hello from the thread.'): Promise<string> {
  const answer = await sales.post(`/threads/Quote/${quoteA}/emails`, { to: [to], subject: 'Your quote', body: text })
  expect(answer.status, JSON.stringify(answer.body)).toBe(201)
  return answer.body.email.id as string
}

/** The customer wrote back: their message in the conversation, and the mail it came with. */
async function answered(party: string, inReplyTo: string, references: string[] = []): Promise<string> {
  const [message, mail] = [newId(), newId()]
  const thread = await one(`SELECT id FROM "Thread" WHERE "recordType" = 'Party' AND "recordId" = $1`, [party])
  await rows(`INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", at, "createdAt") VALUES ($1, $2, $3, $4, 'INBOUND', 'PARTNER', 'EMAIL', 'PARTY', 'Made-up words', now(), now())`, [message, a.id, thread.id, party])
  // Written past the rules of the incoming mail (read, sorted): test data only.
  await rows(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO "InboundEmail" (id, "tenantId", "companyId", "accountId", "receiptId", "sesMessageId", "s3Bucket", "s3Key", "receivedAt", "fromAddress", subject, "inReplyTo", "referenceIds", "spfVerdict", "dkimVerdict", "dmarcVerdict", "spamVerdict", "virusVerdict", status, "threadId", "messageId")
    VALUES ('${mail}', '${a.id}', NULL, '${newId()}', '${newId()}', '${mail}', 'bucket', '${mail}', now(), 'two@customer.example', 'Re: Hello', '${inReplyTo}', ARRAY[${references.map((one) => `'${one}'`).join(', ')}]::text[], 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'MATCHED', '${thread.id}', '${message}');
  END $$`)
  return message
}

/** The smallest day whose papers may be so many. */
const limitFor = (papers: number): number => {
  let limit = 20
  while (turnLimit(limit, 'NORMAL') < papers) limit++
  return limit
}

/** A mail of the past that went, by its template: it only counts. */
async function wentBefore(templateKey: string, to: string, hoursAgo = 2): Promise<void> {
  const sample = await one(`SELECT "companyId", "identityId" FROM "EmailOutbound" WHERE "fromAddress" = $1 AND "tenantId" = $2 LIMIT 1`, [ADDRESS, a.id])
  const id = newId()
  await rows(`INSERT INTO "EmailOutbound" (id, "tenantId", "companyId", "identityId", "templateKey", locale, "fromAddress", "fromName", "to", subject, "emailMessageId", "queuedAt") VALUES ($1, $2, $3, $4, $5, 'en', $6, 'x', $7, 'x', $8, now() - make_interval(hours => $9))`, [id, a.id, sample.companyId, sample.identityId, templateKey, ADDRESS, [to], `<${id}@seed-a.example>`, hoursAgo])
  await rows(`UPDATE "EmailOutbound" SET status = 'SENDING', attempts = 1 WHERE id = $1`, [id])
  await rows(`UPDATE "EmailOutbound" SET status = 'SENT', "sentAt" = now() - make_interval(hours => $2) WHERE id = $1`, [id, hoursAgo])
}

/** A sign-in code somebody without a login asked for, sent at once: how it ended, and why. */
async function code(to: string): Promise<[string, string | null]> {
  const sample = await one(`SELECT "companyId", "identityId" FROM "EmailOutbound" WHERE "fromAddress" = $1 AND "tenantId" = $2 LIMIT 1`, [ADDRESS, a.id])
  const id = newId()
  await rows(`INSERT INTO "EmailOutbound" (id, "tenantId", "companyId", "identityId", "templateKey", locale, "fromAddress", "fromName", "to", subject, "emailMessageId", "queuedAt") VALUES ($1, $2, $3, $4, 'auth.portal_sign_in', 'en', $5, 'x', $6, 'x', $7, now())`, [id, a.id, sample.companyId, sample.identityId, ADDRESS, [to], `<${id}@seed-a.example>`])
  const outcome = await deliverOutbound(h.email, system(), id, { retry: false, build: async () => 'Subject: made up\r\n\r\nA code.' })
  return [outcome, (await mailOf(id)).failureCode as string | null]
}

/** A mail on the quote that carries a link kept nowhere, sent at once as its module does: how it ended, and why. */
async function withLink(to: string): Promise<[string, string | null]> {
  const id = await write(to, 'Your quote, with its link.')
  const outcome = await deliverOutbound(h.email, system(), id, { retry: false, clock: LATER, build: async () => 'Subject: made up\r\n\r\nA link.' })
  return [outcome, (await mailOf(id)).failureCode as string | null]
}

/** Runs the worker on the latest email.queued event of a mail. */
async function work(id: string, clock: { now(): Date } = LATER): Promise<void> {
  const row = await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.queued' AND subject = $1 ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [id])
  const event: EventEnvelope = { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: toUtcIso(row.occurredAt), payload: row.payload }
  await emailSendHandler(() => h.email, { clock }).handle(event, { caller: system(row.tenantId), attempt: 1 })
}

/** Runs the bell on the newest change of the mailbox of this kind: who heard what, and whether it is done. */
async function ring(change: string): Promise<[string, string, boolean][]> {
  const row = await one(`SELECT * FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = $1 AND "tenantId" = $2 ORDER BY id DESC LIMIT 1`, [change, a.id]) // by when it was really made: some tests move the clock
  await fanOut(system(), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: toUtcIso(row.occurredAt), payload: row.payload })
  const heard = await rows(`SELECT split_part(u.email, '@', 1) AS who, n."messageKey" AS key, n."doneAt" IS NOT NULL AS done FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."eventType" = 'email.mailbox_changed' ORDER BY n."createdAt", n.id`)
  return heard.map((entry) => [entry.who, entry.key, entry.done])
}

/** Everything the database holds, as text, but the sealed value itself: a key must be in none of it. */
async function everythingKept(): Promise<string> {
  const tables = ['IntegrationAccount', 'IntegrationCall', 'AuditLog', 'OutboxEvent', 'IdempotencyReceipt', 'EmailIdentity', 'EmailOutbound', 'SecretValue', 'Message']
  return (await Promise.all(tables.map((table) => rows<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "${table}" t`)))).flat().map((entry) => entry.row).join('\n')
}
const hides = (text: string, key: string) => {
  expect(text).not.toContain(key)
  expect(text).not.toContain('abcd efgh')
  expect(text).not.toContain(Buffer.from(key).toString('base64'))
  expect(text).not.toContain(Buffer.from(key).toString('hex'))
}

beforeAll(async () => {
  server = await MadeUpMailServer.start()
  h = await startHarness('email_mailbox', { mailbox: mailboxAdapter({ road: server.road(), visitMs: 3_000 }), mailboxMode: 'LIVE' })
  useSecrets(h.secrets)
  a = await addTenant(h, 'box-a', 2)
  b = await addTenant(h, 'box-b')
  const quotes = new Map([[quoteA, { companyId: a.companies[0]!.id, partyId: partyA }], [quoteB, { companyId: b.companies[0]!.id, partyId: newId() }]])
  useThreadRecords({
    Quote: async (client, id): Promise<RecordScope | null> => {
      const found = quotes.get(id)
      if (!found || !(await client.company.findUnique({ where: { id: found.companyId }, select: { id: true } }))) return null
      return { companyId: found.companyId, siteId: null, partyId: found.partyId }
    },
  })
  const person = async (tenant: TestTenant, name: string, role: string) => {
    const user = await addUser(h, tenant, { email: `${name}@${tenant.slug}.example.com`, role })
    const browser = new Browser(h.app)
    await browser.signIn(tenant.slug, user.email, user.password)
    return { browser, code: await enrolTotp(h, browser) }
  }
  ;({ browser: owner, code: ownerCode } = await person(a, 'olga.owner', 'owner'))
  ;({ browser: sales } = await person(a, 'sara.sales', 'sales'))
  ;({ browser: ownerB, code: ownerBCode } = await person(b, 'otto.owner', 'owner'))
}, 120_000)

afterAll(async () => {
  useThreadRecords(undefined)
  useSecrets(undefined)
  await h?.close()
  await server?.stop()
}, 60_000)

describe('connecting', () => {
  it('is for who keeps every connection, with a fresh code; before it, no mail goes and nobody says it did', async () => {
    expect(await state()).toMatchObject({ status: 'NOT_CONNECTED', canManage: true, mode: 'LIVE', mailbox: null, queue: null })
    expect((await connect(sales)).status).toBe(403)
    const refused = await connect(owner)
    expect([refused.status, refused.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
    expect(server.tries).toBe(0)
    const unsent = await sales.post(`/threads/Quote/${quoteA}/emails`, { to: ['ada@customer.example'], subject: 'Your quote', body: 'Hello.' })
    expect(unsent.status).toBe(400)
    expect(unsent.body.error.issues.map((issue: Json) => issue.path)).toContain(NO_SENDER_ISSUE)
  })

  it('says what the mail service said to a wrong key, and keeps nothing of it', async () => {
    await stepUp(h, owner, ownerCode)
    server.reset({ password: 'another-key' })
    const tried = await connect(owner)
    expect(tried.status, JSON.stringify(tried.body)).toBe(200)
    expect(tried.body).toMatchObject({ test: null, problem: 'WRONG_PASSWORD', state: { status: 'NOT_CONNECTED', mailbox: null } })
    expect(await account()).toMatchObject({ status: 'DISABLED', credentialsSecretId: null })
    expect(await rows(`SELECT id FROM "SecretValue" WHERE "tenantId" = $1 AND purpose = 'integration.credentials'`, [a.id])).toEqual([])
    expect(await rows(`SELECT id FROM "EmailIdentity" WHERE "replyDomain" = $1`, [OWN_MAILBOX_REPLY_DOMAIN])).toEqual([])
    server.reset({ signInRefusal: '534-5.7.9 Application-specific password required.\r\n534 5.7.9 made-up - msmtp', password: null })
    expect((await connect(owner, { password: 'MyNormalPassword1' })).body.problem).toBe('NEEDS_APP_PASSWORD')
    expect(await everythingKept()).not.toContain('MyNormalPassword1')
    for (const body of [{ address: 'orders' }, { password: '   ' }, { service: 'OTHER', host: '10.0.0.5' }, { service: 'OTHER', host: 'mail.seed-a.example', port: 25 }]) expect((await connect(owner, body)).status, JSON.stringify(body)).toBe(400)
    hides(await everythingKept(), KEY)
  })

  it('sends one test mail to the person, then keeps the key locked and gives every company its sender', async () => {
    server.reset()
    const done = await connect(owner)
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body).toMatchObject({ test: { to: 'olga.owner@box-a.example.com' }, problem: null, gone: 0, state: { status: 'WORKS', mailbox: { service: 'GMAIL', address: ADDRESS, host: 'smtp.gmail.com', port: 465, mode: 'LIVE', problem: null }, queue: { used: 0, dailyLimit: 500, dailyMost: 2_000, keptFrom: 380, waiting: null } } })
    expect(JSON.stringify(done.body)).not.toContain('assword')
    expect(server.taken).toHaveLength(1)
    const [test] = server.taken
    expect([test!.from, test!.to]).toEqual([ADDRESS, ['olga.owner@box-a.example.com']])
    expect(headerOf(test!.raw, 'From')).toBe(`"Test company C1" <${ADDRESS}>`)
    hides(await everythingKept(), KEY)

    const kept = await account()
    expect(kept).toMatchObject({ status: 'ACTIVE', companyId: null, label: ADDRESS })
    expect(kept.credentialsSecretId).toEqual(expect.any(String))
    const identities = await rows(`SELECT c.code, i.* FROM "EmailIdentity" i JOIN "Company" c ON c.id = i."companyId" WHERE i."accountId" = $1 ORDER BY c.code`, [kept.id])
    expect(identities.map((row) => [row.code, row.kind, row.fromAddress, row.displayName, row.displayNamePolicy, row.isDefault, row.verificationStatus])).toEqual([
      ['C1', 'CONVERSATION', ADDRESS, 'Test company C1', 'COMPANY', true, 'SUCCESS'],
      ['C2', 'CONVERSATION', ADDRESS, 'Test company C2', 'COMPANY', true, 'SUCCESS'],
    ])
    // The sender that was there before steps back while the mailbox is connected.
    expect(await rows(`SELECT i."isDefault" FROM "EmailIdentity" i JOIN "IntegrationAccount" k ON k.id = i."accountId" WHERE i."tenantId" = $1 AND k.provider = 'SES'`, [a.id])).toEqual([{ isDefault: false }])
    // The connections list shows it like any other: whether a key is saved, never the key.
    const listed = (await owner.get('/integrations/accounts')).body.accounts.find((row: Json) => row.provider === 'MAILBOX')
    expect(listed).toMatchObject({ code: 'mailbox', credentials: { saved: true } })
  })

  it('keeps the mailbox that works when a new try does not', async () => {
    server.reset({ password: KEY })
    const tried = await connect(owner, { address: 'sales@seed-a.example', password: 'wrongwrongwrongw' })
    expect(tried.body).toMatchObject({ problem: 'WRONG_PASSWORD', state: { status: 'WORKS', mailbox: { address: ADDRESS } } })
    expect((await account()).status).toBe('ACTIVE')
  })
})

describe('mails through the mailbox', () => {
  it('leave with the company as the name and the mailbox as the address; an answer comes to the mailbox', async () => {
    server.reset()
    const id = await write('ada@customer.example', 'Here is your quote.')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'SENT', fromAddress: ADDRESS, fromName: 'Test company C1', sesMessageId: `smtp-${id}`, waitingFor: null, failureCode: null })
    const [mail] = server.taken
    expect(mail!.to).toEqual(['ada@customer.example'])
    expect(headerOf(mail!.raw, 'From')).toBe(`"Test company C1" <${ADDRESS}>`)
    expect(headerOf(mail!.raw, 'Reply-To')).toBeNull()
    expect(textOf(mail!.raw)).toContain('Here is your quote.')
    const call = await one(`SELECT to_jsonb(c)::text AS row FROM "IntegrationCall" c WHERE provider = 'MAILBOX' AND operation = 'mail.send'`)
    expect(call.row).not.toMatch(/customer\.example|seed-a\.example/)
    expect((await state()).queue.used).toBe(1)
  })

  it('to a customer that all companies share leave from the company the person works in now, the one the page names', async () => {
    const party = newId()
    await rows(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, NULL, 'CLI-ALL', 'ORGANISATION', 'Seed For All', '{CUSTOMER}')`, [party, a.id])
    const write = (company?: string) => owner.post(`/threads/Party/${party}/emails`, { to: ['all@customer.example'], subject: 'Hello', body: 'From the chat.' }, company ? { headers: { 'x-factory-company': company } } : {})
    for (const [index, name] of [[0, 'Test company C1'], [1, 'Test company C2']] as const) {
      const company = a.companies[index]!.id
      const answer = await write(company)
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      expect(await mailOf(answer.body.email.id)).toMatchObject({ fromAddress: ADDRESS, fromName: name })
      // What the box says before the press is where it goes from.
      expect((await owner.get('/shell/notices', { headers: { 'x-factory-company': company } })).body.mail).toMatchObject({ ready: true, from: ADDRESS })
    }
    // A company of another factory is none of theirs.
    expect((await write(b.companies[0]!.id)).status).toBeGreaterThanOrEqual(400)
  })

  it('of such a customer go only in the name of a company where the person may send, with its own papers, and an answer goes on in the name it began with', async () => {
    const party = newId()
    await rows(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, NULL, 'CLI-TWO', 'ORGANISATION', 'Seed For Two', '{CUSTOMER}')`, [party, a.id])
    const [first, second] = [a.companies[0]!.id, a.companies[1]!.id]
    // Sells for the first company, and only counts the stock of the second.
    const user = await addUser(h, a, { email: 'tina.two@example.com' })
    for (const [role, company] of [['sales', first], ['warehouse', second]] as const)
      await rows(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "validFrom", "updatedAt") SELECT $1, $2, $3, id, false, ARRAY[$4]::uuid[], $5, now() FROM "Role" WHERE "tenantId" = $2 AND key = $6`, [newId(), a.id, user.id, company, new Date(h.clock.now().getTime() - 60_000), role])
    const tina = new Browser(h.app)
    await tina.signIn(a.slug, user.email, user.password)
    await enrolTotp(h, tina)
    const at = (company: string) => ({ headers: { 'x-factory-company': company } })
    const write = (browser: Browser, company: string, more: Json = {}) => browser.post(`/threads/Party/${party}/emails`, { to: ['two@customer.example'], subject: 'Hello', body: 'From the chat.', ...more }, at(company))
    const count = async () => (await one(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "recordId" = $1`, [party])).n as number

    expect((await write(tina, first)).status).toBe(201)
    const refused = await write(tina, second)
    expect([refused.status, refused.body.error.issues]).toMatchObject([403, [{ path: 'refusal/NOT_THIS_COMPANY', message: expect.stringMatching(/^This mail goes in the name of Test company C2, and your role may not send mail for it\. Who may: .*olga owner.*\.$/) }]])
    // Named by hand is no way round it.
    const other = await one(`SELECT id FROM "EmailIdentity" WHERE "companyId" = $1 AND kind = 'CONVERSATION' AND "isDefault"`, [second])
    expect((await write(tina, first, { identityId: other.id })).status).toBe(403)
    expect(await count()).toBe(1)
// The page says the same before the press, with who may.
    const says = async (browser: Browser, company: string) => (await browser.get(`/threads/Party/${party}/emails`, at(company))).body as Json
    expect((await says(tina, first)).companies).toEqual([{ id: first, name: 'Test company C1', from: ADDRESS, mayWrite: true, who: [] }])
    expect((await says(tina, second)).companies[0]).toEqual({ id: second, name: 'Test company C2', from: ADDRESS, mayWrite: false, who: expect.arrayContaining(['olga owner']) })

    // A paper of each company, both shared with this customer.
    const store = newId()
    await rows(`INSERT INTO "IntegrationAccount" (id, "tenantId", "companyId", provider, code, label, mode) VALUES ($1, $2, NULL, 'R2', 'papers', 'papers', 'FAKE')`, [store, a.id])
    const paper = async (company: string | null, name: string) => {
      const id = newId()
await rows(`INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "updatedAt") VALUES ($1, $2, $3, 'Party', $4, 'ATTACHMENT', $5, 'application/pdf', 1200, repeat('0', 64), $6, $7, 'AVAILABLE', '{OFFICE,PARTNER}', $4, now(), now())`, [id, a.id, company, party, name, store, `t/${a.id}/c/${company ?? 'shared'}/2026/${id}`])
      return id
    }
    const [paperOne, paperTwo, paperOfAll] = [await paper(first, 'one.pdf'), await paper(second, 'two.pdf'), await paper(null, 'all.pdf')]
    const wrong = await write(owner, first, { attachments: [paperOne, paperTwo] })
    expect([wrong.status, wrong.body.error.issues.map((issue: Json) => issue.path)], JSON.stringify(wrong.body)).toEqual([409, ['refusal/OTHER_COMPANY_PAPER', 'body/attachments/1']])
    expect(wrong.body.error.message).toBe('This is a paper of Test company C2, and the mail goes from Test company C1. Open the customer under Test company C2 to send it.')
    expect(await count()).toBe(1)
    expect((await write(owner, first, { attachments: [paperOne, paperOfAll] })).status).toBe(201)
    const fromTwo = await write(owner, second, { attachments: [paperTwo] })
    expect(fromTwo.status).toBe(201)

    // An answer to the second company's mail, or its correction, stays the second company's, whatever page is open.
    const sentByTwo = await write(owner, second)
    await work(sentByTwo.body.email.id)
    expect((await mailOf(sentByTwo.body.email.id)).status).toBe('SENT')
    for (const link of ['replyToMessageId', 'correctsMessageId']) {
      const answer = await write(owner, first, { [link]: sentByTwo.body.messageId })
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      expect(await mailOf(answer.body.email.id)).toMatchObject({ companyId: second, fromName: 'Test company C2' })
    }
    expect((await write(tina, first, { replyToMessageId: sentByTwo.body.messageId })).status).toBe(403)

    // The customer answers it: "Answer" on the first company's page leaves from the second, and the page says so before.
    const customer = await answered(party, (await mailOf(sentByTwo.body.email.id)).emailMessageId)
    const named = await says(owner, first)
    expect(named.goesOn).toContainEqual({ messageId: customer, companyId: second })
    expect(named.companies.map((one: Json) => one.id)).toEqual([first, second])
    const reply = await write(owner, first, { replyToMessageId: customer })
    expect(reply.status, JSON.stringify(reply.body)).toBe(201)
    expect(await mailOf(reply.body.email.id)).toMatchObject({ companyId: second, fromName: 'Test company C2' })
    expect((await write(tina, first, { replyToMessageId: customer })).body.error.issues[0].path).toBe('refusal/NOT_THIS_COMPANY')
    // A paper of the first one does not go with it.
    expect((await write(owner, first, { replyToMessageId: customer, attachments: [paperOne] })).status).toBe(409)
    // An answer to a mail nobody knows: the page's company, as before. One that names ours only further back: ours.
    const [unknown, chain] = [await answered(party, '<somebody-1@mail.example>'), await answered(party, '<somebody-2@mail.example>', [(await mailOf(sentByTwo.body.email.id)).emailMessageId, '<somebody-1@mail.example>'])]
    expect((await says(owner, first)).goesOn.filter((one: Json) => [unknown, chain].includes(one.messageId))).toEqual([{ messageId: chain, companyId: second }])
    expect(await mailOf((await write(owner, first, { replyToMessageId: unknown })).body.email.id)).toMatchObject({ companyId: first })
    // An order has a company of its own: nothing to say.
    expect((await owner.get(`/threads/Quote/${quoteA}/emails`)).body).toMatchObject({ goesOn: [], companies: [] })
  })

  it('carry invitations too', async () => {
    server.reset()
    const invited = await owner.post('/auth/invitations', { email: 'Nina.New@example.com', displayName: 'Nina New' })
    expect(invited.status, JSON.stringify(invited.body)).toBe(200)
    expect(server.taken.map((mail) => [mail.from, mail.to])).toEqual([[ADDRESS, ['nina.new@example.com']]])
  })

  it('of an invitation stay readable in this mailbox, so the link alone opens nothing: the office tells a code, and five wrong ones end it', async () => {
    server.reset()
    const press = () => owner.post('/auth/invitations', { email: 'cora.code@example.com', displayName: 'Cora Code' }, { headers: { 'idempotency-key': 'cora-code-1' } })
    const invited = await press()
    // The answer lost on its way: the same press says so, and shows no code a second time.
    expect((await press()).body).toEqual({ invitation: invited.body.invitation, delivery: 'already_sent', codeGone: true })
    expect(invited.body).toMatchObject({ delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    const { code: told } = invited.body as { code: string }
    const linkOf = () => /#token=([^\s"<&]+)/.exec(textOf(server.taken.at(-1)!.raw))![1]!
    const first = decodeURIComponent(linkOf())
    expect(textOf(server.taken.at(-1)!.raw)).not.toContain(told)
    const guest = () => new Browser(h.app)
    const accept = async (token: string, code?: string) => {
      const browser = guest()
      await browser.get('/auth/csrf')
      return browser.post('/auth/invitations/accept', { token, password: 'quiet-harbour-lantern-58', ...(code ? { code } : {}) })
    }
    expect((await guest().post('/auth/invitations/preview', { token: first })).body).toMatchObject({ email: 'cora.code@example.com', asksCode: true })
    const without = await accept(first)
    expect([without.status, without.body.error.issues[0].path]).toEqual([400, 'code'])
    const wrong = told === '000001' ? '000002' : '000001'
    const ended = () => rows(`SELECT * FROM "OutboxEvent" WHERE type = 'user.code_tries_ended'`)
    for (let turn = 0; turn < 5; turn++) {
      expect(await ended(), `before try ${turn + 1}`).toEqual([])
      expect((await accept(first, wrong)).status).toBe(400)
    }
    // The best sign that somebody else reads the mail: who invited hears it, once.
    const [event, ...more] = await ended()
    expect([event!.payload, more]).toEqual([{ userId: invited.body.invitation.userId, link: 'INVITATION', linkId: invited.body.invitation.id }, []])
    await fanOut(system(), { eventId: event!.id, type: event!.type, version: event!.version, context: event!.context, tenantId: event!.tenantId, companyId: null, siteId: null, subject: event!.subject, correlationId: event!.correlationId, causationId: event!.causationId, source: event!.source, occurredAt: toUtcIso(event!.occurredAt), payload: event!.payload })
    expect(await rows(`SELECT u.email, n."messageKey" AS key, n.params FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."eventId" = $1`, [event!.id])).toEqual([{ email: 'olga.owner@box-a.example.com', key: 'notifications.logins.codeTries', params: { title: 'Cora Code' } }])
    // Over: the right code opens it no more, and the page says it is no link.
    const over = await accept(first, told)
    expect([over.status, over.body.error.message]).toEqual([404, 'This invitation is not valid or has expired. Ask for a new one.'])
    expect(await ended()).toHaveLength(1)
    expect((await guest().post('/auth/invitations/preview', { token: first })).status).toBe(404)
    // Once more by mail: a new link and a new code.
    const again = await owner.post(`/auth/invitations/${invited.body.invitation.id}/again`, {})
    expect(again.body, JSON.stringify(again.body)).toMatchObject({ delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    const joined = await accept(decodeURIComponent(linkOf()), again.body.code)
    expect(joined.status, JSON.stringify(joined.body)).toBe(200)
    // A mail the service did not take is never called sent, and no code is told for it.
    server.reset({ afterMail: '550 5.7.1 Not this one.' })
    const lost = await owner.post('/auth/invitations', { email: 'lena.lost@example.com', displayName: 'Lena Lost' })
    expect([lost.body.delivery, 'code' in lost.body]).toEqual(['not_sent', false])
    server.reset()
    const lostMail = async () => ((await owner.get('/email/delivery?notGone=true')).body.mails as Json[]).filter((mail) => mail.kind === 'SIGN_IN').map((mail) => [mail.code, mail.again, mail.anew])
    expect(await lostMail()).toEqual([['MAIL_REFUSED', 'NEW_LINK', false]])
    // Invited again, it goes: no other link is asked for.
    expect((await owner.post('/auth/invitations', { email: 'lena.lost@example.com', displayName: 'Lena Lost' })).body).toMatchObject({ delivery: 'sent', code: expect.any(String) })
    expect(await lostMail()).toEqual([['MAIL_REFUSED', null, true]])
    // The codes stand nowhere: no audit, receipt, event or row holds one.
    for (const table of ['AuditLog', 'IdempotencyReceipt', 'OutboxEvent', 'Invitation', 'EmailOutbound'])
      for (const code of [told, again.body.code as string]) expect((await one(`SELECT count(*)::int AS n FROM "${table}" t WHERE to_jsonb(t)::text LIKE '%"' || $1 || '"%'`, [code])).n, `${table} ${code}`).toBe(0)
  })

  it('never let somebody who reads this mailbox in with "Forgot password": without an authenticator no link goes, the office gives one with a code', async () => {
    server.reset()
    const plan = await addUser(h, a, { email: 'paula.plan@box-a.example.com', role: 'planner' })
    const olga = await one(`SELECT id FROM "User" WHERE email = 'olga.owner@box-a.example.com'`)
    /** Asks for a new password as anybody can; the mails that went for it. */
    const forgot = async (email: string) => {
      const [guest, before] = [new Browser(h.app), server.taken.length]
      await guest.get('/auth/csrf')
      expect((await guest.post('/auth/office/password/reset-request', { tenant: a.slug, email })).body).toEqual({ status: 'requested' })
      await h.app.officeAuth!.settled()
      return server.taken.slice(before).map((mail) => mail.to)
    }
    expect(await forgot(plan.email)).toEqual([])
    // Who has an authenticator is asked for it at the sign-in: the link goes as ever.
    expect(await forgot('sara.sales@box-a.example.com')).toEqual([['sara.sales@box-a.example.com']])

    // The office helps: a link by mail, and a code beside it. The link alone sets no password.
    const press = () => owner.post(`/auth/users/${plan.id}/sign-in-link`, {}, { headers: { 'idempotency-key': 'paula-link-1' } })
    const made = await press()
    // The same press again (its answer was lost): the code is not shown twice, and it is said.
    const repeat = (await press()).body
    expect([repeat.delivery, repeat.codeGone, repeat.code]).toEqual(['already_sent', true, undefined])
    expect(made.body, JSON.stringify(made.body)).toMatchObject({ delivery: 'sent', code: expect.stringMatching(/^\d{6}$/) })
    const text = textOf(server.taken.at(-1)!.raw)
    expect(text).not.toContain(made.body.code)
    const token = decodeURIComponent(/#token=([^\s"<&]+)/.exec(text)![1]!)
    const confirm = async (body: Json) => {
      const guest = new Browser(h.app)
      await guest.get('/auth/csrf')
      return guest.post('/auth/office/password/reset', { token, password: 'quiet-harbour-lantern-58', ...body })
    }
    const alone = await confirm({})
    expect([alone.status, alone.body.error.issues[0].path]).toEqual([400, 'code'])
    expect((await confirm({ code: made.body.code })).body).toEqual({ status: 'password_set' })
    // A password set by a link: the person reads it, and so does the Owner.
    const event = await one(`SELECT * FROM "OutboxEvent" WHERE type = 'user.password_by_link'`)
    expect(event.payload).toEqual({ userId: plan.id })
    await fanOut(system(), { eventId: event.id, type: event.type, version: event.version, context: event.context, tenantId: event.tenantId, companyId: null, siteId: null, subject: event.subject, correlationId: event.correlationId, causationId: event.causationId, source: event.source, occurredAt: toUtcIso(event.occurredAt), payload: event.payload })
    expect((await rows(`SELECT u.email, n."messageKey" AS key FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."eventId" = $1 ORDER BY u.email`, [event.id])).map((row) => [row.email, row.key])).toEqual([
      ['olga.owner@box-a.example.com', 'notifications.logins.passwordByLink'],
      [plan.email, 'notifications.logins.passwordByLinkMine'],
    ])
    const sara = await one(`SELECT id FROM "User" WHERE email = 'sara.sales@box-a.example.com'`)
    expect('code' in (await owner.post(`/auth/users/${sara.id}/sign-in-link`, {})).body).toBe(false)

    // The last Owner is never locked out: nobody could give them a link, so it goes by mail also without an authenticator.
    const [kept] = await rows(`SELECT "totpSecretEnc" AS secret, "totpConfirmedAt" AS at FROM "User" WHERE id = $1`, [olga.id])
    const phone = (id: string, on: boolean) => rows(`UPDATE "User" SET "totpSecretEnc" = $2, "totpConfirmedAt" = $3 WHERE id = $1`, [id, on ? kept!.secret : null, on ? kept!.at : null])
    await phone(olga.id, false)
    expect(await forgot('olga.owner@box-a.example.com')).toEqual([['olga.owner@box-a.example.com']])
    // Another Owner who can help is there: then they do.
    const second = await addUser(h, a, { email: 'omar.owner@box-a.example.com', role: 'owner' })
    const again = async () => (await rows(`UPDATE "PasswordReset" SET "usedAt" = now() WHERE "userId" = $1 AND "usedAt" IS NULL`, [olga.id]), forgot('olga.owner@box-a.example.com'))
    expect(await again()).toEqual([['olga.owner@box-a.example.com']]) // no: this Owner has no authenticator, so no fresh code
    await phone(second.id, true)
    expect(await again()).toEqual([])
    await phone(olga.id, true)
    expect(await again()).toEqual([['olga.owner@box-a.example.com']])
    await rows(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY($1::uuid[])`, [[second.id, plan.id]])
    // The day's count of the tests below begins without these mails.
    await rows(`UPDATE "EmailOutbound" SET "sentAt" = "sentAt" - interval '2 days' WHERE "templateKey" = 'auth.password_reset'`)
  })

  it('that one address refuses do not go, and are sent again as they were', async () => {
    server.reset({ refuse: { 'bea@customer.example': '550 5.1.1 The account does not exist.' } })
    const id = await write('bea@customer.example', 'The same words.')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'ADDRESS_REFUSED', textKept: true })
    const list = (await owner.get('/email/delivery?notGone=true')).body
    expect(list.mails.filter((mail: Json) => mail.kind === 'RECORD').map((mail: Json) => [mail.id, mail.code, mail.again])).toEqual([[id, 'ADDRESS_REFUSED', 'SEND']])
    expect(list.notGone).toBe(1)
    server.reset()
    expect((await owner.post(`/email/delivery/${id}/again`, {})).body).toEqual({ id, from: ADDRESS })
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'SENT', failureCode: null, failedAt: null })
    expect(textOf(server.taken[0]!.raw)).toContain('The same words.')
    expect((await owner.post(`/email/delivery/${id}/again`, {})).status).toBe(409) // it went: never twice
  })

  it('that carried a link kept nowhere are never sent again as they were: their page makes a new link', async () => {
    server.reset({ refuse: { 'bea@customer.example': '550 5.1.1 The account does not exist.' } })
    const id = await write('bea@customer.example', 'The button is in the mail.')
    // Sent in the process, once, as every mail with a link is (quotes, purchase orders, one-off links).
    expect(await deliverOutbound(h.email, system(), id, { retry: false, clock: LATER, build: threadMailBuilder(h.email, system(), LATER) })).toBe('failed')
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'ADDRESS_REFUSED', textKept: false })
    const row = (await owner.get('/email/delivery?notGone=true')).body.mails.find((mail: Json) => mail.id === id)
    expect(row).toMatchObject({ again: null })
    const refused = await owner.post(`/email/delivery/${id}/again`, {})
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/TEXT_NOT_KEPT'])
    await expect(rows(`UPDATE "EmailOutbound" SET status = 'QUEUED', "failedAt" = NULL, "failureCode" = NULL WHERE id = $1`, [id])).rejects.toThrow(/kept nowhere/)
  })

  it('that may have gone are not tried again by themselves, and only sent again by somebody who read it', async () => {
    server.reset({ afterMail: null })
    const id = await write('carla@customer.example')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_SURE' })
    const refused = await owner.post(`/email/delivery/${id}/again`, {})
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/MAY_ARRIVE_TWICE'])
    server.reset()
    expect((await owner.post(`/email/delivery/${id}/again`, { twice: true })).status).toBe(200)
    await work(id)
    expect((await mailOf(id)).status).toBe('SENT')
  })

  it('that the mail service had in its hands when our own wait ended are not sure, and not tried again by themselves', async () => {
    server.reset()
    const id = await write('carla@customer.example', 'Our wait ended.')
    const silent = { ...h.email, mail: { ...h.email.mail, send: async () => Promise.reject(new GatewayCallFailed('timeout', 'made up: no answer', true, null, 1)) } }
    expect(await deliverOutbound(silent, system(), id, { retry: true, clock: LATER, build: threadMailBuilder(h.email, system(), LATER) })).toBe('failed')
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_SURE', textKept: true, waitingFor: null })
    expect((await state()).status).toBe('WORKS') // it says nothing about the mailbox itself
    const refused = await owner.post(`/email/delivery/${id}/again`, {})
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/MAY_ARRIVE_TWICE'])
  })

  it('that went are never said not to have gone, when only our own note of it fails', async () => {
    server.reset()
    // Our database refuses the note "it went", every time.
    await rows(`CREATE FUNCTION made_up_no_note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made up: the note is refused'; END $$`)
    await rows(`CREATE TRIGGER made_up_no_note BEFORE UPDATE ON "EmailOutbound" FOR EACH ROW WHEN (NEW.status = 'SENT') EXECUTE FUNCTION made_up_no_note()`)
    const id = await write('erik@customer.example', 'It went.')
    try {
      await work(id)
    } finally {
      await rows(`DROP TRIGGER made_up_no_note ON "EmailOutbound"`)
      await rows(`DROP FUNCTION made_up_no_note()`)
    }
    expect(server.taken.map((mail) => mail.to)).toEqual([['erik@customer.example']])
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_SURE', textKept: true })
    // It is not sent a second time by itself, and by a person only when they read that it may arrive twice.
    await work(id)
    const refused = await owner.post(`/email/delivery/${id}/again`, {})
    expect([refused.status, refused.body.error.issues[0].path, server.taken.length]).toEqual([409, 'refusal/MAY_ARRIVE_TWICE', 1])
  })

  it('whose sending never ended (the worker died) are not sure, not lost, and not given a second time', async () => {
    server.reset()
    const [seen, back] = [await write('erik@customer.example', 'The worker died.'), await write('erik@customer.example', 'And its job came back.')]
    for (const id of [seen, back]) await rows(`UPDATE "EmailOutbound" SET status = 'SENDING', attempts = 1, "claimedUntil" = now() - interval '3 minutes' WHERE id = $1`, [id])
    await work(back) // the queue gives the job to another worker, later
    expect(await mailOf(back)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_SURE', textKept: true })
    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ lapsed: 1, failed: 0 }) // the other one, whose job never came back
    expect(await mailOf(seen)).toMatchObject({ status: 'FAILED', failureCode: 'NOT_SURE', claimedUntil: null, textKept: true })
    expect(server.taken).toEqual([])
    expect((await owner.get('/email/delivery?notGone=true')).body.mails.filter((mail: Json) => [seen, back].includes(mail.id)).map((mail: Json) => [mail.code, mail.again])).toEqual([['NOT_SURE', 'SEND'], ['NOT_SURE', 'SEND']])
  })

  it('never go to a blocked address', async () => {
    await rows(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES ($1, $2, 'dario@customer.example', 'MANUAL', now())`, [newId(), a.id])
    const answer = await sales.post(`/threads/Quote/${quoteA}/emails`, { to: ['dario@customer.example'], subject: 'x', body: 'Hello.' })
    expect(answer.status).toBe(400)
  })
})

describe('waiting', () => {
  it('for a paused mailbox: what was written before waits, new mail is not taken as sent; Go on lets it go', async () => {
    server.reset()
    const id = await write('ada@customer.example', 'Before the pause.')
    const { id: accountId, version } = await account()
    const paused = await owner.post(`/integrations/accounts/${accountId}/pause`, { version })
    expect(paused.status, JSON.stringify(paused.body)).toBe(200)
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'PAUSED', attempts: 0 })
    expect(await state()).toMatchObject({ status: 'PAUSED', queue: { waiting: { count: 1, for: 'PAUSED', nextAt: null } } })
    expect((await sales.post(`/threads/Quote/${quoteA}/emails`, { to: ['ada@customer.example'], subject: 'x', body: 'Hello.' })).body.error.issues[0].path).toBe(NO_SENDER_ISSUE)
    expect((await connect(owner)).status).toBe(409)
    expect(server.taken).toEqual([])
    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ gone: 0, ended: 0, failed: 0 })
    const on = await owner.post(`/integrations/accounts/${accountId}/resume`, { version: paused.body.account.version })
    expect(on.status).toBe(200)
    await work(id)
    expect([(await mailOf(id)).status, server.taken.length]).toEqual(['SENT', 1])
    expect((await state()).status).toBe('WORKS')
  })

  it('for a key the mail service no longer takes: the mailbox stops, says so, and goes on when it is connected again', async () => {
    server.reset({ password: NEW_KEY })
    const id = await write('ada@customer.example', 'After the key changed.')
    const second = await write('bea@customer.example')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'SIGN_IN' })
    await work(second)
    expect(server.tries).toBe(1) // the second mail did not even try: a key that is refused is not hammered
    const stopped = await state()
    expect(stopped).toMatchObject({ status: 'STOPPED', mailbox: { problem: { code: 'WRONG_PASSWORD' } }, queue: { waiting: { count: 2, for: 'SIGN_IN' } } })
    expect((await sales.post(`/threads/Quote/${quoteA}/emails`, { to: ['ada@customer.example'], subject: 'x', body: 'Hello.' })).body.error.issues[0].path).toBe(NO_SENDER_ISSUE)
    // Who manages the connections hears it at once, once, and finds it on Today until it is repaired; nobody else does.
    expect(await ring('STOPPED')).toEqual([['olga.owner', 'notifications.mailbox.stopped', false]])
    const onToday = async (browser: Browser) => { const answer = await browser.get('/home/today?kind=MAIL_STOPPED'); if (answer.status !== 200) console.log('TODAY', answer.status, JSON.stringify(answer.body)); return answer.body }
    expect((await onToday(owner)).items).toMatchObject([{ kind: 'MAIL_STOPPED', state: 'SIGN_IN', severity: 'HIGH', record: { type: 'Mailbox', label: ADDRESS } }])
    expect((await onToday(sales)).items).toEqual([])
    expect((await onToday(ownerB)).items).toEqual([])
    await stepUp(h, owner, ownerCode)
    const old = (await account()).credentialsSecretId
    const again = await connect(owner, { password: NEW_KEY })
    expect(again.body).toMatchObject({ problem: null, gone: 2, state: { status: 'WORKS' } })
    expect(await ring('CONNECTED')).toEqual([['olga.owner', 'notifications.mailbox.stopped', true]]) // done: nobody has to press it away
    expect((await onToday(owner)).items).toEqual([])
    expect(await rows(`SELECT id FROM "SecretValue" WHERE id = $1`, [old])).toEqual([]) // the old key is gone for good
    await work(id)
    await work(second)
    expect(server.taken.slice(1).map((mail) => mail.to[0]).sort()).toEqual(['ada@customer.example', 'bea@customer.example'])
    hides(await everythingKept(), NEW_KEY)
  })

  it("for the day's mails: normal mails wait, invitations still go, and the oldest goes when the day has room", async () => {
    server.reset({ password: NEW_KEY })
    const { version } = await account()
    const used = (await state()).queue.used as number
    const limit = limitFor(used)
    expect((await owner.put('/integrations/mailbox/limit', { version, dailyLimit: limit })).status).toBe(200)
    // Mails of earlier today, up to where the rest of the day is kept for invitations.
    const sample = await one(`SELECT "companyId", "identityId" FROM "EmailOutbound" WHERE "fromAddress" = $1 LIMIT 1`, [ADDRESS])
    for (let n = used; n < turnLimit(limit, 'NORMAL'); n++) {
      const id = newId()
      await rows(`INSERT INTO "EmailOutbound" (id, "tenantId", "companyId", "identityId", "templateKey", locale, "fromAddress", "fromName", "to", subject, "emailMessageId", "queuedAt") VALUES ($1, $2, $3, $4, 'auth.invitation', 'en', $5, 'x', '{x@customer.example}', 'x', $6, now() - interval '2 hours')`, [id, a.id, sample.companyId, sample.identityId, ADDRESS, `<${id}@seed-a.example>`])
      await rows(`UPDATE "EmailOutbound" SET status = 'SENDING', attempts = 1 WHERE id = $1`, [id])
      await rows(`UPDATE "EmailOutbound" SET status = 'SENT', "sentAt" = now() - interval '2 hours' WHERE id = $1`, [id])
    }
    const id = await write('ada@customer.example', 'For tomorrow.')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT', attempts: 0 })
    const full = await state()
    expect(full).toMatchObject({ status: 'WORKS', queue: { waiting: { count: 1, for: 'DAILY_LIMIT' } } })
    // Said once a day, however many wait.
    await work(await write('bea@customer.example', 'For tomorrow too.'))
    expect(await rows(`SELECT id FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'LIMIT'`)).toHaveLength(1)
    expect((await ring('LIMIT')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.full', false])
    expect((await owner.get('/home/today?kind=MAIL_STOPPED')).body.items).toMatchObject([{ state: 'LIMIT', severity: 'MEDIUM' }])
    expect(Date.parse(full.queue.waiting.nextAt)).toBeGreaterThan(Date.now())
    expect((await owner.post('/auth/invitations', { email: 'first@example.com', displayName: 'Fina First' })).status).toBe(200)
    expect(server.taken.map((mail) => mail.to)).toEqual([['first@example.com']])

    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ gone: 0 })
    const tomorrow = { now: () => new Date(Date.now() + 23 * 3_600_000) } // the mails of two hours ago are a day old then
    expect(await runMailboxQueue({ database: h.database, log, clock: tomorrow })).toMatchObject({ gone: 2, failed: 0 })
    await work(id, tomorrow)
    expect((await mailOf(id)).status).toBe('SENT')
  })

  it('no longer than three days: then it did not go, and a person decides', async () => {
    server.reset({ password: NEW_KEY })
    const { version } = await account()
    expect((await owner.put('/integrations/mailbox/limit', { version, dailyLimit: 2_000 })).status).toBe(200)
    server.reset({ password: NEW_KEY, afterMail: '550-5.4.5 Daily user sending limit exceeded.\r\n550 5.4.5 made-up - msmtp' })
    const id = await write('ada@customer.example', 'Too long.')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT' })
    expect((await state()).status).toBe('RESTS') // the mail service's own word counts, whatever our number says
    const later = { now: () => new Date(Date.now() + 73 * 3_600_000) }
    expect(await runMailboxQueue({ database: h.database, log, clock: later })).toMatchObject({ ended: 1, gone: 0 })
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'WAITED_TOO_LONG', waitingFor: null })
    server.reset({ password: NEW_KEY })
    expect((await owner.post('/integrations/mailbox/test')).body).toMatchObject({ problem: null, state: { status: 'WORKS' } })
  })
})

describe('a mail service that does not answer', () => {
  const at = (minutes: number) => ({ now: () => new Date(Date.now() + minutes * 60_000) })
  // Our own calls in a minute are the gateway's matter (its own tests).
  beforeAll(async () => void (await rows(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'MAILBOX'`)))
  const pass = (minutes: number) => runMailboxQueue({ database: h.database, log, clock: at(minutes) })
  const says = async () => {
    const answer = await sales.get('/shell/notices')
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body.mail.because
  }

  it('makes mails wait, not fail; said after ten minutes; and everything goes by itself when it answers again', async () => {
    server.reset({ password: NEW_KEY, closed: [465, 587] })
    const id = await write('ada@customer.example', 'Is somebody there?')
    await work(id)
    expect(await mailOf(id)).toMatchObject({ status: 'QUEUED', waitingFor: 'NO_ANSWER', failureCode: null })
    // A hiccup: it is not said yet, and the next mail does not wait for the same silence.
    expect(await state()).toMatchObject({ status: 'WORKS', queue: { waiting: { count: 1, for: 'NO_ANSWER' } } })
    const calls = () => rows(`SELECT id FROM "IntegrationCall" WHERE "tenantId" = $1`, [a.id])
    const before = (await calls()).length
    const second = await write('bea@customer.example', 'And me?')
    await work(second)
    expect([(await mailOf(second)).waitingFor, (await calls()).length]).toEqual(['NO_ANSWER', before])
    expect(await pass(6)).toMatchObject({ gone: 0, failed: 0 })
    expect([(await state()).status, await says()]).toEqual(['WORKS', null])
    expect(await pass(12)).toMatchObject({ gone: 0, failed: 0 })
    expect(await state()).toMatchObject({ status: 'NO_ANSWER', mailbox: { problem: { code: 'NOT_REACHED' } }, queue: { waiting: { count: 2, for: 'NO_ANSWER' } } })
    expect(await says()).toBe('NO_ANSWER') // no window says "sent" any more
    expect((await ring('NO_ANSWER')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.silent', false])
    expect((await owner.get('/home/today?kind=MAIL_STOPPED')).body.items).toMatchObject([{ state: 'NO_ANSWER', severity: 'HIGH' }])
    expect(await pass(18)).toMatchObject({ gone: 0 })
    expect(await rows(`SELECT id FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'NO_ANSWER'`)).toHaveLength(1) // once

    server.reset({ password: NEW_KEY })
    expect(await pass(24)).toMatchObject({ gone: 2, failed: 0 })
    expect([(await state()).status, await says(), server.taken.length]).toEqual(['WORKS', null, 0]) // asked by a sign-in: no mail was needed for it
    expect((await ring('RESUMED')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.silent', true])
    await work(id)
    await work(second)
    expect(server.taken.map((mail) => mail.to[0]).sort()).toEqual(['ada@customer.example', 'bea@customer.example'])
  })

  it('still tries what somebody waits for at a door in that short rest', async () => {
    server.reset({ password: NEW_KEY, closed: [465, 587] })
    const paper = await write('ada@customer.example', 'A paper.')
    await work(paper)
    server.reset({ password: NEW_KEY }) // it was one short fault of the network
    expect(await code('at.the.door@customer.example')).toEqual(['sent', null])
    expect((await state()).status).toBe('WORKS')
    await work(paper) // the code found an answer, so the paper goes on at once
    expect((await mailOf(paper)).status).toBe('SENT')
  })

  it('that takes one mail "later" holds that mail alone: the others go, nothing is said of the mailbox, and three days are three days', async () => {
    const LATER_WORDS = { 'grey@customer.example': '450 4.2.0 Greylisted: try again later.' }
    server.reset({ password: NEW_KEY, refuse: LATER_WORDS })
    const grey = await write('grey@customer.example', 'For a strict server.')
    await work(grey)
    const first = await mailOf(grey)
    expect(first).toMatchObject({ status: 'QUEUED', waitingFor: 'NOT_NOW', failureCode: null })
    expect(await state()).toMatchObject({ status: 'WORKS', mailbox: { problem: null }, queue: { waiting: { count: 1, for: 'NOT_NOW' } } })
    const others = [await write('ada@customer.example', 'One.'), await write('bea@customer.example', 'Two.')]
    for (const id of others) await work(id)
    expect(await code('behind.it@customer.example')).toEqual(['sent', null])
    expect(await Promise.all(others.map(async (id) => (await mailOf(id)).status))).toEqual(['SENT', 'SENT'])
    // It rests a quarter of an hour, is tried, and waits again: since the FIRST time.
    expect(await pass(6)).toMatchObject({ gone: 0 })
    expect(await pass(17)).toMatchObject({ gone: 1 })
    await work(grey, at(17))
    expect(await mailOf(grey)).toMatchObject({ status: 'QUEUED', waitingFor: 'NOT_NOW', waitingSince: first.waitingSince })
    expect(await rows(`SELECT id FROM "OutboxEvent" WHERE type = 'email.mailbox_changed' AND payload->>'change' = 'NO_ANSWER'`)).toHaveLength(1) // only the real silence before
    expect(await runMailboxQueue({ database: h.database, log, clock: at(73 * 60) })).toMatchObject({ ended: 1 })
    expect(await mailOf(grey)).toMatchObject({ status: 'FAILED', failureCode: 'WAITED_TOO_LONG', waitingSince: null })
  })

  it('that closes the line in the middle of a mail wants us slower: that mail rests alone, the others some minutes, and nobody is told', async () => {
    const [fast, next] = [await write('ada@customer.example', 'Too fast.'), await write('bea@customer.example', 'Behind it.')]
    server.reset({ password: NEW_KEY, afterMail: '421 4.7.0 Too many mails at once, closing the line.' })
    await work(fast)
    expect(await mailOf(fast)).toMatchObject({ status: 'QUEUED', waitingFor: 'NOT_NOW' })
    server.reset({ password: NEW_KEY })
    await work(next)
    expect([(await mailOf(next)).waitingFor, server.tries]).toEqual(['NO_ANSWER', 0]) // not even tried
    expect(await state()).toMatchObject({ status: 'WORKS', mailbox: { problem: null } })
    // Who stands at a door is not held back.
    expect(await code('dora@customer.example')).toEqual(['sent', null])
    const soon = { now: () => new Date(Date.now() + 5 * 60_000) }
    expect(await runMailboxQueue({ database: h.database, log, clock: soon })).toMatchObject({ gone: 1 })
    await work(next, soon)
    expect([(await mailOf(next)).status, (await mailOf(fast)).status]).toEqual(['SENT', 'QUEUED'])
    const later = { now: () => new Date(Date.now() + 17 * 60_000) }
    expect(await runMailboxQueue({ database: h.database, log, clock: later })).toMatchObject({ gone: 1 })
    await work(fast, later)
    expect((await mailOf(fast)).status).toBe('SENT')
    await rows(`UPDATE "IntegrationAccount" SET settings = settings || '{"slowUntil": null}' WHERE "tenantId" = $1 AND provider = 'MAILBOX'`, [a.id]) // the tests' clock stands still: the short rest is over
  })

  it('says nothing about a mailbox connected again, when the answer was to the key of before', async () => {
    const { id, credentialsSecretId } = await account()
    const said = (keyId: string | null) => runCommand(system(), { name: 'email.mailboxStopped', input: null }, async (tools) => {
      await recordStop(tools, id, 'WRONG_PASSWORD', keyId)
      return null
    }, COMMAND_SETTINGS)
    await said(newId())
    expect((await state()).status).toBe('WORKS')
    expect(credentialsSecretId).toEqual(expect.any(String))
  })

  it('has one mail to many people wait alone: those behind it go', async () => {
    server.reset({ password: NEW_KEY })
    const { version, id: accountId } = await account()
    const used = (await state()).queue.used as number
    const limit = Math.max(60, limitFor(used + 5))
    expect((await owner.put('/integrations/mailbox/limit', { version, dailyLimit: limit })).status).toBe(200)
    const everybody = Array.from({ length: 45 }, (_, n) => `person${n}@customer.example`)
    const answer = await sales.post(`/threads/Quote/${quoteA}/emails`, { to: everybody, subject: 'To all', body: 'Hello all.' })
    const [many, one_] = [answer.body.email.id as string, await write('ada@customer.example', 'Only you.')]
    await work(many)
    expect((await mailOf(many)).waitingFor).toBe('DAILY_LIMIT')
    await rows(`UPDATE "EmailOutbound" SET "waitingFor" = 'PAUSED', "waitingSince" = now() WHERE id = $1`, [one_])
    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ gone: 1 })
    expect([(await mailOf(many)).waitingFor, (await mailOf(one_)).waitingFor]).toEqual(['DAILY_LIMIT', null])
    await work(one_)
    expect((await mailOf(one_)).status).toBe('SENT')
    // "Do not send" ends it for good, by name, whoever wrote it; the other factory sees nothing of it.
    expect((await ownerB.post(`/email/delivery/${many}/stop`, {})).status).toBe(404)
    const row = (await owner.get('/email/delivery?notGone=true')).body.mails.find((mail: Json) => mail.id === many)
    expect(row).toMatchObject({ mayStop: true, again: null, subject: 'To all' })
    expect((await owner.post(`/email/delivery/${many}/stop`, {})).body).toEqual({ id: many })
    expect(await mailOf(many)).toMatchObject({ status: 'WITHDRAWN', waitingFor: null, withdrawnById: expect.any(String) })
    await work(many)
    expect(server.taken.map((mail) => mail.to)).toEqual([['ada@customer.example']])
    const refused = await owner.post(`/email/delivery/${one_}/stop`, {})
    expect([refused.status, refused.body.error.issues[0].path]).toEqual([409, 'refusal/NOT_WAITING'])
    expect((await owner.put('/integrations/mailbox/limit', { version: (await account()).version, dailyLimit: 2_000 })).status, accountId).toBe(200)
  })

  it('that takes no mail at all is heard after three, and quiet again when one goes', async () => {
    server.reset({ password: NEW_KEY, afterMail: '550 5.7.1 This message was blocked: made up.' })
    const mails = [await write('ada@customer.example', 'One.'), await write('bea@customer.example', 'Two.'), await write('carla@customer.example', 'Three.')]
    for (const id of mails.slice(0, 2)) await work(id)
    expect((await state()).mailbox.problem).toBeNull() // one or two refused mails are about those mails
    await work(mails[2]!)
    expect((await state())).toMatchObject({ status: 'WORKS', mailbox: { problem: { code: 'MAIL_REFUSED' } } })
    expect((await ring('REFUSES')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.refuses', false])
    server.reset({ password: NEW_KEY })
    const good = await write('dora@customer.example', 'Four.')
    await work(good)
    expect([(await mailOf(good)).status, (await state()).mailbox.problem]).toEqual(['SENT', null])
    expect((await ring('RESUMED')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.refuses', true])
    // "Not now" for one mail, again and again, is about that mail; for three different ones it is about the mailbox.
    const later = { 'ada@customer.example': '450 4.2.1 Later.', 'bea@customer.example': '450 4.2.1 Later.', 'carla@customer.example': '450 4.2.1 Later.' }
    server.reset({ password: NEW_KEY, refuse: later })
    const slow = [await write('ada@customer.example', 'Slow one.'), await write('bea@customer.example', 'Slow two.'), await write('carla@customer.example', 'Slow three.')]
    for (let n = 0; n < 4; n++) await work(slow[0]!)
    await work(slow[1]!)
    expect((await state()).mailbox.problem).toBeNull()
    await work(slow[2]!)
    expect((await state()).mailbox.problem).toMatchObject({ code: 'MAIL_REFUSED' })
    expect((await ring('REFUSES')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.refuses', false])
    server.reset({ password: NEW_KEY })
    for (const id of slow) await work(id)
    expect([(await state()).mailbox.problem, (await mailOf(slow[2]!)).status]).toEqual([null, 'SENT'])
  })

  it('never sends the same twice by two people: what was sent anew is not sent again, and does not leave the queue either', async () => {
    server.reset({ password: NEW_KEY, refuse: { 'ada@customer.example': '550 5.1.1 The account does not exist.' } })
    const first = await write('ada@customer.example', 'The very same words.')
    await work(first)
    expect((await mailOf(first)).status).toBe('FAILED')
    server.reset({ password: NEW_KEY })
    const anew = await write('ada@customer.example', 'The very same words.')
    await work(anew)
    const row = (await owner.get('/email/delivery?notGone=true')).body.mails.find((mail: Json) => mail.id === first)
    expect(row).toMatchObject({ again: null, anew: true })
    const refused = await owner.post(`/email/delivery/${first}/again`, {})
    expect([refused.status, refused.body.error.issues[0].path, server.taken.length]).toEqual([409, 'refusal/SENT_ANEW', 1])
    // Other words on the same record are another mail.
    server.reset({ password: NEW_KEY, refuse: { 'ada@customer.example': '550 5.1.1 The account does not exist.' } })
    const words = await write('ada@customer.example', 'Other words.')
    await work(words)
    server.reset({ password: NEW_KEY })
    await work(await write('ada@customer.example', 'And others again.'))
    expect((await owner.post(`/email/delivery/${words}/again`, {})).status).toBe(200)
    await work(words)
  })

  it('lets thirty codes take nothing from the papers, and a mail that cannot wait goes on after the last paper', async () => {
    server.reset({ password: NEW_KEY })
    const { papers } = (await state()).queue as { papers: number }
    const limit = limitFor(papers + 2)
    expect((await owner.put('/integrations/mailbox/limit', { version: (await account()).version, dailyLimit: limit })).status).toBe(200)
    // Strangers use up every code of the day first.
    const asked = async () => (await one(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "tenantId" = $1 AND "templateKey" = 'auth.portal_sign_in' AND "sentAt" > now() - interval '24 hours'`, [a.id])).n as number
    for (let n = await asked(); n < turnLimit(limit, 'PUBLIC'); n++) await wentBefore('auth.portal_sign_in', `stranger${n}@customer.example`, 1)
    expect((await state()).queue).toMatchObject({ papers, keptFrom: turnLimit(limit, 'NORMAL') })
    let went = papers
    for (; went < turnLimit(limit, 'NORMAL'); went++) {
      const paper = await write('ada@customer.example', `Paper ${went}.`)
      await work(paper)
      expect((await mailOf(paper)).status, `paper ${went} of ${turnLimit(limit, 'NORMAL')}`).toBe('SENT')
    }
    const waits = await write('ada@customer.example', 'The next paper.')
    await work(waits)
    expect(await mailOf(waits)).toMatchObject({ status: 'QUEUED', waitingFor: 'DAILY_LIMIT' })
    // A quote cannot wait: it takes the last ones of the day, and never the codes' own.
    expect(await withLink('ada@customer.example')).toEqual(['sent', null])
    for (went++; went < turnLimit(limit, 'LINKS'); went++) await wentBefore('thread.message', 'x@customer.example')
    expect(await withLink('ada@customer.example')).toEqual(['failed', 'DAILY_LIMIT'])
    expect((await ring('LINKS')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.links', false])
    // Another limit is another day: what was said of the full one is done, and the paper goes.
    expect((await owner.put('/integrations/mailbox/limit', { version: (await account()).version, dailyLimit: limit * 2 })).status).toBe(200)
    expect((await ring('LIMIT_SET')).filter(([, key]) => key === 'notifications.mailbox.links')).toEqual([['olga.owner', 'notifications.mailbox.links', true]])
    await work(waits)
    expect((await mailOf(waits)).status).toBe('SENT')
  })

  it('gives a customer a code after any number of papers, and says when the codes themselves are used up', async () => {
    server.reset({ password: NEW_KEY })
    const limit = limitFor((await state()).queue.used + 20)
    expect((await owner.put('/integrations/mailbox/limit', { version: (await account()).version, dailyLimit: limit })).status).toBe(200)
    for (let used = (await state()).queue.used as number; used < limit - 19; used++) await wentBefore('thread.message', 'x@customer.example') // all but the last nineteen, of any kind
    const paper = await write('ada@customer.example', 'One paper too many.')
    await work(paper)
    expect((await mailOf(paper)).waitingFor).toBe('DAILY_LIMIT')
    expect(await code('carla@customer.example')).toEqual(['sent', null])
    // Strangers ask again and again, for many people: the codes have a number of their own, and then somebody hears it.
    const asked = async () => (await one(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "tenantId" = $1 AND "templateKey" = 'auth.portal_sign_in' AND "sentAt" > now() - interval '24 hours'`, [a.id])).n as number
    for (let n = await asked(); n < turnLimit(limit, 'PUBLIC'); n++) await wentBefore('auth.portal_sign_in', `stranger${n}@customer.example`, 1)
    expect(await code('dora@customer.example')).toEqual(['failed', 'DAILY_LIMIT'])
    expect((await ring('CODES')).at(-1)).toEqual(['olga.owner', 'notifications.mailbox.codes', false])
    expect((await owner.put('/integrations/mailbox/limit', { version: (await account()).version, dailyLimit: 2_000 })).status).toBe(200)
    await work(paper)
  })

  it('gives one person at most ten codes in a day', async () => {
    server.reset({ password: NEW_KEY })
    for (let n = 0; n < 10; n++) expect(await code('nosy@customer.example')).toEqual(['sent', null])
    expect(await code('nosy@customer.example')).toEqual(['failed', 'TOO_MANY_CODES'])
    expect(await code('calm@customer.example')).toEqual(['sent', null])
    // The office is not shut out with them: what an administrator sends never counts, and at ten they give the link by hand.
    const sara = await one(`SELECT id, email FROM "User" WHERE email LIKE 'sara.sales@%'`)
    await stepUp(h, owner, ownerCode)
    expect((await owner.post(`/auth/users/${sara.id}/sign-in-link`, {})).body).toMatchObject({ delivery: 'sent' })
    for (let n = 0; n < 9; n++) await wentBefore('auth.password_reset', sara.email)
    expect((await owner.post(`/auth/users/${sara.id}/sign-in-link`, {})).body).toMatchObject({ delivery: 'sent' })
    await wentBefore('auth.password_reset', sara.email)
    const byHand = await owner.post(`/auth/users/${sara.id}/sign-in-link`, {})
    expect(byHand.body).toMatchObject({ delivery: 'link', link: expect.stringContaining('#token=') })
  })

  it('is paused only with a fresh code, and the others who keep the connections hear who did it', async () => {
    const second = await addUser(h, a, { email: 'oscar.owner@box-a.example.com', role: 'owner' })
    const other = new Browser(h.app)
    await other.signIn('box-a', second.email, second.password)
    const otherCode = await enrolTotp(h, other)
    const { id, version } = await account()
    const refused = await other.post(`/integrations/accounts/${id}/pause`, { version })
    expect([refused.status, refused.body.error.issues]).toMatchObject([403, [{ path: 'stepUp', message: 'Required.' }]])
    expect((await state()).status).toBe('WORKS')
    await stepUp(h, other, otherCode)
    const paused = await other.post(`/integrations/accounts/${id}/pause`, { version })
    expect(paused.status, JSON.stringify(paused.body)).toBe(200)
    expect((await ring('PAUSED')).filter(([, key]) => key === 'notifications.mailbox.paused')).toEqual([['olga.owner', 'notifications.mailbox.paused', false]]) // never who did it
    expect((await owner.post(`/integrations/accounts/${id}/resume`, { version: paused.body.account.version })).status).toBe(200) // going on needs no code
    await rows(`UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, [second.id])
  })
})

describe('a careful start', () => {
  it('connects a mailbox live that was connected while the factory was a practice one', async () => {
    server.reset({ password: NEW_KEY })
    const { id } = await account()
    await rows(`UPDATE "IntegrationAccount" SET mode = 'FAKE' WHERE id = $1`, [id])
    await stepUp(h, owner, ownerCode)
    expect((await connect(owner, { password: 'wrongwrongwrongw' })).body).toMatchObject({ problem: 'WRONG_PASSWORD', state: { status: 'NOT_CONNECTED' } })
    expect((await sales.get('/shell/notices')).body.mail).toMatchObject({ ready: false }) // nothing says that mail goes
    expect((await connect(owner, { password: NEW_KEY })).body).toMatchObject({ problem: null, state: { status: 'WORKS', mode: 'LIVE', mailbox: { mode: 'LIVE' } } })
  })

  it('tries the other port when one is closed on the way, and says when no mail gets out at all', async () => {
    await stepUp(h, owner, ownerCode)
    server.reset({ password: NEW_KEY, closed: [465, 587] })
    expect((await connect(owner, { password: NEW_KEY })).body).toMatchObject({ test: null, problem: 'NOT_REACHED', state: { status: 'WORKS', mailbox: { port: 465 } } })
    server.reset({ password: NEW_KEY, closed: [465], starttls: true })
    expect((await connect(owner, { password: NEW_KEY })).body).toMatchObject({ problem: null, state: { mailbox: { host: 'smtp.gmail.com', port: 587 } } })
    server.reset({ password: NEW_KEY })
    expect((await connect(owner, { password: NEW_KEY })).body).toMatchObject({ problem: null, state: { mailbox: { port: 465 } } })
  })

  it("keeps a person's limit, never over what the mail service lets go", async () => {
    const before = await state()
    expect(before.queue).toMatchObject({ dailyLimit: 2_000, dailyMost: 2_000 }) // the same mailbox connected again keeps what a person chose
    const over = await owner.put('/integrations/mailbox/limit', { version: before.mailbox.version, dailyLimit: 2_001 })
    expect([over.status, over.body.error.issues[0].path]).toEqual([400, 'body/dailyLimit'])
  })
})

describe('the walls', () => {
  it('keep one factory out of another one\'s mailbox', async () => {
    const mine = await account()
    expect(await state(ownerB)).toMatchObject({ status: 'NOT_CONNECTED', mailbox: null, queue: null })
    for (const act of ['pause', 'resume', 'test']) expect((await ownerB.post(`/integrations/accounts/${mine.id}/${act}`, act === 'test' ? undefined : { version: mine.version })).status, act).toBe(404)
    await stepUp(h, ownerB, ownerBCode)
    expect((await ownerB.post('/integrations/mailbox/disconnect', { version: mine.version })).status).toBe(409)
    expect((await ownerB.post('/email/identities', { companyId: b.companies[0]!.id, kind: 'CONVERSATION', domain: 'seed-b.example', accountId: mine.id })).status).toBe(400)
    // Their worker finds nothing to send, and no row or key of ours is there for them.
    server.reset({ password: NEW_KEY })
    const id = await write('ada@customer.example')
    expect(await deliverOutbound(h.email, system(b.id), id, { retry: true, clock: LATER, build: threadMailBuilder(h.email, system(b.id)) })).toBe('settled')
    expect(server.taken).toEqual([])
    const seen = await h.database.withScope({ audience: 'office', tenantId: b.id, actorId: newId() }, async (client) => ({
      accounts: await client.integrationAccount.count({ where: { provider: 'MAILBOX' } }),
      secrets: await client.secretValue.count({ where: { id: mine.credentialsSecretId } }),
      senders: await client.emailIdentity.count({ where: { fromAddress: ADDRESS } }),
    }))
    expect(seen).toEqual({ accounts: 0, secrets: 0, senders: 0 })
    await work(id)
  })

  it('let two factories connect their own, each with its own key', async () => {
    server.reset({ password: KEY })
    expect((await connect(ownerB, { address: 'office@seed-b.example' })).body).toMatchObject({ problem: null, state: { mailbox: { address: 'office@seed-b.example' } } })
    expect((await account(b.id)).id).not.toBe((await account()).id)
    expect((await state()).mailbox.address).toBe(ADDRESS)
  })

  it('are held by the database too: one mailbox for a factory, for no single company, and no key once it is disconnected', async () => {
    const mine = await account()
    await expect(rows(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode) VALUES ($1, $2, 'MAILBOX', 'mailbox-2', 'x', 'LIVE')`, [newId(), a.id])).rejects.toThrow(/IntegrationAccount_one_mailbox/)
    await expect(rows(`UPDATE "IntegrationAccount" SET "companyId" = $2 WHERE id = $1`, [mine.id, a.companies[0]!.id])).rejects.toThrow(/every company/)
    await expect(rows(`UPDATE "IntegrationAccount" SET status = 'DISABLED' WHERE id = $1`, [mine.id])).rejects.toThrow(/keeps no key/)
    const sent = await one(`SELECT id FROM "EmailOutbound" WHERE status = 'SENT' AND "fromAddress" = $1 LIMIT 1`, [ADDRESS])
    await expect(rows(`UPDATE "EmailOutbound" SET "waitingFor" = 'PAUSED', "waitingSince" = now() WHERE id = $1`, [sent.id])).rejects.toThrow(/only a mail that still can go has waited/)
    await expect(rows(`UPDATE "EmailOutbound" SET status = 'QUEUED' WHERE id = $1`, [sent.id])).rejects.toThrow(/cannot move/)
  })
})

describe('a new company, and the end', () => {
  it('a company made later sends from the mailbox too', async () => {
    const made = await owner.post('/org/companies', { code: 'C3', legalName: 'Test company C3' })
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300)
    const sender = () => rows(`SELECT i."isDefault", i."verificationStatus" FROM "EmailIdentity" i JOIN "Company" c ON c.id = i."companyId" WHERE c."tenantId" = $1 AND c.code = $2 AND i."fromAddress" = $3`, [a.id, 'C3', ADDRESS])
    expect(await sender()).toEqual([{ isDefault: true, verificationStatus: 'SUCCESS' }])
    // Made by another road (an import, the server): the scheduler gives it one.
    await rows(`INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, 'C4', 'Test company C4')`, [newId(), a.id])
    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ made: 1 })
    expect(await runMailboxQueue({ database: h.database, log })).toMatchObject({ made: 0 })
  })

  it('Disconnect deletes the key, ends the senders, brings back the one before, and says what did not go', async () => {
    server.reset({ password: NEW_KEY })
    const id = await write('ada@customer.example', 'Never sent.')
    const before = await account()
    const paused = await owner.post(`/integrations/accounts/${before.id}/pause`, { version: before.version })
    await work(id)
    await stepUp(h, owner, ownerCode)
    const gone = await owner.post('/integrations/mailbox/disconnect', { version: paused.body.account.version })
    expect(gone.body, JSON.stringify(gone.body)).toMatchObject({ notSent: 1, state: { status: 'NOT_CONNECTED', mailbox: null } })
    expect(await account()).toMatchObject({ status: 'DISABLED', credentialsSecretId: null })
    expect(await rows(`SELECT id FROM "SecretValue" WHERE id = $1`, [before.credentialsSecretId])).toEqual([])
    expect(await mailOf(id)).toMatchObject({ status: 'FAILED', failureCode: 'DISCONNECTED' })
    expect(await rows(`SELECT DISTINCT status, "isDefault" FROM "EmailIdentity" WHERE "accountId" = $1`, [before.id])).toEqual([{ status: 'DISABLED', isDefault: false }])
    expect(await rows(`SELECT i."isDefault" FROM "EmailIdentity" i JOIN "IntegrationAccount" k ON k.id = i."accountId" WHERE i."tenantId" = $1 AND k.provider = 'SES'`, [a.id])).toEqual([{ isDefault: true }])
    expect(server.taken).toEqual([])
    // The other factory's mailbox is untouched.
    expect((await state(ownerB)).status).toBe('WORKS')
    // Connected again: the same mail goes from the mailbox of today.
    expect((await connect(owner, { password: NEW_KEY, address: 'new-orders@seed-a.example' })).body.problem).toBeNull()
    expect((await owner.post(`/email/delivery/${id}/again`, {})).body).toEqual({ id, from: 'new-orders@seed-a.example' })
    await work(id)
    expect(server.taken.at(-1)).toMatchObject({ from: 'new-orders@seed-a.example', to: ['ada@customer.example'] })
    hides(await everythingKept(), NEW_KEY)
  })
})

describe('what was made while no mail could go', () => {
  it('is listed for who may send it, sent only by a press with a new link, and never once it ended', async () => {
    // A new factory: no mail at all.
    const c = await addTenant(h, 'box-c')
    await rows(`UPDATE "EmailIdentity" SET status = 'DISABLED', "isDefault" = false WHERE "tenantId" = $1`, [c.id])
    const person = async (name: string, role: string) => {
      const user = await addUser(h, c, { email: `${name}@box-c.example.com`, role })
      const browser = new Browser(h.app)
      await browser.signIn('box-c', user.email, user.password)
      return { browser, code: await enrolTotp(h, browser) }
    }
    const boss = await person('carla.owner', 'owner')
    const seller = await person('sven.sales', 'sales')
    const says = async (browser: Browser) => (await browser.get('/shell/notices')).body.mail
    expect(await says(boss.browser)).toEqual({ ready: false, from: null, ownMailbox: false, because: 'NOT_CONNECTED', canConnect: true })
    expect(await says(seller.browser)).toMatchObject({ ready: false, canConnect: false })

    await stepUp(h, boss.browser, boss.code)
    const invite = async (name: string) => (await boss.browser.post('/auth/invitations', { email: `${name}@example.com`, displayName: name })).body as Json
    const first = await invite('vera')
    const second = await invite('lars')
    expect([first.delivery, second.delivery]).toEqual(['link', 'link'])
    await rows(`UPDATE "Invitation" SET "expiresAt" = "createdAt" + interval '1 second' WHERE id = $1`, [second.invitation.id])
    h.clock.advance(5_000)
    const listed = (await boss.browser.get('/integrations/mailbox/waited')).body as Json
    expect(listed).toMatchObject({ people: [{ invitationId: first.invitation.id, kind: 'OFFICE', name: 'vera', email: 'vera@example.com', party: null }], ended: 1, papers: [] })
    expect(JSON.stringify(listed)).not.toContain('#token')
    expect((await seller.browser.get('/integrations/mailbox/waited')).status).toBe(403)
    // No mail: it cannot be sent again, and its link by hand still opens.
    const again = (id: string) => boss.browser.post(`/auth/invitations/${id}/again`, {})
    expect((await again(first.invitation.id)).status).toBe(409)
    const opens = async (link: string) => (await new Browser(h.app).post('/auth/invitations/preview', { token: decodeURIComponent(link.split('#token=')[1]!) })).status
    expect(await opens(first.link)).toBe(200)

    server.reset()
    expect((await connect(boss.browser, { address: 'hello@seed-c.example' })).body.problem).toBeNull()
    expect(server.taken).toHaveLength(1) // the test mail only: nothing that waited goes by itself
    expect(await says(seller.browser)).toEqual({ ready: true, from: 'hello@seed-c.example', ownMailbox: true, because: null, canConnect: false })
    // A FIRST invitation to a blocked address is not "sent": the link is given by hand, and it works.
    await rows(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES (gen_random_uuid(), $1, 'nina@example.com', 'BOUNCE', now())`, [c.id])
    const nina = await invite('nina')
    expect([nina.delivery, nina.because, await opens(nina.link)]).toEqual(['link', 'BLOCKED_ADDRESS', 200])
    expect([first.because, server.taken.length]).toEqual(['NO_MAIL', 1])
    await rows(`UPDATE "Suppression" SET "liftedAt" = now(), "liftedById" = (SELECT id FROM "User" WHERE email = 'carla.owner@box-c.example.com'), "liftReason" = 'It works again' WHERE address = 'nina@example.com'`)
    await rows(`UPDATE "Invitation" SET "revokedAt" = now() WHERE id = $1`, [nina.invitation.id])
    // Its address is blocked: said in the list, refused before anything changes; the link given by hand still opens.
    await rows(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES (gen_random_uuid(), $1, 'vera@example.com', 'BOUNCE', now())`, [c.id])
    expect((await boss.browser.get('/integrations/mailbox/waited')).body.people).toMatchObject([{ email: 'vera@example.com', blocked: true }])
    const refused = await again(first.invitation.id)
    expect([refused.status, JSON.stringify(refused.body).includes('refusal/BLOCKED_ADDRESS')]).toEqual([409, true])
    expect([await opens(first.link), server.taken.length]).toEqual([200, 1])
    await rows(`UPDATE "Suppression" SET "liftedAt" = now(), "liftedById" = $2, "liftReason" = 'It works again' WHERE "tenantId" = $1 AND address = 'vera@example.com'`, [c.id, (await rows(`SELECT id FROM "User" WHERE email = 'carla.owner@box-c.example.com'`))[0]!.id])
    expect((await boss.browser.get('/integrations/mailbox/waited')).body.people).toMatchObject([{ blocked: false }])
    const sent = await again(first.invitation.id)
    expect([sent.status, sent.body.delivery]).toEqual([200, 'sent'])
    expect(JSON.stringify(sent.body)).not.toContain('token')
    expect(server.taken[1]!.to).toEqual(['vera@example.com'])
    expect(await opens(first.link)).toBe(404) // the link given by hand stops
    const mailed = /https?:\/\/\S+#token=\S+/.exec(textOf(server.taken[1]!.raw))![0]
    expect(await opens(mailed)).toBe(200)
    expect((await boss.browser.get('/integrations/mailbox/waited')).body.people).toEqual([])
    expect((await again(first.invitation.id)).status).toBe(409) // stopped: only the newest one is open
    expect((await seller.browser.post(`/auth/invitations/${sent.body.invitation.id}/again`, {})).status).toBe(403)
  })
})
