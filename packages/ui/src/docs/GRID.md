# GRID — the Grid Design System (GDS)

One grid for the whole platform: `NexusGrid`, AG Grid Enterprise, inside the Nexus design system.
This is the spec a new engineer builds a grid from without reading the products page. Every number
here is one a browser has confirmed — `npm run grid:conformance` opens `/design/grid-lab?tab=gds`
and holds every scenario to `design-system/grid/spec.json` at three densities, in both themes, at a
laptop and a monitor width. The plan and its decisions: `docs/2026-08-28-grid-design-system-gds.md`.

```ts
import { NexusGrid, GridCard, GridToolbar, GridPager, gridSelection, moneyColumn, statusColumn, useGridState } from '@/design-system/grid'
```

## 1. The folder

```
design-system/grid/
  NexusGrid.tsx        the thin AgGridReactProps<T> wrapper — pages hand it AG's own ColDef[]
  theme/theme.ts       Theming API bound to --nds-grid-* (tokens/grid.ts); grid.css = what the API has no param for
  modules.ts           the curated module list — the only place production registers AG modules
  renderers/           the cell library (.nds-cell-*) + loading / empty overlays
  columns/             presets (ColDef fragments) + the Customise ⇄ AG column-state bridge
  editors/             AG's number editor configured, a DS Listbox editor, the per-cell round trip
  toolbars/            GridToolbar (the DS pattern), GridPager, GridFooterStrip, GridDensityToggle
  hosts/               GridCard (page), GridPanel (modal / drawer)
  filters/             DS-built column filters mounted in AG's column menu
  hooks/               density context, theme mode, grid state (last-used + named views)
  sortValues.ts        the blank-sinking comparator
  spec.json            the numbers the conformance runner asserts
```

Only this folder and `app/design/grid-lab/` may import `ag-grid-*` (`scripts/check-ag-grid-import-boundary.mjs`).
No stylesheet outside it may address `.ag-*`, `.nds-ag-*`, `.nds-cell-*` or the GDS hosts.

## 2. Decisions that do not move

1. AG Grid Enterprise is the engine; pages pass AG's own `ColDef[]`. No compatibility layer over AG's props.
2. Theming API, token-bound. Every colour is a `var(--nds-grid-*)` that derives from a **semantic** role
   (`--nds-surface-*`, `--nds-border-*`, `--nds-text-*`, `--nds-primary`) — never a ramp step. Each alias is
   re-declared in `.dark` and pinned in `.h10-shell`; two guards enforce it.
3. Grid chrome lives in the engine: partitions, tokens, density, the totals-row height. Never a per-grid option.
4. A page grid's height is the page of rows the pager selects (`autoHeight` + AG pagination + `GridPager`,
   50 / 100 / 200 / 500); the page scrolls. Bounded grids only inside a modal or drawer (`GridPanel`).
5. Spacious is the default density. A modal follows its page (`GridDensityProvider`).
6. A family's inline preview is capped at 10 variations in the grid's sort, closed by a 48px footer row.
7. Customise is the DS `PreferencesModal` over AG column state (`columns/columnPrefs.ts`); AG's column chooser and
   tool panel are not shown. The `FilterBar` accordion writes `api.setFilterModel`; the three DS column filters live
   in the column menu; `suppressHeaderFilterButton` engine-wide.
8. Selection is the grid's: pages read it (`onSelectionChanged` → `api.getSelectedNodes()`), clear it
   (`api.deselectAll()`), never mirror it back down. **The checkbox column is always the first thing on the
   left** — the engine pins it ahead of any left-pinned column at every column load.
9. `ag-Grid-AutoColumn` never leaves the browser; the server sees the page's own column id.
10. A locked column (FBA quantity) is locked in the column DEFINITION (`lockedColumn`), never in a renderer.
11. Every option object and callback handed to `<NexusGrid>` has a stable identity
    (`scripts/check-grid-option-identity.mjs` fails the push otherwise).

## 3. Tokens (`tokens/grid.ts` → `--nds-grid-*`)

| Group | Tokens | Value |
|---|---|---|
| surfaces | `bg` · `header-bg` · `strip-bg` · `totals-bg` · `hover-bg` · `selected-bg` · `child-bg` · `child-hover-bg` · `child-rail` · `chrome-bg` | `--nds-surface` · `--nds-surface-raised` · `--nds-surface-sunken` · raised · raised · `--nds-wash-primary` · sunken · `--nds-surface-hover` · `--nds-border` · raised |
| rules | `row-rule` · `header-rule` · `partition` · `partition-w` · `partition-ratio` · `strip-rule` · `frame` · `frame-radius` | `--nds-border-subtle` · `--nds-border` · `--nds-border-subtle` · 2px · 0.3 · subtle · `--nds-border` · `--nds-radius-2xl` |
| type | `header-fg` 11.5px/700 · `cell-fg` 13px/500 · `muted-fg` · `strip-fg` 11px/700/0.05em caps · `empty-fg` | `--nds-text-strong` · `--nds-text` · `--nds-text-muted` · `--nds-text-2` · `--nds-text-2` |
| density | `row-text-*` 28/43/49 · `row-media-*` 52/68/85 · `header-*` 28/38/46 · `thumb-*` 32/40/56 · `cell-pad-x` 14 (compact 10) | compact / cozy / spacious |
| geometry | `strip-h` 30 · `footer-row-h` 48 · `select-col-w` 43 · `identity-w` 320 · `checkbox-size` 16 | |
| controls | `accent` · `focus-ring` · `radius` · `checkbox-radius` · `drag-handle` · `fill-handle` | `--nds-primary` · `--nds-focus-ring` · `--nds-radius-sm` · sm · primary · primary |
| editing | `editable-ring` · `editor-ring` · `pending-bg` · `refused-bg` / `-ring` · `saving-bg` · `delta-bg` / `-neg-bg` / `-fg` · `locked-fg` | `--nds-border` · `--nds-primary` · warning 14% · danger 10% / `--nds-danger` · info 10% · `--nds-warning` / `--nds-danger` / `--nds-text-inverse` · `--nds-text-muted` |
| overlays | `skeleton-bg` · `skeleton-shine` · `loading-veil` · `pinned-shadow` | sunken · subtle · surface 60% · `rgb(var(--nds-shadow-rgb) / .08)` |

Resolved in the browser (spec.json): light — ground `#ffffff`, header `#f7f9fb` / `#3a4452`, cell `#1c2530`,
row rule `#e6e9ee`, header rule `#d8dde4`, hover `#f7f9fb`, selected `#eef5ff`, strip `#eef1f5` / `#3a4452`.
Dark — ground `#18263b`, header `#1f2c3d` / `#e7ebf1`, cell `#e7ebf1`, rules `#26323f` / `#2f3a4a`,
hover `#1f2c3d`, selected `#182a44`, strip `#1a2330` / `#c3ccd6`.

AG paints `--ag-cell-horizontal-padding` one pixel under the variable (14 → 13). The token states 14.

## 4. Density

| `density` | text row | media row | header | thumb | cell pad |
|---|---|---|---|---|---|
| `compact` | 28 | 52 | 28 | 32 | 10 (renders 9) |
| `cozy` | 43 | 68 | 38 | 40 | 14 (renders 13) |
| `spacious` (default) | 49 | 85 | 46 | 56 | 14 (renders 13) |

`rows="text"` for a one-line row, `rows="media"` when the identity cell carries a thumbnail. Omit `density` and
the grid follows the nearest `GridDensityProvider`; `GridDensityToggle` in the toolbar's right slot is the one
control. Rows are integers because AG virtualises off them.

These three are the only densities on an AG grid (grid audit E5, 2026-10-13). The DS `DataGrid`'s `size` names land on
them (`grid/datagrid/geometry.ts`): `xs` and `sm` → compact, `md` (the default) → cozy, `lg` and `xl` → spacious — the
tier's text row, header and horizontal padding, the engine's 13px cell text on a 20px line box. Its rows grow with their
content (every column is `autoHeight`), so the text row is a floor: a row holding a 28px control is 36 / 51 / 57.

## 5. Header chrome

One header row at the tier's height. Partitions: 2px `--nds-grid-partition`, **30% of the header row** —
`calc(var(--nds-grid-header-h) * 0.3)`, stamped by the wrapper, so a cell spanning a column-group strip draws the
same 13.8px mark as its neighbours (Quartz's own `30%` is of the cell). Resize handle mark width 0 (the handle still
drags). Sort indicator: AG's. Header menu on every column unless `suppressHeaderMenuButton`; the menu's last
items are "Customise columns…" / "Reset columns" when the page passes `columnDialog`. Column groups render as a
**30px strip** above the header: sunken ground, eyebrow caps 11px/700/0.05em, full-height partitions.

**Alignment (the Owner's rule, 2026-10-13).** A header sits on the same side as its own cells, in every engine.
- **Left** (the default): words, names, dates, times, statuses, pills, links.
- **Right**: money, counts, percentages, quantities, bids — with tabular figures. The header's sort and ⋮ icons go on
  the INNER side of its words, so the words end where the numbers end (`nds-ag-head-num`).
- **Centre**: only an icon, a checkbox or a switch column.
- How each engine says it: `NexusGrid` — the `numericColumn` preset or a numeric preset below (AG's own
  `type: 'numericColumn'` also works on the engine's cell); `DataGrid` — `numeric: true` or `align`, applied to the
  header AND the cells; `WorkspaceGrid` — numbers are its default (a metrics grid), every words column says
  `align: 'left'`. A header's words and its cells' words start at the same x (one horizontal inset per tier).

**Column widths (2026-10-13, `columns/columnWidths.ts`).** A width a person sets is theirs.
- A definition's `width` / `flex` is where a column STARTS: the engine hands them to AG as `initialWidth` /
  `initialFlex`, so a refresh, a poll or a rebuilt definition never resets a dragged width. A FIXED column (`resizable:
  false`, or `minWidth === maxWidth`) keeps `width` — its width is the page's.
- A drag, or a double-click on the handle (it fits the column to its content), is the person's width. Every later fit
  holds it; fits share the room among the columns nobody sized, never below their content.
- A fit runs when the grid's WIDTH changes — never when only its height moved, never during a drag.
- The handle shows an accent bar under the pointer and while dragging; the partition is its resting mark.
- Saved across visits: `WorkspaceGrid` (its prefs), a `customizable` `DataGrid`, and pages with a saved layout.

**Clicks, keys and copy (2026-10-13, `gridDefaults.ts`).** Two kinds of grid, decided by `cellSelection`:
- **Spreadsheet** (cell ranges — sheets, Matrix, stock editor): AG's range copy (⌘C), AG's right-click menu, Tab from
  cell to cell.
- **Reading grid** (all others): the mouse selects text and the browser copies it, in screen order; the browser's own
  right-click menu (AG's only when the page brings its own items); Tab leaves the grid in one press.
- **Keyboard on a reading grid** (step 5, F6 — `readGridKeys.ts`, applied by `useReadGridKeys` in `NexusGrid`, so
  `DataGrid` and `WorkspaceGrid` too). The grid is ONE stop on the page: Tab enters it on the header, Tab or Shift+Tab
  leaves it. The arrows move between header and cells (cells take focus). Enter on a cell presses its one link or
  button; with several, Enter moves into the cell, Tab / Shift+Tab walk its controls, Esc returns to the cell; on a cell
  with none, Enter opens the row as a click would. Space presses a cell's one button (a tick box: Space only); elsewhere
  Space stays AG's (it ticks the row). A column with keys of its own (`entityLinksKeys`, `cellDetailKeys`, a switch)
  keeps them. A grid whose cells hold typing fields is a form: Tab walks the fields. One focus ring, keyboard only
  (`data-reads`, `data-pointer-focus` in `grid.css`). On `WorkspaceGrid` row keys (`keyboardNav`), the focused cell IS
  the keyboard row: J / K move it like the arrows, and a verb acts on the row the ring is on.
- Both: a header dragged out of the grid never hides its column. A click that ends a text selection, or lands in the
  selection column beside its box, never opens the row (`rowInteraction.ts`).
- A saved view marked default lands even when the server answers after the grid is up (`useGridState`
  `landOnLateDefault`; pages with their own landing — /products, the Matrix, the sheets — leave it off).

**States and words (2026-10-13).** One empty state ("Nothing here", muted, wrapping) on every engine. The totals row is
the LAST row and the header's height, on every grid. A reload keeps the rows on screen under `--nds-grid-loading-veil`
(skeleton rows only before the first rows). AG's menu words are sentence case (`locale.ts`); one tooltip pace (300 ms);
a header whose name is cut shows the whole name on hover. A grid inside a light-pinned page or a light modal stays
light under a dark OS.

## 6. Cell types (`renderers/`, `columns/presets.ts`)

| Preset | Renderer | Rule |
|---|---|---|
| `integerColumn(field)` | `NumericCell` | thousands-separated |
| `moneyColumn(field, {decimals})` | `NumericCell` | CENTS in; `€1,234` or `€1,234.56` |
| `euroColumn(field)` | `NumericCell` | euros in (a decimal) |
| `percentColumn(field, {dp})` | `NumericCell` | a FRACTION in (0.153 → 15.3%) |
| `deltaColumn(field)` | `NumericCell` | `+12` / `−4` |
| `dateColumn(field)` | `DateCell` | `formatDate`, muted 12px |
| `statusColumn(field, {tones})` | `BadgeCell` | a `Pill` per value, fallback tone |
| `textColumn(field)` | — | as-is |
| `stockColumn(field, {threshold})` | `StockCell` | out / low / ok tones |
| `lockedColumn(field)` | `LockedCell` | muted + the outline lock (`LockGlyph`), `editable:false`, unmovable |
| `actionsColumn({primary, items, pinned})` | `ActionsCell` | Edit + ⋯ `Menu`; held at the right end, pinned on request. `primary` = one verb, two (`[approve, reject]`) or `(row) => verbs`; each `RowVerb` has a tone (`primary`/`default`/`danger` outline), a held reason and a per-row name; a click in the cell never reaches the row (`keepFromGrid`). Widths 56 / 120 / 200. Registry: `actionVerbs` + `actionMenuItems({ omit })` |
| `changeColumn(field)` | `ChangeCell` | before → after: old muted · arrow · new strong; one line + "+N more"; the tooltip, CSV and quick filter say every line (`changeValue.ts`). `ChangeValue` is the same part outside a grid |
| `holdColumn(col, end, pinned)` | — | cannot be hidden or moved |
| identity | `IdentityCell` | expander slot · `Thumbnail` · title link + hover "Open" pill · sub-line (`SkuTag`, `Tag`s) |
| chips | `IdentityChip` · `TargetingChip` · `ProgramChip` | 20×20 squares BEFORE the title, each with a tip — targeting A/M filled (`--nds-targeting-*`), programme SP/SB/SD outlined. Never a column of their own. |
| tags | `TagsCell` | one named chip, or ≤6 glyph chips + "+N", `InfoTip` |
| coverage | `CoverageCell` | `CoverageSummary` from a `CoverageChannel[]` value |
| group row | `GroupCell` | label + count |
| long text | `LongTextCell` `{maxLength, maxBytes, capFrom, required}` — the RAW caps, never a cap plus a unit flag | one line + a MARK, not a counter: `empty · unchecked · filled · near · over` (`longTextState.ts`); figures and the capping channel go in the tooltip. 🔴 `unchecked` (no cap supplied) is not `filled` — 60 of 96 columns on GALE-JACKET carry no cap, and absence of a cap is not compliance with one |
| readiness | `ReadinessCell` (`ReadinessValue`) | `Ready` · `Missing · n` · `Errors · n` · `Live · <channel id>` · `Unlisted`, the issues on hover — computed by the validator, never by the grid |
| follows | `FollowsCell` | `Follows master` / `Pinned` — the market's follows-master control beside the market value |

**The null rule.** `formatGridValue` decides: `null` / `undefined` / `NaN` → `EmptyValue` — a muted dash with
**no** title (`aria-label="Not measured"`); a measured zero prints (`0`, `€0`) or, with `zero: 'dash'`, draws the
dash **with** a `title` that says what was measured. No renderer ever coerces a null to a zero (tests per kind).

## 7. Row kinds

Data · child (`flatTree`: sunken tint + 3px rail, no indent; the page's cell owns the expander) · group row
(`GroupCell`, unselectable) · full-width footer row (48px, the family cap) · **pinned totals row = the header's
height** (the engine's default `getRowHeight`) · master/detail row (`MasterDetailModule`, the DS theme at the same
density) · loading rows (`GridLoadingOverlay` skeleton at the current density). Hover → `--nds-grid-hover-bg`;
selected → `--nds-grid-selected-bg`; the hovered row sits above its siblings (`z-index: 1`).

## 8. Selection · toolbar · footer

`gridSelection()` — checkboxes, header select-all, no click-to-select, disabled boxes hidden, pinned rows
unselectable; under SSRM `selectAll: 'currentPage'` (the honest reach). The selection column is 43px and stays
first. `GridToolbar` = count · children (search / selection actions) · right (density, Customise, Views, Export,
live pill); the count swaps to "Selected N" and the children to the bulk actions while rows are ticked.
`GridPager` below the grid: pages left of the control, rows-per-page on the right. `GridFooterStrip` inside an
editor's card: reason · notes · message · Cancel · Apply.

## 9. Editing

`numericEditor({min, max, step, precision})` (no stepper buttons), `textEditor()`, `selectEditor(options)` (a DS
Listbox). Keys: Enter ↓ (`enterNavigatesVertically`), Tab →, Esc reverts, fill handle + paste + undo/redo in the
editor. Two models: **batch** — edits are pending (`.nds-cell-is-pending`, `DeltaChip`) until Apply, per-change
results, a refused cell stays `.nds-cell-is-refused` with its reason on hover; **per-cell round trip** —
`saveCell(api, tracker, rowId, colId, save)` paints `saving → saved (fades 1.5s) | refused (stays)`.

**A sheet** (`editors/sheet.ts`): `longTextEditor({maxLength})` (AG's large-text popup), `sheetClassRules(validation,
inherited)` → `.nds-cell-is-invalid` (a channel WILL refuse — red tint + corner triangle) · `.nds-cell-is-warned`
(accepted, a channel MAY reject — amber) · `.nds-cell-is-inherited` (the value is the parent's; edit to pin);
`selectValidation(options, 'strict' | 'open', required, words?)` — an off-list value on a strict list WARNS, never blocks,
with THE off-list sentence (`offListSentence`, the same words as `@nexus/shared/off-list-message`): `Season: "X" is not on
eBay's list. eBay may refuse it. Allowed: …` when `words.channel` names the list's channel, `… is not one of this column's
options. Allowed: …` otherwise;
`lengthValidation(caps: LengthCaps, required)` — `LengthCaps` carries BOTH units (`characters`, `bytes`), because
Amazon declares them independently: 1,061 fields declare both with 14 distinct ratios, so no rule that picks a unit
up front is right on every field; `evaluateLengthCaps` decides which one binds and both the cell mark and this
validator call it, so a warning and a refusal cannot disagree; `sheetPasteProcessor(columns)` — a pasted block whose first row
matches ≥2 header names is reordered by name, so the spreadsheet's column order does not matter.
**A value setter is synchronous and mutates `params.data`**: AG computes `cellValueChanged.newValue` by re-running
the getter on that object right after the setter returns — a setter that only schedules React state hands the
server the OLD value (measured 2026-08-29).

## 10. Row models · state · hosts

SSRM: the verbatim `IServerSideGetRowsRequest` goes to the page's endpoint; the server owns column-id → sort/filter
maps and reports `unsupported`; block size 100; `maxBlocksInCache` only with a fixed row height. CSRM for small
data and modals. State: `useGridState(surface)` — a server default view wins; else the last-used
`{gridState, page}` from `nds-grid:<surface>:v1`; else the page's default; named views on `SavedView`.
**Views, two payloads (2026-09-04):** schema 1 is an AG state blob (`/products/next`, a fixed column set);
schema 2 is a COLUMN-KEY LIST (`views/viewPayload.ts`) for a sheet whose column set is a union over product
types — resolved against the live columns with `resolvePreset`, missing columns REPORTED. A sheet passes
`persistKeys` (`columnSizing`/`columnPinning`/`sort`) so visibility and order never persist implicitly, and
lands through `views/landing.ts`: EVERY column unless an explicit default view exists (`resolveLanding`),
widths/pins/sort re-applied once the columns exist (`arrangementColumnState`). `ALL_VIEW_ID` is the ground-state
preset every sheet lists first. The Customise dialog is the VIEW BUILDER when a caller passes `quickPicks` /
`groupToggles` / `inViewCount` / `viewSave` (all opt-in — other callers unchanged). Export: `exportGridCsv`
takes `keyOf` (D15.2's key row), `leading`/`trailing` data-derived columns and `columns: 'all' | keys[]`.
Hosts: `GridCard` (page, autoHeight, a size container for the toolbar's container queries), `GridPanel`
(modal/drawer, bounded), **`GridSheet`** (the one bounded, virtualised PAGE host — a sheet is pasted into and
tabbed across, nobody pastes into page 3 of 4; fills the viewport below its own measured top, or `height` when
embedded; default density compact; `<NexusGrid fill {...SHEET_GRID_OPTIONS}>` inside; `GridSheetStatus` below:
rows · selected · unsaved · refused · last saved). ⚠ And when you MEASURE an AG popup, measure the right node: the rich select's visual surface is
**`.ag-virtual-list-viewport`**, not `.ag-popup`. `.ag-popup` is a positioning container and measures
**1728×0** — reading it reports "no border, no shadow, no radius", which is confidently wrong in the
direction that makes the component look worse than it is (DS.1, 2026-09-02).

Popups parent to `document.body` — **DS-built ones only.** ⚠ AG's OWN popups do not:
`.ag-menu.ag-column-menu` is `position: absolute; z-index: 5`, parented to `.ag-popup` inside the
grid (measured by DS.1). It clamps correctly at a viewport edge, so there is no defect today — but
do not write a spec that assumes the portal rule covers AG's column menu, and do not reach for
`document.body` z-index reasoning when debugging one. `data-ag-theme-mode` is
stamped on `<html>`.

## 11. Themes · accessibility · locale · performance

Light/dark through the tokens; the console shell pins light, so dark is verified in the lab. AG's ARIA is kept
(`role=grid`, `aria-sort`, `aria-selected`, row/col indexes); contrast ≥ AA on every state; never `cursor: help`.
`localeText` lives in one file; numbers and dates only through `design-system/lib`. Curated modules; memoised
renderers; a 500-row page is the most a page grid draws. RTL is out of scope.

**What a cell holds** (2026-12-24, `cellMarks.ts`). A stylesheet that must know a cell's content reads a mark the grid
writes on it, never `:has()`: `data-nds-plain` (no element inside; on the cell and on every box in it), `data-nds-tip` (a DS
tooltip inside), `data-nds-ticks` on the wrapper (the column of tick boxes the header shows), `data-nds-sticky-name` on a
header component's root, `data-nds-skeleton` on the loading overlay. `useCellMarks` keeps them true before each paint,
whatever draws the cell. In a table of 100 rows by 51 columns the `:has()` selectors cost 17 to 25 s of style work while
the page opened; the marks cost less than a tenth of a second. Held by `scripts/check-css-has-ratchet.mjs`.

**Phone** (≤ 760px, the DS sheet breakpoint `NARROW_QUERY`; grid audit E9). Every grid works at 390px: no control
runs past its card and the page never scrolls sideways — the grid scrolls inside its card.
- Pinned columns are drawn unpinned: they scroll with the rest (`grid.css`, `.nds-ag-nexus`; WorkspaceGrid since #578).
  The column state keeps its pins — AG's own unpinning is held off on a phone — so a saved layout is unchanged and pins
  again on a wider screen. A grid that opens on a phone draws every column.
- `GridPager` wraps: the page buttons first, "Rows per page" under them; in the narrowest card the words wrap above
  their list. A `GridCard` toolbar wraps and gives the selection actions and the search their own lines (`@container`).

## 12. Empty · loading · error

`GridNoRowsOverlay` (title, message, an action) · `GridLoadingOverlay` (skeleton rows; `rowKind: 'text' | 'media' | 'media-line'` matches host geometry, with legacy `media` still supported) ·
a failed SSRM block reports to the page (`onError`) and the page shows the DS `Callout` with a retry.

## 13. Guards

`check-ag-grid-import-boundary` (imports + stylesheets) · `check-grid-option-identity` (AST) · `check-grid-kit-ratchet`
(the rebuild backlog only shrinks) · `check-css-has-ratchet` (no `:has()` that makes the page slow) · `check-ds-gaps-append-only` · `theme.vitest.test.ts` (every param a grid token,
no ramp) · `check-grid-chrome` (Playwright, measured; `npm run grid:conformance`, `--strict` in CI).

A parameter picker may return `ActionImpact.cancelled: true`. The action runner returns its existing cancelled outcome before confirmation or execution; cancellation must not become a refusal message. The `/design/grid-lab` action-confirm specimen covers this path and a typed Parent demotion.


Save recovery: `SheetWriter.readBack` reads the exact write coordinate without replacing the grid. It returns current values, the Product version, optional row metadata and per-cell `matches` for domain-specific checks (for example, reset means inherited rather than literal null). A null match remains unconfirmed. `onReconciled` lets the host settle its pending acknowledgement and refresh quietly after newer edits finish. Read-back versions seed the next queued edit; `discard()` invalidates late responses. `unknownCount` participates in Reload review. The existing `readRow` values-only callback remains supported for other hosts. This adapter is Web-only.
