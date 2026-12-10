/**
 * Outbound v2 — the words of a button that spends money (P1 §1b MoneyButton): "Buy 3 labels · €18.60". The price is
 * part of the name, so a person never presses a paying button without reading what it costs; with no price the button
 * is held and says why. Framework-free: the tests import it in Node.
 */
import { moneyWords } from '../_queue/queueModel'

export interface Money { value: number; currency: string | null }

/** A noun with its two forms ("label" / "labels"). A plain string takes an "s" for the plural. */
export type CountNoun = string | { one: string; other: string }

/** The held reason when the price is not known (no rate read yet, or the read failed). */
export const PRICE_NOT_KNOWN = 'The price is not known yet'

/** The noun for a count: 1 → the singular, anything else → the plural. */
export function nounFor(count: number, noun: CountNoun): string {
  if (typeof noun === 'string') return count === 1 ? noun : `${noun}s`
  return count === 1 ? noun.one : noun.other
}

export interface MoneyButtonWordsInput {
  verb: string
  count?: number
  noun?: CountNoun
  amount: Money | null
}

/** "Buy 3 labels · €18.60"; with no price "Buy 3 labels"; with no count "Buy label · €6.20". */
export function moneyButtonLabel({ verb, count, noun, amount }: MoneyButtonWordsInput): string {
  const parts = [verb]
  if (count !== undefined) parts.push(String(count))
  if (noun !== undefined) parts.push(nounFor(count ?? 1, noun))
  const head = parts.join(' ')
  return amount ? `${head} · ${moneyWords(amount.value, amount.currency)}` : head
}

/** Why the button cannot run: the caller's reason first, else "price not known" when there is no amount, else null. */
export function moneyButtonHeld(amount: Money | null, heldReason?: string | null): string | null {
  if (heldReason) return heldReason
  return amount ? null : PRICE_NOT_KNOWN
}
