/**
 * Orders › Needs you on the database: the facts of real rows, through the doors that make them (block, hold, cancel, chat),
 * and the same numbers as Outbound. Real SQL (PGlite, production schema and policies). Invented people and things only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
const broken = vi.hoisted(() => ({ stock: false }))
vi.mock('../fulfillment/ship-readiness.js', async (original) => {
  const real = await original<typeof import('../fulfillment/ship-readiness.js')>()
  return { ...real, loadShipReadiness: (...args: Parameters<typeof real.loadShipReadiness>) => (broken.stock ? Promise.reject(new Error('down')) : real.loadShipReadiness(...args)) }
})
import type { NeedsYouView } from '@nexus/shared/orders'
import { setManualReviewState } from '../customers/customer-update.service.js'
import { shipQueueTab, shipQueueToShipCount } from '../fulfillment/shipment-read.service.js'
import { urgencyWindows } from '../fulfillment/ship-by-urgency.js'
import { snoozeOrders } from '../fulfillment/ship-queue-actions.service.js'
import { allOrders } from './all-orders.js'
import { needsYou, needsYouCount } from './needs-you.js'
import { orderWindow } from './order-window.js'
import { askFirst } from './order-facts.js'
import { tagOrders } from './order-update.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const HOUR = 3_600_000
const NOW = new Date()
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
/** In one hour, but still today: after 23:00 one hour more is tomorrow, and tomorrow is amber. */
const SOON = new Date(Math.min(at(1).getTime(), urgencyWindows(NOW).tomorrowStart.getTime() - 1))
const owner = { can: () => true, seesMoney: true, userId: 'user-1' }
const read = (query = {}, viewer: Parameters<typeof needsYou>[0] = owner) => inside(() => needsYou(viewer, query, NOW))
const reasons = (view: NeedsYouView) => Object.fromEntries(view.rows.map((r) => [r.number, r.need!.kind]))

async function order(number: string, sku: string | null, over: Record<string, unknown> = {}, quantity = 1) {
  const { items, ...rest } = over as { items?: unknown }
  return (await db().order.create({
    data: {
      channel: 'SHOPIFY', channelOrderId: number, marketplace: 'IT', status: 'PROCESSING', totalPrice: '100', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: `${number.toLowerCase()}@example.test`, purchaseDate: at(-24), shipByDate: at(50),
      shippingAddress: { address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT', phone: '+39000' }, items: { create: items ?? [{ sku: sku ?? 'TEST-NOBODY', quantity, price: '100', ...(sku ? { productId: sku } : {}) }] }, ...rest,
    },
  })).id as string
}
const thread = (orderId: string, over: Record<string, unknown> = {}) => db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: `order:${orderId}`, orderId, state: 'TO_ANSWER', topic: 'DELIVERY', answerSince: at(-20), answerBy: at(4), clockKind: 'GOAL', lastInAt: at(-20), ...over } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: 'user-1', displayName: 'Prova Titolare', email: 'titolare@example.test' } })
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true } })
    const place = (id: string, type: string) => db().stockLocation.create({ data: { id, code: id.toUpperCase(), name: id, type, isActive: true } })
    await place('here', 'WAREHOUSE'); await place('fba', 'AMAZON_FBA')
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const [size, here, amazon] of [['42', 50, 0], ['43', 0, 6], ['44', 0, 0]] as const) {
      const id = `boots-${size}`
      await db().product.create({ data: { id, sku: id, name: `Stivale ${size}`, basePrice: '1', parentId: 'boots', hsCode: '6403', variantAttributes: { Taglia: size } } })
      await db().stockLevel.create({ data: { productId: id, locationId: 'here', quantity: here, available: here } })
      await db().stockLevel.create({ data: { productId: id, locationId: 'fba', quantity: amazon, available: amazon } })
    }
    await db().product.create({ data: { id: 'glove', sku: 'glove', name: 'Guanto', basePrice: '1' } })
    await db().stockLevel.create({ data: { productId: 'glove', locationId: 'here', quantity: 9, available: 9 } })
    await order('OK-1', 'boots-42')
    await order('SHORT-1', 'boots-43', { shipByDate: SOON })
    await order('LATE-1', 'boots-44', { shipByDate: at(-30) })
    await order('NOLINK-1', null)
    const wrote = await order('WROTE-1', 'boots-42'); await thread(wrote)
    const size = await order('SIZE-1', 'boots-42'); await thread(size, { topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' } })
    await order('RISK-1', 'boots-42', { customer: { create: { id: 'c-risk', email: 'risk@example.test', manualReviewState: 'PENDING' } }, riskScore: { create: { score: 50, flag: 'HIGH', signals: {}, reasons: ['first order', 'costs €900'] } } })
    await order('OLD-1', 'boots-42', { customer: { create: { id: 'c-old', email: 'old@example.test', manualReviewState: 'REJECTED' } } })
    await order('BLOCK-1', 'boots-42', { customer: { create: { id: 'c-block', email: 'block@example.test' } } })
    await setManualReviewState('c-block', 'REJECTED', 'user-1')
    await order('TAX-1', 'boots-42', { fiscalKind: 'B2B' })
    await order('ADDRESS-1', 'boots-42', { shippingAddress: { address1: 'Via Prova', city: 'Torino', zip: '10100', country_code: 'IT' } })
    await order('SWISS-1', 'glove', { shippingAddress: { address1: 'Weg 1', city: 'Bern', country_code: 'CH' } })
    await order('CANCEL-1', 'boots-42', { channel: 'EBAY', ebayMetadata: { buyerCancels: true } })
    await order('CANCEL-2', null, { channel: 'AMAZON', fulfillmentMethod: 'FBM', items: [{ sku: 'boots-42', productId: 'boots-42', quantity: 1, price: '1', amazonMetadata: { BuyerRequestedCancel: { IsBuyerRequestedCancel: 'true', BuyerCancelReason: 'Found cheaper somewhere else' } } }] })
    const unsure = await order('UNSURE-1', 'boots-42', { cancelOpen: 'NOT_SURE' })
    await db().channelCancel.create({ data: { orderId: unsure, openOrderId: unsure, channel: 'SHOPIFY', state: 'NOT_SURE', reason: 'x', askedAt: at(-2) } })
    const held = await order('HOLD-1', 'boots-42'); await snoozeOrders({ orderIds: [held], hold: true, reason: 'Boss looks at it' }, 'user-1')
    await order('FBA-1', 'boots-44', { channel: 'AMAZON', fulfillmentMethod: 'FBA', shipByDate: at(-5) })
    await order('GONE-1', 'boots-44', { status: 'SHIPPED', shipByDate: at(-5) })
    await order('BIN-1', 'boots-44', { deletedAt: NOW })
    await order('WENT-1', 'boots-44', { status: 'CANCELLED', cancelledAt: at(-9), shopifyMetadata: { fulfillment_status: 'fulfilled', cancelled_at: null } })
    await order('WENT-2', 'boots-44', { status: 'CANCELLED', cancelledAt: at(-90), shopifyMetadata: { fulfillment_status: 'fulfilled', cancelled_at: null } })
    await order('OFF-1', 'boots-44', { status: 'CANCELLED', cancelledAt: at(-9), shopifyMetadata: { fulfillment_status: 'fulfilled', cancelled_at: '2026-12-24T01:00:00Z' } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('Needs you', () => {
  it('🔴 each order stands once, with its first reason; an order that can go, one Amazon ships, one that left and one in the bin do not', async () => {
    const view = await read()
    expect(view.notRead).toEqual([])
    expect(reasons(view)).toEqual({
      'SHORT-1': 'NO_STOCK', 'LATE-1': 'NO_STOCK', 'NOLINK-1': 'NO_PRODUCT', 'WROTE-1': 'BUYER_WROTE', 'SIZE-1': 'WANTS_SIZE', 'RISK-1': 'RISKY_BUYER', 'OLD-1': 'OLD_MARK', 'BLOCK-1': 'BLOCKED_BUYER', 'TAX-1': 'TAX_CODE', 'ADDRESS-1': 'ADDRESS', 'SWISS-1': 'CUSTOMS',
      'CANCEL-1': 'BUYER_CANCELS', 'CANCEL-2': 'BUYER_CANCELS', 'UNSURE-1': 'CANCEL_NOT_SURE', 'WENT-1': 'CANCELLED_BUT_SHIPPED', 'WENT-2': 'CANCELLED_BUT_SHIPPED', 'HOLD-1': 'HELD_UNTIL',
    })
    expect(view.rows[0].number, 'the latest order first').toBe('LATE-1')
    expect(view.rows.slice(-2).map((r) => r.number), 'one group at the end, the oldest cancel last').toEqual(['WENT-1', 'WENT-2'])
    expect([view.went, view.count - 1 + view.others], 'two old ones are one thing to do').toEqual([2, view.rows.length - 2])
    expect(await inside(() => needsYouCount(NOW)), 'the number in the menu').toBe(view.count)
    // A person who may not read the chats: the page does not say that a buyer wrote, so the menu does not count it.
    const packer = { can: (right: string) => right !== 'messages.view', seesMoney: false, userId: 'packer' }
    const theirs = await inside(() => needsYou(packer, {}, NOW))
    expect(theirs.count, 'one order waits only because of a chat').toBeLessThan(view.count)
    expect(await inside(() => needsYouCount(NOW, packer)), 'their number in the menu').toBe(theirs.count)
    expect(view.chips.reduce((n, chip) => n + chip.count, 0), 'the chips add up').toBe(view.rows.length)
    expect(view.rows.at(-3)!.need!.turn, 'what others decide stands last, before that group').toBe('OTHERS')
  })
  it('🔴 a blocked buyer is red with who and when; an old mark is amber and its parcel stays in the ship queue', async () => {
    const rows = (await read({ chip: 'risk' })).rows
    const need = (number: string) => rows.find((r) => r.number === number)!.need!
    expect(need('BLOCK-1')).toMatchObject({ tone: 'danger', title: expect.stringMatching(/^This buyer is blocked by Prova Titolare, on \d+ \w+ \d{4}$/), verbs: [{ id: 'cancel' }, { id: 'ship_anyway', label: 'Ship anyway' }] })
    expect(need('OLD-1')).toMatchObject({ tone: 'warning', short: 'Nobody noted by whom. The parcel can ship meanwhile', verbs: [{ id: 'block_buyer' }, { id: 'clear_mark' }] })
    const ready = await inside(() => shipQueueTab({}, 'ready'))
    expect(ready.items.map((o) => (o as { channelOrderId?: string }).channelOrderId)).toContain('OLD-1')
    expect(ready.items.map((o) => (o as { channelOrderId?: string }).channelOrderId)).not.toContain('BLOCK-1')
  })
  it('the row says it all: the piece, its size, Amazon stock, the clock, the other size', async () => {
    const rows = (await read()).rows
    const row = (number: string) => rows.find((r) => r.number === number)!
    expect(row('SHORT-1')).toMatchObject({ buyer: 'Marco P.', market: 'IT', country: 'IT', state: 'NO_STOCK', shipBy: { tone: 'danger' }, lines: [{ name: 'Stivale Prova', size: '43', quantity: 1 }], need: { title: expect.stringContaining('size 43 is not here'), short: 'Here 0, at Amazon 6. None is on the way' } })
    expect(row('SHORT-1').need!.verbs[0], 'Amazon has it, but shipping by Amazon is switched off').toMatchObject({ id: 'mcf', held: expect.stringContaining('It is off now') })
    expect(row('SIZE-1').need).toMatchObject({ title: 'Marco P. wants size 43, not 42', short: 'No 43 here' })
    expect(row('WROTE-1').need).toMatchObject({ title: 'Marco P. asks when it leaves', by: at(4).toISOString() })
    expect(row('RISK-1').need!.short).toBe('First order, costs €900')
  })
  it('🔴 the bar shows the same numbers as Outbound, and "Print labels" leaves out what a person must decide first', async () => {
    const { top } = await read()
    const ready = await inside(() => shipQueueTab({ pageSize: 200 }, 'ready'))
    const names = ready.items.map((o) => (o as { channelOrderId?: string }).channelOrderId!)
    // Their goods are here, but the parcel may be the wrong one, or nobody wants it any more.
    const ask = ['CANCEL-1', 'CANCEL-2', 'RISK-1', 'SIZE-1']
    expect(names).toEqual(expect.arrayContaining(ask))
    expect(top.canGo!.orders.map((o) => o.number).sort()).toEqual(names.filter((n) => !ask.includes(n)).sort())
    expect([top.canGo!.count, top.canGo!.orderIds.length, top.canGo!.ask]).toEqual([names.length - ask.length, names.length - ask.length, ask.length])
    // The same rule for every button that works on many orders, with the reason in words.
    const why = await inside(() => askFirst(ready.items.map((o) => (o as { id: string }).id), NOW))
    expect(Object.fromEntries(ready.items.flatMap((o) => { const { id, channelOrderId } = o as { id: string; channelOrderId: string }; return why.has(id) ? [[channelOrderId, why.get(id)]] : [] }))).toEqual({
      'CANCEL-1': 'The buyer pressed Cancel on eBay', 'CANCEL-2': 'The buyer pressed Cancel on Amazon', 'RISK-1': 'Check this buyer before you ship', 'SIZE-1': 'The buyer wants size 43, not 42',
    })
    // Somebody puts the chat aside until later: the parcel with the old size waits all the same.
    const chat = await inside(() => db().buyerThread.findFirstOrThrow({ where: { topic: 'SIZE' } }))
    await inside(() => db().buyerThread.update({ where: { id: chat.id }, data: { snoozedUntil: at(5) } }))
    try { expect((await inside(() => askFirst([chat.orderId], NOW))).get(chat.orderId)).toBe('The buyer wants size 43, not 42') } finally { await inside(() => db().buyerThread.update({ where: { id: chat.id }, data: { snoozedUntil: null } })) }
    // Who may not read the chats gets the same list: the wrong size must not leave because of a missing right.
    const packer = { can: (right: string) => right !== 'messages.view', seesMoney: false, userId: 'packer' }
    const theirs = await inside(() => needsYou(packer, { first: 50 }, NOW))
    expect(theirs.top.canGo).toEqual(top.canGo)
    expect(theirs.first!.map((r) => r.number).filter((n) => ask.includes(n))).toEqual([])
    const waiting = await inside(() => shipQueueTab({ pageSize: 200 }, 'waiting'))
    expect(ready.total + waiting.total).toBe(await inside(() => shipQueueToShipCount(NOW)))
    expect(top.late).toBe(ready.counts.overdue + waiting.counts.overdue)
    expect(top.today).toBeGreaterThanOrEqual(top.late)
  })
  it('a button this person may not press is grey with the reason; without the right to messages no word of a chat shows', async () => {
    const view = await read({}, { can: (right) => !['messages.view', 'messages.send', 'orders.cancel'].includes(right), seesMoney: false, userId: 'u2' })
    expect(reasons(view)).not.toHaveProperty('WROTE-1')
    // Another size is no word of the chat: the parcel must wait, and their row must not say "Print label" (27 December 2026).
    const wish = view.rows.find((r) => r.need!.kind === 'WANTS_SIZE')!
    expect(wish.need).toMatchObject({ title: 'The buyer wants size 43, not 42', short: expect.stringContaining('Do not ship it yet'), verbs: [] })
    const listed = await inside(() => allOrders({ can: (right) => right !== 'messages.view', seesMoney: false, userId: 'u2' }, { search: wish.number }, NOW))
    expect(listed.rows[0].need, 'the same in All orders').toMatchObject({ kind: 'WANTS_SIZE', verbs: [] })
    expect(view.rows.find((r) => r.number === 'BLOCK-1')!.need!.verbs).toMatchObject([{ id: 'cancel', held: expect.stringContaining('right') }, { id: 'ship_anyway' }])
  })
  it('🔴 the stock cannot be read: the page says so, and no order is called "not here" or "ready" because of it', async () => {
    broken.stock = true
    try {
      const view = await read()
      expect(view.notRead).toEqual(['stock'])
      expect(Object.values(reasons(view))).not.toContain('NO_STOCK')
      expect(view.rows.find((r) => r.number === 'WROTE-1')!.need!.short).not.toContain('The goods are here')
      expect(view.top.canGo, 'not known is not 0').toBeNull()
    } finally { broken.stock = false }
  })
  it('the route answers it', async () => {
    const { default: routes } = await import('../../routes/orders-desk.routes.js')
    const app: FastifyInstance = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
    await app.register(routes, { prefix: '/api' })
    const answer = await app.inject({ method: 'GET', url: '/api/orders/needs-you?chip=stock' })
    expect(answer.statusCode).toBe(200)
    expect(answer.json().rows.map((r: { number: string }) => r.number)).toEqual(['LATE-1', 'SHORT-1', 'NOLINK-1'])
    await app.close()
  })
  it('🔴 the place, the price of a line and the buyer\'s own orders stand on the row; the profit only when it is asked for by a person who may see it', async () => {
    await inside(() => db().customer.update({ where: { id: 'c-risk' }, data: { totalOrders: 4 } }))
    const plain = (await read()).rows, money = (await read({ money: true })).rows, blind = (await read({ money: true }, { ...owner, seesMoney: false })).rows
    const of = (rows: typeof plain, number: string) => rows.find((r) => r.number === number)!
    expect(of(plain, 'RISK-1')).toMatchObject({ city: 'Torino', buyerOrders: 4, lines: [{ amount: 100 }] })
    expect(of(plain, 'CANCEL-2').buyerOrders, 'Amazon hides its buyers').toBeNull()
    expect([of(plain, 'RISK-1'), of(blind, 'RISK-1')].map((r) => 'money' in r)).toEqual([false, false])
    expect(of(money, 'RISK-1').money).toMatchObject({ paid: 10_000, profit: null, why: expect.arrayContaining([expect.stringContaining('Nobody wrote the cost of')]) })
  })
  it('🔴 a late order: Hold after its own buttons, with the route of every other hold, and Release after it; also when it has no parcel yet', async () => {
    const { holdOrders, releaseOrders } = await import('../fulfillment/ship-queue-actions.service.js')
    const verbsAt = async (number: string) => (await read()).rows.find((r) => r.number === number)!.need!.verbs.map((verb) => [verb.id, verb.held ?? null])
    expect(await verbsAt('LATE-1')).toEqual([['write', null], ['hold', null]])
    expect(await verbsAt('SHORT-1'), 'it ships in an hour').toContainEqual(['hold', 'It must ship within 2 hours: there is no time left to wait.'])
    const id = await inside(async () => { const made = await order('LATE-2', 'boots-42', { shipByDate: at(-30) }); await thread(made); return made })
    expect(await verbsAt('LATE-2')).toEqual([['reply', null], ['label', null], ['hold', null]])
    await inside(() => db().shipment.create({ data: { orderId: id, warehouseId: 'wh', status: 'DRAFT', carrierCode: 'SENDCLOUD' } }))
    expect(await verbsAt('LATE-2')).toEqual([['reply', null], ['label', null], ['hold', null]])
    expect((await inside(() => holdOrders({ orderIds: [id], reason: 'Wait for stock' }, 'user-1'))).body).toMatchObject({ held: 1, skipped: [] })
    const held = (await inside(() => orderWindow(id, owner, NOW)))!
    expect(held.needs.flatMap((need) => need.verbs.map((verb) => verb.id))).toContain('release')
    expect(held.needs.flatMap((need) => need.verbs.map((verb) => verb.id))).not.toContain('hold')
    expect((await inside(() => releaseOrders({ orderIds: [id] }, 'user-1'))).body).toMatchObject({ released: 1 })
    expect(await verbsAt('LATE-2')).toContainEqual(['hold', null])
    await inside(() => db().order.update({ where: { id }, data: { deletedAt: at(0) } }))
  })
  it('🔴 a late order without a parcel is held until Release: "On hold", for you, in Today and in the number of the menu, and no button for many takes it', async () => {
    const { holdOrders, releaseOrders } = await import('../fulfillment/ship-queue-actions.service.js')
    const { bulkAsk } = await import('./bulk-ask.js')
    const { today } = await import('../today/today.js')
    const id = await inside(() => order('LATE-3', 'boots-42', { shipByDate: at(-30), channel: 'AMAZON', fulfillmentMethod: 'FBM' }))
    const row = async () => (await read()).rows.find((r) => r.number === 'LATE-3')
    const [menu, canGo] = [await inside(() => needsYouCount(NOW)), (await read()).top.canGo!.orderIds]
    expect([await row(), canGo.includes(id)], 'nothing stops it before').toEqual([undefined, true])
    expect((await inside(() => holdOrders({ orderIds: [id], reason: 'Wait for the boss' }, 'user-1'))).body).toEqual({ held: 1, shipments: 0, skipped: [] })
    try {
      await inside(() => db().order.update({ where: { id }, data: { shipHeldAt: at(-50) } }))
      expect((await row())!.need).toMatchObject({ kind: 'ON_HOLD', chip: 'hold', turn: 'YOU', title: 'On hold: Wait for the boss', short: 'Held for 2 days. Hurts the late shipment rate at Amazon. No end: release it, or it stays here', verbs: [{ id: 'release' }, { id: 'write' }] })
      expect((await row())!.state).toBe('ON_HOLD')
      expect(await inside(() => needsYouCount(NOW))).toBe(menu + 1)
      expect((await read()).top.canGo!.orderIds, 'not in "Print labels"').not.toContain(id)
      const line = (await inside(() => today(owner, NOW))).lines.find((one) => one.id === 'waits')!
      expect(line.count).toBe(menu + 1)
      const listed = async (view: string) => (await inside(() => allOrders(owner, { view, search: 'LATE-3' }, NOW))).rows.map((r) => r.number)
      expect([await listed('hold'), await listed('to_ship')]).toEqual([['LATE-3'], []])
      expect(await inside(() => bulkAsk('release', [id], NOW))).toMatchObject({ go: [], lines: [{ id, why: 'On hold: Wait for the boss', can: true }] })
      expect(await inside(() => bulkAsk('shipped', [id], NOW))).toMatchObject({ go: [], lines: [{ id, why: 'On hold: Wait for the boss', can: false }] })
      const window = (await inside(() => orderWindow(id, owner, NOW)))!
      expect([window.actions.hold.held, window.actions.release.held]).toEqual(['The parcel waits already.', null])
    } finally { await inside(() => releaseOrders({ orderIds: [id] }, 'user-1')) }
    expect([await inside(() => needsYouCount(NOW)), (await read()).top.canGo!.orderIds.includes(id)]).toEqual([menu, true])
    await inside(() => db().order.update({ where: { id }, data: { deletedAt: at(0) } }))
  }, 60_000) // the whole page is read a dozen times
  it('🔴 Amazon says why the buyer cancels: the row says it, but not to a person who may not read what buyers write', async () => {
    const shortOf = async (viewer: Parameters<typeof needsYou>[0] = owner) => (await read({}, viewer)).rows.find((r) => r.number === 'CANCEL-2')!.need!.short
    expect(await shortOf()).toBe('“Found cheaper somewhere else”. Not shipped. Does not count against us')
    expect(await shortOf({ ...owner, can: (right: string) => right !== 'messages.view' })).toBe('Not shipped. Does not count against us')
  })
  it('one tag on many orders, and off again exactly where it was put on', async () => {
    const id = async (number: string) => (await inside<any>(() => db().order.findFirstOrThrow({ where: { channelOrderId: number } }))).id as string
    const [a, b] = [await id('OK-1'), await id('SHORT-1')]
    const first = await inside(() => tagOrders([a], 'Gift', true))
    expect(first).toMatchObject({ tag: { name: 'Gift' }, orders: [a] })
    const both = await inside(() => tagOrders([a, b], 'gift', true))
    expect(both.orders, 'the one that had it already did not change').toEqual([b])
    expect((await read()).rows.find((r) => r.number === 'SHORT-1')!.tags.map((t) => t.name)).toEqual(['Gift'])
    expect((await inside(() => tagOrders(both.orders, 'Gift', false))).orders).toEqual([b])
    expect(await inside<any>(() => db().orderTag.findMany({ select: { orderId: true } }))).toEqual([{ orderId: a }])
    expect(await inside(() => tagOrders([a], 'Nobody made this', false))).toEqual({ tag: null, orders: [] })
    expect(await inside(() => tagOrders(['no-such-order'], 'A tag for nobody', true)), 'a tag is not made for orders that are not there').toEqual({ tag: null, orders: [] })
    expect(await inside<any>(() => db().tag.count({ where: { name: 'A tag for nobody' } }))).toBe(0)
  })
})
