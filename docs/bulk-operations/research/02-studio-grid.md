# R2 — The Product Edit Studio (PES) grid, and how to reuse it for many products

Research only. Study tree: `/private/tmp/bulkops-study`, detached at `origin/main` 2b0054b320 (2026-12-08).
Paths below are relative to the repo root. "CHECKED" = I read it at that path:line. "GUESS" = inference, not verified.

---

## 0. Summary

- The studio sheet is ONE renderer, `ProductSheetSurface`, fed by a scope **adapter** (master or channel). The
  adapter brings the data and the domain actions. The surface owns the UI. CHECKED
  `apps/web/src/app/products/[id]/edit/_studio/sheet/productSheetModel.ts:21`, `ProductSheet.tsx:47-55`.
- The engine underneath is already design-system (DS) code in `packages/ui/src/grid` (`NexusGrid`, `GridSheet`,
  `SHEET_GRID_OPTIONS`, `SheetWriter`, `CellSaveTracker`, editors, renderers, Customise, saved views).
- The sheet's own parts (surface, toolbar, column factory, undo, paste, bulk send, views, data hooks) are **app
  code** under `apps/web/src/app/products/[id]/edit/_studio/sheet/**`, and they are tied to ONE family. The read
  is tied to one family too. The **write path is not**: it is keyed by product id plus a per-row version.
- Best reuse: a **third adapter** ("catalogue" scope) on the same surface, plus one new multi-family read on the
  API. To meet the Owner's DS rule, the generic sheet parts move into `packages/ui/src/grid` first. Both pages
  then import the same component.

---

## 1. Where the grid lives — component tree

```
/w/<ws>/products/[id]/edit/studio            apps/web/src/app/products/[id]/edit/studio/page.tsx:16      CHECKED
└ StudioLoader        _studio/StudioLoader.tsx:23   loads ONE product + family + marketplaces (studio-data.ts)
  └ StudioClient      _studio/StudioClient.tsx:40   DS ToastProvider
    └ StudioStateProvider  _studio/contracts.tsx:655   ONE product: scope/market/locale/tab from the URL,
      │                                               readiness, save machine, record drawer, view chips
      └ StudioFrame   _studio/StudioFrame.tsx:28    header · bar · body · dock
        └ StudioTabHost  _studio/StudioTabHost.tsx:43   lazy tab chunks (studioTabs.ts:15-28)
          └ ProductSheetTab  _studio/sheet/ProductSheetTab.tsx:23   master or channel
            └ ProductSheet   _studio/sheet/ProductSheet.tsx:49     picks the adapter
              ├ useMasterSheetAdapter   sheet/master/useMasterSheetAdapter.tsx:150 → useMasterSheet (read + writer)
              ├ useChannelSheetAdapter  sheet/channel/useChannelSheetAdapter.tsx   → useChannelSheet
              └ ProductSheetSurface     sheet/ProductSheetSurface.tsx:19  "the only Information sheet renderer"
                 ├ GridSheet [DS]                packages/ui/src/grid/hosts/GridSheet.tsx:58  bounded, virtualised host
                 │  ├ toolbar  SheetToolbar (app) sheet/SheetToolbar.tsx → GridToolbar [DS patterns],
                 │  │          GridViewsMenu, GridDensityToggle, GridSearchSlot, GridSelectionActions [DS]
                 │  ├ NexusGrid [DS]              packages/ui/src/grid/NexusGrid.tsx  + SHEET_GRID_OPTIONS [DS]
                 │  │    treeData, rows="media-line", emptyCells="blank", maintainColumnOrder, pinSides="left"
                 │  │    columnDefs ← buildSheetColumns (sheet/buildSheetColumns.tsx:8)
                 │  │       → buildMasterColumns (sheet/master/columns.tsx:143) | buildChannelColumns (master/channelColumns.tsx)
                 │  │    cell editors  [DS]: FormulaCellEditor, SelectPanelEditor, SlotListEditor, scalarValue, longTextEditor
                 │  │                  (app): ReferenceSelectEditor, StructuredAttributeEditor, GarmentMeasurementsEditor,
                 │  │                         ImpactProtectorsEditor (imports at master/columns.tsx:15-45)
                 │  │    renderers     [DS]: MarkedValue (provenance), CellSaveMark, IdentityBand (identity cell,
                 │  │                         ProductCell at useMasterSheetAdapter.tsx:117)
                 │  └ footer   GridSheetStatus [DS] + SheetFooterNote (app)
                 ├ StudioDock (app)  drawer/StudioDock.tsx   the record drawer
                 └ PreferencesModal [DS patterns]  the ONE Customise dialog
```

All CHECKED at the lines given (ProductSheetSurface.tsx:56-84 for the grid props).

---

## 2. Data shape — one load

- **Endpoint:** `GET /api/products/:id/studio/sheet?market=IT&locale=it[&locales=it,en][&channel=EBAY&accountId=…]`.
  Route: `apps/api/src/routes/product-studio.routes.ts:609`. It calls `getInformationSheet`
  (`apps/api/src/services/pim/information-sheet.ts:5`). With `locales=` it reads each language and widens them
  into one sheet (`:6-11`). It then calls `getStudioSheet` (`services/pim/studio-sheet.service.ts:1064`). CHECKED
- **Compact wire:** the web asks `cells=compact&patches=pooled` (`_studio/sheetUrls.ts`, `compactSheetUrl`). The
  route encodes at `product-studio.routes.ts:640-641`. `decodeSheetCells` decodes it in `useMasterSheet.ts`. CHECKED
- **One family per load:** `:id` resolves to the family root (`studio-sheet.service.ts:1091`), then
  `root + children` (`:1094`). Columns come from that family's product types and axes (`:1122`). Formulas, aliases
  and link groups are read for that family (`:1189`, `:1216`, `:1227`). "No paging: a family is one page by
  definition" (`docs/pes5-phase0-backend.md` §3.2). CHECKED
- **Top-level keys:** `scope, family, columns, aliases, rows, meta` (pes5 doc §3.2, "AS-BUILT"). CHECKED (doc)
  - `StudioRow` = one product: `id, sku, name, parentId, isParent, rowKind, version, basePrice, childCount, aliasId,
    values{key → StudioCellValue}, listing (channel scope only), readiness, completeness`.
  - `StudioCellValue` = `value, source, layer (master|variant|alias|channel|linked|default), pinned, follows,
    editable, writeTarget (master|channelListing), writeField, affectsAllChannels, writable, writeBlockedReason,
    mapped`. These drive the provenance marks.
- **Scope:** master (Shared product) or channel × market × account. `aliases` are only on channel scope.
  `scope` is inferred from `channel` being present (`product-studio.routes.ts:615`). CHECKED
- **Rows in the grid:** a tree. The path is `[parentId, id]` (`useMasterSheetAdapter.tsx:798`). All rows are
  expanded (`groupDefaultExpanded: -1`, `:1085`). Rows are sorted in the Matrix's family order (`useFamilyRank`,
  `:314`). CHECKED
- **Columns:** the factory builds EVERY column the server returns (master/columns.tsx header). Views decide which
  are shown. Surfaces: `product-edit:master`, `product-edit:views:master`, `product-edit:layout:master`
  (`useMasterSheetAdapter.tsx:679-686`). Group colours come from `sheetGroups.ts`. Language columns are grouped by
  `groupLanguageColumns` (`buildSheetColumns.tsx:16`). Progress (readiness) columns and Status / Action columns are
  added by the adapter (`:610-628`). CHECKED
- **Language control:** `StudioStateProvider` (URL `locale` / `locales`, `contracts.tsx:700-712`). Two or more
  languages split each text field into one column per language. CHECKED
- **Older catalogue-wide read** (kept for the fallback only): `GET /api/products/sheet?market&page&limit≤200&search&
  status&productTypes&parentIds`. It returns **pages of families**, a parent and its children never split
  (`routes/products-sheet.routes.ts:78-108`, `services/pim/sheet-rows.service.ts:449-500`). The studio adapts it with
  `adaptLegacy.ts`. CHECKED

---

## 3. Save path

| Step | What happens | Evidence |
|---|---|---|
| Edit | `onCellValueChanged` → `writer.set(rowId, colId, value, {onOutcome: undo.edit(...)})` | `useMasterSheetAdapter.tsx` ~:900 (`writer.set(e.data.id …)`) CHECKED |
| Writer | DS `SheetWriter`: a queue per row, `expectedVersion` per row (seeded from the read), batching per row, marks per cell | `packages/ui/src/grid/editors/sheetWriter.ts:658`; seed in `useMasterSheet.ts` (`writer.seed`) CHECKED |
| One cell | `commitMasterRow` → `PATCH /api/products/bulk` `{changes:[{id,field,value}], expectedVersion}` | `sheet/master/masterWrite.ts:100-200`, `sheet/bulkOperation.ts` (`directBulkSend`); route `apps/api/src/routes/products.routes.ts:930` → `applySheetBulkEdits` CHECKED |
| One operation (fill, paste, undo) | `commitBatch` → `runBulkOperation` → ONE `POST /api/products/bulk-save`; split at 2,000 units / 10,000 changes; the operationId is the Idempotency-Key; on 503 + `nothingSaved` it retries | `sheet/bulkOperation.ts` (header, `postBulkSave`, `chunk`); route `routes/products-bulk-save.routes.ts:28` CHECKED |
| Variation theme | its own `PATCH /api/products/:id/studio/<endpoint>` | `masterWrite.ts:283-410` CHECKED |
| Autosave | per cell, no Save button. The footer shows pending / saving / refused / saved | `GridSheet.tsx:150-206` CHECKED |
| Conflict | 409 → `onConflict`. Field stamps: a conflict only when that field moved. A quiet re-read keeps the refused cell and its mark | `useMasterSheet.ts` (`onConflict`, `oweQuietRead`); `sheet/sheetStamps.ts` CHECKED |
| Lost answer | `readBack` / `readBackBatch` re-read the family sheet (same URL) | `useMasterSheet.ts` writer options CHECKED |
| Undo / redo | the sheet's own ⌘Z: one operation = one step = one save, keyed by row id + column id, survives a re-read. (AG's own undo is cleared on every model update.) | `sheet/sheetUndo.ts:1-18`, `useSheetUndo`, `useMasterSheetAdapter.tsx:367` CHECKED |
| Validation | client: `editRefusalReason` (master/columnRules.ts), DS `writeGate`. Server: refusals and warnings per cell; over-cap values are stored and flagged, and publish blocks them | `useMasterSheetAdapter.tsx` refusalReason; `bulk-edit.service.ts:979, 1225, 1351` CHECKED |
| Audit | an audit row per (product, field), with who, before, layer. A BulkOperation row | `apps/api/src/services/products/bulk-edit.service.ts:3455-3469` (`writeBulkEditReceipts`) CHECKED |
| To channels | price → `masterPriceService.update` per product → ChannelListing fan-out + OutboundSyncQueue + audit (`bulk-edit.service.ts:3360-3395`, `master-price.service.ts:37-43, 75-79`). Content writes queue outbound by default (`queueOutbound`, `bulk-edit.service.ts:239-245`). Status / Action cells only stage; Publish sends | CHECKED |
| Readiness | rebuilt after the answer for the touched families | `products-bulk-save.routes.ts` (`readinessAfterResponse: true`) CHECKED |

---

## 4. Bulk powers the grid already has

| Power | Where | DS or app |
|---|---|---|
| Range select + fill handle | `SHEET_GRID_OPTIONS.cellSelection.handle = fill` (`GridSheet.tsx:118`); AG CellSelection module registered (`grid/modules.ts:41,137`) | DS |
| Copy / paste / cut | AG Clipboard (`modules.ts:45,138`); `useCutCells` (NexusGrid) | DS |
| Paste with a header row (lands by column name) | `sheet/headerPaste.ts` (uses DS `matchPasteToHeaders`) | app |
| One operation = one request + one undo step | `sheet/bulkOperation.ts`, `sheet/sheetUndo.ts` | app |
| "Set every row…", reset to inherited (cells / column), Delete asks Clear or Reset, cell details, Shift+F10 | `useSheetControl` (`useMasterSheetAdapter.tsx:395`, `sheet/sheetReset.ts`) | app |
| Formulas in a cell | DS `FormulaCellEditor` + app `useCellFormulas` | DS + app |
| Formula on many rows ("Apply formula to selected products…": preview, once or linked, undo) | `sheet/FormulaBulkDialog.tsx` → `/api/pim/formulas/bulk/preview\|apply` (`apps/api/src/routes/cell-formula.routes.ts:235`, 1–1000 products). A "+5 %" is a formula over the price field (exact syntax GUESS) | app |
| Customise columns | `PreferencesModal` | DS |
| Saved views (mine, team, default), My layout, row height | `GridViewsMenu`, `useGridState` [DS], driven by app `useSheetColumns` / `views.ts` | DS + app |
| Rows ▾ filters (missing required, refused, waiting for Publish) | view chips (`contracts.tsx:260`, `useSheetChips`) | app |
| Find (SKU / name) | client filter over loaded rows (`useMasterSheetAdapter.tsx:694`) | app |
| **Find & replace** | **none in the studio** (grep: no hit under `_studio`). Only the old `app/_shared/bulk-edit/FindReplaceBar.tsx` | missing |
| Export CSV | `exportGridCsv` [DS]. Workbook import/export: `SheetTransfer` (one family) | DS + app |
| Keyboard | Enter edits, Enter after an edit commits and moves down, Tab moves right, Esc reverts, ⌘C/⌘V, ⌘Z/⌘⇧Z (`GridSheet.tsx:81-123`), plus the sheet's own keys (`onCellKeyDown` chain, `useMasterSheetAdapter.tsx` ~:1110) | DS + app |

---

## 5. Is the grid hard-wired to one family? Yes. Every place:

**Web**
1. Route param `[id]` (`studio/page.tsx:16`; `ProductSheetTab.tsx:27` reads `useParams`).
2. `StudioLoader` loads one product (`StudioLoader.tsx:41`).
3. `StudioStateProvider` takes ONE `product`. Destination, save machine, live refresh and readiness are keyed on
   `product.id` (`contracts.tsx:655, 698, 1111-1125`).
4. **The surface itself** calls `useStudioScope()` and `useViewChips()` (`ProductSheetSurface.tsx:20-21`). It also
   mounts `StudioDock`. So it cannot render outside `StudioStateProvider`.
5. `MasterSheetProps = { productId, market, locale }` (`useMasterSheetAdapter.tsx:117-122`).
6. `useMasterSheet` reads `/api/products/${productId}/studio/sheet` (`sheetUrls.ts`, `masterSheetUrl`), and so do
   `readBack` / `readBackBatch`. Its legacy fallback asks `parentIds=<id>&limit=1` (`useMasterSheet.ts` ~:265).
7. `useFamily(productId)` (`:254`), `useFamilyRank` (`:314`), the family verbs, the Classification dialog and
   `FamilyOrderNotice`.
8. `usePublishActions(productId, {}, {familyId})` for Status / Action (`:424`).
9. `useNewRows`: adds variations to THIS family (`:372`). `useDeleteRows({productId})` (`:276`).
10. `FormulaHistoryDialog familyProductId` (`:1128`). On the server, a formula batch files itself under the first
    row's family (`apps/api/src/services/pim/mapping/formula-bulk.service.ts:87-89`).
11. `SheetTransfer productId` (`:1131`). The export file is named by `sheet.family.sku` (`:938`).
12. Search filters loaded rows only (`:694`). `useScopeReadiness` reads one product's readiness.

**API**
13. `getStudioSheet` resolves one family and builds columns from its product types
    (`studio-sheet.service.ts:1086-1135`). It has no paging.

**Not family-bound (good news), CHECKED:** the writes. `PATCH /products/bulk` and `POST /products/bulk-save` take
changes by product id, with a version per row (`products-bulk-save.routes.ts:1-19`,
`services/products/bulk-save.service.ts:91-117`). The DS `SheetWriter` queues per row. The tree path
`[parentId, id]` already works for many families. Most server reads inside the studio read are already `IN (…)`
batch queries over `familyIds` (`:1189`, `:1219`).

**Smallest change for N families with a fixed column set**
- API: one multi-family studio read, for example `GET /api/products/studio/sheet?market&locale&page&limit&search&
  columns=name,basePrice,…`. Reuse `studioSheetRead` with a list of root ids. Page by families, as `getSheetRows`
  already does (`sheet-rows.service.ts:449-500`). Use the same `StudioSheet` shape and the same compact wire.
  `columns=` keeps the payload small. GUESS: master-stored columns such as title and price need no Amazon schema
  load, so the read stays cheap.
- Web: a third adapter (`catalogue` scope) that returns a `ProductSheetModel`. It reuses `buildSheetColumns('master')`,
  the writer and `commitMasterRow` (the read URL becomes a parameter), `useSheetColumns` (own surface key, for
  example `bulk-operations:…`), `useSheetUndo`, `useSheetControl`, header paste and `runBulkOperation`. The parts that
  only make sense for one family (family verbs, new variations, aliases, workbook import) are left out through the
  toolbar's existing typed `absent` list, which shows each with its reason (`SheetToolbar.tsx:53-58`).
- The surface stops reading the studio contexts. Chips, the languages flag and the drawer arrive through the model.

**Performance**
- Use the client-side row model, tree data, virtualised in `GridSheet` (`GridSheet.tsx:6-10`: "every row that exists
  is reachable by keyboard without a pager"). The sheet depends on `rowData`, `getRowNode` and `refreshCells`
  everywhere (CHECKED in the adapter). A lazy server-side model would break fill and paste over rows that are not
  loaded (GUESS for AG detail). Avoid it for editing.
- A page of 50–100 families (about 500–2,000 rows) × about 10 columns is light for AG (GUESS). Families could open
  collapsed (`groupDefaultExpanded: 0`) so the page shows parents first.
- The cost is the read, not the grid. The studio read measured 110 ms – 3 s per family (pes5 doc §9.5-9.6). N
  calls in sequence are not acceptable, so the server needs one batched read.
- The write limits already cover bulk work: 2,000 units / 10,000 changes per request, split by the client.
  Formula batches take up to 1,000 products.

---

## 6. The two "matrix" grids

- **`/catalog/matrix`** (`apps/web/src/app/catalog/matrix/MatrixClient.tsx`, in the nav as "Matrix",
  `app/_shared/app-nav.ts:121`): an old multi-product table. It uses TanStack `useVirtualizer`, the legacy kit
  (`@/components/ui/Input`, legacy `useToast`, `MatrixClient.tsx:22, 38-39`), its own `EditableCell`, and
  `/api/catalog/matrix` (`:452, 480`). It is NOT AG Grid, NOT DS and NOT PES. **It must not become the base**: it
  would be a third grid. CHECKED
- **Studio Matrix tab** (`_studio/matrix/MatrixSurface.tsx:1-27`): per family. Rows are the family's variants, from
  the SAME `useMasterSheet` (same writer). Columns are every channel × market (price, sale, stock, status). It uses
  `GridSheet` + `NexusGrid` [DS], `SheetToolbar` and `PreferencesModal`, but its own surface, not
  `ProductSheetSurface`. It has one bulk "Edit…" dialog (`matrix/bulk/BulkEditDialog.tsx`). Its endpoints take a
  product id (`useMatrix.ts:426`). CHECKED
- **Relation to PES:** same engine, same rows, same writer, different column axis. Prices **per market** live
  there (and on the channel sheets). The PES Shared sheet holds the master price. Could the bulk page be a mode of
  the Matrix? Only if the Owner's "prices" means per-market prices. The Matrix has the same one-family wiring
  (`MatrixTab.tsx:18-24`), so it needs the same work.
- **Also seen:** `apps/web/src/app/products/_sheet/MasterSheet.tsx` (MS.3) is a multi-family, paged AG sheet. It is
  a second master sheet with a different component, mounted only by the grid lab
  (`app/design/grid-lab/GridLabClient.tsx:16`). The Owner's queue item 26 recommends retiring it
  (`docs/pes-claims.md:12756`). Reusing it would be "a copy with small differences". Do not reuse it. CHECKED

---

## 7. The /products list grid

- `/products` → `ProductsNextClient` (`apps/web/src/app/products/page.tsx:1-13`). It uses `NexusGrid` with the
  **server-side row model**, lazy family tree, pagination and auto height (`next/ProductsNextClient.tsx:1556-1582`).
  It reads `/api/products/grid` (`next/productsDatasource.ts:77`). CHECKED
- Its cells are read-only: no `editable` in `next/columns.tsx`, no `onCellValueChanged`. Bulk changes go through a
  dialog (`next/BulkEditModal.tsx`) and `/api/products/bulk-status|bulk-duplicate|bulk-soft-delete`
  (`next/useBulkActions.ts:93-105`). CHECKED
- `ProductsWorkspace.tsx` + `_components/GridView.tsx` are an old TanStack table. No route mounts them; only
  `LensPickerMenu` imports their types. CHECKED (grep)
- Difference from PES: same engine (`NexusGrid`), but a list contract (server paging, read-only) instead of the
  sheet contract (`GridSheet` + `SHEET_GRID_OPTIONS` + writer).
- Today `/bulk-operations` renders the old Amazon / eBay flat-file clients (`app/bulk-operations/page.tsx:10-13`).
  The memory rule says to never use the old Flat File pages.

---

## 8. DS split — what is already DS, and what must move (Owner rule, 2026-12-08)

**Already DS** (`packages/ui/src/grid`, imported as `@/design-system/grid`), CHECKED:
`NexusGrid`, `GridSheet` / `GridSheetStatus` / `SHEET_GRID_OPTIONS` (`hosts/GridSheet.tsx`), `SheetWriter`
(`editors/sheetWriter.ts:658`), `CellSaveTracker` (`editors/roundTrip.ts:52`), the editors (formula, select, slot
list, scalar, long text, variation theme), the renderers (`MarkedValue`, `CellSaveMark`, `IdentityBand`, provenance
rules), `formulaTransfer`, paste matching, `landOnCell`, `useCutCells`, `useGridState` / `GridViewsMenu` /
`views/*`, `GridToolbar` + `PreferencesModal` (patterns), `GridPager` / `GridSearchSlot` / `GridSelectionActions`
(toolbars), `exportGridCsv`. `modules.ts` registers client-side, server-side, tree data, cell selection, clipboard
and undo (`:41-88, 137-139`).

**App code that the bulk page needs, generic enough for the DS** → move to `packages/ui/src/grid` (for example
`grid/sheet/`). Each must lose its `../contracts`, `@/lib` and `/api/products` imports, because the DS may import
only its own files and npm packages (`scripts/check-ds-self-contained.mjs`):
- `ProductSheetSurface` + `productSheetModel` → one DS sheet surface. Chips, languages and the drawer become slots
  or props, not studio hooks.
- `SheetToolbar`, `SheetFooterNote`, `sheetGridStates`, `sheetSaveStatusStore` / `useSheetSaveStatus`.
- `sheetUndo` / `useSheetUndo` (it imports only DS `sheetWriter`, `sheetUndo.ts:18`).
- `headerPaste` (it builds on the DS matcher).
- The batching core of `bulkOperation.ts` (`runBulkOperation`, `chunk`, busy retry), with `post` injected. The URL
  and `sendCommand` stay in the app.
- The generic parts of `useSheetControl` / `sheetReset`, `useSheetColumns` / `views.ts` (layout memory, presets),
  `useProductSheetInteraction`, `useSheetGeometry`.

**Stays in app code** (product domain: endpoints, field rules, studio state). It lives in ONE shared place both pages
import, never copied: `buildMasterColumns` / `columnRules`, the app editors, `masterWrite`, `useMasterSheet` (read URL
as a parameter), `StudioStateProvider`, the drawer, publish actions, family verbs.

**New capabilities the bulk page needs → build them in `packages/ui`, not in the page:** find & replace (missing
today); a family pager or "load more" inside `GridSheet` (`GridPager` exists); a server-search mode for the search
slot; "collapse / expand all families".

---

## 9. How to reuse the same grid for many products

**Option A — a third adapter on the one surface (my pick).**
Do the DS move from §8 first. Add a `catalogue` adapter and a multi-family studio read (§5). The studio's master
and channel adapters and the bulk page then render the exact same surface, toolbar, column factory, writer, undo
and paste. This is the pattern the code already uses: the channel scope is a second adapter on the same surface
(`ProductSheet.tsx:12-55`, `productSheetModel.ts:21`).

**Option B — give `useMasterSheetAdapter` a "many families" mode.**
Fewer new files. But it adds branches to a 1,138-line hook that is full of family logic. That is a flag that forks
behaviour, which is exactly what the Owner rule forbids. It also keeps the surface inside `StudioStateProvider`.

**Pick: A.** It keeps one component per role, it matches the existing adapter design, and it puts the shared parts in
the DS as the Owner now requires.

---

## 10. Risks

- **Moving the surface into the DS touches every studio scope** (master, every channel, Matrix toolbar). It is a
  large, high-traffic area with its own claims ledger (`docs/pes-claims.md`). Plan it as its own PRs before the bulk
  page, and check the studio in the browser on both scopes afterwards.
- **Bulk price edits reach the channels.** Each master price change runs `masterPriceService.update` one product at
  a time inside the request (`bulk-edit.service.ts:3378-3395`) and queues outbound syncs. A 500-row fill is slow and
  goes live. Channel-price edits need each listing's version (`:1759-1760`).
- **Bulk content edits queue outbound by default** (`queueOutbound`, `:239-245`). A bulk title change may push to the
  channels without Publish. GUESS on how fast; the default is CHECKED.
- **Read performance** at 50+ families is not measured. The studio read is 110 ms – 3 s per family, measured against
  a remote database (pes5 §9.6).
- Undo history across pages (rows that are no longer loaded) is not defined. GUESS: it needs a rule.
- Formula-batch history is filed under the first row's family (`formula-bulk.service.ts:89`). A multi-family batch
  would show up only in that family's history.

## 11. Open questions for the Owner

1. "Prices": the master price (Shared sheet), or the price per channel × market (channel sheets / Matrix)? The answer
   picks the scope and the column source.
2. Rows: parents only, or parents with variants? Open or closed by default?
3. Page size and filters (brand, product type, status, channel, missing fields)?
4. One content language, or the Languages view?
5. The sheet needs a market even on master scope. Which default?
6. Should Status / Action / Publish columns appear on the bulk page?
7. Is the Owner fine with the DS move of the sheet surface (§8) coming first, as its own PRs?
