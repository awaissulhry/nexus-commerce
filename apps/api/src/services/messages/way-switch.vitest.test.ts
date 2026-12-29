/**
 * Messages › Settings, "Answers from Nexus go out" — the press, on real SQL (PGlite, production schema and policies) with the wire replaced by
 * spies. The heart of it: ROWS FROM BEFORE. A message that waited in the queue, an old draft, a message that said "sending is off", a note of a
 * return, a message of Claude that a person said yes to: not one of them reaches a buyer because a channel is switched on, or because a new
 * release starts. Two businesses: the switch of one opens nothing in the other. Invented data only.
 */
import { randomUUID } from 'node:crypto'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** Real SQL and several rounds in a test: a busy machine takes its time. */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const wire = vi.hoisted(() => ({ ebay: [] as string[], old: [] as string[], mails: [] as string[], leave: true }))
vi.mock('../gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebayGatewayFetch: vi.fn(async (input: { body: string }) => { wire.ebay.push(JSON.parse(input.body).messageText); return new Response(JSON.stringify({ messageId: `e-${wire.ebay.length}` }), { status: 201 }) }),
  ebayTradingSend: vi.fn(async (_id: string, _url: string, init: { body: string }) => { wire.old.push(init.body); return new Response('<Ack>Success</Ack>', { status: 200 }) }),
}))
vi.mock('../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'test-token' } }))
vi.mock('../email/transport.js', async (original) => ({
  ...(await original<object>()), mailsLeave: async () => wire.leave, mailsHeldWords: async () => (wire.leave ? null : 'No mail service.'),
  sendEmail: vi.fn(async (mail: { text: string }) => { wire.mails.push(mail.text); return { ok: true, provider: 'resend', dryRun: false, messageId: `mail-${wire.mails.length}` } }),
}))
vi.mock('../business-identity.service.js', async (original) => {
  const known = { ok: true, identity: { brandName: 'Test shop', emailFrom: 'Test shop <hello@example.test>', supportEmail: 'help@example.test' } }
  return { ...(await original<object>()), resolveBusinessIdentity: vi.fn(async () => known), resolveMarketplaceIdentity: vi.fn(async () => known) }
})

import { commitScheduledApproval, scheduleApproval } from '../agent-fleet/approval-inbox.service.js'
import { pauseAutoRuns, resumeAutoRuns, setClaudeRule, setNoApproval } from '../agents/claude-trust.service.js'
import { getTool } from '../agents/tool-registry.js'
import { staleRefusal } from '../agents/tools/stale-preview.js'
import { prepareBuyerMessage, publicPlan, sendBuyerMessage } from '../comms/buyer-message.service.js'
import { deskById } from '../returns/desk/facts.js'
import { sendNote } from '../returns/desk/note.js'
import type { McpPrincipal } from '../mcp/mcp-auth.js'
import { runToolForClaude } from '../mcp/mcp-tool-call.js'
import { readRouteState } from './message-ways.js'
import { deliver, messagesTick, queueSend, sendAgain } from './send.service.js'
import { threadKeys } from './thread-rules.js'
import { ensureThreadForOrder, upsertIncoming } from './thread-store.js'
import { aloneStamp, readWayAsk, readWays, switchWay } from './way-switch.js'

const OTHER = 'test_business_two'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const inside = <T>(work: () => Promise<T>) => as(LEGACY_WORKSPACE_ID, work)
const db = () => database.client
const USER = 'test-user'
const BOSS = { actor: USER, isOwner: true }
const calls = () => wire.ebay.length + wire.old.length + wire.mails.length
let n = 0
let connection = ''

async function chat() {
  const c = `c-${++n}`
  const { threadId, messageId } = await inside(() => upsertIncoming({ channel: 'EBAY', threadKey: threadKeys.ebay(connection, c), externalThreadId: c, externalMessageId: `m-${c}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: 'Hallo, passt die Größe?', at: new Date(), buyerName: 'test_rider', replyTo: 'test_rider' }))
  return { threadId, seen: messageId }
}
const press = async ({ threadId, seen }: { threadId: string; seen: string }, text = 'Hallo, ja, sie passt.') => inside(() => queueSend(threadId, { text, language: 'de', seenMessageId: seen }, { actor: USER, sendKey: `k-${++n}`, via: 'app' }))
const row = (id: string) => inside(() => db().buyerMessage.findUniqueOrThrow({ where: { id } }))
const late = (id: string, seconds = 60) => inside(() => db().$executeRawUnsafe(`UPDATE "BuyerMessage" SET "sendAfter" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '${seconds} seconds' WHERE id = '${id}' AND status = 'QUEUED'`))
const on = (way: 'EBAY' | 'EMAIL' | 'AMAZON' = 'EBAY') => inside(() => switchWay(way, { on: true, readAt: new Date().toISOString() }, BOSS))
const off = (way: 'EBAY' | 'EMAIL' = 'EBAY') => inside(() => switchWay(way, { on: false }, BOSS))
const refused = async (work: Promise<unknown>) => work.then(() => 'went through', (e: { code?: string }) => e.code)
const LINES = ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_AMAZON_MESSAGING', 'NEXUS_ENABLE_OUTBOUND_EMAILS', 'RESEND_API_KEY', 'NEXUS_MESSAGES_SENDING', 'NEXUS_ENABLE_EBAY_RETURN_ACTIONS']
const order = (over: Record<string, unknown> = {}) => inside(async () => (await db().order.create({ data: {
  channel: 'EBAY', channelOrderId: `T-${++n}`, marketplace: 'EBAY-GLOBAL', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'test_rider', customerEmail: 'none', shippingAddress: { countryCode: 'DE' }, channelConnectionId: connection,
  ebayMetadata: { buyer: { username: 'test_rider' } }, items: { create: [{ sku: 'T-1', quantity: 1, price: '20.00', ebayMetadata: { legacyItemId: '110000000001' } }] }, ...over,
} as never })).id)

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  // As live: with business profiles on.
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } as never })).id
    await db().channelConnection.create({ data: { channelType: 'SHOPIFY', isActive: true, authStatus: 'connected' } as never })
  })
}, 180_000)
afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  for (const name of LINES) vi.stubEnv(name, '')
  wire.ebay.length = 0; wire.old.length = 0; wire.mails.length = 0; wire.leave = true
  await inside(async () => { await db().buyerMessage.deleteMany({}); await db().buyerThread.deleteMany({}); await db().messageSettings.deleteMany({}) })
})

describe('🔴 after the release, with no press at all', () => {
  it('every kind of old row stays here: queued, draft, "sending is off", failed; on a server with today’s lines and on an empty one', async () => {
    for (const lines of [{}, { NEXUS_ENABLE_MESSAGES: '1', NEXUS_ENABLE_EBAY_MESSAGING: 'true', NEXUS_ENABLE_AMAZON_MESSAGING: 'true', NEXUS_ENABLE_OUTBOUND_EMAILS: 'true' }]) {
      await inside(() => db().buyerMessage.deleteMany({}))
      for (const [name, value] of Object.entries(lines)) vi.stubEnv(name, value)
      const old: string[] = []
      for (const status of ['QUEUED', 'DRAFT', 'DRY_RUN', 'FAILED']) {
        const c = await chat()
        old.push((await inside(() => db().buyerMessage.create({ data: { threadId: c.threadId, direction: 'OUT', channel: 'EBAY', route: 'EBAY', connectionId: connection, language: 'de', body: `alt ${status}`, status, via: 'app', sentByUserId: USER, seenMessageId: c.seen, sendAfter: status === 'QUEUED' ? new Date(Date.now() - 86_400_000) : null } }))).id)
      }
      await inside(() => messagesTick()); await inside(() => messagesTick())
      for (const id of old) await inside(() => deliver(id))
      expect((await Promise.all(old.map(row))).map((m) => m.status)).toEqual(['DRY_RUN', 'DRAFT', 'DRY_RUN', 'FAILED'])
      expect(calls()).toBe(0)
      // And a new press says so before anything is queued.
      expect(await press(await chat())).toMatchObject({ status: 'DRY_RUN', undoUntil: null })
    }
  })
  it('the page shows what this business has, all Off', async () => {
    const { ways } = await inside(readWays)
    expect(ways.map((w) => [w.way, w.isOn, w.by, w.held])).toEqual([['EBAY', false, null, null], ['EMAIL', false, null, null]])
    expect(ways[0].words).toBe('Nothing you write in a chat goes to the buyer.')
  })
})

describe('the press', () => {
  it('🔴 On: what waited from before is a draft again and says why; what is pressed after it goes out once', async () => {
    // How a queue can be full from before: the server's old lines were on, and the sender was away.
    for (const [name, value] of [['NEXUS_ENABLE_MESSAGES', '1'], ['NEXUS_ENABLE_EBAY_MESSAGING', 'true'], ['NEXUS_MESSAGES_LIVE_ROUTES', 'EBAY']]) vi.stubEnv(name, value)
    const waited = (await press(await chat())).messageId
    await late(waited)
    const hidden = (await press(await chat())).messageId
    await late(hidden)
    const draft = await inside(() => db().buyerMessage.create({ data: { threadId: null, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: 'Entwurf', status: 'DRAFT', via: 'app' } }))
    for (const name of LINES) vi.stubEnv(name, '')
    expect((await inside(() => readWayAsk('EBAY'))).stays.map((l) => l.words)).toEqual(['2 messages that waited to go become drafts again.', '1 draft stays a draft. You send each one, or you delete it.'])
    // One of the two is hidden from the cleaning, as a message a worker holds at that moment: the sender's own look catches it.
    await inside(() => db().buyerMessage.update({ where: { id: hidden }, data: { status: 'SENDING' } }))
    expect(await on()).toMatchObject({ back: 1, way: { isOn: true, by: 'PERSON' } })
    await inside(() => db().buyerMessage.update({ where: { id: hidden }, data: { status: 'QUEUED' } }))
    await inside(() => messagesTick())
    for (const id of [waited, hidden]) { await inside(() => deliver(id)); expect(await row(id), id).toMatchObject({ status: 'DRAFT', errorCode: 'BEFORE_SWITCH', error: 'It waited from before answers were switched on. Read it, then send it.' }) }
    expect(await row(draft.id)).toMatchObject({ status: 'DRAFT' })
    expect(calls()).toBe(0)

    const now = await press(await chat(), 'Neu nach dem Schalter.')
    expect(now.status).toBe('QUEUED')
    // The 10 seconds pass (the switch was pressed before them).
    await inside(() => db().messageSettings.updateMany({ data: { ways: { EBAY: { on: true, at: new Date(Date.now() - 60_000).toISOString(), by: USER } } } }))
    await late(now.messageId, 1)
    await inside(() => messagesTick()); await inside(() => deliver(now.messageId))
    expect(wire.ebay).toEqual(['Neu nach dem Schalter.'])
    expect(await row(now.messageId)).toMatchObject({ status: 'SENT' })
  })

  it('a message that said "sending is off" goes only when a person presses Send again', async () => {
    const c = await chat()
    const { messageId } = await press(c)
    await on()
    await inside(() => messagesTick()); await inside(() => deliver(messageId))
    expect([await row(messageId).then((m) => m.status), calls()]).toEqual(['DRY_RUN', 0])
    expect(await inside(() => sendAgain(messageId, { seenMessageId: c.seen }, { actor: USER, sendKey: `again-${++n}`, via: 'app' }))).toMatchObject({ status: 'QUEUED' })
  })

  it('🔴 Off: a message in its 10 seconds is a draft again, one the worker holds is not sent, and Off wins over the server’s old lines', async () => {
    for (const [name, value] of [['NEXUS_ENABLE_MESSAGES', '1'], ['NEXUS_ENABLE_EBAY_MESSAGING', 'true'], ['NEXUS_MESSAGES_LIVE_ROUTES', 'EBAY']]) vi.stubEnv(name, value)
    expect((await inside(readWays)).ways[0]).toMatchObject({ way: 'EBAY', isOn: true, by: 'SERVER' })
    const [a, b] = [(await press(await chat())).messageId, (await press(await chat())).messageId]
    await inside(() => db().buyerMessage.update({ where: { id: b }, data: { status: 'SENDING' } }))
    expect(await off()).toMatchObject({ back: 1, way: { isOn: false, by: 'PERSON' } })
    await inside(() => db().buyerMessage.update({ where: { id: b }, data: { status: 'QUEUED' } }))
    for (const id of [a, b]) { await late(id); await inside(() => deliver(id)) }
    expect([(await row(a)).status, (await row(b)).status, calls()]).toEqual(['DRAFT', 'DRY_RUN', 0])
    expect(await press(await chat())).toMatchObject({ status: 'DRY_RUN' })
  })

  it('On needs the window just read, an account that can send, and a server that does not stop it', async () => {
    expect(await refused(inside(() => switchWay('EBAY', { on: true }, BOSS)))).toBe('VERSION')
    expect(await refused(inside(() => switchWay('EBAY', { on: true, readAt: new Date(Date.now() - 3_600_000).toISOString() }, BOSS)))).toBe('VERSION')
    expect(await refused(on('AMAZON'))).toBe('HELD')
    wire.leave = false
    expect(await refused(on('EMAIL'))).toBe('HELD')
    expect((await inside(readWays)).ways[1]).toMatchObject({ way: 'EMAIL', isOn: false, held: expect.stringContaining('Set up the mail'), fix: { href: '/settings/mail' } })
    vi.stubEnv('NEXUS_MESSAGES_SENDING', '0')
    expect(await refused(on())).toBe('HELD')
    expect(await inside(() => db().messageSettings.count({ where: { ways: { not: { equals: null } as never } } }))).toBe(0)
  })

  it('🔴 only an owner lets words go to buyers; who manages messages may stop them', async () => {
    const helper = { actor: 'test-helper', isOwner: false }
    expect(await refused(inside(() => switchWay('EBAY', { on: true, readAt: new Date().toISOString() }, helper)))).toBe('HELD')
    expect((await inside(() => readRouteState('EBAY'))).open).toBe(false)
    await on()
    expect((await inside(() => switchWay('EBAY', { on: false }, helper))).way.isOn).toBe(false)
  })

  it('two channels keep their own word; the history says who and when', async () => {
    await on(); await on('EMAIL'); await off()
    const { ways } = await inside(readWays)
    expect(ways.map((w) => [w.way, w.isOn])).toEqual([['EBAY', false], ['EMAIL', true]])
    const log = await inside(() => db().auditLog.findMany({ where: { action: { startsWith: 'message-way.' } }, orderBy: { createdAt: 'desc' }, take: 3, select: { userId: true, action: true, after: true } }))
    expect(log.map((l) => [l.userId, l.action, (l.after as { channel: string }).channel]).sort()).toEqual([[USER, 'message-way.off', 'eBay'], [USER, 'message-way.on', 'eBay'], [USER, 'message-way.on', 'Your own shop, by e-mail']].sort())
    expect(log.map((l) => (l.after as { answersGoOut: boolean }).answersGoOut).sort()).toEqual([false, true, true])
  })

  it('🔴 two businesses: the switch of one opens nothing in the other, and neither sees the other’s word', async () => {
    await on()
    expect([(await inside(() => readRouteState('EBAY'))).open, (await as(OTHER, () => readRouteState('EBAY'))).open]).toEqual([true, false])
    // The other one presses Off: the first stays on.
    await as(OTHER, () => switchWay('EBAY', { on: false }, BOSS))
    expect([(await inside(() => readRouteState('EBAY'))).open, (await as(OTHER, () => readRouteState('EBAY'))).open]).toEqual([true, false])
    expect(await as(OTHER, () => db().auditLog.count({ where: { action: 'message-way.on' } }))).toBe(0)
  })
})

describe('what else starts with it', () => {
  it('🔴 Claude: a message a person said yes to while the channel was off is refused after the switch; a new yes sends it once', async () => {
    const orderId = await order()
    const ask = () => inside(() => prepareBuyerMessage({ orderId, message: 'Hallo, Ihre Größe ist da. Haben Sie noch Fragen?', language: 'de' }))
    const before = await ask()
    expect((before as { error?: string }).error).toBeUndefined()
    expect(before).toMatchObject({ ok: true, plan: { mode: expect.stringMatching(/^dry run: .*Messages › Settings/) } })
    // The yes from before: the tool compares the words the person saw with those of now (mutate.tools.ts, staleRefusal on `mode`).
    await on()
    const after = await ask()
    expect(after).toMatchObject({ ok: true, plan: { mode: expect.stringMatching(/^live/) } })
    if (before.ok && after.ok) expect(staleRefusal(publicPlan(before.plan), publicPlan(after.plan), ['to', 'route', 'mode', 'sendsAs', 'subject', 'body'], 'the message')).toBeTruthy()
    expect(calls()).toBe(0)
    if (after.ok) await inside(() => sendBuyerMessage(after.plan, { sentByUserId: USER, via: 'claude' }))
    expect(wire.old).toHaveLength(1)
    // The same words a second time are not sent again (comms/buyer-message.service.ts); other words, ready while it was on, stop at the switch.
    if (after.ok) expect(await inside(() => sendBuyerMessage(after.plan, { sentByUserId: USER, via: 'claude' }))).toMatchObject({ outcome: 'NOT_AGAIN' })
    const other = await inside(() => prepareBuyerMessage({ orderId, message: 'Hallo, passt es so für Sie?', language: 'de' }))
    expect(other).toMatchObject({ ok: true, plan: { mode: expect.stringMatching(/^live/) } })
    await off()
    if (other.ok) expect(await inside(() => sendBuyerMessage(other.plan, { sentByUserId: USER, via: 'claude' }))).toMatchObject({ outcome: 'DRY_RUN' })
    expect(wire.old).toHaveLength(1)
  })

  it('🔴 a note of a return that was written before the switch does not leave; a new one does', async () => {
    const orderId = await order()
    await inside(() => ensureThreadForOrder(orderId))
    const id = await inside(async () => (await db().return.create({ data: { orderId, channel: 'EBAY', rmaNumber: `R-${++n}`, status: 'REQUESTED' } as never })).id)
    const desk = async () => (await inside(() => deskById(id)))!.desk
    const written = new Date(Date.now() - 60_000)
    const send = async (key: string, at: Date | null) => { const d = await desk(); return inside(() => sendNote(d, 'Guten Tag, das geht in Ordnung.', 'de', key, USER, at)) }
    // Off: nothing is written at all.
    expect(await send('return-step:1', written)).toMatchObject({ ok: false, words: expect.stringContaining('off for this channel') })
    await inside(() => db().returnChannelStep.create({ data: { returnId: id, channel: 'EBAY', kind: 'YES', state: 'WAITS', payload: { note: { text: 'x', language: 'de' } } } }))
    const ask = await inside(() => readWayAsk('EBAY'))
    expect(ask.starts.map((l) => [l.id, l.tone])).toEqual([['answers', 'plain'], ['returns', 'plain'], ['claude', 'plain'], ['automatic', 'plain']])
    expect(ask.starts[1].words).toContain('1 return is open now')
    expect(ask.stays.map((l) => l.words)).toEqual(['1 note about a return was written before. It does not go.'])
    await on()
    expect(await send('return-step:1', written)).toMatchObject({ ok: false, words: expect.stringContaining('written before answers were switched on') })
    expect(await inside(() => db().buyerMessage.count({}))).toBe(0)
    expect(await send('return-step:2', new Date(Date.now() + 1000))).toMatchObject({ ok: true })
  })

  it('the window says it when Nexus may write without a press: "Say yes by itself", and messages by themselves', async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_RETURN_ACTIONS', 'true')
    await inside(async () => {
      await db().returnPolicy.create({ data: { channel: 'EBAY', autoYes: true, isActive: true } as never })
      const now = new Date(Date.now() - 1000)
      await db().messageSettings.create({ data: { automation: 'SEND', automationSetAt: now, sendYesAt: now, sendDailyMax: 7 } })
      await db().messageRule.create({ data: { kind: 'ORDER_RECEIVED', name: 'Order came in', isOn: true, channels: ['EBAY'], sendYesAt: now } })
    })
    const { starts } = await inside(() => readWayAsk('EBAY'))
    expect(starts.filter((l) => l.tone === 'warning').map((l) => l.words)).toEqual([expect.stringContaining('without a press'), 'Automatic: “Order came in” goes to buyers without a press, at most 7 a day in all.'])
    await inside(async () => { await db().returnPolicy.deleteMany({}); await db().messageRule.deleteMany({}) })
  })
})

/**
 * "Claude's changes need no approval" (Settings › AI › Claude): there a message of Claude runs without a person's yes, some seconds after it was asked
 * for. Through Claude's own door and the commit of the Approvals page, nothing of them replaced; only the wire is a spy.
 */
describe('🔴 where Claude’s changes need no approval', () => {
  const MODE = 'the facts moved'
  let person = ''
  let business = ''
  const can = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
  const actor = () => ({ userId: person, label: 'Test owner', canManage: true })
  const principal = () => ({ kind: 'user', userId: person, label: 'Test owner', permissions: { isOwner: false, permissions: can }, workspace: { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, business: { id: LEGACY_WORKSPACE_ID, name: business }, via: 'claude', oauthGrantId: 'grant-test', scopes: ['nexus.read', 'nexus.write', 'nexus.run'] }) as unknown as McpPrincipal
  const noApproval = (is: boolean) => inside(() => setNoApproval(actor(), { noApproval: is }))
  const ask = async (tool: string, args: Record<string, unknown>) => {
    const out = await runToolForClaude(principal(), getTool(tool)!, { ...args, business })
    return JSON.parse((out.content as { text: string }[]).map((block) => block.text).join('')) as { status: string; approvalId: string }
  }
  const write = async (text = 'Hallo, Ihre Größe ist da. Haben Sie noch Fragen?') => ask('send-customer-message', { orderId: await order(), message: text, language: 'de' })
  const approval = (id: string) => inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))
  /** The seconds in which a person can stop it are over: what the sweep then does. */
  const windowCloses = async (id: string) => {
    await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
    return inside(() => commitScheduledApproval(id))
  }
  const claudeLine = async (part: 'starts' | 'stays' = 'starts') => (await inside(() => readWayAsk('EBAY')))[part].find((l) => l.id === 'claude')

  beforeAll(async () => {
    vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
    const role = await db().role.create({ data: { key: `WAY_${randomUUID().slice(0, 8)}`, name: 'Tester', description: 'test', isSystem: false, permissions: [...can] } })
    person = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Test owner' } })).id
    await db().userRole.create({ data: { userId: person, roleId: role.id } })
    const membership = await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: person, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
    business = (await db().workspace.findUniqueOrThrow({ where: { id: LEGACY_WORKSPACE_ID } })).name
  })
  beforeEach(async () => {
    vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
    vi.stubEnv('NEXUS_AI_KILL_SWITCH', '')
    await inside(async () => { await db().agentAutonomy.deleteMany({}); await db().agentTool.deleteMany({}); await db().agentApproval.updateMany({ where: { status: { in: ['pending', 'scheduled'] } }, data: { status: 'rejected', decisionVia: null } }) })
  })

  it('asked for before the switch: it goes back to a person and never leaves, also after that person’s yes; asked for after it: once', async () => {
    await noApproval(true)
    const before = await write()
    expect(before.status).toBe('runs_by_rule')
    expect(await approval(before.approvalId)).toMatchObject({ status: 'scheduled', decisionVia: 'no-approval', preview: { mode: expect.stringMatching(/^dry run/) } })
    const plan = await ask('submit-change-plan', { title: 'Two answers', steps: [{ tool: 'send-customer-message', args: { orderId: await order(), message: 'Hallo, wir haben noch eine Frage.', language: 'de' } }] })
    expect(plan.status).toBe('runs_by_rule')
    // The window counts both, and says that they stay.
    expect((await claudeLine('stays'))?.words).toBe('2 messages of Claude were written before. They do not go, also not after a yes. Ask Claude again where you still want one.')
    await on()
    expect(await windowCloses(before.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining(MODE) })
    expect(await approval(before.approvalId)).toMatchObject({ status: 'pending', decisionVia: null, decidedBy: null })
    // A person who now says yes to the old words: refused too, they have to be asked for again.
    expect(await inside(() => scheduleApproval({ id: before.approvalId, actor: principal() as never }))).toMatchObject({ ok: true })
    expect(await windowCloses(before.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining(MODE) })
    // The same as a step of a plan.
    await windowCloses(plan.approvalId)
    const { runPlan } = await import('../agents/change-plan.service.js')
    await inside(() => runPlan(plan.approvalId))
    expect(await inside(() => db().agentPlanStep.findMany({ where: { approvalId: plan.approvalId } }))).toMatchObject([{ status: 'skipped', reason: expect.stringContaining(MODE) }])
    expect(calls()).toBe(0)
    // Asked for after the switch: without a yes, once.
    const after = await write()
    expect(await windowCloses(after.approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(await windowCloses(after.approvalId).then((r) => r.ok)).toBe(false)
    expect(calls()).toBe(1)
    // Off in the seconds before it runs: it stays here.
    const late = await write()
    await off()
    expect(await windowCloses(late.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining(MODE) })
    expect(calls()).toBe(1)
  })

  it('the mail of the business was set up, nobody pressed the switch of the own shop: a mail of Claude stays here; after the press it goes', async () => {
    await noApproval(true)
    const shop = () => order({ channel: 'SHOPIFY', marketplace: 'IT', customerEmail: `buyer.${++n}@example.test`, channelConnectionId: null, ebayMetadata: undefined })
    const mail = async () => ask('send-customer-message', { orderId: await shop(), message: 'Hallo, Ihre Größe ist da.', language: 'de' })
    expect((await inside(readWays)).ways.find((w) => w.way === 'EMAIL')).toMatchObject({ isOn: false, words: 'Nothing you write in a chat goes to the buyer.' })
    const first = await mail()
    expect(await approval(first.approvalId)).toMatchObject({ preview: { mode: expect.stringMatching(/^dry run: .*Messages › Settings/) } })
    // It runs, and is noted as "not sent"; the wire is not touched.
    expect(await windowCloses(first.approvalId)).toMatchObject({ ok: true })
    expect(await inside(() => db().buyerMessage.findMany({ where: { route: 'EMAIL' }, select: { status: true } }))).toEqual([{ status: 'DRY_RUN' }])
    expect(calls()).toBe(0)
    await on('EMAIL')
    expect(await windowCloses((await mail()).approvalId)).toMatchObject({ ok: true, status: 'executed' })
    expect(calls()).toBe(1)
  })

  it('the window tells the truth: with the switch on no yes is promised, with it off the yes is', async () => {
    expect(await claudeLine()).toEqual({ id: 'claude', tone: 'plain', words: 'Claude: a message that Claude wrote goes out after a person says yes to it, never before. None waits now.' })
    await noApproval(true)
    const alone = 'Claude: Settings › AI › Claude says that Claude’s changes need no approval. So a message that Claude writes goes to the buyer without a yes.'
    expect(await claudeLine()).toEqual({ id: 'claude', tone: 'warning', words: alone })
    // Paused: each one waits for a person until somebody lets Claude go on.
    await inside(() => pauseAutoRuns(actor(), 'test'))
    expect(await claudeLine()).toEqual({ id: 'claude', tone: 'warning', words: `${alone} Claude is paused now: until somebody lets it go on, each message waits for a yes.` })
    await inside(() => resumeAutoRuns(actor()))
    // The same on Instagram: Claude answers in a chat of every channel (answer-buyer).
    expect((await inside(() => readWayAsk('INSTAGRAM'))).starts.find((l) => l.id === 'claude')).toMatchObject({ tone: 'warning', words: alone })
    // Writing to buyers is off for Claude, on both ways: what was asked for before it needs a person.
    const stamp = () => inside(() => aloneStamp('EBAY'))
    const before = await stamp()
    await inside(() => setClaudeRule(actor(), 'send-customer-message', { level: 'off' }))
    expect(await claudeLine()).toMatchObject({ tone: 'warning', words: alone })
    expect(await stamp()).toBe(before)
    await inside(() => setClaudeRule(actor(), 'answer-buyer', { level: 'off' }))
    expect(await stamp()).not.toBe(before)
    expect(await claudeLine()).toMatchObject({ tone: 'plain', words: expect.stringContaining('after a person says yes to it, never before') })
    // The other business never pressed it.
    expect((await as(OTHER, () => readWayAsk('EBAY'))).starts.find((l) => l.id === 'claude')).toMatchObject({ tone: 'plain' })
  })

  it('an answer in a chat, and a text to many, that wait for a yes are counted at their channel', async () => {
    await inside(async () => {
      const run = await db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done' } as never })
      const waits = (toolName: string, preview: object) => db().agentApproval.create({ data: { agentRunId: run.id, toolName, riskTier: 'high', args: { chatId: 'c' }, preview, status: 'pending', expiresAt: new Date(Date.now() + 60_000) } as never })
      await waits('answer-buyer', { channel: 'EBAY', mode: 'live: it goes to the buyer' })
      await waits('answer-buyer', { channel: 'INSTAGRAM', mode: 'live: it goes to the buyer' })
      await waits('message-buyers', { mode: 'live', lines: [{ channel: 'EBAY', goes: true }, { channel: 'EBAY', goes: false }, { channel: 'AMAZON', goes: true }] })
    })
    expect((await claudeLine())?.words).toContain('2 messages wait for a yes now.')
    expect((await inside(() => readWayAsk('INSTAGRAM'))).starts.find((l) => l.id === 'claude')?.words).toContain('1 message waits for a yes now.')
  })

  it('the line of a channel that only Claude may use, on the server’s old line, says it too', async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_MESSAGING', 'true')
    const words = async () => (await inside(readWays)).ways.find((w) => w.way === 'EBAY')!.words
    expect(await words()).toBe('Nothing you write in a chat goes to the buyer. Only a message of Claude that a person said yes to goes out, as before.')
    // Asked for while that line stood: it is live, and the count says so.
    await write()
    expect((await claudeLine())?.words).toContain('1 message waits for a yes now.')
    await noApproval(true)
    expect(await words()).toBe('Nothing you write in a chat goes to the buyer. Only a message of Claude goes out, as before, and without a yes: Settings › AI › Claude says that Claude’s changes need no approval.')
  })
})
