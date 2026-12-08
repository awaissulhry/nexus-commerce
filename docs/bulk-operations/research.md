# Bulk Operations page — research (phase 1 of 3), 2026-12-08

**Ask (Owner, 12-08):** Products › Bulk Operations becomes THE SAME grid as the Product Edit Studio, limited to a few
columns (title, prices, …), showing MANY products, to see the broad picture and change things in bulk. Format = the
Reviews rebuild (tree → design → build). Build runs in separate sessions the Owner starts. **Everything on the NEW Nexus
design system (`packages/ui`, imported as `@/design-system/*`), at all costs.**

Sources (helper notes, path:line evidence inside): `research/01-current-map.md`, `02-studio-grid.md`,
`03-data-and-save.md`, `04-ds-recipe.md`, `05-competitors-and-channel-limits.md`. Code read at origin/main `2b0054b320`
(study tree `/private/tmp/bulkops-study`).

## Summary
- Today the nav item **opens the old Amazon/eBay flat-file editors** (`apps/web/src/app/bulk-operations/page.tsx:13-16`).
  The Owner bans that path. The page must be replaced.
- The studio grid = one renderer (`ProductSheetSurface`) + a scope **adapter** (master / channel). Its engine
  (`NexusGrid`, `GridSheet`, `SheetWriter`, editors, Customise, views) is already DS. The surface, toolbar, undo, paste
  and bulk send are **app code tied to one family**, and so is the read.
- **Writes already work for many products** (`POST /api/products/bulk-save`: 2,000 units / 10,000 cells, one
  transaction, keyed by product id + version). Only the read and the surface are one-family.
- Best reuse (helper pick, lead agrees): **move the generic sheet parts into `packages/ui/src/grid`**, then add a third
  **"catalogue" adapter** on the same surface + **one paged multi-family read** on the API. Both pages then import the
  exact same component (Owner rule: shared = exactly the same).
- A catalogue-wide read already exists (`GET /api/products/sheet`, ≤ 200 families a page, one market, no N+1), used only
  by the grid lab. It lacks sale, B2B, rule %, stock mode, FBA and the per-listing title.
- No person's studio write asks for approval; it saves at once, with version checks. Price and shared-title changes go to
  the channels after a **30 s hold** (undo window).

## 1. What exists today (keep / move / retire)
| Thing | State | Plan hint |
|---|---|---|
| `/bulk-operations` | hosts the old flat-file clients; default Amazon · IT · OUTERWEAR | **replace** with the new grid |
| `/bulk-operations/history` | live, mostly DS (legacy PageHeader + confirm); lists `BulkActionJob` only | keep; finish DS; maybe also list `BulkOperation` |
| `/bulk-operations/exports`, `/schedules`, `/automation` | live, legacy UI, no nav entry | keep behaviour; DS rebuild later (decide home) |
| `/bulk-operations/imports` | redirect to `/products/catalog-transfer?tab=sources` | keep as redirect |
| `/dashboard/bulk-actions` | dead (calls `/bulk-actions` without `/api`, fake rollback) | retire |
| `/catalog/matrix` (nav "Matrix") | multi-product grid: brand, stock, price, status + bulk apply; hand-made TanStack table, legacy kit | closest to the ask; fold into the new page, then decide its nav row |
| `/command-matrix` | hidden, admin, hand-made | out of scope |
| `products/_sheet/MasterSheet.tsx` | multi-family AG sheet, grid lab only; Owner queue item 26 says retire | do **not** reuse (a second copy) |
| Studio Matrix tab | per family: price/sale/B2B/qty/buffer per channel × market; DS grid; bulk Edit dialog with Now → New preview | its bulk Edit is the model for "Adjust prices" |
| Command palette | 2 entries point "upload/CSV" at `/bulk-operations`; 5 `nexus:bulk-operations:*` events with no listener | relabel / wire to the new page |
| Back ends | (A) async `BulkActionJob` (11 types, rollback, SSE) — no UI creates price/stock jobs now; (B) sync `bulk-save` (the studio's door) | grid saves through (B) |
Permission: page `pages.bulkOperations` (`nav-permissions.ts:42`); writes need `products.edit`, prices
`products.price.edit`, cost `pricing.costs.edit`.

## 2. The studio grid and how to reuse it
- Tree: `studio/page.tsx` → StudioLoader → StudioStateProvider (ONE product) → ProductSheet (picks adapter) →
  `ProductSheetSurface` → DS `GridSheet` + `NexusGrid` + `SHEET_GRID_OPTIONS`; toolbar `SheetToolbar` (app);
  Customise = DS `PreferencesModal`; drawer `StudioDock` (app).
- One-family wiring (12 web places + the API read): route `[id]`, StudioStateProvider, the surface calling
  `useStudioScope()` / `useViewChips()` + mounting `StudioDock`, `masterSheetUrl(productId)`, family verbs, new rows,
  formula history, workbook transfer, client-only search (`02-studio-grid.md` §5).
- Bulk powers already there: range select, fill handle, copy/paste/cut, header paste, one operation = one request = one
  undo step, set every row, reset to inherited, cell formulas, "Apply formula to selected products" (1–1,000),
  Customise, saved views, CSV export, full keyboard model. **Missing: find & replace** (only the old flat-file one).
- Move to DS (each must drop `../contracts`, `@/lib`, `/api/products` imports — `check-ds-self-contained.mjs`):
  the surface + model, `SheetToolbar`, footer note, save-status store, `sheetUndo`, `headerPaste`, the batching core of
  `bulkOperation.ts` (post injected), generic parts of sheet control / columns / views / geometry.
- Stays app (one shared place, never copied): `buildMasterColumns` / `columnRules`, app editors, `masterWrite`,
  `useMasterSheet` (read URL as a parameter), StudioStateProvider, drawer, publish actions, family verbs.
- New DS powers the bulk page needs: find & replace, family pager / load more inside `GridSheet`, server search mode,
  collapse/expand all families.
- Performance: client-side row model (fill/paste need loaded rows); a page of 50–100 families (~500–2,000 rows × ~10
  columns) is light; the cost is the read (studio read 110 ms–3 s per family) → one batched read, never N calls.

## 3. Columns: where each value lives and how it saves
| Column | Lives in | Save door | Goes to channels | Bulk grid |
|---|---|---|---|---|
| Image, SKU, name | `ProductImage`, `Product.sku/name` | — / `bulk-save` (name) | name = shared title (below) | image + SKU read-only |
| Master title (per language) | `Product.name` (source, `it`) / `ProductTranslation.name` | `bulk-save` content tiers | CONTENT_UPDATE after 30 s to Amazon/eBay/Shopify listings that show shared text (not Etsy: on Publish) | **edit** |
| Listing title per channel × market | `ChannelListingTranslation.name` (pin) | `bulk-save` tier `pin` (needs a listing, else 409) | nothing queued; on Publish | edit in channel scope |
| Master price | `Product.basePrice` | `bulk-save` → `masterPriceService.update` | PRICE_UPDATE after 30 s to every following listing (refused: other currency, outside min/max) | **edit** |
| Listing price per channel × market | `ChannelListing.price` + `followMasterPrice` | price door (`writeChannelPrices`); **Amazon on the sheet = offer draft until Publish; Matrix = live** | pin → PRICE_UPDATE 30 s; `null` = follow master again | edit (one door to pick) |
| Sale price + window | `ChannelListing.salePrice` + raw-SQL window | Matrix price door (needs both dates) | with PRICE_UPDATE | edit (Matrix door) |
| B2B price / tiers | `ChannelListing.business*` | Matrix business door | BUSINESS_PRICE_UPDATE | later |
| Cost, min, max | `Product.costPrice/minPrice/maxPrice` | `bulk-save` (cost needs `pricing.costs.edit`; stripped on read without it) | never sent; min/max REFUSE out-of-range prices | edit (permission-held) |
| Status | `Product.status` | `bulk-save` / `bulk-status` | Nexus only (channel state = Publish) | edit |
| Stock (own warehouses) | `StockLevel` per WAREHOUSE | `POST /api/stock/adjust-locations` (≤ 500) | QUANTITY_UPDATE to following listings | read (edit later) — `totalStock` is stale, lands on IT-MAIN only |
| FBA quantity | `FbaInventoryDetail` / `AMAZON-EU-FBA` | **none — refused in 4 places** | never | **locked column** (Owner rule) |
| Brand, GTIN/EAN | `Product.brand/gtin/ean` | `bulk-save` (barcode duplicates only warn) | not queued; Publish | read-only first |
| Never bulk-write | fulfilment (FBA/FBM — writable today via PB `fulfillmentChannel` and `bulk-set-field`: a hole), SKU, product type, variation theme, ASIN/Item ID, channel status | — | — | read-only or absent |
| Out of scope | bullets, description, keywords (long text, review gate) | — | — | not on this page |

## 4. Design system recipe (new DS only)
- Shape (Reviews Inbox order): `PageHeader` (crumbs "Products › Bulk operations", title, count subtitle, actions) →
  optional `MetricStrip` → `Banner`s → `FilterBar` + `TokenChip`s → grid host → `PreferencesModal` → bulk window.
- Grid host: `GridSheet` + `SHEET_GRID_OPTIONS` + `fill` (the studio's; bounded, scrolls inside) — vs `GridCard`
  (page scrolls; Owner rule for the Products list, PN.6/PN.9). **Conflict → Owner decision.**
- Toolbar: count · search ⇄ bulk buttons + Clear while rows are ticked (`GridSelectionActions`) · density · Customise ·
  Views (`useGridState` + `GridViewsMenu`, surface `bulk-operations`).
- Before → after: `ReviewChangesModal` / `ChangeValue`; long run: `JobProgress`; risky run: `useActionConfirm`;
  unsaved bar: `EditModeBar`.
- Held, never disabled (`Button heldReason`); partial reach counted in the label ("Set 9 of 12"); left-out rows grouped
  by reason; toast uses the server's counts. States: Skeleton loading; failed read = danger Banner + Try again (never
  zeros); empty says why.
- Nav: keep the "Bulk Operations" rail child under Products (no Products sub-sidebar exists). Frame: app rail + page
  owns its padding (Reviews way, add to `subheaderShell` in `AppShell.tsx:99`). Add `/bulk-operations` to
  `workspaceSwitchPath`.
- DS gaps: Breadcrumbs (two hand copies exist), find & replace, a "job running" strip for long jobs.
- Siblings `/catalog/matrix` and today's `/bulk-operations` are legacy; `/products` is mostly DS with old bits — copy
  parts, never their chrome. Full tick list: `research/04-ds-recipe.md` §6 (becomes each lane's checklist).

## 5. What the best tools do
- Order of steps in the best tools: filter → select → stage → **preview old → new** → apply as a job → history with
  **undo**. Native Shopify/Amazon/eBay editors have no preview and no undo; Shopify apps (Ablestar) do.
- Table stakes: filter + "select all N matching", pick columns, inline edit + fill + Excel paste, set / adjust by % or
  amount, round to .99/.90, find & replace in titles, validate per channel before sending, per-row results, include
  variants with a parent.
- Differentiators: per-channel × market preview before Apply; one-click undo of a whole run; scheduled change with
  auto-revert; markets side by side with follow vs override per cell; live title counters per channel; guard warnings
  in the grid (Amazon min/max, other tools that overwrite); edit history per cell.

## 6. Channel limits a bulk push must respect
| Channel | Batch | Rate | Title |
|---|---|---|---|
| Amazon EU | 1 SKU per patch, all EU markets in one call; feed above ~1,500 items (25k items, 10 MB, ≤ 8 h) | 5 req/s per seller (our gateway bucket 10 burst / 5 per s) | **75 + 125 "Item Highlights" since 27 Jul 2026** (non-media; EU scope and rejection unconfirmed); 200 total |
| eBay | `bulkUpdatePriceQuantity` 25 SKUs; Trading 4 | 2M/day Inventory, 5k/day Trading | 80; locked after first sale on multi-qty |
| Shopify | 1 product per call, all-or-nothing | 100–2,000 points/s by plan | 255 (3rd-party) |
| Etsy | 1 listing, read + PUT whole inventory | low daily quota, not public | 140 |
Amazon min/max seller price outside range can suppress the offer. "Accepted" ≠ applied (feeds finish hours later).

## 7. Risks
1. A bulk master-price or shared-title change = thousands of queued channel calls (30 s hold, then the gateway).
2. A channel-scope write on a product with no listing there **creates a draft listing** in the same transaction.
3. Amazon price has two doors (sheet = draft until Publish; Matrix = live). The page must use one and say which.
4. Fulfilment is bulk-writable today (PB `fulfillmentChannel`, `bulk-set-field` `fulfillmentMethod`) — an FBA→FBM flip
   risk. Keep read-only; close the hole in the same build.
5. Moving the sheet surface into the DS touches every studio scope (master, channel, Matrix toolbar) — own PRs first,
   studio checked in a browser on both scopes after.
6. Read speed at 50+ families is unmeasured.
7. Undo across pages (rows no longer loaded) has no rule yet; formula-batch history files under the first family.
8. `bulk-set-field` writes cost without the cost permission check (gap).

## 8. Facts the lead checked (not only the helpers)
`bulk-operations/page.tsx:13-16` imports the two flat-file clients · `packages/ui/src/grid/hosts/GridSheet.tsx` and
`GridCard.tsx` exist · `GET /products/sheet?market&page&limit…` documented at `products-sheet.routes.ts:14` ·
`ProductSheetSurface.tsx:8,20-21,80` imports `useStudioScope`/`useViewChips` and mounts `StudioDock` · nav rows
`app-nav.ts:121` (Matrix) and `:128` (Bulk Operations) · studio Matrix bulk folder `_studio/matrix/bulk/` exists.

## 9. Owner decisions (12-08, after research)
- **D1 views = like the studio:** one scope at a time — Master (master title, master price…) or one channel × market
  (that listing's title, price…). Same grid, same saving doors as the studio sheet. (Markets side by side: not now.)
- **D2 host = GridSheet:** the grid scrolls inside its box, exactly like the studio (page header/filters stay on screen).
- **D3 retire `/catalog/matrix`** once the new page covers brand / price / stock / status: nav row removed, old link
  redirects to Bulk Operations.

## 10. Open questions left (plan.md decides with a recommended pick)
1. **Prices:** one scope at a time like the studio (Master, or one channel × market), or all markets side by side?
2. **Grid host:** studio sheet (scrolls inside) or page scroll like the Products list?
3. Amazon listing price: draft-until-Publish (sheet door) or live (Matrix door)? (Follows from 1.)
4. `/catalog/matrix`: retire into the new page (redirect) once it covers brand/price/stock/status?
5. Rows: parents + variants (tree) open or closed by default; page size in families.
6. Home of History / Exports / Schedules / Automation (links from the new page vs elsewhere); should sheet saves
   (`BulkOperation`) show in History?
7. Day-one scope of flat-file powers (replicate to market, pull diff, file import) — or later.
8. Phone: the sheet on a phone, or cards like Reviews Inbox?
