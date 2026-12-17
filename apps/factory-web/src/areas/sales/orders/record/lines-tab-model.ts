import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import type { AgreedSheet } from '../../../../lib/agreed-grid/schema'
import type { CellFile } from '../../../../lib/files-cell/model'
import type { FilesDoor } from '../../../../lib/files-cell/view/FilesWindow'
import type { RowColour } from '../../../../lib/lines-grid/draft/row-product'
import type { GridLayout } from '../../../../lib/lines-grid/labels'
import type { Typed } from '../../../../lib/lines-grid/order/typed'
import type { ShipToOption } from '../../../../lib/order-draft/model'
import type { ModelStyle } from '../../../../lib/order-lines/model'
import type { OwnValue } from '../../../../lib/order-lines/schema'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import type { StyleDetail } from '../../inquiries/api'
import type { AmendPreview } from '../api'
import type { NewLinesRead } from '../confirm-row/new-lines-api'
import type { Phrase } from '../model'
import type { OfficeClash, ProductLeather } from './lines/office-model'
import type { ServerFigures } from './lines-table' // F-OL-09

/**
 * F-OL-01, Session 2 PR 4 — what the Lines tab draws and what it asks, as plain props: the containers hold what is typed and the Review
 * window (lines/use-office-lines.ts) and the tab's own reads (lines/use-lines-reads.ts); the view
 * (view/LinesTab.tsx) draws them and fetches nothing. Absent (a design case without the containers): the tab draws the order as saved.
 */

/** "Review and save": the server's preview of THIS draft, and what the person picks in the window. */
export interface ReviewState {
  readonly phase: 'reading' | 'ready' | 'failed'
  /** The draft's key the preview was asked for (an answer for another draft is never drawn). */
  readonly key: string
  readonly preview: AmendPreview | null
  readonly problem: Phrase | null
  /** Why (optional): one quick pick and words. */
  readonly words: string
  /** The ONE tick "Ask {customer} to accept the new order"; null: as the preview suggests. */
  readonly ask: boolean | null
  /** Words for the customer and "Also write it in the order's conversation" (null: not touched). */
  /** The words for the customer: they go with the ask only (owr-s2-42; the design has no conversation tick). */
  readonly tell: { readonly words: string }
  /** Pieces already cut beyond the new figures: pre-picked "Leave the cut pieces to production" (owr-s1-s7-2: LEFTOVER's true words). */
  readonly extraOutcome: ExtraOutcome | null
  /** A priced (frozen) change's optional fee (price readers; 0 allowed). */
  readonly fee: string
  /** Someone saved meanwhile (a 409, or the order moved while the window was open): said at the top; the preview is asked again. */
  readonly changedMeanwhile: boolean
  /**
   * owr-ov-b2 (BLOCKS B45; the override kit): the Save refused only by a freeze rule's lock for good — "Change anyway" asks why (the
   * kit's window), with the Save's own words kept for the second press; absent / null: not asked.
   */
  readonly anyway?: { readonly warnings: readonly OverrideWarning[]; readonly reason?: string | undefined; readonly question: string } | null
}

/** Another person saved while I had changes: who, when, which lines moved (the banner; Show goes to the first). */
export interface MovedState {
  readonly by: string | null
  readonly at: string
  readonly lineIds: readonly string[]
  /** How many rows I typed on are gone: what was typed on them went with them. */
  readonly gone: number
}

/** Where a door of another tab, or a link, wants the grid to be: a cell of a line, or the first empty row. `at`: each ask is its own. */
export interface GridPlace {
  readonly at: number
  /** null: where the next line is typed. */
  readonly lineId: string | null
  readonly cell: string
}

/** What the Lines tab reads for itself, while it is open. */
export interface LinesReads {
  /** The new lines the customer asked for after Confirm; null: not read yet. */
  readonly asks: NewLinesRead | null
  readonly asksFailed: boolean
  /** The products of this customer's list: its own and everybody's, never another customer's (the brand wall). */
  readonly products: readonly ModelStyle[]
  readonly addresses: readonly ShipToOption[]
  /** The customer's agreed prices of this year; null: not read, or this person does not change them. */
  readonly agreed: AgreedSheet | null
  readonly withPictures: (files: readonly CellFile[]) => CellFile[]
  readonly filesDoor: Pick<FilesDoor, 'onView' | 'onDownload'>
}
export const NO_LINES_READS: LinesReads = { asks: null, asksFailed: false, products: [], addresses: [], agreed: null, withPictures: (files) => [...files], filesDoor: {} }

export interface LinesTabModel {
  /** What is typed and not saved yet, step by step. */
  readonly typed: Typed
  /** How many changes that is ("1 change not saved"). */
  readonly count: number
  /** The rows what is typed stands on, for "what you typed is lost: …". */
  readonly lost: readonly { readonly seq: number | null; readonly name: string }[]
  /** Cells both people changed (Keep mine / Take theirs); the Review waits until each is chosen. */
  readonly clashes: readonly OfficeClash[]
  readonly moved: MovedState | null
  /** Products as this customer's order may take them (colours, sizes); undefined while read, null: failed. */
  readonly styles: Readonly<Record<string, StyleDetail | null | undefined>>
  /** The leathers each product of a new row is offered in; undefined while read, null: failed. */
  readonly leathers: Readonly<Record<string, readonly ProductLeather[] | null | undefined>>
  readonly review: ReviewState | null
  /** The ask "accept the new order" failed after a save (the save stands): "Ask again". */
  readonly askFailed: boolean
  /** gh-s1-lines (B10): "Ask again" runs (held). */
  readonly askAgainBusy?: boolean
  /** The options window of one saved line (today's OrderLineOptions, its own container), while open. */
  readonly options: ReactNode | null
  /** A save is running. */
  readonly saving: boolean
  /** F-OL-07: an in-app link away from the order waits for "Stay" or "Leave and discard" (the changes not saved). */
  readonly leaving: boolean
  /** F-OL-09: the server's figures of what is typed (its preview answered; price readers); null: the order's saved figures stand. */
  readonly figures: ServerFigures | null
  /** What "Review and save" would send: the row each of its lines is about, and whether the order keeps a line at all; null: nothing. */
  readonly sent: { readonly of: readonly string[]; readonly keepsALine: boolean } | null
  readonly place: GridPlace | null
  readonly reads: LinesReads
}

export interface LinesTabActions {
  readonly setTyped?: Dispatch<SetStateAction<Typed>>
  /** Nothing of what is typed stays. */
  readonly onDiscard?: () => void
  /** A product's colours, read once (its sizes come with them). */
  readonly readColours?: (styleId: string) => Promise<readonly RowColour[]>
  // ---- Review and save ----
  readonly onReview?: () => void
  readonly onReviewClose?: () => void
  readonly onReviewRetry?: () => void
  readonly onReviewWords?: (text: string) => void
  readonly onReviewAsk?: (on: boolean) => void
  readonly onReviewTell?: (next: { readonly words?: string }) => void
  readonly onReviewOutcome?: (outcome: ExtraOutcome) => void
  readonly onReviewFee?: (text: string) => void
  /** Save changes: the reason in words (none: the server's automatic words) and the words typed for the customer (none: the default
   * question in the customer's language — F-OL-08). */
  readonly onSave?: (input: { readonly reason?: string; readonly question: string }) => void
  /** owr-ov-b2 (BLOCKS B45): "Change anyway" — the Save again with the kit's reason; and closing that window. */
  readonly onSaveAnyway?: (override: OverrideInput) => void
  readonly onAnywayClose?: () => void
  readonly onAskAgain?: () => void
  readonly onAskDismiss?: () => void
  // ---- two people ----
  readonly onKeepMine?: (clash: OfficeClash) => void
  readonly onTakeTheirs?: (clash: OfficeClash) => void
  readonly onMovedDismiss?: () => void
  // ---- the tab's own reads, and what is saved at once ----
  readonly onAsksAgain?: () => void
  /** A value of the customer's own column, saved at once; null: it is saved, else why not. */
  readonly onOwnValue?: (lineId: string, columnId: string, value: OwnValue['value']) => Promise<Phrase | null>
  /** The grid's columns of this order; false: they were not saved. */
  readonly onLayout?: (next: GridLayout) => Promise<boolean>
  // ---- doors of other tabs ----
  readonly onOptions?: (lineId: string | null) => void
  /** Take these lines out: typed as 0 pieces, for the same Review. */
  readonly onTakeOut?: (lineIds: readonly string[]) => void
  /** A door lands on a row (Overview's ⋯, the band's "Change the lines", Money's "Change our price ›"): the Lines tab, the cell focused. */
  readonly onLand?: (target: { readonly lineId: string | null; readonly box: 'first' | 'price' }) => void
  /** A link with `add=1`: the first empty row, where the next line is typed. */
  readonly onNewLine?: () => void
  /** The grid went there. */
  readonly onPlaced?: () => void
  /** A line's product, on its own page. */
  readonly onProduct?: (styleId: string) => void
  /** A line's own files: the Files tab. */
  readonly onFiles?: () => void
  // ---- F-OL-07: leaving the order with changes ----
  readonly onLeaveStay?: () => void
  readonly onLeaveGo?: () => void
}
