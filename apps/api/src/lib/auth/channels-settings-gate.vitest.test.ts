/**
 * Channels and Settings at the SERVER: the requests go through the real gate (`rbacHook`, as in `index.ts`) and the real
 * routes, with real roles in a real PostgreSQL (PGlite). What the page shows grey is refused here too.
 *
 *   delete for good   only with its own right (`admin.purge`): every other role is refused and the row stands still
 *   the log right     (`pages.syncLogs`) shows what goes in and out; it never shows a sign-in, a key or their dates
 *
 * Every id and name is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

import { ALL_PERMISSIONS, SYSTEM_ROLES } from '@nexus/shared/permissions'
import prisma from '../../db.js'
import channelDeskRoutes from '../../routes/channel-desk.routes.js'
import changeHistoryRoutes from '../../routes/change-history.routes.js'
import deletedRoutes from '../../routes/deleted.routes.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../workspace-context.js'
import { rbacHook } from './rbac-hook.js'

const SHOP = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(SHOP, work)
const LOG_ONLY = 'LOG_ONLY', ALL_BUT_PURGE = 'ALL_BUT_PURGE', KEY_ENDS = '2027-01-26T10:00:00.000Z', THERE = 'seller-name-at-the-channel'
/** The other addresses that delete for good. Their work has tests of its own; here only the gate before it is asked. */
const ALSO_FOR_GOOD = ['/api/products/bulk-hard-delete', '/api/orders/bulk-hard-delete', '/api/fulfillment/inbound/bulk-hard-delete', '/api/fulfillment/shipments/bulk-hard-delete', '/api/fulfillment/purchase-orders/bulk-hard-delete', '/api/admin/recycle-bin/purge', '/api/outbound-queue/purge-failed']
let app: FastifyInstance, account = '', gone = ''
const reached: string[] = []
const ask = async (role: string, method: 'GET' | 'POST', url: string, payload?: object) => {
  const answer = await app.inject({ method, url, headers: { 'x-role': role }, ...(payload ? { payload } : {}) })
  return { status: answer.statusCode, text: answer.body, body: JSON.parse(answer.body || 'null') }
}
const stands = () => scoped(() => prisma.product.count({ where: { id: gone } }))

beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  await scoped(async () => {
    const roles: Record<string, readonly string[]> = Object.fromEntries(Object.entries(SYSTEM_ROLES).map(([key, r]) => [key, r.permissions]))
    roles[LOG_ONLY] = ['pages.dashboard', 'pages.syncLogs']
    roles[ALL_BUT_PURGE] = ALL_PERMISSIONS.filter((p) => p !== 'admin.purge')
    for (const [key, permissions] of Object.entries(roles)) {
      const known = await prisma.role.findFirst({ where: { key } })
      if (known) await prisma.role.update({ where: { id: known.id }, data: { permissions: [...permissions] } })
      else await prisma.role.create({ data: { key, name: key, permissions: [...permissions] } as never })
    }
    account = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', externalAccountId: 'account-1', accountLabel: 'Main', displayName: THERE, isActive: true, isPrimary: true, authStatus: 'connected', refreshTokenExpiresAt: new Date(KEY_ENDS) } as never })).id
    await prisma.channelConnection.create({ data: { channelType: 'ETSY', externalAccountId: 'account-2', accountLabel: 'Crafts', isActive: true, isPrimary: true, authStatus: 'connected', refreshTokenExpiresAt: new Date(Date.now() + 10 * 86_400_000) } as never })
    await prisma.connectionEvent.create({ data: { connectionId: account, channelKey: 'EBAY', type: 'grant' } as never })
    gone = (await prisma.product.create({ data: { sku: 'GONE-1', name: 'Old boots', basePrice: 10, deletedAt: new Date() } })).id
  })
  app = Fastify()
  // The session of a person with exactly one role; the gate takes it from there.
  app.addHook('onRequest', (request, _reply, done) => { const role = String(request.headers['x-role']); Object.assign(request, { __sessionLoaded: true, authUser: { id: `person-${role}`, permissionsVersion: 1, roleKeys: [role] } }); withWorkspace(SHOP, done) })
  app.addHook('preHandler', rbacHook)
  for (const routes of [channelDeskRoutes, changeHistoryRoutes, deletedRoutes]) await app.register(routes, { prefix: '/api' })
  for (const url of ALSO_FOR_GOOD) app.post(url, async () => { reached.push(url); return { ok: true } })
  await app.ready()
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await state.db?.close() }, 60_000)

describe('delete for good, at the server', () => {
  it.each(['OPS_MANAGER', 'FULFILLMENT', 'FINANCE', 'VIEWER', ALL_BUT_PURGE])('%s is refused, also with the typed word, and the row stands still', async (role) => {
    const items = [{ kind: 'product', id: gone }]
    expect((await ask(role, 'POST', '/api/deleted/for-good', { items, look: true })).status).toBe(403)
    expect((await ask(role, 'POST', '/api/deleted/for-good', { items, typed: 'DELETE' })).status).toBe(403)
    for (const url of ALSO_FOR_GOOD) expect([url, (await ask(role, 'POST', url, { ids: [gone], productIds: [gone] })).status]).toEqual([url, 403])
    expect(reached).toEqual([])
    expect(await stands()).toBe(1)
  })
  it('an admin may, after the typed word', async () => {
    const items = [{ kind: 'product', id: gone }]
    expect((await ask('ADMIN', 'POST', '/api/deleted/for-good', { items })).status).toBe(400)
    expect(await stands()).toBe(1)
    expect((await ask('ADMIN', 'POST', '/api/deleted/for-good', { items, typed: 'DELETE' })).body).toMatchObject({ purged: 1 })
    expect(await stands()).toBe(0)
  })
})

describe('a person with only the right to the logs', () => {
  it('sees the accounts and what goes in and out, and no date of a sign-in or a key', async () => {
    const list = await ask(LOG_ONLY, 'GET', '/api/channel-desk/accounts'), one = await ask(LOG_ONLY, 'GET', `/api/channel-desk/accounts/${account}`), all = await ask(LOG_ONLY, 'GET', '/api/channel-desk/activity')
    expect([list.status, one.status, all.status]).toEqual([200, 200, 200])
    expect(list.body.may).toMatchObject({ send: false, fix: false, connect: false, manage: false, history: false, raw: false })
    for (const answer of [list, one, all]) { expect(answer.text).not.toMatch(/26 Jan|2027-01-26/); expect(answer.text).not.toContain(THERE) }
    const soon = (view: { accounts: Array<{ channel: string; state: string; word: string }> }) => view.accounts.find((a) => a.channel === 'ETSY')
    expect(soon(list.body)).toMatchObject({ state: 'ENDS_SOON', word: 'Ends soon' })
    expect(soon((await ask('ADMIN', 'GET', '/api/channel-desk/accounts')).body)?.word).toMatch(/ ends \d+ [A-Z][a-z]{2}$/)
    // The sign-in works or it ended: that much stands on every page (the red bar).
    expect(one.body.facts[0]).toMatchObject({ id: 'signIn', value: 'Good', sub: '' })
  })
  it('is refused at the connection, its log and the history of changes', async () => {
    for (const url of [`/api/channel-desk/accounts/${account}/connection`, `/api/channel-desk/accounts/${account}/log`, '/api/change-history', '/api/change-history/export']) expect([url, (await ask(LOG_ONLY, 'GET', url)).status]).toEqual([url, 403])
  })
  it('presses nothing: sending, muting, filling in and field words are refused', async () => {
    for (const [url, body] of [['problems/state', { accountId: account, key: 'x', to: 'muted' }], ['problems/fix', { accountId: account, key: 'x', values: [] }], ['values/color', { edits: [] }]] as const) expect([url, (await ask(LOG_ONLY, 'POST', `/api/channel-desk/${url}`, body)).status]).toEqual([url, 403])
  })
  it('who may change connections reads both, the dates too, and never a key', async () => {
    const view = await ask('ADMIN', 'GET', `/api/channel-desk/accounts/${account}/connection`)
    expect([view.status, view.body.keys[0].endsAt]).toEqual([200, KEY_ENDS])
    expect((await ask('ADMIN', 'GET', `/api/channel-desk/accounts/${account}/log`)).status).toBe(200)
    expect(view.text).not.toMatch(/token|secret/i)
  })
})
