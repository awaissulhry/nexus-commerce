/**
 * A link to choose a new password: it works once, for one hour, and it opens no session by itself.
 *
 *   /forgot-password              mails it (routes/auth.routes.ts), when mails can leave this server
 *   scripts/password-link.ts      prints it, for the person who looks after the server: the way in while no mail can leave
 */
import prisma from '../../db.js'
import { writeAuthAudit } from '../../lib/auth/audit.js'
import { generateToken, hashToken } from '../../lib/auth/tokens.js'
import { passwordResetLink } from '../email/auth-emails.js'

export const PASSWORD_LINK_LIVES_MS = 60 * 60_000
export interface PasswordLink { link: string; expiresAt: Date }

export async function newPasswordLink(userId: string, now = new Date()): Promise<PasswordLink> {
  const raw = generateToken(32)
  const expiresAt = new Date(now.getTime() + PASSWORD_LINK_LIVES_MS)
  await prisma.passwordResetToken.create({ data: { userId, tokenHash: hashToken(raw), expiresAt } })
  return { link: passwordResetLink(raw), expiresAt }
}

/** For the person at the server only. The links made before stop, so one link works at a time; the journal keeps that it was made. */
export async function passwordLinkByHand(email: string, now = new Date()): Promise<PasswordLink | { error: string }> {
  const person = await prisma.userProfile.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, status: true } })
  if (!person) return { error: 'Nobody signs in with this e-mail address.' }
  if (person.status !== 'active') return { error: 'This login is switched off. An owner switches it on in Settings › Team first.' }
  await prisma.passwordResetToken.updateMany({ where: { userId: person.id, usedAt: null }, data: { usedAt: now } })
  const made = await newPasswordLink(person.id, now)
  await writeAuthAudit({ actorUserId: null, ip: null, userAgent: null, entityType: 'PasswordReset', entityId: person.id, action: 'password.reset.link', metadata: { by: 'server' } })
  return made
}
