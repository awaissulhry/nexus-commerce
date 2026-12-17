/**
 * s4 design (N28 · N29 · N30) — the view model of the RETURNS SHEET's design cases (lib/returns-grid/fixtures.ts). A design view:
 * the build (plan-screens.md W1–W9) replaces it with `model.ts` (the read's rows, columns per door, totals). Amounts are plain decimal
 * strings ("480.00") as the read sends them; the view draws them in euro words. Made-up data only.
 */

export type GridDoor = 'portal' | 'office'

/** What the customer wants for ONE row (N29): the six wishes. */
export type Wish = 'DECIDE' | 'REPLACE' | 'REPAIR' | 'CREDIT' | 'REMAKE' | 'TELL'

export interface GridPhoto {
  readonly id: string
  /** A presigned http(s) address or a `data:image` (the DS media parts refuse `blob:`). */
  readonly url: string
  readonly alt: string
}

/** Same? is computed on read (session 2's words): ✓ same · ≠ +15.00 (ours − theirs) · ✓ agreed (an acceptance in force) · one side empty. */
export type EqualState = 'EQUAL' | 'NOT_EQUAL' | 'AGREED' | 'NONE'

export interface RowMoney {
  /** The brand's ask for the row (all its pieces), or null. */
  readonly brand: string | null
  /** The factory's offer for the row, or null. */
  readonly factory: string | null
  readonly equal: EqualState
  /** AGREED: who accepted the other side's amount. */
  readonly acceptedBy?: 'brand' | 'factory' | null
  /** The line's value as invoiced, when an amount is above it (the cell warns; Decide stays capped). */
  readonly aboveValue?: string | null
}

export interface GridLine {
  readonly id: string
  readonly seq: number
  /** A free row: no order line, no invoice line — the words only. */
  readonly free: boolean
  /** The customer's own order number ("Your order 13" / the office's "SO-2026-0113"), null on a free row. */
  readonly order: string | null
  readonly product: string | null
  readonly size: string | null
  /** A free row's words (what is wrong). */
  readonly text: string | null
  readonly pieces: number
  readonly reason: string
  readonly wish: Wish
  readonly photos: readonly GridPhoto[]
  /** Photos taken out of the row (L4): in the big view's fold "Taken out (n) · Put it back". */
  readonly photosOut?: readonly GridPhoto[]
  /** The row's own state when it differs from its case's ("Received 1 of 1"). */
  readonly state?: string | null
  readonly money: RowMoney | null
  /** The office band (office door only). */
  readonly received?: string | null
  readonly decision?: string | null
}

export type CaseKind = 'RETURN' | 'COMPLAINT' | 'REPAIR'

export interface GridCase {
  readonly key: string
  readonly kind: CaseKind
  /** The customer's own number on the portal ("Case #7", "Claim #3"); the office's series in the office ("R-2026-0041"). */
  readonly number: string
  readonly yourRef: string | null
  /** The office door: the customer. */
  readonly customer?: { readonly name: string; readonly code: string } | null
  /** The office door: how the case came (the web schema drops it today). */
  readonly channel?: 'PORTAL' | 'LINK' | 'OFFICE'
  /** The customer's note on the case (the office sees it). */
  readonly note?: string | null
  readonly status: { readonly label: string; readonly tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }
  readonly next: { readonly words: string; readonly yours: boolean } | null
  readonly owner?: string | null
  /** A complaint (portal) or a repair (office): a read-only one-row group that opens its own page. */
  readonly readOnly: boolean
  readonly lines: readonly GridLine[]
}

export interface GridTab {
  readonly id: string
  readonly label: string
  readonly count: number
  /** The count chip's tone (a DS group tone). */
  readonly tone?: 'red' | 'yellow' | 'emerald' | 'blue' | 'violet' | null
}

export interface GridTile {
  readonly key: string
  readonly count: number
  readonly label: string
  readonly icon: 'inbox' | 'truck' | 'search' | 'neq' | 'clock'
  readonly tone: 'blue' | 'yellow' | 'orange' | 'red' | 'slate' | 'violet'
  readonly pressed?: boolean
}

/** "New return or claim" (N29): one window, both doors. */
export interface NewWindowRow {
  readonly id: string
  readonly kind: 'ORDER' | 'FREE' | 'EMPTY'
  readonly order?: string | null
  readonly product?: string | null
  readonly size?: string | null
  readonly text?: string | null
  readonly pieces?: string | null
  readonly canReturn?: number | null
  readonly reason?: string | null
  readonly wish?: Wish | null
  readonly photos?: readonly GridPhoto[]
  readonly amount?: string | null
  /** The row's own words (WHAT · Note). */
  readonly note?: string | null
}

export interface NewWindowModel {
  readonly yourRef: string
  /** "Message to the factory" (session 2's word) — the case note. */
  readonly note: string
  readonly attachments: readonly string[]
  readonly rows: readonly NewWindowRow[]
  /** The office door picks the customer first. */
  readonly customer?: string | null
}

/** The big view of a row's photos (N30): the photo shown and the row it belongs to. */
export interface BigViewModel {
  readonly caseKey: string
  readonly lineId: string
  readonly index: number
}

export interface ReturnsGridModel {
  readonly door: GridDoor
  /** The price right (grain `money.price`): without it the money bands are not drawn at all. */
  readonly seesPrices: boolean
  readonly tab: string
  readonly tabs: readonly GridTab[]
  readonly tiles?: readonly GridTile[]
  readonly cases: readonly GridCase[]
  /** Rows taken out (never deleted): the sheet's foot fold "Taken out (n) · Put it back". */
  readonly takenOut?: readonly { readonly caseNumber: string; readonly words: string }[]
  readonly lastChange: string
  readonly window?: NewWindowModel | null
  readonly bigView?: BigViewModel | null
  /** Design only: the "≠" window drawn open on this row. */
  readonly amounts?: { readonly caseKey: string; readonly lineId: string } | null
}
