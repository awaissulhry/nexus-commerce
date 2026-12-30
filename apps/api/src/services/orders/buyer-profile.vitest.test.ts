/**
 * What a buyer bought, and who is forgotten when they ask for it. Real SQL (PGlite, production schema and policies).
 * Invented people only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { emailsOfPerson } from '../customers/buyer-decision.js'
import { buyerAsksToCancel } from '../ebay-order-writer.js'
import { buyerProfile } from './buyer-profile.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: '0.8', asOf: day(-30) } as never })
    const order = (n: number, over: Record<string, unknown> = {}) => db().order.create({ data: { id: `o${n}`, channel: 'SHOPIFY', channelOrderId: `P-${n}`, status: 'DELIVERED', totalPrice: '10', currencyCode: 'EUR', customerName: 'Prova Persona', customerEmail: 'one@example.test', shippingAddress: {}, purchaseDate: day(n), ...over } as never })
    for (let n = 0; n < 60; n++) await order(n)
    await order(60, { channel: 'EBAY', totalPrice: '80', currencyCode: 'GBP', customerEmail: 'One@Example.test' })
    await order(61, { totalPrice: '500', status: 'CANCELLED' })
    await order(62, { totalPrice: '700', status: 'REFUNDED' })
    await order(63, { deletedAt: new Date() })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('what one buyer bought', () => {
  it('🔴 counts ALL their orders, not the 50 it shows, and adds pounds as euros of that day; a cancelled or paid-back order is no money we got', async () => {
    const seen = await inside(() => buyerProfile('one@example.test', 'o60'))
    expect(seen).toMatchObject({ orderCount: 63, paidOrders: 61, ltv: 700, currencyCode: 'EUR', refundedOrders: 1, channels: { SHOPIFY: 62, EBAY: 1 } })
    expect(seen.aov).toBeCloseTo(700 / 61)
    expect(seen.orders).toHaveLength(50)
    expect(seen.orders.map((o) => o.id)).not.toContain('o60')
    expect([seen.firstOrderAt, seen.lastOrderAt]).toEqual([day(0), day(62)])
  })
  it('🔴 a "_" in the address stands for itself: "o_e@…" is not "one@…"', async () => {
    expect(await inside(() => buyerProfile('o_e@example.test'))).toMatchObject({ orderCount: 0, orders: [] })
    expect(await inside(() => buyerProfile('%@example.test'))).toMatchObject({ orderCount: 0, orders: [] })
  })
  it('a buyer nobody knows: zero, not an error', async () => {
    expect(await inside(() => buyerProfile('nobody@example.test'))).toMatchObject({ orderCount: 0, ltv: 0, aov: 0, orders: [], lastOrderAt: null })
  })
})

describe('a person asks to be forgotten', () => {
  it('🔴 means every address a person joined with theirs, from either side, and nobody else', async () => {
    await inside(async () => {
      for (const [id, joinedIntoId] of [['root', null], ['side', 'root'], ['side2', 'root'], ['other', null]] as const) await db().customer.create({ data: { id, email: `${id}@example.test`, joinedIntoId } as never })
    })
    const all = ['root@example.test', 'side2@example.test', 'side@example.test']
    expect((await inside(() => emailsOfPerson('Side@example.test'))).sort()).toEqual(all)
    expect((await inside(() => emailsOfPerson('root@example.test'))).sort()).toEqual(all)
    expect(await inside(() => emailsOfPerson('other@example.test'))).toEqual(['other@example.test'])
    expect(await inside(() => emailsOfPerson('new@example.test'))).toEqual(['new@example.test'])
  })
})

describe('the buyer pressed Cancel on eBay', () => {
  it('only a request of the BUYER that nobody answered yet', () => {
    const ask = (over: object = {}) => ({ cancelStatus: { cancelState: 'IN_PROGRESS', cancelRequests: [{ cancelInitiator: 'BUYER', cancelRequestState: 'REQUESTED', cancelRequestId: '1', ...over }] } })
    expect([ask(), ask({ cancelInitiator: 'SELLER' }), ask({ cancelRequestState: 'REJECTED' }), {}, null, { cancelStatus: { cancelRequests: 'x' } }].map(buyerAsksToCancel)).toEqual([true, false, false, false, false, false])
  })
})
