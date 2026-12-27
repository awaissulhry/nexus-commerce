/**
 * Channels › Connection › Markets: one Amazon market off and on, what a person sees first, and the last one that stays. And the file
 * of the calls. Real PostgreSQL in-process (PGlite) with the production schema; no channel is ever called. Everything is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { amazonOrdersService, getActiveMarketplaceIdsFromDb } from '../amazon-orders.service.js'
import { activityCsv } from './activity-file.js'
import { readConnection } from './connection.js'
import { gapOf, lookAtMarket, readTheTimeBetween, switchMarket } from './markets.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let amazon = ''
const market = (code: string, over: Record<string, unknown> = {}) => prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: `MKT-${code}`, ...over } as never })

beforeAll(async () => {
  await scoped(async () => {
    await market('IT'); await market('DE'); await market('SE', { isActive: false }); await market('US', { region: 'NA' })
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
    amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', externalAccountId: 'shop-1', accountLabel: 'Main', isActive: true, isPrimary: true, authStatus: 'connected' } })).id
    const product = await prisma.product.create({ data: { sku: 'MK', name: 'Test jacket', basePrice: 50 } })
    await prisma.channelListing.create({ data: { productId: product.id, channel: 'AMAZON', marketplace: 'DE', region: 'DE', channelMarket: 'AMAZON_DE', listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'X-1', channelConnectionId: amazon } as never })
    const order = await prisma.order.create({ data: { channel: 'AMAZON', channelOrderId: 'MK-1', marketplace: 'DE', status: 'PROCESSING', totalPrice: 50, currencyCode: 'EUR', customerName: 'Test', customerEmail: 'x@example.test', purchaseDate: new Date(), shippingAddress: {}, channelConnectionId: amazon } as never })
    await prisma.return.create({ data: { orderId: order.id, channel: 'AMAZON', marketplace: 'DE', status: 'REQUESTED' } })
    await prisma.outboundApiCallLog.create({ data: { channel: 'AMAZON', marketplace: 'IT', connectionId: amazon, operation: 'getOrders', endpoint: '/orders/v0/orders', method: 'GET', statusCode: 429, success: false, latencyMs: 812, errorType: 'RATE_LIMIT', errorCode: 'QuotaExceeded', errorMessage: 'Too many', requestId: 'req-77', triggeredBy: 'cron' } as never })
  })
}, 600_000)
afterAll(async () => { await state.db?.close() }, 60_000)

describe('one market off and on', () => {
  it('🔴 the page shows every market of Amazon in Europe with its true tick, also one without listings; another channel has no tick', () => scoped(async () => {
    const { markets } = (await readConnection(amazon))!
    expect(Object.fromEntries(markets.map((m) => [m.market, m.on]))).toEqual({ DE: true, IT: true, SE: false })
  }))
  it('🔴 first the look: what is open there', () => scoped(async () => {
    expect(await lookAtMarket('DE')).toMatchObject({ on: true, live: 1, openOrders: 1, openReturns: 1, held: null })
    expect([await lookAtMarket('US'), await lookAtMarket('XX')], 'no switch').toEqual([null, null])
  }))
  it('🔴 off: the order reader leaves it out; on: it reads it again; the history has both, with the person', () => scoped(async () => {
    expect(await switchMarket('DE', false, 'person-1')).toMatchObject({ on: false, changed: true })
    expect(await getActiveMarketplaceIdsFromDb()).toEqual(['MKT-IT'])
    expect((await lookAtMarket('DE'))!.offSince).toEqual(expect.any(String))
    expect(await switchMarket('DE', false, 'person-1'), 'a second press changes nothing').toMatchObject({ changed: false })
    expect(await switchMarket('DE', true, 'person-1')).toMatchObject({ on: true, changed: true })
    expect((await getActiveMarketplaceIdsFromDb()).sort()).toEqual(['MKT-DE', 'MKT-IT'])
    const log = await prisma.auditLog.findMany({ where: { entityType: 'Marketplace' }, orderBy: { createdAt: 'asc' } })
    expect(log.map((l) => [l.userId, Object.values(l.before as object)[0], Object.values(l.after as object)[0]])).toEqual([['person-1', 'On', 'Off'], ['person-1', 'Off', 'On']])
  }))
  it('🔴 the last one stays on: with no market the order reader would read its start list', () => scoped(async () => {
    await switchMarket('DE', false, null)
    expect((await lookAtMarket('IT'))!.held).toContain('One market has to stay on')
    await expect(switchMarket('IT', false, null)).rejects.toThrow('One market has to stay on')
    expect(await getActiveMarketplaceIdsFromDb()).toEqual(['MKT-IT'])
    await switchMarket('DE', true, null)
  }))
})

describe('the orders of the time between', () => {
  const DAY = 86_400_000
  const asked: Array<{ since: number; markets?: string[] }> = []
  let answer: { ordersFetched: number; errors: Array<{ orderId: string; error: string }> } = { ordersFetched: 0, errors: [] }
  let meanwhile: (() => Promise<unknown>) | null = null
  const history = async (code: string, on: boolean, daysAgo: number) => {
    const { id } = await prisma.marketplace.findFirstOrThrow({ where: { channel: 'AMAZON', code } })
    await prisma.marketplace.update({ where: { id }, data: { isActive: on } })
    await prisma.auditLog.create({ data: { entityType: 'Marketplace', entityId: id, action: 'update', createdAt: new Date(Date.now() - daysAgo * DAY), metadata: { on } } })
  }
  beforeAll(async () => {
    vi.spyOn(amazonOrdersService, 'syncNewOrders').mockImplementation(async (since, options) => { asked.push({ since: Math.round((Date.now() - since.getTime()) / DAY), markets: options?.marketplaceIds }); await meanwhile?.(); return answer as never })
    // The tests above switched Germany: that is read first, so that only the new steps count.
    await scoped(() => readTheTimeBetween())
    asked.length = 0
  })

  it('🔴 a market that was never off is not read again; one that goes on again is read once, since the day it went off', () => scoped(async () => {
    expect(await readTheTimeBetween()).toEqual([])
    await history('SE', false, 5)
    expect((await lookAtMarket('SE'))!.readsSince).toBe((await lookAtMarket('SE'))!.offSince)
    expect(await readTheTimeBetween(), 'still off: nothing').toEqual([])
    await switchMarket('SE', true, 'person-1')
    answer = { ordersFetched: 7, errors: [] }
    expect(await readTheTimeBetween()).toMatchObject([{ market: 'SE', orders: 7 }])
    expect(await readTheTimeBetween(), 'the second reading').toEqual([])
    expect(asked).toEqual([{ since: 5, markets: ['MKT-SE'] }])
  }))
  it('🔴 off and on twice before anybody read it: since the first day; a reading ends only what was before it began', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, n))
    const step = (n: number, on: boolean) => ({ action: 'update', createdAt: day(n), metadata: { on } })
    const read = (began: number, ended: number) => ({ action: 'orders-read', createdAt: day(ended), metadata: { readTo: day(began).toISOString() } })
    expect(gapOf([step(1, false), step(2, true), step(5, false), step(6, true)])).toEqual({ offSince: day(1), owed: true })
    expect(gapOf([step(1, false), step(2, true), read(3, 3)])).toEqual({ offSince: null, owed: false })
    expect(gapOf([step(1, false), step(2, true), step(4, false), read(3, 5), step(6, true)])).toEqual({ offSince: day(4), owed: true })
    expect(gapOf([]), 'nothing written: not owed').toEqual({ offSince: null, owed: false })
  })
  it('🔴 Amazon gives no answer: it is tried again', () => scoped(async () => {
    asked.length = 0
    await history('SE', false, 0); await history('SE', true, 0)
    answer = { ordersFetched: 0, errors: [{ orderId: 'FETCH', error: 'Service unavailable' }] }
    expect(await readTheTimeBetween()).toEqual([])
    answer = { ordersFetched: 1, errors: [] }
    expect(await readTheTimeBetween()).toHaveLength(1)
    expect(asked).toHaveLength(2)
  }))
  it('🔴 a market that goes off while it is read has a new time between; nobody knows since when: 30 days back, never more', () => scoped(async () => {
    await switchMarket('SE', false, null); await switchMarket('SE', true, null)
    const start = new Date(Date.now() + 1)
    await new Promise((done) => setTimeout(done, 5))
    meanwhile = async () => { meanwhile = null; await switchMarket('SE', false, null) }
    expect(await readTheTimeBetween(start)).toHaveLength(1)
    expect((await lookAtMarket('SE'))!.offSince, 'off again, and that is not forgotten').toEqual(expect.any(String))

    const { id } = await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'PL', name: 'Amazon PL', marketplaceId: 'MKT-PL', currency: 'EUR', region: 'EU', language: 'pl', languages: ['pl'], isActive: false } as never })
    const unknown = (await lookAtMarket('PL'))!
    expect([unknown.offSince, Math.round((Date.now() - Date.parse(unknown.readsSince!)) / DAY)]).toEqual([null, 30])
    await prisma.auditLog.create({ data: { entityType: 'Marketplace', entityId: id, action: 'update', createdAt: new Date(Date.now() - 80 * DAY), metadata: { on: false } } })
    const long = (await lookAtMarket('PL'))!
    expect([long.offSince! < long.readsSince!, Math.round((Date.now() - Date.parse(long.readsSince!)) / DAY)]).toEqual([true, 30])
  }))
})

it('🔴 the file of the calls has what one needs to ask about a call; other files stay as they were', () => scoped(async () => {
  const lines = (text: string) => text.replace(/^\uFEFF/, '').trim().split('\r\n')
  const [head, row] = lines((await activityCsv({ kind: 'call' }, null)).csv)
  expect(head.split(',').slice(-12, -3)).toEqual(['Market', 'Address', 'Method', 'Answer code', 'Time (ms)', 'Kind of error', 'Error code', 'Error', 'Id of the request here'])
  expect(row).toContain('IT,/orders/v0/orders,GET,429,812,RATE_LIMIT,QuotaExceeded,Too many,req-77')
  expect(lines((await activityCsv({ kind: 'job' }, null)).csv)[0]).toMatch(/Tries,Started by$/)
}))
