/**
 * F2 — a shop's sign-in that ended is told: once per ending, to the people who can act, until it works again.
 *
 * 🔴 WHAT THIS GUARDS. An account that became `needs_reauth` or `revoked` stopped every send and every new order and reached
 * nobody: the in-app way was a line in the server log, no bell row, no e-mail to a person of the business, and the channel
 * list showed it green. The ads accounts use the same connection code: nothing changes for them, and this proves it.
 *
 * A disposable PostgreSQL (PGlite). The e-mail transport is a fake that records. Every id, name and address is invented.
 */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as any, mails: [] as any[], mail: { ok: true, provider: 'resend', dryRun: false } as any, alert: vi.fn(async (..._args: unknown[]) => ({})) }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  h.db = await formulaDatabase()
  return { default: h.db.client, prisma: h.db.client }
})
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async (message: unknown) => { h.mails.push(message); return h.mail }, defaultFrom: () => 'test@example.com' }))
vi.mock('../monitoring/alert.service.js', () => ({ AlertType: { CONNECTION_HEALTH: 'CONNECTION_HEALTH' }, alertService: { createAlert: h.alert } }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => null), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { permissionForRoute } from '../../lib/auth/permissions-manifest.js'
import { signInState, sweepSignInNotices } from './sign-in-ended.service.js'
import { transition } from './token.service.js'
import { runChannelAlertSweep } from '../../jobs/channel-alerts.job.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const row = (id: string) => scoped(() => prisma.channelConnection.findUniqueOrThrow({ where: { id } }))
const goTo = async (id: string, state: string, why = 'test') => { const r = await row(id); await scoped(() => transition(r as never, state as never, why)) }
const bell = (type = 'channel-sign-in-ended') => scoped(() => prisma.notification.findMany({ where: { type }, orderBy: { createdAt: 'asc' } }))
const account = (id: string, channelType: string, data: Record<string, unknown> = {}) => scoped(() => prisma.channelConnection.create({ data: { id, channelType, accountLabel: `Test ${id}`, externalAccountId: `seller-${id}`, isActive: true, authStatus: 'connected', ...data } as never }))

beforeAll(async () => {
  await scoped(async () => {
    const role = async (key: string, permissions: string[]) => (await prisma.role.upsert({ where: { key }, create: { key, name: key, permissions } as never, update: { permissions } })).id
    const roles = { OWNER: await role('OWNER', []), ADMIN: await role('ADMIN', ['channels.connect']), VIEWER: await role('VIEWER', []) }
    for (const [id, name, key] of [['p-owner', 'Olga Owner', 'OWNER'], ['p-admin', 'Adam Admin', 'ADMIN'], ['p-viewer', 'Vera Viewer', 'VIEWER']] as const) {
      await prisma.userProfile.create({ data: { id, displayName: name, email: `${id}@example.com`, status: 'active' } as never })
      const member = await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active' } as never })
      await prisma.workspaceMemberRole.create({ data: { membershipId: member.id, roleId: roles[key] } as never })
    }
  })
}, 120_000)
afterAll(async () => { await h.db?.close() }, 60_000)
beforeEach(async () => {
  h.mails = []; h.mail = { ok: true, provider: 'resend', dryRun: false }; h.alert.mockClear()
  await scoped(async () => { await prisma.notification.deleteMany({}); await prisma.outboundSyncQueue.deleteMany({}); await prisma.connectionEvent.deleteMany({}); await prisma.channelConnection.deleteMany({}) })
})

describe('🔴 a shop\'s sign-in ended', () => {
  it.each(['needs_reauth', 'revoked'])('%s: one red bell row for the owner, with the way to repair it, and one e-mail to each person who can', async (state) => {
    await account('shop-1', 'EBAY')
    await goTo('shop-1', state)
    expect(await bell()).toMatchObject([{ userId: 'p-owner', severity: 'danger', title: 'eBay sign-in ended: Test shop-1', href: '/settings/channels?reconnect=shop-1', readAt: null }])
    expect(h.mails.map((m) => m.to).sort()).toEqual(['p-admin@example.com', 'p-owner@example.com'])
    expect(h.mails[0].subject).toBe('eBay sign-in ended: Test shop-1')
  })

  it('🔴 13-19 — the mail service says no for a moment: the next sweep mails those people again, once, and nobody else', async () => {
    await account('shop-1', 'EBAY')
    h.mail = { ok: false, provider: 'resend', dryRun: false, error: 'try later' }
    await goTo('shop-1', 'needs_reauth')
    expect(h.mails.map((m) => m.to).sort()).toEqual(['p-admin@example.com', 'p-owner@example.com'])
    await scoped(() => sweepSignInNotices())
    expect(h.mails).toHaveLength(4)
    h.mails = []; h.mail = { ok: true, provider: 'resend', dryRun: false }
    // Read in between: the mail is still open.
    await scoped(() => prisma.notification.updateMany({ data: { readAt: new Date() } }))
    for (let i = 0; i < 3; i++) await scoped(() => sweepSignInNotices())
    expect(h.mails.map((m) => m.to).sort()).toEqual(['p-admin@example.com', 'p-owner@example.com'])
    expect((await bell())[0].meta).not.toHaveProperty('openMails')
  })
  it('it is not tried for ever, and not after the sign-in works again', async () => {
    await account('shop-1', 'EBAY')
    h.mail = { ok: false, provider: 'resend', dryRun: false, error: 'try later' }
    await goTo('shop-1', 'needs_reauth')
    const [notice] = await bell()
    await scoped(() => prisma.notification.update({ where: { id: notice.id }, data: { meta: { ...(notice.meta as object), openMails: { ...(notice.meta as any).openMails, tries: 96 } } } }))
    h.mails = []
    await scoped(() => sweepSignInNotices())
    expect(h.mails).toEqual([])
    await scoped(() => prisma.notification.update({ where: { id: notice.id }, data: { meta: notice.meta as object } }))
    await goTo('shop-1', 'connected')
    h.mails = []
    await scoped(() => sweepSignInNotices())
    expect(h.mails).toEqual([])
  })

  it('once per ending: the 15-minute checks add nothing, also after the row was read', async () => {
    await account('shop-1', 'EBAY')
    await goTo('shop-1', 'needs_reauth')
    for (let i = 0; i < 3; i++) await scoped(() => runChannelAlertSweep())
    await scoped(() => prisma.notification.updateMany({ data: { readAt: new Date() } }))
    await scoped(() => runChannelAlertSweep())
    expect(await bell()).toHaveLength(1)
    expect(h.mails).toHaveLength(2)
  })

  it('the login works again: the row closes by itself; the next ending is told again', async () => {
    await account('shop-1', 'SHOPIFY')
    await goTo('shop-1', 'needs_reauth')
    await goTo('shop-1', 'connected')
    expect((await bell()).map((n) => n.readAt !== null)).toEqual([true])
    await goTo('shop-1', 'needs_reauth')
    expect((await bell()).map((n) => n.readAt !== null)).toEqual([true, false])
    expect(h.mails).toHaveLength(4)
  })

  it('an ending from before this existed is told by the sweep; one repaired behind its back is closed by it', async () => {
    await account('shop-old', 'ETSY', { authStatus: 'needs_reauth', lastErrorAt: new Date('2026-12-01T08:20:00Z') })
    expect(await scoped(() => sweepSignInNotices())).toMatchObject({ raised: 1 })
    expect((await bell())[0].meta).toMatchObject({ endedAt: '2026-12-01T08:20:00.000Z' })
    await scoped(() => prisma.channelConnection.updateMany({ data: { authStatus: 'connected' } }))
    expect(await scoped(() => sweepSignInNotices())).toMatchObject({ cleared: 1 })
    expect((await bell())[0].readAt).not.toBeNull()
  })

  it('disconnected on purpose: nobody has to repair it, the row closes', async () => {
    await account('shop-1', 'EBAY')
    await goTo('shop-1', 'needs_reauth')
    await goTo('shop-1', 'disconnected')
    expect((await bell()).map((n) => n.readAt !== null)).toEqual([true])
    expect((await scoped(() => signInState(true))).ended).toEqual([])
  })

  it('e-mail switched off, or refused: the bell row stands, and nothing claims a mail went out', async () => {
    const info = vi.spyOn((await import('../../utils/logger.js')).logger, 'info')
    h.mail = { ok: true, provider: 'mock', dryRun: true }
    await account('shop-1', 'AMAZON')
    await goTo('shop-1', 'needs_reauth')
    expect(await bell()).toHaveLength(1)
    expect(info).toHaveBeenCalledWith('[sign-in-ended] e-mail', expect.objectContaining({ answer: 'off' }))
    h.mail = { ok: false, provider: 'resend', dryRun: false, error: 'refused' }
    await account('shop-2', 'AMAZON')
    await goTo('shop-2', 'needs_reauth')
    expect(info).toHaveBeenLastCalledWith('[sign-in-ended] e-mail', expect.objectContaining({ answer: 'failed' }))
    info.mockRestore()
  })
})

describe('the ads accounts keep what they had', () => {
  it.each(['AMAZON_ADS', 'GOOGLE', 'META'])('%s: the same server alert as before, no new bell row, no new e-mail, not in the bar', async (channelType) => {
    await account('ads-1', channelType)
    await goTo('ads-1', 'needs_reauth', 'the token was refused')
    await scoped(() => runChannelAlertSweep())
    expect(h.alert.mock.calls).toEqual([['CONNECTION_HEALTH', `${channelType} account "ads-1" needs reconnecting`, 'the token was refused. Writes to this account are paused until the operator reconnects it in Settings → Channels.', 1, ['ads-1']]])
    expect(await bell()).toEqual([])
    expect(h.mails).toEqual([])
    expect((await scoped(() => signInState(true))).ended).toEqual([])
  })
})

describe('what the red bar says', () => {
  it('each ended shop with the time, the changes that wait and the people who can repair it', async () => {
    await account('shop-1', 'EBAY'); await account('shop-ok', 'SHOPIFY')
    await goTo('shop-1', 'needs_reauth')
    const queue = (data: Record<string, unknown>) => scoped(() => prisma.outboundSyncQueue.create({ data: { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', payload: {}, channelConnectionId: 'shop-1', ...data } as never }))
    await queue({ syncStatus: 'PENDING' }); await queue({ syncStatus: 'FAILED', errorCode: 'AUTH_REQUIRED' })
    await queue({ syncStatus: 'FAILED', errorCode: 'EBAY_VALIDATION' }); await queue({ syncStatus: 'SUCCESS' }); await queue({ syncStatus: 'PENDING', channelConnectionId: 'shop-ok' })
    const state = await scoped(() => signInState(false))
    expect(state).toEqual({ canRepair: false, whoCan: ['Olga Owner', 'Adam Admin'], ended: [{ accountId: 'shop-1', channel: 'EBAY', channelName: 'eBay', accountName: 'Test shop-1', endedAt: expect.any(String), waiting: 2, othersWork: false, ownedElsewhere: false }] })
    // Who may repair it needs no list of others.
    expect((await scoped(() => signInState(true))).whoCan).toEqual([])
  })

  it('a second account of the same channel that works is told apart: the bar must not say that all of it stopped', async () => {
    await account('shop-1', 'EBAY'); await account('shop-2', 'EBAY')
    await goTo('shop-1', 'needs_reauth')
    expect((await scoped(() => signInState(true))).ended).toMatchObject([{ accountId: 'shop-1', othersWork: true }])
  })

  it('an old account that a working one of the same seller replaced is history: no bar, no bell row', async () => {
    await account('shop-old', 'EBAY', { externalAccountId: 'same-seller', isActive: false, authStatus: 'revoked' })
    await account('shop-new', 'EBAY', { externalAccountId: 'same-seller' })
    expect((await scoped(() => signInState(true))).ended).toEqual([])
    await scoped(() => sweepSignInNotices())
    expect(await bell()).toEqual([])
  })

  it('the route answers every signed-in person, and offers the repair only to who may connect a channel', async () => {
    expect(permissionForRoute('GET', '/api/notifications/sign-in')).toBe('pages.dashboard')
    await account('shop-1', 'EBAY'); await goTo('shop-1', 'needs_reauth')
    const app = Fastify()
    const can = new Set<string>()
    app.addHook('onRequest', async (request) => { request.__sessionLoaded = true; request.authUser = { id: 'p-viewer', roleKeys: [], permissionsVersion: 1 } as never; request.__rbacResolved = { isOwner: false, permissions: can } })
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
    await app.register((await import('../../routes/notifications.routes.js')).default, { prefix: '/api' })
    expect((await app.inject('/api/notifications/sign-in')).json()).toMatchObject({ canRepair: false, whoCan: ['Olga Owner', 'Adam Admin'] })
    can.add('channels.connect')
    expect((await app.inject('/api/notifications/sign-in')).json()).toMatchObject({ canRepair: true, whoCan: [], ended: [{ accountId: 'shop-1' }] })
    await app.close()
  })

  it('Sync Logs: the channel is red with its reason; an ads account in the same state reads as before', async () => {
    await account('shop-1', 'EBAY', { lastSyncStatus: 'SUCCESS' }); await account('ads-1', 'AMAZON_ADS', { lastSyncStatus: 'SUCCESS' })
    await goTo('shop-1', 'needs_reauth'); await goTo('ads-1', 'needs_reauth')
    const app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
    await app.register((await import('../../routes/dashboard.routes.js')).default, { prefix: '/api' })
    const { channels } = (await app.inject('/api/dashboard/health')).json()
    expect(channels.map((c: any) => [c.id, c.status, c.signInEnded])).toEqual([['ads-1', 'ok', false], ['shop-1', 'fail', true]])
    await app.close()
  })
})
