/**
 * Messages › the read of Instagram and Messenger, on real SQL (PGlite, production schema and policies, two businesses) against a made-up
 * Meta (test-support/fake-meta.ts). Every question is judged by the gateway's own rules. No network, invented names and numbers only.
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
vi.mock('../../gateway/gateway.js', async (original) => ({ ...(await original<object>()), gatewayCall: (await import('../../../test-support/fake-meta.js')).fakeMetaCall }))

import { runMessagesMetaRead } from '../../../jobs/messages-meta-read.job.js'
import { connectMeta, fakeMeta, metaRefuses, META_RIGHTS, type FakeMetaChat, type FakeMetaMessage } from '../../../test-support/fake-meta.js'
import { GatewayRefusal } from '../../gateway/gateway.js'
import { readSources } from '../source-read.js'
import { purgeDue } from '../thread-store.js'
import { forgetRefusedFields } from './meta-client.js'
import { openMetaFile } from './meta-file.js'
import { forgetReadChats, readMetaChat, refreshMetaChatSoon, syncAllMeta } from './meta-read.js'

const SECOND = 'test_messages_meta_second'
const PAGE = '100000000000001', IG = '178410000000001', PAGE_2 = '100000000000002'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const MIN = 60_000, HOUR = 60, DAY = 24 * HOUR
const start = Date.now()
const at = (minutesAgo: number) => new Date(start - minutesAgo * MIN).toISOString()

let n = 0
type Line = ['buyer' | 'us', number, string, Partial<FakeMetaMessage>?]
const RIDER = { id: '7001000000000001', name: 'Test Rider' }
function talk(id: string, lines: Line[], more: { platform?: 'messenger' | 'instagram'; buyer?: { id: string; name?: string; username?: string }; pageId?: string } = {}): FakeMetaChat {
  const platform = more.platform ?? 'messenger'
  const buyer = more.buyer ?? (platform === 'instagram' ? { id: '9001000000000001', username: 'test.rider' } : RIDER)
  const us = platform === 'instagram' ? { id: IG, username: 'test_riders' } : { id: more.pageId ?? PAGE, name: 'Test Riders' }
  return { id, platform, pageId: more.pageId ?? PAGE, people: [us, buyer], messages: lines.map(([who, minutes, message, extra]) => ({ id: `m_${id}_${++n}`, created_time: at(minutes), from: who === 'us' ? us : buyer, message, ...extra })) }
}
const chat = (externalThreadId: string, workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().buyerThread.findFirst({ where: { externalThreadId }, include: { messages: { orderBy: [{ channelAt: 'asc' }], include: { files: true } } } }), workspaceId)
const sources = (workspaceId = LEGACY_WORKSPACE_ID) => inside(() => db().messageSource.findMany({ orderBy: { kind: 'asc' } }), workspaceId)
const sync = (now?: Date) => inside(() => syncAllMeta(now))

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-messages-meta' } })
}, 180_000)
beforeEach(async () => {
  fakeMeta.reset(); hints.length = 0; logs.length = 0; forgetReadChats(); forgetRefusedFields()
  vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '')
  for (const workspace of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => { await db().buyerThread.deleteMany(); await db().messageSource.deleteMany(); await db().metaAccountLink.deleteMany(); await db().channelConnection.deleteMany(); await db().messageSettings.deleteMany() }, workspace)
  await inside(() => connectMeta(db() as never, { id: 'meta-main', authStatus: 'connected', pageId: PAGE }))
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('the 5-minute read', () => {
  it('brings a Messenger chat in: buyer left, our own answers right, the 24-hour window running, only GET calls', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 90, 'Hallo, passt die Größe?'], ['us', 80, 'Guten Tag, ja.'], ['buyer', 70, 'Danke. Und wann kommt das Paket?']])]
    expect(await sync()).toMatchObject({ accounts: 1, read: 1, chats: 1, messages: 3, failed: 0 })
    const row = await chat('t_1')
    expect(row).toMatchObject({ channel: 'MESSENGER', kind: 'BUYER', state: 'TO_ANSWER', buyerName: 'Test Rider', replyTo: RIDER.id, topic: 'DELIVERY', language: 'de', clockKind: 'WINDOW', connectionId: 'meta-main', orderId: null })
    expect(row!.answerBy!.toISOString()).toBe(at(70 - DAY))
    expect(row!.messages.map((m) => [m.direction, m.status, m.route, m.body])).toEqual([['IN', 'RECEIVED', 'MESSENGER', 'Hallo, passt die Größe?'], ['OUT', 'SENT', 'MESSENGER', 'Guten Tag, ja.'], ['IN', 'RECEIVED', 'MESSENGER', 'Danke. Und wann kommt das Paket?']])
    expect(fakeMeta.calls.every((call) => call.method === 'GET' && call.connectionId === 'meta-main')).toBe(true)
    const [source] = await sources()
    expect(source).toMatchObject({ kind: 'MESSENGER_API', connectionId: 'meta-main', label: 'Test Riders', lastReadError: null, sourceKey: `MESSENGER_API:meta-main:${PAGE}` })
    expect([source.lastInAt!.toISOString(), source.cursorAt]).toEqual([at(70), expect.any(Date)])
  })

  it('Instagram comes through the Page, under its own name; the two never mix', async () => {
    await inside(() => db().metaAccountLink.create({ data: { connectionId: 'meta-main', product: 'INSTAGRAM', externalId: IG, label: '@test_riders', metadata: { username: 'test_riders' }, selectedByUserId: 'test' } as never }))
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hello']]), talk('aWdfAAAAAAAAAAAA1', [['buyer', 4, 'Ciao, avete la L?'], ['us', 3, 'Sì!']], { platform: 'instagram' })]
    expect(await sync()).toMatchObject({ accounts: 2, read: 2, chats: 2 })
    expect(await chat('aWdfAAAAAAAAAAAA1')).toMatchObject({ channel: 'INSTAGRAM', buyerName: 'test.rider', state: 'WAITING', replyTo: '9001000000000001' })
    expect((await sources()).map((s) => [s.kind, s.label])).toEqual([['INSTAGRAM_API', '@test_riders'], ['MESSENGER_API', 'Test Riders']])
  })

  it('goes 30 days back first; what nobody can answer any more is no work, and comes back when the buyer writes', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hallo?']]), talk('t_2', [['buyer', 9 * DAY, 'Gibt es die in M?']], { buyer: { id: '7002', name: 'Old Rider' } }), talk('t_3', [['buyer', 40 * DAY, 'Very old']], { buyer: { id: '7003', name: 'Older Rider' } })]
    expect(await sync()).toMatchObject({ read: 1, chats: 2 })
    expect(await chat('t_1')).toMatchObject({ state: 'TO_ANSWER' })
    expect(await chat('t_2')).toMatchObject({ state: 'DONE', doneAs: 'NOTHING_TO_DO', unread: 0 })
    expect(await chat('t_3')).toBeNull()
    fakeMeta.chats[1].messages.push({ id: 'm_again', created_time: new Date(Date.now() + 1000).toISOString(), from: { id: '7002', name: 'Old Rider' }, message: 'Noch da?' })
    await sync(new Date(Date.now() + 5 * MIN))
    expect(await chat('t_2')).toMatchObject({ state: 'TO_ANSWER', unread: 1 })
  })

  it('the same read again writes nothing, reads no known chat again and gives the page no hint; also after a new start', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 9, 'Ciao, è disponibile?']]), talk('t_2', [['buyer', 9, 'Ciao'], ['us', 8, 'Buongiorno!']], { buyer: { id: '7002', name: 'Other Rider' } })]
    await sync()
    const before = [await chat('t_1'), await chat('t_2')]
    fakeMeta.calls.length = 0; hints.length = 0
    expect(await sync()).toMatchObject({ read: 1, chats: 0, messages: 0 })
    expect([fakeMeta.reads(), hints]).toEqual([0, []])
    forgetReadChats()
    expect(await sync()).toMatchObject({ messages: 0 })
    expect(hints).toEqual([])
    expect([await chat('t_1'), await chat('t_2')]).toEqual(before)
  })

  it('reads the list until it reaches older ones, and goes on in the next run after 40 chats', async () => {
    fakeMeta.chats = Array.from({ length: 95 }, (_, i) => talk(`t_${100 + i}`, [['buyer', 60 + i, 'Hallo?'], ['us', 30 + i, 'Guten Tag!']], { buyer: { id: `70${100 + i}`, name: `Rider ${i}` } }))
    expect(await sync()).toMatchObject({ more: 1, chats: 40 })
    expect((await sources())[0].cursorAt).toBeNull()
    expect(await sync()).toMatchObject({ more: 1, chats: 40 })
    expect(await sync()).toMatchObject({ read: 1, more: 0, chats: 15 })
    expect(await inside(() => db().buyerThread.count())).toBe(95)
    expect((await sources())[0].cursorAt).not.toBeNull()
    // Now one page is enough: everything on it is older than the last good read.
    fakeMeta.calls.length = 0
    await sync(new Date(start + 60 * MIN))
    expect(fakeMeta.calls).toHaveLength(1)
  }, 120_000)

  it('Meta gives only 20 messages: the chat says once that older ones are not here', async () => {
    fakeMeta.chats = [talk('t_1', Array.from({ length: 27 }, (_, i): Line => [i % 2 ? 'us' : 'buyer', 100 - i, `Zeile ${i}`]))]
    await sync()
    const words = (await chat('t_1'))!.messages.map((m) => [m.via, m.body])
    expect(words).toHaveLength(21)
    expect(words[0]).toEqual(['notice', 'Meta gives Nexus only the 20 newest messages of a chat. There are older ones: open Messenger to read them.'])
    expect(words[1][1]).toBe('Zeile 7')
    fakeMeta.chats[0].messages.push({ id: 'm_next', created_time: at(0), from: RIDER, message: 'Zeile 27' })
    await sync()
    expect((await chat('t_1'))!.messages.filter((m) => m.via === 'notice')).toHaveLength(1)
    expect((await chat('t_1'))!.lastWords).toBe('Zeile 27')
  })

  it('pictures, shared posts, stories and what Meta does not give: words in every case, files only from https', async () => {
    fakeMeta.chats = [talk('t_1', [
      ['buyer', 9, '', { attachments: { data: [{ id: '1', name: 'jacket.jpg', image_data: { url: 'https://scontent.xx.fbcdn.net/a.jpg' } }, { id: '2', name: 'evil', file_url: 'http://10.0.0.1/x' }] } }],
      ['buyer', 8, 'This one?', { shares: { data: [{ name: 'Test jacket', url: 'https://www.facebook.com/p/1' }] } }],
      ['buyer', 7, '', { story: { mention: { id: '5', link: 'https://x' } } }],
      ['buyer', 6, '', { is_unsupported: true }],
      ['buyer', 5, '', {}],
      ['buyer', 4, 'Who is this?', { from: null }],
    ])]
    await sync()
    const { messages } = (await chat('t_1'))!
    expect(messages.map((m) => m.body)).toEqual(['(Photo)', 'This one?\nTest jacket https://www.facebook.com/p/1', '(They named you in their story.)', '(Meta does not give this kind of message to Nexus. Open it in Messenger.)', '(A message without words. Open it in Messenger.)', 'Who is this?'])
    expect(messages[0].files.map((f) => [f.name, f.mime, f.origin])).toEqual([['jacket.jpg', 'image/jpeg', 'BUYER']])
    expect([messages[5].direction, messages[5].via]).toEqual(['IN', 'notice'])
  })

  it('a field that Meta refuses costs that field only, and is not asked for again', async () => {
    fakeMeta.refused = ['message_count', 'story']
    fakeMeta.chats = [talk('t_1', [['buyer', 9, 'Hallo', { attachments: { data: [{ id: '1', image_data: { url: 'https://scontent.xx.fbcdn.net/a.jpg' } }] } }]])]
    expect(await sync()).toMatchObject({ read: 1, messages: 1 })
    expect((await chat('t_1'))!.messages[0].files).toHaveLength(1)
    fakeMeta.chats[0].messages.push({ id: 'm_next', created_time: at(0), from: RIDER, message: 'Noch etwas' })
    fakeMeta.calls.length = 0
    await sync()
    expect(fakeMeta.calls).toHaveLength(2)
  })
})

describe('our own answers', () => {
  it('settles an answer Nexus was not sure about by its words, and never makes it two', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 60, 'Avete la L?']])]
    await sync()
    const thread = (await chat('t_1'))!
    await inside(() => db().buyerMessage.create({ data: { threadId: thread.id, direction: 'OUT', channel: 'MESSENGER', route: 'MESSENGER', language: 'it', body: 'Sì, la L  è disponibile.', status: 'UNKNOWN', via: 'app', sendingAt: new Date(start - 4 * MIN), errorCode: 'NO_ANSWER' } as never }))
    fakeMeta.chats[0].messages.push({ id: 'm_ours', created_time: at(4), from: { id: PAGE, name: 'Test Riders' }, message: 'Sì, la L è disponibile.' })
    await sync()
    const after = (await chat('t_1'))!
    expect(after.messages.filter((m) => m.direction === 'OUT').map((m) => [m.status, m.externalMessageId, m.errorCode])).toEqual([['SENT', 'm_ours', null]])
    expect(after).toMatchObject({ hasFailed: false, state: 'WAITING' })
  })

  it('an answer Nexus sent is found by Meta’s number of it, also when its words look different there', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 60, 'Is it warm?']])]
    await sync()
    const thread = (await chat('t_1'))!
    await inside(() => db().buyerMessage.create({ data: { threadId: thread.id, direction: 'OUT', channel: 'MESSENGER', route: 'MESSENGER', language: 'en', body: 'Yes :-)', status: 'SENT', via: 'app', providerRef: 'm_ours', sendingAt: new Date(start - 4 * MIN), sentAt: new Date(start - 4 * MIN) } as never }))
    fakeMeta.chats[0].messages.push({ id: 'm_ours', created_time: at(4), from: { id: PAGE, name: 'Test Riders' }, message: 'Yes 🙂' })
    await sync()
    expect((await chat('t_1'))!.messages.map((m) => [m.externalMessageId, m.body])).toEqual([[expect.any(String), 'Is it warm?'], ['m_ours', 'Yes :-)']])
  })
})

describe('when something is wrong', () => {
  it('without the right, signed out, or nothing chosen: Meta is not asked at all, and the run is no fault', async () => {
    const set = (data: object) => inside(() => db().channelConnection.update({ where: { id: 'meta-main' }, data: data as never }))
    await set({ grantedScopes: ['ads_read', 'pages_manage_metadata'] })
    expect(await sync()).toMatchObject({ accounts: 1, connectAgain: 1, failed: 0 })
    await set({ grantedScopes: META_RIGHTS, authStatus: 'needs_reauth' })
    expect(await sync()).toMatchObject({ accounts: 1, connectAgain: 1 })
    await set({ authStatus: 'connected', isActive: false })
    expect(await sync()).toMatchObject({ accounts: 0 })
    expect(fakeMeta.calls).toEqual([])
    // Meta never said which rights the key has: it is tried, and Meta's answer decides.
    await set({ isActive: true, grantedScopes: [] })
    expect(await sync()).toMatchObject({ read: 1 })
  })

  it('🔴 a sign-in that ends in the middle of a read: what came in stays, the start stays, and after the new sign-in nothing is missing', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Eins']]), talk('t_2', [['buyer', 6, 'Zwei']], { buyer: { id: '7002', name: 'Rider 2' } }), talk('t_3', [['buyer', 7, 'Drei']], { buyer: { id: '7003', name: 'Rider 3' } })]
    fakeMeta.answer = (call) => (call.path === 't_2/messages' ? metaRefuses('190', 'auth_revoked', 'Error validating access token') : null)
    expect(await sync()).toMatchObject({ failed: 1, chats: 2, messages: 1 })
    // The third chat is not asked for any more: every call would be refused.
    expect(fakeMeta.calls.some((call) => call.path === 't_3/messages')).toBe(false)
    expect((await sources())[0]).toMatchObject({ cursorAt: null, lastReadError: 'The sign-in at Meta ended. Put a new key in Channels › Meta.' })
    fakeMeta.answer = null
    expect(await sync()).toMatchObject({ read: 1, chats: 2, messages: 2 })
    expect((await sources())[0]).toMatchObject({ lastReadError: null, cursorAt: expect.any(Date) })
    expect(await inside(() => db().buyerThread.count())).toBe(3)
  })

  it('one chat that cannot be read does not stop the others; the start stays; no word of a buyer stands in a log', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'GEHEIM-1 Hallo']]), talk('t_2', [['buyer', 6, 'GEHEIM-2 Hallo']], { buyer: { id: '7002', name: 'Rider 2' } })]
    fakeMeta.answer = (call) => (call.path === 't_1/messages' ? metaRefuses('2', 'transient', 'An unexpected error', 500) : null)
    expect(await sync()).toMatchObject({ failed: 1, messages: 1 })
    expect(await chat('t_2')).not.toBeNull()
    expect((await sources())[0]).toMatchObject({ cursorAt: null, lastReadAt: null, lastReadError: 'Meta did not answer.' })
    expect(JSON.stringify(logs)).not.toMatch(/GEHEIM|Rider|7002/)
    fakeMeta.answer = null
    await sync()
    expect(await chat('t_1')).not.toBeNull()
  })

  it('Meta’s own words come out when it says no, and the pictures are asked for again once the right is there', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, '', { attachments: { data: [{ id: '1', image_data: { url: 'https://scontent.xx.fbcdn.net/a.jpg' } }] } }]])]
    fakeMeta.answer = () => metaRefuses('200', 'forbidden', '(#200) Requires pages_messaging permission')
    expect(await sync()).toMatchObject({ failed: 1 })
    expect((await sources())[0].lastReadError).toBe('Meta did not let Nexus read the Messenger chats: “(#200) Requires pages_messaging permission”')
    fakeMeta.answer = null
    await sync()
    expect((await chat('t_1'))!.messages[0].files).toHaveLength(1)
  })

  it('Meta asks to wait: no fault is written and the start stays; Meta switched off on the server says so', async () => {
    fakeMeta.answer = () => new GatewayRefusal('refused', 'RATE_LIMITED_LOCAL', 'wait', 429, 30_000)
    expect(await sync()).toMatchObject({ waits: 1, failed: 0 })
    expect((await sources())[0]).toMatchObject({ lastReadError: null, cursorAt: null })
    fakeMeta.answer = () => new GatewayRefusal('gated', 'PUBLISH_GATED', 'switched off', 503)
    expect(await sync()).toMatchObject({ failed: 1 })
    expect((await sources())[0].lastReadError).toContain('switched off on this server')
  })

  it('chats of another Instagram account than the chosen one are never taken in, and the account says what to do', async () => {
    await inside(async () => { await db().metaAccountLink.deleteMany(); await db().metaAccountLink.createMany({ data: [{ connectionId: 'meta-main', product: 'PAGE', externalId: PAGE, label: 'P', selectedByUserId: 't' }, { connectionId: 'meta-main', product: 'INSTAGRAM', externalId: '178410000000099', label: '@other', metadata: { username: 'other_shop' }, selectedByUserId: 't' }] as never }) })
    fakeMeta.chats = [talk('aWdfAAAAAAAAAAAA1', [['buyer', 4, 'Ciao']], { platform: 'instagram' })]
    expect(await sync()).toMatchObject({ accounts: 2, read: 1, failed: 1 })
    expect(await inside(() => db().buyerThread.count())).toBe(0)
    expect((await sources())[0].lastReadError).toContain('another Instagram account')
  })

  it('switched off with the line on the server: the job and an opened chat ask nothing; without a line it reads by itself', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hallo']])]
    vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '0')
    await inside(() => runMessagesMetaRead())
    refreshMetaChatSoon('any')
    expect(fakeMeta.calls).toEqual([])
    vi.stubEnv('NEXUS_ENABLE_META_MESSAGES_READ', '')
    await inside(() => runMessagesMetaRead())
    expect(await chat('t_1')).not.toBeNull()
    expect((await inside(() => db().cronRun.findMany({ where: { jobName: 'messages-meta-read' }, orderBy: { startedAt: 'asc' } }))).map((run) => [run.status, run.outputSummary]).slice(-2)).toEqual([['SUCCESS', 'switched off: nothing was read'], ['SUCCESS', expect.stringContaining('read=1')]])
  })

  it('an account a person switched off is not read, and another Page starts with a first read of its own', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hallo']]), talk('t_9', [['buyer', 20 * DAY, 'Alt'], ['us', 19 * DAY, 'Ja']], { pageId: PAGE_2 })]
    await sync()
    await inside(() => db().messageSource.updateMany({ data: { isOn: false } }))
    fakeMeta.calls.length = 0
    expect(await sync()).toMatchObject({ off: 1 })
    expect(fakeMeta.calls).toEqual([])
    await inside(() => db().metaAccountLink.updateMany({ where: { product: 'PAGE' }, data: { externalId: PAGE_2 } }))
    expect(await sync()).toMatchObject({ accounts: 1, read: 1, chats: 1 })
    expect(await chat('t_9')).not.toBeNull()
  })

  it('🔴 a row of a kind that this version does not know is no account: it is not shown, and the page is read all the same', async () => {
    // Test shops of before 29 December 2026 hold one ("META_API"); the page of Messages broke on it.
    await inside(() => db().messageSource.create({ data: { kind: 'META_API', sourceKey: 'META_API:old', label: 'Instagram' } }))
    const { sources: shown, band } = await inside(() => readSources())
    expect([shown.some((source) => (source.kind as string) === 'META_API'), shown.length > 0]).toEqual([false, true])
    expect(band.every((line) => !!line.name && !!line.words)).toBe(true)
  })
})

describe('an opened chat', () => {
  it('is read again, once in 30 seconds', async () => {
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hallo']])]
    await sync()
    const id = (await chat('t_1'))!.id
    fakeMeta.chats[0].messages.push({ id: 'm_fresh', created_time: at(0), from: RIDER, message: 'Noch etwas!' })
    fakeMeta.calls.length = 0
    await inside(async () => { refreshMetaChatSoon(id); refreshMetaChatSoon(id) })
    await vi.waitFor(async () => expect((await chat('t_1'))!.messages).toHaveLength(2), { timeout: 5_000 })
    expect(fakeMeta.reads()).toBe(1)
  })

  it('a picture: the address of the read first, a new one when it ended, and never another server than Meta’s', async () => {
    const PNG = Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1')
    const asked: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => { asked.push(String(url)); return String(url).includes('ended') ? new Response('gone', { status: 403 }) : new Response(PNG) }))
    const picture = (url: string) => ({ attachments: { data: [{ id: '1', name: 'jacket.png', image_data: { url } }] } })
    fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Look', picture('https://scontent.xx.fbcdn.net/ended.png')], ['buyer', 4, 'And', picture('https://evil.example.test/x.png')]])]
    await sync()
    const [first, second] = (await chat('t_1'))!.messages.map((m) => m.files[0].id)
    Object.assign(fakeMeta.chats[0].messages[0], picture('https://lookaside.fbsbx.com/fresh.png'))
    expect((await inside(() => openMetaFile(first)))!.headers).toMatchObject({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
    expect(asked).toEqual(['https://scontent.xx.fbcdn.net/ended.png', 'https://lookaside.fbsbx.com/fresh.png'])
    await expect(inside(() => openMetaFile(second))).rejects.toThrow('Meta does not give this file any more. Open the chat in Messenger.')
    expect(asked).toHaveLength(2)
    // The next time the new address is there at once.
    await inside(() => openMetaFile(first))
    expect(asked[2]).toBe('https://lookaside.fbsbx.com/fresh.png')
    vi.unstubAllGlobals()
  })
})

it('a chat that is too old is cleaned like every other one, and no later read brings the person back', async () => {
  fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Ich bin Test Rider, Tel. 333 1234567', { attachments: { data: [{ id: '1', image_data: { url: 'https://scontent.xx.fbcdn.net/a.jpg' } }] } }]])]
  await sync()
  const id = (await chat('t_1'))!.id
  expect((await chat('t_1'))!.purgeAt!.getTime()).toBeGreaterThan(start + 23 * 30 * DAY * MIN)
  await inside(() => purgeDue(new Date(start + 800 * DAY * MIN)))
  const clean = (await chat('t_1'))!
  expect(clean).toMatchObject({ buyerName: null, replyTo: null, purgedAt: expect.any(Date) })
  expect([clean.messages[0].body, clean.messages[0].authorName, clean.messages[0].files]).toEqual([expect.not.stringMatching(/Rider|1234567/), null, []])
  forgetReadChats()
  await sync()
  expect(await inside(() => readMetaChat(id))).toBe(false)
  expect(await chat('t_1')).toMatchObject({ buyerName: null, replyTo: null })
  expect((await chat('t_1'))!.messages).toHaveLength(1)
})

it('two businesses: each reads only its own Page, and neither sees the other’s chats', async () => {
  await inside(() => connectMeta(db() as never, { id: 'meta-second', authStatus: 'connected', pageId: PAGE_2 }), SECOND)
  fakeMeta.chats = [talk('t_1', [['buyer', 5, 'Hallo']]), talk('t_2', [['buyer', 5, 'Ciao']], { pageId: PAGE_2 })]
  await sync()
  await inside(() => syncAllMeta(), SECOND)
  expect([...new Set(fakeMeta.calls.map((call) => `${call.connectionId} ${call.path.split('/')[0]}`))]).toEqual([`meta-main ${PAGE}`, 'meta-main t_1', `meta-second ${PAGE_2}`, 'meta-second t_2'])
  expect([await chat('t_1', SECOND), await chat('t_2')]).toEqual([null, null])
  expect((await chat('t_2', SECOND))!.messages).toHaveLength(1)
})
