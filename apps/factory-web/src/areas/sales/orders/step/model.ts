import { HAND_STEPS, STEP_SET_MANY_MAX, STEP_SET_REASON_MAX, STEP_SET_REASON_MIN, STEP_SET_REFUSAL_WORDS, isHandStep, stepChoicesOf, stepSetOpen, type HandStep, type StepSetRefusal } from '@nexus/factory-domain/sales/orders/step-set'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; D1, D4): the window's pure rules — one order or many, the five step cards,
 * "What changes", "What does NOT move" (each with its real door), the reason (needed), the show-to-customer tick, the act's words and
 * why it holds; the header chip and the Where line of a standing hand step. The ONE rule of what may move is the domain's
 * (sales/orders/step-set: stepChoicesOf, stepSetOpen); its refusal words are the domain's too (never a web copy).
 */

/** A word of the `orders` catalogue (`stepByHand.*`), with its params. */
export interface Say {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** An order as the window reads it: its facts' status and the hand step standing on it (none: null). */
export interface StepOrder {
  readonly id: string
  readonly number: string
  readonly status: SalesOrderStatus
  readonly version?: number
  readonly hand: HandStep | null
}

export { HAND_STEPS, isHandStep, STEP_SET_MANY_MAX, STEP_SET_REASON_MAX, type HandStep }

/** The step's word key (`stepByHand.step.<STEP>`): the design's own five words. */
export const stepKey = (step: HandStep): string => `stepByHand.step.${step}`

/** The facts' word key of any status (the nine): `stepByHand.facts.<STATUS>`. */
export const factsKey = (status: SalesOrderStatus): string => `stepByHand.facts.${status}`

/** "Move to a step…" is offered on this order (its ⋯, the row's ⋯): a reader with orders.step, an order that may move. */
export const stepOffered = (can: boolean, status: SalesOrderStatus): boolean => can && stepSetOpen(status)

export interface StepCard {
  readonly step: HandStep
  /** The facts' own step: the card says "now: the facts". */
  readonly facts: boolean
  /** The step shown now (a hand step standing): "now". */
  readonly shown: boolean
  /** Why it cannot be picked (one order only), in the person's language; null: it may. */
  readonly held: string | null
}

/** The five cards for one order (the domain's choices); for many: every card may be picked, each order is told on its own. */
export function stepCardsOf(orders: readonly StepOrder[], locale: 'it' | 'en'): StepCard[] {
  const only = orders.length === 1 ? orders[0]! : null
  if (!only) return HAND_STEPS.map((step) => ({ step, facts: false, shown: false, held: null }))
  return stepChoicesOf(only.status, only.hand ? { step: only.hand } : null).map((choice) => ({ step: choice.step, facts: choice.facts, shown: choice.shown, held: choice.refusal ? refusalWords(choice.refusal, locale) : null }))
}

export const refusalWords = (code: StepSetRefusal | string, locale: 'it' | 'en'): string => (code in STEP_SET_REFUSAL_WORDS ? STEP_SET_REFUSAL_WORDS[code as StepSetRefusal][locale] : code)

/** "What does NOT move": each part and its real door (under the company's prefix). */
export interface KeepLine {
  readonly key: 'stock' | 'work' | 'shipments' | 'ddt' | 'money'
  readonly door: { readonly words: string; readonly href: string }
}

export function keepsOf(prefix: string): KeepLine[] {
  return [
    { key: 'stock', door: { words: 'stepByHand.keep.door.stock', href: `${prefix}/warehouse/stock` } },
    { key: 'work', door: { words: 'stepByHand.keep.door.work', href: `${prefix}/production/baskets` } },
    { key: 'shipments', door: { words: 'stepByHand.keep.door.shipments', href: `${prefix}/warehouse/shipments` } },
    { key: 'ddt', door: { words: 'stepByHand.keep.door.ddt', href: `${prefix}/warehouse/shipments` } },
    { key: 'money', door: { words: 'stepByHand.keep.door.money', href: `${prefix}/finance/invoices` } },
  ]
}

/** "What changes": the step shown everywhere, what the customer reads (ticked or not), the history. */
export function changesOf(input: { readonly customer: string | null; readonly showCustomer: boolean; readonly count: number }): Say[] {
  const out: Say[] = [{ key: input.count > 1 ? 'stepByHand.change.shownMany' : 'stepByHand.change.shown', params: { count: input.count } }]
  if (input.customer) out.push({ key: input.showCustomer ? 'stepByHand.change.customer' : 'stepByHand.change.customerNot', params: { customer: input.customer } })
  else out.push({ key: input.showCustomer ? 'stepByHand.change.customers' : 'stepByHand.change.customersNot' })
  out.push({ key: 'stepByHand.change.history' })
  return out
}

/** Why the act holds (the button stays, says why), or null: it acts. */
export function stepHeld(input: { readonly step: HandStep | null; readonly reason: string; readonly cards: readonly StepCard[]; readonly count: number }): Say | null {
  if (input.count > STEP_SET_MANY_MAX) return { key: 'stepByHand.held.tooMany', params: { max: STEP_SET_MANY_MAX } }
  if (!input.step) return { key: 'stepByHand.held.pick' }
  if (input.cards.find((card) => card.step === input.step)?.held) return { key: 'stepByHand.held.card' }
  const reason = input.reason.trim()
  if (reason.length < STEP_SET_REASON_MIN) return { key: 'stepByHand.held.reason', params: { min: STEP_SET_REASON_MIN } }
  if (reason.length > STEP_SET_REASON_MAX) return { key: 'stepByHand.held.reasonLong', params: { max: STEP_SET_REASON_MAX } }
  return null
}

/** The act's words: "Move to Shipped" · "Move 3 to Shipped" (no step yet: "Move to a step"). */
export function actWordsOf(step: HandStep | null, count: number): Say {
  if (!step) return { key: count > 1 ? 'stepByHand.actNoneMany' : 'stepByHand.actNone', params: { count } }
  return { key: count > 1 ? 'stepByHand.actMany' : 'stepByHand.act', params: { count, stepKey: stepKey(step) } }
}

/** The orders a move of many takes (open ones only) and how many it leaves (a closed, cancelled or waiting order). */
export function stepPlanOf<T extends { readonly status: SalesOrderStatus }>(rows: readonly T[]): { readonly go: T[]; readonly other: number } {
  const go = rows.filter((row) => stepSetOpen(row.status))
  return { go, other: rows.length - go.length }
}

/** What a move of many said, in a line: "3 orders now show Shipped · 1 stays (SO-…: …)". */
export function manyDoneWords(answer: { readonly moved: readonly unknown[]; readonly stay: readonly { readonly number: string; readonly code: string }[]; readonly unseen: number }, step: HandStep, locale: 'it' | 'en'): Say[] {
  const out: Say[] = [{ key: 'stepByHand.done.many', params: { count: answer.moved.length, stepKey: stepKey(step) } }]
  if (answer.stay.length > 0) out.push({ key: 'stepByHand.done.stay', params: { count: answer.stay.length, list: answer.stay.map((entry) => `${entry.number}: ${refusalWords(entry.code, locale)}`).join(' ') } })
  if (answer.unseen > 0) out.push({ key: 'stepByHand.done.unseen', params: { count: answer.unseen } })
  return out
}

// ---- the header chip and the Where line while a hand step stands -----------------------------------------------------------------

export interface StandingHand {
  readonly step: HandStep
  readonly factStatus: string
  readonly setAt: string
  readonly setBy: { readonly name: string } | null
  readonly reason: string
  readonly showCustomer: boolean
  readonly group: { readonly id: string; readonly standing: number } | null
}

export interface HandChip {
  readonly step: HandStep
  /** "The facts say: …" — the facts' word key. */
  readonly facts: string
  /** Undo (orders.step only): one order, or its whole group ("Undo (all 3)"). */
  readonly undo: Say | null
  /** Who, when, why — the Where line's second line (the office's own read). */
  readonly by: string | null
  readonly at: string
  readonly reason: string
  /** Not shown to the customer: the chip says so. */
  readonly hidden: boolean
}

/** The chip of a standing hand step (null: the order shows its facts). */
export function handChipOf(hand: StandingHand | null | undefined, may: boolean): HandChip | null {
  if (!hand || !isHandStep(hand.step)) return null
  const group = hand.group && hand.group.standing > 1 ? hand.group.standing : null
  return {
    step: hand.step,
    facts: factsKey(hand.factStatus as SalesOrderStatus),
    undo: may ? (group ? { key: 'stepByHand.undoGroup', params: { count: group } } : { key: 'stepByHand.undo' }) : null,
    by: hand.setBy?.name ?? null,
    at: hand.setAt,
    reason: hand.reason,
    hidden: !hand.showCustomer,
  }
}

/** A Say in the person's words: `{step}` filled from its `stepKey` (the catalogue's own step word). */
export function sayText(say: Say, t: (key: string, params?: Record<string, string | number>) => string): string {
  const { stepKey: key, ...rest } = say.params ?? {}
  return t(say.key, typeof key === 'string' ? { ...rest, step: t(key) } : rest)
}
