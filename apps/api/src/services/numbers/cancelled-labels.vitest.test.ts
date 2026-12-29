/**
 * An order is cancelled, but its label was bought and stays paid (25 December 2026): it brought nothing and cost the label. The card of
 * the order says it, and Profit counts it as shipping on the day the label was made; nothing for the accountant changes. The October of test-support/numbers-shop.ts. Real SQL (PGlite, production schema and policies).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inShop, numbersShop, oct } from '../../test-support/numbers-shop.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { LABEL_STILL_PAID, NOBODY_KNOWS_YET } from '../fulfillment/label-still-paid.js'
import { taxFile } from '../insights/tab-files.js'
import { profitTab, TAX_FILES } from '../insights/tabs.js'
import { paidLabelOf, readCancelledLabels } from './cancelled-labels.js'
import { NO_FILTER, readBook, tally, total, type NumbersFilter } from './numbers.js'
import { periodOf, rangeOfDays } from './period.js'

const db = () => database.client as any
const order = (id: string, status: string, more: Record<string, unknown> = {}) => db().order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, purchaseDate: oct(20), totalPrice: '122.00', currencyCode: 'EUR', status, customerName: 'Test Buyer', customerEmail: `${id}@example.test`, shippingAddress: { countryCode: 'IT' }, ...more } })
const parcel = (id: string, orderId: string, more: Record<string, unknown>) => db().shipment.create({ data: { id, orderId, carrierCode: 'SENDCLOUD', status: 'CANCELLED', cancelledAt: oct(21), labelUrl: 'https://example.test/label.pdf', labelPrintedAt: oct(20), costCents: 590, currencyCode: 'EUR', ...more } })
const STAYS = { heldReason: `${LABEL_STILL_PAID}: the carrier did not take it back.` }
const of = (id: string) => inShop(() => paidLabelOf(id))
const october = (filter: NumbersFilter = NO_FILTER) => inShop(() => readBook(rangeOfDays('2026-10-01', '2026-10-31', 'Europe/Rome'), filter, { now: oct(31, 23) }))
const asked = () => ({ period: periodOf({ key: 'custom', first: '2026-10-01', last: '2026-10-31', compare: 'none' }, 'Europe/Rome', oct(31, 23)), filter: { ...NO_FILTER, brands: [] }, fresh: true }) as never

beforeAll(async () => {
  database = await formulaDatabase()
  await numbersShop(database)
  await inShop(async () => {
    await order('off-paid', 'CANCELLED'); await parcel('p1', 'off-paid', STAYS)
    await order('off-went', 'CANCELLED'); await parcel('p2', 'off-went', { status: 'SHIPPED', cancelledAt: null, shippedAt: oct(21) }); await parcel('p2b', 'off-went', { ...STAYS, costCents: 410 })
    await order('off-back', 'CANCELLED'); await parcel('p3', 'off-back', {})
    await order('off-draft', 'CANCELLED'); await parcel('p4', 'off-draft', { status: 'DRAFT', cancelledAt: null, labelUrl: null, labelPrintedAt: null })
    await order('off-open', 'CANCELLED'); await parcel('p10', 'off-open', { heldReason: `${LABEL_STILL_PAID}: Sendcloud ${NOBODY_KNOWS_YET}: timeout.`, labelPrintedAt: oct(25), costCents: 700 })
    await order('off-bin', 'CANCELLED'); await parcel('p5', 'off-bin', { ...STAYS, deletedAt: oct(22) })
    await order('off-mock', 'CANCELLED'); await parcel('p9', 'off-mock', { ...STAYS, trackingNumber: 'MOCK12345' })
    await order('off-price', 'CANCELLED'); await parcel('p6', 'off-price', { ...STAYS, costCents: null })
    await order('off-pound', 'CANCELLED'); await parcel('p7', 'off-pound', { ...STAYS, costCents: 400, currencyCode: 'GBP' })
    await order('sold', 'SHIPPED'); await parcel('p8', 'sold', { status: 'SHIPPED', cancelledAt: null, shippedAt: oct(21) })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the paid label of a cancelled order', () => {
  it('🔴 a label that the carrier did not take back, and one that went out all the same, cost what they cost', async () => {
    expect(await of('off-paid')).toEqual({ labels: 1, cents: 590, open: 0 })
    expect(await of('off-went')).toEqual({ labels: 2, cents: 1000, open: 0 })
    // £4.00 at 0.80 pounds for a euro.
    expect(await of('off-pound')).toEqual({ labels: 1, cents: 500, open: 0 })
  })
  it('🔴 a price nobody knows is not known, never 0', async () => {
    expect(await of('off-price')).toEqual({ labels: 1, cents: null, open: 0 })
  })
  it('🔴 while the carrier has not answered, the card says so', async () => {
    expect(await of('off-open')).toEqual({ labels: 1, cents: 700, open: 1 })
  })
  it('a voided label, a parcel without a label, one in the recycle bin, a made-up one and the label of a sale are not in it', async () => {
    expect([await of('off-back'), await of('off-draft'), await of('off-bin'), await of('off-mock'), await of('sold')]).toEqual([null, null, null, null, null])
  })
  it('the same rule reads the labels of some days: by the day the label was made', async () => {
    const days = (from: Date, to: Date) => inShop(() => readCancelledLabels({ span: { from, to } })).then((rows) => rows.map((r) => r.orderId).sort())
    expect(await days(oct(20, 0), oct(21, 0))).toEqual(['off-paid', 'off-pound', 'off-price', 'off-went', 'off-went'])
    expect(await days(oct(21, 0), oct(31, 0))).toEqual(['off-open'])
  })
})

describe('in Profit', () => {
  /** Insights holds a read for one second, also a `fresh` one (tabs.ts `shared`): a quicker second look would be the first answer again. */
  const readAgain = () => new Promise((done) => setTimeout(done, 1_100))
  /** The same October with every parcel of a cancelled order voided: what the numbers said before. */
  const without = async <T>(work: () => Promise<T>): Promise<T> => {
    const mine = ['p1', 'p2', 'p2b', 'p6', 'p7', 'p10'], kept = await inShop(() => db().shipment.findMany({ where: { id: { in: mine } }, select: { id: true, deletedAt: true } }))
    await inShop(() => db().shipment.updateMany({ where: { id: { in: mine } }, data: { deletedAt: oct(30) } }))
    await readAgain()
    try { return await work() } finally { for (const { id, deletedAt } of kept) await inShop(() => db().shipment.update({ where: { id }, data: { deletedAt } })); await readAgain() }
  }
  it('🔴 it counts once as shipping, on the day the label was made; every other part stays to the cent', async () => {
    const before = total(await without(october)), book = await october(), after = total(book)
    // 5.90 + 10.00 + 5.00 on 20 October are sure; 7.00 on the 25th waits for the carrier. The one without a price is in no sum.
    expect(after.shipping.eur - before.shipping.eur).toBe(590 + 1000 + 500 + 700)
    expect(after.shipping.estimate - before.shipping.estimate).toBe(700)
    expect(after.profit! - before.profit!).toBe(-2790)
    for (const part of ['paid', 'vat', 'sales', 'orders', 'pieces', 'refunds', 'refundedOrders', 'fees', 'returnLabels', 'ads', 'goods', 'notCounted', 'notCountedSales'] as const) expect(after[part], part).toEqual(before[part])
    expect(after.sales - after.refunds - after.fees.eur - after.shipping.eur - after.returnLabels.eur - after.ads.eur - after.goods.eur - after.notCounted).toBe(after.profit)
    const by = (key: 'day' | 'channel' | 'market') => [...tally(book, (f) => f[key] as string, key === 'day' ? 'days' : undefined)]
    const old = await without(october), was = (key: 'day' | 'channel' | 'market') => new Map([...tally(old, (f) => f[key] as string, key === 'day' ? 'days' : undefined)].map(([k, t]) => [k, t.shipping.eur]))
    const more = (key: 'day' | 'channel' | 'market') => { const then = was(key); return by(key).map(([k, t]) => [k, t.shipping.eur - (then.get(k) ?? 0)] as const).filter(([, eur]) => eur !== 0) }
    expect(more('day')).toEqual([['2026-10-20', 2090], ['2026-10-25', 700]])
    expect(more('channel')).toEqual([['SHOPIFY', 2790]])
    expect(more('market')).toEqual([['IT', 2790]])
    expect(total(await october({ channels: ['EBAY'], markets: [] })).shipping).toEqual(total(await without(() => october({ channels: ['EBAY'], markets: [] }))).shipping)
  })
  it('🔴 the page says it, with what is open and what has no price', async () => {
    expect((await inShop(() => profitTab(asked()))).about).toMatchObject({ cancelledLabels: { labels: 6, eur: 2790, open: 1, notKnown: 1 } })
    expect((await without(() => inShop(() => profitTab(asked())))).about).toMatchObject({ cancelledLabels: null })
  })
  it('🔴 once the carrier gave the money back, it is in no sum any more: never twice', async () => {
    const before = total(await october()).shipping.eur
    // What "Void label" writes on a parcel of a cancelled order (shipment.service.ts LABEL_GONE).
    await inShop(() => db().shipment.update({ where: { id: 'p10' }, data: { heldReason: null, costCents: null, labelUrl: null, labelPrintedAt: null } }))
    expect(total(await october()).shipping.eur - before).toBe(-700)
    expect(await of('off-open')).toBeNull()
  })
  it('🔴 no file and no number for the accountant changes by a cent', async () => {
    const files = async () => { const out: Record<string, string> = {}; for (const f of TAX_FILES) out[f] = String((await inShop(() => taxFile(asked(), f))).body); return out }
    const profit = async () => (await inShop(() => profitTab(asked()))).totals.profit
    const [then, profitThen] = await without(async () => [await files(), await profit()] as const), now = await files()
    // The two looks are two reads: the same labels do move the profit.
    expect(await profit()).toBeLessThan(profitThen!)
    for (const f of TAX_FILES) expect(now[f], f).toBe(then[f])
    expect(then.orders.split('\n').length).toBeGreaterThan(5)
  })
})
