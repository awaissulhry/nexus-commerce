# P1 — Page tree: Bulk Operations area (planning helper P1, 2026-12-08)

Inputs: `../research.md` (§9 = Owner D1–D3), `../research/01…05`, the coordinator's sub-sidebar instruction (Owner
12-08). Code read at origin/main `2b0054b320` (`/private/tmp/bulkops-study`); paths are from the repo root.
**GUESS** = not proven in code. Words in "quotes" are the UI words (plain English). Every control is new-DS
(`@/design-system/*`); a refusing button is **held with its reason**, never disabled.

## 0. In one look
- Bulk Operations becomes a small **area**: ONE rail row under Products + a pinned **sub-sidebar** (Reviews pattern).
- Main page = the studio's sheet (`GridSheet` + `NexusGrid` + `SheetToolbar` + writer + undo + paste + Customise +
  views) with a **limited column set**, **many families**, **one scope at a time** (Shared product, or one channel ×
  market) — D1/D2.
- Sub-pages: **History** (runs + sheet edits + scheduled), **Exports** (recent + scheduled), **Automation** (Later).
  Imports = a link row. `/catalog/matrix` folds into the main page and redirects (D3). `/dashboard/bulk-actions` is deleted.
- Saves go through the studio's doors only; FBA quantity is a locked column; fulfilment, SKU, product type, variation
  theme and channel IDs are read-only or absent. No link to the old flat-file pages anywhere.

## 1. Navigation and routes

### 1.1 Rail (`apps/web/src/app/_shared/app-nav.ts:113-129`)
Products › Categories · Drafts · Organize · **Bulk Operations** (`/bulk-operations`). The "Matrix" row (`:121`) is removed (D3).
No other new rail rows.

### 1.2 Sub-sidebar — DS `WorkspaceSubheader pinned` (copy of `marketing/reviews/_shell/ReviewsShell.tsx` + `reviews-nav.ts`)
New `app/bulk-operations/layout.tsx` → `BulkOpsShell`; one nav source `_shell/bulk-ops-nav.ts` drives sub-sidebar AND crumbs.
Title "Bulk operations", subtitle "All products". 224 px column from 1024 px (collapses to 48 px); below 1024 px a drawer
opened by the "Bulk operations" button each page puts in its PageHeader actions (`ReviewsMenuButton` pattern).

| Group | Row | Route | Icon | Day one |
|---|---|---|---|---|
| (label hidden) | Edit products | `/bulk-operations` (exact) | Table | yes |
| | History | `/bulk-operations/history` (tabs Runs · Edits · Scheduled) | History | yes |
| | Exports | `/bulk-operations/exports` (tabs Recent · Scheduled) | Download | yes |
| | Automation | `/bulk-operations/automation` | Workflow | **Later** (row appears when its DS rebuild lands) |
| "Elsewhere" (noCrumb) | Import a file | `/products/catalog-transfer?tab=sources` | Upload | yes (link, not a page) |
| | Products list | `/products` | Package | yes |

### 1.3 Crumbs (from the nav source, in each PageHeader eyebrow)
"Products › Bulk operations" (main) · "Products › Bulk operations › History" · "… › Exports". DS has no Breadcrumbs
(two hand copies exist: `reviews-crumbs.tsx`, `ScopeCrumbs`) → add `Breadcrumbs` to `packages/ui/src/patterns` (DS gap),
use it here first.

### 1.4 Routes
| Route | Becomes | Day one |
|---|---|---|
| `/bulk-operations` | the grid page (§2). Old flat-file host removed (`page.tsx:13-16`). Old query mapped: `?channel=amazon\|ebay&marketplace=IT` → scope AMAZON/EBAY + market; `productType` → Product type filter; `familyId` → that family only. `productIds` ignored as today. | yes |
| `/bulk-operations/history` | DS rebuild in the shell, tabs Runs · Edits · Scheduled (§8.1). `?jobId=` deep link kept. | yes |
| `/bulk-operations/schedules` | redirect → `/bulk-operations/history?tab=scheduled` | yes |
| `/bulk-operations/exports` | DS rebuild, tabs Recent · Scheduled (§8.2). `?tab=scheduled` kept. | yes |
| `/bulk-operations/automation` | old page stays live by URL until its DS rebuild; not in the sub-sidebar meanwhile (§8.3) | Later |
| `/bulk-operations/imports` | stays a redirect to catalog transfer (bookmarks) | as is |
| `/catalog/matrix` | redirect → `/bulk-operations` once §3.1 covers brand/price/stock/status (D3); delete `catalog/matrix/**` | yes |
| `/dashboard/bulk-actions` | delete (dead: no `/api` in its paths, fake rollback — `01-current-map.md` §1.7); redirect → `/bulk-operations/history` | yes |

### 1.5 Plumbing
- `components/layout/AppShell.tsx:99` `subheaderShell` += `/bulk-operations` (app rail + page owns padding, Reviews way).
- `lib/workspaces/paths.ts:51` `workspaceSwitchPath` += `/bulk-operations` (a business switch stays on the page).
- Page permission `pages.bulkOperations` (`lib/auth/nav-permissions.ts:42`) covers every sub-page. Data rights: edit
  `products.edit` · prices `products.price.edit` · see cost `financials.costs.view`, edit `pricing.costs.edit` · min margin
  `financials.margins.view` · Publish `products.publish` · retry/cancel `products.bulk.run` · roll back `bulk.rollback` ·
  exports `products.export` (`packages/shared/permissions.ts`, `permissions-manifest.ts:654,730-734`).
- Command palette (`components/CommandPalette.tsx`): :128 "Bulk upload products" → "Edit products in bulk"; :297-303
  "Upload products via CSV" → catalog transfer; :131-161 sub-page entries keep (Schedules → History tab); drop the 5
  orphan `nexus:bulk-operations:*` events (:163-192, :362-378; no listener; save is automatic, ⌘Z is in the grid).
- Inbound links that now land right, no change: Organize "Bulk operations grid" (`OrganizeClient.tsx:2441`), Insights
  "Manage in Bulk Operations" (→ exports), History empty state.

## 2. Main page `/w/<ws>/bulk-operations` — top to bottom
`page.tsx` (server, `metadata.title = 'Products · Bulk operations'`) → `loading.tsx` (Skeleton in this layout) →
`BulkOpsClient` (ToastProvider). Root: flex column, gap `--nds-space-14`, `font-size: var(--nds-font-size-base)`.

1. **PageHeader** (`@/design-system/patterns`)
   - eyebrow: crumbs · title "Bulk operations"
   - subtitle (server counts for the current filters): "340 products · 2,104 variants · Shared product" /
     "Amazon · IT · 298 listed of 340" — "Loading…" while reading; never 0 on a failed read.
   - actions: "Bulk operations" menu button (< 1024 px only). Nothing else (work verbs live in the grid toolbar).
2. **Scope bar** — DS `ScopeBar variant="menu"` label "Editing" (`packages/ui/src/patterns/ScopeBar.tsx:159,224`), the
   studio's control and words. Not `StudioBar` itself: it reads one product's readiness, the alias "Listing" picker and
   `useStudioScope` (`_studio/StudioBar.tsx:20-35`).
   - items: "Shared product" · Amazon · eBay · Shopify · Etsy (channels the business has). A channel whose account needs
     reconnecting is held with the reason (`connectionScopePolicy`, as `scopeItems.ts`). No readiness % on items (it is
     per product in the studio; the MetricStrip carries the counts).
   - right slot: "Account" Listbox (only when the channel has > 1 account) · "Market" Listbox (channel scope; a
     one-language market names it: "IT · Italy · Italian") · "Languages" MultiSelect (Shared: every language, the source
     marked "· source"; channel: only a market with 2+ languages, e.g. Amazon BE). Same rules as `StudioBar.tsx:36-80`.
   - URL holds it: `?scope=master|AMAZON|…&market=IT&account=…&lang=it,en`. Default: last used, else Shared · source language.
   - switching scope/language keeps the old sheet dimmed and inert until the new read lands (studio `switching` hold).
3. **MetricStrip** — 4 tiles, server counts over the current filters, each a filter (click = on/off):
   - Shared: "Products" (families · variants) · "Missing required" · "No base price" · "Inactive".
   - Channel × market: "Listed here" · "Not listed here" · "Waiting for Publish" · "Blocked" (readiness).
   - failed read → tiles show "—", the danger Banner says why. GUESS: counts come with the new multi-family read.
4. **Banners** (only when true)
   - danger: the read failed → "Try again" (never zeros, never an empty grid).
   - info: "Changes here reach the 50 families on this page. 290 more match your filters." (run larger than a page, §6).
   - warning: automation actions wait for approval → "Open automation" (until §8.3 lands; GUESS: one count read).
5. **FilterBar** (`@/design-system/patterns`) + **TokenChips** ("Filters on" group; ✕ removes one; "Clear all")
   - Brand (multiselect) · Product type (multiselect) · Status (Active · Draft · Inactive) · Listing here (channel scope:
     Listed · Not listed · Any) / Listed on (Shared: channel × market, listed or not) · Missing required (toggle) ·
     Price (range: base price on Shared, listing price on channel) · Stock (In stock · Low · Out — the old Matrix's filter)
     · Price follows base (channel: Follows · Own price) · Waiting for Publish (channel, toggle).
   - Search (SKU, title) sits in the grid toolbar and searches the server, all pages (DS gap: server-search mode for
     `GridSearchSlot`).
6. **Grid host** — DS `GridSheet` (bounded, scrolls inside its box, fills to the screen bottom; D2) with
   `SHEET_GRID_OPTIONS`, `rows="media-line"`, `emptyCells="blank"`, `treeData`, `pinSides="left"`, compact density —
   exactly the studio surface (`ProductSheetSurface.tsx:56-84`), moved to `packages/ui/src/grid` and fed by a third
   "catalogue" adapter (`02-studio-grid.md` §8-9).
   - rows: one family = parent + variants as a tree (path `[parentId, id]`). **Open by default** (studio parity,
     `useMasterSheetAdapter.tsx:1085` `groupDefaultExpanded: -1`): fill/paste then reach the variants you see.
     "Collapse all · Expand all" in ⋯ (new DS power), remembered in the view.
   - page = families, never split. Sizes 25 · 50 · 100, default 50 (100 × ~20 variants still fits one bulk-save of
     2,000 units). Order: family SKU (server). Header sort re-orders the loaded page only (GUESS; server sort = Later).
   - **GridPager** in the footer (as `app/products/_sheet/MasterSheet.tsx:515-521`). Page change is held while a save is
     in flight ("Wait for the save to finish"); it resets the undo stack (§4.4).
7. **Toolbar** — the studio `SheetToolbar` (moved to DS), same controls and order on both scopes:
   - count: "50 families · 412 rows" · descriptor "Shared product" / "Amazon · IT" → while rows are ticked: "Selected 12 rows".
   - search ⇄ bulk buttons (`GridSelectionActions`): "Edit…" · "Find and replace…" · "Publish…" (channel scope) · "Clear".
   - "Columns ▾" (views: built-in "Default", My layout, my/team views, "Customise columns…") · "Rows ▾" (loaded-row
     filters, studio chips: Missing required · Refused · Waiting for Publish) · row height (Compact · Cozy · Spacious) · ⋯
   - ⋯: "Apply formula to ticked products…" · "Export CSV" (`exportGridCsv`) · "Reload" · "Collapse all / Expand all" ·
     "Show the N rows waiting for Publish" · "Discard saved changes…" (Amazon drafts, `channel/offerDrafts.ts`) ·
     "Formula history…". Absent with a stated reason (`SheetToolbar.tsx:53-58` `absent`): Import ("Import a file on
     Catalog transfer"), Add variations / family verbs / Classification ("Open the product in the studio").
8. **Footer** — `GridSheetStatus` + the studio `SheetFooterNote` (one note slot):
   - left: GridPager · "412 rows" · "12 selected".
   - status: pending · "Saving…" · "3 refused · Show these rows" + "Send again" · "Saved 14:02" · offline note · key hint
     with its "?" (`SheetFooterNote.tsx:1-60`).
   - **30 s send hold:** after a save that queues channel sends, the note says "Saved. Sends to 46 listings in about
     30 seconds — ⌘Z stops it." Hold = 30 s (`follower-price.ts:20`, `master-content.service.ts:19`,
     `stock-movement.service.ts:180`). GUESS: the bulk-save answer must return the queued count, and an undo inside 30 s
     must supersede the held row (check with the data helper). Amazon cells say "Saved · waits for Publish" instead.

## 3. Column sets (the limited set; Customise offers only these — server `columns=` allow-list, GUESS)
Doors: **BS** = `POST /api/products/bulk-save` (one operation = one request; `PATCH /api/products/bulk` for one cell);
**PD** = channel price door `writeChannelPrices`; **AO** = Amazon offer-draft door (`pim/amazon-offer-writes.ts:1-14`);
**MX** = Matrix door `writeMatrixCells` (per family today, 500 cells — a multi-family door is a data-helper item);
**PA** = publish-actions status (staged). **Q30** = channel send after the 30 s hold.

### 3.1 Shared product scope (Master)
| Column (UI name) | Default | Edit / read | Door | Goes to channels | Cell shows |
|---|---|---|---|---|---|
| ☐ | on | — | — | — | row tick; header box = this page |
| Product (thumb · SKU · variant axes) | on, pinned | read (SKU never bulk-written) | — | — | `IdentityBand`; tree chevron; Enter = open in studio |
| Title (one per language: "Title · IT", "Title · DE") | on | edit | BS content tier `source` (primary `it`) / `language` | CONTENT_UPDATE Q30 to Amazon/eBay/Shopify listings showing shared text; Etsy on Publish; paused/draft/own-title listings not touched | provenance (variant / inherited); length mark ● ◆ ▲ vs the strictest cap of the listed channels (`LongTextCell`, `cells.tsx:502`, `capFrom`); refused when an unreviewed AI draft landed since the read |
| Status | on | edit | BS `status` | Nexus only (channels via Publish) | Active · Draft · Inactive |
| Base price | on | edit (`products.price.edit`, else held "You need 'Price edit' to change prices") | BS `basePrice` → `masterPriceService` | PRICE_UPDATE Q30 to every following listing; refused: other currency, outside min/max; held: paused / still draft | money; tooltip "Followed by 9 live listings" (GUESS: read count) |
| Min price · Max price | on | edit (price right) | BS | never sent; every price write outside them is refused | money |
| Cost | on if `financials.costs.view`, else not offered (Customise says why) | edit with `pricing.costs.edit`, else read | BS `costPrice` | never | money |
| Stock | on | **read** | — (edit Later) | — | sum of own-warehouse `StockLevel`, tooltip per warehouse; never the stale `totalStock` (GUESS: new read field) |
| FBA | on | **locked** | none (refused in 4 places, `03-data-and-save.md` row FBA) | never | lock mark; "Amazon holds these units. Nexus never changes them." (GUESS: new on Shared; studio shows it on the Amazon sheet only, `studio-stock.ts:13-15`) |
| Brand | on | edit (D3) | BS `brand` | not queued; goes with Publish | text ("Vendor" on Shopify) |
| Readiness | on | read | — | — | Shared readiness pill + issues (`progressColumns.ts`) |
| Min margin % | hidden | edit (`financials.margins.view` to see) | BS | never | % |
| Low stock alert | hidden | edit | BS `lowStockThreshold` | never | number |
| Listed on | hidden | read | — | — | channel · market chips where a listing exists |
| Product type · GTIN/EAN · Variation theme · Fulfilment | hidden | **read** (never bulk-written) | — | — | text |

### 3.2 Channel × market scope (e.g. Amazon · IT; one account; main listing only — aliases Later)
| Column | Default | Edit / read | Door | Goes to channels | Cell shows |
|---|---|---|---|---|---|
| ☐ · Product | on | as 3.1 | — | — | as 3.1; parent rows hatched "The parent row has no listing of its own" |
| Title (Amazon `item_name`, eBay/Shopify/Etsy `title`) | on | edit | BS tier `pin` | **nothing queued; goes with Publish** | follows shared (grey) or own (pin mark); "Reset to inherited" = follow shared again; length mark vs cap: Amazon schema cap (75 since 27 Jul 2026; 200 hard warning), eBay 80, Etsy 140, Shopify 255 (GUESS: not in our Shopify spec yet). Typing counter inside the editor = new DS work (the large-text editor has none, `editors/sheet.ts:24-31`) |
| Item highlights (Amazon, if the product-type schema has `title_differentiation`) | hidden | edit | AO / pin (GUESS) | with Publish | cap 125; only valid when Title ≤ 75 |
| Price | on | edit (price right) | Amazon: AO (live listing → saved, waits for Publish; still-draft → PD). Others: PD (needs the listing version) | Amazon: with Publish. Others: PRICE_UPDATE Q30 | "Follows base price" (+x % rule) grey, or "Own price"; "waits for Publish" mark; refused outside min/max |
| Sale (Amazon: price + start + end = one write) | on (Amazon) | edit | AO, both dates required | with Publish | "€39.90 · 1–15 Dec"; eBay/Shopify/Etsy have no sale column on the sheet → Later |
| Qty (mode · number) | on | edit | MX (`stock_mode`/`stock_qty`, `studio-stock.ts:41`) | QUANTITY_UPDATE Q30; Amazon EU writes the whole EU group | "Follows stock · 12" / "Fixed · 5"; refused on an Amazon-managed offer with the reason |
| Buffer | hidden | edit | MX `stock_buffer` | QUANTITY_UPDATE Q30 | number |
| FBA (Amazon only) | on | **locked** | none | never | as 3.1 |
| Listing status | on | edit (staged) | PA | with Publish | Active · Inactive · Ended + staged mark |
| Readiness (this channel · market) | on | read | — | — | pill / "Not listed yet" |
| Min / Max seller price (Amazon) | hidden | edit | AO | with Publish | warns when Price is outside |
| Base price (for reference) | hidden | read | — | — | money |
| B2B price · Quantity discounts (Amazon) | hidden | read (set on the studio Matrix; bulk = Later) | — | — | as `studio-stock.ts:16-18` |
| ASIN / Item ID / Listing ID · Channel SKU · Fulfilment · Last publish | hidden | **read** | — | — | text |

Rows **not listed** on this channel · market: every cell read-only, hatched, tooltip "Not listed on Amazon · IT. Use
Publish… to start listings." No draft is created by typing on this page (a channel write would create one in the same
transaction, `bulk-edit.service.ts:2155-2200`) — decision §10.6.

### 3.3 Customise and views
- Customise = DS `PreferencesModal` via `columnStateToPrefs` / `prefsToColumnState`, also in every header menu
  (`columnDialog`). Groups = sheet groups (Identity, Content, Pricing, Inventory, Listing).
- Views = `useGridState` + `GridViewsMenu` in "Columns ▾"; surfaces `bulk-operations:master`, `bulk-operations:<CHANNEL>`.
  A saved view keeps columns, widths, sort, row height, open/closed families **and the filters** (page state) — GUESS: the
  studio's views keep columns only; one menu, one question ("which view").

## 4. Bulk actions (on ticked rows, or on a selected cell range)

### 4.1 The actions
| Action | Opened from | Scope | Window | Door | Notes |
|---|---|---|---|---|---|
| Set a value | fill handle · paste (also with a header row, `headerPaste.ts`) · header "Set every row…" · "Edit…" › Set to | both | none for grid ops (save at once); Edit shows Now → New | the column's door (§3) | one operation = one request = one undo step |
| Raise / Lower by % or amount | "Edit…" › Base price / Price | Shared / channel | studio Matrix bulk **Edit** dialog | grid writer (BS / AO / PD) | modes exist (`matrix/bulk/fields.ts` MODES `raise`/`lower`, units percent·money) |
| Round to .99 / .90 / .00 | "Edit…" › "Then round to" (under Set / Raise / Lower) | price fields | same dialog | grid writer | **new** mode (today only cents, `fields.ts:596`) |
| Follow base price again | "Edit…" › Price › "Use base price"; or cell/range "Reset to inherited" | channel | dialog / none | PD / AO reset | exists (`fields.ts` `follow-base`) |
| Sale set / remove | "Edit…" › Sale | Amazon | dialog | AO | both dates required |
| Quantity follow / fixed · Buffer | "Edit…" › Quantity / Buffer | channel | dialog | MX | refused on FBA offers |
| Status / Brand / Listing status | "Edit…" › Status · Brand (Shared) · Listing status (channel) | both | dialog | BS / PA | Status and Brand = **new** dialog fields (grid writer) |
| Find and replace in titles | toolbar bulk button | both (Title columns of the scope; languages on screen) | **new DS panel** (`packages/ui/src/grid/toolbars`), preview in DS `ReviewChangesModal` (old → new per cell, over-cap lines flagged) | BS content / pin | match case, whole word; ticked rows or the whole page |
| Apply formula | ⋯ "Apply formula to ticked products…" | both | studio `FormulaBulkDialog` (preview, once or linked, undo) | `/api/pim/formulas/bulk/*` (1–1,000 products) | GUESS risk: history files under the first family (`formula-bulk.service.ts:87-89`) |
| Publish | "Publish…" (channel scope) | channel | `ProductsPublishDialog` (many products: pick markets → check → counted send; "New listings start as") | publish | sends waiting Amazon prices/sales, pinned titles, staged statuses; starts listings for not-listed rows |
| Copy price from another market | — | — | — | — | studio has it (Matrix verb `copy`), **Later** here (needs the other market's prices; §10.1) |

### 4.2 The window — pick: the studio Matrix bulk **Edit** dialog (`matrix/bulk/BulkEditDialog.tsx`), lifted to one
shared app place and fed rows from many families. Not a new ReviewChangesModal flow: it already shows the rows Now,
then Now → New, skipped lines by reason, a counted held Apply, Done + Undo, and a phone layout. On this page its runner
writes through the **grid writer** (same doors as the cells, D1) — so Amazon prices wait for Publish in both places.
Fields offered: Shared → Base price, Status, Brand. Channel → Price, Sale (Amazon), Quantity, Buffer, Listing status.
Never: Fulfilment, B2B, Stock sync, Sells from, Case size, Stock source.

### 4.3 Held, partial, caps
- Held order (Inbox rule): no permission ("You need 'Price edit' to change prices") → nothing ticked ("Tick rows first")
  → none can take it (first reason + SKU, "(and 2 other reasons)").
- Partial: "Set 9 of 12"; left-out rows grouped: "3 stay as they are: 2 × follow a formula · 1 × not listed here".
- Caps: actions reach **loaded rows only** (this page, ≤ 100 families); one operation is split by the client at 2,000
  units / 10,000 cells per request (`bulkOperation.ts`); formulas ≤ 1,000 products; MX ≤ 500 cells per family call.
- Toast repeats the server's counts ("Saved 412 cells on 48 products · 3 refused").

### 4.4 Big-run confirm and undo
- Confirm (`useActionConfirm`) before ONE operation that changes > 200 products, or changes Base price / Title on Shared
  when ≥ 100 live listings follow: "Change the base price of 240 products? 1,180 live listings on 9 markets follow it and
  get the new price in about 30 seconds." → "Change 240 prices" · "Cancel". GUESS: per-row following-live-listing
  counts come in the read.
- Undo: ⌘Z / ⌘⇧Z = one operation (sheet undo, `sheetUndo.ts`), and the Edit dialog's Done → "Undo". Within 30 s the
  channel send is stopped (GUESS, §2.8). The stack resets on page change, scope change and reload — footer: "Undo covers
  this page. History keeps every change." After that: History › Edits (put back = Later).

## 5. Pop-ups (none is a page)
1. **Edit…** — lifted Matrix bulk Edit (Modal, two panes; phone = one column).
2. **Find and replace** — new DS panel + `ReviewChangesModal` preview → Apply (one operation).
3. **Apply formula** — `FormulaBulkDialog`.
4. **Publish…** — `ProductsPublishDialog` (`products/_publication/dialog`).
5. **Customise columns** — `PreferencesModal`.
6. **Cell details** — the studio's `CellDetailsDialog` (Modal "Price: GALE-M", value, where it comes from, one action),
   from the cell menu / Shift+F10 / ⋯.
7. **Product activity** — DS `DetailModal` (J/K walks the rows, "3 of 48") with the product's recent events
   (`GET /api/products/:id/events`) — the old Matrix's audit drawer (`catalog/matrix/_shared/AuditDrawer.tsx`), kept.
8. **Big-run confirm** — `useActionConfirm` (§4.4).
9. **Set every row… / Clear or Reset** — studio `SheetControlDialogs`. **Discard saved changes…** — studio confirm.
- Record drawer: **not reused.** `StudioDock` portals into the studio frame's dock track and reads `useStudioRecord`
  (`drawer/StudioDock.tsx:1-40`). Instead: Enter / "Open in the studio" on the product cell opens that product's studio
  sheet on the same scope (same tab; Back returns, the URL holds the page state).

## 6. States
| State | What shows |
|---|---|
| Loading | `loading.tsx`: Skeleton header, scope bar, filter bar, grid rows; subtitle "Loading…". Re-read: rows stay under the grid's loading veil, footer stays (`reloading`). |
| Read failed | danger Banner + "Try again"; grid body = studio `SheetLoadError` (`sheet/SheetLoadError.tsx:7`); tiles "—"; never zeros. |
| Empty, filtered | "No products match these filters" + "Clear filters". |
| Empty, nothing | Shared: "No products yet" + "Products list" / "Import a file". Channel: "Nothing is listed on Amazon · IT yet" + "Show products not listed here". |
| No edit right | sheet read-only; cells say "You need 'Edit products' to change this"; bulk buttons held. |
| No price / cost right | price columns read-only, held reason; Edit price fields held; Cost not offered without `financials.costs.view`. |
| No page right | global `PageGuard` (403). |
| Offline / refused / conflict | footer: offline note; "3 refused · Show these rows" + "Send again"; a 409 keeps the typed value with its refused mark and re-reads quietly (studio). |
| Account needs reconnecting | that scope item held with the reason; on the scope, a warning Banner. |
| Run larger than a page | info Banner (§2.4); actions count only loaded rows; "Select all 340 matching" = Later. |
| Save in flight | pager and scope switch held "Wait for the save to finish". |

## 7. Phone (≤ 760 px) and keyboard
- Phone = **the same sheet** (no cards; the Owner wants the studio grid). Product column unpins below 640 px
  (`sheet/useNarrowSheet.ts:9`); footer's wide parts leave (`GridSheet.tsx:151-154`); toolbar folds into ⋯
  (`useToolbarOverflow`); FilterBar folds to a "Filters" button; tiles wrap 2 per row; sub-sidebar is a drawer
  (< 1024 px); Edit dialog uses its phone layout. Check at 390 px, light + dark.
- Keyboard = the studio's (`GridSheet.tsx:81-127` + `useSheetControl.tsx:1-16`): click selects · type/F2/Enter edits
  with the value intact · Enter commits and moves down · Tab right · Esc reverts · Shift+arrows range · fill handle ·
  ⌘C/⌘X/⌘V (header paste) · ⌘Z/⌘⇧Z · Delete asks "Clear" or "Reset to inherited" · Shift+F10 cell menu ·
  Enter on the product cell opens it in the studio. Key hints only in the footer's one "?" note.

## 8. Sub-pages (same frame: PageHeader with crumbs + menu button → content)

### 8.1 History `/bulk-operations/history` — day one (page is mostly DS already, `history/HistoryClient.tsx`)
1. PageHeader: "History", subtitle "Bulk runs, sheet edits and what is scheduled", auto-refresh Pill (today's refresh, `HistoryClient.tsx:622-634`).
2. DS `Tabs`: **Runs** · **Edits** · **Scheduled**.
3. Runs (`BulkActionJob`, `GET /api/bulk-operations/history`): FilterBar (status All · Running · Completed · Partial ·
   Failed · Cancelled; type; who; date) → grid in `GridCard` (name, type, who, started, progress = `JobProgress` live
   via `GET /:id/events`, done · failed · skipped, status) → row = `DetailModal`: items (SKU, status, before → after per
   field with `ChangeValue`, message, duration) + actions "Retry failed" (`POST /:id/retry-failed` then `/process`),
   "Roll back" (`bulk.rollback`; PRICING/INVENTORY/STATUS/ATTRIBUTE only, else held "This kind of run cannot be rolled
   back"; a rollback run itself is not rollbackable; confirm lists what changes — STATUS rollback warns it can revive
   ended listings, `docs/audits/2026-09-13-presence/audit-full.md:4405`, GUESS whether fixed), **"Cancel"** for a running
   job (unused `POST /:id/cancel`, wired here — the one idea worth keeping from `/dashboard/bulk-actions`).
4. Edits (`BulkOperation` = every sheet save from this page, the studio, Matrix verbs, imports): grid (when, who, where
   "Shared product" / "Amazon · IT", products, cells, result, from) → `DetailModal` with before → after grouped by
   product. Needs a new list read (none exists; GUESS `GET /api/bulk-operations/edits`). "Put back" = Later.
5. Scheduled (`ScheduledBulkAction`, was `/schedules`): grid (name, action, cadence in words, next run, last run → Runs
   `?jobId=`, runs, on/off) + Pause/Resume (`PATCH /:id/enabled`), Delete (confirm). No create form exists; empty state
   says "Automation rules make schedules." Drop "Run due now" (`POST /tick`: the cron runs it, `runtime/scheduler.ts:28`).
6. Swap legacy `PageHeader` + `useConfirm` (`history/page.tsx:1`, `HistoryClient.tsx:23`) for DS.

### 8.2 Exports `/bulk-operations/exports` — day one (today legacy kit + Tailwind + raw tables)
1. PageHeader: "Exports", subtitle "Files of products, listings and stock", action "New export" (primary).
2. Tabs **Recent** · **Scheduled**.
3. Recent: grid (name, what, format, rows, made by, when, status) → row actions "Download", "Delete" (confirm).
   "New export" = `Modal` + `Stepper`: What (Products · Listings · Stock · Catalogue workbook — `export-wizard.service.ts:70`)
   → Columns → Which rows (filters) → Format (CSV · XLSX · JSON · PDF; workbook only for Catalogue) → Name → "Start
   export" (`POST /api/export-jobs`). Needs `products.export` (held otherwise).
4. Scheduled: grid (name, cadence, delivery e-mail / webhook, next run, last run, on/off) + "New scheduled export" (same
   steps + cadence + delivery), Pause/Resume, Delete (`/api/scheduled-exports`). Drop "Run due now" (cron).

### 8.3 Automation `/bulk-operations/automation` — **Later** (1,072-line legacy page; DS has `RuleBuilder` / `Builder`)
- Until then: old page live by URL + palette; the History warning Banner links to it when approvals wait.
- Later sections: PageHeader → Tabs **Rules** · **Runs** · **Waiting for approval** → Rules grid (on/off, trigger, last
  run, runs, daily cap) → rule editor page (DS Builder: trigger → conditions → actions, daily cap, "Try it" dry run) →
  Runs grid → Approvals grid with Approve / Reject (bulk). Note: `/products/automation` ("Listing automation") is a
  second automation page — decide one home then.

### 8.4 Folded or dropped
- `/catalog/matrix` → main page: brand / price / status edits (§3.1), stock filter (§2.5), audit drawer (§5.7), saved
  views (§3.3), CSV export (⋯). Its **Stock edit is dropped**: it writes the stale `totalStock`, which lands on IT-MAIN
  only (`stock-movement.service.ts:458-462`). Its saved views (surface `catalog-matrix`) are not carried (other columns).
- `/dashboard/bulk-actions` → delete (dead); only "Cancel a running job" survives (§8.1).
- `BulkOpsTemplate` API (`/api/bulk-ops/templates`, no web caller) → drop, saved views replace it.
- `/bulk-operations/components/*`, `lib/*` (find-replace, conditional format, multi-sort) stay where the flat-file grid
  imports them; not used by the new page.

## 9. Later (one line each, why)
- Markets side by side — D1: not now.
- "Select all N matching" beyond the page — needs a background job with preview + rollback (`BulkActionJob` + the unused
  `preview` / `check-conflicts` / `events` / `cancel` endpoints).
- Copy price from another market — needs that market's prices or a server verb (§10.1).
- Scheduled change with auto-revert — `ScheduledProductChange` is per product, no bulk route.
- B2B price + quantity discounts — Matrix business door; Amazon only.
- Sale on eBay / Shopify / Etsy — no sheet column today (Matrix door only).
- Stock edits per warehouse (`/api/stock/adjust-locations`, ≤ 500) and stock sync hold / release / push.
- Alias listings on channel scope — the studio's alias picker is per family.
- Per-cell edit history — the studio's field history lives in its drawer.
- History "Put back" for a whole edit — no revert exists for `BulkOperation`.
- Typing counter inside the title editor — the DS large-text editor has none.
- Server sort across pages.
- Flat-file powers: replicate to markets, pull with diff, Amazon feed submit — rebuilt here, never via the old pages
  (file import already lives in Catalog transfer).
- Long text (bullets, description, keywords) — review gate per language.
- AI bulk (translate / SEO / alt text) — the old modal is broken (400, `AIBulkModal.tsx:77-83`).
- Automation DS rebuild (§8.3); saved job recipes (`BulkActionTemplate`); retire `/command-matrix`.
- Channel ETA / quota view for big pushes (Amazon 5/s, Etsy daily quota); overwrite warnings (Automate Pricing, Build
  International Listings).

## 10. Decisions I could not make (2 options, my pick first)
1. **Bulk price door on channel scope** — (A) grid writer = the sheet's doors: Amazon prices wait for Publish, same as the
   cell; copy-from-market Later · (B) Matrix verbs: Amazon live in 30 s, copy-from works, 24 h revert, but the cell and
   the dialog then behave differently. **Pick A** (D1).
2. **Families open or closed by default** — (A) open (studio parity; fill/paste reach what you see) · (B) closed
   (parents first, shorter). **Pick A**, with Collapse all in ⋯.
3. **Schedules** — (A) a "Scheduled" tab in History (past + upcoming in one place, one page less) · (B) its own page.
   **Pick A.**
4. **Automation** — (A) Later, old page by URL, History banner for waiting approvals · (B) DS rebuild day one. **Pick A.**
5. **Brand on Shared scope** — (A) editable day one (D3 needs it to retire the Matrix) · (B) read-only first
   (research §3). **Pick A.**
6. **Not-listed rows on channel scope** — (A) read-only, start listings through Publish… · (B) typing creates a draft
   listing, as in the studio. **Pick A** (a paste could create hundreds of drafts).
7. **Scope word** — (A) "Shared product" (the studio's word) · (B) "Master". **Pick A.**
8. **Saved views** — (A) keep columns + filters (one menu) · (B) columns only, filters in the URL (studio). **Pick A.**

## 11. What this tree assumes from the data / API helper (to check, not decided here)
- One paged multi-family read (studio sheet shape + compact wire) per scope: page of families, server search/filters,
  `columns=` allow-list, counts for subtitle and tiles, own-warehouse stock sum, FBA units, per-row following-live-listing
  count, Amazon offer + sale cells, channel stock cells (today one Matrix read per family).
- A multi-family Matrix write for Qty / Buffer (today `PATCH …/studio/matrix` is one family, 500 cells).
- bulk-save answer carries the queued-send count; undo inside 30 s supersedes the held send.
- A list read over `BulkOperation` for History › Edits.
- Close the fulfilment hole (`fulfillmentChannel` in PB, `fulfillmentMethod` in bulk-set-field) and the cost check in
  bulk-set-field in the same build (research §7.4, §7.8).
