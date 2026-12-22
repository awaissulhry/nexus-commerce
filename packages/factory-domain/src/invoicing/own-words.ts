import { formatDate } from '../documents/format'
import type { DocumentLanguage } from '../documents/model'

/**
 * The sentences the app itself writes on an invoice (the line of a deposit, the freight, what kind of invoice it is) are kept in Italian,
 * as the e-invoice carries them. On a paper in another language they are said in that language; words a person typed stay as they are.
 */
const day = (value: string): string => formatDate(value.split('/').reverse().join('-'), 'en')
const DAY = String.raw`(\d{2}/\d{2}/\d{4})`
const SENTENCES: readonly { readonly it: RegExp; readonly en: (...parts: string[]) => string }[] = [
  { it: new RegExp(`^Acconto( [\\d.,]+%)? sul vostro ordine(?: n\\.)?(?: (.+))? del ${DAY}$`), en: (pct, order, on) => `Deposit${pct} on your order${order ? ` ${order}` : ''} of ${day(on!)}` },
  { it: /^Acconto( [\d.,]+%)? su offerta accettata$/, en: (pct) => `Deposit${pct} on your accepted quotation` },
  { it: new RegExp(`^Fattura di acconto: pagamento ricevuto il ${DAY} \\((art\\. [^)]+)\\)`), en: (on, law) => `Deposit invoice: payment received on ${day(on!)} (${law})` },
  { it: /^Fattura differita \((art\. [^)]+)\)/, en: (law) => `Deferred invoice (${law})` },
  { it: /^Fattura immediata: merce spedita senza DDT \(spedizione ([^)]+)\)/, en: (shipment) => `Immediate invoice: goods sent without a transport document (shipment ${shipment})` },
  { it: new RegExp(`^Fattura immediata: merce spedita con DDT n\\. (.+) del ${DAY} \\(spedizione ([^)]+)\\)`), en: (number, on, shipment) => `Immediate invoice: goods sent with transport document ${number} of ${day(on!)} (shipment ${shipment})` },
  { it: new RegExp(`^Spese di trasporto DDT n\\. (.+) del ${DAY}$`), en: (number, on) => `Freight, transport document ${number} of ${day(on!)}` },
  { it: /^Spese di trasporto spedizione (.+)$/, en: (shipment) => `Freight, shipment ${shipment}` },
]

export function ownWordsIn(text: string, language: DocumentLanguage): string {
  if (language === 'it') return text
  for (const { it, en } of SENTENCES) if (it.test(text)) return text.replace(it, (_all, ...groups) => en(...groups.slice(0, -2).map((part) => (typeof part === 'string' ? part : ''))))
  return text
}
