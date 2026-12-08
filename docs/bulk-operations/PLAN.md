# Bulk Operations — plan (phase 2 of 3), 2026-12-08 · waits for the Owner's yes

Inputs: `research.md` (+ `research/01–05`), planning notes `plan-notes/P1-page-tree.md` (full tree), `P2-build-lanes.md`
(full build spec), `P3-hard-review.md` (risks with evidence). This file is the short version a person reads; the notes
hold the detail and the path:line evidence. Code read at origin/main `2b0054b320`.

## Summary
- **Bulk Operations becomes a small area** (one rail row under Products + a sub-sidebar that opens from a button next to the page heading):
  **Edit in bulk** (the grid) · **History** (runs, sheet edits, schedules) · **Exports** · **Automation** ·
  Import a file (link to Catalog transfer).
- **The grid is the studio's own sheet**, moved into the design system so the studio and this page use the exact same
  component. One scope at a time (Shared product, or one channel × market), many product families per page, a short
  column list (titles, prices, status, cost/min/max, brand; stock read; FBA locked).
- **Safety first:** 4 small backend fixes land before the page goes live (FBA/fulfilment holes, undo that really stops
  a price send, a count of live listings reached + a cap, no deadlocks on big saves).
- **Retired:** the old flat-file host on `/bulk-operations`, `/catalog/matrix`, `/dashboard/bulk-actions`,
  `/bulk-operations/schedules` (→ History tab). Old links redirect.
- **Build:** 11 lanes, ~26 small PRs, at most 4 sessions at once. No new design rounds during the build: the design
  boards (next step) are the spec.

## 1. Decisions
| # | Decision | Pick | Who |
|---|---|---|---|
| D1 | Views | like the studio: one scope at a time, same saving doors | Owner 12-08 |
| D2 | Scrolling | the grid scrolls inside its box (studio `GridSheet`) | Owner 12-08 |
| D3 | `/catalog/matrix` | retire into this page (redirect) | Owner 12-08 |
| D4 | Retired pages | useful parts redesigned and kept in a sub-sidebar area | Owner 12-08 |
| D5 | Amazon price in a channel view | editable; saved in Nexus, **waits for Publish** (the studio rule); the "Publish…" button opens the existing many-products Publish window (`products/_publication/dialog/ManyPublishDialog.tsx`, `POST /api/publication-batches`). If PAGE-3 finds the batch does not send Amazon offer drafts, the cells are held with the reason instead | lead |
| D6 | Rows with no listing on the chosen channel × market | read-only, hatched, "Not listed on Amazon · IT. Use Publish… to start listings" — typing never creates draft listings here | lead (P3-5) |
| D7 | Families open or closed | open, like the studio; "Open all · Close all" in ⋯ | lead |
| D8 | Page size | families per page 10 · 25 · 50 · 100, default 25; a family is never split | lead |
| D9 | Schedules | a "Scheduled" tab in History (one page less) | lead |
| D10 | Automation | rebuilt in this build (D4), with safety rules (§6.3) | lead |
| D11 | Sheet edits in History | yes, an "Edits" tab | lead |
| D12 | Shared sheet code | generic parts → `packages/ui/src/grid/sheet/`; product-domain parts stay in the studio folder and this page imports them (no copies) | lead |
| D14 | Sub-sidebar | one button next to the page heading, not a docked column | Owner 12-08 |
| D13 | Channel-view quantity, buffer, listing status | read-only on day one (listing status changes through the Publish window's Status action) | lead |

## 2. Navigation and routes
- Rail: Products › Categories · Drafts · Organize · **Bulk Operations**. The "Matrix" row goes.
- Sub-sidebar = **one button next to the page heading** (Owner 12-08, as Settings and the product studio: DS
  `WorkspaceSubheader` NOT pinned, its toggle right before the title; it opens the area's pages; the content keeps its full
  width at every size). One nav file drives the rows + crumbs:
  **Edit in bulk** `/bulk-operations` · **History** `/bulk-operations/history` (tabs Runs · Edits · Scheduled) ·
  **Exports** `/bulk-operations/exports` (tabs Recent · Scheduled; needs `products.export`) · **Automation**
  `/bulk-operations/automation` · group "Elsewhere": Import a file (`/products/catalog-transfer?tab=sources`),
  Products list.
- Crumbs "Products › Bulk operations › …" via a new DS `Breadcrumbs` (a DS gap; Reviews adopts it too).
- Redirects: `/catalog/matrix` → `/bulk-operations` · `/dashboard/bulk-actions` → History ·
  `/bulk-operations/schedules` → History `?tab=scheduled` · `/bulk-operations/imports` stays a redirect.
  Old `/bulk-operations?channel=…&marketplace=…` opens that channel view.
- Plumbing: `/bulk-operations` in `AppShell.tsx` `subheaderShell` and in `workspaceSwitchPath`; page gate stays
  `pages.bulkOperations`; command palette: "Edit products in bulk", CSV entries → Catalog transfer, 5 dead events dropped.

## 3. The grid page — top to bottom
1. **PageHeader** — crumbs · "Bulk operations" · subtitle with server counts ("340 products · 2,104 variants ·
   Shared product" / "Amazon · IT · 298 listed of 340"; "Loading…"; never 0 on a failed read).
2. **Scope bar** — DS `ScopeBar` menu "Editing": Shared product · Amazon · eBay · Shopify · Etsy (a channel needing
   reconnection is held with the reason) · Account (if > 1) · Market · Languages. URL keeps it.
3. **Tiles** (DS `MetricStrip`, each a filter) — Shared: Products · Missing required · No base price · Inactive.
   Channel: Listed here · Not listed here · Waiting for Publish · Blocked.
4. **Banners** only when true — read failed (+ Try again) · "Changes reach the 25 families on this page; 290 more
   match" · automation waiting for approval.
5. **FilterBar + chips** — Brand · Product type · Status · Listed on / Listed here · Missing required · Price range ·
   Stock (In · Low · Out) · Price follows base · Waiting for Publish.
6. **Grid** — studio surface in `GridSheet` (bounded, scrolls inside): families as a tree, open; pinned Product column;
   compact rows; title column flexes so there is no dead space on the right.
7. **Toolbar** (the studio's) — count · search (server, all pages; finds a family by a child SKU) ⇄ while rows are
   ticked: **Edit…** · **Find and replace…** · **Publish…** (channel view) · Clear · Columns ▾ (views, Customise) ·
   Rows ▾ · row height · ⋯ (Apply formula, Export CSV, Reload, Open/Close all, Formula history). Import and family
   verbs are absent with their reason ("Import a file on Catalog transfer", "Open the product in the studio").
8. **Footer** — family pager · rows · selected · save status (pending · saving · refused + "Show these rows" · saved) ·
   send note "Saved. Sends to 46 listings in about 30 seconds — ⌘Z stops it." / Amazon: "Saved · waits for Publish".

## 4. Columns (Customise offers only these; full tables in `P1-page-tree.md` §3)
**Shared product:** Product (thumb · SKU · variant) read · Title per language **edit** · Status **edit** (help: "Nexus
only — does not stop selling") · Base price **edit** · Min · Max **edit** · Cost **edit** (only with the cost rights;
dropped by the server otherwise) · Stock read (own warehouses, batched read) · FBA **locked** · Brand **edit** ·
Readiness read. Hidden: Min margin, Low-stock alert, Listed on, Product type, GTIN/EAN, Variation theme, Fulfilment (read).
**Channel × market:** Product read · Title **edit** (follows shared or own; live length mark: Amazon 75, eBay 80, Etsy
140, Shopify 255) · Price **edit** (follows base +x % or own; Amazon waits for Publish) · Sale + dates **edit** (Amazon
only) · Qty mode · Buffer read · FBA **locked** (Amazon) · Listing status read · Readiness read. Hidden: Amazon min/max
seller price, Base price, B2B, ASIN/Item ID/Channel SKU, Fulfilment, Last publish (read).
**Never written from here:** FBA quantity, fulfilment, SKU, product type, variation theme, channel ids.

## 5. Bulk actions and guards
| Action | How | Saves through |
|---|---|---|
| Set a value | type · fill handle · paste (also with a header row) · "Set every row…" | the column's studio door; one operation = one request = one ⌘Z |
| Raise / lower by % or amount · round to .99 / .90 / whole · use base price again · sale · status · brand | **Edit…** = the studio Matrix bulk Edit window, shared (Now → New, skipped rows by reason, counted held Apply, Done + Undo) + a new "round" step | same doors; the server re-checks each row and skips (and lists) a row whose value moved since the preview |
| Find and replace in titles | new DS panel + DS `ReviewChangesModal` preview (over-cap lines flagged, kept out unless confirmed) | content doors; one operation |
| Apply formula | the studio's formula window (1–1,000 products) | formula engine |
| Publish… | the existing many-products Publish window (send changes, or set Active · Inactive · Ended) | publication batches |
- **Reach guard:** before Apply on base price or a shared title the server counts: "Reaches 1,180 live listings on 9
  markets · 12 held · 3 refused (min/max, other currency)". Confirm above 200 live listings; hard cap 2,000 live pushes
  per Apply (above it: split the change). Price-cascading saves go ≤ 200 products per request.
- **Held, never disabled;** partial reach in the label ("Set 9 of 12"); left-out rows grouped by reason; toasts repeat the
  server's counts. Actions reach the loaded page only — the words say so.
- **Undo:** ⌘Z = one operation; within 30 s it stops the channel send (after SAFE-2); resets on page or scope change
  ("Undo covers this page. History keeps every change.").

## 6. Sub-pages (each: PageHeader with crumbs → content; DS only)
1. **History** — tabs **Runs** (bulk jobs: grid → `DetailModal` with items before → after; Retry failed, **Cancel** a
   running job, Roll back) · **Edits** (every sheet save: when, who, where, products, cells, result → before → after;
   needs `BulkOperation.operationId` + `userId`, an additive migration) · **Scheduled** (was `/schedules`: list, Pause /
   Resume, Delete; "Automation rules make schedules"). **Roll back is made safe:** only items still holding the run's
   value are put back, the rest are listed; stock roll back is held ("Stock moved since — count it instead"); Now → New
   + live-listing count first; the person is recorded, not a robot name.
2. **Exports** — tabs **Recent** (grid, Download, Delete; "New export" = Modal + Stepper: What → Columns → Which rows →
   Format → Name) · **Scheduled** (grid, New scheduled export, Pause / Resume, Delete). Safety: cost columns follow the
   creator's rights on every run; webhook hosts allow-listed, private addresses blocked; delivery words honest ("saved
   as a notification" when mail is off).
3. **Automation** — tabs **Rules** · **Runs** · **Waiting for approval**; rule editor on the DS rule builder (trigger →
   conditions → actions, daily cap, "Try it" dry run). Safety: a price rule needs the price right; price and stock
   actions wait for approval by default; the approver's rights are checked; the rule says it changes live prices/stock.

## 7. States, phone, keyboard
Loading = Skeleton in this layout · failed read = danger Banner + Try again (never zeros) · empty says why (filtered vs
nothing yet) · no right = held with "You need '…' to …" · save in flight = pager and scope held "Wait for the save to
finish" · 409s grouped "12 rows changed elsewhere — reloaded". Phone (390 px) = the same sheet (Product column unpins,
toolbar folds into ⋯, filters fold, sub-sidebar is a drawer). Keyboard = the studio's (Enter edits, Tab right, fill,
⌘C/⌘V/⌘Z, Shift+F10 cell menu, Enter on a product opens it in the studio).

## 8. Safety fixes (backend, before the page goes live)
| PR | Fixes | Evidence |
|---|---|---|
| SAFE-1 | fulfilment can no longer be bulk-written (bulk-set-field `fulfillmentMethod`, bulk patch `fulfillmentChannel`, bulk-job attribute `fulfillmentMethod`); `isFbaCoordinate` fails closed on `fulfillmentChannel`; bulk-set-field asks for the cost right | P3 P2-1, P2 SAFE-1 |
| SAFE-2 | a master price change cancels the listing's pending price send (undo within 30 s → exactly one send with the old price); the cascade checks Amazon min/max; bulk-save returns queued · held · refused counts; bulk-save flag `startDrafts:false` | P3 P1-2, P2-2, P1-5 |
| SAFE-3 | reach count endpoint (dry run) + cap; bulk-origin price/content sends get a lower queue priority so stock sends go first | P3 P1-1 |
| SAFE-4 | bulk-save locks all its products once, sorted, at the start; real-PostgreSQL test: a 200-family price fill next to a stock movement, no deadlock | P3 P1-3 |

## 9. Build — lanes for separate sessions
| Lane | PRs in order | Can start |
|---|---|---|
| BO-DS | DS-1 surface + toolbar into `packages/ui` (studio unchanged; markup snapshot before/after) → DS-2 undo, paste, batching → DS-3 read address as a parameter → DS-4 family pager, server search, open/close all → DS-5 find and replace | wave 1 |
| BO-API | API-1 studio read takes a list of families (deep-equal fixtures) → API-2 `GET /api/products/studio/sheet` many families, Shared (filters, `columns=`, batched stock/FBA, saved-view keys `bulk-operations:*`) → API-3 channel × market (`listed=`, no-listing cells not writable) | wave 1 |
| BO-SAFE | SAFE-1 → SAFE-2 → SAFE-3 → SAFE-4 | wave 1 |
| BO-SHELL | SHELL-1 DS area shell + Breadcrumbs (Reviews adopts, unchanged on screen) → SHELL-2 the area, sub-sidebar, labelled placeholder on the grid page | wave 1 |
| BO-HIST | HIST-1 Runs + Scheduled + Cancel on the DS → HIST-2 Edits tab (+ migration) → HIST-3 safe roll back | after SHELL-2 |
| BO-EXP | EXP-1 Recent + New export → EXP-2 Scheduled + export safety | after SHELL-2 |
| BO-AUTO | AUTO-1 Rules + approvals (+ permission fixes) → AUTO-2 rule editor + runs | after SHELL-2 |
| BO-PAGE | PAGE-1 Shared view → PAGE-2 filters, tiles, views → PAGE-3 channel × market + Publish… | after DS-4 + API-2 + SHELL-2 (PAGE-3 also API-3, DS-5) |
| BO-BULK | BULK-1 Edit… window shared + round + server re-check + reach confirm | after PAGE-1 + DS-5 + SAFE-3 |
| BO-RETIRE | RETIRE-1 Matrix page, dead dashboard, nav, palette, redirects → RETIRE-2 old matrix API | after PAGE-2 + BULK-1 |
| lead | PR-0 docs (`docs/bulk-operations/README.md`, `PLAN.md`, `BUILD-SPEC.md`, research) · start prompts · merges · baselines | now |
- **Waves (≤ 4 sessions at once):** 1 = DS · API · SAFE · SHELL → 2 = DS · API · SAFE · HIST → 3 = DS · API · EXP · AUTO →
  4 = PAGE · BULK · AUTO · EXP → 5 = RETIRE.
- Each session: own worktree from origin/main, one small PR at a time, owns only its files (`P2-build-lanes.md` §3–§4),
  merges main in (never rebase a pushed branch), heavy checks one at a time through the lock.
- Contracts fixed before wave 1: the DS sheet surface model (C1), the read endpoint (C2), the read seam (C3),
  saved-view keys (C4), page URL (C5), area nav (C6), page frame (C7), bulk source (C8), never-write list (C9)
  — written out in `P2-build-lanes.md` §5.
- Watch: the DS grid had 3 glitch-hunt commits today — look at open PRs touching `packages/ui/src/grid` before DS-1;
  every ui PR also type-checks `@nexus/factory-web` (it compiles `@nexus/ui`).

## 10. Checks per PR (light, local; table in each PR body)
Typecheck of each changed workspace (+ `@nexus/factory-web` for ui) · the tests of the changed folder · the DS guards
(`research/04-ds-recipe.md` §3.6 and its §6 tick list) · a local browser check only for big screen changes (DS-1, DS-5,
SHELL-1/2, PAGE-1/2/3, BULK-1, each sub-page): local API + local database, `NEXT_PUBLIC_API_URL` set, no worker or
scheduler, never press Publish / Push / Run now; keyboard, light + dark, 390 + 1280 px. Exact commands:
`P2-build-lanes.md` §8.

## 11. Later (not in this build)
Markets side by side · "select all N matching" as a background job · copy price from another market · scheduled change
with auto-revert · B2B prices · sale on eBay/Shopify/Etsy · stock edits per warehouse · channel quantity/buffer edits ·
aliases · per-cell history · "put back" a whole edit · title typing counter inside the editor · server sort · flat-file
powers rebuilt here (replicate to markets, pull with diff, Amazon feed for very big changes) · long text · AI bulk.

## 12. Next
1. **Design** (now): boards for every page, pop-up and state above, built from our real DS, the Reviews way.
2. You check plan + design, change what you want, and say yes.
3. Lead: PR-0 docs, then one start prompt per lane (`docs/bulk-operations/prompts/START-<LANE>.md`) for the sessions you open.

## 13. Design (done 12-08) — the boards are the spec
- Canvas "Nexus Bulk Operations — design": https://claude.ai/artifact/FKNnRvZ67CqjXM9BAHpvKS (private) · 22 boards on 7
  canvas pages (Start here · Edit in bulk · Bulk windows · History · Exports · Automation · Kit). Source files:
  `design/project/*.dc.html`; brief `design/BRIEF.md`; real DS CSS from origin/main `2b0054b320` (`design/assets/`).
- Main sidebar drawn as the real one: a 66 px strip, 344 px when open. Sub-sidebar = the button before the page title (D14).
- DS gaps found while drawing: `design/DS-GAPS-FOUND.md` (each goes into the DS PR named in its row, plus `.claude/DS-GAPS.md`).
- Plan notes found while drawing: `design/PLAN-NOTES-FROM-DESIGN.md`. The ones that change the build:
  Edit window words = the code's "Set to · Raise · Lower" + "No rounding"; Apply on > 200 live listings opens the confirm
  first; Status + Brand are new Edit fields; Automation "Waiting for approval" fills only after AUTO-1's server change;
  an all-rules Runs list needs a new read; "Try it · Test against" picker is a design guess (Owner to confirm).
