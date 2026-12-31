import { said, type Issue } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import { fifteenthOfNextMonth, formatDateIt, monthOf } from '../fatturapa/format'

/**
 * Which invoice shipped goods get, and by when (B-W1-51; FIN-055, FIN-059, FIN-065 words; DPR 633/1972 art. 21 c.4),
 * pure:
 *
 *   immediate (TD01)   one delivery, invoiced within 12 days of it (the DDT's date): art. 21 c.4, first sentence.
 *   deferred (TD24)    the goods shipped with DDTs in one calendar month, invoiced together by the 15th of the next month,
 *                      citing the DDTs: art. 21 c.4 lett. a. One invoice per customer and month.
 *
 * The rule (W1): one DDT still within its 12 days → TD01; several DDTs of one month, or one DDT past its 12 days → TD24
 * while the 15th of the next month has not passed. The office may pick the other type while it is in time. When both
 * limits passed the invoice is late: one DDT is invoiced at once as a TD01 (the FatturaPA builder refuses a TD24 after
 * its 15th); several DDTs are split, one TD01 each. The deadlines are in words, with the days left, for the "Shipped,
 * not invoiced" list and the record's countdown (A2 SCR-080, SCR-081).
 *
 * B-W2a-54 (FIN-065): the customer's preset (Party.invoiceTiming, B-W2a-19 sales/terms invoiceTypePreset): per shipment
 * an immediate invoice (TD01), monthly one deferred invoice (TD24). The preset is the suggestion whenever the law allows
 * it (`chooseInvoiceType(…, preset)`), and each DDT's own deadline follows it (`presetDeadline`: a monthly customer's DDT
 * waits for the 15th of the next month; a per-shipment customer's DDT for its 12 days, then, once they passed, for the
 * 15th: the deferred invoice is still in time). The date timers (B-W2a-33 INVOICE_DEADLINE) and the lists count down to
 * that day.
 */

export type ShipInvoiceType = 'TD01' | 'TD24'

/** Days an immediate invoice may follow the delivery (art. 21 c.4 DPR 633/1972). */
export const IMMEDIATE_INVOICE_DAYS = 12
/** A deadline this many days away or fewer is "due soon" (the list's amber). */
export const DUE_SOON_DAYS = 3

export type DeadlineState = 'OPEN' | 'DUE_SOON' | 'LATE'

export interface InvoiceDeadline {
  readonly docType: ShipInvoiceType
  /** The last day to issue it (Europe/Rome business date). */
  readonly dueBy: BusinessDate
  /** Days from today to dueBy: 0 on the day, negative when late. */
  readonly daysLeft: number
  readonly state: DeadlineState
  readonly words: string
}

const DAY_MS = 86_400_000
const utc = (date: BusinessDate): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))

/** The business date `days` days after `date`. */
export function addDays(date: BusinessDate, days: number): BusinessDate {
  return new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS)
}

function stateOf(daysLeft: number): DeadlineState {
  if (daysLeft < 0) return 'LATE'
  return daysLeft <= DUE_SOON_DAYS ? 'DUE_SOON' : 'OPEN'
}

function leftWords(daysLeft: number): string {
  if (daysLeft < 0) return `late by ${-daysLeft} day${daysLeft === -1 ? '' : 's'}`
  if (daysLeft === 0) return 'due today'
  return `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`
}

/** TD01: by the DDT's date + 12 days. */
export function immediateDeadline(ddt: { readonly number: string; readonly date: BusinessDate }, today: BusinessDate): InvoiceDeadline {
  const dueBy = addDays(ddt.date, IMMEDIATE_INVOICE_DAYS)
  const daysLeft = daysBetween(today, dueBy)
  return {
    docType: 'TD01',
    dueBy,
    daysLeft,
    state: stateOf(daysLeft),
    words: `Immediate invoice (TD01) by ${formatDateIt(dueBy)}, 12 days after DDT ${ddt.number} of ${formatDateIt(ddt.date)} (DPR 633/1972 art. 21 c.4): ${leftWords(daysLeft)}.`,
  }
}

/** TD24: by the 15th of the month after the DDTs' month. */
export function deferredDeadline(month: string, today: BusinessDate): InvoiceDeadline {
  const dueBy = fifteenthOfNextMonth(`${month}-01`)
  const daysLeft = daysBetween(today, dueBy)
  return {
    docType: 'TD24',
    dueBy,
    daysLeft,
    state: stateOf(daysLeft),
    words: `Deferred invoice (TD24) for the DDTs of ${month} by ${formatDateIt(dueBy)}, the 15th of the next month (DPR 633/1972 art. 21 c.4 lett. a): ${leftWords(daysLeft)}.`,
  }
}

export interface TypeChoice {
  /** The type the invoice gets (the one asked for, else the rule's), or null when none may be made (see problems). */
  readonly docType: ShipInvoiceType | null
  /** The rule's suggestion, in words. */
  readonly suggested: ShipInvoiceType | null
  readonly allowed: readonly ShipInvoiceType[]
  /** The deadline of the chosen type (the countdown), and both when they apply. */
  readonly deadline: InvoiceDeadline | null
  readonly immediate: InvoiceDeadline | null
  readonly deferred: InvoiceDeadline | null
  readonly words: string
  readonly problems: readonly Issue[]
}

/**
 * From a company outside Italy: one kind of invoice, for one delivery or several, and no last day: the days an Italian invoice has are
 * Italian law. (`TD01` is the app's own mark of an ordinary invoice; no paper and no page of such a company shows it.)
 */
export function chooseAbroad(ddts: readonly unknown[], requested?: ShipInvoiceType, path = 'body/docType'): TypeChoice {
  const problem = ddts.length === 0 ? { path: 'body/ddtIds', message: 'Choose at least one delivery to invoice.' } : requested !== undefined && requested !== 'TD01' ? { path, message: 'A company outside Italy has one kind of invoice.' } : null
  const words = problem?.message ?? 'One invoice for the goods that left.'
  return { docType: problem ? null : 'TD01', suggested: 'TD01', allowed: ['TD01'], deadline: null, immediate: null, deferred: null, words, problems: problem ? [problem] : [] }
}

/**
 * The type of the invoice of these DDTs (all of one customer), today, and its deadline. `requested`: the office's pick
 * (refused, with why, when it is not allowed). `preset`: the customer's (B-W2a-54), suggested whenever it is allowed.
 */
export function chooseInvoiceType(ddts: readonly { readonly number: string; readonly date: BusinessDate }[], today: BusinessDate, requested?: ShipInvoiceType, path = 'body/docType', preset?: ShipInvoiceType): TypeChoice {
  const none = (message: string, at = 'body/ddtIds'): TypeChoice => ({ docType: null, suggested: null, allowed: [], deadline: null, immediate: null, deferred: null, words: message, problems: [{ path: at, message }] })
  if (ddts.length === 0) return none(said('Choose at least one shipped DDT to invoice.', 'Scegli almeno un DDT partito.'))
  const months = [...new Set(ddts.map((ddt) => monthOf(ddt.date)))].sort()
  if (months.length > 1) {
    return none(said(`One deferred invoice covers the DDTs of one calendar month (DPR 633/1972 art. 21 c.4 lett. a): these are of ${months.join(' and ')}. Make one invoice per month.`, `Una fattura differita è per i DDT di un solo mese (DPR 633/1972 art. 21 c.4 lett. a): questi sono di ${months.join(' e ')}. Fai una fattura per mese.`))
  }
  const deferred = deferredDeadline(months[0]!, today)
  const immediate = ddts.length === 1 ? immediateDeadline(ddts[0]!, today) : null
  const allowed: ShipInvoiceType[] = []
  // TD01: one delivery, in its 12 days; or late, when a TD24 cannot be made in time either.
  if (immediate && (immediate.state !== 'LATE' || deferred.state === 'LATE')) allowed.push('TD01')
  if (deferred.state !== 'LATE') allowed.push('TD24')
  if (allowed.length === 0) {
    return {
      ...none(said(`The deferred invoice for the DDTs of ${months[0]} was due by ${formatDateIt(deferred.dueBy)}: it is late. Invoice each DDT now on its own (one immediate invoice, TD01, each) and tell the accountant (late invoicing).`, `La fattura differita dei DDT di ${months[0]} andava fatta entro il ${formatDateIt(deferred.dueBy)}: è in ritardo. Fai adesso una fattura immediata per ogni DDT, e dillo al commercialista.`)),
      deferred,
    }
  }
  const suggested: ShipInvoiceType = preset !== undefined && allowed.includes(preset) ? preset : allowed[0]!
  const reason =
    preset === 'TD24' && suggested === 'TD24' && ddts.length === 1 && immediate!.state !== 'LATE'
      ? `The customer is invoiced once a month: one deferred invoice (TD24) for the DDTs of ${months[0]}. ${deferred.words}`
      : suggested === 'TD01'
      ? immediate!.state === 'LATE'
        ? `Late: both limits passed (${formatDateIt(immediate!.dueBy)} and ${formatDateIt(deferred.dueBy)}). Issue it now as an immediate invoice (TD01) and tell the accountant (late invoicing).`
        : `One DDT, still within its 12 days: an immediate invoice (TD01). ${immediate!.words}`
      : ddts.length > 1
        ? `${ddts.length} DDTs of ${months[0]}: one deferred invoice (TD24) citing them. ${deferred.words}`
        : `DDT ${ddts[0]!.number} is past its 12 days: a deferred invoice (TD24). ${deferred.words}`
  if (requested !== undefined && !allowed.includes(requested)) {
    const why =
      requested === 'TD01'
        ? ddts.length > 1
          ? said('An immediate invoice (TD01) is for one delivery: several DDTs make a deferred invoice (TD24).', 'Una fattura immediata è per una consegna sola: per più DDT serve una fattura differita.')
          : said(`An immediate invoice (TD01) was due by ${formatDateIt(immediate!.dueBy)}: make the deferred invoice (TD24) while it is in time.`, `La fattura immediata andava fatta entro il ${formatDateIt(immediate!.dueBy)}: fai quella differita, finché è in tempo.`)
        : said(`A deferred invoice (TD24) for the DDTs of ${months[0]} was due by ${formatDateIt(deferred.dueBy)}: it is late.`, `La fattura differita dei DDT di ${months[0]} andava fatta entro il ${formatDateIt(deferred.dueBy)}: è in ritardo.`)
    return { docType: null, suggested, allowed, deadline: null, immediate, deferred, words: reason, problems: [{ path, message: why }] }
  }
  const docType = requested ?? suggested
  return { docType, suggested, allowed, deadline: docType === 'TD01' ? immediate : deferred, immediate, deferred, words: reason, problems: [] }
}

/**
 * A DDT's own deadline under the customer's preset (B-W2a-54; FIN-065): TD24 → the 15th of the month after the DDT's;
 * TD01 → its 12 days while they last, then the 15th while that lasts (a deferred invoice is still in time), then late
 * on its 12 days.
 */
export function presetDeadline(ddt: { readonly number: string; readonly date: BusinessDate }, preset: ShipInvoiceType, today: BusinessDate): InvoiceDeadline {
  const deferred = deferredDeadline(monthOf(ddt.date), today)
  if (preset === 'TD24') return deferred
  const immediate = immediateDeadline(ddt, today)
  if (immediate.state !== 'LATE' || deferred.state === 'LATE') return immediate
  return deferred
}

/**
 * The countdown of a DRAFT invoice of shipped goods (B-W2a-54; A2 SCR-081 "the record's countdown"): a TD01 by its DDT's
 * 12 days (the earliest DDT when it names more), a TD24 by the 15th of the month after its DDTs'. Null without a DDT.
 */
export function draftDeadline(docType: ShipInvoiceType, ddts: readonly { readonly number: string; readonly date: BusinessDate }[], today: BusinessDate): InvoiceDeadline | null {
  const first = [...ddts].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, undefined, { numeric: true }))[0]
  if (!first) return null
  return docType === 'TD01' ? immediateDeadline(first, today) : deferredDeadline(monthOf(first.date), today)
}

// ---- B-W2b-GB02 (G148; B-W1-51's gap): goods that left WITHOUT a DDT (Shipment.ddtRequired false): the immediate invoice
// that travels with them is due within 12 days of the day they left (art. 21 c.4 DPR 633/1972; UNVERIFIED, GATE-ACCOUNTANT:
// whether the office wants the day itself).
export function withoutDdtDeadline(shipment: { readonly number: string; readonly date: BusinessDate }, today: BusinessDate): InvoiceDeadline {
  const dueBy = addDays(shipment.date, IMMEDIATE_INVOICE_DAYS)
  const daysLeft = daysBetween(today, dueBy)
  return {
    docType: 'TD01',
    dueBy,
    daysLeft,
    state: stateOf(daysLeft),
    words: `Immediate invoice (TD01) by ${formatDateIt(dueBy)}, 12 days after shipment ${shipment.number} left without a DDT on ${formatDateIt(shipment.date)} (DPR 633/1972 art. 21 c.4): ${leftWords(daysLeft)}.`,
  }
}
// ---- end B-W2b-GB02
