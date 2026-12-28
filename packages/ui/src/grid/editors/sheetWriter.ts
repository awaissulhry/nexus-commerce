/**
 * GDS / PES.2 — `SheetWriter`: the ONE write path a sheet has.
 *
 * `saveCell` (roundTrip.ts) saves one cell and paints its answer. That is the right shape for a
 * grid where an operator edits one bid at a time, and the wrong shape for a SHEET, where three
 * things happen that a per-cell call cannot survive:
 *
 *   1. 🔴 **A row has a VERSION, and it moves.** `PATCH /api/products/bulk` CAS-bumps
 *      `Product.version` and answers `currentVersion`. A caller that keeps sending the version it
 *      first read has its SECOND edit to that row refused — 409 VERSION_CONFLICT, "someone else
 *      changed this row", where the someone else was itself. Measured as a live defect in
 *      `products/_sheet/MasterSheet.tsx`: nothing there ever advanced `row.version`.
 *   2. **A fill or a paste is not one cell.** Dragging a value down 20 rows fires 20
 *      `cellValueChanged` events; pasting 20 × 5 from Excel fires 100. Unbatched that is 100
 *      requests against an endpoint rate-limited at 300/min — and, per (1), four of every five
 *      cells in a row are refused because the first one moved the version.
 *   3. **A row must not race itself.** Two batches for the same row in flight at once is the same
 *      conflict by another route, so a row's writes are SERIALISED here.
 *
 * So: cells are queued, coalesced per row inside a short window, and sent as ONE request per row
 * carrying that row's current version. The result advances the version, and every cell in the batch
 * is painted with its own outcome through the same `CellSaveTracker` the rest of the DS reads.
 *
 * It knows no endpoint. The app supplies `commit` — the same reason `useGridViews` asks for a
 * `baseUrl` rather than importing one: the design system must not reach into an app.
 *
 * ## ⚠ What the version guard actually protects against
 *
 * EDITOR versus EDITOR, and nothing else. `Product.version` advances only on the CAS path this
 * writer uses; **124 other write sites** — sync jobs, bulk operations, the pricing engine — never
 * bump it (confirmed by construction, 2026-09-01). So two operators editing the same row are safe
 * from each other, and a winning CAS can still overwrite a sync job's write with neither side
 * noticing. Do not read `expectedVersion` here as "this row cannot be clobbered".
 *
 * That is inherited, not introduced — the surface this replaced had the identical blind spot — and
 * closing it is an architecture decision about who bumps the version, not something a writer can
 * fix from the client. Stated here because a lane adopting this will otherwise reasonably assume
 * the guard is broader than it is.
 *
 * Pure: no React, no AG import at runtime (types only), tested beside this file.
 */
import type { GridApi } from 'ag-grid-community'

import { CellSaveTracker, SAVED_FADE_MS } from './roundTrip'
import { MATRIX_CELL_KINDS, MATRIX_CELL_LABELS, type CoordinateKey, type MatrixCellKind, type MatrixCells, type MatrixWriteCell, type MatrixWritableKind } from '../matrix/contract'
import { matrixBusinessSetting, matrixCoerceValue, matrixNumberTextAmbiguous, MATRIX_SALE_WINDOW_MARK, type MatrixBusinessPriceInput, type MatrixBusinessTiersInput } from '../renderers/matrixCells'
import { sameValue } from './writeGate'

/**
 * What an edit MEANS, beyond the value.
 *
 * `set`   — write this value on this row. The ordinary case, and the default.
 * `pin`   — give this row its own value where it was inheriting one. On the master sheet that is
 *           the same wire operation as `set` (a child storing a value simply wins in the resolver),
 *           which is exactly why the intent must travel: the SHEET cannot tell the two apart, and
 *           the drawer that asked for it can.
 * `reset` — return the cell to the layer above. 🔴 This is NOT "write null" in general. On the
 *           master scope it happens to be — clearing a child's own value lets the parent show
 *           through — but on a channel scope it means clearing the explicit `*Override` and
 *           setting `followMaster*` back to true, which is a different ROUTE, not a different
 *           value. A writer that hardcoded null would silently blank channel listings.
 *
 * So the intent is carried to `commit` and the APP decides what it costs. That keeps the invariant
 * (ONE write path) without the design system having to know any endpoint.
 */
/**
 * How long a single row's commit may hang before the writer gives up on it.
 *
 * Generous on purpose: this is a backstop against a request that never settles, not a latency
 * budget. A slow-but-alive server should win the race; only a dead one should lose it.
 */
const COMMIT_TIMEOUT_MS = 30_000

export type SheetWriteIntent = 'set' | 'pin' | 'reset' | 'reset-list'

/**
 * What became of ONE `set()` — reported once to its `onOutcome`: `saved` (the server stored it), `refused`, `unknown`
 * (no answer: the reconcile reads the row), or `dropped` (never sent: a later edit of the same cell replaced it in the
 * queue, or the edits were discarded). The sheet's undo keeps only what was stored.
 */
export type SheetCellOutcome = 'saved' | 'refused' | 'unknown' | 'dropped'

/* ── VT.2 — the `variationTheme` routing branch ───────────────────────────────────────────────
 *
 * The ONE place that decides what a variation-theme commit sends. Pure, exported, node-tested; the
 * `SheetWriter` class below is untouched, because it still knows no endpoint — the APP maps
 * `endpoint: 'variation-axes' | 'projection'` onto a URL exactly as it already maps `intent`.
 *
 * 🔴 **It routes on `column.kind === 'variationTheme'` and then on `cell.write` — never on the
 * column KEY and never on `writeField`** (`docs/vt1-contracts.md` §1's note on `write`). The key is
 * `variation_theme` today; the routing must survive a rename, an alias row and a second coordinate
 * serving the same key, and only the wire's own `write` block carries the endpoint, the coordinate,
 * the CAS token and (for master) the reviewed child ids.
 *
 * 🔴 **An unchanged edit sends NOTHING.** Design §3.5's first commit rule. `variationThemeChange`
 * answers that question and nothing else, so "did it change" cannot be re-derived one line away from
 * the test that proves it (`reference_write_predicate_must_match_its_readers`).
 */

/** What moved between the cell the server served and the cell the editor reported. */
export type VariationThemeChangeKind = 'none' | 'order' | 'set' | 'theme' | 'reset'

export interface VariationThemeChange {
  kind: VariationThemeChangeKind
  /** Included axisKeys before and after, IN DELIVERY ORDER. */
  before: string[]
  after: string[]
  /** Amazon: the enum code before and after; `null` when the coordinate has no theme. */
  themeBefore: string | null
  themeAfter: string | null
  /** True when the SET of included axes moved — the fact §3.5 gates a locked coordinate on. */
  setChanged: boolean
  /** True when only the ORDER moved. eBay allows this on a live listing (`orderChangeAllowed`). */
  orderOnly: boolean
  /** The operator asked to drop this coordinate's override (`reset: true`, contract §3.3). */
  reset: boolean
}

/** The minimum shape this branch reads off a variation-theme cell. Wider than the producer, on purpose. */
export interface VariationThemeWriteFacts {
  /** `familyKey` is the FAMILY's own spelling (`Colore`), which is what `variation-axes` requires. */
  axes: Array<{ axisKey: string; familyKey?: string; target: string | null; included: boolean }>
  theme: { code: string } | null
  write: {
    endpoint: 'variation-axes' | 'projection'
    expectedVersion: number
    aliasKey: string
    coordinate: { channel: string | null; market: string; accountId: string | null }
    childIds?: string[]
  } | null
  /**
   * OPTIONAL OVERRIDE only. The family spellings come from `axes[].familyKey` on the cell itself —
   * see `familySpellings` for why relying on a caller to pass this index was a live defect.
   */
  axisFamilyKeys?: Record<string, string>
  locked?: { setChangeIs: 'relist' | 'new-parent' | 'in-place'; orderChangeAllowed: boolean; reason: string } | null
  writable?: boolean
  writeBlockedReason?: string | null
  /** Set by the editor when the operator pressed `Reset to rule`. Never on the server's own read. */
  resetRequested?: boolean
}

const includedKeys = (cell: VariationThemeWriteFacts): string[] =>
  cell.axes.filter((a) => a.included).map((a) => a.axisKey)

/**
 * Did anything move, and what?
 *
 * `set` vs `order` is the distinction the whole locked-commit rule turns on, so it is computed from
 * the two lists rather than from a flag either side might forget to set: the SET is the two lists as
 * multisets, the ORDER is the two lists as sequences. A coordinate whose target names changed (an
 * eBay aspect re-pointed) is a `set` change too — the delivered names are what a buyer picks from.
 */
export function variationThemeChange(
  before: VariationThemeWriteFacts | null | undefined,
  after: VariationThemeWriteFacts | null | undefined,
): VariationThemeChange {
  const b = before ? includedKeys(before) : []
  const a = after ? includedKeys(after) : []
  const themeBefore = before?.theme?.code ?? null
  const themeAfter = after?.theme?.code ?? null
  /**
   * 🔴 The axis→target BINDINGS as a SET, SORTED. Comparing them in delivery order made every
   * reorder read as a set change, which took the plan path on a live eBay listing whose own
   * `orderChangeAllowed: true` says a reorder is a revise — the one case §3.5 explicitly allows.
   * Caught by its own test rather than on screen; the ORDER is `before`/`after`'s job and this term
   * must answer only "are the same axes pointing at the same names".
   */
  const targets = (c: VariationThemeWriteFacts | null | undefined) =>
    JSON.stringify(
      (c?.axes ?? [])
        .filter((x) => x.included)
        .map((x) => `${x.axisKey}\u0000${x.target ?? ''}`)  // an ESCAPE, never a literal NUL:
          // a raw NUL byte makes this whole file "binary" to grep and silently drops it from every
          // set-claim search (reference_nul_byte_in_source_blinds_grep; the same defect is recorded
          // against `design/variation-projection/fixtures.ts` in the design's Appendix C). I put one
          // here by accident and `grep -n '^import' sheetWriter.ts` answering "Binary file matches"
          // is how it surfaced. The escape behaves identically and stays greppable.
        .sort(),
    )
  const setChanged = JSON.stringify([...b].sort()) !== JSON.stringify([...a].sort()) || targets(before) !== targets(after)
  const orderOnly = !setChanged && JSON.stringify(b) !== JSON.stringify(a)
  const reset = after?.resetRequested === true
  const kind: VariationThemeChangeKind = reset
    ? 'reset'
    : setChanged
    ? 'set'
    : orderOnly
    ? 'order'
    : themeBefore !== themeAfter
    ? 'theme'
    : 'none'
  return { kind, before: b, after: a, themeBefore, themeAfter, setChanged, orderOnly, reset }
}

/** What the app must send, or why nothing may be sent. */
export type VariationThemeWrite =
  | { send: false; reason: string; change: VariationThemeChange }
  | {
      send: false
      /** A locked coordinate whose axis SET moved: design §3.5 says this is an OPERATION, not a cell
       *  edit. The plan Modal opens (VT.4); nothing is written either way. */
      plan: { setChangeIs: 'relist' | 'new-parent' | 'in-place'; reason: string }
      change: VariationThemeChange
    }
  | {
      send: true
      endpoint: 'variation-axes' | 'projection'
      /** Query the client must send back VERBATIM (contract §1's `coordinate`). */
      query: { channel: string | null; market: string; accountId: string | null; aliasKey: string }
      /** The request body, exactly as §3.1 / §3.2 / §3.3 define it. */
      body: Record<string, unknown>
      change: VariationThemeChange
    }

/**
 * The branch. One function, both hosts, both endpoints.
 *
 * The bodies are NOT symmetrical and the asymmetry is measured, not stylistic
 * (`docs/vt1-contracts.md` §3.1): `variation-axes` refuses a request that omits any of
 * `version · axes · childIds · market` with `400 "Supply a family version, unique axes, reviewed
 * childIds and market."`, and its `axes` are the FAMILY's own spellings (`Colore`), not canonical
 * keys. `projection` takes `expectedVersion` plus the WHOLE `mapping` list, because a partial patch
 * cannot express a removal.
 */
/**
 * 🔴 The FAMILY's own spelling for an axis (`Colore`), never the canonical key (`color`) — for BOTH endpoints.
 *
 * `variation-axes` needed it from the start (VT.F witnessed `{"axes":["color","size","fittype"]}` answered
 * `400 PRODUCT_RELATIONSHIP_CONFLICT`). VT.F2 then witnessed the SAME defect on `projection`, which had been
 * hidden behind an earlier refusal: on `VTF2-TEST-3AX` EBAY·IT a re-point committed
 * `mapping:[{"axisKey":"color",…},{"axisKey":"size",…}]` and the route answered **400 `bad_projection_request`
 * "\"color\" is not one of this family's axes. Add it on the shared product first." with
 * `axes:["Colore","Taglia","Fit Type"]`** — because the route's known set is `readStoredMapping`'s `axis.key`,
 * which is the DECLARED spelling. Two endpoints deriving the same fact two ways is
 * `reference_write_predicate_must_match_its_readers`; it is now one function, and every fixture whose family
 * spells its axes canonically (as VT.1's do) is exactly the fixture that cannot catch it
 * (`reference_a_fixture_pins_a_dimension`).
 */
function familySpelling(after: VariationThemeWriteFacts, axisKey: string): string {
  const declared = new Map(after.axes.map((a) => [a.axisKey, a.familyKey]))
  return after.axisFamilyKeys?.[axisKey] ?? declared.get(axisKey) ?? axisKey
}

export function variationThemeWrite(
  column: { kind?: string },
  before: VariationThemeWriteFacts | null | undefined,
  after: VariationThemeWriteFacts | null | undefined,
): VariationThemeWrite {
  const change = variationThemeChange(before, after)
  if (column.kind !== 'variationTheme') return { send: false, reason: 'Not a variation-theme column', change }
  if (!after) return { send: false, reason: 'Set on the parent', change }
  if (change.kind === 'none') return { send: false, reason: 'Nothing changed', change }
  if (after.writable === false) return { send: false, reason: after.writeBlockedReason ?? 'Not writable here', change }
  const write = after.write
  if (!write) return { send: false, reason: after.writeBlockedReason ?? 'No listing on this coordinate', change }

  /**
   * 🔴 On a LOCKED coordinate the DEFAULT is the plan, and exactly one change escapes it: an
   * order-only move where the coordinate's own `orderChangeAllowed` says a reorder is a revise
   * (eBay, design §3.5's last clause and VX §7).
   *
   * Written as an allow-list rather than a list of blocked kinds, because the first version was the
   * other way round (`setChanged || kind === 'theme'`) and it let an order-only reorder through on
   * Amazon·DE — a coordinate that carries `orderChangeAllowed: false` precisely because its order
   * comes from the THEME, so reordering it IS a theme change wearing another name. Its own test
   * caught it. A blocked-list has to enumerate every future kind correctly; an allow-list fails
   * closed.
   *
   * `reset` is NOT in the allow-list, and that is a judgement recorded as `ASSUMED:` in the ledger:
   * dropping an override hands the coordinate back to the rule/derived tier, and the client cannot
   * know the resulting axis set — so it MAY be a set change on a live listing, and D-VT6 says a set
   * change on a live coordinate is a dry-run plan. Failing closed here shows the plan; failing open
   * would relist an item on a click labelled `Reset to rule`.
   */
  /* `kind` cannot be `'none'` here — the no-change case returned above — so the condition is the
     lock alone, and the allow-list below is what lets anything through. */
  if (after.locked) {
    const isRevise = change.orderOnly && after.locked.orderChangeAllowed
    if (!isRevise) {
      return { send: false, plan: { setChangeIs: after.locked.setChangeIs, reason: after.locked.reason }, change }
    }
  }

  const query = { ...write.coordinate, aliasKey: write.aliasKey }

  if (write.endpoint === 'variation-axes') {
    /**
     * 🔴 The FAMILY's own spellings (`Colore`), never the canonical keys (`color`).
     *
     * Read from `axes[].familyKey` ON THE CELL, with `axisFamilyKeys` only as an override. The first
     * version read the override alone and left the canonical key as its fallback — and the fallback
     * is what shipped, because the sheet's commit path had no index to pass. Witnessed on
     * `VX-TEST-3AX` through the real cell: body `{"axes":["color","size","fittype"], …}` →
     * `400 PRODUCT_RELATIONSHIP_CONFLICT "An axis is no longer available in the attribute
     * dictionary."` My own unit test had pinned that fallback as "what happens if a host forgets",
     * and then the host that forgot was mine. A fact the CELL already carries must never depend on a
     * caller remembering to relay it.
     */
    const axes = change.after.map((k) => familySpelling(after, k))
    return {
      send: true,
      endpoint: 'variation-axes',
      query,
      body: { version: write.expectedVersion, axes, childIds: write.childIds ?? [], market: write.coordinate.market },
      change,
    }
  }

  /* `reset` may not travel with `theme` or `mapping` — the route answers 400 `bad_projection_request`
     "reset clears this coordinate's override; send it on its own." (§3.3). */
  if (change.reset) {
    return { send: true, endpoint: 'projection', query, body: { expectedVersion: write.expectedVersion, reset: true }, change }
  }

  /**
   * 🔴 VT.F2, WITNESSED ON SCREEN (R-VT-8's re-point arm, `VTF2-TEST-3AX` EBAY·IT at 1440×900): an axis with
   * NO target must be ABSENT from the body, not present with `target: null`. The route's rule is
   * `docs/vt1-contracts.md` §3.1 — *"the WHOLE list; an axis absent from it is unmapped"* — and it refuses any
   * entry whose target is empty: `400 bad_projection_request "Map each shared axis once to a nonempty channel
   * specific."` This branch filtered on `included` alone, so on any coordinate carrying an unbound or unmapped
   * axis (eBay `Fit Type` here) a perfectly good re-point of ANOTHER axis was refused, the footer said
   * `1 refused · 1 change not saved`, and the operator's only way forward was a route they could not see.
   * The read tolerated a state the write forbade (VT.F's FINDING 2, from the UI side this time).
   * `order` is re-densified by the `map` index AFTER the filter, so the surviving axes keep their sequence.
   */
  const mapping = after.axes
    .filter((a) => a.included && typeof a.target === 'string' && a.target.trim() !== '')
    .map((a, order) => ({ axisKey: familySpelling(after, a.axisKey), target: a.target, order }))
  return {
    send: true,
    endpoint: 'projection',
    query,
    body: {
      expectedVersion: write.expectedVersion,
      /* 🔴 `theme` travels ONLY on a coordinate that has one. It is Amazon-only (§3.2) and `null`
         CLEARS it, so sending `theme: null` on an eBay or Shopify commit would be a write nobody
         asked for wearing the shape of a default. The discriminator is the pair, not `after` alone:
         a theme that was cleared in the editor has `themeAfter === null` and must still be sent. */
      ...(change.themeBefore !== null || change.themeAfter !== null ? { theme: change.themeAfter } : {}),
      mapping,
    },
    change,
  }
}

/* ── MX.G — the Matrix routing branch ─────────────────────────────────────────────────────────
 *
 * The ONE place that decides what a Matrix cell edit sends. Pure, exported, node-tested; the
 * `SheetWriter` class below is untouched — the APP maps a `MatrixWriteCell` onto `applyCells`
 * (preview mode) or `PATCH …/studio/matrix` (live mode) exactly as it maps `intent` and VT.2's
 * `endpoint`. Keyed on `column.kind ∈ MATRIX_CELL_KINDS`, never on a column key or a colId.
 *
 * 🔴 **An unchanged edit sends NOTHING** — `sameValue`, the write gate's own comparison, so the
 * predicate here is the one its reader uses (`reference_write_predicate_must_match_its_readers`).
 * 🔴 **A typed number on a FOLLOW cell is a `syncQty` write and nothing more.** D-MX3 says typing
 * pins; the STORE (preview) or the SERVICE (live) turns the write into a pin and answers with the
 * new read. The class, the mode and the kind are untouched here — the browser never decides what
 * "typing pins" means.
 * 🔴 **`fulfilment` never travels this branch.** Its select's choice opens the preflight
 * (`matrixColumn.ts`'s setter returns `false`, so AG fires nothing); should a value reach here by any
 * other road it is refused with the sentence, as the last line.
 */

export interface MatrixWriteColumn {
  kind: string
  coordinateKey: CoordinateKey
  rowId: string
}

export type MatrixWriteDecision =
  | { send: true; cell: MatrixWriteCell }
  | { send: false; reason: string }

export const MATRIX_NOT_A_COLUMN = 'Not a Matrix column'
export const MATRIX_NO_LISTING = 'No listing on this coordinate'
export const MATRIX_FULFILMENT_INLINE = 'Fulfilment is changed through its preview (the cell\'s picker, or Edit… → Fulfilment) — never pasted or filled'
export const MATRIX_UNCHANGED = 'Unchanged'

const MATRIX_NOT_A_VALUE: Readonly<Record<string, string>> = {
  syncQty: 'A quantity is a whole number, zero or more',
  syncBuffer: 'A buffer is a whole number, zero or more',
  price: 'A price is zero or more',
  syncMode: 'Mode is Follow or Pinned',
  salePrice: 'A sale is a price, zero or more, with an optional window',
  businessPrice: 'A B2B price is a percent below the price (5%) or a price (32.95); empty removes it',
  businessTiers: 'Quantity discounts are written 2+ 3% · 5+ 5% (or 2+ 30.00 for a price per unit); empty removes them',
}
export const MATRIX_SALE_DATES_NOT_PASTED = 'A sale with dates cannot be pasted (its dates show no year): paste the price, then set the dates in the cell'

/**
 * Why a `kind` cell cannot hold `value` — `null` when it can. The sentence `matrixWrite` refuses with, and the one a
 * refused paste says (`matrixColumn`'s `onValueRefused`).
 */
export function matrixValueRefusal(kind: string, value: unknown): string | null {
  if (!(MATRIX_CELL_KINDS as readonly string[]).includes(kind) || matrixCoerceValue(kind as MatrixCellKind, value) !== undefined) return null
  if (typeof value === 'string' && kind !== 'syncMode' && matrixNumberTextAmbiguous(value)) {
    const t = value.trim()
    const decimal = Number(t.replace(/[^\d.,]/g, '').replace(',', '.'))
    return `"${t}" can be read two ways: write ${t.replace(/\D/g, '')} or ${decimal}`
  }
  if (kind === 'salePrice' && typeof value === 'string' && value.includes(MATRIX_SALE_WINDOW_MARK.trim())) return MATRIX_SALE_DATES_NOT_PASTED
  return MATRIX_NOT_A_VALUE[kind] ?? 'Not a value this cell can hold'
}

export function matrixWrite(
  column: MatrixWriteColumn,
  cell: MatrixCells | null | undefined,
  before: unknown,
  after: unknown,
): MatrixWriteDecision {
  const kind = column.kind
  if (!(MATRIX_CELL_KINDS as readonly string[]).includes(kind)) return { send: false, reason: MATRIX_NOT_A_COLUMN }
  const k = kind as MatrixWritableKind | 'listing' | 'syncState'
  if (!cell) return { send: false, reason: MATRIX_NO_LISTING }
  if (k === 'listing' || k === 'syncState') return { send: false, reason: `${MATRIX_CELL_LABELS[k]} is a fact, not a write` }
  if (k === 'fulfilment') return { send: false, reason: MATRIX_FULFILMENT_INLINE }
  if (k === 'businessPrice' || k === 'businessTiers') return businessWrite(column, k, cell, before, after)
  if (cell.writable[k] !== true) return { send: false, reason: cell.writeBlockedReason[k] ?? 'This cell cannot be changed here' }
  const value = matrixCoerceValue(k, after)
  if (value === undefined) return { send: false, reason: matrixValueRefusal(k, after) ?? 'Not a value this cell can hold' }
  if (sameValue(matrixCoerceValue(k, before) ?? before, value)) return { send: false, reason: MATRIX_UNCHANGED }
  return {
    send: true,
    cell: { rowId: column.rowId, coordinateKey: column.coordinateKey, cell: k, value, expectedVersion: cell.version },
  }
}

/**
 * A typed, pasted or filled B2B price or Tiers value → the WHOLE setting the door writes (`matrixBusinessSetting`): the
 * edited part, the other part as the cell keeps it. Unchanged when the rule read back is the rule the cell had.
 */
function businessWrite(column: MatrixWriteColumn, k: 'businessPrice' | 'businessTiers', cell: MatrixCells, before: unknown, after: unknown): MatrixWriteDecision {
  if (cell.writable[k] !== true || !cell.business) return { send: false, reason: cell.writeBlockedReason[k] ?? 'This cell cannot be changed here' }
  const input = matrixCoerceValue(k, after) as MatrixBusinessPriceInput | MatrixBusinessTiersInput | null | undefined
  if (input === undefined) return { send: false, reason: matrixValueRefusal(k, after) ?? 'Not a value this cell can hold' }
  if (sameValue(matrixCoerceValue(k, before) ?? null, input)) return { send: false, reason: MATRIX_UNCHANGED }
  const setting = matrixBusinessSetting(k, input, cell.business)
  if (typeof setting === 'string') return { send: false, reason: setting }
  return { send: true, cell: { rowId: column.rowId, coordinateKey: column.coordinateKey, cell: k, value: setting, expectedVersion: cell.version } }
}

/** One queued cell edit. */
export interface SheetWriteCell {
  colId: string
  value: unknown
  /** Defaults to `set` when the caller says nothing. */
  intent: SheetWriteIntent
}

/** What the app is asked to send: every cell of ONE row, with that row's version. */
export interface SheetWriteRequest<T> {
  rowId: string
  /** The row object the grid holds, so the app can read `storage`, locale, product type… */
  row: T | null
  cells: SheetWriteCell[]
  /**
   * The row's version as this writer believes it. `undefined` means the writer was never seeded
   * for this row — send the write WITHOUT an optimistic-concurrency guard rather than guessing a
   * number, and say so in the result.
   */
  expectedVersion?: number
}

/** What the app answers. A refusal is a RESULT, never an exception. */
export interface SheetWriteResult {
  /**
   * 🔴 The REQUEST never reached an answer — a dropped connection, not a server verdict.
   *
   * A `commit` that catches its own network error and returns `{ ok: false }` is indistinguishable
   * from a server saying no, and the writer would paint `refused` — telling the operator a change
   * failed when it may well have applied. Measured 2026-09-02 against a real API restart:
   * `net::ERR_CONNECTION_REFUSED`, and the cell painted `refused` because `commitMasterRow`
   * swallows the rejection at its own `catch`. The writer's `unknown` path was unreachable.
   *
   * A commit that cannot tell should set this; the writer then paints `unknown` and asks the host
   * to re-read.
   */
  unreachable?: boolean
  ok: boolean
  /** Why the whole batch was refused. Ignored when `cells` names each one. */
  reason?: string
  /**
   * The row's version AFTER the write. Supply it on success (the endpoint's `currentVersion`) AND
   * on a 409 (the server's `currentVersion`), so a conflict leaves the writer able to retry
   * instead of stuck one version behind for the rest of the session.
   */
  version?: number
  /**
   * Per-cell outcomes, when the server answers per field. Absent ⇒ `ok` applies to every cell. `warning`: the value
   * was STORED and the server named a problem with it (P1: validation warns while editing) — kept on the cell.
   */
  cells?: Record<string, { ok: boolean; reason?: string; unreachable?: boolean; warning?: string }>
  /** True when the server's answer means the grid's copy of this row is stale. */
  conflict?: boolean
}

export interface SheetWriterOptions<T> {
  tracker: CellSaveTracker
  /** Keep host-owned write metadata when a read or an edit supplies a replacement row. */
  mergeRow?: (previous: T | undefined, incoming: T, knownVersion: number | undefined) => T
  /** Send one row's batch. Never throws for a refusal. */
  commit: (req: SheetWriteRequest<T>) => Promise<SheetWriteResult>
  /** The live grid, for repainting cells. May return null before the grid is ready. */
  getApi: () => GridApi<T> | null
  /**
   * A QUIET row read, for reconciling after an unreachable write.
   *
   * 🔴 It must NOT set a loading state or tear the grid down. The first version of this called the
   * host's full `reload()`, which begins `setLoading(true)` — so the grid dropped its rows and the
   * `unknown` mark went with them, one second after it appeared. Measured against a real API
   * restart: the operator's edit vanished, the sheet emptied, and a loading state sat there for the
   * whole cold boot. **The one thing they needed was the thing that got destroyed.**
   *
   * Returns the row's current cell values keyed by colId, or `null` if the read did not answer —
   * `null` means "still unreachable", never "the row is empty".
   */
  readRow?: (rowId: string) => Promise<Record<string, unknown> | null>
  /** Scoped read with fresh concurrency tokens and optional domain checks for reset/reference cells. */
  readBack?: (request: SheetWriteRequest<T>) => Promise<{ values: Record<string, unknown>; version?: number; row?: T; matches?: Record<string, boolean | null> } | null>
  onReconciled?: (info: { rowId: string; ok: boolean; savedAt: string }) => void
  /**
   * How long to gather cells before sending a row's batch. A fill or a paste emits its cells in
   * one synchronous burst, so anything above a frame catches the whole thing; 40ms also absorbs a
   * fast typist tabbing across a row without making a single edit feel deferred.
   */
  flushMs?: number
  /** The row moved under us — the page should refetch. Called once per conflicting row. */
  onConflict?: (rowId: string, serverVersion: number | undefined) => void
  /** Fired after every settled batch, for the status strip and the "saved at" clock. */
  onSettled?: (info: { rowId: string; ok: boolean; savedAt: string }) => void
  /**
   * R-VT-15 — the server said NO, and this is the only moment its sentence exists.
   *
   * 🔴 The defect measured by VT.F2: a refused commit showed **no sentence anywhere**. The reason
   * reached `tracker.set(rowId, colId, 'refused', reason)` and stopped there — a red cell mark whose
   * words the operator could only reach by DOUBLE-CLICKING the cell again
   * (`useProductSheetInteraction.explainRefusal`). So the two most useful refusals in this programme
   * — *"Map each shared axis once to a nonempty channel value"* and *"Title needs a choice: Edit the
   * shared Italian or Pin on Amazon · IT · it."* — were invisible at the moment they happened, on
   * every column, because this is the one write path every column uses.
   *
   * Only cells the server REFUSED are reported. A cell that got no answer at all (`unknown` — a
   * rejected fetch, a timeout, `unreachable`) is NOT a refusal and carries the reconciler's own
   * sentence instead; announcing it as a refusal would be the same lie the `unknown` state exists to
   * avoid. One call per settled batch, so a paste that refuses twenty cells is one event with
   * twenty entries and the surface decides how to say it.
   *
   * The ENGINE does not choose a surface: a toast provider is a property of the route, and a DS
   * component reaching for one is how `reference_ds_toast_two_providers` happens.
   */
  onRefused?: (refusals: ReadonlyArray<{ rowId: string; colId: string; reason?: string }>) => void
  /**
   * BATCH MODE (opt-in) — send every row of one OPERATION (a fill, a paste, an undo) as ONE call.
   *
   * 🔴 Why: per-row `commit` sends a 250-row fill as 250 requests at once. Measured 2026-09-29 on the product sheet
   * (eBay · IT, "Description theme"): each of those requests rebuilt the whole family on the server in its own
   * transaction; 26 of 250 rows were confirmed, and 15 were saved while the sheet said they had failed.
   *
   * With `commitBatch` the writer keeps its per-row queues, versions and marks, but it sends ALL queued rows in one
   * call and keeps ONE call in flight for the whole sheet: cells edited while a save is on the wire wait for the next
   * call, which carries the versions the first one returned — so nothing is sent twice, out of order, or with a
   * version the server has already moved past. The answer names each row's own `SheetWriteResult`, painted exactly as
   * the per-row path paints it. A row missing from the answer is `unknown`, never `saved`.
   *
   * A rejected promise is an unknown outcome for every row in it (the connection dropped), never a refusal.
   */
  commitBatch?: (requests: SheetWriteRequest<T>[]) => Promise<Map<string, SheetWriteResult>>
  /**
   * Batch mode's reconcile: ONE read for every row whose save got no answer, instead of one read per row. `null` =
   * the read itself did not answer; a row absent from the map is still unresolved.
   */
  readBackBatch?: (requests: SheetWriteRequest<T>[]) => Promise<Map<string, ReadBackSnapshot<T>> | null>
}

/** What a read-back says about one row: its current values (and, when known, version and row, and per-cell verdicts). */
export interface ReadBackSnapshot<T> {
  values: Record<string, unknown>
  version?: number
  row?: T
  matches?: Record<string, boolean | null>
}

type OutcomeListener = (outcome: SheetCellOutcome) => void

/**
 * What a write that is NOT a cell edit (`exclusive`: a formula save, replace or removal) answers the writer: what its
 * caller gets back, and the row's version after it — set only when the row may adopt it (the app decides; absent = the
 * row keeps the version it holds).
 */
export interface SheetExclusiveAnswer<R> {
  result: R
  version?: number
}

/** What an `exclusive` write is handed when its turn comes: the row's version as this writer holds it, and its row. */
export interface SheetExclusiveTurn<T> {
  expectedVersion?: number
  row: T | null
}

type QueuedCell = { value: unknown; intent: SheetWriteIntent; onOutcome?: OutcomeListener }

/** A non-cell write waiting for its turn in a row's line (`exclusive`). */
interface LineTask {
  run: (turn: SheetExclusiveTurn<never>) => Promise<SheetExclusiveAnswer<unknown>>
  settle: (result: unknown) => void
  fail: (error: unknown) => void
}

/** What waits in a row's line ahead of its open cells: cells a non-cell write closed, and the non-cell writes. */
type LineEntry = { cells: Map<string, QueuedCell> } | { task: LineTask }

interface RowQueue {
  /** colId → the pending edit, AFTER everything in `line`. A second edit to the same cell inside the window replaces the first. */
  cells: Map<string, QueuedCell>
  timer: ReturnType<typeof setTimeout> | null
  inFlight: boolean
  /** The row's writes that go before `cells`, oldest first (`exclusive`). Empty: the row's line is `cells` alone. */
  line: LineEntry[]
  /** The non-cell write in the air (`runTask`), so `discard()` can keep the row's next writes behind it. */
  taskTurn?: Promise<unknown>
}

const cellsOf = (cells: Map<string, QueuedCell>): SheetWriteCell[] => [...cells.entries()].map(([colId, e]) => ({ colId, value: e.value, intent: e.intent }))

export const DEFAULT_SHEET_FLUSH_MS = 40
/** Batch mode: extra patience per row in one call before its cells read "still waiting". */
const BATCH_PATIENCE_PER_ROW_MS = 100
/** The longest an operation fence may hold edits before it opens itself (batch mode). */
export const FENCE_MAX_MS = 2_000

/**
 * Did the write land? Compares what the operator typed against what the row now holds.
 *
 * 🔴 NOT `===`. The server normalises: a numeric column typed as `5` reads back as `"5"`, a text
 * one comes back trimmed, and an empty cell can be `''`, `null` or absent depending on the column.
 * Strict equality would call every one of those "not saved; retype to try again" — telling the
 * operator to redo work that is already in the database, which is the same lie the 30s timeout used
 * to tell, arriving by a third road.
 *
 * The question this answers is deliberately narrow: **does the row now hold what they typed?** If
 * it does, they have nothing to redo, whatever route the value took to get there.
 */
export function sheetValuesMatch(stored: unknown, typed: unknown): boolean {
  const blank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '')
  if (blank(stored) || blank(typed)) return blank(stored) && blank(typed)
  if (typeof stored === 'boolean' || typeof typed === 'boolean') return stored === typed
  if (Array.isArray(stored) || Array.isArray(typed)) return Array.isArray(stored) && Array.isArray(typed) && stored.length === typed.length && stored.every((value, i) => sheetValuesMatch(value, typed[i]))
  if (typeof stored === 'object' || typeof typed === 'object') {
    if (typeof stored !== 'object' || typeof typed !== 'object') return false
    const left = Object.keys(stored as object).sort(), right = Object.keys(typed as object).sort()
    return left.length === right.length && left.every((key, i) => key === right[i] && sheetValuesMatch((stored as Record<string, unknown>)[key], (typed as Record<string, unknown>)[key]))
  }
  return String(stored).trim() === String(typed).trim()
}

export class SheetWriter<T> {
  /** rowId → the values typed but unresolved, merged across every batch the outage swallowed. */
  private readonly unreachableRows = new Map<string, Record<string, SheetWriteCell>>()
  /** rowIds with a reconcile loop already running — one per row, never one per batch. */
  private readonly reconciling = new Set<string>()
  private readonly opts: Required<Pick<SheetWriterOptions<T>, 'tracker' | 'commit' | 'getApi'>> & SheetWriterOptions<T>
  private readonly flushMs: number
  private readonly versions = new Map<string, number>()
  private readonly rows = new Map<string, T | null>()
  private readonly queues = new Map<string, RowQueue>()
  private listeners = new Set<() => void>()
  private destroyed = false
  private generation = 0
  private retryController = new AbortController()
  /** rowId → cells in the row's CURRENT flight, so `pending` counts cells, not rows. */
  private readonly inFlightCells = new Map<string, number>()
  /** rowId → colId → the edit the server REFUSED, kept so `retryFailed()` can send it again. */
  private readonly failed = new Map<string, Map<string, SheetWriteCell>>()
  /** rowId → colId → the `onOutcome` of each cell in the row's CURRENT flight, told once the flight settles. */
  private readonly flightOutcomes = new Map<string, Map<string, OutcomeListener>>()
  /* Batch mode (`commitBatch`): one sheet-wide timer, one call in flight, an operation fence. */
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private batchInFlight = false
  private operationDepth = 0
  private fenceTimer: ReturnType<typeof setTimeout> | null = null
  private reconcilingBatch = false
  /**
   * rowId → the row's write in the air (a cell flight or a non-cell write), as the version its answer names: a teardown
   * lines the row's remaining writes up behind it (`leaveInOrder`).
   */
  private readonly turns = new Map<string, Promise<number | undefined>>()

  constructor(options: SheetWriterOptions<T>) {
    this.opts = options as SheetWriter<T>['opts']
    this.flushMs = options.flushMs ?? DEFAULT_SHEET_FLUSH_MS
  }

  /**
   * Record what the server last told us about these rows. Called after every page load and after
   * every refetch. An UNKNOWN row is left unknown on purpose: seeding a guess would arm the
   * optimistic-concurrency guard with a number nobody read.
   */
  seed(rows: ReadonlyArray<{ id: string; version?: number; row?: T }>): void {
    for (const r of rows) {
      // MONOTONIC, and that is the whole rule. `Product.version` only ever increments, so a seed
      // carrying a LOWER number is a stale read — a page refetch that was already in flight when a
      // save landed, answering with the version from before it. Adopting it would arm the next
      // write with a version the server has already moved past and refuse it 409.
      //
      // Guarding only "a write is in flight" is not enough: the damaging order is the refetch
      // resolving AFTER the save completes, when nothing is in flight at all.
      const known = this.versions.get(r.id)
      if (r.row !== undefined) this.rememberRow(r.id, r.row)
      if (typeof r.version === 'number' && (known === undefined || r.version > known)) this.versions.set(r.id, r.version)
    }
  }

  /** What this writer believes a row's version to be — the number the next write will send. */
  versionOf(rowId: string): number | undefined {
    return this.versions.get(rowId)
  }

  private rememberRow(rowId: string, row: T): void {
    this.rows.set(rowId, this.opts.mergeRow ? this.opts.mergeRow(this.rows.get(rowId) ?? undefined, row, this.versions.get(rowId)) : row)
  }

  /**
   * Queue one cell. Paints it `saving` immediately, so a burst of 100 pasted cells reads as work in
   * progress from the first frame rather than after the first response.
   */
  set(rowId: string, colId: string, value: unknown, opts: { row?: T; intent?: SheetWriteIntent; onOutcome?: OutcomeListener } = {}): void {
    if (this.destroyed) return
    if (opts.row !== undefined) this.rememberRow(rowId, opts.row)
    const q = this.queueOf(rowId)
    const replaced = q.cells.get(colId)?.onOutcome
    // The LAST edit to a cell inside the window wins — its intent along with its value, so a
    // reset following a set is a reset and not a set carrying a stale null.
    q.cells.set(colId, { value, intent: opts.intent ?? 'set', onOutcome: opts.onOutcome })
    // The edit it replaced is never sent.
    if (replaced && replaced !== opts.onOutcome) replaced('dropped')
    // A new edit replaces the refused one: `retryFailed` must never resend a value that is no longer on screen.
    this.forgetFailed(rowId, colId)
    this.opts.tracker.set(rowId, colId, 'saving')
    this.repaint(rowId, [colId])
    this.emit()
    this.schedule(rowId)
  }

  /**
   * G4 (2026-10-13) — a write that is NOT a cell edit (a formula save, replace or removal) in this row's ONE line: it
   * leaves after the row's earlier cell writes (queued or in the air) have answered, and the row's later cell writes
   * wait for it. `run` is handed the row's version as this writer then holds it, and its answer's `version` (when the
   * app lets the row adopt it) is the version every later write of the row sends.
   *
   * 🔴 Why: a formula wrote through its own per-row queue and its own route, beside this writer. A formula and a cell of
   * the same row were then in the air together, and the formula's answer carried no version — so the next cell save of
   * the row sent the version from before the formula and was refused 409 "Another change landed first", the other
   * change being the page's own formula (measured 2026-10-13: Manufacturer `=upper("acme")`, then Cost 16; a paste of
   * Brand and Manufacturer over 8 rows, two of them formulas, refused Brand on both and took 13 s).
   *
   * The cells queued before this call leave first, as their own save; it is never part of a cell batch, and no window
   * or operation fence holds it once its turn has come. Resolves with the answer's `result`, or `undefined` when it
   * never left (`discard()` came first) or its answer belongs to edits `discard()` threw away. A `run` that throws
   * rejects with that error; the row's line carries on either way.
   */
  exclusive<R>(rowId: string, run: (turn: SheetExclusiveTurn<T>) => Promise<SheetExclusiveAnswer<R>>): Promise<R | undefined> {
    if (this.destroyed) {
      const turn = { expectedVersion: this.versions.get(rowId), row: this.rows.get(rowId) ?? null }
      return Promise.resolve().then(() => run(turn)).then((answer) => answer.result)
    }
    return new Promise<R | undefined>((settle, fail) => {
      const q = this.queueOf(rowId)
      // The cells edited before this write leave before it, as their own save; those edited after it wait behind it.
      if (q.cells.size > 0) {
        q.line.push({ cells: q.cells })
        q.cells = new Map()
        if (q.timer) { clearTimeout(q.timer); q.timer = null }
      }
      q.line.push({ task: { run: run as LineTask['run'], settle: settle as LineTask['settle'], fail } })
      this.emit()
      this.schedule(rowId)
    })
  }

  private queueOf(rowId: string): RowQueue {
    let q = this.queues.get(rowId)
    if (!q) this.queues.set(rowId, q = { cells: new Map(), timer: null, inFlight: false, line: [] })
    return q
  }

  /** The cells a row sends next: the cells at the head of its line, or its open cells when its line is empty. Null: a non-cell write is next. */
  private nextCells(q: RowQueue): Map<string, QueuedCell> | null {
    const head = q.line[0]
    return !head ? q.cells : 'cells' in head ? head.cells : null
  }

  /** The cells `nextCells` named have left: they go from the row's line (or its open cells). */
  private takeNextCells(q: RowQueue): void {
    if (q.line.length > 0) q.line.shift()
    else q.cells.clear()
  }

  /** Is `colId` of the row edited again and waiting — anywhere in its line or its open cells? */
  private queuedAgain(rowId: string, colId: string): boolean {
    const q = this.queues.get(rowId)
    return !!q && (q.cells.has(colId) || q.line.some((e) => 'cells' in e && e.cells.has(colId)))
  }

  /** Does the row still have anything waiting to be sent? */
  private hasQueued(q: RowQueue | undefined): boolean {
    return !!q && (q.cells.size > 0 || q.line.length > 0)
  }

  /** A non-cell write whose turn has come (`exclusive`): sent, its answer's version adopted, then the row's line goes on. */
  private async runTask(rowId: string): Promise<void> {
    const q = this.queues.get(rowId)
    const head = q?.line[0]
    if (!q || q.inFlight || !head || !('task' in head) || this.unreachableRows.has(rowId)) return
    const { task } = head
    q.line.shift()
    q.inFlight = true
    this.inFlightCells.set(rowId, 1)
    this.emit()
    const generation = this.generation
    let answer: SheetExclusiveAnswer<unknown> | undefined
    let failure: { error: unknown } | null = null
    const args = { expectedVersion: this.versions.get(rowId), row: (this.rows.get(rowId) ?? null) as never }
    // A `run` that throws synchronously is a refused turn like any other: it must never jam the row's line (review of #614).
    const turn = Promise.resolve().then(() => task.run(args))
    const answered = turn.then((a) => a.version, () => undefined)
    this.turns.set(rowId, answered)
    q.taskTurn = answered
    try {
      answer = await turn
    } catch (error) {
      failure = { error }
    }
    if (this.turns.get(rowId) === answered) this.turns.delete(rowId)
    if (q.taskTurn === answered) q.taskTurn = undefined
    // Discarded meanwhile: the answer is about edits that were thrown away (it is neither painted nor adopted), and the
    // row now belongs to the next read. The row's next writes, kept behind it by `discard()`, go now.
    if (generation !== this.generation) {
      task.settle(undefined)
      this.releaseCarried(rowId, answered)
      return
    }
    if (typeof answer?.version === 'number') this.seed([{ id: rowId, version: answer.version }])
    q.inFlight = false
    this.inFlightCells.delete(rowId)
    this.emit()
    if (failure) task.fail(failure.error)
    else task.settle(answer!.result)
    if (this.hasQueued(q)) this.schedule(rowId)
    else if (!q.timer) this.queues.delete(rowId)
  }

  /**
   * A non-cell write that `discard()` kept as the row's write in the air has answered: the writes made since go now. Only
   * the row's own carried turn releases it — a later discard or destroy has already moved on.
   */
  private releaseCarried(rowId: string, turn: Promise<unknown>): void {
    const q = this.queues.get(rowId)
    if (!q || q.taskTurn !== turn) return
    q.taskTurn = undefined
    q.inFlight = false
    this.inFlightCells.delete(rowId)
    if (this.turns.get(rowId) === turn) this.turns.delete(rowId)
    this.emit()
    if (this.hasQueued(q)) this.schedule(rowId)
    else if (!q.timer) this.queues.delete(rowId)
  }

  private schedule(rowId: string): void {
    const q = this.queues.get(rowId)
    if (!q || q.inFlight) return // the flight's completion re-schedules whatever arrived meanwhile
    /*
     * 🔴 While the row is unreachable the queue HOLDS. Typing during an outage must not each spawn
     * their own doomed flight — nothing typed is lost, it waits, and the reconcile loop flushes it
     * the moment a read answers. Without this, every keystroke against a dead port started another
     * reconcile loop of its own.
     */
    if (this.unreachableRows.has(rowId)) return
    // A non-cell write whose turn has come goes now: no window gathers it and no operation fence holds it.
    if (!this.nextCells(q)) { void this.runTask(rowId); return }
    if (this.opts.commitBatch) { this.scheduleBatch(); return }
    if (q.timer) clearTimeout(q.timer)
    // Cells a non-cell write closed are complete: they leave now, ahead of it.
    if (q.line.length > 0) { q.timer = null; void this.flushRow(rowId); return }
    q.timer = setTimeout(() => {
      q.timer = null
      void this.flushRow(rowId)
    }, this.flushMs)
  }

  /** Batch mode: one sheet-wide window. Inside an operation fence nothing is sent until the fence closes. */
  private scheduleBatch(): void {
    if (this.destroyed) return
    if (this.operationDepth > 0) { this.holdForFence(); return }
    if (this.batchTimer) clearTimeout(this.batchTimer)
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null
      void this.flushBatch()
    }, this.flushMs)
  }

  /**
   * Batch mode — an OPERATION starts (the grid's fill, paste, undo, redo or range delete begins). Every cell it
   * changes is held until `endOperation()`, then sent as one call. Fences nest; a writer without `commitBatch` ignores
   * them, because its per-row window already groups a row's cells.
   */
  beginOperation(): void {
    if (!this.opts.commitBatch) return
    this.operationDepth++
    if (this.batchTimer) { clearTimeout(this.batchTimer); this.batchTimer = null }
  }

  /**
   * 🔴 A fence that never closes would hold every edit forever — saving on screen, nothing sent. The grid's end events
   * are not a promise this writer can rely on, so an edit is held at most FENCE_MAX_MS; then the fence opens itself.
   *
   * Counted from the first HELD EDIT, never from `beginOperation()`: a fill fences from the moment the drag starts,
   * and the cells only change when the button is released. Measured 2026-09-29 (a 500-row drag, ~6 s): a timer started
   * at the drag's start expired mid-drag, and the operation left as two requests (493 + 6).
   */
  private holdForFence(): void {
    if (this.fenceTimer) return
    this.fenceTimer = setTimeout(() => {
      this.fenceTimer = null
      if (this.operationDepth === 0) return
      this.operationDepth = 0
      void this.flushBatch()
    }, FENCE_MAX_MS)
  }

  /** The operation ended: send what it changed now, as one call (or after the call already in flight). */
  endOperation(): void {
    if (!this.opts.commitBatch || this.operationDepth === 0) return
    this.operationDepth--
    if (this.operationDepth === 0) {
      if (this.fenceTimer) { clearTimeout(this.fenceTimer); this.fenceTimer = null }
      void this.flushBatch()
    }
  }

  /** Send every queued cell now, and resolve when the sheet is quiet. Used by tests and by Publish. */
  async flush(): Promise<void> {
    if (this.opts.commitBatch) {
      this.operationDepth = 0
      if (this.batchTimer) { clearTimeout(this.batchTimer); this.batchTimer = null }
      if (this.fenceTimer) { clearTimeout(this.fenceTimer); this.fenceTimer = null }
      void this.flushBatch()
    }
    else for (const [rowId, q] of this.queues) {
      if (q.timer) {
        clearTimeout(q.timer)
        q.timer = null
      }
      if (!q.inFlight) void this.flushRow(rowId)
    }
    // Settle: a batch's completion can enqueue the next one for the same row.
    // A held queue (unreachable row) is not going to settle — waiting on it hangs Publish for as
    // long as the outage lasts. Those cells are safe in the queue; the reconcile loop sends them.
    const settling = () =>
      [...this.queues.entries()].some(([id, q]) => !this.unreachableRows.has(id) && (q.inFlight || this.hasQueued(q)))
    while (settling()) {
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  private async flushRow(rowId: string): Promise<void> {
    const q = this.queues.get(rowId)
    if (!q || q.inFlight || this.destroyed || this.unreachableRows.has(rowId)) return
    const next = this.nextCells(q)
    if (!next) { void this.runTask(rowId); return }
    if (next.size === 0) return
    const generation = this.generation

    const batch = cellsOf(next)
    this.takeOff(rowId, next)
    this.takeNextCells(q)
    q.inFlight = true
    this.inFlightCells.set(rowId, batch.length)
    this.emit()

    const sentRow = this.rows.get(rowId) ?? null
    let result: SheetWriteResult
    let rejected = false
    try {
      /*
       * 🔴 RACED, because a promise that never settles is not a rejection and `try/catch` cannot see
       * it. Without this, one hung request latches `q.inFlight = true` for the life of the page:
       * `schedule()` returns early on every later edit to that row, so those edits enter the queue
       * and are NEVER SENT — while `set()` has already painted each cell `saving`. Silent data loss
       * wearing a progress indicator. `flush()`'s settle loop would also spin forever, so a Publish
       * that flushes first hangs with it.
       *
       * The loser resolves rather than throws: it takes the same path as any other refusal, so the
       * cell paints refused WITH A REASON, `inFlight` clears, the row accepts writes again, and
       * `flush()` terminates. Fixed here rather than at the caller because `commit` is called from
       * exactly one place and a per-caller timeout is a convention every future caller can forget.
       */
      /*
       * 🔴 NO RACE. This used to resolve a loser after 30 s with "the server did not answer within
       * 30s — this change was not saved", and that sentence was a lie the client could not possibly
       * know to be true. Measured 2026-09-02: a write took 34 s (a dev connection-pool limit, not
       * the route), was painted `refused` at 30 s, and then **succeeded** — `updated: 1`. The
       * operator was told their change had failed about a change that had saved, and the natural
       * response to that is to retype a value that is already there.
       *
       * **A flight is in flight until its fetch SETTLES.** The patience timer below paints, and
       * paints only: it never resolves the promise, never clears `inFlight`, and never unblocks the
       * row. So a slow answer is still the answer, and a second write cannot overtake the first.
       *
       * The original race existed for a real reason — a promise that never settles latches
       * `inFlight` for the life of the page. That risk is now carried by the `waiting` mark, which
       * tells the operator the truth (we have not heard back) instead of inventing a verdict.
       */
      const patience = setTimeout(() => {
        for (const { colId } of batch) {
          this.opts.tracker.set(rowId, colId, 'waiting', 'Still waiting — the server has not answered. This change is not confirmed.')
        }
        this.repaint(rowId, batch.map((b) => b.colId))
        this.emit()
      }, COMMIT_TIMEOUT_MS)
      let answered: Promise<number | undefined> | undefined
      try {
        const flight = this.opts.commit({
          rowId,
          row: sentRow,
          cells: batch,
          expectedVersion: this.versions.get(rowId),
        })
        answered = Promise.resolve(flight).then((r) => r?.version, () => undefined)
        this.turns.set(rowId, answered)
        result = await flight
      } finally {
        clearTimeout(patience)
        if (answered && this.turns.get(rowId) === answered) this.turns.delete(rowId)
      }
    } catch (err) {
      /*
       * 🔴 A REJECTED FETCH IS NOT A REFUSAL. The connection dropped; the request may or may not
       * have been applied on the server, and nothing here can tell which. `unknown` says so and the
       * host reconciles by reading the row back — the one action that can actually answer it.
       * Painting `refused` here would be the same lie as the timeout, arriving by a different road.
       */
      rejected = true
      result = { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }

    if (generation !== this.generation) return
    this.settle(rowId, q, batch, result, rejected, sentRow)
  }

  /**
   * Paint one row's answer — the SAME code for the per-row path and for each row of a batch, so the two cannot drift.
   */
  private settle(rowId: string, q: RowQueue, batch: SheetWriteCell[], result: SheetWriteResult, rejected: boolean, sentRow: T | null,
    refusalSink?: Array<{ rowId: string; colId: string; reason?: string }>): void {
    // A read may replace the row while commit updates the captured row. Reconcile host metadata
    // onto the current row before queued edits resume; its current values remain authoritative.
    const current = this.rows.get(rowId)
    if (sentRow && current && current !== sentRow && this.opts.mergeRow) {
      this.rows.set(rowId, this.opts.mergeRow(sentRow, current, this.versions.get(rowId)))
    }
    // Another alias can confirm a newer shared version before this captured batch result settles.
    if (typeof result.version === 'number') this.seed([{ id: rowId, version: result.version }])
    if (result.conflict) this.opts.onConflict?.(rowId, result.version)


    const settledCols: string[] = []
    /** R-VT-15 — the refusals of THIS batch, collected in the same loop that paints them. */
    const refused: Array<{ rowId: string; colId: string; reason?: string }> = []
    const outcomes: Array<[OutcomeListener, SheetCellOutcome]> = []
    const listeners = this.flightOutcomes.get(rowId)
    this.flightOutcomes.delete(rowId)
    for (const { colId } of batch) {
      const own = result.cells?.[colId]
      const ok = own ? own.ok : result.ok
      const reason = own?.reason ?? (ok ? undefined : result.reason)
      /* `unknown`, not `refused`, when the FETCH rejected — see the catch above. A refusal is a
         statement about the server's answer, and here there was none. */
      // `rejected` covers a commit that THREW; `result.unreachable` covers one that caught its own
      // network error and said so. Both mean the same thing: no answer, so no verdict.
      const noAnswer = rejected || (own?.unreachable ?? result.unreachable) === true
      const state = ok ? 'saved' : noAnswer ? 'unknown' : 'refused'
      const warning = ok ? own?.warning : undefined
      // Edited again since this flight left (in its open cells, or behind a non-cell write in its line).
      const again = this.queuedAgain(rowId, colId)
      if (!again) {
        if (warning) this.opts.tracker.setSavedWithWarning(rowId, colId, warning)
        else this.opts.tracker.set(rowId, colId, state, noAnswer ? 'Connection lost — refresh to see whether this saved.' : reason)
      }
      // The cell the operator has already re-edited (`again`) keeps no mark, so it gets
      // no announcement either: the refusal is about a value that is no longer on screen.
      if (state === 'refused' && !again) refused.push({ rowId, colId, reason })
      // Kept for `retryFailed()`: only a REFUSED value can be retried as is; `unknown` is the reconcile's to answer.
      if (!again) {
        if (state === 'refused') this.rememberFailed(rowId, batch.find((b) => b.colId === colId)!)
        else if (state === 'saved') this.forgetFailed(rowId, colId)
      }
      // This flight's own answer, also when the cell was edited again meanwhile: the next edit is made over it.
      const listener = listeners?.get(colId)
      if (listener) outcomes.push([listener, state])
      settledCols.push(colId)
    }
    q.inFlight = false
    this.inFlightCells.delete(rowId)
    this.repaint(rowId, settledCols)
    this.emit()
    for (const [listener, outcome] of outcomes) listener(outcome)
    // A batch collects every row's refusals and announces them ONCE (a 250-row paste is one event, not 250 toasts).
    if (refused.length) { if (refusalSink) refusalSink.push(...refused); else this.opts.onRefused?.(refused) }
    this.opts.onSettled?.({ rowId, ok: result.ok, savedAt: new Date().toISOString() })
    // The writer cannot read the row back itself — it does not own the read. It asks, quietly,
    // and keeps asking until something answers.
    if (rejected || result.unreachable === true) {
      void this.reconcile(rowId, Object.fromEntries(batch.filter(b => result.cells?.[b.colId]?.unreachable ?? (rejected || result.unreachable === true)).map(b => [b.colId, b])))
    }

    // A `saved` mark fades; a `refused` one — and a saved one with the server's warning — stays until the cell is edited again.
    const fading = settledCols.filter((c) => this.opts.tracker.get(rowId, c)?.state === 'saved' && !this.opts.tracker.get(rowId, c)?.warning)
    if (fading.length) {
      setTimeout(() => {
        const cleared = fading.filter((c) => this.opts.tracker.get(rowId, c)?.state === 'saved' && !this.opts.tracker.get(rowId, c)?.warning)
        for (const c of cleared) this.opts.tracker.clear(rowId, c)
        if (cleared.length) {
          this.repaint(rowId, cleared)
          this.emit()
        }
      }, SAVED_FADE_MS)
    }

    if (this.hasQueued(q)) this.schedule(rowId) // what arrived while this batch was in flight
    else if (!q.timer) this.queues.delete(rowId)
  }

  /**
   * Batch mode — send EVERY queued row as one call (`commitBatch`), one call at a time for the whole sheet.
   *
   * A row already in flight is skipped (its new cells wait for the next call, with the version this one returns); an
   * unreachable row is held for its reconcile, exactly as `schedule` holds it.
   */
  private async flushBatch(): Promise<void> {
    if (this.batchInFlight || this.destroyed || this.operationDepth > 0 || !this.opts.commitBatch) return
    const generation = this.generation
    const requests: SheetWriteRequest<T>[] = []
    const batches = new Map<string, SheetWriteCell[]>()
    for (const [rowId, q] of this.queues) {
      if (q.inFlight || this.unreachableRows.has(rowId)) continue
      // A non-cell write whose turn has come is never part of a cell batch; the cells behind it wait for it.
      const next = this.nextCells(q)
      if (!next) { void this.runTask(rowId); continue }
      if (next.size === 0) continue
      if (q.timer) { clearTimeout(q.timer); q.timer = null }
      const batch = cellsOf(next)
      this.takeOff(rowId, next)
      this.takeNextCells(q)
      q.inFlight = true
      this.inFlightCells.set(rowId, batch.length)
      batches.set(rowId, batch)
      requests.push({ rowId, row: this.rows.get(rowId) ?? null, cells: batch, expectedVersion: this.versions.get(rowId) })
    }
    if (requests.length === 0) return
    this.batchInFlight = true
    this.emit()

    // The same patience rule as the per-row path: a slow answer is still the answer; the mark only says we wait.
    // Scaled by the rows in the call: a 500-row save takes ~32 s on a dev database (measured 2026-09-29), and
    // "still waiting" at 30 s would be a false alarm about a save that is simply large.
    const patience = setTimeout(() => {
      for (const request of requests) {
        for (const { colId } of request.cells) this.opts.tracker.set(request.rowId, colId, 'waiting', 'Still waiting — the server has not answered. This change is not confirmed.')
        this.repaint(request.rowId, request.cells.map((c) => c.colId))
      }
      this.emit()
    }, COMMIT_TIMEOUT_MS + requests.length * BATCH_PATIENCE_PER_ROW_MS)
    let results: Map<string, SheetWriteResult>
    let rejected = false
    const answered = new Map<string, Promise<number | undefined>>()
    try {
      const call = this.opts.commitBatch(requests)
      for (const request of requests) {
        const turn = Promise.resolve(call).then((m) => m.get(request.rowId)?.version, () => undefined)
        answered.set(request.rowId, turn)
        this.turns.set(request.rowId, turn)
      }
      results = await call
    } catch (err) {
      rejected = true
      const reason = err instanceof Error ? err.message : String(err)
      results = new Map(requests.map((r) => [r.rowId, { ok: false, reason }]))
    } finally {
      clearTimeout(patience)
      this.batchInFlight = false
      for (const [rowId, turn] of answered) if (this.turns.get(rowId) === turn) this.turns.delete(rowId)
    }
    if (generation !== this.generation) return
    // Row by row, in order: every other row stays in flight until its own turn, so `pending` reaches 0 — and a
    // host's "saved, now re-read" hook fires — once, after the LAST row, not 250 times.
    const refused: Array<{ rowId: string; colId: string; reason?: string }> = []
    for (const request of requests) {
      const q = this.queues.get(request.rowId)
      if (!q) continue
      const result = results.get(request.rowId) ?? { ok: false, unreachable: true, reason: 'The save answered without this row. Checking whether it saved…' }
      this.settle(request.rowId, q, batches.get(request.rowId)!, result, rejected, request.row, refused)
    }
    if (refused.length) this.opts.onRefused?.(refused)
    // Cells edited while this call was on the wire go now, as the next call.
    if ([...this.queues.entries()].some(([id, q]) => !q.inFlight && (this.nextCells(q)?.size ?? 0) > 0 && !this.unreachableRows.has(id))) this.scheduleBatch()
  }

  /** Cells the server REFUSED and that were not edited since — what the sheet offers to retry. */
  get failedCount(): number {
    let n = 0
    for (const cells of this.failed.values()) n += cells.size
    return n
  }

  /**
   * Send the refused cells again (all, or those of `rowIds`), as one new operation. Each goes back through `set()`,
   * so it is queued, painted `saving` and sent with the row's CURRENT version — a 409 taught the writer that version.
   */
  retryFailed(rowIds?: Iterable<string>): number {
    const only = rowIds ? new Set(rowIds) : null
    const retry: Array<{ rowId: string; cell: SheetWriteCell }> = []
    for (const [rowId, cells] of this.failed) {
      if (only && !only.has(rowId)) continue
      for (const cell of cells.values()) retry.push({ rowId, cell })
    }
    this.beginOperation()
    try {
      for (const { rowId, cell } of retry) this.set(rowId, cell.colId, cell.value, { intent: cell.intent })
    } finally {
      this.endOperation()
    }
    return retry.length
  }

  /**
   * A read replaced a REFUSED cell's value (a full re-read: Reload, "changed elsewhere — refresh"): its mark and its retry
   * go with the value they were about, so neither the status line nor "Try again" speaks of an edit no longer on screen.
   */
  forgetRefused(rowId: string, colId: string): void {
    if (this.opts.tracker.get(rowId, colId)?.state !== 'refused') return
    this.forgetFailed(rowId, colId)
    this.opts.tracker.clear(rowId, colId)
    this.repaint(rowId, [colId])
    this.emit()
  }

  /** A row's queued cells leave as its flight: their `onOutcome`s wait for its answer (`settle`). */
  private takeOff(rowId: string, cells: Map<string, QueuedCell>): void {
    const listeners = new Map<string, OutcomeListener>()
    for (const [colId, e] of cells) if (e.onOutcome) listeners.set(colId, e.onOutcome)
    if (listeners.size) this.flightOutcomes.set(rowId, listeners)
  }

  private rememberFailed(rowId: string, cell: SheetWriteCell): void {
    const cells = this.failed.get(rowId) ?? new Map<string, SheetWriteCell>()
    cells.set(cell.colId, cell)
    this.failed.set(rowId, cells)
  }

  private forgetFailed(rowId: string, colId: string): void {
    const cells = this.failed.get(rowId)
    if (!cells) return
    cells.delete(colId)
    if (cells.size === 0) this.failed.delete(rowId)
  }

  /**
   * Repaint exactly the cells that changed state.
   *
   * Deliberately NOT a whole-grid refresh: a paste settles 20 batches, and refreshing every row 20
   * times is what turns a working sheet into a stuttering one.
   */
  private repaint(rowId: string, columns: string[]): void {
    const api = this.opts.getApi()
    if (!api || api.isDestroyed()) return
    const node = api.getRowNode(rowId)
    if (node) api.refreshCells({ rowNodes: [node], columns, force: true })
  }

  /** Cells queued or in flight — what the status strip calls "unsaved". */
  get pending(): number {
    let n = 0
    for (const [rowId, q] of this.queues) {
      // A non-cell write waiting in the line is one change not saved yet, as a queued cell is.
      n += q.cells.size + q.line.reduce((sum, e) => sum + ('cells' in e ? e.cells.size : 1), 0) + (q.inFlight ? this.inFlightCells.get(rowId) ?? 1 : 0)
    }
    return n
  }

  /**
   * Resolve an `unknown` cell by READING THE ROW BACK — never by guessing.
   *
   * A write that died on the wire may or may not have applied, and the only thing that can answer
   * that is the row itself. So: retry with backoff until a read answers, then compare what the
   * operator typed against what the database holds.
   *
   * - the DB holds the intended value/state → `saved`
   * - the DB holds something else → `refused`, with the typed value kept visible for review.
   *   A mismatch cannot distinguish a rejected write from a later change by another writer.
   *
   * The backoff is 2s, 4s, 8s, then capped — a dev API cold-boots in tens of seconds, and hammering
   * a closed port neither speeds it up nor tells us anything new.
   */
  private async reconcile(rowId: string, typed: Record<string, SheetWriteCell>): Promise<void> {
    if (!this.opts.readRow && !this.opts.readBack && !this.opts.readBackBatch) return
    const generation = this.generation
    // Merge: a second batch swallowed by the same outage joins the set this loop will resolve,
    // rather than starting a rival loop that resolves half of it.
    this.unreachableRows.set(rowId, { ...this.unreachableRows.get(rowId), ...typed })
    this.emit()
    if (this.opts.readBackBatch) { void this.reconcileBatch(); return }
    if (this.reconciling.has(rowId)) return
    this.reconciling.add(rowId)
    let waitMs = 2000
    while (!this.destroyed) {
      await new Promise((r) => setTimeout(r, waitMs))
      /* 🔴 `reconciling` is the loop's OWN cancellation flag, not just a re-entry guard. `discard()`
         clears it because the writes this loop is reasoning about have been thrown away — and
         without this check the loop carried on reading and would have landed a `saved`/`refused`
         verdict on cells that no longer hold what it was comparing. Found by the discard test:
         four reads after the cancel where one was expected. */
      if (this.destroyed || generation !== this.generation || !this.reconciling.has(rowId)) return
      const request = { rowId, row: this.rows.get(rowId) ?? null, cells: Object.values(this.unreachableRows.get(rowId) ?? typed), expectedVersion: this.versions.get(rowId) }
      const read = this.opts.readBack
        ? await this.opts.readBack(request).catch(() => null)
        : await this.opts.readRow!(rowId).then(values => values ? { values } : null).catch(() => null)
      if (this.destroyed || generation !== this.generation || !this.reconciling.has(rowId)) return
      const outstanding = this.unreachableRows.get(rowId) ?? typed
      if (read) {
        const snapshot = read as { values: Record<string, unknown>; version?: number; row?: T; matches?: Record<string, boolean | null> }
        this.seed([{ id: rowId, version: snapshot.version, ...(snapshot.row !== undefined ? { row: snapshot.row } : {}) }])
        let unresolved = false
        let ok = true
        for (const [colId, cell] of Object.entries(outstanding)) {
          const known = Object.prototype.hasOwnProperty.call(snapshot.values, colId)
          const landed = snapshot.matches && Object.prototype.hasOwnProperty.call(snapshot.matches, colId) ? snapshot.matches[colId] : known ? sheetValuesMatch(snapshot.values[colId], cell.value) : null
          if (landed === null) { unresolved = true; continue }
          ok = ok && landed
          if (this.queuedAgain(rowId, colId)) continue
          this.opts.tracker.set(
            rowId,
            colId,
            landed ? 'saved' : 'refused',
            landed ? undefined : 'Not sure this was saved: the connection broke, and the server now holds another value. Look at the cell, then type it again.',
          )
          if (landed) this.forgetFailed(rowId, colId)
          else this.rememberFailed(rowId, cell)
        }
        if (unresolved) { waitMs = Math.min(waitMs * 2, 30_000); continue }
        this.unreachableRows.delete(rowId)
        this.reconciling.delete(rowId)
        this.repaint(rowId, Object.keys(outstanding))
        this.emit()
        this.opts.onReconciled?.({ rowId, ok, savedAt: new Date().toISOString() })
        // Anything typed during the outage was queued, not lost. Send it now that we can.
        if (this.hasQueued(this.queues.get(rowId))) this.schedule(rowId)
        return
      }
      // Still nothing. Say so on the mark rather than leaving a stale sentence.
      for (const colId of Object.keys(outstanding)) {
        if (!this.queuedAgain(rowId, colId)) this.opts.tracker.set(rowId, colId, 'unknown', 'Connection lost — checking whether this saved…')
      }
      this.repaint(rowId, Object.keys(outstanding))
      this.emit()
      waitMs = Math.min(waitMs * 2, 30_000)
    }
    this.reconciling.delete(rowId)
  }

  /**
   * Batch mode's reconcile: ONE loop and ONE read for every unreachable row (`readBackBatch`), with the per-row
   * verdicts `reconcile` gives. A 250-row operation whose answer was lost is one read every 2 s, 4 s, 8 s… — not 250.
   */
  private async reconcileBatch(): Promise<void> {
    if (this.reconcilingBatch) return
    this.reconcilingBatch = true
    const generation = this.generation
    let waitMs = 2000
    try {
      while (!this.destroyed && this.unreachableRows.size > 0) {
        await new Promise((r) => setTimeout(r, waitMs))
        if (this.destroyed || generation !== this.generation) return
        const requests = [...this.unreachableRows].map(([rowId, cells]) => ({ rowId, row: this.rows.get(rowId) ?? null, cells: Object.values(cells), expectedVersion: this.versions.get(rowId) }))
        if (requests.length === 0) return
        const reads = await this.opts.readBackBatch!(requests).catch(() => null)
        if (this.destroyed || generation !== this.generation) return
        let pending = false
        for (const request of requests) {
          const snapshot = reads?.get(request.rowId)
          const outstanding = this.unreachableRows.get(request.rowId)
          if (!outstanding) continue
          if (!snapshot) {
            pending = true
            for (const colId of Object.keys(outstanding)) {
              if (!this.queuedAgain(request.rowId, colId)) this.opts.tracker.set(request.rowId, colId, 'unknown', 'Connection lost — checking whether this saved…')
            }
            this.repaint(request.rowId, Object.keys(outstanding))
            continue
          }
          if (!this.resolveRead(request.rowId, outstanding, snapshot)) pending = true
        }
        this.emit()
        // A row that went unreachable while this read was on the wire is read on the next turn, soon.
        waitMs = pending ? Math.min(waitMs * 2, 30_000) : 2000
      }
    } finally {
      if (generation === this.generation) this.reconcilingBatch = false
    }
  }

  /** Apply one row's read to its unresolved cells. True when the row is resolved (and released for new saves). */
  private resolveRead(rowId: string, outstanding: Record<string, SheetWriteCell>, snapshot: ReadBackSnapshot<T>): boolean {
    this.seed([{ id: rowId, version: snapshot.version, ...(snapshot.row !== undefined ? { row: snapshot.row } : {}) }])
    let unresolved = false
    let ok = true
    for (const [colId, cell] of Object.entries(outstanding)) {
      const known = Object.prototype.hasOwnProperty.call(snapshot.values, colId)
      const landed = snapshot.matches && Object.prototype.hasOwnProperty.call(snapshot.matches, colId) ? snapshot.matches[colId] : known ? sheetValuesMatch(snapshot.values[colId], cell.value) : null
      if (landed === null) { unresolved = true; continue }
      ok = ok && landed
      if (this.queuedAgain(rowId, colId)) continue
      this.opts.tracker.set(rowId, colId, landed ? 'saved' : 'refused', landed ? undefined : 'Not sure this was saved: the connection broke, and the server now holds another value. Look at the cell, then type it again.')
      if (landed) this.forgetFailed(rowId, colId)
      else this.rememberFailed(rowId, cell)
    }
    if (unresolved) return false
    this.unreachableRows.delete(rowId)
    this.repaint(rowId, Object.keys(outstanding))
    this.opts.onReconciled?.({ rowId, ok, savedAt: new Date().toISOString() })
    // Anything typed during the outage was queued, not lost. Send it now that we can.
    if (this.hasQueued(this.queues.get(rowId))) this.schedule(rowId)
    return true
  }

  /**
   * Is any row currently unreachable? The sheet's header states the outage ONCE from this — a
   * page-level fact, not a per-cell one, and it clears as soon as a read answers.
   */
  get unreachable(): boolean {
    return this.unreachableRows.size > 0
  }
  get unknownCount(): number {
    return [...this.unreachableRows.values()].reduce((total, cells) => total + Object.keys(cells).length, 0)
  }

  /** Stops only confirmed-rollback retries when the user discards or leaves this writer. */
  get retrySignal(): AbortSignal {
    return this.retryController.signal
  }

  get busy(): boolean {
    for (const q of this.queues.values()) if (q.inFlight) return true
    return false
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /**
   * Tear down — and SEND whatever is still queued first.
   *
   * 🔴 This used to clear the queues, which silently dropped any cell edited inside the flush
   * window (~40ms) immediately before an unmount: type, navigate, and the edit is gone with nothing
   * on screen having said so. The old edit page protects against exactly this with an unmount flush
   * (`MasterDataTab.tsx:400`), and the parity audit's data-loss landmine calls it out by name — a
   * rebuild must not quietly lose that net just because its window is smaller. A small window is
   * still a window, and the operator has no way to know they landed in it.
   *
   * Fire-and-forget by necessity: teardown is synchronous and cannot await, which is the same
   * bargain the old page's unmount flush makes. The request outlives the component; `commit` reads
   * refs and the repaint path already guards a destroyed grid.
   */
  /**
   * 🔴 Re-arm a writer after `destroy()`. This exists because of React StrictMode, and the bug it
   * closes was invisible in every way that matters.
   *
   * A host memoises the writer and cleans it up on unmount:
   *
   *     const writer = useMemo(() => new SheetWriter({…}), [tracker, commit])
   *     useEffect(() => () => writer.destroy(), [writer])
   *
   * StrictMode mounts, runs the cleanup, and mounts again — and `useMemo` returns the SAME instance,
   * because its dependencies did not change. The host is then holding a destroyed writer for the
   * life of the page, and `set()` returns on its first line.
   *
   * **What that looked like: autosave silently dead on the master sheet.** The cell showed the
   * typed value (AG updates its own data; only the SAVE is dead), the tracker never painted
   * `saving` because `set()` returns before that line, no request was made, and nothing anywhere
   * said so. Measured 2026-09-02: `set weave_type destroyed=true` on the first keystroke of a fresh
   * page, server value unchanged across three attempts.
   *
   * The fix is the banked one: **arm in the effect BODY**, so the second mount undoes the first
   * cleanup — `useEffect(() => { writer.arm(); return () => writer.destroy() }, [writer])`.
   * Anything that only ever sets a flag TRUE in a cleanup has this shape.
   *
   * Deliberately narrow: it clears `destroyed` and nothing else. Queues, versions and rows survive
   * a destroy/arm pair, which is what makes it safe to call on every mount — the writer picks up
   * exactly where it was rather than forgetting what it knew.
   */
  arm(): void {
    if (this.retryController.signal.aborted) this.retryController = new AbortController()
    this.destroyed = false
  }

  /**
   * Throw away every queued edit and every mark, WITHOUT sending anything (#663).
   *
   * The opposite of `destroy()`, which fires the queue at the server on the way out because the
   * operator's intent was to save. Here the intent is to discard, so nothing is sent — and the
   * marks go with the values they describe, in one call, because a caller who cleared the queue and
   * forgot the tracker would leave exactly the stale red cell this exists to prevent.
   *
   * The writer stays usable: the operator is still on the sheet, and the next keystroke queues.
   */
  discard(): void {
    this.retryController.abort()
    this.retryController = new AbortController()
    this.generation++
    for (const q of this.queues.values()) if (q.timer) clearTimeout(q.timer)
    if (this.batchTimer) { clearTimeout(this.batchTimer); this.batchTimer = null }
    if (this.fenceTimer) { clearTimeout(this.fenceTimer); this.fenceTimer = null }
    this.batchInFlight = false
    this.operationDepth = 0
    this.reconcilingBatch = false
    // Nothing queued is sent, and no answer of a flight in the air is painted: none of them counts as stored.
    const dropped = [...this.queues.values()].flatMap((q) => [q.cells, ...q.line.flatMap((e) => ('cells' in e ? [e.cells] : []))])
      .flatMap((cells) => [...cells.values()].flatMap((e) => (e.onOutcome ? [e.onOutcome] : [])))
      .concat([...this.flightOutcomes.values()].flatMap((listeners) => [...listeners.values()]))
    // A non-cell write still waiting for its turn never leaves either: its caller hears `undefined`.
    const unsent = [...this.queues.values()].flatMap((q) => q.line.flatMap((e) => ('task' in e ? [e.task] : [])))
    // A non-cell write already SENT is still on the wire (review of #614): the row keeps it as its write in the air, so a
    // write made after the discard waits for its answer — never two writes of one row in the air together. It counts
    // in neither `pending` nor anything painted: it belongs to the edits thrown away.
    const carried = [...this.queues].flatMap(([rowId, q]) => (q.inFlight && q.taskTurn ? [[rowId, q.taskTurn] as const] : []))
    this.flightOutcomes.clear()
    this.turns.clear()
    this.queues.clear()
    this.inFlightCells.clear()
    this.failed.clear()
    // A reconcile loop in flight is about writes that are being thrown away; its verdict would
    // land on cells that no longer hold what it is reasoning about.
    this.unreachableRows.clear()
    this.reconciling.clear()
    for (const [rowId, turn] of carried) {
      this.queues.set(rowId, { cells: new Map(), timer: null, inFlight: true, line: [], taskTurn: turn })
      this.inFlightCells.set(rowId, 0)
      this.turns.set(rowId, turn as Promise<number | undefined>)
    }
    this.opts.tracker.clearAll()
    this.emit()
    for (const listener of dropped) listener('dropped')
    for (const task of unsent) task.settle(undefined)
  }

  /** Idempotent: a second call flushes nothing again and leaves the writer destroyed. */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.retryController.abort()
    this.generation++
    if (this.batchTimer) { clearTimeout(this.batchTimer); this.batchTimer = null }
    if (this.fenceTimer) { clearTimeout(this.fenceTimer); this.fenceTimer = null }
    // A row whose line holds a non-cell write — or whose write in the air is one — leaves in that order, one write after
    // another (`leaveInOrder`).
    for (const [rowId, q] of this.queues) {
      if (q.line.length === 0 && !q.taskTurn) continue
      if (q.timer) clearTimeout(q.timer)
      this.leaveInOrder(rowId, q)
      q.line = []
      q.cells.clear()
    }
    if (this.opts.commitBatch) {
      // Batch mode: everything still queued leaves as ONE call, fire-and-forget, for the reason below.
      const requests = [...this.queues].filter(([, q]) => q.cells.size > 0).map(([rowId, q]) => ({ rowId, row: this.rows.get(rowId) ?? null,
        cells: [...q.cells.entries()].map(([colId, e]) => ({ colId, value: e.value, intent: e.intent })), expectedVersion: this.versions.get(rowId) }))
      if (requests.length) void Promise.resolve(this.opts.commitBatch(requests)).catch(() => { /* no surface left to report on */ })
      for (const q of this.queues.values()) { if (q.timer) clearTimeout(q.timer); q.cells.clear() }
    }
    for (const [rowId, q] of this.queues) {
      if (q.timer) clearTimeout(q.timer)
      if (q.cells.size === 0) continue
      const cells: SheetWriteCell[] = [...q.cells.entries()].map(([colId, e]) => ({ colId, value: e.value, intent: e.intent }))
      // No await, no outcome painting: there is nothing left to paint it on.
      void Promise.resolve(
        this.opts.commit({ rowId, row: this.rows.get(rowId) ?? null, cells, expectedVersion: this.versions.get(rowId) }),
      ).catch(() => {
        /* the component is gone; a refusal has no surface left to report on */
      })
    }
    this.queues.clear()
    this.turns.clear()
    // The header's outage line is a claim about a loop that is about to stop running. It goes too.
    this.unreachableRows.clear()
    this.reconciling.clear()
    this.listeners.clear()
  }

  /**
   * Teardown of a row whose line holds a non-cell write: its writes leave in their order, each after the one before has
   * answered — the first after the row's write already in the air — so the version each sends is the one the write
   * before it answered. Fire-and-forget, as the rest of `destroy()`: there is nothing left to paint.
   */
  private leaveInOrder(rowId: string, q: RowQueue): void {
    const entries: LineEntry[] = [...q.line, ...(q.cells.size > 0 ? [{ cells: new Map(q.cells) }] : [])]
    let chain: Promise<unknown> = (this.turns.get(rowId) ?? Promise.resolve(undefined)).then((version) => {
      if (typeof version === 'number') this.seed([{ id: rowId, version }])
    })
    for (const entry of entries) {
      chain = chain.then(async () => {
        const row = this.rows.get(rowId) ?? null
        if ('task' in entry) {
          try {
            const answer = await entry.task.run({ expectedVersion: this.versions.get(rowId), row: row as never })
            if (typeof answer.version === 'number') this.seed([{ id: rowId, version: answer.version }])
            entry.task.settle(answer.result)
          } catch (error) {
            entry.task.fail(error)
          }
          return
        }
        const request: SheetWriteRequest<T> = { rowId, row, cells: cellsOf(entry.cells), expectedVersion: this.versions.get(rowId) }
        const result = this.opts.commitBatch ? (await this.opts.commitBatch([request])).get(rowId) : await this.opts.commit(request)
        if (typeof result?.version === 'number') this.seed([{ id: rowId, version: result.version }])
      }).catch(() => undefined /* the component is gone; a refusal has no surface left to report on */)
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn()
  }
}
