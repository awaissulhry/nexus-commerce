import type { CheckResult } from '../../core/overrides'
import { formatQuantity } from '../../documents/format'
import { uomText } from '../document'

/**
 * Two buyers at the same moment, each with a thing that is not on the list "To buy" (a thing of the list is ordered once: its line closes).
 * The second press is asked once: a colleague ordered the same thing for the same plant just now, or wrote it on an order that did not go yet.
 * Ordered on purpose, it goes with a tick.
 */
export const JUST_ORDERED = 'JUST_ORDERED'
/** "Just now": as long as a window may have stood open while somebody else ordered. */
export const JUST_ORDERED_MINUTES = 60

export interface JustOrdered {
  /** Which thing it is: the lines of one thing are said once. */
  readonly key: string
  /** The order its line stands on: two lines of one order are one order. */
  readonly orderId: string
  /** The thing as the window names it ("Zip black, 60 cm"). */
  readonly thing: string
  readonly quantity: string
  readonly uom: string
  /** The colleague; null: their name is not known any more. */
  readonly by: string | null
  /** The order, for who may open it; null: not this person's to read. */
  readonly number: string | null
  /** It is written and did not go to the supplier yet. */
  readonly draft: boolean
  readonly minutes: number
}

const amount = (entry: JustOrdered, language: 'en' | 'it'): string => `${formatQuantity(entry.quantity, language)} ${uomText(entry.uom, language)}`
const number = (entry: JustOrdered): string => (entry.number ? ` (${entry.number})` : '')

function sentence(entry: JustOrdered, more: number, language: 'en' | 'it'): string {
  if (language === 'it') {
    const who = entry.by ?? 'Un collega'
    const when = entry.minutes < 1 ? 'proprio ora' : entry.minutes === 1 ? '1 minuto fa' : `${entry.minutes} minuti fa`
    const rest = more === 0 ? '' : more === 1 ? ', e su un altro ordine' : `, e su altri ${more} ordini`
    return entry.draft ? `${who} ha ${amount(entry, 'it')} di ${entry.thing} su un ordine non ancora partito${number(entry)}${rest}.` : `${who} ha ordinato ${amount(entry, 'it')} di ${entry.thing} ${when}${number(entry)}${rest}.`
  }
  const who = entry.by ?? 'A colleague'
  const when = entry.minutes < 1 ? 'just now' : entry.minutes === 1 ? '1 minute ago' : `${entry.minutes} minutes ago`
  const rest = more === 0 ? '' : more === 1 ? ', and on 1 more order' : `, and on ${more} more orders`
  return entry.draft ? `${who} has ${amount(entry, 'en')} of ${entry.thing} on an order that did not go yet${number(entry)}${rest}.` : `${who} ordered ${amount(entry, 'en')} of ${entry.thing} ${when}${number(entry)}${rest}.`
}

/** The question before the second order, one sentence for each thing (`found`: the newest first); null: nobody ordered it just now. */
export function justOrderedCheck(found: readonly JustOrdered[]): CheckResult | null {
  if (found.length === 0) return null
  const things = [...new Set(found.map((entry) => entry.key))].map((key) => found.filter((entry) => entry.key === key))
  const say = (language: 'en' | 'it'): string => things.map((entries) => sentence(entries[0]!, new Set(entries.map((entry) => entry.orderId)).size - 1, language)).join(' ')
  const said = { en: `${say('en')} If you order it too, it comes twice.`, it: `${say('it')} Se la ordini anche tu, arriva due volte.` }
  return { code: JUST_ORDERED, words: said.en, said, overridable: true }
}
