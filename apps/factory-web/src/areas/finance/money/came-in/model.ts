import { bankReferenceProblem } from '@nexus/factory-domain/payments/payments'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { numberInText } from '@nexus/factory-domain/payments/matching/match'
import type { AheadOrder, OpenItem } from '../../_shared/api'
import { allocationsOf, amountText, leftToPlace, parseAmount, placementProblems, placingOrder, suggestPlacement } from '../../_shared/model'
import { planOf } from '../../_shared/placement'

/**
 * "Money came in" (pure): one window. The app places the money by itself: on the paper it was opened from, else on the one that asks exactly
 * this amount, else on those the bank's words name, else on the one due first. Two that ask exactly this amount: it asks which. A person may
 * change it before the press. The words of the bank may stay empty; the same money again is asked about, never taken for granted.
 */

export const WAYS = ['BANK_TRANSFER', 'CASH', 'BY_HAND'] as const
export type Way = (typeof WAYS)[number]
export interface CameInCustomer {
  readonly id: string
  readonly name: string
  readonly companyId: string
}
/** What the window opens with: from an invoice, a customer, or a customer's "I paid". */
export interface CameInStart {
  readonly customer?: CameInCustomer | null
  readonly invoiceId?: string | null
  readonly amount?: number | null
  readonly day?: string | null
  /** What the customer wrote with their "I paid"; too short to be a bank's words, it stays out. */
  readonly words?: string | null
  readonly noticeId?: string | null
}
export interface CameInDraft {
  readonly customer: CameInCustomer | null
  readonly amount: string
  readonly day: string
  readonly way: Way
  readonly words: string
  /** What a person typed for each paper; null: the app places it. */
  readonly typed: Record<string, string> | null
  /** The paper a person named when several ask exactly this amount. */
  readonly paper?: string | null
  /** "The bank kept it": the little that stays open is not asked any more. */
  readonly kept?: boolean
  /** The order a person named: `first`, found by its number, its papers come before all; else it takes what has no place. null: for no order. */
  readonly order?: { readonly id: string; readonly first: boolean } | null
}

/** The words the window starts with: only what the server would take. */
export const wordsOf = (words: string | null | undefined): string => (words?.trim() && !bankReferenceProblem(words.trim()) ? words.trim().slice(0, 200) : '')

type Placing = Pick<CameInDraft, 'amount' | 'typed' | 'words' | 'paper' | 'order'>
/** The papers in the order the money goes on them (`first`: the one the window was opened from, or a person named, before all). */
export function inOrder(items: readonly OpenItem[], draft: Omit<Placing, 'typed'>, first: string | null, within = 0): { readonly order: OpenItem[]; readonly ask: OpenItem[] } {
  const { order, ask } = placingOrder(items, parseAmount(draft.amount) ?? 0, draft.words, within)
  const front = first ?? draft.paper ?? (draft.order?.first ? (order.find((item) => item.orderId === draft.order!.id)?.id ?? null) : null)
  return front && items.some((item) => item.id === front) ? { order: [...order.filter((item) => item.id === front), ...order.filter((item) => item.id !== front)], ask: [] } : { order, ask }
}
/** Several papers ask exactly this amount: which one is it? Empty: nothing to ask. */
export const whichOf = (draft: Placing, items: readonly OpenItem[], first: string | null): OpenItem[] => (draft.typed ? [] : inOrder(items, draft, first).ask)

export function placedOf(draft: Placing, items: readonly OpenItem[], first: string | null, within = 0): Record<string, number> {
  if (draft.typed) return planOf(draft.typed)
  const { order, ask } = inOrder(items, draft, first, within)
  return ask.length > 0 ? {} : suggestPlacement(order.filter((item) => item.currency === order[0]?.currency), parseAmount(draft.amount) ?? 0)
}

export interface Place {
  readonly item: OpenItem
  readonly amount: number
  /** What stays open on it after this money. */
  readonly left: number
}
/** The papers this money goes on, in their order. */
export const placesOf = (items: readonly OpenItem[], plan: Readonly<Record<string, number>>, draft: Placing, first: string | null, within = 0): Place[] =>
  inOrder(items, draft, first, within).order.flatMap((item) => ((plan[item.id] ?? 0) > 0 ? [{ item, amount: plan[item.id]!, left: Math.max(0, (item.openAmount ?? 0) - plan[item.id]!) }] : []))

/** What the bank may have kept: every invoice this money leaves open is open by that little; null: nothing to offer. */
export function bankKept(places: readonly Place[], within: number | null): number | null {
  const short = places.filter((place) => place.left > 0)
  return within !== null && short.length > 0 && short.every((place) => place.item.target === 'INVOICE' && place.left <= within) ? short.reduce((sum, place) => sum + place.left, 0) : null
}

/** Money paid ahead for an order that asked for no deposit: the order, and how much of this money. */
export interface Ahead {
  readonly order: AheadOrder
  readonly amount: number
}
/** The order the bank's words name while they name no paper: money for it was never asked. Two of them: nobody's guess. */
function namedOrder(draft: CameInDraft, items: readonly OpenItem[], orders: readonly AheadOrder[]): AheadOrder | null {
  const words = draft.way === 'BANK_TRANSFER' ? draft.words : ''
  if (words.trim() === '' || items.some((item) => numberInText(item.number, words) || numberInText(item.orderNumber, words) || numberInText(item.code ?? null, words))) return null
  const named = orders.filter((order) => numberInText(order.number, words) || numberInText(order.reference, words))
  return named.length === 1 ? named[0]! : null
}
/** The orders that can take so much. */
export const takesAhead = (orders: readonly AheadOrder[], amount: number): AheadOrder[] => (amount <= 0 ? [] : orders.filter((order) => (order.upTo ?? 0) >= amount))

/**
 * The money split: what goes on the papers (`papers`, the draft with that amount) and what was paid ahead for an order. An order the bank's words
 * name, or a person found by its number, takes the money before the papers of other things; one picked afterwards takes what has no place.
 */
export function splitOf(draft: CameInDraft, items: readonly OpenItem[], orders: readonly AheadOrder[], first: string | null, within = 0): { readonly papers: CameInDraft; readonly ahead: Ahead | null } {
  const total = parseAmount(draft.amount) ?? 0
  const said = draft.order ? (orders.find((order) => order.id === draft.order!.id) ?? null) : null
  const named = draft.order === undefined && first === null && !draft.typed ? namedOrder(draft, items, orders) : null
  if (!draft.typed && total > 0 && (named ?? (draft.order?.first ? said : null))) {
    const order = (named ?? said)!
    const amount = Math.min(total, order.upTo ?? 0)
    return { papers: { ...draft, amount: total === amount ? '' : amountText(total - amount, 'en') }, ahead: amount > 0 ? { order, amount } : null }
  }
  const rest = said ? withoutPlace(draft, placedOf(draft, items, first, within)) : 0
  return { papers: draft, ahead: said && takesAhead([said], rest).length > 0 ? { order: said, amount: rest } : null }
}

/** Why the money is not booked yet (a key of finance-money), or null. The first thing missing only. */
export function cameInHeld(draft: CameInDraft, items: readonly OpenItem[] | null, today: string, first: string | null, within = 0, orders: readonly AheadOrder[] = []): string | null {
  if (!draft.customer) return 'in.need.customer'
  const amount = parseAmount(draft.amount)
  if (amount === null || amount <= 0) return 'in.need.amount'
  if (!draft.day || draft.day > today) return 'in.need.day'
  if (draft.way === 'BANK_TRANSFER' && draft.words.trim() && bankReferenceProblem(draft.words.trim())) return 'in.need.words'
  if (items === null) return 'in.need.reading'
  const { papers } = splitOf(draft, items, orders, first, within)
  if (whichOf(papers, items, first).length > 0) return 'in.need.which'
  const problems = placementProblems(items, placedOf(papers, items, first, within), amount)
  return Object.keys(problems.items).length > 0 || problems.total ? 'in.need.places' : null
}

/** The money of the papers it goes on; none there: the company's own. */
function currencyOf(items: readonly OpenItem[], plan: Readonly<Record<string, number>>, draft: Placing, first: string | null): { readonly currency?: string } {
  const { order } = inOrder(items, draft, first)
  const paper = order.find((item) => (plan[item.id] ?? 0) > 0) ?? order[0]
  return paper ? { currency: paper.currency } : {}
}

export function bookOf(draft: CameInDraft, items: readonly OpenItem[], start: CameInStart, extra: { readonly notTheSame?: boolean; readonly lockReason?: string; readonly within?: number | null; readonly orders?: readonly AheadOrder[] }) {
  const first = start.invoiceId ?? null
  const { papers, ahead } = splitOf(draft, items, extra.orders ?? [], first, extra.within ?? 0)
  const plan = placedOf(papers, items, first, extra.within ?? 0)
  const kept = draft.kept && bankKept(placesOf(items, plan, papers, first, extra.within ?? 0), extra.within ?? null) !== null
  return {
    companyId: draft.customer!.companyId,
    partyId: draft.customer!.id,
    amount: parseAmount(draft.amount)!,
    ...(items.length === 0 && ahead ? { currency: ahead.order.currency } : currencyOf(items, plan, papers, first)),
    ...(ahead ? { forOrder: { orderId: ahead.order.id, amount: ahead.amount } } : {}),
    receivedOn: draft.day,
    method: draft.way,
    ...(draft.way === 'BANK_TRANSFER' && draft.words.trim() ? { externalRef: draft.words.trim() } : {}),
    ...(extra.notTheSame ? { notTheSame: true } : {}),
    ...(kept ? { closeShort: true } : {}),
    ...(extra.lockReason?.trim() ? { periodLockOverride: { reason: extra.lockReason.trim() } } : {}),
    ...(start.noticeId ? { noticeId: start.noticeId } : {}),
    allocations: allocationsOf(items, plan),
  }
}

/** What stays without a place. */
export const withoutPlace = (draft: CameInDraft, plan: Readonly<Record<string, number>>): number => Math.max(0, leftToPlace(parseAmount(draft.amount) ?? 0, plan))

const namesPath = (error: unknown, end: string): boolean => isApiError(error) && error.issues.some((issue) => issuePath(issue).endsWith(end))
/** The same customer, day and amount is booked already: a question, not a no. */
export const sameMoney = (error: unknown): boolean => namesPath(error, 'SAME_MONEY')
/** The month is closed softly: it goes in with a reason. */
export const softLocked = (error: unknown): boolean => namesPath(error, 'period/SOFT_LOCKED')
export const hardLocked = (error: unknown): boolean => namesPath(error, 'period/HARD_LOCKED')
/** Why a payment is not taken back, as this app's words (the API's codes), or null: another trouble. */
const TAKE_BACK_CODES = ['BANK_LINE', 'REFUNDED', 'CARRIED', 'DEPOSIT_INVOICE_ISSUED', 'DEPOSIT_INVOICE_DRAFT'] as const
export function takeBackProblem(error: unknown): string | null {
  if (hardLocked(error)) return 'back.no.HARD_LOCKED'
  const code = TAKE_BACK_CODES.find((entry) => namesPath(error, `refusal/${entry}`))
  return code ? `back.no.${code}` : null
}

/** Money paid ahead is a deposit like any other: its invoice follows the same way. */
export const asDeposit = (ahead: Ahead) => ({ target: 'DEPOSIT_REQUEST', fiscalDocument: 'TD02', ownInvoice: ahead.order.ownInvoice })

/** What becomes of the money placed on a deposit: an invoice of its own in ten minutes, or onto the invoice of its goods; null: none is placed on one. */
export function depositGoes(placed: readonly { readonly target: string; readonly fiscalDocument?: string | null | undefined; readonly goodsLeftOn?: string | null | undefined; readonly goodsInvoice?: string | null | undefined; readonly ownInvoice?: 'BY_ITSELF' | 'NOT_NEEDED' | 'VAT_FIRST' | null | undefined }[], day: string): { readonly key: 'deposit' | 'depositOnto' | 'depositLeft' | 'depositNone' | 'depositVat'; readonly number: string } | null {
  const deposits = placed.filter((item) => item.target === 'DEPOSIT_REQUEST' && item.fiscalDocument === 'TD02')
  if (deposits.length === 0) return null
  const own = deposits.find((item) => !item.goodsInvoice && !(item.goodsLeftOn && item.goodsLeftOn <= day))
  if (own) return { key: own.ownInvoice === 'VAT_FIRST' ? 'depositVat' : own.ownInvoice === 'NOT_NEEDED' ? 'depositNone' : 'deposit', number: '' }
  const onto = deposits.find((item) => item.goodsInvoice)
  return onto ? { key: 'depositOnto', number: onto.goodsInvoice! } : { key: 'depositLeft', number: '' }
}
