import type { ColumnKey } from '../layouts'
import type { DocumentLanguage } from '../model'

/**
 * The words a look prints where the old layout has longer ones (documents/i18n.ts keeps the legal wording: the notices, the
 * company's register lines, the delivery note's transport): short names a customer reads at once. Italian and English.
 */
export interface LookWords {
  readonly columns: Readonly<Partial<Record<ColumnKey, string>>>
  /** The quantity's name when a line is not counted in pieces. */
  readonly amountOf: string
  readonly invoiceTo: string
  readonly creditNoteTo: string
  readonly goodsTo: string
  readonly payBy: string
  readonly total: string
  readonly allPieces: string
  readonly order: (number: string) => string
  readonly deliveryNote: (number: string) => string
  readonly lessDiscount: (percent: string) => string
}

export const LOOK_WORDS: Readonly<Record<DocumentLanguage, LookWords>> = Object.freeze({
  it: {
    columns: { no: 'N.', description: 'Articolo', size: 'Taglia', quantity: 'Pezzi', unitPrice: 'Prezzo', discount: 'Sconto', vat: 'IVA', amount: 'Importo', colour: 'Colore', ddt: 'DDT', hs: 'Codice doganale' },
    amountOf: 'Q.tà',
    invoiceTo: 'Fattura a',
    creditNoteTo: 'Nota di credito a',
    goodsTo: 'Merce spedita a',
    payBy: 'Da pagare entro',
    total: 'Totale',
    allPieces: 'Tutti i pezzi',
    order: (number) => `Totale ordine ${number}`,
    deliveryNote: (number) => `Totale DDT ${number}`,
    lessDiscount: (percent) => `-${percent}`,
  },
  en: {
    columns: { no: 'No.', description: 'What', size: 'Size', quantity: 'Pieces', unitPrice: 'Price', discount: 'Discount', vat: 'VAT', amount: 'Amount', colour: 'Colour', ddt: 'Delivery note', hs: 'Customs code' },
    amountOf: 'Quantity',
    invoiceTo: 'Invoice to',
    creditNoteTo: 'Credit note to',
    goodsTo: 'Goods sent to',
    payBy: 'Pay by',
    total: 'Total',
    allPieces: 'All pieces',
    order: (number) => `Total of order ${number}`,
    deliveryNote: (number) => `Total of delivery note ${number}`,
    lessDiscount: (percent) => `-${percent}`,
  },
})

/** Units that count pieces: beside them no unit is printed when the sheet has no unit column. */
const PIECES = ['PCS', 'PC', 'PZ', 'N.', 'NO.', 'NR', 'N', 'PEZZI', 'PIECES']
export const isPieceUnit = (uom: string): boolean => PIECES.includes(uom.trim().toUpperCase())
