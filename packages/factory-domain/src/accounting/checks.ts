import type { Issue } from '../core/errors'
import type { BusinessDate } from '../core/time'
import type { IntrastatRow, RecordFix } from './intrastat'
import { unplacedOf, vatEntriesOf, type PaymentFacts } from './journals'
import type { AccountingPackage } from './packages'
import { monthLabel, periodEnded, type Period } from './periods'
import type { YearEndCountFacts } from './year-end'

/**
 * The named checks of an accounting export (B-W2a-39; design finance.accounting "2 · Checks": every shipment invoiced ·
 * no invoice rejected at SDI · payments placed · totals equal row sums · placements never exceed payments; "work
 * orders closed" is W2b). Each check passes, or fails with its count, its words and the records that fix it (the
 * design's "Fix links", "Show me"). A failing check does not stop an export: the person explains it in words, and the
 * export keeps how each check stood with its explanation (AccountingExport.checks; the database refuses an EXPORTED
 * batch with a failed check that has no explanation).
 *
 *   PERIOD_ENDED                the month is over (an export of a month still running misses what comes later; a
 *                               re-export brings it)
 *   SHIPMENTS_INVOICED          every DDT of the month's shipped goods is billed by an issued invoice
 *   NO_INVOICE_REJECTED         no invoice of the month is REJECTED by SDI (it counts as never issued until sent again)
 *   INVOICES_AT_TAX_OFFICE      every invoice of the month went to the tax office (from here, or another way: a person or the accountant said so)
 *   INVOICE_NUMBERS_WHOLE       no number is missing between one invoice of ours and the next (the law counts 1, 2, 3 without a hole)
 *   SUPPLIER_INVOICES_LOOKED_AT (purchases journal) somebody said yes or no to every supplier invoice of the month
 *   SELF_INVOICES_MADE          (purchases journal, VAT registers) every bill of the month from abroad without VAT has our own document with the
 *                               Italian VAT, and it went to the tax office; not asked while the accountant makes them
 *   PAYMENTS_PLACED             every payment received in the month is placed on what it pays (or refunded)
 *   PLACEMENTS_WITHIN_PAYMENTS  no payment is placed (or refunded) beyond its amount
 *   TOTALS_EQUAL_ROWS           every invoice's totals are the sums of its VAT summary
 *   INTRASTAT_COMPLETE          (Intrastat) every EU sale row has what the file needs
 *   YEAR_END_SIGNED_OFF         (year-end pack) every site's year-end inventory is signed off, none open
 *   STOCK_VALUED                (year-end pack) every stock move up to the year end has its value
 * B-W2b-408 (the accountant's bridge):
 *   WORK_ORDERS_CLOSED          (cost of goods sold and variances) every work order completed by the month's end has its
 *                               cost close (its variances are in the package only once it is closed)
 *   MAPPING_COMPLETE            (journals switched on) every key the month's entries post has an account in force on the
 *                               document's day (an entry line with no account reaches the accountant blank)
 *   ENTRIES_BALANCE             (journals switched on) every entry's debits equal its credits
 */

export const CHECK_CODES = [
  'PERIOD_ENDED',
  'SHIPMENTS_INVOICED',
  'NO_INVOICE_REJECTED',
  'INVOICES_AT_TAX_OFFICE',
  'INVOICE_NUMBERS_WHOLE',
  'SUPPLIER_INVOICES_LOOKED_AT',
  'SELF_INVOICES_MADE',
  'PAYMENTS_PLACED',
  'PLACEMENTS_WITHIN_PAYMENTS',
  'TOTALS_EQUAL_ROWS',
  'INTRASTAT_COMPLETE',
  'YEAR_END_SIGNED_OFF',
  'STOCK_VALUED',
  // B-W2b-408
  'WORK_ORDERS_CLOSED',
  'MAPPING_COMPLETE',
  'ENTRIES_BALANCE',
] as const
export type CheckCode = (typeof CHECK_CODES)[number]

export const CHECK_TITLES: Readonly<Record<CheckCode, { readonly en: string; readonly it: string }>> = Object.freeze({
  PERIOD_ENDED: { en: 'The month is over', it: 'Il mese è chiuso' },
  SHIPMENTS_INVOICED: { en: 'Every shipment invoiced', it: 'Ogni spedizione fatturata' },
  NO_INVOICE_REJECTED: { en: 'No invoice rejected at SDI', it: 'Nessuna fattura scartata dallo SDI' },
  INVOICES_AT_TAX_OFFICE: { en: 'Every invoice went to the tax office', it: 'Ogni fattura inviata all’Agenzia delle Entrate' },
  INVOICE_NUMBERS_WHOLE: { en: 'No invoice number is missing', it: 'Nessun numero di fattura manca' },
  SUPPLIER_INVOICES_LOOKED_AT: { en: 'Every supplier invoice was looked at', it: 'Ogni fattura dei fornitori è stata guardata' },
  SELF_INVOICES_MADE: { en: 'Every bill from abroad has its Italian document', it: 'Ogni fattura dall’estero ha la sua integrazione' },
  PAYMENTS_PLACED: { en: 'Payments placed', it: 'Incassi abbinati' },
  PLACEMENTS_WITHIN_PAYMENTS: { en: 'Placements never exceed payments', it: 'Abbinamenti entro gli incassi' },
  TOTALS_EQUAL_ROWS: { en: 'Totals equal row sums', it: 'Totali uguali alla somma delle righe' },
  INTRASTAT_COMPLETE: { en: 'Intrastat data complete', it: 'Dati Intrastat completi' },
  YEAR_END_SIGNED_OFF: { en: 'Year-end inventory signed off', it: 'Inventario di fine anno firmato' },
  STOCK_VALUED: { en: 'Every stock move valued', it: 'Ogni movimento di magazzino valorizzato' },
  // B-W2b-408
  WORK_ORDERS_CLOSED: { en: 'Work orders closed', it: 'Ordini di lavoro chiusi' },
  MAPPING_COMPLETE: { en: 'Every account mapped', it: 'Ogni conto mappato' },
  ENTRIES_BALANCE: { en: 'Journal entries balance', it: 'Le scritture quadrano' },
})

/** A record a failing check names (to open and fix). */
export interface CheckFix extends RecordFix {
  readonly number: string | null
}

export interface CheckResult {
  readonly code: CheckCode
  readonly passed: boolean
  /** How many records fail it (0 when passed). */
  readonly count: number
  readonly words: string
  /** The first records that fail it (at most FIX_LIMIT). */
  readonly fixes: readonly CheckFix[]
}

export const FIX_LIMIT = 20
export const MAX_EXPLANATION = 2000

/** The packages whose documents become journal entries with mapped accounts (B-W2b-408). */
export const ENTRY_PACKAGES: readonly AccountingPackage[] = ['SALES_JOURNAL', 'PURCHASES_JOURNAL', 'PAYMENTS', 'COST_OF_SALES']

/** The checks an export of these packages carries, in order (the mapping's two only while the journals are on). */
export function checksFor(packages: readonly AccountingPackage[], journalsOn = false): CheckCode[] {
  const wanted = new Set(packages)
  return CHECK_CODES.filter((code) => {
    if (code === 'INTRASTAT_COMPLETE') return wanted.has('INTRASTAT')
    if (code === 'SUPPLIER_INVOICES_LOOKED_AT') return wanted.has('PURCHASES_JOURNAL')
    if (code === 'SELF_INVOICES_MADE') return wanted.has('PURCHASES_JOURNAL') || wanted.has('VAT_REGISTERS')
    if (code === 'YEAR_END_SIGNED_OFF' || code === 'STOCK_VALUED') return wanted.has('YEAR_END_STOCK')
    if (code === 'WORK_ORDERS_CLOSED') return wanted.has('COST_OF_SALES')
    if (code === 'MAPPING_COMPLETE' || code === 'ENTRIES_BALANCE') return journalsOn && ENTRY_PACKAGES.some((pkg) => wanted.has(pkg))
    return true
  })
}

const result = (code: CheckCode, failing: readonly CheckFix[], passedWords: string, failedWords: (count: number, names: string) => string): CheckResult => {
  const names = failing
    .slice(0, 5)
    .map((fix) => fix.number ?? fix.recordId)
    .join(', ')
  return failing.length === 0
    ? { code, passed: true, count: 0, words: passedWords, fixes: [] }
    : { code, passed: false, count: failing.length, words: failedWords(failing.length, `${names}${failing.length > 5 ? ', …' : ''}`), fixes: failing.slice(0, FIX_LIMIT) }
}

export function periodEndedCheck(period: Period, today: BusinessDate): CheckResult {
  return periodEnded(period, today)
    ? { code: 'PERIOD_ENDED', passed: true, count: 0, words: `${monthLabel(period.month)} is over.`, fixes: [] }
    : {
        code: 'PERIOD_ENDED',
        passed: false,
        count: 1,
        words: `${monthLabel(period.month)} ends on ${period.end}: documents dated after this export reach the accountant in a re-export.`,
        fixes: [],
      }
}

export function shipmentsInvoicedCheck(open: readonly { readonly ddtId: string; readonly number: string }[]): CheckResult {
  return result(
    'SHIPMENTS_INVOICED',
    open.map((ddt) => ({ recordType: 'Ddt', recordId: ddt.ddtId, number: ddt.number, field: null })),
    'Every DDT of the month is billed by an issued invoice.',
    (count, names) => `${count} DDT(s) of the month carry goods no issued invoice bills: ${names}.`,
  )
}

export function rejectedCheck(rejected: readonly { readonly id: string; readonly number: string | null }[]): CheckResult {
  return result(
    'NO_INVOICE_REJECTED',
    rejected.map((invoice) => ({ recordType: 'Invoice', recordId: invoice.id, number: invoice.number, field: null })),
    'No invoice of the month is rejected by SDI.',
    (count, names) => `${count} invoice(s) of the month are rejected by SDI and count as never issued until sent again (corrected, same number and date): ${names}.`,
  )
}

/** Issued, with a number, and nobody gave it to the tax office: for the law it is late, or it is no invoice yet. */
export function atTaxOfficeCheck(unsent: readonly { readonly id: string; readonly number: string | null }[]): CheckResult {
  return result(
    'INVOICES_AT_TAX_OFFICE',
    unsent.map((invoice) => ({ recordType: 'Invoice', recordId: invoice.id, number: invoice.number, field: null })),
    'Every invoice of the month went to the tax office.',
    (count, names) => `${count} invoice(s) of the month did not go to the tax office: ${names}.`,
  )
}

/** A series of our invoice numbers: the values its papers carry, with the day of each. */
export interface NumberRun {
  /** The first number the series gives (a paper booklet, or another program, had those before it). */
  readonly startValue: number
  readonly used: readonly { readonly value: number; readonly invoiceId: string; readonly day: BusinessDate }[]
}
export interface MissingNumber {
  readonly value: number
  /** The invoice with the next number: the hole is seen in its month. */
  readonly next: string
}

/** The numbers missing before the papers of these days: each hole is said once, in the month of the invoice that comes after it. */
export function missingNumbers(run: NumberRun, period: { readonly start: BusinessDate; readonly end: BusinessDate }): MissingNumber[] {
  const missing: MissingNumber[] = []
  let expected = run.startValue
  for (const paper of [...run.used].sort((a, b) => a.value - b.value)) {
    if (paper.day >= period.start && paper.day <= period.end) for (let value = expected; value < paper.value; value += 1) missing.push({ value, next: paper.invoiceId })
    expected = Math.max(expected, paper.value + 1)
  }
  return missing
}

/** The tax office reads them 1, 2, 3: a number nobody used is asked for years later. */
export function numbersWholeCheck(missing: readonly { readonly number: string; readonly nextInvoiceId: string }[]): CheckResult {
  return result(
    'INVOICE_NUMBERS_WHOLE',
    missing.map((hole) => ({ recordType: 'Invoice', recordId: hole.nextInvoiceId, number: hole.number, field: null })),
    'No number is missing between the invoices of the month.',
    (count, names) => `${count} invoice number(s) are missing before the invoices of the month: ${names}. Say why: the accountant and the tax office ask.`,
  )
}

/** Nobody said yes or no to it: its order, its goods and its price are not checked. */
export function supplierInvoicesLookedAtCheck(waiting: readonly { readonly id: string; readonly number: string }[]): CheckResult {
  return result(
    'SUPPLIER_INVOICES_LOOKED_AT',
    waiting.map((invoice) => ({ recordType: 'SupplierInvoice', recordId: invoice.id, number: invoice.number, field: null })),
    'Somebody said yes or no to every supplier invoice of the month.',
    (count, names) => `${count} supplier invoice(s) of the month wait for a yes or a no: ${names}.`,
  )
}

/** Bills from abroad without VAT: until our own document (TD16 to TD19) is at the tax office, the VAT of the month is not whole. */
export function selfInvoicesMadeCheck(missing: readonly { readonly supplierInvoiceId: string; readonly number: string }[]): CheckResult {
  return result(
    'SELF_INVOICES_MADE',
    missing.map((bill) => ({ recordType: 'SupplierInvoice', recordId: bill.supplierInvoiceId, number: bill.number, field: null })),
    'Every bill of the month from abroad has its Italian document, or the accountant makes them.',
    (count, names) => `${count} bill(s) of the month from abroad have no Italian document (TD16 to TD19) at the tax office yet: ${names}.`,
  )
}

export function paymentsPlacedCheck(payments: readonly Pick<PaymentFacts, 'id' | 'reference' | 'amount' | 'placed' | 'refunded'>[]): CheckResult {
  return result(
    'PAYMENTS_PLACED',
    payments.filter((payment) => unplacedOf(payment) > 0).map((payment) => ({ recordType: 'Payment', recordId: payment.id, number: payment.reference, field: null })),
    'Every payment of the month is placed on what it pays.',
    (count, names) => `${count} payment(s) of the month are not wholly placed on invoices or deposits (a credit balance): ${names}.`,
  )
}

export function placementsCheck(payments: readonly Pick<PaymentFacts, 'id' | 'reference' | 'amount' | 'placed' | 'refunded'>[]): CheckResult {
  return result(
    'PLACEMENTS_WITHIN_PAYMENTS',
    payments.filter((payment) => payment.placed + payment.refunded > payment.amount || payment.placed < 0).map((payment) => ({ recordType: 'Payment', recordId: payment.id, number: payment.reference, field: null })),
    'No payment is placed or refunded beyond its amount.',
    (count, names) => `${count} payment(s) are placed or refunded beyond their amount: ${names}.`,
  )
}

export interface TotalsFacts {
  readonly id: string
  readonly number: string
  readonly netTotal: number
  readonly vatTotal: number
  readonly grossTotal: number
  readonly stampDutyAmount: number | null
  readonly vatSummary: unknown
}

/** An invoice's totals are its VAT summary's sums (the gross with or without the stamp duty it names). */
export function totalsAddUp(invoice: TotalsFacts): boolean {
  const entries = vatEntriesOf(invoice.vatSummary)
  const taxable = entries.reduce((sum, entry) => sum + entry.taxable, 0)
  const vat = entries.reduce((sum, entry) => sum + entry.vat, 0)
  const gross = invoice.netTotal + invoice.vatTotal
  return taxable === invoice.netTotal && vat === invoice.vatTotal && (invoice.grossTotal === gross || invoice.grossTotal === gross + (invoice.stampDutyAmount ?? 0))
}

export function totalsCheck(invoices: readonly TotalsFacts[]): CheckResult {
  return result(
    'TOTALS_EQUAL_ROWS',
    invoices.filter((invoice) => !totalsAddUp(invoice)).map((invoice) => ({ recordType: 'Invoice', recordId: invoice.id, number: invoice.number, field: null })),
    "Every invoice's totals are the sums of its VAT summary.",
    (count, names) => `${count} invoice(s) have totals that are not the sums of their VAT summary: ${names}.`,
  )
}

export function intrastatCheck(rows: readonly IntrastatRow[]): CheckResult {
  const failing: CheckFix[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    for (const flag of row.flags) {
      if (flag.severity !== 'BLOCKING') continue
      const fix: CheckFix = flag.fix ? { ...flag.fix, number: flag.fix.recordType === 'Style' ? (row.style?.code ?? null) : flag.fix.recordType === 'Party' ? row.partner.code : row.invoiceNumber } : { recordType: 'Invoice', recordId: row.invoiceId, number: row.invoiceNumber, field: null }
      const key = `${fix.recordType}|${fix.recordId}|${fix.field ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      failing.push(fix)
    }
  }
  return result(
    'INTRASTAT_COMPLETE',
    failing,
    rows.length === 0 ? 'No EU sale in the month.' : 'Every EU sale row has what the Intrastat file needs.',
    (count, names) => `${count} thing(s) the Intrastat file needs are missing (CN code, origin, net mass, VAT ID…): ${names}.`,
  )
}

export function yearEndCheck(input: { readonly counts: readonly YearEndCountFacts[]; readonly sitesWithStock: readonly { readonly siteId: string; readonly code: string }[] }): CheckResult {
  const failing: CheckFix[] = []
  for (const count of input.counts) if (count.status !== 'SIGNED_OFF' && count.status !== 'CANCELLED') failing.push({ recordType: 'StockCount', recordId: count.id, number: count.number, field: null })
  for (const site of input.sitesWithStock) {
    if (!input.counts.some((count) => count.siteId === site.siteId && count.status === 'SIGNED_OFF')) failing.push({ recordType: 'Site', recordId: site.siteId, number: site.code, field: null })
  }
  return result(
    'YEAR_END_SIGNED_OFF',
    failing,
    'Every site with stock has its year-end inventory signed off.',
    (count, names) => `${count} year-end inventory(ies) open, or site(s) with stock and no signed-off inventory for the day: ${names}.`,
  )
}

export function stockValuedCheck(unvaluedMoves: number): CheckResult {
  return unvaluedMoves === 0
    ? { code: 'STOCK_VALUED', passed: true, count: 0, words: 'Every stock move up to the year end has its value.', fixes: [] }
    : { code: 'STOCK_VALUED', passed: false, count: unvaluedMoves, words: `${unvaluedMoves} stock move(s) up to the year end have no value yet: their stock is counted but not valued.`, fixes: [] }
}

// ---- B-W2b-408: the accountant's bridge --------------------------------------------------------------------------------

export function workOrdersClosedCheck(open: readonly { readonly id: string; readonly number: string }[]): CheckResult {
  return result(
    'WORK_ORDERS_CLOSED',
    open.map((order) => ({ recordType: 'WorkOrder', recordId: order.id, number: order.number, field: null })),
    'Every work order completed by the end of the month has its cost close.',
    (count, names) => `${count} work order(s) completed by the end of the month are not closed: their variances reach the accountant only once they are (${names}).`,
  )
}

/** A key the entries post with no account in force on a document's day, and how many documents need it. */
export interface UnmappedKey {
  readonly kind: string
  readonly key: string
  readonly documents: number
}

export function mappingCompleteCheck(unmapped: readonly UnmappedKey[]): CheckResult {
  return result(
    'MAPPING_COMPLETE',
    unmapped.map((entry) => ({ recordType: 'AccountMapping', recordId: `${entry.kind}/${entry.key}`, number: entry.key, field: entry.kind })),
    'Every key the entries post has an account in force on its day.',
    (count, names) => `${count} key(s) the entries post have no account in force on their day (their lines go blank): ${names}. Map them in the account mapping.`,
  )
}

export function entriesBalanceCheck(unbalanced: readonly { readonly recordType: string; readonly recordId: string; readonly number: string | null }[]): CheckResult {
  return result(
    'ENTRIES_BALANCE',
    unbalanced.map((entry) => ({ recordType: entry.recordType, recordId: entry.recordId, number: entry.number, field: null })),
    "Every entry's debits equal its credits.",
    (count, names) => `${count} entry(ies) do not balance (their totals are not the sums of their lines): ${names}.`,
  )
}

export interface Explanation {
  readonly code: CheckCode
  readonly explanation: string
}

/** A failing check with no explanation in words (paths `body/explanations/<code>`). */
export function explanationProblems(checks: readonly CheckResult[], explanations: readonly Explanation[]): Issue[] {
  const given = new Map(explanations.map((entry) => [entry.code, entry.explanation.trim()]))
  return checks
    .filter((check) => !check.passed && !given.get(check.code))
    .map((check) => ({ path: `body/explanations/${check.code}`, message: `"${CHECK_TITLES[check.code].en}" fails: ${check.words} Explain it in words, or fix it first.` }))
}

export interface StoredCheck {
  readonly code: CheckCode
  readonly passed: boolean
  readonly count: number
  readonly explanation?: string
}

/** The checks as an export keeps them (AccountingExport.checks). */
export function storedChecks(checks: readonly CheckResult[], explanations: readonly Explanation[]): StoredCheck[] {
  const given = new Map(explanations.map((entry) => [entry.code, entry.explanation.trim()]))
  return checks.map((check) => {
    const explanation = check.passed ? '' : (given.get(check.code) ?? '')
    return { code: check.code, passed: check.passed, count: check.count, ...(explanation ? { explanation } : {}) }
  })
}

/** Stored checks read back (the seeds' older rows have no count). */
export function parseStoredChecks(value: unknown): StoredCheck[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw): StoredCheck[] => {
    if (raw === null || typeof raw !== 'object') return []
    const entry = raw as Record<string, unknown>
    if (typeof entry.code !== 'string' || !(CHECK_CODES as readonly string[]).includes(entry.code) || typeof entry.passed !== 'boolean') return []
    return [{ code: entry.code as CheckCode, passed: entry.passed, count: typeof entry.count === 'number' ? entry.count : 0, ...(typeof entry.explanation === 'string' ? { explanation: entry.explanation } : {}) }]
  })
}
