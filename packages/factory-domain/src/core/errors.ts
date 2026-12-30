/**
 * Domain errors: what a rule, a state machine or a permission check throws when it refuses. Each carries a stable
 * code that the API turns into the HTTP status and the JSON body `{ error: { code, message, requestId } }`
 * (apps/factory-api/src/core/errors.ts). The message is written for the caller and must never hold a secret, a
 * stack trace or SQL.
 */

// By the package's own door: every server gets the list, a browser none (package.json `exports`).
import { notFoundInItalian } from '@nexus/factory-domain/core/not-found'

/** Every code the API answers with. Codes are part of the contract: add new ones, never rename or reuse one. */
export const ERROR_CODES = [
  'bad_request',
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'origin_not_allowed',
  'not_found',
  'route_not_found',
  'conflict',
  'invalid_state',
  'payload_too_large',
  'unsupported_media_type',
  'rate_limited',
  'not_ready',
  'internal_error',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

/** One problem in a request, at a path such as `body/lines/0/qty`. */
export interface Issue {
  readonly path: string
  readonly message: string
  /** The name a page may link: the record's own number (`stands/<Type>/<id>`, core/take-back.ts). */
  readonly label?: string
  /** The message in both languages, where the domain has it in both: a page says the reader's own. `message` stays the English one. */
  readonly words?: { readonly en: string; readonly it: string }
}

/** A sentence in both languages. */
export interface BothWords {
  readonly en: string
  readonly it: string
}

/** How many of the last sentences stay known. An answer follows its sentence at once, so far fewer would do. */
const LATELY = 5_000
const always = new Map<string, string>()
const lately = new Map<string, string>()
/** Where a sentence is kept. The server gives each request a place of its own (factory-api core/said-in.ts): what is said to one person is never found for another. */
let place: () => Map<string, string> | undefined = () => undefined
export function saidIn(where: () => Map<string, string> | undefined): void {
  place = where
}
/**
 * An English sentence that is known in Italian too, for a function that gives a plain sentence: `return said(en, it)`. It stays the English one; the
 * answer of a refusal finds the Italian by it (`bothOf`), however it came there: as an error's message, or copied into an issue. A sentence that is
 * changed on its way (a customer reads a neutral one) finds nothing, and so tells nothing. It is found by the request that said it; one that was
 * said outside of every request (when a file loads, in a job) by everybody. So the Italian never says more than the English, no name, no number, no day
 * (scripts/factory/check-refusals-both.mjs asks it).
 */
export function said(en: string, it: string): string {
  const kept = place() ?? lately
  kept.delete(en)
  kept.set(en, it)
  if (kept.size > LATELY) kept.delete(kept.keys().next().value!)
  return en
}
/** The same for a constant, which is written once when its file loads: it stays known. */
export function saidAlways(en: string, it: string): string {
  always.set(en, it)
  return en
}
/** One word that many places give for a field that is empty. */
saidAlways('Required.', 'Obbligatorio.')
/** A sentence in both languages, if it was said with `said`, `saidAlways` or `inWords`. The ones for a code ("Not found.") are never somebody's own. */
export function bothOf(en: string): BothWords | undefined {
  if (Object.values(SAID_BY_CODE).some((words) => words.en === en)) return undefined
  const it = notFoundInItalian(en) ?? place()?.get(en) ?? lately.get(en) ?? always.get(en)
  return it === undefined ? undefined : { en, it }
}

/** Several sentences as one, a sentence after the other; known in Italian when one of them is. */
export function saidInOne(sentences: readonly string[]): string {
  const pairs = sentences.map((sentence) => bothOf(sentence))
  const en = sentences.join(' ')
  return sentences.length > 1 && pairs.some(Boolean) ? said(en, pairs.map((pair, index) => pair?.it ?? sentences[index]).join(' ')) : en
}

/** The words of an issue in both languages: `{ path, ...inWords(en, it) }`. */
export const inWords = (en: string, it: string): { readonly message: string; readonly words: BothWords } => ({ message: said(en, it), words: { en, it } })
/** The words of a sentence that somebody else made: in both languages if it is known in both. `{ code, ...asSaid(problem) }` */
export const asSaid = (sentence: string): { readonly message: string; readonly words?: BothWords } => {
  const words = bothOf(sentence)
  return words ? { message: sentence, words } : { message: sentence }
}
/** The same for a sentence that stands in something already (a problem of a row): its second language beside it, if it is known. */
export const alsoInItalian = <One extends { readonly message: string; readonly words?: BothWords | undefined }>(one: One): One => {
  const words = one.words ?? bothOf(one.message)
  return words && !one.words ? { ...one, words } : one
}
/** What a refusal of a module says (`{ code, message, … }`), with its second language if it was written with `inWords`. */
export const saidOf = (refusal: { readonly message: string; readonly words?: BothWords | undefined }): { readonly message: string; readonly words?: BothWords } =>
  refusal.words ? { message: refusal.message, words: refusal.words } : { message: refusal.message }
/** The same with what it is about in brackets ("… (A1)"). */
export const saidWith = (refusal: Parameters<typeof saidOf>[0], detail: string | undefined): ReturnType<typeof saidOf> => {
  const { message, words } = saidOf(refusal)
  const about = detail ? ` (${detail})` : ''
  return words ? inWords(`${message}${about}`, `${words.it}${about}`) : { message: `${message}${about}` }
}
/** Several refusals as one, a sentence after the other; Italian when one of them has it. */
export const saidTogether = (refusals: readonly Parameters<typeof saidOf>[0][]): ReturnType<typeof saidOf> => {
  const message = refusals.map((refusal) => refusal.message).join(' ')
  return refusals.some((refusal) => refusal.words) ? inWords(message, refusals.map((refusal) => refusal.words?.it ?? refusal.message).join(' ')) : { message }
}
const both = (en: string, it: string | undefined): BothWords | undefined => (it === undefined ? undefined : { en: said(en, it), it })

/**
 * A refusal's `message` is the English sentence: the log and the record keep it. Give the Italian one beside it (`it`, or `words`) wherever a
 * person may read the server's own sentence: the answer carries both, and the web shows the reader's own (factory-web lib/api/errors.ts).
 */
export class DomainError extends Error {
  override name = 'DomainError'
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly issues?: readonly Issue[],
    readonly words?: BothWords,
  ) {
    super(message)
  }
}

/** The record does not exist, or the caller may not know that it exists: both say the same, in both languages (not-found.ts, where the Italian stands). */
export class NotFoundError extends DomainError {
  override name = 'NotFoundError'
  constructor(message = 'Not found.', it?: string) {
    super('not_found', message, undefined, both(message, notFoundInItalian(message) ?? it))
  }
}

/** The caller is signed in but may not do this (missing permission, out of scope). */
export class ForbiddenError extends DomainError {
  override name = 'ForbiddenError'
  constructor(message = 'You may not do this.', it?: string) {
    super('forbidden', message, undefined, both(message, it))
  }
}

/** No session, or one that ended. */
export class UnauthenticatedError extends DomainError {
  override name = 'UnauthenticatedError'
  constructor(message = 'Sign in first.', it?: string) {
    super('unauthenticated', message, undefined, both(message, it))
  }
}

/** The request clashes with what is stored (a duplicate code, a newer version). */
export class ConflictError extends DomainError {
  override name = 'ConflictError'
  constructor(message = 'This clashes with what is stored.', it?: string) {
    super('conflict', message, undefined, both(message, it))
  }
}

/** The record's state machine does not allow this action now (A1 §2.5). */
export class InvalidStateError extends DomainError {
  override name = 'InvalidStateError'
  constructor(message: string, it?: string) {
    super('invalid_state', message, undefined, both(message, it))
  }
}

/** The input is well formed but breaks a rule. */
export class ValidationError extends DomainError {
  override name = 'ValidationError'
  constructor(message: string, issues: readonly Issue[] = [], it?: string) {
    super('validation_failed', message, issues, both(message, it))
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError
}

/** What an answer says that has no sentence of its own, by its code. */
export const SAID_BY_CODE: Readonly<Record<ErrorCode, BothWords>> = Object.freeze({
  bad_request: { en: 'The request could not be read.', it: 'Qualcosa non è arrivato bene: riprova.' },
  validation_failed: { en: 'The request is not valid.', it: 'Così non si può: controlla ciò che hai scritto.' },
  unauthenticated: { en: 'Sign in first.', it: 'Prima accedi.' },
  forbidden: { en: 'You may not do this.', it: 'Non puoi farlo.' },
  origin_not_allowed: { en: 'Requests from this origin are not allowed.', it: 'Da questo indirizzo non si può entrare.' },
  not_found: { en: 'Not found.', it: 'Non si trova.' },
  route_not_found: { en: 'There is no such route.', it: 'Questa pagina non esiste.' },
  conflict: { en: 'This clashes with what is stored.', it: 'Nel frattempo qualcosa è cambiato: ricarica la pagina.' },
  invalid_state: { en: 'This is not possible in the current state.', it: 'Ora non si può: ricarica la pagina e guarda a che punto è.' },
  payload_too_large: { en: 'The request body is too large.', it: 'Ciò che hai mandato è troppo grande.' },
  unsupported_media_type: { en: 'This content type is not accepted.', it: 'Questo tipo di file non si può usare.' },
  rate_limited: { en: 'Too many requests. Try again shortly.', it: 'Troppe richieste. Riprova tra poco.' },
  not_ready: { en: 'The service is not ready.', it: 'Il server non è ancora pronto: riprova tra poco.' },
  internal_error: { en: 'Something went wrong. The error was logged.', it: 'Qualcosa è andato storto da parte nostra. L’abbiamo registrato: riprova.' },
})
/** The answer of a busy database. */
export const BUSY_WORDS: BothWords = Object.freeze({ en: 'The factory is busy. Try again in a moment.', it: 'La fabbrica è occupata. Riprova tra un momento.' })

/**
 * The program asked what was done (apps/factory-api core/only-tell.ts): the press arrived, and its answer can not be given again. The page says these words.
 * Not "it is done": of two steps the second may have been refused, and that answer was lost.
 */
export const ARRIVED_PATH = 'request/arrived'
export const ARRIVED_WORDS: BothWords = Object.freeze({
  en: 'Your press arrived. Only the answer was lost on the way: open the page again and see how it stands.',
  // Neither "tu" nor "voi": the office reads it, and so do the portal and whoever holds a link.
  it: 'Il clic è arrivato. Si è persa solo la risposta: la pagina riaperta mostra a che punto\u00a0è.',
})

/** A sentence that may hide a record has one Italian, whatever the place that refused gave: that of the list; "Not found." alone has none of its own. */
const oneAnswer = (message: string, words: BothWords | undefined): BothWords | undefined => {
  const it = notFoundInItalian(message)
  if (it !== undefined) return { en: message, it }
  return message === SAID_BY_CODE.not_found.en ? undefined : words
}
/** The sentence of an answer in both languages: its own, else that of the issue which says the same, else as it is known; undefined: English only. */
export const wordsOfRefusal = (message: string, words: BothWords | undefined, issues: readonly Issue[] | undefined): BothWords | undefined => oneAnswer(message, words ?? issues?.find((issue) => issue.words?.en === message)?.words ?? bothOf(message))
/** The issues of an answer, each in both languages where its sentence is known in both. */
export const issuesInBoth = (issues: readonly Issue[]): Issue[] =>
  issues.map((issue) => {
    const words = oneAnswer(issue.message, issue.words ?? bothOf(issue.message))
    if (words) return { ...issue, words }
    const { words: _none, ...plain } = issue
    return plain
  })
