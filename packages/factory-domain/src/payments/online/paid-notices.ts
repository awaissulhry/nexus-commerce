import { customerNumberOf } from '../../sales/customer-numbers'
import { bankWords, depositCode } from '../../sales/deposits/deposits'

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
 * What to write when a customer pays a deposit from the portal: "Deposit order 14 D48213907", or its PO. No answer of the portal holds a number
 * of the office's series, so here the order is named in the customer's own words; the code of the deposit is the one that its page and its mails
 * ask for (sales/deposits depositReference), and the bank matching finds it.
 */
export function portalDepositReference(requestId: string, order: NamedOrder, locale: 'it' | 'en'): string {
  const own = orderReference(order, locale)
  return [locale === 'it' ? 'Acconto' : 'Deposit', own.charAt(0).toLowerCase() + own.slice(1), depositCode(requestId)].filter((part) => part !== '').join(' ')
}

/** What to write when a customer pays what is left of an order: the order in its own words, then the papers it pays (three at most; the bank cuts a long text). */
export const orderTransferReference = (order: NamedOrder, papers: readonly string[], locale: 'it' | 'en'): string => [orderReference(order, locale), ...papers.slice(0, 3)].filter((part) => part !== '').join(' ')
