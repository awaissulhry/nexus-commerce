/**
 * Orders › Buyers on the database: who is listed, what each view holds, one buyer over two channels, joining and taking apart.
 * Real SQL (PGlite, production schema and policies). Invented people only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { BUYER_VIEWS, type BuyerView } from '@nexus/shared/buyers'
import { refreshCustomerCache } from '../customer-cache.service.js'
import { buyerDetail, buyersList, exportBuyers } from './buyers.js'
import { joinBuyers, takeApart } from './join-buyers.js'
import { saveOrderTaxData } from './tax-data.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const owner = { can: () => true, seesMoney: true, userId: 'user-1' }
const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n))
const list = (q: Record<string, unknown> = {}, seesMoney = true) => inside(() => buyersList(q, { seesMoney }))
const ids = async (q: Record<string, unknown> = {}) => (await list(q)).rows.map((r) => r.id)

let n = 0
async function buyer(id: string, orders: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) {
  await db().customer.create({ data: { id, email: `${id}@example.test`, name: `Prova ${id}`, ...over } })
  for (const o of orders) {
    n++
    await db().order.create({ data: { id: `${id}-${n}`, channel: 'SHOPIFY', channelOrderId: `N-${n}`, status: 'DELIVERED', totalPrice: '100', currencyCode: 'EUR', customerName: `Prova ${id}`, customerEmail: `${id}@example.test`, customerId: id, purchaseDate: day(n), shippingAddress: { address1: `Via ${id} 1`, city: 'Torino', zip: '10100', country_code: 'IT', phone: '+39000' }, items: { create: [{ sku: 'glove-L', productId: 'glove-L', quantity: 1, price: '100' }] }, ...o } })
  }
  await refreshCustomerCache(id)
}
const back = async (orderId: string) => db().return.create({ data: { orderId, channel: 'SHOPIFY', status: 'RESTOCKED' } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: 'user-1', displayName: 'Prova Titolare', email: 'titolare@example.test' } })
    await db().product.create({ data: { id: 'glove', sku: 'glove', name: 'Guanto', basePrice: '1', isParent: true, productType: 'GLOVES' } })
    await db().product.create({ data: { id: 'glove-L', sku: 'glove-L', name: 'Guanto L', basePrice: '1', parentId: 'glove', variantAttributes: { Taglia: 'L' } } })
    await buyer('anna', [{}, { channel: 'EBAY', shippingAddress: { countryCode: 'DE', addressLine1: 'Weg 2', city: 'Berlin', postalCode: '10115' } }, { status: 'CANCELLED', totalPrice: '900' }], { tags: ['vip'] })
    await buyer('ditta', [{ fiscalKind: 'B2B' }], { partitaIva: '00743110157' })
    await buyer('ditta2', [{ fiscalKind: 'B2B' }], { partitaIva: '00743110157', codiceDestinatario: 'ABC1234' })
    await buyer('risky', [{ status: 'PROCESSING', riskScore: { create: { score: 60, flag: 'HIGH', signals: {}, reasons: ['First order'] } } }], { manualReviewState: 'PENDING' })
    await buyer('oldmark', [{}], { manualReviewState: 'REJECTED' })
    await buyer('blocked', [{}])
    await buyer('returner', [{}, {}, {}])
    for (const o of await db().order.findMany({ where: { customerId: 'returner' } })) await back(o.id)
    await buyer('amz', [{ channel: 'AMAZON', customerEmail: 'x@marketplace.amazon.it' }])
  })
  const { setManualReviewState } = await import('./customer-update.service.js')
  await inside(() => setManualReviewState('blocked', 'REJECTED', 'user-1'))
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the list', () => {
  it('🔴 Amazon buyers are counted, never listed; work stands first', async () => {
    const view = await list()
    expect([view.onAmazon, view.total]).toEqual([1, 7])
    expect(view.rows.map((r) => r.id)).not.toContain('amz')
    expect(view.rows.slice(0, 3).map((r) => [r.id, r.verb.label])).toEqual([['oldmark', 'Decide'], ['risky', 'Decide'], ['ditta', 'Add tax data']])
  })
  it('🔴 each view holds what its word says, and its count is its rows', async () => {
    const seen = Object.fromEntries(await Promise.all(BUYER_VIEWS.map(async (view) => [view, (await ids({ view })).sort()] as const))) as Record<BuyerView, string[]>
    expect(seen).toMatchObject({ check: ['oldmark', 'risky'], tax: ['ditta'], companies: ['ditta', 'ditta2'], comes_back: ['anna', 'returner'], returns_a_lot: ['returner'], blocked: ['blocked'] })
    for (const { id, count } of (await list()).views) expect(count, id).toBe(seen[id].length)
  })
  it('one row: both channels, money without the cancelled order, the usual size, the last country, who blocked them', async () => {
    const rows = (await list()).rows
    expect(rows.find((r) => r.id === 'anna')).toMatchObject({ name: 'Prova anna', orders: 2, sentBackOf: 2, spentCents: 20000, usualSize: 'L', sizes: 'Gloves L', newest: { channel: 'SHOPIFY' }, taxOrder: null, tags: ['vip'], city: 'Torino', country: 'IT', channels: [{ label: 'eBay', count: 1 }, { label: 'Shopify', count: 1 }], decision: null })
    expect(rows.find((r) => r.id === 'ditta')).toMatchObject({ taxMissing: ['invoiceAddress'], taxOrder: { id: expect.stringMatching(/^ditta-/), total: { amount: 100, currency: 'EUR' } } })
    expect(rows.find((r) => r.id === 'risky')).toMatchObject({ decision: { id: 'CHECK' }, why: ['First order'] })
    expect(rows.find((r) => r.id === 'blocked')!.decision).toMatchObject({ id: 'BLOCKED', words: expect.stringContaining('blocked by Prova Titolare') })
    expect(rows.find((r) => r.id === 'oldmark')!.decision).toMatchObject({ id: 'OLD_MARK', tone: 'warning' })
  })
  it('finds by name, e-mail, order number and VAT number; filters by channel, country and tag; pages do not overlap', async () => {
    expect([await ids({ search: 'prova anna' }), await ids({ search: 'risky@' }), await ids({ search: '#N-1' }).then((x) => x.includes('anna')), (await ids({ search: '00743110157' })).sort()]).toEqual([['anna'], ['risky'], true, ['ditta', 'ditta2']])
    expect([await ids({ channel: 'EBAY' }), await ids({ country: 'DE' }), await ids({ tags: 'vip' })]).toEqual([['anna'], ['anna'], ['anna']])
    const pages = (await Promise.all([1, 2, 3, 4].map((page) => ids({ page, pageSize: 2 })))).flat()
    expect([pages.length, new Set(pages).size]).toEqual([7, 7])
  })
  it('🔴 a person who may not see money gets no sum: not on the row, not in the file, and not by sorting for it', async () => {
    const rows = (await list({}, false)).rows
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.filter((r) => 'spentCents' in r)).toEqual([])
    expect((await list({ sort: 'spent' }, false)).rows.map((r) => r.id)).toEqual(rows.map((r) => r.id))
    expect(await inside(() => buyerDetail('anna', { can: () => true, seesMoney: false, userId: 'user-1' }))).not.toHaveProperty('spentCents')
    const [head, ...lines] = (await inside(() => exportBuyers({}, { seesMoney: false }))).body.trim().split(/\r?\n/)
    expect(head).toContain('Bought for (EUR) (left out: it needs the right to see money)')
    expect(lines.some((line) => /,\d+\.\d\d,/.test(line))).toBe(false)
  })
  it('🔴 the file holds the rows of the screen, in their order', async () => {
    const file = await inside(() => exportBuyers({ view: 'comes_back', sort: 'orders' }, { seesMoney: true }))
    expect(file.body.replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map((line) => line.split(',')[1])).toEqual((await ids({ view: 'comes_back', sort: 'orders' })).map((id) => `${id}@example.test`))
  })
})

describe('one buyer', () => {
  it('orders of both channels, addresses, and a hint who may be the same with its reason', async () => {
    const anna = (await inside(() => buyerDetail('anna', owner)))!
    expect(anna.orderList.map((o) => o.channelName)).toEqual(['Shopify', 'eBay', 'Shopify'])
    expect(anna.orderList[0]).toMatchObject({ stateWords: 'Cancelled', lines: [{ sku: 'glove-L', size: 'L' }], invoice: null })
    expect(anna.addresses).toMatchObject([{ country: 'IT', orders: 2 }, { country: 'DE', orders: 1 }])
    expect((await inside(() => buyerDetail('ditta', owner)))!.maybeSame).toEqual([{ id: 'ditta2', name: 'Prova ditta2', email: 'ditta2@example.test', why: 'The same VAT number' }])
    expect(await inside(() => buyerDetail('nobody', owner))).toBeNull()
  })
})

describe('two into one', () => {
  it('🔴 joins, adds up, changes no order, and comes apart exactly as it was', async () => {
    const orders = () => inside(() => db().order.findMany({ orderBy: { id: 'asc' }, select: { id: true, customerId: true, customerEmail: true, status: true, shipSnoozeKind: true } }))
    const before = await orders()
    expect(await inside(() => joinBuyers('ditta', ['ditta2'], 'user-1'))).toEqual({ status: 200, body: { id: 'ditta', joined: ['ditta2'] } })
    expect(await ids({ view: 'companies' })).toEqual(['ditta'])
    const joined = (await inside(() => buyerDetail('ditta2', owner)))!
    expect(joined).toMatchObject({ id: 'ditta', orders: 2, spentCents: 20000, joined: 1, joinedWith: [{ id: 'ditta2', by: 'Prova Titolare' }], maybeSame: [] })
    expect(await orders()).toEqual(before)
    expect(await inside(() => takeApart('ditta2', 'user-1'))).toMatchObject({ status: 200 })
    expect((await ids({ view: 'companies' })).sort()).toEqual(['ditta', 'ditta2'])
    expect(await orders()).toEqual(before)
  })
  it('🔴 refuses a chain, a stranger, and one blocked with one that is not', async () => {
    await inside(() => joinBuyers('anna', ['returner'], 'user-1'))
    expect(await inside(() => joinBuyers('returner', ['risky'], 'user-1'))).toMatchObject({ status: 409, body: { code: 'JOINED_ALREADY' } })
    expect(await inside(() => joinBuyers('risky', ['anna'], 'user-1'))).toMatchObject({ status: 409, body: { error: expect.stringContaining('Others are joined into anna@example.test') } })
    expect(await inside(() => joinBuyers('anna', ['blocked'], 'user-1'))).toMatchObject({ status: 409, body: { code: 'ONE_IS_BLOCKED' } })
    expect([await inside(() => joinBuyers('anna', ['x'], 'user-1')), await inside(() => joinBuyers('anna', ['anna'], 'user-1'))]).toMatchObject([{ status: 404 }, { status: 400 }])
    await inside(() => takeApart('returner', 'user-1'))
  })
  it('🔴 a block of the group ends for the one that is taken out', async () => {
    const { setManualReviewState } = await import('./customer-update.service.js')
    await inside(async () => { await db().order.create({ data: { id: 'ditta2-open', channel: 'SHOPIFY', channelOrderId: 'OPEN-1', status: 'PROCESSING', totalPrice: '1', customerName: 'x', customerEmail: 'ditta2@example.test', customerId: 'ditta2', shippingAddress: {}, purchaseDate: day(60) } }) })
    const kind = async () => (await inside<{ shipSnoozeKind: string | null }>(() => db().order.findUniqueOrThrow({ where: { id: 'ditta2-open' } }))).shipSnoozeKind
    await inside(() => joinBuyers('ditta', ['ditta2'], 'user-1'))
    await inside(() => setManualReviewState('ditta', 'REJECTED', 'user-1'))
    expect(await kind()).toBe('BLOCKED')
    await inside(() => takeApart('ditta2', 'user-1'))
    expect(await kind()).toBeNull()
  })
})

it('the routes answer, and a decision needs a real word', async () => {
  const { default: routes } = await import('../../routes/buyers.routes.js')
  const app: FastifyInstance = Fastify()
  // As the workspace hook leaves a request: the person, what they may do in this business, and the business.
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'user-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' })
  expect((await app.inject('/api/buyers?view=blocked')).json().total).toBeGreaterThan(0)
  const put = (id: string, body: object) => app.inject({ method: 'PUT', url: `/api/buyers/${id}/decision`, payload: body })
  expect([(await put('risky', { decision: 'maybe' })).statusCode, (await put('nobody', { decision: 'SAFE' })).statusCode]).toEqual([400, 404])
  expect((await put('risky', { decision: 'SAFE' })).json().decision).toMatchObject({ id: 'SAFE' })
  expect((await app.inject({ method: 'PUT', url: '/api/buyers/ditta/tax', payload: { partitaIva: '00743110158' } })).json()).toMatchObject({ field: 'partitaIva' })
  await app.close()
})

it('🔴 the tax data typed on an order: only that order takes it, and the buyer keeps it for the next time', async () => {
  await inside(() => buyer('impresa', [{ fiscalKind: 'B2B' }, { fiscalKind: 'B2B' }]))
  const [first] = await inside<any>(() => db().order.findMany({ where: { customerId: 'impresa' }, orderBy: { id: 'asc' } }))
  const tax = { fiscalKind: 'B2B', partitaIva: '00743110157', codiceDestinatario: 'ABC1234' }
  const taxOf = async () => (await inside<any>(() => db().order.findMany({ where: { customerId: 'impresa' }, orderBy: { id: 'asc' }, select: { partitaIva: true } }))).map((o: any) => o.partitaIva)
  expect(await inside(() => saveOrderTaxData(first.id, tax, 'user-1'))).toMatchObject({ status: 200, body: { orders: 1 } })
  expect(await taxOf()).toEqual(['00743110157', null])
  expect(await inside<any>(() => db().customer.findUnique({ where: { id: 'impresa' }, select: { partitaIva: true } }))).toEqual({ partitaIva: '00743110157' })
  const amazon = async (over = {}) => (await inside<any>(() => db().order.create({ data: { channel: 'AMAZON', channelOrderId: `A-${Object.keys(over).length}`, status: 'PROCESSING', totalPrice: '10', customerName: '', customerEmail: 'x@marketplace.amazon.it', shippingAddress: {}, ...over } }))).id as string
  const id = await amazon(), other = await amazon({ marketplace: 'IT' })
  expect(await inside(() => saveOrderTaxData(id, { ...tax, partitaIva: '00743110158' }, 'user-1'))).toMatchObject({ status: 400, body: { field: 'partitaIva' } })
  expect(await inside(() => saveOrderTaxData(id, tax, 'user-1'))).toMatchObject({ status: 200, body: { orders: 1 } })
  expect(await inside<any>(() => db().order.findMany({ where: { id: { in: [id, other] } }, orderBy: { channelOrderId: 'asc' }, select: { partitaIva: true } }))).toEqual([{ partitaIva: '00743110157' }, { partitaIva: null }])
  expect(await inside(() => saveOrderTaxData('nobody', tax, 'user-1'))).toMatchObject({ status: 404 })
})
