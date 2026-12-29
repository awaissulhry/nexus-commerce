/**
 * Outbound › Removals: the nightly read of Amazon's two lists and the page's read, on a real PostgreSQL with every business policy
 * (PGlite), business profiles ON.
 *
 *   read      an order, its lines, its parcels; read twice = nothing twice; a parcel that gets its number later stays one parcel
 *   told      a kind Nexus has no row for, a parcel without its order, a list that Amazon does not give, columns Nexus does not know
 *   nothing   Amazon's "cancelled, nothing in it" is an empty list; the switch off asks nothing
 *   page      open and done, the filters, pieces received in Inbound, the fee only for who may see it
 *   inbound   one press expects one parcel (a draft, no stock); a second press opens the same; a typed number is joined
 *   apart     two businesses never see each other's removals
 *
 * Values are made up (public repo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({ ...(await importOriginal<object>()), getAmazonRegion: vi.fn(async () => 'eu') }))
type Asked = { reportType: string; accountId?: string; marketplaceIds?: string[]; dataStartTime: Date; dataEndTime: Date }
const amazon = vi.hoisted(() => ({ orders: '', parcels: '', fail: null as string | null, asked: [] as Asked[] }))
vi.mock('../sp-api-reports.service.js', () => ({
  fetchSpApiReport: vi.fn(async (a: Asked) => {
    amazon.asked.push(a)
    const orders = a.reportType.includes('REMOVAL_ORDER')
    if (amazon.fail && a.reportType.includes(amazon.fail)) throw new Error('sp-api-reports: report 1 ended with terminal status FATAL')
    // Amazon lists what was asked for in the days it is asked for.
    const [head, ...rows] = (orders ? amazon.orders : amazon.parcels).split('\r\n').filter(Boolean)
    const mine = rows.filter((r) => { const at = Date.parse(r.split('\t')[0]!); return Number.isNaN(at) || (at >= a.dataStartTime.getTime() && at < a.dataEndTime.getTime()) })
    const payload = mine.length ? [head, ...mine].join('\r\n') : ''
    if (!payload) throw new Error('sp-api-reports: report 1 ended with terminal status CANCELLED')
    return { payload }
  }),
}))

import { NIGHT_DAYS, otherKindsFrom, readAmazonRemovals, removalReadSummary } from './ingest.service.js'
import { readRemovals, removalsQuery } from './read.service.js'
import { expectParcel } from './arrival.service.js'
import { amazonRemovalsRead, runAmazonRemovalsReadOnce } from '../../jobs/amazon-removals-read.job.js'

const A = 'rm_alpha', B = 'rm_bravo'
const inside = <T>(id: string, work: () => Promise<T>) => withWorkspace({ workspaceId: id, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const NOW = new Date('2026-12-28T01:25:00Z')
const FAR = 'request-date\torder-id\torder-source\torder-type\torder-status\tlast-updated-date\tsku\tfnsku\tdisposition\trequested-quantity\tcancelled-quantity\tdisposed-quantity\tshipped-quantity\tin-process-quantity\tremoval-fee\tcurrency'
const HEAD = 'request-date\torder-id\tshipment-date\tsku\tfnsku\tdisposition\tshipped-quantity\tcarrier\ttracking-number\tremoval-order-type'
const order = (id: string, sku: string, o: { type?: string; status?: string; cond?: string; asked?: number; cancelled?: number; disposed?: number; shipped?: number; open?: number; fee?: string; at?: string } = {}) =>
  [o.at ?? '2026-12-03T09:00:00+00:00', id, 'Seller', o.type ?? 'Return', o.status ?? 'Processing', '2026-12-20T09:00:00+00:00', sku, `X00${sku}`, o.cond ?? 'Sellable', o.asked ?? 4, o.cancelled ?? 0, o.disposed ?? 0, o.shipped ?? 0, o.open ?? 0, o.fee ?? '', o.fee ? 'EUR' : ''].join('\t')
const parcel = (id: string, sku: string, qty: number, o: { carrier?: string; number?: string; cond?: string; day?: string } = {}) =>
  ['2026-12-03T09:00:00+00:00', id, o.day ?? '2026-12-18T09:00:00+00:00', sku, `X00${sku}`, o.cond ?? 'Sellable', qty, o.carrier ?? 'UPS', o.number ?? '', 'Return'].join('\t')
const file = (head: string, ...rows: string[]) => [head, ...rows].join('\r\n') + '\r\n'
const page = (q: Record<string, unknown> = {}, fees = false, who = A) => inside(who, () => readRemovals(removalsQuery(q), fees))
const night = (who = A, now = NOW) => inside(who, () => readAmazonRemovals(now))

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  for (const id of [A, B]) {
    await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [id])
    await inside(id, async () => {
      await db().channelConnection.create({ data: { channelType: 'AMAZON', displayName: `Shop ${id}`, externalAccountId: `SELLER-${id}`, isActive: true } as never })
      for (const [code, marketplaceId] of [['DE', 'A1PA6795UKMFR9'], ['IT', 'APJ6JRA9NG5V4']]) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId, isActive: true, isParticipating: true } as never })
    })
  }
  await inside(A, async () => {
    await db().warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } as never })
    await db().product.create({ data: { sku: 'BAG-1', name: 'Tank bag', basePrice: '10.00' } as never })
  })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)
beforeEach(async () => {
  Object.assign(amazon, { orders: '', parcels: '', fail: null, asked: [] })
  vi.stubEnv('NEXUS_ENABLE_AMAZON_REMOVALS_READ', '')
  for (const id of [A, B]) await inside(id, async () => { await db().fbaRemovalOrder.deleteMany({}); await db().inboundShipment.deleteMany({}); await db().cronRun.deleteMany({}) })
})

describe('the nightly read', () => {
  it('asks Amazon for ONE list of all markets of the account, and keeps what it says', async () => {
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { asked: 3, shipped: 2, open: 1, fee: '1.20' }), order('RM1', 'BAG-1', { cond: 'Unsellable', asked: 1, cancelled: 1, fee: '0.40' }), order('RM2', 'OTHER', { type: 'Disposal', status: 'Completed', asked: 5, disposed: 5 }))
    amazon.parcels = file(HEAD, parcel('RM1', 'BAG-1', 2))
    expect(await night()).toMatchObject({ accounts: 1, orders: 2, created: 2, updated: 0, parcels: 1, newParcels: 1, noOrder: 0, problems: [] })
    // 180 days the first time, in lists of 90; every market in one list, so nothing is counted twice.
    expect(amazon.asked).toHaveLength(4)
    expect(amazon.asked.every((a) => a.marketplaceIds!.join() === 'A1PA6795UKMFR9,APJ6JRA9NG5V4')).toBe(true)
    const { rows, counts } = await page()
    expect(counts).toEqual({ open: 1, done: 1 })
    expect(rows[0]).toMatchObject({
      orderId: 'RM1', type: 'RETURN', status: 'IN_PROGRESS', statusWords: 'In progress', askedAt: '2026-12-03T09:00:00.000Z', account: null,
      total: { asked: 4, shipped: 2, disposed: 0, cancelled: 1, inProcess: 1 }, lines: [{ sku: 'BAG-1', name: 'Tank bag', asked: 4, sellable: 3, unsellable: 1 }],
      parcels: [{ carrier: 'UPS', tracking: null, pieces: 2, arrival: null }],
    })
    expect((await page({ view: 'done' })).rows[0]).toMatchObject({ orderId: 'RM2', type: 'DISPOSE', status: 'COMPLETED', total: { asked: 5, disposed: 5 }, lines: [{ sku: 'OTHER', productId: null, name: null }] })
  })

  it('read twice, nothing is there twice; a parcel that gets its number later stays one parcel', async () => {
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { open: 4 }))
    amazon.parcels = file(HEAD, parcel('RM1', 'BAG-1', 4, { carrier: '' }))
    await night()
    expect(await night()).toMatchObject({ orders: 1, created: 0, updated: 0, parcels: 1, newParcels: 0 })
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { shipped: 4, status: 'Completed' }))
    amazon.parcels = file(HEAD, parcel('RM1', 'BAG-1', 4, { number: '1ZTEST0001' }))
    expect(await night()).toMatchObject({ created: 0, updated: 1, parcels: 1, newParcels: 0 })
    const { rows } = await page({ view: 'done' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ total: { asked: 4, shipped: 4 }, parcels: [{ tracking: '1ZTEST0001', pieces: 4 }] })
  })

  it('goes back to the oldest removal that is still open', async () => {
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { open: 4, at: '2026-09-20T09:00:00+00:00' }))
    await night()
    amazon.asked = []
    await night()
    expect(amazon.asked[0]!.dataStartTime.toISOString().slice(0, 10)).toBe('2026-09-19')
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { status: 'Completed', at: '2026-09-20T09:00:00+00:00' }))
    await night()
    amazon.asked = []
    await night()
    expect(amazon.asked[0]!.dataStartTime.getTime()).toBe(NOW.getTime() - NIGHT_DAYS * 86_400_000)
  })

  it("tells what it cannot keep: another kind of order, a parcel without its order, Amazon's own word for a state", async () => {
    amazon.orders = file(FAR, order('LQ1', 'BAG-1', { type: 'Liquidations' }), order('LQ1', 'OTHER', { type: 'Liquidations' }), order('RM3', 'BAG-1', { status: 'On hold' }))
    amazon.parcels = file(HEAD, parcel('OLD', 'BAG-1', 1))
    const r = await night()
    expect(r).toMatchObject({ orders: 1, otherKinds: { Liquidations: 1 }, noOrder: 1 })
    expect(otherKindsFrom(removalReadSummary(r))).toEqual([{ word: 'Liquidations', orders: 1 }])
    expect((await page()).rows).toMatchObject([{ orderId: 'RM3', status: 'SENT', statusWords: 'On hold' }])
  })

  it('an empty answer is no fault; a list that does not come, or has other columns, is told and wipes nothing', async () => {
    expect(await night()).toMatchObject({ accounts: 1, orders: 0, parcels: 0, problems: [] })
    amazon.orders = file(FAR, order('RM1', 'BAG-1'))
    await night()
    amazon.fail = 'REMOVAL_SHIPMENT'
    expect((await night()).problems[0]).toMatch(/^Shop rm_alpha, the parcels: .*FATAL/)
    amazon.fail = null
    amazon.orders = 'data-richiesta\tordine\r\nieri\tRM9\r\n'
    expect((await night()).problems[0]).toMatch(/columns that Nexus does not know: data-richiesta, ordine/)
    expect((await page()).rows).toHaveLength(1)
  })

  it('the switch: off asks nothing and leaves no run; on leaves its run, and the page says when', async () => {
    amazon.orders = file(FAR, order('RM1', 'BAG-1'))
    await inside(A, () => runAmazonRemovalsReadOnce(NOW))
    expect(amazon.asked).toEqual([])
    expect(await inside(A, () => db().cronRun.count())).toBe(0)
    expect(await inside(A, () => amazonRemovalsRead(NOW))).toMatchObject({ cronStatus: 'NOT_CONFIGURED' })
    expect((await page()).read).toMatchObject({ lastReadAt: null, problem: null, running: false })
    vi.stubEnv('NEXUS_ENABLE_AMAZON_REMOVALS_READ', '1')
    await inside(A, () => runAmazonRemovalsReadOnce(NOW))
    expect(await inside(A, () => db().cronRun.findFirst())).toMatchObject({ jobName: 'amazon-removals-read', status: 'SUCCESS' })
    expect((await page()).read.lastReadAt).not.toBeNull()
    amazon.fail = 'REMOVAL'
    await inside(A, () => runAmazonRemovalsReadOnce(NOW))
    expect((await page()).read.problem?.words).toMatch(/FATAL/)
  })
})

describe('the page', () => {
  beforeEach(async () => {
    amazon.orders = file(FAR, order('RM1', 'BAG-1', { fee: '1.20' }), order('RM2', 'OTHER', { type: 'Disposal' }), order('RM3', 'BAG-1', { at: '2026-12-10T09:00:00+00:00' }))
    amazon.parcels = file(HEAD, parcel('RM1', 'BAG-1', 2, { number: '1ZTEST0001' }), parcel('RM1', 'BAG-1', 1, { number: '1ZTEST0001', cond: 'Unsellable' }))
    await night()
  })
  const ids = async (q: Record<string, unknown>) => (await page(q)).rows.map((r) => r.orderId)

  it('filters on the server, over every page', async () => {
    expect((await ids({}))[0]).toBe('RM3') // the newest first
    expect(await ids({})).toHaveLength(3)
    expect(await ids({ type: 'dispose' })).toEqual(['RM2'])
    expect((await ids({ q: 'tank' })).sort()).toEqual(['RM1', 'RM3'])
    expect(await ids({ q: '1ztest' })).toEqual(['RM1'])
    expect(await ids({ arrive: '1' })).toEqual(['RM1'])
    expect(await ids({ view: 'done' })).toEqual([])
    expect(await page({ pageSize: '25', page: '9' })).toMatchObject({ total: 3, page: 1, pageSize: 25 })
  })

  it('the fee stands in the answer only for who may see it', async () => {
    expect(JSON.stringify(await page())).not.toMatch(/fee/i)
    expect((await page({ q: 'RM1' }, true)).rows[0]!.fee).toEqual({ cents: 120, currency: 'EUR' })
  })

  it('one press expects a parcel in Inbound: a draft with its pieces, no stock, and a second press opens the same', async () => {
    const id = (await page({ q: 'RM1' })).rows[0]!.parcels[0]!.id
    const first = await inside(A, () => expectParcel(id, undefined))
    expect(first.made).toBe(true)
    expect(await inside(A, () => expectParcel(id, undefined))).toEqual({ shipmentId: first.shipmentId, made: false })
    const made = await inside(A, () => db().inboundShipment.findMany({ include: { items: true } }))
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ status: 'DRAFT', carrierCode: 'UPS', trackingNumber: '1ZTEST0001', reference: 'Back from Amazon FBA RM1', items: [{ sku: 'BAG-1', quantityExpected: 3, quantityReceived: 0 }] })
    expect(made[0]!.notes).toContain('Amazon calls 1 of them not sellable')
    expect(await inside(A, () => db().stockMovement.count())).toBe(0)
    await inside(A, () => db().inboundShipmentItem.updateMany({ data: { quantityReceived: 2 } }))
    expect((await page({ q: 'RM1' })).rows[0]).toMatchObject({ received: 2, parcels: [{ arrival: { id: first.shipmentId, expected: 3, received: 2 } }] })
    expect(await ids({ arrive: '1' })).toEqual([])
    // Cancelled in Inbound: it may be expected again.
    await inside(A, () => db().inboundShipment.updateMany({ data: { status: 'CANCELLED' } }))
    expect(await ids({ arrive: '1' })).toEqual(['RM1'])
    expect((await inside(A, () => expectParcel(id, undefined))).made).toBe(true)
  })

  it('a parcel that somebody typed into Inbound already is joined, not made again', async () => {
    const typed = await inside(A, () => db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'IN_TRANSIT', trackingNumber: '1ztest0001' } }))
    const id = (await page({ q: 'RM1' })).rows[0]!.parcels[0]!.id
    expect(await inside(A, () => expectParcel(id, undefined))).toEqual({ shipmentId: typed.id, made: false })
    expect(await inside(A, () => db().inboundShipment.count())).toBe(1)
  })

  it('another business sees none of it, and cannot expect its parcel', async () => {
    const id = (await page({ q: 'RM1' })).rows[0]!.parcels[0]!.id
    expect(await page({}, false, B)).toMatchObject({ total: 0, counts: { open: 0, done: 0 }, rows: [] })
    await expect(inside(B, () => expectParcel(id, undefined))).rejects.toMatchObject({ status: 404 })
  })
})
