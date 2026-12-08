# R4 — DS page recipe for the new "Bulk Operations" page (research only, 2026-12-08)

Read at `/private/tmp/bulkops-study` = origin/main `2b0054b320`. Paths: web = `apps/web/src/`, DS = `packages/ui/src/`
(the `@nexus/ui` package; the web imports it as `@/design-system/*`), R = `apps/web/src/app/marketing/reviews/`.
**CHECKED** = read in the code at that place. **GUESS** = my reading or proposal, not proven.

The design system moved on 2026-10-28 from `apps/web/src/design-system` to `packages/ui/src` (CHECKED
`packages/ui/CLAUDE.md:4`). `apps/web/src/design-system` must not exist again (`scripts/check-ds-moved.mjs`). This
recipe uses only the new DS. Where a sibling page still uses old UI it is said, and its chrome is NOT a model.

---

## 0. In one paragraph

Build it like Reviews › Inbox (the newest rebuild): `PageHeader` (crumbs, title, subtitle, actions) → optional
`MetricStrip` tiles → `Banner`s for problems → `FilterBar` → TokenChips → one grid host with `GridToolbar` (count ·
search, which swaps to the bulk buttons while rows are ticked · density · Customise · Views) → grid → footer. For "the
same grid as the Product Edit Studio" the host is the studio's **`GridSheet` + `SHEET_GRID_OPTIONS`**, not the list
host `GridCard`. Customise is the one DS `PreferencesModal`. Saved views are `useGridState` + `GridViewsMenu`. Bulk
changes: a DS `Modal` (or `ReviewChangesModal`) that shows Now → New before anything is written. A button that cannot
run is **held** (`Button heldReason`), never `disabled`. Navigation: keep "Bulk Operations" as a child of Products on
the app rail. Products has no sub-sidebar today.

---

## 1. Page shell — how a rebuilt page is put together

### 1.1 The skeleton (Reviews Inbox shape, with the studio's sheet host)

```tsx
// app/bulk-operations/page.tsx — server component (Reviews pattern, BUILD-SPEC §3 line 115)
export const metadata: Metadata = { title: 'Products · Bulk operations' }
export default function Page() {
  return <Suspense fallback={<BulkOpsLoading />}><BulkOpsClient /></Suspense>
}

// BulkOpsClient.tsx ('use client') — wrapped in <ToastProvider>
<div className={s.page}>                                   {/* flex column, gap var(--nds-space-14) */}
  <PageHeader eyebrow={crumbs} title="Bulk operations" subtitle="{n} products · {scope}" actions={…} />
  <MetricStrip metrics={tiles} minTileWidth={132} />       {/* optional: filter tiles */}
  {error && <Banner tone="danger" title="…" action={<Button size="sm">Try again</Button>}>…</Banner>}
  <FilterBar dimensions={dims} onClear={…} activeCount={n} />
  {chips.length > 0 && <div role="group" aria-label="Filters on">{chips.map(c => <TokenChip …/>)}</div>}
  <GridSheet toolbar={<GridToolbar …/>} footer={<><GridPager …/><GridSheetStatus …/></>}>
    <NexusGrid fill {...SHEET_GRID_OPTIONS} rowSelection={selection} columnDialog={columnDialog} … />
  </GridSheet>
  {prefsOpen && <PreferencesModal …/>}
  {bulk && <BulkEditDialog …/>}                            {/* Now → New preview, then Apply */}
</div>
```

CHECKED: the Inbox order is PageHeader → Tabs → MetricStrip → Banners → FilterBar → TokenChips → GridCard →
PreferencesModal → DetailModal → BulkDialog (`R/inbox/InboxClient.tsx:464-679`). The sheet host and its footer pair
(`GridPager` + `GridSheetStatus`) are how the multi-product master sheet does it (`app/products/_sheet/MasterSheet.tsx:441-525`;
that sheet is mounted only in the grid lab, `app/design/grid-lab/GridLabClient.tsx:16`).

### 1.2 The parts, one by one

| Part | Import | Key props | Real page that uses it |
|---|---|---|---|
| PageHeader | `@/design-system/patterns` | `eyebrow` (crumbs), `title`, `subtitle`, `actions` (CHECKED `patterns/PageHeader.tsx:3-9`) | `R/inbox/InboxClient.tsx:464`; `app/listings/_readiness/ListingReadinessClient.tsx:1054` |
| Breadcrumbs | none in the DS (CHECKED: no `Breadcrumb` in `packages/ui/src`) | pages hand-build `<nav aria-label="Breadcrumb">` + workspace `Link` inside `eyebrow` | `R/_shell/reviews-crumbs.tsx`; `ScopeCrumbs` at `ListingReadinessClient.tsx:275-286` |
| Sub-sidebar | `WorkspaceSubheader` from `@/design-system/patterns` | `pinned`, `groups`, `navigationLabel`, `title`, `subtitle`, `chrome`, `onNavigate`, `navigationOpen`/`onNavigationOpenChange`/`navigationId` (CHECKED `patterns/WorkspaceSubheader.tsx:67-95`) | Reviews pinned: `R/_shell/ReviewsShell.tsx:62-75`; Settings (band): `app/settings/_shell/SettingsShellHeader.tsx:42`; one product: `app/products/[id]/edit/_studio/StudioSubheader.tsx` |
| MetricStrip | `@/design-system/components` | `metrics: Metric[]` (`label`, `value`, `hint`, `accent`, `delta`, `title`; a tile is a filter `onClick`+`active` OR a link `href`, never both), `minTileWidth`, `size?: 'sm'` (CHECKED `components/MetricStrip.tsx:6-75`) | `InboxClient.tsx:474` |
| Banner | `@/design-system/components` | `tone`, `title`, children, `action`, `onDismiss` (CHECKED `components/Banner.tsx:15-30`) | `InboxClient.tsx:477-486` (failed read + per-channel warnings) |
| FilterBar | `@/design-system/patterns` | `dimensions` (`kind`: `multiselect`·`select`·`listbox`·`range`·`toggle`; each may carry `heldReason`), `onClear`, `activeCount`, `layout`, `open`/`onOpenChange` (CHECKED `patterns/FilterBar.tsx:37-122`) | `InboxClient.tsx:487` |
| TokenChip | `@/design-system/primitives` | `onRemove`, `removeLabel` | `InboxClient.tsx:493-500` |
| Grid host (sheet) | `GridSheet`, `GridSheetStatus`, `SHEET_GRID_OPTIONS` from `@/design-system/grid` | `toolbar`, `footer`, `density` (default `compact`), `gutter`, `height`; status: `rows`, `selected`, `pending`, `refused`, `saving`, `lastSavedAt`, `start` (CHECKED `grid/hosts/GridSheet.tsx:30-60, 87-127, 129-160`) | studio sheet `app/products/[id]/edit/_studio/sheet/ProductSheetSurface.tsx:4,53-139` |
| Grid host (list) | `GridCard` from `@/design-system/grid` | `toolbar`, `footer`, children; the grid is `domLayout="autoHeight"` and the page scrolls (CHECKED `grid/hosts/GridCard.tsx:1-40`) | `InboxClient.tsx:541` |
| GridToolbar | `@/design-system/grid` (re-export of the pattern) | `count` (bold numbers with `<b>`), children (left), `right`, `wrap` (CHECKED `patterns/GridToolbar.tsx:20-33`) | `InboxClient.tsx:543-574` |
| Search / bulk swap | `GridSearchSlot`, `GridSelectionActions`, `SelectionLabel`, `SelectionNote` from `@/design-system/grid` | search while nothing is ticked; bulk buttons + "Clear" link while rows are ticked; the bar keeps its height and folds labels to icons when narrow (CHECKED `grid/toolbars/GridSelectionActions.tsx:1-28`) | `InboxClient.tsx:556-572` |
| NexusGrid | `@/design-system/grid` | AG props plus `density`, `rows`, `fill` (take the sheet's height), `columnDialog` ({customise, reset}: puts Customise in every header menu), `pinSides`, `emptyCells` (`blank` for an editing grid), `reloading`, `emptyState` (CHECKED `grid/NexusGrid.tsx:110-189`) | `InboxClient.tsx:590-618`; studio sheet above |
| Row selection | `gridSelection()` from `@/design-system/grid` | multiRow, checkboxes, header box, no click-select, `selectAll: 'currentPage'` default (CHECKED `grid/columns/presets.ts:46-64`) | Inbox uses its own memo with `LoadedRowsSelectionHeader` (`InboxClient.tsx:255-259`) |
| Pager | `GridPager`, `GRID_PAGE_SIZES` from `@/design-system/grid` | `page`, `pageCount`, `pageSize`, `onPage`, `onPageSize`, `pageSizes`, `left` (CHECKED `grid/toolbars/GridPager.tsx:17-32`) | `InboxClient.tsx:576`; `MasterSheet.tsx:515` |
| Density | `GridDensityToggle`, `GridDensityProvider` from `@/design-system/grid` | value / onChange | `InboxClient.tsx:548` |
| Customise | `PreferencesModal` from `@/design-system/patterns` + bridge `columnStateToPrefs` / `prefsToColumnState` from `@/design-system/grid` | `open`, `onClose`, `value`, `onConfirm`, `allColumns`, `defaultVisible`, `title`, `groupToggles`, `attributeGroups`, `inViewCount`, `viewSave`, `pageSizeChoices`, `showSticky` (CHECKED `patterns/PreferencesModal.tsx:179-237`). It is THE one column dialog; `ColumnCustomizer` is only an adapter to it (CHECKED `packages/ui/src/README.md`, "Column customization") | `InboxClient.tsx:624-635`; shared helper `R/requests/gridCustomise.tsx` |
| Saved views | `useGridState` + `GridViewsMenu` from `@/design-system/grid` | `useGridState({ surface, baseUrl: getBackendUrl(), persistKeys, getPageState, applyPageState })`; `<GridViewsMenu views={gridViews} />` (CHECKED `InboxClient.tsx:148-160`, `grid/toolbars/GridViewsMenu.tsx:44-63`) | Inbox; Products list |
| Live pill | `Pill` from `@/design-system/primitives` | `tone`, `dot`, `size="md"` | `InboxClient.tsx:552` |
| Bulk window | `Modal` from `@/design-system/components` (+ `Field`, `Listbox`, `Input`) | `open`, `onClose`, `size` (`sm`…`xxl`, `full`, `detail`), `title`, `footer` (CHECKED `components/Modal.tsx:62-100`) | `InboxClient.tsx:679-760` (`BulkDialog`) |
| Before → after review | `ReviewChangesModal` from `@/design-system/patterns` | `changes`, `state` (`reading`·`failed`·`ready`·`saving`·`done`), `summary`, `metrics`, `problems`, `saveLabel`, `onSave`, `onUndo`, `groups` (CHECKED `patterns/ReviewChangesModal.tsx:1-68`) | Keyword Harvest / Negative Targeting (`app/marketing/ads/rules-automation/negative-targeting/words/WordsView.tsx`) |
| Before → after cell | `ChangeValue` / `changeColumn` from `@/design-system/grid` | old → new in a cell | catalog `#change-value-example` |
| Confirm a risky run | `useActionConfirm` from `@/design-system/components` (also `@/design-system/grid`) | `ask(...)` with lines | Reviews Queue "Run now" (BUILD-SPEC §3.3a) |
| Record pop-up | `DetailModal` from `@/design-system/patterns` | `title`, `subtitle`, `meta`, `actions`, `tabs`, `nav` (J/K walk, "1 of 38"), `loading`, `error`, `onRetry`, `footer` (CHECKED `patterns/DetailModal.tsx:62-91`) | `R/inbox/ReviewDetailModal.tsx` |
| Steps | `Stepper` from `@/design-system/components` inside `Modal` | `steps`, `current`, `onSelect`, `canSelect` (CHECKED `components/Stepper.tsx:28-35`) | `R/inbox/ImportModal.tsx` |
| Long job | `JobProgress` from `@/design-system/components` | `label`, `value`, `max`, `detail` (live count), `startedAt`, `note` (CHECKED `components/JobProgress.tsx:21-37`) | catalog `#job-progress-example` |
| Unsaved bar | `EditModeBar` from `@/design-system/patterns` | `count`, `onDiscard`, `onApply`, `applyHeldReason`, `saveShortcut` (⌘S + leave warning) (CHECKED `patterns/EditModeBar.tsx:9-30`) | Reviews rule editor, Timing |
| Empty | `EmptyState` (`@/design-system/components`) or the grid's `emptyState` / `GridNoRowsOverlay` | `icon`, `title`, `description`, `action` | `InboxClient.tsx:583-589` (a failed read is NOT an empty list) |
| Loading | `Skeleton` from `@/design-system/primitives` in `loading.tsx`, in the page's own layout | `width`, `height`, `radius` | `R/inbox/loading.tsx` |
| Toasts | `ToastProvider`, `useToast` from `@/design-system/components` | `toast(words, tone)` with the SERVER's count | `InboxClient.tsx:752-759` |
| Phone list | `useNarrow` (≤ 760 px, CHECKED `components/useNarrow.ts:18-19`) + `PressableRow` cards + `BulkActionBar` | `BulkActionBar { count, children, onClear, noun }` (CHECKED `patterns/BulkActionBar.tsx:4-12`) | `InboxClient.tsx:503-539`, `R/inbox/InboxCards.tsx` |

Live specimens: the web's `/design-system` page, anchors `#workspace-subheader-example`, `#grid-views-menu-example`,
`#review-changes-modal-example`, `#change-value-example`, `#job-progress-example`, `#detail-modal-example`,
`#sheet-footer-start-example` (CHECKED `apps/web/src/app/design-system/_catalog/`).

### 1.3 Two decisions for plan.md (each needs the Owner's word)

**D1 — host: sheet or list?** (GUESS: sheet)
- `GridSheet`: the studio's host. It fills the screen below its own top (`height: calc(100dvh - top - 8px)`, min 360,
  CHECKED `grid/theme/grid.css:1403`), the grid scrolls inside, compact rows, and `SHEET_GRID_OPTIONS` gives the
  spreadsheet contract: Enter edits, Tab right, fill handle, ⌘C/⌘V, ⌘Z (CHECKED `GridSheet.tsx:80-127`). This is "the same
  grid as the studio". A pager can sit in its footer (MasterSheet does it).
- `GridCard`: the list host. The grid is exactly as tall as one page of rows and the page scrolls. The Owner decided
  this for the Products list twice (PN.6, PN.9: "never bounded to the viewport with a scrollbar of its own", CHECKED
  comment at `app/products/next/ProductsNextClient.tsx:1437-1443`).
- So the Owner's two rules pull apart here. Recommend `GridSheet` because he asked for the studio's grid. Ask him.

**D2 — frame (which shell wraps the page)** (GUESS: A)
- A. App rail + the page owns its padding, as Reviews does: add `/bulk-operations` to `subheaderShell` in
  `components/layout/AppShell.tsx:99` (Reviews did exactly this, BUILD-SPEC §1.1 line 47) and give the page root
  `padding: var(--nds-space-26) var(--nds-space-30)` (16 px sides on a phone) and `font-size: var(--nds-font-size-base)`,
  as `R/_shell/reviews-shell.module.css:17-27`.
- B. The Products frame: `ProductsNextLayout` (`h10-shell` + `AppNavRail` + top bar), as `/products`, `/listings` and
  the studio use (CHECKED `app/products/next/layout.tsx`, `AppShell.tsx:48,61,93-97`). Same rail on screen, but its CSS
  is the older shell file and the list page's padding is raw px (`app/products/next/styles.module.css:17-24`).
- A follows the newest DS area. B matches the frame of its Products siblings. Either way the rail looks the same.

---

## 2. Products area navigation today

- **The rail:** `app/_shared/app-nav.ts:113-129` (CHECKED). Products (`/products`, badge = product count) has rail
  children: Categories `/catalog/categories` · Matrix `/catalog/matrix` · Drafts `/products/drafts` · Organize
  `/catalog/organize` (warning dot when PIM work is pending) · **Bulk Operations `/bulk-operations`** (line 128).
  The rail is the DS `AppRail` since 2026-10-28 (CHECKED `packages/ui/src/CHANGELOG.md:634-650`).
- **The `/w/<workspaceId>` prefix:** `lib/workspaces/paths.ts` — `workspaceFromPath` (l.6), `withoutWorkspace` (l.7),
  `workspaceHref(id, href)` (l.12). Pages navigate with `Link` from `@/lib/workspaces/Link` and `useRouter` /
  `usePathname` from `@/lib/workspaces/navigation`, which keep the prefix; `next/link` drops it (CHECKED
  `apps/web/CLAUDE.md:48-49`). Nav data holds workspace-free hrefs; the builder scopes them
  (`R/_shell/reviews-navigation.tsx`, `workspaceHref(workspaceId, …)`). Switching business keeps you in a section only
  if it is in `workspaceSwitchPath`'s list (CHECKED `paths.ts:51-54`); `/bulk-operations` is NOT in it, but
  `/products` is — GUESS: add `/bulk-operations` there so a business switch stays on the page.
- **Permissions:** `lib/auth/nav-permissions.ts` maps href prefixes to page permissions, longest prefix wins
  (CHECKED l.10-55, 62-74). `/bulk-operations` → `pages.bulkOperations` (l.42); `/products` and `/catalog` →
  `pages.products` (l.30-31). `filterNavByPermission` hides a rail row the person may not open (l.122-133). Note: if the
  page moves under `/products/…`, its gate becomes `pages.products`, not `pages.bulkOperations`.
- **Sub-sidebar:** Products has NONE today. The only Products-area `WorkspaceSubheader` is the studio's, for one product
  (CHECKED `StudioSubheader.tsx`). The DS also has an `AreaNav` manifest for a main rail + sub-sidebar, and
  "Commerce does not use it yet" (CHECKED `CHANGELOG.md:646-650`).
- **How the rebuilt areas did nav:**
  - Reviews: ONE rail row (no children, Owner 10-26, `app-nav.ts:237-239`) + its own pinned sub-sidebar
    (`R/layout.tsx` → `R/_shell/ReviewsShell.tsx`), one nav source `R/_shell/reviews-nav.ts` that drives the sub-sidebar
    AND the crumbs "Marketing › Reviews › …". Every page renders its own `PageHeader` with those crumbs and a "Reviews"
    menu button that opens the drawer below 1024 px (BUILD-SPEC §8 rulings 1 and 9, lines 322, 344-350).
  - Listings: no sub-sidebar. Rail children (Amazon / eBay with market rows, Shopify, Etsy) are the same page with a
    "lock"; the page shows `ScopeCrumbs` in its PageHeader eyebrow (CHECKED `ListingReadinessClient.tsx:1-60, 275, 1054`).
- **What fits here (GUESS):** the Listings way. Keep the "Bulk Operations" rail child (one page, so a sub-sidebar has
  nothing to hold, and the other Products children are still old pages). Crumbs "Products › Bulk operations" in the
  PageHeader eyebrow. A Products sub-sidebar is a whole-area job — only if the Owner asks for it.

---

## 3. Rules the page must follow

### 3.1 DS rules (from `apps/web/CLAUDE.md`, `packages/ui/CLAUDE.md`, `DESIGN.md`)
- Every control is a DS part from the area barrels `@/design-system/primitives | components | patterns | grid`. No root
  barrel. Never `src/components/ui` (the legacy kit). (CHECKED `apps/web/CLAUDE.md:7-10`, `packages/ui/CLAUDE.md:13-14`)
- No new Tailwind class at all (CHECKED `apps/web/CLAUDE.md:18-21`). Feature CSS in a `*.module.css`, layout only, never
  restyling a shared control; semantic `--nds-*` tokens only: no hex, no numbered ramps, no `--text-*`/`--surface-*`
  aliases (CHECKED `packages/ui/CLAUDE.md:21-23`, `DESIGN.md` "same names mean two different things").
- Missing a part? Add it to the DS: export from its barrel, catalog entry, `src/CHANGELOG.md` line, append to
  `.claude/DS-GAPS.md` (append-only). Never hand-roll it in the page (CHECKED `packages/ui/CLAUDE.md:18-20`).
- `ag-grid-*` imports only inside `packages/ui/src/grid/`; a grid feature needs its module in `grid/modules.ts`; a
  custom cell editor calls `props.onValueChange` (CHECKED `packages/ui/CLAUDE.md:26-30`).
- Every option object / callback given to `<NexusGrid>` is memoised (no inline `{…}` or arrow) (CHECKED
  `scripts/check-grid-option-identity.mjs` header).
- Fonts: never name a family; only `var(--nds-font-sans|mono|display)` / `inherit`. The page root sets
  `font-size: var(--nds-font-size-base)` or plain text shows at the browser's 16 px, which the Owner reads as "Arial"
  (CHECKED `apps/web/CLAUDE.md:11-17`, `scripts/check-font-families.mjs:2-25`, `reviews-shell.module.css:13-21`).
- Light + dark: `--nds-*` tokens are real colours in both themes (`.dark` overrides them). Text pairs hold 7:1
  (CHECKED `DESIGN.md` table). Check DS pop-ups opened on a light page too (BUILD-SPEC §6 line 303).
- Phone + desktop: rows wrap, the page never scrolls sideways; on ≤ 760 px Reviews swaps the grid for `PressableRow`
  cards + `BulkActionBar` (CHECKED `R/inbox/inbox.module.css:1-12`, `InboxClient.tsx:503-539`). For a sheet, the footer's
  wide parts leave at ≤ 760 px (`GRID_SHEET_STATUS_WIDE`, CHECKED `GridSheet.tsx:150-154`). GUESS: phone behaviour of a
  multi-product sheet needs its own decision.
- Keyboard: grid shortcuts via `useGridShortcuts`; the sheet contract in `SHEET_GRID_OPTIONS`; Enter on a row opens it
  (Inbox `onCellKeyDown`); a ticked row is not an opened row (CHECKED `InboxClient.tsx:244-253`).
- Plain English words in the UI; if `t()` is used, keys in `lib/i18n/messages/en.json` + `it.json` (CHECKED
  `apps/web/CLAUDE.md:57-58`). No env-var names on screen (BUILD-SPEC §0).
- API: ``fetch(`${getBackendUrl()}/api/…`)``; never add credentials or workspace headers by hand
  (CHECKED `apps/web/CLAUDE.md:33-47`).

### 3.2 Page states (Reviews rule, BUILD-SPEC §3 lines 115-121)
Loading = `loading.tsx` with `Skeleton` in the page's layout + "Loading…" subtitle. A failed read = that section's
`Banner tone="danger"` + "Try again", never zeros and never an empty grid. Empty = `EmptyState` / no-rows overlay with
words that say why (filtered vs nothing yet). No permission = actions held with "You need '…' to …". Page access =
the global `PageGuard`. Writes are not optimistic: call → `emitInvalidation` → `refreshServerSide({ purge: false })` →
toast with the server's count. URL holds the page state (pure `*Query.ts`, `history.replaceState({}, '', …)`).

### 3.3 Grid conventions
- Page sizes: DS default `GRID_PAGE_SIZES = [50, 100, 200, 500]`, default 50 (CHECKED `GridPager.tsx:17-18`). Inbox uses
  `[50, 100, 200]` (CHECKED `R/inbox/inboxQuery.ts:37`). The master sheet pages by families `[10, 25, 50, 100]`
  (CHECKED `MasterSheet.tsx:30`).
- Height: list = `domLayout="autoHeight"` in `GridCard`, the page scrolls; sheet = `fill` in `GridSheet`, bounded.
- Row height = density tier (`compact` default for a sheet) × `rows` kind; numbers come from `tokens/grid.ts`
  (CHECKED `NexusGrid.tsx:111-121`, `GridSheet.tsx:33-34`).
- Bulk caps: the products bulk endpoints take ≤ 200 ids (CHECKED `app/products/next/useBulkActions.ts:13-15`); Inbox
  ≤ 200 (`R/inbox/inboxBulk.ts:19`); Listings bulk-action ≤ 1000 (`app/listings/_readiness/listingsBulk.ts:21`).

### 3.4 Row selection + bulk bar (Reviews ruling 7, BUILD-SPEC §8 lines 335-339)
Every list grid has row tick boxes + select-all + a bulk bar. While rows are ticked, the toolbar's search swaps to the
bulk buttons + "Clear" (`GridSelectionActions`), and `count` says "N selected" (CHECKED `InboxClient.tsx:543-572`).

### 3.5 Held bulk actions — how the blocking reason shows
- A button that cannot run is `Button heldReason="…"`: it stays focusable, gets `aria-disabled` + `aria-description`,
  and shows the reason in a tooltip (CHECKED `primitives/Button.tsx:122, 136-149`). Never `disabled` + `title`
  (`scripts/check-silent-disabled.mjs`).
- Order of reasons (Inbox, CHECKED `R/inbox/inboxBulk.ts:95-105`): no permission → nothing ticked → too many ("Untick
  12") → none of the ticked rows can take it ("None of the ticked reviews can get a draft: <first row's reason>").
- When SOME rows can't take it: the action runs on the rest and the label counts it — "Send now (3 of 5)" (CHECKED
  `R/requests/_queue/queueBulk.ts:79-82`), "Set 9 to Resolved". The window lists the left-out rows grouped by reason:
  "3 ticked reviews stay as they are: 2 × already Resolved · 1 × …" (CHECKED `inboxBulk.ts:134-141`, `queueBulk.ts:85-90`).
- When ALL are blocked and reasons differ: first reason + "(and N other reasons)" (CHECKED `queueBulk.ts:69-76`).
- The toast repeats the server's own counts and left-out reasons (CHECKED `inboxBulk.ts:143-153`).
- Reviews names the reason, not the row. GUESS for products: name the SKU of the first blocking row, as the Matrix
  verb preview already carries `sku` + `reason` per refusal (CHECKED `grid/matrix/contract.ts:313`).

### 3.6 DS guards (all standalone; CI is off since 10-01, so run them yourself)
The pre-push hook now only type-checks (CHECKED `.githooks/pre-push:25-28`). All gates: `node scripts/ci/run-static-gates.mjs`
(`--list` prints names; CHECKED l.18-106). The ones a DS page meets:

| Guard | What it counts / stops |
|---|---|
| `node scripts/check-raw-primitives-ratchet.mjs --check` | raw `<button> <input> <select> <textarea> <table>` per file; a NEW file is held at 0 |
| `node scripts/ds-conformance-guard.mjs --check` | per app section: native select, date input, inline `fontSize`, inline hex, legacy-kit imports, Tailwind palette colour classes, Tailwind type classes. `bulk-operations` baseline today: legacyKit 18, rawColor 250, tailwindType 148 (CHECKED `scripts/ds-conformance-baseline.json`) — may only fall |
| `node scripts/check-css-hex-ratchet.mjs --check` | raw hex per CSS file; a new file at 0 |
| `node scripts/check-css-radius-ratchet.mjs --check` | border-radius not on the DS scale |
| `node scripts/check-font-families.mjs --check` | any literal font family; native controls must inherit the DS font |
| `node scripts/check-silent-disabled.mjs` | a refusing control with the `disabled` attribute (must be held, with a reason) |
| `node scripts/check-button-vocabulary.mjs <folder>` | more than one button idiom in one file |
| `node scripts/check-help-cursor.mjs` | the question-mark cursor (baseline 0) |
| `node scripts/check-grid-option-identity.mjs` | inline objects / arrows on `<NexusGrid>` (baseline 0) |
| `node scripts/check-ag-grid-import-boundary.mjs` | `ag-grid-*` imported outside `packages/ui/src/grid/` |
| `node scripts/check-grid-kit-ratchet.mjs --check` | importers of the 5 old grid kits + real `<table>` files may not rise |
| `node scripts/check-grid-modules.mjs` | a grid feature used without its AG module |
| `node scripts/check-link-targets.mjs` | every static `href` resolves to a real route |
| `node scripts/check-i18n-catalog.mjs` | `t()` keys in both en.json and it.json |
| `node packages/ui/src/tools/token-guard.mjs` | hex, ramps, Tailwind palette, aliases inside DS CSS |
| `node packages/ui/src/tools/api-guard.mjs` | every exported DS type is in its barrel |
| `node scripts/check-ds-self-contained.mjs` | a DS file importing app code or `@/…` |
| `node scripts/check-ds-moved.mjs` | `apps/web/src/design-system` exists again |
| `node scripts/check-ds-gaps-append-only.mjs --check` | lines or headings removed from `.claude/DS-GAPS.md` |
| `npm run tokens:check` | generated tokens CSS stale |
| `node scripts/check-sheet-editor-coverage.mjs --check` | a cell editor the sheet can mount with no Enter/Tab test |

---

## 4. DS gaps likely for a multi-product bulk grid

| Need | What exists | Gap? | Where it would go |
|---|---|---|---|
| Adjust prices (set / raise / lower by % or amount, copy from a market) with Now → New preview, held Apply, Undo | The studio Matrix's ONE bulk Edit: `app/products/[id]/edit/_studio/matrix/bulk/BulkEditDialog.tsx` (+ `fields.ts`, `dialogModel.ts`, `types.ts`), built from DS parts; DS side: Matrix verbs `adjust-prices` "Adjust prices by %…" with a server `VerbPreview { changes, refusals }` (CHECKED `grid/matrix/contract.ts:283-325`, `grid/actions/matrixActions.ts:87`) | Not a DS gap — an app part scoped to ONE family. GUESS: lift it to a shared app folder and feed it many products; check with R1–R3 whether its runner can take rows from many families | shared app folder (e.g. `app/products/_bulk/`); only generic pieces into the DS |
| Review changes before writing | `ReviewChangesModal`, `ChangeValue`/`changeColumn`, `ChangeReview` | No | — |
| Progress of a long job | `JobProgress` (determinate/indeterminate, live count, elapsed) | No for the block. GUESS: a job that outlives the window (thousands of rows, background queue) needs a "job running" banner/strip and a link to its history; no DS part names that | `components/` if built |
| Breadcrumbs | two hand copies (`reviews-crumbs.tsx`, `ScopeCrumbs`) | Yes, small: a third copy would follow | `patterns/` (e.g. `Breadcrumbs`), DS-GAPS line |
| Fill down / paste / undo across rows | `SHEET_GRID_OPTIONS` (fill handle, clipboard, ⌘Z) + `GridSheetStatus` (pending / refused / saved) + `GridSheetNote` | No | — |
| "Set this column for every ticked row" | `app/products/_sheet/BulkSetControl.tsx` (lab only; uses `disabled`, not held) | App part, needs the held rule if reused | app folder |
| A sheet page with tiles + FilterBar above a bounded sheet | GridSheet measures its own top, so it fits below other bands (CHECKED `grid/hooks/useGridHostTop.ts`); no live page does it yet | GUESS: test the height and phone layout early; fix in the DS if wrong | `grid/hosts/` |
| Phone view of a multi-product sheet | Reviews uses cards on phone; the studio sheet is a sheet | GUESS: undecided | page decision first |
| Find & replace, conditional format | `app/bulk-operations/components/FindReplaceBar.tsx`, `ConditionalFormatBar.tsx` (old page, partly DS, Tailwind colours) | Yes if wanted: no DS part | `grid/toolbars/` |

---

## 5. The siblings — are they on the DS? (do NOT copy old chrome)

| Page | State | Chrome | Copy it? |
|---|---|---|---|
| `/products` (`app/products/page.tsx` → `next/ProductsNextClient.tsx`) | Mostly DS: `PageHeader`, `MetricStrip`, `FilterBar`, `GridToolbar`, `NexusGrid` autoHeight, `GridPager`, `PreferencesModal`, `GridViewsMenu` (CHECKED l.23-53, 1340-1657). Old bits: the grid card is a hand-written `<div className="nds-gridcard nds-grid-card">` instead of `GridCard` (l.1444); `BulkEditModal` uses `disabled`, not held (`next/BulkEditModal.tsx:85, 91`); raw px CSS (`styles.module.css:17-24`). `products` section still carries legacy counts (baseline legacyKit 145) | Products frame `ProductsNextLayout` (no app-rail host; own `AppNavRail`) | Copy the PARTS it uses, not the hand-made card, the `disabled` buttons or the px CSS |
| `/catalog/matrix` (`app/catalog/matrix/MatrixClient.tsx`) | **Legacy.** Tailwind (`className="flex flex-col h-[calc(100vh-3.5rem)]"`, zinc colours, l.612-876), legacy kit `Input` + `useToast` from `@/components/ui` (l.38-39), `@tanstack/react-virtual` instead of the DS grid (l.22), re-imports `tokens.css` + `components.css` itself (l.19-20) | App rail, AppShell padding | No |
| `/bulk-operations` today (`app/bulk-operations/page.tsx`) | Renders the OLD Amazon / eBay flat-file editors (`AmazonFlatFileClient`, `EbayFlatFileClient`, l.13-16). Memory rule: never the old Flat File pages. Sub-pages: `history` (mostly DS), `exports`, `schedules`, `automation` (legacy kit + Tailwind), `imports` → redirect to `/products/catalog-transfer?tab=sources` | App rail | No |
| `/listings` | DS, the Products-list way (PageHeader + ScopeCrumbs, MetricStrip, FilterBar, grid card, bulk bar) | Products frame | Its crumbs + lock idea, yes |
| Studio sheet (`/products/<id>/edit/studio`) | DS: `WorkspaceSubheader` + `GridSheet` + `SHEET_GRID_OPTIONS` + `GridSheetStatus` | Own frame (no app rail) | The grid host and its editing contract, yes |

---

## 6. Must-follow DS rules for the build (tick each)

- [ ] Every import from `@/design-system/primitives | components | patterns | grid` (source `packages/ui/src`). Nothing from `@/components/ui`, nothing from `apps/web/src/design-system`.
- [ ] Zero new Tailwind classes. Page CSS in a `*.module.css`, layout only, `--nds-*` tokens only (no hex, no ramps, no `--text-*` aliases, radius on the DS scale).
- [ ] New files have zero raw `<button> <input> <select> <textarea> <table>`.
- [ ] Page root: `font-size: var(--nds-font-size-base)`; no font family named anywhere.
- [ ] `PageHeader` with crumbs "Products › Bulk operations" in `eyebrow`, subtitle with the count, actions on the right.
- [ ] Grid = `NexusGrid` in `GridSheet` (+ `SHEET_GRID_OPTIONS`, `fill`) or in `GridCard` — whichever D1 decides. Never a hand-written `nds-gridcard` div.
- [ ] Every `<NexusGrid>` prop object / callback memoised.
- [ ] Toolbar: count · search (swaps to bulk buttons + Clear while ticked) · density · Customise · Views.
- [ ] Customise = `PreferencesModal` via `columnStateToPrefs` / `prefsToColumnState`, also wired into the header menu (`columnDialog`).
- [ ] Saved views = `useGridState({ surface: 'bulk-operations', baseUrl: getBackendUrl(), … })` + `GridViewsMenu`.
- [ ] Row tick boxes + select-all + bulk bar; bulk caps stated before the call.
- [ ] Every refusing button is `heldReason="…"` (no `disabled`); partial reach counted in the label; left-out rows grouped by reason; toast uses the server's counts.
- [ ] Bulk changes show Now → New before writing (`ReviewChangesModal` or the studio bulk Edit), then Done + Undo where the door allows.
- [ ] States: `loading.tsx` with `Skeleton`; failed read = danger `Banner` + Try again (never zeros); empty = words that say why; no permission = held with "You need '…' to …".
- [ ] Writes not optimistic: call → `emitInvalidation` → refresh in place → toast.
- [ ] Links: `@/lib/workspaces/Link`, router/pathname from `@/lib/workspaces/navigation`; fetch via `getBackendUrl()`.
- [ ] Plain English words; no env-var names; `t()` only with keys in en.json + it.json.
- [ ] A missing part goes INTO the DS (barrel export + catalog entry + CHANGELOG line + DS-GAPS line), not into the page.
- [ ] Checked by keyboard, light and dark, at 390 px and 1280 px, DS pop-ups opened on a light page too.
- [ ] Guards of §3.6 run and listed in the checks table (raw primitives, DS conformance, hex, radius, fonts, silent disabled, button vocabulary, help cursor, grid option identity, AG boundary, grid kit, link targets, token guard, api guard, ds-moved, DS-GAPS append-only).
