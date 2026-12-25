/**
 * 13-14 — "Make main": new listings, photos and files that name no shop go to the main account of a channel. The press was written
 * nowhere, and it took an account whose sign-in had ended. Real database (PGlite), no channel is called.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', async () => (await import('../test-support/fake-queue-module.js')).fakeQueueModule())

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance
const make = async (id: string) => { const r = await app.inject({ method: 'POST', url: `/api/accounts/${id}/primary` }); return { status: r.statusCode, body: r.json() } }
const main = () => scoped(async () => (await prisma.channelConnection.findMany({ where: { isPrimary: true }, select: { id: true } })).map((c) => c.id))

beforeAll(async () => {
  await scoped(async () => {
    await prisma.userProfile.create({ data: { id: 'person-1', email: 'one@example.test', displayName: 'Alex' } as never })
    for (const [id, isPrimary, authStatus] of [['main', true, 'connected'], ['second', false, 'connected'], ['ended', false, 'needs_reauth']] as const) {
      await prisma.channelConnection.create({ data: { id, channelType: 'EBAY', accountLabel: `Shop ${id}`, externalAccountId: id, isActive: true, isPrimary, authStatus } as never })
    }
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { ;(request as unknown as { authUser: { id: string } }).authUser = { id: 'person-1' }; withWorkspace(A, done) })
  await app.register((await import('./accounts.routes.js')).default, { prefix: '/api' })
}, 600_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

it('🔴 the change stands in the history with who did it, and the answer names the way back', async () => {
  expect(await make('second')).toEqual({ status: 200, body: { success: true, before: 'main' } })
  expect(await main()).toEqual(['second'])
  const rows = await scoped(() => prisma.auditLog.findMany({ where: { entityType: 'ChannelConnection' } }))
  expect(rows).toMatchObject([{ userId: 'person-1', entityId: 'second', action: 'main-account', before: { mainAccount: 'Shop main' }, after: { mainAccount: 'Shop second' } }])
  // The same press again changes nothing and writes nothing.
  expect((await make('second')).body).toEqual({ success: true, before: 'second' })
  expect(await scoped(() => prisma.auditLog.count({ where: { entityType: 'ChannelConnection' } }))).toBe(1)
  expect((await make('main')).body).toEqual({ success: true, before: 'second' })
  expect(await main()).toEqual(['main'])
})
it('🔴 an account whose sign-in ended cannot become the main one: nothing sent there would arrive', async () => {
  expect(await make('ended')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/sign-in of this account ended/) } })
  expect(await main()).toEqual(['main'])
})
