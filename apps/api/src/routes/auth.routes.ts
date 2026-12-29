import { changeUserPassword } from '../services/change-password.service.js'
/**
 * Phase S1 (auth core) — human authentication endpoints.
 *
 *   Public:
 *     GET  /api/auth/csrf                     mint + set the CSRF cookie
 *     POST /api/auth/login                    credentials → session cookie
 *     POST /api/auth/logout                   revoke current session
 *     GET  /api/auth/me                       resolve the current session
 *     GET  /api/auth/invitations/accept/:token  preview an invite
 *     POST /api/auth/invitations/accept       set password, activate
 *     POST /api/auth/password/reset-request   email a reset link
 *     POST /api/auth/password/reset           consume token, set password
 *     POST /api/auth/password/reset/preview   whose link it is (the holder of a live token)
 *     POST /api/auth/email/confirm/preview    the new address of a live link
 *     POST /api/auth/email/confirm            the press on that page: the login e-mail changes
 *   Signed in, for oneself (services/account/email-change.service.ts):
 *     GET / POST / DELETE /api/auth/email/change   what waits, ask for a link, stop it
 *   Owner-gated (S1's coarse guard; S2 → requirePermission):
 *     POST /api/auth/logout-all               revoke all my sessions
 *     POST /api/auth/invitations              create an invite
 *     GET  /api/auth/invitations              list invites
 *     POST /api/auth/invitations/:id/revoke   revoke an invite
 *
 * This plugin protects only its own surface. Flipping the rest of the
 * API to deny-by-default is S2. See docs/security/.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import {
  hashPassword,
  verifyPassword,
  checkPasswordStrength,
} from '../lib/auth/password.js'
import {
  createSession,
  revokeSessionByToken,
  revokeAllSessions,
  truncateIp,
} from '../lib/auth/session.js'
import { generateToken, hashToken } from '../lib/auth/tokens.js'
import {
  sessionCookieName,
  sessionCookieOptions,
  csrfCookieName,
  csrfCookieOptions,
  clearedCookieOptions,
} from '../lib/auth/cookies.js'
import { issueCsrfToken } from '../lib/auth/csrf.js'
import {
  requireAuth,
  requireOwner,
  requireCsrf,
  loadSession,
} from '../lib/auth/guards.js'
import {
  accountLockState,
  registerLoginFailure,
  clearLoginFailures,
  ipRecentFailureCount,
  IP_MAX_FAILURES,
} from '../lib/auth/lockout.js'
import { writeAuthAudit } from '../lib/auth/audit.js'
import { resolvePermissions } from '../lib/auth/rbac.js'
import { verifyTotp, consumeRecoveryCode } from '../lib/auth/mfa.js'
import {
  sendInvitationEmail,
  sendPasswordResetEmail,
  invitationLink,
} from '../services/email/auth-emails.js'

import { newPasswordLink } from '../services/account/password-link.service.js'
import { loginMailsLeave } from '../services/email/mail-service.js'
import { askEmailChange, cancelEmailChange, confirmEmailChange, previewEmailChange, readEmailChange } from '../services/account/email-change.service.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const INVITE_TTL_MS = 72 * 60 * 60 * 1000
// Upper bound on password input length before hashing — argon2 on a huge
// string is a CPU-DoS vector; the real limit is far below this.
const MAX_PASSWORD_INPUT = 512
// Coalesce window: skip minting a new reset token if a live one already
// exists for the account (limits reset-email bombing + token-row flooding).
const RESET_COALESCE_MS = 5 * 60 * 1000

/** Tries of a reset link from one network address: reading whose link it is and setting the password count together. */
const RESET_TRIES = { max: 20, timeWindow: '15 minutes' }
/** "m•••@shop.example": the person knows it again, somebody else learns no address. */
export const firstLetterOnly = (email: string): string => { const at = email.lastIndexOf('@'); return at < 1 ? '•••' : `${email[0]}•••${email.slice(at)}` }

// Constant dummy hash so an unknown-email login does the same argon2
// work as a known one — closes the timing side-channel for enumeration.
let DUMMY_HASH: string | null = null
async function dummyHash(): Promise<string> {
  if (!DUMMY_HASH) DUMMY_HASH = await hashPassword('nexus-timing-equalizer-not-a-real-secret')
  return DUMMY_HASH
}

interface PublicUser {
  id: string
  email: string
  displayName: string
  roleKeys: string[]
  mfaEnabled: boolean
}
function publicUser(u: {
  id: string
  email: string
  displayName: string
  twoFactorEnabledAt: Date | null
  roleAssignments?: { role: { key: string } }[]
}): PublicUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    roleKeys: (u.roleAssignments ?? []).map((a) => a.role.key),
    mfaEnabled: !!u.twoFactorEnabledAt,
  }
}

const authRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', async (request, reply) => {
    if (process.env.NEXUS_WORKSPACES_ENABLED === '1' && request.routeOptions.url?.startsWith('/api/auth/invitations')) return reply.code(410).send({ code: 'workspace_invitation_required', error: 'Use an invitation from the business profile’s team settings.' })
  })
  // ONE counter for both routes: a limit in each route's own config would count each route apart. The general limit is off there,
  // because the limiter runs once for a request. (No limiter at all: a server started with NEXUS_DISABLE_RATE_LIMIT=1.)
  const resetTries = { config: { rateLimit: false as const }, preHandler: fastify.hasDecorator('rateLimit') ? [(fastify as any).rateLimit(RESET_TRIES)] : [] }
  const ua = (req: any): string | null =>
    (req.headers['user-agent'] as string | undefined)?.slice(0, 256) ?? null

  // ── CSRF token mint ────────────────────────────────────────────
  fastify.get('/api/auth/csrf', async (req, reply) => {
    // Opening another profile must not invalidate forms in existing tabs.
    const existing = req.cookies[csrfCookieName()]
    const token = existing && /^[a-zA-Z0-9_-]{32}$/.test(existing) ? existing : issueCsrfToken()
    reply.header('Cache-Control', 'private, no-store')
    reply.setCookie(csrfCookieName(), token, csrfCookieOptions())
    return { csrfToken: token }
  })

  // ── Login ──────────────────────────────────────────────────────
  fastify.post<{ Body: { email?: string; password?: string; code?: string; remember?: boolean } }>(
    '/api/auth/login',
    { preHandler: requireCsrf },
    async (req, reply) => {
      const email = (req.body?.email ?? '').trim().toLowerCase()
      const password = req.body?.password ?? ''
      const ipTrunc = truncateIp(req.ip)
      const GENERIC = { error: 'Invalid email or password', code: 'invalid_credentials' }
      const logEvent = (outcome: string, userId?: string, metadata?: Record<string, unknown>) =>
        (prisma as any).loginEvent.create({
          data: { userId: userId ?? null, emailTried: email, outcome, ipAddress: ipTrunc, userAgent: ua(req), metadata },
        })

      // Per-IP throttle (distributed guessing across accounts). Relies on
      // trustProxy (NEXUS_TRUST_PROXY, default 1) so ipTrunc is the real client, not the proxy.
      if ((await ipRecentFailureCount(ipTrunc)) > IP_MAX_FAILURES) {
        return reply.code(429).send({
          error: 'Too many failed attempts from this network. Try again later.',
          code: 'rate_limited',
        })
      }

      // Reject absurd inputs up front: bound the argon2 pre-image so a
      // huge password can't burn CPU (defense-in-depth atop bodyLimit).
      if (!email || !password || password.length > MAX_PASSWORD_INPUT) return reply.code(401).send(GENERIC)

      const user = await (prisma as any).userProfile.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          displayName: true,
          passwordHash: true,
          status: true,
          lockedUntil: true,
          twoFactorEnabledAt: true,
          twoFactorSecret: true,
          roleAssignments: { select: { role: { select: { key: true } } } },
        },
      })

      // Unknown email → equalize timing, log, uniform error.
      if (!user) {
        await verifyPassword(password, await dummyHash())
        await logEvent('bad_password')
        return reply.code(401).send(GENERIC)
      }

      // CHECK LOCK BEFORE verifying the password (review finding H1):
      // a locked account is rejected with the SAME generic 401 as a wrong
      // password — no argon2 processing, no failure re-arming, and no
      // 423 oracle that would confirm a correct guess. A throwaway hash
      // keeps the timing indistinguishable from the wrong-password path.
      if (accountLockState(user).locked) {
        await verifyPassword(password, await dummyHash())
        await logEvent('locked', user.id)
        return reply.code(401).send(GENERIC)
      }

      const verify = user.passwordHash
        ? await verifyPassword(password, user.passwordHash)
        : { ok: false, needsRehash: false }

      // Wrong password: uniform error. registerLoginFailure is fire-and-
      // forget so the known-account path does the same awaited DB work as
      // the unknown-email path (closes the L1 timing delta); the atomic
      // increment still lands and drives lockout.
      if (!verify.ok) {
        void registerLoginFailure(user.id).catch(() => undefined)
        await logEvent('bad_password', user.id)
        return reply.code(401).send(GENERIC)
      }

      // Correct password but account deactivated → only revealed to the
      // holder of the correct password, so it doesn't enumerate.
      if (user.status !== 'active') {
        await logEvent('locked', user.id, { reason: 'deactivated' })
        return reply.code(403).send({ error: 'This account is deactivated.', code: 'deactivated' })
      }

      // MFA step (S5): an enrolled user must present a valid TOTP code (or a
      // single-use recovery code) before a session is issued. Users who have
      // NOT enrolled pass here — the role-level requireMfa flag drives a UI
      // nudge to set up 2FA, never a hard lockout (so no one gets stranded).
      const mfaEnrolled = !!user.twoFactorEnabledAt && !!user.twoFactorSecret
      if (mfaEnrolled) {
        const code = (req.body?.code ?? '').toString().trim()
        if (!code) {
          // Password is correct; ask the client for the second factor.
          return reply.code(200).send({ mfaRequired: true })
        }
        const ok = verifyTotp(user.twoFactorSecret as string, code) || (await consumeRecoveryCode(user.id, code))
        if (!ok) {
          await logEvent('totp_failed', user.id)
          return reply.code(401).send({ error: 'Invalid authentication code.', code: 'mfa_failed' })
        }
      }

      // Success. Rehash legacy hashes to argon2id opportunistically.
      if (verify.needsRehash) {
        try {
          const newHash = await hashPassword(password)
          await (prisma as any).userProfile.update({ where: { id: user.id }, data: { passwordHash: newHash } })
        } catch { /* non-fatal */ }
      }
      await clearLoginFailures(user.id)

      // mfaSatisfied reflects whether the second factor was actually used
      // this login (true for enrolled users who passed the code step above).
      const { rawToken } = await createSession({
        userId: user.id,
        userAgent: ua(req),
        ip: req.ip,
        mfaSatisfied: mfaEnrolled,
      })
      // Rotate the CSRF token on login and RETURN it in the body: the
      // web origin can't read the API-origin cookie, so the client
      // keeps this value in memory and echoes it in x-nexus-csrf.
      const csrfToken = issueCsrfToken()
      // Only a plain `false` shortens the cookie; a page that says nothing gets what it always got.
      reply.setCookie(sessionCookieName(), rawToken, sessionCookieOptions(req.body?.remember !== false))
      reply.setCookie(csrfCookieName(), csrfToken, csrfCookieOptions())

      await logEvent('success', user.id)
      await writeAuthAudit({
        actorUserId: user.id, ip: ipTrunc, userAgent: ua(req),
        entityType: 'Auth', entityId: user.id, action: 'login.success',
      })

      return { ok: true, user: publicUser(user), csrfToken }
    },
  )

  fastify.post<{ Body: { currentPassword?: unknown; newPassword?: unknown; confirmPassword?: unknown } }>('/api/auth/password/change', { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const { currentPassword, newPassword, confirmPassword } = req.body ?? {}
    const result = await changeUserPassword(req.authUser!.id, currentPassword, newPassword, confirmPassword)
    if ('error' in result) return reply.code(result.status).send({ error: result.error })
    const user = { id: result.userId }
    await revokeAllSessions(user.id, req.authSessionId)
    await writeAuthAudit({ actorUserId: user.id, ip: truncateIp(req.ip), userAgent: ua(req), entityType: 'User', entityId: user.id, action: 'password.changed' })
    return { success: true }
  })

  // ── Another e-mail to sign in with ─────────────────────────────
  fastify.get('/api/auth/email/change', { preHandler: requireAuth }, async (req) => readEmailChange(req.authUser!.id))
  fastify.post<{ Body: { newEmail?: unknown; password?: unknown; code?: unknown } }>('/api/auth/email/change', { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const answer = await askEmailChange(req.authUser!.id, req.body ?? {})
    await writeAuthAudit({ actorUserId: req.authUser!.id, ip: truncateIp(req.ip), userAgent: ua(req), entityType: 'User', entityId: req.authUser!.id, action: 'error' in answer ? 'email.change.refused' : 'email.change.asked', metadata: 'error' in answer ? { why: answer.code } : { to: firstLetterOnly(answer.open.mail) } })
    return 'error' in answer ? reply.code(answer.status).send({ error: answer.error, code: answer.code }) : answer
  })
  fastify.delete('/api/auth/email/change', { preHandler: [requireAuth, requireCsrf] }, async (req) => cancelEmailChange(req.authUser!.id))
  // Public: the token of the mail is the key. It stands in the body, never in a logged address. Every dead link gets one answer.
  const NO_LINK = { error: 'This link is invalid or has expired.', code: 'invalid_token' }
  fastify.post<{ Body: { token?: unknown } }>('/api/auth/email/confirm/preview', resetTries, async (req, reply) => {
    const found = await previewEmailChange(req.body?.token)
    reply.header('Cache-Control', 'private, no-store')
    return found ?? reply.code(404).send(NO_LINK)
  })
  fastify.post<{ Body: { token?: unknown } }>('/api/auth/email/confirm', { ...resetTries, preHandler: [...resetTries.preHandler, loadSession] }, async (req, reply) => {
    const done = await confirmEmailChange(req.body?.token, { userId: req.authUser?.id, sessionId: req.authSessionId })
    reply.header('Cache-Control', 'private, no-store')
    if (!done) return reply.code(404).send(NO_LINK)
    await writeAuthAudit({ actorUserId: done.userId, ip: truncateIp(req.ip), userAgent: ua(req), entityType: 'User', entityId: done.userId, action: 'email.changed', metadata: { to: firstLetterOnly(done.mail) } })
    return { ok: true, mail: done.mail, signedIn: done.stays }
  })

  // ── Logout (current session) ───────────────────────────────────
  fastify.post('/api/auth/logout', { preHandler: requireCsrf }, async (req, reply) => {
    const token = (req.cookies as Record<string, string | undefined>)?.[sessionCookieName()]
    if (token) await revokeSessionByToken(token)
    reply.clearCookie(sessionCookieName(), clearedCookieOptions(true))
    reply.clearCookie(csrfCookieName(), clearedCookieOptions(false))
    return { ok: true }
  })

  // ── Logout everywhere ──────────────────────────────────────────
  fastify.post('/api/auth/logout-all', { preHandler: [requireAuth, requireCsrf] }, async (req, reply) => {
    const n = await revokeAllSessions(req.authUser!.id)
    reply.clearCookie(sessionCookieName(), clearedCookieOptions(true))
    reply.clearCookie(csrfCookieName(), clearedCookieOptions(false))
    await writeAuthAudit({
      actorUserId: req.authUser!.id, ip: truncateIp(req.ip), userAgent: ua(req),
      entityType: 'Session', entityId: req.authUser!.id, action: 'logout.all', metadata: { revoked: n },
    })
    return { ok: true, revoked: n }
  })

  // ── Who am I ───────────────────────────────────────────────────
  // Returns the caller's identity AND resolved permission set so the web
  // can render nav + gate UI without a second round-trip (S3). `isOwner`
  // short-circuits every client-side check; `permissions` is the expanded
  // effective set (financials.view already includes its finer grains).
  fastify.get('/api/auth/me', { preHandler: loadSession }, async (req, reply) => {
    if (!req.authUser) return reply.code(401).send({ error: 'Not authenticated', code: 'unauthenticated' })
    const resolved = req.__rbacResolved ?? await resolvePermissions(req.authUser)
    // S5 — does the user's role (or their per-user flag) require 2FA that
    // they haven't set up yet? Drives the "set up 2FA" nudge (never a block).
    const rolesRequireMfa = req.authUser.roleKeys.length
      ? await (prisma as any).role.count({ where: { key: { in: req.authUser.roleKeys }, requireMfa: true } })
      : 0
    const mfaSetupRequired = (rolesRequireMfa > 0 || req.authUser.mfaRequired) && !req.authUser.twoFactorEnabledAt
    // Did THIS sign-in prove the second factor? `mfaIncomplete` is the exact rule that makes every business page answer
    // "Complete two-factor authentication" (workspace-hook.ts): the profiles page then says what to do about it.
    const mfaSatisfied = req.authMfaSatisfied === true
    const mfaIncomplete = (req.authUser.mfaRequired || !!req.authUser.twoFactorEnabledAt) && !mfaSatisfied
    return {
      user: {
        id: req.authUser.id,
        email: req.authUser.email,
        displayName: req.authUser.displayName,
        roleKeys: req.authUser.roleKeys,
        mfaEnabled: !!req.authUser.twoFactorEnabledAt,
        mfaRequired: req.authUser.mfaRequired,
        mfaSetupRequired,
        mfaSatisfied,
        mfaIncomplete,
      },
      isOwner: resolved.isOwner,
      permissions: resolved.isOwner ? ['*'] : [...resolved.permissions],
    }
  })

  // ── Create invitation (owner) ──────────────────────────────────
  fastify.post<{ Body: { email?: string; roleKey?: string; channelScope?: unknown } }>(
    '/api/auth/invitations',
    { preHandler: [requireOwner, requireCsrf] },
    async (req, reply) => {
      const email = (req.body?.email ?? '').trim().toLowerCase()
      const roleKey = (req.body?.roleKey ?? '').trim()
      if (!EMAIL_RE.test(email)) return reply.code(400).send({ error: 'Valid email required', code: 'bad_email' })

      // 🔴 BP.S2 — see team.routes.ts. `channelScope` has never been enforced; it is
      // refused rather than stored, so an invitation cannot promise an account limit
      // that nothing applies. Per-account limits are set after the person joins.
      if (req.body?.channelScope != null) {
        return reply.code(400).send({
          error: 'Per-account access is set under Account access after the invitation is accepted.',
          code: 'channel_scope_retired',
        })
      }

      const role = await (prisma as any).role.findUnique({ where: { key: roleKey }, select: { id: true, name: true, key: true } })
      if (!role) return reply.code(400).send({ error: `Unknown role "${roleKey}"`, code: 'bad_role' })

      // If the email already maps to an active account, don't invite.
      const existing = await (prisma as any).userProfile.findUnique({ where: { email }, select: { id: true, status: true } })
      if (existing && existing.status === 'active') {
        return reply.code(409).send({ error: 'A user with this email already exists', code: 'user_exists' })
      }

      const raw = generateToken(32)
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS)
      const invite = await (prisma as any).invitation.create({
        data: {
          email, roleId: role.id, tokenHash: hashToken(raw),
          invitedByUserId: req.authUser!.id, expiresAt,
        },
        select: { id: true, email: true, expiresAt: true },
      })

      const link = invitationLink(raw)
      const mail = await sendInvitationEmail({ to: email, roleName: role.name, link, expiresAt })
      await writeAuthAudit({
        actorUserId: req.authUser!.id, ip: truncateIp(req.ip), userAgent: ua(req),
        entityType: 'Invitation', entityId: invite.id, action: 'invitation.create',
        after: { email, roleKey: role.key }, metadata: { emailDelivered: mail.ok && !mail.dryRun },
      })

      // The raw link is returned to the OWNER so they can copy it even
      // when outbound email is in dry-run mode.
      return { ok: true, invitation: invite, link, emailSent: mail.ok && !mail.dryRun }
    },
  )

  // ── List invitations (owner) ───────────────────────────────────
  fastify.get('/api/auth/invitations', { preHandler: requireOwner }, async (_req, reply) => {
    const rows = await (prisma as any).invitation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, email: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true,
        role: { select: { key: true, name: true } },
      },
    })
    return reply.send({ invitations: rows })
  })

  // ── Revoke invitation (owner) ──────────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/auth/invitations/:id/revoke',
    { preHandler: [requireOwner, requireCsrf] },
    async (req, reply) => {
      const r = await (prisma as any).invitation.updateMany({
        where: { id: req.params.id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      if (r.count === 0) return reply.code(404).send({ error: 'Invitation not found or already used/revoked', code: 'not_found' })
      await writeAuthAudit({
        actorUserId: req.authUser!.id, ip: truncateIp(req.ip), userAgent: ua(req),
        entityType: 'Invitation', entityId: req.params.id, action: 'invitation.revoke',
      })
      return { ok: true }
    },
  )

  // ── Preview an invitation (public — for the accept page) ───────
  // POST with the token in the BODY, not a URL param: Fastify's request
  // logger records req.url, so a token in the path would leak the single-
  // use invite into logs (review finding M2). Bodies are not logged.
  fastify.post<{ Body: { token?: string } }>(
    '/api/auth/invitations/accept/preview',
    async (req, reply) => {
      const token = req.body?.token ?? ''
      if (!token) return reply.code(400).send({ error: 'Missing token', code: 'bad_token' })
      const invite = await (prisma as any).invitation.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { email: true, expiresAt: true, acceptedAt: true, revokedAt: true, role: { select: { name: true } } },
      })
      if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt.getTime() <= Date.now()) {
        return reply.code(404).send({ error: 'This invitation is invalid or has expired.', code: 'invalid_invite' })
      }
      return { email: invite.email, roleName: invite.role.name, expiresAt: invite.expiresAt }
    },
  )

  // ── Accept an invitation (public) ──────────────────────────────
  fastify.post<{ Body: { token?: string; password?: string; displayName?: string } }>(
    '/api/auth/invitations/accept',
    async (req, reply) => {
      const token = req.body?.token ?? ''
      const password = req.body?.password ?? ''
      const displayName = (req.body?.displayName ?? '').trim()
      if (!token) return reply.code(400).send({ error: 'Missing token', code: 'bad_token' })

      const invite = await (prisma as any).invitation.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { id: true, email: true, roleId: true, channelScope: true, acceptedAt: true, revokedAt: true, expiresAt: true },
      })
      if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt.getTime() <= Date.now()) {
        return reply.code(404).send({ error: 'This invitation is invalid or has expired.', code: 'invalid_invite' })
      }

      const strength = checkPasswordStrength(password, [invite.email, displayName])
      if (!strength.ok) return reply.code(400).send({ error: strength.message, code: 'weak_password' })

      const passwordHash = await hashPassword(password)

      // Adopt an existing (e.g. deactivated / bootstrap) row for this
      // email, else create the account. Then assign the invited role
      // and mark the invite consumed — atomically.
      const userId = await prisma.$transaction(async (tx: any) => {
        // Consume the invite atomically FIRST, guarded on the null
        // sentinel, so two concurrent accepts of the same token can't
        // both proceed (review finding L2).
        const consumed = await tx.invitation.updateMany({
          where: { id: invite.id, acceptedAt: null, revokedAt: null },
          data: { acceptedAt: new Date() },
        })
        if (consumed.count !== 1) throw new Error('invite_already_consumed')

        const existing = await tx.userProfile.findUnique({ where: { email: invite.email }, select: { id: true } })
        let uid: string
        if (existing) {
          await tx.userProfile.update({
            where: { id: existing.id },
            data: { passwordHash, status: 'active', deactivatedAt: null, ...(displayName ? { displayName } : {}) },
          })
          uid = existing.id
          // Re-onboarding a previously deactivated account: reset to LEAST
          // privilege. The invite defines access, so clear stale role
          // assignments before granting the invited one (review finding
          // L3). Invites to *active* accounts are blocked at creation, so
          // this path is reactivation-only.
          await tx.userRole.deleteMany({ where: { userId: uid } })
        } else {
          const created = await tx.userProfile.create({
            data: { email: invite.email, passwordHash, displayName: displayName || invite.email.split('@')[0] },
            select: { id: true },
          })
          uid = created.id
        }
        await tx.userRole.create({
          data: { userId: uid, roleId: invite.roleId, channelScope: invite.channelScope ?? undefined },
        })
        await tx.invitation.update({ where: { id: invite.id }, data: { acceptedUserId: uid } })
        return uid as string
      }).catch((e: any) => {
        if (e?.message === 'invite_already_consumed') return null
        throw e
      })
      if (!userId) {
        return reply.code(409).send({ error: 'This invitation was already used.', code: 'invite_used' })
      }

      // Auto-login the new user (session + fresh CSRF token in the body).
      const { rawToken } = await createSession({ userId, userAgent: ua(req), ip: req.ip, mfaSatisfied: true })
      const csrfToken = issueCsrfToken()
      reply.setCookie(sessionCookieName(), rawToken, sessionCookieOptions())
      reply.setCookie(csrfCookieName(), csrfToken, csrfCookieOptions())
      await writeAuthAudit({
        actorUserId: userId, ip: truncateIp(req.ip), userAgent: ua(req),
        entityType: 'Invitation', entityId: invite.id, action: 'invitation.accept', after: { email: invite.email },
      })
      return { ok: true, csrfToken }
    },
  )

  // ── Password reset — request (public, no enumeration) ──────────
  fastify.post<{ Body: { email?: string } }>(
    '/api/auth/password/reset-request',
    async (req, reply) => {
      const email = (req.body?.email ?? '').trim().toLowerCase()
      const ipTrunc = truncateIp(req.ip)
      const uaStr = ua(req)
      // Respond 200 immediately and identically for every input. The
      // existence-revealing token+email work runs OFF the response path so
      // latency can't enumerate accounts (review finding M1).
      // `mails` speaks of Nexus, never of the address: while no mail can leave, the page says so and nothing is started.
      const mails = await loginMailsLeave()
      if (mails && EMAIL_RE.test(email)) {
        void (async () => {
          try {
            const user = await (prisma as any).userProfile.findUnique({ where: { email }, select: { id: true, status: true } })
            if (!user || user.status !== 'active') return
            // Coalesce: skip minting a new token if a live one already
            // exists — limits reset-email bombing + row flooding (L4).
            const recent = await (prisma as any).passwordResetToken.findFirst({
              where: {
                userId: user.id, usedAt: null,
                expiresAt: { gt: new Date() },
                createdAt: { gt: new Date(Date.now() - RESET_COALESCE_MS) },
              },
              select: { id: true },
            })
            if (recent) return
            await sendPasswordResetEmail({ userId: user.id, to: email, ...(await newPasswordLink(user.id)) })
            await writeAuthAudit({
              actorUserId: user.id, ip: ipTrunc, userAgent: uaStr,
              entityType: 'PasswordReset', entityId: user.id, action: 'password.reset.request',
            })
          } catch (err) {
            req.log.error({ err }, '[auth] reset-request background task failed')
          }
        })()
      }
      return { ok: true, mails }
    },
  )

  // ── Password reset — whose link is it (public, token-bearing) ───
  // So the page can say at once that a link has ended, and for whom a good one is: the first letter and the domain, never the
  // address or a name. Every other link (unknown, used, ended, empty) takes the same one read and gets the same answer. The
  // token is in the body, never in a logged address; reading does not use it up; both routes share one limit of tries.
  fastify.post<{ Body: { token?: string } }>('/api/auth/password/reset/preview', resetTries, async (req, reply) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : ''
    const row = await (prisma as any).passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) }, select: { usedAt: true, expiresAt: true, user: { select: { email: true } } } })
    reply.header('Cache-Control', 'private, no-store')
    if (!row?.user || row.usedAt || row.expiresAt.getTime() <= Date.now()) {
      return reply.code(404).send({ error: 'This reset link is invalid or has expired.', code: 'invalid_token' })
    }
    return { mail: firstLetterOnly(row.user.email) }
  })

  // ── Password reset — confirm (public, token-bearing) ───────────
  fastify.post<{ Body: { token?: string; password?: string } }>(
    '/api/auth/password/reset',
    resetTries,
    async (req, reply) => {
      const token = req.body?.token ?? ''
      const password = req.body?.password ?? ''
      if (!token) return reply.code(400).send({ error: 'Missing token', code: 'bad_token' })

      const row = await (prisma as any).passwordResetToken.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { id: true, userId: true, usedAt: true, expiresAt: true, user: { select: { email: true } } },
      })
      if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) {
        return reply.code(404).send({ error: 'This reset link is invalid or has expired.', code: 'invalid_token' })
      }

      const strength = checkPasswordStrength(password, [row.user?.email ?? ''])
      if (!strength.ok) return reply.code(400).send({ error: strength.message, code: 'weak_password' })

      const passwordHash = await hashPassword(password)
      // Consume the token atomically (guard on usedAt: null) so a token
      // can't be replayed by two concurrent requests (review finding L2).
      const applied = await prisma.$transaction(async (tx: any) => {
        const consumed = await tx.passwordResetToken.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: new Date() },
        })
        if (consumed.count !== 1) return false
        await tx.userProfile.update({
          where: { id: row.userId },
          data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
        })
        return true
      })
      if (!applied) {
        return reply.code(404).send({ error: 'This reset link is invalid or has expired.', code: 'invalid_token' })
      }
      // Invalidate every session — a reset means "lock everyone out".
      await revokeAllSessions(row.userId)
      await writeAuthAudit({
        actorUserId: row.userId, ip: truncateIp(req.ip), userAgent: ua(req),
        entityType: 'PasswordReset', entityId: row.userId, action: 'password.reset.complete',
      })
      return { ok: true }
    },
  )
}

export default authRoutes
