# P3: hard review of the Bulk Operations plan (2026-12-08)

Planning helper P3. I only read code: I changed no code and ran nothing. Code: `/private/tmp/bulkops-study` = origin/main
`2b0054b320`. Paths are from the repo root. **GUESS** = my inference, not proven in code.
Ranks: **P1** = fix in plan.md before any build · **P2** = must be in the build · **P3** = note.
Includes the Owner's 12-08 add-on: History / Exports / Schedules / Automation / Imports kept in a Bulk Operations
sub-sidebar area.

---

## P1: fix in plan.md before the build

### P1-1 A bulk master price or shared title has no cap and no count of what it reaches, and it holds back stock pushes
- One FIFO outbound queue for every sync type. 5 jobs at a time, 2 per account (`apps/api/src/workers/bullmq-sync.worker.ts:34-37, 96-101`).
  The queue has no priority: grep `priority:` in the queue and enqueue modules finds nothing.
- Amazon: price, quantity and content patches share ONE bucket per operation family (`PATCH /listings/2021-08-01/items`,
  `services/gateway/channels.ts:723-733`), with a default of 10 burst / 5 per s (`gateway/rate.ts:18-26`).
  eBay: ONE bucket `'all'` per account for every call (`channels.ts:728`).
- GUESS (arithmetic): 500 families × ~10 variants × ~3 following live listings ≈ 15k PRICE_UPDATE rows. At 2 jobs per account,
  that is about an hour per channel account. In that hour, QUANTITY_UPDATE rows from sales wait behind the price rows,
  so FBM/eBay stock goes stale and we can oversell.
- **Fix (plan):** (a) Before Apply, a server dry-run shows: "Reaches N live listings on Amazon/eBay/Shopify. M held
  (paused or draft), K refused (other currency, min/max)." (b) A hard cap per Apply on live pushes. GUESS: 2,000.
  Above the cap the Owner decides: split the change, or use the Amazon `JSON_LISTINGS_FEED` path (it exists for the
  flat file: `services/amazon-flat-file-feed.service.ts`). (c) `useActionConfirm` above a threshold (e.g. 200 listings).
  (d) A backend task: bulk-origin rows get a lower BullMQ priority, or QUANTITY_UPDATE gets its own lane.

### P1-2 The "30 s undo window" does not undo a master price
- The master cascade cancels only HELD (SKIPPED) rows (`services/master-price.service.ts:406`). Each change queues a NEW
  PENDING row (`:370-381`). The channel price door, in contrast, cancels every pending PRICE_UPDATE of the listing
  first (`services/pim/channel-price-write.service.ts:15, 682, 718, 735`).
- Dispatch sends the price stored in the row, `payload.price` (`services/outbound-sync.service.ts:438-449, 1477`). It
  does not re-read the listing the way quantity does (`resolveDispatchQuantity`, `:512-524`).
- So ⌘Z within 30 s gives two pushes per listing. Worse: a first row that failed retries 30/120/600 s later (`:130`)
  and can land AFTER the undo. The live price then differs from what Nexus shows. Content rows re-read the text at
  dispatch (`:1455-1461`), so a title undo is correct but costs double calls.
- **Fix:** in the same transaction, the master cascade cancels the listing's PENDING PRICE_UPDATE rows (the door's
  `replaceable` rule), or dispatch re-reads `ChannelListing.price`. Test: change, then undo within 30 s → exactly one
  PENDING row, carrying the old price.

### P1-3 Long transactions and product locks repeat the 09-29 deadlock pattern
- bulk-save is ONE transaction: up to 2,000 units, 120 s (`services/products/bulk-save.service.ts:40-43`).
- Each master price takes `lockProductStock` (`master-price.service.ts:222-226`) inside that outer transaction
  (`services/products/bulk-edit.service.ts:3378-3386`, `tx: activeDatabaseTransaction()`). The locks pile up in unit
  order and are held until commit, so order-driven stock writers wait (`services/stock-lock.ts` header: every stock
  writer takes this lock FIRST, sorted by id).
- GUESS: the order differs from the sorted multi-product lockers, so a deadlock is possible. One deadlock restarts the
  whole 2,000-unit transaction, up to 4 times (`services/products/sheet-stamp-door.ts:193`).
- **Fix:** on the client, chunk price-cascading operations to ≤ 200 products per request (measure). On the server, lock
  all of a request's products at the start in ONE sorted `lockProductStock` call. Prove it with a 200-family price
  fill in `scripts/run-real-postgres-tests.mjs` that runs alongside a stock movement.

### P1-4 Amazon prices on the bulk page are a dead end with the sheet door
- In a channel view, an Amazon LIVE listing saves an offer DRAFT, sent only on Publish
  (`services/pim/amazon-offer-writes.ts:1-14`).
- Publish works one product at a time (`routes/publish-actions.routes.ts:56, 70, 80`). The listings bulk action refuses
  publish (`routes/listings-syndication.routes.ts` ~2381). No multi-family publish exists.
- The same view also behaves differently per channel: eBay/Shopify/Etsy prices go live after 30 s (price door), and a
  master price reaches Amazon followers LIVE after 30 s.
- **Fix (plan decision):** day one, Amazon channel-price cells are HELD with a reason ("Amazon prices save for Publish
  — open the family to publish"). Otherwise the cell shows a "waiting for Publish" mark and the header counts the
  families waiting. Building a bulk "Publish offer drafts" is a separate backend item. Each view says what goes live,
  and when.

### P1-5 A channel-view paste creates draft listings for whole families
- The first channel-scope save on a coordinate with no listing runs `ensureDraftListings({ family: true })`
  (`bulk-edit.service.ts:2155-2195`). A paste down a market therefore starts inert drafts for every family that has no
  listing there.
- GUESS: in ONE bulk-save, the first variant's unit creates the drafts for the whole family. Its siblings carry
  version 0, and against an existing row that is a 409 (`:2177-2181`; tests
  `bulk-edit-new-market.vitest.test.ts:165, 181`). Check this with a test.
- **Fix:** the catalogue read marks no-listing cells `writable:false` with the reason "No <channel · market> listing
  yet — start it in the product's studio". Add a bulk-save flag `startDrafts:false` (sent by the bulk page) so the
  writer refuses instead of creating. Or channel views list only products that HAVE a listing there, plus the count of
  the rest.

### P1-6 The read: stock and FBA columns cost one Matrix read per family
- Studio stock and FBA cells come from ONE `getMatrixRead` per family, on channel scope only
  (`services/pim/studio-sheet.service.ts:2038-2041`, `services/pim/studio-stock.ts` header). FBA is shown on the
  Amazon sheet only.
- The Matrix read takes ~840 ms per family on GALE (`services/pim/matrix.service.ts:8`). GUESS: 7–84 s for 100
  families. The studio's master view has no stock column, so "stock read-only" in the Master view is a NEW column.
- **Fix:** the multi-family read gets ONE batched stock query (WAREHOUSE `StockLevel` grouped by product, plus the
  `AMAZON-EU-FBA` sum) and a `columns=` parameter, so unused columns are never built. Default page ≤ 50 families,
  measured with `Server-Timing`.

### P1-7 The DS move collides with active lanes and with the factory app
- `packages/ui/src/grid` got 3 commits TODAY (glitch hunt #3026, #3032, #3034).
- `apps/factory-web` uses `GridSheet`, e.g. `areas/products/options/record/view/OptionsTab.tsx`,
  `portal/customer/orders/view/PortalListView.tsx`.
- About 77 import sites to rewrite: sheetUndo 21, bulkOperation 10, SheetToolbar 7, useSheetColumns 6,
  sheetSaveStatusStore 6, sheetGridStates 6, …
- Tests and guards that pin these files by path:
  - `_studio/sheet/channelIdControl.mount.vitest.test.ts:43`: `vi.mock('./ProductSheetSurface')` stops catching
    anything once the file moves.
  - `sheetControl.wiring.vitest.test.ts:10, 41` reads the adapters and `useSheetControl.tsx` by path.
  - `saveSettle.vitest.test.ts:180` pins the `useSheetUndo(...)` source text.
  - `scripts/check-editor-open.mjs:213-228` and `check-layout-v2.mjs:111-125` stamp the paths (inside a try, so they
    report MISSING rather than crash).
  - `check-presence-vocabulary.mjs:82` uses `readFileSync` on `sheet/SheetFooterNote.tsx`, so it crashes if the file
    moves. It is not in run-static-gates, and it is already stale.
- App imports that must become props or slots: `SheetFooterNote` (`useStudioDiscovery`, workspace `Link`),
  `SheetToolbar` (`../contracts`, `../viewChips`), `ProductSheetSurface` (`StudioDock`, `useStudioScope`,
  `useViewChips`), `bulkOperation` (`getBackendUrl`, `sendCommand`).
- The PES claims ledger is dormant: the main checkout's copy was last written 2026-10-05 and origin/main last changed
  it 2026-09-30. No commit has touched `_studio` since the DS move (#821, 2026-10-28). So nobody else is in the studio
  now, but the DS grid is busy.
- **Fix:** move in small PRs with no behaviour change (surface + model + toolbar → undo + paste → batching core). Each
  PR runs the studio vitest folder, the DS tests, `typecheck -w @nexus/web` and the factory-web typecheck. Change
  `GridSheet` only additively (opt-in props), so factory pages stay unchanged. Claim the files before starting.

### P1-8 History (sub-sidebar): rollback is unsafe as it is
- PRICING rollback writes `beforeState.basePrice` back with NO check that the price still holds the job's value. It
  goes through the live cascade (30 s), and the actor is recorded as `'bulk-action-rollback'`, not the person
  (`services/bulk-action.service.ts:1281-1293`).
- INVENTORY rollback computes its change from the stale `Product.totalStock` and books it as MANUAL_ADJUSTMENT on the
  default location (`:1295-1318`; totalStock lands on IT-MAIN, `stock-movement.service.ts:457-462`). Rolling back an
  old job wipes out the sales made since, so we oversell.
- STATUS rollback has been Nexus-only since 10-01 (`master-status.service.ts:4-16`). The 09-13 audit (ENDED/ERROR
  listings skipped while the rollback reports success, `docs/audits/2026-09-13-presence/audit-full.md:4400-4418`)
  is outdated, but the button must say "Nexus status only — channels unchanged".
- **Fix:** roll back only items whose current value still equals `afterState`, and list the rest. Hold INVENTORY
  rollback ("Stock moved since — count it instead"). Show Now → New and the count of live listings reached before it
  runs. Record the person as the actor. Retry-failed re-runs live writes, so it gets the same preview.

---

## P2: must be in the build

**P2-1 FBA: the fulfilment write hole (exact fix).**
- The 4 quantity guards hold:
  - PB refuses `stock_fba` (`bulk-edit.service.ts:1061-1064`).
  - The Matrix refuses live Amazon-managed listings (`services/pim/matrix-write.service.ts:183-203`).
  - Stock movement refuses the FBA location (`stock-movement.service.ts:465-471`).
  - The Amazon patch builder drops the quantity for FBA (`outbound-sync.service.ts:452-462`, verdict at `:1390`).
- The hole: `POST /api/products/bulk-set-field` accepts `fulfillmentMethod` (`routes/products-catalog.routes.ts:2140-2145`)
  and skips the Matrix's confirmed Convert verb. `isFbaCoordinate` treats `Product.fulfillmentMethod` as one of five
  OR'd signals (`lib/amazon-fulfillment.ts:6-14`). Clearing it flips the verdict when the other four are absent: FBA
  stock 0, no active FBA offer, and a stale FBM marker on the listing (the case `outbound-sync.service.ts:1362-1366`
  calls real). A merchant quantity then goes out and turns the offer into FBM.
- PB `fulfillmentChannel` (`bulk-edit.service.ts:1438`, `services/pim/master-field-gate.ts:47`) writes
  `Product.fulfillmentChannel`, which `isFbaCoordinate` does not read. Lower risk (GUESS).
- The only web caller of bulk-set-field is `products/_modals/SetFieldModal.tsx`, mounted only by the dead
  `BulkActionBar`. So the hole is reachable through the API only.
- Fix, in one PR before the page ships:
  1. bulk-set-field: delete the `fulfillmentMethod` handler and answer 400 "Fulfilment changes use the Matrix's Convert
     verb". Gate `costPrice`/`minMargin` on `pricing.costs.edit`; today the route checks no permission at all
     (`:2092-2211`).
  2. PB: refuse `fulfillmentChannel` per cell, with the Matrix sentence. Grep `bulk-upload.service.ts` and
     `flat-file/registry/master-fields.ts` before removing it from `ALLOWED_MASTER_FIELDS`.
  3. `isFbaCoordinate`: also treat `product.fulfillmentChannel === 'FBA'` as evidence (fail closed).
  4. Vitest for each of the above.

**P2-2 A master price does not check Amazon's own min/max.**
- `amazonSellerBoundsRefusal` runs only in the price door and at dispatch (`outbound-sync.service.ts:1474-1482`). It is
  not in `master-price.service.ts` or `follower-price.ts`.
- So a bulk −10% saves in Nexus while the Amazon rows FAIL and are not retried: Nexus no longer matches Amazon.
- Also, bulk-edit throws the cascade's result away: grep for `queuedSyncIds|boundsRefused` in `bulk-edit.service.ts`
  finds nothing. The client never learns queued / held / refused counts.
- **Fix:** the dry-run and the apply return per listing: queued · held · refused (currency, Product bounds, Amazon
  bounds). The toast uses the server's counts.

**P2-3 Bulk actions (set, adjust %, add an amount, round .99/.90, follow master again) must be computed on the server
when they apply.**
- `Product.version` is not bumped by 124 other writers (`bulk-edit.service.ts:161-185`), so a value computed in the
  browser can silently overwrite a repricer's or a schedule's change.
- The FormulaBulk engine already does preview → apply with a stale check, per-row before/after, an operationId and an
  undo (`services/pim/mapping/formula-bulk.service.ts:83-95, 132-135`; route cap 1–1,000 at
  `routes/cell-formula.routes.ts:236`).
- Reuse it: raise the cap to 2,000, and file history per run, not under the first row's family (`:87-89`).

**P2-4 Say the true scope.** The client row model can only reach loaded rows. Labels say "on the 100 families of this
page", never "all N matching". If the Owner wants every matching row, that is a server job.

**P2-5 Undo and the run record.**
- Sheet undo lives in the browser only. A page or filter change drops the rows and their versions: clear the undo stack
  then, and say so.
- bulk-save writes ONE `BulkOperation` per unit. It has no `userId` and no client operationId
  (`bulk-edit.service.ts:3442-3452`; the schema has `userId` but no operationId column). History would list 2,000
  anonymous rows per paste.
- Fix: an additive migration `BulkOperation.operationId` (+ index), set `userId`, and do the run-level undo through
  FormulaBulk (P2-3).

**P2-6 Readiness rebuilds for many families.**
- Above 2 families, families are marked pending and rebuilt in the background. One rebuild = 3–5 s and ~1,000
  statements, and the drain stays Serializable (`services/pim/readiness-index.service.ts:73-86`).
- GUESS: 500 families ≈ 25–45 min of rebuilds, with more restarts of studio saves meanwhile.
- No readiness or progress columns on the bulk page. Add the note "Checks queued for N families".

**P2-7 Versions and 409s at scale.**
- Channel views carry `ChannelListing.version` for each coordinate; 89% differ from the product's
  (`services/pim/sheet-rows.service.ts:102-112`). Master views carry `Product.version`.
- `readBack`/`readBackBatch` re-read the whole family URL. The catalogue adapter must re-read only the conflicting ids
  in ONE call (add `ids=` to the multi-family read), never the page.
- Group the 409s in one note: "12 rows changed elsewhere — reloaded".

**P2-8 Cost is protected only by a key-name response hook.**
- `lib/auth/field-filter.ts:20-40` strips keys in preSerialization, and is a no-op in shadow mode. The sheet reads do
  not gate cost themselves (`sheet-rows.service.ts:439` selects `costPrice`; no costs check in
  `studio-sheet.service.ts`).
- The pooled wire sends repeated patches once, in a pool without their key (`packages/shared/sheet-cell-wire.ts:228-253`).
  GUESS: a repeated cost value can survive the strip, unlabeled.
- **Fix:** the new read drops cost and margin columns server-side when the caller lacks `financials.costs.view`. The
  column shows "held, you need …".

**P2-9 Row-level security.**
- Use only `prisma` from `apps/api/src/db.ts`. Raw SQL (the sale window `$queryRawUnsafe`,
  `services/pim/sale-window.ts:28, 44`) gets no workspace filter, only RLS.
- After-commit or background steps use `captureWorkspace()`. Any cache is a `WorkspaceCache`
  (`services/pim/sheet-columns.service.ts:5, 1339`).
- Test: two workspaces with the same SKU; the read returns only its own rows.

**P2-10 Shared components stay exactly the same.**
- ONE surface with slots (chips, languages, drawer, footer note). "catalogue" is a scope `kind` that selects a whole
  coherent set, which the Owner's rule allows; it never takes free-text copy props.
- Toolbar `absent` reasons and footer words come from the kind.
- New DS powers (find & replace, family pager / load more, server search, collapse all) go into `packages/ui` as
  opt-in props.

**P2-11 Sub-sidebar area: Exports, Automation, Schedules, Approvals.**
- **Exports:**
  - Cost price is an export column (`app/bulk-operations/exports/ExportsClient.tsx:60`).
  - Export writers bypass the financial hook (`field-filter.ts` header). The export services have no filter (grep: 0).
  - A scheduled webhook POSTs the file to any http(s) URL with a raw `fetch` (`services/scheduled-export.service.ts:109-111`,
    ~`:301`): data leaves the site, and internal addresses can be targeted (SSRF).
  - "email" only writes a Notification unless outbound mail is on (`:9-12, 248-249`), so the UI must not say
    "emailed".
  - Fix: filter by the creator's permissions on each run, allow-list webhook hosts and block private IPs, use honest
    delivery words.
- **Automation:**
  - Rules call `createJob` → `processJob` directly: live price and stock jobs with no person
    (`services/automation/bulk-ops-actions.ts:126-134, 195-204`).
  - `createJob` checks the price permission only when `can` is passed (`bulk-action.service.ts:544`). I found no price
    check in `routes/bulk-automation-rules.routes.ts` (grep). GUESS: a person with only `products.bulk.run` can set up
    a price rule.
  - Fix: saving a price rule needs `products.price.edit`; price and stock actions go through `BulkAutomationApproval` by
    default; dry-run is on by default; the rule says it changes live prices or stock.
- **Schedules:** each fire is a real job, and no create form exists today. Do not add one without the same preview and
  reach count.
- **Approvals:** check that the resume checks the approver's price permission (GUESS: not checked).

**P2-12 The flat file still leans on `/bulk-operations`.**
- `components/flat-file/FlatFileGrid.tsx:20-23` imports `app/bulk-operations/components|lib`, so do not delete them
  with the old page; repoint them to `_shared/bulk-edit` first (FF0 F14).
- `products/ebay-flat-file/ChannelStrip.tsx:50, 63-66` keeps people on `/bulk-operations?channel=`.
- Command palette `components/CommandPalette.tsx:128, 163-192, 297-303, 362-378`: wrong labels and events nobody
  listens to.

**P2-13 Title caps are not checked before a live send.**
- The content cascade queues CONTENT_UPDATE with no cap check (`services/master-content.service.ts:163-175`).
- The Amazon spec has no 75-character rule (grep). eBay group titles are silently cut to 80
  (`services/ebay-variation-push.service.ts:1685-1686`).
- Find & replace previews count rows over each channel's cap (eBay 80, Etsy 140, Amazon 75 / 200) and keep them out of
  Apply unless the person confirms.

**P2-14 No dead space on the right.** The short column list will not fill a wide `GridSheet`: give the title column
flex, and check at 1280 and 1920.

**P2-15 Honest Status column.** `Product.status` is Nexus-only (`master-status.service.ts:4-6`). Its help says "does
not stop selling — the listing status / Publish does".

---

## P3: notes
- eBay allows 150–250 revisions per listing per day: repeated paste / undo cycles burn them.
- Shared seller accounts: `reserveSharedCoordinates` (`services/outbound-rows.ts`) refuses some coordinates; the count
  of what a change reaches must include them.
- Channel views need an account pick when a business has two accounts on one channel (the studio read takes
  `accountId`).
- Saved views of `/catalog/matrix` (`catalog/matrix/_shared/savedViews.ts`) are lost behind the redirect: migrate them,
  or say so. Its Stock ✎ column writes legacy `totalStock`, so retiring the page removes a hazard.
- A new column builder must be added to `BUILDERS` in `scripts/check-sheet-editor-coverage.mjs:38-48` (a static gate).
- `/api/products/operational-impact` (cap 200) can be reused for reach counts once its cap is raised.
- "Follow master again" on an Amazon live listing may only throw away the draft ("on a live listing a reset discards
  that column's saved change", `amazon-offer-writes.ts:11-12`). GUESS: check before labelling the action.
- The main checkout has an uncommitted 401-line diff in `docs/pes-claims.md` (old 10-05 entries). It is not ours: do
  not commit it.

---

## Spot-checks of research claims

| # | Claim (source) | Checked at | Result |
|---|---|---|---|
| 1 | `/bulk-operations` imports the flat-file clients (research §Summary) | `apps/web/src/app/bulk-operations/page.tsx:13-16` | PASS |
| 2 | Page key `pages.bulkOperations` (§1) | `apps/web/src/lib/auth/nav-permissions.ts:42` | PASS |
| 3 | `GET /products/sheet`, ≤ 200 families (§Summary, §8) | `routes/products-sheet.routes.ts:14, 86` | PASS |
| 4 | The surface imports `useStudioScope`/`useViewChips` and mounts `StudioDock` (§8) | `ProductSheetSurface.tsx:8, 20-21, 80` | PASS |
| 5 | Nav rows Matrix / Bulk Operations (§8) | `app/_shared/app-nav.ts:121, 128` | PASS |
| 6 | `subheaderShell` in AppShell (§4) | `components/layout/AppShell.tsx:99` | PASS |
| 7 | Inline readiness for ≤ 2 families (R3 §5.9) | `readiness-index.service.ts:86` | PASS |
| 8 | bulk-save 2,000 / 10,000 / 120 s (§Summary) | `bulk-save.service.ts:40-43` | PASS |
| 9 | Amazon bucket 10 / 5 per s (§6) | `gateway/rate.ts:18-26` | PASS |
| 10 | A channel write creates a draft (§7.2) | `bulk-edit.service.ts:2155-2195` | PASS (creates for the whole family; sibling 409 is my GUESS) |
| 11 | FBA refused in 4 places (§3) | `bulk-edit:1061-1064`, `matrix-write:183-203`, `stock-movement:465-471`, `outbound-sync:452-462` | PASS |
| 12 | bulk-set-field writes `fulfillmentMethod` and cost with no permission check (§7.4, §7.8) | `products-catalog.routes.ts:2092-2211` | PASS |
| 13 | Content cascade to Amazon/eBay/Shopify only (§3) | `master-content.service.ts:20, 163` | PASS |
| 14 | A pin needs one listing, else 409 (§3) | `services/pim/content-write.ts:73` | PASS |
| 15 | `workspaceSwitchPath` lacks `/bulk-operations` (§4) | `lib/workspaces/paths.ts:51-54` | PASS |
| 16 | `MasterSheetProps` at `useMasterSheetAdapter.tsx:117-122` (R2 §5) | defined at `:101` | FAIL (line drift) |
| 17 | "up to 5 restarts" (R3 §2) | `sheet-stamp-door.ts:193` = 4 | PARTIAL |
| 18 | "30 s hold (undo window)" (§Summary) | master cascade `master-price.service.ts:406` vs door `channel-price-write.service.ts:718` | PARTIAL: true for the price door, false for the master cascade (P1-2) |
| 19 | Fulfilment flip via PB `fulfillmentChannel` (§3, §7.4) | `lib/amazon-fulfillment.ts:6-14` reads `fulfillmentMethod` only | PARTIAL: the reachable flip is bulk-set-field `fulfillmentMethod`, API only |
| 20 | "History rollback of a STATUS job can revive ended/errored listings" (R1 §5) | `audit-full.md:4400-4418`; `master-status.service.ts:4-16` | FAIL: the audit says it UNDER-restores; status has been Nexus-only since 10-01 |
| 21 | The sheet host height is calculated (R4 §1.3) | `packages/ui/src/grid/theme/grid.css:1403` | PASS |
| 22 | Formula bulk takes 1–1,000 products (R2 §4) | `routes/cell-formula.routes.ts:236` | PASS |
