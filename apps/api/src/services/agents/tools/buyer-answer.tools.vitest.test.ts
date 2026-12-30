/**
 * Claude writes to buyers: `answer-buyer`, `save-answer-draft`, `message-buyers`, and what `send-customer-message` got (round 36). Through Claude's
 * own door, the request, the approval and the run, on real SQL (PGlite, production schema and policies); only the wire is a spy. Two businesses.
 * Two at the same moment on a real PostgreSQL: buyer-answer-race-postgres.vitest.test.ts. Invented people, numbers and words only.
 */
import { randomUUID } from 'node:crypto'
import { FEATURES, FIELDS, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ ebay: [] as Record<string, unknown>[], old: [] as string[], mails: [] as Record<string, string>[], answer: null as null | (() => Response | Promise<Response>), mailAnswer: null as null | Record<string, unknown> }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.ebay.push(JSON.parse(input.body)); return wire.answer ? wire.answer() : new Response(JSON.stringify({ messageId: `e-${wire.ebay.length}-${Math.random()}` }), { status: 201 }) }),
  ebayTradingSend: vi.fn(async (_id: string, _url: string, init: { body: string }) => { wire.old.push(init.body); return new Response('<Ack>Success</Ack>', { status: 200 }) }),
}))
vi.mock('../../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'test-token' } }))
vi.mock('../../email/transport.js', async (original) => ({
  ...(await original<object>()), mailsLeave: async () => true, mailsHeldWords: async () => null,
  sendEmail: vi.fn(async (mail: Record<string, string>) => { wire.mails.push(mail); return wire.mailAnswer ?? { ok: true, provider: 'resend', dryRun: false, messageId: `mail-${wire.mails.length}` } }),
}))
vi.mock('../../business-identity.service.js', async (original) => {
  const known = { ok: true, identity: { brandName: 'Test shop', emailFrom: 'Test shop <hello@example.test>', supportEmail: 'help@example.test' } }
  return { ...(await original<object>()), resolveBusinessIdentity: vi.fn(async () => known), resolveMarketplaceIdentity: vi.fn(async () => known) }
})

import { commitScheduledApproval, decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import { setNoApproval } from '../claude-trust.service.js'
import { executeTool } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import { messagesTick, queueSend, saveDraft } from '../../messages/send.service.js'
import { switchWay } from '../../messages/way-switch.js'
import { ensureThreadForOrder, purgeThread, upsertIncoming } from '../../messages/thread-store.js'

const OTHER = 'test_business_two'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const inside = <T>(work: () => Promise<T>) => as(LEGACY_WORKSPACE_ID, work)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Out = any
const db = () => database.client as Out
const can = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
const names: Record<string, string> = {}
let person = '', connection = '', meta = '', n = 0

interface Who { business?: string; rights?: ReadonlySet<string>; scopes?: string[] }
const principal = ({ business = LEGACY_WORKSPACE_ID, rights = can, scopes = ['nexus.read', 'nexus.write', 'nexus.run'] }: Who = {}) => ({
  kind: 'user', userId: person, label: 'Luca Mano', permissions: { isOwner: false, permissions: rights }, workspace: { workspaceId: business, actorUserId: null, membershipId: null, roleKeys: [] },
  business: { id: business, name: names[business] }, via: 'claude', oauthGrantId: `grant-${business}`, scopes,
}) as unknown as McpPrincipal
const ask = async (tool: string, args: Record<string, unknown>, who: Who = {}): Promise<Out> => {
  const listed = getTool(tool)!
  const out = await runToolForClaude(principal(who), listed, listed.readOnly ? args : { ...args, business: names[who.business ?? LEGACY_WORKSPACE_ID] })
  return JSON.parse((out.content as { text: string }[])[0].text)
}
const approval = (id: string): Promise<Out> => inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))
/** The seconds in which a person can stop it are over: what the sweep then does. */
const windowCloses = async (id: string): Promise<Out> => {
  await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(id))
}
const approve = async (id: string): Promise<Out> => {
  expect(await inside(() => decideFleetApproval({ id, decision: 'approve', actor: principal() as never }))).toMatchObject({ ok: true })
  return windowCloses(id)
}
const on = (way = 'EBAY') => inside(() => switchWay(way as 'EBAY', { on: true, readAt: new Date().toISOString() }, { actor: person, isOwner: true }))
const off = (way = 'EBAY') => inside(() => switchWay(way as 'EBAY', { on: false }, { actor: person, isOwner: true }))
const calls = () => wire.ebay.length + wire.old.length + wire.mails.length
const rows = (threadId: string): Promise<Out[]> => inside(() => db().buyerMessage.findMany({ where: { threadId, direction: 'OUT' }, orderBy: { createdAt: 'asc' } }))
const thread = (id: string): Promise<Out> => inside(() => db().buyerThread.findUniqueOrThrow({ where: { id } }))

const NAME = 'Giovanna Provola', WORDS = 'Hallo, wann kommt mein geheimes Paket an?'
const TEXT = 'Guten Tag, Ihr Paket geht morgen auf die Reise. Haben Sie noch Fragen?', ENGLISH = 'Good day, your parcel leaves tomorrow. Do you have more questions?'
async function newOrder(over: Record<string, unknown> = {}): Promise<Out> {
  return db().order.create({ data: {
    channel: 'EBAY', channelOrderId: `11-${String(++n).padStart(5, '0')}-00000`, marketplace: 'DE', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: NAME, customerEmail: 'none', shippingAddress: { countryCode: 'DE', name: NAME }, channelConnectionId: connection,
    ebayMetadata: { buyer: { username: `rider_${n}` } }, items: { create: [{ sku: 'boot-42', quantity: 1, price: '20.00', ebayMetadata: { legacyItemId: `11000000${String(n).padStart(4, '0')}` } }] }, ...over,
  } })
}
const shopOrder = (over: Record<string, unknown> = {}): Promise<Out> => inside(() => newOrder({ channel: 'SHOPIFY', channelOrderId: `90000000${String(n + 1).padStart(4, '0')}`, shopifyMetadata: { name: `#${2000 + n + 1}` }, customerEmail: `buyer.${n + 1}@example.test`, channelConnectionId: null, ebayMetadata: undefined, ...over }))
/** A buyer wrote on eBay about their order. */
async function chat(over: { words?: string; business?: string; data?: Record<string, unknown>; order?: Record<string, unknown> } = {}) {
  const c = `c-${++n}`
  return as(over.business ?? LEGACY_WORKSPACE_ID, async () => {
    const order = await newOrder({ ...(over.business ? { channelConnectionId: null } : {}), ...over.order })
    const buyer = order.ebayMetadata.buyer.username
    const { threadId, messageId } = await upsertIncoming({ channel: 'EBAY', threadKey: `ebay:t:${c}`, externalThreadId: c, externalMessageId: `m-${c}`, connectionId: over.business ? null : connection, from: 'BUYER', route: 'EBAY', body: over.words ?? WORDS, at: new Date(Date.now() - 60_000), buyerName: NAME, replyTo: buyer, orderNumber: order.channelOrderId })
    if (over.data) await db().buyerThread.update({ where: { id: threadId }, data: over.data })
    return { chatId: threadId, seenMessageId: messageId, order, buyer }
  })
}
const again = (chatId: string, words = 'Noch etwas') => inside(async () => { const t = await thread(chatId); return upsertIncoming({ channel: 'EBAY', threadKey: t.threadKey, externalThreadId: t.externalThreadId, externalMessageId: `m-again-${++n}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: words, at: new Date(), buyerName: NAME, replyTo: t.replyTo }) })
/** The buyer of an order writes for the first time. */
const writes = (order: Out) => inside(() => upsertIncoming({ channel: 'EBAY', threadKey: `ebay:t:late-${++n}`, externalThreadId: `late-${n}`, externalMessageId: `late-${n}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: WORDS, at: new Date(), replyTo: order.ebayMetadata.buyer.username, orderNumber: order.channelOrderId }))
const answer = (one: { chatId: string; seenMessageId?: string }, over: Record<string, unknown> = {}) => ask('answer-buyer', JSON.parse(JSON.stringify({ chatId: one.chatId, seenMessageId: one.seenMessageId, text: TEXT, english: ENGLISH, ...over })))

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
  const role = await db().role.create({ data: { key: `ALL_${randomUUID().slice(0, 8)}`, name: 'Everything', isSystem: false, permissions: [...can] } })
  person = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Luca Mano' } })).id
  await db().userRole.create({ data: { userId: person, roleId: role.id } })
  for (const workspaceId of [LEGACY_WORKSPACE_ID, OTHER]) {
    const membership = await db().workspaceMembership.create({ data: { workspaceId, userId: person, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
    names[workspaceId] = (await db().workspace.findUniqueOrThrow({ where: { id: workspaceId } })).name
  }
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } })).id
    meta = (await db().channelConnection.create({ data: { channelType: 'META', isActive: true, authStatus: 'connected', grantedScopes: [] } })).id
    await db().channelConnection.create({ data: { channelType: 'SHOPIFY', isActive: true, authStatus: 'connected' } })
    await db().product.create({ data: { id: 'boot', sku: 'boot', name: 'Stiefel', basePrice: '1', isParent: true } })
    for (const size of ['42', '43']) await db().product.create({ data: { id: `boot-${size}`, sku: `boot-${size}`, name: `Stiefel ${size}`, basePrice: '1', parentId: 'boot', variantAttributes: { Taglia: size } } })
  })
}, 180_000)
afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  for (const name of ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_AMAZON_MESSAGING', 'NEXUS_ENABLE_OUTBOUND_EMAILS', 'RESEND_API_KEY', 'NEXUS_MESSAGES_SENDING', 'NEXUS_AI_KILL_SWITCH']) vi.stubEnv(name, '')
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  wire.ebay.length = 0; wire.old.length = 0; wire.mails.length = 0; wire.answer = null; wire.mailAnswer = null
  await inside(async () => {
    for (const table of ['agentAutonomy', 'agentTool', 'buyerMessage', 'buyerThread', 'messageSettings', 'messageTemplate']) await db()[table].deleteMany({})
    await db().agentApproval.updateMany({ where: { status: { in: ['pending', 'scheduled'] } }, data: { status: 'rejected', decisionVia: null } })
    await setNoApproval({ userId: person, label: 'Luca Mano', canManage: true }, { noApproval: true })
  })
})

describe('answer-buyer: the switch of the channel', () => {
  it('🔴 off: refused in words, nothing is queued to go later; also when it goes off between the request and the run', async () => {
    const one = await chat()
    const before = await inside(() => db().agentApproval.count())
    const refused = await answer(one)
    expect(refused.error).toBe('Answers from Nexus are off for eBay. An owner can switch them on in Messages › Settings, “Answers from Nexus go out”. To leave the words for a person, call save-answer-draft with the same chatId and words. Nothing was queued.')
    expect(await inside(() => db().agentApproval.count())).toBe(before)
    expect(await rows(one.chatId)).toEqual([])
    await on()
    const asked = await answer(one)
    await off()
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
    await on()
    // Switched on again: the old request is with a person, it did not go meanwhile.
    expect(await approval(asked.approvalId)).toMatchObject({ status: 'pending', reason: expect.stringContaining('Answers from Nexus are off') })
    expect([calls(), await rows(one.chatId)]).toEqual([0, []])
  })

  it('on, and Claude needs no approval: one answer goes to one buyer, once, and stands in the chat as Claude’s with its English', async () => {
    await on()
    const one = await chat()
    const asked = await answer(one)
    expect(asked).toMatchObject({ status: 'runs_by_rule', preview: { chatId: one.chatId, orderId: one.order.id, mode: 'live: it goes to the buyer', text: TEXT, english: ENGLISH, language: 'de', summary: `Answers the buyer in the eBay chat of order ${one.order.channelOrderId}, in German. It cannot be taken back.` } })
    // No word, name or address of the buyer in what is kept.
    expect(JSON.stringify(await approval(asked.approvalId))).not.toMatch(/geheim|Provola|rider_/)
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: true, status: 'executed', result: { outcome: 'SENT' } })
    expect((await windowCloses(asked.approvalId)).ok).toBe(false)
    expect(wire.ebay).toEqual([{ conversationId: (await thread(one.chatId)).externalThreadId, messageText: TEXT }])
    expect(await rows(one.chatId)).toMatchObject([{ status: 'SENT', via: 'claude', approvalId: asked.approvalId, body: TEXT, bodyEn: ENGLISH, bodyEnBy: 'AI', sentByUserId: person, attempt: 1, language: 'de' }])
    expect(await thread(one.chatId)).toMatchObject({ state: 'WAITING', unread: 0 })
    expect(await inside(() => db().agentChange.findFirst({ where: { approvalId: asked.approvalId } }))).toMatchObject({ reversibility: 'none', after: { chatId: one.chatId, outcome: 'SENT' } })
  })

  it('without the switch "no approval" it waits for a person; without the right it is refused', async () => {
    await on()
    const one = await chat()
    await inside(() => setNoApproval({ userId: person, label: 'Luca Mano', canManage: true }, { noApproval: false }))
    const asked = await answer(one)
    expect(asked).toMatchObject({ status: 'waiting_for_approval', consequences: { reversibility: 'none' } })
    expect(await approve(asked.approvalId)).toMatchObject({ ok: true })
    expect(wire.ebay).toHaveLength(1)
    const less = new Set([...can].filter((right) => right !== FEATURES.messagesSend))
    expect((await ask('answer-buyer', { chatId: one.chatId, text: TEXT, english: ENGLISH }, { rights: less })).error).toContain('messages.send')
  })
})

describe('answer-buyer: an old request never goes', () => {
  it('🔴 the buyer wrote again: refused before the request, and at the run', async () => {
    await on()
    const one = await chat()
    const asked = await answer(one)
    await again(one.chatId)
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('The buyer wrote again') })
    const refused = await answer(one)
    expect(refused.error).toContain('The buyer wrote again')
    expect(refused.error).not.toContain('Noch etwas')
    expect((await answer({ chatId: one.chatId })).error).toContain('Name the newest message of the buyer that you read')
    expect(calls()).toBe(0)
  })
  it('🔴 one of us answered in between, or the order moved: refused at the run', async () => {
    await on()
    const one = await chat(), two = await chat()
    const first = await answer(one), second = await answer(two)
    await inside(() => queueSend(one.chatId, { text: 'Hallo, morgen.', language: 'de', seenMessageId: one.seenMessageId }, { actor: person, sendKey: `p-${++n}`, via: 'app' }))
    expect(await windowCloses(first.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('ourMessages changed from 0 to 1') })
    await inside(() => db().order.update({ where: { id: two.order.id }, data: { status: 'SHIPPED' } }))
    expect(await windowCloses(second.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('order') })
    expect(calls()).toBe(0)
  })
  it('🔴 the run itself looks once more: an answer of ours after the last check of the approval stops it', async () => {
    await on()
    const one = await chat()
    const args = { chatId: one.chatId, seenMessageId: one.seenMessageId, text: TEXT, english: ENGLISH }
    const asked = await answer(one)
    await inside(() => queueSend(one.chatId, { text: 'Hallo, morgen.', language: 'de', seenMessageId: one.seenMessageId }, { actor: person, sendKey: `p-${++n}`, via: 'app' }))
    const { raw } = await executeTool(principal() as never, 'answer-buyer', args, { approvedPreview: asked.preview, approvalId: asked.approvalId, via: 'claude' })
    expect(raw).toMatchObject({ ok: false, error: expect.stringContaining('since you approved it (ourMessages)') })
    expect(calls()).toBe(0)
  })
  it('🔴 the wrong chat: a message of another chat, and a chat of the other business', async () => {
    await on()
    const one = await chat(), two = await chat(), theirs = await chat({ business: OTHER })
    expect((await answer({ chatId: one.chatId, seenMessageId: two.seenMessageId })).error).toContain('not a message of this chat')
    expect((await answer(theirs)).error).toContain('This chat is not here')
    expect((await ask('answer-buyer', { chatId: one.chatId, seenMessageId: one.seenMessageId, text: TEXT, english: ENGLISH }, { business: OTHER })).error).toContain('This chat is not here')
  })
  it('🔴 asked for twice (an answer to Claude got lost): one waits at a time, and the same words never go a second time', async () => {
    await on()
    const one = await chat()
    const asked = await answer(one)
    expect((await answer(one)).error).toBe(`An answer for this chat waits already (approvalId ${asked.approvalId}). Read approval-status; a person can stop it on the Approvals page. Nothing was queued.`)
    await windowCloses(asked.approvalId)
    expect((await answer(one)).error).toContain('These words went to this buyer already')
    const more = await answer(one, { text: 'Guten Tag, noch etwas: das Paket ist jetzt gepackt.', english: 'One more thing: the parcel is packed now.' })
    expect(await windowCloses(more.approvalId)).toMatchObject({ ok: true })
    expect(wire.ebay).toHaveLength(2)
  })
})

describe('answer-buyer: the words', () => {
  it('the checks of the page, the language of the buyer, the English and the leak check stop it before anybody is asked', async () => {
    await on()
    const one = await chat(), other = await chat()
    for (const [over, words] of [
      [{ text: 'Guten Tag, schreiben Sie an https://shop.example.test bitte.' }, 'eBay refuses links to other sites'], [{ text: 'Guten Tag [name], das Paket ist da.' }, 'Fill in [name] first'], [{ text: 'Buongiorno, il suo pacco parte domani, grazie.' }, 'This looks like Italian. The buyer reads German.'],
      [{ english: undefined }, 'Give the same words in English too'], [{ english: 'Ihr Paket ist da und wir haben es heute gepackt.' }, 'words of another language'], [{ text: undefined }, 'Give either text or savedAnswerId'],
      [{ text: `Guten Tag, Ihre Bestellung ${other.order.channelOrderId} ist da.` }, 'it is not an order of this buyer'], [{ text: 'Guten Tag, unser Einkaufspreis ist höher.' }, 'costs us'],
    ] as const) expect((await answer(one, over)).error, words).toContain(words)
    // Their own number is fine, and Italian when the buyer asked for it.
    expect((await answer(one, { text: `Guten Tag, Ihre Bestellung ${one.order.channelOrderId} ist da.` })).status).toBe('runs_by_rule')
    expect((await answer(other, { text: 'Buongiorno, il suo pacco parte domani, grazie.', language: 'it' })).status).toBe('runs_by_rule')
  })
  it('a saved answer goes with the facts of this chat in it', async () => {
    await on()
    const one = await chat()
    const saved = await inside(() => db().messageTemplate.create({ data: { name: 'Leaves tomorrow', texts: { de: { text: 'Guten Tag {first name}, Ihre Bestellung {order number} geht morgen raus.' }, en: { text: 'Good day {first name}, your order {order number} leaves tomorrow.' } }, channels: [] } })) as Out
    const asked = await answer(one, { text: undefined, english: undefined, savedAnswerId: saved.id })
    expect(asked.preview).toMatchObject({ savedAnswer: { id: saved.id, name: 'Leaves tomorrow' }, english: expect.stringContaining('leaves tomorrow') })
    await windowCloses(asked.approvalId)
    expect(wire.ebay[0].messageText).toBe(`Guten Tag Giovanna, Ihre Bestellung ${one.order.channelOrderId} geht morgen raus.`)
    const italian = await chat({ words: 'Buongiorno, quando arriva il pacco? Grazie mille', order: { marketplace: 'IT', shippingAddress: { countryCode: 'IT' } } })
    expect((await answer(italian, { text: undefined, english: undefined, savedAnswerId: saved.id })).error).toContain('has no words in Italian')
  })
  it('what the buyer still wants stands in the preview, and then a person decides, also with the switch on', async () => {
    await on()
    const one = await chat({ order: { items: { create: [{ sku: 'boot-42', productId: 'boot-42', quantity: 1, price: '20.00' }] } }, data: { topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' } } })
    const asked = await answer(one)
    expect(asked).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ orderId: one.order.id, why: 'The buyer wants size 43, not 42' }] } })
    expect(calls()).toBe(0)
    expect(await approve(asked.approvalId)).toMatchObject({ ok: true })
    expect(calls()).toBe(1)
  })
})

describe('answer-buyer: where Nexus cannot send, and how a send ends', () => {
  const plainChat = (channel: string, data: Record<string, unknown> = {}) => inside(async () => {
    const t = await db().buyerThread.create({ data: { channel, threadKey: `t-${++n}`, replyTo: 'person-1', externalThreadId: `x-${n}`, language: 'it', lastInAt: new Date(), firstInAt: new Date(), ...data } })
    const m = await db().buyerMessage.create({ data: { threadId: t.id, direction: 'IN', channel, route: channel, language: 'it', body: WORDS, status: 'RECEIVED', via: 'channel', channelAt: new Date() } })
    return { chatId: t.id as string, seenMessageId: m.id as string }
  })
  const ITALIAN = { text: 'Buongiorno, parte domani. Grazie per la pazienza.', english: 'Good day, it leaves tomorrow. Thank you for your patience.' }
  it('Etsy and WhatsApp: the words become a draft that a person copies there', async () => {
    for (const channel of ['ETSY', 'WHATSAPP']) {
      const one = await plainChat(channel)
      const asked = await answer(one, ITALIAN)
      expect(asked.preview).toMatchObject({ mode: expect.stringMatching(/^draft: Nexus cannot send into/), summary: expect.stringContaining('a person copies it there') })
      expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: true, result: { outcome: 'DRAFT' } })
      expect(await rows(one.chatId)).toMatchObject([{ status: 'DRAFT', via: 'claude' }])
    }
    expect(calls()).toBe(0)
  })
  it('🔴 Instagram after 24 hours: only a person may answer, so Claude leaves a draft', async () => {
    await inside(() => db().messageSettings.create({ data: { ways: { INSTAGRAM: { on: true, at: new Date(Date.now() - 60_000).toISOString(), by: person } } } }))
    const one = await plainChat('INSTAGRAM', { connectionId: meta, lastInAt: new Date(Date.now() - 30 * 3_600_000) })
    expect((await answer(one, ITALIAN)).error).toContain('takes only an answer that a person writes and sends now')
    expect((await ask('save-answer-draft', { chatId: one.chatId, ...ITALIAN })).status).toBe('runs_by_rule')
  })
  it('🔴 no clear answer of the channel: "not sure", the request is over and nothing goes again', async () => {
    await on()
    wire.answer = () => new Response('', { status: 502 })
    const one = await chat()
    const asked = await answer(one)
    await windowCloses(asked.approvalId)
    expect(await approval(asked.approvalId)).toMatchObject({ status: 'executed', reason: expect.stringContaining('partly run — Nexus is not sure whether it went out') })
    expect(await rows(one.chatId)).toMatchObject([{ status: 'UNKNOWN' }])
    wire.answer = null
    expect((await windowCloses(asked.approvalId)).ok).toBe(false)
    expect((await answer(one)).error).toContain('These words went to this buyer already')
    expect(wire.ebay).toHaveLength(1)
  })
  it('the channel says no: the request is with a person; their second yes sends the same message once more, one row', async () => {
    await on()
    wire.answer = () => new Response(JSON.stringify({ errors: [{ errorId: 355005, message: 'Write to buyer@example.test instead' }] }), { status: 400 })
    const one = await chat()
    const asked = await answer(one)
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
    expect(await approval(asked.approvalId)).toMatchObject({ status: 'pending', reason: expect.stringContaining('Write to [e-mail] instead') })
    expect(await rows(one.chatId)).toMatchObject([{ status: 'FAILED' }])
    wire.answer = null
    expect(await approve(asked.approvalId)).toMatchObject({ ok: true })
    expect(await rows(one.chatId)).toMatchObject([{ status: 'SENT', attempt: 2 }])
    expect(wire.ebay).toHaveLength(2)
  })
})

describe('save-answer-draft', () => {
  const box = async (chatId: string) => (await rows(chatId)).filter((row) => row.status === 'DRAFT').map((row) => ({ text: row.body, via: row.via }))
  const draft = (one: { chatId: string }, over: Record<string, unknown> = {}) => ask('save-answer-draft', { chatId: one.chatId, text: TEXT, english: ENGLISH, ...over })
  const FIRST = { text: 'Guten Tag, wir schauen nach und melden uns.', english: 'We look and come back.' }
  it('puts the words into the box, replaces its own older draft, and the answer that goes takes the draft with it', async () => {
    const one = await chat()
    const first = await draft(one, FIRST)
    expect(first).toMatchObject({ status: 'runs_by_rule', consequences: { reaches: 'Nexus only', reversibility: 'full' } })
    await windowCloses(first.approvalId)
    const second = await draft(one)
    expect(second.preview).toMatchObject({ before: { text: FIRST.text }, text: TEXT })
    await windowCloses(second.approvalId)
    expect(await box(one.chatId)).toEqual([{ text: TEXT, via: 'claude' }])
    expect(await thread(one.chatId)).toMatchObject({ state: 'TO_ANSWER' })
    expect(calls()).toBe(0)
    // Undo: the older draft comes back.
    const back = await ask('undo-change', { approvalId: second.approvalId })
    await windowCloses(back.approvalId)
    expect(await box(one.chatId)).toMatchObject([{ text: FIRST.text }])
    await on()
    await windowCloses((await answer(one)).approvalId)
    expect(await rows(one.chatId)).toMatchObject([{ status: 'SENT', body: TEXT }])
  })
  it('undo of the first draft empties the box; a draft that a person touched is theirs and stays', async () => {
    const one = await chat(), two = await chat()
    const first = await draft(one)
    await windowCloses(first.approvalId)
    await windowCloses((await ask('undo-change', { approvalId: first.approvalId })).approvalId)
    expect(await box(one.chatId)).toEqual([])
    const second = await draft(two)
    await windowCloses(second.approvalId)
    const [row] = await rows(two.chatId)
    await inside(() => saveDraft(two.chatId, { text: TEXT, textEn: ENGLISH, language: 'de', draftId: row.id }, person))
    expect((await ask('undo-change', { approvalId: second.approvalId })).error).toBeTruthy()
    expect(await box(two.chatId)).toHaveLength(1)
  })
  it('🔴 never over the words of a person or of an automatic message, also when they came between the request and the run', async () => {
    const one = await chat(), two = await chat(), three = await chat()
    await inside(() => saveDraft(one.chatId, { text: 'Ich schreibe gerade', language: 'de' }, person))
    expect((await draft(one)).error).toBe('A person has a draft in this chat. It is not written over: show your words to the person instead. Nothing was queued.')
    const asked = await draft(two)
    await inside(() => saveDraft(two.chatId, { text: 'Ich schreibe gerade', language: 'de' }, person))
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
    expect(await box(two.chatId)).toEqual([{ text: 'Ich schreibe gerade', via: 'app' }])
    const rule = await inside(() => db().messageRule.create({ data: { kind: 'SIZE_CHECK', name: 'Size check' } })) as Out
    const run = await inside(() => db().messageRuleRun.create({ data: { ruleId: rule.id, kind: 'SIZE_CHECK', orderId: three.order.id, state: 'DRAFT', threadId: three.chatId, onceKey: `once-${++n}` } })) as Out
    await inside(() => db().buyerMessage.create({ data: { threadId: three.chatId, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: 'Passt die Größe?', status: 'DRAFT', via: 'rule', runId: run.id } }))
    expect((await draft(three)).error).toContain('The draft of an automatic message waits in this chat')
    // An answer may still go; it says that a draft stays behind.
    await on()
    expect((await answer(one)).preview.warnings).toEqual(['A draft of a person stands in this chat. It stays there and does not go with this answer.'])
  })
  it('it says what would stop the text, and the leak check counts here too', async () => {
    const one = await chat(), other = await chat()
    expect((await draft(one, { text: 'Guten Tag, schreiben Sie an https://shop.example.test bitte.' })).preview.warnings[0]).toContain('It cannot go out like this: eBay refuses links')
    expect((await draft(one, { text: `Bestellung ${other.order.channelOrderId}` })).error).toContain('not an order of this buyer')
    // Two short signs that are also words of Italian ("e") do not make an English text a strange one.
    expect((await draft(one, { english: 'Model D5E55 E: it leaves today.' })).preview?.english).toBe('Model D5E55 E: it leaves today.')
  })
})

describe('message-buyers', () => {
  const TEXTS = { it: 'Buongiorno {first name}, il suo ordine {order number} parte con un giorno di ritardo. Ci scusiamo.', de: 'Guten Tag, Ihre Bestellung {order number} geht einen Tag später raus. Es tut uns leid.' }
  const many = (orderIds: string[], over: Record<string, unknown> = {}) => ask('message-buyers', { orderIds, texts: TEXTS, english: 'Your order leaves one day later. We are sorry.', ...over })
  it('🔴 always a person, also where Claude needs no approval; each buyer in their language, one line for each order that says why it stays out', async () => {
    await on(); await on('EMAIL')
    const IT = { marketplace: 'IT', shippingAddress: { country_code: 'IT' } }
    const german = await inside(() => newOrder()), italian = await shopOrder(IT), twin = await shopOrder({ ...IT, customerEmail: italian.customerEmail.toUpperCase() })
    const out = await shopOrder({ customerEmail: 'opted.out@example.test' }), french = await shopOrder({ marketplace: 'FR', shippingAddress: { country_code: 'FR' } }), etsy = await inside(() => newOrder({ channel: 'ETSY', channelOrderId: 'E-1', ebayMetadata: undefined }))
    await inside(() => db().emailSuppression.create({ data: { email: 'opted.out@example.test', channel: 'agent-customer-message', source: 'unsubscribe' } }))
    const waits = await chat()
    const asked = await many([german.id, italian.id, twin.id, out.id, french.id, etsy.id, waits.order.id, 'not-here'])
    expect(asked).toMatchObject({ status: 'waiting_for_approval', trust: { why: expect.stringContaining('always waits for a person') }, preview: { summary: 'Writes one message to 2 buyers, each in their language. 6 orders stay out. It cannot be taken back.', totals: { orders: 8, goes: 2, staysOut: 6 } } })
    expect(asked.preview.lines.map((line: Out) => line.why ?? 'goes')).toEqual([
      'goes', 'goes', `the same buyer as order ${italian.channelOrderId}: one message is enough`, 'This buyer wants no mails.', 'the buyer reads French, and there is no text in it', 'Etsy takes no messages from Nexus',
      'the buyer wrote and waits for an answer: answer in this chat instead', 'this order is not here',
    ])
    expect(JSON.stringify(asked.preview)).not.toMatch(/Provola|Giovanna|@example/)
    expect(calls()).toBe(0)
    expect(await approve(asked.approvalId)).toMatchObject({ ok: true })
    expect(wire.ebay.map((m) => m.messageText)).toEqual([`Guten Tag, Ihre Bestellung ${german.channelOrderId} geht einen Tag später raus. Es tut uns leid.`])
    expect(wire.mails.map((m) => m.text)).toEqual([`Buongiorno Giovanna, il suo ordine ${italian.shopifyMetadata.name} parte con un giorno di ritardo. Ci scusiamo.`])
    // The next request finds that they were written to.
    expect((await many([german.id, italian.id])).error).toContain('we wrote to this buyer in the last 24 hours already')
  })
  it('🔴 a buyer who wrote between the yes and the run stays out, the others get theirs; an order that stayed out never goes with it', async () => {
    await on()
    const [a, b, c] = await inside(async () => [await newOrder(), await newOrder(), await newOrder({ marketplace: 'FR', shippingAddress: { countryCode: 'FR' } })])
    const asked = await many([a.id, b.id, c.id])
    await writes(b)
    await inside(() => db().order.update({ where: { id: c.id }, data: { marketplace: 'DE', shippingAddress: { countryCode: 'DE' } } }))
    await approve(asked.approvalId)
    expect(await approval(asked.approvalId)).toMatchObject({ status: 'executed', reason: expect.stringContaining(`1 went to its buyer. Not these: ${b.channelOrderId}: the buyer wrote and waits for an answer`) })
    expect(wire.ebay).toHaveLength(1)
    expect(await inside(() => db().agentChange.findFirst({ where: { approvalId: asked.approvalId } }))).toMatchObject({ after: { totals: { sent: 1, notSent: 1 } } })
  })
  it('🔴 three that the channel did not take stop the rest: they are drafts, and nothing of it goes later', async () => {
    await on()
    wire.answer = () => new Response(JSON.stringify({ errors: [{ errorId: 1, message: 'The sender is not allowed' }] }), { status: 400 })
    const orders = await inside(async () => { const all: Out[] = []; for (let i = 0; i < 6; i++) all.push(await newOrder()); return all })
    const asked = await many(orders.map((order) => order.id))
    await approve(asked.approvalId)
    expect(wire.ebay).toHaveLength(3)
    const mine = await inside(() => db().buyerMessage.findMany({ where: { approvalId: asked.approvalId }, orderBy: { createdAt: 'asc' } })) as Out[]
    expect(mine.map((row) => row.status)).toEqual(['FAILED', 'FAILED', 'FAILED', 'DRAFT', 'DRAFT', 'DRAFT'])
    expect(await approval(asked.approvalId)).toMatchObject({ status: 'executed', reason: expect.stringContaining('Nexus stopped the rest') })
    wire.answer = null
    await inside(() => messagesTick())
    expect(wire.ebay).toHaveLength(3)
  })
  it('no order number, address or key in a text for many; parts that Nexus cannot fill; nobody left', async () => {
    await on()
    const order = await inside(() => newOrder())
    expect((await many([order.id], { texts: { de: `Ihre Bestellung ${order.channelOrderId} geht später raus.` } })).error).toContain('this text goes to many buyers')
    expect((await many([order.id], { texts: { de: 'Die Größe {size} geht später raus.' } })).error).toContain('the part {size}')
    expect((await many([order.id], { texts: { de: 'Guten Tag, hier ist Ihr Gutscheincode PROVA10.' } })).error).toContain('looks like advertising')
    expect((await many([order.id], { texts: { it: TEXTS.it } })).error).toBe(`Nobody can get this message. ${order.channelOrderId}: the buyer reads German, and there is no text in it. Nothing was queued.`)
    await off()
    expect((await many([order.id])).error).toContain('answers from Nexus are off for this channel')
  })

  it('🔴 a closed order stays out and says why: cancelled, paid back, sent back, paid back in full; a part of the money keeps it in', async () => {
    await on()
    const paidBack = (order: Out, cents: number) => db().return.create({ data: { orderId: order.id, channel: 'EBAY', status: 'REQUESTED', currencyCode: 'EUR', refunds: { create: [{ amountCents: cents, currencyCode: 'EUR', kind: 'CASH', channel: 'EBAY', channelStatus: 'POSTED' }] } } })
    const all = await inside(async () => {
      const list = [await newOrder(), await newOrder({ status: 'CANCELLED' }), await newOrder({ cancelledAt: new Date() }), await newOrder({ status: 'REFUNDED' }), await newOrder({ status: 'RETURNED' }), await newOrder({ status: 'DELIVERED' }), await newOrder({ status: 'DELIVERED' })]
      await paidBack(list[5], 2000); await paidBack(list[6], 500)
      return list
    })
    const asked = await many(all.map((order) => order.id))
    expect(asked.preview.lines.map((line: Out) => [line.status, line.why ?? 'goes'])).toEqual([
      ['PROCESSING', 'goes'], ['CANCELLED', 'this order is cancelled'], ['PROCESSING, cancelled', 'this order is cancelled'], ['REFUNDED', 'this order is paid back'], ['RETURNED', 'this order came back'],
      ['DELIVERED, paid back in full', 'this order is paid back in full'], ['DELIVERED', 'goes'],
    ])
    await approve(asked.approvalId)
    expect(wire.ebay).toHaveLength(2)
  })
  it('🔴 an order that moved between the yes and the run stays out, the others go', async () => {
    await on()
    const [a, b, c] = await inside(async () => [await newOrder(), await newOrder(), await newOrder()])
    const asked = await many([a.id, b.id, c.id])
    await inside(async () => { await db().order.update({ where: { id: a.id }, data: { status: 'SHIPPED' } }); await db().order.update({ where: { id: b.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } }) })
    await approve(asked.approvalId)
    const { reason } = await approval(asked.approvalId)
    expect(reason).toContain(`${a.channelOrderId}: the order changed since you approved it (PROCESSING, now SHIPPED)`)
    expect(reason).toContain(`${b.channelOrderId}: the order changed since you approved it (PROCESSING, now CANCELLED)`)
    expect(wire.ebay.map((m) => m.messageText)).toEqual([expect.stringContaining(c.channelOrderId)])
  })
  it('🔴 cancelled while the others were going, or after a first run that died: the words wait as a draft and never go', async () => {
    await on()
    const [a, b, c] = await inside(async () => [await newOrder(), await newOrder(), await newOrder()])
    const asked = await many([a.id, b.id, c.id])
    const cancel = (id: string) => inside(() => db().order.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } }))
    // The row of c stands there from the first run of this same request.
    await inside(async () => { const chatId = (await ensureThreadForOrder(c.id))!; await queueSend(chatId, { text: 'Guten Tag, Ihre Bestellung geht morgen raus.', language: 'de' } as never, { actor: person, sendKey: `claude:${asked.approvalId}:${c.id}`, via: 'claude', approvalId: asked.approvalId, atOnce: true } as never) })
    await cancel(c.id)
    wire.answer = async () => { await cancel(b.id); return new Response(JSON.stringify({ messageId: 'e-first' }), { status: 200 }) }
    await approve(asked.approvalId)
    wire.answer = null
    await inside(() => messagesTick())
    expect(wire.ebay.map((m) => m.messageText)).toEqual([expect.stringContaining(a.channelOrderId)])
    const { reason } = await approval(asked.approvalId)
    for (const one of [b, c]) {
      expect(reason).toContain(`${one.channelOrderId}: the order changed since you approved it (PROCESSING, now CANCELLED). The words stand as a draft in the chat`)
      expect(await inside(() => db().buyerMessage.findFirst({ where: { orderId: one.id } }))).toMatchObject({ status: 'DRAFT', errorCode: 'ORDER_MOVED' })
    }
  })
})

describe('send-customer-message', () => {
  const write = (orderId: string, message = TEXT) => ask('send-customer-message', { orderId, message, language: 'de' })
  it('says that the buyer waits for an answer, and where to answer; a question that came in between stops it', async () => {
    await on()
    const one = await chat()
    const asked = await write(one.order.id)
    expect(asked.preview).toMatchObject({ openChat: { chatId: one.chatId }, warnings: [expect.stringContaining(`answer-buyer (chatId ${one.chatId}`)] })
    expect(JSON.stringify(asked.preview)).not.toContain('geheim')
    const quiet = await inside(() => newOrder())
    const plain = await write(quiet.id)
    expect(plain.preview).toMatchObject({ openChat: null, orderStatus: 'PROCESSING' })
    expect(plain.preview.warnings).toBeUndefined()
    await writes(quiet)
    expect(await windowCloses(plain.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('openChat') })
    expect(calls()).toBe(0)
  })
  it('🔴 the leak check, and the same words once a day', async () => {
    await on()
    const [a, b] = await inside(async () => [await newOrder(), await newOrder()])
    expect((await write(a.id, `Hallo, Ihre Bestellung ${b.channelOrderId} ist da.`)).error).toContain('not an order of this buyer')
    const first = await write(a.id), twin = await write(a.id)
    expect(await windowCloses(first.approvalId)).toMatchObject({ ok: true })
    expect(await windowCloses(twin.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('These words went to this buyer already') })
    expect(wire.old).toHaveLength(1)
  })
  it('🔴 the order moved since the ask: nothing goes, at the last check of the approval and at the run itself', async () => {
    await on()
    const [a, b] = await inside(async () => [await newOrder(), await newOrder()])
    const first = await write(a.id), second = await write(b.id)
    await inside(() => db().order.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { status: 'SHIPPED' } }))
    expect(await windowCloses(first.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('orderStatus') })
    const { raw } = await executeTool(principal() as never, 'send-customer-message', { orderId: b.id, message: TEXT, language: 'de' }, { approvedPreview: second.preview, approvalId: second.approvalId, via: 'claude' })
    expect(raw).toMatchObject({ ok: false, error: expect.stringContaining('since you approved it (orderStatus)') })
    expect(calls()).toBe(0)
  })
  it('a closed order may still be written to, with a clear warning; a request of before this release runs as it was asked', async () => {
    await on()
    const [closed, old] = await inside(async () => [await newOrder({ status: 'CANCELLED', cancelledAt: new Date() }), await newOrder()])
    const asked = await write(closed.id, 'Guten Tag, die Bestellung ist storniert und Ihr Geld ist auf dem Weg.')
    expect(asked.preview).toMatchObject({ orderStatus: 'CANCELLED', warnings: ['Look first: this order is cancelled. Write only about that (“your money is on its way”): nothing else happens with it any more.'] })
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: true })
    const before = await write(old.id)
    const { orderStatus: _status, openChat: _open, ...preview } = (await approval(before.approvalId)).preview
    await inside(() => db().agentApproval.update({ where: { id: before.approvalId }, data: { preview } }))
    expect(await windowCloses(before.approvalId)).toMatchObject({ ok: true })
    expect(wire.old).toHaveLength(2)
  })
  it('🔴 needs the right to write to buyers, as the page does, and the right to orders as before', async () => {
    await on()
    const order = await inside(() => newOrder())
    for (const right of [FEATURES.messagesSend, FEATURES.ordersEdit]) {
      const less = new Set([...can].filter((one) => one !== right))
      expect((await ask('send-customer-message', { orderId: order.id, message: TEXT, language: 'de' }, { rights: less })).error, right).toContain(right)
    }
    // Of the built-in roles nobody loses it: who may change orders may write to buyers.
    for (const role of Object.values(SYSTEM_ROLES)) if (role.permissions.includes(FEATURES.ordersEdit)) expect(role.permissions, role.key).toContain(FEATURES.messagesSend)
  })
  it('🔴 the words of a mail service never carry the address of the buyer into a record, also not after “not sure”', async () => {
    await on('EMAIL')
    for (const noAnswer of [false, true]) {
      const order = await shopOrder({ marketplace: 'DE', shippingAddress: { country_code: 'DE' } })
      wire.mailAnswer = { ok: false, provider: 'resend', error: `Mailbox ${order.customerEmail} does not exist`, ...(noAnswer ? { noAnswer: true } : {}) }
      const asked = await write(order.id)
      const ran = await windowCloses(asked.approvalId)
      expect(JSON.stringify(ran)).not.toContain('@example.test')
      const kept = await inside(async () => ({
        approval: await db().agentApproval.findUnique({ where: { id: asked.approvalId } }), audit: await db().agentControlAudit.findMany({ where: { toValue: { path: ['approvalId'], equals: asked.approvalId } } }),
        changes: await db().agentChange.findMany({ where: { approvalId: asked.approvalId } }), status: await ask('approval-status', { approvalId: asked.approvalId }),
      }))
      expect(kept.approval.reason).toContain('Mailbox [e-mail] does not exist')
      expect(JSON.stringify(kept)).not.toContain(order.customerEmail)
      // Nor into the row of the chat; what stood there from before goes when the chat is cleaned.
      const [row] = await inside(() => db().buyerMessage.findMany({ where: { orderId: order.id } })) as Out[]
      expect(row.error).toBe('Mailbox [e-mail] does not exist')
      await inside(async () => { await db().buyerMessage.update({ where: { id: row.id }, data: { error: `Mailbox ${order.customerEmail} does not exist` } }); await purgeThread(row.threadId) })
      expect(JSON.stringify(await inside(() => db().buyerMessage.findUnique({ where: { id: row.id } })))).not.toContain(order.customerEmail)
      expect(JSON.stringify(await inside(() => db().messageSource.findMany({})))).not.toContain(order.customerEmail)
    }
  })
  it('🔴 approval-status cleans the reason of a request that failed before this release', async () => {
    const run = await inside(() => db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done', userId: person, via: 'claude' } })) as Out
    const old = await inside(() => db().agentApproval.create({ data: { agentRunId: run.id, toolName: 'send-customer-message', riskTier: 'high', args: { orderId: 'x' }, preview: {}, status: 'pending', reason: 'execution failed: Mailbox old.buyer@example.test does not exist', expiresAt: new Date(Date.now() + 3_600_000) } })) as Out
    const said = await ask('approval-status', { approvalId: old.id })
    expect(said.failed).toBe('Mailbox [e-mail] does not exist')
    expect(JSON.stringify(said)).not.toContain('old.buyer')
  })
})
