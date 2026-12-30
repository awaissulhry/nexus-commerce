import { FINISH_REASON_WORDS } from '../returns-outcomes/rules'

/**
 * Why a return is over is kept in it as one text (`statusReason`): what a person typed, or, where nobody typed, a sentence of the app in English. The record
 * stays as it was written; here its reader gets the app's own sentences in their language, and what a person typed as they typed it.
 */

const BY_CUSTOMER = { en: 'Cancelled by the customer', it: 'Annullato dal cliente' } as const

/** What the return keeps when the customer takes it back in the portal; `typed`: their words, if any. */
export const cancelledByCustomer = (typed: string): string => `${BY_CUSTOMER.en}${typed ? `: ${typed}` : '.'}`

/** Why the return is over, for a reader of this language. */
export function returnReasonIn(text: string, locale: string): string {
  if (locale !== 'it') return text
  if (text === cancelledByCustomer('')) return `${BY_CUSTOMER.it}.`
  if (text.startsWith(`${BY_CUSTOMER.en}: `)) return `${BY_CUSTOMER.it}${text.slice(BY_CUSTOMER.en.length)}`
  return Object.values(FINISH_REASON_WORDS).find((words) => words.en === text)?.it ?? text
}
