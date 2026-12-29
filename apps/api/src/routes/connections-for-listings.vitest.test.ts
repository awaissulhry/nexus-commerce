/**
 * Whoever sees listings reads which accounts there are, and nothing more of them (25 December 2026). Before, the studio and Publish
 * asked an address that only the managers of connections may read: an Operations Manager found every channel "Unavailable".
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { FEATURES as F, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { withWorkspace } from '../lib/workspace-context.js'

const time = new Date('2026-12-01T00:00:00.000Z')
/** Every column says something that must not leave. */
const row = (id: string, channelType: string, over: Record<string, unknown> = {}) => ({
  id, channelType, workspaceId: 'business-a', managedBy: 'oauth', isActive: true, isPrimary: true, accountLabel: `Shop ${id}`, displayName: null, externalAccountId: 'SECRET-external',
  ebayStoreName: null, ebayStoreFrontUrl: 'https://SECRET-front.example.test', ebaySignInName: 'SECRET-sign-in', tokenExpiresAt: time, ebayTokenExpiresAt: null, lastSyncAt: time, lastSyncStatus: 'FAILED', lastSyncError: 'SECRET-sync-error',
  createdAt: time, updatedAt: time, authStatus: 'connected', region: 'SECRET-region', grantedScopes: ['SECRET-scope'], accessTokenExpiresAt: null, refreshTokenExpiresAt: time, lastRefreshAt: time, lastHeartbeatAt: time,
  lastInboundAt: time, lastOutboundAt: time, lastErrorAt: time, lastError: 'SECRET-error', consecutiveFailures: 3, identity: { sellerId: 'SECRET-seller' }, accessToken: 'SECRET-token', credentialsEnc: 'SECRET-enc', ...over,
})
const rows = [
  row('own-amazon', 'AMAZON'),
  row('over-ebay', 'EBAY', { accessTokenExpiresAt: time }),
  row('lent-ebay', 'EBAY', { workspaceId: 'business-b' }),
  row('gone-shopify', 'SHOPIFY', { isActive: false, authStatus: 'revoked', accessTokenExpiresAt: time }),
  row('ads-google', 'GOOGLE'),
]
vi.mock('../db.js', () => ({ default: { channelConnection: { findMany: async () => rows } } }))
const { default: routes } = await import('./connections.routes.js')

let app: FastifyInstance, rights: ReadonlySet<string>
const rightsOf = (role: string) => new Set<string>(SYSTEM_ROLES[role as keyof typeof SYSTEM_ROLES].permissions)
const ask = async (role: string, query = '') => { rights = rightsOf(role); const answer = await app.inject(`/api/connections${query}`); expect(answer.statusCode, answer.body).toBe(200); return { body: answer.body, list: answer.json().connections as Array<Record<string, unknown>> } }
beforeAll(async () => {
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as any).authUser = { id: 'person' }; (request as any).__rbacResolved = { isOwner: false, permissions: rights }; withWorkspace({ workspaceId: 'business-a', actorUserId: 'person', membershipId: 'm', roleKeys: [] }, done) })
  await app.register(routes, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { await app.close() })
beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce') })
afterEach(() => { vi.unstubAllEnvs() })

it('the read asks for listings; everything else of a connection asks for the right to manage them', () => {
  expect(permissionForRoute('GET', '/api/connections')).toBe(F.listingsView)
  for (const [method, path] of [['POST', '/api/connections'], ['PATCH', '/api/connections/:id'], ['DELETE', '/api/connections/:id'], ['GET', '/api/connections/:id'], ['GET', '/api/cx/connections'], ['POST', '/api/cx/connections/:id/refresh']]) {
    expect([method, path, permissionForRoute(method, path)]).toEqual([method, path, F.settingsIntegrationsManage])
  }
})

for (const role of ['VIEWER', 'OPS_MANAGER', 'FULFILLMENT']) {
  it(`🔴 ${role} reads the name and the state of each place to sell, and exactly these names`, async () => {
    expect(rightsOf(role).has(F.listingsView)).toBe(true)
    expect(rightsOf(role).has(F.settingsIntegrationsManage)).toBe(false)
    const all = await ask(role, '?all=true')
    for (const one of all.list) expect(Object.keys(one)).toEqual(['id', 'channel', 'sellerName', 'isActive', 'isPrimary', 'authStatus'])
    expect(all.list).toEqual([
      { id: 'own-amazon', channel: 'AMAZON', sellerName: 'Shop own-amazon', isActive: true, isPrimary: true, authStatus: 'connected' },
      // Its key is over: the state says so, the day does not leave.
      { id: 'over-ebay', channel: 'EBAY', sellerName: 'Shop over-ebay', isActive: true, isPrimary: true, authStatus: 'expired' },
      // Lent by another business: never the first one here.
      { id: 'lent-ebay', channel: 'EBAY', sellerName: 'Shop lent-ebay', isActive: true, isPrimary: false, authStatus: 'connected' },
      { id: 'gone-shopify', channel: 'SHOPIFY', sellerName: 'Shop gone-shopify', isActive: false, isPrimary: true, authStatus: 'revoked' },
    ])
    const each = await ask(role)
    for (const one of each.list) expect(Object.keys(one)).toEqual(['id', 'channel', 'sellerName', 'isActive', 'authStatus'])
    expect(each.list.map((one) => one.channel)).toEqual(['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY'])
    expect(all.body + each.body).not.toMatch(/SECRET|2026-12-01/)
  })
}

it('who manages connections reads all of it, as before', async () => {
  const { list } = await ask('ADMIN', '?all=true')
  expect(list.map((one) => one.id)).toEqual(rows.map((one) => one.id))
  expect(list[1]).toMatchObject({ authStatus: 'connected', accessTokenExpiresAt: time.toISOString(), lastError: 'SECRET-error', accountLabel: 'Shop over-ebay' })
  expect(JSON.stringify(list)).not.toMatch(/SECRET-token|SECRET-enc/)
})
