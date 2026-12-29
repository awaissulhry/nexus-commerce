import type { BusinessDate } from '../../core/time'
import { formatQuantity } from '../../documents/format'
import type { DocumentLanguage } from '../../documents/model'
import { uomText } from '../../purchasing/document'
import { Dec, parseDecimal } from '../../tax/decimal'
import { QUANTITY_SCALE } from '../ledger/moves'
import type { DiscrepancyKind } from '../receipts/discrepancies'

/**
 * "IT CAME…": one press puts a delivery in stock. The numbers stand there as ordered and the person types only what is different; each
 * material goes to its usual place; what is not good goes on hold and the supplier is told in the same press.
 *
 *   notGood   a part of a line that can not be used: broken, the wrong thing, the wrong colour, something else. It is in the house (it
 *             counts as received, the supplier's word is still due) but on hold: nobody can take it for an order
 *   missing   less came than is still due. Nothing is on hold; the order stays open for it
 *   tells     MAIL the app writes to the supplier after the seconds of the Undo, OUTSIDE the person told them already, LATER nobody yet
 *
 * What the supplier reads is in its language when we have words for it (Italian), else English, and the page shows it before the press, so
 * it composes the same text from here. It names our order, their paper, the things and what is wrong with them: never a price, a customer,
 * a customer's order or another supplier. Pure.
 */

export const NOT_GOOD_FAULTS = ['BROKEN', 'WRONG_THING', 'WRONG_COLOUR', 'OTHER'] as const
export type NotGoodFault = (typeof NOT_GOOD_FAULTS)[number]

/** The fault as the delivery's record keeps it. */
export const DISCREPANCY_OF: Readonly<Record<NotGoodFault, DiscrepancyKind>> = Object.freeze({ BROKEN: 'DAMAGED', WRONG_THING: 'WRONG_ITEM', WRONG_COLOUR: 'WRONG_COLOUR', OTHER: 'OTHER' })
/** The bad delivery's own reason (the CLAIM list): one word for all its lines. */
export function claimReasonFor(faults: readonly NotGoodFault[]): 'QUALITY' | 'WRONG_ITEM' {
  return faults.length > 0 && faults.every((fault) => fault === 'WRONG_THING' || fault === 'WRONG_COLOUR') ? 'WRONG_ITEM' : 'QUALITY'
}

export const DELIVERY_TELLS = ['MAIL', 'OUTSIDE', 'LATER'] as const
export type DeliveryTell = (typeof DELIVERY_TELLS)[number]

/** What we ask for the bad pieces. */
export const DELIVERY_ASKS = ['REPLACEMENT', 'CREDIT'] as const
export type DeliveryAsk = (typeof DELIVERY_ASKS)[number]

export const DELIVERY_LIMITS = Object.freeze({ lines: 100, word: 500, photos: 5, hides: 300, photoWaitMs: 60_000 })

// ---- the numbers ---------------------------------------------------------------------------------------------------------------

/** The good and the bad part of what came; null: the bad part is not between nothing and all of it. */
export function goodAndBad(came: string, bad: string | null): { readonly good: string; readonly bad: string } | null {
  const all = parseDecimal(came)
  const part = bad === null ? new Dec(0) : parseDecimal(bad)
  if (all === null || part === null || !all.gt(0) || part.lt(0) || part.gt(all)) return null
  return { good: all.minus(part).toFixed(QUANTITY_SCALE), bad: part.toFixed(QUANTITY_SCALE) }
}

/**
 * "Only the sum": so many hides of so much together, nobody measured each. Every hide gets the same share, the last one the rest, so the
 * sum is right to the last figure; each hide is measured when it is used. Null: not a sum of at least that many smallest parts.
 */
export function sharesOf(sum: string, hides: number, most: number = DELIVERY_LIMITS.hides): string[] | null {
  const all = parseDecimal(sum)
  if (all === null || !Number.isInteger(hides) || hides < 1 || hides > most) return null
  const share = all.dividedBy(hides).toDecimalPlaces(2, Dec.ROUND_DOWN)
  if (!share.gt(0)) return null
  return Array.from({ length: hides }, (_, index) => (index < hides - 1 ? share : all.minus(share.times(hides - 1))).toFixed(QUANTITY_SCALE))
}
/** What a hide of a sum says about itself (its own record: our office reads it). */
export const SUM_NOTE = 'Area is its share of the sum of the delivery, not measured.'

/**
 * A supplier's list of hides as text (a file, or pasted), one hide in a line: its area is the last number with a comma or a point (else
 * the last number), its own number stands before it, a letter A to D is its quality. A heading, a total and a line without a number are
 * left out and counted, so the person sees that the list was read to its end.
 */
export interface ListedHide {
  readonly supplierCode: string | null
  readonly area: string
  readonly grade: string | null
}
export function hidesOfText(text: string): { readonly hides: ListedHide[]; readonly skipped: number } {
  const hides: ListedHide[] = []
  let skipped = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const cells = line.trim().split(/[\t;|]+|\s{2,}|\s+/).map((cell) => cell.trim()).filter((cell) => cell !== '')
    const isTotal = /^(tot|sum|somma|total)/i.test(cells[0] ?? '')
    const numbers = cells.map((cell, index) => ({ index, value: /^\d{1,6}([.,]\d{1,4})?$/.test(cell) ? cell.replace(',', '.') : null })).filter((cell): cell is { index: number; value: string } => cell.value !== null)
    const area = numbers.filter((cell) => cell.value.includes('.')).at(-1) ?? numbers.at(-1)
    if (isTotal || !area || !new Dec(area.value).gt(0)) {
      skipped++
      continue
    }
    const grade = cells.find((cell, index) => index !== area.index && /^[A-Da-d]$/.test(cell))
    const own = cells.find((cell, index) => index !== area.index && index < area.index && /\d/.test(cell))
    hides.push({ supplierCode: own ?? null, area: area.value, grade: grade ? grade.toUpperCase() : null })
  }
  return { hides, skipped }
}

// ---- when it comes ---------------------------------------------------------------------------------------------------------------

export type DeliveryWhen = 'LATE' | 'TODAY' | 'NEXT'
export const deliveryWhen = (day: BusinessDate | null, today: BusinessDate): DeliveryWhen => (day === null || day > today ? 'NEXT' : day === today ? 'TODAY' : 'LATE')

// ---- what the supplier reads -----------------------------------------------------------------------------------------------------

export interface TroubleLine {
  readonly name: string
  readonly colour: string | null
  /** The supplier's own number for it. */
  readonly code: string | null
  readonly quantity: string
  readonly uom: string
}
export interface NotGoodLine extends TroubleLine {
  readonly fault: NotGoodFault
  /** The person's own word on it. */
  readonly word: string | null
}
export interface TroubleWords {
  readonly language: DocumentLanguage
  readonly orderNumber: string
  /** The number of their own paper. */
  readonly paper: string | null
  readonly notGood: readonly NotGoodLine[]
  readonly missing: readonly TroubleLine[]
  readonly ask: DeliveryAsk
  /** The person's own word at the end. */
  readonly word: string | null
}

const WORDS = {
  it: {
    came: (order: string, paper: string) => `la vostra consegna${paper} per il nostro ordine ${order} è arrivata. Purtroppo non va tutto bene.`,
    paper: (paper: string) => ` (vostro documento ${paper})`,
    notGood: 'Non possiamo usare:',
    missing: 'Manca:',
    open: "L'ordine resta aperto per quello che manca. Quando arriva?",
    fault: { BROKEN: 'rotto o difettoso', WRONG_THING: 'non è quello che abbiamo ordinato', WRONG_COLOUR: 'colore sbagliato', OTHER: 'non va bene' },
    ask: { REPLACEMENT: 'Vi chiediamo di mandarci pezzi nuovi.', CREDIT: 'Vi chiediamo una nota di credito.' },
    answer: 'Vi preghiamo di rispondere a questo messaggio.',
    code: (code: string) => `cod. ${code}`,
  },
  en: {
    came: (order: string, paper: string) => `your delivery${paper} for our order ${order} arrived. Not everything is right.`,
    paper: (paper: string) => ` (your paper ${paper})`,
    notGood: 'We can not use:',
    missing: 'Missing:',
    open: 'The order stays open for what is missing. When does it come?',
    fault: { BROKEN: 'broken or faulty', WRONG_THING: 'not what we ordered', WRONG_COLOUR: 'wrong colour', OTHER: 'not good' },
    ask: { REPLACEMENT: 'Please send us new ones.', CREDIT: 'Please send us a credit note.' },
    answer: 'Please answer this message.',
    code: (code: string) => `code ${code}`,
  },
} as const

const thing = (line: TroubleLine, language: DocumentLanguage): string =>
  `${formatQuantity(line.quantity, language)} ${uomText(line.uom, language)} ${[line.name, line.colour].filter(Boolean).join(', ')}${line.code ? ` (${WORDS[language].code(line.code)})` : ''}`

/** The body of the message between the greeting and the closing (both come with the mail). Null: nothing is wrong, nobody is written to. */
export function troubleText(input: TroubleWords): string | null {
  if (input.notGood.length === 0 && input.missing.length === 0) return null
  const words = WORDS[input.language]
  const bad = input.notGood.map((line) => `- ${thing(line, input.language)}: ${words.fault[line.fault]}${line.word?.trim() ? `. ${line.word.trim()}` : ''}`)
  const missing = input.missing.map((line) => `- ${thing(line, input.language)}`)
  return [
    words.came(input.orderNumber, input.paper?.trim() ? words.paper(input.paper.trim()) : ''),
    ...(bad.length > 0 ? [[words.notGood, ...bad].join('\n'), words.ask[input.ask]] : []),
    ...(missing.length > 0 ? [[words.missing, ...missing].join('\n'), words.open] : []),
    ...(input.word?.trim() ? [input.word.trim()] : []),
    words.answer,
  ].join('\n\n')
}
