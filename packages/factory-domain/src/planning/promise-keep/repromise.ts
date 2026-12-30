import { saidAlways, inWords } from '../../core/errors'
import { daysFrom } from '../../calendars/dates'
import type { BusinessDate } from '../../core/time'
import { LINE_CHANGE_STATUSES, promiseDayChecksAt, type SalesOrderStatus } from '../../sales/orders/orders' // owr-s4-f7b
import { PROMISE_REASON_CODES, PROMISE_REASON_WORDS, reasonProblem, type PromiseReasonCode } from '../promise/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * The re-promise workflow (B-W2b-317; PLN-175; design planning.promise › repromise "Proposed date per size from the plan ·
 * Reason (Listbox) · Message to the customer (preview, their language) · What happens: sales accepts; the customer sees it in
 * the portal and gets the message", action "Send to sales for acceptance").
 *
 *   propose   planning (planning.promise.manage) proposes new dates per size with a reason and the words to the customer;
 *             the proposal waits for sales as a task on the order. Nothing is promised yet: the promise is the factory's
 *             word to the brand, given by sales.
 *   accept    sales (orders.manage over the order) gives the word: the RE_PROMISE rows are written, the line's date follows
 *             its latest size (W1's promise date, so the portal and every W1 reader see it) and, when sales says so, the
 *             message goes to the customer on the order's thread by e-mail (a person sends it; never a rule) and the rows
 *             say when the customer was told.
 *   decline   sales says no, with its words; nothing changes.
 *   withdraw  the planner who proposed takes it back.
 *
 * Nobody accepts or declines their own proposal (the Owner included): another person of sales gives the word. One proposal
 * waits per line at a time. No approval rule is involved (the approval engine's rules stay off).
 */

export const PROPOSAL_STATES = ['WAITING', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'CLOSED'] as const
export type ProposalState = (typeof PROPOSAL_STATES)[number]
export const PROPOSAL_DECISIONS = ['ACCEPTED', 'DECLINED', 'WITHDRAWN'] as const
export type ProposalDecision = (typeof PROPOSAL_DECISIONS)[number]

/** Audit actions of the workflow (the proposal and its decision are their own audit rows on the order). */
export const PROPOSE_ACTION = 'planning.promise.propose'
export const DECISION_ACTIONS = Object.freeze({ ACCEPTED: 'planning.promise.accept', DECLINED: 'planning.promise.decline', WITHDRAWN: 'planning.promise.withdraw' } as const satisfies Record<ProposalDecision, `${string}.${string}`>)

/** The state of a proposal: its decision, else its task (OPEN: waiting; closed without a decision: CLOSED). */
export function proposalStateOf(decision: ProposalDecision | null, taskStatus: 'OPEN' | 'DONE' | 'CANCELLED' | null): ProposalState {
  if (decision) return decision
  return taskStatus === 'OPEN' ? 'WAITING' : 'CLOSED'
}

export const REPROMISE_REFUSALS = Object.freeze({
  WAITING_EXISTS: saidAlways('A re-promise of this line already waits for sales: withdraw it or let sales decide first.', 'Una nuova data di questa riga aspetta già le vendite: ritirala, o lascia che prima decidano.'),
  NOT_WAITING: saidAlways('This re-promise no longer waits for sales.', 'Questa nuova data non aspetta più le vendite.'),
  OWN_PROPOSAL: saidAlways('Nobody decides their own re-promise: another person of sales gives the word.', 'Nessuno decide la sua proposta: dà la risposta un’altra persona delle vendite.'),
  NOT_PROPOSER: saidAlways('Only the person who proposed it takes it back.', 'La ritira solo chi l’ha proposta.'),
  STALE: saidAlways('The promise changed since this re-promise was proposed: propose it again from the dates now.', 'La data promessa è cambiata dopo questa proposta: proponila di nuovo dalle date di adesso.'),
  NO_RECIPIENT: saidAlways('The customer has no e-mail address on the order or its contacts: name one, or accept without telling them here.', 'Il cliente non ha una e-mail nell’ordine o tra i suoi contatti: scegline una, o accetta senza dirglielo da qui.'),
  /** gh-s4 (glitch hunt PL-6): an own server with mail off, or a company with no sending address yet. */
  NO_MAIL: saidAlways('No e-mail can go out from this company yet (it has no sending address): accept without telling the customer here, and tell them another way.', 'Da questa società non parte ancora nessuna e-mail (manca l’indirizzo da cui inviare): accetta senza dirlo da qui al cliente, e diglielo in un altro modo.'),
})

export interface ProposalSize {
  /** null: every size (a made-to-measure unit). */
  readonly size: string | null
  /** Its promise when proposed (null: none). */
  readonly from: BusinessDate | null
  readonly to: BusinessDate
}

/** Every problem of the planner's new dates at once (beyond B-W2b-301's checks of the sizes and days). */
export function repromiseProblems(input: { readonly sizes: readonly ProposalSize[]; readonly reasonCode: string | null | undefined }): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = []
  if (input.reasonCode === null || input.reasonCode === undefined) problems.push({ path: 'body/reasonCode', ...inWords('Say why the date changes (the customer reads the reason in their words).', 'Scrivi perché cambia la data (il cliente legge il motivo).') })
  else {
    const unknown = reasonProblem(input.reasonCode)
    if (unknown) problems.push({ path: 'body/reasonCode', message: unknown })
  }
  input.sizes.forEach((entry, index) => {
    if (entry.from === null) problems.push({ path: `body/sizes/${index}/size`, ...inWords(`${entry.size === null ? 'The unit' : `Size ${sizeShown(entry.size)}`} has no promise yet: record its first promise instead.`, entry.size === null ? 'Il capo non ha ancora una data promessa: registra prima quella.' : `La taglia ${sizeShown(entry.size)} non ha ancora una data promessa: registra prima quella.`) })
    else if (entry.from === entry.to) problems.push({ path: `body/sizes/${index}/date`, ...inWords(`${entry.size === null ? 'The unit' : `Size ${sizeShown(entry.size)}`} is promised for ${entry.to} already.`, entry.size === null ? `Il capo è già promesso per il ${entry.to}.` : `La taglia ${sizeShown(entry.size)} è già promessa per il ${entry.to}.`) })
  })
  return problems
}

/**
 * owr-s4-f7b (the lead's pick A): whether an accepted re-promise moves the line's date (W1) to its latest open size — a new day, not in
 * the past by the promise command's OWN rule (promiseDayChecksAt: the day at the order's company on the command's clock, never the site's
 * day), and a line whose order still takes line changes. A past day keeps the line's date (the rows are written all the same).
 */
export function lineDateFollows(input: { readonly lineDate: BusinessDate | null; readonly typed: BusinessDate | null; readonly status: SalesOrderStatus; readonly now: Date; /** The clock of the order's company. */ readonly zone: string }): boolean {
  const { lineDate } = input
  return lineDate !== null && lineDate !== input.typed && promiseDayChecksAt(input.now, lineDate, input.zone).length === 0 && LINE_CHANGE_STATUSES.includes(input.status)
}

/** The reasons offered (the Listbox), in both languages. */
export const reasonChoices = () => PROMISE_REASON_CODES.map((code) => ({ code, it: PROMISE_REASON_WORDS[code].it, en: PROMISE_REASON_WORDS[code].en }))

// ---- the message to the customer ------------------------------------------------------------------------------------------

const MONTHS: Readonly<Record<'it' | 'en', readonly string[]>> = Object.freeze({
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
})

export type MessageLanguage = 'it' | 'en'
export const messageLanguageOf = (language: string | null | undefined): MessageLanguage => (language === 'en' ? 'en' : 'it')

/** "11 dicembre 2026" / "11 December 2026". */
export const longDay = (date: BusinessDate, language: MessageLanguage): string => `${Number(date.slice(8, 10))} ${MONTHS[language][Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`

/** A line of an order as its customer names it: their own number and reference, the product and its colour by name. Never the factory's number, never a code. */
export interface CustomerLine {
  /** "Your order 14"; null: it has no number of its own. */
  readonly customerSeq: number | null
  readonly customerRef: string | null
  readonly product: string
  readonly colour: string | null
}

export interface MessageInput extends CustomerLine {
  readonly language: MessageLanguage
  readonly sizes: readonly ProposalSize[]
  readonly reasonCode: string
}

type OwnOrder = Pick<CustomerLine, 'customerSeq' | 'customerRef'>
/** "14", else their reference, else nothing. */
const ownNumberOf = (order: OwnOrder): string => (order.customerSeq === null ? (order.customerRef?.trim() ?? '') : String(order.customerSeq))

/** "vostro ordine 14" · "your order 14" (their reference where it has no number of its own). */
export const orderWordsOf = (order: OwnOrder, language: MessageLanguage): string => `${language === 'it' ? 'vostro ordine' : 'your order'}${ownNumberOf(order) ? ` ${ownNumberOf(order)}` : ''}`

/** " (vostro riferimento PO-77)", or nothing. */
export const referenceWordsOf = (order: OwnOrder, language: MessageLanguage): string => {
  const ref = order.customerSeq === null ? '' : (order.customerRef?.trim() ?? '')
  return ref ? (language === 'it' ? ` (vostro riferimento ${ref})` : ` (your reference ${ref})`) : ''
}

/** "Giacca touring, colore Nero" · "Touring jacket, colour Black". */
export const productWordsOf = (line: Pick<CustomerLine, 'product' | 'colour'>, language: MessageLanguage): string =>
  `${line.product}${line.colour ? (language === 'it' ? `, colore ${line.colour}` : `, colour ${line.colour}`) : ''}`

/**
 * The words to the customer, in their language: their order, the product, each size from → to, the reason in its curated words
 * (never the office's note), and an apology when a date moves later. The planner may write other words; sales may edit them
 * before sending.
 */
export function customerMessageOf(input: MessageInput): { subject: string; body: string } {
  const { language } = input
  const it = language === 'it'
  const code = (PROMISE_REASON_CODES as readonly string[]).includes(input.reasonCode) ? (input.reasonCode as PromiseReasonCode) : 'PLANNING'
  const reason = PROMISE_REASON_WORDS[code][language]
  const later = input.sizes.some((entry) => entry.from !== null && daysFrom(entry.from, entry.to) > 0)
  const order = orderWordsOf(input, language)
  const ref = referenceWordsOf(input, language)
  const what = productWordsOf(input, language)
  const lines = input.sizes.map((entry) => {
    const label = entry.size === null ? (it ? 'capo' : 'garment') : it ? `taglia ${sizeShown(entry.size)}` : `size ${sizeShown(entry.size)}`
    return `- ${label}: ${entry.from ? `${longDay(entry.from, language)} → ` : ''}${longDay(entry.to, language)}`
  })
  return it
    ? {
        subject: `Il ${order}: nuova data di consegna`,
        body: ['Gentile cliente,', '', `cambia la data di consegna del ${order}${ref}, ${what}:`, ...lines, '', `Motivo: ${reason}.`, ...(later ? ['Ci scusiamo per il disagio.'] : []), 'Per qualsiasi domanda rispondete pure a questo messaggio.'].join('\n'),
      }
    : {
        subject: `${order.charAt(0).toUpperCase()}${order.slice(1)}: new delivery date`,
        body: ['Dear customer,', '', `the delivery date of ${order}${ref}, ${what}, changes:`, ...lines, '', `Reason: ${reason}.`, ...(later ? ['We are sorry for the inconvenience.'] : []), 'If you have any question, just reply to this message.'].join('\n'),
      }
}

/** A text to the customer, whoever wrote it: where the factory's own number of the order stands, it says the customer's. */
export const forCustomer = (text: string, officeNumber: string, order: OwnOrder): string =>
  officeNumber === '' ? text : text.replaceAll(` ${officeNumber}`, ownNumberOf(order) ? ` ${ownNumberOf(order)}` : '').replaceAll(officeNumber, ownNumberOf(order))

/** "52: 4 Dec → 11 Dec; 54: 4 Dec → 18 Dec" (office words, English). */
export const proposalWords = (sizes: readonly ProposalSize[], dayWords: (date: BusinessDate) => string): string =>
  sizes.map((entry) => `${entry.size === null ? 'every size' : sizeShown(entry.size)}: ${entry.from ? `${dayWords(entry.from)} → ` : ''}${dayWords(entry.to)}`).join('; ')
