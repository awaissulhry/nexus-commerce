import type { ReactNode } from 'react'
import type { MenuItemDef } from '@nexus/ui/components'
import type { Checks, CreditAsk, CreditReason, Invoice, Related, Sdi } from '../../_shared/api'
import type { StepUpState } from '../../_shared/hooks'
import type { FinanceAbilities, LineDraft, Phrase } from '../../_shared/model'
import type { ChargeDraft } from '../daily/model'

/** SCR-081 — the invoice record's view model (InvoiceRecordView draws it and fetches nothing). */

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden' }

/** One part a tab reads (null value while it loads; a problem when the read failed: never drawn as empty). */
export interface Part<T> {
  value: T | null
  problem: string | null
}

export const PART_LOADING = { value: null, problem: null } as const

// ---- B-TH-268 (threads plan TH-6; 08-tabs O-FIN-INV; the rule of picture 38): tabs 5 → 3. SDI status and Documents merge into
// "SDI & documents" (R-1: Documents finishes the SDI work — Make the files, the FatturaPA XML, the courtesy PDF; R-6: every action of
// both kept; the address keeps `sdi`); Activity goes (R-ACT: its tools are in the docked thread's "⋯").
export const RECORD_TABS = ['lines', 'money', 'sdi'] as const
export type RecordTab = (typeof RECORD_TABS)[number]

/** Every old `?tab=` keeps working (R-8): Documents → SDI & documents; Activity → Lines & VAT with the thread opened (RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = Object.freeze({ documents: 'sdi', activity: 'lines' })

export const tabOf = (value: string | null | undefined): RecordTab => {
  const asked = value ?? ''
  if ((RECORD_TABS as readonly string[]).includes(asked)) return asked as RecordTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'lines'
}
// ---- end B-TH-268

export type RecordDialog =
  /** Send an issued (or failed) invoice to SDI. */
  | { kind: 'send' }
  /** Fix and resend a rejected invoice: same number and date. */
  | { kind: 'fix' }
  | { kind: 'credit' }
  /** A draft's lines. */
  | { kind: 'lines' }
  /** A draft's text: the causale and the due date. */
  | { kind: 'details' }
  | { kind: 'delete' }
  /** B-W2a-80: add a charge line to a draft (freight, packaging, samples, a fee). */
  | { kind: 'charge' }
  /** B-W2a-80: carry an over-paid invoice's excess to the customer's credit balance. */
  | { kind: 'carry' }

export interface InvoiceRecordModel {
  prefix: string
  can: FinanceAbilities
  /** Today in the site's zone (YYYY-MM-DD). */
  today: string
  /** A company outside Italy: no Italian law gives the days when nobody agreed on one. */
  abroad?: boolean
  /** The part that stands open under the front (`?tab=`); null: none. */
  tab: RecordTab | null
  invoice: Loaded<Invoice>
  /** The checks before issue (a draft only); null for an issued invoice. */
  checks: Part<Checks> | null
  /** Its DDTs, deductions, credit notes, payments, orders and their deposits. */
  related: Part<Related>
  /** Where it is at SDI (an issued invoice); null for a draft. */
  sdi: Part<Sdi> | null
  /** The courtesy PDF in the viewer (Documents), read once from the store. */
  pdf: { status: 'idle' | 'loading' | 'ready' | 'error'; src: Uint8Array | null }
  /** B-TH-268: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
  /** Someone changed the invoice while a dialog holds typed work: "Changed at 10:42 · Reload". */
  changed: { at: string } | null
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  busy: boolean
  dialog: RecordDialog | null
  /** A refused write while its dialog is open: said inside the dialog (what was typed stays). */
  dialogProblem: Phrase | null
  /** The checks of a resend after a correction (they did not pass: said in the dialog). */
  resendProblems: Array<{ code: string; path: string }> | null
  stepUp: StepUpState
  /** Design cases: what a dialog holds typed. */
  draft?: { mode?: 'full' | 'lines' | 'amount'; reason?: CreditReason; text?: string; amount?: string; lines?: LineDraft[]; causale?: string; dueDate?: string; charge?: Partial<ChargeDraft>; note?: string }
}

export interface InvoiceRecordActions {
  onRetry?: () => void
  onRetryPart?: (part: 'checks' | 'related' | 'sdi') => void
  onReload?: () => void
  onDismissNotice?: () => void
  onDialog?: (dialog: RecordDialog | null) => void
  onSend?: () => void
  onFixAndResend?: (input: { lines: LineDraft[] | null; causale: string | null }) => void
  /** `send`: it is made and goes, in the same press; else it is kept as a draft and opened. */
  onCreditNote?: (input: { reason: CreditReason; reasonText: string | null } & CreditAsk, send: boolean) => void
  onSaveLines?: (lines: LineDraft[]) => void
  onSaveDetails?: (input: { causale: string | null; dueDate: string | null }) => void
  onDelete?: () => void
  onRemoveDeduction?: (lineId: string) => void
  /** B-W2a-80: a charge line added to or removed from a draft; an over-payment carried to the credit balance. */
  onAddCharge?: (draft: ChargeDraft) => void
  onRemoveCharge?: (lineId: string) => void
  onCarry?: (note: string) => void
  onMakeFiles?: () => void
  onDownload?: (fileId: string) => void
  onViewPdf?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
}

/**
 * B-W2b-417: the in-depth parts the page hands the view (each its own container): the test-mode banner, the pre-check's
 * stamp duty line, the balance before shipping, the credit note's VAT time-limit warning for the reason picked, the ⋯'s
 * Debit note and its dialog.
 */
export interface InvoiceDepthSlots {
  banner?: ReactNode
  precheck?: ReactNode
  balance?: ReactNode
  /** B-W2b-GB02 (G088): a deposit paid without a deposit invoice, carried onto this invoice. */
  carry?: ReactNode
  creditWarning?: (reason: CreditReason | null) => ReactNode
  more?: MenuItemDef[]
  dialogs?: ReactNode
  /** The paper in front and what a person does with the invoice (./front). */
  front?: ReactNode
  /** A draft's one press that waits on the server (`run` null: not ready to be pressed), and its way back while it waits. */
  send?: { run: (() => void) | null; busy: boolean; held?: string | null; undo: (() => void) | null }
  /** "Money came in…" opens here; null: nothing is open, or not this person's. */
  money?: (() => void) | null
  /** The company's way to the tax office; null: a company outside Italy; absent: not read yet. */
  taxOffice?: 'accountant' | 'none' | 'paused' | 'several' | 'practice' | 'linked' | null
}
