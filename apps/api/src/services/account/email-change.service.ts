/**
 * Settings › My account: another e-mail to sign in with.
 *
 * The rules, in the order a request meets them:
 *   1. Mails must leave this server: without a mail nobody can prove that the new address is theirs.
 *   2. The password, and the code of the phone when two-step sign-in is on. Wrong ones count as wrong sign-ins do.
 *   3. The OLD address is told first. When that mail does not go, nothing begins: no change without a word to the person.
 *   4. A link goes to the NEW address: one hour, once, only its hash is kept. A newer request ends the older link.
 *   5. Nothing changes until the link is opened AND pressed. Then the address changes, every other device is signed out, and links
 *      for a new password that went to the old address are dead.
 *
 * An address that has a login already gets no link, and the answer is the same: this page tells nobody who has a Nexus.
 */
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { accountLockState, registerLoginFailure } from '../../lib/auth/lockout.js'
import { verifyPassword } from '../../lib/auth/password.js'
import { dropCachedSessionsForUser, revokeAllSessions } from '../../lib/auth/session.js'
import { verifyStepUpCode } from '../../lib/auth/step-up.js'
import { generateToken, hashToken } from '../../lib/auth/tokens.js'
import { logger } from '../../utils/logger.js'
import { emailChangeLink, sendEmailChangedNotice, sendEmailChangeLink, sendEmailChangeNotice } from '../email/auth-emails.js'
import { mailsLeaveFor } from '../email/mail-service.js'

export const LINK_LIVES_MS = 60 * 60_000
/** So nobody fills a stranger's mailbox from here. Counted in the database: it holds for every server. */
export const ASKS_AN_HOUR = 3
/** One address, nothing else: no name, no list, no sign that a mail header reads. */
const ADDRESS = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]+$/
const MAX_ADDRESS = 254
const MAX_PASSWORD = 512

export const MAILS_OFF = 'Nexus cannot send mails yet, so nobody can prove that the new address is theirs. An owner sets mails up in Settings › Mail.'
export interface Refused { status: 400 | 401 | 409 | 429 | 502; code: string; error: string }
export interface OpenChange { mail: string; until: string }
const refuse = (status: Refused['status'], code: string, error: string): Refused => ({ status, code, error })

const openOf = (userId: string, now: Date) => prisma.emailChangeToken.findFirst({ where: { userId, usedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: 'desc' }, select: { newEmail: true, expiresAt: true } })

/** What the page shows: may mails leave, is a code of the phone needed, and does a link wait. */
export async function readEmailChange(userId: string, now = new Date()): Promise<{ mailsOn: boolean; needsCode: boolean; open: OpenChange | null }> {
  const [person, open] = await Promise.all([prisma.userProfile.findUnique({ where: { id: userId }, select: { twoFactorEnabledAt: true } }), openOf(userId, now)])
  return { mailsOn: await mailsLeaveFor(userId), needsCode: !!person?.twoFactorEnabledAt, open: open && { mail: open.newEmail, until: open.expiresAt.toISOString() } }
}

export async function askEmailChange(userId: string, input: { newEmail?: unknown; password?: unknown; code?: unknown }, now = new Date()): Promise<{ open: OpenChange } | Refused> {
  if (!(await mailsLeaveFor(userId))) return refuse(409, 'mails_off', MAILS_OFF)
  const mail = typeof input.newEmail === 'string' ? input.newEmail.trim().toLowerCase() : ''
  if (!ADDRESS.test(mail) || mail.length > MAX_ADDRESS) return refuse(400, 'bad_email', 'This is not an e-mail address.')
  const person = await prisma.userProfile.findUnique({ where: { id: userId }, select: { id: true, email: true, status: true, passwordHash: true, lockedUntil: true, twoFactorEnabledAt: true, twoFactorSecret: true } })
  if (!person || person.status !== 'active') return refuse(401, 'unauthenticated', 'Sign in again.')
  if (!person.passwordHash) return refuse(409, 'no_password', 'Make a password first. You need it to change the e-mail.')
  if (accountLockState(person).locked) return refuse(429, 'locked', 'Too many wrong tries. Wait a little, then try again.')
  if (typeof input.password !== 'string' || !input.password || input.password.length > MAX_PASSWORD || !(await verifyPassword(input.password, person.passwordHash)).ok) {
    await registerLoginFailure(person.id)
    return refuse(400, 'wrong_password', 'The password is not right.')
  }
  if (person.twoFactorEnabledAt) {
    const code = await verifyStepUpCode(person.id, person.twoFactorSecret, input.code)
    if (code === 'locked') return refuse(429, 'locked', 'Too many wrong codes. Wait 15 minutes, then try again.')
    if (code !== 'ok') return refuse(400, 'wrong_code', code === 'reused' ? 'This code was used already. Wait for the next one.' : 'These 6 numbers are not right. Take the ones that the app shows now.')
  }
  if (mail === person.email.trim().toLowerCase()) return refuse(400, 'same', 'This is your e-mail already.')
  const asked = await prisma.emailChangeToken.count({ where: { userId: person.id, createdAt: { gt: new Date(now.getTime() - 60 * 60_000) } } })
  if (asked >= ASKS_AN_HOUR) return refuse(429, 'too_many', `You asked ${ASKS_AN_HOUR} times in one hour. Wait, then ask again.`)

  // The old address first. It gets this mail also when the new one cannot be used, so the answer looks the same.
  if (person.email) {
    const told = await sendEmailChangeNotice({ userId, to: person.email, newEmail: mail })
    if (!told.ok || told.dryRun) return refuse(502, 'mail_failed', 'The mail service did not answer. Nothing is changed. Try again later.')
  }
  const raw = generateToken(32), expiresAt = new Date(now.getTime() + LINK_LIVES_MS)
  await prisma.$transaction(async (tx) => {
    // What is a day old counts for nothing any more, and it holds addresses.
    await tx.emailChangeToken.deleteMany({ where: { userId: person.id, createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } } })
    await tx.emailChangeToken.updateMany({ where: { userId: person.id, usedAt: null }, data: { usedAt: now } })
    await tx.emailChangeToken.create({ data: { userId: person.id, oldEmail: person.email, newEmail: mail, tokenHash: hashToken(raw), expiresAt } })
    await tx.userProfile.updateMany({ where: { id: person.id, failedLoginCount: { gt: 0 } }, data: { failedLoginCount: 0, lockedUntil: null } })
  })
  // Off the answer's way: how long it takes must not tell if the address has a login.
  void sendLinkIfFree(userId, mail, raw, expiresAt)
  return { open: { mail, until: expiresAt.toISOString() } }
}

async function sendLinkIfFree(userId: string, mail: string, raw: string, expiresAt: Date): Promise<void> {
  try {
    const taken = await prisma.userProfile.findFirst({ where: { email: { equals: likeEscaped(mail), mode: 'insensitive' } }, select: { id: true } })
    if (taken) return
    const sent = await sendEmailChangeLink({ userId, to: mail, link: emailChangeLink(raw), expiresAt })
    if (!sent.ok) logger.warn('[email-change] the link was not taken by the mail service', { error: sent.error })
  } catch (error) { logger.warn('[email-change] the link did not go', { error: error instanceof Error ? error.message : String(error) }) }
}

/** The person thinks again: the link that waits is dead. */
export async function cancelEmailChange(userId: string, now = new Date()): Promise<{ stopped: boolean }> {
  const { count } = await prisma.emailChangeToken.updateMany({ where: { userId, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } })
  return { stopped: count > 0 }
}

const liveLink = async (token: unknown, now: Date) => {
  const row = await prisma.emailChangeToken.findUnique({ where: { tokenHash: hashToken(typeof token === 'string' ? token : '') }, select: { id: true, userId: true, oldEmail: true, newEmail: true, usedAt: true, expiresAt: true } })
  return row && !row.usedAt && row.expiresAt > now ? row : null
}

/** Whose link it is, for the holder of a live one. Reading does not use it up: a mail program may open links by itself. */
export async function previewEmailChange(token: unknown, now = new Date()): Promise<{ mail: string } | null> {
  const row = await liveLink(token, now)
  return row && { mail: row.newEmail }
}

const LINK_ENDED = 'This link does not work any more.'
/** `keepSession`: the device that pressed, when it is signed in as the same person. */
export async function confirmEmailChange(token: unknown, by: { userId?: string; sessionId?: string } = {}, now = new Date()): Promise<{ userId: string; mail: string; stays: boolean } | null> {
  const row = await liveLink(token, now)
  if (!row) return null
  try {
    await prisma.$transaction(async (tx) => {
      const used = await tx.emailChangeToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } })
      // The address of today must be the one the link was made for, and nobody may have taken the new one since (the key of the table).
      const moved = used.count === 1 ? await tx.userProfile.updateMany({ where: { id: row.userId, email: row.oldEmail, status: 'active' }, data: { email: row.newEmail } }) : { count: 0 }
      if (moved.count !== 1) throw new Error(LINK_ENDED)
      await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } })
      await tx.emailChangeToken.deleteMany({ where: { userId: row.userId, id: { not: row.id } } })
      // Every business of the person keeps that it happened, without an address.
      const inside = await tx.workspaceMembership.findMany({ where: { userId: row.userId, status: 'active' }, select: { workspaceId: true } })
      await tx.workspaceAudit.createMany({ data: inside.map(({ workspaceId }) => ({ workspaceId, actorUserId: row.userId, action: 'member.email_changed', targetId: row.userId })) })
    })
  } catch (error) {
    if ((error as { code?: string }).code !== 'P2002' && (error as Error).message !== LINK_ENDED) throw error
    return null
  }
  const stays = by.userId === row.userId && !!by.sessionId
  await revokeAllSessions(row.userId, stays ? by.sessionId : undefined)
  if (stays) await dropCachedSessionsForUser(row.userId)
  if (row.oldEmail) {
    const told = await sendEmailChangedNotice({ userId: row.userId, to: row.oldEmail, newEmail: row.newEmail })
    if (!told.ok) logger.warn('[email-change] the old address was not told that it is done', { error: told.error })
  }
  return { userId: row.userId, mail: row.newEmail, stays }
}
