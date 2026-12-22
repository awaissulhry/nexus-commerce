import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { CHAT_WAIT_MS } from '@nexus/factory-domain/threads/chat/waiting'
import { command, type CommandCaller } from '../../../core/command'
import { useServerClock } from '../../../core/time'
import { OFFICE_REQUEST_COLUMNS } from '../../../modules/sales/change-requests/store'
import { counterInCommand } from '../../../modules/sales/change-requests/counter'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { partnerFanOut } from '../../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../portal/notifications/mail'
import { inTenant } from '../../search/partner/testing/world'
import { readThread } from '../threads'
import { chatWaitHandler } from './waiting'
import { adminOf, everywhere, idOf, officeAs, OWNER, planted, portalAs, s3World, type S3World } from './testing/s3-world'

/**
 * The cards of the customer's chat: what the factory asked, answered where it stands. The money wall first: a person of the customer who sees no prices
 * reads that there is one and who of theirs answers it, and no sum, word, picture or button of it — in the chat, its list line, its search, the bell and
 * the mail. Then the one tap: checked at once, ten seconds with Undo on the server, given once, in that person's own name.
 */

let h: Harness
let world: S3World
let buyer: Browser
let designer: Browser
let order = ''
let priced = ''
const designs: string[] = []
/** The extra the factory asks for the change: 480.00 euro, and the words it wrote about it. */
const FEE = 48_000
const NOTE = 'Made-up: four hundred and eighty more for the second suit.'

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const system = (): CommandCaller => ({ ...owner(), factoryContext: systemContext(world.tenantId, newId()) })
const later = (ms: number) => h.clock.set(new Date(h.clock.now().getTime() + ms))
/** An hour ago, by the test's clock. */
const before = () => new Date(h.clock.now().getTime() - 3_600_000)
const at = () => `/portal/chat/threads/SalesOrder/${order}/cards`
type Card = { id: string; kind: string; requests: { id: string; version: number }[]; about: unknown; question: string | null; facts: { label: string; value: string }[]; pictures: unknown[]; files: number; priced: boolean; money?: unknown; answers: string; who: string[]; oneTap: boolean }
const cardsOf = async (browser: Browser): Promise<Card[]> => {
  const answer = await browser.get(at())
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body.cards
}
const yes = (browser: Browser, requests: { id: string; version: number }[]) => browser.post(`${at()}/yes`, { requests }, { headers: { 'idempotency-key': `yes-${newId()}` } })
const statusOf = async (id: string) => (await adminOf(h)<{ status: string; typedName: string | null; answeredByUserId: string | null }>(`SELECT status::text AS status, "typedName", "answeredByUserId"::text AS "answeredByUserId" FROM "ApprovalRequest" WHERE id = $1`, [id]))[0]!
const byWorker = async (waitId: string) => {
  const [event] = await adminOf(h)<{ payload: { waitId: string; goesAt: string } }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_waits' AND payload->>'waitId' = $1`, [waitId])
  await chatWaitHandler({ sleep: async (ms) => later(ms) }).handle({ type: 'thread.message_waits', tenantId: world.tenantId, payload: event!.payload } as never, { caller: system(), attempt: 1, database: h.database })
}
async function askDesign(name: string): Promise<string> {
  const id = newId()
  await planted(h, [{ sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', $6, $8::timestamptz + interval '5 days', $7, $8, $8)`, values: [id, world.tenantId, world.companyA, order, world.p1, `Made-up: ${name}, is it right?`, world.office.owner, before()] }])
  return id
}

beforeAll(async () => {
  h = await startHarness('chat_cards')
  h.clock.set(new Date())
  useServerClock(h.clock)
  freshGuard(h)
  world = await s3World(h, 'cards')
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  // Both may answer for the customer; only the buyer sees prices.
  await inTenant(h, world, async (client) => {
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'partner-approve' }, select: { id: true } })
    for (const person of [world.people.buyer, world.p1Designer]) await client.roleAssignment.create({ data: { id: newId(), userId: person.id, roleId: role.id, allCompanies: true, partyIds: [world.p1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  designs.push(await askDesign('the front'), await askDesign('the back'))
  // The customer asked for one more suit; the factory answers with a new day and a price, on its own real way.
  const asked = newId()
  await planted(h, [{ sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, reason, "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'CHANGE', 'Made-up: one more suit', $6, $7, $7)`, values: [asked, world.tenantId, world.companyA, world.p1, order, world.people.buyer.id, before()] }])
  priced = newId()
  await command(owner(), { name: 'test.cards.counter', input: { asked } }, async (tools) => {
    const row = await tools.tx.orderChangeRequest.findUniqueOrThrow({ where: { id: asked }, select: OFFICE_REQUEST_COLUMNS })
    await counterInCommand(tools, { row, orderNumber: 'SEED-SO-0001', counter: { date: null, fee: FEE, note: NOTE } as never, approvalRequestId: priced, linkId: newId(), tokenHash: `made-up-${newId()}`, dueAt: new Date(tools.now.getTime() + 5 * 86_400_000), locale: 'en', actorId: world.office.owner, askedBy: { id: world.office.owner, name: 'Olga Owner' } })
    return { countered: true }
  })
  buyer = await portalAs(h, world, world.people.buyer)
  designer = await portalAs(h, world, world.p1Designer)
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the cards of the customer’s chat', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('who sees prices: the designs as one card with one yes, and the factory’s answer with its sum', async () => {
    const cards = await cardsOf(buyer)
    expect(cards).toHaveLength(2)
    expect(cards.find((card) => card.kind === 'DESIGN')).toMatchObject({ answers: 'YOU', oneTap: true, priced: false, requests: expect.arrayContaining(designs.map((id) => expect.objectContaining({ id }))) })
    expect(cards.find((card) => card.kind === 'CHANGE')).toMatchObject({ answers: 'YOU', oneTap: true, priced: true, requests: [{ id: priced }], money: { currency: 'EUR', now: FEE, before: null, extra: true } })
  })

  it('who sees none: "a new price", who answers it, and nothing else — no sum, no words, no button; their yes is refused and nothing waits', async () => {
    const cards = await cardsOf(designer)
    const card = cards.find((one) => one.requests.some((request) => request.id === priced))!
    expect(card).toMatchObject({ kind: 'PRICE', about: null, question: null, facts: [], pictures: [], files: 0, priced: true, answers: 'COLLEAGUE', oneTap: false })
    expect(card.who).toContain(world.people.buyer.name)
    expect(card).not.toHaveProperty('money')
    // The designs are theirs to answer.
    expect(cards.find((one) => one.kind === 'DESIGN')).toMatchObject({ answers: 'YOU', oneTap: true })
    const refused = await yes(designer, card.requests)
    expect(refused.status).toBe(403)
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatWait" WHERE $1 = ANY (answers)`, [priced]))[0]!.n).toBe(0)
    expect((await statusOf(priced)).status).toBe('OPEN')
    expect(JSON.stringify(refused.body) + JSON.stringify(cards)).not.toMatch(/480|48[.,]?000|four hundred/)
  })

  it('nor anywhere else around the chat: its page, its list line, its search, the bell, the mail', async () => {
    const events = await adminOf(h)<{ id: string; type: string; payload: unknown; companyId: string | null; subject: string }>(`SELECT id, type, payload, "companyId"::text AS "companyId", subject FROM "OutboxEvent" WHERE payload->>'requestId' = $1 OR payload->>'approvalRequestId' = $1`, [priced])
    expect(events.map((event) => event.type)).toContain('approval_request.asked')
    const before = h.ses.mails.length
    for (const event of events) await partnerFanOut(system(), { eventId: event.id, type: event.type, tenantId: world.tenantId, companyId: event.companyId, subject: event.subject, payload: event.payload, correlationId: newId(), occurredAt: h.clock.now().toISOString() } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const read = async (path: string) => {
      const answer = await designer.get(path)
      expect(answer.status, `${path} ${JSON.stringify(answer.body).slice(0, 200)}`).toBe(200)
      return JSON.stringify(answer.body)
    }
    const all = [
      await read(`/portal/threads/SalesOrder/${order}?limit=200`),
      await read('/portal/chat/conversations?tab=ALL'),
      await read('/portal/chat/search?q=suit'),
      await read('/portal/notifications'),
      await read('/portal/tasks'),
    ]
    for (const text of all) expect(text).not.toMatch(/48000|480[.,]00|€ ?480/)
    const designerMail = h.ses.mails.slice(before).filter((mail) => mail.to.includes(world.p1Designer.email))
    for (const mail of designerMail) expect(mail.raw).not.toMatch(/480/)
  })

  it('one tap: checked now, ten seconds with Undo, nothing answered before; taken back, the card is still there', async () => {
    const card = (await cardsOf(designer)).find((one) => one.kind === 'DESIGN')!
    const pressed = await yes(designer, card.requests)
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(201)
    expect(pressed.body.waiting).toMatchObject({ state: 'WAITS', body: '', answers: expect.arrayContaining(designs) })
    expect((await statusOf(designs[0]!)).status).toBe('OPEN')
    // Its writer's page holds it; the office reads nothing of it.
    expect((await designer.get(`/portal/threads/SalesOrder/${order}`)).body.waiting).toEqual([expect.objectContaining({ id: pressed.body.waiting.id })])
    expect(JSON.stringify(await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 50 }))).not.toContain(pressed.body.waiting.id)
    expect((await designer.post(`/portal/threads/waiting/${pressed.body.waiting.id}/undo`, {})).body.waiting.state).toBe('UNDONE')
    later(CHAT_WAIT_MS + 1)
    await byWorker(pressed.body.waiting.id)
    expect((await statusOf(designs[0]!)).status).toBe('OPEN')
    expect((await cardsOf(designer)).some((one) => one.kind === 'DESIGN')).toBe(true)
  })

  it('it goes by the worker with the page closed: every design answered once, in that person’s name; a colleague who had said it meanwhile changes nothing', async () => {
    const card = (await cardsOf(designer)).find((one) => one.kind === 'DESIGN')!
    const mine = (await yes(designer, card.requests)).body.waiting as { id: string }
    const theirs = (await yes(buyer, card.requests)).body.waiting as { id: string }
    later(CHAT_WAIT_MS + 1)
    await byWorker(mine.id)
    await byWorker(theirs.id)
    for (const id of designs) expect(await statusOf(id)).toEqual({ status: 'APPROVED', typedName: world.p1Designer.name, answeredByUserId: world.p1Designer.id })
    const waits = await adminOf(h)<{ state: string; problem: string | null }>(`SELECT state::text AS state, problem FROM "ChatWait" WHERE id = ANY ($1::uuid[]) ORDER BY "createdAt"`, [[mine.id, theirs.id]])
    expect(waits).toEqual([{ state: 'SENT', problem: null }, { state: 'SENT', problem: null }])
    expect((await cardsOf(buyer)).map((one) => one.kind)).toEqual(['CHANGE'])
    // Answered: no card, and a yes again is refused in words.
    expect((await yes(buyer, card.requests)).status).toBe(400)
  })

  it('the priced change is the buyer’s yes; another customer finds no chat and no card', async () => {
    const card = (await cardsOf(buyer))[0]!
    const { waiting } = (await yes(buyer, card.requests)).body as { waiting: { id: string } }
    later(CHAT_WAIT_MS + 1)
    expect((await buyer.post(`/portal/threads/waiting/${waiting.id}/send`, {})).body.waiting.state).toBe('SENT')
    expect((await statusOf(priced))).toMatchObject({ status: 'APPROVED', typedName: world.people.buyer.name })
    const other = await portalAs(h, world, world.p3Buyer)
    expect((await other.get(at())).status).toBe(404)
    // This buyer's role says no yes at all: refused before anything of the chat is read, whatever the id.
    expect((await yes(other, card.requests)).status).toBe(403)
  })
})
