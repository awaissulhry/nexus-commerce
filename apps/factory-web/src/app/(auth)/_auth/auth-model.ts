import { recoveryCodeOf, totpCodeOf } from '@nexus/factory-domain/auth/totp/totp'
import { issuePath, type ApiError } from '../../../lib/api/errors'
import { checkNewPassword, type RuleProblem } from '../../../lib/auth/password-rules'

/**
 * SCR-001's rules without React (PLT-047, PLT-048, PLT-070, PLT-015): what each form asks before it is sent, what an
 * API refusal means for the person (a message key of `auth`, never the API's own words), and the token of a mailed
 * link.
 *
 * Sign-in never says WHICH part was wrong: the API answers an unknown company, an unknown email, a wrong password and a
 * locked account with the same 401, and this page says so in one sentence that names all three and the lock.
 */

/** The page cookie that keeps the company's sign-in name on this device (not secret; PLT-047). */
export const TENANT_COOKIE = 'factory_tenant'

/** A field's problem: a message key of `auth` (`field.…`) and its parameters. */
export type FieldProblem = RuleProblem

export type FieldProblems<F extends string> = Partial<Record<F, FieldProblem>>

const problem = (key: string, params?: FieldProblem['params']): FieldProblem => (params ? { key, params } : { key })

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function emailProblem(email: string): FieldProblem | undefined {
  const value = email.trim()
  if (value === '') return problem('field.emailRequired')
  if (value.length > 320 || !EMAIL.test(value)) return problem('field.emailFormat')
  return undefined
}

const clean = <F extends string>(problems: FieldProblems<F>): FieldProblems<F> =>
  Object.fromEntries(Object.entries(problems).filter(([, value]) => value !== undefined)) as FieldProblems<F>

export function checkSignIn(values: { company: string; email: string; password: string }): FieldProblems<'company' | 'email' | 'password'> {
  return clean({
    company: values.company.trim() === '' ? problem('field.companyRequired') : undefined,
    email: emailProblem(values.email),
    password: values.password === '' ? problem('field.passwordRequired') : undefined,
  })
}

export function checkForgot(values: { company: string; email: string }): FieldProblems<'company' | 'email'> {
  return clean({ company: values.company.trim() === '' ? problem('field.companyRequired') : undefined, email: emailProblem(values.email) })
}

/** A code from the app (6 digits; spaces allowed) or, in recovery mode, a recovery code (`ABCDE-23456`). */
export function codeOf(input: string, recovery: boolean): string | null {
  return recovery ? recoveryCodeOf(input) : totpCodeOf(input)
}

export function checkCode(code: string, recovery: boolean): FieldProblems<'code'> {
  return codeOf(code, recovery) === null ? { code: problem(recovery ? 'field.recoveryFormat' : 'field.codeFormat') } : {}
}

export function checkInvitation(values: { displayName: string; password: string; confirmation: string }, email: string): FieldProblems<'displayName' | 'password' | 'confirmation'> {
  return clean({
    displayName: values.displayName.trim() === '' ? problem('field.nameRequired') : undefined,
    ...checkNewPassword(values, { email, displayName: values.displayName }),
  })
}

/** An API refusal or a network failure, as the sentence the page shows (`problem.…`). */
export type AuthProblem =
  | 'wrongCredentials'
  | 'wrongCode'
  | 'suspended'
  | 'rateLimited'
  /** The number of the whole network is used up: many people at once, not this person's doing. */
  | 'houseFull'
  | 'unavailable'
  | 'passwordRefused'
  /** Glitch hunt B30: the API refused a new password that holds the person's name or email (its own rule, its own words). */
  | 'passwordName'
  /** The link of a new phone asks the code the office told: none, or not this one. */
  | 'officeCode'
  | 'changeExpired'
  | 'noCompany'
  | 'invalid'

/** A 429: too many tries of this person, or everybody of the house together (the API's issue `limit/HOUSE`). */
export const tooMany = (error: ApiError): 'rateLimited' | 'houseFull' => (error.issues.some((issue) => issuePath(issue) === 'limit/HOUSE') ? 'houseFull' : 'rateLimited')

/** Why a sign-in failed, without telling which part was wrong (`stage`: the password form or the code form). */
export function signInProblem(error: ApiError, stage: 'password' | 'code'): AuthProblem {
  switch (error.kind) {
    case 'signed_out':
      return stage === 'code' ? 'wrongCode' : 'wrongCredentials'
    case 'forbidden':
      // 403 after a right password: the account is suspended. (A missing CSRF cookie is re-asked before each try.)
      return 'suspended'
    case 'rate_limited':
      return tooMany(error)
    case 'invalid':
      return 'invalid'
    default:
      return 'unavailable'
  }
}

/**
 * Glitch hunt B30: the API's words for its name rule (factory-domain auth/password `passwordProblems`, an issue at
 * `password` with no code of its own; auth-model.vitest.test.ts holds this to the domain's answer). The reset and the
 * required-change forms cannot check the name before they send (the page does not know it), so the API says it.
 */
export const API_PASSWORD_NAME_RULE = 'Do not use your name or email in the password.'

/** Why a new password (reset link, forced change, invitation) was refused. */
export function newPasswordProblem(error: ApiError): AuthProblem | 'link-invalid' {
  if (error.kind === 'not_found') return 'link-invalid'
  const password = error.kind === 'invalid' ? error.issues.find((issue) => issuePath(issue) === 'password') : undefined
  if (password) return password.message === API_PASSWORD_NAME_RULE ? 'passwordName' : 'passwordRefused'
  if (error.kind === 'invalid' && error.issues.some((issue) => /(^|[./])code$/.test(issuePath(issue)))) return 'officeCode'
  if (error.kind === 'invalid') return 'invalid'
  if (error.kind === 'rate_limited') return tooMany(error)
  return 'unavailable'
}

/** Glitch hunt B24: a failed read that passes (the API away or restarting, a network blip, a 5xx, a version mid-deploy, too many tries). */
const PASSING: ReadonlySet<ApiError['kind']> = new Set(['unavailable', 'internal', 'contract', 'rate_limited'])

/**
 * Why an invitation's preview could not be read (PLT-015; glitch hunt B24). A failure that passes is said with Try again
 * (the page keeps the link's token in memory, so asking again needs no reload). Anything else — the API's one 404 for
 * used, expired, withdrawn or unknown, or another refusal it would give again — is a link that opens nothing, in its own
 * words.
 */
export function invitationReadProblem(error: ApiError): 'link-invalid' | 'rateLimited' | 'houseFull' | 'unavailable' {
  if (!PASSING.has(error.kind)) return 'link-invalid'
  return error.kind === 'rate_limited' ? tooMany(error) : 'unavailable'
}

/** The office addresses a sign-in may return to: a company's pages, a tech pack, the box a label's QR names. */
const OFFICE_PATHS = ['/w/', '/tech-pack/', '/box/'] as const
const HERE = 'https://office.invalid'

/**
 * Glitch hunt B25 (design shell.signin: back to "the deep link that sent the person here"): the office page a signed-out
 * person asked for, carried as `/sign-in?next=<path + query>`. Only an office address of this site: one leading `/`
 * (never `//`), no scheme, no backslash, no control character, under `/w/<company>`, a tech pack or a box. Null for anything
 * else: the session then opens where it always does.
 */
export function officeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 2000 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return null
  let url: URL
  try {
    url = new URL(value, HERE)
  } catch {
    return null
  }
  if (url.origin !== HERE) return null
  const prefix = OFFICE_PATHS.find((path) => url.pathname.startsWith(path))
  if (!prefix || url.pathname.length === prefix.length) return null
  return `${url.pathname}${url.search}${url.hash}`
}

/** The sign-in for a signed-out office request (the office layouts): with `next` when it is an office address. */
export function signInHref(next: string | null | undefined): string {
  const safe = officeNext(next)
  return safe ? `/sign-in?next=${encodeURIComponent(safe)}` : '/sign-in'
}

/**
 * Where a session the sign-in opened goes (B25): the office page that sent the person here, unless their role needs the
 * authenticator app they have not set up (that set-up first, as always); else where a session always opens: the person's first page, else the entry.
 */
export function signedInDestination(opened: { to: string; entry: string; start?: string }, next: string | null | undefined): string {
  if (opened.to !== opened.entry) return opened.to
  return officeNext(next) ?? opened.start ?? opened.to
}

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/i

/**
 * The token of a mailed link (`/reset-password#token=…`, `/accept-invitation#token=…`; the API's `<tenant>.<user>.
 * <secret>`). It travels in the address's fragment, which no server or log sees; the page removes it from the address
 * bar and sends it only in a request body. Null for anything that is not one.
 */
export function tokenFromFragment(hash: string | null | undefined): string | null {
  if (!hash) return null
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const token = params.get('token')?.trim() ?? ''
  return TOKEN.test(token) ? token : null
}

/** The mailed link of a new phone says that a code goes with it (`…&code=1`): the office tells it, no mail holds it. */
export const linkAsksCode = (hash: string | null | undefined): boolean => new URLSearchParams((hash ?? '').replace(/^#/, '')).get('code') === '1'
export const OFFICE_CODE = /^\d{6}$/
