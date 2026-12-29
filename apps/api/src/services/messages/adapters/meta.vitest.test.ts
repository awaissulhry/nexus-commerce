/**
 * Messages › an answer into Instagram or Messenger, from the press to the chat, on real SQL against a made-up Meta (test-support/fake-meta.ts;
 * every change is judged by the gateway's own rules). What must hold: nothing leaves while the switch is off, after 24 hours only a person,
 * after 7 days nobody, one call only, and Meta's no in words a person can use. Invented names and numbers only.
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
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: true })),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
vi.mock('../../gateway/gateway.js', async (original) => ({ ...(await original<object>()), gatewayCall: (await import('../../../test-support/fake-meta.js')).fakeMetaCall }))

import { connectMeta, fakeMeta, metaAnswer, metaRefuses, type FakeMetaMessage } from '../../../test-support/fake-meta.js'
import { GatewayRefusal } from '../../gateway/gateway.js'
import { deliver, queueSend } from '../send.service.js'
import { forgetReadChats, syncAllMeta } from '../sources/meta-read.js'

const PAGE = '100000000000001', IG = '178410000000001', RIDER = '7001000000000001'
const HOUR = 3_600_000
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
let n = 0

/** A chat whose buyer wrote `hoursAgo`, as the read brings it in. */
async function chat(hoursAgo: number, platform: 'messenger' | 'instagram' = 'messenger'): Promise<{ id: string; seen: string }> {
  n++
  const us = platform === 'instagram' ? { id: IG, username: 'test_riders' } : { id: PAGE, name: 'Test Riders' }
  const buyer = platform === 'instagram' ? { id: RIDER, username: 'test.rider' } : { id: RIDER, name: 'Test Rider' }
  const id = platform === 'instagram' ? `aWdfAAAAAAAAAAAA${n}` : `t_${n}`
  const line: FakeMetaMessage = { id: `m_in${n}`, created_time: new Date(Date.now() - hoursAgo * HOUR).toISOString(), from: buyer, message: 'Is it waterproof?' }
  fakeMeta.chats = [{ id, platform, pageId: PAGE, people: [us, buyer], messages: [line] }]
  forgetReadChats()
  // Each chat of a test is a first read: its words are hours old, and a later read asks only for what is new.
  await inside(() => db().messageSource.updateMany({ data: { cursorAt: null } }))
  await inside(() => syncAllMeta())
  const row = await inside(() => db().buyerThread.findFirstOrThrow({ where: { externalThreadId: id }, include: { messages: true } }))
  fakeMeta.calls.length = 0
  return { id: row.id, seen: row.messages[0].id }
}
const press = (one: { id: string; seen: string }, over: { actor?: string | null; via?: 'app' | 'rule' } = {}) =>
  inside(() => queueSend(one.id, { text: 'Yes, it is waterproof.', language: 'en', seenMessageId: one.seen }, { actor: over.actor === undefined ? 'test-user' : over.actor, sendKey: `press-${++n}`, via: over.via ?? 'app' }))
async function leaves(messageId: string) {
  await inside(() => db().buyerMessage.update({ where: { id: messageId }, data: { sendAfter: new Date(Date.now() - 1000) } }))
  await inside(() => deliver(messageId))
  return inside(() => db().buyerMessage.findUniqueOrThrow({ where: { id: messageId }, include: { thread: { select: { state: true, hasFailed: true } } } }))
}
const answers = (on: boolean) => inside(() => db().messageSettings.updateMany({ data: { ways: { INSTAGRAM: { on, at: '2020-01-01T00:00:00.000Z', by: 'test-user' }, MESSENGER: { on, at: '2020-01-01T00:00:00.000Z', by: 'test-user' } } } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => { await connectMeta(db() as never, { id: 'meta-main', authStatus: 'connected', pageId: PAGE, instagramId: IG }); await db().messageSettings.create({ data: {} }) })
}, 180_000)
beforeEach(async () => {
  fakeMeta.reset()
  await answers(true)
  await inside(async () => { await db().buyerThread.deleteMany(); await db().messageSource.updateMany({ data: { cursorAt: null, lastFailureAt: null } }) })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('inside 24 hours', () => {
  it('goes once, as the chosen Page, as an ordinary answer; the next read makes it no second message', async () => {
    const one = await chat(2)
    const { messageId, status } = await press(one)
    expect(status).toBe('QUEUED')
    expect(fakeMeta.calls).toEqual([])
    const row = await leaves(messageId)
    expect(row).toMatchObject({ status: 'SENT', route: 'MESSENGER', providerRef: 'm_sent1', externalMessageId: null, thread: { state: 'WAITING' } })
    expect(fakeMeta.sent().map((call) => [call.path, call.connectionId, Object.fromEntries(call.body!)])).toEqual([[`${PAGE}/messages`, 'meta-main', { recipient: `{"id":"${RIDER}"}`, messaging_type: 'RESPONSE', message: '{"text":"Yes, it is waterproof."}' }]])
    await inside(() => deliver(messageId))
    expect(fakeMeta.sent()).toHaveLength(1)
    await inside(() => syncAllMeta())
    const all = await inside(() => db().buyerMessage.findMany({ where: { threadId: one.id, direction: 'OUT' } }))
    expect(all.map((m) => [m.id, m.externalMessageId])).toEqual([[messageId, 'm_sent1']])
  })

  it('Instagram goes through the Page of the account', async () => {
    const one = await chat(2, 'instagram')
    const row = await leaves((await press(one)).messageId)
    expect(row).toMatchObject({ status: 'SENT', route: 'INSTAGRAM' })
    expect(fakeMeta.sent()[0].path).toBe(`${PAGE}/messages`)
  })

  it('🔴 with the switch off nothing is asked of Meta, and the page says so', async () => {
    await answers(false)
    const one = await chat(2)
    const { messageId, status } = await press(one)
    expect(status).toBe('DRY_RUN')
    await leaves(messageId)
    expect(fakeMeta.calls).toEqual([])
  })
})

describe('after 24 hours', () => {
  it('a person’s own press goes with Meta’s tag for it', async () => {
    const one = await chat(30)
    const row = await leaves((await press(one)).messageId)
    expect(row.status).toBe('SENT')
    expect(Object.fromEntries(fakeMeta.sent()[0].body!)).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
  })

  it('🔴 an automatic message never goes, whatever way it came here', async () => {
    const one = await chat(30)
    const { metaAdapters } = await import('./meta.js')
    const base = { id: 'x', attempt: 1, body: 'Hello', subject: null, language: 'en', orderId: null, connectionId: 'meta-main', order: null, to: RIDER, externalThreadId: 't_1', externalListingId: null, sendingAddress: null, readingAddress: null, inReplyTo: null, files: [] }
    const at = (hours: number, byPerson: boolean) => inside(() => metaAdapters.MESSENGER!.send({ ...base, lastInAt: new Date(Date.now() - hours * HOUR), byPerson }))
    expect(await at(30, false)).toMatchObject({ outcome: 'FAILED', errorCode: 'WINDOW_OVER' })
    expect(await at(170, true)).toMatchObject({ outcome: 'FAILED', errorCode: 'WINDOW_OVER' })
    expect(await inside(() => metaAdapters.MESSENGER!.send({ ...base, lastInAt: null, byPerson: true }))).toMatchObject({ outcome: 'FAILED', errorCode: 'NO_ADDRESS' })
    expect(fakeMeta.calls).toEqual([])
    expect(one.id).toBeTruthy()
  })

  it('Meta has not checked the app for it: "Not sent" with the reason, and nothing else is tried in its place', async () => {
    const one = await chat(30)
    fakeMeta.answer = (call) => (call.method === 'POST' ? metaRefuses('10/2018278', 'forbidden', '(#10) This message is sent outside of allowed window.') : null)
    const row = await leaves((await press(one)).messageId)
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'HUMAN_AGENT', error: expect.stringContaining('App Review'), thread: { state: 'TO_ANSWER', hasFailed: true } })
    expect(row.error).toContain('outside of allowed window')
    expect(fakeMeta.sent()).toHaveLength(1)
  })

  it('after 7 days the press itself is refused', async () => {
    const one = await chat(170)
    await expect(press(one)).rejects.toMatchObject({ code: 'HELD', message: expect.stringContaining('more than 7 days old') })
  })
})

describe('when Meta does not take it', () => {
  const ends = async (answer: ReturnType<typeof metaRefuses> | Error) => {
    const one = await chat(2)
    fakeMeta.answer = (call) => (call.method === 'POST' ? answer : null)
    const { status, errorCode, error } = await leaves((await press(one)).messageId)
    return { status, errorCode, error, calls: fakeMeta.sent().length }
  }
  it('only testers get answers until Meta has checked the app', async () => {
    expect(await ends(metaRefuses('200', 'forbidden', '(#200) Cannot message users who are not admins, developers or testers of the app'))).toMatchObject({ status: 'FAILED', errorCode: 'APP_REVIEW', error: expect.stringContaining('people who have a role in the app'), calls: 1 })
  })
  it.each([
    ['a person who cannot be reached', () => metaRefuses('551', 'validation', "(#551) This person isn't available right now."), { status: 'FAILED', errorCode: 'REFUSED', error: expect.stringContaining('cannot be reached') }],
    ['Meta asks to wait', () => metaRefuses('613', 'rate_limited', 'Calls to this api have exceeded the rate limit.'), { status: 'FAILED', errorCode: 'WAIT' }],
    ['the server stopped Meta', () => new GatewayRefusal('gated', 'PUBLISH_GATED', 'off', 503), { status: 'FAILED', errorCode: 'SERVER_STOPS' }],
    // No clear answer: nobody knows, and it is never sent a second time by itself.
    ['a fault at Meta', () => metaAnswer(500, {}, { errorClass: 'transient', channelCode: null, channelMessage: null }), { status: 'UNKNOWN', calls: 1 }],
    ['no answer at all', () => metaAnswer(0, ''), { status: 'UNKNOWN', calls: 1 }],
  ])('%s', async (_name, answer, end) => { expect(await ends(answer())).toMatchObject(end) })
  it('the Page was changed in the meantime: nothing is asked of Meta', async () => {
    const one = await chat(2)
    const { messageId } = await press(one)
    await inside(() => db().metaAccountLink.updateMany({ where: { product: 'PAGE' }, data: { externalId: '100000000000009' } }))
    // The answer would leave from another Page: the gateway's own check stands behind this one.
    fakeMeta.answer = (call) => (call.method === 'POST' ? new GatewayRefusal('refused', 'META_WRITE_NOT_ALLOWED', 'Nothing was sent to Meta: the person has no conversation with the chosen Page.', 403) : null)
    const row = await leaves(messageId)
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'NOT_CALLED' })
    await inside(() => db().metaAccountLink.updateMany({ where: { product: 'PAGE' }, data: { externalId: PAGE } }))
  })
})
