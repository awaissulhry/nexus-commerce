/**
 * A buyer who takes size L in place of M needs one jacket, and it is an L. How much we need (the forecast, the suggestions) must not count
 * the M too; what was sold (the saved sums, the pages) stays as it was. Two ways lead there: a swap in a return, and "Change size" before
 * the parcel leaves. Real SQL (PGlite, production schema and policies). Invented buyers only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, returnsShop, sizedJacket } from '../../test-support/returns-app.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../forecast-signals.service.js', async (original) => ({ ...(await original<object>()), resolveForecastSignals: async () => new Map() }))
import { generateForecastForSeries } from '../forecast.service.js'
import { computeReplenishmentSuggestions } from '../replenishment/suggestions.service.js'
import { piecesNotWanted, refreshSalesAggregates } from '../sales-aggregate.service.js'

const DAY = 86_400_000
const db = () => database.client as any
const ago = (days: number) => new Date(Date.now() - days * DAY)
/** The day in Rome, as the table keeps it. */
const dayOf = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at)
const [M, L] = ['TEST-JACKET-M', 'TEST-JACKET-L']
let shop: Awaited<ReturnType<typeof returnsShop>>
let swapId: string, parcelId: string
const refresh = () => inside(() => refreshSalesAggregates({ from: ago(60), to: new Date() }))
const saved = () => inside(async () => (await db().dailySalesAggregate.findMany({ where: { sku: { in: [M, L] } }, orderBy: [{ sku: 'asc' }, { channel: 'asc' }], select: { sku: true, channel: true, unitsSold: true } })).map((r: any) => [r.sku, r.channel, r.unitsSold]))
const notWanted = () => inside(async () => (await piecesNotWanted(database.client as never, [M, L], ago(90))).map((p) => [p.sku, p.channel, p.marketplace, p.day, p.pieces]))

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 5 })
  const line = (id: string, size: string, over: object = {}) => ({ items: { create: [{ id, sku: `TEST-JACKET-${size}`, productId: `jacket-${size}`, quantity: 1, price: '100.00', ...over }] } })
  // Somebody keeps their M; it is needed.
  await shop.order({ channel: 'SHOPIFY', purchaseDate: ago(12), ...line('kept', 'M') })
  // Somebody else sends the M back for an L, as the desk does it (returns/desk/swap.ts, sendSwap).
  const first = await shop.order({ channel: 'SHOPIFY', purchaseDate: ago(10), ...line('swapped', 'M') })
  const back = await shop.ret({ id: first.id, channel: 'SHOPIFY' }, { items: { create: [{ id: 'back-line', sku: M, productId: 'jacket-M', quantity: 1, orderItemId: 'swapped' }] } })
  parcelId = (await shop.order({ channel: 'MANUAL', channelOrderId: 'SWAP-TEST-L', status: 'PROCESSING', totalPrice: '0', marketplace: null, purchaseDate: ago(3), replacesReturnId: back, ...line('new-size', 'L', { price: '0' }) })).id
  swapId = (await inside<any>(() => db().returnSwap.create({ data: { returnId: back, openReturnId: back, state: 'SENT', returnItemId: 'back-line', fromProductId: 'jacket-M', fromSku: M, toProductId: 'jacket-L', toSku: L, quantity: 1, keptUntil: ago(-3), newOrderId: parcelId, sentAt: ago(3) } }))).id
  await refresh()
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('🔴 a swap in a return: M came back, L went out', () => {
  it('the saved sums keep both pieces: each left the shelf', async () => {
    expect(await saved()).toEqual([[L, 'MANUAL', 1], [M, 'SHOPIFY', 1], [M, 'SHOPIFY', 1]])
  })
  it('one M of the two was not wanted: the one that came back, on the day it was bought', async () => {
    expect(await notWanted()).toEqual([[M, 'SHOPIFY', 'IT', dayOf(ago(10)), 1]])
  })
  it('not while the new size is only kept, and not when its parcel was cancelled: then nobody sent an L', async () => {
    const swap = (state: string) => inside(() => db().returnSwap.update({ where: { id: swapId }, data: { state } }))
    const parcel = (status: string) => inside(() => db().order.update({ where: { id: parcelId }, data: { status } }))
    await swap('KEPT'); expect(await notWanted()).toEqual([]); await swap('SENT')
    await parcel('CANCELLED'); expect(await notWanted()).toEqual([]); await parcel('PROCESSING')
    expect(await notWanted()).toHaveLength(1)
  })
  it('another business reads none of it', async () => {
    expect(await withWorkspace({ workspaceId: 'test_other_business', actorUserId: null, membershipId: null, roleKeys: [] }, () => piecesNotWanted(database.client as never, [M, L], ago(90)))).toEqual([])
  })
  it('the forecast of M counts the M that was kept, and no more', async () => {
    const forecast = (sku: string, channel: string, marketplace: string) => inside(async () => {
      await generateForecastForSeries({ sku, channel, marketplace, productType: null })
      const rows = await db().replenishmentForecast.findMany({ where: { sku, channel, marketplace } })
      return rows.reduce((n: number, r: any) => n + Number(r.forecastUnits), 0)
    })
    const both = await forecast(M, 'SHOPIFY', 'IT')
    expect(both).toBeGreaterThan(0)
    // The same shop where the second M was never sold at all: the forecast is the same.
    const day = new Date(`${dayOf(ago(10))}T00:00:00Z`)
    await inside(() => db().dailySalesAggregate.updateMany({ where: { sku: M, day }, data: { unitsSold: 0 } }))
    const alone = await forecast(M, 'SHOPIFY', 'IT')
    await refresh()
    expect(both).toBeCloseTo(alone, 2)
  })
  it('the suggestions count one M and one L in the last 30 days', async () => {
    const { suggestions } = await inside<any>(() => computeReplenishmentSuggestions({ window: 30 } as never))
    const units = (sku: string) => suggestions.find((s: any) => s.sku === sku)?.unitsSold30d
    expect([units(M), units(L)]).toEqual([1, 1])
  })
})

describe('🔴 "Change size" before the parcel leaves', () => {
  it('the sums say the new size alone; a row that a report of Amazon wrote keeps the old one, and that one was not wanted', async () => {
    await shop.order({ channel: 'AMAZON', purchaseDate: ago(8), status: 'PROCESSING', items: { create: [{ id: 'changed', sku: L, productId: 'jacket-L', orderedSku: M, orderedProductId: 'jacket-M', quantity: 1, price: '100.00' }] } })
    await refresh()
    const amazon = async () => (await saved()).filter((r: unknown[]) => r[1] === 'AMAZON')
    expect(await amazon()).toEqual([[L, 'AMAZON', 1]])
    expect((await notWanted()).filter((r) => r[1] === 'AMAZON'), 'right by itself').toEqual([])
    await inside(() => db().dailySalesAggregate.create({ data: { sku: M, channel: 'AMAZON', marketplace: 'IT', day: new Date(`${dayOf(ago(8))}T00:00:00Z`), unitsSold: 1, source: 'AMAZON_REPORT' } }))
    await refresh()
    expect(await amazon()).toEqual([[L, 'AMAZON', 1], [M, 'AMAZON', 1]])
    expect((await notWanted()).filter((r) => r[1] === 'AMAZON')).toEqual([[M, 'AMAZON', 'IT', dayOf(ago(8)), 1]])
  })
})
