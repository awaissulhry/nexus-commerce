/**
 * ISR v2 RP-3a — PATCH /api/fulfillment/suppliers/:id/auto-po: the supplier auto-PO opt-in writer.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - A write names the signed-in user in its audit row, never a body field, and writes only autoTrigger* columns.
 *   - A stale expectedUpdatedAt answers 409 STALE_SUPPLIER and writes nothing (also when the row moves mid-write).
 *   - Any other field (name, the env switch…) is a 400; the route needs replenishment.run.
 *
 * Prisma and the audit writer are mocked; the real route and service run through Fastify inject. Every id is invented.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { SYSTEM_ROLES, expandPermissions } from '@nexus/shared/permissions'

const state = vi.hoisted(() => ({
  supplier: null as null | Record<string, unknown>,
  updates: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
  audits: [] as Array<Record<string, unknown>>,
  /** The money rights of the person: they may see what things cost us, unless a test says something else. */
  rights: new Set(['financials.costs.view']),
  /** Simulates a write by someone else between the read and the update. */
  moveBeforeUpdate: false,
}))

vi.mock('../db.js', () => ({
  default: {
    supplier: {
      findUnique: vi.fn(async () => (state.supplier ? { ...state.supplier } : null)),
      updateMany: vi.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (state.moveBeforeUpdate && state.supplier) state.supplier.updatedAt = new Date('2026-12-14T09:00:00.000Z')
        const s = state.supplier
        if (!s || s.id !== args.where.id || (s.updatedAt as Date).getTime() !== (args.where.updatedAt as Date).getTime()) return { count: 0 }
        state.updates.push(args)
        Object.assign(s, args.data, { updatedAt: new Date('2026-12-14T10:00:00.000Z') })
        return { count: 1 }
      }),
    },
  },
}))
vi.mock('../services/audit-log.service.js', () => ({
  auditLogService: { write: vi.fn(async (row: Record<string, unknown>) => { state.audits.push(row) }) },
}))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

const READ_AT = '2026-12-14T08:00:00.000Z'
const SIGNED_IN = 'user-signed-in'
let app: FastifyInstance

async function build() {
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    const user = request.headers['x-test-user']
    if (typeof user === 'string' && user) request.authUser = { id: user, roleKeys: [], permissionsVersion: 1 } as never
    request.__rbacResolved = { isOwner: false, permissions: state.rights } as never
  })
  await app.register((await import('./supplier-auto-po.routes.js')).default, { prefix: '/api' })
  await app.ready()
}

const patch = (payload: unknown, user: string = SIGNED_IN, id = 'sup-1') =>
  app.inject({ method: 'PATCH', url: `/api/fulfillment/suppliers/${id}/auto-po`, payload: payload as never, headers: user ? { 'x-test-user': user } : {} })

beforeEach(async () => {
  state.supplier = {
    id: 'sup-1', name: 'TEST Supplier', autoTriggerEnabled: false, autoTriggerMaxQtyPerPo: null,
    autoTriggerMaxCostCentsPerPo: null, autoTriggerEventPrep: false, updatedAt: new Date(READ_AT),
  }
  state.updates = []
  state.audits = []
  state.moveBeforeUpdate = false
  if (!app) await build()
})

describe('RP-3a supplier auto-PO opt-in writer', () => {
  it('needs replenishment.run (not suppliers.manage); the plain supplier edit keeps its own rule', () => {
    expect(permissionForRoute('PATCH', '/api/fulfillment/suppliers/:id/auto-po')).toBe('replenishment.run')
    expect(permissionForRoute('PATCH', '/api/fulfillment/suppliers/:id')).toBe('suppliers.manage')
  })

  it('🔴 a person who may not see the euro limit cannot change it: an older page sends an empty box for the limit it does not show', async () => {
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
    Object.assign(state.supplier!, { autoTriggerMaxCostCentsPerPo: 1_500_000 })
    try {
      state.rights = expandPermissions(SYSTEM_ROLES.OPS_MANAGER.permissions)
      const refused = await patch({ autoTriggerEnabled: true, autoTriggerMaxCostCentsPerPo: null, expectedUpdatedAt: READ_AT })
      expect([refused.statusCode, refused.json()]).toEqual([403, { ok: false, code: 'LIMIT_HIDDEN', error: 'You may not see the limit in euro, so you cannot change it. Nothing was saved. Load the page again.' }])
      expect([state.updates, state.audits, state.supplier!.autoTriggerMaxCostCentsPerPo]).toEqual([[], [], 1_500_000])
      expect((await patch({ autoTriggerEnabled: true, expectedUpdatedAt: READ_AT })).statusCode).toBe(200)
      expect(state.supplier).toMatchObject({ autoTriggerEnabled: true, autoTriggerMaxCostCentsPerPo: 1_500_000 })
      state.rights = new Set([...state.rights, 'financials.costs.view'])
      expect((await patch({ autoTriggerMaxCostCentsPerPo: null, expectedUpdatedAt: '2026-12-14T10:00:00.000Z' })).statusCode).toBe(200)
    } finally { state.rights = new Set(['financials.costs.view']); vi.unstubAllEnvs() }
  })

  it('🔴 writes only the autoTrigger* columns and one audit row naming the signed-in user', async () => {
    const res = await patch({ autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: 200, autoTriggerMaxCostCentsPerPo: 50_000, autoTriggerEventPrep: false, expectedUpdatedAt: READ_AT })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, changed: ['autoTriggerEnabled', 'autoTriggerMaxQtyPerPo', 'autoTriggerMaxCostCentsPerPo'] })
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].where).toEqual({ id: 'sup-1', updatedAt: new Date(READ_AT) })
    expect(state.updates[0].data).toEqual({ autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: 200, autoTriggerMaxCostCentsPerPo: 50_000 })
    expect(state.audits).toHaveLength(1)
    expect(state.audits[0]).toMatchObject({
      userId: SIGNED_IN, entityType: 'Supplier', entityId: 'sup-1', action: 'auto-po-opt-in',
      before: { autoTriggerEnabled: false, autoTriggerMaxQtyPerPo: null, autoTriggerMaxCostCentsPerPo: null },
      after: { autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: 200, autoTriggerMaxCostCentsPerPo: 50_000 },
    })
  })

  it('🔴 a body actor is refused (400): who did it comes from the session only', async () => {
    const res = await patch({ autoTriggerEnabled: true, userId: 'someone-else', expectedUpdatedAt: READ_AT })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ code: 'UNKNOWN_FIELD', fields: ['userId'] })
    expect(state.updates).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
  })

  it('without a session (coarse API key) the audit row has no user', async () => {
    const res = await patch({ autoTriggerEventPrep: true, expectedUpdatedAt: READ_AT }, '')
    expect(res.statusCode, res.body).toBe(200)
    expect(state.audits[0]).toMatchObject({ userId: null, before: { autoTriggerEventPrep: false }, after: { autoTriggerEventPrep: true } })
  })

  it('🔴 stale expectedUpdatedAt → 409 STALE_SUPPLIER, nothing written, no audit row', async () => {
    const res = await patch({ autoTriggerEnabled: true, expectedUpdatedAt: '2026-12-13T08:00:00.000Z' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ ok: false, code: 'STALE_SUPPLIER', currentUpdatedAt: READ_AT })
    expect(state.updates).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
    expect(state.supplier!.autoTriggerEnabled).toBe(false)
  })

  it('🔴 a write between the read and the update → 409 STALE_SUPPLIER (the update matches on updatedAt)', async () => {
    state.moveBeforeUpdate = true
    const res = await patch({ autoTriggerEnabled: true, expectedUpdatedAt: READ_AT })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ code: 'STALE_SUPPLIER' })
    expect(state.updates).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
  })

  it('refuses a missing expectedUpdatedAt, other fields, and bad values (400); unknown supplier 404', async () => {
    expect((await patch({ autoTriggerEnabled: true })).json()).toMatchObject({ code: 'EXPECTED_UPDATED_AT_REQUIRED' })
    expect((await patch({ name: 'Renamed', NEXUS_ENABLE_AUTO_PO_CRON: '1', expectedUpdatedAt: READ_AT })).json()).toMatchObject({ code: 'UNKNOWN_FIELD' })
    expect((await patch({ autoTriggerEnabled: 'yes', expectedUpdatedAt: READ_AT })).json()).toMatchObject({ code: 'INVALID_FIELD' })
    expect((await patch({ autoTriggerMaxQtyPerPo: -1, expectedUpdatedAt: READ_AT })).json()).toMatchObject({ code: 'INVALID_FIELD' })
    expect((await patch({ autoTriggerMaxQtyPerPo: 1.5, expectedUpdatedAt: READ_AT })).json()).toMatchObject({ code: 'INVALID_FIELD' })
    expect((await patch({ expectedUpdatedAt: READ_AT })).json()).toMatchObject({ code: 'NOTHING_TO_CHANGE' })
    state.supplier = null
    const missing = await patch({ autoTriggerEnabled: true, expectedUpdatedAt: READ_AT }, SIGNED_IN, 'sup-missing')
    expect(missing.statusCode).toBe(404)
    expect(state.updates).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
  })

  it('null ceiling = back to the env default; the same values again write nothing and audit nothing', async () => {
    state.supplier!.autoTriggerMaxQtyPerPo = 100
    const cleared = await patch({ autoTriggerMaxQtyPerPo: null, expectedUpdatedAt: READ_AT })
    expect(cleared.statusCode, cleared.body).toBe(200)
    expect(state.updates[0].data).toEqual({ autoTriggerMaxQtyPerPo: null })
    const again = await patch({ autoTriggerMaxQtyPerPo: null, expectedUpdatedAt: '2026-12-14T10:00:00.000Z' })
    expect(again.json()).toMatchObject({ ok: true, changed: [] })
    expect(state.updates).toHaveLength(1)
    expect(state.audits).toHaveLength(1)
  })
})
