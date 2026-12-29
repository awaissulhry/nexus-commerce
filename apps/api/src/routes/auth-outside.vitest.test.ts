/**
 * Sign-in and "new password", as the pages outside ask for them, on real SQL (PGlite). Invented people only.
 *
 * What changed on 24 December 2026 and what must NOT have changed with it:
 *   · "Stay signed in" not ticked → the same session cookie without a lifetime. Ticked, or a page that says nothing → as ever.
 *   · the reset page may ask whose link it is — only a live link answers, with the first letter and the domain, and it is not used
 *     up by reading. Every other link gets one and the same answer. Reading and setting share one limit of tries.
 *   · a stranger still learns nothing about an address; a new password still ends every session and opens none by itself, so the
 *     second factor is asked at the normal door.
 */
import { readFileSync } from 'node:fs'
import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client as object, property) }) }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async () => ({ ok: true, dryRun: true, provider: 'mock' })) }))
import { csrfCookieName, sessionCookieName, sessionCookieOptions } from '../lib/auth/cookies.js'
import { hashPassword } from '../lib/auth/password.js'
import { hashToken } from '../lib/auth/tokens.js'
import { PUBLIC, permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { sendEmail } from '../services/email/transport.js'
import { passwordLinkMain } from '../scripts/password-link.js'
import authRoutes from './auth.routes.js'

const PASS = 'sette ruote blu sul lago'
let app: FastifyInstance
const db = () => database.client
const person = async (email: string, over: object = {}) => db().userProfile.create({ data: { email, displayName: 'Test Person', status: 'active', passwordHash: await hashPassword(PASS), ...over } as never })
const login = async (body: object) => app.inject({ method: 'POST', url: '/api/auth/login', payload: body, headers: { 'x-nexus-csrf': 'c'.repeat(32) }, cookies: { [csrfCookieName()]: 'c'.repeat(32) } })
const sessionCookie = (answer: Awaited<ReturnType<typeof login>>) => [answer.headers['set-cookie'] ?? []].flat().find((line) => line.startsWith(`${sessionCookieName()}=`)) ?? ''
const resetLink = async (userId: string, over: object = {}) => { const raw = `${Math.random()}`.padEnd(43, 'x'); await db().passwordResetToken.create({ data: { userId, tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + 3_600_000), ...over } }); return raw }
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload })

beforeAll(async () => { database = await formulaDatabase(); app = Fastify(); await app.register(cookie); await app.register(authRoutes); await app.ready() }, 240_000)
afterAll(async () => { await app?.close(); await database?.close() }, 30_000)

it('🔴 the session cookie is what it was, unless the person took the tick away', async () => {
  await person('stay@person.example.test')
  const said = { email: 'stay@person.example.test', password: PASS }
  for (const body of [said, { ...said, remember: true }, { ...said, remember: 'false' }]) expect(sessionCookie(await login(body))).toMatch(/Max-Age=2592000/)
  const short = sessionCookie(await login({ ...said, remember: false }))
  expect(short).toMatch(/HttpOnly/); expect(short).toMatch(/Secure/)
  expect(short).not.toMatch(/Max-Age|Expires/)
  const { maxAge, ...rest } = sessionCookieOptions()
  expect(maxAge).toBe(2_592_000)
  expect(sessionCookieOptions(false)).toEqual(rest)
})
it('🔴 no answer tells if an address has an account', async () => {
  await person('known@person.example.test')
  const wrong = [await login({ email: 'known@person.example.test', password: 'not this one at all' }), await login({ email: 'nobody@person.example.test', password: 'not this one at all' })]
  expect(wrong[0].statusCode).toBe(wrong[1].statusCode)
  expect(wrong[0].json()).toEqual(wrong[1].json())
  const ask = async () => [await post('/api/auth/password/reset-request', { email: 'known@person.example.test' }), await post('/api/auth/password/reset-request', { email: 'nobody@person.example.test' })]
  vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
  const asked = await ask()
  expect(asked[0].body).toBe(asked[1].body)
  expect(asked[0].json()).toEqual({ ok: true, mails: true })
  await vi.waitFor(() => expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(1), 5_000)
  vi.unstubAllEnvs()
})
it('🔴 while no mail can leave, everybody hears that, and no link is made that nobody would get', async () => {
  const user = await person('nomail@person.example.test')
  vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_x')
  const before = vi.mocked(sendEmail).mock.calls.length
  const asked = [await post('/api/auth/password/reset-request', { email: 'nomail@person.example.test' }), await post('/api/auth/password/reset-request', { email: 'nobody@person.example.test' })]
  expect(asked.map((a) => a.json())).toEqual([{ ok: true, mails: false }, { ok: true, mails: false }])
  await new Promise((done) => setTimeout(done, 200))
  expect(await db().passwordResetToken.count({ where: { userId: user.id } })).toBe(0)
  expect(vi.mocked(sendEmail).mock.calls.length).toBe(before)
  vi.unstubAllEnvs()
})
it('🔴 the person at the server makes the link by hand: it opens once, the one before stops, and the journal keeps it', async () => {
  const user = await person('byhand@person.example.test')
  await person('off@person.example.test', { status: 'deactivated' })
  const run = async (...args: string[]) => { const lines: string[] = []; const code = await passwordLinkMain(args, (line) => lines.push(line)); return { code, lines } }
  expect(await run()).toMatchObject({ code: 2 })
  expect(await run('nobody@person.example.test')).toEqual({ code: 1, lines: ['Nobody signs in with this e-mail address.'] })
  expect(await run('off@person.example.test')).toEqual({ code: 1, lines: ['This login is switched off. An owner switches it on in Settings › Team first.'] })
  const [first, second] = [await run('ByHand@person.example.test'), await run('byhand@person.example.test')]
  const token = (r: typeof first) => new URL(r.lines[0]).searchParams.get('token')
  expect(second.code).toBe(0); expect(second.lines[1]).toMatch(/^It works once, until \d\d:\d\d UTC\. Give it to that person only\.$/)
  expect((await post('/api/auth/password/reset/preview', { token: token(first) })).statusCode).toBe(404)
  expect((await post('/api/auth/password/reset', { token: token(second), password: 'cinque lampade rosse in cucina' })).json()).toEqual({ ok: true })
  expect((await post('/api/auth/password/reset', { token: token(second), password: 'cinque lampade rosse in cucina' })).statusCode).toBe(404)
  const kept = await db().auditLog.findMany({ where: { action: 'password.reset.link', entityId: user.id } })
  expect(kept).toHaveLength(2)
  expect(JSON.stringify(kept)).not.toContain(token(second)!)
})
it('🔴 whose link it is: only with a live link, and reading does not use it up', async () => {
  const user = await person('reset@person.example.test')
  const live = await resetLink(user.id)
  for (let i = 0; i < 2; i++) expect((await post('/api/auth/password/reset/preview', { token: live })).json()).toEqual({ mail: 'r•••@person.example.test' })
  const answers = new Set<string>()
  const dead = [await resetLink(user.id, { expiresAt: new Date(Date.now() - 1000) }), await resetLink(user.id, { usedAt: new Date() }), 'nobody', '', 7, null]
  for (const token of dead) {
    const answer = await post('/api/auth/password/reset/preview', { token })
    expect(answer.statusCode).toBe(404)
    answers.add(answer.body)
  }
  // One answer for all of them. (Each takes the one read of the database that a live link takes: no early way out in the route.)
  expect([...answers]).toEqual([JSON.stringify({ error: 'This reset link is invalid or has expired.', code: 'invalid_token' })])
  const route = readFileSync(new URL('./auth.routes.ts', import.meta.url), 'utf8').split("'/api/auth/password/reset/preview'")[1].split('fastify.post')[0]
  expect(route.match(/return reply/g)).toHaveLength(1)
  expect(route.indexOf('findUnique')).toBeLessThan(route.indexOf('return reply'))
  expect(permissionForRoute('POST', '/api/auth/password/reset/preview')).toBe(PUBLIC)
})
it('🔴 asking whose link it is and setting the password use up the same tries', async () => {
  const strict = Fastify()
  await strict.register(rateLimit, { global: false }); await strict.register(cookie); await strict.register(authRoutes); await strict.ready()
  try {
    const go = (url: string, ip = '203.0.113.7') => strict.inject({ method: 'POST', url, payload: { token: 'nobody' }, remoteAddress: ip })
    for (let i = 0; i < 19; i++) expect((await go('/api/auth/password/reset/preview')).statusCode).toBe(404)
    expect((await go('/api/auth/password/reset')).statusCode).toBe(404)
    expect((await go('/api/auth/password/reset')).statusCode).toBe(429)
    expect((await go('/api/auth/password/reset/preview')).statusCode).toBe(429)
    expect((await go('/api/auth/password/reset/preview', '203.0.113.8')).statusCode).toBe(404)
  } finally { await strict.close() }
})
it('🔴 a new password ends every session and opens none: the second factor is asked at the normal door', async () => {
  const user = await person('factor@person.example.test', { twoFactorEnabledAt: new Date(), twoFactorSecret: 'JBSWY3DPEHPK3PXP' })
  await db().userSession.create({ data: { userId: user.id, sessionTokenHash: hashToken('old'), tokenPrefix: 'old', idleExpiry: new Date(Date.now() + 1e6), absoluteExpiry: new Date(Date.now() + 1e6) } as never })
  const answer = await post('/api/auth/password/reset', { token: await resetLink(user.id), password: 'quattro alberi gialli in fila' })
  expect(answer.json()).toEqual({ ok: true })
  expect(answer.headers['set-cookie']).toBeUndefined()
  expect(await db().userSession.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
  const next = await login({ email: 'factor@person.example.test', password: 'quattro alberi gialli in fila' })
  expect(next.json()).toEqual({ mfaRequired: true })
  expect(sessionCookie(next)).toBe('')
  expect(vi.mocked(sendEmail).mock.calls.every(([mail]) => mail.to === 'known@person.example.test')).toBe(true)
})
