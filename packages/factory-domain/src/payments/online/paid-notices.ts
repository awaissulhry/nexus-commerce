import { customerNumberOf } from '../../sales/customer-numbers'
import { bankWords } from '../../sales/deposits/deposits'

/**
 * "I paid it": a customer ticks what it paid at its bank and tells the factory, one notice for each paper; nothing owed changes by it. While
 * nobody answered, it takes it back. Pure: what may be told, and the words a refusal says.
 */
export const PAID_MAX = 50

export const PAID_WORDS = Object.freeze({
  NO_PRICES: { en: 'Prices are not part of your access.', it: 'I prezzi non fanno parte del vostro accesso.' },
  PREVIEW: { en: 'A preview of the portal sends nothing.', it: 'Un’anteprima del portale non invia nulla.' },
  NOT_FOUND: { en: 'This paper was not found among what you have to pay.', it: 'Questo documento non si trova tra quelli da pagare.' },
  TOLD: { en: 'You told the factory already that you paid it.', it: 'Avete già detto alla fabbrica che l’avete pagato.' },
  NO_ORDER: { en: 'This invoice is of no order: write to the factory in the chat that you paid it.', it: 'Questa fattura non è di un ordine: scrivete alla fabbrica nella chat che l’avete pagata.' },
  TWICE: { en: 'Name each paper once.', it: 'Indicate ogni documento una volta sola.' },
  FUTURE: { en: 'The day you paid is today or earlier.', it: 'Il giorno del pagamento è oggi o prima.' },
  ANSWERED: { en: 'The factory answered it already. Read the page again.', it: 'La fabbrica ha già risposto. Rileggete la pagina.' },
} as const)
export type PaidRefusal = keyof typeof PAID_WORDS

/** What is known of one open paper before it is told. */
export interface PaidFacts {
  /** The order it is told on: the notice stands on that order in the office. */
  readonly orderId: string | null
  /** Told already, and nobody said yet that the money is not there. */
  readonly told: boolean
}
export const paidRefusal = (paper: PaidFacts | undefined): PaidRefusal | null => (paper === undefined ? 'NOT_FOUND' : paper.told ? 'TOLD' : paper.orderId === null ? 'NO_ORDER' : null)

type NamedOrder = { readonly customerSeq?: number | null; readonly customerRef?: string | null } | null

/** An order as its customer writes it in a transfer: its PO, else its own number. Never a number of the factory's own series. */
export function orderReference(order: NamedOrder, locale: 'it' | 'en'): string {
  const own = bankWords(order?.customerRef ?? '').slice(0, 35).trim() || (customerNumberOf('ORDER', order?.customerSeq)?.seq.toString() ?? '')
  return own === '' ? '' : locale === 'it' ? `Ordine ${own}` : `Order ${own}`
}

/**
 * What to write when a customer pays what is left of an order: the texts of the papers it pays, each the same as on its own page and in its mail
 * (three at most; the bank cuts a long text). No paper asks for it yet: the order in its customer's words.
 */
export const orderTransferReference = (order: NamedOrder, papers: readonly string[], locale: 'it' | 'en'): string => papers.slice(0, 3).join(' ') || orderReference(order, locale)
