import type { Locale } from '../email/rules'

/**
 * How a delivery is named to its customer, in a mail, on a page or on a paper that is theirs: by its delivery note, a legal number that
 * they hold in their hands, and by the order as they count it (their purchase order, else their own number, "#12"). Never by the
 * office's series: every customer shares it, so it would say how much we ship to the others. Without a note and without a number of
 * its own a delivery is "your delivery", and nothing is said in brackets.
 */
export interface DeliveryName {
  /** The delivery note that travels with it; null: none yet, or none needed. */
  readonly noteNumber: string | null
  /** The order, or the orders, as the customer names them (sales/customer-numbers customerOrderRefOf). */
  readonly orderRef: string | null
}

const WORDS = {
  it: { note: (number: string) => `DDT ${number}`, order: (ref: string) => `vostro ordine ${ref}` },
  en: { note: (number: string) => `delivery note ${number}`, order: (ref: string) => `your order ${ref}` },
} as const

/** " (delivery note 148/2026, your order #12)": what stands behind "your delivery"; empty when nothing is known. */
export function deliveryInBrackets(name: DeliveryName, locale: Locale): string {
  const parts = [name.noteNumber ? WORDS[locale].note(name.noteNumber) : null, name.orderRef ? WORDS[locale].order(name.orderRef) : null].filter((part) => part !== null)
  return parts.length > 0 ? ` (${parts.join(', ')})` : ''
}

/** The one number a short place has room for: the note, else the order; null: none. */
export const deliveryNumber = (name: DeliveryName): string | null => name.noteNumber ?? name.orderRef

/** The office's own series in a text (tests of what a customer reads): the first one found, or null. */
export const ourSeriesIn = (text: string): string | null => /\b(?:SEED-)?(?:SO|SH|QT|RQ|SR|INQ|RMA|CMP|REP|SVC|WO)-[A-Z0-9][A-Z0-9-]*/.exec(text)?.[0] ?? null
