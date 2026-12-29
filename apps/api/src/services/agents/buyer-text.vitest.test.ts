/**
 * Round 36 — a chat that was cleaned leaves none of our words to the buyer in the records of the requests that carried them.
 *
 * On a real PostgreSQL with the production schema and business policies (PGlite), with two businesses: an executed answer, one that
 * waits, a plan with an answer beside another change, the run of before this release, the change record, the taught example. The
 * cleaning is called where it is in life: the nightly clean, "forget this buyer", a chat deleted for good. Invented data only.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, agentPlanQueue: null, buyerMessageSendQueue: {},
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))

import { deleteForGood, eraseBuyer, purgeDue, upsertIncoming } from '../messages/thread-store.js'
import { threadKeys } from '../messages/thread-rules.js'
import { BUYER_TEXT_ARGS, CLEANED, CLEANED_REASON, forgetWordsOf, NOT_KEPT, withoutWords } from './buyer-text.js'
import { keptArgs } from './secret-args.js'
import { getTool, listTools } from './tool-registry.js'

const A = LEGACY_WORKSPACE_ID
const B = 'buyer_text_bravo'
const OURS = 'Your knee pads are on the way again, sorry for the swelling.'
const inside = <T>(work: () => Promise<T>, workspaceId = A) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
let n = 0

/** A chat of a shop order, with its order. */
const chat = (workspaceId = A) => inside(async () => {
  const email = `buyer-${++n}@example.test`
  const order = await db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: `T-${randomUUID().slice(0, 8)}`, status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: email, shippingAddress: {} } as never })
  const { threadId } = await upsertIncoming({ channel: 'SHOPIFY', threadKey: threadKeys.order(order.id), externalMessageId: `m-${n}`, from: 'BUYER', route: 'EMAIL', body: 'Where is it?', at: new Date(Date.now() - 86_400_000), buyerName: 'Test Buyer', replyTo: email } as never)
  await db().buyerThread.update({ where: { id: threadId }, data: { orderId: order.id } })
  return { threadId, orderId: order.id, email }
}, workspaceId)

/** One request with our words, as the door stores it, in this state. */
const request = (tool: string, args: Record<string, unknown>, status = 'executed', workspaceId = A) => inside(async () => {
  const run = await db().agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done', via: 'claude', input: { tool, args } as never } })
  const words = String(args.text ?? args.message ?? args.english ?? '')
  const approval = await db().agentApproval.create({ data: { agentRunId: run.id, toolName: tool, riskTier: 'high', status, args: args as never, preview: (words ? { ...args, summary: `Sends "${words}"`, checks: [{ ok: true, words }], counts: { messages: 1 } } : args) as never } })
  if (status === 'executed') {
    await db().agentChange.create({ data: { approvalId: approval.id, toolName: tool, via: 'claude', reversibility: 'full', before: { chatId: args.chatId, draft: null } as never, after: { chatId: args.chatId, draft: words } as never, undoTool: tool, undoArgs: { chatId: args.chatId, text: words } as never } })
    await db().agentExemplar.create({ data: { charterKey: 'claude', label: 'accepted', situation: { toolName: tool, preview: args } as never, proposal: args as never } })
  }
  return { id: approval.id, runId: run.id }
}, workspaceId)
/** Everything that is kept about requests, as one text. */
const kept = (workspaceId = A) => inside(async () => JSON.stringify([await db().agentRun.findMany({}), await db().agentApproval.findMany({}), await db().agentPlanStep.findMany({}), await db().agentChange.findMany({}), await db().agentExemplar.findMany({})]), workspaceId)

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
}, 180_000)
beforeEach(async () => { for (const workspaceId of [A, B]) await inside(async () => { await db().agentRun.deleteMany({}); await db().agentExemplar.deleteMany({}); await db().buyerThread.deleteMany({}) }, workspaceId) })
afterAll(async () => { vi.unstubAllGlobals(); await database?.close() }, 30_000)

describe('🔴 the words go with the chat', () => {
  it('executed: args, preview, change, undo, run and example lose them; which chat, which tool and that it ran stay', async () => {
    const one = await chat()
    const { id } = await request('answer-buyer', { chatId: one.threadId, seenMessageId: 'm', text: OURS, english: OURS, language: 'de' })
    expect(await inside(() => forgetWordsOf([one.threadId]))).toEqual({ requests: 1 })
    expect(await kept()).not.toContain('knee')
    expect(await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))).toMatchObject({
      status: 'executed', toolName: 'answer-buyer', args: { chatId: one.threadId, seenMessageId: 'm', text: CLEANED, language: 'de' }, preview: { chatId: one.threadId, checks: [{ ok: true, words: CLEANED }], counts: { messages: 1 } },
    })
    expect(await inside(() => db().agentExemplar.count({}))).toBe(0)
    // A second time changes nothing.
    await inside(() => forgetWordsOf([one.threadId]))
    expect(await kept()).not.toContain('knee')
  })

  it('by the order too (send-customer-message, a list of orders); a request for another chat keeps its words, and so does another business', async () => {
    const [one, two, theirs] = [await chat(), await chat(), await chat(B)]
    await request('send-customer-message', { orderId: one.orderId, message: OURS })
    await request('message-buyers', { orderIds: [one.orderId, two.orderId], texts: { de: OURS }, english: OURS })
    const other = await request('send-customer-message', { orderId: two.orderId, message: 'Thank you for your kind words.' })
    // The same ids in the other business (as if they were shared): not its rows.
    await request('send-customer-message', { orderId: one.orderId, message: 'Bravo keeps this.' }, 'executed', B)
    await inside(() => forgetWordsOf([one.threadId]))
    expect(await kept()).not.toContain('knee')
    expect((await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id: other.id } }))).args).toMatchObject({ message: 'Thank you for your kind words.' })
    expect(await kept(B)).toContain('Bravo keeps this.')
    expect(theirs.threadId).not.toBe(one.threadId)
  })

  it('what a mail service or a channel said about the buyer goes too: the reason of a request and of a step, and the note in the history', async () => {
    const one = await chat()
    const says = `execution failed: Mailbox ${one.email} of Test Buyer does not exist`
    const { id } = await request('send-customer-message', { orderId: one.orderId, message: OURS }, 'pending')
    const plan = await request('submit-change-plan', { title: 'x', steps: 1 }, 'executed')
    await inside(async () => {
      await db().agentApproval.update({ where: { id }, data: { status: 'rejected', reason: says } })
      await db().agentPlanStep.create({ data: { approvalId: plan.id, position: 1, toolName: 'send-customer-message', args: { orderId: one.orderId }, status: 'failed', reason: says } })
      for (const approvalId of [id, plan.id]) await db().agentControlAudit.create({ data: { charterKey: 'claude', action: 'execution_failed', toValue: { approvalId, status: 'pending' }, note: says, actor: 'test' } as never })
      await db().agentControlAudit.create({ data: { charterKey: 'claude', action: 'execution_failed', toValue: { approvalId: 'another' }, note: 'eBay said no (21916).', actor: 'test' } as never })
    })
    await inside(() => forgetWordsOf([one.threadId]))
    const left = JSON.stringify(await inside(async () => [await db().agentApproval.findMany({}), await db().agentPlanStep.findMany({}), await db().agentControlAudit.findMany({})]))
    expect(left).not.toContain(one.email)
    expect(left).not.toContain('Test Buyer')
    // What happened stays readable, and the history of others stays as it was.
    expect(left).toContain('execution failed: Mailbox')
    expect(left).toContain('eBay said no (21916).')
  })

  it('one that still waits is closed: it must never go out on words that are gone', async () => {
    const one = await chat()
    const [waits, runs] = [await request('answer-buyer', { chatId: one.threadId, text: OURS }, 'pending'), await request('answer-buyer', { chatId: one.threadId, text: OURS }, 'scheduled')]
    await inside(() => forgetWordsOf([one.threadId]))
    for (const { id } of [waits, runs]) expect(await inside(() => db().agentApproval.findUniqueOrThrow({ where: { id } }))).toMatchObject({ status: 'expired', reason: CLEANED_REASON, executeAfter: null, args: { text: CLEANED } })
  })

  it('a plan: only the answer loses its words, and a plan that runs now does not reach it any more', async () => {
    const one = await chat()
    const plan = await request('submit-change-plan', { title: 'Answer about the knee', steps: 2 }, 'executing')
    await inside(async () => {
      await db().agentPlanStep.create({ data: { approvalId: plan.id, position: 1, toolName: 'set-product-tags', args: { productId: 'p', tags: ['two words'] }, status: 'done' } })
      await db().agentPlanStep.create({ data: { approvalId: plan.id, position: 2, toolName: 'answer-buyer', args: { chatId: one.threadId, text: OURS }, preview: { chatId: one.threadId, text: OURS } } })
    })
    await inside(() => forgetWordsOf([one.threadId]))
    const steps = await inside(() => db().agentPlanStep.findMany({ where: { approvalId: plan.id }, orderBy: { position: 'asc' } }))
    expect(steps).toMatchObject([{ status: 'done', args: { tags: ['two words'] } }, { status: 'skipped', reason: expect.stringContaining('not run'), args: { chatId: one.threadId, text: CLEANED }, preview: { text: CLEANED } }])
    expect(await kept()).not.toContain('knee')
  })

  it('it runs where a chat is cleaned: the nightly clean, a buyer who asks to be forgotten, a chat deleted for good', async () => {
    const [night, asked, gone] = [await chat(), await chat(), await chat()]
    for (const one of [night, asked, gone]) await request('answer-buyer', { chatId: one.threadId, text: `${OURS} ${one.threadId}` })
    const has = async (one: { threadId: string }) => (await kept()).includes(`swelling. ${one.threadId}`)
    await inside(() => db().buyerThread.update({ where: { id: night.threadId }, data: { purgeAt: new Date(Date.now() - 1000) } }))
    await inside(() => purgeDue())
    expect([await has(night), await has(asked), await has(gone)]).toEqual([false, true, true])
    await inside(() => eraseBuyer({ email: asked.email }))
    expect([await has(asked), await has(gone)]).toEqual([false, true])
    await inside(() => db().buyerThread.update({ where: { id: gone.threadId }, data: { deletedAt: new Date() } }))
    await inside(() => deleteForGood([gone.threadId], 'test'))
    expect(await has(gone)).toBe(false)
  })
})

describe('what the run of a call keeps', () => {
  it('no words to a buyer, no typed name; a plan\'s steps by their own tool; everything else as it was', () => {
    expect(keptArgs(getTool('send-customer-message')!, { orderId: 'o1', message: OURS })).toEqual({ orderId: 'o1', message: NOT_KEPT })
    expect(keptArgs(getTool('customer-lookup')!, { search: 'Mario', riskFlag: 'x' })).toEqual({ search: NOT_KEPT, riskFlag: 'x' })
    expect(keptArgs(getTool('submit-change-plan')!, { title: 'T', steps: [{ tool: 'send-customer-message', args: { orderId: 'o1', message: OURS } }, { tool: 'set-price', args: { price: 3 } }] }))
      .toEqual({ title: 'T', steps: [{ tool: 'send-customer-message', args: { orderId: 'o1', message: NOT_KEPT } }, { tool: 'set-price', args: { price: 3 } }] })
  })
  it('every change tool that needs the right to write to buyers is on the list, and every argument on it is real', () => {
    const writers = listTools().filter((tool) => !tool.readOnly && (tool.requires as readonly string[]).includes('messages.send')).map((tool) => tool.name)
    // Ids, a place, a person and a topic; or one of three brakes: nothing of what was said.
    const NO_WORDS = ['update-buyer-chats', 'stop-automatic-messages']
    for (const name of writers) expect([...Object.keys(BUYER_TEXT_ARGS), ...NO_WORDS], name).toContain(name)
    for (const name of NO_WORDS) expect(BUYER_TEXT_ARGS, name).not.toHaveProperty(name)
    for (const [name, args] of Object.entries(BUYER_TEXT_ARGS)) {
      const tool = getTool(name)
      expect(tool, name).toBeDefined()
      for (const arg of args) expect(Object.keys(tool!.input.shape), `${name}.${arg}`).toContain(arg)
    }
  })
  it('a sentence goes whatever its key, one word goes under a key of words, ids and numbers stay', () => {
    expect(withoutWords({ chatId: 'c1', n: 2, ok: true, odd: 'two words', text: 'Grazie', code: 'SIZE_CHECK', lines: [{ order: 'A 1', why: 'she wrote again' }], texts: { it: 'Ciao' }, none: null }))
      .toEqual({ chatId: 'c1', n: 2, ok: true, odd: CLEANED, text: CLEANED, code: 'SIZE_CHECK', lines: [{ order: 'A 1', why: CLEANED }], texts: { it: CLEANED }, none: null })
  })
})
