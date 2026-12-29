/**
 * FBA v3 FB-6 — the supply-alerts route file: it passes the SESSION user (never a user the body names) to the service,
 * maps the service's refusals to status codes, sits under the settings / notifications permissions, and holds an
 * Idempotency-Key per press. The service is mocked (its own tests cover the rules); its error class stays real.
 * FB-7: POST …/test ("Send a test") passes the Idempotency-Key as the press id and maps NO_WEBHOOK to 409.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))
vi.mock('../services/supply/supply-alert-settings.service.js', async () => {
  class SupplyAlertError extends Error {
    constructor(public readonly status: number, public readonly code: string, message: string) { super(message) }
  }
  return {
    SupplyAlertError,
    readSupplyAlertSettings: vi.fn(), saveSupplyAlertSettings: vi.fn(), listDeliveries: vi.fn(),
    listMySnoozes: vi.fn(), snoozeSku: vi.fn(), unsnoozeSku: vi.fn(),
    // The names of the people it can go to: read from the database, proven in supply-alerts-postgres.
    withPeople: vi.fn(async (view: object) => ({ ...view, people: [{ id: 'u1', name: 'Anna' }] })),
  }
})

vi.mock('../services/supply/supply-alert-sender.service.js', () => ({ sendSupplyAlertTest: vi.fn() }))

import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES } from '../lib/command-idempotency.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import {
  SupplyAlertError, listDeliveries, readSupplyAlertSettings, saveSupplyAlertSettings, snoozeSku, unsnoozeSku,
} from '../services/supply/supply-alert-settings.service.js'
import { sendSupplyAlertTest } from '../services/supply/supply-alert-sender.service.js'

let app: FastifyInstance
let signedIn = true

beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    request.authUser = (signedIn ? { id: 'session-user' } : null) as never
    done()
  })
  await app.register((await import('./supply-alerts.routes.js')).default, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { await app.close() })
beforeEach(() => { vi.clearAllMocks(); signedIn = true })

describe('settings', () => {
  it('GET answers the service\'s view', async () => {
    vi.mocked(readSupplyAlertSettings).mockResolvedValueOnce({ source: 'DEFAULTS' } as never)
    const r = await app.inject({ method: 'GET', url: '/api/settings/notifications/supply-alerts' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ source: 'DEFAULTS', people: [{ id: 'u1', name: 'Anna' }] })
  })

  it('PUT saves as the session user even when the body names someone; a refusal is 400 with its words', async () => {
    vi.mocked(saveSupplyAlertSettings).mockResolvedValueOnce({ source: 'BUSINESS' } as never)
    const ok = await app.inject({ method: 'PUT', url: '/api/settings/notifications/supply-alerts', payload: { digestAt: '08:00', updatedBy: 'mallory' } })
    expect(ok.statusCode).toBe(200)
    expect(vi.mocked(saveSupplyAlertSettings)).toHaveBeenCalledWith({ digestAt: '08:00', updatedBy: 'mallory' }, 'session-user')
    vi.mocked(saveSupplyAlertSettings).mockRejectedValueOnce(new SupplyAlertError(400, 'VALIDATION', 'quietFrom: HH:MM'))
    const bad = await app.inject({ method: 'PUT', url: '/api/settings/notifications/supply-alerts', payload: { quietFrom: 'x' } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json()).toMatchObject({ code: 'VALIDATION', error: 'quietFrom: HH:MM' })
  })

  it('deliveries pass the filters through', async () => {
    vi.mocked(listDeliveries).mockResolvedValueOnce({ deliveries: [], nextCursor: null })
    const r = await app.inject({ method: 'GET', url: '/api/settings/notifications/supply-alerts/deliveries?status=FAILED,BOUNCED&limit=20' })
    expect(r.statusCode).toBe(200)
    expect(vi.mocked(listDeliveries)).toHaveBeenCalledWith({ status: 'FAILED,BOUNCED', limit: '20' })
  })

  it('an unexpected failure is a 500 with the message, never the body', async () => {
    vi.mocked(readSupplyAlertSettings).mockRejectedValueOnce(new Error('boom'))
    const r = await app.inject({ method: 'GET', url: '/api/settings/notifications/supply-alerts' })
    expect(r.statusCode).toBe(500)
    expect(r.json()).toMatchObject({ code: 'FAILED', error: 'boom' })
  })
})

describe('Send a test (FB-7)', () => {
  it('the Idempotency-Key is the press id; no webhook picked is 409 with its words', async () => {
    vi.mocked(sendSupplyAlertTest).mockResolvedValueOnce({ delivery: { id: 'd1', status: 'SENT', attempts: 1, answerStatus: 200, answerMs: 12, error: null } })
    const r = await app.inject({ method: 'POST', url: '/api/settings/notifications/supply-alerts/test', headers: { 'idempotency-key': 'press-7' } })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ delivery: { status: 'SENT', answerStatus: 200 } })
    expect(vi.mocked(sendSupplyAlertTest)).toHaveBeenCalledWith('press-7')
    vi.mocked(sendSupplyAlertTest).mockRejectedValueOnce(new SupplyAlertError(409, 'NO_WEBHOOK', 'Pick a webhook for the alerts first'))
    const none = await app.inject({ method: 'POST', url: '/api/settings/notifications/supply-alerts/test' })
    expect(none.statusCode).toBe(409)
    expect(none.json()).toMatchObject({ code: 'NO_WEBHOOK' })
    expect(vi.mocked(sendSupplyAlertTest).mock.calls[1]![0]).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('snoozes', () => {
  it('snooze and undo are the session user\'s own', async () => {
    vi.mocked(snoozeSku).mockResolvedValueOnce({ snooze: { productId: 'p1' } } as never)
    const r = await app.inject({ method: 'PUT', url: '/api/notifications/supply/snoozes/p1', payload: { for: '1d', userId: 'mallory' } })
    expect(r.statusCode).toBe(200)
    expect(vi.mocked(snoozeSku)).toHaveBeenCalledWith('session-user', 'p1', { for: '1d', userId: 'mallory' })
    vi.mocked(unsnoozeSku).mockResolvedValueOnce({ ok: true, removed: 1 })
    const d = await app.inject({ method: 'DELETE', url: '/api/notifications/supply/snoozes/p1' })
    expect(d.json()).toEqual({ ok: true, removed: 1 })
    expect(vi.mocked(unsnoozeSku)).toHaveBeenCalledWith('session-user', 'p1')
  })

  it('without a signed-in person a snooze is 403 and the service is never called', async () => {
    signedIn = false
    const r = await app.inject({ method: 'PUT', url: '/api/notifications/supply/snoozes/p1', payload: { for: '1d' } })
    expect(r.statusCode).toBe(403)
    expect(vi.mocked(snoozeSku)).not.toHaveBeenCalled()
  })

  it('an unknown SKU is 404', async () => {
    vi.mocked(snoozeSku).mockRejectedValueOnce(new SupplyAlertError(404, 'NOT_FOUND', 'No such SKU in this business'))
    expect((await app.inject({ method: 'PUT', url: '/api/notifications/supply/snoozes/zz', payload: { for: '1d' } })).statusCode).toBe(404)
  })
})

describe('permissions and double presses', () => {
  it('settings: read with settings, written with settings.notifications.edit; snoozes: the person\'s own (dashboard)', () => {
    expect(permissionForRoute('GET', '/api/settings/notifications/supply-alerts')).toBe('settings.view')
    expect(permissionForRoute('PUT', '/api/settings/notifications/supply-alerts')).toBe('settings.notifications.edit')
    expect(permissionForRoute('GET', '/api/settings/notifications/supply-alerts/deliveries')).toBe('settings.view')
    expect(permissionForRoute('POST', '/api/settings/notifications/supply-alerts/test')).toBe('settings.notifications.edit')
    expect(permissionForRoute('GET', '/api/notifications/supply/snoozes')).toBe('pages.dashboard')
    expect(permissionForRoute('PUT', '/api/notifications/supply/snoozes/:productId')).toBe('pages.dashboard')
    expect(permissionForRoute('DELETE', '/api/notifications/supply/snoozes/:productId')).toBe('pages.dashboard')
  })

  it('every write honours an Idempotency-Key', () => {
    expect(METHOD_COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining([
      'PUT /api/settings/notifications/supply-alerts',
      'PUT /api/notifications/supply/snoozes/:productId',
      'DELETE /api/notifications/supply/snoozes/:productId',
    ]))
    expect(COMMAND_SCOPE_ROUTES).not.toContain('/api/settings/notifications/supply-alerts')
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/settings/notifications/supply-alerts/test')
  })
})
