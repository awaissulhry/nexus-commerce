/**
 * Messages — the size card on real SQL (PGlite, production schema and policies): a buyer's words become a card, the card
 * offers what the channel allows, and nothing moves until a person presses. Invented names, numbers and addresses only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, buyerMessageSendQueue: {}, addJobSafely: vi.fn(async () => ({ enqueued: false })) }))
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
const ai = vi.hoisted(() => ({ problem: 'off' as string | null, answer: { kind: 'OTHER', size: 'L', by: 'Claude' }, asked: 0 }))
vi.mock('./ai-state.js', () => ({ MESSAGE_AI_SWITCH: 'NEXUS_ENABLE_MESSAGE_AI', aiProblem: async () => ai.problem, readyAi: async () => ({ problem: 'off' }) }))
vi.mock('./message-ai.service.js', () => ({ translateSoon: vi.fn(), readSizeWithModel: async () => { ai.asked++; return ai.answer } }))

import { confirmSize, keepSize, setSizeAnswer } from './size-card.js'
import { listThreads, threadDetail } from './thread-read.js'
import { ensureThreadForOrder, upsertIncoming } from './thread-store.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const sizes: Record<string, string> = {}
let n = 0

async function chat(channel: 'AMAZON' | 'EBAY' | 'SHOPIFY', words: string, over: Record<string, unknown> = {}, asked = false) {
  const number = `size-${++n}`
  const orderId = await inside(async () => (await db().order.create({ data: { channel, marketplace: channel === 'EBAY' ? 'EBAY-GLOBAL' : 'IT', status: 'PROCESSING', fulfillmentMethod: 'FBM', channelOrderId: number, totalPrice: '10.00', customerName: `rider_${n}`, customerEmail: `size${n}@example.test`, shipByDate: new Date(Date.now() + 40 * 3_600_000), shippingAddress: { CountryCode: 'DE' }, ebayMetadata: { buyer: { username: `rider_${n}` } }, items: { create: [{ sku: 'JACKET-M', quantity: 1, price: '10.00', productId: sizes.M, ebayMetadata: { legacyItemId: '110000000009' } }] }, ...over } as never })).id)
  if (asked) await inside(() => db().messageRuleRun.create({ data: { kind: 'SIZE_CHECK', orderId, onceKey: `SIZE_CHECK:${orderId}`, state: 'SENT' } }))
  const { threadId } = await inside(() => upsertIncoming({ channel, threadKey: `size:${n}`, externalMessageId: `size-in-${n}`, from: 'BUYER', route: 'EMAIL', body: words, at: new Date(), orderNumber: number, buyerName: 'Marta Prova', replyTo: `size${n}@example.test` }))
  return { threadId, orderId }
}
const card = async (threadId: string) => (await inside(() => threadDetail(threadId, { viewer: null })))!.card
const best = async (threadId: string) => (await card(threadId))!.steps.find((step) => step.best)!

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const { id: parentId } = await db().product.create({ data: { sku: 'JACKET', name: 'Test jacket', basePrice: '10.00', isParent: true } as never })
    const { id: locationId } = await db().stockLocation.create({ data: { code: 'TEST-MAIN', name: 'Test', type: 'WAREHOUSE' } as never })
    for (const [size, here] of [['S', 1], ['M', 3], ['L', 4], ['XL', 0]] as const) {
      sizes[size] = (await db().product.create({ data: { sku: `JACKET-${size}`, name: `Test jacket ${size}`, basePrice: '10.00', parentId, categoryAttributes: { variations: { Size: size, Color: 'Black' } } } as never })).id
      if (here) await db().stockLevel.create({ data: { locationId, productId: sizes[size], quantity: here, available: here } as never })
    }
  })
}, 180_000)
beforeEach(() => { vi.unstubAllEnvs(); ai.problem = 'off'; ai.asked = 0; ai.answer = { kind: 'OTHER', size: 'L', by: 'Claude' } })
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('from words to a card', () => {
  it('"better the L": the card stands on the chat, the list says it, and nothing else moved', async () => {
    const { threadId, orderId } = await chat('AMAZON', 'Buongiorno, meglio la L grazie.')
    expect(await card(threadId)).toMatchObject({ kind: 'OTHER', ordered: 'M', wanted: 'L', by: 'RULE', here: 4, product: 'Test jacket', keep: { until: null, held: null } })
    const step = await best(threadId)
    expect(step).toMatchObject({ id: 'cancel', action: null, reply: { text: expect.stringMatching(/ordini di nuovo la taglia L/), textEn: expect.stringMatching(/order size L again/) } })
    const { rows } = await inside(() => listThreads({ view: 'answer', sort: 'newest' }))
    expect(rows.find((r) => r.id === threadId)!.tag).toEqual({ words: 'Wants size L', tone: 'info' })
    expect(await inside(() => db().order.findUnique({ where: { id: orderId } }))).toMatchObject({ status: 'PROCESSING', shipSnoozedUntil: null })
    expect(await inside(() => db().stockReservation.count())).toBe(0)
  })

  it('"ok, thanks" means something only after our question', async () => {
    expect(await card((await chat('SHOPIFY', 'Ok grazie')).threadId)).toBeNull()
    const { threadId } = await chat('SHOPIFY', 'Sì, va bene la M.', {}, true)
    expect(await card(threadId)).toMatchObject({ kind: 'RIGHT', wanted: null, keep: null, steps: [expect.objectContaining({ id: 'keep', best: true })] })
  })

  it('asked, and the rules do not understand it: a model reads it, and the card says who; without a model it stays unclear', async () => {
    const words = 'Mah, sono robusto, veda lei.'
    expect(await card((await chat('SHOPIFY', words, {}, true)).threadId)).toMatchObject({ kind: 'UNCLEAR', by: 'RULE', steps: [] })
    expect(ai.asked).toBe(0)
    ai.problem = null
    const { threadId } = await chat('SHOPIFY', words, {}, true)
    for (let i = 0; i < 100 && (await card(threadId))?.by !== 'AI'; i++) await new Promise((done) => setTimeout(done, 20))
    expect(await card(threadId)).toMatchObject({ kind: 'OTHER', wanted: 'L', by: 'AI', readBy: 'Claude' })
    // Not asked: no model is paid for an ordinary message.
    await chat('SHOPIFY', words)
    expect(ai.asked).toBe(1)
  })

  it('a newer message takes the old card away; an answered chat has none; a cancelled order has none', async () => {
    const { threadId } = await chat('AMAZON', 'Meglio la L.')
    await inside(() => upsertIncoming({ channel: 'AMAZON', threadKey: `size:${n}`, externalMessageId: `later-${n}`, from: 'BUYER', route: 'EMAIL', body: 'Quando arriva il pacco?', at: new Date(), replyTo: 'x@example.test' }))
    expect(await card(threadId)).toBeNull()
    const { threadId: other } = await chat('AMAZON', 'Meglio la L.')
    await inside(() => db().buyerThread.update({ where: { id: other }, data: { state: 'WAITING' } }))
    expect(await card(other)).toBeNull()
    expect(await card((await chat('AMAZON', 'Meglio la L.', { status: 'CANCELLED' })).threadId)).toBeNull()
  })

  it('two products with a size: a person reads it', async () => {
    const { threadId } = await chat('AMAZON', 'Meglio la L.', { items: { create: [{ sku: 'A', quantity: 1, price: '1.00', productId: sizes.M }, { sku: 'B', quantity: 1, price: '1.00', productId: sizes.S }] } })
    expect(await card(threadId)).toBeNull()
  })
})

describe('what each channel allows', () => {
  it('eBay: while Nexus may not cancel there, the buyer is asked to; no step says "we have cancelled it"', async () => {
    const { threadId } = await chat('EBAY', 'Dann nehme ich lieber die L.')
    expect(await best(threadId)).toMatchObject({ id: 'cancel', action: null, reply: { text: expect.stringMatching(/Größe L hier kaufen: https:\/\/www\.ebay\.de\/itm\/110000000009$/) } })
    expect((await card(threadId))!.steps.map((step) => step.action)).not.toContain('CANCEL_ORDER')
    vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', 'true')
    expect(await best(threadId)).toMatchObject({ action: 'CANCEL_ORDER', send: 'Cancel and send the link', reply: { textEn: expect.stringMatching(/we have cancelled it/) } })
  })

  it('🔴 "Send size L anyway" and Shopify\'s own change: with their switch, with the product to send, and a reply that is true', async () => {
    const step = async (threadId: string, id: string) => (await card(threadId))!.steps.find((s) => s.id === id)!
    const [amazon, shop] = [await chat('AMAZON', 'Meglio la L.'), await chat('SHOPIFY', 'Meglio la L.')]
    expect(await step(amazon.threadId, 'anyway')).toMatchObject({ held: expect.stringContaining('switched off'), reply: null })
    expect(await step(shop.threadId, 'swap')).toMatchObject({ action: null, warn: expect.stringContaining('in Shopify first') })
    vi.stubEnv('NEXUS_ENABLE_CHANGE_SIZE', 'true')
    expect((await card(amazon.threadId))!.wantedProductId).toBe(sizes.L)
    expect(await step(amazon.threadId, 'anyway')).toMatchObject({ held: null, action: 'CHANGE_SIZE', warn: 'Order papers still say M.', reply: { textEn: expect.stringMatching(/size L instead of size M\. Your order still shows size M/) } })
    expect(await best(shop.threadId)).toMatchObject({ id: 'swap', action: 'CHANGE_SIZE' })
    // It is in the order already: the card asks for nothing but the words.
    await inside(() => db().orderItem.updateMany({ where: { orderId: amazon.orderId }, data: { productId: sizes.L } }))
    expect(await card(amazon.threadId)).toMatchObject({ kind: 'RIGHT', ordered: 'L', steps: [{ id: 'keep' }] })
    vi.unstubAllEnvs()
  })

  it('🔴 the parcel has left: only the return, and it says about the cost what Returns › Rules says', async () => {
    const { threadId } = await chat('SHOPIFY', 'Meglio la L.', { status: 'SHIPPED' })
    // Nobody wrote a rule: the start rule of the page Rules (the buyer pays, 14 days).
    expect((await card(threadId))!.steps).toEqual([expect.objectContaining({ id: 'return', reply: { text: expect.stringMatching(/entro 14 giorni dalla consegna\. Le spese di restituzione sono a suo carico\./), textEn: expect.stringMatching(/You pay the cost of the return/) } })])
    const rule = await inside(() => db().returnPolicy.create({ data: { channel: 'SHOPIFY', windowDays: 30, whoPaysBack: 'US' } }))
    expect((await best(threadId)).reply!.text).toMatch(/entro 30 giorni dalla consegna\. Il reso per lei è gratuito\./)
    await inside(() => db().returnPolicy.delete({ where: { id: rule.id } }))
    const amazon = await chat('AMAZON', 'Meglio la L.', { status: 'SHIPPED' })
    expect(await best(amazon.threadId)).toMatchObject({ warn: expect.stringContaining('Amazon decides'), reply: { text: expect.not.stringMatching(/gratuit|carico|giorni/) } })
  })

  it('a size that is not here is said before anybody writes', async () => {
    const { threadId } = await chat('SHOPIFY', 'Meglio la XL.')
    expect(await card(threadId)).toMatchObject({ wanted: 'XL', here: 0, keep: { held: 'No piece is here.' } })
    expect((await card(threadId))!.steps.filter((step) => !step.held).map((step) => step.id)).toEqual(['ask', 'keep'])
    expect((await best(threadId)).reply!.text).toMatch(/la taglia XL al momento non è disponibile/)
  })
})

describe('a person', () => {
  it('"Not right" takes the card away, and it stays away; another size can be said by hand', async () => {
    const { threadId } = await chat('AMAZON', 'Meglio la L.')
    await inside(() => setSizeAnswer(threadId, { kind: 'UNCLEAR' }))
    expect(await card(threadId)).toBeNull()
    await inside(() => setSizeAnswer(threadId, { kind: 'OTHER', size: 'S' }))
    expect(await card(threadId)).toMatchObject({ by: 'PERSON', wanted: 'S' })
    for (const bad of [{ kind: 'OTHER', size: 'M' }, { kind: 'OTHER', size: 'XXXL' }, { kind: 'QUESTION' }, {}]) await expect(inside(() => setSizeAnswer(threadId, bad)), JSON.stringify(bad)).rejects.toMatchObject({ code: 'BAD_INPUT' })
  })

  it('what they confirm by sending stands on the run of the question; an old message confirms nothing', async () => {
    const { threadId, orderId } = await chat('AMAZON', 'Meglio la L.', {}, true)
    const seen = (await inside(() => db().buyerMessage.findFirstOrThrow({ where: { threadId } }))).id
    const run = () => inside(() => db().messageRuleRun.findFirstOrThrow({ where: { orderId } }))
    await inside(() => confirmSize(threadId, 'another-message', 'anna'))
    expect(await run()).toMatchObject({ confirmedBy: null })
    await inside(() => confirmSize(threadId, seen, 'anna'))
    expect(await run()).toMatchObject({ answer: 'OTHER', answerSize: 'L', confirmedBy: 'anna', answeredAt: expect.any(Date) })
  })

  it('keeps one piece for 24 hours: once, never the last one, and gives it back', async () => {
    const { threadId } = await chat('AMAZON', 'Meglio la L.')
    const free = async (size: string) => (await inside(() => db().stockLevel.findFirstOrThrow({ where: { productId: sizes[size] } }))).available
    const { until } = await inside(() => keepSize(threadId, { size: 'L' }, 'anna'))
    expect(new Date(until!).getTime() - Date.now()).toBeGreaterThan(23.9 * 3_600_000)
    expect(await inside(() => keepSize(threadId, { size: 'L' }, 'anna'))).toEqual({ until })
    expect(await free('L')).toBe(3)
    expect((await card(threadId))!.keep).toEqual({ until, held: null })
    await inside(() => keepSize(threadId, { size: 'L', keep: false }, 'anna'))
    expect([await free('L'), (await card(threadId))!.keep]).toEqual([4, { until: null, held: null }])
    await expect(inside(() => keepSize(threadId, { size: 'S' }, 'anna'))).rejects.toMatchObject({ code: 'HELD', message: expect.stringMatching(/Only 1 is here/) })
    await expect(inside(() => keepSize(threadId, { size: 'XL' }, 'anna'))).rejects.toMatchObject({ code: 'HELD' })
  })

  it('a chat we started has no card', async () => {
    const { orderId } = await chat('SHOPIFY', 'Ciao')
    expect(await card((await inside(() => ensureThreadForOrder(orderId)))!)).toBeNull()
  })
})
