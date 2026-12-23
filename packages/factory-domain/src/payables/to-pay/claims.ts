import { minorOf } from '../../costing/ledger/entries'
import { HUNDRED, toDecimal } from '../../tax/decimal'

/**
 * A claim asks the goods' price without VAT; the supplier's credit note gives it back with VAT, at the rate of those goods. `rates`: the VAT rates
 * of their lines on the invoice. null: they are not one rate, and no average is told for it.
 */
export function claimWithVat(net: number, rates: readonly string[]): number | null {
  const [rate, ...others] = [...new Set(rates)]
  if (rate === undefined || others.length > 0) return null
  return minorOf(toDecimal(String(net)).times(HUNDRED.plus(rate)).div(HUNDRED))
}

/** Two sums of the same thing: the supplier rounds its lines, we ours. */
const ROUNDING = 2
export const creditSettles = (credit: number, asked: number): boolean => Math.abs(credit - asked) <= ROUNDING

/** What was kept back for a claim when its invoice was paid, and what became of it. In minor units. */
export interface KeptFacts {
  readonly amount: number
  /** What the credit note gave that is settled with that payment; null: none yet. */
  readonly credited: number | null
  /** A person said that what stayed open is paid, or came in. */
  readonly done: boolean
}

/** What is still open of it: above zero we owe it to the supplier, below zero they gave back more than was kept. */
export const keptOpen = (kept: KeptFacts): number => (kept.done ? 0 : kept.amount - (kept.credited ?? 0))

/**
 *   WAITS         no credit note yet, and the claim still stands: it may come
 *   CREDIT_WAITS  their credit note names the claim and has no yes yet
 *   NO_CREDIT     the claim ended another way (closed, refused, new goods): what was kept back is to pay after all
 *   REST          the credit note gave less than was kept back: the rest is to pay
 *   MORE          it gave more: that is theirs to give back, or to take off a next invoice
 */
export const KEPT_STATES = ['WAITS', 'CREDIT_WAITS', 'NO_CREDIT', 'REST', 'MORE'] as const
export type KeptState = (typeof KEPT_STATES)[number]
export function keptStateOf(kept: KeptFacts, claim: { readonly status: string; readonly remedy: string | null; /** A credit note names it and waits for its yes. */ readonly creditWaits: boolean }): KeptState | null {
  if (kept.done) return null
  if (kept.credited !== null) return creditSettles(kept.credited, kept.amount) ? null : keptOpen(kept) > 0 ? 'REST' : 'MORE'
  if (claim.creditWaits) return 'CREDIT_WAITS'
  return claim.remedy === 'CREDIT' && (claim.status === 'SENT' || claim.status === 'ACCEPTED') ? 'WAITS' : 'NO_CREDIT'
}
