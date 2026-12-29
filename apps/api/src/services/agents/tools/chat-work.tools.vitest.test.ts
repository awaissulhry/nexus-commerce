/**
 * Messages for Claude — `update-buyer-chats`, `saved-answers`, `set-saved-answer`, `message-settings`, `set-message-settings`: through Claude's own
 * door, the request, the approval and the run, on real SQL (PGlite, production schema and policies). Two businesses. Invented people and words only;
 * nothing can leave the machine.
 */
import { randomUUID } from 'node:crypto'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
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

import { resolveRequest } from '../../agent-fleet/approval-target.js'
import { commitScheduledApproval, decideFleetApproval } from '../../agent-fleet/approval-inbox.service.js'
import { pauseAutoRuns, setNoApproval } from '../claude-trust.service.js'
import { executeTool } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import type { McpPrincipal } from '../../mcp/mcp-auth.js'
import { runToolForClaude } from '../../mcp/mcp-tool-call.js'
import { readWays } from '../../messages/way-switch.js'
import { upsertIncoming } from '../../messages/thread-store.js'

const OTHER = 'test_business_two'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (work: () => Promise<any>): Promise<any> => as(LEGACY_WORKSPACE_ID, work)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => database.client as any
const can = new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)])
const names: Record<string, string> = {}
const people: Record<'boss' | 'hand', string> = { boss: '', hand: '' }
let connection = ''
let n = 0

interface Who { who?: 'boss' | 'hand'; business?: string; rights?: ReadonlySet<string>; scopes?: string[] }
const principal = ({ who = 'hand', business = LEGACY_WORKSPACE_ID, rights = can, scopes = ['nexus.read', 'nexus.write', 'nexus.run'] }: Who = {}) => ({
  kind: 'user', userId: people[who], label: who, permissions: { isOwner: who === 'boss', permissions: rights }, workspace: { workspaceId: business, actorUserId: null, membershipId: null, roleKeys: [] },
  business: { id: business, name: names[business] }, via: 'claude', oauthGrantId: `grant-${who}-${business}`, scopes,
}) as unknown as McpPrincipal
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Out = any
/** Asked for through Claude's own door. */
const ask = async (tool: string, args: Record<string, unknown>, who: Who = {}): Promise<Out> => {
  const listed = getTool(tool)!
  const out = await runToolForClaude(principal(who), listed, listed.readOnly ? args : { ...args, business: names[who.business ?? LEGACY_WORKSPACE_ID] })
  return JSON.parse((out.content as { text: string }[])[0].text)
}
const approval = (id: string) => inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))
const windowCloses = async (id: string): Promise<Out> => {
  await inside(() => db().agentApproval.update({ where: { id }, data: { executeAfter: new Date(Date.now() - 1000) } }))
  return inside(() => commitScheduledApproval(id))
}
const approve = async (id: string, who: 'boss' | 'hand' = 'hand') => {
  expect(await inside(() => decideFleetApproval({ id, decision: 'approve', actor: principal({ who }) as never }))).toMatchObject({ ok: true })
  return windowCloses(id)
}
/** Asked for and run, without a yes ("Claude's changes need no approval" is on). */
const alone = async (tool: string, args: Record<string, unknown>) => {
  const asked = await ask(tool, args)
  expect(asked.status, JSON.stringify(asked)).toBe('runs_by_rule')
  expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: true, status: 'executed' })
  return asked
}
const undo = async (approvalId: string) => alone('undo-change', { approvalId })
const thread = (id: string) => inside(() => db().buyerThread.findUniqueOrThrow({ where: { id } }))

const NAME = 'Giovanna Provola', WORDS = 'Quando arriva il mio pacco segreto'
/** A buyer wrote on eBay. `order`: it is linked to one of theirs. */
async function chat(over: { words?: string; order?: boolean; buyer?: string; business?: string; data?: Record<string, unknown> } = {}) {
  const c = `c-${++n}`
  return as(over.business ?? LEGACY_WORKSPACE_ID, async () => {
    const buyer = over.buyer ?? `rider_${n}`
    const order = over.order ? await newOrder({ buyer }) : null
    const { threadId } = await upsertIncoming({ channel: 'EBAY', threadKey: `ebay:t:${c}`, externalThreadId: c, externalMessageId: `m-${c}`, connectionId: over.business ? null : connection, from: 'BUYER', route: 'EBAY', body: over.words ?? WORDS, at: new Date(Date.now() - 60_000), buyerName: NAME, replyTo: buyer, orderNumber: order?.channelOrderId })
    if (over.data) await db().buyerThread.update({ where: { id: threadId }, data: over.data })
    return { id: threadId as string, order: order as { id: string; channelOrderId: string } | null, buyer }
  })
}
const again = (one: { id: string; buyer: string }, words = 'Ancora io') => inside(async () => { const t = await db().buyerThread.findUniqueOrThrow({ where: { id: one.id } }); return upsertIncoming({ channel: 'EBAY', threadKey: t.threadKey, externalThreadId: t.externalThreadId, externalMessageId: `m-again-${++n}`, connectionId: connection, from: 'BUYER', route: 'EBAY', body: words, at: new Date(), buyerName: NAME, replyTo: one.buyer }) })
async function newOrder({ buyer, ...over }: { buyer: string } & Record<string, unknown>) {
  return db().order.create({ data: {
    channel: 'EBAY', channelOrderId: `T-${++n}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: NAME, customerEmail: 'none', shippingAddress: { countryCode: 'IT' }, ebayMetadata: { buyer: { username: buyer } },
    items: { create: [{ sku: 'boot-42', productId: 'boot-42', quantity: 1, price: '20.00' }] }, ...over,
  } })
}
const wantsSize = (size: string) => ({ topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size, by: 'RULE' } })

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
  const owner = await db().role.create({ data: { key: 'OWNER', name: 'Owner', isSystem: true, permissions: [] } })
  const all = await db().role.create({ data: { key: `ALL_${randomUUID().slice(0, 8)}`, name: 'Everything', isSystem: false, permissions: [...can] } })
  for (const [who, role, name] of [['boss', owner, 'Bruna Capo'], ['hand', all, 'Luca Mano']] as const) {
    people[who] = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: name } })).id
    await db().userRole.create({ data: { userId: people[who], roleId: role.id } })
    for (const workspaceId of [LEGACY_WORKSPACE_ID, OTHER]) {
      const membership = await db().workspaceMembership.create({ data: { workspaceId, userId: people[who], status: 'active' } })
      await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
    }
  }
  for (const id of [LEGACY_WORKSPACE_ID, OTHER]) names[id] = (await db().workspace.findUniqueOrThrow({ where: { id } })).name
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, authStatus: 'connected', grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'] } })).id
    await db().product.create({ data: { id: 'boot', sku: 'boot', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const size of ['42', '43']) await db().product.create({ data: { id: `boot-${size}`, sku: `boot-${size}`, name: `Stivale ${size}`, basePrice: '1', parentId: 'boot', variantAttributes: { Taglia: size } } })
  })
}, 180_000)
afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; vi.unstubAllGlobals(); vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  for (const name of ['NEXUS_ENABLE_MESSAGES', 'NEXUS_MESSAGES_LIVE_ROUTES', 'NEXUS_ENABLE_EBAY_MESSAGING', 'NEXUS_ENABLE_AMAZON_MESSAGING', 'NEXUS_ENABLE_OUTBOUND_EMAILS', 'RESEND_API_KEY', 'NEXUS_MESSAGES_SENDING', 'NEXUS_AI_KILL_SWITCH']) vi.stubEnv(name, '')
  vi.stubEnv('NEXUS_OAUTH_ISSUER', 'https://web.example.test')
  await inside(async () => {
    for (const table of ['agentAutonomy', 'agentTool', 'messageSettings', 'messageRule', 'messageTemplate']) await db()[table].deleteMany({})
    await db().agentApproval.updateMany({ where: { status: { in: ['pending', 'scheduled'] } }, data: { status: 'rejected', decisionVia: null } })
    await setNoApproval({ userId: people.hand, label: 'hand', canManage: true }, { noApproval: true })
  })
})

describe('update-buyer-chats', () => {
  it('🔴 many chats are done at once; one where the buyer wants another size stays, with the reason; no word and no name of a buyer is kept anywhere', async () => {
    const [plain, wants] = [await chat({ order: true }), await chat({ order: true, data: wantsSize('43') })]
    const asked = await alone('update-buyer-chats', { action: 'done', chatIds: [plain.id, wants.id] })
    expect(asked.preview).toMatchObject({
      does: 'done', to: 'Done', totals: { chats: 1, chatsLeftOut: 1 }, changes: { state: { from: 'To answer', to: 'Done' } }, chats: [{ chatId: plain.id, order: plain.order!.channelOrderId, channel: 'eBay' }],
      leftOut: [{ orderId: wants.order!.id, order: wants.order!.channelOrderId, why: 'Wants size 43' }], warnings: ['One of these buyers wrote last and got no answer. The chat is closed without one.'],
    })
    expect(asked.preview.summary).toContain('Nothing goes to a buyer.')
    expect(await thread(plain.id)).toMatchObject({ state: 'DONE', doneBy: people.hand })
    expect(await thread(wants.id)).toMatchObject({ state: 'TO_ANSWER' })
    const kept = JSON.stringify(await inside(async () => [await db().agentApproval.findMany({}), await db().agentRun.findMany({}), await db().agentChange.findMany({}), await db().auditLog.findMany({})]))
    for (const word of [NAME, 'Provola', WORDS, 'segreto', plain.buyer]) expect(kept, word).not.toContain(word)
    // The row of Approvals names the chat, not the buyer.
    const args = { action: 'done', chatIds: [plain.id, wants.id] }
    expect(resolveRequest('update-buyer-chats', args, asked.preview, { masterCurrency: 'EUR' })).toMatchObject({ channel: 'EBAY', target: { name: `Chat of order ${plain.order!.channelOrderId}`, count: 1, href: `/messages?view=all&chat=${plain.id}` }, changes: expect.arrayContaining([expect.objectContaining({ label: `Left out · ${wants.order!.channelOrderId}`, to: 'Wants size 43' }), { label: 'State', from: 'To answer', to: 'Done' }]) })
  })

  it('🔴 the chat with a wish goes along only when it is named, and then a person decides, also with the switch on', async () => {
    const wants = await chat({ order: true, data: wantsSize('43') })
    const refused = await ask('update-buyer-chats', { action: 'nothing-to-do', chatIds: [wants.id] })
    expect(refused.error).toContain(`${wants.order!.channelOrderId}: Wants size 43. A person must look first.`)
    expect(refused.error).toContain('takeAlong')
    const asked = await ask('update-buyer-chats', { action: 'nothing-to-do', chatIds: [wants.id], takeAlong: [wants.id] })
    expect(asked).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ orderId: wants.order!.id, why: 'Wants size 43' }] } })
    expect(await approve(asked.approvalId)).toMatchObject({ ok: true })
    expect(await thread(wants.id)).toMatchObject({ state: 'DONE', doneAs: 'NOTHING_TO_DO' })
    expect((await ask('update-buyer-chats', { action: 'done', chatIds: [wants.id], takeAlong: ['another'] })).error).toContain('takeAlong names only ids of chatIds')
  })

  it('🔴 a buyer who writes before it runs keeps their chat open; the others are done', async () => {
    const [quiet, writes] = [await chat(), await chat()]
    const asked = await ask('update-buyer-chats', { action: 'done', chatIds: [quiet.id, writes.id] })
    await again(writes)
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: true })
    expect([(await thread(quiet.id)).state, (await thread(writes.id)).state]).toEqual(['DONE', 'TO_ANSWER'])
    // Alone: nothing is left to do, and it says why.
    const one = await ask('update-buyer-chats', { action: 'later', chatIds: [writes.id], until: new Date(Date.now() + 3_600_000).toISOString() })
    await again(writes)
    expect(await windowCloses(one.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('The buyer wrote again') })
    expect(await thread(writes.id)).toMatchObject({ snoozedUntil: null })
  })

  it('🔴 undo puts back the chats that still stand as it left them, and never over a new message', async () => {
    const [first, second] = [await chat(), await chat()]
    const asked = await alone('update-buyer-chats', { action: 'done', chatIds: [first.id, second.id] })
    await again(second)
    await undo(asked.approvalId)
    expect(await thread(first.id)).toMatchObject({ state: 'TO_ANSWER', doneAt: null, unread: 1 })
    expect(await thread(second.id)).toMatchObject({ state: 'TO_ANSWER', unread: 1 })
    expect((await thread(second.id)).version).toBeGreaterThan(0)
    // Nothing stands as it was left any more: refused in words.
    const more = await alone('update-buyer-chats', { action: 'done', chatIds: [first.id] })
    await again(first)
    expect((await ask('undo-change', { approvalId: more.approvalId })).error).toContain('Not undone')
  })

  it('later: a day means 09:00 on the clock of the business; what is over, too far or no day is refused; open wakes it', async () => {
    const one = await chat()
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
    const asked = await alone('update-buyer-chats', { action: 'later', chatIds: [one.id], until: day })
    expect(asked.preview.to).toMatch(/09:00 \(.+\)$/)
    // A chat that waits for an answer sooner than that says it.
    expect(asked.preview.warnings).toEqual(['One buyer has to be answered before that time: the answer would be late.'])
    const { snoozedUntil } = await thread(one.id)
    expect(new Intl.DateTimeFormat('en-GB', { timeZone: /\((.+)\)$/.exec(asked.preview.to)![1], hour: '2-digit', minute: '2-digit' }).format(snoozedUntil)).toBe('09:00')
    for (const until of ['2020-01-01', '2099-01-01', 'next monday']) expect((await ask('update-buyer-chats', { action: 'later', chatIds: [one.id], until })).error, until).toMatch(/Nothing was queued/)
    await alone('update-buyer-chats', { action: 'open', chatIds: [one.id] })
    expect(await thread(one.id)).toMatchObject({ snoozedUntil: null, state: 'TO_ANSWER' })
  })

  it('who answers: by name or id; somebody who is not in the team is refused, and the team is named', async () => {
    const one = await chat()
    await alone('update-buyer-chats', { action: 'assign', chatIds: [one.id], person: 'bruna capo' })
    expect(await thread(one.id)).toMatchObject({ assignedToUserId: people.boss })
    expect((await ask('update-buyer-chats', { action: 'assign', chatIds: [one.id], person: 'Nobody Known' })).error).toContain(`Luca Mano (${people.hand})`)
    await alone('update-buyer-chats', { action: 'assign', chatIds: [one.id], person: 'nobody' })
    expect(await thread(one.id)).toMatchObject({ assignedToUserId: null })
  })

  it('🔴 the topic "Wants to cancel" is the warning at the parcel: a person decides before it goes away', async () => {
    const one = await chat({ order: true, data: { topic: 'CANCEL' } })
    const asked = await ask('update-buyer-chats', { action: 'topic', chatIds: [one.id], topic: 'THANKS' })
    expect(asked).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ order: one.order!.channelOrderId, why: 'Wants to cancel' }] } })
    await alone('update-buyer-chats', { action: 'topic', chatIds: [(await chat()).id], topic: 'QUESTION' })
  })

  it('🔴 a link: an order of this buyer goes on, one that Nexus does not know as theirs waits for a person, one of another channel is refused; undo', async () => {
    const one = await chat()
    const own = await inside(() => newOrder({ buyer: one.buyer })), strange = await inside(() => newOrder({ buyer: 'somebody_else' })), shop = await inside(() => newOrder({ buyer: 'x', channel: 'SHOPIFY' }))
    expect((await ask('update-buyer-chats', { action: 'link-order', chatIds: [one.id], orderId: shop.channelOrderId })).error).toContain('eBay has no such order here')
    expect(await ask('update-buyer-chats', { action: 'link-order', chatIds: [one.id], orderId: strange.channelOrderId })).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ why: expect.stringContaining('look whose it is') }] } })
    const asked = await alone('update-buyer-chats', { action: 'link-order', chatIds: [one.id], orderId: own.channelOrderId })
    expect(asked.preview).toMatchObject({ order: { id: own.id }, changes: { order: { from: 'No order', to: own.channelOrderId } } })
    expect(await thread(one.id)).toMatchObject({ orderId: own.id, orderBasis: 'PERSON' })
    await undo(asked.approvalId)
    expect(await thread(one.id)).toMatchObject({ orderId: null })
  })

  it('🔴 the size a buyer wants: the warning comes at once, and goes away only with a person; it never stands on words that came later; undo', async () => {
    const one = await chat({ order: true, words: 'Vorrei cambiare' })
    await alone('update-buyer-chats', { action: 'size', chatIds: [one.id], wants: 'other-size', size: '43' })
    expect((await thread(one.id)).sizeAnswer).toMatchObject({ kind: 'OTHER', size: '43', by: 'PERSON' })
    expect((await ask('update-buyer-chats', { action: 'size', chatIds: [one.id], wants: 'other-size', size: '99' })).error).toBe('This product does not have that size.')
    const away = await ask('update-buyer-chats', { action: 'size', chatIds: [one.id], wants: 'right-size' })
    expect(away).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ order: one.order!.channelOrderId, why: 'Wants size 43' }] } })
    const late = await chat({ order: true, words: 'Vorrei cambiare' })
    const old = await ask('update-buyer-chats', { action: 'size', chatIds: [late.id], wants: 'other-size', size: '43' })
    await again(late, 'Ho sbagliato, va bene')
    expect(await windowCloses(old.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('The buyer wrote again') })
    expect((await thread(late.id)).sizeAnswer).toBeNull()
  })

  it('undo of a size takes the warning away again, so a person decides it', async () => {
    const one = await chat({ order: true, words: 'Vorrei cambiare' })
    const asked = await alone('update-buyer-chats', { action: 'size', chatIds: [one.id], wants: 'other-size', size: '43' })
    const back = await ask('undo-change', { approvalId: asked.approvalId })
    expect(back).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ why: 'Wants size 43' }] } })
    expect(await approve(back.approvalId)).toMatchObject({ ok: true })
    expect((await thread(one.id)).sizeAnswer).toBeNull()
  })

  it('🔴 a put-back written by hand never runs: not with content of its own, and not with a recorded change either', async () => {
    const one = await chat(), cancel = await chat({ order: true, data: { topic: 'CANCEL' } })
    const strange = await inside(() => newOrder({ buyer: 'somebody_else' }))
    const byHand = async (args: Record<string, unknown>) => {
      const asked = await ask('update-buyer-chats', { action: 'put-back', ...args })
      if (asked.approvalId) await windowCloses(asked.approvalId)
      expect(await thread(one.id), JSON.stringify(args)).toMatchObject({ orderId: null })
      expect(await thread(cancel.id), JSON.stringify(args)).toMatchObject({ topic: 'CANCEL', state: 'TO_ANSWER' })
      return asked
    }
    // Content of its own: the order of a stranger, or a warning that goes away.
    for (const [id, was, is] of [[one.id, { orderId: strange.id }, { orderId: null }], [cancel.id, { topic: 'THANKS' }, { topic: 'CANCEL' }], [cancel.id, { state: 'DONE' }, { state: 'TO_ANSWER' }]] as const) {
      expect((await byHand({ chatIds: [id], back: [{ chatId: id, was, is }] })).error).toMatch(/Nothing was queued/)
    }
    expect((await byHand({ chatIds: [one.id] })).error).toContain('undo-change')
    // A change that is recorded: only undo-change ties a request to it, so a call by hand stops at the run.
    const linked = await chat(), own = await inside(() => newOrder({ buyer: linked.buyer }))
    const { approvalId } = await alone('update-buyer-chats', { action: 'link-order', chatIds: [linked.id], orderId: own.id })
    const { id: changeId } = await inside(() => db().agentChange.findFirstOrThrow({ where: { approvalId } }))
    const named = await ask('update-buyer-chats', { action: 'put-back', chatIds: [linked.id], changeId })
    expect(await windowCloses(named.approvalId)).toMatchObject({ ok: false, error: expect.stringContaining('undo-change') })
    expect(await thread(linked.id)).toMatchObject({ orderId: own.id })
    // As a step of a plan, the same.
    const plan = await ask('submit-change-plan', { title: 'Back', steps: [{ tool: 'update-buyer-chats', args: { action: 'put-back', chatIds: [linked.id], changeId } }] })
    await windowCloses(plan.approvalId)
    const { runPlan } = await import('../change-plan.service.js')
    await inside(() => runPlan(plan.approvalId))
    expect(await inside(() => db().agentPlanStep.findMany({ where: { approvalId: plan.approvalId } }))).toMatchObject([{ status: 'skipped', reason: expect.stringContaining('undo-change') }])
    expect(await thread(linked.id)).toMatchObject({ orderId: own.id })
    // The chats of the request are the chats of the change; without an approval nothing runs.
    expect((await ask('update-buyer-chats', { action: 'put-back', chatIds: [one.id], changeId })).error).toContain('other chats')
    expect((await inside(() => executeTool(principal() as never, 'update-buyer-chats', { action: 'put-back', chatIds: [linked.id], changeId }))).raw).toMatchObject({ ok: false, error: expect.stringContaining('undo-change') })
    // Its real undo works, once.
    const back = await undo(approvalId)
    expect(await thread(linked.id)).toMatchObject({ orderId: null })
    expect(back.preview).toMatchObject({ does: 'put-back' })
    expect((await ask('update-buyer-chats', { action: 'put-back', chatIds: [linked.id], changeId })).error).toContain('undone already')
  })

  it('🔴 a put-back takes nothing from a change of another tool or of the other business', async () => {
    const one = await chat(), theirs = await chat({ business: OTHER })
    const answer = await alone('set-saved-answer', { action: 'create', name: 'Another tool', texts: { en: 'Words' } })
    const here = await inside(() => db().agentChange.findFirstOrThrow({ where: { approvalId: answer.approvalId } }))
    const there = await as(OTHER, async () => {
      const run = await db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done' } })
      const { id: approvalId } = await db().agentApproval.create({ data: { agentRunId: run.id, toolName: 'update-buyer-chats', riskTier: 'low', args: {}, preview: {}, status: 'executed' } })
      return db().agentChange.create({ data: { approvalId, toolName: 'update-buyer-chats', via: 'claude', reversibility: 'partial', before: { chats: [{ chatId: one.id, topic: 'THANKS' }] }, after: { chats: [{ chatId: one.id, topic: null }] } } })
    }) as { id: string }
    for (const changeId of [here.id, there.id, 'no-such-change']) expect((await ask('update-buyer-chats', { action: 'put-back', chatIds: [one.id], changeId })).error, changeId).toContain('no such change')
    expect((await ask('undo-change', { changeId: there.id })).error).toContain('Change not found')
    expect((await thread(one.id)).topic).not.toBe('THANKS')
    expect(theirs.id).toBeTruthy()
  })

  it('🔴 also an undo gives a chat no order that Nexus does not know as one of its buyer, without a person', async () => {
    // The chat stood at an order that somebody, or the channel, linked: nothing shows that it is this buyer's.
    const one = await chat(), strange = await inside(() => newOrder({ buyer: 'somebody_else' }))
    await inside(() => db().buyerThread.update({ where: { id: one.id }, data: { orderId: strange.id, orderBasis: 'NUMBER' } }))
    const away = await alone('update-buyer-chats', { action: 'link-order', chatIds: [one.id], orderId: null })
    const back = await ask('undo-change', { approvalId: away.approvalId })
    expect(back).toMatchObject({ status: 'waiting_for_approval', preview: { askFirst: [{ why: expect.stringContaining('look whose it is') }] } })
    expect(await thread(one.id)).toMatchObject({ orderId: null })
    expect(await approve(back.approvalId)).toMatchObject({ ok: true })
    expect(await thread(one.id)).toMatchObject({ orderId: strange.id })
  })

  it('🔴 a chat of the other business is not here, from both sides; without the right to answer nothing is asked for', async () => {
    const [mine, theirs] = [await chat(), await chat({ business: OTHER })]
    expect((await ask('update-buyer-chats', { action: 'done', chatIds: [theirs.id] })).error).toContain('This chat is not here')
    expect((await ask('update-buyer-chats', { action: 'done', chatIds: [mine.id] }, { business: OTHER })).error).toContain('This chat is not here')
    const both = await alone('update-buyer-chats', { action: 'read', chatIds: [mine.id, theirs.id] })
    expect(both.preview).toMatchObject({ totals: { chats: 1, chatsNotChanged: 1 } })
    expect(((await as(OTHER, () => db().buyerThread.findUniqueOrThrow({ where: { id: theirs.id } }))) as Out).unread).toBe(1)
    expect((await ask('update-buyer-chats', { action: 'done', chatIds: [mine.id] }, { rights: new Set([FEATURES.aiRun, FEATURES.aiView, FEATURES.messagesView]) })).error).toContain('messages.send')
  })

  it('after words of a buyer: only an answer that can let a parcel go waits for a person', () => {
    const waits = getTool('update-buyer-chats')!.afterOutsideWords as (args: Record<string, unknown>) => boolean
    expect([{ action: 'size', wants: 'right-size' }, { action: 'size', wants: 'not-about-size' }, { action: 'size', wants: 'other-size' }, { action: 'done' }, { action: 'later' }].map(waits)).toEqual([true, true, false, false, false])
  })
})

describe('saved answers', () => {
  const texts = { it: 'Buongiorno {first name}, il pacco parte oggi.', en: 'Hello {first name}, your parcel leaves today.' }
  const make = async (over: Record<string, unknown> = {}) => { await alone('set-saved-answer', { action: 'create', name: 'Leaves today', topic: 'DELIVERY', shortWord: '/today', texts, translatedFrom: 'en', ...over }); return inside(() => db().messageTemplate.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' } })) }

  it('made in several languages, found by its words, read whole; the languages that are missing are named', async () => {
    const asked = await ask('set-saved-answer', { action: 'create', name: 'Leaves today', texts })
    expect(asked.preview).toMatchObject({ summary: 'A new saved answer "Leaves today" in Italian and English. Nothing is sent by this.', warnings: ['No words in German, French and Spanish: buyers who read them cannot be answered with it.'] })
    const row = await make()
    expect(row).toMatchObject({ topic: 'DELIVERY', shortcut: 'today', createdBy: people.hand, texts: { it: { by: 'AI' } } })
    const list = await ask('saved-answers', { search: 'pacco parte', language: 'it' })
    expect(list).toMatchObject({ total: 1, nextCursor: null, answers: [{ answerId: row.id, shortWord: '/today', languages: ['it', 'en'], missingLanguages: ['de', 'fr', 'es'], text: { language: 'it', words: texts.it }, english: texts.en }] })
    expect((await ask('saved-answers', { answerId: row.id })).texts).toMatchObject({ it: { words: texts.it, writtenBy: 'an AI' }, en: { words: texts.en } })
    expect(await ask('saved-answers', { topic: 'SIZE' })).toMatchObject({ total: 0, words: 'No saved answer fits. Look without the filters.' })
  })

  it('new English words make the Italian old, and the tool says it; undo brings every word back', async () => {
    const row = await make()
    const asked = await alone('set-saved-answer', { action: 'change', answerId: row.id, texts: { en: 'Hello {first name}, it leaves tomorrow.', de: 'Hallo {first name}, morgen.' } })
    expect(asked.preview).toMatchObject({ changes: { 'text in English': { from: texts.en, to: 'Hello {first name}, it leaves tomorrow.' }, 'text in German': { from: null } }, warnings: [expect.stringContaining('French and Spanish'), expect.stringContaining('Italian: the words it was translated from have changed')] })
    expect((await ask('saved-answers', { answerId: row.id })).oldLanguages).toEqual(['it'])
    await undo(asked.approvalId)
    expect((await ask('saved-answers', { answerId: row.id })).texts).toMatchObject({ it: { words: texts.it }, en: { words: texts.en } })
    expect(Object.keys((await ask('saved-answers', { answerId: row.id })).texts)).toEqual(['it', 'en'])
  })

  it('🔴 somebody changed it on the page in the meantime: the old request is refused; a name that is taken too', async () => {
    const row = await make()
    const asked = await ask('set-saved-answer', { action: 'change', answerId: row.id, name: 'Leaves tomorrow' })
    await inside(() => db().messageTemplate.update({ where: { id: row.id }, data: { version: { increment: 1 } } }))
    expect(await windowCloses(asked.approvalId)).toMatchObject({ ok: false })
    expect(await inside(() => db().messageTemplate.findUniqueOrThrow({ where: { id: row.id } }))).toMatchObject({ name: 'Leaves today' })
    expect((await ask('set-saved-answer', { action: 'create', name: 'Leaves today', texts })).error).toBe('Another one has this name already.')
  })

  it('deleted, and brought back by its undo', async () => {
    const row = await make()
    const asked = await alone('set-saved-answer', { action: 'delete', answerId: row.id })
    expect(await ask('saved-answers', {})).toMatchObject({ total: 0 })
    expect((await ask('set-saved-answer', { action: 'change', answerId: row.id, name: 'X' })).error).toContain('not here any more')
    await undo(asked.approvalId)
    expect(await ask('saved-answers', {})).toMatchObject({ total: 1 })
  })

  it('🔴 its words go to many buyers: a number of an order, an address or a key of one is refused; a channel that would refuse it is named', async () => {
    const order = await inside(() => newOrder({ buyer: 'x', channelOrderId: '12-34567-89012', customerEmail: 'secret.buyer@example.test' }))
    for (const words of [`Your order ${order.channelOrderId} is here.`, 'Write to secret.buyer@example.test please.']) {
      const { error } = await ask('set-saved-answer', { action: 'create', name: 'Leak', texts: { en: words } })
      expect(error, words).toMatch(/Nothing was queued/)
      expect(error).not.toContain('secret.buyer')
    }
    expect((await ask('set-saved-answer', { action: 'create', name: 'Link', texts: { en: 'Look at https://shop.example.test please.' } })).preview.warnings[0]).toMatch(/^Amazon would refuse this answer/)
  })

  it('🔴 two businesses, and the right to manage messages', async () => {
    const row = await make()
    expect(await ask('saved-answers', {}, { business: OTHER })).toMatchObject({ total: 0 })
    expect((await ask('saved-answers', { answerId: row.id }, { business: OTHER })).error).toContain('not here')
    expect((await ask('set-saved-answer', { action: 'delete', answerId: row.id }, { business: OTHER })).error).toContain('not here')
    expect((await ask('set-saved-answer', { action: 'delete', answerId: row.id }, { rights: new Set([FEATURES.aiRun, FEATURES.aiView, FEATURES.messagesView, FEATURES.messagesSend]) })).error).toContain('messages.manage')
  })

  it('pages: the cursor goes on where it was, and one of other filters is refused', async () => {
    await inside(async () => { for (const i of [1, 2, 3]) await db().messageTemplate.create({ data: { name: `Answer ${i}`, texts: { en: { text: `Words ${i}` } } } }) })
    const first = await ask('saved-answers', { limit: 2 })
    expect([first.count, first.total]).toEqual([2, 3])
    const second = await ask('saved-answers', { limit: 2, cursor: first.nextCursor })
    expect([...first.answers, ...second.answers].map((one: Out) => one.name)).toEqual(['Answer 1', 'Answer 2', 'Answer 3'])
    expect(second.nextCursor).toBeNull()
    expect((await ask('saved-answers', { limit: 2, topic: 'SIZE', cursor: first.nextCursor })).error).toContain('cursor')
  })
})

describe('the settings of Messages', () => {
  it('reads the channels, the accounts, the people and what is left to do; no address of a mailbox', async () => {
    await inside(() => db().messageSource.create({ data: { kind: 'SHOP_MAIL', label: 'Shop', sourceKey: `mail-${++n}`, address: 'in.secret@mail.example.test', isOn: true, markets: [], lastFailureAt: new Date(), lastFailureWords: 'user unknown: hidden.buyer@example.test' } }))
    const out = await ask('message-settings', {})
    expect(out.answersGoOut).toContainEqual(expect.objectContaining({ channel: 'EBAY', on: false, words: expect.stringContaining('Nothing you write in a chat goes to the buyer') }))
    expect(out.people).toContainEqual({ id: people.hand, name: 'Luca Mano', you: 'the person you work for' })
    expect(out.accounts.find((one: Out) => one.account === 'Shop')).toMatchObject({ health: { is: 'broken' }, why: expect.stringContaining('user unknown: (an address)') })
    expect(out.leftToSetUp.length).toBeGreaterThan(0)
    expect(JSON.stringify(out)).not.toMatch(/in\.secret|hidden\.buyer/)
    await inside(() => db().messageSource.deleteMany({}))
  })

  it('goals, who answers and the signature: from → to, the clocks that run are set again, and undo', async () => {
    const one = await chat()
    const until = (await thread(one.id)).answerBy.getTime()
    const asked = await alone('set-message-settings', { action: 'settings', goals: { EBAY: 12 }, whoAnswers: [{ topic: 'SIZE', person: 'Bruna Capo' }, { topic: 'ALL', person: people.hand }], signature: 'Your test shop', signatureOn: true })
    expect(asked.preview.changes).toEqual({
      'reply goal on eBay': { from: 'none (24 h)', to: '12 h' }, 'who answers: Size': { from: 'Nobody', to: 'Bruna Capo' }, 'who answers: All other chats': { from: 'Nobody', to: 'Luca Mano' }, signature: { from: null, to: 'Your test shop' }, 'signature under e-mails': { from: 'Off', to: 'On' },
    })
    expect((await thread(one.id)).answerBy.getTime()).toBe(until - 12 * 3_600_000)
    expect(await ask('message-settings', {})).toMatchObject({ replyGoals: { hoursPerChannel: { EBAY: 12 } }, whoAnswers: [{ topic: 'SIZE', name: 'Bruna Capo' }, { topic: 'ALL', name: 'Luca Mano' }], signature: { on: true, text: 'Your test shop' } })
    await undo(asked.approvalId)
    expect(await ask('message-settings', {})).toMatchObject({ replyGoals: { hoursPerChannel: {} }, whoAnswers: [], signature: { on: false, text: null } })
    for (const [args, words] of [[{}, 'Say what changes'], [{ goals: { EBAY: null } }, 'Nothing is changed'], [{ signatureOn: true }, 'no signature yet'], [{ signature: 'Write us, get a gift for a 5 star review' }, 'cannot stand under an e-mail'], [{ whoAnswers: [{ topic: 'SIZE', person: 'Nobody Known' }] }, 'not in the team'], [{ channel: 'EBAY', goals: { EBAY: 3 } }, 'channel belongs to']] as const) {
      expect((await ask('set-message-settings', { action: 'settings', ...args })).error, words).toContain(words)
    }
  })

  const on = async () => (await inside(readWays)).ways.find((way: Out) => way.way === 'EBAY')!.isOn
  const letGo = () => inside(async () => { const { switchWay } = await import('../../messages/way-switch.js'); await switchWay('EBAY', { on: true, readAt: new Date().toISOString() }, { actor: people.boss, isOwner: true }) })

  it('🔴 a channel goes On only with an owner’s approval: the switch does not run it, a person who is no owner cannot, a plan waits too', async () => {
    const asked = await ask('set-message-settings', { action: 'channel-on', channel: 'EBAY' })
    expect(asked).toMatchObject({ status: 'waiting_for_approval', preview: { channel: 'EBAY', changes: { 'answers from Nexus go out': { from: 'Off', to: 'On' } }, warnings: expect.arrayContaining(['Only an owner can approve this.']) } })
    // Everything the page's window says.
    const { readWayAsk } = await import('../../messages/way-switch.js')
    const window = await inside(() => readWayAsk('EBAY'))
    expect(asked.preview.startsNow).toEqual(window.starts.map((line: Out) => line.words))
    expect(asked.preview.staysAsItIs).toEqual(window.stays.map((line: Out) => line.words))
    const row = resolveRequest('set-message-settings', {}, asked.preview, { masterCurrency: 'EUR' })
    expect(row).toMatchObject({ channel: 'EBAY', target: { name: 'Messages › Settings' } })
    expect(row.changes.filter((line) => line.label === 'Starts with it').map((line) => line.to)).toEqual(asked.preview.startsNow)
    expect((await ask('submit-change-plan', { title: 'On', steps: [{ tool: 'set-message-settings', args: { action: 'channel-on', channel: 'EBAY' } }] })).status).toBe('waiting_for_approval')

    // Refused at the press, and once more by the tool itself, whoever let it through; without an approval it never runs.
    expect(await inside(() => decideFleetApproval({ id: asked.approvalId, decision: 'approve', actor: principal({ who: 'hand' }) as never }))).toMatchObject({ ok: false, error: expect.stringContaining('Only an owner') })
    const run = async (who: 'boss' | 'hand', options: object) => (await inside(() => executeTool(principal({ who }) as never, 'set-message-settings', { action: 'channel-on', channel: 'EBAY' }, options))).raw
    const yes = { approvalId: asked.approvalId, approvedPreview: asked.preview, approvedByPerson: true }
    expect(await run('hand', yes)).toMatchObject({ ok: false, error: expect.stringContaining('Only an owner can let answers go to buyers') })
    for (const missing of [{}, { ...yes, approvedByPerson: false }, { ...yes, approvalId: undefined }]) expect(await run('boss', missing)).toMatchObject({ ok: false, error: expect.stringContaining('A person has to approve this') })
    expect(await on()).toBe(false)
    expect(await approve(asked.approvalId, 'boss')).toMatchObject({ ok: true })
    expect(await on()).toBe(true)
    expect((await ask('set-message-settings', { action: 'channel-on', channel: 'EBAY' })).error).toContain('already')
  })

  it('🔴 what the owner read must still be true: another message that goes by itself since then refuses the run; a changed count does not', async () => {
    const asked = await ask('set-message-settings', { action: 'channel-on', channel: 'EBAY' })
    await chat({ order: true })
    await inside(async () => {
      const now = new Date(Date.now() - 1000)
      await db().messageSettings.create({ data: { automation: 'SEND', automationSetAt: now, sendYesAt: now } })
      await db().messageRule.create({ data: { kind: 'ORDER_RECEIVED', name: 'Order came in', isOn: true, channels: ['EBAY'], sendYesAt: now } })
    })
    expect(await approve(asked.approvalId, 'boss')).toMatchObject({ ok: false })
    expect(await on()).toBe(false)
    const fresh = await ask('set-message-settings', { action: 'channel-on', channel: 'EBAY' })
    expect(fresh.preview.warnings.join(' ')).toContain('“Order came in” goes to buyers without a press')
    // A draft more: a number moved, nothing that goes by itself.
    await inside(() => db().buyerMessage.create({ data: { direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'it', body: 'Bozza', status: 'DRAFT', via: 'app' } }))
    expect(await approve(fresh.approvalId, 'boss')).toMatchObject({ ok: true })
    expect(await on()).toBe(true)
  })

  it('🔴 Off is a brake: it runs at once, also while Claude is paused and without the right to run; what waited is a draft again', async () => {
    await letGo()
    const one = await chat()
    const waits = await inside(() => db().buyerMessage.create({ data: { threadId: one.id, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'it', body: 'Oggi parte', status: 'QUEUED', via: 'app', sendAfter: new Date(Date.now() + 60_000) } }))
    await inside(() => pauseAutoRuns({ userId: people.hand, label: 'hand', canManage: true }, 'test'))
    const out = await ask('set-message-settings', { action: 'channel-off', channel: 'EBAY' }, { scopes: ['nexus.read', 'nexus.write'] })
    expect(out).toMatchObject({ channel: 'EBAY', on: false, becameDrafts: 1, words: expect.stringContaining('Only an owner can switch it on again') })
    expect(await on()).toBe(false)
    expect((await inside(() => db().buyerMessage.findUniqueOrThrow({ where: { id: waits.id } }))).status).toBe('DRAFT')
    expect(await inside(() => db().auditLog.findFirst({ where: { action: 'message-way.off' } }))).toMatchObject({ userId: people.hand })
    // Together with another setting it is no brake, and it is refused before anything happens.
    expect((await ask('set-message-settings', { action: 'channel-off', channel: 'EBAY', signature: 'x' })).error).toContain('Switch the channel alone')
    expect((await ask('set-message-settings', { action: 'channel-off', channel: 'EBAY' }, { rights: new Set([FEATURES.aiRun, FEATURES.aiView, FEATURES.messagesView, FEATURES.messagesSend]) })).error).toContain('messages.manage')
  })

  it('🔴 the switch of one business opens nothing in the other', async () => {
    await letGo()
    expect((await ask('message-settings', {}, { business: OTHER })).answersGoOut.filter((way: Out) => way.on)).toEqual([])
    expect((await ask('set-message-settings', { action: 'channel-on', channel: 'EBAY' }, { business: OTHER })).error).toContain('No account of eBay is connected')
    await ask('set-message-settings', { action: 'channel-off', channel: 'EBAY' }, { business: OTHER })
    expect(await on()).toBe(true)
  })
})
