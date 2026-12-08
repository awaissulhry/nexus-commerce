# 01 — Current map: "Bulk Operations" and its neighbours

Research helper R1 · 2026-12-08 · read-only · study tree `/private/tmp/bulkops-study` (detached `origin/main` 2b0054b320).
All paths are from the repo root. **CHECKED** = I read the code (path:line given). **GUESS** = inference, not proven.
"DS" = the new design system `@nexus/ui` (`packages/ui/src`, imported as `@/design-system/*`, tsconfig
`apps/web/tsconfig.json:28-30`). "Legacy" = `@/components/ui/*`, `@/components/layout/PageHeader`, Tailwind colour/type classes.

---

## 0. The short version

1. **The "Bulk Operations" nav item does not open a bulk-operations page. It opens the old Amazon/eBay flat-file
   editors.** `apps/web/src/app/bulk-operations/page.tsx:13-16` imports `AmazonFlatFileClient` and
   `EbayFlatFileClient` and renders one of them (`:92-112`). The default is Amazon · IT · OUTERWEAR (`:18-19`), and
   `?channel=ebay` switches to eBay. So today the nav sends the user straight into the flat file the Owner said never to
   use. CHECKED.
2. The sub-pages (`/imports`, `/exports`, `/schedules`, `/automation`, `/history`) are live but **have no nav entry**.
   You reach them only through the command palette, breadcrumbs and two in-page links. CHECKED (§2).
3. `/dashboard/bulk-actions` is **dead**: it calls `${backend}/bulk-actions` without `/api`, and the API has no such
   route. Its rollback button is fake. Nothing links to it. CHECKED (§1.7).
4. There are **two bulk back ends** (§3):
   (A) the async **job system**: `BulkActionJob` + `BulkActionItem`, `/api/bulk-operations/*`, 11 job types, rollback,
   retry, BullMQ;
   (B) the synchronous **product bulk writer**: `PATCH /api/products/bulk` + `POST /api/products/bulk-save`, audited in
   `BulkOperation`. The Product Edit Studio sheet already saves through (B).
5. In the UI, nothing creates a price, stock or status **job** any more. The one UI path that creates a job (the
   flat-file "AI bulk edit") is broken: the API answers 400 (§3.4).
6. Two multi-product grids sit next door, and neither uses the DS grid: `/catalog/matrix` (hand-made, legacy) and
   `/command-matrix` (hand-made, admin-only, no nav link). The live `/products` list **does** use `NexusGrid` (§4).

---

## 1. Routes under `apps/web/src/app/bulk-operations/**` and `apps/web/src/app/dashboard/bulk-actions/**`

DS conformance: the `bulk-operations` section is **not migrated**. `scripts/ds-conformance-baseline.json:68-76` holds
legacyKit 18 · rawColor 250 · tailwindType 148 (a section counts as migrated only at 0). CHECKED.

### 1.1 `/bulk-operations` — `page.tsx` (113 lines) — LIVE, but it is the old flat file
| Section | What it does | API | UI |
|---|---|---|---|
| Suspense + loading skeleton | uses the flat-file `loading.tsx` (`page.tsx:15-16,31`) | — | legacy |
| Data load | Amazon: `GET /api/amazon/flat-file/template` + `GET /api/amazon/flat-file/rows` (`:62-65`). eBay: `GET /api/ebay/flat-file/rows` (`:77`) | flat-file routes | — |
| Grid | renders `AmazonFlatFileClient` or `EbayFlatFileClient` (`:92-112`), the same clients as `/products/amazon-flat-file` and `/products/ebay-flat-file` | ~25 flat-file endpoints (§4.5) | mixed: DS styles + legacy kit + Tailwind |

- Reads only `channel`, `familyId`, `marketplace` and `productType` (`:39-41,55-56`). **`productIds` is never read.**
  So the link `/bulk-operations?productIds=…` (`apps/web/src/app/products/_components/BulkActionBar.tsx:957`) would
  ignore the selection. That link is in dead code anyway (§4.2). CHECKED.
- The eBay channel strip knows about this route. Inside `/bulk-operations` the Amazon↔eBay switch stays on
  `/bulk-operations?channel=…` (`apps/web/src/app/products/ebay-flat-file/ChannelStrip.tsx:50,63-66`). CHECKED.

### 1.2 `/bulk-operations/imports` — `imports/page.tsx` (5 lines) — LIVE redirect
- `redirect('/products/catalog-transfer?tab=sources')` (`imports/page.tsx:4`). CHECKED.
- Catalog transfer is a DS page (`apps/web/src/app/products/catalog-transfer/page.tsx:4-6`: DS `PageHeader`,
  primitives, components) and is linked from the `/products` page (`products/next/ProductsNextClient.tsx:1361`). CHECKED.

### 1.3 `/bulk-operations/exports` — `page.tsx` + `ExportsTabs` + `ExportsClient` + `ScheduledExportsPanel` — LIVE, legacy UI
| Section (top to bottom) | What it does | API (route file:line) | UI |
|---|---|---|---|
| Legacy `PageHeader` + breadcrumbs (`exports/page.tsx:1,9-16`) | title "Exports" | — | legacy |
| Tabs "Recent / Scheduled" (`ExportsTabs.tsx:15-82`, `?tab=scheduled`) | hand-made tab buttons | — | Tailwind |
| Recent → builder card | name, format CSV/XLSX/JSON/PDF, entity, columns, scope; Run | `POST /api/export-jobs` (`apps/api/src/routes/export-wizard.routes.ts:54`) | legacy `Button`/`Badge` + DS `Listbox` + raw inputs |
| Recent → history table | list, download, delete | `GET /api/export-jobs` (`:34`), `GET …/:id/download` (`:90`), `DELETE …/:id` (`:110`) | raw `<table>` + Tailwind |
| Scheduled → form + table | cron, email/webhook delivery, pause, delete, "run due now" | `/api/scheduled-exports` GET/POST/PATCH `:id/enabled`/DELETE/`tick` (`scheduled-exports.routes.ts:38,64,108,128,135`) | legacy + Tailwind |

Web calls: `ExportsClient.tsx:114,153,169,188`; `ScheduledExportsPanel.tsx:83,114,147,178,197`. Cron:
`apps/api/src/runtime/scheduler.ts:31,193`. CHECKED.
Also linked from Insights → Exports ("Manage in Bulk Operations", `apps/web/src/app/insights/exports/_components/ExportsClient.tsx:242-257`). CHECKED.

### 1.4 `/bulk-operations/schedules` — `SchedulesClient.tsx` (412) — LIVE but list-only, legacy UI
| Section | What it does | API | UI |
|---|---|---|---|
| Legacy `PageHeader` (`schedules/page.tsx:9-16`) | "Scheduled bulk actions" | — | legacy |
| `GridToolbar` + auto-refresh + freshness | refresh | — | `_shared/grid-lens` |
| Table: name, action, cadence, next run, last run (links to History `?jobId=`), runs, pause/delete | manage schedules | `GET /api/scheduled-bulk-actions?limit=200` (`scheduled-bulk-actions.routes.ts:47`), `PATCH /:id/enabled` (`:138`), `DELETE /:id` (`:161`), `POST /tick` (`:180`) | raw `<table>` + Tailwind (`SchedulesClient.tsx:275-398`) |

- **There is no "create schedule" form** (header comment `SchedulesClient.tsx:3-10`: browse / pause / resume / cancel
  only). A schedule can be made only through `POST /api/scheduled-bulk-actions` (`:84`) or an automation rule. GUESS: the
  old bulk-ops grid that created them is gone (see §5, FF0-FINDINGS F14).
- Each fire creates a real `BulkActionJob` (schema comment `packages/database/prisma/schema.prisma:7900-7905`). Cron:
  `runtime/scheduler.ts:28`. CHECKED.

### 1.5 `/bulk-operations/automation` — `AutomationClient.tsx` (1,072) — LIVE, legacy UI
| Section | What it does | API |
|---|---|---|
| Rule list (left) | rules with run counts | `GET /api/bulk-automation-rules?limit=200` (`bulk-automation-rules.routes.ts:90`) |
| Builder: trigger → conditions → actions, daily cap, dry-run | create, edit, delete, enable | `POST` (`:127`), `PATCH /:id` (`:187`), `DELETE /:id` (`:232`), `POST /:id/dry-run` (`:258`), `POST /dry-run-inline` (`:327`) |
| Run history | executions of one rule | `GET /:id/executions` (`:294`) |
| Pending approvals | approve or reject queued actions | `GET /api/bulk-automation-approvals` (`bulk-automation-approvals.routes.ts:20`), `POST /:id/approve` (`:51`), `/:id/reject` (`:80`) |

Web calls: `AutomationClient.tsx:173,208,231,267,291,336,363,394,418`. UI: legacy `Button`/`Badge`, Tailwind, DS `Listbox`
only (`:40-45`). Tick cron: `runtime/scheduler.ts:29`. Rule actions can create bulk jobs
(`apps/api/src/services/automation/bulk-ops-actions.ts:14-25`). CHECKED.

### 1.6 `/bulk-operations/history` — `HistoryClient.tsx` (677) + `ItemMessage.tsx` + `history.module.css` — LIVE, mostly DS
| Section | What it does | API |
|---|---|---|
| `GridToolbar` with status `FilterChip`s, auto-refresh, freshness (`:622-634`) | filter All / Active / Completed / Partial / Failed / Cancelled | `GET /api/bulk-operations/history?limit=50&status=` (`:598`, route `bulk-operations.routes.ts:363`) |
| Job cards (`JobCard`, `:666-670`) | name, type, who ran it, progress, counts, **Rollback** button | `POST /api/bulk-operations/:id/rollback` (`:484`, route `:405`) |
| Per-job items panel (`ItemsPanel`, `:202`) | item rows with SKU, status, duration; **Retry failed** | `GET /:id/items` (`:217`, route `:488`), `POST /:id/retry-failed` (`:245`, route `:450`) then `POST /:newId/process` (`:255`, route `:655`) |
| Item diff `Drawer` (`:404-436`) | before / after per field | — |
| `EmptyState` (`:650-663`) | "Open Bulk Operations" button → `/bulk-operations`, which now opens the flat file | — |

UI: DS `Button`, `FilterChip`, `Pill`, `Skeleton`, `Banner`, `Drawer`, `EmptyState`, `KeyValue`, `PressableRow`,
`useToast` (`:21-22`) and a CSS module, with zero Tailwind colour/type classes. Still legacy: `useConfirm` from
`@/components/ui/ConfirmProvider` (`:23`) and `@/components/layout/PageHeader` (`history/page.tsx:1`). Test:
`ItemMessage.vitest.test.ts`. A stale comment mentions an "Active Jobs strip on /bulk-operations" that no longer exists
(`:237`). CHECKED.

### 1.7 `/dashboard/bulk-actions` — `page.tsx` + `BulkActionsTable.tsx` + `JobDetailsModal.tsx` — DEAD
- Uses `apiClient.getPendingBulkJobs()` / `cancelBulkJob()` (`page.tsx:17`, `BulkActionsTable.tsx:105`). In
  `apps/web/src/lib/api-client.ts:97-101` the axios base is `getBackendUrl()`, and the paths are `/bulk-actions…`
  **with no `/api`** (`:177,184,191,198,205`). The API has no `/bulk-actions` route (grep of `apps/api/src`: none; the
  real list is `GET /api/bulk-operations`, `bulk-operations.routes.ts:520`). So every call 404s. CHECKED.
- The rollback in the details modal is commented out (`JobDetailsModal.tsx:31-32`). CHECKED.
- No file links to `/dashboard/bulk-actions`. It is guarded by `pages.dashboard` (prefix `/dashboard`,
  `nav-permissions.ts:12`). UI: legacy `PageHeader`, Tailwind cards, legacy Toast/Confirm. CHECKED.

### 1.8 `bulk-operations/components/*` and `bulk-operations/lib/*` — LIVE only as libraries for the flat file
- `FindReplaceBar.tsx`, `ConditionalFormatBar.tsx`, `lib/find-replace.ts`, `lib/conditional-format.ts` and
  `lib/multi-sort.ts` are imported by the flat-file grid (`apps/web/src/components/flat-file/FlatFileGrid.tsx:20-23`)
  and `amazon-flat-file/FFSavedViews.tsx:7`. CHECKED.
- `app/_shared/bulk-edit/` re-exports the bulk-operations FindReplaceBar and find-replace
  (`_shared/bulk-edit/components/FindReplaceBar.tsx:10`, `_shared/bulk-edit/find-replace.ts:18`). It keeps its own
  near-copy of `ConditionalFormatBar` (diff: import order, one selector) and byte-identical copies of
  `conditional-format.ts` and `multi-sort.ts`. `/command-matrix` uses these (`CommandMatrixClient.tsx:32-33`). CHECKED.
- None of these are DS grid features. They are hand-made panels with Tailwind and DS `Listbox`. CHECKED.

---

## 2. Routing, nav, permission, palette, inbound links

**`/w/<workspaceId>/…`**: `apps/web/src/proxy.ts:17-24` strips the `/w/<id>` prefix and rewrites to the plain page
(`withoutWorkspace`), with header `x-nexus-page-workspace`. A path without a prefix is redirected to the referring
profile's prefix, or to `/profiles?next=` (`:40-44`). So `apps/web/src/app/bulk-operations/page.tsx` serves
`/w/<id>/bulk-operations`. Links must use `@/lib/workspaces/Link` to keep the prefix. No `next.config.js` redirect touches
`/bulk-operations` or the flat-file paths. CHECKED.

**Nav entry**: `apps/web/src/app/_shared/app-nav.ts:128`, Products children: Categories, Matrix (`/catalog/matrix`),
Drafts, Organize, **Bulk Operations (`/bulk-operations`)**. The sub-pages have no nav items. CHECKED.

**Permissions**
| Layer | Key | Evidence |
|---|---|---|
| Page (nav filter + `PageGuard` in root layout) | `pages.bulkOperations` | `apps/web/src/lib/auth/nav-permissions.ts:42`; `PageGuard` `apps/web/src/app/layout.tsx:159`, `lib/auth/PageGuard.tsx:25`; key `packages/shared/permissions.ts:35` |
| API `/api/bulk-operations`, `/api/bulk-action-templates`, `/api/scheduled-bulk-actions`, `/api/bulk-automation*` | read `products.view`, write `products.bulk.run` | `apps/api/src/lib/auth/permissions-manifest.ts:731-734` (`productsBulkRun` = `packages/shared/permissions.ts:61`) |
| API rollback (any path with `/rollback`) | `bulk.rollback` | `permissions-manifest.ts:730`; key `permissions.ts:154` |
| API `/api/bulk-ops/*` (templates) | view / `products.bulk.run` | `permissions-manifest.ts:306` |
| API exports | `products.export` | `permissions-manifest.ts:654-655` |
| API flat file (what `/bulk-operations` really calls) | `listings.flatfile.edit` | `permissions-manifest.ts:589-590` |
| API product writer (`/api/products/bulk`, `bulk-save`) | `products.edit` + price/cost checks | `products-bulk-save.routes.ts:12-13,44` |

Note: the page key (`pages.bulkOperations`) and the data key the page actually needs today
(`listings.flatfile.edit`) are different. OPS_MANAGER has both (`permissions.ts:225-233`). CHECKED.

**Command palette** (`apps/web/src/components/CommandPalette.tsx`), CHECKED:
| Line | Entry | Target | Note |
|---|---|---|---|
| 128 | "Bulk upload products" (g b) | `/bulk-operations` | wrong label: opens the flat file |
| 129 | "View bulk operations history" (g j) | `/bulk-operations/history` | OK |
| 131-161 | Bulk imports / exports / automation / schedules | the 4 sub-pages | imports = redirect |
| 163-192 | "AI · Translate / SEO / Alt text" | dispatch `nexus:bulk-operations:ai-*` on `/bulk-operations` | **no listener anywhere** (grep: only the palette) |
| 297-303 | "Upload products via CSV" | `/bulk-operations` | wrong target |
| 362-378 | "Save pending changes" / "Undo last edit" | dispatch `nexus:bulk-operations:save/undo` | **no listener** |

**Other inbound links** (grep, CHECKED): `catalog/organize/OrganizeClient.tsx:2441` ("Bulk operations grid");
`insights/exports/_components/ExportsClient.tsx:245`; the 4 sub-page breadcrumbs; `schedules/SchedulesClient.tsx:361`
(→ history); `history/HistoryClient.tsx:661`; `products/_components/BulkActionBar.tsx:957` (dead code); i18n text
`products.bulk.completed.partial/failed` "see /bulk-operations" (`lib/i18n/messages/en.json:3419-3420`, `it.json`), used
only by the dead `BulkProgressBanner.tsx:75-79`. The remaining hits are comments only.

---

## 3. The bulk back end

### 3.1 Data model (`packages/database/prisma/schema.prisma`), CHECKED
| Model | Line | Role |
|---|---|---|
| `BulkActionJob` | 3059 | one async job: `actionType`, `channel`, `targetProductIds`/`targetVariationIds`, `filters`, `actionPayload`, status (PENDING/QUEUED/IN_PROGRESS/COMPLETED/FAILED/PARTIALLY_COMPLETED/CANCELLED), counters, `progressPercent`, `isRollbackable`, `rollbackJobId`, `rollbackData`, `createdBy`, ETA |
| `BulkActionItem` | 3134 | one row per item: product / variation / channelListing id, status, `beforeState`/`afterState` (changed fields), `durationMs` |
| `BulkOperation` | 7639 | audit row of every `PATCH /api/products/bulk` (the synchronous writer): changes `[{id, field, oldValue, newValue}]`, cascade counts, CSV-upload preview state |
| `BulkOpsTemplate` | 7733 | saved grid layouts "the bulk-ops grid used to ship with" (columns, filters, channels, product types). API `/api/bulk-ops/templates` (`bulk-operations.routes.ts:789-887`), **no web caller** |
| `BulkActionTemplate` | 7801 | saved job recipes; API `/api/bulk-action-templates` incl. `/:id/apply` (`bulk-action-templates.routes.ts:67-233`), **no web caller** |
| `ScheduledBulkAction` | 7906 | cron/one-time schedule that creates a job |
| `BulkAutomationApproval` | 8024 | pending automation actions waiting for a person |
| `ExportJob` / `ScheduledExport` | 8368 / 8434 | exports |

### 3.2 Job types (`apps/api/src/services/bulk-action.service.ts:85-141`), CHECKED
`PRICING_UPDATE`, `INVENTORY_UPDATE`, `STATUS_UPDATE`, `ATTRIBUTE_UPDATE` (scalar allowlist + category attributes),
`LISTING_SYNC`, `MARKETPLACE_OVERRIDE_UPDATE` (per-listing price/quantity/buffer/follow), `LISTING_BULK_ACTION` (written
by the listings route, not run by this service), `AI_TRANSLATE_PRODUCT`, `AI_SEO_REGEN`, `AI_ALT_TEXT`, `CHANNEL_BATCH`.
Price and stock go through the master cascade (`MasterPriceService`, `applyStockMovement`, `:154-165`). Price jobs need
`products.price.edit` (`assertBulkJobPricePermission`, route `:111`).

### 3.3 Job API (`apps/api/src/routes/bulk-operations.routes.ts`, registered `apps/api/src/index.ts:714`), CHECKED
| Endpoint | Line | Web caller today |
|---|---|---|
| `POST /api/bulk-operations` (create; 409 on overlapping job unless `force`) | 94 | AIBulkModal (broken, §3.4) |
| `POST …/check-conflicts` | 155 | none |
| `POST …/preview` (sample before/after) | 198 | none |
| `GET …/queue-stats` | 247 | none |
| `POST …/ai/cost-preview` | 309 | none |
| `GET …/history` | 363 | History page |
| `POST …/:id/rollback` | 405 | History page |
| `POST …/:id/retry-failed` | 450 | History page |
| `GET …/:id/items` | 488 | History page |
| `GET /api/bulk-operations` (pending) | 520 | none (the dead dashboard calls the wrong path) |
| `GET …/:id` | 535 | none |
| `GET …/:id/events` (SSE progress) | 584 | none |
| `POST …/:id/process` (inline, or BullMQ above `NEXUS_BULK_PROMOTE_THRESHOLD`, default 200) | 655 | History (after retry) |
| `POST …/:id/cancel` | 747 | none |

- Queue: `bulkJobQueue` = `'bulk-job'` (`apps/api/src/lib/queue.ts:197`). Worker: `apps/api/src/workers/bulk-job.worker.ts`,
  started in `runtime/worker.ts:6,46`. CHECKED.
- Rollback: `rollbackBulkActionJob` (`bulk-action.service.ts:1152`) supports PRICING / INVENTORY / STATUS /
  ATTRIBUTE (`:1184`). It creates a new job, and that job cannot itself be rolled back. CHECKED.
- Claude (MCP) uses the same history and rollback: tools `job-history` (`services/agents/tools/platform-library.tools.ts:364`)
  and `rollback-bulk-operation` (`services/agents/tools/data-transfer-runner.ts:356,388`). CHECKED.

### 3.4 Who creates jobs today, CHECKED
| Producer | Type | Evidence |
|---|---|---|
| Listings page bulk bar → `POST /api/listings/bulk-action` | `LISTING_BULK_ACTION` | `listings-syndication.routes.ts:2369,2459`; web `app/listings/_readiness/listingsBulk.ts` |
| Schedule cron | any | `jobs/scheduled-bulk-action.job.ts` |
| Automation rules | any | `services/automation/bulk-ops-actions.ts` |
| Template apply (API only) | any | `bulk-action-templates.routes.ts:218-235` |
| Flat-file "AI bulk edit" → `POST /api/bulk-operations` | AI_* | `app/products/amazon-flat-file/AIBulkModal.tsx:75-84` (mounted by `FlatFileGrid.tsx:26,2653`) |

**AIBulkModal is broken**: it sends no `jobName` (`AIBulkModal.tsx:77-83`), while `CreateBulkJobSchema` requires one
(`apps/api/src/routes/validation.ts:31`). So the API answers 400. It also sends `productIds` where the schema expects
`targetProductIds` (`:34`), and it never calls `/process`. CHECKED.
**No UI creates a price, stock or status job.** GUESS (inference): the old bulk-ops grid's modal did that, and it was removed.

### 3.5 The synchronous product bulk writer (back end B), CHECKED
- `PATCH /api/products/bulk` (`apps/api/src/routes/products.routes.ts:930`, `applySheetBulkEdits`, 5 MB, 300/min).
- `POST /api/products/bulk-save` (`apps/api/src/routes/products-bulk-save.routes.ts:28`). One sheet operation (fill,
  paste, undo) is one request and one transaction. It has an Idempotency-Key and per-unit results, and checks price and
  cost permissions (`:1-19,44`).
- Callers: the studio sheet (`app/products/[id]/edit/_studio/sheet/bulkOperation.ts:2,32,52`), catalog matrix
  (`catalog/matrix/_shared/useMatrixMutation.ts:78`), command-matrix (`CommandMatrixClient.tsx:207`), and MCP
  `bulk-price-change` / `bulk-attribute-change` (`services/agents/tools/bulk.tools.ts:1-19,583,782`, via
  `applyProductBulkEdits`).
- Other product bulk verbs: `POST /api/products/bulk-tag|bulk-status|bulk-duplicate|bulk-soft-delete`
  (`products-catalog.routes.ts:646,883,965,1602`).
- These writes do **not** create `BulkActionJob` rows, so they do not appear in `/bulk-operations/history`. They are
  audited in `BulkOperation` (schema `:7636-7639`). CHECKED.

---

## 4. Neighbours that overlap the new page

### 4.1 `/catalog/matrix` (nav "Matrix") — multi-product grid, LIVE, legacy, not the DS grid
- `apps/web/src/app/catalog/matrix/MatrixClient.tsx` (1,409): "PIM C.1 — Catalog matrix". Every master/standalone
  product, parent → variant expand (`:3-15`). The grid is hand-made with `@tanstack/react-virtual` (`:22`), **not**
  `NexusGrid`. Legacy `Input`/`Toast` and Tailwind, plus DS `Listbox` (`:37-41`). CHECKED.
- Columns (`_shared/columnDefs.ts:44-55`): select, expand, SKU, Name, **Brand ✎, Stock ✎, Price ✎, Status ✎**,
  Channels, actions, plus dynamic attribute columns (`:95`). CHECKED.
- Has: column picker, saved views (`/api/saved-views`, `_shared/savedViews.ts:101-144`), selection bar,
  **BulkApplyDialog** (fields brand / basePrice / totalStock / status, `_shared/BulkApplyDialog.tsx:23-29`), audit drawer
  (`/api/products/:id/events`), multi-sort. Reads `GET /api/catalog/matrix` (`routes/catalog-matrix.routes.ts:68`).
  Writes `PATCH /api/products/bulk`. CHECKED.
- This is the closest thing today to the Owner's ask (many products, title/price columns, bulk apply), but it is built
  on the wrong grid and the wrong UI kit. GUESS: editing `totalStock` here needs a check against the FBA "never write"
  rule.

### 4.2 `/products` list — LIVE, DS `NexusGrid`
- `apps/web/src/app/products/page.tsx:1-13` renders `products/next/ProductsNextClient.tsx`. It uses `NexusGrid`,
  `GridToolbar`, `FilterBar`, `PreferencesModal`, saved grid views and CSV export (`ProductsNextClient.tsx:23-91,1556`).
  CHECKED.
- Bulk on the list: `BulkEditModal` (only **catalog status** + include variations, `next/BulkEditModal.tsx:25-30`),
  plus `useBulkActions` → `/api/products/bulk-status|bulk-duplicate|bulk-soft-delete` (`next/useBulkActions.ts:93-105`),
  tags, translate, publish dialog. CHECKED.
- **`_components/BulkActionBar.tsx` and `_components/BulkProgressBanner.tsx` are dead.** Their only importer is
  `products/ProductsWorkspace.tsx:38,74`, and nothing imports `ProductsWorkspace` (only `LensPickerMenu`, which is
  itself imported only by `ProductsWorkspace`). A source-pin test still reads `BulkActionBar.tsx`
  (`_components/hardDelete.vitest.test.ts:30`). CHECKED.
- **`_components/GridView.tsx` is NOT dead.** `catalog/organize/_components/OrganizeGridTab.tsx:32` imports its
  `VirtualizedGrid`. It is a hand-made table with inline `EditableCell`s (name, status, basePrice, totalStock,
  lowStockThreshold, brand, productType, fulfillment; `GridView.tsx:529-540`), with legacy Badge and Toast. CHECKED.

### 4.3 `/catalog/organize` — LIVE, legacy
Tabs Suggested groups / Standalone / Parents (`OrganizeClient.tsx:1-21`), plus a Grid tab using the legacy `GridView`.
Legacy kit + Tailwind (`:47-60`). Bulk = attach/promote families, not field edits. Its "Quick actions" card links
"Bulk operations grid" → `/bulk-operations` (`:2441`). CHECKED.

### 4.4 Product Edit Studio (the target grid), for context only (R2 owns the detail)
- `/products/[id]/edit/studio` → `_studio/StudioLoader` (`studio/page.tsx:9,22`). The Sheet tab uses `NexusGrid` +
  `GridSheet` (`_studio/sheet/ProductSheetSurface.tsx:4,53`) and saves fills/pastes/undo through `POST
  /api/products/bulk-save` (`sheet/bulkOperation.ts`). The Matrix tab uses `NexusGrid` (`_studio/matrix/MatrixSurface.tsx:52,1428`)
  and has its own bulk **Edit dialog** (`_studio/matrix/bulk/BulkEditDialog.tsx`, fields in `bulk/fields.ts`). CHECKED.
- GUESS: both are scoped to ONE product family today. Making them multi-product is the core question for R2/R3.

### 4.5 Old flat-file pages — the Owner said never route the user there
`/products/amazon-flat-file` (`AmazonFlatFileClient.tsx` 6,862) and `/products/ebay-flat-file` (`EbayFlatFileClient.tsx`
4,717), grid `components/flat-file/FlatFileGrid.tsx` (3,318, hand-made). `/bulk-operations` hosts both (§1.1).
**Bulk powers the new page must not lose** (CHECKED unless marked):
| Power | Evidence |
|---|---|
| Many products/rows in one grid, per channel + market, market switch strip | `FlatFileMarketStrip.tsx`, `ChannelStrip.tsx` |
| Undo / redo, copy cells, paste (incl. "smart paste" by header), fill | toolbar defs `components/flat-file/toolbar-icons.ts:32-50`; `paste-tokenizer.ts` |
| Replicate columns/rows to other markets | `toolbar-icons.ts:36`, `FFReplicateModal.tsx` |
| Find & replace, highlight rules, multi-column sort, validation view | `toolbar-icons.ts:38-45`; `FlatFileGrid.tsx:2681,2706` |
| Column groups / show-hide, saved views, filter panel, row images | `ColumnGroupModal`, `FFSavedViews.tsx`, `FFFilterPanel.tsx` |
| Bulk follow-master quantity + stock buffer | `applyBulkFollow`, `applyBulkBuffer` (`AmazonFlatFileClient.tsx:49`) → `/api/listings/follow-master-quantity` |
| Send to channel: Amazon feed submit/preflight/verify-live; eBay push/verify/reconcile | `/api/amazon/flat-file/submit|preflight|verify-live|feeds`; `/api/ebay/flat-file/push|verify-item|reconcile-item` |
| Pull from channel with a diff preview | `/api/*/flat-file/pull-preview/start|status|apply`, `PullDiffModal.tsx` |
| Import a file (TSV/XLSX) and export the template | `ImportWizardModal.tsx`, `/api/amazon/flat-file/parse-tsv|export|export-template`; `EbayImportWizard.tsx` |
| Set category / product type, family groups | `SetCategoryModal.tsx`, `ManageGroupsModal.tsx`, `/api/amazon/flat-file/product-types` |
| AI bulk (translate / SEO / alt text) | `AIBulkModal.tsx` (broken today, §3.4) |
| Change history per sheet | `components/flat-file/HistoryModal.tsx` |
| Remove / delete listings | `/api/amazon/flat-file/remove`, `/api/ebay/flat-file/delete` |
GUESS: the studio sheet already covers several of these per family (paste, fill, find). R2 should confirm which ones are
missing at multi-product scale.

### 4.6 `/command-matrix` — LIVE, hidden, legacy
Hierarchical catalog × locale × channel with inline edit (`command-matrix/page.tsx:9-12`). Hand-made `useVirtualizer`
grid (`CommandMatrixClient.tsx:17,275`). Reads `GET /api/products/command-matrix` (`:135`), writes
`PATCH /api/products/bulk` (`:207`). Admin-gated (`nav-permissions.ts:48`). **No nav or other link.** CHECKED.

### 4.7 `/insights/exports`
Insight CSVs. It sends recurring delivery to `/bulk-operations/exports` (§1.3). CHECKED.

---

## 5. Docs that already planned bulk work (study tree `docs/` unless noted)
| Doc | One line |
|---|---|
| `docs/flat-file/v2/FF0-CURRENT-STATE.md:23,131-133` | 2026-07 teardown: `/bulk-operations` "re-hosts the two editors", plus the imports and exports pages. |
| `docs/flat-file/v2/FF0-FINDINGS.md:174-182,222` | F14: `/bulk-operations` is "largely a graveyard" (old `BulkOperationsClient.tsx` 4,377 lines, unrendered, since removed). The live flat-file grid back-imports 5 files from it; repoint them before any cleanup. |
| `docs/2026-09-02-industry-research.md:28-36,193,200-214` | Market study of bulk edit (Akeneo's 14 bulk ops, Plytix, Shopify). Says undo and find/replace existed only on the old `/bulk-operations` grid. Asks to validate paste/fill, add import to the sheet, and make bulk jobs revertible. |
| `docs/2026-09-02-wave4-design.md:341-394` | D15.13: one job/diff contract for imports AND bulk verbs (QUEUED/RUNNING/REVERTED, raw before/after per coordinate). |
| `docs/2026-08-28-grid-design-system-gds.md:842-845` | GDS audit: lists the bulk-operations pages as raw tables to move onto the DS grid. |
| `docs/2026-08-29-master-sheet-design.md` | The Master Sheet (GDS-4): the cell-by-cell grid that became the studio sheet; bulk writes audited as `BulkOperation`. |
| `docs/audits/2026-09-13-presence/audit-full.md:4405-4415` | Audit finding: History rollback of a STATUS job can revive ended/errored listings. |
| `docs/pes-claims.md:26831,28302` | PES ledger: bulk-operations listed among `EventSource` sites still to move. |
| main checkout (untracked) `docs/product-sheet/RESEARCH.md:595-596`, `PLAN.md:1481` | Product-sheet summaries: undo and find/replace only on the old bulk-ops grid; TR-12 wide CSV import plan. |
| `docs/TAILWIND-TO-DS-MIGRATION.md`, `docs/audits/U.17-component-adoption.md` | DS migration lists that include the bulk-operations section. |
Not found: no doc plans a multi-product studio grid for Bulk Operations. This is new ground. CHECKED (grep).

---

## 6. Keep / Move / Retire (recommendations)

**Keep (back end + working pieces)**
- The job system (back end A): `BulkActionJob`/`BulkActionItem`, `/api/bulk-operations/*`, worker, rollback, retry,
  SSE. Claude's `job-history` and `rollback-bulk-operation` tools depend on it.
- The synchronous writer (back end B): `/api/products/bulk-save`. The studio grid already uses it, so it is the natural
  save path for the new grid.
- The `/bulk-operations/history` page logic (mostly DS already). It needs a DS `PageHeader` and DS confirm.
- The nav slot "Bulk Operations" and the key `pages.bulkOperations`. Point them at the new grid.

**Move**
- `/bulk-operations` (the route itself): replace the flat-file host with the new multi-product studio grid. Remove the
  flat-file imports from `page.tsx`.
- `bulk-operations/components/*` + `lib/*` → into `_shared/bulk-edit/` (or retire them with the flat file). The live
  flat-file grid imports them (`FlatFileGrid.tsx:20-23`, `FFSavedViews.tsx:7`), so repoint first (FF0 F14).
- Exports, Schedules, Automation: keep the behaviour, move to the DS. Decide their home: a tab or secondary area of the
  new page, or Settings/Automation. Note: the `nexus:automation-review` skill already treats bulk rules as automations.
- Command palette: relabel "Bulk upload products" / "Upload products via CSV" (→ catalog transfer). Drop or wire the 5
  orphan `nexus:bulk-operations:*` events to the new page's save/undo/AI.
- `/catalog/matrix`: its useful columns (brand, stock, price, status) and BulkApplyDialog show what the Owner wants.
  Fold those into the new page, then decide whether "Matrix" leaves the nav (two multi-product grids under Products would
  confuse).

**Retire**
- `/dashboard/bulk-actions` (dead, wrong API path, fake rollback) and the `apiClient` bulk methods
  (`lib/api-client.ts:163-206`).
- `/bulk-operations/imports` redirect: keep it as a bookmark redirect only. Nothing more to do.
- Dead products code: `ProductsWorkspace.tsx`, `_components/BulkActionBar.tsx`, `BulkProgressBanner.tsx`,
  `LensPickerMenu.tsx` (check `hardDelete.vitest.test.ts:30` and the `_lenses` users first; `GridView.tsx` stays while
  Organize uses it).
- Unused API surface, or wire it to the new page: `bulk-ops/templates` (`BulkOpsTemplate`), `bulk-action-templates`,
  `check-conflicts`, `preview`, `queue-stats`, `ai/cost-preview`, `GET /:id`, `/:id/events`, `/:id/cancel`. GUESS:
  `preview` + `check-conflicts` + `events` + `cancel` are exactly what a "bulk apply" step on the new page would need,
  so wire them rather than delete them.
- Fix or remove the broken flat-file `AIBulkModal` (missing `jobName`). Only if the flat file stays; otherwise it goes
  with it.

## 7. Open questions for the plan
1. Save path: should a bulk change on the new grid write through `bulk-save` (synchronous, one operation = one
   transaction, the studio's own path), or through a `BulkActionJob` (async, with History + rollback)? Or a sheet
   operation that also leaves a job/History row? Today, sheet writes never appear in History.
2. Where do Exports, Schedules, Automation and History live after the change: tabs of the new page, a sub-menu, or
   elsewhere?
3. Does `/catalog/matrix` stay in the nav once the new grid exists, or is it retired into it? Same for the hidden
   `/command-matrix`.
4. What happens to the flat-file pages once `/bulk-operations` stops hosting them? They stay reachable by URL
   (`/products/amazon-flat-file`, `/products/ebay-flat-file`), and the "Original flat file may = channel template" rule
   still applies.
5. Which flat-file powers (§4.5) must exist on day one (e.g. replicate to market, push/submit to channel, pull diff,
   file import), and which can wait?
6. Permission: does the new page need `pages.bulkOperations` only, or also `products.edit` / `products.price.edit` /
   `products.bulk.run`? Should a person without price rights see price columns read-only?
7. Stock column: show FBA quantity locked (never written), as in the studio? The matrix and `GridView` edit
   `totalStock` today.
