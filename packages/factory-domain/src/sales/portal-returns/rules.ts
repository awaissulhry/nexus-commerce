import { inWords, type Issue } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import { STAGES, type CapaStatus, type CapaType } from '../../quality/capa/rules'
import { COMPLAINT_LIMITS, type ComplaintStatus } from '../../quality/complaints/rules'
import { AMOUNT_REFUSAL_WORDS, amountRefusalOf } from '../returns/amounts'
import { isFinal, RETURN_LIMITS, type ReturnDisposition, type ReturnGrade, type ReturnLineKind, type ReturnStatus } from '../returns/rules'
import { dayWords } from '../change-requests/rules'
import { returnOutcomeWords } from './outcome-words'

/**
 * Returns and complaints from outside (B-W2b-192; SAL-334, SAL-424; design portal.customer.returns "Returns & claims" and
 * links.claim "Report a problem"), pure: what the customer reads of a return (RMA) or a complaint, in their words, and the
 * checks of what they send.
 *
 *   a case        a return request (W2a ReturnAuthorisation, REQUESTED until the office authorises it) or a quality
 *                 complaint (W2a Complaint, channel PORTAL or LINK); the customer's list shows both, the next step first
 *   next step     what the customer does now ("Print the return instructions and send it back by 30 Oct"), or what the
 *                 factory does ("We answer within 2 working days"); `forYou` says whose move it is (the "Waiting for you"
 *                 chip)
 *   where it is   a return: Asked · Decided · Back with us · Inspected · Outcome, each DONE (with its day), CURRENT, TODO
 *                 or SKIPPED; a complaint: Received · Being investigated · Answered · Closed, and the 8D's disciplines
 *                 when the factory runs one for it (D1–D8 with the day each was reached)
 *   outcome       per line, in customer words: repaired, made again, replaced, a credit note, sent back unchanged, not
 *                 sent back; never the internal cause, a cost or a note of the office
 *
 * Never money here: the credit note is named by its number (the price grain decides in the API whether it is shown).
 */

export type Locale = 'it' | 'en'
export interface Words {
  readonly it: string
  readonly en: string
}

export const CASE_TYPES = ['RETURN', 'COMPLAINT'] as const
export type CaseType = (typeof CASE_TYPES)[number]

/** What the customer would like (design rec Return › Request "outcome wanted (replace / repair / credit)"). */
export const OUTCOMES_WANTED = ['REPLACE', 'REPAIR', 'CREDIT'] as const
export type OutcomeWanted = (typeof OUTCOMES_WANTED)[number]
/**
 * What an RMA may record as the wish (factory-db ReturnOutcomeWanted): the three a request offers, and W2b-6's REMAKE
 * (B-W2b-363), which only the remake routes write (B-W2b-346's ask, B-W2b-368), never a plain request.
 */
export const RECORDED_OUTCOMES_WANTED = [...OUTCOMES_WANTED, 'REMAKE'] as const
export type RecordedOutcomeWanted = (typeof RECORDED_OUTCOMES_WANTED)[number]
export const OUTCOME_WANTED_WORDS: Readonly<Record<RecordedOutcomeWanted, Words>> = Object.freeze({
  REPLACE: { en: 'A replacement', it: 'Una sostituzione' },
  REPAIR: { en: 'A repair', it: 'Una riparazione' },
  CREDIT: { en: 'A credit note', it: 'Una nota di credito' },
  REMAKE: { en: 'A remake', it: 'Un rifacimento' },
})

/**
 * s4 (N29): what the customer would like for ONE row (factory-db ReturnLine.outcomeWanted, the case's enum), kept apart from
 * the case's wish above (review #22: a case never records NOTICE_ONLY). NOTICE_ONLY = "Only tell us": a complaint, no goods
 * back (returns/rules expectsGoods). null = "Let us decide". A REMAKE row writes the same history and event as a remake asked
 * (returns-outcomes: the audit `returnsOutcomes.remakeAsked` and `return.remake_asked`), so the office's "remake asked" holds.
 */
export const ROW_WISHES = ['REPLACE', 'REPAIR', 'CREDIT', 'REMAKE', 'NOTICE_ONLY'] as const
export type RowWish = (typeof ROW_WISHES)[number]
export const ROW_WISH_WORDS: Readonly<Record<RowWish, Words>> = Object.freeze({
  REPLACE: { en: 'Replace', it: 'Sostituzione' },
  REPAIR: { en: 'Repair', it: 'Riparazione' },
  CREDIT: { en: 'Credit', it: 'Nota di credito' },
  REMAKE: { en: 'Remake', it: 'Rifacimento' },
  NOTICE_ONLY: { en: 'Only tell us', it: 'Solo per informarvi' },
})
/** A row with no wish: the factory decides. */
export const NO_ROW_WISH_WORDS: Words = Object.freeze({ en: 'Let us decide', it: 'Decidete voi' })
export const rowWishWords = (wish: RowWish | null | undefined): Words => (wish ? ROW_WISH_WORDS[wish] : NO_ROW_WISH_WORDS)
export const isRowWish = (value: unknown): value is RowWish => typeof value === 'string' && (ROW_WISHES as readonly string[]).includes(value)

/** The list's chips (design cases "Chips: Open (default) · Waiting for you · Closed"). */
export const CASE_CHIPS = ['OPEN', 'WAITING', 'CLOSED', 'ALL'] as const
export type CaseChip = (typeof CASE_CHIPS)[number]

export const CASE_LIMITS = Object.freeze({
  lines: RETURN_LIMITS.lines,
  reasonNote: RETURN_LIMITS.reasonNote,
  serial: RETURN_LIMITS.serial,
  customerRef: RETURN_LIMITS.customerRef,
  /** The customer's words about the whole request. */
  note: 2000,
  description: COMPLAINT_LIMITS.description,
  /** Photos the customer adds to one case (a line or the request), at most. */
  photos: 10,
  /** A claim link made from one tracking link: at most this many live at once (each is a new link to a shipment). */
  claimLinksFromTracking: 3,
  /** The customer's list: at most this many cases in one answer (a customer has far fewer). */
  list: 500,
})

/** The working days within which the factory answers a request (design links.claim done "We answer within 2 working days"). */
export const ANSWER_WORKING_DAYS = 2


// ---- a return in customer words -------------------------------------------------------------------------------------

export const RETURN_CASE_STATES = ['REQUESTED', 'SEND_IT_BACK', 'BACK_WITH_US', 'INSPECTED', 'DONE', 'NOT_ACCEPTED', 'CANCELLED'] as const
export type ReturnCaseState = (typeof RETURN_CASE_STATES)[number]

const RETURN_STATE_OF: Readonly<Record<ReturnStatus, ReturnCaseState>> = Object.freeze({
  REQUESTED: 'REQUESTED',
  AUTHORISED: 'SEND_IT_BACK',
  RECEIVED: 'BACK_WITH_US',
  INSPECTED: 'INSPECTED',
  CLOSED: 'DONE',
  REJECTED: 'NOT_ACCEPTED',
  CANCELLED: 'CANCELLED',
})

export const RETURN_STATE_WORDS: Readonly<Record<ReturnCaseState, Words>> = Object.freeze({
  REQUESTED: { en: 'Requested', it: 'Richiesto' },
  SEND_IT_BACK: { en: 'Approved — send it back', it: 'Approvato — da rispedire' },
  BACK_WITH_US: { en: 'Back with us', it: 'Arrivato da noi' },
  INSPECTED: { en: 'Inspected', it: 'Controllato' },
  DONE: { en: 'Closed', it: 'Chiuso' },
  NOT_ACCEPTED: { en: 'Not accepted', it: 'Non accettato' },
  CANCELLED: { en: 'Cancelled', it: 'Annullato' },
})

export const returnStateOf = (status: ReturnStatus): ReturnCaseState => RETURN_STATE_OF[status]
export const isOpenReturn = (status: ReturnStatus): boolean => status === 'REQUESTED' || status === 'AUTHORISED' || status === 'RECEIVED' || status === 'INSPECTED'

export interface NextStep {
  /** The customer's move (the "Waiting for you" chip), or the factory's. */
  readonly forYou: boolean
  readonly code: string
  readonly words: Words
}

export interface ReturnFacts {
  readonly status: ReturnStatus
  readonly goodsDueBy: BusinessDate | null
  /** The day the factory answers by (REQUESTED: the request's day plus ANSWER_WORKING_DAYS of the company's calendar). */
  readonly answerBy: BusinessDate | null
  /** The reason the office gave a rejection (the customer reads it). */
  readonly rejectReason: string | null
  /** The office asked the customer something on this case (an OPEN partner task). */
  readonly openTask: boolean
  /** The customer pressed "Mark as sent" on their Home: the goods are on their way. */
  readonly saidSent?: boolean
  /** What the decided lines give the customer, once decided. */
  readonly dispositions: readonly ReturnDisposition[]
  /** The sizes the exchanged garments come in. */
  readonly exchangeSizes?: readonly (string | null)[]
  /** The garments of its lines for repair, and the days those that left went back to the customer. */
  readonly sentBack?: SentBack
}

/**
 * What happens next on a return, in the customer's words. From the status and these facts only, never from the rows' amounts
 * (s4 review #14: a person without the price grain must not learn from the words that the amounts differ).
 */
export function returnNextStep(facts: ReturnFacts): NextStep {
  if (facts.openTask && isOpenReturn(facts.status)) return { forYou: true, code: 'ANSWER_US', words: { en: 'We asked you something: answer us in the messages.', it: 'Vi abbiamo chiesto qualcosa: rispondeteci nei messaggi.' } }
  switch (facts.status) {
    case 'REQUESTED':
      return {
        forYou: false,
        code: 'WE_DECIDE',
        words: facts.answerBy
          ? { en: `We look at your request and answer by ${dayWords(facts.answerBy, 'en')}.`, it: `Esaminiamo la richiesta e rispondiamo entro il ${dayWords(facts.answerBy, 'it')}.` }
          : { en: 'We look at your request and answer soon.', it: 'Esaminiamo la richiesta e rispondiamo a breve.' },
      }
    case 'AUTHORISED':
      if (facts.saidSent) return { forYou: false, code: 'ON_ITS_WAY', words: { en: 'You told us that it is on its way. We tell you when it is here.', it: 'Ci avete detto che la merce è in viaggio. Vi avvisiamo quando arriva.' } }
      return {
        forYou: true,
        code: 'SEND_IT_BACK',
        words: facts.goodsDueBy
          ? { en: `Print the return instructions and send it back by ${dayWords(facts.goodsDueBy, 'en')}.`, it: `Stampate le istruzioni di reso e rispeditelo entro il ${dayWords(facts.goodsDueBy, 'it')}.` }
          : { en: 'Print the return instructions and send it back.', it: 'Stampate le istruzioni di reso e rispeditelo.' },
      }
    case 'RECEIVED':
      return { forYou: false, code: 'WE_INSPECT', words: { en: 'We received the goods and are inspecting them.', it: 'Abbiamo ricevuto la merce e la stiamo controllando.' } }
    case 'INSPECTED':
      return carriedOut(facts)
    case 'CLOSED':
      return { forYou: false, code: 'DONE', words: { en: 'Closed.', it: 'Chiuso.' } }
    case 'REJECTED':
      return {
        forYou: false,
        code: 'NOT_ACCEPTED',
        words: facts.rejectReason ? { en: `Not accepted: ${facts.rejectReason}`, it: `Non accettato: ${facts.rejectReason}` } : { en: 'Not accepted.', it: 'Non accettato.' },
      }
    case 'CANCELLED':
      return { forYou: false, code: 'CANCELLED', words: { en: 'Cancelled.', it: 'Annullato.' } }
  }
}

export { DISPOSITION_WORDS, dispositionWordsOf } from './outcome-words'

/** The inspection's grade in customer words (the cause found is the office's). */
export const GRADE_WORDS: Readonly<Record<ReturnGrade, Words>> = Object.freeze({
  NEW: { en: 'As new', it: 'Come nuovo' },
  LIKE_NEW: { en: 'Like new', it: 'Quasi nuovo' },
  GOOD: { en: 'Good, used', it: 'Buono, usato' },
  DAMAGED: { en: 'Damaged', it: 'Danneggiato' },
  UNUSABLE: { en: 'Not usable', it: 'Non utilizzabile' },
})

/** The garments for repair (a line may hold several, each with a repair of its own), and the day each one that left went back. */
export interface SentBack {
  readonly pieces: number
  readonly days: readonly BusinessDate[]
}

/** What went back of the garments for repair, in the words of a row; null while all of them are with us. True only for the garments that left. */
export function sentBackWords({ pieces, days }: SentBack): Words | null {
  const last = [...days].sort().at(-1)
  if (!last) return null
  const [en, it] = [dayWords(last, 'en'), dayWords(last, 'it')]
  if (days.length < pieces) return { en: `${days.length} of ${pieces} sent back to you, the last one on ${en}`, it: `${days.length === 1 ? 'Rispedito' : 'Rispediti'} a voi ${days.length} di ${pieces}, l’ultimo il ${it}` }
  return pieces > 1 ? { en: `All ${pieces} sent back to you, the last one on ${en}`, it: `Rispediti a voi tutti e ${pieces}, l’ultimo il ${it}` } : { en: `Sent back to you on ${en}`, it: `Rispedito a voi il ${it}` }
}

/** A repaired garment left: the return says so, and "we repair it and send it back" only while one is still with us. True once it arrived, too. */
function carriedOut({ dispositions, exchangeSizes, sentBack }: ReturnFacts): NextStep {
  const went = sentBack && dispositions.includes('REPAIR') ? sentBackWords(sentBack) : null
  if (!went || !sentBack) return { forYou: false, code: 'WE_CARRY_OUT', words: outcomeSentence(dispositions, exchangeSizes) }
  const all = sentBack.days.length >= sentBack.pieces
  const still = all ? dispositions.filter((one) => one !== 'REPAIR') : dispositions
  const before = still.length > 0 ? outcomeSentence(still, exchangeSizes) : null
  const said = before === null ? went : { en: `${before.en} For repair: ${went.en.charAt(0).toLowerCase()}${went.en.slice(1)}`, it: `${before.it} In riparazione: ${went.it.charAt(0).toLowerCase()}${went.it.slice(1)}` }
  return { forYou: false, code: all ? 'SENT_BACK' : 'PARTLY_SENT_BACK', words: { en: `${said.en}.`, it: `${said.it}.` } }
}

function outcomeSentence(dispositions: readonly ReturnDisposition[], sizes: readonly (string | null)[] = []): Words {
  if (dispositions.length === 0) return { en: 'Inspected: we decide what happens next.', it: 'Controllato: decidiamo come procedere.' }
  return { en: `Inspected: ${returnOutcomeWords(dispositions, 'en', sizes)}.`, it: `Controllato: ${returnOutcomeWords(dispositions, 'it', sizes)}.` }
}

export const MILESTONE_STEPS = ['ASKED', 'DECIDED', 'BACK_WITH_US', 'INSPECTED', 'OUTCOME'] as const
export type MilestoneStep = (typeof MILESTONE_STEPS)[number]
export type MilestoneState = 'DONE' | 'CURRENT' | 'TODO' | 'SKIPPED'

export interface Milestone {
  readonly step: MilestoneStep
  readonly state: MilestoneState
  /** When it was reached (an ISO instant), for DONE. */
  readonly at: string | null
  readonly words: Words
}

export const MILESTONE_WORDS: Readonly<Record<MilestoneStep, Words>> = Object.freeze({
  ASKED: { en: 'Asked', it: 'Richiesto' },
  DECIDED: { en: 'Decided', it: 'Deciso' },
  BACK_WITH_US: { en: 'Back with us', it: 'Arrivato da noi' },
  INSPECTED: { en: 'Inspected', it: 'Controllato' },
  OUTCOME: { en: 'Outcome', it: 'Esito' },
})

export interface MilestoneFacts {
  readonly status: ReturnStatus
  readonly requestedAt: string
  readonly authorisedAt: string | null
  readonly receivedAt: string | null
  readonly inspectedAt: string | null
  readonly closedAt: string | null
}

/** Where a return is (design rec Return › Status "MilestoneTracker: Received · Decided · Back with us · Inspected · Outcome"). */
export function returnMilestones(facts: MilestoneFacts): Milestone[] {
  const ended = facts.status === 'REJECTED' || facts.status === 'CANCELLED'
  const reached: Record<MilestoneStep, string | null> = {
    ASKED: facts.requestedAt,
    DECIDED: facts.authorisedAt ?? (facts.status === 'REJECTED' ? facts.closedAt : null),
    BACK_WITH_US: facts.receivedAt,
    INSPECTED: facts.inspectedAt,
    OUTCOME: facts.status === 'CLOSED' ? facts.closedAt : null,
  }
  let current = false
  return MILESTONE_STEPS.map((step) => {
    const at = reached[step]
    if (at) return { step, state: 'DONE' as const, at, words: MILESTONE_WORDS[step] }
    if (ended || (facts.status === 'CLOSED' && step !== 'OUTCOME')) return { step, state: 'SKIPPED' as const, at: null, words: MILESTONE_WORDS[step] }
    const state: MilestoneState = current ? 'TODO' : 'CURRENT'
    current = true
    return { step, state, at: null, words: MILESTONE_WORDS[step] }
  })
}

/** The words of the decision (design "Decision in words ('Approved: send it back by 30 Oct')"); null before it. */
export function decisionWords(facts: Pick<ReturnFacts, 'status' | 'goodsDueBy' | 'rejectReason'> & { readonly authorised: boolean }): Words | null {
  if (facts.authorised) {
    return facts.goodsDueBy
      ? { en: `Approved: send it back by ${dayWords(facts.goodsDueBy, 'en')}.`, it: `Approvato: rispeditelo entro il ${dayWords(facts.goodsDueBy, 'it')}.` }
      : { en: 'Approved: send it back.', it: 'Approvato: rispeditelo.' }
  }
  if (facts.status === 'REJECTED') return facts.rejectReason ? { en: `Not accepted: ${facts.rejectReason}`, it: `Non accettato: ${facts.rejectReason}` } : { en: 'Not accepted.', it: 'Non accettato.' }
  return null
}

/** Why the customer may not cancel a return now (null: it may): only before the goods leave them. */
export function cancelHeld(status: ReturnStatus): Words | null {
  if (status === 'REQUESTED' || status === 'AUTHORISED') return null
  if (status === 'RECEIVED' || status === 'INSPECTED') return { en: 'The goods are with us already: write to us in the messages instead.', it: 'La merce è già da noi: scriveteci nei messaggi.' }
  return { en: 'This return is closed already.', it: 'Questo reso è già chiuso.' }
}

/** Whether the customer may still add photos or words: before the factory decided. */
export const returnTakesPhotos = (status: ReturnStatus): boolean => status === 'REQUESTED' || status === 'AUTHORISED' || status === 'RECEIVED'

/**
 * s4 (N29): why the customer may not add, change, take out or put back rows now (null: it may). Only while the request is
 * REQUESTED; after the factory approved it only photos and the amount change (the held cell says why on hover and focus).
 */
export function rowHeld(status: ReturnStatus): Words | null {
  if (status === 'REQUESTED') return null
  if (isFinal(status)) return { en: 'This return is closed already.', it: 'Questo reso è già chiuso.' }
  return { en: 'We have your request: rows no longer change here. Write to us in the messages.', it: 'Abbiamo la vostra richiesta: qui le righe non cambiano più. Scriveteci nei messaggi.' }
}

/** s4 (N28; lead 12-17): a row the factory took out is put back by the factory only; the customer puts back what it took out itself. */
export const FACTORY_TOOK_OUT_WORDS: Words = Object.freeze({
  en: 'The factory took this row out: write to us in the messages.',
  it: 'La fabbrica ha tolto questa riga: scriveteci nei messaggi.',
})
export const putBackHeld = (byYou: boolean): Words | null => (byYou ? null : FACTORY_TOOK_OUT_WORDS)

/**
 * s4 (N28): why the customer's amount of a row may not change now (null: it may): the return closed, the row taken out or
 * already decided (returns/amounts amountRefusalOf, the same words as the 409 `returnAmount/<CODE>`).
 */
export function amountHeld(status: ReturnStatus, decided: boolean, removed = false): Words | null {
  const code = amountRefusalOf({ status, decided, removed })
  return code === null ? null : AMOUNT_REFUSAL_WORDS[code]
}

// ---- a complaint in customer words ----------------------------------------------------------------------------------

export const COMPLAINT_CASE_STATES = ['RECEIVED', 'INVESTIGATING', 'ANSWERED', 'CLOSED'] as const
export type ComplaintCaseState = (typeof COMPLAINT_CASE_STATES)[number]

const COMPLAINT_STATE_OF: Readonly<Record<ComplaintStatus, ComplaintCaseState>> = Object.freeze({
  NEW: 'RECEIVED',
  TRIAGED: 'INVESTIGATING',
  INVESTIGATING: 'INVESTIGATING',
  ANSWERED: 'ANSWERED',
  CLOSED: 'CLOSED',
})

export const COMPLAINT_STATE_WORDS: Readonly<Record<ComplaintCaseState, Words>> = Object.freeze({
  RECEIVED: { en: 'Received', it: 'Ricevuto' },
  INVESTIGATING: { en: 'Being investigated', it: 'In analisi' },
  ANSWERED: { en: 'Answered', it: 'Risposto' },
  CLOSED: { en: 'Closed', it: 'Chiuso' },
})

export const complaintStateOf = (status: ComplaintStatus): ComplaintCaseState => COMPLAINT_STATE_OF[status]

export interface ComplaintFacts {
  readonly status: ComplaintStatus
  /** The day the answer is due (set by quality at triage); before it: the received day plus ANSWER_WORKING_DAYS. */
  readonly answerBy: BusinessDate | null
  readonly openTask: boolean
  /** The person may read the answer letter (portal.complaints.view, or the claim link that opened it). */
  readonly readsAnswer: boolean
}

export function complaintNextStep(facts: ComplaintFacts): NextStep {
  if (facts.openTask && facts.status !== 'CLOSED') return { forYou: true, code: 'ANSWER_US', words: { en: 'We asked you something: answer us in the messages.', it: 'Vi abbiamo chiesto qualcosa: rispondeteci nei messaggi.' } }
  switch (facts.status) {
    case 'NEW':
    case 'TRIAGED':
    case 'INVESTIGATING':
      return {
        forYou: false,
        code: 'WE_INVESTIGATE',
        words: facts.answerBy
          ? { en: `We look into it and answer by ${dayWords(facts.answerBy, 'en')}.`, it: `Lo analizziamo e rispondiamo entro il ${dayWords(facts.answerBy, 'it')}.` }
          : { en: 'We look into it and answer soon.', it: 'Lo analizziamo e rispondiamo a breve.' },
      }
    case 'ANSWERED':
      return facts.readsAnswer
        ? { forYou: true, code: 'READ_ANSWER', words: { en: 'We answered: read our letter.', it: 'Abbiamo risposto: leggete la nostra lettera.' } }
        : { forYou: false, code: 'ANSWERED', words: { en: 'We answered your quality contact.', it: 'Abbiamo risposto al vostro referente qualità.' } }
    case 'CLOSED':
      return { forYou: false, code: 'DONE', words: { en: 'Closed.', it: 'Chiuso.' } }
  }
}

/** Whether the customer may still add photos to a complaint: until it is answered. */
export const complaintTakesPhotos = (status: ComplaintStatus): boolean => status === 'NEW' || status === 'TRIAGED' || status === 'INVESTIGATING'

// ---- the 8D's disciplines the customer follows ----------------------------------------------------------------------

/**
 * What the customer reads of each step, never the factory's own code of it (D3, 8D). The words are true before, during and after the step: a list
 * shows the running step alone, and "Stopped" there would tell a shop that the bad goods are safe to sell.
 */
const DISCIPLINE_WORDS: Readonly<Partial<Record<CapaStatus, Words>>> = Object.freeze({
  D1: { en: 'Who looks into it', it: 'Chi se ne occupa' },
  D2: { en: 'What happened', it: 'Che cosa è successo' },
  D3: { en: 'We stop the problem at once', it: 'Fermiamo subito il problema' },
  D4: { en: 'Why it happened', it: 'Perché è successo' },
  D5: { en: 'What we will change', it: 'Che cosa cambieremo' },
  D6: { en: 'We make the change', it: 'Facciamo il cambiamento' },
  D7: { en: 'So it does not happen again', it: 'Perché non succeda più' },
  D8: { en: 'We close the claim', it: 'Chiudiamo il reclamo' },
  PLAN: { en: 'What we will do', it: 'Che cosa faremo' },
  ACT: { en: 'We do it', it: 'Lo facciamo' },
  CHECK: { en: 'We check that it works', it: 'Controlliamo che funzioni' },
})

export interface Discipline {
  readonly stage: CapaStatus
  readonly state: 'DONE' | 'CURRENT' | 'TODO'
  /** The day the stage was left (DONE) or reached (CURRENT), when known. */
  readonly on: BusinessDate | null
  readonly words: Words
}

/**
 * The investigation's steps of a complaint's CAPA (design rec Status › complaint-8d "D1–D8 with done dates"): every stage of
 * its type, the ones before the current DONE, the current one CURRENT, the rest TODO; a closed CAPA has them all DONE. A
 * cancelled one shows none (null). `reached` = the day each stage was first reached (the CAPA's audit rows).
 */
export function disciplinesOf(type: CapaType, status: CapaStatus, reached: ReadonlyMap<string, BusinessDate>): Discipline[] | null {
  if (status === 'CANCELLED') return null
  const stages = STAGES[type]
  const at = status === 'CLOSED' ? stages.length : stages.indexOf(status)
  return stages.map((stage, index) => {
    const state = index < at ? 'DONE' : index === at ? 'CURRENT' : 'TODO'
    const next = stages[index + 1]
    const on = state === 'DONE' ? ((next ? reached.get(next) : reached.get('CLOSED')) ?? null) : state === 'CURRENT' ? (reached.get(stage) ?? null) : null
    return { stage, state, on, words: DISCIPLINE_WORDS[stage] ?? { en: stage, it: stage } }
  })
}

/** The stage a list shows ("8D step reached"), or null. */
export function stageReachedWords(type: CapaType, status: CapaStatus): Words | null {
  if (status === 'CANCELLED') return null
  if (status === 'CLOSED') return type === 'EIGHT_D' ? { en: 'All steps done', it: 'Tutti i passi fatti' } : { en: 'Done', it: 'Fatto' }
  return DISCIPLINE_WORDS[status] ?? null
}

// ---- what the customer sends ----------------------------------------------------------------------------------------

export interface RequestLine {
  /** s4 (N29): SOLD (default) names what was sold; FREE is a row in the customer's own words (`description`), no sold link. */
  readonly kind?: ReturnLineKind | undefined
  readonly invoiceLineId?: string | null | undefined
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly quantity: number
  readonly reasonCode: string
  readonly reasonNote?: string | null | undefined
  readonly serial?: string | null | undefined
  /** s4 (N29): a FREE row's words (what it is about), 1 to RETURN_LIMITS.description characters. */
  readonly description?: string | null | undefined
  /** s4 (N29): what the customer would like for this row; null: let the factory decide. */
  readonly wish?: RowWish | null | undefined
}

export interface ReturnRequestDraft {
  readonly lines: readonly RequestLine[]
  readonly outcomeWanted?: OutcomeWanted | null | undefined
  readonly customerRef?: string | null | undefined
  readonly note?: string | null | undefined
}

const tooLong = (value: string | null | undefined, max: number): boolean => (value ?? '').trim().length > max

/** The shape of a return request (what the API checks against what was sold comes after): problems at body/<field>. */
export function returnRequestProblems(draft: ReturnRequestDraft): Issue[] {
  const problems: Issue[] = []
  if (draft.lines.length === 0) problems.push({ path: 'body/lines', ...inWords('Pick at least one item that comes back.', 'Scegliete almeno un articolo che torna.') })
  if (draft.lines.length > CASE_LIMITS.lines) problems.push({ path: 'body/lines', ...inWords(`At most ${CASE_LIMITS.lines} items in one request.`, `Al massimo ${CASE_LIMITS.lines} articoli in una richiesta.`) })
  for (const [index, line] of draft.lines.slice(0, CASE_LIMITS.lines).entries()) {
    const at = (field: string) => `body/lines/${index}/${field}`
    if (line.kind === 'FREE') {
      // s4 (N29): a free row is the customer's words, never a sold item (the office links it to one later).
      const words = (line.description ?? '').trim()
      if (words === '') problems.push({ path: at('description'), ...inWords('Say in your own words what this row is about.', 'Scrivete con parole vostre di che cosa parla questa riga.') })
      else if (words.length > RETURN_LIMITS.description) problems.push({ path: at('description'), ...inWords(`At most ${RETURN_LIMITS.description} characters.`, `Al massimo ${RETURN_LIMITS.description} caratteri.`) })
      if (line.invoiceLineId) problems.push({ path: at('invoiceLineId'), ...inWords('A free row names no delivered item: pick the item in a row of its own.', 'Una riga libera non è un articolo consegnato: scegliete l’articolo in una riga sua.') })
      if (line.salesOrderLineId) problems.push({ path: at('salesOrderLineId'), ...inWords('A free row names no delivered item: pick the item in a row of its own.', 'Una riga libera non è un articolo consegnato: scegliete l’articolo in una riga sua.') })
      if (line.size) problems.push({ path: at('size'), ...inWords('A free row has no size of its own: write it in its words.', 'Una riga libera non ha una taglia: scrivetela nel testo.') })
    } else if (!line.invoiceLineId && !line.salesOrderLineId) problems.push({ path: at('salesOrderLineId'), ...inWords('Pick the item from what you received.', 'Scegliete l’articolo tra ciò che avete ricevuto.') })
    if (line.wish !== null && line.wish !== undefined && !isRowWish(line.wish)) problems.push({ path: at('wish'), ...inWords('Pick what you would like, or let us decide.', 'Scegliete che cosa vorreste, oppure lasciate decidere noi.') })
    if (!Number.isInteger(line.quantity) || line.quantity < 1) problems.push({ path: at('quantity'), ...inWords('One piece or more.', 'Scrivete almeno un pezzo.') })
    if (!line.reasonCode || line.reasonCode.trim() === '') problems.push({ path: at('reasonCode'), ...inWords('Say why it comes back.', 'Scrivete perché torna.') })
    if (tooLong(line.reasonNote, CASE_LIMITS.reasonNote)) problems.push({ path: at('reasonNote'), ...inWords(`At most ${CASE_LIMITS.reasonNote} characters.`, `Al massimo ${CASE_LIMITS.reasonNote} caratteri.`) })
    if (tooLong(line.serial, CASE_LIMITS.serial)) problems.push({ path: at('serial'), ...inWords(`At most ${CASE_LIMITS.serial} characters.`, `Al massimo ${CASE_LIMITS.serial} caratteri.`) })
  }
  if (tooLong(draft.customerRef, CASE_LIMITS.customerRef)) problems.push({ path: 'body/customerRef', ...inWords(`At most ${CASE_LIMITS.customerRef} characters.`, `Al massimo ${CASE_LIMITS.customerRef} caratteri.`) })
  if (tooLong(draft.note, CASE_LIMITS.note)) problems.push({ path: 'body/note', ...inWords(`At most ${CASE_LIMITS.note} characters.`, `Al massimo ${CASE_LIMITS.note} caratteri.`) })
  return problems
}

export interface ComplaintDraft {
  readonly description?: string | null | undefined
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly customerRef?: string | null | undefined
}

/** The shape of a quality complaint from outside: problems at body/<field>. */
export function complaintRequestProblems(draft: ComplaintDraft): Issue[] {
  const problems: Issue[] = []
  const words = (draft.description ?? '').trim()
  if (words === '') problems.push({ path: 'body/description', ...inWords('Tell us what happened.', 'Scrivete che cosa è successo.') })
  if (words.length > CASE_LIMITS.description) problems.push({ path: 'body/description', ...inWords(`At most ${CASE_LIMITS.description} characters.`, `Al massimo ${CASE_LIMITS.description} caratteri.`) })
  if (tooLong(draft.size, COMPLAINT_LIMITS.size)) problems.push({ path: 'body/size', ...inWords(`At most ${COMPLAINT_LIMITS.size} characters.`, `Al massimo ${COMPLAINT_LIMITS.size} caratteri.`) })
  if (tooLong(draft.serial, COMPLAINT_LIMITS.serial)) problems.push({ path: 'body/serial', ...inWords(`At most ${COMPLAINT_LIMITS.serial} characters.`, `Al massimo ${COMPLAINT_LIMITS.serial} caratteri.`) })
  if (tooLong(draft.batchNumber, COMPLAINT_LIMITS.batchNumber)) problems.push({ path: 'body/batchNumber', ...inWords(`At most ${COMPLAINT_LIMITS.batchNumber} characters.`, `Al massimo ${COMPLAINT_LIMITS.batchNumber} caratteri.`) })
  if (tooLong(draft.customerRef, COMPLAINT_LIMITS.customerRef)) problems.push({ path: 'body/customerRef', ...inWords(`At most ${COMPLAINT_LIMITS.customerRef} characters.`, `Al massimo ${COMPLAINT_LIMITS.customerRef} caratteri.`) })
  return problems
}

/** The end state's words (design links.claim done "Case C-2026-0019 opened. We answer within 2 working days."). */
export function sentWords(type: CaseType, number: string, answerBy: BusinessDate | null): Words {
  const what = type === 'RETURN' ? { en: 'Return request', it: 'Richiesta di reso' } : { en: 'Complaint', it: 'Reclamo' }
  return answerBy
    ? { en: `${what.en} ${number} opened. We answer by ${dayWords(answerBy, 'en')}.`, it: `${what.it} ${number} aperto. Rispondiamo entro il ${dayWords(answerBy, 'it')}.` }
    : { en: `${what.en} ${number} opened. We answer within ${ANSWER_WORKING_DAYS} working days.`, it: `${what.it} ${number} aperto. Rispondiamo entro ${ANSWER_WORKING_DAYS} giorni lavorativi.` }
}

/** The chip a case falls under. */
export function chipOf(entry: { readonly open: boolean; readonly forYou: boolean }): Exclude<CaseChip, 'ALL'>[] {
  if (!entry.open) return ['CLOSED']
  return entry.forYou ? ['OPEN', 'WAITING'] : ['OPEN']
}

export const inChip = (chip: CaseChip, entry: { readonly open: boolean; readonly forYou: boolean }): boolean => chip === 'ALL' || chipOf(entry).includes(chip)

// ---- the office's publishing of an answer and sharing of an 8D ------------------------------------------------------

export interface PublishFacts {
  readonly status: ComplaintStatus
  readonly answerText: string | null
  readonly answerLanguage: string | null
  /** The customer's portal is on (PortalSettings.portalOn). */
  readonly portalOn: boolean
  readonly channel: string
}

/** Why the answer may not be published to the customer now (null: it may), in words. */
export function publishHeld(facts: PublishFacts): { readonly code: string; readonly words: string } | null {
  if (facts.status === 'CLOSED') return { code: 'CLOSED', words: 'The complaint is closed: it changes no more.' }
  if (facts.status === 'NEW') return { code: 'NOT_TRIAGED', words: 'The complaint is new: triage it first.' }
  if (facts.status === 'ANSWERED') return { code: 'ANSWER_SENT', words: 'The complaint is answered: its letter changes once it goes back to investigating.' }
  if (!facts.answerText || facts.answerText.trim() === '' || !facts.answerLanguage) return { code: 'NO_ANSWER', words: "The letter has no words yet: write it first." }
  if (!facts.portalOn && facts.channel !== 'LINK') return { code: 'NO_PORTAL', words: "The customer has no portal and did not write by a claim link: send the answer by e-mail." }
  return null
}

/**
 * Why an 8D may not be shared with the complaint's customer now (null: it may). A closed complaint may still get it: the 8D
 * often closes (D8) after the answer went out, and the copy is a file of the complaint, not a change of it.
 */
export function shareHeld(facts: { readonly capaType: CapaType | null; readonly reportFileId: string | null }): { readonly code: string; readonly words: string } | null {
  if (!facts.capaType) return { code: 'NO_CAPA', words: 'No CAPA or 8D was opened from this complaint: escalate it first.' }
  if (!facts.reportFileId) return { code: 'NO_REPORT', words: "The 8D has no report kept yet: keep a version on the CAPA's Report tab first." }
  return null
}
