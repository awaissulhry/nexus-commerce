import { UNLOCKED } from '@nexus/factory-domain/auth/lockout/lockout'
import { PASSWORD_WORDS, passwordFault, type PasswordContext } from '@nexus/factory-domain/auth/password/rules'
import { saidAlways, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTools } from '../../../core/command'
import { endSessions } from '../sessions/session-store'

/**
 * A new password of a customer's person, whatever door set it (the first visit: welcome.ts; a code by e-mail: sign-in.ts; a link by hand:
 * password-link.ts; the Account page: password.ts): who may have one, what it must be, and the ONE way it is written.
 */

export const NO_PASSWORD_HERE = saidAlways('This person signs in with a code by e-mail or a link: there is no password.', 'Questa persona entra con un codice per e-mail o con un link: non ha una password.')

/** Only the people of a customer have a password. */
export const mayHavePassword = (person: { readonly partnerKind: string | null }): boolean => person.partnerKind === 'CUSTOMER'

/** What a new password must not contain: who the person is, their company's name and the factory's. */
export const passwordContext = (person: { readonly email: string; readonly displayName: string }, party: { readonly name: string }, company: { readonly name: string }): PasswordContext => ({ email: person.email, displayName: person.displayName, companies: [party.name, company.name] })

/** A new password that is not good enough: a 400 at `body/password/<fault>`; the page says it in its own words. */
export function refuseWeakPassword(password: unknown, person: PasswordContext): asserts password is string {
  const fault = passwordFault(password, person)
  if (fault !== null) throw new ValidationError('Choose another password.', [{ path: `body/password/${fault}`, message: PASSWORD_WORDS[fault] }], 'Scegliete un’altra password.')
}

export type PasswordSetBy = 'FIRST_VISIT' | 'CODE' | 'LINK' | 'OWN'

/**
 * The person's new password (a command's work, its hash only): the lock cleared, their open links and asks used up, every session but
 * `keepSessionId` ended — whoever sits in the account with the old one is out.
 */
export async function setPasswordInCommand({ tx, now, audit }: CommandTools, input: { readonly userId: string; readonly companyId: string; readonly passwordHash: string; readonly by: PasswordSetBy; readonly keepSessionId?: string }): Promise<{ readonly sessionsEnded: number }> {
  const { count } = await tx.user.updateMany({
    where: { id: input.userId, audience: 'PARTNER', partnerKind: 'CUSTOMER', status: 'ACTIVE' },
    data: { passwordHash: input.passwordHash, passwordChangedAt: now, ...UNLOCKED },
  })
  if (count !== 1) throw new ForbiddenError(NO_PASSWORD_HERE)
  await tx.passwordReset.updateMany({ where: { userId: input.userId, usedAt: null }, data: { usedAt: now } })
  const sessionsEnded = await endSessions(tx, { userId: input.userId, now, reason: 'PASSWORD_CHANGED', ...(input.keepSessionId ? { exceptSessionId: input.keepSessionId } : {}) })
  audit({ action: 'portal.passwordSet', recordType: 'User', recordId: input.userId, companyId: input.companyId, after: { passwordChangedAt: toUtcIso(now), by: input.by, sessionsEnded } })
  return { sessionsEnded }
}
