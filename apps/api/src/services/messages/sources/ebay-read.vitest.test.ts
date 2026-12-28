/**
 * Messages › eBay read, on real SQL (PGlite, production schema and policies, two businesses) against a made-up eBay that
 * answers in the shape of eBay's own contract. No network, no switch of this machine, invented names and numbers only.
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
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const hints = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: (event: Record<string, unknown>) => { hints.push(event) }, threadChanged: (threadId: string) => { hints.push({ type: 'message.thread.changed', threadId }) } }))
const logs = vi.hoisted(() => [] as unknown[])
vi.mock('../../../utils/logger.js', () => { const log = (...args: unknown[]) => { logs.push(args) }; return { logger: { info: log, warn: log, error: log, debug: log } } })

/** The made-up eBay: conversations by account; every call is kept. */
interface FakeMessage { messageId: string; messageBody: string; createdDate: string; senderUsername: string; recipientUsername: string; readStatus?: boolean; subject?: string; messageMedia?: object[] }
interface FakeConversation { conversationId: string; conversationType: string; conversationTitle?: string; referenceType?: string; referenceId?: string; messages: FakeMessage[] }
const ebay = vi.hoisted(() => ({ calls: [] as { connectionId: string; method: string; kind?: string; operation?: string; path: string; query: URLSearchParams }[], accounts: new Map<string, FakeConversation[]>(), answer: null as null | ((path: string) => Response | null), /** As live answers: the list names no newest message for these kinds. */ silent: [] as string[], /** The filter by time finds nothing. */ deafFilter: false }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { connectionId: string; url: string; method?: string; kind?: string; operation?: string }) => {
    const url = new URL(input.url)
    const path = url.pathname.replace('/commerce/message/v1', '')
    ebay.calls.push({ connectionId: input.connectionId, method: input.method ?? 'GET', kind: input.kind, operation: input.operation, path, query: url.searchParams })
    const special = ebay.answer?.(path)
    if (special) return special
    const mine = (ebay.accounts.get(input.connectionId) ?? []).filter((c) => c.conversationType === url.searchParams.get('conversation_type'))
    const page = <T,>(rows: T[]) => rows.slice(Number(url.searchParams.get('offset') ?? 0)).slice(0, Number(url.searchParams.get('limit') ?? 25))
    const newest = (c: FakeConversation) => [...c.messages].sort((a, b) => b.createdDate.localeCompare(a.createdDate))
    if (path === '/conversation') {
      const since = url.searchParams.get('start_time')
      if (since && url.searchParams.get('conversation_type') !== 'FROM_MEMBERS') return new Response('{}', { status: 400 })
      const rows = mine.filter((c) => !since || (!ebay.deafFilter && newest(c)[0].createdDate > since)).sort((a, b) => newest(b)[0].createdDate.localeCompare(newest(a)[0].createdDate))
      return Response.json({ total: rows.length, conversations: page(rows).map(({ messages, ...c }) => ({ ...c, createdDate: [...messages].sort((x, y) => x.createdDate.localeCompare(y.createdDate))[0].createdDate, ...(ebay.silent.includes(c.conversationType) ? {} : { latestMessage: newest(rows.find((r) => r.conversationId === c.conversationId)!)[0] }) })) })
    }
    const one = mine.find((c) => `/conversation/${c.conversationId}` === path)
    return one ? Response.json({ total: one.messages.length, conversationType: one.conversationType, messages: page(newest(one)) }) : new Response('{}', { status: 404 })
  }),
}))

import { runMessagesEbayRead } from '../../../jobs/messages-ebay-read.job.js'
import { GatewayRefusal } from '../../gateway/gateway.js'
import { ebayGatewayFetch } from '../../gateway/ebay.js'
import { threadDetail } from '../thread-read.js'
import { ensureThreadForOrder } from '../thread-store.js'
import { readEbayConversation, refreshEbayChatSoon, syncAllEbay } from './ebay-read.js'

const SECOND = 'test_messages_ebay_second'
const RIGHT = 'https://api.ebay.com/oauth/api_scope/commerce.message'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const MIN = 60_000
const start = Date.now()
const at = (minutesAgo: number) => new Date(start - minutesAgo * MINUTE).toISOString()
const MINUTE = MIN
let n = 0
const talk = (conversationId: string, lines: ['buyer' | 'us', number, string, Partial<FakeMessage>?][], more: Partial<FakeConversation> = {}, buyer = 'test_rider'): FakeConversation => ({
  conversationId, conversationType: 'FROM_MEMBERS', conversationTitle: 'About: Test jacket', ...more,
  messages: lines.map(([who, minutes, body, extra]) => ({ messageId: `m-${conversationId}-${++n}`, messageBody: body, createdDate: at(minutes), senderUsername: who === 'us' ? 'Test_Shop' : buyer, recipientUsername: who === 'us' ? buyer : 'test_shop', readStatus: false, ...extra })),
})
const chat = (conversationId: string, workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().buyerThread.findFirst({ where: { externalThreadId: conversationId }, include: { messages: { orderBy: [{ channelAt: 'asc' }], include: { files: true } } } }), workspaceId)
const reads = () => ebay.calls.filter((c) => c.path.startsWith('/conversation/')).length
const connection = (id: string, data: Record<string, unknown> = {}) => ({ id, channelType: 'EBAY', managedBy: 'oauth', isActive: true, authStatus: 'connected', grantedScopes: [RIGHT], ebaySignInName: 'test_shop', displayName: 'Main shop', externalAccountId: `user-${id}`, ...data })
const order = (channelOrderId: string, username: string, itemId: string) => db().order.create({ data: { channel: 'EBAY', marketplace: 'EBAY_DE', channelOrderId, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '99.00', customerName: username, customerEmail: `${username}@buyer.ebay.invalid`, shippingAddress: {}, ebayMetadata: { buyer: { username } }, items: { create: [{ sku: `SKU-${channelOrderId}`, quantity: 1, price: '99.00', ebayMetadata: { legacyItemId: itemId } }] } } as never })

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-messages-ebay' } })
  await inside(async () => { await db().channelConnection.create({ data: connection('ebay-main', { isPrimary: true }) as never }) })
}, 180_000)
beforeEach(async () => {
  ebay.calls.length = 0; ebay.accounts.clear(); ebay.answer = null; ebay.silent = []; ebay.deafFilter = false; hints.length = 0; logs.length = 0
  vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGES_READ', '1')
  await inside(async () => { await db().buyerThread.deleteMany(); await db().messageSource.deleteMany(); await db().order.deleteMany(); await db().channelConnection.deleteMany({ where: { id: { not: 'ebay-main' } } }) })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('the 5-minute read', () => {
  it('brings a talk in: buyer left, our own answers right, the order found, the clock running, only GET calls', async () => {
    const link = await inside(() => order('11-00001-00001', 'test_rider', '1100001'))
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 90, 'Hallo, passt die Größe?'], ['us', 80, 'Guten Tag, ja.'], ['buyer', 70, 'Danke. Und wann kommt das Paket?', { messageMedia: [{ mediaName: 'foto.png', mediaType: 'IMAGE', mediaUrl: 'https://i.example.test/foto.png' }, { mediaName: 'evil', mediaType: 'IMAGE', mediaUrl: 'http://10.0.0.1/x' }] }]], { referenceType: 'LISTING', referenceId: '1100001' })])
    expect(await inside(() => syncAllEbay())).toMatchObject({ accounts: 1, read: 1, chats: 1, messages: 3, failed: 0 })
    const row = await chat('c1')
    expect(row).toMatchObject({ channel: 'EBAY', kind: 'BUYER', state: 'TO_ANSWER', buyerName: 'test_rider', replyTo: 'test_rider', orderId: link.id, orderBasis: 'ONLY_ONE', topic: 'DELIVERY', language: 'de', clockKind: 'GOAL', externalListingId: '1100001', connectionId: 'ebay-main' })
    expect(row!.answerSince!.toISOString()).toBe(at(70))
    expect(row!.messages.map((m) => [m.direction, m.status, m.body])).toEqual([['IN', 'RECEIVED', 'Hallo, passt die Größe?'], ['OUT', 'SENT', 'Guten Tag, ja.'], ['IN', 'RECEIVED', 'Danke. Und wann kommt das Paket?']])
    // Only an https address of a file is kept.
    expect(row!.messages[2].files.map((f) => [f.name, f.mime, f.sourceRef])).toEqual([['foto.png', 'image/png', 'https://i.example.test/foto.png']])
    expect(ebay.calls.every((c) => c.method === 'GET' && c.kind === 'read' && c.operation!.startsWith('message.'))).toBe(true)
    const source = await inside(() => db().messageSource.findFirst())
    expect(source).toMatchObject({ kind: 'EBAY_API', connectionId: 'ebay-main', label: 'Main shop', lastReadError: null })
    expect(source!.lastInAt!.toISOString()).toBe(at(70))
    expect(source!.cursorAt).not.toBeNull()
  })

  it('asks for the last 30 days first, then from 10 minutes before the last good read', async () => {
    const first = new Date(start)
    await inside(() => syncAllEbay(first))
    await inside(() => syncAllEbay(new Date(start + 5 * MIN)))
    const since = ebay.calls.filter((c) => c.query.get('conversation_type') === 'FROM_MEMBERS' && c.query.has('start_time')).map((c) => c.query.get('start_time'))
    expect(since).toEqual([new Date(start - 30 * 24 * 60 * MIN - 10 * MIN).toISOString(), new Date(start - 10 * MIN).toISOString()])
  })

  it('the same read again writes nothing, reads no known talk again and gives the page no hint', async () => {
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 9, 'Ciao, è disponibile?']]), talk('c2', [['buyer', 9, 'Ciao'], ['us', 8, 'Buongiorno!']], {}, 'other_rider')])
    await inside(() => syncAllEbay())
    const before = [await chat('c1'), await chat('c2')]
    expect(before[1]).toMatchObject({ state: 'WAITING', unread: 0 })
    ebay.calls.length = 0; hints.length = 0
    expect(await inside(() => syncAllEbay())).toMatchObject({ chats: 0, messages: 0 })
    expect([reads(), hints]).toEqual([0, []])
    expect([await chat('c1'), await chat('c2')]).toEqual(before)
  })

  it('a question written just before the answer Nexus sent is not lost behind that answer', async () => {
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 60, 'Hallo, eine Frage.']])])
    await inside(() => syncAllEbay())
    const thread = (await chat('c1'))!
    // Nexus sent an answer (eBay gave its id at once); the buyer had written again a minute earlier.
    await inside(() => db().buyerMessage.create({ data: { threadId: thread.id, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: 'Gern!', status: 'SENT', via: 'page', externalMessageId: 'ours-1', sentAt: new Date(start - 2 * MIN), sendingAt: new Date(start - 2 * MIN) } as never }))
    ebay.accounts.get('ebay-main')![0].messages.push(
      { messageId: 'late-1', messageBody: 'Bitte an eine andere Adresse!', createdDate: at(3), senderUsername: 'test_rider', recipientUsername: 'test_shop' },
      { messageId: 'ours-1', messageBody: 'Gern!', createdDate: at(2), senderUsername: 'test_shop', recipientUsername: 'test_rider', readStatus: true })
    expect(await inside(() => syncAllEbay())).toMatchObject({ messages: 1 })
    expect((await chat('c1'))!.messages.map((m) => [m.externalMessageId, m.readByBuyerAt !== null])).toEqual([[expect.any(String), false], ['late-1', false], ['ours-1', true]])
  })

  it('settles an answer Nexus was not sure about, and never makes it two', async () => {
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 60, 'Avete la L?']])])
    await inside(() => syncAllEbay())
    const thread = (await chat('c1'))!
    await inside(() => db().buyerMessage.create({ data: { threadId: thread.id, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'it', body: 'Sì, la L  è disponibile.', status: 'UNKNOWN', via: 'page', sendingAt: new Date(start - 4 * MIN), errorCode: 'NO_ANSWER' } as never }))
    ebay.accounts.get('ebay-main')![0].messages.push({ messageId: 'ours-2', messageBody: 'Sì, la L è disponibile.', createdDate: at(4), senderUsername: 'test_shop', recipientUsername: 'test_rider' })
    await inside(() => syncAllEbay())
    const after = (await chat('c1'))!
    expect(after.messages.filter((m) => m.direction === 'OUT').map((m) => [m.status, m.externalMessageId, m.errorCode])).toEqual([['SENT', 'ours-2', null]])
    expect(after.hasFailed).toBe(false)
  })

  it('a talk we started: the buyer’s answer comes into the same chat, also with two orders of the same item', async () => {
    const [first] = await inside(async () => [await order('33-1', 'test_rider', '55'), await order('33-2', 'test_rider', '55')])
    const started = await inside(async () => {
      const id = (await ensureThreadForOrder(first.id))!
      await db().buyerMessage.create({ data: { threadId: id, orderId: first.id, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: 'Guten Tag, ist Größe L richtig?', status: 'SENT', via: 'page', externalMessageId: 'first-1', sentAt: new Date(start - 20 * MIN), sendingAt: new Date(start - 20 * MIN) } as never })
      await db().buyerThread.update({ where: { id }, data: { connectionId: 'ebay-main' } })
      return id
    })
    ebay.accounts.set('ebay-main', [talk('c-started', [['us', 20, 'Guten Tag, ist Größe L richtig?', { messageId: 'first-1' }], ['buyer', 3, 'Ja, danke!']], { referenceType: 'LISTING', referenceId: '55' })])
    await inside(() => syncAllEbay())
    const row = (await chat('c-started'))!
    expect([row.id, row.orderId, row.messages.length]).toEqual([started, first.id, 2])
    expect(await inside(() => db().buyerThread.count())).toBe(1)
  })

  it('two orders of one buyer and item: no order is guessed', async () => {
    await inside(async () => { await order('22-1', 'test_rider', '55'); await order('22-2', 'test_rider', '55') })
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 5, 'Spedite insieme?']], { referenceType: 'LISTING', referenceId: '55' })])
    await inside(() => syncAllEbay())
    const row = (await chat('c1'))!
    expect(row.orderId).toBeNull()
    expect((await inside(() => threadDetail(row.id, {} as never)) as { panel: { candidates: { number: string }[] } }).panel.candidates.map((c) => c.number).sort()).toEqual(['22-1', '22-2'])
  })

  it('eBay’s own notices stand under "Not from buyers", as plain text and without a clock', async () => {
    ebay.accounts.set('ebay-main', [
      { conversationId: 'n1', conversationType: 'FROM_EBAY', conversationTitle: 'Your invoice is ready', messages: [{ messageId: 'n1-1', messageBody: '<html><head><style>p{}</style></head><body><p>Your invoice &amp; fees</p><script>alert(1)</script><a href="https://evil.example.test">Open</a></body></html>', createdDate: at(30), senderUsername: 'eBay', recipientUsername: 'test_shop' }] },
      { conversationId: 'n-old', conversationType: 'FROM_EBAY', messages: [{ messageId: 'n-old-1', messageBody: 'Very old', createdDate: at(60 * 24 * 90), senderUsername: 'eBay', recipientUsername: 'test_shop' }] },
    ])
    await inside(() => syncAllEbay())
    const row = (await chat('n1'))!
    expect(row).toMatchObject({ kind: 'SYSTEM', state: 'DONE', answerBy: null, unread: 0 })
    expect(row.messages[0]).toMatchObject({ subject: 'Your invoice is ready', body: 'Your invoice & fees\n\nOpen' })
    expect(await chat('n-old')).toBeNull()
  })

  it('reads a long talk over all its pages, and a big first read goes on in the next run without starting over', async () => {
    const long = talk('long', Array.from({ length: 120 }, (_, i): ['buyer' | 'us', number, string] => [i % 2 ? 'us' : 'buyer', 500 - i, `Zeile ${i}`]))
    ebay.accounts.set('ebay-main', [long, ...Array.from({ length: 160 }, (_, i) => talk(`many-${i}`, [['buyer', 1000 + i, 'Hallo?'], ['us', 900 + i, 'Guten Tag!']], {}, `rider_${i}`))])
    expect(await inside(() => syncAllEbay())).toMatchObject({ more: 1, chats: 150 })
    expect((await inside(() => db().messageSource.findFirst()))!.cursorAt).toBeNull()
    expect((await chat('long'))!.messages).toHaveLength(120)
    expect(await inside(() => syncAllEbay())).toMatchObject({ read: 1, more: 0, chats: 11 })
    expect(await inside(() => db().buyerThread.count())).toBe(161)
  }, 120_000)
})

describe('as eBay really answers (live, 28 December 2026)', () => {
  const notice = (id: string, minutesAgo: number): FakeConversation => ({ conversationId: id, conversationType: 'FROM_EBAY', conversationTitle: `Notice ${id}`, messages: [{ messageId: `${id}-1`, messageBody: `Letter ${id}`, createdDate: at(minutesAgo), senderUsername: 'eBay', recipientUsername: 'test_shop' }] })
  const DAY = 24 * 60

  it('🔴 a list of notices without their newest message: old ones stay out, and no notice is read twice', async () => {
    ebay.silent = ['FROM_EBAY']
    ebay.accounts.set('ebay-main', [...Array.from({ length: 6 }, (_, i) => notice(`new-${i}`, 60 * (i + 1))), ...Array.from({ length: 190 }, (_, i) => notice(`old-${i}`, (40 + i) * DAY))])
    expect(await inside(() => syncAllEbay())).toMatchObject({ read: 1, more: 0, chats: 6, messages: 6, listed: { notices: 6 } })
    expect((await inside(() => db().messageSource.findFirst()))!.cursorAt).not.toBeNull()
    ebay.calls.length = 0
    expect(await inside(() => syncAllEbay())).toMatchObject({ read: 1, chats: 0, messages: 0 })
    expect(reads()).toBe(0)
    expect(await inside(() => db().buyerThread.count())).toBe(6)
  }, 60_000)

  it('🔴 the start of the read moves on, also when 150 notices came in before that repair', async () => {
    ebay.silent = ['FROM_EBAY']
    ebay.accounts.set('ebay-main', Array.from({ length: 160 }, (_, i) => notice(`many-notices-${i}`, 60 + i)))
    expect(await inside(() => syncAllEbay())).toMatchObject({ more: 1, chats: 150 })
    expect(await inside(() => syncAllEbay())).toMatchObject({ read: 1, more: 0, chats: 10, messages: 10 })
    expect((await inside(() => db().messageSource.findFirst()))!.cursorAt).not.toBeNull()
  }, 120_000)

  it('🔴 a buyer whom the filter by time does not find is found by the newest conversations', async () => {
    ebay.deafFilter = true
    ebay.accounts.set('ebay-main', [talk('unseen', [['buyer', 30, 'Is it waterproof?']]), talk('long-ago', [['buyer', 200 * DAY, 'Old question']], {}, 'other_rider')])
    expect(await inside(() => syncAllEbay())).toMatchObject({ read: 1, chats: 1, messages: 1, listed: { people: 0, newest: 1 } })
    expect(await chat('unseen')).toMatchObject({ kind: 'BUYER', state: 'TO_ANSWER' })
    expect(await chat('long-ago')).toBeNull()
    ebay.accounts.get('ebay-main')![0].messages.push({ messageId: 'unseen-2', messageBody: 'Hello?', createdDate: at(1), senderUsername: 'test_rider', recipientUsername: 'test_shop' })
    expect(await inside(() => syncAllEbay())).toMatchObject({ chats: 1, messages: 1 })
  })

  it('buyers without a newest message in the list: what the filter names is read, and nothing again and again', async () => {
    ebay.silent = ['FROM_MEMBERS']
    ebay.accounts.set('ebay-main', [talk('quiet', [['buyer', 300 * DAY, 'First'], ['buyer', 20, 'Second']], { unreadCount: 1 } as never)])
    expect(await inside(() => syncAllEbay())).toMatchObject({ chats: 1, messages: 2 })
    // 20 minutes ago lies before the start of the next read; the unread mark alone reads nothing again.
    ebay.calls.length = 0
    expect(await inside(() => syncAllEbay())).toMatchObject({ chats: 0, messages: 0 })
    expect(reads()).toBe(0)
    ebay.accounts.get('ebay-main')![0].messages.push({ messageId: 'quiet-3', messageBody: 'Third', createdDate: at(1), senderUsername: 'test_rider', recipientUsername: 'test_shop' })
    expect(await inside(() => syncAllEbay())).toMatchObject({ chats: 1, messages: 1 })
  })
})

describe('when something is wrong', () => {
  it('without the message right, or signed out: no call at all, and the run is no fault', async () => {
    await inside(async () => {
      await db().channelConnection.update({ where: { id: 'ebay-main' }, data: { grantedScopes: [] } })
      await db().channelConnection.create({ data: connection('ebay-out', { authStatus: 'needs_reauth', displayName: 'Outlet' }) as never })
    })
    expect(await inside(() => syncAllEbay())).toMatchObject({ accounts: 2, connectAgain: 2, failed: 0 })
    expect(ebay.calls).toEqual([])
    await inside(() => db().channelConnection.update({ where: { id: 'ebay-main' }, data: { grantedScopes: [RIGHT] } }))
  })

  it('one talk that cannot be read does not stop the others; the start of the read stays, and the next run gets it', async () => {
    ebay.accounts.set('ebay-main', [talk('bad', [['buyer', 5, 'GEHEIM-1 Hallo']]), talk('good', [['buyer', 4, 'Hallo']], {}, 'other_rider')])
    ebay.answer = (path) => (path === '/conversation/bad' ? new Response('GEHEIM-2', { status: 500 }) : null)
    expect(await inside(() => syncAllEbay())).toMatchObject({ failed: 1, messages: 1 })
    expect(await chat('good')).not.toBeNull()
    expect(await inside(() => db().messageSource.findFirst())).toMatchObject({ cursorAt: null, lastReadAt: null, lastReadError: 'eBay had a fault.' })
    expect(JSON.stringify(logs)).not.toMatch(/GEHEIM|test_rider/)
    ebay.answer = null
    await inside(() => syncAllEbay())
    expect(await chat('bad')).not.toBeNull()
    expect(await inside(() => db().messageSource.findFirst())).toMatchObject({ lastReadError: null, cursorAt: expect.any(Date) })
  })

  it('a renamed eBay account never turns our own answers into words of a buyer', async () => {
    ebay.accounts.set('ebay-main', [talk('c1', [['us', 5, 'Guten Tag'], ['buyer', 4, 'Hallo']])])
    ebay.accounts.get('ebay-main')![0].messages.forEach((m) => { if (m.senderUsername === 'Test_Shop') m.senderUsername = 'new_name'; else m.recipientUsername = 'new_name' })
    expect(await inside(() => syncAllEbay())).toMatchObject({ failed: 1 })
    expect(await chat('c1')).toBeNull()
    expect((await inside(() => db().messageSource.findFirst()))!.lastReadError).toContain('another name')
  })

  it('eBay asks to wait: no fault is written, the account goes on in the next run', async () => {
    vi.mocked(ebayGatewayFetch).mockRejectedValueOnce(new GatewayRefusal('held', 'RATE_LIMITED_LOCAL', 'wait', 429, 30_000))
    expect(await inside(() => syncAllEbay())).toMatchObject({ failed: 1 })
    expect(await inside(() => db().messageSource.findFirst())).toMatchObject({ lastReadError: null, cursorAt: null })
  })

  it('switched off: the job and an opened chat call nothing', async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGES_READ', '')
    ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 5, 'Hallo']])])
    await inside(() => runMessagesEbayRead())
    refreshEbayChatSoon('any')
    expect(ebay.calls).toEqual([])
    expect((await inside(() => db().cronRun.findFirst({ where: { jobName: 'messages-ebay-read' }, orderBy: { startedAt: 'desc' } })))).toMatchObject({ status: 'SUCCESS', outputSummary: 'switched off: nothing was read' })
  })
})

it('an account a person switched off is not read', async () => {
  await inside(() => syncAllEbay())
  await inside(() => db().messageSource.updateMany({ data: { isOn: false } }))
  ebay.calls.length = 0
  expect(await inside(() => syncAllEbay())).toMatchObject({ off: 1 })
  expect(await inside(() => readEbayConversation('ebay-main', 'c1'))).toBe(false)
  expect(ebay.calls).toEqual([])
})

it('an opened chat is read again, once in 30 seconds', async () => {
  ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 5, 'Hallo']])])
  await inside(() => syncAllEbay())
  const id = (await chat('c1'))!.id
  ebay.accounts.get('ebay-main')![0].messages.push({ messageId: 'fresh', messageBody: 'Noch etwas!', createdDate: at(0), senderUsername: 'test_rider', recipientUsername: 'test_shop' })
  ebay.calls.length = 0
  await inside(async () => { refreshEbayChatSoon(id); refreshEbayChatSoon(id) })
  await vi.waitFor(async () => expect((await chat('c1'))!.messages).toHaveLength(2), { timeout: 5_000 })
  expect(reads()).toBe(1)
})

it('two businesses: each reads only its own accounts, and neither sees the other’s chats', async () => {
  await inside(async () => { await db().channelConnection.create({ data: connection('ebay-second', { ebaySignInName: 'second_shop' }) as never }) }, SECOND)
  ebay.accounts.set('ebay-main', [talk('c1', [['buyer', 5, 'Hallo']])])
  ebay.accounts.set('ebay-second', [{ ...talk('c2', [['buyer', 5, 'Ciao']]), messages: [{ messageId: 'second-1', messageBody: 'Ciao', createdDate: at(5), senderUsername: 'test_rider', recipientUsername: 'second_shop' }] }])
  await inside(() => syncAllEbay())
  await inside(() => syncAllEbay(), SECOND)
  expect([...new Set(ebay.calls.map((c) => c.connectionId))]).toEqual(['ebay-main', 'ebay-second'])
  expect([await chat('c1', SECOND), await chat('c2')]).toEqual([null, null])
  expect((await chat('c2', SECOND))!.messages).toHaveLength(1)
  await expect(inside(() => readEbayConversation('ebay-second', 'c2'))).rejects.toThrow('The eBay sign-in ended.')
})
