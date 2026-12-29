/**
 * Publish on a day — the doors hand the request and the signed-in person to the service, and its refusals back with their words.
 * A plan goes out in a person's name, so a caller without one (an API key) plans nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { PlannedPublishError } from '../services/publish-plan/types.js'

const service = vi.hoisted(() => ({ listPlans: vi.fn(), planPublish: vi.fn(), movePlans: vi.fn(), takeBackPlans: vi.fn() }))
vi.mock('../services/publish-plan/plans.service.js', () => service)

let app: FastifyInstance, person: { id: string } | undefined
beforeAll(async () => {
  const { default: routes } = await import('./publish-plans.routes.js')
  app = Fastify()
  app.addHook('preHandler', async request => { (request as { authUser?: unknown }).authUser = person })
  await app.register(routes, { prefix: '/api' })
})
beforeEach(() => { person = { id: 'anna' }; for (const door of Object.values(service)) door.mockReset().mockResolvedValue({ ok: true }) })
afterAll(async () => { await app?.close() })

describe('the doors of planned publishes', () => {
  it('hand over the body and the person, never a person the body names', async () => {
    const body = { day: '2027-01-02', time: '08:00', personId: 'somebody else' }
    const made = await app.inject({ method: 'POST', url: '/api/publish-plans', payload: body })
    expect([made.statusCode, made.headers['cache-control'], made.json()]).toEqual([201, 'no-store', { ok: true }])
    expect(service.planPublish).toHaveBeenCalledWith(body, 'anna')
    expect((await app.inject({ method: 'POST', url: '/api/publish-plans/move', payload: body })).statusCode).toBe(200)
    expect(service.movePlans).toHaveBeenCalledWith(body, 'anna')
    await app.inject({ method: 'POST', url: '/api/publish-plans/take-back', payload: body })
    expect(service.takeBackPlans).toHaveBeenCalledWith(body, 'anna')
    await app.inject({ method: 'GET', url: '/api/publish-plans?productId=p1' })
    expect(service.listPlans).toHaveBeenCalledWith({ productId: 'p1' })
  })
  it('without a signed-in person nothing is planned, moved or taken back', async () => {
    person = undefined
    for (const url of ['/api/publish-plans', '/api/publish-plans/move', '/api/publish-plans/take-back']) expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(403)
    expect(service.planPublish).not.toHaveBeenCalled()
    expect(service.movePlans).not.toHaveBeenCalled()
    expect(service.takeBackPlans).not.toHaveBeenCalled()
  })
  it('a refusal keeps its status, its code and its words; a fault says nothing of the inside', async () => {
    service.planPublish.mockRejectedValue(new PlannedPublishError('Sun 28 Mar, 02:30 does not exist.', 422, 'when'))
    const refused = await app.inject({ method: 'POST', url: '/api/publish-plans', payload: {} })
    expect([refused.statusCode, refused.json()]).toEqual([422, { error: 'when', message: 'Sun 28 Mar, 02:30 does not exist.' }])
    service.planPublish.mockRejectedValue(new Error('relation "PlannedPublish" does not exist'))
    const broken = await app.inject({ method: 'POST', url: '/api/publish-plans', payload: {} })
    expect([broken.statusCode, broken.json()]).toEqual([500, { error: 'planned_publish_failed', message: 'This did not work. Look at the plans before you try again.' }])
  })
})
