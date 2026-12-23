import type { Candidates, InvoiceRow, SupplierInvoice } from '../api'
import type { PayablesCan, Phrase, RecordTab } from '../model'

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'not_found' } | { status: 'forbidden' } | { status: 'error'; problem: string }

/** A typed invoice's line as typed in its dialog. */
export interface LineDraft {
  readonly description: string
  readonly quantity: string
  readonly uom: string
  readonly unitPrice: string
  readonly net: string
  readonly vatRate: string
  readonly vatNature: string
}

export type RecordDialog =
  | { readonly kind: 'approve'; readonly note: string; /** The word KNOW_SUPPLIER asks for. */ readonly knows?: boolean }
  | { readonly kind: 'accept'; readonly matchId: string; readonly note: string }
  | { readonly kind: 'sendToBuyer'; readonly message: string }
  | { readonly kind: 'dispute'; readonly reason: string }
  | { readonly kind: 'withdraw'; readonly reason: string }
  | { readonly kind: 'reopen'; readonly reason: string }
  | { readonly kind: 'void'; readonly reason: string }
  | { readonly kind: 'pay'; readonly paidOn: string; readonly paymentRef: string; /** All of it: the credit notes stay open. */ readonly whole?: boolean }
  /** A credit note: the supplier sent its money back by bank, so it comes off nothing. */
  | { readonly kind: 'moneyBack'; readonly paidOn: string; readonly paymentRef: string }
  | { readonly kind: 'unpay'; readonly reason: string }
  | { readonly kind: 'names'; readonly creditOfId: string }
  | { readonly kind: 'withoutOrder' }
  | { readonly kind: 'line'; readonly lineId: string | null; readonly draft: LineDraft }
  | { readonly kind: 'removeLine'; readonly lineId: string }

/** SCR-153 — the supplier invoice record's view model (the view draws it and fetches nothing). */
export interface SupplierInvoiceModel {
  readonly prefix: string
  readonly can: PayablesCan
  readonly today: string
  readonly tab: RecordTab
  readonly invoice: Loaded<SupplierInvoice>
  /** The PO lines and subcontract orders a line may bill (the Lines tab's Combobox); null: not asked (no mapping allowed). */
  readonly candidates: { readonly value: Candidates | null; readonly problem: string | null } | null
  /** The invoices of its supplier a credit note may be for; null: being read. */
  readonly bills?: readonly InvoiceRow[] | null
  /** The line whose mapping is being saved (autosave per cell), and a refused one with its words. */
  readonly savingLine: string | null
  readonly lineProblem: { readonly lineId: string; readonly phrases: readonly Phrase[] } | null
  /** B-TH-268: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  readonly personId?: string | null
  /** Changed by someone else while a dialog with typed words was open. */
  readonly changed: { readonly at: string } | null
  readonly notice: { readonly tone: 'success' | 'danger' | 'info' | 'warning'; readonly phrases: readonly Phrase[] } | null
  readonly busy: boolean
  readonly dialog: RecordDialog | null
  readonly dialogProblem: readonly Phrase[] | null
}

export interface SupplierInvoiceActions {
  onRetry?: () => void
  onRetryCandidates?: () => void
  onReload?: () => void
  onDismissNotice?: () => void
  onDialog?: (dialog: RecordDialog | null) => void
  /** The Combobox picked a mapping for a line (saved at once). */
  onMap?: (lineId: string, value: string) => void
  onMatchAgain?: () => void
  onConfirm?: (dialog: RecordDialog) => void
  onDownload?: (fileId: string) => void
}

/** An open credit note: a person says which invoice it is for. */
export const mayName = (invoice: Pick<SupplierInvoice, 'kind' | 'status'>): boolean => invoice.kind === 'CREDIT_NOTE' && (invoice.status === 'RECEIVED' || invoice.status === 'APPROVED' || invoice.status === 'DISPUTED')

/** The invoices a credit note may be for: of its own currency, those still to pay first (a paid one takes nothing off any more). */
export const billsFor = (note: Pick<SupplierInvoice, 'currency' | 'creditOf'>, rows: readonly InvoiceRow[]): InvoiceRow[] =>
  rows.filter((row) => row.kind === 'INVOICE' && row.currency === note.currency && (row.id === note.creditOf?.id || (row.status !== 'PAID' && row.status !== 'VOIDED')))
