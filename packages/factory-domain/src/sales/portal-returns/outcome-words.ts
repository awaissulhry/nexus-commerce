import type { ReturnDisposition } from '../returns/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * What a decided piece of a return gives the customer, in their words (never the internal cause, a stock move or an amount). Kept apart from
 * ./rules.ts: the bell and the mails say it too (portal/notifications/messages.ts), and a browser reads that file.
 */
export const DISPOSITION_WORDS: Readonly<Record<ReturnDisposition, { readonly it: string; readonly en: string }>> = Object.freeze({
  REPAIR: { en: 'We repair it and send it back', it: 'Lo ripariamo e ve lo rispediamo' },
  REMAKE: { en: 'We make it again', it: 'Lo rifacciamo' },
  REPLACE: { en: 'A replacement', it: 'Una sostituzione' },
  CREDIT_ONLY: { en: 'A credit note', it: 'Una nota di credito' },
  RETURN_UNCHANGED: { en: 'Sent back to you as it came', it: 'Vi viene rispedito com’è arrivato' },
  SCRAP: { en: 'Not sent back', it: 'Non viene rispedito' },
  // B-W2b-346 (SAL-351).
  SIZE_EXCHANGE: { en: 'The same garment in another size', it: 'Lo stesso capo in un’altra taglia' },
  // They did not order it: a garment of ours that came back with their goods.
  OURS: { en: 'It is ours: it stays with us, you owe nothing', it: 'È nostro: resta da noi, non dovete nulla' },
})

const isDisposition = (value: unknown): value is ReturnDisposition => typeof value === 'string' && Object.hasOwn(DISPOSITION_WORDS, value)
const sizesIn = (value: unknown): string[] => [...new Set(Array.isArray(value) ? value : [])].filter((size): size is string => typeof size === 'string' && size.trim() !== '')

/** The same, naming the size of an exchange ("The same garment in size 54"). */
export function dispositionWordsOf(disposition: ReturnDisposition, sizes: unknown = []): { readonly it: string; readonly en: string } {
  const named = sizesIn(sizes)
  return disposition === 'SIZE_EXCHANGE' && named.length > 0 ? { en: `The same garment in size ${sizeShown(named.join(', '), 'en')}`, it: `Lo stesso capo in taglia ${sizeShown(named.join(', '), 'it')}` } : DISPOSITION_WORDS[disposition]
}

/** Only the first letter gets small: a size keeps its own letters ("in size XL"). */
const inside = (words: string): string => `${words.charAt(0).toLowerCase()}${words.slice(1)}`

/** "we repair it and send it back; a credit note": each kind of answer once, as the pieces are listed. Anything unknown is left out. */
export function returnOutcomeWords(outcomes: unknown, locale: 'it' | 'en', sizes: unknown = []): string {
  const known = [...new Set(Array.isArray(outcomes) ? outcomes : [])].filter(isDisposition)
  if (known.length === 0) return locale === 'it' ? 'la pagina dice il risultato' : 'its page says the result'
  return known.map((one) => inside(dispositionWordsOf(one, sizes)[locale])).join('; ')
}
