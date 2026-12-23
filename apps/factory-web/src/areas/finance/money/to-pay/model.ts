import type { ToPayPart, ToPayState } from '@nexus/factory-domain/payables/to-pay/rules'
import { TO_PAY_PARTS } from '@nexus/factory-domain/payables/to-pay/rules'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { PaidAnswer, PaidRow, ToPay, ToPayRow } from './api'

/** What we must pay (pure): the parts of the list, what may be ticked, the sums of what is ticked, the words for the bank's page. */

export const STATE_TONE: Readonly<Record<ToPayState, 'success' | 'warning' | 'danger' | 'neutral'>> = Object.freeze({ RIGHT: 'success', SAY_YES: 'warning', SECOND_YES: 'warning', DIFFERENT: 'warning', GOODS: 'neutral', NO_ORDER_YET: 'warning', SAID_NO: 'danger' })

export interface Part {
  readonly id: ToPayPart
  readonly rows: readonly ToPayRow[]
}
export const partsOf = (rows: readonly ToPayRow[]): Part[] => TO_PAY_PARTS.map((id) => ({ id, rows: rows.filter((row) => row.part === id) })).filter((part) => part.rows.length > 0)

/** Only what has its yes is paid: the rest is looked at first. What stands in an approved list of the week is paid there. */
export const payable = (row: Pick<ToPayRow, 'state' | 'inList'>): boolean => row.state === 'RIGHT' && row.inList?.approved !== true
/** The claims whose sum can be kept back from a row now: the supplier said yes, there is a sum, and together they are less than what goes out. */
export function claimsToKeep(row: Pick<ToPayRow, 'claims' | 'transfer'>): ToPayRow['claims'] {
  const claims = row.claims.filter((claim) => claim.status === 'ACCEPTED' && (claim.gross ?? 0) > 0)
  return row.transfer !== undefined && claims.reduce((sum, claim) => sum + claim.gross!, 0) < row.transfer ? claims : []
}
/** What goes to the bank for a row: less its credit notes with a yes, or the whole when the person pays it whole; less its claims when they are kept back. */
export const goesOut = (row: Pick<ToPayRow, 'amount' | 'transfer' | 'claims'>, whole = false, lessClaims = false): number | undefined => {
  const out = whole ? row.amount : row.transfer
  return out === undefined || !lessClaims ? out : out - claimsToKeep(row).reduce((sum, claim) => sum + claim.gross!, 0)
}
/** Why an invoice is not paid less its credit notes just like that: one has no yes yet, or they are more than the invoice. */
export const creditsAsk = (row: Pick<ToPayRow, 'creditNotes' | 'amount'>): 'CREDIT_NOTE_WAITS' | 'CREDITS_OVER' | null =>
  row.creditNotes.some((credit) => !credit.hasYes) ? 'CREDIT_NOTE_WAITS' : row.amount !== undefined && row.creditNotes.reduce((sum, credit) => sum + (credit.amount ?? 0), 0) > row.amount ? 'CREDITS_OVER' : null
/** Asked before the bank's data is copied, and again before they are said paid: "pay them whole". */
export const creditsWaiting = (rows: readonly Pick<ToPayRow, 'creditNotes' | 'amount'>[]): boolean => rows.some((row) => creditsAsk(row) !== null)
/** The bank has a payment for it already: ticked with the others only by a person's own hand. */
export const bankAsks = (row: Pick<ToPayRow, 'bankSays'>): boolean => !!row.bankSays
export const isLate = (row: Pick<ToPayRow, 'dueDate'>, today: string): boolean => row.dueDate !== null && row.dueDate < today

/** The sums of these rows per currency, the biggest first; null: this reader sees no amounts. */
export function sumsOf(rows: readonly { readonly amount?: number | undefined; readonly currency: string }[]): { currency: string; amount: number }[] | null {
  if (rows.some((row) => row.amount === undefined)) return null
  const by = new Map<string, number>()
  for (const row of rows) by.set(row.currency, (by.get(row.currency) ?? 0) + row.amount!)
  return [...by.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount)
}

/** The one act of a row: look at it, say yes to it, or nothing (somebody else's yes; it is right). */
export function actOf(row: ToPayRow, can: { readonly approve: boolean }): 'LOOK' | 'SAY_YES' | null {
  if (row.state === 'RIGHT') return null
  if ((row.state === 'SAY_YES' || row.state === 'SECOND_YES') && can.approve && !row.mine) return 'SAY_YES'
  return 'LOOK'
}

/** The words for the bank's own page, one block for each invoice: whom, the account, how much, and what to write. */
export function bankWords(rows: readonly ToPayRow[], accounts: ReadonlyMap<string, string>, say: { readonly to: string; readonly account: string; readonly amount: string; readonly words: string; readonly unknown: string; readonly money: (amount: number, currency: string) => string }): string {
  return rows
    .map((row) =>
      [`${say.to}: ${row.account?.holder ?? row.supplier.name}`, `${say.account}: ${(row.account && accounts.get(row.account.id)) ?? (row.account ? row.account.masked : say.unknown)}`, ...(row.amount === undefined ? [] : [`${say.amount}: ${say.money(row.amount, row.currency)}`]), `${say.words}: ${row.number}`].join('\n'),
    )
    .join('\n\n')
}

/** What was refused of a press, by the invoice's number, with its first reason's code. */
export const refusedOf = (answer: Pick<PaidAnswer, 'results'> | { readonly results: readonly { readonly id: string; readonly refusals: readonly { readonly code: string }[]; readonly takenBack: boolean }[] }, rows: readonly Pick<ToPayRow | PaidRow, 'id' | 'number' | 'supplier'>[]): { number: string; supplier: string; code: string }[] =>
  answer.results.flatMap((entry) => {
    if (('paid' in entry && entry.paid) || ('takenBack' in entry && entry.takenBack)) return []
    const row = rows.find((candidate) => candidate.id === entry.id)
    return [{ number: row?.number ?? '—', supplier: row?.supplier.name ?? '—', code: entry.refusals[0]?.code ?? 'OTHER' }]
  })
/** Why one press was refused, by its code: the last word of its issue ("refusal/BANK_AMOUNT", "period/SOFT_LOCKED"). */
export function refusalCode(error: unknown): string {
  if (!isApiError(error)) return 'OTHER'
  const named = error.issues.map((issue) => issuePath(issue).split('/').pop() ?? '').find((code) => /^[A-Z][A-Z_]+$/.test(code))
  return named ?? (error.kind === 'conflict' ? 'CONFLICT' : error.kind === 'forbidden' ? 'FORBIDDEN' : 'OTHER')
}

/** The codes the page has its own words for. */
const REFUSED = ['NEW_NOT_WAITING', 'NEW_CONFLICT', 'NEW_KNOWN_CLOSED', 'NEW_TAX_NUMBERS', 'NEW_NO_FILE', 'BANK_SAYS_PAID', 'BANK_AMOUNT', 'CLAIM_CHANGED', 'CLAIMS_OVER', 'BANK_LINE_CHANGED', 'IN_PAYMENT_LIST', 'CREDIT_NOTE_WAITS', 'CREDITS_OVER', 'NOT_APPROVED', 'NOT_PAID', 'BANK_LINE', 'SOFT_LOCKED', 'HARD_LOCKED', 'CONFLICT', 'FORBIDDEN', 'NOT_FOUND'] as const
export const refusedKey = (code: string): string => `pay.no.${(REFUSED as readonly string[]).includes(code) ? code : 'OTHER'}`

/** The page's own address keeps the picked invoice; every older address of the list of all invoices opens that list. */
export const OLD_LIST_TERMS = ['show', 'f', 'tile', 'q', 'new', 'sdi', 'f2', 'self', 'f3', 'proposal'] as const
export const asksOldList = (params: { get(name: string): string | null } | null): boolean => OLD_LIST_TERMS.some((term) => !!params?.get(term))

export const nothingThisWeek = (list: Pick<ToPay, 'rows'>): boolean => !list.rows.some((row) => row.part !== 'LATER')
