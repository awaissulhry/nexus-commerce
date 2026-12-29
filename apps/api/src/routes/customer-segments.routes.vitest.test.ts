/** Buyer groups: a rule that Nexus cannot use is refused; before, it was left out and the group held every buyer (18, 25 December 2026). */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SYSTEM_ROLES, expandPermissions } from '@nexus/shared/permissions'

const seen: { where: unknown[]; written: string[] } = { where: [], written: [] }
vi.mock('../db.js', () => ({
  default: {
    customer: { count: async ({ where }: { where: unknown }) => { seen.where.push(where); return 7 }, findMany: async () => [{ email: 'buyer@example.test', name: 'Test Buyer', totalSpentCents: 633719n, totalOrders: 3, lastOrderAt: null, rfmLabel: null, fiscalKind: null, tags: [] }] },
    customerSegment: {
      findUnique: async () => ({ id: 's1', name: 'A', conditions: [] }),
      create: async ({ data }: { data: Record<string, unknown> }) => { seen.written.push('create'); return { id: 's1', ...data } },
      update: async ({ data }: { data: Record<string, unknown> }) => { seen.written.push('update'); return { id: 's1', ...data } },
    },
  },
}))
const app = async () => { const f = Fastify(); await f.register((await import('./customer-segments.routes.js')).default); return f }
beforeEach(() => { seen.where = []; seen.written = [] })

describe('the rules of a buyer group', () => {
  it('are counted without writing anything', async () => {
    const r = await (await app()).inject({ method: 'POST', url: '/customers/segments/count', payload: { conditions: [{ field: 'totalOrders', op: 'gte', value: 2 }] } })
    expect([r.statusCode, r.json(), seen.written]).toEqual([200, { count: 7 }, []])
    expect(seen.where).toEqual([{ AND: [{ totalOrders: { gte: 2 } }] }])
  })
  it('a rule that cannot be used is refused at counting, making and changing, and nothing is saved', async () => {
    const f = await app(), conditions = [{ field: 'tags', op: 'ne', value: 'vip' }]
    for (const [method, url] of [['POST', '/customers/segments/count'], ['POST', '/customers/segments'], ['PATCH', '/customers/segments/s1']] as const) {
      const r = await f.inject({ method, url, payload: { name: 'A', conditions } })
      expect([url, r.statusCode, r.json().error]).toEqual([url, 400, 'Nexus cannot use this rule: tags ne. Nothing was saved.'])
    }
    expect([seen.where, seen.written]).toEqual([[], []])
  })
  it('a group without a rule still means every buyer', async () => {
    const r = await (await app()).inject({ method: 'POST', url: '/customers/segments', payload: { name: 'All' } })
    expect([r.statusCode, seen.where, seen.written]).toEqual([201, [{}], ['create']])
  })
})

describe('🔴 the file of a buyer group', () => {
  it('says what a buyer spent only to a person who may see money, as the file of all buyers does', async () => {
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
    try {
      const file = async (role: 'OPS_MANAGER' | 'ADMIN') => {
        const f = Fastify()
        f.addHook('preHandler', async (request) => { Object.assign(request, { __rbacResolved: { isOwner: false, permissions: expandPermissions(SYSTEM_ROLES[role].permissions) } }) })
        await f.register((await import('./customer-segments.routes.js')).default)
        const r = await f.inject({ method: 'POST', url: '/customers/segments/s1/export' })
        expect(r.statusCode).toBe(200)
        return r.body.split('\n')[1]
      }
      expect(await file('ADMIN')).toBe('buyer@example.test,"Test Buyer",6337.19,3,,,,""')
      expect(await file('OPS_MANAGER')).toBe('buyer@example.test,"Test Buyer",,3,,,,""')
    } finally { vi.unstubAllEnvs() }
  })
})
