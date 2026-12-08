/**
 * SAFE-3 (Bulk Operations) — the routes of the reach count and the live push cap.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. `POST /products/bulk-save/reach` exists, takes the save's own body, runs the count with the request's own
 *      permission check (a price cell needs the price right in a count too), and answers the count.
 *   2. The save's refusal of the operation (the 2,000 cap) reaches the client as it is: 422 `LIVE_PUSH_CAP` with
 *      `nothingSaved: true` — never the generic 500 "Nothing of this change was saved." with a raw message.
 * The services are stand-ins here; their behaviour is `services/products/bulk-save-reach.vitest.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const mocks = vi.hoisted(() => ({ save: vi.fn(), reach: vi.fn(), permissions: new Set<string>() }))
vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../lib/queue.js', () => ({ addJobSafely: async () => null, outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: { connection: null } }))
vi.mock('../services/products/bulk-save.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/products/bulk-save.service.js')>()),
  applyProductBulkSave: mocks.save,
  countProductBulkSaveReach: mocks.reach,
}))

import bulkSaveRoutes from './products-bulk-save.routes.js'
import { BulkSaveError } from '../services/products/bulk-save.service.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

const BODY = { operationId: 'op-1', units: [{ key: 'MASTER::p1', changes: [{ id: 'p1', field: 'basePrice', value: 11 }] }] }
let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', async (request) => { (request as any).__rbacResolved = { isOwner: false, permissions: mocks.permissions } })
  await app.register(bulkSaveRoutes)
  await app.ready()
})
afterAll(() => app.close())
beforeEach(() => { mocks.save.mockReset(); mocks.reach.mockReset(); mocks.permissions.clear() })

describe('SAFE-3 — the reach count and the cap, at the route', () => {
  it('POST /products/bulk-save/reach counts with the save\'s body and the request\'s permission check', async () => {
    mocks.permissions.add('products.edit')
    const answer = { operationId: 'op-1', rehearsal: true, livePushCap: 2000, overCap: false, saved: 1, failed: 0, elapsedMs: 3,
      sends: { queued: 3, held: 1, refused: 2, refusedBy: { currency: 1, productBounds: 0, amazonBounds: 1 }, listings: 3, markets: 2 }, units: [] }
    mocks.reach.mockResolvedValue(answer)
    const response = await app.inject({ method: 'POST', url: '/products/bulk-save/reach', payload: BODY })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(answer)
    expect(mocks.save).not.toHaveBeenCalled()
    const [input, context] = mocks.reach.mock.calls[0]!
    expect(input).toEqual(BODY)
    expect([context.can('products.edit'), context.can('products.price.edit')]).toEqual([true, false])
  })

  it('the count needs the same permission as the save (deny by default: the new path is mapped)', () => {
    const save = permissionForRoute('POST', '/api/products/bulk-save')
    expect(save).toBeTruthy()
    expect(save).not.toBe('PUBLIC')
    expect(permissionForRoute('POST', '/api/products/bulk-save/reach')).toBe(save)
  })

  it('a body the save would refuse is refused by the count the same way', async () => {
    const response = await app.inject({ method: 'POST', url: '/products/bulk-save/reach', payload: { units: [] } })
    expect(response.statusCode).toBe(400)
    expect(mocks.reach).not.toHaveBeenCalled()
  })

  it('SAFE-4 — a part too big to hold is refused by the count as by the save: 422 CASCADE_PART_TOO_BIG', async () => {
    const details = { code: 'CASCADE_PART_TOO_BIG', error: 'split it', limit: 25, products: 26, families: 2, nothingSaved: true }
    mocks.reach.mockRejectedValue(new BulkSaveError(422, details))
    const response = await app.inject({ method: 'POST', url: '/products/bulk-save/reach', payload: BODY })
    expect(response.statusCode).toBe(422)
    expect(response.json()).toEqual(details)
  })

  it('the cap\'s refusal of a save answers 422 LIVE_PUSH_CAP with nothingSaved', async () => {
    const details = { code: 'LIVE_PUSH_CAP', error: 'This change sends more than 2,000 updates to live listings. One change may send at most 2,000. Nothing was saved. Split it into smaller changes.', livePushCap: 2000, nothingSaved: true }
    mocks.save.mockRejectedValue(new BulkSaveError(422, details))
    const response = await app.inject({ method: 'POST', url: '/products/bulk-save', payload: BODY })
    expect(response.statusCode).toBe(422)
    expect(response.json()).toEqual(details)
  })
})
