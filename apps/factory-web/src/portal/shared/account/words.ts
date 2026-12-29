import { isApiError, issuePath, type ApiError } from '../../../lib/api/errors'
import type { Translate } from '../../../lib/i18n/messages'
import type { OfferedRole } from './api'
import type { RoleChoice } from './view/PeopleDialogs'

/**
 * The account pages' words for what the API answered (lifted from the customer's Account, B-W2b-196, by B-W2b-193): a
 * failure, a refused invitation or step-up code, and a role as the invite offers it — always `portal-account` words of our
 * own, never the API's English.
 */

/** A role as the invite and the role change offer it: its name, and what it covers in our words (`sees`: the host's words). */
export function roleChoiceOf(role: OfferedRole, roleWords: Translate, t: Translate, sees: Translate = t): RoleChoice {
  const key = `role.sees.${role.key}`
  const known = sees(key) !== key
  return { key: role.key, name: roleWords(`role.${role.key}`), sees: known ? sees(key) : t(role.seesPrices ? 'role.sees.withPrices' : 'role.sees.noPrices'), seesPrices: role.seesPrices, admin: role.admin }
}

/** The person's own password in one line: since when, and whether a link from the factory set it, or the one before it. */
export function passwordLine(password: { readonly changedAt: string | null; readonly helped: { readonly by: string; readonly at: string } | null }, t: Translate, day: (iso: string) => string): string {
  const { changedAt, helped } = password
  if (changedAt === null) return t('password.none')
  if (helped === null) return t('password.since', { date: day(changedAt) })
  // The link's use is written in the same command as the password it set.
  const now = Math.abs(new Date(changedAt).getTime() - new Date(helped.at).getTime()) < 5_000
  return t(now ? 'password.helpedNow' : 'password.helpedBefore', { date: day(changedAt), before: day(helped.at), person: helped.by })
}

/** A device that was signed out after wrong passwords in a row, in one line; null: none. */
export function thrownOutLine(thrownOut: { readonly at: string; readonly where: string | null } | null, t: Translate, day: (iso: string) => string): string | null {
  if (thrownOut === null) return null
  return t(thrownOut.where ? 'password.thrownOutFrom' : 'password.thrownOut', { date: day(thrownOut.at), where: thrownOut.where ?? '' })
}

/** A failure in our words (never the API's English). */
export function failedWords(error: unknown, t: Translate): string {
  if (!isApiError(error)) return t('failed.network')
  const kind: ApiError['kind'] = error.kind
  if (kind === 'conflict') return t('failed.conflict')
  if (kind === 'forbidden' || kind === 'step_up') return t('failed.forbidden')
  if (kind === 'not_found') return t('failed.gone')
  if (kind === 'invalid') return t('failed.invalid')
  if (kind === 'rate_limited') return t('failed.wait')
  if (kind === 'signed_out') return t('failed.signedOut')
  return t('failed.network')
}

export function inviteFailed(error: unknown, t: Translate): string {
  // The brand wall: an address the office or another organisation holds is never refused here (the request waits as any other), so
  // a conflict about the address is always an own colleague.
  if (isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'refusal/STILL_INVITED')) return t('invite.failed.stillInvited')
  if (isApiError(error) && error.kind === 'conflict') return error.issues.some((issue) => issuePath(issue) === 'email') ? t('invite.failed.address') : t('invite.failed.seats')
  if (isApiError(error) && error.kind === 'invalid') return t('invite.failed.invalid')
  return failedWords(error, t)
}

/**
 * Glitch hunt C3: "Confirm it's you" could not send its code. The API says 503 `not_ready` when no mail can go here (an own
 * server before its mail): that is not a passing failure, so we say it and whom to ask; anything else as before.
 */
export function stepUpStartFailed(error: unknown, t: Translate): string {
  if (isApiError(error) && error.kind === 'rate_limited') return t('stepUp.wait')
  if (isApiError(error) && error.kind === 'unavailable' && error.code === 'not_ready') return t('stepUp.mailOff')
  return t('stepUp.sendFailed')
}

/** A refused own password: wrong, or a wait after 5 wrong ones. */
export function passwordWords(error: unknown, t: Translate): string {
  if (!isApiError(error)) return t('failed.network')
  const path = error.issues.map(issuePath).find((value) => value.startsWith('password')) ?? ''
  if (path === 'password/ENDED') return t('stepUp.passwordEnded')
  if (path === 'password/LOCKED' || error.kind === 'rate_limited') return t('stepUp.passwordWait')
  return path === 'password' ? t('stepUp.passwordWrong') : failedWords(error, t)
}

export function stepUpWords(error: unknown, t: Translate): string {
  if (!isApiError(error)) return t('failed.network')
  if (error.kind === 'rate_limited') return t('stepUp.wait')
  const path = error.issues.map(issuePath).find((value) => value.startsWith('code')) ?? ''
  if (path === 'code/TRIED_OUT') return t('stepUp.triedOut')
  if (path === 'code/EXPIRED' || path === 'code/USED' || path === 'code/NONE') return t('stepUp.expired')
  return t('stepUp.wrong')
}
