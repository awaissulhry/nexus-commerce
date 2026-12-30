import { CHECK_CODES, type CheckCode, type StoredCheck } from '../checks'
import { businessDate } from '../../core/time'
import { monthLabel, type Month, type PeriodLanguage } from '../periods'

/**
 * What is still open in a month the accountant holds, in the office's own words. A check that fails does not stop an export: a person explains it "in
 * words the accountant reads" (AccountingExport.checks). These are those words, beside the month on the accountant's page and in the zip of the period.
 * The batch's own note stays inside: nobody was told that the accountant reads it.
 *
 * A word is as old as its export, and an export is only made when a document changed: a point may be closed long before the next one. So each word says
 * its day. That the month was not over is no news once it is. Pure.
 */

export interface OpenPoint {
  readonly code: CheckCode
  readonly count: number
  readonly explanation: string
  /** The export it was written for, and when that was made (an ISO instant). */
  readonly number: string
  readonly writtenAt: string
}

/** The points still open after these exports of one month, oldest first: of each check the newest word counts, and one that passes since is closed. */
export function openPoints(batches: readonly { readonly number: string; readonly exportedAt: string; readonly checks: readonly StoredCheck[] }[], /** the month is over by now */ over: boolean): OpenPoint[] {
  const newest = new Map<CheckCode, OpenPoint | null>()
  for (const batch of batches) {
    for (const check of batch.checks) newest.set(check.code, check.passed || !check.explanation?.trim() ? null : { code: check.code, count: check.count, explanation: check.explanation.trim(), number: batch.number, writtenAt: batch.exportedAt })
  }
  return CHECK_CODES.flatMap((code) => (over && code === 'PERIOD_ENDED' ? [] : (newest.get(code) ?? [])))
}

type Words = readonly [one: string, many: string]
const WORDS: Readonly<Record<CheckCode, Readonly<Record<PeriodLanguage, Words>>>> = Object.freeze({
  PERIOD_ENDED: { en: ['The month was not over yet', 'The month was not over yet'], it: ['Il mese non era ancora finito', 'Il mese non era ancora finito'] },
  SHIPMENTS_INVOICED: { en: ['# delivery without its invoice', '# deliveries without their invoice'], it: ['# consegna senza la sua fattura', '# consegne senza la loro fattura'] },
  NO_INVOICE_REJECTED: { en: ['# invoice rejected by the SDI', '# invoices rejected by the SDI'], it: ['# fattura scartata dallo SDI', '# fatture scartate dallo SDI'] },
  INVOICES_AT_TAX_OFFICE: { en: ['# invoice did not go to the tax office', '# invoices did not go to the tax office'], it: ['# fattura non inviata all’Agenzia delle Entrate', '# fatture non inviate all’Agenzia delle Entrate'] },
  INVOICE_NUMBERS_WHOLE: { en: ['# invoice number that nobody used', '# invoice numbers that nobody used'], it: ['# numero di fattura mai usato', '# numeri di fattura mai usati'] },
  SUPPLIER_INVOICES_LOOKED_AT: { en: ['# supplier invoice nobody looked at yet', '# supplier invoices nobody looked at yet'], it: ['# fattura fornitore ancora da guardare', '# fatture fornitori ancora da guardare'] },
  SELF_INVOICES_MADE: { en: ['# bill from abroad without its Italian document', '# bills from abroad without their Italian document'], it: ['# fattura dall’estero senza la sua integrazione', '# fatture dall’estero senza la loro integrazione'] },
  PAYMENTS_PLACED: { en: ['# payment not matched to what it pays', '# payments not matched to what they pay'], it: ['# incasso non abbinato a ciò che paga', '# incassi non abbinati a ciò che pagano'] },
  PLACEMENTS_WITHIN_PAYMENTS: { en: ['# payment matched beyond its amount', '# payments matched beyond their amount'], it: ['# incasso abbinato oltre il suo importo', '# incassi abbinati oltre il loro importo'] },
  TOTALS_EQUAL_ROWS: { en: ['# invoice whose total is not the sum of its rows', '# invoices whose totals are not the sum of their rows'], it: ['# fattura con un totale diverso dalla somma delle righe', '# fatture con totali diversi dalla somma delle righe'] },
  INTRASTAT_COMPLETE: { en: ['# thing missing for Intrastat', '# things missing for Intrastat'], it: ['# dato mancante per l’Intrastat', '# dati mancanti per l’Intrastat'] },
  YEAR_END_SIGNED_OFF: { en: ['# year-end inventory not signed off', '# year-end inventories not signed off'], it: ['# inventario di fine anno non firmato', '# inventari di fine anno non firmati'] },
  STOCK_VALUED: { en: ['# stock move without its value', '# stock moves without their value'], it: ['# movimento di magazzino senza valore', '# movimenti di magazzino senza valore'] },
  WORK_ORDERS_CLOSED: { en: ['# work order not closed', '# work orders not closed'], it: ['# ordine di lavoro non chiuso', '# ordini di lavoro non chiusi'] },
  MAPPING_COMPLETE: { en: ['# item without an account', '# items without an account'], it: ['# voce senza un conto', '# voci senza un conto'] },
  ENTRIES_BALANCE: { en: ['# entry that does not balance', '# entries that do not balance'], it: ['# scrittura che non quadra', '# scritture che non quadrano'] },
})

/** What is open, as a heading: "2 deliveries without their invoice". An older export kept no count: then it is said without a number. */
export function openPointWords(point: Pick<OpenPoint, 'code' | 'count'>, language: PeriodLanguage): string {
  const [one, many] = WORDS[point.code][language]
  if (point.count > 0) return (point.count === 1 ? one : many).replace('#', String(point.count))
  const bare = many.replace(/^# /, '')
  return `${bare.charAt(0).toUpperCase()}${bare.slice(1)}`
}

const FILE = {
  en: { name: 'what-was-open.txt', title: (company: string) => `What was open when it was handed over, in the words of ${company}` },
  it: { name: 'cosa-era-aperto.txt', title: (company: string) => `Che cosa era aperto quando il mese è stato consegnato, nelle parole di ${company}` },
} as const

/** The day a word was written, as the accountant's page writes days (31/10/2026). */
const dayOf = (at: string, timeZone: string): string => businessDate(new Date(at), timeZone).split('-').reverse().join('/')

/** The same words as a text file of the period's zip, or null: nothing is open. */
export function openPointsFile(months: readonly { readonly month: Month; readonly points: readonly OpenPoint[] }[], from: { readonly company: string; /** Its clock: the day a word was written. */ readonly timeZone: string }, language: PeriodLanguage): { readonly name: string; readonly text: string } | null {
  const open = months.filter((entry) => entry.points.length > 0)
  if (open.length === 0) return null
  const lines = open.flatMap((entry) => ['', monthLabel(entry.month, language), ...entry.points.flatMap((point) => [`- ${openPointWords(point, language)} (${point.number}, ${dayOf(point.writtenAt, from.timeZone)})`, ...point.explanation.split(/\r?\n/).map((line) => `  ${line}`)])])
  return { name: FILE[language].name, text: `\uFEFF${[FILE[language].title(from.company), ...lines].join('\r\n')}\r\n` }
}
