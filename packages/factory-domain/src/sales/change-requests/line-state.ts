import type { Words } from '../portal-ordering/rules'
import { CHANGE_OR_CANCEL, isWaitingRequest, type OrderRequestKind, type RequestStatus } from './rules'

/**
 * s2-lines-tabs (session 2 PR 3, plan item 11): what the Status column of a CONFIRMED order says of each of its lines, one rule for both
 * doors. (A new line still waiting is no line of the order yet: its own state is the ask's, ../line-asks/rules LINE_ASK_WORDS.)
 *
 *   TAKEN_OUT      none of its pieces will be made (closed whole); "Put it back" opens it again
 *   COUNTER_OFFER  the office answered the customer's change or cancel of it with a counter-offer: the customer's turn
 *   CHANGE_ASKED   the customer's change or cancel of it waits for the office
 *   REFUSED        the newest ask on it was refused (its reason beside it), until a newer one
 *   CONFIRMED      everything else
 */
export const LINE_STATES = ['CONFIRMED', 'CHANGE_ASKED', 'COUNTER_OFFER', 'REFUSED', 'TAKEN_OUT'] as const
export type LineState = (typeof LINE_STATES)[number]

export interface LineAskOn {
  readonly id: string
  readonly kind: OrderRequestKind
  readonly status: RequestStatus
  /** The lines it names; a cancel that names none is of the whole order. */
  readonly lineIds: readonly string[]
}

const isChangeOrCancel = (kind: OrderRequestKind): boolean => (CHANGE_OR_CANCEL as readonly string[]).includes(kind)

/** The state of one line, and the ask that gives it (null: none). `asks`: the order's, newest first. */
export function lineStateOf(line: { readonly id: string; readonly quantity: number; readonly closedShortQuantity: number | null }, asks: readonly LineAskOn[]): { readonly state: LineState; readonly askId: string | null } {
  if (line.closedShortQuantity !== null && line.closedShortQuantity >= line.quantity) return { state: 'TAKEN_OUT', askId: null }
  const on = asks.filter((ask) => isChangeOrCancel(ask.kind) && (ask.lineIds.includes(line.id) || (ask.kind === 'CANCEL' && ask.lineIds.length === 0)))
  const waiting = on.find((ask) => isWaitingRequest(ask.status))
  if (waiting) return { state: waiting.status === 'COUNTERED' ? 'COUNTER_OFFER' : 'CHANGE_ASKED', askId: waiting.id }
  // Withdrawn asks say nothing of the line: the newest answered one does.
  const answered = on.find((ask) => ask.status === 'ACCEPTED' || ask.status === 'REFUSED')
  return answered?.status === 'REFUSED' ? { state: 'REFUSED', askId: answered.id } : { state: 'CONFIRMED', askId: null }
}

const SAME: Readonly<Record<Exclude<LineState, 'COUNTER_OFFER' | 'CHANGE_ASKED'>, Words>> = Object.freeze({
  CONFIRMED: { it: 'Confermata', en: 'Confirmed' },
  REFUSED: { it: 'Modifica rifiutata', en: 'Change refused' },
  TAKEN_OUT: { it: 'Tolta dall’ordine', en: 'Taken out' },
})
/** The words of a line's state, as each door says them (the customer's with "voi"). */
export const LINE_STATE_WORDS: Readonly<Record<'customer' | 'office', Readonly<Record<LineState, Words>>>> = Object.freeze({
  customer: { ...SAME, CHANGE_ASKED: { it: 'Modifica chiesta, attende la fabbrica', en: 'Change asked, waits for the factory' }, COUNTER_OFFER: { it: 'Controproposta, tocca a voi', en: 'Counter-offer, your turn' } },
  office: { ...SAME, CHANGE_ASKED: { it: 'Modifica chiesta, attende una risposta', en: 'Change asked, waits for an answer' }, COUNTER_OFFER: { it: 'Controproposta, attende il cliente', en: 'Counter-offer, waits for the customer' } },
})
