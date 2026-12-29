import { saidAlways } from '../../core/errors'
/**
 * What a new password must be, pure and without node:crypto, so a page can say it while the person types; `password.ts` stores and
 * checks it. The faults are codes: each page says them in its own words, the API's answers carry `PASSWORD_WORDS`.
 */

export const PASSWORD_MIN_LENGTH = 12
/** Longer input is refused before hashing: scrypt over a huge string would cost CPU for nothing. */
export const PASSWORD_MAX_LENGTH = 256

/**
 * Well-known passwords of the allowed length, from public breach top lists (a stand-in for the breached-password
 * check until a k-anonymity lookup exists; compared without case).
 */
const COMMON = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789abc',
  'abc123456789',
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'qwertyuiop123',
  'qwertyuiopasdf',
  'qwerty123456',
  'iloveyou1234',
  'welcome12345',
  'administrator',
  'letmein12345',
  'changeme1234',
  'football1234',
  'baseball1234',
  'monkey123456',
  'dragon123456',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'trustno11234',
  '111111111111',
  '000000000000',
  'aaaaaaaaaaaa',
  'abcdefghijkl',
  'qazwsxedcrfv',
  '1q2w3e4r5t6y',
  'zaq12wsxcde3',
])

export const PASSWORD_FAULTS = ['missing', 'short', 'long', 'spaces', 'simple', 'common', 'name', 'company'] as const
export type PasswordFault = (typeof PASSWORD_FAULTS)[number]

export const PASSWORD_WORDS: Readonly<Record<PasswordFault, string>> = Object.freeze({
  missing: saidAlways('Enter a password.', 'Serve una password.'),
  short: saidAlways(`Use at least ${PASSWORD_MIN_LENGTH} characters.`, `Servono almeno ${PASSWORD_MIN_LENGTH} caratteri.`),
  long: saidAlways(`Use at most ${PASSWORD_MAX_LENGTH} characters.`, `Al massimo ${PASSWORD_MAX_LENGTH} caratteri.`),
  spaces: saidAlways('A password cannot be only spaces.', 'Una password non può essere fatta solo di spazi.'),
  simple: saidAlways('Use more different characters.', 'Servono più caratteri diversi.'),
  common: saidAlways('This password is too common; choose another.', 'Questa password è troppo comune: ne serve un’altra.'),
  name: saidAlways('Do not use your name or email in the password.', 'Niente nome o e-mail nella password.'),
  company: saidAlways('Do not use the name of your company or of the factory in the password.', 'Niente nome dell’azienda o della fabbrica nella password.'),
})

export interface PasswordContext {
  /** The account's email; a password that contains its name part is refused. */
  readonly email?: string | undefined
  readonly displayName?: string | undefined
  /** The names of the person's company and of the factory: the first thing somebody else would try. */
  readonly companies?: readonly string[] | undefined
}

const LEGAL_FORM = /\b(?:s\.?\s?r\.?\s?l\.?\s?s?|s\.?\s?p\.?\s?a|s\.?\s?a\.?\s?s|s\.?\s?n\.?\s?c|gmbh|ltd|llc|inc|b\.?\s?v|ag|sa)\b\.?\s*$/i
const squashed = (value: string): string => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** A company's name as it would stand in a password: without its legal form, spaces and signs ("Seed Moto S.r.l." → "seedmoto"). */
const companyKey = (name: string): string => squashed(name.trim().replace(LEGAL_FORM, ''))

/** NFKC first, so the same characters typed on another keyboard or system are the same password. */
export const normalizePassword = (password: string): string => password.normalize('NFKC')

/** The first thing wrong with a new password; null: it is good. */
export function passwordFault(password: unknown, context: PasswordContext = {}): PasswordFault | null {
  if (typeof password !== 'string') return 'missing'
  const value = normalizePassword(password)
  const length = [...value].length
  if (length < PASSWORD_MIN_LENGTH) return 'short'
  if (length > PASSWORD_MAX_LENGTH) return 'long'
  if (value.trim() === '') return 'spaces'
  const lower = value.toLowerCase()
  if (new Set(lower).size < 4) return 'simple'
  if (COMMON.has(lower)) return 'common'
  const parts = [context.email?.split('@')[0], context.email, ...(context.displayName?.split(/\s+/) ?? [])]
    .map((part) => part?.trim().toLowerCase() ?? '')
    .filter((part) => part.length >= 4)
  if (parts.some((part) => lower.includes(part))) return 'name'
  const plain = squashed(value)
  return (context.companies ?? []).map(companyKey).some((key) => key.length >= 4 && plain.includes(key)) ? 'company' : null
}
