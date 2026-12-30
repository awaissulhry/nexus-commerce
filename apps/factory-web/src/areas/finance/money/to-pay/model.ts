import type { ToPayPart, ToPayState } from '@nexus/factory-domain/payables/to-pay/rules'
import { TO_PAY_PARTS } from '@nexus/factory-domain/payables/to-pay/rules'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { PaidAnswer, PaidRow, ToPay, ToPayRow, KeptRow } from './api'

/** What we must pay (pure): the parts of the list, what may be ticked, the sums of what is ticked, the words for the bank's page. */

export const STATE_TONE: Readonly<Record<ToPayState, 'success' | 'warning' | 'danger' | 'neutral'>> = Object.freeze({ RIGHT: 'success', SAY_YES: 'warning', SECOND_YES: 'warning', DIFFERENT: 'warning', GOODS: 'neutral', NO_ORDER_YET: 'warning', SAID_NO: 'danger' })

export interface Part {
  readonly id: ToPayPart
  readonly rows: readonly ToPayRow[]
}
export const partsOf = (rows: readonly ToPayRow[]): Part[] => TO_PAY_PARTS.map((id) => ({ id, rows: rows.filter((row) => row.part === id) })).filter((part) => part.rows.length > 0)

/** Only what has its yes is paid: the rest is looked at first. What stands in an approved list of the week is paid there. */
export const payable = (row: Pick<ToPayRow, 'state' | 'inList' | 'taxOffice'>): boolean => row.state === 'RIGHT' && row.inList?.approved !== true && !row.taxOffice
/**
 * The claims that can be kept back from these rows now, by row: each claim from the first row that has it, never from two, and only while something is
 * left to pay.
 */
export function keepsOf(rows: readonly Pick<ToPayRow, 'id' | 'claims' | 'amount' | 'transfer'>[], whole = false): ReadonlyMap<string, ToPayRow['claims']> {
  const keeps = new Map<string, ToPayRow['claims']>()
  const used = new Set<string>()
  for (const row of rows) {
    const out = whole ? row.amount : row.transfer
    const own = row.claims.filter((claim) => claim.keep && typeof claim.gross === 'number' && !used.has(claim.id))
    if (out === undefined || own.length === 0 || own.reduce((sum, claim) => sum + claim.gross!, 0) >= out) continue
    keeps.set(row.id, own)
    for (const claim of own) used.add(claim.id)
  }
  return keeps
}
/** What goes to the bank for a row: less its credit notes with a yes, or the whole when the person pays it whole; less the claims that are kept back. */
export const goesOut = (row: Pick<ToPayRow, 'amount' | 'transfer'>, whole = false, kept: ToPayRow['claims'] = []): number | undefined => {
  const out = whole ? row.amount : row.transfer
  return out === undefined ? out : out - kept.reduce((sum, claim) => sum + (claim.gross ?? 0), 0)
}
/** Kept back and to look at now; the others only wait for their credit note. */
export const keptAsks = (row: Pick<KeptRow, 'state'>): boolean => row.state !== 'WAITS'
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
const REFUSED = ['NEW_NOT_WAITING', 'NEW_MAYBE_OURS', 'NEW_OURS_NOT_YOU', 'NEW_CONFLICT', 'NEW_KNOWN_CLOSED', 'NEW_TAX_NUMBERS', 'NEW_NO_FILE', 'BANK_SAYS_PAID', 'TAX_OFFICE_OTHER', 'BANK_AMOUNT', 'CLAIM_CHANGED', 'CREDIT_CHANGED', 'CLAIM_CREDIT_HERE', 'CLAIMS_OVER', 'REST_DONE', 'KEPT_WITH_PAYMENT', 'KEPT_CHANGED', 'BANK_LINE_CHANGED', 'IN_PAYMENT_LIST', 'CREDIT_NOTE_WAITS', 'CREDITS_OVER', 'NOT_APPROVED', 'NOT_PAID', 'BANK_LINE', 'SOFT_LOCKED', 'HARD_LOCKED', 'CONFLICT', 'FORBIDDEN', 'NOT_FOUND'] as const
export const refusedKey = (code: string): string => `pay.no.${(REFUSED as readonly string[]).includes(code) ? code : 'OTHER'}`

/** The page's own address keeps the picked invoice; every older address of the list of all invoices opens that list. */
export const OLD_LIST_TERMS = ['show', 'f', 'tile', 'q', 'new', 'sdi', 'f2', 'self', 'f3', 'proposal'] as const
export const asksOldList = (params: { get(name: string): string | null } | null): boolean => OLD_LIST_TERMS.some((term) => !!params?.get(term))

export const nothingThisWeek = (list: Pick<ToPay, 'rows'>): boolean => !list.rows.some((row) => row.part !== 'LATER')
