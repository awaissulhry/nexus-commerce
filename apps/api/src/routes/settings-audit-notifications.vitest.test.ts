/**
 * F10 — "Revert" in Settings › History works for a change of the notification settings.
 *
 * 🔴 WHAT THIS GUARDS. The revert looked a preference up by its event alone. A preference belongs to a business, a person
 * and an event, so every such revert ended in an error; and it knew only on/off values: the cadence and the channels were
 * turned into `true`, and "had no setting yet" into "off". The snapshots below are the ones the page writes
 * (apps/web settings/notifications/actions.ts `flattenPrefs`).
 *
 * A disposable PostgreSQL (PGlite). Every person is invented.
 */
import Fastify from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  h.db = await formulaDatabase()
  return { default: h.db.client, prisma: h.db.client }
})

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import settingsAuditRoutes from './settings-audit.routes.js'

const as = (actorUserId: string | null) => ({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId, membershipId: null, roleKeys: [] })
// The tables' own rule: a person of the business only, so the seed runs without a person.
const scoped = <T>(work: () => Promise<T>) => withWorkspace(as(null), work)
const app = Fastify()
let me = 'anna'
const revert = (id: string) => app.inject({ method: 'POST', url: `/api/settings/audit/${id}/revert` })
const prefs = (userId: string) => scoped(() => prisma.notificationPreference.findMany({ where: { userId }, orderBy: { eventType: 'asc' }, select: { eventType: true, email: true, sms: true, inApp: true, channelFilter: true, digestCadence: true } }))
const pref = (userId: string, eventType: string, data: Record<string, unknown>) => scoped(() => prisma.notificationPreference.create({ data: { userId, eventType, ...data } as never }))
const change = (id: string, before: object, after: object, userId = 'anna') => scoped(() => prisma.auditLog.create({ data: { id, userId, entityType: 'Settings', entityId: 'notifications', action: 'update', before, after } as never }))

beforeAll(async () => {
  await scoped(async () => {
    for (const id of ['anna', 'ben']) {
      await prisma.userProfile.create({ data: { id, displayName: id, email: `${id}@example.com`, status: 'active' } as never })
      await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status: 'active' } as never })
    }
  })
  app.addHook('onRequest', async (request) => { request.authUser = { id: me, roleKeys: [], permissionsVersion: 1 } as never })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(as(me), done) })
  await app.register(settingsAuditRoutes, { prefix: '/api' })
}, 120_000)
afterAll(async () => { await app.close(); await h.db?.close() }, 60_000)
beforeEach(async () => { me = 'anna'; vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); await scoped(async () => { await prisma.notificationPreference.deleteMany({}); await h.db.db.exec('TRUNCATE "AuditLog"') }) })
afterEach(() => { vi.unstubAllEnvs() })

describe('🔴 revert a change of the notification settings', () => {
  it('puts back exactly what the change changed: on/off, how often, and which channels; nothing of another person', async () => {
    await pref('anna', 'NEW_ORDER', { email: false, sms: true, inApp: true, digestCadence: 'daily', channelFilter: [] })
    await pref('ben', 'NEW_ORDER', { email: false })
    await change('c1', { 'NEW_ORDER.email': true, 'NEW_ORDER.cadence': 'instant', 'NEW_ORDER.channelFilter': 'AMAZON_IT,EBAY_DE' }, { 'NEW_ORDER.email': false, 'NEW_ORDER.cadence': 'daily', 'NEW_ORDER.channelFilter': '' })
    const answer = await revert('c1')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(await prefs('anna')).toEqual([{ eventType: 'NEW_ORDER', email: true, sms: true, inApp: true, digestCadence: 'instant', channelFilter: ['AMAZON_IT', 'EBAY_DE'] }])
    expect((await prefs('ben'))[0].email).toBe(false)
  })

  it('an event that had no setting before has none again (its default), not "off"', async () => {
    await pref('anna', 'LOW_STOCK', { email: true })
    await change('c1', Object.fromEntries(['email', 'sms', 'inApp', 'cadence', 'channelFilter'].map((k) => [`LOW_STOCK.${k}`, null])), { 'LOW_STOCK.email': true, 'LOW_STOCK.sms': false, 'LOW_STOCK.inApp': true, 'LOW_STOCK.cadence': 'instant', 'LOW_STOCK.channelFilter': '' })
    expect((await revert('c1')).statusCode).toBe(200)
    expect(await prefs('anna')).toEqual([])
  })

  it('the quiet hours of the same form come back too', async () => {
    await scoped(() => prisma.userProfile.update({ where: { id: 'anna' }, data: { quietHoursStart: '22:00', quietHoursEnd: '07:00' } as never }))
    await change('c1', { quietHoursStart: null, quietHoursEnd: '06:00' }, { quietHoursStart: '22:00', quietHoursEnd: '07:00' })
    expect((await revert('c1')).statusCode).toBe(200)
    expect(await scoped(() => prisma.userProfile.findUnique({ where: { id: 'anna' }, select: { quietHoursStart: true, quietHoursEnd: true } }))).toEqual({ quietHoursStart: null, quietHoursEnd: '06:00' })
  })

  it('the revert can be reverted: its own history row holds what was there', async () => {
    await pref('anna', 'NEW_ORDER', { email: false, digestCadence: 'daily' })
    await change('c1', { 'NEW_ORDER.email': true, 'NEW_ORDER.cadence': 'instant' }, { 'NEW_ORDER.email': false, 'NEW_ORDER.cadence': 'daily' })
    await revert('c1')
    const own = await scoped(() => prisma.auditLog.findFirstOrThrow({ where: { id: { not: 'c1' } } }))
    expect(own).toMatchObject({ before: { 'NEW_ORDER.email': false, 'NEW_ORDER.cadence': 'daily' }, after: { 'NEW_ORDER.email': true, 'NEW_ORDER.cadence': 'instant' } })
    expect((await revert(own.id)).statusCode).toBe(200)
    expect((await prefs('anna'))[0]).toMatchObject({ email: false, digestCadence: 'daily' })
  })

  it('the notification settings of another person are theirs: refused, nothing changes', async () => {
    await pref('anna', 'NEW_ORDER', { email: false })
    await pref('ben', 'NEW_ORDER', { email: false })
    await change('c1', { 'NEW_ORDER.email': true }, { 'NEW_ORDER.email': false })
    me = 'ben'
    expect((await revert('c1')).statusCode).toBe(403)
    expect([(await prefs('anna'))[0].email, (await prefs('ben'))[0].email]).toEqual([false, false])
  })
})
