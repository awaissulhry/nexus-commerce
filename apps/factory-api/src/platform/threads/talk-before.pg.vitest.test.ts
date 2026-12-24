import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor, command } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, type Harness } from '../auth/sessions/testing/harness'
import { openPlaceOf } from '../email-in/sort'
import { systemContext } from '../outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../search/partner/testing/world'
import { writeQuietLine } from './quiet-lines'
import { THREAD_OFFICE } from './threads'

/**
 * The talk before the order (./talk-before.ts), through the real app and both doors on a throwaway database: customer A's sent order SEED-RQ-0001 is
 * talked about, then the office makes an order of it.
 *   - the order's conversation says where the talk before it is, the sent order's says which order it is now; for the customer in its own numbers
 *   - only for who may open that talk today: a designer who was on the sent order; never one who is put on the order later, and never customer B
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
})
