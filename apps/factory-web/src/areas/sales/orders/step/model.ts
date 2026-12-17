import { HAND_STEPS, STEP_SET_MANY_MAX, STEP_SET_REASON_MAX, STEP_SET_REASON_MIN, STEP_SET_REFUSAL_WORDS, isHandStep, stepChoicesOf, stepSetOpen, type HandStep, type StepSetRefusal } from '@nexus/factory-domain/sales/orders/step-set'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import type { ReactNode } from 'react'
import { isApiError, issuePath } from '../../../../lib/api/errors'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; D1, D4): the window's pure rules — one order or many, the five step cards,
 * "What changes", "What does NOT move" (each with its real door), the reason (needed), the show-to-customer tick, the act's words and
 * why it holds; the header chip and the Where line of a standing hand step. The ONE rule of what may move is the domain's
 * (sales/orders/step-set: stepChoicesOf, stepSetOpen); its refusal words are the domain's too (never a web copy).
 */

/** The catalogue's translate (`useT('orders')`). */
export type Words = (key: string, params?: Record<string, string | number>) => string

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
  /** One order: its subject, in the window's line under the name ("Race suits 2027 · Seed Racing · the facts say: …"). */
  readonly subject?: string | null
  /** Many: the order's small picture in its chip (the host's own picture part); absent: the calm mark. */
  readonly picture?: ReactNode
}

export { HAND_STEPS, isHandStep, STEP_SET_MANY_MAX, STEP_SET_REASON_MAX, type HandStep }

/** The step's word key (`stepByHand.step.<STEP>`): the design's own five words. */
export const stepKey = (step: HandStep): string => `stepByHand.step.${step}`

/** The small word under a step in its card: "gone to the customer". */
export const stepSmallKey = (step: HandStep): string => `stepByHand.small.${step}`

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

/**
 * "What changes" (pictures 18, 19): the step shown — "Shipped · set by hand", or "the one you pick" before a pick —, a line in the history
 * and a note in the order chat (the server writes both with the step: orders/step-set.ts). What the customer reads stands at its own tick.
 */
export interface ChangeLine {
  readonly key: 'shown' | 'history' | 'chat'
  readonly words: string
  /** The step in bold after the words ("shown" only): picked or not yet. */
  readonly step?: Say
}
export function changesOf(step: HandStep | null, count: number): ChangeLine[] {
  return [
    { key: 'shown', words: count > 1 ? 'stepByHand.change.shownMany' : 'stepByHand.change.shown', step: step ? { key: 'stepByHand.shown', params: { stepKey: stepKey(step) } } : { key: 'stepByHand.change.unpicked' } },
    { key: 'history', words: 'stepByHand.change.history' },
    { key: 'chat', words: 'stepByHand.change.chat' },
  ]
}

/** The line under the window's name: one order's subject, customer and facts; many: what the move is. */
export function windowLineOf(orders: readonly StepOrder[], customers: readonly string[], t: Words): string {
  const only = orders.length === 1 ? orders[0]! : null
  if (!only) return t('stepByHand.subMany')
  return [only.subject, customers[0], t('stepByHand.subFacts', { step: t(factsKey(only.status)) })].filter((part): part is string => !!part).join(' · ')
}

/** "Show this step to Seed Racing" · "… to the customers: Seed Racing, Northline" (five named, then "+ n"); no name read: "to the customer". */
export const CUSTOMERS_NAMED = 5
export function showWordsOf(customers: readonly string[]): Say {
  if (customers.length === 0) return { key: 'stepByHand.showNoName' }
  if (customers.length === 1) return { key: 'stepByHand.show', params: { customer: customers[0]! } }
  const more = customers.length - CUSTOMERS_NAMED
  return { key: 'stepByHand.showMany', params: { customers: [...customers.slice(0, CUSTOMERS_NAMED), ...(more > 0 ? [`+ ${more}`] : [])].join(', ') } }
}

/** Under the tick: what they read (ticked or not). */
export function showHintOf(step: HandStep | null, show: boolean): Say {
  if (!show) return { key: 'stepByHand.showHintOff' }
  return step ? { key: 'stepByHand.showHint', params: { stepKey: stepKey(step) } } : { key: 'stepByHand.showHintNone' }
}

/** The last line: when the facts take over again — a real shipment ends a "Shipped"; any other step: the next real move. */
export const noteKeyOf = (step: HandStep | null): string => (step === 'SHIPPED' ? 'stepByHand.noteShipped' : 'stepByHand.note')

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

/** Under the orders of a move of many: how many ticked rows stay, and why (none: nothing is said). */
export function staysOf(stays: { readonly other: number; readonly later: number } | undefined): Say[] {
  return [
    ...(stays && stays.later > 0 ? [{ key: 'stepByHand.stays.later', params: { count: stays.later, max: STEP_SET_MANY_MAX } }] : []),
    ...(stays && stays.other > 0 ? [{ key: 'stepByHand.stays.other', params: { count: stays.other } }] : []),
  ]
}

/**
 * Why a move or an Undo did not go through, in the person's language. "Someone changed this order a moment ago" only for a stale version (the
 * 409's issue `version`); a refusal (issue `refusal/<CODE>`, of many `refusal/<CODE>/<number>`) in the domain's own words; anything else as
 * the API says it.
 */
export function failedWordsOf(error: unknown, failed: 'stepByHand.failed' | 'stepByHand.undoFailed', locale: 'it' | 'en', t: Words): string {
  if (!isApiError(error)) return t(failed, { why: t('stepByHand.refusedOther') })
  const paths = error.issues.map(issuePath)
  if (error.kind === 'conflict' && paths.includes('version')) return t('stepByHand.stale')
  const refusals = paths.flatMap((path) => {
    const [, code, number] = /^refusal[/.]([A-Z_]+)(?:[/.](.+))?$/.exec(path) ?? []
    return code && code in STEP_SET_REFUSAL_WORDS ? [{ words: refusalWords(code, locale), number }] : []
  })
  if (refusals.length === 0) return t(failed, { why: error.message })
  return t(failed, { why: refusals.map(({ words, number }) => (number && refusals.length > 1 ? `${number}: ${words}` : words)).join(' ') })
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

/**
 * The hand step in the strip of "Where it is now" (picture 01): "Now · set by hand" under it, the pill "facts: Ready to ship" where the
 * facts stand. A step the strip has no place for (Ready to ship stands in In production) says its own word under it.
 */
export interface LifeHand {
  readonly step: HandStep
  readonly now: string
  /** A narrow card: "by hand". */
  readonly nowShort: string
  readonly facts: string
  /** A narrow card's short word of In production ("In prod."). */
  readonly makingShort: string
  /** The facts: only a part of the order left (Shipped is not ticked). */
  readonly partly: boolean
}
export function lifeHandOf(hand: StandingHand | null | undefined, t: Words): LifeHand | null {
  const chip = handChipOf(hand, false)
  if (!chip) return null
  return {
    step: chip.step,
    now: chip.step === 'READY' ? t('stepByHand.shown', { step: t(stepKey('READY')) }) : t('stepByHand.nowByHand'),
    nowShort: t('stepByHand.byHand'),
    facts: t('stepByHand.factsChip', { step: t(chip.facts) }),
    makingShort: t('stepByHand.makingShort'),
    partly: hand?.factStatus === 'PARTLY_SHIPPED',
  }
}

/** A Say in the person's words: `{step}` filled from its `stepKey` (the catalogue's own step word). */
export function sayText(say: Say, t: Words): string {
  const { stepKey: key, ...rest } = say.params ?? {}
  return t(say.key, typeof key === 'string' ? { ...rest, step: t(key) } : rest)
}
