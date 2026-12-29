/**
 * The pages a buyer opens without an account: the parcel's tracking and "you are unsubscribed".
 *
 * 🔴 WHAT THIS GUARDS. Both carried one business's fixed name and mail address for every business, and the page after the
 * unsubscribe link was always Italian, because the server never said the language of the mail.
 *
 * Real routes behind the real workspace hook; the database is a stand-in that answers per business. Every name is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'

const SECOND = 'second_business_test'
const h = vi.hoisted(() => ({ brand: {} as Record<string, unknown>, suppressed: [] as unknown[], market: 'DE' as string | null }))
vi.mock('../db.js', async () => {
  const { workspaceIdForQuery: business } = await import('../lib/workspace-context.js')
  const shipment = (trackingNumber: string) => ({ id: 's', status: 'IN_TRANSIT', carrierCode: 'BRT', trackingNumber, trackingUrl: null, shippedAt: null, deliveredAt: null, order: null, trackingEvents: [] })
  const sent = async () => (h.market === null ? null : { order: { marketplace: h.market } })
  return { default: {
    workspace: { findMany: vi.fn(async () => [{ id: 'nexus_legacy_workspace' }, { id: 'second_business_test' }]) },
    shipment: { findFirst: vi.fn(async ({ where }: any) => (where.trackingNumber.in.includes(business() === 'second_business_test' ? 'SECOND-123' : 'FIRST-1234') ? shipment(where.trackingNumber.in[0]) : null)) },
    brandSettings: { findFirst: vi.fn(async () => h.brand[business()] ?? null) },
    order: { findMany: vi.fn(async () => [{ customerEmail: 'buyer@example.com' }]) },
    reviewRequest: { findFirst: vi.fn(sent) }, reviewSentimentCheck: { findFirst: vi.fn(sent) },
    emailSuppression: { upsert: vi.fn(async (args: any) => { h.suppressed.push(args.create) }), findFirst: vi.fn(async () => null), create: vi.fn() },
  } }
})
vi.mock('../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null }))

import { createWorkspaceHook } from '../lib/workspace-hook.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { PUBLIC, permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { unsubscribeTokenFor } from '../services/reviews/email-suppression.service.js'

let app: FastifyInstance
const get = (url: string) => app.inject({ method: 'GET', url: `/api${url}` })
const tokenOf = (business: string) => withWorkspace({ workspaceId: business, actorUserId: null, membershipId: null, roleKeys: [] }, async () => unsubscribeTokenFor('buyer@example.com'))

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only'); vi.stubEnv('NEXUS_WEB_URL', 'https://web.example')
  app = Fastify()
  app.addHook('preHandler', createWorkspaceHook({} as never))
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./reviews.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); vi.unstubAllEnvs() })
beforeEach(() => { h.market = 'DE'; h.suppressed = []; h.brand = { nexus_legacy_workspace: { contactEmail: 'help@first.example' }, [SECOND]: { companyName: 'Second Shop', contactEmail: 'help@second.example', addressLines: ['Street 1', '10115 Berlin'] } } })

it("🔴 a parcel names its own business, and an old link still finds the first business's parcel", async () => {
  const mine = await get(`/public/track/w.${SECOND}.SECOND-123`)
  expect(mine.statusCode, mine.body).toBe(200)
  expect(mine.json()).toMatchObject({ trackingNumber: 'SECOND-123', seller: { name: 'Second Shop', email: 'help@second.example' } })
  expect((await get('/public/track/FIRST-1234')).json()).toMatchObject({ trackingNumber: 'FIRST-1234', seller: { name: expect.any(String), email: 'help@first.example' } })
  // A bare number, typed by hand: shown from the business that sent the parcel, with that business's name.
  expect((await get('/public/track/SECOND-123')).json()).toMatchObject({ trackingNumber: 'SECOND-123', seller: { name: 'Second Shop' } })
  expect((await get('/public/track/NOBODY-123')).statusCode).toBe(404)
})
it('🔴 a business that has not said who it is names nobody, never another business', async () => {
  h.brand = {}
  expect((await get(`/public/track/w.${SECOND}.SECOND-123`)).json().seller).toBeNull()
  expect((await get(`/public/seller/w.${SECOND}.seller`)).json()).toEqual({ seller: null })
})
it('🔴 the unsubscribe link leads to a page in the language of the mail, with the business of the mail', async () => {
  const answer = await get(`/email/unsubscribe?token=${await tokenOf(SECOND)}&channel=review-sentiment-check`)
  expect(answer.statusCode, answer.body).toBe(302)
  const page = new URL(answer.headers.location as string)
  expect(`${page.origin}${page.pathname}`).toBe('https://web.example/unsubscribed')
  expect(Object.fromEntries(page.searchParams)).toEqual({ channel: 'review-sentiment-check', lang: 'de', from: `w.${SECOND}.seller` })
  expect(h.suppressed).toEqual([expect.objectContaining({ email: 'buyer@example.com', source: 'UNSUBSCRIBE_LINK' })])
  // The request mail speaks the language of the buyer too, since 25 December 2026: a German order gets the German one.
  expect(new URL((await get(`/email/unsubscribe?token=${await tokenOf(SECOND)}&channel=review-request`)).headers.location as string).searchParams.get('lang')).toBe('de')
})
it('an unknown language says nothing about it; the opt-out is kept all the same', async () => {
  h.market = null
  const page = new URL((await get(`/email/unsubscribe?token=${await tokenOf(LEGACY_WORKSPACE_ID)}&channel=review-request`)).headers.location as string)
  expect(page.searchParams.has('lang')).toBe(false)
  expect(page.searchParams.get('from')).toBe('seller')
  expect(h.suppressed).toHaveLength(1)
})
it('opens only the name and the address, and only to read', () => {
  expect(permissionForRoute('GET', '/api/public/seller/:token')).toBe(PUBLIC)
  expect(permissionForRoute('POST', '/api/public/seller/:token')).not.toBe(PUBLIC)
})
