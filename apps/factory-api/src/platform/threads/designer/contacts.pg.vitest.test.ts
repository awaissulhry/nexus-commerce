import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { twoLanguages } from '@nexus/factory-domain/threads/two-languages'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, startHarness, type Answer, type Harness } from '../../auth/sessions/testing/harness'
import { storeGeneratedFile } from '../../files/files'
import { ruleContext } from '../../notifications/fan-out'
import { DESIGNER_RULES } from '../../notifications/rules/designer'
import { PARTNER_RULES } from '../../portal/notifications/rules'
import { systemContext } from '../../outbox/system'
import { inTenant } from '../../search/partner/testing/world'
import { callerFor, command } from '../../../core/command'
import { ensureThread, writeMessage } from '../threads'
import { setContact, stopContacts } from './office-contacts'
import { adminOf, DESIGNER, everywhere, fileOf, idOf, onOrder, planted, pooled, portalAs, postedByPortal, s3World, written, type S3World } from '../chat/testing/s3-world'

/**
 * The three steps of a factory designer's contact with a customer, through the real app, the real sign-ins and row-level security
 * (./office-contacts.ts, ./passes.ts): Sales opens, changes and stops them; the designer hands words over; the customer reads the office.
 *
 *   STEPS    no contact · the office passes on · may write: per order or for all of the customer's, until the design is approved, a day, no end;
 *            the order's own contact wins; stopped at once; undone; who may not, may not
 *   THINGS   words wait for one press, go in the office's name with their pictures, are changed, declined, taken back, undone; a word of the
 *            customer is passed on alone; the wish to write
 *   TOLD     who hears what (the bell's rules): the office of what waits, the designer of the answer; never the words
 *
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/designer/contacts`.
 */

type Json = Record<string, any>
const NS = 'descon'
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const CUSTOMER_WORDS = 'CUSTOMERWORDS 22 cm please'
const OTHER_WORDS = 'CUSTOMERWORDS and one more thing'

let h: Harness
let world: S3World
let designer: Browser
let designerId = ''
let sales: Browser
let salesId = ''
let buyer: Browser
const R = { order: '', other: '', foreign: '', thread: '', said: '', more: '', picture: '' }
let serial = 0

const admin = <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => adminOf(h)<T>(sql, values)
const key = () => ({ headers: { 'idempotency-key': `${NS}-${++serial}-${newId()}` } })
const text = (value: unknown): string => JSON.stringify(value)
const paths = (answer: Answer): string[] => ((answer.body as Json)?.error?.issues ?? []).map((issue: Json) => issue.path)
const ok = async (work: Promise<Answer>, status = 200): Promise<Json> => {
  const answer = await work
  expect(answer.status, text(answer.body)).toBe(status)
  return answer.body as Json
}
const set = (body: Json, by: Browser = sales) => by.put('/designer-contacts', { userId: designerId, partyId: world.p1, ...body }, key())
const onThis = (step: string, more: Json = {}) => set({ recordType: 'SalesOrder', recordId: R.order, step, until: 'DESIGN_APPROVED', ...more })
const stepHere = async (orderId = R.order) => (await ok(designer.get(`/threads/SalesOrder/${orderId}`))).contact
const passes = async (who: Browser) => (await ok(who.get(`/threads/SalesOrder/${R.order}/designer-passes`))).passes as Json[]
const handOver = (body: Json) => designer.post(`/threads/SalesOrder/${R.order}/designer-passes`, body, key())
/** What the customer's people would be told of a message now (platform/portal/notifications). */
const customerTold = async (payload: Json) =>
  h.database.withScope({ audience: 'office', tenantId: world.tenantId, actorId: world.officeId }, (client) =>
    client.$transaction(async (tx) => (await Promise.all(PARTNER_RULES.filter((rule) => rule.name === 'portalNews.messagePosted').map((rule) => rule.drafts({ tx, tenantId: world.tenantId, now: new Date(), event: {} } as never, payload)))).flat()),
  )
const customerUnread = async () => ((await ok(buyer.get('/portal/chat/conversations?tab=ALL&limit=50'))).rows as Json[]).find((row) => row.key.recordId === R.order)!.unread as number
const customerReads = async () => (await ok(buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`))).messages as Json[]

beforeAll(async () => {
  h = await startHarness('designer_contacts')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, NS)
  // This buyer answers designs too: the right to approve is a role beside their own.
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: 'partner-approve' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: world.people.buyer.id, roleId: role.id, allCompanies: true, partyIds: [world.p1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  buyer = await portalAs(h, world, world.people.buyer)
  R.order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  R.other = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
  R.foreign = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 ORDER BY id LIMIT 1`, [world.tenantId, world.p1]))[0]?.id ?? newId()
  const tenant = { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }
  const made = await addUser(h, tenant, { email: `dora.designer.${NS}@seed-a.example.com`, role: 'designer' })
  designerId = made.id
  designer = new Browser(h.app)
  expect((await designer.signIn(NS, made.email, made.password)).status).toBe(200)
  const seller = await addUser(h, tenant, { email: `sam.sales.${NS}@seed-a.example.com`, role: 'sales' })
  salesId = seller.id
  sales = new Browser(h.app)
  expect((await sales.signIn(NS, seller.email, seller.password)).status).toBe(200)
  await enrolTotp(h, sales)
  // The app's lines are in each reader's own language: these two read English.
  await admin(`UPDATE "User" SET locale = 'en' WHERE id = ANY($1::uuid[])`, [[designerId, salesId]])
  for (const orderId of [R.order, R.other]) await onOrder(h, world, 'SalesOrder', orderId, designerId)
  // Sam follows the order: who follows it is told (the seed's own Sales follows it too), else everybody who may pass a thing on.
  await onOrder(h, world, 'SalesOrder', R.order, salesId)
  await pooled(h, world, world.p1, designerId)
  const reply = await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: 'Made-up: which size is the logo?', direction: 'OUTBOUND', channel: 'PORTAL' })
  R.thread = reply.threadId
  R.said = await postedByPortal(h, world, R.thread, world.p1, world.people.buyer, CUSTOMER_WORDS)
  R.more = await postedByPortal(h, world, R.thread, world.p1, world.people.buyer, OTHER_WORDS)
  // A picture with its bytes in the store: a finished design is copied from it.
  R.picture = (await storeGeneratedFile(h.files, callerFor(h.database, systemContext(world.tenantId, newId())), { companyId: world.companyA, recordType: 'SalesOrder', recordId: R.order, kind: 'PHOTO', originalName: 'Made-up both logos.png', contentType: 'image/png', body: PNG })).id
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('STEPS', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('everybody starts at no contact; one press opens a step on ONE order, at once, and Undo takes it back', async () => {
    const start = await ok(sales.get(`/designer-contacts?recordType=SalesOrder&recordId=${R.order}`))
    expect((start.designers as Json[]).find((one) => one.user.id === designerId)).toMatchObject({ step: 'NONE', here: null, all: null })
    const { actId, contact } = await ok(onThis('PASS'))
    expect(contact).toMatchObject({ step: 'PASS', record: { type: 'SalesOrder', id: R.order }, until: 'DESIGN_APPROVED' })
    expect(await stepHere()).toBe('PASS')
    expect(await stepHere(R.other)).toBe('NONE')
    // The same pick again changes nothing (and has nothing to undo).
    expect((await ok(onThis('PASS'))).actId).toBeNull()
    await ok(sales.post(`/designer-contacts/acts/${actId}/undo`, {}, key()))
    expect(await stepHere()).toBe('NONE')
    // The office and the designer read a line of each change; the customer none.
    const lines = (await ok(designer.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages.map((message: Json) => message.body)
    expect(lines.filter((line: string) => line.includes('writes, the office sends'))).toHaveLength(1)
    expect(text(await customerReads())).not.toContain('the office sends')
  })

  it("for all orders, and an order's own contact wins over it: may write everywhere, but not here", async () => {
    await ok(set({ step: 'WRITE', until: 'NO_END' }))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['WRITE', 'WRITE'])
    await ok(onThis('NONE'))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['NONE', 'WRITE'])
    // "No contact" for all orders ends every contact of the two.
    await ok(set({ step: 'NONE' }))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['NONE', 'NONE'])
    expect((await admin(`SELECT count(*)::int AS n FROM "DesignerContact" WHERE "tenantId" = $1 AND "endedAt" IS NULL`, [world.tenantId]))[0]!.n).toBe(0)
  })

  it('"For" moved from all orders to one: the wide contact ends with the same press, and Undo brings it back', async () => {
    await ok(set({ step: 'WRITE', until: 'NO_END' }))
    const { actId } = await ok(onThis('WRITE', { replaces: 'ALL' }))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['WRITE', 'NONE'])
    await ok(sales.post(`/designer-contacts/acts/${actId}/undo`, {}, key()))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['WRITE', 'WRITE'])
    await ok(set({ step: 'PASS', until: 'NO_END', replaces: { recordType: 'SalesOrder', recordId: R.order } }))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['PASS', 'PASS'])
    await ok(set({ step: 'NONE' }))
  })

  it('a day: its last one still counts; over, it is no contact, with nobody pressing', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
    await ok(onThis('PASS', { until: 'DAY', untilDay: today }))
    expect(await stepHere()).toBe('PASS')
    await admin(`ALTER TABLE "DesignerContact" DISABLE TRIGGER USER`)
    await admin(`UPDATE "DesignerContact" SET "untilDay" = "untilDay" - 1 WHERE "tenantId" = $1 AND "endedAt" IS NULL`, [world.tenantId])
    await admin(`ALTER TABLE "DesignerContact" ENABLE TRIGGER USER`)
    expect(await stepHere()).toBe('NONE')
    expect(paths(await onThis('PASS', { until: 'DAY', untilDay: '2020-01-01' }))).toEqual(['body/untilDay'])
    // Opened again over the one that ran out.
    await ok(onThis('PASS'))
    expect(await stepHere()).toBe('PASS')
    await ok(onThis('NONE'))
  })

  it('"Stop all": every open contact at once, listed before; Undo opens them again', async () => {
    await ok(onThis('PASS'))
    await ok(set({ recordType: 'SalesOrder', recordId: R.other, step: 'WRITE', until: 'NO_END' }))
    expect((await ok(sales.get('/designer-contacts/open'))).contacts.map((one: Json) => one.step).sort()).toEqual(['PASS', 'WRITE'])
    const { actId, stopped } = await ok(sales.post('/designer-contacts/stop', {}, key()))
    expect(stopped).toBe(2)
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['NONE', 'NONE'])
    await ok(sales.post(`/designer-contacts/acts/${actId}/undo`, {}, key()))
    expect([await stepHere(), await stepHere(R.other)]).toEqual(['PASS', 'WRITE'])
    await ok(sales.post('/designer-contacts/stop', {}, key()))
  })

  it("who may not, may not: the designer opens nothing for themself, a person of another kind has no contact to open, an order of another customer is not found", async () => {
    for (const work of [designer.get('/designer-contacts/open'), onThisBy(designer), designer.post('/designer-contacts/stop', {}, key())]) expect((await work).status).toBe(403)
    expect(paths(await sales.put('/designer-contacts', { userId: salesId, partyId: world.p1, step: 'WRITE', until: 'NO_END' }, key()))).toEqual(['body/userId'])
    expect((await sales.put('/designer-contacts', { userId: designerId, partyId: world.p1, recordType: 'SalesOrder', recordId: R.foreign, step: 'WRITE' }, key())).status).toBe(404)
    for (const path of ['/designer-contacts/open', `/threads/SalesOrder/${R.order}/designer-passes`]) expect((await buyer.get(path)).status).toBeGreaterThanOrEqual(401)
  })
})
describe('NEVER: a designer’s own yes', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a designer who also holds the right to manage groups opens no contact, stops none and passes nothing on', async () => {
    const person = callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: designerId, grants: [everywhere(DESIGNER), everywhere(['threads.groups.manageOwn', 'threads.groups.manage'])], requestId: newId() })
    const own = { userId: designerId, partyId: world.p1, recordType: 'SalesOrder' as const, recordId: R.order, step: 'WRITE' as const, until: 'NO_END' as const, untilDay: null }
    await expect(setContact(person, own)).rejects.toThrow(/not found/i)
    expect(await stopContacts(person, { partyId: world.p1 })).toEqual({ actId: null, stopped: 0 })
    expect(await stepHere()).not.toBe('WRITE')
  })
})

const onThisBy = (by: Browser) => by.put('/designer-contacts', { userId: designerId, partyId: world.p1, recordType: 'SalesOrder', recordId: R.order, step: 'WRITE' }, key())

describe('THINGS', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no contact: words are not handed over; the wish to write is, once, and "You pass it on" answers it', async () => {
    const refused = await handOver({ kind: 'MESSAGE', body: 'Made-up: hello' })
    expect(refused.status).toBe(403)
    expect(paths(refused)).toEqual(['refusal/DESIGNER_NOT_PASSED'])
    await ok(handOver({ kind: 'ASK' }), 201)
    expect((await handOver({ kind: 'ASK' })).status).toBe(409)
    expect((await passes(sales)).map((pass) => [pass.kind, pass.state])).toEqual([['ASK', 'WAITS']])
    await ok(onThis('PASS'))
    expect((await passes(designer)).find((pass) => pass.kind === 'ASK')).toMatchObject({ state: 'SENT' })
    // The way straight to the customer stays closed.
    expect((await designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: 'Made-up: directly' }, key())).status).toBe(403)
  })

  it("the office sends: ITS message, in its name, with those pictures only; the customer reads \"from our designer\" and no name; Undo takes it all back", async () => {
    const words = 'Made-up: is the logo 18 or 22 cm wide? I made both.'
    const { pass } = await ok(handOver({ kind: 'MESSAGE', body: words, attachments: [R.picture] }), 201)
    expect(pass).toMatchObject({ state: 'WAITS', may: { send: false, takeBack: true } })
    expect(text(await customerReads())).not.toContain(words)
    const unread = await customerUnread()
    const sent = (await ok(sales.post(`/designer-passes/${pass.id}/send`, { version: pass.version }))).pass
    expect(sent).toMatchObject({ state: 'SENT', may: { undo: true } })
    const theirs = (await customerReads()).find((message) => message.body === words)!
    expect(theirs.author).toMatchObject({ fromDesigner: true })
    expect(theirs.attachments.map((file: Json) => file.id)).toEqual([R.picture])
    expect(text(theirs)).not.toContain(designerId)
    expect((await admin(`SELECT "authorId" FROM "Message" WHERE id = $1`, [sent.sentMessageId]))[0]).toEqual({ authorId: salesId })
    // The customer is told by bell and mail — the Undo's seconds later (its event says so).
    const event = (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_posted' AND payload->>'messageId' = $1`, [sent.sentMessageId]))[0]!.payload
    expect(event).toMatchObject({ undoable: true })
    expect((await customerTold(event)).map((draft) => draft.messageKey)).toContain('portal.message.posted')
    expect(await customerUnread()).toBe(unread + 1)
    // The designer reads what went over; nothing else of the customer's conversation.
    const own = text((await ok(designer.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages)
    expect(own).toContain(words)
    expect(own).not.toContain('CUSTOMERWORDS')
    // Pressed twice: one message. Undone: deleted for everyone, the picture the office's again, the words wait.
    expect((await sales.post(`/designer-passes/${pass.id}/send`, { version: pass.version })).status).toBe(409)
    const back = (await ok(sales.post(`/designer-passes/${pass.id}/undo`, { version: sent.version }, key()))).pass
    expect(back).toMatchObject({ state: 'WAITS', sentMessageId: null })
    expect(text(await customerReads())).not.toContain(words)
    expect((await admin(`SELECT visibility::text[] AS visibility, "partyId" FROM "StoredFile" WHERE id = $1`, [R.picture]))[0]).toEqual({ visibility: ['OFFICE'], partyId: null })
    // No bell, no mail, nothing new to read of what was taken back.
    expect(await customerTold(event)).toEqual([])
    expect(await customerUnread()).toBe(unread)
    // Changed by the office, then sent: the customer reads the office's words.
    const other = 'Made-up: 18 or 22 cm?'
    await ok(sales.post(`/designer-passes/${pass.id}/send`, { version: back.version, body: other }))
    expect(text(await customerReads())).toContain(other)
  })

  it('a warning first (words that look like a price), then sent all the same; meanwhile its picture was shown to nobody', async () => {
    const mine = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up third.jpg' })
    const { pass } = await ok(handOver({ kind: 'MESSAGE', body: 'Made-up: the big logo is € 40 more', attachments: [mine] }), 201)
    const held = await sales.post(`/designer-passes/${pass.id}/send`, { version: pass.version })
    expect(held.status).toBe(409)
    expect(paths(held)).toContain('refusal/NAMES_A_PRICE')
    expect((await admin(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [mine]))[0]).toEqual({ visibility: ['OFFICE'] })
    await ok(sales.post(`/designer-passes/${pass.id}/send`, { version: pass.version, pricesInWordsOk: true }))
  })

  it('"No", and the designer reads why; taken back by the designer while it waits; an answer over an answer is refused', async () => {
    const first = (await ok(handOver({ kind: 'MESSAGE', body: 'Made-up: one' }), 201)).pass
    await ok(sales.post(`/designer-passes/${first.id}/decline`, { version: first.version, words: 'Made-up: we ask on the phone' }, key()))
    expect((await passes(designer)).find((pass) => pass.id === first.id)).toMatchObject({ state: 'DECLINED', moved: { words: 'Made-up: we ask on the phone', stopped: false } })
    const second = (await ok(handOver({ kind: 'MESSAGE', body: 'Made-up: two' }), 201)).pass
    expect((await sales.post(`/designer-passes/${second.id}/take-back`, { version: second.version }, key())).status).toBe(404)
    await ok(designer.post(`/designer-passes/${second.id}/take-back`, { version: second.version }, key()))
    expect((await sales.post(`/designer-passes/${second.id}/send`, { version: second.version })).status).toBe(409)
  })

  it('"Send" while the designer takes it back, or the contact is stopped, at the same moment: sent and said so, or not read at all', async () => {
    for (const stop of [(pass: Json) => designer.post(`/designer-passes/${pass.id}/take-back`, { version: pass.version }, key()), () => onThis('NONE')]) {
      await onThis('PASS')
      const words = `Made-up: at the same moment ${++serial}`
      const { pass } = await ok(handOver({ kind: 'MESSAGE', body: words }), 201)
      const [sent] = await Promise.all([sales.post(`/designer-passes/${pass.id}/send`, { version: pass.version }), stop(pass)])
      const after = (await passes(sales)).find((one) => one.id === pass.id) ?? (await admin(`SELECT state::text AS state FROM "DesignerPass" WHERE id = $1`, [pass.id]))[0]!
      const read = text(await customerReads()).includes(words)
      expect({ status: sent.status < 300, state: after.state === 'SENT' }).toEqual({ status: read, state: read })
    }
    await onThis('PASS')
  })

  it('one word of the customer passed on is read, that one alone, as the customer’s — never with the name of its person; taken back, it is gone', async () => {
    const { pass } = await ok(sales.post(`/threads/SalesOrder/${R.order}/designer-passes/show`, { userId: designerId, messageId: R.said }, key()), 201)
    const read = async () => text((await ok(designer.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages)
    expect(await read()).toContain(CUSTOMER_WORDS)
    expect(await read()).not.toContain(OTHER_WORDS)
    expect(await read()).not.toMatch(/@brand|\+39/)
    const party = (await admin<{ name: string }>(`SELECT coalesce("tradeName", "legalName") AS name FROM "Party" WHERE id = $1`, [world.p1]))[0]!.name
    const person = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "User" WHERE id = $1`, [world.people.buyer.id]))[0]!.name
    const message = ((await ok(designer.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages as Json[]).find((one) => one.body === CUSTOMER_WORDS)!
    expect(message.author.name).toBe(party)
    for (const url of [`/threads/SalesOrder/${R.order}?limit=200`, `/threads/SalesOrder/${R.order}/timeline`, `/chat/threads/SalesOrder/${R.order}/people`, '/chat/conversations?tab=ALL&limit=50']) expect(text(await ok(designer.get(url))), url).not.toContain(person)
    await ok(sales.post(`/designer-passes/${pass.id}/undo`, { version: pass.version }, key()))
    expect(await read()).not.toContain(CUSTOMER_WORDS)
    // Only a word of the customer, and only to a designer.
    const note = (await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: 'Made-up: an office note' })).messageId
    expect(paths(await sales.post(`/threads/SalesOrder/${R.order}/designer-passes/show`, { userId: designerId, messageId: note }, key()))).toEqual(['body/messageId'])
    expect(paths(await sales.post(`/threads/SalesOrder/${R.order}/designer-passes/show`, { userId: salesId, messageId: R.said }, key()))).toEqual(['body/userId'])
  })

  it("a finished design waits for the office; the customer's change comes back to the office, with its words, and goes to the designer with one press", async () => {
    const ask = { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: R.order, question: twoLanguages({ it: 'Inventata: va bene la grafica?', en: 'Made-up: is the design right?' }), dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), fileIds: [R.picture], send: false, language: 'en' }
    expect(await ok(designer.post('/approvals-out', ask, key()), 201)).toMatchObject({ request: null, url: null })
    const design = (await passes(sales)).find((pass) => pass.kind === 'DESIGN')!
    expect(design).toMatchObject({ state: 'WAITS', design: { fileId: R.picture }, may: { send: false, decline: true } })
    const first = (await ok(sales.post('/approvals-out', ask, key()), 201)).request
    const went = async (reader: typeof sales) => (await passes(reader)).find((pass) => pass.id === design.id)!
    // The card of the design says where it is, for everybody who opens the chat; the office takes it back while the customer has not answered.
    expect(await went(sales)).toMatchObject({ state: 'SENT', messageId: design.messageId, approval: { requestId: first.id, status: 'OPEN', by: null, takeBack: true } })
    expect(await went(designer)).toMatchObject({ state: 'SENT', approval: { status: 'OPEN', takeBack: false } })
    await ok(sales.post(`/approvals-out/${first.id}/withdraw`, { version: (await went(sales)).approval.version, reason: null }, key()))
    expect(await went(sales)).toMatchObject({ state: 'WAITS', approval: null })
    const { request } = await ok(sales.post('/approvals-out', ask, key()), 201)
    expect(await went(designer)).toMatchObject({ state: 'SENT' })
    const page = await ok(buyer.get(`/portal/approvals/${request.id}`))
    // The question is read in the reader's own language, never both in one.
    expect(page.request.question).toBe(page.locale === 'it' ? 'Inventata: va bene la grafica?' : 'Made-up: is the design right?')
    // The office asked on the system's clock, the customer answers on the harness's: never before the question.
    notBehindSystemClock(h.clock)
    await ok(buyer.post(`/portal/approvals/${request.id}/answer`, { decision: 'REFUSED', answer: 'CHANGEWORDS the blue is too dark', typedName: 'Made-up Buyer', version: page.request.version }, key()))
    // The office has the words and whom to pass them to; the designer nothing yet: no card, no line, no approval.
    expect((await went(sales)).approval).toMatchObject({ status: 'REFUSED', by: 'Made-up Buyer', takeBack: false })
    expect((await went(designer)).approval).toMatchObject({ status: 'OPEN', by: null, at: null })
    const { changes } = await ok(sales.get(`/threads/SalesOrder/${R.order}/designer-passes`))
    expect(changes).toMatchObject([{ requestId: request.id, words: 'CHANGEWORDS the blue is too dark', designers: [{ id: designerId }] }])
    const sees = async () => text([await ok(designer.get(`/threads/SalesOrder/${R.order}?limit=200`)), await ok(designer.get(`/threads/SalesOrder/${R.order}/designer-passes`)), await ok(designer.get('/design-desk')), await ok(designer.get(`/approvals-out?recordType=SalesOrder&recordId=${R.order}`))])
    expect(await sees()).not.toContain('CHANGEWORDS')
    await ok(sales.post(`/threads/SalesOrder/${R.order}/designer-passes/show`, { userId: designerId, approvalRequestId: request.id }, key()), 201)
    expect((await passes(designer)).find((pass) => pass.change)).toMatchObject({ kind: 'SHOWN', change: { requestId: request.id, words: 'CHANGEWORDS the blue is too dark' } })
    expect((await ok(designer.get('/design-desk'))).approvals).toMatchObject([{ approvalId: request.id, change: 'CHANGEWORDS the blue is too dark' }])
    expect((await ok(sales.get(`/threads/SalesOrder/${R.order}/designer-passes`))).changes).toEqual([])
    // Who signed it is the office's to know: the designer reads the customer.
    expect(await sees()).not.toContain('Made-up Buyer')
    // Every other word of the customer stays the office's.
    expect(await sees()).not.toContain('CUSTOMERWORDS')
    // The office takes that no back: it asks for no change any more, and nobody draws it again. The office reads why; the designer never read the no.
    await planted(h, [{ sql: `UPDATE "ApprovalRequest" SET "reversedAt" = now(), "reversedById" = $2, "reverseReason" = 'Made-up: it was about another picture' WHERE id = $1`, values: [request.id, designerId] }])
    expect((await went(sales)).approval).toMatchObject({ status: 'BACK', by: null, takeBack: false })
    expect((await went(designer)).approval).toMatchObject({ status: 'OPEN', at: null })
    const deskNow = await ok(designer.get('/design-desk'))
    expect(deskNow.approvals).toEqual([])
    expect(text(deskNow)).not.toContain('CHANGEWORDS')
    expect((await passes(designer)).filter((pass) => pass.change)).toEqual([])
    await planted(h, [{ sql: `UPDATE "ApprovalRequest" SET "reversedAt" = NULL, "reversedById" = NULL, "reverseReason" = NULL WHERE id = $1`, values: [request.id] }])
  })

  it('"until the design is approved" ends with the last design, not the first; once it came it is offered no more', async () => {
    await ok(onThis('NONE'))
    const lines = await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 2`, [R.other])
    // A design proof is asked on a made-to-measure line: the first line is one here.
    if (lines[0]) await planted(h, [{ sql: `UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE' WHERE id = $1`, values: [lines[0].id] }])
    const ask = async (recordType: string, recordId: string) => (await ok(sales.post('/approvals-out', { kind: recordType === 'SalesOrder' ? 'ARTWORK' : 'PROOF', recordType, recordId, question: 'Made-up: right?', dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), fileIds: [(await storeGeneratedFile(h.files, callerFor(h.database, systemContext(world.tenantId, newId())), { companyId: world.companyA, recordType: 'SalesOrder', recordId: R.other, kind: 'PHOTO', originalName: 'Made-up design.png', contentType: 'image/png', body: PNG })).id], send: false, language: 'en' }, key()), 201)).request.id as string
    const yes = async (id: string) => {
      const page = await ok(buyer.get(`/portal/approvals/${id}`))
      notBehindSystemClock(h.clock)
      await ok(buyer.post(`/portal/approvals/${id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Buyer', version: page.request.version }, key()))
    }
    const there = (step: string, more: Json = {}) => set({ recordType: 'SalesOrder', recordId: R.other, step, until: 'DESIGN_APPROVED', ...more })
    const first = await ask('SalesOrder', R.other)
    const second = lines.length > 0 ? await ask('SalesOrderLine', lines[0]!.id) : null
    await ok(there('PASS'))
    await yes(first)
    if (second) {
      expect(await stepHere(R.other)).toBe('PASS')
      await yes(second)
    }
    expect(await stepHere(R.other)).toBe('NONE')
    const refused = await there('PASS')
    expect(refused.status).toBe(400)
    expect(paths(refused)).toEqual(['body/until'])
    expect((await ok(sales.get(`/designer-contacts?recordType=SalesOrder&recordId=${R.other}`))).designApproved).toBe(true)
    await ok(there('PASS', { until: 'NO_END' }))
    await ok(there('NONE'))
    await onThis('PASS')
  })

  it('a wish to write asked anew after a stop: the undo of the stop works, and the new wish is the one that waits', async () => {
    await onThis('PASS')
    const first = (await ok(handOver({ kind: 'ASK' }), 201)).pass
    const { actId } = await ok(onThis('NONE'))
    const second = (await ok(handOver({ kind: 'ASK' }), 201)).pass
    await ok(sales.post(`/designer-contacts/acts/${actId}/undo`, {}, key()))
    expect(await stepHere()).toBe('PASS')
    expect(await admin(`SELECT id, state::text AS state FROM "DesignerPass" WHERE id = ANY($1::uuid[]) ORDER BY "createdAt"`, [[first.id, second.id]])).toEqual([{ id: first.id, state: 'DECLINED' }, { id: second.id, state: 'WAITS' }])
    await ok(designer.post(`/designer-passes/${second.id}/take-back`, { version: second.version }, key()))
  })

  it('stopped: at once, and the words that waited did not go; the undo of the stop brings both back', async () => {
    const { pass } = await ok(handOver({ kind: 'MESSAGE', body: 'Made-up: one more question about the sleeves' }), 201)
    const { actId } = await ok(onThis('NONE'))
    expect((await passes(designer)).find((one) => one.id === pass.id)).toMatchObject({ state: 'DECLINED', moved: { stopped: true } })
    expect((await handOver({ kind: 'MESSAGE', body: 'Made-up: again' })).status).toBe(403)
    await ok(sales.post(`/designer-contacts/acts/${actId}/undo`, {}, key()))
    expect(await stepHere()).toBe('PASS')
    expect((await passes(designer)).find((one) => one.id === pass.id)).toMatchObject({ state: 'WAITS' })
  })

  it('may write: the designer writes in the order\'s chat by name, the general chat stays closed, and the office reads along', async () => {
    await ok(onThis('WRITE'))
    const words = 'Made-up: here is the third version'
    // Their own picture goes with it, shown to this customer by the message itself; another office file does not.
    const own = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up version 3.jpg' })
    await planted(h, [{ sql: `UPDATE "StoredFile" SET "createdById" = $2 WHERE id = $1`, values: [own, designerId] }])
    const office = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'DOCUMENT', name: 'Made-up internal.pdf' })
    expect((await designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: words, attachments: [own, office] }, key())).status).toBe(400)
    expect((await admin(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[own, office]])).map((row) => row.visibility)).toEqual([['OFFICE'], ['OFFICE']])
    await ok(designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: words, attachments: [own] }, key()), 201)
    const theirs = (await customerReads()).find((message) => message.body === words)!
    expect(theirs.author.name).toBeTruthy()
    // The customer reads what they are, and is told once on the page that they write here.
    expect(theirs.authorRole).toEqual({ en: 'Designer', it: 'Designer' })
    expect((await ok(buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=1`))).designers).toHaveLength(1)
    expect((await ok(buyer.get(`/portal/threads/SalesOrder/${R.other}?limit=1`))).designers).toBeUndefined()
    expect(theirs.attachments.map((file: Json) => file.id)).toEqual([own])
    expect((await designer.get(`/threads/Party/${world.p1}`)).status).toBe(404)
    expect(text((await ok(sales.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages)).toContain(words)
    // Their design goes to the customer's portal at once — never by mail to an address they type, never with a link in their hands — and the office reads it.
    const design = await ok(designer.post('/approvals-out', { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: R.order, question: 'Made-up: is this one right?', dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), fileIds: [R.picture], send: true, email: 'someone@brand-made-up.example', language: 'en' }, key()), 201)
    expect(design).toMatchObject({ request: { id: expect.any(String) }, url: null, delivery: null })
    expect(text((await ok(sales.get(`/threads/SalesOrder/${R.order}?limit=200`))).messages)).toContain('sent the design to the customer')
    expect(text(await customerReads())).not.toContain('sent the design to the customer')
    await ok(onThis('NONE'))
    // Stopped: the next word is refused, and the customer reads no name of theirs any more.
    expect((await designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: words }, key())).status).toBe(403)
    expect((await customerReads()).find((message) => message.body === words)!.author.name).toBeNull()
  })
})

describe('NEVER', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('an e-mail to the customer by a designer: refused at the last door every message passes, also for one who may write', async () => {
    const person = callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: designerId, grants: [everywhere(DESIGNER)], contacts: [{ partyId: world.p1, records: null, step: 'WRITE' }], requestId: newId() })
    const write = (channel: 'EMAIL' | 'PORTAL') =>
      command(person, { name: 'threads.test.write', input: { channel, at: newId() } }, async (tools) => {
        const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: R.order }, null)
        await writeMessage(tools, thread, { direction: 'OUTBOUND', channel, author: { kind: 'USER', id: designerId, name: 'Dora' }, bodyText: 'Made-up: by another way' })
        return null
      })
    await expect(write('EMAIL')).rejects.toMatchObject({ issues: [{ path: 'refusal/DESIGNER_ONLY_OFFICE' }] })
    await write('PORTAL')
  })
})

describe('TOLD', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const draftsOf = (type: string, payload: Json) => {
    ;(threadEvents.find((event) => event.type === type)!.payload as { parse(value: unknown): unknown }).parse(payload)
    return h.database.withScope({ audience: 'office', tenantId: world.tenantId, actorId: world.officeId }, (client) => client.$transaction(async (tx) => (await Promise.all(DESIGNER_RULES.filter((rule) => rule.events.includes(type)).map((rule) => rule.drafts(ruleContext(tx as never, world.tenantId, new Date()), payload)))).flat()))
  }

  it('what waits: the office people who may pass it on, never the designer, never the words; answered meanwhile: nobody', async () => {
    await ok(onThis('PASS'))
    const { pass } = await ok(handOver({ kind: 'MESSAGE', body: 'WAITINGWORDS made up' }), 201)
    const payload = { passId: pass.id, kind: 'MESSAGE', recordType: 'SalesOrder', recordId: R.order, userId: designerId, partyId: world.p1 }
    const drafts = await draftsOf('thread.designer_waits', payload)
    expect(drafts.map((draft) => draft.userId)).toContain(salesId)
    expect(drafts.map((draft) => draft.userId)).not.toContain(designerId)
    expect(drafts.every((draft) => draft.messageKey === 'notifications.designer.waits' && draft.category === 'APPROVAL')).toBe(true)
    expect(text(drafts)).not.toContain('WAITINGWORDS')
    // On Today, for who may pass it on: who and for whom, never the words; the designer has no such row.
    const today = await ok(sales.get('/home/today?limit=200'))
    expect((today.items as Json[]).filter((item) => item.kind === 'DESIGNER_WAITS')).toMatchObject([{ record: { type: 'SalesOrder', id: R.order }, category: 'APPROVAL', decide: 'OPEN' }])
    expect(text(today)).not.toContain('WAITINGWORDS')
    expect(text((await designer.get('/home/today?limit=200')).body)).not.toContain('DESIGNER_WAITS')
    await ok(sales.post(`/designer-passes/${pass.id}/decline`, { version: pass.version }, key()))
    expect(await draftsOf('thread.designer_waits', payload)).toEqual([])
    const told = await draftsOf('thread.designer_answered', { ...payload, state: 'DECLINED', byId: salesId })
    expect(told.map((draft) => [draft.userId, draft.messageKey])).toEqual([[designerId, 'notifications.designer.declined']])
  })

  it('a designer who may write: the office is told at the first message of the day, the next ones count in the chat', async () => {
    await ok(onThis('WRITE'))
    const ids: string[] = []
    for (const words of ['Made-up: A', 'Made-up: B']) ids.push((await ok(designer.post(`/threads/SalesOrder/${R.order}/replies`, { body: words }, key()), 201)).message.id)
    const first = (await admin<{ id: string }>(`SELECT id FROM "Message" WHERE "authorId" = $1 AND direction = 'OUTBOUND' ORDER BY at, id LIMIT 1`, [designerId]))[0]!.id
    const payload = (messageId: string) => ({ messageId, recordType: 'SalesOrder', recordId: R.order, userId: designerId, partyId: world.p1 })
    expect((await draftsOf('thread.designer_wrote', payload(first))).map((draft) => draft.userId)).toContain(salesId)
    expect(await draftsOf('thread.designer_wrote', payload(ids[1]!))).toEqual([])
    await ok(onThis('NONE'))
  })
})
