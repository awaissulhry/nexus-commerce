import type { Cutoffs, CutoffsRead, InvoiceLimits, InvoicesRead, Until } from './api'

/** The forms of the two cards: what is typed, what is wrong with it, what changed. Pure. */

/** "15.0000" as a person writes it: "15". A figure that cannot be read stays as it is. */
export const plainNumber = (text: string | null): string => (text === null ? '' : /^\d+(\.\d+)?$/.test(text) ? String(Number(text)) : text)
export const typed = (text: string): string => text.trim().replace(',', '.')
export const isPercent = (text: string): boolean => /^\d{1,3}(\.\d{1,4})?$/.test(typed(text)) && Number(typed(text)) <= 100

export interface CutoffsDraft {
  readonly cancel: Until | ''
  readonly days: string
  readonly change: Until | ''
  readonly fee: string
}
export const cutoffsDraft = (read: CutoffsRead): CutoffsDraft => ({ cancel: read.inForce.cancelCutoffStatus ?? '', days: read.inForce.cancelCutoffDays === null ? '' : String(read.inForce.cancelCutoffDays), change: read.inForce.changeCutoffStatus ?? '', fee: plainNumber(read.inForce.cancelFeePct) })
export const cutoffsProblems = (draft: CutoffsDraft): Partial<Record<keyof CutoffsDraft, string>> => ({
  ...(draft.days.trim() !== '' && !(/^\d{1,3}$/.test(draft.days.trim()) && Number(draft.days) >= 1 && Number(draft.days) <= 365) ? { days: 'own.wrong.days' } : {}),
  ...(draft.fee.trim() !== '' && !isPercent(draft.fee) ? { fee: 'own.wrong.percent' } : {}),
})
export const cutoffsOf = (draft: CutoffsDraft): Cutoffs => ({
  cancelCutoffStatus: draft.cancel || null,
  cancelCutoffDays: draft.days.trim() === '' ? null : Number(draft.days),
  changeCutoffStatus: draft.change || null,
  cancelFeePct: draft.fee.trim() === '' ? null : typed(draft.fee),
})

export interface InvoicesDraft {
  readonly quantity: string
  readonly price: string
  /** In the money of the company, as a person writes it; null: not for this reader, or its money is not known. */
  readonly amount: string | null
}
export const invoicesDraft = (read: InvoicesRead, places: number | null): InvoicesDraft => ({
  quantity: plainNumber(read.effective.quantityTolerancePct),
  price: plainNumber(read.effective.priceTolerancePct),
  amount: read.effective.differenceToleranceAmount === undefined || places === null ? null : (read.effective.differenceToleranceAmount / 10 ** places).toFixed(places),
})
const amountOf = (text: string, places: number | null): number | null => (places !== null && new RegExp(`^\\d{1,9}(\\.\\d{1,${Math.max(places, 1)}})?$`).test(typed(text)) ? Math.round(Number(typed(text)) * 10 ** places) : null)
export const invoicesProblems = (draft: InvoicesDraft, places: number | null): Partial<Record<keyof InvoicesDraft, string>> => ({
  ...(isPercent(draft.quantity) ? {} : { quantity: 'own.wrong.percent' }),
  ...(isPercent(draft.price) ? {} : { price: 'own.wrong.percent' }),
  ...(draft.amount !== null && amountOf(draft.amount, places) === null ? { amount: 'own.wrong.amount' } : {}),
})
export const invoicesChanged = (read: InvoicesDraft, draft: InvoicesDraft, places: number | null): InvoiceLimits => ({
  ...(draft.quantity !== read.quantity ? { quantityTolerancePct: typed(draft.quantity) } : {}),
  ...(draft.price !== read.price ? { priceTolerancePct: typed(draft.price) } : {}),
  ...(draft.amount !== null && draft.amount !== read.amount ? { differenceToleranceAmount: amountOf(draft.amount, places) ?? 0 } : {}),
})

/** How many fields say something else than was read. */
export const countChanged = <Draft extends object>(read: Draft, draft: Draft): number => (Object.keys(draft) as (keyof Draft)[]).filter((field) => read[field] !== draft[field]).length
