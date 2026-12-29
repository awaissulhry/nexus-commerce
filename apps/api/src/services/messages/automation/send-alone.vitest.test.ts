/**
 * Automatic messages that go BY THEMSELVES — on real SQL (PGlite, production schema and policies) with the wire replaced by a spy: from an
 * owner's yes to the one call at the channel, and every way it is stopped. The heart of it: WHAT STOOD THERE BEFORE THE YES NEVER GOES, one order
 * gets one message, and "Pause all", Off and the channel's switch catch whatever has not left.
 * Two runners and two workers at the same moment need more than one connection: send-alone-postgres.vitest.test.ts. Invented data only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

/** Real SQL and several rounds in a test: a busy machine takes its time. */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const jobs = vi.hoisted(() => ({ added: [] as string[] }))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async (_queue: unknown, _name: string, data: { messageId: string }) => { jobs.added.push(data.messageId); return { enqueued: true } }),
}))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ calls: [] as string[], answer: null as null | (() => Response), during: null as null | (() => Promise<unknown>) }))
vi.mock('../../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.calls.push(JSON.parse(input.body).otherPartyUsername); return wire.answer ? wire.answer() : new Response(JSON.stringify({ messageId: `e-${wire.calls.length}` }), { status: 201 }) }),
}))

import { deliver, messagesTick, undoSend } from '../send.service.js'
import { switchWay } from '../way-switch.js'
import { ensureThreadForOrder, upsertIncoming } from '../thread-store.js'
import { planAutomatic } from './planner.js'
import { readAutomation } from './read.js'
import { runDue } from './runner.js'
import { stopOne } from './run-actions.js'
import { createRule, pauseAll, readRules, readState, resumeAll, saveRule, setMode } from './rule-store.js'
import { settleRuns } from './run-store.js'
import { pauseWhenRefused } from './send-alone.js'
import { letGo, readSendAsk } from './send-yes.js'
import { saveTexts } from './text-store.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const HOUR = 3_600_000
/** Fri 10 Apr 2026, 12:00 in Italy. */
const NOW = new Date('2026-04-10T10:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const OWNER = 'test-owner'
let n = 0
let connection = ''

async function order(over: Record<string, unknown> = {}) {
  const id = `a-${++n}`
  const { items, ...rest } = over
  await inside(() => db().order.create({ data: {
    id, channel: 'EBAY', channelOrderId: `TEST-${id}`, marketplace: 'EBAY_DE', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: `rider_${id}`, customerEmail: 'none', paidAt: new Date(), purchaseDate: new Date(), createdAt: new Date(), shipByDate: at(60),
    channelConnectionId: connection, ebayMetadata: { buyer: { username: `rider_${id}` } }, shippingAddress: { name: 'Ada Prova', addressLine1: 'Teststr. 1', city: 'Teststadt', postalCode: '10115', countryCode: 'DE', phone: '+490000000' },
    items: { create: (items as object[] | undefined) ?? [{ id: `${id}-0`, sku: 'T-JKT-M', productId: 'a-m', quantity: 1, price: '20.00', ebayMetadata: { legacyItemId: '110000000001' } }] }, ...rest,
  } as never }))
  return id
}
const tick = (now: Date) => inside(async () => { vi.setSystemTime(now); return { settled: await settleRuns(now), plan: await planAutomatic(now), run: await runDue(now) } })
const run = (orderId: string, kind = 'SIZE_CHECK') => inside(() => db().messageRuleRun.findFirst({ where: { orderId, kind }, include: { messages: true } }))
const message = async (orderId: string, kind = 'SIZE_CHECK') => (await run(orderId, kind))?.messages[0] ?? null
/** The 10 seconds are over, and the worker comes. */
async function carry(messageId: string) {
  await inside(() => db().buyerMessage.updateMany({ where: { id: messageId, status: 'QUEUED' }, data: { sendAfter: new Date(Date.now() - 1000) } }))
  return inside(() => deliver(messageId))
}
const rule = async (kind = 'SIZE_CHECK') => (await inside(() => readRules())).find((r) => r.kind === kind)!
const refused = async (work: Promise<unknown>) => work.then(() => 'went through', (e: { code?: string }) => e.code)
const openWay = (now = new Date()) => inside(async () => {
  await switchWay('EBAY', { on: true, readAt: now.toISOString() }, { actor: OWNER, isOwner: true }, now)
  // The switch counts from the clock of the database, which is not the made-up day of this test: here it was pressed that morning.
  await db().messageSettings.updateMany({ data: { ways: { EBAY: { on: true, at: at(-3).toISOString(), by: OWNER } } } })
})
/** What an owner does on the page: open the window, tick what can be ticked, say yes. */
async function sayYes(over: Record<string, unknown> = {}, isOwner = true) {
  const ask = await inside(() => readSendAsk())
  return inside(() => letGo({ yes: true, readAt: ask.readAt, most: 10, kinds: ask.kinds.filter((k) => !k.held).map(({ id, stamp }) => ({ id, stamp })), ...over }, { actor: OWNER, isOwner }))
}
/** Drafts first, one draft written (so there is one to read), the channel on, then the yes. Answers the order of that first draft. */
async function onByItself() {
  const first = await order()
  await tick(NOW); await tick(at(0.3))
  expect(await run(first)).toMatchObject({ state: 'DRAFT', messages: [{ status: 'DRAFT' }] })
  await openWay()
  await sayYes()
  return first
}

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  database = await formulaDatabase()
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } as never })).id
    const product = (id: string, over: Record<string, unknown>) => db().product.create({ data: { id, sku: id.toUpperCase(), name: 'Giacca Prova', basePrice: '20.00', ...over } as never })
    await product('a-line', { isParent: true, productType: 'OUTERWEAR' })
    for (const s of ['S', 'M', 'L']) await product(`a-${s.toLowerCase()}`, { parentId: 'a-line', productType: 'OUTERWEAR', variantAttributes: { Size: s, Color: 'Nero' } })
  })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); await database?.close() })
beforeEach(async () => {
  vi.setSystemTime(NOW)
  vi.unstubAllEnvs()
  // The server says nothing at all: no line is needed for any of this.
  for (const name of ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_MESSAGE_AUTOMATION', 'NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND', 'NEXUS_MESSAGES_SENDING']) vi.stubEnv(name, '')
  wire.calls.length = 0; wire.answer = null; jobs.added.length = 0
  await inside(async () => {
    await db().messageRuleRun.deleteMany({}); await db().buyerMessage.deleteMany({}); await db().buyerThread.deleteMany({}); await db().order.deleteMany({}); await db().messageRule.deleteMany({}); await db().messageSettings.deleteMany({}); await db().notification.deleteMany({})
    await setMode({ mode: 'DRAFT' }, OWNER)
    await createRule({ kind: 'SIZE_CHECK', isOn: true, scope: { types: ['OUTERWEAR'] } }, OWNER)
  })
})

describe('from an owner’s yes to the buyer', () => {
  it('🔴 an order that comes in after the yes: one message, 10 seconds later, one call, and it says so in the log', async () => {
    await onByItself()
    const id = await order()
    await tick(at(0.4))
    expect((await tick(at(0.8))).run).toMatchObject({ alone: 1, drafts: 0 })
    const sent = (await message(id))!
    expect(sent).toMatchObject({ status: 'QUEUED', via: 'rule', sentByUserId: null, sendKey: `alone:${id}`, route: 'EBAY' })
    expect(jobs.added).toEqual([sent.id])
    expect(wire.calls).toEqual([])
    await carry(sent.id)
    expect(wire.calls).toEqual([`rider_${id}`])
    // Again and again: nobody sends it twice.
    for (const h of [0.9, 1, 2]) { await tick(at(h)); await inside(() => messagesTick()); await inside(() => deliver(sent.id)) }
    expect(wire.calls).toHaveLength(1)
    expect(await run(id)).toMatchObject({ state: 'SENT', messages: [{ status: 'SENT', attempt: 1 }] })
    expect((await inside(() => readAutomation())).state).toMatchObject({ mode: 'SEND', today: { sent: 1, most: 10, refused: 0 }, shut: ['Amazon', 'Shopify'] })
  })

  it('🔴 what stood there before the yes never goes: a draft, a planned run, and an order nobody looked at yet', async () => {
    const draft = await order()
    await tick(NOW); await tick(at(0.3))
    const planned = await order()
    await tick(at(0.31))
    expect([(await run(draft))!.state, (await run(planned))!.state]).toEqual(['DRAFT', 'PLANNED'])
    const unseen = await order()
    await openWay()
    vi.setSystemTime(at(0.32))
    await sayYes()
    // Bought yesterday, read in by Nexus only now (a new account, a channel that was away): it is an old order.
    const late = await order({ purchaseDate: at(-20), paidAt: at(-20) })
    for (const h of [0.4, 0.7, 1, 3]) await tick(at(h))
    for (const id of [draft, planned, unseen, late]) expect(await message(id), id).toMatchObject({ status: 'DRAFT', sendAfter: null })
    expect((await run(planned))!.reasonWords).toBe('This order came in before the yes. You send this one.')
    expect(wire.calls).toEqual([])
  })

  it('the first yes needs an owner, a window that was read, and drafts of the message as it stands now', async () => {
    // Nothing to read yet.
    expect(await inside(() => readSendAsk())).toMatchObject({ held: expect.stringContaining('First read some drafts'), kinds: [{ held: expect.stringContaining('nothing to read yet') }] })
    const id = await order()
    await tick(NOW); await tick(at(0.3))
    const ask = await inside(() => readSendAsk())
    expect(ask).toMatchObject({ held: null, most: 10, waiting: 1, kinds: [{ held: null, yes: false, hours: expect.stringContaining('8:00 and 21:00'), channels: [{ name: 'Amazon', open: false }, { name: 'eBay', open: false }, { name: 'Shopify', open: false }], drafts: [{ text: expect.stringContaining('Größe M'), textEn: expect.stringContaining('size M'), language: 'German', end: 'Waits for a person' }] }] })
    expect(await refused(sayYes({}, false))).toBe('HELD')
    expect(await refused(sayYes({ yes: undefined }))).toBe('VERSION')
    expect(await refused(sayYes({ readAt: at(-3).toISOString() }))).toBe('VERSION')
    expect(await refused(sayYes({ kinds: [] }))).toBe('BAD_INPUT')
    expect(await refused(sayYes({ most: 0 }))).toBe('BAD_INPUT')
    // Somebody changed the words while the window stood open: what the owner read is not what would go.
    const r = await rule()
    await inside(() => saveTexts(r.id, { level: 'ALL', targetId: '', texts: { de: { text: 'Passt {size}?' } } }, 'somebody'))
    expect(await refused(inside(() => letGo({ yes: true, readAt: new Date().toISOString(), most: 5, kinds: ask.kinds.map(({ id: k, stamp }) => ({ id: k, stamp })) }, { actor: OWNER, isOwner: true })))).toMatch(/HELD|VERSION/)
    expect((await inside(() => readState())).automation).toBe('DRAFT')
    expect(await message(id)).toMatchObject({ status: 'DRAFT' })
  })

  it('🔴 a change of the message takes the yes away: drafts again, until an owner reads a new one', async () => {
    await onByItself()
    const r = await rule()
    expect(r.sendYesAt).not.toBeNull()
    await inside(() => saveTexts(r.id, { level: 'ALL', targetId: '', texts: { de: { text: 'Hallo {first name}, passt Größe {size}? Bitte bis {answer until}.' } } }, 'somebody'))
    expect((await rule()).sendYesAt).toBeNull()
    const id = await order()
    await tick(at(0.4)); await tick(at(0.8))
    expect(await message(id)).toMatchObject({ status: 'DRAFT' })
    expect((await inside(() => readAutomation())).rules[0].alone).toMatchObject({ yes: false, words: expect.stringContaining('no owner said yes') })
    // The new draft is there to read now: the yes can be given again.
    await sayYes()
    // Another setting does the same, the name alone does not.
    const now = await rule()
    await inside(() => saveRule(now.id, { version: now.version, name: 'Size question' }, 'somebody'))
    expect((await rule()).sendYesAt).not.toBeNull()
    await inside(async () => { const x = await rule(); await saveRule(x.id, { version: x.version, scope: { all: true } }, 'somebody') })
    expect((await rule()).sendYesAt).toBeNull()
  })
})

describe('🔴 one order, one message by itself', () => {
  it('a second kind for the same order is a draft; it says why', async () => {
    await inside(() => createRule({ kind: 'ORDER_RECEIVED', isOn: true, channels: ['EBAY'], delayMinutes: 15 }, OWNER))
    await onByItself()
    const id = await order()
    await tick(at(0.4)); await tick(at(0.8))
    const both = [await message(id), await message(id, 'ORDER_RECEIVED')]
    expect(both.map((m) => m!.status).sort()).toEqual(['DRAFT', 'QUEUED'])
    expect([(await run(id))!.reasonWords, (await run(id, 'ORDER_RECEIVED'))!.reasonWords].filter(Boolean)).toEqual(['This order got one message by itself already. You send this one.'])
    for (const m of both) await carry(m!.id)
    expect(wire.calls).toEqual([`rider_${id}`])
  })
  it('the sender dies between the call and the note: "not sure", and nobody sends it again by itself', async () => {
    await onByItself()
    const id = await order()
    await tick(at(0.4)); await tick(at(0.8))
    const m = (await message(id))!
    // The process is gone after the call: the row still says SENDING.
    await inside(() => db().buyerMessage.update({ where: { id: m.id }, data: { status: 'SENDING', attempt: 1, sendingAt: new Date(Date.now() - 6 * 60_000) } }))
    await inside(() => messagesTick(new Date()))
    for (const h of [0.9, 1.2, 5]) { await tick(at(h)); await inside(() => messagesTick()); await inside(() => deliver(m.id)) }
    expect(await run(id)).toMatchObject({ state: 'DRAFT', messages: [{ status: 'UNKNOWN', attempt: 1 }] })
    expect(await inside(() => db().buyerMessage.count({ where: { orderId: id } }))).toBe(1)
    expect(wire.calls).toEqual([])
  })
  it('Amazon ships it: no size question, never, not even a draft', async () => {
    await onByItself()
    await inside(() => db().messageSettings.updateMany({ data: { ways: { EBAY: { on: true, at: NOW.toISOString(), by: OWNER }, AMAZON: { on: true, at: NOW.toISOString(), by: OWNER } } } }))
    const amazon = { channel: 'AMAZON', marketplace: 'IT', ebayMetadata: null, channelConnectionId: null }
    const ids = [await order({ ...amazon, fulfillmentMethod: 'FBA' }), await order({ ...amazon, fulfillmentMethod: 'AFN' }), await order({ ...amazon, fulfillmentMethod: null })]
    await tick(at(0.4)); await tick(at(0.8))
    for (const id of ids) expect(await run(id)).toMatchObject({ state: 'SKIPPED', reason: 'AMAZON_SHIPS', messages: [] })
  })
  it('an order that Amazon took over while the message stood in the queue gets none', async () => {
    await onByItself()
    const id = await order()
    await tick(at(0.4)); await tick(at(0.8))
    await inside(() => db().order.update({ where: { id }, data: { fulfillmentMethod: 'AMAZON_MCF' } }))
    await carry((await message(id))!.id)
    expect([wire.calls, (await run(id))!.state]).toEqual([[], 'SKIPPED'])
  })
})

describe('🔴 stops what has not left yet', () => {
  /** An order whose message stands in its 10 seconds. */
  async function queued() { const id = await order(); await tick(at(0.4)); await tick(at(0.8)); expect(await message(id)).toMatchObject({ status: 'QUEUED' }); return { id, messageId: (await message(id))!.id } }
  it('"Pause all": the message is gone, the parcel ships as ordered, and after Resume Nexus writes drafts, not messages', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    await inside(() => pauseAll(OWNER))
    await carry(messageId)
    expect([wire.calls, (await run(id))!.state, (await inside(() => db().order.findUniqueOrThrow({ where: { id } }))).shipSnoozeRunId]).toEqual([[], 'SKIPPED', null])
    const during = await order()
    await inside(() => resumeAll(OWNER))
    expect(await inside(() => readState())).toMatchObject({ automation: 'DRAFT', sendYesAt: null, pausedAt: null })
    expect((await rule()).sendYesAt).toBeNull()
    await tick(at(1.1)); await tick(at(1.5))
    expect(await message(during)).toMatchObject({ status: 'DRAFT' })
  })
  it('"Pause all" while the worker holds the message, before its call: it stays here', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    // The word of the pause is written; the cleaning has not come to this message.
    await inside(() => db().messageSettings.updateMany({ data: { pausedAt: new Date(), pausedBy: OWNER } }))
    await carry(messageId)
    expect([wire.calls, (await run(id))!.state]).toEqual([[], 'SKIPPED'])
  })
  it('"Drafts first": it is a draft again, the parcel goes on waiting', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    await inside(() => setMode({ mode: 'DRAFT' }, OWNER))
    await carry(messageId)
    expect(wire.calls).toEqual([])
    expect(await run(id)).toMatchObject({ state: 'DRAFT', messages: [{ status: 'DRAFT', sendKey: null }] })
  })
  it('Off, the message’s own switch, the channel’s switch, Undo and Stop: none of them lets it go', async () => {
    const ways: [string, (q: { id: string; messageId: string }) => Promise<unknown>][] = [
      ['off', () => setMode({ mode: 'OFF' }, OWNER)], ['the rule off', async () => { const r = await rule(); await saveRule(r.id, { version: r.version, isOn: false }, OWNER) }],
      ['the channel off', () => switchWay('EBAY', { on: false }, { actor: OWNER, isOwner: false })], ['undo', (q) => undoSend(q.messageId)], ['stop', async (q) => stopOne((await run(q.id))!.id, OWNER)],
    ]
    for (const [name, stop] of ways) {
      vi.setSystemTime(NOW)
      await inside(async () => { await db().messageRuleRun.deleteMany({}); await db().buyerMessage.deleteMany({}); await db().order.deleteMany({}); await db().messageRule.deleteMany({}); await setMode({ mode: 'DRAFT' }, OWNER); await createRule({ kind: 'SIZE_CHECK', isOn: true, scope: { types: ['OUTERWEAR'] } }, OWNER) })
      await onByItself()
      const q = await queued()
      await inside(() => stop(q))
      await carry(q.messageId)
      for (const h of [1.1, 1.4]) { await tick(at(h)); await inside(() => messagesTick()) }
      expect(wire.calls, name).toEqual([])
    }
  })
  it('the buyer writes in the 10 seconds: the message stays here and the chat is on top', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    const threadKey = (await inside(() => db().buyerThread.findFirstOrThrow({ where: { orderId: id } }))).threadKey
    await inside(() => upsertIncoming({ channel: 'EBAY', threadKey, externalMessageId: `in-${id}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Bitte Größe L', at: new Date(), buyerName: `rider_${id}`, replyTo: `rider_${id}` }))
    await carry(messageId)
    expect(wire.calls).toEqual([])
    expect(await message(id)).toMatchObject({ status: 'DRAFT', errorCode: 'NEW_MESSAGE' })
    for (const h of [1.1, 1.4]) await tick(at(h))
    expect(wire.calls).toEqual([])
  })
  it('a buyer who wrote before, about anything: a person writes', async () => {
    await onByItself()
    const id = await order()
    await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: `ebay:${connection}:c-${id}`, externalThreadId: `c-${id}`, externalMessageId: `in-${id}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Hallo', at: new Date(), buyerName: `rider_${id}`, replyTo: `rider_${id}`, orderId: id } as never))
    await inside(() => db().buyerThread.updateMany({ where: { threadKey: `ebay:${connection}:c-${id}` }, data: { orderId: id } }))
    await tick(at(0.4)); await tick(at(0.8))
    expect(await run(id)).toMatchObject({ state: 'SKIPPED', reason: 'WROTE_ALREADY' })
  })
  it('🔴 a buyer who asked something BEFORE they bought: that chat names no order, and a person writes', async () => {
    await onByItself()
    await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: `ebay:${connection}:q-1`, externalThreadId: 'q-1', externalMessageId: 'q-1', connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Bitte in Schwarz', at: at(-20), buyerName: 'asks_first', replyTo: 'asks_first' }))
    const id = await order({ ebayMetadata: { buyer: { username: 'asks_first' } } })
    expect(await inside(() => db().buyerThread.count({ where: { orderId: id } }))).toBe(0)
    await tick(at(0.4)); await tick(at(0.8))
    expect([(await message(id))!.status, (await run(id))!.reasonWords, wire.calls]).toEqual(['DRAFT', 'This buyer wrote before. You send this one.', []])
  })
  it('🔴 a chat about an older order of the same buyer counts too', async () => {
    await onByItself()
    const old = await order({ ebayMetadata: { buyer: { username: 'comes_back' } }, status: 'DELIVERED', createdAt: at(-900), purchaseDate: at(-900), paidAt: at(-900), items: [{ id: 'old-0', sku: 'T-JKT-L', productId: 'a-l', quantity: 1, price: '20.00' }] })
    await inside(async () => { const threadId = (await ensureThreadForOrder(old))!; await db().buyerThread.update({ where: { id: threadId }, data: { lastInAt: at(-880) } }) })
    const id = await order({ ebayMetadata: { buyer: { username: 'comes_back' } } })
    await tick(at(0.4)); await tick(at(0.8))
    expect([(await message(id))!.status, (await run(id))!.reasonWords]).toEqual(['DRAFT', 'This buyer wrote before. You send this one.'])
  })
  it('🔴 the buyer writes about an older order in the 10 seconds: the message stays here', async () => {
    await onByItself()
    const old = await order({ ebayMetadata: { buyer: { username: 'two_orders' } }, status: 'DELIVERED', createdAt: at(-900), purchaseDate: at(-900), paidAt: at(-900), items: [{ id: 'old-1', sku: 'T-JKT-L', productId: 'a-l', quantity: 1, price: '20.00' }] })
    const threadId = (await inside(() => ensureThreadForOrder(old)))!
    const id = await order({ ebayMetadata: { buyer: { username: 'two_orders' } } })
    await tick(at(0.4)); await tick(at(0.8))
    const sent = (await message(id))!
    expect(sent.status).toBe('QUEUED')
    await inside(() => db().buyerThread.update({ where: { id: threadId }, data: { lastInAt: new Date() } }))
    await carry(sent.id)
    expect([wire.calls, await message(id)]).toMatchObject([[], { status: 'DRAFT', errorCode: 'WROTE_BEFORE', sendKey: null }])
  })
  it('🔴 the channel is shut at the last moment: a draft again, and the order is free for another message', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    await inside(() => db().messageSettings.updateMany({ data: { ways: { EBAY: { on: false, at: new Date().toISOString(), by: OWNER } } } }))
    await carry(messageId)
    expect([wire.calls, await message(id)]).toMatchObject([[], { status: 'DRAFT', errorCode: 'SENDING_OFF', sendKey: null }])
  })
  it('the order is cancelled in the 10 seconds', async () => {
    await onByItself()
    const { id, messageId } = await queued()
    await inside(() => db().order.update({ where: { id }, data: { status: 'CANCELLED' } }))
    await carry(messageId)
    expect([wire.calls, (await run(id))!.state]).toEqual([[], 'SKIPPED'])
  })
  it('the server was away: what is late, or would come at night, is a draft for a person', async () => {
    await onByItself()
    const { messageId } = await queued()
    await inside(() => db().buyerMessage.update({ where: { id: messageId }, data: { sendAfter: new Date(Date.now() - 20 * 60_000) } }))
    await inside(() => deliver(messageId))
    expect(await inside(() => db().buyerMessage.findUniqueOrThrow({ where: { id: messageId } }))).toMatchObject({ status: 'DRAFT', errorCode: 'LATE' })
    expect(wire.calls).toEqual([])
  })
  it('a line on the server that says 0 stops it, and nothing else is needed to start it', async () => {
    await onByItself()
    for (const name of ['NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND', 'NEXUS_MESSAGES_SENDING', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_MESSAGES']) {
      const id = await order()
      vi.stubEnv(name, '0')
      await tick(at(0.4)); await tick(at(0.8))
      expect((await message(id))!.status, name).toBe('DRAFT')
      vi.stubEnv(name, '')
      vi.setSystemTime(NOW)
    }
    vi.stubEnv('NEXUS_ENABLE_MESSAGE_AUTOMATION', '0')
    const id = await order()
    expect((await tick(at(0.4))).plan).toMatchObject({ on: false, looked: 0 })
    expect(await run(id)).toBeNull()
    expect(wire.calls).toEqual([])
  })
})

describe('never at night, not too many, and Nexus stops itself', () => {
  it('a message whose own hours say "day and night" waits for 7:00 of the buyer', async () => {
    await inside(async () => { const r = await rule(); await saveRule(r.id, { version: r.version, sendFrom: 0, sendTo: 24 }, OWNER) })
    await onByItself()
    const night = new Date('2026-04-11T01:00:00.000Z')
    vi.setSystemTime(night)
    const id = await order({ shipByDate: at(90) })
    await tick(night); await tick(new Date(night.getTime() + 0.4 * HOUR))
    expect(await run(id)).toMatchObject({ state: 'PLANNED', plannedFor: new Date('2026-04-11T05:00:00.000Z') })
    expect((await tick(new Date('2026-04-11T05:01:00.000Z'))).run).toMatchObject({ alone: 1 })
  })
  it('🔴 the hour at the buyer’s home counts, not the market they bought on; where it is not sure, a person sends', async () => {
    await onByItself()
    const home = (countryCode: string, postalCode: string) => order({ shippingAddress: { name: 'Ada Prova', addressLine1: 'Street 1', city: 'Town', postalCode, countryCode, phone: '+490000000' } })
    // 12:24 in Germany. It is 3:24 in Los Angeles, 19:24 in Tokyo and 11:24 on the Canary Islands.
    const ids = [await home('US', '90001'), await home('JP', '100-0001'), await home('ES', '35001'), await home('ES', '28001'), await home('GR', '10431')]
    await tick(at(0.4)); await tick(at(0.8))
    const rows = await Promise.all(ids.map((id) => run(id)))
    // In New York it is 6:48, too early for any message of this rule: a person gets the draft later.
    expect(rows.map((r) => r!.messages[0]?.status)).toEqual([undefined, 'DRAFT', 'DRAFT', 'QUEUED', 'QUEUED'])
    await tick(at(6))
    expect((await message(ids[0]))!.status).toBe('DRAFT')
    expect(rows[1]!.reasonWords).toBe('Nexus does not know what time it is at this buyer’s home. You send this one.')
    // Greece is one hour ahead: at 21:30 in Germany it is 22:30 there.
    const evening = new Date('2026-04-11T19:30:00.000Z')
    await inside(async () => { const r = await rule(); await db().messageRule.update({ where: { id: r.id }, data: { sendFrom: 0, sendTo: 24 } }) })
    await inside(() => db().buyerMessage.updateMany({ where: { status: 'QUEUED' }, data: { status: 'DRAFT', sendKey: null } }))
    vi.setSystemTime(evening)
    const late = await order({ shipByDate: new Date(evening.getTime() + 90 * HOUR), shippingAddress: { name: 'Ada Prova', addressLine1: 'Street 1', city: 'Town', postalCode: '10431', countryCode: 'GR', phone: '+300000000' } })
    await tick(evening); await tick(new Date(evening.getTime() + 0.4 * HOUR))
    expect(await run(late)).toMatchObject({ state: 'PLANNED', plannedFor: new Date('2026-04-12T04:00:00.000Z') })
  })
  it('hours that lie only in the night can get no yes: the message would never go, and never be a draft', async () => {
    await inside(async () => { const r = await rule(); await saveRule(r.id, { version: r.version, sendFrom: 22, sendTo: 24 }, OWNER) })
    expect((await inside(() => readSendAsk())).kinds[0].held).toBe('Its hours lie only in the night, and nothing goes by itself between 22:00 and 7:00. Change its hours first.')
  })
  it('the limit of the day counts all kinds; what is over it is a draft', async () => {
    const first = await order(); void first
    await tick(NOW); await tick(at(0.3)); await openWay(); await sayYes({ most: 2 })
    const ids = [await order(), await order(), await order()]
    await tick(at(0.4)); await tick(at(0.8))
    const states = await Promise.all(ids.map(async (id) => (await message(id))!.status))
    expect(states.sort()).toEqual(['DRAFT', 'QUEUED', 'QUEUED'])
    expect((await Promise.all(ids.map((id) => run(id)))).map((r) => r!.reasonWords).filter(Boolean)).toEqual(['2 messages went by themselves today: that is the limit. You send this one.'])
  })
  it('not all at once: the first five go, the next ones come two minutes later', async () => {
    await onByItself()
    await inside(() => db().messageSettings.updateMany({ data: { sendDailyMax: 50 } }))
    const ids = await Promise.all(Array.from({ length: 8 }, () => order()))
    await tick(at(0.4))
    expect((await tick(at(0.8))).run).toMatchObject({ alone: 5, later: 3 })
    for (const id of ids) { const m = await message(id); if (m) await carry(m.id) }
    expect((await tick(at(0.9))).run).toMatchObject({ alone: 3 })
  })
  it('🔴 the third refusal of a day: Nexus pauses itself once, rings the bell of who may manage messages, and nothing more goes', async () => {
    await inside(async () => {
      for (const [id, key, permissions] of [['p-owner', 'OWNER', []], ['p-manager', 'TESTS_MANAGE', ['messages.manage']], ['p-other', 'TESTS_NONE', ['messages.view']]] as const) {
        await db().userProfile.create({ data: { id, email: `${id}@example.test`, displayName: id, status: 'active' } as never })
        const role = await db().role.upsert({ where: { key }, update: {}, create: { key, name: key, permissions: [...permissions] } as never })
        const member = await db().workspaceMembership.create({ data: { userId: id, workspaceId: LEGACY_WORKSPACE_ID, status: 'active' } as never })
        await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } as never })
      }
    })
    await onByItself()
    const ids = [await order(), await order(), await order(), await order(), await order()]
    await tick(at(0.4)); await tick(at(0.8))
    wire.answer = () => new Response(JSON.stringify({ errors: [{ errorId: 1, message: 'You may not write to this buyer' }] }), { status: 403 })
    const five = await Promise.all(ids.map(async (id) => (await message(id))!.id))
    for (const id of five) await carry(id)
    expect(wire.calls).toHaveLength(3)
    const state = await inside(() => readState())
    expect(state).toMatchObject({ automation: 'SEND', pausedAt: expect.any(Date), pausedBy: null, pausedWhy: expect.stringMatching(/^3 messages did not go/) })
    const bells = await inside(() => db().notification.findMany({ where: { type: 'messages-paused-itself' } }))
    expect(bells.map((b) => b.userId).sort()).toEqual(['p-manager', 'p-owner'])
    expect(await inside(() => pauseWhenRefused())).toBe(true)
    expect(await inside(() => db().notification.count({ where: { type: 'messages-paused-itself' } }))).toBe(2)
    wire.answer = null
    const next = await order()
    await tick(at(1)); await tick(at(1.4))
    expect([wire.calls.length, await run(next)]).toEqual([3, null])
    // Going on is drafts first; a new yes starts a new count.
    await inside(() => resumeAll(OWNER))
    await tick(at(1.5)); await tick(at(1.9))
    expect(await message(next)).toMatchObject({ status: 'DRAFT' })
    await sayYes()
    const again = await order()
    await tick(at(2)); await tick(at(2.4))
    await carry((await message(again))!.id)
    expect(wire.calls).toHaveLength(4)
  })
})
