/**
 * Today: each number is the number of its own area, a part that breaks says so and takes nothing with it, and the layout is a
 * person's own. Real SQL (PGlite, production schema and policies). Invented rows only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SYSTEM_ROLES } from '@nexus/shared/permissions'

// It is noon: between 00:00 and 03:00 in Italy an order of some hours ago is an order of yesterday.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${new Date().toISOString().slice(0, 10)}T11:00:00Z`) })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
const broken = vi.hoisted(() => ({ reviews: false }))
vi.mock('../reviews/review-counts.service.js', () => ({ reviewsNeedReplyCount: async () => { if (broken.reviews) throw new Error('down'); return 0 } }))
// The real count is one line of SQL in a module that loads every tool of Claude: seconds in a cold test, nothing in a running API.
vi.mock('../agent-fleet/approval-queue.service.js', () => ({ approvalsNeedYouCount: async () => 0 }))
import { shipQueueToShipCount } from '../fulfillment/shipment-read.service.js'
import { threadCounts } from '../messages/thread-read.js'
import { needsYou } from '../orders/needs-you.js'
import { returnTabs } from '../returns/desk/read.js'
import { todayChannels, todaySales } from './sales.js'
import { readLayout, saveLayout, today } from './today.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const HOUR = 3_600_000
const at = (h: number) => new Date(Date.now() + h * HOUR)
const owner = { can: () => true, seesMoney: true, userId: 'user-1' }
const line = async (id: string, viewer = owner as { can: (right: string) => boolean; seesMoney: boolean; userId: string }) => (await inside(() => today(viewer))).lines.find((l) => l.id === id)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().product.create({ data: { id: 'glove', sku: 'glove', name: 'Guanto', basePrice: '1', costPrice: '40' } })
    await db().stockLocation.create({ data: { id: 'here', code: 'HERE', name: 'here', type: 'WAREHOUSE', isActive: true } })
    await db().stockLevel.create({ data: { productId: 'glove', locationId: 'here', quantity: 9, available: 9 } })
    const order = (id: string, over: Record<string, unknown> = {}) => db().order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: id, marketplace: 'IT', status: 'PROCESSING', totalPrice: '122', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: 'x@example.test', purchaseDate: new Date(), shipByDate: at(-1), shippingAddress: { address1: 'Via 1', city: 'Torino', country_code: 'IT', phone: '1' }, items: { create: [{ sku: 'glove', productId: 'glove', quantity: 1, price: '122' }] }, ...over } })
    await order('t-late')
    await order('t-wrote', { shipByDate: at(60) })
    await order('t-week', { status: 'DELIVERED', purchaseDate: at(-24 * 7 - 0.05), shipByDate: null, totalPrice: '61' })
    await order('t-back', { status: 'DELIVERED', purchaseDate: at(-24 * 20), shippedAt: at(-24 * 18) })
    await db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: 'order:t-wrote', orderId: 't-wrote', buyerName: 'Marco Prova', state: 'TO_ANSWER', topic: 'DELIVERY', answerSince: at(-2), answerBy: at(20), clockKind: 'GOAL', lastInAt: at(-2), lastWords: 'segreto' } })
    await db().return.create({ data: { orderId: 't-back', channel: 'SHOPIFY', status: 'REQUESTED' } })
    await db().purchaseOrder.create({ data: { id: 'po-late', poNumber: 'PO-LATE', status: 'SUBMITTED', submittedAt: at(-24 * 30), expectedDeliveryDate: at(-24 * 6), items: { create: [{ sku: 'glove', productId: 'glove', quantityOrdered: 4, unitCostCents: 100 }] } } })
    await db().channelConnection.create({ data: { id: 'shop', channelType: 'SHOPIFY', displayName: 'prova-shop', isActive: true, authStatus: 'needs_reauth' } })
    await db().channelConnection.create({ data: { id: 'bay', channelType: 'EBAY', displayName: 'prova-bay', isActive: true, authStatus: 'connected', lastSyncAt: at(-0.1) } })
  })
}, 240_000)
afterAll(async () => { vi.useRealTimers(); await database?.close() })

describe('the list of work', () => {
  it('🔴 every number is the number of its own page and of the menu', async () => {
    const view = await inside(() => today(owner))
    const count = (id: string) => view.lines.find((l) => l.id === id)?.count ?? 0
    const [needs, chats, returns] = await Promise.all([inside(() => needsYou(owner)), inside(() => threadCounts()), inside(() => returnTabs())])
    expect({ waits: count('waits'), messages: count('messages'), returns: count('returns') }).toEqual({ waits: needs.count, messages: chats.answer, returns: returns.todo })
    expect([count('ship'), needs.top.late]).toEqual([1, 1])
    expect(await inside(() => shipQueueToShipCount())).toBe(2)
    expect(view.waiting!.map((r) => r.number)).toEqual(['t-wrote'])
    // "Print 1 label" is pressed on Today: the same orders as the bar of Needs you, the soonest first as a row.
    expect([view.print!.orders.map((o) => o.id), view.print!.first.map((r) => r.id)]).toEqual([needs.top.canGo!.orderIds, needs.top.canGo!.orderIds.slice(0, 2)])
    expect(view.lines.find((l) => l.id === 'ship')!.tag).toBe('1 late')
    // The sentence and the button count the same orders: every open one that can go now.
    const go = needs.top.canGo!.count
    expect(view.lines.find((l) => l.id === 'ship')!.words).toMatch(new RegExp(`^${go} open orders? can get (its|their) label now`))
    expect(view.lines.find((l) => l.id === 'ship')!.button!.label).toBe(`Print ${go} ${go === 1 ? 'label' : 'labels'}`)
  })
  it('🔴 red first; what needs nobody stands in "All good", not as a line with 0', async () => {
    const view = await inside(() => today(owner))
    const tones = view.lines.filter((l) => l.state === 'OPEN').map((l) => l.tone)
    expect(tones).toEqual([...tones].sort((a, b) => ['danger', 'warning', 'info', 'neutral'].indexOf(a) - ['danger', 'warning', 'info', 'neutral'].indexOf(b)))
    expect(view.lines.filter((l) => l.state === 'OPEN').every((l) => l.count! > 0)).toBe(true)
    expect(view.allGood).toEqual(expect.arrayContaining(['reviews', 'approvals', 'tracking numbers']))
    expect(view.lines.find((l) => l.id === 'signins')).toMatchObject({ count: 1, tone: 'danger', examples: [{ words: 'Shopify', detail: 'prova-shop' }], button: { label: 'Sign in again' } })
  })
  it('🔴 a late purchase order opens its own window, not the list', async () => {
    const late = (await inside(() => today(owner))).lines.find((l) => l.examples.some((e) => e.words.startsWith('PO-LATE')))
    expect(late!.examples[0]).toMatchObject({ words: 'PO-LATE is 6 days late', href: '/fulfillment/replenishment/purchase-orders?view=all&po=po-late' })
  })
  it('🔴 a part that breaks says "Not read", never 0, and the others are there', async () => {
    broken.reviews = true
    try {
      const view = await inside(() => today(owner))
      expect(view.lines.find((l) => l.id === 'reviews')).toMatchObject({ state: 'NOT_READ', count: null, words: expect.stringContaining('Not read') })
      expect(view.allGood).not.toContain('reviews')
      expect(view.lines.find((l) => l.id === 'ship')).toMatchObject({ state: 'OPEN', count: 1 })
    } finally { broken.reviews = false }
  })
  it('🔴 the person who packs sees what to ship and the numbers that were not sent; nobody is sent to a page that is closed to them', async () => {
    const as = (role: keyof typeof SYSTEM_ROLES) => { const held = new Set<string>(SYSTEM_ROLES[role].permissions); return { can: (right: string) => held.has(right), seesMoney: false, userId: role } }
    for (const role of ['FULFILLMENT', 'ADMIN', 'OPS_MANAGER'] as const) {
      const view = await inside(() => today(as(role)))
      expect(view.lines.find((l) => l.id === 'ship'), role).toMatchObject({ state: 'OPEN', count: 1 })
      expect(view.lines.find((l) => l.id === 'tracking')?.state ?? 'OPEN', role).toBe('OPEN')
    }
    const viewer = await inside(() => today(as('VIEWER')))
    for (const id of ['prices', 'approvals']) expect(viewer.lines.find((l) => l.id === id), id).toMatchObject({ state: 'NO_RIGHT', button: null })
  })
  it('🔴 without the right for an area: the line without its number, and nothing of its content', async () => {
    const helper = { can: (right: string) => !['messages.view', 'orders.view'].includes(right), seesMoney: false, userId: 'u2' }
    expect(await line('messages', helper)).toMatchObject({ state: 'NO_RIGHT', count: null, examples: [] })
    expect((await inside(() => today(helper))).waiting).toBeNull()
    expect(JSON.stringify(await inside(() => today(helper)))).not.toMatch(/segreto|t-wrote/)
  })
})

describe('sales and channels', () => {
  it('🔴 today adds up from the 14 days; the profit only for a person who may see money', async () => {
    const sales = await inside(() => todaySales(owner))
    expect(sales.today).toEqual({ sales: 20000, orders: 2 })
    expect(sales.days).toHaveLength(14)
    // Last week's order of this weekday, earlier in the day; one that came later that day does not count yet.
    expect(sales.before.today).toBe(5000)
    expect(sales.days.at(-1)).toMatchObject(sales.today)
    expect(sales.profit!.month).toBeGreaterThan(0)
    expect(await inside(() => todaySales({ ...owner, seesMoney: false }))).toMatchObject({ profit: null, seesMoney: false, today: { sales: 20000 } })
  })
  it('each account says if it works', async () => {
    const { rows } = await inside(() => todayChannels())
    expect(rows).toMatchObject([{ name: 'eBay', state: 'OK', words: expect.stringContaining('Read 6 min ago'), today: { orders: 0 } }, { name: 'Shopify', state: 'SIGN_IN', words: 'The sign-in ended', today: { sales: 20000, orders: 2 } }])
  })
})

describe('parcels that are ready and still here', () => {
  it('🔴 one line with the number of End of day, and the way there; red-hot only when a label is old; not for who may not ship', async () => {
    expect((await inside(() => today(owner))).allGood).toContain('parcels for the courier')
    const parcel = (id: string, over: Record<string, unknown>) => inside(() => db().shipment.create({ data: { id, carrierCode: 'SENDCLOUD', status: 'LABEL_PRINTED', labelPrintedAt: at(-3), items: { create: [{ sku: 'glove', quantity: 1 }] }, ...over } }))
    await parcel('w-one', {})
    expect(await line('courier')).toEqual({ id: 'courier', label: 'Parcels that wait for the courier', state: 'OPEN', count: 1, tone: 'neutral', tag: null, words: 'Ready, not marked shipped yet', examples: [], button: { label: 'Open End of day', href: '/fulfillment/outbound/end-of-day' } })
    await parcel('w-old', { labelPrintedAt: at(-60) })
    await parcel('w-own', { carrierCode: 'MANUAL', status: 'PACKED', labelPrintedAt: null, trackingNumber: 'T-1' })
    await parcel('w-own-no-number', { carrierCode: 'MANUAL', status: 'PACKED', labelPrintedAt: null })
    expect(await line('courier')).toMatchObject({ count: 3, tone: 'warning', tag: '1 over 2 days', words: 'Ready, not marked shipped yet · 1 with your own courier' })
    expect(await line('courier', { can: (right: string) => right !== 'outbound.manage', seesMoney: false, userId: 'u3' })).toMatchObject({ state: 'NO_RIGHT', count: null, button: null })
  })
})

describe('the layout', () => {
  it('🔴 is a person\u2019s own; every part stays reachable, and nonsense is dropped', async () => {
    expect(await inside(() => saveLayout('anna', { order: ['sales', 'needs', 'sales', 'x'], hidden: ['week', 7] }))).toEqual({ order: ['sales', 'needs', 'channels', 'week', 'happened'], hidden: ['week'] })
    expect(await inside(() => readLayout('bruno'))).toEqual({ order: ['needs', 'sales', 'channels', 'week', 'happened'], hidden: [] })
  })
})

it('the routes answer', async () => {
  const { default: routes } = await import('../../routes/today.routes.js')
  const app: FastifyInstance = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'user-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' })
  for (const url of ['/api/today', '/api/today/sales', '/api/today/channels', '/api/today/layout']) expect((await app.inject(url)).statusCode, url).toBe(200)
  expect((await app.inject({ method: 'PUT', url: '/api/today/layout', payload: { order: ['week'], hidden: [] } })).json().order[0]).toBe('week')
  await app.close()
})
