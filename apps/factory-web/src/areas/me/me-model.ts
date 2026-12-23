import { totpCodeOf } from '@nexus/factory-domain/auth/totp/totp'
import { issuePath, type ApiError } from '../../lib/api/errors'
import type { OfficeMe } from '../../lib/api/office'
import { localeOf, DEFAULT_LOCALE, type Locale } from '../../lib/i18n/locales'
import type { ThemeMode } from '../../lib/theme/theme'
import { pageTimeZone } from '../../lib/i18n/clock'

/**
 * SCR-007's rules without React (PLT-127, PLT-134, PLT-135, PLT-048, PLT-070): the profile's view model from
 * `GET /auth/office/me`, what each form asks before it is sent, and what an API refusal means for the person (a
 * message key of `me`, never the API's own words).
 */

export type MeProblem = 'wrongPassword' | 'wrongCode' | 'locked' | 'rateLimited' | 'passwordRefused' | 'changed' | 'unavailable' | 'signedOut'

/** A field's problem: a message key of `me` (`field.…` or the password rules' `auth:field.…`) and its parameters. */
export interface MeFieldProblem {
  key: string
  params?: Readonly<Record<string, string | number>>
}

export type PasswordCard =
  | { state: 'closed'; done?: { sessionsEnded: number } | null }
  | { state: 'open'; busy?: boolean; problem?: MeProblem | null; fieldErrors?: Readonly<Record<string, MeFieldProblem>> }

export type AuthenticatorCard =
  | { state: 'off'; required: boolean; busy?: boolean; problem?: MeProblem | null; turnedOff?: boolean }
  /** gh-b-5: `replace` — the new phone's app (Replace authenticator); the old app works until its code is accepted. */
  | { state: 'setup'; /** The key to put into the app; null: the page was read again while the set-up waited, and nobody shows the key a second time. */ key: { secret: string; otpauthUri: string } | null; replace?: boolean; busy?: boolean; problem?: MeProblem | null; fieldErrors?: Readonly<Record<string, MeFieldProblem>> }
  /** Shown once, right after the app was switched on (or replaced, or the codes renewed: gh-b-5). */
  | { state: 'codes'; recoveryCodes: readonly string[]; replaced?: boolean; renewed?: boolean }
  /** B-W2b-F58: `proved` false — the app is on, but this session never proved a code (it began before): the role opens nothing yet. */
  | { state: 'on'; required: boolean; recoveryCodesLeft: number; turnedOn?: boolean; proved?: boolean; replaced?: boolean; renewed?: boolean; busy?: boolean; problem?: MeProblem | null }
  | { state: 'disable'; busy?: boolean; problem?: MeProblem | null; fieldErrors?: Readonly<Record<string, MeFieldProblem>> }

export interface MyProfileViewModel {
  person: { displayName: string; email: string }
  /** The tenant's name (the company group the person signed in to). */
  tenant: string
  locale: Locale
  theme: ThemeMode
  /** The site's time zone (W0: the default; sites come with SCR-009). */
  timeZone: string
  language?: { busy?: boolean; problem?: MeProblem | null }
  password: PasswordCard
  authenticator: AuthenticatorCard
  /** This browser's session (every live one: B-W2b-413's Where I'm signed in, areas/me/sessions). */
  session: { createdAt: string; idleExpiresAt: string; absoluteExpiresAt: string }
  signOut?: { busy?: boolean; problem?: MeProblem | null }
  /** Put the focus in a form's first field when it opens (the live page; not the design frames). */
  autoFocus?: boolean
  /**
   * B-W2b-F58: the authenticator card comes first — the person's roles wait for two-factor on this session (the navigation's
   * one row opens it here). The live page keeps it first for the visit, so the card does not move while the codes show.
   */
  authenticatorFirst?: boolean
}

/** Fewer than this many recovery codes left: the card says so. */
export const RECOVERY_LOW = 3

/** The authenticator card at rest, from `me`. */
export function authenticatorAtRest(mfa: OfficeMe['mfa']): AuthenticatorCard {
  return mfa.enabled ? { state: 'on', required: mfa.required, recoveryCodesLeft: mfa.recoveryCodesLeft, ...(mfa.required && !mfa.satisfied ? { proved: false } : {}) } : { state: 'off', required: mfa.required }
}

/** B-W2b-F58: the person's roles wait for two-factor on this session (required, not proved): the card comes first. */
export const authenticatorWaits = (mfa: OfficeMe['mfa']): boolean => mfa.required && !mfa.satisfied

/** The profile at rest (no form open) for a signed-in person. */
export function profileModel(me: OfficeMe, theme: ThemeMode): MyProfileViewModel {
  return {
    person: { displayName: me.user.displayName, email: me.user.email },
    tenant: me.tenant.name,
    locale: localeOf(me.user.locale) ?? DEFAULT_LOCALE,
    theme,
    // Named, not left to the page: the server draws this page's times too, and its clock is nobody's (lib/i18n/clock).
    timeZone: me.company?.timeZone ?? pageTimeZone(),
    password: { state: 'closed' },
    authenticator: authenticatorAtRest(me.mfa),
    session: { createdAt: me.session.createdAt, idleExpiresAt: me.session.idleExpiresAt, absoluteExpiresAt: me.session.absoluteExpiresAt },
    authenticatorFirst: authenticatorWaits(me.mfa),
  }
}

const names = (error: ApiError, field: string) => error.issues.some((issue) => issuePath(issue) === field)

/** What every refusal shares: the session ended, too many tries, the API away. */
function common(error: ApiError): MeProblem | null {
  if (error.kind === 'signed_out') return 'signedOut'
  if (error.kind === 'rate_limited') return 'rateLimited'
  if (error.kind === 'conflict') return 'changed'
  if (error.kind === 'unavailable' || error.kind === 'internal' || error.kind === 'contract') return 'unavailable'
  return null
}

/** A new password refused: the current one wrong, the new one too easy, or the account locked (403). */
export function passwordChangeProblem(error: ApiError): MeProblem {
  if (error.kind === 'forbidden') return 'locked'
  if (error.kind === 'invalid') return names(error, 'currentPassword') ? 'wrongPassword' : names(error, 'password') ? 'passwordRefused' : 'unavailable'
  return common(error) ?? 'unavailable'
}

/** The app's first code refused (it does not match the new secret), or the set-up changed meanwhile. */
export function totpConfirmProblem(error: ApiError): MeProblem {
  if (error.kind === 'invalid') return 'wrongCode'
  return common(error) ?? 'unavailable'
}

/** Switching the app off refused: the password wrong, the account locked, or it may not be switched off (409). */
export function totpDisableProblem(error: ApiError): MeProblem {
  if (error.kind === 'forbidden') return 'locked'
  if (error.kind === 'invalid') return 'wrongPassword'
  return common(error) ?? 'unavailable'
}

/** Anything else (the language, starting the set-up, signing out). */
export function otherProblem(error: ApiError): MeProblem {
  return common(error) ?? 'unavailable'
}

export function checkCurrentPassword(current: string): Readonly<Record<string, MeFieldProblem>> {
  return current === '' ? { current: { key: 'field.currentRequired' } } : {}
}

export function checkTotpCode(code: string): Readonly<Record<string, MeFieldProblem>> {
  return totpCodeOf(code) === null ? { code: { key: 'field.codeFormat' } } : {}
}

/** The setup key in groups of four, as authenticator apps show it and people type it. */
export function groupedSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')
}
