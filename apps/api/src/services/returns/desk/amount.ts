/**
 * Returns — how much goes back. ONE sum for the row ("Pay €109.90"), the question, the station and the payment itself. PURE.
 *
 *   for each piece   what it cost the buyer, less what is taken off for wear: one percent for all, or each piece its own (by its grade)
 *   + first shipping the law (Directive 2011/83/EU art. 13): the cheapest shipping goes back when ALL of the order comes back
 *   − the way back   when the buyer pays it and we paid the label
 *   − the fee        from Rules, only after the 14 days of the law
 *
 * Never more than is left on the order. Everything in cents of the order's money. An amount nobody knows is null, never 0.
 */
import { OUR_FAULT, type ReasonId } from '@nexus/shared/returns'

export interface AmountPiece { itemId: string; paidCents: number | null; /** An amount a person typed for these pieces. */ typedCents?: number | null; /** Taken off this piece; absent = the percent for all of them. */ offPercent?: number | null }
export interface AmountInput {
  pieces: readonly AmountPiece[]
  offPercent: number
  firstShipping: { cents: number | null; on: boolean }
  wayBack: { cents: number | null; by: 'US' | 'BUYER' }
  feePercent: number
  /** Went back already for these pieces, as the channel's money list says. It comes off at the end. */
  paidThereCents?: number
  /** What is left on the order after every payment that is known; null = the order's price is not known. */
  leftCents: number | null
}
export interface Amount { pieces: Array<{ itemId: string; paidCents: number | null; cents: number }>; offCents: number; firstShippingCents: number; wayBackCents: number; feeCents: number; /** null = a price is not known, so a person must type it. */ cents: number | null; capped: boolean }

const off = (cents: number, percent: number) => Math.round((cents * (100 - Math.min(100, Math.max(0, percent)))) / 100)

export function workOut(input: AmountInput): Amount {
  const pieces = input.pieces.map((p) => ({ itemId: p.itemId, paidCents: p.paidCents, cents: p.typedCents ?? (p.paidCents === null ? 0 : off(p.paidCents, p.offPercent ?? input.offPercent)) }))
  const known = input.pieces.every((p) => p.paidCents !== null || (p.typedCents ?? null) !== null)
  const goods = pieces.reduce((n, p) => n + p.cents, 0)
  const offCents = pieces.reduce((n, p) => n + Math.max(0, (p.paidCents ?? p.cents) - p.cents), 0)
  const firstShippingCents = input.firstShipping.on ? input.firstShipping.cents ?? 0 : 0
  const wayBackCents = input.wayBack.by === 'BUYER' ? input.wayBack.cents ?? 0 : 0
  const feeCents = Math.round((goods * Math.max(0, input.feePercent)) / 100)
  const sum = Math.max(0, goods + firstShippingCents - wayBackCents - feeCents)
  const there = input.paidThereCents ?? 0
  const capped = input.leftCents !== null && sum > input.leftCents
  return { pieces, offCents, firstShippingCents, wayBackCents, feeCents, cents: known ? Math.max(0, (capped ? input.leftCents! : sum) - there) : null, capped }
}

/** The buyer keeps the goods for an amount a person offered: that amount, never more than is left. */
export const agreedAmount = (amount: Amount, agreedCents: number | null, leftCents: number | null): Amount => (agreedCents === null ? amount : { ...amount, cents: leftCents === null ? agreedCents : Math.min(agreedCents, leftCents), capped: leftCents !== null && agreedCents > leftCents })

/** Nothing is taken off when the goods were not right: that is our fault, not wear. */
export const offOf = (reason: ReasonId, gradePercent: number): number => (OUR_FAULT.includes(reason) ? 0 : gradePercent)
/**
 * What wear takes off when nobody said a percent. The same for all pieces: that one. Two grades: each piece its own (`each`, in the
 * order of the pieces), never the worst one for all of them.
 */
export function offByGrade(reason: ReasonId, pieces: ReadonlyArray<{ gradePercent: number | null; odd: boolean }>): { all: number; each: null } | { all: null; each: number[] } {
  const each = pieces.map((p) => (p.odd || p.gradePercent === null ? 0 : offOf(reason, p.gradePercent)))
  const judged = [...new Set(each.filter((_, i) => !pieces[i].odd))]
  return judged.length > 1 ? { all: null, each } : { all: judged[0] ?? 0, each: null }
}
/** Who pays the way back: we do when the goods were not right, else the rule of the channel decides. */
export const wayBackBy = (reason: ReasonId, rule: 'US' | 'BUYER', said?: string | null): 'US' | 'BUYER' => (said === 'US' || said === 'BUYER' ? said : OUR_FAULT.includes(reason) ? 'US' : rule)
