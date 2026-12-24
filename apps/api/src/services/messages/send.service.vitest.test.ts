/**
 * Messages — the send service with the wire replaced by spies, on real SQL (PGlite, production schema and policies): the two
 * locks, the 10 seconds, what each way out really hands to the channel, and what the chat says after every kind of ending.
 * The races (two workers, Undo against the claim) need more than one connection: messages-send-race-postgres.vitest.test.ts.
 * Invented names, numbers and addresses only; no switch of this machine is read (every one is set here).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const jobs = vi.hoisted(() => ({ added: [] as { data: Record<string, unknown>; options: Record<string, unknown> }[] }))
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async (_queue: unknown, _name: string, data: Record<string, unknown>, options: Record<string, unknown>) => { jobs.added.push({ data, options }); return { enqueued: true } }),
}))
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({
  mails: [] as Record<string, unknown>[], mailAnswer: null as null | (() => unknown),
  ebay: [] as { url: string; kind?: string; operation?: string; body: Record<string, unknown> }[], ebayAnswer: null as null | (() => Response),
  amazon: [] as { method?: string; path: string; body?: unknown }[],
}))
vi.mock('../email/transport.js', () => ({
  sendEmail: vi.fn(async (mail: Record<string, unknown>) => { wire.mails.push(mail); return wire.mailAnswer ? wire.mailAnswer() : { ok: true, provider: 'resend', dryRun: false, messageId: `mail-${wire.mails.length}` } }),
  defaultFrom: () => 'Test shop <ship@example.test>', __test: { isReal: () => true },
}))
vi.mock('../gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebayGatewayFetch: vi.fn(async (input: { url: string; body: string; kind?: string; operation?: string }) => { wire.ebay.push({ url: input.url, kind: input.kind, operation: input.operation, body: JSON.parse(input.body) }); return wire.ebayAnswer ? wire.ebayAnswer() : new Response(JSON.stringify({ messageId: `ebay-${wire.ebay.length}` }), { status: 201 }) }) }))
vi.mock('../gateway/amazon-sdk.js', async (original) => ({ ...(await original<object>()), amazonSellerFetch: vi.fn(async (input: { method?: string; path: string; body?: unknown }) => { wire.amazon.push(input); return (input.method ?? 'GET') === 'GET' ? new Response(JSON.stringify({ _links: { actions: [{ name: 'confirmOrderDetails' }] } })) : new Response('', { status: 201, headers: { 'x-amzn-requestid': 'req-1' } }) }) }))
vi.mock('../connection-resolver.service.js', async (original) => ({ ...(await original<object>()), tryResolveConnection: vi.fn(async () => ({ id: 'conn-amazon' })) }))
vi.mock('../business-identity.service.js', async (original) => ({ ...(await original<object>()), resolveBusinessIdentity: vi.fn(async () => ({ ok: true, identity: { brandName: 'Test shop', emailFrom: 'Test shop <hello@example.test>', supportEmail: 'help@example.test' } })) }))

import { GatewayNoAnswer } from '../gateway/gateway.js'
import { deliver, messagesTick, queueSend, resolveMessage, sendAgain, undoSend } from './send.service.js'
import { threadDetail } from './thread-read.js'
import { threadKeys } from './thread-rules.js'
import { ensureThreadForOrder, upsertIncoming, type IncomingMessage } from './thread-store.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const ACTOR = 'test-user'
let n = 0
const ids: Record<string, string> = {}

const incoming = (over: Partial<IncomingMessage> & { threadKey: string }) => inside(() => upsertIncoming({ channel: 'EBAY', externalMessageId: `in-${++n}`, from: 'BUYER', route: 'EBAY', body: 'Hallo, passt die Größe?', at: new Date(), buyerName: 'test_rider', replyTo: 'test_rider', ...over }))
async function ebayChat() {
  const conversation = `conv-${++n}`
  return (await incoming({ threadKey: threadKeys.ebay(ids.ebay, conversation), externalThreadId: conversation, connectionId: ids.ebay })).threadId
}
const newest = async (threadId: string) => (await inside(() => db().buyerMessage.findFirst({ where: { threadId, direction: 'IN' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })))!.id
const queue = async (threadId: string, body: Record<string, unknown> = {}, key = `k-${++n}`) => inside(async () => queueSend(threadId, { text: 'Hallo, ja, die Größe ist richtig. Haben Sie noch Fragen?', language: 'de', seenMessageId: await newest(threadId).catch(() => null), ...body }, { actor: ACTOR, sendKey: key, via: 'app' }))
const row = (id: string) => inside(() => db().buyerMessage.findUniqueOrThrow({ where: { id } }))
const thread = (id: string) => inside(() => db().buyerThread.findUniqueOrThrow({ where: { id } }))
/** The 10 seconds are over. */
const due = (id: string) => inside(() => db().buyerMessage.update({ where: { id }, data: { sendAfter: new Date(Date.now() - 1000) } }))
async function sendNow(threadId: string, body: Record<string, unknown> = {}) {
  const { messageId } = await queue(threadId, body)
  await due(messageId)
  await inside(() => deliver(messageId))
  return row(messageId)
}
const open = (...routes: string[]) => {
  vi.stubEnv('NEXUS_ENABLE_MESSAGES', '1')
  vi.stubEnv('NEXUS_MESSAGES_LIVE_ROUTES', routes.join(','))
  for (const name of ['NEXUS_ENABLE_AMAZON_MESSAGING', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_OUTBOUND_EMAILS']) vi.stubEnv(name, 'true')
}
const calls = () => wire.mails.length + wire.ebay.length + wire.amazon.length

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.ebay = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } as never })).id
    ids.ebayOld = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: false, authStatus: 'connected', grantedScopes: [] } as never })).id
    ids.amazonSource = (await db().messageSource.create({ data: { kind: 'AMAZON_MAIL', sourceKey: 'a', label: 'Amazon IT', address: 'it@in.example.test', sendingAddress: 'answers@example.test' } })).id
    ids.shopSource = (await db().messageSource.create({ data: { kind: 'SHOP_MAIL', sourceKey: 's', label: 'Shop', address: 'shop@in.example.test' } })).id
    const order = async (data: Record<string, unknown>) => (await db().order.create({ data: { channel: 'AMAZON', marketplace: 'IT', status: 'PROCESSING', fulfillmentMethod: 'FBM', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Amazon customer', customerEmail: 'none', shippingAddress: { CountryCode: 'IT' }, ...data } as never })).id
    ids.amazonOrder = await order({ channelOrderId: '405-0000000-0000001' })
    ids.amazonOrder2 = await order({ channelOrderId: '405-0000000-0000002' })
    ids.fbaOrder = await order({ channelOrderId: '405-0000000-0000003', fulfillmentMethod: 'FBA' })
    ids.sentOrder = await order({ channelOrderId: '405-0000000-0000004', status: 'SHIPPED' })
    ids.shopOrder = await order({ channel: 'SHOPIFY', channelOrderId: '1001', customerName: 'Testa Persona', customerEmail: 'testa@example.test', fulfillmentMethod: null })
    ids.heldOrder = await order({ channel: 'SHOPIFY', channelOrderId: '1002', customerName: 'Testa Persona', customerEmail: 'testa2@example.test', fulfillmentMethod: null, shipSnoozedUntil: new Date(Date.now() + 3_600_000), shipSnoozeKind: 'HOLD' })
  })
}, 180_000)
beforeEach(() => { vi.unstubAllEnvs(); wire.mails.length = 0; wire.ebay.length = 0; wire.amazon.length = 0; jobs.added.length = 0; wire.mailAnswer = null; wire.ebayAnswer = null })
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('the locks: each of them alone keeps every message here', () => {
  it.each([
    ['nothing is set', () => { /* no switch */ }],
    ['the route is not in the list', () => open('EMAIL')],
    ['the old switch of the channel is off', () => { open('EBAY'); vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGING', 'false') }],
    ['the message processes are off', () => { open('EBAY'); vi.stubEnv('NEXUS_ENABLE_MESSAGES', '0') }],
    ['the list holds nonsense', () => open('ALL', '*', 'EBAY_MAIL')],
  ])('%s: "sending is off", no call, no job', async (_name, locks) => {
    locks()
    const chat = await ebayChat()
    expect(await queue(chat)).toMatchObject({ status: 'DRY_RUN', undoUntil: null })
    expect([calls(), jobs.added.length]).toEqual([0, 0])
    expect(await thread(chat)).toMatchObject({ state: 'TO_ANSWER' })
  })

  it('a lock that closes in the 10 seconds stops the message too', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await queue(chat)
    vi.stubEnv('NEXUS_MESSAGES_LIVE_ROUTES', '')
    await due(messageId)
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'DRY_RUN', errorCode: 'SENDING_OFF' })
    expect(calls()).toBe(0)
  })
})

describe('10 seconds, Undo, and one claim', () => {
  it('waits 10 seconds by the database clock, and one job is planned for the moment after', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const queued = await queue(chat)
    expect(queued.status).toBe('QUEUED')
    const wait = new Date(queued.undoUntil!).getTime() - Date.now()
    expect(wait).toBeGreaterThan(8_000)
    expect(wait).toBeLessThan(11_000)
    expect(jobs.added).toEqual([{ data: { messageId: queued.messageId }, options: expect.objectContaining({ attempts: 1, jobId: expect.stringMatching(/^buyer-message-send-[^:]+$/) }) }])
    expect(await inside(() => deliver(queued.messageId))).toBe('not-mine')
    expect(calls()).toBe(0)
  })

  it('Undo gives the draft back; after the 10 seconds it is too late; the text can then be sent again', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await queue(chat)
    await inside(() => undoSend(messageId))
    const detail = (await inside(() => threadDetail(chat, { viewer: ACTOR })))!
    expect(detail.composer.draft).toMatchObject({ messageId, by: 'PERSON' })
    await due(messageId).catch(() => null)
    expect(await inside(() => deliver(messageId))).toBe('not-mine')
    await expect(inside(() => undoSend(messageId))).rejects.toMatchObject({ code: 'TOO_LATE' })
    const again = await queue(chat, { draftId: messageId, text: 'Hallo, die Größe ist richtig.' })
    expect(again).toMatchObject({ messageId, status: 'QUEUED' })
    // Another job for another moment: the old one of the same message must not swallow it.
    expect(new Set(jobs.added.map((job) => job.options.jobId)).size).toBe(2)
  })

  it('a second message to the same buyer waits until the first is out', async () => {
    open('EBAY')
    const chat = await ebayChat()
    await queue(chat)
    await expect(queue(chat)).rejects.toMatchObject({ code: 'SENDING_ALREADY', statusCode: 409 })
  })

  it('a key of another chat is refused, never answered with that chat\'s message', async () => {
    open('EBAY')
    const one = await ebayChat()
    await queue(one, {}, 'same-key')
    await expect(queue(await ebayChat(), {}, 'same-key')).rejects.toMatchObject({ code: 'BAD_INPUT' })
  })

  it('the buyer writes in the 10 seconds: the message is the draft again and says why; nothing was called', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await queue(chat)
    const { threadKey, externalThreadId } = await thread(chat)
    await incoming({ threadKey, externalThreadId, connectionId: ids.ebay, body: 'Doch lieber stornieren!' })
    await due(messageId)
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'DRAFT', errorCode: 'NEW_MESSAGE' })
    expect(calls()).toBe(0)
  })
})

describe('what each way out hands to the channel', () => {
  it('eBay, in the conversation: the Message API as an action; the chat then waits for the buyer', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { externalThreadId } = await thread(chat)
    const sent = await sendNow(chat)
    expect(wire.ebay).toEqual([{ url: 'https://api.ebay.com/commerce/message/v1/send_message', kind: 'action', operation: 'message.sendMessage', body: { conversationId: externalThreadId, messageText: 'Hallo, ja, die Größe ist richtig. Haben Sie noch Fragen?' } }])
    expect(sent).toMatchObject({ status: 'SENT', externalMessageId: expect.stringMatching(/^ebay-/), attempt: 1 })
    expect(await thread(chat)).toMatchObject({ state: 'WAITING', answerBy: null, unread: 0 })
  })

  it('eBay, a first message: the buyer\'s name and the item', async () => {
    open('EBAY')
    const { threadId } = await incoming({ threadKey: threadKeys.ebay(ids.ebay, 'x'), connectionId: ids.ebay, itemId: '110000000001' })
    await sendNow(threadId)
    expect(wire.ebay[0].body).toMatchObject({ otherPartyUsername: 'test_rider', reference: { referenceType: 'LISTING', referenceId: '110000000001' } })
  })

  it('Amazon, an answer: a plain-text mail from the address Amazon knows to the masked one; no html, no signature, same subject', async () => {
    open('AMAZON_MAIL')
    await inside(() => db().messageSettings.create({ data: { signatureOn: true, signature: 'Your shop, www.example.test' } }))
    const { threadId } = await incoming({ channel: 'AMAZON', route: 'AMAZON_MAIL', threadKey: threadKeys.mail(ids.amazonSource, 'm@marketplace.example.test', '405-0000000-0000001'), sourceId: ids.amazonSource, orderNumber: '405-0000000-0000001', externalMessageId: '<abc@marketplace.example.test>', subject: 'Domanda sull’ordine', replyTo: 'm@marketplace.example.test', body: 'Buongiorno, quando parte?' })
    const sent = await sendNow(threadId, { text: 'Buongiorno, parte domani.', language: 'it' })
    expect(sent.status).toBe('SENT')
    expect(wire.mails).toEqual([{ to: 'm@marketplace.example.test', from: 'answers@example.test', subject: 'Re: Domanda sull’ordine', text: 'Buongiorno, parte domani.', headers: { 'In-Reply-To': '<abc@marketplace.example.test>', References: '<abc@marketplace.example.test>' }, idempotencyKey: `buyer-message-${sent.id}`, tag: 'buyer-message' }])
  })

  it('the shop: from the business, answers come back to our reading address, with the signature', async () => {
    open('EMAIL')
    const { threadId } = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: threadKeys.mail(ids.shopSource, 'testa@example.test', '1001'), sourceId: ids.shopSource, orderNumber: '1001', replyTo: 'testa@example.test', body: 'Buongiorno, quando parte?' })
    await sendNow(threadId, { text: 'Buongiorno, parte domani.', language: 'it' })
    expect(wire.mails[0]).toMatchObject({ to: 'testa@example.test', from: 'Test shop <hello@example.test>', replyTo: 'shop@in.example.test', text: 'Buongiorno, parte domani.\n\nYour shop, www.example.test' })
  })

  it('Amazon, a first message: only a question, only before the parcel leaves, never when Amazon ships', async () => {
    open('AMAZON')
    const chat = (await inside(() => ensureThreadForOrder(ids.amazonOrder2)))!
    await expect(queue(chat, { text: 'Il suo ordine parte oggi.', language: 'it', seenMessageId: null })).rejects.toMatchObject({ code: 'CHECK' })
    const sent = await sendNow(chat, { text: 'Buongiorno, la taglia M è giusta?', language: 'it', seenMessageId: null })
    expect(sent).toMatchObject({ status: 'SENT', providerRef: 'req-1', route: 'AMAZON' })
    expect(wire.amazon.at(-1)).toMatchObject({ method: 'POST', path: expect.stringContaining('/messages/confirmOrderDetails'), body: { text: 'Buongiorno, la taglia M è giusta?' } })
    for (const orderId of [ids.fbaOrder, ids.sentOrder]) await expect(queue((await inside(() => ensureThreadForOrder(orderId)))!, { text: 'La taglia è giusta?', language: 'it', seenMessageId: null })).rejects.toMatchObject({ code: 'HELD', extra: { heldCode: 'CHANNEL_FORBIDS' } })
  })

  it('an account without eBay\'s message right is refused before the press, in words', async () => {
    open('EBAY')
    const { threadId } = await incoming({ threadKey: threadKeys.ebay(ids.ebayOld, 'y'), externalThreadId: 'y', connectionId: ids.ebayOld })
    await expect(queue(threadId)).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/Connect the account again/) })
  })

  it('a buyer who opted out in the meantime gets no mail: SUPPRESSED', async () => {
    open('EMAIL')
    const { threadId } = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: threadKeys.mail(ids.shopSource, 'out@example.test'), sourceId: ids.shopSource, replyTo: 'out@example.test', body: 'Buongiorno' })
    const { messageId } = await queue(threadId, { text: 'Buongiorno, arriva domani.', language: 'it' })
    await inside(() => db().emailSuppression.create({ data: { email: 'out@example.test', channel: 'agent-customer-message', source: 'UNSUBSCRIBE_LINK' } as never }))
    await due(messageId)
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'SUPPRESSED' })
    expect(wire.mails).toEqual([])
  })
})

describe('how it can end', () => {
  it('the channel says no: "Not sent" with its words, the chat on top; "Send again" sends the same row once more', async () => {
    open('EBAY')
    const chat = await ebayChat()
    wire.ebayAnswer = () => new Response(JSON.stringify({ errors: [{ errorId: 355001, message: 'The recipient does not accept messages.' }] }), { status: 400 })
    const failed = await sendNow(chat)
    expect(failed).toMatchObject({ status: 'FAILED', errorCode: 'EBAY_355001', error: 'The recipient does not accept messages.' })
    expect(await thread(chat)).toMatchObject({ state: 'TO_ANSWER', hasFailed: true })
    wire.ebayAnswer = null
    const again = await inside(() => sendAgain(failed.id, {}, { actor: ACTOR, sendKey: 'again-1', via: 'app' }))
    expect(again).toMatchObject({ messageId: failed.id, status: 'QUEUED' })
    await due(failed.id)
    await inside(() => deliver(failed.id))
    expect(await row(failed.id)).toMatchObject({ status: 'SENT', attempt: 2, error: null })
    expect(await thread(chat)).toMatchObject({ state: 'WAITING', hasFailed: false })
    expect(wire.ebay).toHaveLength(2)
  })

  it.each([
    ['a time-out', () => { throw new GatewayNoAnswer('EBAY', 'message.sendMessage', 'timeout', 'timed out') }],
    ['a server error', () => new Response('', { status: 503 })],
  ])('%s: nobody knows, so it is never sent again by itself nor by "Send again"; a person settles it', async (_name, answer) => {
    open('EBAY')
    const chat = await ebayChat()
    wire.ebayAnswer = answer as () => Response
    const lost = await sendNow(chat)
    expect(lost.status).toBe('UNKNOWN')
    expect(await inside(() => deliver(lost.id))).toBe('not-mine')
    await inside(() => messagesTick(new Date(Date.now() + 3_600_000)))
    await expect(inside(() => sendAgain(lost.id, {}, { actor: ACTOR, sendKey: `again-${lost.id}`, via: 'app' }))).rejects.toMatchObject({ code: 'NOT_SURE' })
    expect(wire.ebay).toHaveLength(1)
    await inside(() => resolveMessage(lost.id, false, ACTOR))
    expect(await row(lost.id)).toMatchObject({ status: 'FAILED', errorCode: 'PERSON_SAID_NO' })
  })

  it('the next read of the chat finds our own message: "not sure" becomes "Sent", and no second row appears', async () => {
    open('EBAY')
    const chat = await ebayChat()
    wire.ebayAnswer = () => { throw new GatewayNoAnswer('EBAY', 'message.sendMessage', 'timeout', 'timed out') }
    const lost = await sendNow(chat)
    const { threadKey, externalThreadId } = await thread(chat)
    await incoming({ threadKey, externalThreadId, from: 'US', externalMessageId: 'ebay-own-1', body: lost.body.replace('. ', '.  '), at: new Date() })
    expect(await row(lost.id)).toMatchObject({ status: 'SENT', externalMessageId: 'ebay-own-1' })
    expect(await inside(() => db().buyerMessage.count({ where: { threadId: chat, direction: 'OUT' } }))).toBe(1)
  })

  it('a crash in the middle: after 5 minutes the tick says "not sure", and never calls', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await queue(chat)
    await inside(() => db().buyerMessage.update({ where: { id: messageId }, data: { status: 'SENDING', sendingAt: new Date(Date.now() - 6 * 60_000) } }))
    expect(await inside(() => messagesTick())).toMatchObject({ unsure: 1 })
    expect(await row(messageId)).toMatchObject({ status: 'UNKNOWN', errorCode: 'BROKE' })
    expect(calls()).toBe(0)
  })

  it('the queue missed it (no Redis): the minute tick sends it, once', async () => {
    open('EBAY')
    const { messageId } = await queue(await ebayChat())
    await due(messageId)
    expect(await inside(() => messagesTick())).toMatchObject({ delivered: 1 })
    expect(await inside(() => messagesTick())).toMatchObject({ delivered: 0 })
    expect(wire.ebay).toHaveLength(1)
  })

  it('"Send and release": the parcel is released first; a second try does not release again', async () => {
    open('EMAIL')
    const chat = (await inside(() => ensureThreadForOrder(ids.heldOrder)))!
    wire.mailAnswer = () => ({ ok: false, provider: 'resend', dryRun: false, error: 'The mailbox is full.' })
    const failed = await sendNow(chat, { text: 'Buongiorno, spediamo oggi.', language: 'it', seenMessageId: null, action: 'RELEASE' })
    expect(failed).toMatchObject({ status: 'FAILED', error: 'The mailbox is full.', actionState: { done: true } })
    expect((await inside(() => db().order.findUniqueOrThrow({ where: { id: ids.heldOrder } }))).shipSnoozedUntil).toBeNull()
  })

  it('no event, no audit row carries a word of a message; the old event keeps its old shape', async () => {
    const events = await inside(() => db().eventOutbox.findMany({ where: { type: 'customer.message.sent' } }))
    expect(events.length).toBeGreaterThan(0)
    for (const event of events) expect(Object.keys(event.payload as object).sort()).toEqual(['channel', 'messageId', 'orderId', 'outcome', 'route'])
    for (const table of ['EventOutbox', 'AuditLog', 'OutboundApiCallLog']) {
      const { rows } = await database.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" x WHERE x::text ~* 'Buongiorno|Hallo|Größe|Testa Persona'`)
      expect(rows[0].n, table).toBe(0)
    }
  })
})

it('importing every adapter with nothing switched on calls nothing', async () => {
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('the network was touched') })
  const { ADAPTERS } = await import('./adapters/index.js')
  expect(Object.keys(ADAPTERS).sort()).toEqual(['AMAZON', 'AMAZON_MAIL', 'EBAY', 'EMAIL'])
  expect(spy).not.toHaveBeenCalled()
  spy.mockRestore()
})
