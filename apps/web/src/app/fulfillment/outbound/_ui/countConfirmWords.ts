/**
 * Outbound v2 — the words of a count confirm (P1 §1b CountConfirm): title "Cancel 3 shipments?", button
 * "Cancel 3 shipments" (+ " · €18.60" with an amount). Framework-free: the tests import it in Node.
 */
import { moneyWords } from '../_queue/queueModel'
import { nounFor, type CountNoun, type Money } from './moneyButtonWords'

/** The phrase a destructive confirm asks to be typed. */
export type TypedPhrase = 'DELETE'

export const CONFIRM_WORDS = {
  cancel: 'Cancel',
  busy: 'Working…',
  typeFirst: (phrase: string) => `Type ${phrase} to confirm`,
} as const

/** "cancel" → "Cancel"; the rest of the verb stays as written. */
export function capitalFirst(verb: string): string {
  return verb ? verb[0].toUpperCase() + verb.slice(1) : verb
}

/** "Cancel 3 shipments" — the verb, the count and the noun for that count. */
export function countPhrase(verb: string, count: number, noun: CountNoun): string {
  return `${capitalFirst(verb)} ${count} ${nounFor(count, noun)}`
}

/** "Cancel 3 shipments?" */
export function countConfirmTitle(verb: string, count: number, noun: CountNoun): string {
  return `${countPhrase(verb, count, noun)}?`
}

/** "Cancel 3 shipments", or "Buy 3 labels · €18.60" with an amount. */
export function countConfirmLabel(verb: string, count: number, noun: CountNoun, amount?: Money | null): string {
  const head = countPhrase(verb, count, noun)
  return amount ? `${head} · ${moneyWords(amount.value, amount.currency)}` : head
}

/**
 * Why the confirm button cannot run yet: the request is on its way (busy), or the phrase is not typed exactly.
 * Null = it runs. `typedText` is compared character for character (the DS `phraseMatches` rule).
 */
export function countConfirmHeld(opts: { busy?: boolean; busyWords?: string; typed?: TypedPhrase; typedText?: string }): string | null {
  if (opts.busy) return opts.busyWords || CONFIRM_WORDS.busy
  if (opts.typed && opts.typedText !== opts.typed) return CONFIRM_WORDS.typeFirst(opts.typed)
  return null
}
