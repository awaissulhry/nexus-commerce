import { said, type BothWords } from '../core/errors'

/**
 * The password of a link (COL-051, MES-274; design links.document and links.file "Password": "optional password sent
 * separately; 5 tries, then held 15 minutes"). Only a DOCUMENT_VIEW or SECURE_FILE link takes one (links/purposes
 * `password`). The office types it when it makes the link and tells it to the person another way (a call, a message):
 * the link's mail never holds it. Stored as its scrypt hash only (auth/password hashPassword; the database refuses
 * anything else), never shown again, never readable by the link's own session (the partner role's grant hides it).
 *
 *   tries     a wrong password counts one try on the link (OneOffLink.passwordTries); the fifth holds the link for 15
 *             minutes (passwordHeldUntil): while held, nothing is checked and nothing moves. After the hold a wrong one
 *             counts 1 again; a right one sets the count back to 0. The count is the link's, whoever types: a holder
 *             cannot guess past five every quarter of an hour (the database keeps the same rules).
 *   unlock    a right password opens the link's files for 30 minutes (never past the link's expiry): the answer carries
 *             an unlock key `lu1.<linkId>.<untilMs>.<mac>` (HMAC-SHA-256 with the API's own key) that the page sends with
 *             each read of the files (header x-factory-link-unlock). It holds no password and opens nothing without the
 *             link's own token.
 */

export const LINK_PASSWORD = Object.freeze({
  minLength: 8,
  maxLength: 128,
  /** Wrong passwords before the hold. */
  tries: 5,
  holdMs: 15 * 60 * 1000,
  /** How long a right password opens the files. */
  unlockMs: 30 * 60 * 1000,
})

/** What is wrong with a password the office gives a link, or null (as typed: never trimmed, never changed). */
export function linkPasswordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return said('Type a password.', 'Serve una password.')
  const length = [...password].length
  if (length < LINK_PASSWORD.minLength || length > LINK_PASSWORD.maxLength) return said(`A link password has ${LINK_PASSWORD.minLength} to ${LINK_PASSWORD.maxLength} characters.`, `La password di un link ha da ${LINK_PASSWORD.minLength} a ${LINK_PASSWORD.maxLength} caratteri.`)
  if (password.trim() === '') return said('A link password is more than spaces.', 'La password di un link non può essere fatta solo di spazi.')
  if (/[\u0000-\u001f\u007f]/u.test(password)) return said('The password holds a character that cannot be typed.', 'Nella password c’è un segno che non va bene.')
  return null
}

export interface PasswordState {
  readonly tries: number
  readonly heldUntil: Date | null
}

export type PasswordStep =
  /** Held after five wrong ones: nothing is checked, nothing is written. */
  | { readonly kind: 'held'; readonly until: Date }
  /** Right: `next` is what to write (null: nothing, the count is already 0). */
  | { readonly kind: 'right'; readonly next: PasswordState | null }
  /** Wrong: always written; `triesLeft` 0 means the link is now held until `next.heldUntil`. */
  | { readonly kind: 'wrong'; readonly next: PasswordState; readonly triesLeft: number }

/** Held now? (a hold that passed is not). */
export const passwordHeld = (state: PasswordState, now: Date): boolean => state.heldUntil !== null && now.getTime() < state.heldUntil.getTime()

/** What a typed password does to the link's count (see above). `right` is the outcome of the scrypt check. */
export function passwordStep(state: PasswordState, right: boolean, now: Date): PasswordStep {
  if (passwordHeld(state, now)) return { kind: 'held', until: state.heldUntil! }
  if (right) return { kind: 'right', next: state.tries === 0 && state.heldUntil === null ? null : { tries: 0, heldUntil: null } }
  const tries = state.tries >= LINK_PASSWORD.tries ? 1 : state.tries + 1
  const heldUntil = tries === LINK_PASSWORD.tries ? new Date(now.getTime() + LINK_PASSWORD.holdMs) : null
  return { kind: 'wrong', next: { tries, heldUntil }, triesLeft: LINK_PASSWORD.tries - tries }
}

/** The words of a wrong or held password. */
export function passwordSaid(step: Exclude<PasswordStep, { kind: 'right' }>, now: Date): BothWords {
  if (step.kind === 'wrong' && step.triesLeft > 0) return { en: `That password does not match. ${step.triesLeft} ${step.triesLeft === 1 ? 'try' : 'tries'} left.`, it: `La password non è giusta. ${step.triesLeft === 1 ? 'Resta 1 tentativo' : `Restano ${step.triesLeft} tentativi`}.` }
  const until = step.kind === 'held' ? step.until : step.next.heldUntil!
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000))
  return { en: `Too many wrong passwords. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or ask the sender.`, it: `Troppe password sbagliate. Riprovate tra ${minutes} ${minutes === 1 ? 'minuto' : 'minuti'}, oppure chiedete a chi vi ha mandato il link.` }
}
