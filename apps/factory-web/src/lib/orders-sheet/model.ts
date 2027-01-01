import type { Late } from '@nexus/factory-domain/production/late'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'

/**
 * owb-of3 step 1 — the ONE orders sheet part's types (FIXED: S1's portal mounts the same part with kind `portal`; a change = tell
 * lead 88 first). Each door maps its own read into `OrdersSheetOrder` (office: `areas/sales/orders/list/`; portal: S1's folder). The
 * part has no fetch of its own and knows no route: it shows rows, takes typing and answers through the props.
 *
 * Rows: one P row per order (the order itself) and, under it, one C row per line. Words of a state only through the base's
 * `orderLifeOf` + `StateChip` (L9). No price field anywhere (the design: prices are Finance's).
 */
import type { ReactNode } from 'react'
import type { Tone } from '@nexus/ui/primitives'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'

export type { OrderLife }

/** The design system's grid tones (the one semantic colour-role vocabulary a DS Pill / chip takes). */
export type GridTone = Tone

export type SheetKind = 'office' | 'portal'

export type SheetColumnId = 'what' | 'customer' | 'wanted' | 'promised' | 'where' | 'news' | 'material' | 'sizes' | 'pieces' | 'details' | 'act'

/** One chip of the "Waits · news" cell: a door to a page or a window (`target` = the door's own key; the host resolves it). */
export interface SheetChip {
  tone: GridTone
  icon: string /* lucide id */
  words: string
  door: { kind: 'page' | 'window'; target: string } | null
  hint?: string
  /**
   * owr-s2-3 (P15, additive; prototype sheet.js newsChips "Remake of …" violet, "Designer helps" pink): a colour of the DS group tones the
   * five pill tones do not have — the chip is then drawn in it (the prototype's `flag t-<tone>`). Absent: the pill in its `tone`.
   */
  hue?: SheetTabTone
  /** N14, N15 (owner round 2026-12-17, Session 3 PR 2; additive; pictures 10, 12, 13) — `you`: the amber "N for you", with its edge, before
   * every other; `you` and `news` ("New order", "1 new file", "4 new"): drawn on the phone's card too, after the state.
   * Next round 2026-12-18 (B1, Owner Q3 = A): `waits` — the quiet "N wait on the factory / the customer" that stands in the same place when
   * nothing waits for the reader (the order's ONE number, order-waits/chip.ts): drawn where `you` is (a List row, the phone's card), no edge. */
  mark?: 'you' | 'waits' | 'news'
}

/** The customer's open ask on a line: drawn amber beside the official value. */
export interface SheetAsk {
  requestId: string
  column: 'product' | 'material' | 'sizes' | 'pieces' | 'cancel'
  from: string
  to: string
}

/** One own-column value of a line (the customer's own columns, shown as chips in Details). */
export interface SheetOwnValue {
  columnId: string
  name: string
  kind: 'TEXT' | 'YES_NO' | 'CHOICE' | 'NUMBER' | 'DATE'
  value: string | number | boolean | null
}

/** A C row: one line of the order. */
export interface OrdersSheetLine {
  key: string
  id: string
  seq: number
  kind: 'CATALOGUE' | 'DESCRIBED' | 'CUSTOM'
  /** Session 2 PR 2 (N13): + the product's kind (absent: the cell names no kind). The portal's read names no style id. */
  product: { styleId?: string; code: string; name: string; productType?: ProductType | null } | null
  text: string | null
  material: string | null
  sizes: string | null
  sizeFileId: string | null
  pieces: number
  own: SheetOwnValue[]
  asks: SheetAsk[]
  /**
   * owb-of-lm24 (S1's ask, additive): the line's small picture, drawn after the C in the row's first cell (prototype sheet.js
   * sheetIdentity, 30 px). `url` is an address the browser opens as it is (the door passes it through `browserAddress` first).
   * Absent or null: the row as before (the C and "Piece n of m"); a file that does not answer draws nothing either.
   */
  picture?: { url: string } | null
  /**
   * owr-s2-40 (plan.md § 3 D3 a; prototype sheet.js:128 each piece's page, ui.js:17-18 pagePic): the line's FRONT and BACK pictures in
   * its colour, drawn side by side on one page tile after the C (a front with no back: the front alone). Absent or null, or no front:
   * the row's one `picture` as before.
   */
  pair?: SheetPair | null
  /**
   * owr-a-f15b (F15 W10; prototype sheet.js:97 `${KIND_WORD[it.kind]} ${row.i + 1}`): the piece's name, "Race suit 1" — its kind and its
   * place among the order's lines (lib/order-lines/line-label), as the door's adapter gives it. Absent or null: the row as before (the
   * product's code · name, or the customer's words).
   */
  label?: string | null
  // ---- owr-s5-f1011 (plan-S2 F10 rows 38, 39, 41 + F11 row 40; additive, every one optional: a door that gives none draws as before) ----
  /**
   * Row 38 (prototype sheet.js:98 + :117): the leather select of a line the door types as a draft's — the leathers it may pick and the one
   * picked (null: not decided yet); the material cell then picks from "Not decided yet" + them. null: the material cell reads only (a text
   * line, a product with one leather or none). Absent: the cell as before.
   */
  leather?: { readonly options: readonly string[]; readonly picked: string | null } | null
  /** Row 39 (prototype sheet.js:100): the line's size file, its name and version — a chip that opens it. Absent or null: as before. */
  sizeFile?: { readonly id: string; readonly name: string; readonly version: number } | null
  /** Every size file of the line, and the person it is of (absent: only `sizeFile`). */
  sizeFiles?: readonly { readonly id: string; readonly name: string; readonly version: number; readonly of: string | null }[]
  /** Row 39 (prototype sheet.js:99-101): the reader may attach a size file (the paperclip) and take it out (×). Absent: neither. */
  attachSize?: boolean
  /** Row 41 (prototype sheet.js:128): the line's picture is a door "Open the mockup" (`mockup:<lineKey>`). Absent: the picture only. */
  mockup?: boolean
  /**
   * Row 40 (prototype sheet.js:105): where the line's pieces are — the department of its basket furthest behind (null: Ready to ship) and an
   * open floor problem on one. null: none (no basket); absent: the order's chip as before.
   */
  place?: { readonly departmentNo: number | null; readonly problem: boolean } | null
  // ---- end owr-s5-f1011
}

/**
 * owr-s2-40 (D3 a): a front + back pair — each side an address the browser opens as it is (the door passes it through
 * `browserAddress`); null: that side is not there.
 */
export interface SheetPair {
  readonly front: string | null
  readonly back: string | null
}

/** owb-of-lm24 (S1's ask, additive): one department of the order's route and where its work stands (prototype ui.js deptBar). */
export interface SheetDepartmentStep {
  /** The department's number (lib/department: its name and tone). */
  no: number
  state: 'done' | 'now' | 'later'
}

/** A P row: the order (a SalesOrder, or a Draft / Sent request). */
export interface OrdersSheetOrder {
  key: string
  record: { kind: 'ORDER' | 'REQUEST'; id: string; version: number }
  number: string | null /* the door's own number */
  subject: string | null
  customer: { id: string; code: string; name: string } | null
  life: OrderLife
  wantedFor: string | null
  promised: string | null
  daysLate: number | null
  /** Late by the one rule of every page; the customer's door says only that the day is over. Absent: not late. */
  late?: Late | null
  where: { stage: string | null; health: string | null; held: boolean } | null
  /** Its stage as the customer's board says it, in place of the life word ("Cutting"). Absent: the life word. */
  stageWord?: string | null
  /** N16 (owner round 2026-12-17, Session 3; additive): the life shown was set by hand — the facts' own life (the Where chip draws the hand chip). */
  byHand?: { factsLife: OrderLife } | null
  /** Quality released every piece and a basket is still being packed: the chip says "Checked, being packed". */
  beingPacked?: boolean | undefined
  /** Some of its pieces left, the others are still here: the chip says how many of how many. */
  partly?: { shipped: number; of: number } | null
  /** The factory said no to it (its life is WITHDRAWN, as one the customer withdrew): the chip says whose word it was. */
  refused?: boolean
  /** A draft that a person of the office started. */
  ours?: boolean
  picture: { fileId: string; contentType: string; small: boolean } | null
  /**
   * owr-s2-40 (D3 a; prototype ui.js:19 orderPage: the order's chosen picture, else its first line's page with "+n"): the pair the row's
   * picture place draws — the door's server sends it only while no picture of the order's own is chosen. Absent or null, or no front:
   * the order's one picture as before (lib/record-picture).
   */
  pair?: SheetPair | null
  chips: SheetChip[]
  /** N15 (owner round 2026-12-17, Session 3 PR 2; additive): something new since this person last opened it — the row is bold on a soft tint,
   * with a dot before its number. Absent: not said. */
  unread?: boolean
  /** N32 (Session 3 PR 2; additive): the first words of the customer's message, the grey second line under the subject of the order's own
   * row (never a piece's). Null or absent: one line, as before. */
  snippet?: string | null
  pieces: number
  may: {
    open: boolean
    confirm?: boolean
    send?: boolean
    deleteDraft: boolean
    withdraw?: boolean
    askCancel?: boolean
    editLines: 'DRAFT' | 'ASK' | 'AMEND' | null
    /**
     * owb-of-lm26 (lead 88; prototype sheet.js sheetIdentity: a row draws only the parts it can use) — false: no tick box (no bulk act
     * can take the row, e.g. a request written like an e-mail). Absent: a P row has its tick box, as before.
     */
    pick?: boolean
    /** N16 (owner round 2026-12-17, Session 3; additive) — true: the row's ⋯ offers "Move to a step…" (the office's door; orders.step). */
    step?: boolean
    /** N15 (Session 3 PR 2; additive) — true: the row's ⋯ offers "Mark as not read" / "Mark as read" (both doors; never a draft nobody sent). */
    mark?: boolean
    /** owb-of-lm26 — false: the picture is shown, not the button to choose another (no camera). Absent: the button, as before. */
    picture?: boolean
  }
  lines: OrdersSheetLine[]
  /**
   * owb-of-lm24 (S1's ask, additive): the departments of the order's route in order, each done, here now or to come — drawn as the small
   * dot strip after the order's number in its P row and on its phone card (prototype ui.js deptBar, sheet.js sheetIdentity). Absent or an
   * empty list: no strip (owb-of-wf2: both doors pass it now; the office's old department chip went).
   */
  departments?: SheetDepartmentStep[]
}

/** One typed cell, handed to the door (`lineKey` null = the P row's own cell). */
export type SheetCommit = { orderKey: string; lineKey: string | null; column: SheetColumnId; value: string }
/** `seen`: what the person knows the cell to say (when they began to type; their own last save). A door that reads the order again before it writes asks it. */
export type SeenCommit = SheetCommit & { readonly seen: readonly string[] }

/** The door's answer: saved in place, sent as an ask, a review window opened (Confirmed: ONE staged change), or refused in words (`stale`: somebody changed the order since it was read; what was typed stays in its cell), or not
 * written because somebody else changed this very cell (`says`: what it says now). */
export type SheetCommitAnswer = { kind: 'SAVED' } | { kind: 'ASKED' } | { kind: 'REVIEW' } | { kind: 'REFUSED'; words: string; stale?: boolean } | { kind: 'CHANGED'; says: string }

export interface OrdersSheetProps {
  kind: SheetKind
  orders: readonly OrdersSheetOrder[]
  columns: readonly SheetColumnId[]
  /** owb-of-lm1 (additive): `tone` tints the tab's count chip (one of the DS group tones: slate, blue, emerald, orange, …). */
  filters: { items: ReadonlyArray<{ id: string; words: string; count?: number | null; tone?: SheetTabTone }>; active: string; onPick(id: string): void }
  tiles?: ReadonlyArray<{ id: string; words: string; count: number; tone: GridTone; onPick(): void }>
  onCommit(commit: SeenCommit): Promise<SheetCommitAnswer>
  onOpen(target: string): void
  onNewOrder?(seed: { column: SheetColumnId; value: string; customerId?: string }): Promise<void>
  /**
   * The bulk acts on the selected orders. owr-s2-3 (walk 33; prototype sheet.js sheetBulk, additive): `countOf` — how many of the
   * selected ones the act takes: its words then say it ("Send the drafts · 2…") and with none it holds, saying why.
   */
  bulk: ReadonlyArray<{ id: string; words: string; icon: string; primary?: boolean; run(keys: readonly string[]): void; countOf?(keys: readonly string[]): number; ellipsis?: boolean; /** N16 (additive): words that hold their count themselves ("Move 3 to a step…"), instead of "words · count". */ wordsOf?(count: number): string }>
  /** owr-s2-7 step 1 (prototype sheet.js bulk `data-bulkcust`): the door's own control in the bulk band after its acts (the portal's
   * "For your customer…" select), given the selected keys; absent: none. */
  bulkSlot?: (keys: readonly string[]) => ReactNode
  live?: { lastChange: string | null; flashKeys: readonly string[] }
  loading: boolean
  error: string | null
  /** N33: what an empty sheet says in place of its own words ("No rows with these filters", with Clear); no "New order" row stands over it. */
  empty?: ReactNode
  // ---- owb-of-lm1 (LOOK MATCH, lead S2 for S1's portal; additive, every one optional): the door's own controls in the sheet's card ----
  /** In the toolbar row, after "n orders · n piece lines" (the portal: Find an order…, + New row, Customise, Export; the office: the search). */
  toolbar?: ReactNode
  /** In the toolbar row, after the autosave words (the office: New row, Export). */
  toolbarEnd?: ReactNode
  /** owb-of-wf2 (additive): in the toolbar row's right side, before the autosave words (the office: the Withdrawn chip, prototype sheetbar). */
  toolbarAside?: ReactNode
  /** At the right end of the filter tabs (the prototype's "Sheet · List" switch). */
  filtersEnd?: ReactNode
  /** Columns of the door's own after Details: each P row's cell is its value, a door to the order (`open:<orderKey>`). */
  extraColumns?: ReadonlyArray<SheetExtraColumn>
  /**
   * owr-s2-3 (P12; prototype sheet.js `sheetNewFocus`, additive): each time this number grows, the "New order" row's first cell a
   * person types in takes the cursor and opens for typing (the toolbar's "+ New row"). Absent or 0: nothing.
   */
  newRowFocus?: number
  /**
   * owr-s1-f4a (F4 row 10; prototype sheet.js:97, :118): a line's product cell that PICKS the product from a list instead of typing — the
   * office's text order: the placeholder "As in the message — pick the product" (the line stays as written) + the customer's products. The
   * door gives the list per line; null (or absent): the cell types as before. A pick commits the option's `value`.
   */
  productPick?: (line: OrdersSheetLine, order: OrdersSheetOrder) => SheetProductPick | null
  /**
   * owr-s1-f4b (F4; prototype app.js:96 sheetGo): a line row's key whose product cell takes the cursor once that row is shown ("Open the
   * sheet" from an order that came as text). Each new key is focused once; absent or null: nothing.
   */
  focusLine?: string | null
  /**
   * owr-s5-f1011 (row 39; prototype sheet.js:99-101): a size file a person picked with a line's paperclip (shown where the line says
   * `attachSize`) — the door attaches it. Absent: no paperclip anywhere.
   */
  onSizeFile?: (lineKey: string, file: File) => void
}

/** owr-s1-f4a: the product list of one line's product cell (its placeholder: the line as it is, nothing picked). */
export interface SheetProductPick {
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>
  readonly placeholder: string
}

/** owb-of-lm1: a tab count chip's tone (the DS group tones, lib/department's tone classes). */
export type SheetTabTone = 'slate' | 'purple' | 'emerald' | 'pink' | 'orange' | 'blue' | 'yellow' | 'red' | 'violet' | 'cyan'

/** owb-of-lm1: one column of the door's own (S1: the portal's office-ticked custom columns). */
export interface SheetExtraColumn {
  id: string
  words: string
  valueOf(orderKey: string): string | null
}
