/**
 * What went wrong with an API call, in a form a screen can act on. The factory API answers every error as
 * `{ error: { code, message, requestId, issues? } }` with a stable `code` (apps/factory-api core/errors.ts); the web maps
 * the status to a KIND (what the screen does) and keeps the code and request id (what support needs). A screen shows its own words for
 * the kind; where it shows the server's sentence (`message`), that is the reader's language if the server has it in both (`words`).
 */

import { BUSY_WORDS, SAID_BY_CODE, wordsOfRefusal, type BothWords, type Issue } from '@nexus/factory-domain/core/errors'
import { saidToOutside } from '@nexus/factory-domain/core/said-to-outside'
import { DOES_NOT_OPEN_PATH } from '@nexus/factory-domain/files/opens'
import { holdsAmount, pageLanguage, plainShape } from './shape-sentence'

export type ApiErrorKind =
  /** 401: no session, or it ended. The office goes to sign-in. */
  | 'signed_out'
  /** 403 with the issue path `stepUp`: a fresh authenticator code opens it. */
  | 'step_up'
  /** 403: the person may not do this (or see this company). */
  | 'forbidden'
  /** 404: nothing here (a link that opens nothing answers only this). */
  | 'not_found'
  /** 409: changed by someone else, or a state that does not allow it. */
  | 'conflict'
  /** 400 / 422: the request was refused as it is. */
  | 'invalid'
  /** 429: too many tries; wait. */
  | 'rate_limited'
  /** 502 / 503 / 504, or no answer at all: try again. */
  | 'unavailable'
  /** The answer did not match what this web expects (a version mismatch). */
  | 'contract'
  /** 500 and anything else. */
  | 'internal'

export interface ApiIssue {
  /** Where the problem is: the factory API sends a dotted string (`stepUp`, `lines.0.qty`); a list is read too. */
  path?: string | ReadonlyArray<string | number>
  message?: string
  code?: string
  /** The record's own number, when the problem is one (`stands/<Type>/<id>`: what stands on an act that is taken back). */
  label?: string
  /** The message in both languages, where the API has it in both. */
  words?: { readonly en: string; readonly it: string }
  /** The checker's own sentence, when `message` is the one a person reads instead of it (./shape-sentence). */
  raw?: string
}

/** The pages of a customer, a supplier and whoever opens a link: there the app says "voi". */
const OUTSIDE = /^\/(p|l|t|doc|privacy)(\/|$)/
/** A sentence as the reader of this page reads it: in the page's language, and with "voi" where an outsider reads what our own people read with "tu". */
const inPage = (words: BothWords): string => {
  const said = words[pageLanguage()]
  return pageLanguage() === 'it' && typeof window !== 'undefined' && OUTSIDE.test(window.location.pathname) ? saidToOutside(said) : said
}

/** What the server says of a shape it does not take, in small words; every other issue as it came. */
function readable(issue: ApiIssue): ApiIssue {
  const plain = issue.message ? plainShape(issue.message, holdsAmount(issuePath(issue))) : null
  return plain ? { ...issue, message: inPage(plain), words: issue.words ?? plain, raw: issue.message } : issue
}
/** The sentence over the issues when only a shape was refused: it says nothing, so the first issue speaks. */
const NOT_VALID = 'The request is not valid.'

/** An issue's path as one dotted string, whichever shape it came in (`''` without one). */
export function issuePath(issue: ApiIssue): string {
  const path = issue.path
  if (typeof path === 'string') return path
  return Array.isArray(path) ? path.join('.') : ''
}

/** What an issue says to a person: in the language of the page where the server has it in both, else as it came. `issue.message` stays the English one. */
export const issueSaid = (issue: Pick<ApiIssue, 'message' | 'words'>): string => (issue.words ? inPage(issue.words) : undefined) ?? issue.message ?? ''

/**
 * Glitch hunt C5–C8: the API closed uploads from outside here (503 with the issue `refusal/UPLOADS_CLOSED`: no virus scanner
 * runs on this server yet). Not a lost connection and not a passing outage: a screen says so in its own words, with the
 * way round (send the file to your contact by e-mail), never "try again".
 */
export function uploadsClosed(error: unknown): boolean {
  return isApiError(error) && error.issues.some((issue) => issuePath(issue) === 'refusal/UPLOADS_CLOSED' || issuePath(issue) === 'refusal.UPLOADS_CLOSED')
}

export class ApiError extends Error {
  override name = 'ApiError'
  constructor(
    readonly kind: ApiErrorKind,
    readonly status: number,
    /** The API's stable code (`LINK_UNAVAILABLE`, `forbidden`, …); `network` / `contract` for the web's own. */
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
    readonly issues: readonly ApiIssue[] = [],
    /** owr-s4-29 (F1): the answer's Retry-After in ms (a 429, a busy 503); null: the answer sent none, or none readable. */
    readonly retryAfterMs: number | null = null,
    /** The server's sentence as it came, in English: what a page compares. `message` is the one a person reads, in the page's language. */
    readonly english: string = message,
  ) {
    super(message)
  }
}

/**
 * owr-s4-29 (F1, named by owr-f1-b): a Retry-After header in ms — whole seconds (the factory API's form, core/rate-limit.ts) or an HTTP
 * date (RFC 9110 § 10.2.3); a date already past is 0; anything else is null.
 */
export function retryAfterMsOf(value: string | null | undefined, now: number = Date.now()): number | null {
  const text = value?.trim() ?? ''
  if (/^\d+$/.test(text)) return Number(text) * 1000
  if (text === '' || !/[a-z]/i.test(text)) return null
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/** The kind for an HTTP status (and, for 403, whether the API asked for a step-up). */
export function errorKindFor(status: number, issues: readonly ApiIssue[] = []): ApiErrorKind {
  if (status === 401) return 'signed_out'
  if (status === 403) return issues.some((issue) => issuePath(issue).split('.')[0] === 'stepUp') ? 'step_up' : 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 400 || status === 422) return 'invalid'
  if (status === 429) return 'rate_limited'
  if (status === 502 || status === 503 || status === 504) return 'unavailable'
  return 'internal'
}

const FIXED: readonly BothWords[] = [...Object.values(SAID_BY_CODE), BUSY_WORDS]
const bothOf = (words: unknown): BothWords | undefined => {
  const { en, it } = (typeof words === 'object' && words !== null ? words : {}) as Partial<BothWords>
  return typeof en === 'string' && typeof it === 'string' ? { en, it } : undefined
}

/** The ApiError for an error answer, from its status and (when it parses) its body. */
export function apiErrorFrom(status: number, body: unknown, headers?: Pick<Headers, 'get'> | null): ApiError {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : null
  const fields = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {}
  const issues = Array.isArray(fields.issues) ? (fields.issues as ApiIssue[]).map(readable) : []
  const code = typeof fields.code === 'string' ? fields.code : `http_${status}`
  const sent = typeof fields.message === 'string' ? fields.message : `The factory API answered ${status}.`
  // The server's sentence in the page's language, where it has one: its own, that of the issue which says the same, or the one of its code.
  const said = bothOf(fields.words) ?? wordsOfRefusal(sent, undefined, issues as readonly Issue[]) ?? FIXED.find((words) => words.en === sent)
  // A file that nobody can open: said in the page's language wherever the message is shown (lib/file-refused).
  const unreadable = issues.find((issue) => issuePath(issue) === DOES_NOT_OPEN_PATH)?.words
  const sentShape = plainShape(sent)
  const shape = sent === NOT_VALID ? issues.find((issue) => issue.raw)?.message : (issues.find((issue) => issue.raw === sent)?.message ?? (sentShape ? inPage(sentShape) : undefined))
  const message = (unreadable ? inPage(unreadable) : undefined) ?? shape ?? (said ? inPage(said) : undefined) ?? sent
  const requestId = typeof fields.requestId === 'string' ? fields.requestId : null
  return new ApiError(errorKindFor(status, issues), status, code, message, requestId, issues, retryAfterMsOf(headers?.get('retry-after')), sent)
}

/** No answer at all: the API is down, or the network is. */
export function networkError(cause: unknown): ApiError {
  const error = new ApiError('unavailable', 0, 'network', 'The factory API could not be reached.')
  ;(error as { cause?: unknown }).cause = cause
  return error
}

/** A refusal of words that name a bank account which is not the company's own (its issue's path ends with `account`). */
export const namesAnotherAccount = (error: unknown): boolean => isApiError(error) && error.kind === 'invalid' && error.issues.some((issue) => /[./]account$/.test(issuePath(issue)))

/** The account a check found, as people read it ("DE89 3704 0044 …"): it stands in brackets in the server's message. */
export const accountSaid = (message: string | null | undefined): string => /\(([A-Z]{2}\d{2}[A-Z0-9]{8,30})\)/.exec(message ?? '')?.[1]?.replace(/(.{4})(?=.)/g, '$1 ') ?? '…'
