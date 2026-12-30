import { inWords, type BothWords } from '../../core/errors'
import { customerStatusOf, type CustomerOrderStatus, type LeftShipments, type Words } from '../portal-orders/status'
import type { SheetLifeKeeps } from '../orders-sheet/rules'
import type { SalesOrderStatus } from './orders'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; decisions D1, D4; the Owner's words: "the office moves an order from
 * any step to any step, one or many orders, with a reason, Undo and full history"). Pure: THE one rule of the step SHOWN on an order.
 *
 *   facts      SalesOrder.status stays the facts' step (the work orders, quality, the shipments, the settlement and the people's own
 *              acts move it). A step by hand never writes it, so no stock, work order, basket, shipment, DDT, invoice, payment, mail
 *              or milestone moves (the event is sales_order.step_set, never sales_order.status_changed; the audit key `step`).
 *   hand       a SalesOrderStepSet row (factory-db sales.prisma) set by an office person with orders.step (D4: the Owner and the
 *              Administrator; more roles in Admin › Roles): one of HAND_STEPS, never the facts' own step, never on a Closed or
 *              Cancelled order or one waiting for a yes (their own acts decide those), with a reason of 3 to 500 characters.
 *   stands     while its `endedAt` is null — the database ends it by itself (FACTS) when the order's real step changes in any way
 *              (it reached the hand step, or moved past, or back): the trigger on SalesOrder.status, so no writer of the status
 *              changes. Undo ends it (UNDONE, back to the facts); a new move ends it (REPLACED). At most one stands per order.
 *   shown      shownStepOf: the standing hand step, else the facts. EVERY door that shows a step reads it through here: both
 *              order lists (rows, tabs, tiles, counts), both order pages and their header chips, the portal's "Where your order
 *              is", the chat chip, the design desk, the customer's Work list, portal Home, the portal log, search and export.
 *              Late and Today keep following the facts. The "Where" day of a hand step is when it was set.
 *   customer   D1: the order's customer reads the hand step as a plain word ("Shipped"), never "by hand", the reason, who or the
 *              group, and only when the office ticked "Show this step to <customer>" (default on; the partner role reads only
 *              those rows). No mail, no bell.
 *   many       one move of up to STEP_SET_MANY_MAX orders: one step, one reason, one group; Undo of the group ends its standing rows.
 */

/** The steps a person may show by hand, in the order of the order's life (the window's five choices). */
export const HAND_STEPS = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED'] as const satisfies readonly SalesOrderStatus[]
export type HandStep = (typeof HAND_STEPS)[number]

export const isHandStep = (value: unknown): value is HandStep => typeof value === 'string' && (HAND_STEPS as readonly string[]).includes(value)

/** The order states no step is set by hand in: final, or waiting for a yes (their own acts decide them). */
export const STEP_SET_CLOSED_STATUSES = ['CLOSED', 'CANCELLED', 'PENDING_APPROVAL'] as const satisfies readonly SalesOrderStatus[]

/** The reason: 3 to 500 characters (the database's guard says the same). */
export const STEP_SET_REASON_MIN = 3
export const STEP_SET_REASON_MAX = 500
/** One move of many orders: at most 50 (the list's other bulk acts' limit). */
export const STEP_SET_MANY_MAX = 50

/** How a step set by hand ended (the database's SalesOrderStepSetEnd). */
export const STEP_SET_ENDS = ['UNDONE', 'REPLACED', 'FACTS'] as const
export type StepSetEnd = (typeof STEP_SET_ENDS)[number]

/** A standing hand step as a reader holds it (the partner reads only `step` and `setAt`). */
export interface StandingStep {
  readonly step: HandStep
  /** The facts' step when it was set (office only). Given: the row stands only while the facts still say it (the trigger's rule). */
  readonly factStatusAtSet?: SalesOrderStatus | null
}

/** Does this standing hand step still stand over these facts? (The database ends it when the facts move; a read in between agrees.) */
export function stepStands(facts: SalesOrderStatus, standing: StandingStep | null | undefined): standing is StandingStep {
  if (!standing || !isHandStep(standing.step)) return false
  if ((STEP_SET_CLOSED_STATUSES as readonly string[]).includes(facts)) return false
  if (standing.factStatusAtSet != null && standing.factStatusAtSet !== facts) return false
  return standing.step !== facts
}

/** THE shown step: the standing hand step, else the facts. */
export function shownStepOf(facts: SalesOrderStatus, standing: StandingStep | null | undefined): SalesOrderStatus {
  return stepStands(facts, standing) ? standing.step : facts
}

/** The shown step and whether it is set by hand (the office's chip: "Shipped · set by hand"; the portal never reads `byHand`). */
export function shownStepFactsOf(facts: SalesOrderStatus, standing: StandingStep | null | undefined): { readonly step: SalesOrderStatus; readonly byHand: boolean } {
  return stepStands(facts, standing) ? { step: standing.step, byHand: true } : { step: facts, byHand: false }
}

/**
 * The hand steps a list filter keeps (the tabs' SQL: an order with a standing hand step is kept by its hand step, one without by its
 * facts and the filter's shipment split). The Shipped tab keeps a hand Shipped, the Delivered tab a hand Delivered (a hand step has no
 * shipments to split on); every other filter the hand steps among its statuses.
 */
export function handStepsKept(keeps: Pick<SheetLifeKeeps, 'orders' | 'split'>): HandStep[] {
  if (keeps.split === 'DELIVERED') return keeps.orders.includes('DELIVERED') || keeps.orders.includes('SHIPPED') ? ['DELIVERED'] : []
  const kept = HAND_STEPS.filter((step) => keeps.orders.includes(step))
  return keeps.split === 'NOT_DELIVERED' ? kept.filter((step) => step !== 'DELIVERED') : kept
}

// ---- what is asked, and the order's state ------------------------------------------------------------------------------

export const STEP_SET_REFUSALS = ['UNKNOWN_STEP', 'REASON_SHORT', 'REASON_LONG', 'CLOSED', 'CANCELLED', 'WAITS_FOR_YES', 'SAME_AS_FACTS', 'SAME_AS_SHOWN', 'TOO_MANY', 'NONE_STANDS'] as const
export type StepSetRefusal = (typeof STEP_SET_REFUSALS)[number]

/** The office's words of each refusal (IT "tu"). The API answers the English; the web shows its own words by the code. */
export const STEP_SET_REFUSAL_WORDS: Readonly<Record<StepSetRefusal, Words>> = Object.freeze({
  UNKNOWN_STEP: { it: 'Scegli una fase: Confermato, In produzione, Pronto per la spedizione, Spedito o Consegnato.', en: 'Choose a step: Confirmed, In production, Ready to ship, Shipped or Delivered.' },
  REASON_SHORT: { it: `Scrivi il motivo: almeno ${STEP_SET_REASON_MIN} caratteri.`, en: `Write why: at least ${STEP_SET_REASON_MIN} characters.` },
  REASON_LONG: { it: `Il motivo è al massimo ${STEP_SET_REASON_MAX} caratteri.`, en: `The reason is at most ${STEP_SET_REASON_MAX} characters.` },
  CLOSED: { it: "L'ordine è chiuso: la sua fase non si sposta più a mano.", en: 'The order is closed: its step is no longer moved by hand.' },
  CANCELLED: { it: "L'ordine è annullato: la sua fase non si sposta più a mano.", en: 'The order is cancelled: its step is no longer moved by hand.' },
  WAITS_FOR_YES: { it: "L'ordine aspetta un sì: prima va confermato.", en: 'The order waits for a yes: confirm it first.' },
  SAME_AS_FACTS: { it: 'I fatti dicono già questa fase: non serve spostarla a mano.', en: 'The facts already say this step: no move by hand is needed.' },
  SAME_AS_SHOWN: { it: "L'ordine mostra già questa fase, impostata a mano.", en: 'The order already shows this step, set by hand.' },
  TOO_MANY: { it: `Al massimo ${STEP_SET_MANY_MAX} ordini alla volta.`, en: `At most ${STEP_SET_MANY_MAX} orders at a time.` },
  NONE_STANDS: { it: "Su questo ordine non c'è una fase impostata a mano: mostra già i fatti.", en: 'No step set by hand stands on this order: it shows the facts already.' },
})

export interface StepSetProblem {
  readonly code: StepSetRefusal
  readonly path: string
  readonly message: string
  readonly words: BothWords
}

const problem = (code: StepSetRefusal, path: string): StepSetProblem => ({ code, path, ...inWords(STEP_SET_REFUSAL_WORDS[code].en, STEP_SET_REFUSAL_WORDS[code].it) })

/** What is asked, before any order is read (400). */
export function stepSetAskProblems(input: { readonly step: unknown; readonly reason: string }): StepSetProblem[] {
  const out: StepSetProblem[] = []
  if (!isHandStep(input.step)) out.push(problem('UNKNOWN_STEP', 'body/step'))
  const reason = input.reason.trim()
  if (reason.length < STEP_SET_REASON_MIN) out.push(problem('REASON_SHORT', 'body/reason'))
  else if (reason.length > STEP_SET_REASON_MAX) out.push(problem('REASON_LONG', 'body/reason'))
  return out
}

/** Why this order cannot be moved to this step now (409), or null: it can. */
export function stepSetStateProblem(facts: SalesOrderStatus, standing: StandingStep | null | undefined, step: HandStep): StepSetProblem | null {
  if (facts === 'CLOSED') return problem('CLOSED', 'order')
  if (facts === 'CANCELLED') return problem('CANCELLED', 'order')
  if (facts === 'PENDING_APPROVAL') return problem('WAITS_FOR_YES', 'order')
  if (step === facts) return problem('SAME_AS_FACTS', 'body/step')
  if (stepStands(facts, standing) && standing.step === step) return problem('SAME_AS_SHOWN', 'body/step')
  return null
}

/** May this order be moved by hand at all (its row ⋯ and the order page's ⋯ offer "Move to a step…")? */
export const stepSetOpen = (facts: SalesOrderStatus): boolean => !(STEP_SET_CLOSED_STATUSES as readonly string[]).includes(facts)

/** The window's five choices for one order: each step, whether it may be chosen, and the facts' own step ("now: the facts"). */
export function stepChoicesOf(facts: SalesOrderStatus, standing: StandingStep | null | undefined): { readonly step: HandStep; readonly facts: boolean; readonly shown: boolean; readonly refusal: StepSetRefusal | null }[] {
  const shown = shownStepOf(facts, standing)
  return HAND_STEPS.map((step) => ({ step, facts: step === facts || (step === 'SHIPPED' && facts === 'PARTLY_SHIPPED'), shown: step === shown, refusal: stepSetStateProblem(facts, standing, step)?.code ?? null }))
}

/**
 * The step the CUSTOMER reads (its door passes a hand step only when the office showed it, D1): the hand step as a plain word while it
 * stands — never the shipments' word over it (Delivered → Shipped by hand reads Shipped) — else the facts said the customer's way.
 */
export function customerStepOf(facts: SalesOrderStatus, hand: HandStep | null | undefined, shipments: LeftShipments): CustomerOrderStatus {
  return hand && stepStands(facts, { step: hand }) ? hand : customerStatusOf(facts, shipments)
}
