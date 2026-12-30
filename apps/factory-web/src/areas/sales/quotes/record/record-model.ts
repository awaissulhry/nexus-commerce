import type { MissingAt } from './missing/model'
import type { ReactNode } from 'react'
import type { PdfInput } from '@nexus/ui/components/PdfViewer/index'
import type { DocumentSendModel } from '../../../_shared/document-send/model'
import type { PaymentTermsRow } from '../../customers/terms/api'
import type { DuplicateActions, DuplicateModel } from '../duplicate/model'
import type { ApprovalRow, PartyDetail, QuoteDetail, QuoteVersionRow, StyleDetail, StyleRow } from '../api'
import type { Grains, QuoteAbilities, QuoteTab, Tone } from '../model'

/** Where the customer's yes and its proof stand on the page: the green line leads there. */
export const PROOF_ID = 'quote-proof'

/**
 * The quote record's view model (SCR-035; design sales.quotes "Record: Quote"): everything the record view draws, from
 * the container (QuoteRecord.tsx). Loaded parts say whether they are there, still coming or failed; nothing is fetched by
 * the view.
 */

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden' }

/** F-CQ-204: every small window of the quote (record/acts.ts holds one act for each; a list's row opens them too). */
export const QUOTE_DIALOG_KINDS = ['ask', 'withdraw', 'reject', 'approve', 'cancel', 'revise', 'newLink', 'reopen'] as const
export type QuoteDialog = (typeof QUOTE_DIALOG_KINDS)[number]

export interface QuoteNotice {
  key: string
  tone: Tone
  params?: Record<string, string | number>
  /** gh-s1-mail-links (glitch hunt T1): a link the act made while no mail could go — shown once, with Copy (lib/link-once). */
  linkOnce?: string
}

export interface SaveState {
  state: 'idle' | 'saving' | 'saved' | 'failed'
  /** The last time the server confirmed a change. */
  at: string | null
}

export interface ComposerState {
  query: string
  /** null: not searched yet. */
  results: StyleRow[] | null
  problem: string | null
  /** The style picked, with its colourways. */
  chosen: StyleDetail | null
  /** The colourways ticked for the new block (all by default). */
  picked: readonly string[]
}

export interface QuoteRecordViewModel {
  /** `/w/<company>` */
  prefix: string
  /** The signed-in person (never decides their own request). */
  me: string
  tab: QuoteTab
  grains: Grains
  can: QuoteAbilities
  quote: Loaded<QuoteDetail>
  /** Each style of the lines (its sizes, colourways and what each colourway is made in); null: could not be read. */
  styles: Readonly<Record<string, StyleDetail | null>>
  /** A block's grid as typed and not yet confirmed by the server: style → colourway → size → pieces. */
  drafts: Readonly<Record<string, Record<string, Record<string, number>>>>
  /** Colourways chosen for a block that hold no piece yet (no line until they do). */
  pendingColourways: Readonly<Record<string, readonly string[]>>
  /** A price typed for a colour line not saved yet: `${styleId}:${colourwayId}` → text. */
  prices: Readonly<Record<string, string>>
  save: SaveState
  composer: ComposerState
  /** The product that was added just now: the cursor goes to its first size. */
  justAdded?: { readonly styleId: string } | null
  versions: { items: QuoteVersionRow[] | null; people: Readonly<Record<string, string>>; problem: string | null }
  approvals: { items: ApprovalRow[] | null; problem: string | null }
  party: { value: PartyDetail | null; problem: string | null }
  /** Approval & sending's preview language (a draft's PDF is made by the server in either). */
  previewLanguage: 'it' | 'en'
  /** The PDF Approval & sending shows: the live preview (draft) or the frozen one (sent); null while it is found. */
  document: { src: PdfInput | null; openHref: string | null; problem: string | null; frozen: boolean }
  /** The send dialog (null: closed). */
  send: DocumentSendModel | null
  dialog: QuoteDialog | null
  /** "What does it cost to make?" stands open. */
  costOpen?: boolean
  busy: boolean
  notice: QuoteNotice | null
  /** Someone else changed the quote while the person had unsaved work. */
  changed: { at: string } | null
  /** Today in the site's zone (YYYY-MM-DD). */
  today: string
  // ---- B-TH-257: the quote on RecordFrame (the frame docks the thread; the band names where the quote came from and went)
  /** The signed-in person, for the thread's width remembered per person (RecordFrame). */
  personId?: string | null
  /** The person reads requests (sales.inquiries.view): "Made from INQ-…" opens it; else the number alone. */
  readsRequests?: boolean
  /** The accepted quote's order: open it (orders.view), make it while it waits (orders.manage). */
  orders?: { readonly view: boolean; readonly make: boolean }
  // ---- end B-TH-257
  /** The customer said yes, and no order comes of it: said already (who, when, why), or the press that says it. */
  noOrder?: { readonly said: string | null; readonly button: ReactNode }
  /** B-W2a-49: the payment terms library of the quote's company (Terms & delivery); null items while read. */
  library?: { items: PaymentTermsRow[] | null; problem: string | null; allowed: boolean }
  /** B-W2a-49: Duplicate (band ⋯); null: closed. */
  duplicate?: DuplicateModel | null
}

export interface QuoteRecordActions extends DuplicateActions {
  /** B-W2a-49: band ⋯ Duplicate. */
  onDuplicateStart?: () => void
  /** B-W2a-49: a colour line back at its list price. */
  onUseListPrice?: (lineId: string) => void
  onRetry?: () => void
  onReload?: () => void
  /** `shown`: what the grid showed when it was typed in (the difference is what was typed). */
  onCells?: (styleId: string, value: Record<string, Record<string, number>>, shown: Record<string, Record<string, number>>) => void
  onPrice?: (styleId: string, colourwayId: string, text: string) => Promise<boolean>
  onRemoveBlock?: (styleId: string) => void
  onAddColourway?: (styleId: string, colourwayId: string) => void
  onRetrySave?: () => void
  onComposerQuery?: (query: string) => void
  onComposerPick?: (styleId: string) => void
  /** The product is not there yet: the window "A new product", with what was typed. */
  onNewProduct?: (name: string) => void
  onComposerToggle?: (colourwayId: string) => void
  onComposerAdd?: () => void
  onComposerClear?: () => void
  onTermsSave?: (patch: Record<string, unknown>) => Promise<boolean>
  /** What the customer does not have yet is added over the quote (an address, a person's e-mail); absent: no right to write their record. */
  onMissing?: (at: MissingAt) => void
  /** gh-s1-quote (D2): Terms holds typed, unsaved changes (or none now) — the page counts them as unsaved work. Must be stable. */
  onTermsDirty?: (dirty: boolean) => void
  onDialog?: (dialog: QuoteDialog | null) => void
  onAsk?: (note: string) => Promise<boolean>
  /** Opens or closes "What does it cost to make?". */
  onCostWindow?: (open: boolean) => void
  onCosts?: (costs: readonly { styleId: string; unitCost: string | null }[]) => Promise<boolean>
  onWithdraw?: (reason: string) => Promise<boolean>
  onApprove?: (note: string) => Promise<boolean>
  onReject?: (reason: string) => Promise<boolean>
  onCancelQuote?: (reason: string) => Promise<boolean>
  onRevise?: (changeNote: string) => Promise<boolean>
  onNewLink?: () => Promise<boolean>
  /** "They answered…": the customer's answer to the sent offer, written down (TheirAnswer.tsx). */
  onTheirAnswer?: () => void
  onOpenSend?: () => void
  onPreviewLanguage?: (language: 'it' | 'en') => void
  onDownload?: (fileId: string) => void
  onDismissNotice?: () => void
  /** B-TH-257: "Make the order now" (an accepted quote whose order is not made yet). */
  onMakeOrder?: () => void
}
