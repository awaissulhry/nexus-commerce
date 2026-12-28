/**
 * eBay NEW_MESSAGE: from the door to the chat, on real SQL (PGlite, production schema and policies). The signature check and
 * the read of the conversation are replaced; the shape of the notice is ASSUMED (no real one was seen yet), so the tests
 * prove what must hold for every shape: no word and no name is stored, nothing runs while a switch is off, the words of a
 * notice are never believed. Invented names and numbers only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('./ebay-signature.js', () => ({ verifyEbayNotification: vi.fn(async () => ({ ok: true, reason: 'ok', kid: 'key-1' })) }))
vi.mock('../../../lib/crypto.js', async (original) => ({ ...(await original<object>()), encryptCredentials: vi.fn(async () => ({ blob: 'sealed', keyId: 'test' })) }))
const reads = vi.hoisted(() => ({ conversation: vi.fn(), account: vi.fn() }))
vi.mock('../../messages/sources/ebay-read.js', () => ({ readEbayConversation: reads.conversation, readEbayAccountNow: reads.account }))

import { EbayMessageReadError } from '../connectors/ebay/message-client.js'
import { receiveEbayNotice } from './ebay-admission.js'
import { ebayMessageNoticeTarget, ebayMessageNoticeWithoutWords, LEFT_OUT } from './ebay-message-notice.js'
import { dueEbayInboundEvents, processEbayInbound } from './ebay-processing.js'
import { canReplayInbound } from './handlers.js'
import { replayInbound } from './ledger.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const SELLER = 'nY+sHZ2PrBmdj6wVnY+sEZ=='
let n = 0
const notice = (data: Record<string, unknown> = {}, seller: Record<string, unknown> = { user: { userId: SELLER, username: 'secret_shop' } }) => ({
  metadata: { topic: 'NEW_MESSAGE', schemaVersion: '1.0', deprecated: false },
  notification: { notificationId: `note-${++n}`, eventDate: '2026-12-24T06:00:00.000Z', publishDate: '2026-12-24T06:00:01.000Z', publishAttemptCount: 1, data: {
    ...seller, conversation: { conversationId: '700001', conversationType: 'FROM_MEMBERS' },
    message: { messageId: '800001', messageBody: 'My name is Secret Person, call 0151 23456789', subject: 'Secret subject', senderUserName: 'secret_buyer', readStatus: false, messageMedia: [{ mediaUrl: 'https://secret.example.test/a.jpg' }] }, ...data,
  } },
})
const arrive = (body: unknown) => receiveEbayNotice({ rawBody: Buffer.from(JSON.stringify(body)), header: 'x' })
async function stored(body: unknown): Promise<string> {
  const outcome = await arrive(body)
  if (outcome.kind !== 'accepted') throw new Error(`not accepted: ${JSON.stringify(outcome)}`)
  return outcome.receiptId
}
const receipt = (id: string) => inside(() => database.client.webhookEvent.findUniqueOrThrow({ where: { id } }))
const alerts = () => inside(() => database.client.connectionEvent.count({ where: { type: 'inbound_failed' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => { await database.client.channelConnection.create({ data: { id: 'ebay-main', channelType: 'EBAY', managedBy: 'oauth', isActive: true, authStatus: 'connected', externalAccountId: SELLER } as never }) })
}, 180_000)
beforeEach(() => {
  reads.conversation.mockReset().mockResolvedValue(true); reads.account.mockReset().mockResolvedValue(undefined)
  vi.stubEnv('NEXUS_ENABLE_EBAY_INBOUND_PROCESSING', '1'); vi.stubEnv('NEXUS_CX_TOKEN_SERVICE', '1')
  vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGE_NOTICES', '1'); vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGES_READ', '1')
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('what is kept of a notice', () => {
  it('ids, kinds and times stay; words, names, subjects and addresses do not', () => {
    const kept = ebayMessageNoticeWithoutWords(notice()) as { notification: { data: Record<string, Record<string, unknown>> } }
    expect(JSON.stringify(kept)).not.toMatch(/secret/i)
    expect(JSON.stringify(kept)).not.toContain('0151')
    expect(kept.notification.data).toMatchObject({ user: { userId: SELLER, username: LEFT_OUT }, conversation: { conversationId: '700001' }, message: { messageId: '800001', messageBody: LEFT_OUT, readStatus: false } })
  })
  it('an id field that holds words is not kept either', () => {
    expect(ebayMessageNoticeWithoutWords({ senderId: 'Secret Person', buyerId: 'a@b.example' })).toEqual({ senderId: LEFT_OUT, buyerId: LEFT_OUT })
  })
  it('finds the conversation wherever eBay put it, and says null when there is none', () => {
    expect(ebayMessageNoticeTarget(notice())).toEqual({ conversationId: '700001', type: 'FROM_MEMBERS' })
    expect(ebayMessageNoticeTarget({ notification: { data: { conversationId: '5', conversationType: 'FROM_EBAY' } } })).toEqual({ conversationId: '5', type: 'FROM_EBAY' })
    expect(ebayMessageNoticeTarget({ notification: { data: { messageBody: 'conversationId: 9' } } })).toBeNull()
  })
})

describe('a stored notice', () => {
  it('stands in the ledger without a word of the buyer, and starts one read of that conversation', async () => {
    const id = await stored(notice())
    const row = await receipt(id)
    expect(row).toMatchObject({ eventType: 'NEW_MESSAGE', connectionId: 'ebay-main', rawBody: null, status: 'pending' })
    expect(JSON.stringify(row)).not.toMatch(/secret|0151/i)
    expect((await inside(() => dueEbayInboundEvents())).map((r) => r.id)).toEqual([id])
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'done' })
    expect(reads.conversation.mock.calls).toEqual([['ebay-main', '700001', 'FROM_MEMBERS']])
    expect(await receipt(id)).toMatchObject({ status: 'done', isProcessed: true })
  })

  it('the same notice again is one receipt, and a flat seller id is found too', async () => {
    const body = notice({}, { userId: SELLER })
    const id = await stored(body)
    expect(await arrive(body)).toMatchObject({ kind: 'accepted', receiptId: id, duplicate: true })
    await inside(() => processEbayInbound(id))
  })

  it.each([['NEXUS_ENABLE_EBAY_MESSAGE_NOTICES'], ['NEXUS_ENABLE_EBAY_MESSAGES_READ']])('is held while %s is off: not claimed, no try spent, also not by hand', async (name) => {
    const id = await stored(notice())
    vi.stubEnv(name, '')
    expect(await inside(() => dueEbayInboundEvents())).toEqual([])
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'held', reason: 'message_notices_disabled' })
    expect(await inside(() => replayInbound({ id }))).toEqual({ ok: false, reason: 'processing_held' })
    expect(await receipt(id)).toMatchObject({ status: 'pending', attempts: 0 })
    expect(reads.conversation).not.toHaveBeenCalled()
    vi.stubEnv(name, '1')
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'done' })
  })

  it('names no conversation → the whole account is read once', async () => {
    const id = await stored(notice({ conversation: undefined }))
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'done' })
    expect(reads.account.mock.calls).toEqual([['ebay-main']])
  })

  it('eBay is down: tried again; after the last try it ends quietly, because the 5-minute read has the message', async () => {
    const before = await alerts()
    reads.conversation.mockRejectedValue(new EbayMessageReadError('remote_error'))
    const id = await stored(notice())
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'retry' })
    await inside(async () => { await database.client.webhookEvent.update({ where: { id }, data: { attempts: 4, nextAttemptAt: new Date(Date.now() - 1000) } }) })
    expect(await inside(() => processEbayInbound(id))).toEqual({ kind: 'done' })
    reads.conversation.mockRejectedValue(new EbayMessageReadError('auth_required'))
    expect(await inside(async () => processEbayInbound(await stored(notice())))).toEqual({ kind: 'done' })
    expect(await alerts()).toBe(before)
  })

  it('an unknown seller waits sealed; no business sees it and nothing is read', async () => {
    expect(await arrive(notice({}, { userId: 'somebody-else' }))).toMatchObject({ kind: 'quarantined', reason: 'owner_unknown' })
    expect(await arrive(notice({}, {}))).toMatchObject({ kind: 'quarantined', reason: 'subject_or_topic_unresolved' })
    expect(await inside(() => dueEbayInboundEvents())).toEqual([])
    expect(reads.conversation).not.toHaveBeenCalled()
  })
})

it('has a way to run again by hand', () => { expect(canReplayInbound('EBAY', 'NEW_MESSAGE')).toBe(true) })
