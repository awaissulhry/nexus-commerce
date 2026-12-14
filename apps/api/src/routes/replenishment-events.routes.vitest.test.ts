/**
 * ISR v2 RP-4 — the two new route files: they pass the SESSION user (never the body) to the services, map the
 * services' refusals to status codes, sit under the replenishment permissions, and hold an Idempotency-Key per press.
 * The services are mocked (their own tests cover the rules); their error classes stay real.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/replenishment/retail-events.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/replenishment/retail-events.service.js')>()
  return { ...real, listRetailEvents: vi.fn(), createRetailEvent: vi.fn(), updateRetailEvent: vi.fn(), deleteRetailEvent: vi.fn() }
})
vi.mock('../services/replenishment/scenario-edit.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/replenishment/scenario-edit.service.js')>()
  return { ...real, updateScenario: vi.fn() }
})

import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES } from '../lib/command-idempotency.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import {
  RetailEventEditError,
  createRetailEvent,
  deleteRetailEvent,
  updateRetailEvent,
} from '../services/replenishment/retail-events.service.js'
import { ScenarioEditError, updateScenario } from '../services/replenishment/scenario-edit.service.js'

let app: FastifyInstance

beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    request.authUser = { id: 'session-user' } as never
    done()
  })
  await app.register((await import('./replenishment-events.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./replenishment-scenarios.routes.js')).default, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { await app.close() })
beforeEach(() => { vi.clearAllMocks() })

describe('events routes', () => {
  it('create: 201, actor is the session user even when the body names someone', async () => {
    vi.mocked(createRetailEvent).mockResolvedValueOnce({ event: { id: 'ev-1' } } as never)
    const r = await app.inject({ method: 'POST', url: '/api/fulfillment/replenishment/events', payload: { name: 'X', createdBy: 'mallory' } })
    expect(r.statusCode).toBe(201)
    expect(vi.mocked(createRetailEvent)).toHaveBeenCalledWith({ name: 'X', createdBy: 'mallory' }, 'session-user')
  })

  it('a read-only event answers 409 with its code and the "Open in Pricing" hint', async () => {
    vi.mocked(updateRetailEvent).mockRejectedValueOnce(
      new RetailEventEditError(409, 'EVENT_READ_ONLY', 'This event sets sale prices. Edit it in Pricing.', { readOnlyReason: 'PRICING', hint: 'Open in Pricing' }),
    )
    const r = await app.inject({ method: 'PATCH', url: '/api/fulfillment/replenishment/events/ev-1', payload: { name: 'Y', expectedUpdatedAt: '2026-12-01T00:00:00Z' } })
    expect(r.statusCode).toBe(409)
    expect(r.json()).toMatchObject({ code: 'EVENT_READ_ONLY', readOnlyReason: 'PRICING', hint: 'Open in Pricing' })
    expect(vi.mocked(updateRetailEvent)).toHaveBeenCalledWith('ev-1', expect.anything(), 'session-user')
  })

  it('validation → 400, stale → 409 STALE_EVENT', async () => {
    vi.mocked(createRetailEvent).mockRejectedValueOnce(new RetailEventEditError(400, 'VALIDATION', 'endDate must be on or after startDate'))
    expect((await app.inject({ method: 'POST', url: '/api/fulfillment/replenishment/events', payload: {} })).statusCode).toBe(400)
    vi.mocked(deleteRetailEvent).mockRejectedValueOnce(new RetailEventEditError(409, 'STALE_EVENT', 'changed', { currentUpdatedAt: 'x' }))
    const d = await app.inject({ method: 'DELETE', url: '/api/fulfillment/replenishment/events/ev-1?expectedUpdatedAt=2026-12-01T00:00:00Z' })
    expect(d.statusCode).toBe(409)
    expect(d.json()).toMatchObject({ code: 'STALE_EVENT', currentUpdatedAt: 'x' })
    expect(vi.mocked(deleteRetailEvent)).toHaveBeenCalledWith('ev-1', '2026-12-01T00:00:00Z', 'session-user')
  })
})

describe('scenario PATCH route', () => {
  it('passes the body and the session user; an unknown key → 400', async () => {
    vi.mocked(updateScenario).mockRejectedValueOnce(new ScenarioEditError(400, 'VALIDATION', 'Unknown param for PROMOTIONAL_UPLIFT: foo'))
    const r = await app.inject({ method: 'PATCH', url: '/api/fulfillment/replenishment/scenarios/sc-1', payload: { params: { foo: 1 } } })
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ code: 'VALIDATION' })
    expect(vi.mocked(updateScenario)).toHaveBeenCalledWith('sc-1', { params: { foo: 1 } }, 'session-user')
  })
})

describe('permissions and double presses', () => {
  it('the new paths sit under replenishment view / run', () => {
    expect(permissionForRoute('GET', '/api/fulfillment/replenishment/events')).toBe('replenishment.view')
    expect(permissionForRoute('POST', '/api/fulfillment/replenishment/events')).toBe('replenishment.run')
    expect(permissionForRoute('PATCH', '/api/fulfillment/replenishment/events/:id')).toBe('replenishment.run')
    expect(permissionForRoute('DELETE', '/api/fulfillment/replenishment/events/:id')).toBe('replenishment.run')
    expect(permissionForRoute('PATCH', '/api/fulfillment/replenishment/scenarios/:id')).toBe('replenishment.run')
  })

  it('create, edit and delete each honour an Idempotency-Key', () => {
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fulfillment/replenishment/events')
    expect(METHOD_COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining([
      'PATCH /api/fulfillment/replenishment/events/:id',
      'DELETE /api/fulfillment/replenishment/events/:id',
      'PATCH /api/fulfillment/replenishment/scenarios/:id',
    ]))
  })
})
