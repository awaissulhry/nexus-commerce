import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor, command } from '../../core/command'
import { useServerClock } from '../../core/time'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, type Harness } from '../auth/sessions/testing/harness'
import { MAIL_FACTS, sortFactsOf, type MailFacts } from '../email-in/match'
import { openPlaceOf } from '../email-in/sort'
import { storeGeneratedFile } from '../files/files'
import { processFiles } from '../files/service'
import { systemContext } from '../outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { sendDue } from './chat/waiting'
import { writeQuietLine } from './quiet-lines'
import { ensureThread, THREAD_OFFICE, writeMessage } from './threads'

/**
 * The talk before the order (./talk-before.ts), through the real app and both doors on a throwaway database: customer A's sent order SEED-RQ-0001 is
 * talked about, then the office makes an order of it.
 *   - the order's conversation says where the talk before it is, the sent order's says which order it is now; for the customer in its own numbers
 *   - only for who may open that talk today: a designer who was on the sent order; never one who is put on the order later, and never customer B
 *   - whoever is added from an old page, by whatever door, is added to the order, and the talk's own people are those who were on the sent order
 *   - nothing new is written into it: a note, a reply, the customer's message, a mail and a line of the system go into the order's conversation
 *   - what the customer asked there waits for us until somebody writes to them in the order's conversation, and every open page is told
 */

type Json = Record<string, any>
const NS = 'talkbefore'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Berta Buyer' }

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let buyerB: Browser
let owner: Desk
let before: Desk
let later: Desk
let sent = ''
let order = ''
let number = ''

interface Desk {
  readonly browser: Browser
  readonly id: string
}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const system = () => callerFor(h.database, systemContext(world.tenantId, newId()))

async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `talk-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function officeDesk(email: string, roleKey: string): Promise<Desk> {
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email })
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: roleKey } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: true, partyIds: [], validFrom: new Date(START) }, select: { id: true } })
  })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(NS, user.email, user.password)
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  await enrolTotp(h, browser)
  return { browser, id: user.id }
}
const putOn = (type: 'PortalOrderRequest' | 'SalesOrder', id: string, userId: string) =>
  admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, $3, $4, $5, 'ADDED', $6)`, [newId(), world.tenantId, type, id, userId, owner.id])
/** How many messages each conversation holds, the quiet lines too. */
const sizes = async () => {
  const count = async (type: string, id: string) => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = $1 AND t."recordId" = $2`, [type, id])).n
  return { talk: await count('PortalOrderRequest', sent), order: await count('SalesOrder', order) }
}
const talkPage = () => `/threads/PortalOrderRequest/${sent}`
const orderPage = () => `/threads/SalesOrder/${order}`

beforeAll(async () => {
  h = await startHarness('talk_before')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  await inTenant(h, world, async (client) => {
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: 'customer-buyer' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: betaBuyer.id, roleId: role.id, allCompanies: true, partyIds: [P3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  owner = await officeDesk(`olga.owner.${NS}@seed-a.example.com`, 'owner')
  before = await officeDesk(`dina.before.${NS}@seed-a.example.com`, 'designer')
  later = await officeDesk(`lara.later.${NS}@seed-a.example.com`, 'designer')
  buyerA = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, betaBuyer)
  sent = (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = 'SEED-RQ-0001'`, [world.tenantId])).id
  // The talk about the sent order: the customer, a reply, an office note, and a last question that nobody answers.
  await putOn('PortalOrderRequest', sent, before.id)
  await as(buyerA, 'POST', `/portal/threads/PortalOrderRequest/${sent}/messages`, { body: 'Made-up: is the red the one of last year?' }, 201)
  await as(owner.browser, 'POST', `${talkPage()}/replies`, { body: 'Made-up: yes, the same red.' }, 201)
  await as(owner.browser, 'POST', `${talkPage()}/notes`, { body: 'Made-up: check the red with the dye house.' }, 201)
  h.clock.advance(5_000)
  await as(buyerA, 'POST', `/portal/threads/PortalOrderRequest/${sent}/messages`, { body: 'Made-up: and can it be ready in April?' }, 201)
}, 900_000)

beforeEach(() => {
  freshGuard(h)
  notBehindSystemClock(h.clock)
})

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the talk before the order', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('while it is a sent order there is one conversation, and no word of another', async () => {
    for (const page of [await as(owner.browser, 'GET', talkPage()), await as(buyerA, 'GET', `/portal${talkPage()}`)]) {
      expect(page).not.toHaveProperty('before')
      expect(page).not.toHaveProperty('now')
    }
    expect((await as(before.browser, 'GET', talkPage())).messages.map((message: Json) => message.body)).toEqual(['Made-up: check the red with the dye house.'])
    await as(later.browser, 'GET', talkPage(), undefined, 404)
  })

  it('made an order: each conversation says where the other is, on both sides, in each one’s own numbers', async () => {
    const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [sent])
    const { made } = await as(owner.browser, 'POST', `/sales/order-requests/${sent}/accept`, { version, as: 'ORDER' })
    order = made.salesOrderId
    number = made.number
    const own = (await one<{ seq: number }>('SELECT "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1', [order])).seq
    const talk = { type: 'PortalOrderRequest', id: sent }
    expect((await as(owner.browser, 'GET', orderPage())).before).toEqual(talk)
    expect((await as(owner.browser, 'GET', talkPage())).now).toEqual({ type: 'SalesOrder', id: order, number })
    const theirs = await as(buyerA, 'GET', `/portal${orderPage()}`)
    expect([theirs.before, theirs.composer.canPost]).toEqual([talk, true])
    const old = await as(buyerA, 'GET', `/portal${talkPage()}`)
    expect(old.now).toEqual({ type: 'SalesOrder', id: order, number: `#${own}` })
    // To read only; the words are all there, none was moved.
    expect(old.composer).toMatchObject({ canPost: false, uploads: { open: false } })
    expect(old.messages.map((message: Json) => message.body)).toEqual(['Made-up: and can it be ready in April?', 'Made-up: yes, the same red.', 'Made-up: is the red the one of last year?'])
    expect(JSON.stringify([theirs, old])).not.toContain(number)
    // An older page of the conversation says nothing of it.
    const page = await as(owner.browser, 'GET', `${talkPage()}?limit=1`)
    expect(await as(owner.browser, 'GET', `${talkPage()}?limit=1&cursor=${encodeURIComponent(page.nextCursor)}`)).not.toHaveProperty('now')
  })

  it('only for who may open that talk today: not for a designer who is put on the order later, and not for another customer', async () => {
    await putOn('SalesOrder', order, later.id)
    const theirs = await as(later.browser, 'GET', orderPage())
    expect(theirs).not.toHaveProperty('before')
    await as(later.browser, 'GET', talkPage(), undefined, 404)
    await as(later.browser, 'POST', `${talkPage()}/notes`, { body: 'Made-up: what was said here?' }, 201) // a word about the order: it goes into the order's conversation
    expect((await as(later.browser, 'GET', `/chat/conversations?tab=ALL`)).rows.map((row: Json) => row.key.recordId)).not.toContain(sent)
    expect(JSON.stringify(await as(later.browser, 'GET', `/chat/search?q=${encodeURIComponent('dye house')}`))).not.toContain('dye house.')
    // The designer who was on the sent order reads there what they read before: the office's words, never the customer's.
    expect((await as(before.browser, 'GET', orderPage())).before).toEqual({ type: 'PortalOrderRequest', id: sent })
    expect((await as(before.browser, 'GET', talkPage())).messages.map((message: Json) => message.body)).toEqual(['Made-up: check the red with the dye house.'])
    for (const page of [orderPage(), talkPage()]) await as(buyerB, 'GET', `/portal${page}`, undefined, 404)
  })

  it('a person added from an old page is put on the order, by every door, and does not read the talk', async () => {
    const added = await officeDesk(`nora.added.${NS}@seed-a.example.com`, 'designer')
    await as(owner.browser, 'PUT', `/people/by-customer/${world.p1}/${added.id}`, { given: true })
    const on = async () => (await admin(`SELECT "recordType" FROM "RecordFollower" WHERE "userId" = $1`, [added.id])).map((row) => row.recordType)
    const doors: Record<string, () => Promise<unknown>> = {
      'the people of the chat': () => as(owner.browser, 'POST', `/chat/threads/PortalOrderRequest/${sent}/people`, { userId: added.id }),
      'the followers': () => as(owner.browser, 'POST', `${talkPage()}/followers`, { userId: added.id }),
      'give to the designer': () => as(owner.browser, 'POST', '/sales/orders/designer', { requestIds: [sent], userId: added.id }),
    }
    for (const [door, add] of Object.entries(doors)) {
      await add()
      expect(await on(), door).toEqual(['SalesOrder'])
      expect(await as(added.browser, 'GET', orderPage()), door).not.toHaveProperty('before')
      await as(added.browser, 'GET', talkPage(), undefined, 404)
      await admin(`DELETE FROM "RecordFollower" WHERE "userId" = $1`, [added.id])
    }
    // The talk's own people: who was on the sent order; they are changed on the order.
    const people = async (record: string) => as(owner.browser, 'GET', `/chat/threads/${record}/people`)
    const [talk, theOrder] = [await people(`PortalOrderRequest/${sent}`), await people(`SalesOrder/${order}`)]
    const ids = (answer: Json) => answer.people.map((person: Json) => person.userId)
    expect([ids(talk).includes(before.id), ids(talk).includes(later.id), talk.may.addPeople, talk.people.some((person: Json) => person.mayTakeOut)]).toEqual([true, false, false, false])
    expect([ids(theOrder).includes(before.id), ids(theOrder).includes(later.id), theOrder.may.addPeople]).toEqual([true, true, true])
    expect((await as(buyerA, 'GET', `/portal/chat/threads/PortalOrderRequest/${sent}/people`)).may.addPeople).toBe(false)
  })

  it('nothing new is written into it: whoever writes about it writes in the order’s conversation', async () => {
    const was = await sizes()
    const into = async (what: string, write: () => Promise<unknown>) => {
      const from = await sizes()
      await write()
      const now = await sizes()
      expect(now, what).toEqual({ talk: from.talk, order: from.order + 1 })
    }
    await into('a note', () => as(owner.browser, 'POST', `${talkPage()}/notes`, { body: 'Made-up: a note from an old page.' }, 201))
    await into('the customer', () => as(buyerA, 'POST', `/portal${talkPage()}/messages`, { body: 'Made-up: from an old page of mine.', replyToMessageId: newId() }, 201))
    await into('a line of the system', () => command(system(), { name: 'test.quietLine', input: {} }, async (tools) => ({ id: await writeQuietLine(tools, { record: { type: 'PortalOrderRequest', id: sent }, eventKey: 'quiet.pictureSet', eventArgs: {}, by: 'FACTORY' }) })))
    // A mail that answers a mail of the talk before: it is filed where the talk goes on.
    const place = await command(system(), { name: 'test.mail', input: {} }, async (tools) => {
      const thread = await tools.tx.thread.findFirstOrThrow({ where: { recordType: 'PortalOrderRequest', recordId: sent }, select: THREAD_OFFICE })
      const { recordType, recordId } = await openPlaceOf(tools, thread)
      tools.audit({ recordType: 'Thread', recordId: thread.id })
      return { recordType, recordId }
    })
    expect(place.result).toEqual({ recordType: 'SalesOrder', recordId: order })
    expect((await sizes()).talk).toBe(was.talk)
  })

  it('what the customer asked there waits until somebody writes to them in the order’s conversation; then it is done, and the open pages are told', async () => {
    const waiting = async () => ((await as(owner.browser, 'GET', `/threads/waiting?side=CUSTOMER&partyId=${world.p1}&limit=100`)).rows as Json[]).map((row) => row.recordId).filter((id) => [sent, order].includes(id))
    const told = async () => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.done_changed' ORDER BY "occurredAt", id`)).map((event) => event.payload)
    expect(await waiting()).toContain(sent)
    expect((await as(owner.browser, 'GET', '/chat/conversations?tab=ALL')).rows.map((row: Json) => row.key.recordId)).toContain(sent)
    expect(await told()).toEqual([])
    // A note of the office answers nobody.
    await as(owner.browser, 'POST', `${orderPage()}/notes`, { body: 'Made-up: ask the planner about April.' }, 201)
    expect(await waiting()).toContain(sent)
    h.clock.advance(5_000)
    await as(owner.browser, 'POST', `${orderPage()}/replies`, { body: 'Made-up: yes, in April.' }, 201)
    expect(await waiting()).toEqual([])
    expect(await told()).toMatchObject([{ recordType: 'PortalOrderRequest', recordId: sent, done: true, partyId: world.p1 }])
    expect((await as(owner.browser, 'GET', talkPage())).done).toMatchObject({ by: { id: owner.id } })
    // By hand it is open work again, and done again: each press tells the open pages; a second press changes nothing and tells nobody.
    await as(owner.browser, 'PUT', `${talkPage()}/done`, { done: false })
    expect(await waiting()).toEqual([sent])
    await as(owner.browser, 'PUT', `${talkPage()}/done`, { done: true })
    await as(owner.browser, 'PUT', `${talkPage()}/done`, { done: true })
    expect((await told()).map((event) => event.done)).toEqual([true, false, true])
  })

  it('a message that waited while the order was made goes into the order’s conversation, with its file', async () => {
    useServerClock(h.clock) // one clock for who writes and who sends
    const file = await storeGeneratedFile(processFiles(), system(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'PHOTO', originalName: 'Made-up sleeve.jpg', contentType: 'image/jpeg', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'], partyId: null })
    const from = await sizes()
    const { waiting } = await as(owner.browser, 'POST', `${talkPage()}/replies/waiting`, { body: 'Made-up: the sleeve.', attachments: [file.id] }, 201)
    h.clock.advance(20_000)
    expect(await sendDue(system(), waiting.id)).toBe('SENT')
    expect(await sizes()).toEqual({ talk: from.talk, order: from.order + 1 })
    expect((await as(buyerA, 'GET', `/portal${orderPage()}`)).messages[0].attachments).toMatchObject([{ id: file.id }])
  })

  it('… also when nobody wrote in the order’s conversation yet', async () => {
    const quiet = (await one<{ id: string }>(`SELECT o.id FROM "SalesOrder" o WHERE o."partyId" = $1 AND o."companyId" = $2 AND o.id <> $3 AND NOT EXISTS (SELECT 1 FROM "Thread" t WHERE t."recordId" = o.id) LIMIT 1`, [world.p1, world.companyA, order])).id
    const file = await storeGeneratedFile(processFiles(), system(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: quiet, kind: 'PHOTO', originalName: 'Made-up collar.jpg', contentType: 'image/jpeg', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'], partyId: null })
    const { waiting } = await as(owner.browser, 'POST', `/threads/SalesOrder/${quiet}/replies/waiting`, { body: 'Made-up: the collar.', attachments: [file.id] }, 201)
    // As right after the yes: the order is there, and no conversation of its own.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "Thread" WHERE "recordId" = '${quiet}'; COMMIT`)
    h.clock.advance(20_000)
    expect(await sendDue(system(), waiting.id)).toBe('SENT')
    expect((await as(buyerA, 'GET', `/portal/threads/SalesOrder/${quiet}`)).messages[0].attachments).toMatchObject([{ id: file.id }])
  })

  it('a mail that answers the talk is judged by the order’s conversation: closed there, it is held', async () => {
    const ours = `<talk-${newId()}@factory.example.com>`
    const guest = 'cara.copied@elsewhere.example'
    const facts = async (from = world.people.buyer.email) =>
      (
        await command(system(), { name: 'test.sortFacts', input: { ours, at: newId() } }, async (tools) => {
          tools.audit({ recordType: 'InboundEmail', recordId: newId() })
          const row = { ...Object.fromEntries(Object.keys(MAIL_FACTS).map((key) => [key, null])), id: newId(), status: 'RECEIVED', companyId: world.companyA, envelopeTo: [], to: ['orders@factory.example.com'], cc: [], fromAddress: from, emailMessageId: `<${newId()}@sender.example>`, inReplyTo: ours, referenceIds: [] } as unknown as MailFacts
          return (await sortFactsOf(tools.tx, row)).facts
        })
      ).result
    const [talkThread, orderThread] = (
      await command(system(), { name: 'test.ourMail', input: { ours } }, async (tools) => {
        const talk = await tools.tx.thread.findFirstOrThrow({ where: { recordType: 'PortalOrderRequest', recordId: sent }, select: THREAD_OFFICE })
        await writeMessage(tools, talk, { direction: 'OUTBOUND', channel: 'EMAIL', author: { kind: 'SYSTEM', id: null, name: 'Made-up' }, bodyText: 'Made-up: a mail from before.', emailMessageId: ours })
        tools.audit({ recordType: 'Thread', recordId: talk.id })
        return [talk.id, (await ensureThread(tools, { type: 'SalesOrder', id: order }, null)).thread.id]
      })
    ).result
    expect((await facts()).thread).toMatchObject({ id: orderThread, status: 'OPEN', partyId: world.p1, by: 'HEADERS' })
    // Who got a copy of a mail of the talk takes part in it still; a stranger does not.
    expect((await facts(guest)).senderKnown).toBeNull()
    await admin(`INSERT INTO "EmailOutbound" (id, "tenantId", "companyId", "identityId", "threadId", "messageId", "templateKey", locale, "fromAddress", "fromName", "to", cc, subject, "emailMessageId", "queuedAt", "createdAt", "updatedAt")
      SELECT $1, i."tenantId", $2, i.id, $3, (SELECT m.id FROM "Message" m WHERE m."emailMessageId" = $6), 'thread.message', 'en', 'orders@factory.example.com', 'Made-up', ARRAY[$4], ARRAY[$5], 'Made-up', $6, now(), now(), now() FROM "EmailIdentity" i WHERE i."tenantId" = $7 LIMIT 1`, [newId(), world.companyA, talkThread, world.people.buyer.email, guest, ours, world.tenantId])
    expect((await facts(guest)).senderKnown).toBe('PARTICIPANT')
    await admin(`UPDATE "Thread" SET status = 'CLOSED' WHERE id = $1`, [orderThread])
    expect((await facts()).thread).toMatchObject({ id: orderThread, status: 'CLOSED' })
  })
})
