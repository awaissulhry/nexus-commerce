import type { CheckResult } from '../../core/overrides'
import { formatQuantity } from '../../documents/format'
import { uomText } from '../document'

/**
 * Two buyers at the same moment, each with a thing that is not on the list "To buy" (a thing of the list is ordered once: its line closes).
 * The second press is asked once: a colleague ordered the same thing for the same plant just now. Ordered on purpose, it goes with a tick.
 */
export const JUST_ORDERED = 'JUST_ORDERED'
/** "Just now": as long as a window may have stood open while somebody else ordered. */
export const JUST_ORDERED_MINUTES = 60

export interface JustOrdered {
  /** The thing as the window names it ("Zip black, 60 cm"). */
  readonly thing: string
  readonly quantity: string
  readonly uom: string
  /** The colleague; null: their name is not known any more. */
  readonly by: string | null
  /** The order, for who may open it; null: not this person's to read. */
  readonly number: string | null
  readonly minutes: number
}

const amount = (entry: JustOrdered, language: 'en' | 'it'): string => `${formatQuantity(entry.quantity, language)} ${uomText(entry.uom, language)}`

/** The question before the second order; null: nobody ordered it just now. */
export function justOrderedCheck(found: readonly JustOrdered[]): CheckResult | null {
  if (found.length === 0) return null
  const en = found.map((entry) => `${entry.by ?? 'A colleague'} ordered ${amount(entry, 'en')} of ${entry.thing} ${entry.minutes < 1 ? 'just now' : entry.minutes === 1 ? '1 minute ago' : `${entry.minutes} minutes ago`}${entry.number ? ` (${entry.number})` : ''}.`)
  const it = found.map((entry) => `${entry.by ?? 'Un collega'} ha ordinato ${amount(entry, 'it')} di ${entry.thing} ${entry.minutes < 1 ? 'proprio ora' : entry.minutes === 1 ? '1 minuto fa' : `${entry.minutes} minuti fa`}${entry.number ? ` (${entry.number})` : ''}.`)
  const said = { en: `${en.join(' ')} If you order it too, it comes twice.`, it: `${it.join(' ')} Se la ordini anche tu, arriva due volte.` }
  return { code: JUST_ORDERED, words: said.en, said, overridable: true }
}
