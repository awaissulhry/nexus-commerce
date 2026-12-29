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
const store = vi.hoisted(() => ({ files: new Map<string, Buffer>(), down: false, problem: null as string | null }))
vi.mock('./file-store.js', () => {
  const up = () => { if (store.down) throw new Error('the store is down') }
  return {
    fileStoreProblem: () => store.problem,
    putFile: async (key: string, bytes: Buffer) => { up(); store.files.set(key, bytes) },
    getFile: async (key: string) => { up(); return store.files.get(key) ?? null },
    removeFiles: async (keys: string[]) => { if (keys.length) up(); for (const key of keys) store.files.delete(key) },
    fileLink: async (key: string) => { up(); return `https://store.example.test/${key.split('/').pop()}?ends=7d` },
  }
})
const wire = vi.hoisted(() => ({
  mails: [] as Record<string, unknown>[], mailAnswer: null as null | (() => unknown),
  sent: 0, ebay: [] as { url: string; kind?: string; operation?: string; body: Record<string, unknown> }[], ebayAnswer: null as null | (() => Response),
  amazon: [] as { method?: string; path: string; body?: unknown }[],
}))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()),
  sendEmail: vi.fn(async (mail: Record<string, unknown>) => { wire.mails.push(mail); return wire.mailAnswer ? wire.mailAnswer() : { ok: true, provider: 'resend', dryRun: false, messageId: `mail-${wire.mails.length}` } }),
  defaultFrom: () => 'Test shop <ship@example.test>', __test: { isReal: () => true },
}))
vi.mock('../gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebayGatewayFetch: vi.fn(async (input: { url: string; body: string; kind?: string; operation?: string }) => { wire.ebay.push({ url: input.url, kind: input.kind, operation: input.operation, body: JSON.parse(input.body) }); return wire.ebayAnswer ? wire.ebayAnswer() : new Response(JSON.stringify({ messageId: `ebay-${++wire.sent}` }), { status: 201 }) }) }))
vi.mock('../gateway/amazon-sdk.js', async (original) => ({ ...(await original<object>()), amazonSellerFetch: vi.fn(async (input: { method?: string; path: string; body?: unknown }) => { wire.amazon.push(input); return (input.method ?? 'GET') === 'GET' ? new Response(JSON.stringify({ _links: { actions: [{ name: 'confirmOrderDetails' }] } })) : new Response('', { status: 201, headers: { 'x-amzn-requestid': 'req-1' } }) }) }))
vi.mock('../connection-resolver.service.js', async (original) => ({ ...(await original<object>()), tryResolveConnection: vi.fn(async () => ({ id: 'conn-amazon' })) }))
vi.mock('../business-identity.service.js', async (original) => ({ ...(await original<object>()), resolveBusinessIdentity: vi.fn(async () => ({ ok: true, identity: { brandName: 'Test shop', emailFrom: 'Test shop <hello@example.test>', supportEmail: 'help@example.test' } })) }))

const cancel = vi.hoisted(() => ({ calls: [] as string[], refuses: null as string | null }))
vi.mock('../order-cancellation/cancel-order.service.js', async (original) => ({
  ...(await original<object>()),
  // As the real one with its switch on: eBay decides, then the order is cancelled in Nexus.
  cancelOrder: vi.fn(async (id: string, reason: string) => {
    cancel.calls.push(reason)
    if (cancel.refuses) return { ok: false, status: 409, body: { error: cancel.refuses, code: 'EBAY_ASKED' } }
    await database.client.order.update({ where: { id }, data: { status: 'CANCELLED' } })
    return { ok: true, status: 200, body: { channelAck: { ok: true, dryRun: false } } }
  }),
}))
import { GatewayNoAnswer } from '../gateway/gateway.js'
import sharp from 'sharp'
import { attachFile, detachFile, fileKind, fileName, openFile } from './message-files.js'
import { deleteDraft, deliver, messagesTick, queueSend, saveDraft, resolveMessage, sendAgain, undoSend } from './send.service.js'
import { refuseSent } from './send-outcome.js'
import { threadDetail } from './thread-read.js'
import { threadKeys } from './thread-rules.js'
import { ensureThreadForOrder, purgeThread, upsertIncoming, type IncomingMessage } from './thread-store.js'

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
  vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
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
beforeEach(async () => {
  // What an earlier test left in its 10 seconds must not leave now (a slow machine).
  await inside(() => db().buyerMessage.updateMany({ where: { status: 'QUEUED' }, data: { status: 'DRAFT', sendAfter: null } }))
  vi.unstubAllEnvs(); wire.mails.length = 0; wire.ebay.length = 0; wire.amazon.length = 0; jobs.added.length = 0; wire.mailAnswer = null; wire.ebayAnswer = null; store.files.clear(); store.down = false; store.problem = null
})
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

describe('an answer of Claude (agents/tools/buyer-answer.tools.ts) stands in the same queue', () => {
  const claude = async (chat: string, text: string, over: Record<string, unknown> = {}) => inside(async () => queueSend(chat, { text, language: 'de', seenMessageId: await newest(chat) }, { actor: ACTOR, sendKey: `claude:a-${++n}:x`, via: 'claude', atOnce: true, ...over }))
  const first = 'Hallo, ja, die Größe ist richtig. Haben Sie noch Fragen?'
  it('🔴 it leaves at once and once; not over an answer it did not see, and never the same words twice in a day', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await claude(chat, first, { ownSeen: 0, approvalId: 'approval-1' })
    expect(jobs.added).toHaveLength(0)
    await inside(() => deliver(messageId)); await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'SENT', via: 'claude', approvalId: 'approval-1' })
    await expect(claude(chat, 'Hallo, noch etwas: das Paket ist da.', { ownSeen: 0 })).rejects.toMatchObject({ code: 'VERSION', message: expect.stringContaining('Another message of ours went out') })
    await expect(claude(chat, `${first}\n`, { ownSeen: 1 })).rejects.toMatchObject({ code: 'HELD', message: expect.stringContaining('These words went to this buyer already') })
    // A person may say it again: they see the chat.
    expect(await queue(chat, { text: first })).toMatchObject({ status: 'QUEUED' })
    expect(wire.ebay).toHaveLength(1)
  })
  it('🔴 a process that died before the call: the minute tick carries it, once', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { messageId } = await claude(chat, first, { ownSeen: 0 })
    await inside(() => messagesTick()); await inside(() => messagesTick())
    expect([wire.ebay.length, (await row(messageId)).status]).toEqual([1, 'SENT'])
  })
  it('🔴 it takes only its own draft along: one that a person changed a moment ago stays in the box', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const draft = await inside(() => db().buyerMessage.create({ data: { threadId: chat, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: 'Entwurf', status: 'DRAFT', via: 'claude' } }))
    await inside(() => saveDraft(chat, { text: 'Mein Satz', language: 'de', draftId: draft.id }, ACTOR))
    const { messageId } = await inside(async () => queueSend(chat, { text: first, language: 'de', seenMessageId: await newest(chat), draftId: draft.id }, { actor: ACTOR, sendKey: `claude:b-${++n}:x`, via: 'claude', atOnce: true, ownSeen: 0 }))
    expect(messageId).not.toBe(draft.id)
    expect(await row(draft.id)).toMatchObject({ status: 'DRAFT', body: 'Mein Satz' })
  })
})

describe('what goes with the words', () => {
  it('🔴 the step a person picked is kept with the draft and comes back with it; an undone message says what it would have done', async () => {
    const chat = await ebayChat()
    const draft = async () => (await inside(() => threadDetail(chat, { viewer: ACTOR })))!.composer.draft
    const kept = await inside(() => saveDraft(chat, { text: 'Wir senden Größe M, danke!', language: 'de', step: 'keep' }, ACTOR))
    expect(await draft()).toMatchObject({ messageId: kept.messageId, step: 'keep', action: null })
    // Another step, then one that does not exist, then a page that does not know steps: the last one changes nothing.
    await inside(() => saveDraft(chat, { text: 'Wir senden Größe M, danke!', language: 'de', step: 'ask', draftId: kept.messageId }, ACTOR))
    await inside(() => saveDraft(chat, { text: 'Wir senden Größe M, vielen Dank!', language: 'de', draftId: kept.messageId }, ACTOR))
    expect(await draft()).toMatchObject({ text: 'Wir senden Größe M, vielen Dank!', step: 'ask' })
    await inside(() => saveDraft(chat, { text: 'Hallo', language: 'de', step: 'delete everything', draftId: kept.messageId }, ACTOR))
    expect(await draft()).toMatchObject({ text: 'Hallo', step: null })
    open('EBAY')
    const sent = await queue(chat, { action: 'RELEASE', draftId: kept.messageId })
    await inside(() => undoSend(sent.messageId))
    expect(await draft()).toMatchObject({ messageId: kept.messageId, step: null, action: 'RELEASE' })
  })

  it('🔴 "Where is my parcel?": the number of this order\'s own parcel goes out, another number like it is a phone', async () => {
    const number = '405-0000000-0000077'
    await inside(async () => {
      const { id } = await db().order.create({ data: { channel: 'AMAZON', marketplace: 'IT', status: 'SHIPPED', fulfillmentMethod: 'FBM', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Amazon customer', customerEmail: 'none', shippingAddress: {}, channelOrderId: number } as never })
      await db().warehouse.create({ data: { id: 's-wh', code: 'S-WH', name: 'Test', addressLine1: 'x', city: 'x', postalCode: '1', country: 'IT' } as never })
      await db().shipment.create({ data: { orderId: id, warehouseId: 's-wh', carrierCode: 'SENDCLOUD', status: 'SHIPPED', trackingNumber: '0312345678' } as never })
    })
    const { threadId } = await incoming({ channel: 'AMAZON', route: 'AMAZON_MAIL', threadKey: threadKeys.mail('a', 'z@marketplace.example.test', number), sourceId: ids.amazonSource, orderNumber: number, replyTo: 'z@marketplace.example.test', body: 'Buongiorno, dove è il mio pacco?' })
    open('AMAZON_MAIL')
    await expect(queue(threadId, { text: 'Il pacco è con BRT, numero 0398765432.', language: 'it' })).rejects.toMatchObject({ code: 'CHECK' })
    expect(await queue(threadId, { text: 'Il pacco è con BRT, numero 0312345678. Oppure 031 234 5678.', language: 'it' })).toMatchObject({ status: 'QUEUED' })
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

  it('eBay, "Contact buyer" on an order nobody wrote about: the buyer and the item come from the order', async () => {
    open('EBAY')
    const orderId = await inside(async () => (await db().order.create({ data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', status: 'PROCESSING', channelOrderId: '77-1', channelConnectionId: ids.ebay, totalPrice: '10.00', customerName: 'first_time', customerEmail: 'x@buyer.ebay.invalid', shippingAddress: { CountryCode: 'DE' }, ebayMetadata: { buyer: { username: 'first_time' } }, items: { create: [{ sku: 'A', quantity: 1, price: '5.00', ebayMetadata: { legacyItemId: null } }, { sku: 'B', quantity: 1, price: '5.00', ebayMetadata: { legacyItemId: '110000000077' } }] } } as never })).id)
    const chat = (await inside(() => ensureThreadForOrder(orderId)))!
    expect((await sendNow(chat, { seenMessageId: null })).status).toBe('SENT')
    expect(wire.ebay[0].body).toMatchObject({ otherPartyUsername: 'first_time', reference: { referenceType: 'LISTING', referenceId: '110000000077' } })
    // A chat from before the item was known gets it with the next press.
    await inside(() => db().buyerThread.update({ where: { id: chat }, data: { externalListingId: null } }))
    expect(await inside(() => ensureThreadForOrder(orderId))).toBe(chat)
    expect((await thread(chat)).externalListingId).toBe('110000000077')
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

describe('files we send', () => {
  const PDF = Buffer.from('%PDF-1.4 test')
  const photo = () => sharp({ create: { width: 8, height: 4, channels: 3, background: 'red' } }).withExif({ IFD3: { GPSLatitude: '45/1 0/1 0/1' }, IFD0: { Model: 'Secret Phone' } }).jpeg().toBuffer()
  const attach = (threadId: string, bytes: Buffer, name: string, draftId?: string) => inside(() => attachFile(threadId, { bytes, name }, { draftId, actor: ACTOR }))
  const shopChat = async (to: string) => (await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: threadKeys.mail(ids.shopSource, to), sourceId: ids.shopSource, replyTo: to, body: 'Buongiorno, avete una foto?' })).threadId
  const draft = async (threadId: string) => (await inside(() => threadDetail(threadId, { viewer: ACTOR })))!.composer.draft

  it('what a file is comes from its bytes; the name gets the right ending', () => {
    const kind = (bytes: string | Buffer, name: string) => fileKind(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'latin1'), name)?.mime ?? null
    expect([kind('%PDF-1.7', 'a.exe'), kind('\x89PNG\r\n\x1a\n..', 'a'), kind('Ciao, è pronto', 'nota.txt') === null, kind(Buffer.from('Ciao, è pronto'), 'nota.txt')]).toEqual(['application/pdf', 'image/png', true, 'text/plain'])
    for (const [bytes, name] of [['MZ\x90\0', 'photo.jpg'], ['<svg onload=x>', 'a.svg'], ['<html>', 'a.html'], ['PK\x03\x04 xl/workbook.xml', 'a.docx'], ['PK\x03\x04 word/document.xml word/vbaProject.bin', 'a.docx'], ['a\0b', 'a.txt'], ['', 'a.txt']]) expect(kind(bytes, name), name).toBeNull()
    expect(kind('PK\x03\x04 word/document.xml', 'a.DOCX')).toMatch(/wordprocessingml/)
    const jpg = { mime: 'image/jpeg', ext: 'jpg', picture: true }
    expect([fileName('C:\\Users\\x\\foto<1>.exe', jpg), fileName('../..', jpg), fileName('', jpg)]).toEqual(['foto_1_.jpg', 'file.jpg', 'file.jpg'])
  })

  it('hangs on the draft, survives a reload and an empty box; a photo loses its place and camera; the same file twice is one', async () => {
    const chat = await shopChat('files1@example.test')
    const one = await attach(chat, await photo(), 'IMG_1.JPG')
    expect(await draft(chat)).toMatchObject({ messageId: one.draftId, text: '', files: [{ id: one.file.id, name: 'IMG_1.jpg', mime: 'image/jpeg', from: 'US' }] })
    expect((await attach(chat, await photo(), 'again.jpg', one.draftId)).file.id).toBe(one.file.id)
    expect(store.files.size).toBe(1)
    const stored = await sharp([...store.files.values()][0]).metadata()
    expect([stored.format, stored.width, stored.exif]).toEqual(['jpeg', 8, undefined])
    await inside(() => saveDraft(chat, { text: '', draftId: one.draftId }, ACTOR))
    expect((await draft(chat))?.files).toHaveLength(1)
    expect((await inside(() => openFile(one.file.id))).headers).toMatchObject({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' })
    expect(await inside(() => detachFile(one.file.id))).toEqual({ draftId: null })
    expect([await draft(chat), store.files.size]).toEqual([null, 0])
  })

  it('refuses at the door: a wrong kind, a broken picture, too many, too big, a channel that takes none', async () => {
    const chat = await shopChat('files2@example.test')
    const code = async (work: Promise<unknown>) => work.then(() => 'taken', (error: { code: string }) => error.code)
    expect(await code(attach(chat, Buffer.from('MZ'), 'a.jpg'))).toBe('FILE_KIND')
    expect(await code(attach(chat, Buffer.from('\xff\xd8\xff no picture', 'latin1'), 'a.jpg'))).toBe('FILE_KIND')
    expect(await code(attach(chat, Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]), 'a.pdf'))).toBe('TOO_BIG')
    for (let i = 0; i < 5; i++) await attach(chat, Buffer.from(`%PDF-1.4 ${i}`), `${i}.pdf`)
    expect(await code(attach(chat, PDF, 'six.pdf'))).toBe('CHECK')
    const amazon = (await incoming({ channel: 'AMAZON', route: 'AMAZON_MAIL', threadKey: 'mail:files:amazon', sourceId: ids.amazonSource, replyTo: 'f@marketplace.example.test' })).threadId
    expect(await code(attach(amazon, PDF, 'a.pdf'))).toBe('HELD')
    store.problem = 'File storage is not set up on this server.'
    expect(await code(attach(await shopChat('files3@example.test'), PDF, 'a.pdf'))).toBe('STORAGE_OFF')
    expect(store.files.size).toBe(5)
  })

  it('a mail takes exactly the files the page names; what was taken off is gone from the store too', async () => {
    open('EMAIL')
    const chat = await shopChat('files4@example.test')
    const keep = await attach(chat, PDF, 'taglie.pdf')
    await attach(chat, Buffer.from('%PDF-1.4 other'), 'altro.pdf', keep.draftId)
    const sent = await sendNow(chat, { text: 'Ecco la tabella.', language: 'it', draftId: keep.draftId, fileIds: [keep.file.id] })
    expect(sent.status).toBe('SENT')
    expect(wire.mails[0].attachments).toEqual([{ filename: 'taglie.pdf', content: PDF, contentType: 'application/pdf' }])
    expect(store.files.size).toBe(1)
    await expect(inside(() => detachFile(keep.file.id))).rejects.toMatchObject({ code: 'TOO_LATE' })
    // The person is erased: our file for them goes too; while the store is down nothing is half erased.
    store.down = true
    await expect(inside(() => purgeThread(chat))).rejects.toThrow()
    expect((await thread(chat)).purgedAt).toBeNull()
    store.down = false
    await inside(() => purgeThread(chat))
    expect([store.files.size, (await thread(chat)).purgedAt]).toEqual([0, expect.any(Date)])
  })

  it('eBay gets a link that ends; a store that does not answer means: nothing left', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { draftId } = await attach(chat, PDF, 'taglie.pdf')
    // No list = all files of the draft.
    expect(await sendNow(chat, { draftId })).toMatchObject({ status: 'SENT', errorCode: null })
    expect(wire.ebay[0].body.messageMedia).toEqual([{ mediaName: 'taglie.pdf', mediaType: 'PDF', mediaUrl: expect.stringMatching(/^https:\/\/store\.example\.test\/.+\.pdf\?ends=7d$/) }])
    const second = await ebayChat()
    const other = await attach(second, PDF, 'taglie.pdf')
    const { messageId } = await queue(second, { draftId: other.draftId })
    await due(messageId)
    store.down = true
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'FAILED', errorCode: 'FILE_GONE' })
    expect(wire.ebay).toHaveLength(1)
  })

  it('a draft that is thrown away takes its files with it; a file of another chat never goes along', async () => {
    const [one, two] = [await shopChat('files5@example.test'), await shopChat('files6@example.test')]
    const mine = await attach(one, PDF, 'a.pdf')
    await expect(queue(two, { text: 'Ecco.', language: 'it', fileIds: [mine.file.id] })).rejects.toMatchObject({ code: 'BAD_INPUT' })
    await inside(() => deleteDraft(one, mine.draftId, ACTOR))
    expect(store.files.size).toBe(0)
  })
})

describe('"Cancel and send the link" on eBay', () => {
  let c = 0
  const cancelChat = async () => {
    const number = `66-${++c}`
    const { id: orderId } = await inside(() => db().order.create({ data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', status: 'PROCESSING', channelOrderId: number, totalPrice: '10.00', customerName: 'x', customerEmail: 'x@buyer.ebay.invalid', shippingAddress: {} } as never }))
    const { threadId } = await incoming({ threadKey: threadKeys.ebay(ids.ebay, `cancel-${c}`), externalThreadId: `cancel-${c}`, connectionId: ids.ebay, orderNumber: number, body: 'Lieber die L bitte.' })
    return { orderId, threadId }
  }
  const press = async (threadId: string, canCancel = true) => queueSend(threadId, { text: 'Hallo, wir haben die Bestellung storniert.', language: 'de', seenMessageId: await newest(threadId), action: 'CANCEL_ORDER' }, { actor: ACTOR, sendKey: `cancel-key-${++n}`, via: 'app', canCancel })
  const live = () => { open('EBAY'); vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', 'true') }
  beforeEach(() => { cancel.calls.length = 0; cancel.refuses = null })

  it('stays shut with its own switch: nothing is queued, nothing is cancelled', async () => {
    open('EBAY')
    const { threadId, orderId } = await cancelChat()
    await expect(inside(() => press(threadId))).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/switched off/) })
    live()
    await expect(inside(() => press(threadId, false))).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/right to cancel/) })
    // Sending is off: the press makes a "not sent" row, and the order stays.
    vi.stubEnv('NEXUS_MESSAGES_LIVE_ROUTES', '')
    expect(await inside(() => press(threadId))).toMatchObject({ status: 'DRY_RUN' })
    expect([cancel.calls, wire.ebay.length, (await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))).status]).toEqual([[], 0, 'PROCESSING'])
  })

  it('cancels with "the buyer asked" first, then the words go; Undo in the 10 seconds cancels nothing', async () => {
    live()
    const { threadId } = await cancelChat()
    const { messageId } = await inside(() => press(threadId))
    await inside(() => undoSend(messageId))
    expect(cancel.calls).toEqual([])
    const again = await inside(() => press(threadId))
    await due(again.messageId)
    await inside(() => deliver(again.messageId))
    expect(cancel.calls).toEqual(['The buyer asked to cancel'])
    expect(await row(again.messageId)).toMatchObject({ status: 'SENT', actionState: { done: true } })
  })

  it('eBay has not cancelled it yet: the buyer reads nothing; "Send again" looks once more, and then the words go', async () => {
    live()
    cancel.refuses = 'eBay has the cancel, but it is not done yet.'
    const { threadId, orderId } = await cancelChat()
    const { messageId } = await inside(() => press(threadId))
    await due(messageId)
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'FAILED', errorCode: 'ACTION', error: 'eBay has the cancel, but it is not done yet.', actionState: null })
    expect([wire.ebay, (await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))).status]).toEqual([[], 'PROCESSING'])
    cancel.refuses = null
    await inside(() => sendAgain(messageId, {}, { actor: ACTOR, sendKey: `cancel-again-${n}`, via: 'app', canCancel: true }))
    await due(messageId)
    await inside(() => deliver(messageId))
    expect([cancel.calls.length, wire.ebay.length, (await row(messageId)).status]).toEqual([2, 1, 'SENT'])
  })

  it('a person cancelled it on eBay meanwhile: only the words go', async () => {
    live()
    const { threadId, orderId } = await cancelChat()
    const { messageId } = await inside(() => press(threadId))
    await inside(() => db().order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } }))
    await due(messageId)
    await inside(() => deliver(messageId))
    expect([cancel.calls, (await row(messageId)).status]).toEqual([[], 'SENT'])
  })
})

describe('"Send size L anyway": the piece is changed first, then the words go', () => {
  let c = 0
  beforeAll(async () => {
    await inside(async () => {
      await db().stockLocation.create({ data: { id: 'shelf', code: 'IT-MAIN', name: 'Magazzino', type: 'WAREHOUSE', isActive: true } as never })
      await db().product.create({ data: { id: 'jacket', sku: 'jacket', name: 'Giacca Prova', basePrice: '1', isParent: true } as never })
      for (const size of ['M', 'L']) { await db().product.create({ data: { id: `jacket-${size}`, sku: `jacket-${size}`, name: size, basePrice: '1', parentId: 'jacket', variantAttributes: { Taglia: size } } as never }); await db().stockLevel.create({ data: { productId: `jacket-${size}`, locationId: 'shelf', quantity: 9, available: 9 } as never }) }
    })
  })
  const sizeChat = async () => {
    const number = `size-order-${++c}`
    const { id: orderId } = await inside(() => db().order.create({ data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', status: 'PROCESSING', channelOrderId: number, totalPrice: '10.00', customerName: 'x', customerEmail: 'x@buyer.ebay.invalid', shippingAddress: {}, items: { create: [{ sku: 'M', productId: 'jacket-M', quantity: 1, price: '10' }] } } as never }))
    const { threadId } = await incoming({ threadKey: threadKeys.ebay(ids.ebay, `size-${c}`), externalThreadId: `size-${c}`, connectionId: ids.ebay, orderNumber: number, body: 'Lieber die L bitte.' })
    return { orderId, threadId }
  }
  const press = async (threadId: string, canChange = true) => queueSend(threadId, { text: 'Hallo, wir senden Ihnen Größe L statt Größe M.', language: 'de', seenMessageId: await newest(threadId), action: 'CHANGE_SIZE', change: { toProductId: 'jacket-L' } }, { actor: ACTOR, sendKey: `size-key-${++n}`, via: 'app', canChange })
  const sent = (orderId: string) => inside(async () => (await db().orderItem.findFirstOrThrow({ where: { orderId } })).productId)
  const live = () => { open('EBAY'); vi.stubEnv('NEXUS_ENABLE_CHANGE_SIZE', 'true') }

  it('🔴 needs its switch, the right, and a size that is here; Undo in the 10 seconds changes nothing', async () => {
    const { threadId, orderId } = await sizeChat()
    open('EBAY')
    await expect(inside(() => press(threadId))).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/switched off/) })
    live()
    await expect(inside(() => press(threadId, false))).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/right to change orders/) })
    await inside(() => db().stockLevel.updateMany({ where: { productId: 'jacket-L' }, data: { quantity: 0, available: 0 } }))
    await expect(inside(() => press(threadId))).rejects.toMatchObject({ code: 'HELD', message: 'Size L is not here: 0 pieces are free.' })
    await inside(() => db().stockLevel.updateMany({ where: { productId: 'jacket-L' }, data: { quantity: 9, available: 9 } }))
    const { messageId } = await inside(() => press(threadId))
    await inside(() => undoSend(messageId))
    expect(await sent(orderId)).toBe('jacket-M')
  })
  it('🔴 the piece changes, then the buyer reads it; the last piece went in the 10 seconds: the buyer reads nothing', async () => {
    live()
    const { threadId, orderId } = await sizeChat()
    const { messageId } = await inside(() => press(threadId))
    await due(messageId)
    await inside(() => deliver(messageId))
    expect([await sent(orderId), wire.ebay.length]).toEqual(['jacket-L', 1])
    expect(await row(messageId)).toMatchObject({ status: 'SENT', actionState: { done: true, toProductId: 'jacket-L' } })
    // The chat shows no "another size" any more: what they want is what we send.
    const late = await sizeChat()
    const second = await inside(() => press(late.threadId))
    await inside(() => db().stockLevel.updateMany({ where: { productId: 'jacket-L' }, data: { quantity: 0, reserved: 0, available: 0 } }))
    await due(second.messageId)
    await inside(() => deliver(second.messageId))
    expect(await row(second.messageId)).toMatchObject({ status: 'FAILED', errorCode: 'ACTION', error: 'Size L is not here: 0 pieces are free.' })
    expect([await sent(late.orderId), wire.ebay.length]).toEqual(['jacket-M', 1])
    // A person changed it in the order meanwhile: "Send again" sends only the words.
    await inside(() => db().stockLevel.updateMany({ where: { productId: 'jacket-L' }, data: { quantity: 9, reserved: 0, available: 9 } }))
    await inside(() => db().orderItem.updateMany({ where: { orderId: late.orderId }, data: { productId: 'jacket-L' } }))
    await inside(() => sendAgain(second.messageId, {}, { actor: ACTOR, sendKey: `size-again-${n}`, via: 'app', canChange: true }))
    await due(second.messageId)
    await inside(() => deliver(second.messageId))
    expect([(await row(second.messageId)).status, await inside(() => db().orderLineChange.count({ where: { orderId: late.orderId } }))]).toEqual(['SENT', 0])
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

  it('🔴 a mail Amazon threw back later: "Send again" is a new mail for the mail service; after "no answer" it stays the same one', async () => {
    open('AMAZON_MAIL')
    // The mail service, as it describes itself: the same key within 24 hours gives the first answer again, and no mail leaves.
    const left = new Set<string>()
    const keys = () => wire.mails.map((mail) => String((mail as { idempotencyKey: string }).idempotencyKey))
    const answers: Array<() => object> = []
    wire.mailAnswer = (() => { const next = answers.shift(); const key = keys().at(-1)!; if (next) return next(); left.add(key); return { ok: true, provider: 'resend', dryRun: false, messageId: `mail-${key}` } }) as never
    const { threadId } = await incoming({ channel: 'AMAZON', route: 'AMAZON_MAIL', threadKey: threadKeys.mail(ids.amazonSource, 'again@marketplace.example.test', '405-0000000-0000009'), sourceId: ids.amazonSource, orderNumber: '405-0000000-0000009', externalMessageId: '<again@marketplace.example.test>', subject: 'Domanda', replyTo: 'again@marketplace.example.test', body: 'Quando parte?' })
    const first = await sendNow(threadId, { text: 'Buongiorno, parte domani.', language: 'it' })
    const again = async (sendKey: string) => { await inside(() => sendAgain(first.id, {}, { actor: ACTOR, sendKey, via: 'app' })); await due(first.id); await inside(() => deliver(first.id)); return (await row(first.id)).status }
    expect(await inside(() => refuseSent(first.id, 'The sender address is not on your list.'))).toBe(true)
    // Try 2: no answer. Nobody knows, a person says it did not go out: the same key once more.
    answers.push(() => ({ ok: false, noAnswer: true, error: 'timed out' }))
    expect(await again('thrown-back-1')).toBe('UNKNOWN')
    await inside(() => resolveMessage(first.id, false, ACTOR))
    expect(await again('thrown-back-2')).toBe('SENT')
    expect(keys()).toEqual([`buyer-message-${first.id}`, `buyer-message-${first.id}-2`, `buyer-message-${first.id}-2`])
    expect(left.size).toBe(2)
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

  it('the read brings our own message back a moment before the send is written down: one row, and it is "Sent"', async () => {
    open('EBAY')
    const chat = await ebayChat()
    const { threadKey, externalThreadId } = await thread(chat)
    const { messageId } = await queue(chat)
    // The same words stand in no sending row (eBay changed them), so the read cannot settle ours: it makes a row of its own.
    await incoming({ threadKey, externalThreadId, from: 'US', externalMessageId: 'ebay-early', body: 'Hallo &amp; bis bald' })
    wire.ebayAnswer = () => new Response(JSON.stringify({ messageId: 'ebay-early' }), { status: 201 })
    await due(messageId)
    await inside(() => deliver(messageId))
    expect(await row(messageId)).toMatchObject({ status: 'SENT', externalMessageId: 'ebay-early' })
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

  it('a deleted automatic question ends the wait of its own parcel, and no other wait', async () => {
    const waits = { shipSnoozedUntil: new Date(Date.now() + 3_600_000), shipSnoozeKind: 'SIZE_CHECK' }
    const [asked, other] = await inside(async () => {
      const rule = await db().messageRule.create({ data: { kind: 'SIZE_CHECK', name: 'Size check', channels: ['SHOPIFY'], scope: {} } })
      const make = async (n: string) => {
        const { id: orderId } = await db().order.create({ data: { channel: 'SHOPIFY', marketplace: 'IT', status: 'PROCESSING', channelOrderId: n, totalPrice: '10.00', customerName: 'Testa', customerEmail: `${n}@example.test`, shippingAddress: {} } as never })
        const run = await db().messageRuleRun.create({ data: { ruleId: rule.id, kind: 'SIZE_CHECK', orderId, onceKey: `SIZE_CHECK:${orderId}`, state: 'DRAFT' } as never })
        await db().order.update({ where: { id: orderId }, data: { ...waits, shipSnoozeRunId: run.id } })
        return { orderId, runId: run.id }
      }
      return [await make('wait-1'), await make('wait-2')]
    })
    const threadId = (await inside(() => ensureThreadForOrder(asked.orderId)))!
    const { id } = await inside(() => db().buyerMessage.create({ data: { threadId, orderId: asked.orderId, direction: 'OUT', channel: 'SHOPIFY', route: 'EMAIL', language: 'it', body: 'La taglia è giusta?', status: 'DRAFT', via: 'rule', runId: asked.runId } }))
    await inside(() => deleteDraft(threadId, id, ACTOR))
    const until = async (orderId: string) => (await inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))).shipSnoozedUntil
    expect([await until(asked.orderId), await until(other.orderId)]).toEqual([null, waits.shipSnoozedUntil])
    expect(await inside(() => db().messageRuleRun.findUnique({ where: { id: asked.runId } }))).toMatchObject({ state: 'SKIPPED', reason: 'STOPPED' })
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
  expect(Object.keys(ADAPTERS).sort()).toEqual(expect.arrayContaining(['AMAZON', 'AMAZON_MAIL', 'EBAY', 'EMAIL']))
  expect(Object.keys(ADAPTERS)).not.toContain('ETSY')
  expect(Object.keys(ADAPTERS)).not.toContain('WHATSAPP')
  expect(spy).not.toHaveBeenCalled()
  spy.mockRestore()
})
