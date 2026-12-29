/**
 * Claude's review requests — `review-requests`, `request-reviews`, `set-review-requests` through the one door (call-tool.ts) on real SQL
 * (PGlite with the production schema and policies). Amazon's request and our mail are SPIES: nothing leaves the machine. Invented names.
 *
 *   review-requests      who can be asked, who cannot and why, what was sent, the rules in plain words; no name, address or word of a buyer
 *   request-reviews      up to 100 at once: a buyer is asked once; never with an open return, a refund, a chat that nobody answered, what a
 *                        person took out, or a rule that skips it; "all" leaves out what Nexus asks by itself; at the run each order is
 *                        looked at again and a new one is never asked by an old yes; the way or the words changed = refused; always a person
 *   set-review-requests  pause at once; rules, days and hours as the pages save them, with their undo; never and later; two businesses
 *   request-review       (one order) is held by an open chat too, with nothing written
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { STANDARD_REQUEST_TEXT } from '@nexus/shared/review-request-text'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const wire = vi.hoisted(() => ({ amazon: [] as string[], mails: [] as Array<{ to: string; subject: string; key?: string }>, mailHeld: null as string | null }))
vi.mock('../../reviews/amazon-solicitations.service.js', async (original) => ({
  ...(await original<object>()),
  sendAmazonSolicitation: vi.fn(async (args: { amazonOrderId: string }) => { wire.amazon.push(args.amazonOrderId); return { ok: true, errorCode: 'OK' } }),
}))
vi.mock('../../email/transport.js', async (original) => ({
  ...(await original<object>()),
  mailsLeave: vi.fn(async () => wire.mailHeld === null),
  mailsHeldWords: vi.fn(async () => wire.mailHeld),
  buyerMailsByThemselves: vi.fn(async () => ({ on: true, since: null })),
  sendEmail: vi.fn(async (mail: { to: string; subject: string; idempotencyKey?: string }) => { wire.mails.push({ to: mail.to, subject: mail.subject, key: mail.idempotencyKey }); return { ok: true, provider: 'resend', dryRun: false, messageId: 'm' } }),
}))

import { callTool, executeTool, ToolAccessError, type UserPrincipal } from '../call-tool.js'
import { personLocked } from '../person-locks.js'
import { getTool } from '../tool-registry.js'
import { resolveRequest } from '../../agent-fleet/approval-target.js'

const OTHER = 'ws-other-shop'
const businessOf = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const person = (permissions: string[], workspaceId = LEGACY_WORKSPACE_ID): UserPrincipal => ({
  kind: 'user', userId: 'u-36e', label: 'review test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: businessOf(workspaceId), via: 'claude',
})
const ALL = [...Object.values(FEATURES), ...Object.values(FIELDS)]
const claude = person(ALL)
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace(businessOf(workspaceId), work)
type Out = { ok: boolean; error?: string; preview?: any; data?: any; change?: any }
const call = async (tool: string, args: Record<string, unknown>, who = claude) => (await callTool(who, tool, args)).raw as Out
const run = async (tool: string, args: Record<string, unknown>, approvedPreview?: unknown, who = claude, approvalId?: string) => (await executeTool(who, tool, args, { ...(approvedPreview === undefined ? {} : { approvedPreview }), ...(approvalId ? { approvalId } : {}) })).raw as Out
/** Asked for, approved, run. */
const doIt = async (tool: string, args: Record<string, unknown>) => { const asked = await call(tool, args); expect(asked.ok, asked.error).toBe(true); const done = await run(tool, args, asked.preview); return { asked, done } }
/** A request as the gate stores it, and the change a run of it is recorded as (approval-gate.service.ts, change-record.service.ts). */
const approvalOf = (toolName: string, workspaceId?: string): Promise<string> => db(async (c) => {
  const made = await c.agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done' } })
  return (await c.agentApproval.create({ data: { agentRunId: made.id, toolName, riskTier: 'high', args: {}, preview: {}, status: 'executed' } })).id
}, workspaceId)
const recorded = async (change: any, workspaceId?: string): Promise<string> => {
  const approvalId = await approvalOf('set-review-requests', workspaceId)
  return db(async (c) => (await c.agentChange.create({ data: { approvalId, toolName: 'set-review-requests', via: 'claude', reversibility: 'partial', before: change.before, after: change.after } })).id, workspaceId)
}
/** The change is as the tool left it, and undo-change asks for what puts it back: the request is tied to the change, then it runs. */
const putBack = async (change: any) => {
  const undo = getTool('set-review-requests')!.undo!
  expect(await inside(() => undo.current(change))).toEqual(change.after)
  const id = await recorded(change)
  const request = undo.request({ ...change, id }) as { tool: string; args: Record<string, unknown> }
  expect(getTool(request.tool)!.input.safeParse(request.args).error?.issues ?? []).toEqual([])
  const asked = await call(request.tool, request.args)
  expect(asked.ok, asked.error).toBe(true)
  const approvalId = await approvalOf(request.tool)
  await db((c) => c.agentChange.update({ where: { id }, data: { undoneByApprovalId: approvalId } }))
  const done = await run(request.tool, request.args, asked.preview, claude, approvalId)
  expect(done.ok, done.error).toBe(true)
  return { ...done, asked }
}

const DAY = 86_400_000
const daysAgo = (n: number) => new Date(Date.now() - n * DAY)
let seq = 0
const NAME = 'Testina Rossi'
const order = (data: Record<string, unknown> = {}, workspaceId = LEGACY_WORKSPACE_ID) => inside(async () => {
  const n = ++seq
  return (await (database.client as any).order.create({ data: {
    channel: 'AMAZON', channelOrderId: `36E-${n}`, marketplace: 'IT', status: 'DELIVERED', currencyCode: 'EUR', totalPrice: '20.00',
    customerName: NAME, customerEmail: `buyer-${n}@example.test`, shippingAddress: { line1: 'Via Prova 99', countryCode: 'IT' }, fulfillmentMethod: 'FBM', deliveredAt: daysAgo(10), ...data,
  } })).id as string
}, workspaceId)
const shop = (data: Record<string, unknown> = {}) => order({ channel: 'SHOPIFY', marketplace: null, ...data })
/** Awaited inside: a statement of Prisma starts only when it is awaited, and it needs the business then. */
const db = (work: (client: any) => Promise<any>, workspaceId = LEGACY_WORKSPACE_ID): Promise<any> => inside(async () => await work(database.client), workspaceId)
const request = (orderId: string, data: Record<string, unknown> = {}) => db((c) => c.reviewRequest.create({ data: { orderId, channel: 'AMAZON', marketplace: 'IT', status: 'SCHEDULED', scheduledFor: new Date(Date.now() + 3 * DAY), ...data } }))
const chat = (orderId: string, topic: string | null, state: string) => db((c) => c.buyerThread.create({ data: { channel: 'AMAZON', threadKey: `t-${++seq}`, orderId, topic, state, lastWords: 'Sono molto arrabbiata' } }))
const requestsOf = (orderId: string) => db((c) => c.reviewRequest.findMany({ where: { orderId }, select: { status: true, providerResponseCode: true } }))
const numberOf = (orderId: string) => db(async (c) => (await c.order.findUnique({ where: { id: orderId }, select: { channelOrderId: true } })).channelOrderId as string)

beforeAll(async () => {
  database = await formulaDatabase()
  await db(async (c) => {
    await c.workspace.create({ data: { id: OTHER, name: 'Other shop', createdByUserId: 'test', creationKey: 'test-36e-other' } })
    await c.brandSettings.create({ data: { contactEmail: 'shop@example.test', websiteUrl: 'https://shop.example.test' } })
  })
}, 180_000)
beforeEach(() => {
  vi.stubEnv('NEXUS_ENABLE_AMAZON_SOLICITATIONS', 'true')
  wire.amazon.length = 0; wire.mails.length = 0; wire.mailHeld = null
  return db(async (c) => {
    await c.reviewSentimentCheck.deleteMany({}); await c.reviewRequest.deleteMany({}); await c.reviewRule.deleteMany({}); await c.buyerThread.deleteMany({}); await c.return.deleteMany({}); await c.order.deleteMany({})
    await c.reviewMailerState.deleteMany({}); await c.reviewTimingDefault.deleteMany({}); await c.reviewSendWindow.deleteMany({}); await c.cronRun.deleteMany({})
  })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('request-reviews', () => {
  it('🔴 asks once through the one sender, and names every order that stays out with the reason', async () => {
    const amazon = await order()
    const own = await shop()
    const returning = await order(); await db((c) => c.return.create({ data: { orderId: returning, channel: 'AMAZON', rmaNumber: `R-${++seq}`, status: 'REQUESTED' } }))
    const refunded = await order({ status: 'REFUNDED' })
    const cancelled = await order({ status: 'CANCELLED' })
    const broken = await order(); await chat(broken, 'PROBLEM', 'WAITING')
    const angry = await order(); await chat(angry, null, 'TO_ANSWER')
    const thanked = await order(); await chat(thanked, 'THANKS', 'TO_ANSWER')
    const settled = await order(); await chat(settled, 'PROBLEM', 'DONE')
    const early = await order({ deliveredAt: daysAgo(1) })
    const late = await order({ deliveredAt: daysAgo(35) })
    const lateShop = await shop({ deliveredAt: daysAgo(70) })
    const asked = await order(); await request(asked, { status: 'SENT', sentAt: daysAgo(1) })
    const byHand = await order(); await request(byHand, { status: 'SKIPPED', providerResponseCode: 'SKIPPED_BY_HAND', suppressedReason: 'Skipped by hand' })
    const ebay = await order({ channel: 'EBAY' })
    const noMail = await shop({ customerEmail: '' })
    const ids = [amazon, own, returning, refunded, cancelled, broken, angry, thanked, settled, early, late, lateShop, asked, byHand, ebay, noMail]
    const args = { orderIds: [...ids, 'no-such-order'] }
    const { asked: said, done } = await doIt('request-reviews', args)
    const p = said.preview
    expect(p.orders.map((o: any) => o.orderId)).toEqual([amazon, own, thanked, settled])
    expect(p.summary).toBe('Ask 4 buyers for a review now: 3 on Amazon (Amazon writes and sends it), 1 with our own mail. 12 orders stay out.')
    expect(p.totals).toMatchObject({ buyersAsked: 4, onAmazon: 3, withOurMail: 1, ordersThatStayOut: 12 })
    expect(p.notFound).toEqual(['no-such-order'])
    const why = Object.fromEntries(p.leftOut.map((o: any) => [o.orderId, o.why]))
    for (const [id, words] of [
      [returning, /A return is open/], [refunded, /refunded/], [cancelled, /cancelled/], [broken, /open chat about a problem/], [angry, /nobody answered yet/], [early, /Too early/], [late, /day 30/],
      [lateShop, /too long ago/], [asked, /Already sent/], [byHand, /A person took this order out/], [ebay, /eBay asks the buyer/], [noMail, /no buyer e-mail/],
    ] as const) expect(why[id], id).toMatch(words)
    // Our own mail, whole and in English; nobody's name, address or words.
    expect(p.texts).toEqual([expect.objectContaining({ mail: 'the review request', language: 'Italian', buyers: 1, whose: 'The standard text', text: expect.stringContaining('Buongiorno'), inEnglish: expect.stringContaining('Thank you for your purchase') })])
    expect(JSON.stringify([said, done])).not.toMatch(/Rossi|buyer-\d+@|Via Prova|arrabbiata/)

    expect(done.ok, done.error).toBe(true)
    expect(done.data.counts).toEqual({ sent: 4, waiting: 0, not_sent: 0, failed: 0, held: 0 })
    expect(wire.amazon.sort()).toEqual([await numberOf(amazon), await numberOf(thanked), await numberOf(settled)].sort())
    expect(wire.mails).toEqual([expect.objectContaining({ key: expect.stringMatching(/^review-request-/) })])
    for (const id of [returning, refunded, cancelled, broken, angry, early, late, lateShop, ebay, noMail]) expect(await requestsOf(id), id).toEqual([])
    expect(done.change.after).toMatchObject({ asked: 4, waiting: 0 })

    // Again: nobody is left, and nobody is written to.
    wire.amazon.length = 0; wire.mails.length = 0
    expect((await call('request-reviews', args)).error).toMatch(/^None of these buyers can be asked now\./)
    expect((await run('request-reviews', args, p)).ok).toBe(false)
    expect([wire.amazon, wire.mails]).toEqual([[], []])
  })

  it('one buyer is asked once: the first of two orders here, and nobody who was asked for another order in 90 days or will be', async () => {
    const same = { customerEmail: 'twice@example.test' }
    const [first, second] = [await order(same), await order({ customerEmail: 'Twice@example.test' })]
    const before = await order({ customerEmail: 'before@example.test', deliveredAt: daysAgo(80) }); await request(before, { status: 'SENT', sentAt: daysAgo(60) })
    const again = await order({ customerEmail: 'before@example.test' })
    const planned = await order({ customerEmail: 'soon@example.test', deliveredAt: daysAgo(5) }); await request(planned)
    const other = await order({ customerEmail: 'soon@example.test' })
    const said = await call('request-reviews', { orderIds: [first, second, again, other] })
    expect(said.preview.orders.map((o: any) => o.orderId)).toEqual([first])
    expect(said.preview.leftOut.map((o: any) => o.why)).toEqual([
      'Another order of the same buyer is in this list — a buyer is asked once.', 'This buyer was asked for another order in the last 90 days.', 'This buyer is asked for another order already: that request waits for its day.',
    ])
    // Both named: the one that waits goes now, the other one is the second question.
    expect((await call('request-reviews', { orderIds: [planned, other] })).preview.orders).toEqual([expect.objectContaining({ orderId: planned, wasPlannedFor: expect.any(String) })])
  })

  it('all: the last day first, not what Nexus asks by itself; a market and days of delivery', async () => {
    const [late, soon] = [await order({ deliveredAt: daysAgo(12) }), await order({ deliveredAt: daysAgo(28) })]
    const german = await order({ marketplace: 'DE' })
    const planned = await order(); await request(planned)
    const missed = await order({ deliveredAt: daysAgo(20) }); await request(missed, { status: 'SKIPPED', providerResponseCode: 'NOT_IMPLEMENTED', suppressedReason: 'off' })
    const ids = async (all: Record<string, unknown>) => (await call('request-reviews', { all })).preview.orders.map((o: any) => o.orderId)
    expect(await ids({ channel: 'AMAZON', market: 'IT' })).toEqual([soon, missed, late])
    expect(await ids({ channel: 'AMAZON', market: 'DE' })).toEqual([german])
    expect(await ids({ channel: 'AMAZON', market: 'IT', alsoPlanned: true })).toEqual([soon, missed, late, planned])
    expect(await ids({ channel: 'AMAZON', market: 'IT', deliveredFrom: daysAgo(21).toISOString().slice(0, 10), deliveredTo: daysAgo(19).toISOString().slice(0, 10) })).toEqual([missed])
    expect((await call('request-reviews', { all: { channel: 'SHOPIFY' } })).error).toMatch(/No delivered order there is without a request\. Nothing was asked\./)
    for (const args of [{}, { orderIds: [late], all: { channel: 'AMAZON' } }]) expect((await call('request-reviews', args)).error).toMatch(/one of the two/)
  })

  it('🔴 at the run: an order that moved stays out, a new one is never asked by an old yes', async () => {
    const [stays, returned, wrote] = [await order(), await order(), await order()]
    const args = { all: { channel: 'AMAZON', market: 'IT' } }
    const asked = await call('request-reviews', args)
    expect(asked.preview.orders).toHaveLength(3)
    await db((c) => c.return.create({ data: { orderId: returned, channel: 'AMAZON', rmaNumber: `R-${++seq}`, status: 'AUTHORIZED' } }))
    await chat(wrote, 'PROBLEM', 'TO_ANSWER')
    const later = await order()
    const done = await run('request-reviews', args, asked.preview)
    expect(done.ok, done.error).toBe(true)
    expect(wire.amazon).toEqual([await numberOf(stays)])
    expect(done.data.stayedOutSinceTheYes.map((o: any) => o.why)).toEqual([expect.stringMatching(/A return is open/), expect.stringMatching(/open chat/)])
    expect(await requestsOf(later)).toEqual([])
    expect(await requestsOf(returned)).toEqual([])
  })

  it('refused when the way or the words of our mail changed since the yes, while sending is paused, and where it is switched off', async () => {
    const rule = await db((c) => c.reviewRule.create({ data: { name: 'Shop', scope: 'SHOPIFY', isActive: true, exclusions: [] } }))
    const id = await shop()
    const asked = await call('request-reviews', { orderIds: [id] })
    expect(asked.preview.texts[0]).toMatchObject({ whose: expect.stringMatching(/standard text/) })
    await db((c) => c.reviewRule.update({ where: { id: rule.id }, data: { emailText: { it: { subject: 'Altro', body: 'Ciao {first_name} {review_button} {unsubscribe_link}' } } } }))
    expect((await run('request-reviews', { orderIds: [id] }, asked.preview)).error).toMatch(/^Not changed: how the requests are sent, or the text of our mail, changed since you approved it/)
    wire.mailHeld = 'Mails are switched off (Settings › Mail).'
    expect((await call('request-reviews', { orderIds: [id] })).error).toMatch(/No mail can leave now: Mails are switched off/)
    vi.stubEnv('NEXUS_ENABLE_AMAZON_SOLICITATIONS', '')
    const amazon = await order()
    expect((await call('request-reviews', { orderIds: [amazon] })).error).toMatch(/Sending to Amazon is switched off on this server/)
    await db((c) => c.reviewMailerState.create({ data: { id: 'default', isPaused: true } }))
    expect((await call('request-reviews', { orderIds: [id] })).error).toMatch(/Sending is paused on Reviews › Requests.*Nobody was asked/)
    expect(await requestsOf(id)).toEqual([]); expect(await requestsOf(amazon)).toEqual([])
    expect([wire.amazon, wire.mails]).toEqual([[], []])
  })

  it('the rule: what it skips stays out; “How was it?” goes first and the request waits for the answer', async () => {
    await db((c) => c.reviewRule.create({ data: { name: 'Asks first', scope: 'SHOPIFY', isActive: true, exclusions: [], useSentimentDiversion: true, productTypes: [] } }))
    const id = await shop()
    const { asked, done } = await doIt('request-reviews', { orderIds: [id] })
    expect(asked.preview.totals).toMatchObject({ howWasItFirst: 1 })
    expect(asked.preview.texts.map((t: any) => t.mail).sort()).toEqual(['the review request', '“How was it?”, sent first'].sort())
    expect(done.data.counts).toMatchObject({ waiting: 1, sent: 0 })
    expect(wire.mails).toEqual([expect.objectContaining({ key: expect.stringMatching(/^review-check-/) })])
    expect((await call('request-reviews', { orderIds: [id] })).error).toMatch(/Waits for the buyer’s answer/)
  })

  it('always a person, for many and for a plan of single requests; needs reviews.manage; cannot be undone', async () => {
    expect(getTool('request-reviews')).toMatchObject({ alwaysAsk: true, alwaysPerson: true, maxClaudeTrust: 'ask', reversibility: 'none', openWorld: true, riskTier: 'high' })
    await expect(callTool(person(ALL.filter((p) => p !== FEATURES.reviewsManage)), 'request-reviews', { orderIds: ['x'] })).rejects.toBeInstanceOf(ToolAccessError)
    expect(getTool('request-reviews')!.input.safeParse({ orderIds: Array.from({ length: 101 }, (_, i) => `o${i}`) }).success).toBe(false)
  })
})

describe('request-review: one order', () => {
  it('🔴 an open chat holds it, and nothing is written or kept for later', async () => {
    const id = await order(); await chat(id, 'PROBLEM', 'TO_ANSWER')
    expect((await call('request-review', { orderId: id })).error).toMatch(/open chat about a problem.*Nothing was queued/)
    expect(await requestsOf(id)).toEqual([])
    await db((c) => c.buyerThread.updateMany({ where: { orderId: id }, data: { state: 'DONE' } }))
    const asked = await call('request-review', { orderId: id })
    expect(asked.ok, asked.error).toBe(true)
    await chat(id, 'RETURN', 'TO_ANSWER')
    expect((await run('request-review', { orderId: id }, asked.preview)).ok).toBe(false)
    expect(wire.amazon).toEqual([])
  })
})

describe('review-requests', () => {
  it('the overview: sending, counts, who can be asked and why others cannot; the lists behind it; no buyer in it', async () => {
    const free = await order({ deliveredAt: daysAgo(25) })
    const held = await order(); await chat(held, 'PROBLEM', 'TO_ANSWER')
    const sent = await order(); await request(sent, { status: 'SENT', sentAt: daysAgo(2) })
    const planned = await order(); await request(planned)
    const over = await call('review-requests', {})
    expect(over.data).toMatchObject({
      sending: { paused: null, amazon: expect.stringMatching(/^on/), ourMail: expect.stringMatching(/^on/) },
      counts: { asked: 1, planned: 1, failed: 0 }, reviewsThatCame: { asked: 1, reviews: 0 },
      canBeAskedNow: { orders: 1, places: { 'AMAZON IT': 1 }, firstLastDay: new Date(daysAgo(25).getTime() + 30 * DAY).toISOString().slice(0, 10) },
      cannotBeAsked: { orders: 1, reasons: [{ why: expect.stringMatching(/open chat/), orders: 1 }] },
    })
    const rows = async (show: string) => (await call('review-requests', { show })).data
    expect((await rows('can-ask')).orders).toEqual([expect.objectContaining({ orderId: free, canBeAskedNow: true, request: 'none yet', lastDay: expect.any(String) })])
    expect((await rows('cannot')).orders).toEqual([expect.objectContaining({ orderId: held, canBeAskedNow: false, why: expect.stringMatching(/open chat/) })])
    expect((await rows('asked')).orders).toEqual([expect.objectContaining({ orderId: sent, askedOn: expect.any(String), reviewCame: 'none that Nexus knows' })])
    expect((await rows('planned')).orders).toEqual([expect.objectContaining({ orderId: planned, goesOn: expect.any(String) })])
    const named = await call('review-requests', { orderIds: [await numberOf(sent), planned, 'nobody at all'] })
    expect(named.data.orders).toEqual([
      expect.objectContaining({ orderId: sent, canBeAskedNow: false, why: expect.stringMatching(/Already sent/), request: 'Sent', askedOn: expect.any(String) }),
      expect.objectContaining({ orderId: planned, canBeAskedNow: true, request: 'Scheduled', nexusAsksItselfOn: expect.any(String) }),
    ])
    expect(named.data.notFound).toEqual(['(not a number of an order)'])
    expect(JSON.stringify([over, await rows('can-ask'), await rows('cannot'), await rows('asked'), await rows('planned'), named])).not.toMatch(/Rossi|Testina|@example\.test|Via Prova|arrabbiata/)
    expect(await requestsOf(free)).toEqual([])
  })

  it('pages: 50 at most, nextCursor goes on and ends', async () => {
    for (let i = 0; i < 3; i++) await order({ deliveredAt: daysAgo(10 + i) })
    const one = (await call('review-requests', { show: 'can-ask', limit: 2 })).data
    expect([one.total, one.orders.length, one.nextCursor]).toEqual([3, 2, '2'])
    const two = (await call('review-requests', { show: 'can-ask', limit: 2, cursor: one.nextCursor })).data
    expect([two.orders.length, two.nextCursor]).toEqual([1, null])
  })
})

describe('set-review-requests', () => {
  const act = (action: string, args: Record<string, unknown> = {}) => ({ action, ...args })
  const ruleRow = (name: string) => db((c) => c.reviewRule.findFirst({ where: { name } }))
  const paused = () => db(async (c) => (await c.reviewMailerState.findUnique({ where: { id: 'default' } }))?.isPaused ?? false)

  it('🔴 pause is a brake: it runs at once, without a yes; going on and every rule wait for a person', async () => {
    const tool = getTool('set-review-requests')!
    const actions = (tool.input.shape as any).action.options as string[]
    expect(actions.filter((action) => tool.brakeFor!({ action }) === true)).toEqual(['pause'])
    expect(actions.filter((action) => !personLocked('set-review-requests', { action }))).toEqual(['pause', 'dont-ask', 'later'])
    expect((await call('set-review-requests', act('pause'))).error).toMatch(/Say why/)
    const done = await run('set-review-requests', act('pause', { reason: 'Too many wrong sizes' }))
    expect(done).toMatchObject({ ok: true, data: { paused: true } })
    expect(await paused()).toBe(true)
    expect((await call('review-requests', {})).data.sending.paused).toMatchObject({ why: 'Too many wrong sizes' })
    expect((await call('set-review-requests', act('pause', { reason: 'again' }))).error).toMatch(/paused already \(Too many wrong sizes\)/)
    const id = await order(); await request(id, { scheduledFor: daysAgo(0.1) })
    const on = await call('set-review-requests', act('go-on'))
    expect(on.preview).toMatchObject({ summary: expect.stringMatching(/1 request goes at the next hourly run \(1 on Amazon, 0 with our own mail\)/), warnings: [expect.stringMatching(/writes to buyers by itself again/), expect.stringMatching(/Too many wrong sizes/)] })
    await putBack(done.change)
    expect(await paused()).toBe(false)
  })

  it('a rule: made off, changed, taken back whole; the words of our mail with their English', async () => {
    await shop()
    const text = { it: { subject: 'Come va {product}?', body: 'Buongiorno {first_name},\n\n{review_button}\n\n{unsubscribe_link}' } }
    const make = act('make-rule', { rule: { name: 'Caschi', channel: 'SHOPIFY', productTypes: ['casco'], firstTryDay: 21, countsFrom: 'shipping', leaveOut: ['refunded', 'return-open'], text }, textInEnglish: 'How is it?' })
    expect((await call('set-review-requests', { ...make, textInEnglish: undefined })).error).toMatch(/Give the text in English too/)
    const { asked, done } = await doIt('set-review-requests', make)
    expect(asked.preview).toMatchObject({ summary: expect.stringMatching(/^Make the rule “Caschi” \(off\)/), texts: [{ language: 'Italian', subject: 'Come va {product}?' }], textInEnglish: 'How is it?', changes: { State: { from: 'nothing', to: 'off' }, 'First asked': { from: 'nothing', to: 'on day 21 after the shipping' } } })
    expect(await ruleRow('Caschi')).toMatchObject({ scope: 'SHOPIFY', isActive: false, sendDelayDays: 21, anchor: 'SHIP', productTypes: ['casco'], exclusions: ['has_refund', 'has_active_return'], emailText: text, createdBy: 'u-36e' })
    const ruleId = done.data.rule.id
    const change = act('change-rule', { ruleId, rule: { on: true, productTypes: [], hour: 18, text: { it: null } } })
    const second = await doIt('set-review-requests', change)
    expect(second.asked.preview).toMatchObject({
      changes: { State: { from: 'off', to: 'on' }, 'Product types': { from: 'casco', to: 'all' }, Hour: { from: 'by weekday', to: '18:00' }, 'Our mail in Italian': { from: 'its own words (“Come va {product}?”)', to: 'the standard text' } },
      ordersItWouldAskNow: 1, warnings: [expect.stringMatching(/Nexus writes to these buyers by itself/), expect.any(String)], texts: [{ language: 'Italian', subject: STANDARD_REQUEST_TEXT.it.subject }],
    })
    expect(await ruleRow('Caschi')).toMatchObject({ isActive: true, sendHourLocal: 18, emailText: null, sendDelayDays: 21 })
    expect((await call('set-review-requests', change)).error).toMatch(/is like this already/)
    await putBack(second.done.change)
    expect(await ruleRow('Caschi')).toMatchObject({ isActive: false, sendHourLocal: null, emailText: text, productTypes: ['casco'], exclusions: ['has_refund', 'has_active_return'] })
    const gone = await doIt('set-review-requests', act('delete-rule', { ruleId }))
    expect(gone.asked.preview.warnings[0]).toMatch(/does not decide whether buyers are asked.*To stop asking, pause/)
    expect(await ruleRow('Caschi')).toBeNull()
    await putBack(gone.done.change)
    expect(await ruleRow('Caschi')).toMatchObject({ isActive: false, sendDelayDays: 21, emailText: text })
    const all = (await call('review-requests', { show: 'rules' })).data
    expect(all.rules).toEqual([expect.objectContaining({ name: 'Caschi', on: false, channel: 'SHOPIFY', firstTryDay: 21, leaveOut: ['refunded', 'return-open'], text })])
  })

  it('a rule that asks nobody, a text the check refuses, a buyer in the text, a day outside the window: refused in words, nothing saved', async () => {
    const make = (rule: Record<string, unknown>, more: Record<string, unknown> = {}) => call('set-review-requests', act('make-rule', { rule: { name: 'X', ...rule }, ...more }))
    const body = (words: string) => ({ en: { subject: 'Hi', body: `${words} {review_button} {unsubscribe_link}` } })
    expect((await make({})).error).toMatch(/Say whose orders the rule decides/)
    expect((await make({ channel: 'AMAZON', firstTryDay: 40 })).error).toMatch(/outside the window \(day 4–30\)/)
    expect((await make({ channel: 'AMAZON', windowFrom: 20, windowTo: 10 })).error).toMatch(/after its last day/)
    expect((await make({ channel: 'AMAZON', text: body('Hello') })).error).toMatch(/Amazon writes its own request/)
    expect((await make({ channel: 'SHOPIFY', text: body('A 10% discount for your review!') })).ok).toBe(false)
    expect((await make({ channel: 'SHOPIFY', text: { en: { subject: 'Hi', body: 'No button' } } })).error).toMatch(/review button/)
    await order({ customerEmail: 'secret-buyer@example.test' })
    expect((await make({ channel: 'SHOPIFY', text: body('Write to secret-buyer@example.test') })).error).toMatch(/e-mail address of a buyer/)
    expect(await db((c) => c.reviewRule.count())).toBe(0)
    await db((c) => c.reviewRule.create({ data: { name: 'Same', scope: 'AMAZON_PER_MARKETPLACE', marketplace: 'IT' } }))
    const twice = act('make-rule', { rule: { name: 'Same', channel: 'AMAZON', market: 'IT' } })
    expect((await run('set-review-requests', twice, (await call('set-review-requests', twice)).preview)).error).toMatch(/already exists/)
  })

  it('a rule that somebody changed since the yes is not written over', async () => {
    const rule = await db((c) => c.reviewRule.create({ data: { name: 'Italy', scope: 'AMAZON_PER_MARKETPLACE', marketplace: 'IT', isActive: true } }))
    const args = act('change-rule', { ruleId: rule.id, rule: { firstTryDay: 9 } })
    const asked = await call('set-review-requests', args)
    await db((c) => c.reviewRule.update({ where: { id: rule.id }, data: { sendHourLocal: 9 } }))
    expect((await run('set-review-requests', args, asked.preview)).error).toMatch(/^Not changed: what stands there changed since you approved it/)
    expect(await ruleRow('Italy')).toMatchObject({ sendDelayDays: null })
  })

  it('days by product type and hours by weekday, each with its way back', async () => {
    await db(async (c) => {
      await c.reviewTimingDefault.create({ data: { pattern: 'casco', label: 'Helmets', delayDays: 21, sortOrder: 10 } })
      await c.reviewTimingDefault.create({ data: { pattern: 'giacca', label: 'Jackets', delayDays: 14, sortOrder: 20 } })
      for (const day of [0, 1, 2, 3, 4, 5, 6]) await c.reviewSendWindow.create({ data: { marketplace: '*', dayOfWeek: day, hourLocal: 19, dayRank: day } })
    })
    const table = () => db(async (c) => (await c.reviewTimingDefault.findMany({ orderBy: { sortOrder: 'asc' } })).map((r: any) => [r.pattern, r.delayDays, r.label, r.sortOrder]))
    const before = await table()
    const days = await doIt('set-review-requests', act('set-days', { days: [{ productType: 'Casco', day: 18 }, { productType: 'giacca', day: null }, { productType: 'guanti', day: 10, label: 'Gloves' }] }))
    expect(days.asked.preview.changes).toEqual({ 'First asked, casco': { from: 'day 21', to: 'day 18' }, 'First asked, giacca': { from: 'day 14', to: 'no line' }, 'First asked, guanti': { from: 'no line', to: 'day 10' } })
    expect((await table()).map((r) => r.slice(0, 2))).toEqual([['casco', 18], ['guanti', 10]])
    await putBack(days.done.change)
    expect(await table()).toEqual(before)

    const german = () => db(async (c) => (await c.reviewSendWindow.findMany({ where: { marketplace: 'DE' }, orderBy: { dayOfWeek: 'asc' } })).map((r: any) => [r.dayOfWeek, r.hourLocal, r.dayRank]))
    const hours = await doIt('set-review-requests', act('set-hours', { market: 'de', hours: { mon: 11 } }))
    expect(hours.asked.preview).toMatchObject({ market: 'DE', changes: { Monday: { from: '19:00', to: '11:00' } } })
    expect(await german()).toEqual([[0, 19, 0], [1, 11, 1], [2, 19, 2], [3, 19, 3], [4, 19, 4], [5, 19, 5], [6, 19, 6]])
    await putBack(hours.done.change)
    expect(await german()).toEqual([])
    expect((await call('set-review-requests', act('set-hours', { market: '*', hours: null }))).error).toMatch(/cannot be taken away/)
  })

  it('🔴 two businesses never see or touch each other: orders, rules, the pause', async () => {
    const theirs = await order({ channelOrderId: 'THEIRS-1' }, OTHER)
    const rule = await db((c) => c.reviewRule.create({ data: { name: 'Theirs', scope: 'AMAZON_GLOBAL', isActive: true } }), OTHER)
    const mine = await order()
    expect((await call('review-requests', {})).data).toMatchObject({ canBeAskedNow: { orders: 1 }, rules: [] })
    expect((await call('review-requests', { orderIds: [theirs, 'THEIRS-1'] })).data).toEqual({ orders: [], notFound: [theirs, 'THEIRS-1'] })
    expect((await call('request-reviews', { orderIds: [mine, theirs] })).preview).toMatchObject({ orders: [{ orderId: mine }], notFound: [theirs] })
    expect((await call('request-reviews', { orderIds: [theirs] })).error).toMatch(/No such order in this business/)
    for (const args of [act('change-rule', { ruleId: rule.id, rule: { on: false } }), act('delete-rule', { ruleId: rule.id })]) expect((await call('set-review-requests', args)).error).toMatch(/no such rule/)
    expect((await call('set-review-requests', act('dont-ask', { orderIds: [theirs] }))).error).toMatch(/no such order/)
    await run('set-review-requests', act('pause', { reason: 'only mine' }))
    expect((await call('review-requests', {}, person(ALL, OTHER))).data).toMatchObject({ sending: { paused: null }, canBeAskedNow: { orders: 1 }, rules: [{ name: 'Theirs' }] })
    await db(async (c) => { await c.order.deleteMany({}); await c.reviewRule.deleteMany({}) }, OTHER)
  })

  it('never and later: only what waits is touched; the undo gives the old day back, or takes the "never" away', async () => {
    const [waits, fresh, sent] = [await order(), await order(), await order()]
    const at = new Date(Date.now() + 3 * DAY)
    await request(waits, { scheduledFor: at }); await request(sent, { status: 'SENT', sentAt: daysAgo(1) })
    const later = await doIt('set-review-requests', act('later', { orderIds: [waits, sent], waitDays: 3 }))
    expect(later.asked.preview.leftOut).toEqual([expect.objectContaining({ orderId: sent, why: expect.stringMatching(/Already sent/) })])
    const day = () => db(async (c) => (await c.reviewRequest.findFirst({ where: { orderId: waits } })).scheduledFor.toISOString())
    expect(await day()).toBe(new Date(at.getTime() + 3 * DAY).toISOString())
    const words = `asked on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(at)}`
    const back = await putBack(later.done.change)
    // The person who approves reads the order and its day.
    expect(back.asked.preview).toMatchObject({ summary: `Order ${await numberOf(waits)}: ${words} again.`, orders: [{ orderId: waits, order: await numberOf(waits), becomes: words }], changes: { [`order ${await numberOf(waits)}`]: { to: words } } })
    expect(resolveRequest('set-review-requests', {}, back.asked.preview, { masterCurrency: 'EUR' })).toMatchObject({ target: { name: `Order ${await numberOf(waits)}` }, changes: expect.arrayContaining([expect.objectContaining({ label: `Order ${await numberOf(waits)}`, to: words })]) })
    expect(await day()).toBe(at.toISOString())

    const never = await doIt('set-review-requests', act('dont-ask', { orderIds: [waits, fresh, sent] }))
    expect(never.asked.preview).toMatchObject({ summary: 'Never ask the buyers of 2 orders for a review.', totals: { orders: 2, ordersThatStayAsTheyAre: 1 } })
    for (const id of [waits, fresh]) expect(await requestsOf(id)).toEqual([{ status: 'SKIPPED', providerResponseCode: 'SKIPPED_BY_HAND' }])
    expect(await requestsOf(sent)).toEqual([{ status: 'SENT', providerResponseCode: null }])
    const { schedulePendingOrders } = await import('../../reviews/review-scheduler.service.js')
    await inside(() => schedulePendingOrders())
    expect(await requestsOf(fresh)).toEqual([{ status: 'SKIPPED', providerResponseCode: 'SKIPPED_BY_HAND' }])
    expect((await call('set-review-requests', act('dont-ask', { orderIds: [fresh] }))).error).toMatch(/left out already/)
    const all = await putBack(never.done.change)
    expect(all.asked.preview.orders).toEqual([{ orderId: waits, order: await numberOf(waits), becomes: words }, { orderId: fresh, order: await numberOf(fresh), becomes: 'may be asked again, on the day Nexus plans for it' }])
    expect(all.asked.preview.changes).toMatchObject({ [`order ${await numberOf(waits)}`]: { from: 'never asked', to: words } })
    expect(await requestsOf(waits)).toEqual([{ status: 'SCHEDULED', providerResponseCode: null }])
    expect(await day()).toBe(at.toISOString())
    expect(await requestsOf(fresh)).toEqual([])
  })

  it('🔴 put-back takes its orders and days only from a recorded change: a hand-written one brings no request forward and takes no "never" away', async () => {
    const [far, never] = [await order(), await order()]
    const planned = new Date(Date.now() + 10 * DAY)
    await request(far, { scheduledFor: planned })
    const blocked = await doIt('set-review-requests', act('dont-ask', { orderIds: [never] }))
    const idOf = (orderId: string) => db(async (c) => (await c.reviewRequest.findFirst({ where: { orderId } })).id as string)
    const same = async () => {
      expect(await db(async (c) => (await c.reviewRequest.findFirst({ where: { orderId: far } })).scheduledFor.toISOString())).toBe(planned.toISOString())
      expect(await requestsOf(never)).toEqual([{ status: 'SKIPPED', providerResponseCode: 'SKIPPED_BY_HAND' }])
    }
    const byHand = async (args: Record<string, unknown>, approvalId?: string, who = claude) => {
      const asked = await call('set-review-requests', act('put-back', args), who)
      const done = await run('set-review-requests', act('put-back', args), asked.preview, who, approvalId)
      await same()
      return [asked.error ?? '', done.error ?? '']
    }
    for (const back of [[{ requestId: await idOf(far), on: daysAgo(1).toISOString() }], [{ requestId: await idOf(never), on: null }]]) expect((await byHand({ back })).join(' ')).toMatch(/undo-change/)
    // A recorded change, named by hand: nobody tied the request to it. With the tie of another request, or without an approval, the same.
    const changeId = await recorded(blocked.done.change)
    const mine = await approvalOf('set-review-requests')
    expect((await byHand({ changeId }, mine))[1]).toMatch(/undo-change/)
    expect((await byHand({ changeId }))[1]).toMatch(/undo-change/)
    // Of another tool, of the other business, or undone already: there is nothing to put back.
    const other = await recorded(blocked.done.change, OTHER)
    expect((await byHand({ changeId: other }, mine))[0]).toMatch(/no such change/)
    const elsewhere = await db(async (c) => (await c.agentChange.create({ data: { approvalId: mine, toolName: 'update-buyer-chats', via: 'claude', reversibility: 'partial', before: blocked.done.change.before, after: blocked.done.change.after } })).id)
    expect((await byHand({ changeId: elsewhere }, mine))[0]).toMatch(/no such change/)
    await db((c) => c.agentChange.update({ where: { id: changeId }, data: { undoneByApprovalId: mine, undoneAt: new Date() } }))
    expect((await byHand({ changeId }, mine))[0]).toMatch(/undone already/)
    // A change of a rule or of the days holds no orders.
    const days = await doIt('set-review-requests', act('set-days', { days: [{ productType: 'casco', day: 12 }] }))
    expect((await byHand({ changeId: await recorded(days.done.change) }, mine))[0]).toMatch(/not about single orders/)
  })
})
