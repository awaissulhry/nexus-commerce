import type { LookPage } from '@nexus/factory-domain/documents/look/contracts'
import type { PaperDesign } from '@nexus/factory-domain/documents/look/design'
import type { Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import type { InvoicePaper, ShownPaper } from '../api'
import type { Selected, Target, Tool, Unsaid } from './model'
import type { StepUpModel } from '../../../shared/model'

/** Whose papers the look is put into use for. */
export type Whom = 'EVERYBODY' | 'CUSTOMER' | 'INVOICE'

export interface UseDialog {
  readonly whom: Whom
  readonly papers: readonly Paper[]
  /** Why it did not work (a message key of `admin`, or `use.*`). */
  readonly problem: string | null
}

export type SaveState =
  | { readonly state: 'saved'; readonly at: string }
  | { readonly state: 'saving' }
  /** Not sent: something in it waits for the person (`wait.*`). */
  | { readonly state: 'waiting'; readonly why: string }
  | { readonly state: 'failed'; readonly why: string }

export interface DesignerModel {
  /** `/w/<company>`. */
  readonly prefix: string
  readonly read: { readonly status: 'loading' } | { readonly status: 'failed'; readonly problem: string } | { readonly status: 'ready'; readonly page: LookPage }
  readonly design: PaperDesign
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly save: SaveState
  readonly paper: Paper
  readonly language: DocumentLanguage
  readonly selected: Selected
  /** The real paper it is shown with; null: a made-up one. */
  readonly shown: InvoicePaper | null
  /** The papers it may be shown with; null while they are read; empty: none, or not for this person. */
  readonly papers: readonly ShownPaper[] | null
  /** Sees the amounts of an invoice (money.price): else the paper is a made-up one, always. */
  readonly seesPrices: boolean
  /** The draft invoice the look is made for (the page was opened from it); null: none. */
  readonly invoice: InvoicePaper | null
  /** The words typed into the columns of one's own, by column and line, on the invoice shown. */
  readonly words: InvoicePaper['paperWords']
  readonly fresh: Readonly<Record<string, string>>
  readonly busy: string | null
  readonly pictureProblem: string | null
  /** May add pictures (files.upload). */
  readonly mayPictures: boolean
  readonly dialog: UseDialog | null
  /** The fresh code: asked when the papers name another bank account than the company's own. */
  readonly stepUp?: StepUpModel
  /** Another version begun for the same people and not in use, while nothing is changed here yet; null: nothing to say. */
  readonly otherHref: string | null
  /** The words asked for on the way to "Use it": the thing and the language it lacks (its field takes the focus). */
  readonly write: { readonly id: string; readonly language: DocumentLanguage } | null
  readonly today: string
}

export interface DesignerActions {
  onRetry?: () => void
  /** The next design; `step`: the same step again (typing, pulling) is undone in one. */
  onDesign?: (next: PaperDesign, step?: string) => void
  /** A step is over: the next one is undone apart. */
  onSettle?: () => void
  onSelect?: (selected: Selected) => void
  onUndo?: () => void
  onRedo?: () => void
  onSave?: () => void
  /** Changed in another window meanwhile: what stands there is taken (`onSave`: this window's is kept). */
  onTheirs?: () => void
  onPaper?: (paper: Paper) => void
  onLanguage?: (language: DocumentLanguage) => void
  /** null: a made-up paper. */
  onShown?: (invoiceId: string | null) => void
  onTool?: (tool: Tool, target: Target) => void
  onPicture?: (file: File, target: Target | null) => void
  onWords?: (column: string, line: string, words: string) => void
  onPdf?: () => void
  onAskUse?: () => void
  onDialog?: (change: Partial<UseDialog>) => void
  onUse?: () => void
  onSubmitStepUp?: (code: string) => void
  onCancelStepUp?: () => void
  /** From the window: to the words that stand in one language only. */
  onWriteOther?: (missing: Unsaid) => void
  onClose?: () => void
  /** A version in use never changes: a new one starts from it. */
  onNewVersion?: () => void
}
