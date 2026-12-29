import { parseDecimal } from '../tax/decimal'
import type { DocumentLanguage, DocumentLine } from './model'
import { TO_MEASURE_SIZE } from '../product/styles/to-measure'
import { unitShort } from '../product/units/words'
import { sizeShown } from '../product/sizes/shown'

/**
 * What a company outside Italy prints in words, in the language of its paper: its units ("pieces", never the Italian code "PZ") and the
 * size of a garment ("size 52", "made to measure"). A line keeps codes and the bare size, so the words follow the language of the paper,
 * also when it is changed on the draft.
 */
const WORDS = Object.freeze({
  en: { size: 'size', madeToMeasure: 'made to measure', tax: 'Tax', noTax: 'Total without tax', swift: 'SWIFT / BIC', account: 'Account number', paid: 'Deposit paid', kept: 'Deposit paid, kept for your next invoice', over: 'Deposit paid, more than this order asks', notHere: 'Deposit paid, not on this invoice', toPay: 'Still to pay' },
  it: { size: 'taglia', madeToMeasure: 'su misura', tax: 'Imposta', noTax: 'Totale senza imposta', swift: 'SWIFT / BIC', account: 'Conto n.', paid: 'Acconto pagato', kept: 'Acconto pagato, tenuto per la prossima fattura', over: 'Acconto pagato, più di quanto chiede l’ordine', notHere: 'Acconto pagato, non su questa fattura', toPay: 'Resta da pagare' },
} as const satisfies Readonly<Record<DocumentLanguage, Readonly<Record<string, string>>>>)
export const abroadWords = (language: DocumentLanguage) => WORDS[language]

/** The unit codes the app writes, in words: one, several. Any other unit as every page says it (product/units/words); one nobody knows as it was typed. */
const UNITS: readonly { readonly codes: readonly string[]; readonly en: readonly [string, string]; readonly it: readonly [string, string] }[] = [
  { codes: ['PCS', 'PC', 'PZ', 'N.', 'NO.', 'NR', 'N', 'PEZZI', 'PIECES'], en: ['piece', 'pieces'], it: ['pezzo', 'pezzi'] },
  { codes: ['PA', 'PR', 'PAIA', 'PAIRS'], en: ['pair', 'pairs'], it: ['paio', 'paia'] },
  { codes: ['MT', 'M', 'MTR'], en: ['m', 'm'], it: ['m', 'm'] },
  { codes: ['MQ', 'M2', 'MTK'], en: ['m²', 'm²'], it: ['m²', 'm²'] },
  { codes: ['KG', 'KGM'], en: ['kg', 'kg'], it: ['kg', 'kg'] },
]
export function unitInWords(uom: string, quantity: string, language: DocumentLanguage): string {
  const unit = UNITS.find((entry) => entry.codes.includes(uom.trim().toUpperCase()))
  return unit ? unit[language][parseDecimal(quantity)?.eq(1) ? 0 : 1] : unitShort(uom, language, quantity)
}

/** The size of a line in words ("size 52", "made to measure"); null: it has none. */
export function sizeInWords(line: Pick<DocumentLine, 'size' | 'madeToMeasure'>, language: DocumentLanguage): string | null {
  if (line.madeToMeasure === true || line.size?.trim() === TO_MEASURE_SIZE) return WORDS[language].madeToMeasure
  const size = line.size?.trim()
  return size ? `${WORDS[language].size} ${sizeShown(size, language)}` : null
}
