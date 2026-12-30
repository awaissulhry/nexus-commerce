import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { LiveMessage } from '@nexus/factory-domain/events/envelope'
import { routesFiles } from '../../core/autoload'
import { useLiveFeed, type LiveFeed } from '../../core/sse'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { attachmentDisposition } from '../files/rules'
import { dispositionShown } from '../files/shown-names'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness } from '../auth/sessions/testing/harness'
import { readableText } from '../../testing/readable'
import { listFollowers } from './followers'
import { typedEverywhere } from './chat/testing/typed-everywhere'
import { adminOf, everywhere, fileOf, groupOf, idOf, officeAs, onOrder, planted, pooled, portalAs, postedByPortal, s3World, written, type S3World } from './chat/testing/s3-world'

/**
 * THE DESIGNER'S WALL through the real app, the real sign-ins and row-level security (factory-domain threads/designer/contact): a factory
 * designer works for the office and has no contact with a customer — by no door — while the office, the floor's asks and the pictures of
 * their orders stay as they were. The designer here holds the ready-made role, signed in with a password; they were put on ONE order of
 * customer A by the office, given to the customer ("Factory people"), named its Factory designer, and added to one of its groups: none of
 * that opens a word.
 *
 *   WAYS     each door between a designer and a customer, tried from the designer's side and from the customer's
 *   KEEPS    what stays: the order, its pictures, the office's notes; the office itself is never locked out
 *   WRITES   every write that names an order, on one they are not on: as unknown as a wrong id, and nothing moves there; nobody puts themselves
 *            or another designer on an order; the live stream sends no id of one
 *   SWEEP    EVERY route a designer may call and read (all manifests; an address or a query filled with customer A's own records): no answer
 *            holds an e-mail address or a phone number of the customer's people, a word the customer and the office share, or a sum the
 *            office typed on the order (they hold no price right). A route added later is swept by itself.
 *
 * The other doors have their own tests: the approval and its link (platform/approvals-out), the ask of the customer and the named slot
 * (modules/sales/portal-orders/designer-help, ./partner/designer-ask, platform/auth/partners/designer, modules/sales/orders/on-the-order,
 * designer-scope, modules/sales/design-desk), a question of the floor (modules/sales/orders/owr-walk-gaps), a file the customer asked for
 * (modules/sales/customer-file-asks), @ (./chat/mentions). Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/threads/designer-wall`.
 */

type Json = Record<string, any>
const NS = 'desw'
/** Words the customer and the office share: a designer never reads one of them. */
const SHARED = { order: 'WALLWORDS-ORDER the logo is 8 cm', reply: 'WALLWORDS-REPLY we send it tomorrow', general: 'WALLWORDS-GENERAL call me about the new season', group: 'WALLWORDS-GROUP sizes for the team', sent: 'WALLWORDS-SENT please hurry' }
const OFFICE_NOTE = 'OFFICEWORDS draw the back like last year'
/** A sum typed on an office note (its own field): a designer holds no price right, so no card, search hit, list line or answer holds it. */
const SUM = { value: 987_654, shown: /987[.,  ]?654|9[.,  ]?876[.,]54/ }
/** A way to reach a person of the customer, planted where the seeds hold none. */
const REACH = { email: 'reach.me.personally@brand-a.example', phone: '+39 347 000 1122' }

let h: Harness
let world: S3World
let designer: Browser
let designerId = ''
let buyer: Browser
const R = { order: '', other: '', sent: '', asked: '', group: '', photo: '', voice: '', secret: '', note: '' }
let serial = 0

const admin = <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => adminOf(h)<T>(sql, values)
const key = () => ({ headers: { 'idempotency-key': `${NS}-${++serial}-${newId()}` } })
const refusal = (answer: Answer): string[] => ((answer.body as Json)?.error?.issues ?? []).map((issue: Json) => issue.path)
const text = (value: unknown): string => JSON.stringify(value)
const messagesOn = async (recordId: string) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [recordId]))[0]!.n

let salesId = ''
let signedIn: Browser | null = null
/** One person of Sales, signed in once. */
async function salesPerson(): Promise<Browser> {
  if (signedIn) return signedIn
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `sam.sales.${NS}@seed-a.example.com`, role: 'sales' })
  salesId = user.id
  const sales = new Browser(h.app)
  expect((await sales.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, sales) // a role that asks for two-factor holds nothing without it
  return (signedIn = sales)
}

beforeAll(async () => {
  h = await startHarness('designer_wall')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, NS)
  buyer = await portalAs(h, world, world.people.buyer)
  R.order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  R.other = await idOf(h, world, 'SalesOrder', 'SEED-SO-0003')
  R.sent = await idOf(h, world, 'PortalOrderRequest', 'SEED-RQ-0001')
  R.asked = await idOf(h, world, 'PortalOrderRequest', 'SEED-RQ-0002')
  // The designer: the ready-made role, a real password.
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `dora.designer.${NS}@seed-a.example.com`, role: 'designer' })
  designerId = user.id
  designer = new Browser(h.app)
  expect((await designer.signIn(NS, user.email, user.password)).status).toBe(200)
  // On ONE order by the office; given to the customer; its named designer; in one of its groups.
  await onOrder(h, world, 'SalesOrder', R.order, designerId)
  await pooled(h, world, world.p1, designerId)
  await planted(h, [{ sql: `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "factoryDesignerId", "createdAt", "updatedAt") VALUES ($1, $2, $1, true, $3, now(), now()) ON CONFLICT (id) DO UPDATE SET "factoryDesignerId" = $3`, values: [world.p1, world.tenantId, designerId] }])
  R.group = await groupOf(h, world, world.p1, 'Team 2027', world.office.owner, [designerId, world.people.buyer.id])
  // The office's note, then what the customer and the office say to each other — on the order, in the general chat, in the group, on a sent order.
  R.note = (await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: OFFICE_NOTE })).messageId
  await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: 'OFFICEWORDS the price we agreed is on this note', amount: { value: SUM.value, currency: 'EUR' } })
  const reply = await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: SHARED.reply, direction: 'OUTBOUND', channel: 'PORTAL' })
  R.secret = await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, SHARED.order)
  for (const [type, id, words] of [['Party', world.p1, SHARED.general], ['ChatGroup', R.group, SHARED.group], ['PortalOrderRequest', R.sent, SHARED.sent]] as const) {
    const thread = await written(h, world, { type, id }, { bodyText: `${words} (the office)`, direction: 'OUTBOUND', channel: 'PORTAL' })
    await postedByPortal(h, world, thread.threadId, world.p1, world.people.buyer, words)
  }
  R.photo = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up mockup.jpg', partyId: world.p1 })
  R.voice = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'AUDIO', name: 'Made-up voice.webm', partyId: world.p1 })
  await planted(h, [
    { sql: `UPDATE "PartyContact" SET email = $2, phone = $3 WHERE id = (SELECT id FROM "PartyContact" WHERE "partyId" = $1 ORDER BY id LIMIT 1)`, values: [world.p1, REACH.email, REACH.phone] },
  ])
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('WAYS: from the designer to the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the general chat of a customer: not in the list, not opened, not answered — of any customer', async () => {
    const list = await designer.get('/chat/conversations?tab=ALL&limit=50')
    expect(list.status, text(list.body)).toBe(200)
    expect((list.body.rows as Json[]).filter((row) => row.key.recordType === 'Party')).toEqual([])
    for (const partyId of [world.p1, world.p3]) {
      const before = await messagesOn(partyId)
      expect((await designer.get(`/threads/Party/${partyId}`)).status).toBe(404)
      expect((await designer.get(`/chat/threads/Party/${partyId}/people`)).status).toBe(404)
      expect((await designer.get(`/chat/threads/Party/${partyId}/media?kind=PHOTO`)).status).toBe(404)
      for (const door of ['replies', 'notes']) expect((await designer.post(`/threads/Party/${partyId}/${door}`, { body: 'Made-up: hello from the designer' }, key())).status, door).toBe(404)
      expect(await messagesOn(partyId)).toBe(before)
    }
  })

  it('who is in a group and who follows an order: the customer by its name, never which person; the office reads the person', async () => {
    await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "partyId") VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED', $5)`, values: [newId(), world.tenantId, R.order, world.people.buyer.id, world.p1] }])
    const { person, customer } = (await adminOf(h)<{ person: string; customer: string }>(`SELECT u."displayName" AS person, COALESCE(p."tradeName", p."legalName") AS customer FROM "User" u JOIN "Party" p ON p.id = u."partyId" WHERE u.id = $1`, [world.people.buyer.id]))[0]!
    const group = await designer.get(`/chat/threads/ChatGroup/${R.group}/people`)
    expect(group.status, text(group.body)).toBe(200)
    expect((group.body.people as Json[]).filter((one) => one.side === 'CUSTOMER')).toEqual([expect.objectContaining({ userId: null, name: customer, mentionable: false, mayTakeOut: false })])
    const order = await designer.get(`/chat/threads/SalesOrder/${R.order}/people`)
    const followers = await designer.get(`/threads/SalesOrder/${R.order}/followers`)
    expect((followers.body.followers as Json[]).find((one) => one.outside)).toMatchObject({ name: customer })
    for (const answer of [group, order, followers]) expect(text(answer.body)).not.toContain(person)
    const seen = await listFollowers(officeAs(h, world, world.office.owner, everywhere(['threads.read', 'orders.view', 'parties.view'])), { type: 'SalesOrder', id: R.order })
    expect(seen.followers.find((one) => one.outside)).toMatchObject({ name: person })
  })

  it("the order's chat: the office's words alone; a word to the customer is refused before anything is written, a note to the office is not", async () => {
    const read = await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)
    expect(read.status, text(read.body)).toBe(200)
    expect(read.body.contact).toBe('NONE')
    expect(text(read.body)).toContain(OFFICE_NOTE)
    expect(text(read.body)).not.toContain('WALLWORDS')
    expect((read.body.messages as Json[]).map((message) => message.id)).not.toContain(R.secret)
    const before = await messagesOn(R.order)
    const refused = await designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: 'Made-up: write to me directly' }, key())
    expect(refused.status, text(refused.body)).toBe(403)
    expect(refusal(refused)).toEqual(['refusal/DESIGNER_ONLY_OFFICE'])
    // A quote of the customer's words is as unknown as a wrong id: a note never carries them to who may not read them.
    expect((await designer.post(`/threads/SalesOrder/${R.order}/notes`, { body: 'Made-up: see above', replyToMessageId: R.secret }, key())).status).toBe(400)
    expect(await messagesOn(R.order)).toBe(before)
    const note = await designer.post(`/threads/SalesOrder/${R.order}/notes`, { body: 'Made-up: the back is ready' }, key())
    expect(note.status, text(note.body)).toBe(201)
    expect(text((await buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`)).body)).not.toContain('the back is ready')
  })

  it('a voice message, a group, a sent order, any other conversation of the customer: nothing goes out, nothing shared is read', async () => {
    const voice = await designer.post(`/chat/threads/SalesOrder/${R.order}/voice`, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 100, sha256: 'a'.repeat(64), durationSeconds: 3, audience: 'PARTNER' }, key())
    expect(voice.status, text(voice.body)).toBe(403)
    expect(refusal(voice)).toEqual(['refusal/DESIGNER_ONLY_OFFICE'])
    const group = await designer.get(`/threads/ChatGroup/${R.group}?limit=200`)
    expect(text(group.body)).not.toContain('WALLWORDS')
    const others: [string, string][] = [['ChatGroup', R.group], ['PortalOrderRequest', R.sent], ['SalesOrder', R.other]]
    for (const [type, table] of [['Inquiry', 'Inquiry'], ['SampleRound', 'SampleRound'], ['Project', 'Project'], ['Complaint', 'Complaint'], ['ReturnAuthorisation', 'ReturnAuthorisation']] as const) {
      const row = (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "partyId" = $1 ORDER BY id LIMIT 1`, [world.p1]))[0]
      if (row) others.push([type, row.id])
    }
    for (const [type, id] of others) {
      const words = `WALLWORDS-OTHER on ${type}`
      if (type !== 'ChatGroup' && type !== 'PortalOrderRequest') await written(h, world, { type, id }, { bodyText: words, direction: 'OUTBOUND', channel: 'PORTAL' })
      const before = await messagesOn(id)
      expect([403, 404], type).toContain((await designer.post(`/threads/${type}/${id}/replies`, { body: 'Made-up: hello' }, key())).status)
      expect(await messagesOn(id), type).toBe(before)
      expect(text((await designer.get(`/threads/${type}/${id}?limit=200`)).body), type).not.toContain('WALLWORDS')
    }
  })

  it('what the customer asks for in words — a file, and why it asks again — is a word to the office, not a fact of the order', async () => {
    const thread = (await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [R.order]))[0]!.id
    const [again, fact] = [newId(), newId()]
    const quiet = (id: string, eventKey: string, args: Json) => ({
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "bodyText", "eventKey", "eventArgs", at, "createdAt")
            VALUES ($1, $2, $3, $4, 'OUTBOUND', 'PARTNER', 'PORTAL', 'SYSTEM', 'Made-up line.', $5, $6::jsonb, now(), now())`,
      values: [id, world.tenantId, thread, world.p1, eventKey, JSON.stringify(args)],
    })
    await planted(h, [quiet(again, 'quiet.fileAskedAgain', { by: 'CUSTOMER', what: 'WALLWORDS-ASK the back', why: 'WALLWORDS-WHY too dark' }), quiet(fact, 'quiet.promiseSet', { by: 'FACTORY', day: '2027-02-01' })])
    const read = await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)
    const ids = (read.body.messages as Json[]).map((message) => message.id)
    expect(ids).toContain(fact)
    expect(ids).not.toContain(again)
    expect(text(read.body)).not.toContain('WALLWORDS')
  })

  it('a sum on an office note: the note is read, the sum is not — in the chat, the search, the list, the timeline', async () => {
    for (const url of [`/threads/SalesOrder/${R.order}?limit=200`, '/chat/search?q=OFFICEWORDS&kind=ALL&limit=50', '/search?q=OFFICEWORDS', '/chat/conversations?tab=ALL&limit=50', `/threads/SalesOrder/${R.order}/timeline`]) {
      const answer = await designer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBe(200)
      expect(text(answer.body), url).not.toMatch(SUM.shown)
    }
    expect(text((await designer.get(`/threads/SalesOrder/${R.order}?limit=200`)).body)).toContain('the price we agreed is on this note')
  })

  it('search, the chat list, the counts, the media and the pins say nothing of what the customer wrote', async () => {
    const pinned = await (async () => {
      const thread = (await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1`, [R.order]))[0]!.id
      await planted(h, [{ sql: `INSERT INTO "ThreadPin" (id, "tenantId", "threadId", "messageId", "partyId", key, "pinnedById", "pinnedAt") VALUES ($1, $2, $3, $4, $6, $7, $5, now())`, values: [newId(), world.tenantId, thread, R.secret, world.office.owner, world.p1, `pin:${thread}:${R.secret}`] }])
      return thread
    })()
    expect(pinned).toBeTruthy()
    for (const url of ['/chat/search?q=WALLWORDS&kind=ALL&limit=50', '/search?q=WALLWORDS', '/chat/conversations?tab=ALL&limit=50', '/chat/count', `/threads/SalesOrder/${R.order}/pins`, `/chat/threads/SalesOrder/${R.order}/media?kind=PHOTO`, `/threads/SalesOrder/${R.order}/timeline`, `/threads/SalesOrder/${R.order}/emails`, '/threads/waiting']) {
      const answer = await designer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBeLessThan(500)
      expect(text(answer.body), url).not.toContain('WALLWORDS')
      expect(text(answer.body), url).not.toContain(R.secret)
    }
    const unread = await designer.post('/threads/unread', { records: [{ recordType: 'SalesOrder', recordId: R.order }, { recordType: 'Party', recordId: world.p1 }] })
    expect(text(unread.body)).not.toContain(R.secret)
    // The voice of the customer is its words: as unknown as a wrong id. The picture of the order is the work.
    expect((await designer.get(`/files/${R.voice}`)).status).toBe(404)
    const files = await designer.get(`/files?recordType=SalesOrder&recordId=${R.order}`)
    expect(text(files.body)).not.toContain(R.voice)
    expect(text(files.body)).toContain(R.photo)
  })
})

describe('WAYS: from the customer to the designer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer finds no designer: not by name, not to pick, not to add, not to take out', async () => {
    const name = (await admin<{ displayName: string }>('SELECT "displayName" FROM "User" WHERE id = $1', [designerId]))[0]!.displayName
    for (const url of ['/portal/factory-designer', '/portal/factory-people', '/portal/chat/pick-list', `/portal/chat/threads/SalesOrder/${R.order}/people`, `/portal/chat/threads/Party/${world.p1}/people`, `/portal/threads/SalesOrder/${R.order}?limit=200`, `/portal/chat/threads/ChatGroup/${R.group}/people`]) {
      const answer = await buyer.get(url)
      expect(answer.status, `${url} ${text(answer.body)}`).toBeLessThan(500)
      expect(text(answer.body), url).not.toContain(name)
      expect(text(answer.body), url).not.toContain(designerId)
    }
    const people = `/portal/chat/threads/SalesOrder/${R.order}/people`
    const before = await admin(`SELECT "userId" FROM "RecordFollower" WHERE "recordId" = ANY($1::uuid[]) ORDER BY "userId"`, [[R.order, R.other]])
    for (const answer of [await buyer.post(people, { userId: designerId }, key()), await buyer.send('DELETE', `${people}/${designerId}`, undefined, key()), await buyer.post(`/portal/chat/threads/SalesOrder/${R.other}/people`, { userId: designerId }, key()), await buyer.post('/portal/chat/groups', { name: 'Only us two', people: [designerId] }, key())]) {
      expect(answer.status, text(answer.body)).toBeGreaterThanOrEqual(400)
      expect(answer.status, text(answer.body)).toBeLessThan(500)
      expect(text(answer.body)).not.toContain(name)
    }
    expect(await admin(`SELECT "userId" FROM "RecordFollower" WHERE "recordId" = ANY($1::uuid[]) ORDER BY "userId"`, [[R.order, R.other]])).toEqual(before)
    expect(await admin(`SELECT 1 FROM "ChatGroup" WHERE name = 'Only us two'`)).toEqual([])
  })
})

describe('KEEPS: the work, and the office', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the designer opens the order they were given and no other, though they are the customer’s named designer; the desk lists it', async () => {
    expect((await designer.get(`/sales/orders/${R.order}`)).status).toBe(200)
    expect((await designer.get(`/sales/orders/${R.other}`)).status).toBe(403)
    const desk = await designer.get('/design-desk')
    expect(desk.status, text(desk.body)).toBe(200)
    expect((desk.body.asked as Json[]).map((row) => row.id)).toEqual([R.order])
    expect(text(desk.body)).not.toContain('SEED-SO-0003')
  })

  it('the pictures of the orders and sent orders they were given, and of no other', async () => {
    const requests = async () => ((await designer.post('/sales/order-requests/pictures', { requestIds: [R.sent] })).body.pictures as Json[]).map((picture) => picture.id)
    expect(await requests()).toEqual([])
    expect(((await designer.post('/sales/orders/pictures', { orderIds: [R.order, R.other] })).body.pictures as Json[]).map((picture) => picture.id)).toEqual([R.order])
    await onOrder(h, world, 'PortalOrderRequest', R.sent, designerId)
    try {
      expect(await requests()).toEqual([R.sent])
    } finally {
      await admin(`DELETE FROM "RecordFollower" WHERE "recordId" = $1 AND "userId" = $2`, [R.sent, designerId])
    }
  })

  it('what the customer typed with its order is the brief, without a way to a person in it; the office reads it whole', async () => {
    const typed = `Made-up brief: the logo 22 cm wide, ring ${REACH.phone} or write to ${REACH.email}`
    await planted(h, [{ sql: `UPDATE "PortalOrderRequest" SET note = $2 WHERE id = $1`, values: [R.sent, typed] }])
    await onOrder(h, world, 'PortalOrderRequest', R.sent, designerId)
    try {
      for (const url of [`/sales/order-requests/${R.sent}`, `/sales/order-requests/${R.sent}/draft`]) {
        const read = await designer.get(url)
        if (read.status === 404 || read.status === 409) continue // a read of a draft alone
        expect(read.status, `${url} ${text(read.body)}`).toBe(200)
        expect(text(read.body), url).toContain('the logo 22 cm wide, ring •••')
        for (const way of [REACH.phone, REACH.email]) expect(text(read.body), url).not.toContain(way)
      }
      expect(text((await (await salesPerson()).get(`/sales/order-requests/${R.sent}`)).body)).toContain(REACH.phone)
    } finally {
      await admin(`DELETE FROM "RecordFollower" WHERE "recordId" = $1 AND "userId" = $2`, [R.sent, designerId])
    }
  })

  it('the office reads and answers all of it, and learns who of its people has no contact', async () => {
    const thread = await buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`)
    expect(text(thread.body)).toContain(SHARED.reply)
    const sales = await salesPerson()
    const read = await sales.get(`/threads/SalesOrder/${R.order}?limit=200`)
    expect(read.body.contact).toBeUndefined()
    for (const words of [SHARED.order, SHARED.reply, OFFICE_NOTE]) expect(text(read.body)).toContain(words)
    expect((await sales.post(`/threads/Party/${world.p1}/replies`, { body: 'Made-up: the office answers as always' }, key())).status).toBe(201)
    const people = await sales.get(`/chat/threads/SalesOrder/${R.order}/people`)
    expect((people.body.people as Json[]).find((person) => person.userId === designerId)).toMatchObject({ contact: 'NONE', mentionable: false })
  })
})

// ---- the writes -----------------------------------------------------------------------------------------------------------------------
/** What a write is tried with, on this record. `opens` false: a designer is refused on their own order too (the office's act), so only the far order says anything. */
interface Door {
  readonly url?: string
  readonly body?: unknown
  readonly opens?: boolean
}

describe('WRITES: an order the office did not give', { timeout: 15 * 60_000 }, () => {
  const upload = (recordId: string, recordType = 'SalesOrder') => ({ companyId: world.companyA, recordType, recordId, kind: 'DOCUMENT', originalName: 'Made-up.pdf', contentType: 'application/pdf', sizeBytes: 12, sha256: 'a'.repeat(64) })
  const due = () => new Date(Date.now() + 5 * 86_400_000).toISOString()
  /**
   * EVERY write of a designer that names an order: tried on the order they are on (it opens: the request is a good one) and on one they are not
   * on (it does not). A route of a conversation added later has no line here and fails the test below until it has one.
   */
  const DOORS: Readonly<Record<string, (id: string) => Door>> = {
    'PUT /threads/:recordType/:recordId/followers/me': () => ({ body: { following: true, muted: false } }),
    'POST /threads/:recordType/:recordId/followers': () => ({ body: { userId: world.office.owner }, opens: false }),
    'PUT /threads/:recordType/:recordId/owner': () => ({ body: { ownerId: null } }),
    'PUT /threads/:recordType/:recordId/done': () => ({ body: { done: true } }),
    'PUT /threads/:recordType/:recordId/draft': () => ({ body: { body: 'Made-up: half a thought' } }),
    'DELETE /threads/:recordType/:recordId/draft': () => ({}),
    'POST /threads/:recordType/:recordId/notes': () => ({ body: { body: 'Made-up: a note' } }),
    'POST /threads/:recordType/:recordId/replies': () => ({ body: { body: 'Made-up: a word' }, opens: false }),
    'POST /threads/:recordType/:recordId/replies/waiting': () => ({ body: { body: 'Made-up: a word that waits' }, opens: false }),
    // A mail of the customer put in by hand is the customer's words: only who may answer the customer brings one (its own test is below).
    'POST /threads/:recordType/:recordId/mails': () => ({ body: { text: 'Made-up: their words', contactId: newId(), at: new Date().toISOString() }, opens: false }),
    'POST /threads/:recordType/:recordId/mails/read': () => ({ body: { mail: 'Made-up: a dropped file' }, opens: false }),
    'POST /threads/:recordType/:recordId/mails/file': () => ({ body: { mail: 'Made-up: a dropped file' }, opens: false }),
    'POST /threads/:recordType/:recordId/mails/invoices': () => ({ body: { mail: 'Made-up: a dropped file' }, opens: false }),
    'POST /threads/:recordType/:recordId/designer-passes': () => ({ body: { kind: 'ASK' }, opens: false }),
    'POST /threads/:recordType/:recordId/read': () => ({ body: {} }),
    'POST /threads/:recordType/:recordId/unread': (id) => ({ body: { messageId: firstOf(id) } }),
    'PUT /threads/:recordType/:recordId/pins/:messageId': (id) => ({ url: `/threads/SalesOrder/${id}/pins/${firstOf(id)}`, body: {} }),
    'DELETE /threads/:recordType/:recordId/pins/:messageId': (id) => ({ url: `/threads/SalesOrder/${id}/pins/${firstOf(id)}`, opens: false }),
    'POST /chat/threads/:recordType/:recordId/voice': () => ({ body: { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 100, sha256: 'b'.repeat(64), durationSeconds: 3, audience: 'OFFICE' } }),
    'POST /chat/threads/SalesOrder/:recordId/floor-notes': () => ({ body: { body: 'Made-up: for the floor' }, opens: false }),
    'POST /tasks': (id) => ({ body: { title: 'Made-up: look at it', record: { type: 'SalesOrder', id }, assigneeId: designerId } }),
    'POST /reminders': (id) => ({ body: { record: { type: 'SalesOrder', id }, kind: 'AT_TIME', remindAt: due() } }),
    'POST /files': (id) => ({ body: upload(id) }),
    'POST /approvals-out': (id) => ({ body: { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: id, question: 'Made-up: is it right?', dueAt: due(), send: false, language: 'en' }, opens: false }),
    'POST /sales/orders/:orderId/seen': (id) => ({ url: `/sales/orders/${id}/seen`, body: {} }),
    'POST /sales/orders/:orderId/unread': (id) => ({ url: `/sales/orders/${id}/unread`, body: {} }),
    'POST /sales/orders/:orderId/file-asks': (id) => ({ url: `/sales/orders/${id}/file-asks`, body: { words: 'Made-up: the pattern', fileKind: 'DOCUMENT', target: { type: 'SALES_ORDER' }, who: { kind: 'PERSON', userId: world.office.owner }, dueOn: due().slice(0, 10) }, opens: false }),
    'POST /sales/orders/:orderId/files/previews': (id) => ({ url: `/sales/orders/${id}/files/previews`, body: { fileIds: [R.photo] }, opens: false }),
  }
  /** Named by an order too, and closed by another right than being on it (its own test says so). */
  const ELSEWHERE = new Set(['PUT /fields/values/:recordType/:recordId'])
  const first = new Map<string, string>()
  const firstOf = (recordId: string): string => first.get(recordId)!
  const doorOf = async (route: string, id: string): Promise<Answer> => {
    const [method, path] = route.split(' ') as ['POST' | 'PUT' | 'DELETE', string]
    const door = DOORS[route]!(id)
    freshGuard(h)
    return designer.send(method, door.url ?? path.replace(':recordType', 'SalesOrder').replace(':recordId', id), door.body, key())
  }
  /** All that stands about an order: a write that was refused leaves every number as it was. */
  const standsOn = async (id: string): Promise<Json> => {
    const count = async (table: string, where = '"recordId" = $1') => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE ${where}`, [id]))[0]!.n
    const [thread] = await admin(`SELECT "ownerId", "doneAt", status::text AS status FROM "Thread" WHERE "recordId" = $1`, [id])
    return { thread, follows: await count('RecordFollower'), drafts: await count('ComposerDraft'), tasks: await count('Task'), reminders: await count('Reminder'), files: await count('StoredFile'), messages: await messagesOn(id), waits: await count('ChatWait'), asks: await count('ApprovalRequest'), passes: await count('DesignerPass') }
  }
  const followsOf = (id: string, userId: string) => admin(`SELECT reason::text AS reason, muted, "createdById" FROM "RecordFollower" WHERE "recordId" = $1 AND "userId" = $2`, [id, userId])

  beforeAll(async () => {
    const reply = await written(h, world, { type: 'SalesOrder', id: R.other }, { bodyText: 'WALLWORDS-FAR we answer soon', direction: 'OUTBOUND', channel: 'PORTAL' })
    await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, 'WALLWORDS-FAR and when?')
    first.set(R.other, (await written(h, world, { type: 'SalesOrder', id: R.other }, { bodyText: 'OFFICEWORDS-FAR a note of the office' })).messageId)
    first.set(R.order, R.note)
  })

  it('every write that names an order opens on the one they are on, and is as unknown as a wrong id on any other: nothing moves there', async () => {
    const before = await standsOn(R.other)
    const wrong: string[] = []
    for (const route of Object.keys(DOORS)) {
      const far = await doorOf(route, R.other)
      if (far.status < 400 || far.status >= 500) wrong.push(`${route} on an order they are not on: ${far.status} ${text(far.body).slice(0, 200)}`)
      if (far.status === 400) wrong.push(`${route}: the request itself was refused, so it proves nothing: ${text(far.body).slice(0, 300)}`)
      if (/WALLWORDS|OFFICEWORDS/.test(text(far.body))) wrong.push(`${route} tells words of the order`)
      expect(await standsOn(R.other), route).toEqual(before)
    }
    expect(wrong).toEqual([])
    for (const route of Object.keys(DOORS).filter((name) => DOORS[name]!(R.order).opens !== false)) {
      const near = await doorOf(route, R.order)
      if (near.status >= 300) wrong.push(`${route} on their own order: ${near.status} ${text(near.body).slice(0, 300)}`)
    }
    expect(wrong).toEqual([])
  })

  it('a mail of the customer put in by hand: not even on their own order, and nothing of it stays', async () => {
    const before = await standsOn(R.order)
    const mails = Object.keys(DOORS).filter((route) => route.includes('/mails'))
    expect(mails).toHaveLength(4)
    for (const route of mails) {
      const near = await doorOf(route, R.order)
      expect([near.status, refusal(near)], `${route} ${text(near.body)}`).toEqual([403, ['refusal/DESIGNER_ONLY_OFFICE']])
      expect(await standsOn(R.order), route).toEqual(before)
    }
  })

  it('no write of a conversation is missing above', async () => {
    const named = (await designerRoutes((method) => method !== 'GET')).filter((route) => /:recordType\/:recordId|SalesOrder\/:recordId/.test(route))
    expect(named.length).toBeGreaterThan(12)
    expect(named.filter((route) => !(route in DOORS) && !ELSEWHERE.has(route))).toEqual([])
  })

  it('many at once: the orders they are not on are left out', async () => {
    const before = await standsOn(R.other)
    const task = await designer.post('/tasks/batch', { title: 'Made-up: for all', records: [{ type: 'SalesOrder', id: R.other }], assignee: { userId: designerId } }, key())
    expect(task.body, text(task.body)).toMatchObject({ made: [], skipped: [{ code: 'NOT_FOUND', label: null }] })
    const notes = await designer.post('/production/notes', { records: [{ type: 'SalesOrder', id: R.other }], body: 'Made-up: to all of them' }, key())
    expect(notes.status, text(notes.body)).toBeLessThan(500)
    const seen = await designer.post('/sales/orders/seen-many', { ids: [R.other] }, key())
    expect(seen.body, text(seen.body)).toMatchObject({ marked: 0 })
    const unread = await designer.post('/threads/unread', { records: [{ recordType: 'SalesOrder', recordId: R.other }], readable: true })
    expect(text(unread.body)).not.toContain('"readable":true')
    expect(await standsOn(R.other)).toEqual(before)
  })

  it('what is told of an order they are not on: no summary, no people to name, no tasks, no files', async () => {
    for (const url of [`/records/SalesOrder/${R.other}/summary`, `/threads/SalesOrder/${R.other}/people`, `/threads/SalesOrder/${R.other}/followers`, `/tasks?scope=RECORD&recordType=SalesOrder&recordId=${R.other}`]) expect((await designer.get(url)).status, url).toBe(404)
    const file = await fileOf(h, world, { type: 'SalesOrder', id: R.other }, { kind: 'DOCUMENT', name: 'Made-up far.pdf' })
    expect((await designer.get(`/files/${file}`)).status).toBe(404)
    expect(text((await designer.get(`/files?recordType=SalesOrder&recordId=${R.other}`)).body)).not.toContain(file)
  })

  it('the numbers on the task tiles say nothing of an order they are not on: they count what the list shows, and no more', async () => {
    const sales = await salesPerson()
    const customerOf = async (orderId: string) => (await admin<{ partyId: string }>(`SELECT "partyId" FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!.partyId
    const read = async (who: Browser, orderId: string) => {
      const answer = await who.get(`/tasks?scope=PARTY&partyId=${await customerOf(orderId)}&limit=100`)
      expect(answer.status, text(answer.body)).toBe(200)
      return { noDate: (answer.body.tiles as Json[]).find((tile) => tile.tile === 'NO_DATE')!.count as number, titles: (answer.body.items as Json[]).map((item) => item.title as string) }
    }
    for (const [orderId, title, reached] of [[R.other, 'Made-up: far task', 0], [R.order, 'Made-up: near task', 1]] as const) {
      const [theirs, office] = [await read(designer, orderId), await read(sales, orderId)]
      const made = await sales.post('/tasks', { title, record: { type: 'SalesOrder', id: orderId }, assigneeId: null }, key())
      expect(made.status, text(made.body)).toBe(201)
      const after = await read(designer, orderId)
      expect([after.noDate - theirs.noDate, after.titles.includes(title)], title).toEqual([reached, reached === 1])
      // The office reads and counts both.
      const officeAfter = await read(sales, orderId)
      expect([officeAfter.noDate - office.noDate, officeAfter.titles.includes(title)], title).toEqual([1, true])
    }
  })

  it('a follow row they made themselves gives nothing, can be left, and makes room for the office’s', async () => {
    await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE', $4)`, values: [newId(), world.tenantId, R.other, designerId] }])
    expect((await designer.get(`/threads/SalesOrder/${R.other}`)).status).toBe(404)
    expect((await designer.get(`/sales/orders/${R.other}`)).status).toBe(403)
    expect(text((await designer.get('/chat/conversations?tab=ALL&limit=50')).body)).not.toContain(R.other)
    // The office puts them on: now they are.
    const sales = await salesPerson()
    const put = await sales.post(`/chat/threads/SalesOrder/${R.other}/people`, { userId: designerId }, key())
    expect(put.status, text(put.body)).toBe(200)
    expect(await followsOf(R.other, designerId)).toEqual([{ reason: 'ADDED', muted: false, createdById: salesId }])
    expect((await designer.get(`/threads/SalesOrder/${R.other}`)).status).toBe(200)
    // And off again: a row of their own that is left over they may always leave.
    expect((await sales.send('DELETE', `/chat/threads/SalesOrder/${R.other}/people/${designerId}`, undefined, key())).status).toBe(200)
    expect((await designer.get(`/threads/SalesOrder/${R.other}`)).status).toBe(404)
    await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE', $4)`, values: [newId(), world.tenantId, R.other, designerId] }])
    const left = await designer.put(`/threads/SalesOrder/${R.other}/followers/me`, { following: false }, key())
    expect(left.status, text(left.body)).toBe(200)
    expect(left.body).toMatchObject({ me: { following: false }, followers: [] })
    expect(await followsOf(R.other, designerId)).toEqual([])
  })

  it('a designer gives an order to nobody: not by adding, not by naming, not by a task; their own "stop following" only turns the bell off', async () => {
    const second = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `dino.designer.${NS}@seed-a.example.com`, role: 'designer' })
    expect((await designer.post(`/threads/SalesOrder/${R.order}/followers`, { userId: second.id }, key())).status).toBe(403)
    const named = await designer.post(`/threads/SalesOrder/${R.order}/notes`, { body: 'Made-up: @Dino look', mentions: [second.id] }, key())
    expect(named.status, text(named.body)).toBe(400)
    expect(text((await designer.get(`/threads/SalesOrder/${R.order}/people`)).body)).not.toContain(second.id)
    await designer.post('/tasks', { title: 'Made-up: Dino, look', record: { type: 'SalesOrder', id: R.order }, assigneeId: second.id }, key())
    expect(await followsOf(R.order, second.id)).toEqual([])
    const quiet = await designer.put(`/threads/SalesOrder/${R.order}/followers/me`, { following: false }, key())
    expect(quiet.body, text(quiet.body)).toMatchObject({ me: { following: true, muted: true } })
    expect((await designer.get(`/threads/SalesOrder/${R.order}`)).status).toBe(200)
    expect((await designer.put(`/threads/SalesOrder/${R.order}/followers/me`, { following: true, muted: false }, key())).body).toMatchObject({ me: { following: true, muted: false } })
  })

  it('the live stream: ids of the order they are on, none of another; the office gets both', async () => {
    const listeners = new Set<(message: LiveMessage) => void>()
    useLiveFeed({ listen: async (_tenant: string, listener: (message: LiveMessage) => void) => (listeners.add(listener), async () => void listeners.delete(listener)) } as unknown as LiveFeed)
    try {
      const open = async (person: Browser) => {
        const response = await h.app.inject({ method: 'GET', url: '/live', headers: { cookie: [...person.cookies].map(([name, value]) => `${name}=${value}`).join('; ') }, payloadAsStream: true })
        expect(response.statusCode).toBe(200)
        let heard = ''
        response.stream().on('data', (chunk: Buffer) => (heard += chunk.toString('utf8')))
        return () => heard
      }
      const dora = await open(designer)
      const sam = await open(await salesPerson())
      const message = (type: string, subject: string, fields: Json): LiveMessage => ({ tenantId: world.tenantId, eventId: newId(), type, version: 1, subject, companyId: world.companyA, siteId: null, occurredAt: new Date().toISOString(), fields, partyIds: [world.p1] })
      const posted = (recordType: string, recordId: string) => message('thread.message_posted', recordId, { threadId: newId(), messageId: newId(), recordType, recordId })
      const last = posted('SalesOrder', R.order)
      const all = [posted('SalesOrder', R.other), message('thread.followers_changed', R.other, { recordType: 'SalesOrder', recordId: R.other }), posted('PortalOrderRequest', R.sent), posted('Party', world.p1), last]
      expect(listeners.size).toBe(2)
      for (const each of all) for (const listener of listeners) listener(each)
      await expect.poll(dora, { timeout: 20_000 }).toContain(last.eventId)
      for (const each of all) {
        await expect.poll(sam, { timeout: 20_000 }).toContain(each.eventId)
        if (each !== last) expect(dora()).not.toContain(each.eventId)
      }
      expect(dora()).not.toContain(R.other)
    } finally {
      useLiveFeed(undefined)
    }
  })
})

// ---- the sweep ------------------------------------------------------------------------------------------------------------------------
interface Swept {
  readonly route: string
  readonly url: string
  readonly status: number
}

/** Every route an office person with the designer's role may call, as "METHOD /path": the manifests of every routes file of the app. */
async function designerRoutes(wanted: (method: string) => boolean): Promise<string[]> {
  const held = new Set<string>(templateOf('designer')!.permissions as readonly string[])
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const out: string[] = []
  for (const file of routesFiles(root)) {
    const manifestFile = join(dirname(file), 'manifest.ts')
    if (!existsSync(manifestFile)) continue
    const { manifest } = (await import(pathToFileURL(manifestFile).href)) as { manifest?: Record<string, Json> }
    for (const [route, entry] of Object.entries(manifest ?? {})) {
      if (!wanted(route.split(' ')[0]!) || !Array.isArray(entry.audiences) || !entry.audiences.includes('office')) continue
      const needs = [entry.permission, ...(entry.permissions ?? []), ...(entry.anyOf ?? [])].flat().filter(Boolean) as string[]
      if (needs.some((permission) => held.has(permission) || permission === 'signed-in' || permission === 'none')) out.push(route)
    }
  }
  return out.sort()
}

describe('SWEEP: no way to a person of the customer in any answer', { timeout: 30 * 60_000 }, () => {
  /** The records a `recordType` / `recordId` pair names, all of customer A. */
  const RECORDS = (): [string, string][] => [['SalesOrder', R.order], ['Party', world.p1], ['PortalOrderRequest', R.sent], ['PortalOrderRequest', R.asked], ['ChatGroup', R.group]]
  /** Parameters whose table is not their name. */
  const TABLES: Readonly<Record<string, string>> = { orderId: 'SalesOrder', salesOrderId: 'SalesOrder', customerId: 'Party', partyId: 'Party', requestId: 'PortalOrderRequest', fileId: 'StoredFile', contactId: 'PartyContact', addressId: 'PartyAddress', lineId: 'SalesOrderLine', roundId: 'SampleRound', companyId: 'Company', siteId: 'Site', userId: 'User', styleId: 'Style', revisionId: 'StyleRevision' }
  let tables = new Map<string, Set<string>>()
  const found = new Map<string, string[]>()
  const named = (param: string, id: string) => found.set(param, [id])

  /** Up to two ids of customer A's own rows for a parameter (`xxxId`): the table of its name, else the shortest table that ends with it. */
  async function idsFor(param: string): Promise<string[]> {
    if (param === 'orderId' || param === 'salesOrderId') return [R.order]
    if (param === 'requestId') return [R.asked, R.sent]
    if (param === 'partyId' || param === 'customerId') return [world.p1]
    if (param === 'personKey') return [`u:${world.people.buyer.id}`]
    const known = found.get(param)
    if (known) return known
    const word = param.replace(/Id$/, '')
    const pascal = word.charAt(0).toUpperCase() + word.slice(1)
    const table = TABLES[param] ?? (tables.has(pascal) ? pascal : [...tables.keys()].filter((name) => name.endsWith(pascal)).sort((a, b) => a.length - b.length)[0])
    let ids: string[] = []
    if (table && tables.get(table)?.has('id')) {
      const columns = tables.get(table)!
      const where = columns.has('partyId') ? ` ORDER BY ("partyId" = '${world.p1}') DESC NULLS LAST, id` : ' ORDER BY id'
      ids = (await admin<{ id: string }>(`SELECT id::text AS id FROM "${table}"${columns.has('tenantId') ? ` WHERE "tenantId" = '${world.tenantId}'` : ''}${where} LIMIT 2`)).map((row) => row.id)
    }
    if (ids.length === 0) ids = [newId()]
    found.set(param, ids)
    return ids
  }

  /** The address with its parameters filled, every pick on its own. */
  async function addresses(route: string): Promise<string[]> {
    const params = [...route.matchAll(/:([A-Za-z]+)/g)].map((match) => match[1]!)
    let urls = [route]
    if (params.includes('recordType') && params.includes('recordId')) urls = RECORDS().map(([type, id]) => route.replace(':recordType', type).replace(':recordId', id))
    for (const param of params) {
      const next: string[] = []
      for (const url of urls) {
        if (!url.includes(`:${param}`)) next.push(url)
        else for (const id of await idsFor(param)) next.push(url.replace(`:${param}`, encodeURIComponent(id)))
      }
      urls = [...new Set(next)]
    }
    // The files that were taken out are the same address, asked for them.
    return [...urls.slice(0, 6), ...(route === '/sales/orders/:orderId/files' ? urls.map((url) => `${url}?removed=true`) : [])]
  }

  /** GET, and when the answer says which query it needs, once more with it (customer A's records; the first word an enumeration offers). */
  async function read(url: string): Promise<{ readonly url: string; readonly answer: Answer }> {
    let at = url
    let answer = await designer.get(at)
    for (let turn = 0; turn < 3 && answer.status === 400; turn += 1) {
      const issues = ((answer.body as Json)?.error?.issues ?? []) as { path: string; message: string }[]
      const missing = issues.filter((issue) => /^querystring[./]/.test(issue.path))
      if (missing.length === 0) break
      const query = new URLSearchParams(at.split('?')[1] ?? '')
      for (const issue of missing) {
        const name = issue.path.replace(/^querystring[./]/, '').split(/[./]/)[0]!
        const offered = /"([^"]+)"/.exec(issue.message)?.[1]
        query.set(name, name === 'recordType' ? 'SalesOrder' : name === 'recordId' ? R.order : /Ids?$/.test(name) ? (await idsFor(name.replace(/Ids$/, 'Id')))[0]! : offered ?? (/^(q|query)$/.test(name) ? 'Seed' : /from|to|day|date|on$/i.test(name) ? new Date().toISOString().slice(0, 10) : '10'))
      }
      at = `${url.split('?')[0]}?${query.toString()}`
      answer = await designer.get(at)
    }
    return { url: at, answer }
  }

  it('every read of a designer: no e-mail, no phone, no name of the customer’s people, not in what they typed either; no shared word, no sum', async () => {
    // One person of customer A wrote a way to them in every place of the order a customer can write in, and the designer was put on both.
    const PERSON = 'Marta Madeup'
    await typedEverywhere(h, { tenantId: world.tenantId, companyId: world.companyA, partyId: world.p1, orderId: R.order, requestId: R.asked }, { name: PERSON, email: `marta.${NS}@brand-a.example` }, `TYPED call me ${REACH.phone} or ${REACH.email}`)
    // The plant is real: Sales reads the words and the person, as they were typed, at each of these doors.
    const sam = await salesPerson()
    for (const url of [`/sales/orders/${R.order}`, `/sales/orders/${R.order}/log`, `/sales/orders/${R.order}/files`, `/sales/orders/${R.order}/line-asks`, `/sales/order-requests/${R.asked}/draft`, `/sales/order-requests/${R.asked}/log`, '/sales/orders/latest-changes?limit=7']) {
      freshGuard(h)
      const read = await sam.get(url)
      expect(read.status, `${url} ${text(read.body).slice(0, 300)}`).toBe(200)
      for (const word of [REACH.phone, PERSON]) expect(text(read.body), url).toContain(word)
    }
    for (const row of await admin<{ table: string; column: string }>(`SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns WHERE table_schema = 'public'`)) {
      if (!tables.has(row.table)) tables.set(row.table, new Set())
      tables.get(row.table)!.add(row.column)
    }
    // What reaches a person of customer A: every e-mail, phone, certified mail and web address the database keeps of it and of its people.
    const reach = new Set<string>([REACH.email, REACH.phone, PERSON])
    for (const [table, columns] of tables) {
      if (!/^(Party|User$|Portal)/.test(table) || !(columns.has('partyId') || table === 'Party')) continue
      for (const column of [...columns].filter((name) => /email|phone|^pec$|website/i.test(name))) {
        const rows = await admin<{ value: unknown }>(`SELECT DISTINCT "${column}" AS value FROM "${table}" WHERE "${table === 'Party' ? 'id' : 'partyId'}" = $1 AND "${column}" IS NOT NULL`, [world.p1])
        for (const { value } of rows) if (typeof value === 'string' && value.trim().length > 6) reach.add(value.trim())
      }
    }
    expect(reach.size).toBeGreaterThan(2)
    const swept: Swept[] = []
    const leaks: string[] = []
    for (const route of (await designerRoutes((method) => method === 'GET')).map((name) => name.slice(4))) {
      if (route === '/live' || route.startsWith('/live/')) continue // a stream, never one answer
      for (const url of await addresses(route)) {
        freshGuard(h)
        const { url: called, answer } = await read(url)
        swept.push({ route, url: called, status: answer.status })
        if (answer.status >= 300) continue
        const body = (typeof answer.body === 'string' ? answer.body : text(answer.body)).toLowerCase()
        for (const word of reach) if (body.includes(word.toLowerCase())) leaks.push(`GET ${called}: ${word}`)
        if (body.includes('wallwords')) leaks.push(`GET ${called}: a word the customer and the office share`)
        if (SUM.shown.test(body)) leaks.push(`GET ${called}: a sum`)
      }
    }
    expect(leaks).toEqual([])
    // The name the browser saves a file of the customer under is read so too; Sales saves it as it was sent.
    const file = (await admin<{ storageKey: string; originalName: string }>(`SELECT "storageKey", "originalName" FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" LIKE 'TYPED%' LIMIT 1`, [R.order]))[0]!
    const saved = (actorId: string, right: 'orders.view.own' | 'orders.view') => dispositionShown(officeAs(h, world, actorId, everywhere(['files.read', right])), { key: file.storageKey, contentType: 'image/jpeg', disposition: attachmentDisposition(file.originalName) })
    expect(await saved(salesId, 'orders.view')).toContain('000 1122')
    expect(await saved(designerId, 'orders.view.own')).not.toMatch(/000.*1122|reach\.me/)
    expect(await saved(designerId, 'orders.view.own')).toContain('.jpg')
    // Who reads every customer's orders is no designer, whatever other role they hold too.
    const both = officeAs(h, world, salesId, everywhere(['files.read', 'orders.view.own']), everywhere(['files.read', 'orders.view']))
    expect(await dispositionShown(both, { key: file.storageKey, contentType: 'image/jpeg', disposition: attachmentDisposition(file.originalName) })).toContain('000 1122')
    // The sweep reached real answers, the customer's own card and its order among them (an empty sweep proves nothing).
    const reached = new Set(swept.filter((row) => row.status < 300).map((row) => row.route))
    for (const route of ['/parties/:id', '/parties/:partyId', '/sales/orders/:orderId', '/sales/orders/:id', '/threads/:recordType/:recordId', '/chat/conversations', '/design-desk']) {
      if (swept.some((row) => row.route === route)) expect([...reached], route).toContain(route)
    }
    // … and every door a customer's own words come out of.
    for (const route of ['/sales/orders/:orderId/log', '/sales/orders/:orderId/files', '/sales/orders/:orderId/line-asks', '/sales/order-requests/:requestId/log', '/sales/order-requests/:requestId/draft', '/sales/orders/latest-changes', '/sales/orders/sheet', '/threads/:recordType/:recordId/followers', '/files']) expect([...reached], route).toContain(route)
    expect(reached.size, `of ${new Set(swept.map((row) => row.route)).size} routes`).toBeGreaterThan(60)
  })

  it('the history of the order: what we asked about the design, and a change the customer wants not before the office passed it on', async () => {
    // Planted above: a question about the design that the customer answered with a change, in words that hold a way to a person.
    const asked = (await admin<{ id: string; partyId: string }>(`SELECT id, "partyId" FROM "ApprovalRequest" WHERE "recordId" = $1 AND status = 'APPROVED_WITH_CHANGES'`, [R.order]))[0]!
    const question = async (kind: string, status: string, words: string, answer: string | null = null): Promise<string> => {
      const id = newId()
      const act = (action: string, audience: string, after: object, minute: number) => ({
        sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, now() + $5 * interval '1 minute', $6::"AuditAudience", $7, $8, 'ApprovalRequest', $9, $10::jsonb, 'test')`,
        values: [newId(), world.tenantId, world.companyA, world.p1, minute, audience, salesId, action, id, JSON.stringify(after)],
      })
      await planted(h, [
        { sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", kind, question, answer, status, "dueAt") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, $6::"ApprovalKind", $7, $8, $9::"ApprovalStatus", now() + interval '3 days')`, values: [id, world.tenantId, world.companyA, world.p1, R.order, kind, words, answer, status] },
        act('partners.approvals.ask', 'OFFICE', { kind }, 1),
        ...(status === 'OPEN' ? [] : [act('approvalsOut.answer', 'PARTNER', { status }, 2)]),
      ])
      return id
    }
    await question('PROOF', 'APPROVED', 'WALLASKED is this drawing right?', 'WALLANSWER yes, call me')
    await question('ORDER_PRICE', 'OPEN', 'WALLPRICE 4321 euro')
    await question('REPROMISE', 'REFUSED', 'WALLDATE another day?', 'WALLANSWER no')
    const rows = async (who: Browser) => {
      freshGuard(h)
      const answer = await who.get(`/sales/orders/${R.order}/log?limit=100`)
      expect(answer.status, text(answer.body).slice(0, 300)).toBe(200)
      return { said: text(answer.body), rows: ((answer.body as Json).rows as Json[]).filter((row) => row.question).map((row) => [row.action, row.question.kind, row.reason] as const) }
    }
    const sales = await rows(await salesPerson())
    expect(sales.rows.filter(([action]) => action === 'CUSTOMER_SAID_YES_CHANGES')).toHaveLength(1)
    for (const word of ['WALLASKED', 'WALLANSWER yes', 'WALLDATE', REACH.phone]) expect(sales.said, word).toContain(word)
    // The designer: the design's questions alone. A yes is a yes, without the customer's words; the change that the customer wants is not there at all.
    const before = await rows(designer)
    expect(before.rows).toEqual([['CUSTOMER_SAID_YES', 'PROOF', null], ['CUSTOMER_ASKED', 'PROOF', null]])
    expect(before.said).toContain('WALLASKED')
    for (const word of ['WALLANSWER', 'WALLPRICE', 'WALLDATE', '4321']) expect(readableText(before.said), word).not.toContain(word)
    // The office passes the change on: now its question, the answer and its words are there, without the way to a person.
    await planted(h, [{ sql: `INSERT INTO "DesignerPass" (id, "tenantId", "partyId", "userId", "recordType", "recordId", kind, state, "approvalRequestId", "createdById") VALUES ($1, $2, $3, $4, 'SalesOrder', $5, 'SHOWN', 'SENT', $6, $7)`, values: [newId(), world.tenantId, asked.partyId, designerId, R.order, asked.id, salesId] }])
    const after = await rows(designer)
    expect(after.rows.map(([action, kind]) => [action, kind]).sort()).toEqual([['CUSTOMER_ASKED', 'ARTWORK'], ['CUSTOMER_ASKED', 'PROOF'], ['CUSTOMER_SAID_YES', 'PROOF'], ['CUSTOMER_SAID_YES_CHANGES', 'ARTWORK']])
    expect(after.rows.find(([action]) => action === 'CUSTOMER_SAID_YES_CHANGES')![2]).toMatch(/^TYPED call me/)
    for (const word of ['WALLANSWER', REACH.phone, REACH.email]) expect(after.said, word).not.toContain(word)
  })

  it('a material is its name, its code and its colours: no price, no supplier, no days, no stock, and nothing of another brand, on any page of a product', async () => {
    // One product of customer A with its list, and what a designer never reads: planted in words and numbers that stand nowhere else.
    const [product] = await admin<{ style: string; revision: string; line: string; item: string; code: string; company: string | null }>(
      `SELECT s.id::text AS style, r.id::text AS revision, l.id::text AS line, i.id::text AS item, i.code, s."companyId"::text AS company FROM "BomLine" l JOIN "StyleRevision" r ON r.id = l."revisionId" JOIN "Style" s ON s.id = r."styleId" JOIN "Item" i ON i.id = l."itemId"
        WHERE s."tenantId" = $1 AND s."brandPartyId" = $2 ORDER BY (r.status = 'DRAFT') DESC, r.revision DESC, l.seq LIMIT 1`,
      [world.tenantId, world.p1],
    )
    expect(product, 'the seed has a product of customer A with materials').toBeDefined()
    const { style, revision, line, item } = product!
    const other = (await admin<{ id: string }>(`SELECT id::text AS id FROM "Party" WHERE "tenantId" = $1 AND 'CUSTOMER' = ANY(roles::text[]) AND id <> $2 ORDER BY id LIMIT 1`, [world.tenantId, world.p1]))[0]!.id
    const supplier = (await admin<{ id: string }>(`SELECT id::text AS id FROM "Party" WHERE "tenantId" = $1 AND 'SUPPLIER' = ANY(roles::text[]) AND NOT 'CUSTOMER' = ANY(roles::text[]) ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
    const theirs = newId()
    const lot = newId()
    const ownBrands = newId()
    const ownLot = newId()
    // A brand that is no customer yet; a label only another brand's set names; a lining another brand sends, on whose own product somebody forgot to say so.
    const [soon, sticker, forgotten, forgottenLot] = [newId(), newId(), newId(), newId()]
    await planted(h, [
      { sql: `UPDATE "Party" SET "legalName" = 'WALLSUPPLIER Conceria', "tradeName" = 'WALLSUPPLIER', code = 'WALLSUPPLIER-1' WHERE id = $1`, values: [supplier] },
      { sql: `UPDATE "Item" SET "defaultSupplierId" = $2, "supplierArticleCode" = 'WALLARTICLE-7', "standardCost" = 98.765432, "leadTimeDays" = 4321, "minOrderQty" = 54321 WHERE id = $1`, values: [item, supplier] },
      { sql: `UPDATE "BomLine" SET "supplierId" = $2 WHERE id = $1`, values: [line, supplier] },
      { sql: `INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', 'WALLOTHER-1', 'name', 'WALLOTHER zip pull'))).* FROM "Item" i WHERE i.id = $1`, values: [item, theirs] },
      { sql: `INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'itemId', $2::text, 'code', 'WALL-LOT-1', 'ownerPartyId', $3::text))).* FROM "Lot" l WHERE l."tenantId" = $4 ORDER BY l.id LIMIT 1`, values: [lot, theirs, other, world.tenantId] },
      { sql: `INSERT INTO "Party" SELECT (jsonb_populate_record(NULL::"Party", to_jsonb(p) || jsonb_build_object('id', $2::text, 'code', 'WALLSOON', 'legalName', 'Wallsoon Riders S.r.l.', 'tradeName', NULL, 'roles', '["BRAND"]'::jsonb))).* FROM "Party" p WHERE p.id = $1`, values: [other, soon] },
      ...([[newId(), 'WALLNAMED-1', 'Badge Wallsoon Riders', 'TRIM'], [sticker, 'WALLSTICK-1', 'Wallstick round', 'LABEL'], [forgotten, 'WALLFORGOT-1', 'Wallforgot lining', 'LINING']] as const).map(([id, code, name, kind]) => ({ sql: `INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', $3::text, 'name', $4::text, 'kind', $5::text))).* FROM "Item" i WHERE i.id = $1`, values: [item, id, code, name, kind] })),
      { sql: `INSERT INTO "BrandingSet" SELECT (jsonb_populate_record(NULL::"BrandingSet", to_jsonb(b) || jsonb_build_object('id', $1::text, 'partyId', $2::text, 'code', 'WALL-SET-1', 'packagingRules', jsonb_build_array(jsonb_build_object('key', 'sticker', 'text', 'Made up', 'itemId', $3::text, 'quantity', '1', 'per', 'GARMENT'))))).* FROM "BrandingSet" b WHERE b."tenantId" = $4 ORDER BY b.id LIMIT 1`, values: [newId(), other, sticker, world.tenantId] },
      { sql: `INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'itemId', $2::text, 'code', 'FORGOT-LOT-1', 'ownerPartyId', $3::text))).* FROM "Lot" l WHERE l."tenantId" = $4 ORDER BY l.id LIMIT 1`, values: [forgottenLot, forgotten, other, world.tenantId] },
      { sql: `INSERT INTO "BomLine" SELECT (jsonb_populate_record(NULL::"BomLine", to_jsonb(l) || jsonb_build_object('id', $1::text, 'itemId', $2::text, 'seq', 9990, 'revisionId', r.id, 'styleId', r."styleId", 'supplierId', NULL, 'customerSuppliedByPartyId', NULL, 'isMain', false))).* FROM "BomLine" l, "StyleRevision" r JOIN "Style" s ON s.id = r."styleId" WHERE l.id = $3 AND s."brandPartyId" = $4 ORDER BY r.id LIMIT 1`, values: [newId(), forgotten, line, other] },
      // What the product's own brand sends is no secret of another one.
      { sql: `INSERT INTO "Item" SELECT (jsonb_populate_record(NULL::"Item", to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', 'WALLMINE-1', 'name', 'Made-up lining of the brand itself'))).* FROM "Item" i WHERE i.id = $1`, values: [item, ownBrands] },
      { sql: `INSERT INTO "Lot" SELECT (jsonb_populate_record(NULL::"Lot", to_jsonb(l) || jsonb_build_object('id', $1::text, 'itemId', $2::text, 'code', 'OWN-LOT-1', 'ownerPartyId', $3::text))).* FROM "Lot" l WHERE l."tenantId" = $4 ORDER BY l.id LIMIT 1`, values: [ownLot, ownBrands, world.p1, world.tenantId] },
    ])
    const NEVER: readonly (readonly [string, RegExp])[] = [
      ['a supplier', /wallsupplier|wallarticle/],
      ['a price', /98[.,]7654|98[.,]77/],
      ['the days to wait, or the least to buy', /\b4321\b|54321/],
      ['a material of another brand', /wallother|wall-lot|wallnamed|wallsoon|wallstick|wallforgot|forgot-lot/],
      ['which supplier', new RegExp(supplier)],
    ]
    const said = (body: unknown): string => (typeof body === 'string' ? body : text(body)).toLowerCase()

    // The one door: found by name and by code, in this product; the other brand's is not there, by no word of it; the supplier's code finds nothing.
    const door = `/product/styles/${style}/material-choices`
    const mine = await designer.get(`${door}?q=${encodeURIComponent(product!.code)}`)
    expect(mine.status, said(mine.body)).toBe(200)
    const [found] = ((mine.body as Json).materials as Json[]).filter((material) => material.id === item)
    expect(Object.keys(found!).sort()).toEqual(['baseUom', 'code', 'colours', 'consumptionUom', 'id', 'kind', 'name'])
    for (const colour of found!.colours as Json[]) expect(Object.keys(colour).sort()).toEqual(['code', 'hex', 'id', 'name'])
    for (const word of ['WALLOTHER', 'zip pull', 'WALLARTICLE', 'WALLSUPPLIER', 'WALLNAMED', 'Wallstick', 'Wallforgot']) expect((await designer.get(`${door}?q=${encodeURIComponent(word)}`)).body, word).toEqual({ materials: [] })
    expect((await designer.get(`/product/styles/${newId()}/material-choices`)).status).toBe(404)
    // The library itself stays closed, whole and one by one.
    for (const url of ['/product/materials', `/product/materials/${item}`]) expect((await designer.get(url)).status, url).toBe(403)
    const manager = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `mara.manager.${NS}@seed-a.example.com`, role: 'production_manager' })
    const office = new Browser(h.app)
    expect((await office.signIn(NS, manager.email, manager.password)).status).toBe(200)
    await enrolTotp(h, office)

    // Another brand's own is as unknown as a wrong id when a line names it; the product's own brand's is found and taken, and the answer names no supplier.
    const drafts = () => admin<{ id: string; version: number }>(`SELECT id::text AS id, version FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'DRAFT'`, [style])
    if ((await drafts()).length === 0) expect((await office.post(`/product/styles/${style}/revisions/${revision}/copy`, {}, key())).status).toBe(201)
    const [draft] = await drafts()
    const add = (id: string) => designer.post(`/product/styles/${style}/revisions/${draft!.id}/bom/lines`, { version: draft!.version, itemId: id, qty: '1' }, key())
    const [no, unknown] = [await add(theirs), await add(newId())]
    expect([no.status, said((no.body as Json).error.issues)]).toEqual([unknown.status, said((unknown.body as Json).error.issues)])
    expect(no.status).toBe(400)
    expect(((await designer.get(`${door}?q=WALLMINE`)).body as Json).materials.map((material: Json) => material.id)).toEqual([ownBrands])
    const taken = await add(ownBrands)
    expect(taken.status, said(taken.body)).toBe(201)
    expect(said(taken.body)).not.toMatch(NEVER[0]![1])

    // A paper of the office that was made and stays: the factory's own copy names the supplier, so it stays shut; the workshop's names none.
    const packs = `/product/styles/${style}/revisions/${revision}/tech-pack`
    const copy = async (audience: string, sections?: readonly string[]): Promise<string> => {
      const made = await office.post(`${packs}/pdf`, { audience, companyId: world.companyA, ...(sections ? { sections } : {}) }, key())
      expect(made.status, said(made.body)).toBe(201)
      return (made.body as Json).pdf.version.id
    }
    const [ours, workshops] = [await copy('INTERNAL'), await copy('SUBCONTRACTOR')]
    expect((await office.get(`${packs}/versions/${ours}/pdf`)).status).toBe(200)
    expect((await designer.get(`${packs}/versions/${ours}/pdf`)).status).toBe(403)
    expect((await designer.get(`${packs}/versions/${workshops}/pdf`)).status).toBe(200)
    // …by the door of the files as well: by its id, its download, and in the list of the product's files; the list of the copies names no file at all.
    const fileOf = async (copy: string) => (await admin<{ id: string }>('SELECT "fileId"::text AS id FROM "GeneratedDocument" WHERE id = $1', [copy]))[0]!.id
    const [shut, open] = [await fileOf(ours), await fileOf(workshops)]
    for (const end of ['', '/download']) expect([(await designer.get(`/files/${shut}${end}`)).status, (await designer.get(`/files/${open}${end}`)).status], end).toEqual([404, 200])
    expect((await office.get(`/files/${shut}`)).status).toBe(200)
    const files = said((await designer.get(`/files?recordType=StyleRevision&recordId=${revision}`)).body)
    expect([files.includes(shut), files.includes(open)]).toEqual([false, true])
    expect(said((await designer.get(`${packs}/versions`)).body)).not.toContain(open)
    // The factory's copy with nothing in it that a designer may not read opens; with the way it is made, or its protection, it does not.
    const [plain, steps] = [await copy('INTERNAL', ['COVER', 'SKETCHES']), await copy('INTERNAL', ['COVER', 'CONSTRUCTION'])]
    expect([(await designer.get(`${packs}/versions/${plain}/pdf`)).status, (await designer.get(`${packs}/versions/${steps}/pdf`)).status]).toEqual([200, 403])

    // Two versions side by side: that the supplier of a line changed is not said; the rest of the change is.
    const [sold] = await admin<{ style: string; revision: string; line: string }>(
      `SELECT s.id::text AS style, r.id::text AS revision, l.id::text AS line FROM "Style" s JOIN "StyleRevision" r ON r."styleId" = s.id AND r.status = 'RELEASED' JOIN "BomLine" l ON l."revisionId" = r.id
        WHERE s."tenantId" = $1 AND s."brandPartyId" = $2 AND s.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "StyleRevision" d WHERE d."styleId" = s.id AND d.status = 'DRAFT') ORDER BY s.id, l.seq LIMIT 1`,
      [world.tenantId, world.p1],
    )
    expect(sold, 'the seed has a product in use of customer A').toBeDefined()
    await planted(h, [{ sql: `UPDATE "BomLine" SET "supplierId" = $2 WHERE id = $1`, values: [sold!.line, supplier] }])
    const next = await office.post(`/product/styles/${sold!.style}/revisions/${sold!.revision}/copy`, {}, key())
    const said409 = said(next.body)
    const codes = next.status === 409 ? [...new Set(((next.body as Json).error.issues as Json[]).map((issue) => String(issue.path).split('/').at(-1)!))] : []
    if (next.status !== 201) expect((await office.post(`/product/styles/${sold!.style}/revisions/${sold!.revision}/copy`, { override: { reason: 'Made up', codes } }, key())).status, said409).toBe(201)
    const [newer] = await admin<{ id: string; version: number }>(`SELECT id::text AS id, version FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'DRAFT'`, [sold!.style])
    const [copied] = await admin<{ id: string }>(`SELECT id::text AS id FROM "BomLine" WHERE "revisionId" = $1 AND "supplierId" = $2 ORDER BY seq LIMIT 1`, [newer!.id, supplier])
    const changed = await office.send('PATCH', `/product/styles/${sold!.style}/revisions/${newer!.id}/bom/lines/${copied!.id}`, { version: newer!.version, supplierId: null }, key())
    expect(changed.status, said(changed.body)).toBe(200)
    const pair = `/product/styles/${sold!.style}/bom/compare?from=${sold!.revision}&to=${newer!.id}`
    const [seen, hidden] = [await office.get(pair), await designer.get(pair)]
    expect([seen.status, hidden.status], said(hidden.body)).toEqual([200, 200])
    const fieldsOf = (answer: { readonly body: unknown }) => ((answer.body as Json).diff.changed as Json[]).flatMap((change) => (change.fields as Json[]).map((field) => field.field))
    expect([fieldsOf(seen).includes('supplierId'), fieldsOf(hidden).includes('supplierId')]).toEqual([true, false])

    // A supplier's own papers: his name is another right of theirs (parties.view); which materials he sells us is not.
    await planted(h, [
      {
        sql: `INSERT INTO "SupplierDocumentUpload" (id, "tenantId", "companyId", "partyId", "fileId", "recordType", "recordId", "recordLabel", category, "articleCodes", "lotCodes", note, "uploadedById", "uploadedByName", "receivedAt", "updatedAt")
              VALUES ($1, $2, $3, $4, $5, 'Party', $4, 'Made-up Mills', 'TEST_REPORT', '{ART-WALL-1}', '{LOT-WALL-1}', 'For the red calf ART-WALL-1', $6, 'Made-up Person', now(), now())`,
        values: [newId(), world.tenantId, world.companyA, supplier, newId(), newId()],
      },
    ])
    const vault = await designer.get(`/purchasing/suppliers/${supplier}/documents`)
    expect(vault.status, said(vault.body)).toBe(200)
    expect([(vault.body as Json).materials, (vault.body as Json).gateSentences, ((vault.body as Json).asked as Json[]).filter((ask) => ask.unlocks !== null)]).toEqual([[], [], []])
    const full = await office.get(`/purchasing/suppliers/${supplier}/documents`)
    expect((full.body as Json).materials.length).toBeGreaterThan(0)
    // What he wrote to a paper he sent, too: the paper is there, the articles it names are not.
    expect([(vault.body as Json).review.uploads.length, JSON.stringify(vault.body).includes('ART-WALL-1'), JSON.stringify(vault.body).includes('LOT-WALL-1')]).toEqual([1, false, false])
    expect(JSON.stringify(full.body)).toContain('For the red calf ART-WALL-1')

    // Every read of a product.
    for (const [param, id] of Object.entries({ styleId: style, revisionId: revision, lineId: line, materialId: item, itemId: item })) named(param, id)
    const leaks: string[] = []
    const reached = new Set<string>()
    for (const route of (await designerRoutes((method) => method === 'GET')).map((name) => name.slice(4)).filter((name) => /^\/(product|costing|compliance|inventory|purchasing|production)\//.test(name))) {
      for (const url of await addresses(route)) {
        freshGuard(h)
        const { url: called, answer } = await read(url)
        if (answer.status >= 300) continue
        reached.add(route)
        // The suppliers themselves are another right of theirs (parties.view): there his name and his id stand, and no material.
        const own = route.startsWith('/purchasing/suppliers') ? ['a supplier', 'which supplier'] : []
        for (const [what, words] of NEVER) if (!own.includes(what) && words.test(said(answer.body))) leaks.push(`GET ${called}: ${what}`)
      }
    }
    expect(leaks).toEqual([])
    for (const route of ['/product/styles/:styleId', '/product/styles/:styleId/revisions/:revisionId/bom', '/product/styles/:styleId/material-choices']) expect([...reached], route).toContain(route)
    expect(reached.size).toBeGreaterThan(15)
  })
})
