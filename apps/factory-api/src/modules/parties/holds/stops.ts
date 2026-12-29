import { said } from '@nexus/factory-domain/core/errors'
import type { FactoryClient } from '@nexus/factory-db'
import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { holdStopWords, type HoldReason, type HoldStage } from '@nexus/factory-domain/parties/holds/holds'
import { NOBODY_PASSES, orderStopCheck, type OrderStopMay } from '@nexus/factory-domain/sales/orders/order-stops'
import type { QuoteIssue } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { poNumberProblemFor } from '../company-terms/in-force'
import { holdsInForce } from './holds'

/**
 * What a customer's hold and its terms per company stop (B-W2b-290; SAL-023, SAL-013), for the modules that make the
 * records: one call each, inside their own command (office or system scope: the partner and the floor read no hold).
 *
 *   holdQuoteIssues(db, …)         a quote of a company where the customer is on hold: a WARNING issue (the quote goes on)
 *                                  — sales/quotes views.ts readFacts
 *   orderTakingChecks(db, …)       owr-s2-ov3 (BLOCKS A16, A17; the override kit): a new order of the customer with the
 *                                  company — on hold (ACCOUNT_ON_HOLD), without the PO number its terms require
 *                                  (PO_NUMBER_REQUIRED) — as the kit's checks, passed with a reason by who may
 *                                  (factory-domain sales/orders/order-stops): sales/orders manual.ts planManualOrder (a typed
 *                                  order, the office Confirm, the import's check) and make.ts (POST /sales/orders)
 *   orderWaitFor(db, …)            the order of an accepted quote is not made while the customer is on hold for the
 *                                  quote's company, nor without its PO number where the company's terms require one:
 *                                  the wait, or null — sales/orders make.ts at an acceptance (the acceptance stays; POST
 *                                  /sales/orders makes it later, with the PO number or with a reason) and the quote's read
 *
 * owr-s2-21 (the Owner, 2026-11-30 13:02, "Follow the design": P/rec.js:476-479 "for new orders … Running orders go on"): a hold
 * stops only new orders and the office's Confirm. Running orders go on and ship — `assertNotOnHold` (a new shipment, a shipment
 * leaving) is gone with the SHIPMENT stage; the credit check at the shipment (sales/credit) is not a hold of this file.
 */

type Reader = FactoryClient | CommandTx

export interface PartyAt {
  readonly partyId: string
  readonly companyId: string
}

const codeOf = async (db: Reader, partyId: string): Promise<string> => (await db.party.findUnique({ where: { id: partyId }, select: { code: true } }))?.code ?? 'The customer'

/** The words of the holds in force for the party with the company at `stage`, or null when none is in force. */
export async function holdWordsAt(db: Reader, at: PartyAt, stage: HoldStage): Promise<string | null> {
  const holds = await holdsInForce(db, at.partyId, at.companyId)
  if (holds.length === 0) return null
  return holdStopWords(await codeOf(db, at.partyId), holds.map((hold) => ({ reason: hold.reason as HoldReason, words: hold.words })), stage)
}

/** The quote's warning while the customer is on hold for its company (none otherwise). */
export async function holdQuoteIssues(db: Reader, at: PartyAt): Promise<QuoteIssue[]> {
  const words = await holdWordsAt(db, at, 'QUOTE')
  return words ? [{ code: 'ACCOUNT_ON_HOLD', severity: 'WARNING', path: 'party/hold', message: words, lineId: null, size: null }] : []
}

export type OrderWait = 'ACCOUNT_ON_HOLD' | 'PO_NUMBER_REQUIRED'

/**
 * owr-s2-ov3 (BLOCKS A16, A17): what stops a new order of the party with the company, in this order — a hold in force (its words),
 * then a PO number its terms require and nobody gave — each the kit's check, passable by `may` (parties.hold, orders.manage).
 */
export async function orderTakingChecks(db: Reader, at: PartyAt, customerRef: string | null | undefined, may: OrderStopMay): Promise<CheckResult[]> {
  const checks: CheckResult[] = []
  const held = await holdWordsAt(db, at, 'ORDER')
  if (held) checks.push(orderStopCheck('ACCOUNT_ON_HOLD', held, may))
  const missing = await poNumberProblemFor(db, { id: at.partyId, code: await codeOf(db, at.partyId) }, at.companyId, customerRef)
  if (missing) checks.push(orderStopCheck('PO_NUMBER_REQUIRED', missing, may))
  return checks
}

/** Why the order of an accepted quote is not made now, or null: a hold in force first, then a missing PO number. */
export async function orderWaitFor(db: Reader, at: PartyAt, customerRef: string | null | undefined): Promise<OrderWait | null> {
  return ((await orderTakingChecks(db, at, customerRef, NOBODY_PASSES))[0]?.code as OrderWait | undefined) ?? null
}

/** The words of a wait (the quote's read). */
export async function orderWaitWords(db: Reader, at: PartyAt, wait: OrderWait, customerRef: string | null | undefined): Promise<string> {
  if (wait === 'ACCOUNT_ON_HOLD') return (await holdWordsAt(db, at, 'ORDER')) ?? said('The customer is on hold: the order waits until the hold is released.', 'Il cliente è bloccato: l’ordine aspetta che il blocco si tolga.')
  return (await poNumberProblemFor(db, { id: at.partyId, code: await codeOf(db, at.partyId) }, at.companyId, customerRef)) ?? said('The customer\'s order number is needed.', 'Serve il numero d’ordine del cliente.')
}
