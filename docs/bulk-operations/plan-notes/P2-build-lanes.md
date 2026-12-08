# P2: Bulk Operations build plan: PRs, lanes, order, contracts, checks (2026-12-08)

Planning helper P2. Inputs: `../research.md` (§9 = Owner D1–D3), `../research/01–05`, the coordinator's 12-08 add-on (area
with a pinned sub-sidebar plus sub-page rebuilds). Code read at origin/main `2b0054b320` (`/private/tmp/bulkops-study`). Paths are
from the repo root. web = `apps/web/src/`, api = `apps/api/src/`, ui = `packages/ui/src/`, S = `apps/web/src/app/products/[id]/edit/_studio/`,
B = `apps/web/src/app/bulk-operations/`. **GUESS** = not proven in code.

## 0. In five lines
1. One grid. ui gets **`SheetSurface`**, the studio's `ProductSheetSurface` lifted out of the studio contexts. The studio (master and
   channel adapters) and Bulk operations (a third adapter, **catalogue**) render it, together with the same toolbar, undo, paste,
   writer and doors.
2. One new read, **`GET /api/products/studio/sheet`**: many families, the same `StudioSheet` rows and compact wire, paged by family.
   It is the studio read refactored to take `rootIds[]`, not a second read.
3. **18 small PRs in 9 lanes**, with at most 4 lanes at once. The ui moves come first and leave the studio unchanged. The API and safety
   lanes and the area shell run in parallel with them. The page waits for those three. Retiring the old pages comes last.
4. Bulk operations becomes an **area**: the DS pinned sub-sidebar (Reviews pattern), with the sheet, History, Exports, Schedules,
   Automation and Imports (a link). Each sub-page is rebuilt in its own lane and folder.
5. No migration in any PR. CI is off, so every PR body carries its checks table (type · command · result).

## 1. Architecture
- **DS sheet surface**: `ui/grid/sheet/SheetSurface.tsx` with `SheetSurfaceModel<Row, Page>` (exported from `@/design-system/grid`).
  Its model is today's `ProductSheetModel` (`S/sheet/productSheetModel.ts:19-56`) with the 3 studio bindings turned into props:
  | Today (studio-only) | Becomes (model field, the host fills it) |
  |---|---|
  | `useViewChips()` (`ProductSheetSurface.tsx:20`, throws outside the provider, `S/contracts.tsx:260-263`) | `chips: { list: readonly ViewChip[]; activeId: string \| null; onToggle(id: string \| null): void }` |
  | `useStudioScope().locales` (`:21, :98`) | `languagesView: boolean` |
  | `<StudioDock {...model.drawer}/>` (`:7, :80`) | `drawer: ReactNode \| null` (studio passes `<StudioDock/>`; Bulk ops passes `null`) |
  | `footerNote: SheetFooterNoteProps` → `<SheetFooterNote/>` (`:122`) | `footerNote: ReactNode`. `SheetFooterNote` stays app (workspace `Link`, `useStudioDiscovery`; `scripts/check-presence-vocabulary.mjs:82` reads its path) and both hosts render it |
  Later PRs add `pager?`, `searchMode`, family open/close (DS-4) and `findReplace?: { apply(changes) }` (DS-5).
- **Three adapters, one surface:** `useMasterSheetAdapter` and `useChannelSheetAdapter` stay where they are. **`useCatalogueSheetAdapter`** is new
  (B/_sheet/) and handles scope = master OR one channel × market (D1). It composes the same shared functions the studio adapters use:
  `buildSheetColumns(scope)`, `useSheetColumns`, `useSheetUndo`, `useSheetControl`, `useHeaderPaste`, `useSheetSaveStatus`,
  `commitMasterRow` / `commitChannelRow`, `runBulkOperation` → `POST /api/products/bulk-save`. There is no mode flag inside any shared part
  (Option A, `research/02` §9).
- **Where the shared app-domain parts live:** they stay in **`S/sheet/**`**: column factory and rules, app editors, `masterWrite`, `useMasterSheet`,
  `useChannelSheet`, `useSheetControl`/`sheetReset` (channel provenance), `SheetFooterNote`, the Matrix `BulkEditDialog`. Bulk ops imports them
  from there. There is precedent: `app/products/_publication/**` imports `_studio` today. Nothing is copied. (Decision 1, §9.)
- **What moves to ui (`ui/grid/sheet/`)**, each part losing its `@/…`, `../contracts` and `/api` imports (`scripts/check-ds-self-contained.mjs`;
  `@nexus/shared` is allowed, it is a dependency in `packages/ui/package.json`):
  DS-1: surface, model, `SheetToolbar`, `SheetLoadError`, `sheetGridStates`, `sheetSaveStatusStore`, `ViewChip` types + `viewChips` helpers,
  `languageChips`, `product-sheet.css` + `.cs-sheet-body` (now in `S/sheet/channel/channel-sheet.css`).
  DS-2: `sheetUndo`, `useSheetUndo`, `headerPaste`, the batching core of `bulkOperation.ts` (`postWithBusyRetry`, `newOperationId`,
  `runBulkOperation`, `nothingSaved`, `operationFence`), `useSheetSaveStatus` + `productSheetRows` (no imports). `directBulkSend`/`postBulkSave`
  (URL + `sendCommand`) stay app.
- **Read:** §2. **Writes:** unchanged. `PATCH /api/products/bulk` + `POST /api/products/bulk-save` are already keyed by product id + version
  (`research/02` §5).

## 2. The many-family read (pick and contract)
**Pick: a new `GET /api/products/studio/sheet`**, served by the studio read refactored to take `rootIds[]`. I rejected extending `GET /api/products/sheet`:
- `/products/sheet` returns the older master-sheet shape (`sheet-rows.service.ts:449-658`). The web adapts it with `adaptLegacy.ts`. It holds master values
  only: no channel-resolved title tier, no per-cell write routing, no Matrix stock cells. It cannot serve D1's channel scope. Using it
  would give Bulk ops a second data path, which is the fork the Owner bans. Its readers (grid lab, studio fallback `useMasterSheet.ts:265`) stay untouched.
- The studio read already produces what the shared column factory and commits expect: provenance, `writeTarget`, `writable`, `canEditPrice`
  and stock cells. Its compact encoders are reused as they are (`product-studio.routes.ts:640-641`).
- Most inner reads are already `IN (familyIds)`: formulas `:1189`, listings `:1214-1225`, mapping `productIds` `:1285`. Only these go from per-root to
  `IN` or a batched call: the family read `:1093`, aliases `:1216`, link groups `:1227`, the media plan `:1368`, stock `attachStudioStock({rootId})` `:2040`
  (= one Matrix read per family today, `studio-stock.ts:7`).

**Files:** `api/services/pim/studio-sheet.service.ts` (refactor, API-1) · new `api/services/pim/studio-catalogue-sheet.service.ts`
(page of roots + read + reference names, API-2) · route in **`api/routes/products-sheet.routes.ts`** (already registered, so `index.ts` is not edited;
the route file gains 0 Prisma calls, `scripts/check-route-prisma-ratchet.mjs`) · `sheet-rows.service.ts:457-495` root paging extracted into
`pageFamilyRoots()`, used by both callers.

**Contract (C2):**
```
GET /api/products/studio/sheet
  market=IT            required (same 400 as the studio route's missingMarket)
  channel=EBAY&accountId=…   optional → channel scope (resolveScope(q), product-studio.routes.ts:615); API-3
  locale=it            optional (market default)
  page=1&limit=25      FAMILIES per page, 1–100; a family is never split
  search=…             matches a family when the root OR a child matches SKU / name / GTIN·EAN (case-insensitive)
  status=ACTIVE|DRAFT|INACTIVE · productTypes=A,B · brands=X,Y   (root fields)
  listed=yes|no        channel scope only: family has / has no listing on this coordinate (API-3)
  rootIds=a,b          ≤200 exact families: read-back after a lost answer; page + filters ignored
  columns=name,basePrice,…   keys wanted; identity + structural always come; unknown keys → meta.droppedKeys
                       also skips whole phases: mapping only for asked channel keys, media plan only if a photo column, stock only if stock keys
  cells=compact&patches=pooled   same encoders as the studio route
200 CatalogueSheet = Omit<StudioSheet,'family'> & {
      families: StudioSheet['family'][]          // page order
      page: { page, limit, families /*total matching*/, rows /*on this page*/ } }
    rows = per family: root, then children (sku asc). meta.tookMs + meta.phases. Headers: Server-Timing studio;dur=…, Cache-Control no-store
400 bad market/page/limit/rootIds>200 · 409 scope_not_available (as the studio) · 500 via sendError
```
- Workspace: only `prisma` from `db.ts`, inside `inDatabaseReadTransaction` + `withCachedSchemas`, as `getStudioSheet` does
  (`studio-sheet.service.ts:1064-1069`). No `new PrismaClient()`. RBAC: GET `/api/products*` → `products.view` (`lib/auth/permissions-manifest.ts:721`),
  so no new row. `canEditPrice` from `permissionCheckerFor(request)(F.productsPriceEdit)`, as `product-studio.routes.ts:629`. Cost stays stripped by the
  financial-field filter (a test proves it on this route).
- **Catalog status:** the studio drops `status` on master scope (`studio-sheet.service.ts:1153`). The catalogue read serves it only when
  `columns=` names it. It saves through the same row writer (`bulk-edit.service.ts:1427`). This is needed for D3.
- Performance budget (GUESS, measured in the PR body): 25 families × ~10 columns on the local DB, master ≤ 1.5 s, channel ≤ 3 s, query count
  flat in the number of families.

## 3. PRs in order
Common rules for every PR: own worktree `git worktree add -b bo/<pr> /private/tmp/bo-<pr> origin/main` (/private/tmp is wiped on restart, so push
early). Stage by name. Conventional commit. PR body = what, why, checks table. Check sets are in §8. "Browser" = local API + local DB +
`NEXT_PUBLIC_API_URL`, only where marked.

| PR | Lane | Title | Owns (edits) | Never touches | Mig | Size |
|---|---|---|---|---|---|---|
| **PR-0** | lead | `docs(bulk-operations): research, plan and build spec` | `docs/bulk-operations/{README.md, research.md, research/01–05, PLAN.md, BUILD-SPEC.md}` | code | no | XS |
| **DS-1** | BO-DS | `refactor(ui): the product sheet's surface and toolbar move into the design system` | new `ui/grid/sheet/{SheetSurface.tsx, sheetSurfaceModel.ts, SheetToolbar.tsx, SheetLoadError.tsx, sheetGridStates.ts, sheetSaveStatusStore.ts, viewChips.ts, languageChips.ts, sheet-surface.css, index.ts, *.vitest.test.ts}`, `ui/grid/index.ts`, catalog entry under `web/app/design-system/_catalog/`, `ui/CHANGELOG.md`; delete the S/sheet originals; ~25 importers (`S/sheet/ProductSheet.tsx`, both adapters, `S/matrix/{MatrixSurface,MatrixToolbar}.tsx`, `S/variants/channel/{ProjectionToolbar,ChannelProjection}.tsx`, `S/variants/family/FamilyVariants.tsx`, `S/viewChips.ts`, `S/types.ts` (re-exports the moved `ViewChip*` types), `S/sheet/channel/channel-sheet.css`); path strings in `scripts/check-editor-open.mjs:221`, `scripts/check-layout-v2.mjs:116` | api, B/**, `SheetFooterNote.tsx`, undo/paste/batching (DS-2) | no | M ≈40 files +1.0k/−0.95k (moves) |
| **DS-2** | BO-DS | `refactor(ui): sheet undo, header paste, operation batching and save status move into the design system` | `ui/grid/sheet/{sheetUndo.ts, useSheetUndo.ts, headerPaste.ts, sheetOperation.ts, useSheetSaveStatus.ts, sheetRows.ts}` + their tests; `S/sheet/bulkOperation.ts` keeps the two senders; ~40 importers; source pin `S/sheet/sheetControl.wiring.vitest.test.ts:78`; `check-editor-open.mjs:231`, `check-layout-v2.mjs:126`. `sheetStamps.ts` moves only if `optionLabel.ts` is pure, else `movedValueOf` is passed in as an option (GUESS) | api, B/** | no | M ≈50 files, mostly import lines |
| **DS-3** | BO-DS | `refactor(studio): the sheet's read address is a parameter` | `S/sheet/master/useMasterSheet.ts`, `S/sheet/channel/useChannelSheet.ts`, `S/sheet/master/types.ts` (`StudioSheet \| CatalogueSheet`), tests | api, B/** | no | S ≈6 files +150 |
| **API-1** | BO-API | `refactor(pim): the studio sheet read takes a list of families` | `api/services/pim/studio-sheet.service.ts`, `studio-stock.ts`, the media-plan helper behind `sheetMediaPlan` (GUESS file), tests | routes, web | no | L ≈6 files +450/−300 (riskiest) |
| **SAFE-1** | BO-SAFE | `fix(products): bulk writes never change fulfilment; bulk-set-field asks for the cost permission` | `api/services/products/bulk-edit.service.ts` (one refusal beside `stock_fba`, `:1062`), `api/routes/products-catalog.routes.ts` (bulk-set-field `:2092-2240`), `api/services/bulk-action/attribute-helpers.ts:24`, `api/services/pim/field-registry.service.ts:125`, tests | `master-field-gate.ts` (its allow-list feeds mapping reads: 9 importers) | no | S ≈8 files +200 |
| **SHELL-1** | BO-SHELL | `feat(ui): pinned area shell and breadcrumbs in the design system; Reviews uses them` | new `ui/patterns/shell/{AreaShell.tsx, Breadcrumbs.tsx, breadcrumbsModel.ts(+test), area-shell.css}`, `ui/patterns/shell/index.ts`, `ui/patterns/index.ts`, catalog entries, `ui/CHANGELOG.md`, `.claude/DS-GAPS.md` (Breadcrumbs line); `web/app/marketing/reviews/_shell/{ReviewsShell.tsx, reviews-shell.module.css, reviews-crumbs.tsx}` adopt it with the DOM unchanged | B/**, grid | no | M ≈14 files +500/−150 |
| **SHELL-2** | BO-SHELL | `feat(bulk-operations): the Bulk operations area with its sub-sidebar` | new `B/layout.tsx`, `B/_shell/{bulk-operations-nav.ts(+test), BulkOperationsShell.tsx, crumbs.ts}`, `B/loading.tsx`; `B/page.tsx` (flat-file host out; DS PageHeader + labelled placeholder "The bulk sheet comes next" with ⛔ KEEP); `web/components/layout/AppShell.tsx:99` (`subheaderShell` += `/bulk-operations`); `web/lib/workspaces/paths.ts:52` (+test) | `B/{components,lib}` (flat-file imports them, `components/flat-file/FlatFileGrid.tsx:20-23`), sub-page folders, `app-nav.ts` | no | S-M ≈10 files +450/−110 |
| **API-2** | BO-API | `feat(products): one sheet read for many families (Shared product)` | new `api/services/pim/studio-catalogue-sheet.service.ts(+vitest)`, `api/routes/products-sheet.routes.ts`, `api/services/pim/sheet-rows.service.ts` (`pageFamilyRoots`), `api/services/saved-views/persistence.service.ts:6-10` + `api/services/sheet-layouts/user-sheet-layout.service.ts:22` (accept `bulk-operations:(views\|layout):…`), new `api/routes/products-studio-sheet-wire.vitest.test.ts` | web, `index.ts` | no | M ≈9 files +700 |
| **DS-4** | BO-DS | `feat(ui): the sheet pages by families, searches the server, opens and closes every family` | `ui/grid/sheet/{SheetFamilyPager.tsx, sheetPagerModel.ts(+test), familyExpansion.ts(+test)}`, `SheetToolbar.tsx` (`searchMode: 'rows' \| 'server'`, a kind that picks words and behaviour; ⋯ "Open all families / Close all families" when more than one root is on screen), `SheetSurface.tsx` (`pager?` in the footer start), catalog, CHANGELOG | B/**, api | no | S-M ≈10 files +500 |
| **API-3** | BO-API | `feat(products): the many-family sheet read on one channel × market` | `studio-catalogue-sheet.service.ts`, `studio-stock.ts` + a multi-family Matrix read in `api/services/pim/matrix.service.ts` (GUESS), `products-sheet.routes.ts`, tests | web | no | M ≈6 files +500 |
| **DS-5** | BO-DS | `feat(ui): find and replace in the sheet` | `ui/grid/sheet/{findReplaceModel.ts(+test), FindReplacePanel.tsx}`, `SheetToolbar.tsx` (⋯ item + shortcut, checked against `useGridShortcuts`), `SheetSurface.tsx` (`findReplace?: { apply(changes) }`), both studio adapters pass `apply` = the path undo already uses to write a set of cells as ONE operation (`ApplyCellValues`, sheetUndo), catalog, CHANGELOG | B/**, api | no | M ≈10 files +700 |
| **PAGE-1** | BO-PAGE | `feat(bulk-operations): the bulk sheet: many products, Shared product scope` | `B/{page.tsx, loading.tsx}`, `B/_page/{BulkOpsClient.tsx, bulkOpsQuery.ts(+test), bulkOps.module.css}`, `B/_sheet/{catalogueSheetUrl.ts(+test), useCatalogueSheet.ts, useCatalogueSheetAdapter.tsx, catalogueSheetModel.ts(+test)}`, `B/_bulk/BulkActions.tsx` (a stub with the final props: held "Edit prices…", ⛔ KEEP) | S/** (exports only), api, sub-pages | no | L ≈12 new files +1.3k |
| **PAGE-2** | BO-PAGE | `feat(bulk-operations): filters, built-in views and saved views` | `B/_page/{BulkOpsFilters.tsx, bulkOpsFilters.ts(+test), BulkOpsClient.tsx}`, `B/_sheet/catalogueViews.ts(+test)` | `B/_bulk/**` | no | M ≈8 files +600 |
| **BULK-1** | BO-BULK | `feat(bulk-operations): edit prices for the ticked rows, Now → New first` | `B/_bulk/**` (`catalogueBulkSource.ts(+test)`, `BulkActions.tsx`), `S/matrix/bulk/{types.ts, fields.ts, dialogModel.ts, BulkEditDialog.tsx}` + tests: one new mode `round` (.99 / .90 / whole), offered only by a source that lists it. The Matrix source is unchanged | `B/_page/**`, `B/_sheet/**` | no | M ≈8 files +700 |
| **PAGE-3** | BO-PAGE | `feat(bulk-operations): one channel × market at a time` | `B/_page/{BulkOpsScopeBar.tsx, BulkOpsClient.tsx}`, `B/_sheet/*` (channel scope: `buildSheetColumns('channel')`, `useChannelSheet({read})`, `commitChannelRow`; find & replace `apply`; "Publish ticked rows" → existing `web/app/products/_publication/dialog/PublishDialog.tsx`, props GUESS) | `B/_bulk/**` | no | M ≈8 files +800 |
| **RETIRE-1** | BO-RETIRE | `chore(catalog): retire the Matrix page into Bulk operations; tidy the palette` | delete `web/app/catalog/matrix/**` and `web/app/dashboard/bulk-actions/**`; `web/lib/api-client.ts:163-206` (bulk methods, grep callers first); `web/app/_shared/app-nav.ts:121` (Matrix row); `apps/web/next.config.js` redirect `/catalog/matrix → /bulk-operations` (plain form; the `/w/:workspaceId` copy is automatic, `:362`); `web/components/CommandPalette.tsx` (`:128` "Edit products in bulk"; `:297-303` → `/products/catalog-transfer?tab=sources`; drop the orphan events `:163-192`, `:362-378`) | B/** | no | S ≈20 files −3k |
| **RETIRE-2** | BO-RETIRE | `chore(api): remove the catalog matrix read` | delete `api/routes/catalog-matrix.routes.ts`; `api/index.ts:157,754`; `api/lib/auth/permissions-manifest.ts:693-698` + `permissions-manifest-order.vitest.test.ts:230`; `api/services/mcp/mcp-coverage.ts:93`; `scripts/route-prisma-baseline.json:33` (key removed) | web | no | S |

**Sub-page PRs** (new Owner instruction; each owns only its folder and keeps today's endpoints and behaviour; parts are the DS recipe `research/04` §1):
| PR | Lane | Owns | What | Size |
|---|---|---|---|---|
| **HIST-1** | BO-HIST | `B/history/**` | DS PageHeader + crumbs (out: legacy `@/components/layout/PageHeader`, `history/page.tsx:1`); `useActionConfirm` replaces legacy `useConfirm` (`HistoryClient.tsx:23`); job items in a DS `DetailModal` (Owner prefers centred modals; GUESS outside Ads); the empty-state button opens the sheet; stale comment `:237`; `loading.tsx` | S-M |
| **HIST-2** (Decision 2) | BO-HIST | `api/routes/bulk-operations.routes.ts`, `api/services/bulk/bulk-history.service.ts` (+test), `B/history/**` | "Bulk jobs · Sheet saves" switch. New read `GET /api/bulk-operations/sheet-saves?limit≤100&cursor` → `BulkOperation` rows (schema `:7639`: who, when, products, changes, status, errors). Read-only; there is no undo door. RBAC: `/api/bulk-operations` GET = `products.view` (`permissions-manifest.ts:731-734`) | M |
| **SCHED-1** | BO-SCHED | `B/schedules/**` | GridCard + NexusGrid list, bulk Pause / Resume / Delete with held reasons, "last run" → History `?jobId=`. There is no create form today (`SchedulesClient.tsx:3-10`); the page says schedules come from automation rules or Claude | S-M |
| **EXP-1** | BO-EXP | `B/exports/{page.tsx, ExportsTabs.tsx, ExportsClient.tsx, …}` | DS Tabs; the builder in a DS Modal (Field / Listbox / Input); history in a GridCard with Download / Delete + bulk Delete | M |
| **EXP-2** | BO-EXP | `B/exports/ScheduledExportsPanel.tsx` (+ new parts) | scheduled list in a GridCard, Modal form, bulk Pause / Resume / Delete, "Run due now" behind `useActionConfirm` | M |
| **AUTO-1** | BO-AUTO | `B/automation/**` (list + approvals parts) | rules list (bulk Turn on / off, Delete) + Pending approvals (bulk Approve / Reject) | M |
| **AUTO-2** | BO-AUTO | `B/automation/**` (editor parts) | rule editor on DS `patterns/RuleBuilder/` + `EditModeBar` (⌘S), dry run, run history | L |
Imports stays the redirect (`B/imports/page.tsx:4`), shown as a sub-sidebar row.

**Tests to add (beyond the ones in the table):**
- DS-1: move `SheetToolbar.vitest`, `sheetGridStates.vitest`, `sheetSaveStatusStore.vitest` into ui (aliases become relative; no `vi.mock('@/…')`). New
  `sheetSurface.vitest.test.ts` (renderToStaticMarkup): the markup equals a snapshot of today's studio surface, taken in the PR's FIRST commit before the
  move, for master and channel order.
- DS-2: move `sheetUndo`, `headerPaste`, `bulkOperation(.retry)`, `useSheetSaveStatus*` tests.
- DS-3: `useMasterSheet.readUrl.vitest.test.ts`: the default URL is byte-identical to `masterSheetUrl`; readBack asks `read.url(rootIds of the touched rows)`.
- API-1: `studio-sheet-roots.vitest.test.ts`: (a) for 3 fixture families (master, eBay·IT, Amazon·IT) the new path deep-equals output captured
  BEFORE the refactor (first commit); (b) 2 families → no alias or link-group leak between them; (c) prisma call count for 25 families ≤ one family + k.
- API-2: family never split, totals, child-SKU search finds its family, `rootIds`, `columns=` + `droppedKeys`, compact round trip
  (`decodeSheetCells`), cost stripped without the cost permission, another workspace's rows never appear, surface keys accepted / foreign ones refused.
- API-3: eBay·IT two families; unlisted family + `listed=no`; Amazon `stock_fba` locked; Shopify enrichment as `information-sheet.ts:12-18`.
- SAFE-1: PB `fulfillmentChannel` refused; bulk-set-field `fulfillmentMethod` → 400; `costPrice` without `pricing.costs.edit` → 403 (reuse
  `bulkEditPermissionRefusal`, `bulk-edit.service.ts:287`); job ATTRIBUTE `fulfillmentMethod` refused; the Matrix's confirmed FBA/FBM verb still passes.
  Check the CSV path `bulk-upload.service.ts:500`: if it writes through `applyProductBulkEdits` it is closed, otherwise refuse it there too.
- SHELL: breadcrumbs model; bulk nav (exactly one active row, `/w/<id>` prefix kept, Exports hidden without `products.export`,
  `/bulk-operationsx` matches nothing); `paths.vitest` (switch keeps `/bulk-operations`). Reviews `reviews-navigation.vitest` runs unchanged.
- PAGE/BULK: URL state parse/serialize, URL builder, adapter's absent list + preset keys, page key change remounts (undo resets);
  BULK source math (raise 5 %, lower €2, round .99, follow master), refusals grouped by reason, apply = one operation.
- Sub-pages: pure model per page (held reasons, bulk labels "Pause 3 of 5", filters); `ItemMessage.vitest` kept.

**Browser check required** (big screen changes only): DS-1 (the studio must not change: master + eBay·IT + Amazon·IT, toolbar,
Columns ▾ / Rows ▾ chips, Customise, drawer, footer note, Languages switch dimming, fill + ⌘Z; outerHTML of the sheet toolbar equal before and after) ·
DS-5 (studio find & replace on a title + ⌘Z) · SHELL-1 (Reviews identical: pinned, collapse, drawer below 1024 px) · SHELL-2 · PAGE-1 (25
families, edit a title + base price, fill 10 rows = ONE bulk-save request, ⌘Z = one step, pager held while saving, search a child SKU) · PAGE-2 ·
PAGE-3 (eBay·IT title + price; Amazon·IT price shows "waiting for Publish"; FBA locked) · BULK-1 · each sub-page PR. Every check: keyboard,
light and dark, 390 and 1280 px, DS pop-ups opened on a light page. Not required: DS-2/3/4, all API PRs, SAFE-1, RETIRE (a redirect is checked with one URL).

## 4. Lanes, dependencies, waves
| Lane | PRs (in order) | Owns while running |
|---|---|---|
| BO-DS | DS-1 → DS-2 → DS-3 → DS-4 → DS-5 | `ui/grid/**`, `ui/grid/index.ts`, S/sheet + studio importers of the moved files |
| BO-API | API-1 → API-2 → API-3 | `studio-sheet.service.ts`, `studio-stock.ts`, `studio-catalogue-sheet.service.ts`, `products-sheet.routes.ts`, `sheet-rows.service.ts`, saved-view surface rules |
| BO-SAFE | SAFE-1 | the 4 files in its row |
| BO-SHELL | SHELL-1 → SHELL-2 | `ui/patterns/shell/**`, `ui/patterns/index.ts`, Reviews `_shell/`, `B/layout.tsx`, `B/_shell/**`, `AppShell.tsx`, `paths.ts`; `B/page.tsx` until SHELL-2 merges |
| BO-PAGE | PAGE-1 → PAGE-2 → PAGE-3 | `B/page.tsx`, `B/loading.tsx`, `B/_page/**`, `B/_sheet/**` |
| BO-BULK | BULK-1 | `B/_bulk/**`, `S/matrix/bulk/**` |
| BO-HIST · BO-SCHED · BO-EXP · BO-AUTO | HIST-1(→2) · SCHED-1 · EXP-1 → EXP-2 · AUTO-1 → AUTO-2 | their own `B/<sub>/**` (+ HIST-2's 2 api files) |
| BO-RETIRE | RETIRE-1 → RETIRE-2 | `catalog/matrix`, `dashboard/bulk-actions`, `api-client.ts`, `app-nav.ts`, `next.config.js`, `CommandPalette.tsx`; then the api files of RETIRE-2 |

```
DS-1 → DS-2 → DS-3 ─┐            SHELL-1 → SHELL-2 ─┬────────────┐
API-1 → API-2 ──────┼→ DS-4 ───→ PAGE-1 → PAGE-2 ───┤            ├→ HIST / SCHED / EXP / AUTO (any time after SHELL-2)
                    │            │   └→ BULK-1 (needs DS-5) ─┐   │
API-3 ──────────────┴→ DS-5 ───→ PAGE-3                      └→ RETIRE-1 (needs PAGE-2 + BULK-1 merged = D3) → RETIRE-2
SAFE-1: no dependency (wave 1)
```
| Wave | Running (≤ 4) | Base |
|---|---|---|
| 1 | BO-DS (DS-1) · BO-API (API-1) · BO-SHELL (SHELL-1→2) · BO-SAFE | origin/main |
| 2 | BO-DS (DS-2→DS-3) · BO-API (API-2) · BO-SCHED · BO-HIST (HIST-1) | main after wave-1 merges; sub-pages need SHELL-2 merged |
| 3 | BO-DS (DS-4→DS-5) · BO-API (API-3) · BO-EXP · BO-HIST (HIST-2 if yes) | main |
| 4 | BO-PAGE (PAGE-1→2) · BO-DS (DS-5 if not done) · BO-EXP (EXP-2) · BO-AUTO (AUTO-1) | PAGE-1 needs DS-1..4 + API-2 + SHELL-2 on main |
| 5 | BO-PAGE (PAGE-3) · BO-BULK · BO-AUTO (AUTO-2) | BULK-1 needs PAGE-1 + DS-5; PAGE-3 needs API-3 + DS-5 |
| 6 | BO-RETIRE | after PAGE-2 + BULK-1 merged |
- One lane = one session. Take the next PR only after the previous one merged and main was merged in. A pushed PR branch takes main by
  merge, never rebase.
- **Shared append-only files:** `ui/CHANGELOG.md`, `.claude/DS-GAPS.md` (BO-DS, BO-SHELL). On a conflict, merge main in and keep both lines.
  Ratchet baselines (`scripts/*-baseline.json`): no lane edits them. Ratchets fail only on a rise (`check-raw-primitives-ratchet.mjs:128-144`).
  The lead may lower them in a closing chore.
- **Heavy checks one at a time, shared with the factory lanes on this 24 GB Mac:** every typecheck, API vitest run and `next build` goes through
  `zsh ~/nexus-factory-v2/build/tools/lead/heavy.sh <cmd…>` (lockf slots, default 1, `heavy.sh:13`; verify the file exists first).
  Fallback: `until mkdir /private/tmp/nexus-heavy.lock 2>/dev/null; do sleep 15; done; <cmd>; rmdir /private/tmp/nexus-heavy.lock`.
  Light jobs (one vitest folder `--maxWorkers=2`, node guards) run directly under `nice -n 15`. Before a start run `sysctl vm.swapusage`. Dev servers
  never hold the lock.

## 5. Contracts the lanes agree on before starting
- **C1 `SheetSurfaceModel`** (DS-1): `ProductSheetModel` fields unchanged (scope, loading, switching, reloading, unavailable, backendMissing,
  errorLabel/Message, retry, columns, toolbar, toolbarExtra, saveStatus, status, footerBefore/Start/Lead/Extra, notice, grid, gridOverlay,
  preferences, before/afterGrid/before-afterPreferences/after) + `chips`, `languagesView`, `drawer: ReactNode|null`, `footerNote: ReactNode`.
  DS-4 adds `pager?: SheetFamilyPagerProps` (`page, pageCount, pageSize, onPage, onPageSize, families, rows`; sizes [10,25,50,100], precedent
  `products/_sheet/MasterSheet.tsx:30`; held while saves are pending) and `toolbar.searchMode`. DS-5 adds `findReplace?: { apply(changes: SheetCellChange[]): void }`.
  `SheetToolbar.absent` (`SheetToolbar.tsx:61-64, 157`) stays the only way to omit a control, with a reason.
- **C2 read endpoint**: §2. Web builder `catalogueSheetUrl(o)` in `B/_sheet/catalogueSheetUrl.ts` (BO-PAGE).
- **C3 read seam** (DS-3): `useMasterSheet` / `useChannelSheet` take `read?: { url(rootIds?: readonly string[]): string }`. The default is today's URL
  byte for byte. `productId` is only needed by the studio fallback. The data type is `StudioSheet | CatalogueSheet`.
- **C4 saved-view surfaces** (server accepts them after API-2): master `bulk-operations:master`, `bulk-operations:views:master`,
  `bulk-operations:layout:master`; channel `bulk-operations:<CH>:<MK>`, `bulk-operations:views:<CH>`, `bulk-operations:layout:<CH>`. This mirrors the studio
  (`useMasterSheetAdapter.tsx:681-686`, `channel/persistence.ts:59`, `useChannelSheetAdapter.tsx:1253-1258`). Today the server only knows `product-edit:*`
  (`persistence.service.ts:6-10`, `user-sheet-layout.service.ts:22` regex), so API-2 must land before PAGE-1 saves views.
- **C5 page URL** (BO-PAGE, pure `bulkOpsQuery.ts`): `/bulk-operations?scope=master|EBAY:IT[:accountId]&market=IT&locale=it&page=1&limit=25&q=…&status=…&types=…&brands=…&listed=…`.
  `replaceState`, no reload. A change of scope, page or filters remounts the adapter (key, like `ProductSheet.tsx` keys its scope), so undo history resets
  as in the studio. Families open closed (`groupDefaultExpanded: 0`; the studio uses `-1`, `useMasterSheetAdapter.tsx:1085`).
- **C6 area nav** (BO-SHELL, `B/_shell/bulk-operations-nav.ts`, DS `AreaNavArea`, `ui/patterns/shell/area-nav.ts:90`, groups via `areaSubNavGroups` `:214`).
  Rows: Edit in bulk `/bulk-operations` (exact) · History `/bulk-operations/history` · Exports `/bulk-operations/exports` (perm `products.export`) ·
  Imports `/bulk-operations/imports` (redirect) · Schedules `/bulk-operations/schedules` · Automation `/bulk-operations/automation`. Page gate stays
  `pages.bulkOperations` (`lib/auth/nav-permissions.ts:42`). The rail keeps one child "Bulk Operations" (`app-nav.ts:128`). Sub-page lanes never edit
  the manifest.
- **C7 page frame**: every page renders its own DS `PageHeader` with `eyebrow = <Breadcrumbs …/>` ("Products › Bulk operations › History") and a menu
  button that opens the sub-sidebar below 1024 px (Reviews ruling 1 and 9, `docs/reviews/BUILD-SPEC.md` §8). The page root sets `font-size: var(--nds-font-size-base)`.
- **C8 bulk source** (BULK-1): implements `BulkEditSource` (`S/matrix/bulk/types.ts:208-246`). `current()` comes from loaded cells. `preview()` is computed on the client
  (`@nexus/shared/listing-price` cents rounding; min/max/`editRefusalReason` refusals). `apply()` = `findReplace.apply`'s path, so one bulk-save and one
  undo step. Same door as the sheet (D1): master `basePrice` → master price service; channel `price` → price door; Amazon = offer draft until Publish.
- **C9 never-write list** (all lanes): FBA qty, fulfilment, SKU, product type, variation theme, channel ids, channel status. Stock follows exactly the
  studio master sheet's `totalStock` rule (`field-registry.service.ts:123`; GUESS it is editable there and lands on IT-MAIN only,
  `stock-movement.service.ts:458-462`). PAGE-1 checks on the local studio and states it.

## 6. Risks per PR and what catches them
| PR | Risk | Caught by |
|---|---|---|
| DS-1/2 | The studio changes (the Owner rule: the page a part is extracted from must not change); a moved test silently drops its mocks; guard scripts read old paths | before/after markup snapshot test; the whole `S/` vitest folder; browser check of 3 scopes; `check-editor-open.mjs` / `check-layout-v2.mjs` path lists updated in the same PR; `check-ds-self-contained` |
| DS-1/2/4/5, SHELL-1 | **factory-web also compiles `@nexus/ui`** (412 imports of `/grid`, 14 of `/patterns/shell`) | `npm run typecheck -w @nexus/factory-web` in every PR that touches ui |
| DS-2 | Source pin `sheetControl.wiring.vitest.test.ts:78` and other import-string pins | run S/sheet tests; update the pin to the new import, never delete it |
| DS-4/5 | New powers show in the studio too (one grid). Find & replace writes many cells | the expand/close items appear only with >1 family root (the studio is unchanged); find & replace = one operation = one ⌘Z; browser check |
| API-1 | Studio read regression (110 ms–3 s per family; the studio's main read) | deep-equal fixtures captured before the refactor; all `services/pim/studio-sheet-*.vitest` (10 files), `information-sheet.vitest`, `studio-stock*.vitest`, `routes/product-studio-sheet-wire.vitest`; query-count test |
| API-2/3 | N+1 at 50+ families; cross-workspace leak; cost leak; route-order clash with `/products/:id/…` | query-count test; RLS test; cost test; static segment `studio` beats `:id` in Fastify (GUESS: a wire test proves it) |
| SAFE-1 | Closing the gate breaks imports or mapping that read `fulfillmentChannel` | refuse in the row writer, not in `master-field-gate.ts`; catalog transfer already refuses it (`catalog-transfer-plan.ts:29, 546`); bulk-edit + bulk-action tests |
| SHELL-1 | Reviews shifts (collapse, drawer, crumbs) | `reviews-navigation.vitest` + Reviews browser check |
| SHELL-2 | The flat file vanishes from `/bulk-operations` before the sheet exists | a labelled placeholder (Owner: placeholders = roadmap); the flat-file pages stay at their own URLs |
| PAGE-1/3 | A master-price fill or shared-title replace queues thousands of channel pushes (30 s hold); a channel write starts draft listings (`bulk-edit.service.ts:2155-2200`) | the preview counts the affected listings and new drafts; the browser check runs on the local API with no worker (the queue rows never run); never press Publish (root `.env` holds live keys) |
| BULK-1 | The `round` mode leaks into the studio Matrix | the Matrix source does not list it; `dialogModel.vitest`, `fields.vitest`, `bulkSource.vitest` unchanged and green |
| RETIRE-1/2 | Dead links, palette 404s, MCP coverage map | `check-link-targets`; grep `catalog/matrix` = 0; `permissions-manifest-order.vitest`; `mcp-coverage` test |
| All UI | DS rule breaks | §8 guard set; `BUTTON_VOCAB_BASELINE=0 node scripts/check-button-vocabulary.mjs <each new folder>` |

## 7. Docs in the repo (PR-0, the lead, first to merge)
`docs/bulk-operations/README.md` (what the files are, like `docs/reviews/README.md`) · `research.md` + `research/01–05` · `PLAN.md` (= the
approved plan.md) · `BUILD-SPEC.md` (this file's §2–§8 after the Owner's yes, plus a "Lead rulings" section that overrides the rest, the Reviews way).
`plan-notes/` stay local (they feed BUILD-SPEC). Lanes link these paths in their PR bodies.

## 8. Check sets (exact commands; results go in the PR's table)
Once per worktree: `nice -n 15 npm ci && npm run build -w @nexus/shared && npm run build -w @nexus/events`. `H=~/nexus-factory-v2/build/tools/lead/heavy.sh`.
API tests: `cd apps/api` and `export DATABASE_URL=<loopback nexus_development URL from the main checkout's apps/api/.env>` (a fresh worktree has none;
never vitest from the repo root, hard rule 1).
| Set | Command | PRs |
|---|---|---|
| T-web | `zsh $H env NODE_OPTIONS=--max-old-space-size=12288 nice -n 15 npm run typecheck -w @nexus/web` | all web/ui |
| T-fw | `zsh $H nice -n 15 npm run typecheck -w @nexus/factory-web` | DS-*, SHELL-1 |
| T-api | `zsh $H nice -n 15 npm run typecheck -w @nexus/api` | API-*, SAFE-1, HIST-2, RETIRE-2 |
| U-ui | `cd packages/ui && nice -n 15 npx vitest run --maxWorkers=2 src/grid/sheet src/patterns/shell` | DS-*, SHELL-1 |
| U-studio | `cd apps/web && nice -n 15 npx vitest run --maxWorkers=2 'src/app/products/[id]/edit/_studio'` | DS-1/2/3/5, BULK-1 |
| U-bo | `cd apps/web && nice -n 15 npx vitest run --maxWorkers=2 src/app/bulk-operations` (+ `src/app/marketing/reviews src/lib/workspaces` for SHELL) | SHELL, PAGE, BULK, sub-pages |
| U-api | `zsh $H nice -n 15 npx vitest run --maxWorkers=2 src/services/pim/studio-sheet src/services/pim/studio-stock src/services/pim/information-sheet src/services/pim/studio-catalogue-sheet src/routes/product-studio-sheet-wire src/routes/products-studio-sheet-wire src/services/saved-views src/services/sheet-layouts` | API-* |
| U-safe | `zsh $H nice -n 15 npx vitest run --maxWorkers=2 src/services/products/bulk-edit src/services/bulk-action src/routes/products-catalog` | SAFE-1 |
| G-ds | `node scripts/check-ds-self-contained.mjs` · `node scripts/check-ds-moved.mjs` · `node packages/ui/src/tools/api-guard.mjs` · `node packages/ui/src/tools/token-guard.mjs` · `node scripts/check-ag-grid-import-boundary.mjs` · `node scripts/check-grid-modules.mjs` · `node scripts/check-grid-option-identity.mjs` · `node scripts/check-sheet-editor-coverage.mjs --check` · `node scripts/check-grid-kit-ratchet.mjs --check` · `node scripts/check-ds-gaps-append-only.mjs --check` · `npm run tokens:check` | DS-*, SHELL-1 |
| G-ui | `node scripts/check-raw-primitives-ratchet.mjs --check` · `node scripts/ds-conformance-guard.mjs --check` · `node scripts/check-css-hex-ratchet.mjs --check` · `node scripts/check-css-radius-ratchet.mjs --check` · `node scripts/check-font-families.mjs --check` · `node scripts/check-silent-disabled.mjs` (+ each new folder) · `BUTTON_VOCAB_BASELINE=0 node scripts/check-button-vocabulary.mjs <new folder>` · `node scripts/check-help-cursor.mjs` · `node scripts/check-link-targets.mjs` · `node scripts/check-i18n-catalog.mjs` (if `t()`) | all UI |
| G-api | `node scripts/check-route-prisma-ratchet.mjs --check` · `cd apps/api && npx tsx src/scripts/check-rbac-coverage.ts` (needs a local DB + Redis; "not run" is OK when every new path sits under `/api/products` or `/api/bulk-operations`) · `node scripts/check-stock-writer-lock.mjs` (API-3) | API-*, SAFE-1, HIST-2, RETIRE-2 |
| B-local | API: `cd apps/api && PORT=8091 DATABASE_URL=<local> REDIS_URL=<local> nice -n 15 npm run dev` (HTTP only; NEVER `dev:worker` / `dev:scheduler`). Web: `NEXT_PUBLIC_API_URL=http://localhost:8091 nice -n 15 npm run dev -w @nexus/web`. Never press Publish / Push / Run now. Undo test edits (the local DB is shared) | marked in §3 |

## 9. Decisions left (my pick first)
1. **Where the shared app-domain sheet parts live.** **(A, pick)** They stay in `S/sheet/**` and Bulk ops imports them. There is no churn on 150+ studio files or
   the PES ledger, and `_publication` already imports `_studio`. (B) Move them to `app/products/_sheet/` (after retiring the grid-lab `MasterSheet`). That is
   cleaner to read but a large, risky move with no change in behaviour.
2. **Sheet saves (`BulkOperation`) in History.** **(A, pick)** Build HIST-2 now: it is small, read-only and closes the "my sheet edits never show in History"
   gap (`research/01` §3.5). (B) Leave History on bulk jobs only until asked.
