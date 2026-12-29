/**
 * Automatic messages — planner, runner and log on real SQL (PGlite, production schema and policies), from a new order to the
 * draft, the buyer's answer and the end of the wait. The wire is closed: any `fetch` fails the test, because a draft never
 * leaves by itself. Two runners at once need two connections: messages-once-postgres.vitest.test.ts. Invented data only.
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
const told = vi.hoisted(() => ({ threads: [] as string[] }))
vi.mock('../../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: (id: string) => { told.threads.push(id) } }))

import { waitOf } from '../../fulfillment/order-wait.js'
import { releaseForBuyer } from '../../fulfillment/ship-queue-actions.service.js'
import { upsertIncoming } from '../thread-store.js'
import { planAutomatic } from './planner.js'
import { runDue } from './runner.js'
import { createRule, goBack, pauseAll, readRules, readState, resumeAll, saveRule, setMode } from './rule-store.js'
import { settleRuns } from './run-store.js'
import { saveTexts } from './text-store.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const HOUR = 3_600_000
/** Fri 10 Apr 2026, 12:00 in Italy. */
const NOW = new Date('2026-04-10T10:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const USER = 'test-user'
const net = vi.fn(async () => { throw new Error('nothing may leave the machine') })
let n = 0

async function order(over: Record<string, unknown> = {}, items: { productId?: string | null; sku?: string; quantity?: number }[] = [{}]) {
  const id = `e-${++n}`
  await inside(() => db().order.create({ data: {
    id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Ada Prova', customerEmail: `${id}@example.test`, paidAt: NOW, purchaseDate: NOW, createdAt: NOW, shipByDate: at(26),
    shippingAddress: { AddressLine1: 'Via Prova 1', City: 'Provaville', PostalCode: '00100', CountryCode: 'IT', Phone: '+390000000' },
    items: { create: items.map((item, i) => ({ id: `${id}-${i}`, sku: item.sku ?? 'T-JKT-M', productId: item.productId === undefined ? 'e-m' : item.productId, quantity: item.quantity ?? 1, price: '20.00' })) }, ...over,
  } as never }))
  return id
}
const run = (orderId: string, kind = 'SIZE_CHECK') => inside(() => db().messageRuleRun.findFirst({ where: { orderId, kind }, include: { messages: true } }))
const parcel = (orderId: string) => inside(() => db().order.findUniqueOrThrow({ where: { id: orderId } }))
const waits = async (orderId: string, now = NOW) => waitOf(await parcel(orderId), now)
const tick = (now: Date) => inside(async () => ({ settled: await settleRuns(now), plan: await planAutomatic(now), run: await runDue(now) }))
const size = async () => (await inside(() => readRules())).find((r) => r.kind === 'SIZE_CHECK')!
const refused = async (work: Promise<unknown>) => work.then(() => 'went through', (e: { code?: string }) => e.code)

beforeAll(async () => {
  vi.stubGlobal('fetch', net)
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  database = await formulaDatabase()
  await inside(async () => {
    const product = (id: string, over: Record<string, unknown>) => db().product.create({ data: { id, sku: id.toUpperCase(), name: 'Giacca Prova', basePrice: '20.00', ...over } as never })
    await product('e-line', { isParent: true, productType: 'OUTERWEAR' })
    for (const s of ['S', 'M', 'L', 'XL']) await product(`e-${s.toLowerCase()}`, { parentId: 'e-line', productType: 'OUTERWEAR', variantAttributes: { Size: s, Color: 'Nero' }, categoryAttributes: { variations: { Size: s, Color: 'Nero' } } })
    await product('e-mug', { productType: 'MUG', name: 'Tazza Prova' })
    await db().productTranslation.create({ data: { productId: 'e-line', language: 'de', name: 'Testjacke' } as never }).catch(() => undefined)
  })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllGlobals(); await database?.close() })
beforeEach(async () => {
  vi.setSystemTime(NOW)
  net.mockClear()
  told.threads = []
  vi.unstubAllEnvs()
  await inside(async () => {
    await db().messageRuleRun.deleteMany({})
    await db().buyerMessage.deleteMany({})
    await db().buyerThread.deleteMany({})
    await db().order.deleteMany({})
    await db().messageRule.deleteMany({})
    await db().messageSettings.deleteMany({})
    await setMode({ mode: 'DRAFT' }, USER)
    await createRule({ kind: 'SIZE_CHECK', isOn: true, scope: { types: ['OUTERWEAR'] } }, USER)
  })
})

describe('from the order to the draft', () => {
  it('🔴 plans 15 minutes later, the parcel waits from the first look, then a DRAFT stands in the chat and nothing leaves', async () => {
    const id = await order()
    expect(await tick(NOW)).toMatchObject({ plan: { on: true, planned: 1, no: 0 }, run: { drafts: 0 } })
    expect(await run(id)).toMatchObject({ state: 'PLANNED', plannedFor: at(0.25), waitUntil: at(24), lastMoment: at(24), onceKey: `SIZE_CHECK:${id}`, orderItemId: `${id}-0` })
    expect(await waits(id)).toMatchObject({ kind: 'SIZE_CHECK', until: at(24) })
    expect((await tick(at(0.3))).run).toMatchObject({ drafts: 1 })
    const made = (await run(id))!
    expect(made).toMatchObject({ state: 'DRAFT', messages: [{ status: 'DRAFT', via: 'rule', route: 'EMAIL', language: 'it', sentAt: null, savedByUserId: null }] })
    expect(made.messages[0].body).toBe('Buongiorno Ada, abbiamo ricevuto il suo ordine: Giacca Prova, nero, taglia M. La taglia è giusta? Se sì, non deve fare nulla: spediamo noi. Se desidera un’altra taglia, ci scriva entro sabato 11 aprile alle 12:00.')
    expect(made.messages[0].bodyEn).toContain('Hello Ada, we have your order')
    expect(told.threads).toEqual([made.threadId])
    // A second and a third look change nothing.
    expect([await tick(at(0.4)), await tick(at(1))].map((t) => [t.plan.planned, t.run.drafts])).toEqual([[0, 0], [0, 0]])
    expect(await inside(() => db().buyerMessage.count())).toBe(1)
    expect(net).not.toHaveBeenCalled()
  })
  it('a product with its own words gets them; the English line never comes from another place', async () => {
    const rule = await size()
    await inside(() => saveTexts(rule.id, { level: 'LINE', targetId: 'e-line', texts: { it: { text: 'La {size} va bene?' } } }, USER))
    const id = await order({ paidAt: at(-1) })
    await tick(NOW)
    expect((await run(id))!.messages[0]).toMatchObject({ body: 'La M va bene?', bodyEn: null, bodyEnBy: null })
    await inside(() => saveTexts(rule.id, { level: 'LINE', targetId: 'e-line', texts: { en: { text: 'Is {size} fine?' } } }, USER))
    const next = await order({ paidAt: at(-1) })
    await tick(at(0.1))
    expect((await run(next))!.messages[0]).toMatchObject({ body: 'La M va bene?', bodyEn: 'Is M fine?', bodyEnBy: 'PERSON' })
  })
  it('off, paused, or a rule that is off: nothing is planned and no parcel waits', async () => {
    const id = await order()
    await inside(() => setMode({ mode: 'OFF' }, USER))
    expect((await tick(NOW)).plan).toMatchObject({ on: false, looked: 0 })
    await inside(async () => { await setMode({ mode: 'DRAFT' }, USER); await pauseAll(USER) })
    expect((await tick(NOW)).plan.on).toBe(false)
    await inside(async () => { await resumeAll(USER); const rule = await size(); await saveRule(rule.id, { version: rule.version, isOn: false }, USER) })
    expect((await tick(NOW)).plan).toMatchObject({ on: true, planned: 0 })
    expect([await run(id), await waits(id)]).toEqual([null, null])
  })
  it('the log says why not, once; other orders are not even mentioned', async () => {
    const ids = { amazon: await order({ channel: 'AMAZON', fulfillmentMethod: 'FBA' }), late: await order({ shipByDate: at(3) }), noDate: await order({ shipByDate: null }), mug: await order({}, [{ productId: 'e-mug', sku: 'MUG' }]), old: await order({ createdAt: at(-24 * 8), paidAt: at(-24 * 8) }), unpaid: await order({ status: 'PENDING', paidAt: null }) }
    expect((await tick(NOW)).plan).toMatchObject({ planned: 0, no: 3 })
    expect((await tick(NOW)).plan).toMatchObject({ planned: 0, no: 0 })
    expect(await run(ids.amazon)).toMatchObject({ state: 'SKIPPED', reason: 'AMAZON_SHIPS' })
    expect(await run(ids.late)).toMatchObject({ state: 'SKIPPED', reason: 'TOO_LATE' })
    expect(await run(ids.noDate)).toMatchObject({ state: 'SKIPPED', reason: 'NO_SHIP_BY' })
    expect([await run(ids.mug), await run(ids.old), await run(ids.unpaid)]).toEqual([null, null, null])
    for (const id of Object.values(ids)) expect(await waits(id)).toBeNull()
  })
  it('🔴 a paid order that comes at night waits for the morning, and its parcel waits too', async () => {
    const night = new Date('2026-04-10T21:30:00.000Z')
    vi.setSystemTime(night)
    const id = await order({ paidAt: night, createdAt: night, shipByDate: new Date('2026-04-11T15:00:00Z') })
    await tick(night)
    expect(await run(id)).toMatchObject({ plannedFor: new Date('2026-04-11T06:00:00.000Z') })
    expect(await waits(id, night)).toMatchObject({ until: new Date('2026-04-11T13:00:00.000Z') })
    expect((await tick(new Date('2026-04-11T03:00:00Z'))).run.drafts).toBe(0)
    expect((await tick(new Date('2026-04-11T06:02:00Z'))).run.drafts).toBe(1)
  })
  it('two sizes of one line: one question with both; the address goes before the size, never both', async () => {
    const two = await order({}, [{}, { productId: 'e-l', sku: 'T-JKT-L' }])
    await inside(() => createRule({ kind: 'ADDRESS_CHECK', isOn: true }, USER))
    const gap = await order({ shippingAddress: { AddressLine1: 'Via Prova', City: 'Provaville', PostalCode: '00100', CountryCode: 'IT', Phone: '1' } })
    await tick(NOW)
    await tick(at(0.3))
    expect((await run(two))!.messages[0].body).toContain('taglia M e L')
    expect((await run(gap, 'ADDRESS_CHECK'))!.messages[0].body).toContain('manca il numero civico')
    expect(await run(gap)).toMatchObject({ state: 'SKIPPED', reason: 'ASKED_ALREADY' })
    expect((await waits(gap, at(0.3)))!.kind).toBe('ADDRESS_CHECK')
  })
  it('it asks again before it writes: cancelled, label printed, buyer wrote, released in between → no draft, the reason stands', async () => {
    const ids = { cancelled: await order(), label: await order(), wrote: await order(), released: await order() }
    await tick(NOW)
    await inside(async () => {
      await db().order.update({ where: { id: ids.cancelled }, data: { status: 'CANCELLED' } })
      await db().warehouse.create({ data: { id: 'e-wh', code: 'E-WH', name: 'Test', addressLine1: 'x', city: 'x', postalCode: '1', country: 'IT' } as never })
      await db().shipment.create({ data: { orderId: ids.label, warehouseId: 'e-wh', carrierCode: 'SENDCLOUD', status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/1.pdf' } as never })
      await upsertIncoming({ channel: 'SHOPIFY', orderNumber: `TEST-${ids.wrote}`, threadKey: `mail:test:${ids.wrote}`, externalMessageId: 'x1', from: 'BUYER', route: 'EMAIL', body: 'Ciao, quando arriva?', at: at(0.1), buyerName: 'Ada Prova', replyTo: 'ada@example.test' })
      await releaseForBuyer(ids.released, USER)
    })
    await tick(at(0.3))
    expect((await Promise.all(Object.values(ids).map((id) => run(id)))).map((r) => [r!.state, r!.reason, r!.messages.length])).toEqual([['SKIPPED', 'CLOSED', 0], ['SKIPPED', 'HAS_LABEL', 0], ['SKIPPED', 'WROTE_ALREADY', 0], ['SKIPPED', 'PUT_ASIDE', 0]])
    for (const id of Object.values(ids)) expect(await waits(id, at(0.3))).toBeNull()
  })
  it('🔴 a cancel is asked at the channel: no question is written, and a ready draft is taken away, each with its own reason', async () => {
    const cancel = (id: string) => inside(() => db().order.update({ where: { id }, data: { cancelOpen: 'ASKED' } }))
    const planned = await order()
    const drafted = await order({ paidAt: at(-1) })
    await tick(NOW)
    expect((await run(drafted))!.state).toBe('DRAFT')
    const { sendRun } = await import('./run-actions.js')
    await cancel(drafted)
    const id = (await run(drafted))!.id
    await expect(inside(() => sendRun(id, { actor: USER, sendKey: 'k-cancel' }))).rejects.toMatchObject({ code: 'HELD' })
    await cancel(planned)
    const late = await order({ cancelOpen: 'NOT_SURE' })
    await tick(at(0.3))
    for (const o of [planned, drafted, late]) expect(await run(o)).toMatchObject({ state: 'SKIPPED', reason: 'CANCEL_OPEN', reasonWords: 'A cancel of this order is asked at the channel.' })
  })
  it('🔴 a ready draft whose order went on without it: the press is refused, and two minutes later it is gone with the reason', async () => {
    await inside(() => createRule({ kind: 'ORDER_RECEIVED', isOn: true, scope: { all: true }, channels: ['SHOPIFY'] }, USER))
    const { sendRun } = await import('./run-actions.js')
    const ids = { cancelled: await order({ paidAt: at(-3) }), left: await order({ paidAt: at(-3) }), open: await order({ paidAt: at(-3) }) }
    await tick(NOW)
    const both = (id: string) => Promise.all([run(id), run(id, 'ORDER_RECEIVED')])
    for (const id of Object.values(ids)) expect((await both(id)).map((r) => r!.state)).toEqual(['DRAFT', 'DRAFT'])
    await inside(async () => {
      await db().order.update({ where: { id: ids.cancelled }, data: { status: 'CANCELLED' } })
      await db().order.update({ where: { id: ids.left }, data: { status: 'SHIPPED' } })
    })
    for (const id of [ids.cancelled, ids.left]) for (const row of await both(id)) expect(await refused(inside(() => sendRun(row!.id, { actor: USER, sendKey: `k-${row!.id}` })))).toBe('TOO_LATE')
    await tick(at(0.1))
    for (const row of await both(ids.cancelled)) expect(row).toMatchObject({ state: 'SKIPPED', reason: 'CLOSED', reasonWords: 'The order was cancelled.', messages: [] })
    for (const row of await both(ids.left)) expect(row).toMatchObject({ state: 'SKIPPED', reason: 'HAS_LEFT', messages: [] })
    for (const row of await both(ids.open)) expect(row).toMatchObject({ state: 'DRAFT', messages: [{ status: 'DRAFT' }] })
  })
  it('the daily limit: the first ones today; the rest tomorrow, or never when tomorrow is too late', async () => {
    const rule = await size()
    await inside(() => saveRule(rule.id, { version: rule.version, dailyCap: 1 }, USER))
    const a = await order({ paidAt: at(-1) }); const b = await order(); const c = await order({ shipByDate: at(96) })
    // The one that was paid an hour ago is due at the first look.
    expect((await tick(NOW)).run).toMatchObject({ drafts: 1 })
    expect((await tick(at(0.3))).run).toMatchObject({ drafts: 0, no: 0, later: 2 })
    expect((await run(a))!.state).toBe('DRAFT')
    expect(await run(b)).toMatchObject({ state: 'PLANNED', plannedFor: new Date('2026-04-11T06:00:00.000Z') })
    expect((await run(c))!.plannedFor).toEqual(new Date('2026-04-11T06:00:00.000Z'))
    await inside(async () => { await db().messageRuleRun.updateMany({ where: { orderId: b }, data: { plannedFor: NOW } }); await db().order.update({ where: { id: b }, data: { shipByDate: at(20) } }) })
    expect((await tick(at(0.35))).run).toMatchObject({ no: 1 })
    expect(await run(b)).toMatchObject({ state: 'SKIPPED', reason: 'LIMIT' })
  })
})

describe('one buyer, two orders on one day', () => {
  const ABOUT = 'La domanda riguarda i suoi ordini'
  /** Two orders of one customer, both planned; the drafts are written 15 minutes later. */
  async function both(second: Record<string, unknown> = {}) {
    await inside(() => db().customer.upsert({ where: { id: 'e-buyer' }, create: { id: 'e-buyer', email: 'one-buyer@example.test' } as never, update: {} }))
    const a = await order({ customerId: 'e-buyer', shopifyMetadata: { name: '#1001' } })
    const b = await order({ customerId: 'e-buyer', shopifyMetadata: { name: '#1002' }, ...second }, [{ productId: 'e-l', sku: 'T-JKT-L' }])
    await tick(NOW)
    await tick(at(0.3))
    return { a, b }
  }
  const drafts = () => inside(() => db().buyerMessage.findMany({ where: { direction: 'OUT' } }))
  it('🔴 gets ONE question that names both, by the numbers the buyer knows; both parcels wait', async () => {
    const { a, b } = await both()
    const all = await drafts()
    expect(all).toHaveLength(1)
    expect(all[0].body.split('\n\n').at(-1)).toBe(`${ABOUT} #1001 (Giacca Prova, nero, taglia M) e #1002 (Giacca Prova, nero, taglia L).`)
    expect(all[0].bodyEn).toContain('The question is about your orders #1001')
    expect([await run(a), await run(b)]).toEqual([expect.objectContaining({ state: 'DRAFT', messageId: all[0].id }), expect.objectContaining({ state: 'DRAFT', messageId: all[0].id, messages: [] })])
    expect([await waits(a, at(0.3)), await waits(b, at(0.3))].every(Boolean)).toBe(true)
    const { sendRun } = await import('./run-actions.js')
    const second = (await run(b))!.id
    await expect(inside(() => sendRun(second, { actor: USER, sendKey: 'k-second' }))).rejects.toMatchObject({ code: 'HELD' })
  })
  it('it goes out: both are asked, and no machine reads "la L", because it may mean either; a third order of that day is not asked', async () => {
    const { a, b } = await both()
    const [message] = await drafts()
    await inside(() => db().buyerMessage.update({ where: { id: message.id }, data: { status: 'SENT', sentAt: at(0.5) } }))
    await tick(at(0.6))
    for (const id of [a, b]) { expect(await run(id)).toMatchObject({ state: 'SENT' }); expect((await parcel(id)).shipSnoozeReason).toBe('We asked the buyer if the size is right') }
    await inside(() => upsertIncoming({ channel: 'SHOPIFY', orderNumber: `TEST-${a}`, threadKey: `mail:test:${a}`, externalMessageId: `both-${a}`, from: 'BUYER', route: 'EMAIL', body: 'No, la L', at: at(0.7), buyerName: 'Ada Prova', replyTo: 'one-buyer@example.test' }))
    await tick(at(0.8))
    for (const id of [a, b]) expect(await run(id)).toMatchObject({ answer: 'UNCLEAR', answerSize: null })
    const third = await order({ customerId: 'e-buyer', paidAt: at(0.5) })
    await tick(at(0.9))
    await tick(at(1.2))
    expect(await run(third)).toMatchObject({ state: 'SKIPPED', reason: 'ASKED_ALREADY', messages: [] })
    expect(await waits(third, at(1.2))).toBeNull()
  })
  it('the second one is cancelled: the words go on without it', async () => {
    const one = await both()
    await inside(() => db().order.update({ where: { id: one.b }, data: { status: 'CANCELLED' } }))
    await tick(at(0.4))
    const [message] = await drafts()
    expect([message.body.includes(ABOUT), message.body.includes('#1002')]).toEqual([false, false])
    expect(await run(one.b)).toMatchObject({ state: 'SKIPPED', reason: 'CLOSED' })
  })
  it('the first one is cancelled: the other is asked by itself', async () => {
    const two = await both()
    await inside(() => db().order.update({ where: { id: two.a }, data: { status: 'CANCELLED' } }))
    await tick(at(0.4))
    const left = await drafts()
    expect(left).toHaveLength(1)
    expect(left[0]).toMatchObject({ orderId: two.b, body: expect.stringContaining('taglia L') })
    expect(left[0].body).not.toContain(ABOUT)
    expect(await run(two.b)).toMatchObject({ state: 'DRAFT', messageId: left[0].id })
  })
  it('the second order must leave sooner than the first question says: it is not put into it, and the buyer is not asked twice', async () => {
    const { a, b } = await both({ shipByDate: at(20) })
    expect(await run(a)).toMatchObject({ state: 'DRAFT' })
    expect(await run(b)).toMatchObject({ state: 'SKIPPED', reason: 'ASKED_ALREADY' })
    expect((await drafts()).map((m) => m.body.includes(ABOUT))).toEqual([false])
  })
  it('two buyers: each of them is asked', async () => {
    await order({ shopifyMetadata: { name: '#1001' } })
    await order({ shopifyMetadata: { name: '#1002' } })
    await tick(NOW)
    await tick(at(0.3))
    expect(await drafts()).toHaveLength(2)
  })
})

describe('what becomes of it', () => {
  const drafted = async (over: Record<string, unknown> = {}) => { const id = await order(over); await tick(NOW); await tick(at(0.3)); return { id, run: (await run(id))! } }
  const sent = async (over: Record<string, unknown> = {}) => { const d = await drafted(over); await inside(() => db().buyerMessage.update({ where: { id: d.run.messages[0].id }, data: { status: 'SENT', sentAt: at(1), channelAt: at(1) } })); await tick(at(1.01)); return d }
  const answer = (d: { id: string; run: { threadId: string | null } }, body: string, h = 3) => inside(async () => {
    const thread = await db().buyerThread.findUniqueOrThrow({ where: { id: d.run.threadId! } })
    return upsertIncoming({ channel: 'SHOPIFY', orderNumber: `TEST-${d.id}`, threadKey: thread.threadKey, externalMessageId: `a-${++n}`, from: 'BUYER', route: 'EMAIL', body, at: at(h), buyerName: 'Ada Prova', replyTo: 'ada@example.test' })
  })
  it('🔴 sent, then answered: the log reads the answer; the order, the parcel and the stock do not change', async () => {
    const d = await sent()
    expect(await run(d.id)).toMatchObject({ state: 'SENT', answeredAt: null })
    expect((await parcel(d.id)).shipSnoozeReason).toBe('We asked the buyer if the size is right')
    await answer(d, 'Buongiorno, meglio la L grazie')
    const before = await parcel(d.id)
    expect((await tick(at(3.1))).settled.answered).toBe(1)
    expect(await run(d.id)).toMatchObject({ answer: 'OTHER', answerSize: 'L', answeredAt: at(3), confirmedBy: null })
    expect(await parcel(d.id)).toEqual(before)
    expect(await waits(d.id, at(3.1))).not.toBeNull()
    expect((await tick(at(3.2))).settled.answered).toBe(0)
  })
  it('🔴 no answer: it ships as ordered, by the time alone; "Tell me" puts the chat on top once', async () => {
    const d = await sent()
    expect(await waits(d.id, at(24))).toBeNull()
    expect((await tick(at(24.1))).settled.told).toBe(0)
    const rule = await size()
    await inside(() => saveRule(rule.id, { version: rule.version, onSilence: 'TELL_ME' }, USER))
    expect([(await tick(at(24.2))).settled.told, (await tick(at(24.3))).settled.told]).toEqual([1, 0])
    expect(await inside(() => db().buyerThread.findUniqueOrThrow({ where: { id: d.run.threadId! } }))).toMatchObject({ state: 'TO_ANSWER' })
    expect(await waits(d.id, at(24.3))).toBeNull()
  })
  it('nobody sent it in time: the draft goes, the log says it; words a person wrote stay', async () => {
    const [a, b] = [await drafted(), await drafted()]
    await inside(() => db().buyerMessage.update({ where: { id: b.run.messages[0].id }, data: { savedByUserId: USER, body: 'My own words' } }))
    expect((await tick(at(24.1))).settled.late).toBe(2)
    expect(await run(a.id)).toMatchObject({ state: 'SKIPPED', reason: 'NOT_SENT_IN_TIME', messages: [] })
    expect(await run(b.id)).toMatchObject({ state: 'SKIPPED', messages: [{ body: 'My own words', status: 'DRAFT' }] })
  })
  it('the channel refuses it: the parcel is free at once and the log keeps the channel\'s words', async () => {
    const d = await drafted()
    await inside(() => db().buyerMessage.update({ where: { id: d.run.messages[0].id }, data: { status: 'FAILED', errorCode: 'NOT_ALLOWED', error: 'The buyer wants no messages.' } }))
    expect((await tick(at(1))).settled.refused).toBe(1)
    expect(await run(d.id)).toMatchObject({ state: 'REFUSED', reasonWords: 'The buyer wants no messages.' })
    expect(await waits(d.id, at(1))).toBeNull()
  })
  it('🔴 Pause all: planned ones and drafts go, all parcels are free, what a person wrote or sent stays', async () => {
    const [a, b, s] = [await drafted(), await drafted(), await sent()]
    await inside(() => db().buyerMessage.update({ where: { id: b.run.messages[0].id }, data: { savedByUserId: USER } }))
    vi.setSystemTime(at(1))
    const planned = await order({ paidAt: at(1), createdAt: at(1) })
    await tick(at(1))
    expect(await inside(() => pauseAll(USER))).toMatchObject({ stopped: 3 })
    for (const id of [a.id, b.id, planned]) { expect(await run(id)).toMatchObject({ state: 'SKIPPED', reason: 'PAUSED' }); expect(await waits(id, at(1))).toBeNull() }
    expect([(await run(a.id))!.messages.length, (await run(b.id))!.messages.length]).toEqual([0, 1])
    expect(await run(s.id)).toMatchObject({ state: 'SENT' })
    expect(await waits(s.id, at(1))).not.toBeNull()
    await inside(() => resumeAll(USER))
    expect((await tick(at(1.1))).plan.planned).toBe(0)
  })
  it('a release while the draft stands: the question has no sense any more, the draft goes', async () => {
    const d = await drafted()
    await inside(() => releaseForBuyer(d.id, USER))
    await tick(at(0.5))
    expect(await run(d.id)).toMatchObject({ state: 'SKIPPED', messages: [] })
  })
  it('a lost run never holds a parcel', async () => {
    const d = await drafted()
    await inside(async () => { await db().buyerMessage.deleteMany({}); await db().messageRuleRun.deleteMany({}) })
    await inside(() => settleRuns(at(0.5)))
    expect(await waits(d.id, at(0.5))).toBeNull()
  })
})

describe('the rules', () => {
  it('a rule nobody changed is not stored; the first change stores it with its texts', async () => {
    const all = await inside(() => readRules())
    expect(all.map((r) => [r.kind, r.isOn, r.id.startsWith('new:')])).toEqual([['SIZE_CHECK', true, false], ['ADDRESS_CHECK', false, true], ['ORDER_RECEIVED', false, true], ['AFTER_DELIVERY', false, true]])
    const id = await inside(() => saveRule('new:ORDER_RECEIVED', { isOn: true }, USER))
    expect((await inside(() => readRules())).find((r) => r.id === id)).toMatchObject({ isOn: true, channels: ['EBAY', 'SHOPIFY'], texts: [{ level: 'ALL' }] })
    expect(await refused(inside(() => saveRule('new:ORDER_RECEIVED', { isOn: true }, USER)))).toBe('VERSION')
  })
  it('the version guards it, "Go back" puts the values back, a channel that forbids it is refused', async () => {
    const rule = await size()
    await inside(() => saveRule(rule.id, { version: rule.version, waitHours: 12, name: 'My size check' }, USER))
    expect(await refused(inside(() => saveRule(rule.id, { version: rule.version, waitHours: 6 }, USER)))).toBe('VERSION')
    await inside(() => goBack(rule.id, { version: rule.version + 1 }, USER))
    expect(await size()).toMatchObject({ waitHours: 2, name: 'Size check', version: rule.version + 2 })
    expect(await refused(inside(() => saveRule('new:ORDER_RECEIVED', { channels: ['AMAZON'] }, USER)))).toBe('CHECK')
    expect(await refused(inside(() => saveRule('new:SIZE_CHECK', { waitHours: 3 }, USER)))).toBe('VERSION')
    expect(await refused(inside(() => createRule({ kind: 'SIZE_CHECK', name: 'Size check' }, USER)))).toBe('NAME')
    expect(await refused(inside(() => createRule({ kind: 'SIZE_CHECK', name: 'No products', isOn: true, twoSizes: false }, USER)))).toBe('CHECK')
  })
  it('🔴 "Sends by itself" is no press on this switch: it needs an owner’s yes (send-alone.vitest.test.ts)', async () => {
    expect(await refused(inside(() => setMode({ mode: 'SEND' }, USER)))).toBe('BAD_INPUT')
    expect(await refused(inside(() => setMode({ mode: 'SEND', yes: true }, USER)))).toBe('BAD_INPUT')
    const rule = await size()
    expect(await refused(inside(() => saveRule(rule.id, { version: rule.version, mode: 'SEND' }, USER)))).toBe('BAD_INPUT')
    expect(await inside(() => db().messageSettings.findFirstOrThrow({}))).toMatchObject({ automation: 'DRAFT', sendYesAt: null, sendYesBy: null })
  })
  it('🔴 a choice from before this release never ran: no order is looked at, no parcel waits, no draft is written, until somebody chooses again', async () => {
    for (const automation of ['DRAFT', 'SEND']) {
      // As the old page left it: the choice, a message that is on, an order that would fit. The server had no line for the engine.
      await inside(async () => { await db().messageSettings.updateMany({ data: { automation, automationSetAt: null, sendYesAt: at(-24), sendYesBy: USER } }); await db().messageRule.updateMany({ data: { sendYesAt: at(-24) } }) })
      const id = await order()
      expect(await inside(() => readState())).toMatchObject({ automation: 'OFF', asleep: automation, sendYesAt: null })
      expect([await tick(NOW), await tick(at(0.3))].map((t) => [t.plan.on, t.plan.looked, t.run.drafts, t.run.alone])).toEqual([[false, 0, 0, 0], [false, 0, 0, 0]])
      expect([await run(id), await waits(id)]).toEqual([null, null])
    }
    // With the server's old line on, drafts were written before: they still are, and only drafts.
    vi.stubEnv('NEXUS_ENABLE_MESSAGE_AUTOMATION', '1')
    const id = await order()
    await tick(NOW); await tick(at(0.3))
    expect(await run(id)).toMatchObject({ state: 'DRAFT', messages: [{ status: 'DRAFT' }] })
    vi.stubEnv('NEXUS_ENABLE_MESSAGE_AUTOMATION', '')
    await inside(() => setMode({ mode: 'DRAFT' }, USER))
    expect(await inside(() => readState())).toMatchObject({ automation: 'DRAFT', asleep: null })
    expect(net).not.toHaveBeenCalled()
  })
})
