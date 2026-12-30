import { said, type Issue, inWords } from '../../core/errors'
import type { CurrencyCode, MinorUnits } from '../../core/money'
import { isFinal, type ReturnStatus, type Words } from './rules'

/**
 * s4 (N28): the two amounts of a return row, pure — the customer's ("Your amount", side BRAND) beside the factory's ("Factory
 * amount", side FACTORY), the shape of the Prices sheet's check (../brand-prices/match.ts) and its accept (../brand-prices/
 * accept.ts). apps/factory-api reads them (factory-db ReturnPriceProposal) and says these rules in words before the
 * …_returns_grid_guards trigger would refuse the same.
 *
 *   a proposal     one row per amount a side gives for ALL the row's pieces, net, in minor units, ≥ 0, in the case's currency.
 *                  One in force per side per row; a new one withdraws the old (never deleted, never changed but its withdraw).
 *   an accept      "Take the other side's amount": a proposal of the accepting side with `acceptsId` = the other side's
 *                  in-force row, same amount. AGREED while both rows are in force; when either side gives a new amount the
 *                  accepted row is withdrawn and the row reads by its amounts again, by itself.
 *   the check      computed on every read, never stored: EQUAL (same amount, not taken), NOT_EQUAL, AGREED (taken), NONE
 *                  (a side has no amount). `amountDiff` = factory − brand on BOTH doors (the Owner's rule, session 2's
 *                  words: "≠ −40.00" when the factory's is 40.00 lower).
 *   Decide         an amount never makes a credit note: Accept only fills Decide's starting credit of a CREDIT_ONLY line,
 *                  never above what the line is worth (rules.ts defaultCredit, the law's cap); `aboveValue` warns.
 *
 * The money wall: every output has a money name (`brandAmount`, `factoryAmount`, `amountMatch`, `amountDiff`, `agreedAmount`,
 * `aboveValue` beside them), so a contract that carries it marks it `money.price` and the grain filter keeps it from anyone
 * without the price grain — the floor never. Next-step words of a case come from its status only, never from these (review #14).
 */

export const RETURN_PRICE_SIDES = ['BRAND', 'FACTORY'] as const
export type ReturnPriceSide = (typeof RETURN_PRICE_SIDES)[number]

export const AMOUNT_MATCHES = ['EQUAL', 'NOT_EQUAL', 'AGREED', 'NONE'] as const
export type AmountMatch = (typeof AMOUNT_MATCHES)[number]

export const AMOUNT_LIMITS = Object.freeze({
  /** The largest amount in minor units (999,999.99 × 1000). */
  amount: 999_999_999,
  /** The words with an amount (an accept's reason), trimmed. */
  note: 1000,
  /** A take-back's or an office accept's reason, trimmed (the guard's withdraw reason is 1–500). */
  reason: 500,
  /** The office's reason has at least this many characters. */
  reasonMin: 3,
})

/** One amount of a row, as ReturnPriceProposal stores it. */
export interface AmountRow {
  readonly id: string
  readonly side: ReturnPriceSide
  /** For all the row's pieces, net, minor units. */
  readonly amount: MinorUnits
  readonly currency: CurrencyCode
  /** An accept: the other side's row whose amount it takes; null: an amount of its own. */
  readonly acceptsId: string | null
  readonly withdrawnAt: Date | string | null
}

/** A side's amount in force among a row's amounts (one at most: the store's partial unique), or null. */
export const inForceOf = <Row extends AmountRow>(rows: readonly Row[], side: ReturnPriceSide): Row | null =>
  rows.find((row) => row.side === side && row.withdrawnAt === null) ?? null

export interface AmountCheckInput {
  /** The customer's amount in force (side BRAND), or none. */
  readonly brand: AmountRow | null | undefined
  /** The factory's amount in force (side FACTORY), or none. */
  readonly factory: AmountRow | null | undefined
  /** What the row's pieces are worth (net, minor units); null: no price known (a free row, a line without a price). */
  readonly value: MinorUnits | null
}

export interface AmountCheck {
  readonly brandAmount: MinorUnits | null
  readonly factoryAmount: MinorUnits | null
  readonly amountMatch: AmountMatch
  /** Factory − brand (both doors); null when a side has no amount or the two are in different currencies. */
  readonly amountDiff: MinorUnits | null
  /** The amount both sides stand on (AGREED or EQUAL); null otherwise. */
  readonly agreedAmount: MinorUnits | null
  /** The agreed amount is above what the row is worth: Decide starts from the value instead (a warning, never a refusal). */
  readonly aboveValue: boolean
}

const live = (row: AmountRow | null | undefined): AmountRow | null => (row && row.withdrawnAt === null ? row : null)

/** Whether the two in-force rows are an accept of one another (same amount and currency). */
export const isAgreed = (brand: AmountRow | null | undefined, factory: AmountRow | null | undefined): boolean => {
  const b = live(brand)
  const f = live(factory)
  if (!b || !f || b.amount !== f.amount || b.currency !== f.currency) return false
  return b.acceptsId === f.id || f.acceptsId === b.id
}

/** An amount above the value (a value not known is never exceeded: the credit is refused there for its own reason). */
export const aboveValueOf = (amount: MinorUnits | null, value: MinorUnits | null): boolean => amount !== null && value !== null && amount > value

/** The check of one row (see the header). */
export function amountCheckOf(input: AmountCheckInput): AmountCheck {
  const brand = live(input.brand)
  const factory = live(input.factory)
  const brandAmount = brand?.amount ?? null
  const factoryAmount = factory?.amount ?? null
  if (!brand || !factory) return { brandAmount, factoryAmount, amountMatch: 'NONE', amountDiff: null, agreedAmount: null, aboveValue: false }
  const sameCurrency = brand.currency === factory.currency
  const amountMatch: AmountMatch = isAgreed(brand, factory) ? 'AGREED' : sameCurrency && brand.amount === factory.amount ? 'EQUAL' : 'NOT_EQUAL'
  const agreedAmount = amountMatch === 'NOT_EQUAL' ? null : brand.amount
  return {
    brandAmount,
    factoryAmount,
    amountMatch,
    amountDiff: sameCurrency ? factory.amount - brand.amount : null,
    agreedAmount,
    aboveValue: aboveValueOf(agreedAmount, input.value),
  }
}

/** The shape of an amount as typed (and its words), each at body/<field>. */
export function proposalProblems(amount: unknown, note?: string | null | undefined): Issue[] {
  const problems: Issue[] = []
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0 || amount > AMOUNT_LIMITS.amount) problems.push({ path: 'body/amount', ...inWords(`An amount of 0 or more, in cents, at most ${AMOUNT_LIMITS.amount}.`, 'Un importo di 0 o più, non troppo grande.') })
  if (note !== null && note !== undefined && (note.trim() === '' || note.trim().length > AMOUNT_LIMITS.note)) problems.push({ path: 'body/note', ...inWords(`Words of 1 to ${AMOUNT_LIMITS.note} characters, or none.`, `Parole da 1 a ${AMOUNT_LIMITS.note} caratteri, o nessuna.`) })
  return problems
}

// ---- refusals (409 `returnAmount/<CODE>`) --------------------------------------------------------------------------

export const AMOUNT_REFUSALS = ['CLOSED', 'DECIDED', 'REMOVED', 'NOTHING_TO_ACCEPT', 'STALE', 'AGREED_ALREADY', 'NOT_AGREED'] as const
export type AmountRefusal = (typeof AMOUNT_REFUSALS)[number]

/** The refusals in words (both doors; Italian impersonal). */
export const AMOUNT_REFUSAL_WORDS: Readonly<Record<AmountRefusal, Words>> = Object.freeze({
  CLOSED: { en: 'This return is closed: its amounts stay as they were.', it: 'Questo reso è chiuso: i suoi importi restano come erano.' },
  DECIDED: { en: 'This row is decided: its amount changes no more.', it: 'Questa riga è decisa: il suo importo non cambia più.' },
  REMOVED: { en: 'This row was taken out: put it back first.', it: 'Questa riga è stata tolta: va rimessa prima.' },
  NOTHING_TO_ACCEPT: { en: 'The other side has no amount for this row: there is nothing to take.', it: "L'altra parte non ha un importo per questa riga: non c'è nulla da accettare." },
  STALE: { en: 'The amount changed since it was read: read it again, then take it.', it: "L'importo è cambiato da quando è stato letto: rileggerlo, poi accettarlo." },
  AGREED_ALREADY: { en: 'The two amounts of this row agree already.', it: 'I due importi di questa riga sono già concordi.' },
  NOT_AGREED: { en: "The other side's amount was not taken on this row: there is nothing to take back.", it: "L'importo dell'altra parte non è stato accettato su questa riga: non c'è nulla da ritirare." },
})

/** Why a row's amounts may not change now (CLOSED, REMOVED or DECIDED), or null: the RMA open, the row live and not decided. */
export function amountRefusalOf(facts: { readonly status: ReturnStatus; readonly decided: boolean; readonly removed?: boolean | undefined }): 'CLOSED' | 'REMOVED' | 'DECIDED' | null {
  if (isFinal(facts.status)) return 'CLOSED'
  if (facts.removed === true) return 'REMOVED'
  if (facts.decided) return 'DECIDED'
  return null
}

/**
 * Why a side may not take the other side's amount (NOTHING_TO_ACCEPT, STALE, AGREED_ALREADY), or null. `seen` = the other
 * side's amount as the person read it: a different amount now is STALE (read it again).
 */
export function acceptRefusalOf(facts: { readonly own: AmountRow | null | undefined; readonly other: AmountRow | null | undefined; readonly seen: MinorUnits }): 'NOTHING_TO_ACCEPT' | 'STALE' | 'AGREED_ALREADY' | null {
  const other = live(facts.other)
  if (!other) return 'NOTHING_TO_ACCEPT'
  if (other.amount !== facts.seen) return 'STALE'
  const own = live(facts.own)
  if (own && own.currency === other.currency && own.amount === other.amount) return 'AGREED_ALREADY'
  return null
}

/** Why a side may not take back its accept (NOT_AGREED: its amount in force is not an accept), or null. */
export const takeBackRefusalOf = (own: AmountRow | null | undefined): 'NOT_AGREED' | null => (live(own)?.acceptsId ? null : 'NOT_AGREED')

/** The cell's warning when an amount is above what the row is worth (never a refusal). */
export const ABOVE_VALUE_WORDS: Words = Object.freeze({
  en: 'Above what this row is worth: a credit note never goes above that, so Decide starts from the value.',
  it: 'Sopra il valore di questa riga: una nota di credito non lo supera mai, quindi la decisione parte dal valore.',
})

// ---- automatic withdraws (review #9) --------------------------------------------------------------------------------

/**
 * The acts that withdraw an amount without a person's words: the guard needs a reason (1–500) on every withdraw, so the API
 * writes these fixed words (English, the stored text; `withdrawActOf` reads either language back so a read can say it in the
 * reader's language). A person's own reason (an office take-back, 3–500) is written as typed instead.
 *
 *   REPLACED      the side gave a new amount (the old one is withdrawn first: the one-in-force index is immediate)
 *   WITHDRAWN     the side took its amount away (amount null)
 *   ACCEPTED      the side took the other side's amount (its own amount is withdrawn first)
 *   ROW_TAKEN_OUT the row was taken out (its amounts in force are withdrawn first)
 *   TAKEN_BACK    the side took back its accept without words (the side starts again with no amount)
 */
export const WITHDRAW_ACTS = ['REPLACED', 'WITHDRAWN', 'ACCEPTED', 'ROW_TAKEN_OUT', 'TAKEN_BACK'] as const
export type WithdrawAct = (typeof WITHDRAW_ACTS)[number]

export const WITHDRAW_REASON_WORDS: Readonly<Record<WithdrawAct, Words>> = Object.freeze({
  REPLACED: { en: 'Replaced by a new amount.', it: 'Sostituito da un nuovo importo.' },
  WITHDRAWN: { en: 'The amount was withdrawn.', it: "L'importo è stato ritirato." },
  ACCEPTED: { en: "Replaced by taking the other side's amount.", it: "Sostituito accettando l'importo dell'altra parte." },
  ROW_TAKEN_OUT: { en: 'The row was taken out.', it: 'La riga è stata tolta.' },
  TAKEN_BACK: { en: 'The accept was taken back: no amount on this side for now.', it: "L'accettazione è stata ritirata: per ora nessun importo da questa parte." },
})

/** The fixed reason the API stores for an act (English). */
export const withdrawReasonOf = (act: WithdrawAct): string => said(WITHDRAW_REASON_WORDS[act].en, WITHDRAW_REASON_WORDS[act].it)

/** The act a stored reason is the fixed words of (either language), or null: a person's own words. */
export function withdrawActOf(reason: string | null | undefined): WithdrawAct | null {
  if (!reason) return null
  const text = reason.trim()
  return WITHDRAW_ACTS.find((act) => WITHDRAW_REASON_WORDS[act].en === text || WITHDRAW_REASON_WORDS[act].it === text) ?? null
}
