/**
 * "Buy more, pay less": the first and the last day are in the offer, by the clock of the market (until 25 December 2026 the last day
 * was missing: "until the 27th" went to eBay as its first moment). The real routes and the real sender on PostgreSQL in-process
 * (PGlite); eBay is a stand-in. Every id is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, sent: [] as any[] }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../services/gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, _url: string, init: RequestInit) => { state.sent.push(JSON.parse(String(init.body))); return new Response(null, { status: 201, headers: { location: 'https://api.ebay.com/x/V1' } }) }) }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import routes from './ebay-volume-pricing.routes.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  // The business of a request, as the real server sets it: a request does not take it from the test around it.
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
  await scoped(async () => {
    const account = await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'a', isActive: true, isPrimary: true } })
    await prisma.product.create({ data: { id: 'vp', sku: 'VP', name: 'vp', basePrice: 100 } as never })
    await prisma.channelListing.create({ data: { productId: 'vp', channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', channelConnectionId: account.id, listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'ITEM-VP', price: 100 } as never })
  })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await state.db?.close() }, 60_000)

const offer = (over: Record<string, unknown>) => scoped(async () => (await app.inject({ method: 'POST', url: '/api/ebay/volume-promotions', payload: { name: 'Two', marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 5 }], skus: ['VP'], ...over } })).json().promotion)

describe('the days of an offer', () => {
  it('🔴 both days are in it, by the clock of the market, also when the clocks change', async () => {
    expect(await offer({ startDate: '2027-01-10', endDate: '2027-01-12' })).toMatchObject({ startDate: '2027-01-09T23:00:00.000Z', endDate: '2027-01-12T23:00:00.000Z' })
    expect(await offer({ marketplace: 'UK', startDate: '2027-01-10', endDate: '2027-01-10' })).toMatchObject({ startDate: '2027-01-10T00:00:00.000Z', endDate: '2027-01-10T23:59:59.000Z' })
    expect(await offer({ startDate: '2027-03-28', endDate: '2027-03-28' })).toMatchObject({ startDate: '2027-03-27T23:00:00.000Z', endDate: '2027-03-28T22:00:00.000Z' })
    expect(await offer({})).toMatchObject({ startDate: null, endDate: null })
    const { id } = await offer({ startDate: '2027-01-10' })
    const changed = await scoped(() => app.inject({ method: 'PATCH', url: `/api/ebay/volume-promotions/${id}`, payload: { endDate: '2027-01-20' } }))
    expect(changed.json().promotion).toMatchObject({ startDate: '2027-01-09T23:00:00.000Z', endDate: '2027-01-20T23:00:00.000Z' })
  })
  it('🔴 an offer from today goes to eBay with a moment that is still to come, and with its last day', async () => {
    vi.stubEnv('NEXUS_EBAY_VOLUME_LIVE', '1')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
    const { id, endDate } = await offer({ startDate: today, endDate: today })
    const pushed = await scoped(() => app.inject({ method: 'POST', url: `/api/ebay/volume-promotions/${id}/push`, payload: {} }))
    expect(pushed.json()).toMatchObject({ ok: true, liveMode: true })
    const sent = state.sent.at(-1)
    expect(Date.parse(sent.startDate)).toBeGreaterThan(Date.now())
    expect(sent.endDate).toBe(endDate)
    expect(Date.parse(sent.endDate)).toBeGreaterThan(Date.now())
  })
})
