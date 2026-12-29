/** Everybody may see and end their own sign-ins: never another person's, also with business profiles off. */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  userProfile: { findFirst: vi.fn(async () => ({ id: 'first-user' })) },
  userSession: { findMany: vi.fn(async (_: { where: { userId: string } }) => [] as unknown[]) },
  loginEvent: { findMany: vi.fn(async (_: { where: { userId: string } }) => [] as unknown[]) },
}))
const ended = vi.hoisted(() => ({ one: vi.fn(async (_id: string, _user: string) => true), all: vi.fn(async (_user: string) => 1) }))
vi.mock('../db.js', () => ({ default: db }))
vi.mock('../lib/auth/session.js', async (real) => ({ ...(await real<object>()), revokeSession: ended.one, revokeAllSessions: ended.all }))

describe('your own sign-ins, with business profiles off', () => {
  const app = Fastify()
  let person: { id: string } | undefined
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '0')
    app.addHook('onRequest', async (request) => { if (person) request.authUser = person as never })
    await app.register((await import('./profile.routes.js')).default)
    await app.ready()
  }, 120_000)
  afterAll(async () => { vi.unstubAllEnvs(); await app.close() })
  beforeEach(() => vi.clearAllMocks())

  it('a team member reads and ends their own, never those of the first user', async () => {
    person = { id: 'team-member' }
    for (const url of ['/settings/sessions', '/settings/login-history']) expect((await app.inject(url)).statusCode).toBe(200)
    expect(db.userSession.findMany.mock.calls[0][0].where.userId).toBe('team-member')
    expect(db.loginEvent.findMany.mock.calls[0][0].where.userId).toBe('team-member')
    await app.inject({ method: 'POST', url: '/settings/sessions/s1/revoke' })
    await app.inject({ method: 'POST', url: '/settings/sessions/revoke-all' })
    expect(ended.one).toHaveBeenCalledWith('s1', 'team-member')
    expect(ended.all).toHaveBeenCalledWith('team-member')
  })

  it('where nobody signs in, the single user stays', async () => {
    person = undefined
    await app.inject('/settings/sessions')
    expect(db.userSession.findMany.mock.calls[0][0].where.userId).toBe('first-user')
  })
})
