/** ISR v2 R: POST …/recommendations/restore: the input check, the same permission as Dismiss, the command key. */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const restore = vi.hoisted(() => vi.fn())
vi.mock('../services/replenishment-recommendation.service.js', () => ({ restoreRecommendations: restore }))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { COMMAND_SCOPE_ROUTES } from '../lib/command-idempotency.js'
import replenishmentRestoreRoutes from './replenishment-restore.routes.js'

const URL = '/api/fulfillment/replenishment/recommendations/restore'
async function post(payload: object) {
  const app = Fastify()
  await app.register(replenishmentRestoreRoutes, { prefix: '/api' })
  const res = await app.inject({ method: 'POST', url: URL, payload })
  await app.close()
  return res
}
beforeEach(() => restore.mockReset())

describe('POST /api/fulfillment/replenishment/recommendations/restore', () => {
  it('answers what came back', async () => {
    restore.mockResolvedValue({ restored: 2, alreadyOpen: 0, failed: [] })
    const res = await post({ recommendationIds: ['a', 'b'] })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ restored: 2, alreadyOpen: 0, failed: [] })
    expect(restore).toHaveBeenCalledWith(['a', 'b'])
  })
  it('refuses an empty, a wrong and a too long list', async () => {
    for (const ids of [undefined, [], 'a', [1], Array.from({ length: 1001 }, (_, i) => `r${i}`)]) {
      expect((await post({ recommendationIds: ids })).statusCode).toBe(400)
    }
    expect(restore).not.toHaveBeenCalled()
  })
  it('needs the permission of Dismiss, and one press runs once', () => {
    expect(permissionForRoute('POST', URL)).toBe(permissionForRoute('POST', '/api/fulfillment/replenishment/recommendations/:id/dismiss'))
    expect(permissionForRoute('POST', URL)).toBe('replenishment.run')
    expect(COMMAND_SCOPE_ROUTES).toContain(URL)
  })
})
