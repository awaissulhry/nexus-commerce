/**
 * My account: another e-mail to sign in with, on real SQL (PGlite) through the two real gates of the API, profiles ON as on live.
 * Invented people only; the mail service is a fake.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { generateSecret, generateSync } from 'otplib'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client as object, property) }) }))
const post = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; html: string; tag: string }>, on: true, works: true }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()),
  sendEmail: vi.fn(async (mail: { to: string; subject: string; html: string; tag: string }) => { if (post.works) post.sent.push(mail); return post.works ? { ok: true, dryRun: false, provider: 'resend' } : { ok: false, dryRun: false, provider: 'resend', error: 'down' } }),
}))
vi.mock('../services/email/mail-service.js', async (original) => ({ ...(await original<object>()), mailsLeaveFor: async () => post.on, businessThatMailsFor: async () => null }))
import { hashPassword } from '../lib/auth/password.js'
import { hashToken } from '../lib/auth/tokens.js'
import { createSession } from '../lib/auth/session.js'
import { sessionCookieName, csrfCookieName } from '../lib/auth/cookies.js'
import { __stepUpTest } from '../lib/auth/step-up.js'
import { PUBLIC, permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'
import { realGates } from '../test-support/signed-in-owner.js'
import authRoutes from './auth.routes.js'

const PASS = 'sette ruote blu sul lago', SECRET = generateSecret()
const db = () => database.client
let app: FastifyInstance, count = 0
type Headers = Record<string, string>
const sessionOf = async (userId: string, mfa = false): Promise<Headers> => { const { rawToken } = await createSession({ userId, mfaSatisfied: mfa }); return { cookie: `${sessionCookieName()}=${rawToken}; ${csrfCookieName()}=pair`, 'x-nexus-csrf': 'pair' } }
const person = async (over: object = {}) => {
  const n = ++count, email = `old${n}@person.example.test`
  const user = await db().userProfile.create({ data: { email, displayName: 'Test Person', status: 'active', passwordHash: await hashPassword(PASS), ...over } as never })
  await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: user.id, status: 'active' } })
  return { id: user.id, email, next: `new${n}@person.example.test`, headers: await sessionOf(user.id, true) }
}
const ask = (headers: Headers, payload: object, ip = `198.51.100.${(count % 250) + 1}`) => app.inject({ method: 'POST', url: '/api/auth/email/change', headers, payload, remoteAddress: ip })
const linkTo = async (mail: string) => { await vi.waitFor(() => expect(post.sent.some((m) => m.to === mail && m.tag === 'auth-email-change')).toBe(true)); return decodeURIComponent(/confirm-email\?token=([^"<]+)/.exec(post.sent.filter((m) => m.to === mail && m.tag === 'auth-email-change').at(-1)!.html)![1]) }
const confirm = (token: unknown, headers: Headers = {}) => app.inject({ method: 'POST', url: '/api/auth/email/confirm', payload: { token }, headers, remoteAddress: `203.0.113.${(count++ % 250) + 1}` })
const emailOf = async (id: string) => (await db().userProfile.findUniqueOrThrow({ where: { id } })).email

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  database = await formulaDatabase()
  app = Fastify(); await app.register(rateLimit, { global: false }); await realGates(app); await app.register(authRoutes); await app.ready()
}, 240_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)
beforeEach(() => { post.sent = []; post.on = true; post.works = true; __stepUpTest.reset() })

it('🔴 the whole way: the old address is told, the link goes to the new one, and only the press changes the login', async () => {
  const p = await person(), other = await sessionOf(p.id, true)
  await db().passwordResetToken.create({ data: { userId: p.id, tokenHash: hashToken(`reset-${p.id}`), expiresAt: new Date(Date.now() + 3_600_000) } })
  const asked = await ask(p.headers, { newEmail: ` ${p.next.toUpperCase()} `, password: PASS })
  expect(asked.statusCode).toBe(200)
  expect(asked.json().open.mail).toBe(p.next)
  expect(asked.body).not.toMatch(/token/i)
  const token = await linkTo(p.next)
  expect(post.sent.map((m) => [m.to, m.tag])).toEqual([[p.email, 'auth-email-change-notice'], [p.next, 'auth-email-change']])
  // Kept hashed, as the other tokens are.
  const row = await db().emailChangeToken.findFirstOrThrow({ where: { userId: p.id } })
  expect(row.tokenHash).toBe(hashToken(token)); expect(JSON.stringify(row)).not.toContain(token)
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(3_600_500)
  // Opening the link reads only.
  for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: '/api/auth/email/confirm/preview', payload: { token } })).json()).toEqual({ mail: p.next })
  expect(await emailOf(p.id)).toBe(p.email)
  expect((await app.inject({ method: 'GET', url: '/api/auth/email/change', headers: p.headers })).json()).toMatchObject({ mailsOn: true, needsCode: false, open: { mail: p.next } })

  const done = await confirm(token, p.headers)
  expect(done.json()).toEqual({ ok: true, mail: p.next, signedIn: true })
  expect(await emailOf(p.id)).toBe(p.next)
  // This device stays in, the other one is out.
  expect((await app.inject({ method: 'GET', url: '/api/auth/email/change', headers: p.headers })).statusCode).toBe(200)
  expect((await app.inject({ method: 'GET', url: '/api/auth/email/change', headers: other })).statusCode).toBe(401)
  // A link for a new password that went to the old address is dead, and the old address knows that it is done.
  expect(await db().passwordResetToken.count({ where: { userId: p.id, usedAt: null } })).toBe(0)
  expect(post.sent.at(-1)).toMatchObject({ to: p.email, tag: 'auth-email-changed' })
  expect(await db().workspaceAudit.findMany({ where: { targetId: p.id }, select: { workspaceId: true, action: true, metadata: true } })).toEqual([{ workspaceId: LEGACY_WORKSPACE_ID, action: 'member.email_changed', metadata: null }])
  // Once.
  expect((await confirm(token)).statusCode).toBe(404)
})
it('🔴 pressed on a device that is not signed in: every session ends', async () => {
  const p = await person()
  await ask(p.headers, { newEmail: p.next, password: PASS })
  expect((await confirm(await linkTo(p.next))).json()).toEqual({ ok: true, mail: p.next, signedIn: false })
  expect(await db().userSession.count({ where: { userId: p.id, revokedAt: null } })).toBe(0)
})
it('🔴 without the right password, or without the code of the phone, nothing begins', async () => {
  const p = await person()
  for (const password of ['not this one at all', '', undefined, 7, 'x'.repeat(600)]) {
    const no = await ask(p.headers, { newEmail: p.next, password }, `198.51.100.${200 + (count++ % 50)}`)
    expect(no.statusCode === 400 ? no.json().code : no.statusCode).toBe('wrong_password')
  }
  // Wrong tries count as wrong sign-ins: the fifth locks, also for the right password.
  expect((await ask(p.headers, { newEmail: p.next, password: PASS })).json().code).toBe('locked')
  const two = await person({ twoFactorEnabledAt: new Date(), twoFactorSecret: SECRET })
  expect((await ask(two.headers, { newEmail: two.next, password: PASS })).json().code).toBe('wrong_code')
  expect((await ask(two.headers, { newEmail: two.next, password: PASS, code: '000000' })).json().code).toBe('wrong_code')
  expect(post.sent).toEqual([])
  expect(await db().emailChangeToken.count({ where: { userId: { in: [p.id, two.id] } } })).toBe(0)
  const code = generateSync({ secret: SECRET })
  expect((await ask(two.headers, { newEmail: two.next, password: PASS, code })).statusCode).toBe(200)
  expect((await ask(two.headers, { newEmail: two.next, password: PASS, code })).json().code).toBe('wrong_code')
})
it('🔴 an address that has a login gets no link, and the answer does not tell', async () => {
  const p = await person(), known = await person()
  const free = await ask(p.headers, { newEmail: p.next, password: PASS }), taken = await ask(p.headers, { newEmail: known.email, password: PASS })
  expect(taken.statusCode).toBe(free.statusCode)
  expect(Object.keys(taken.json().open)).toEqual(Object.keys(free.json().open))
  await linkTo(p.next)
  await new Promise((done) => setTimeout(done, 50))
  expect(post.sent.filter((m) => m.to === known.email)).toEqual([])
  expect((await app.inject({ method: 'GET', url: '/api/auth/email/change', headers: p.headers })).json().open.mail).toBe(known.email)
})
it('🔴 somebody took the address while the link waited: the link is dead and nothing changes', async () => {
  const p = await person()
  await ask(p.headers, { newEmail: p.next, password: PASS })
  const token = await linkTo(p.next)
  await db().userProfile.create({ data: { email: p.next, displayName: 'Another', status: 'active' } as never })
  expect((await confirm(token)).statusCode).toBe(404)
  expect(await emailOf(p.id)).toBe(p.email)
  expect(await db().userSession.count({ where: { userId: p.id, revokedAt: null } })).toBe(1)
})
it('🔴 every dead link gets one and the same answer', async () => {
  const p = await person()
  await ask(p.headers, { newEmail: p.next, password: PASS })
  const older = await linkTo(p.next)
  await ask(p.headers, { newEmail: `x-${p.next}`, password: PASS })
  const stopped = await linkTo(`x-${p.next}`)
  // A newer request ends the older link; "stop" ends the newest.
  const answers = new Set([(await confirm(older)).body])
  expect((await app.inject({ method: 'DELETE', url: '/api/auth/email/change', headers: p.headers })).json()).toEqual({ stopped: true })
  answers.add((await confirm(stopped)).body)
  await db().emailChangeToken.create({ data: { userId: p.id, oldEmail: p.email, newEmail: p.next, tokenHash: hashToken('late'), expiresAt: new Date(Date.now() - 1000) } })
  const off = await person()
  await db().emailChangeToken.create({ data: { userId: off.id, oldEmail: off.email, newEmail: off.next, tokenHash: hashToken('off'), expiresAt: new Date(Date.now() + 60_000) } })
  await db().userProfile.update({ where: { id: off.id }, data: { status: 'deactivated' } })
  for (const token of ['late', 'off', 'nobody', '', 7, null]) { const answer = await confirm(token); expect(answer.statusCode).toBe(404); answers.add(answer.body) }
  expect(answers.size).toBe(1)
  expect([await emailOf(p.id), await emailOf(off.id)]).toEqual([p.email, off.email])
})
it('🔴 mails are off, or the mail service is down: said plainly, and nothing begins', async () => {
  const p = await person()
  post.on = false
  const off = await ask(p.headers, { newEmail: p.next, password: PASS })
  expect([off.statusCode, off.json().code]).toEqual([409, 'mails_off'])
  expect((await app.inject({ method: 'GET', url: '/api/auth/email/change', headers: p.headers })).json().mailsOn).toBe(false)
  post.on = true; post.works = false
  expect((await ask(p.headers, { newEmail: p.next, password: PASS })).json().code).toBe('mail_failed')
  expect(await db().emailChangeToken.count({ where: { userId: p.id } })).toBe(0)
})
it('🔴 not an address, the same address, a fourth time in one hour: refused', async () => {
  const p = await person()
  for (const newEmail of ['nobody', 'a@b', 'a@b.example, c@d.example', 'Name <a@b.example>', 'a\n@b.example', `${'a'.repeat(250)}@b.example`, 7, undefined]) expect((await ask(p.headers, { newEmail, password: PASS }, `198.51.101.${count++ % 250}`)).json().code).toBe('bad_email')
  expect((await ask(p.headers, { newEmail: p.email.toUpperCase(), password: PASS })).json().code).toBe('same')
  for (let i = 0; i < 3; i++) expect((await ask(p.headers, { newEmail: `${i}${p.next}`, password: PASS })).statusCode).toBe(200)
  expect((await ask(p.headers, { newEmail: `4${p.next}`, password: PASS })).json().code).toBe('too_many')
})
it('🔴 the doors: a stranger, a missing CSRF pair, an API key and too many tries stay outside', async () => {
  const p = await person()
  expect((await ask({}, { newEmail: p.next, password: PASS })).statusCode).toBe(401)
  expect((await ask({ cookie: p.headers.cookie }, { newEmail: p.next, password: PASS })).statusCode).toBe(403)
  expect((await ask({ authorization: 'Bearer nx_test' }, { newEmail: p.next, password: PASS })).statusCode).toBe(403)
  expect(permissionForRoute('POST', '/api/auth/email/confirm')).toBe(PUBLIC)
  expect(permissionForRoute('POST', '/api/auth/email/change')).not.toBe(PUBLIC)
  const go = (url: string) => app.inject({ method: 'POST', url, payload: { token: 'nobody' }, remoteAddress: '192.0.2.77' })
  for (let i = 0; i < 20; i++) expect((await go(i % 2 ? '/api/auth/email/confirm' : '/api/auth/email/confirm/preview')).statusCode).toBe(404)
  expect((await go('/api/auth/email/confirm')).statusCode).toBe(429)
})
