# R3 — Bulk Operations grid: where each value lives, how it is read and saved, how it reaches the channels

Research only. Study tree: `/private/tmp/bulkops-study` (detached at origin/main `2b0054b320`). Paths below are relative
to that tree. **CHECKED** = read in the code at that path:line. **GUESS** = inferred, not proven.

## 0. The short answer

- The studio has **two grids**, and they save through **two doors**:
  1. **Product sheet** (the Information page). Read: `GET /api/products/:id/studio/sheet`, one family per call
     (`apps/api/src/routes/product-studio.routes.ts:609`). Save: `PATCH /api/products/bulk` (one row) and
     `POST /api/products/bulk-save` (one fill/paste/undo) → the one row writer `applyProductBulkEdits`
     (`apps/api/src/services/products/bulk-edit.service.ts:538`). CHECKED.
  2. **Matrix** (channels × markets: price, sale, B2B price, quantity mode/qty/buffer, fulfilment, "sells from").
     Read/write: `GET|PATCH /api/products/:id/studio/matrix` + verbs + revert
     (`apps/api/src/routes/studio-matrix.routes.ts:110-142`), one family per call. The product sheet's stock columns
     ARE the Matrix's cells and save through the Matrix door (`apps/api/src/services/pim/studio-stock.ts:1-20`). CHECKED.
- **No person's write in the studio asks for approval.** It saves directly, with version checks. Approvals / change
  plans exist only for Claude's (MCP) tools (`apps/api/src/services/agents/approval-gate.service.ts`,
  `change-plan.service.ts`). CHECKED: no product, pim or products route/service imports the approval gate.
- **A catalogue-wide read already exists:** `GET /api/products/sheet` (the "master sheet", MS.2): one market, a page of
  FAMILIES (≤ 200), 3 queries, no N+1 (`apps/api/src/routes/products-sheet.routes.ts:78`,
  `apps/api/src/services/pim/sheet-rows.service.ts:449`). It has master values + one listing summary per coordinate,
  but NOT the Matrix cells (sale, B2B, rule %, stock mode/buffer, FBA). Its web page (`apps/web/src/app/products/_sheet/`)
  is mounted only in `design/grid-lab` (CHECKED by grep), so it is a working but unused base.
- **Nothing in the row writer calls a channel.** It only stores; channel changes leave through the outbound queue
  (`OutboundSyncQueue`), created by four delegated services (master price, stock movement, shared content, channel
  price door), each with a 30 s hold, then the worker → channel clients → the gateway. CHECKED: 0 outbound-row calls in
  `bulk-edit.service.ts`, `bulk-save.service.ts`.

## 1. One row per column

Abbreviations: **PB** = `PATCH /api/products/bulk` (`apps/api/src/routes/products.routes.ts:930`); **BS** =
`POST /api/products/bulk-save` (`apps/api/src/routes/products-bulk-save.routes.ts:28`); **MX** = Matrix routes
(`studio-matrix.routes.ts`); **SS** = studio sheet read (`product-studio.routes.ts:609` → `getInformationSheet` /
`studio-sheet.service.ts`); **MS** = master sheet read `GET /api/products/sheet`; **Q30** = an `OutboundSyncQueue` row
held 30 s (undo window), then the worker. Schema = `packages/database/prisma/schema.prisma`.

| Column | Field (schema line) | Read (studio; many products) | Write (studio) | Approval? | Reaches channels | Notes |
|---|---|---|---|---|---|---|
| SKU | `Product.sku` (100); per-listing `ChannelListing.channelSku` (1620) | SS; MS (`sheet-rows.service.ts:436` select) | PB field `sku` (master) or `channel_sku` (`channel-field-map.ts:23`) → `setChannelSku` door | No | Master rename: listings a channel holds KEEP the old SKU, drafts follow the new (`bulk-edit.service.ts:1693-1698`) | CHECKED. **Do not bulk-write**: uniqueness + live-move rules; read-only in the bulk grid. |
| Product / family name (master title, source language) | `Product.name` (101) = source tier in primary language `NEXUS_PRIMARY_LANGUAGE` default `it` (`pim/content-locale.ts:7`) | SS; MS (resolved per locale, `sheet-rows.service.ts:520-545`) | PB/BS field `name` with `contentAddress` tier `source` → `writeContent` (`pim/content-write.ts:31-58`) | No | Cascades to every listing that shows the shared text: `CONTENT_UPDATE` Q30 for AMAZON, EBAY, SHOPIFY only (`master-content.service.ts:20,163`); paused / still-draft / unreviewed = not queued | CHECKED. Etsy not in `CONTENT_CHANNELS` → Etsy text goes only on Publish. A listing with its own text (pin or legacy snapshot) keeps it (`content-resolver.ts` `listingShowsSharedContent`). |
| Master title per language | `ProductTranslation.name` (14899), unique per product+language | SS with `locale` / `locales`; MS with the market's locale | PB/BS tier `language` → `writeTranslation` (`pim/translation-write.ts:95`) | No | Same cascade as above (calls `masterContentService.update`) | CHECKED. Refused if the row holds unreviewed AI text drafted since the read (`sheet-stamp-door.ts:21-27`). |
| Listing title per channel × market | `ChannelListingTranslation.name` (22823) = "pin" tier; legacy pins `ChannelListing.titleOverride` (1771) / `title` (1633) + `followMasterTitle` (1740) | SS channel scope (resolved: pin → language → source, `content-resolver.ts:200-221`); MS does NOT carry it (master values only) | PB/BS tier `pin` → `writeContent` pin branch (`content-write.ts:59-101`) | No | **Nothing queued.** Pin write stores + audits only (no outbound row in `content-write.ts:89-101`); sent on Publish | CHECKED. Needs ONE existing listing on that coordinate, else 409 (`content-write.ts:73`). |
| Bullets / description / keywords | `Product.bulletPoints` (129), `description` (128), `keywords` (131) + same three tiers | SS; MS | Same content router as title | No | Same as title | **Recommend OUT of scope** for the bulk grid (long text, per-language review gate). Same path if added later. |
| Image thumb | `ProductImage.url` (2569), face = isPrimary → first MAIN → lowest sortOrder (`product-read-cache.service.ts:44-58`); cached in `ProductReadCache.imageUrl` | Products list `GET /api/products` (cache); not in MS | Read-only here (media plan pages) | — | — | CHECKED. Display only. |
| Status (draft / active / inactive) | `Product.status` (143) | SS; MS (filterable `status=`) | PB `status` (validated ACTIVE/DRAFT/INACTIVE, `bulk-edit.service.ts:1427`) or `POST /products/bulk-status` (≤200, `products-catalog.routes.ts:883,906`) → `masterStatusService` | No | **Nexus-only.** Touches no listing, queues nothing (`master-status.service.ts:1-20`) | CHECKED. Channel selling state is per listing: `PUT …/studio/publish-actions/status/:target` (`publish-actions.routes.ts:1-18`), sent by Publish. |
| Master price | `Product.basePrice` Decimal(10,2) (102) | SS; MS (`basePrice`); products list | PB `basePrice` → `masterPriceService.update` (`bulk-edit.service.ts:3381`) | No (needs `products.price.edit`, `bulk-edit.service.ts:279-291`) | Every listing with `followMasterPrice=true` recomputed by its rule → `PRICE_UPDATE` Q30 (`master-price.service.ts:1-60`) | CHECKED. Refused per listing: other currency than master, outside floor/ceiling; held: paused or still-draft. |
| Listing price per channel × market | `ChannelListing.price` (1638) = what the push sends; `priceOverride` (1773) kept equal; `followMasterPrice` (1742); `pricingRule` (1642), `priceAdjustmentPercent` (1643) | MX read (`price` cell = `ChannelListing.price`, `matrix.service.ts:25`); SS channel scope; MS `listings[coord].price` = `priceOverride ?? price` (`sheet-rows.service.ts:620`) | MX cell `price` → `writeChannelPrices` (`channel-price-write.service.ts`); PB/BS: eBay/other `price` column → same door (`bulk-edit.service.ts:2207-2225`), needs the listing version; **Amazon price on the sheet = offer DRAFT on a live listing, sent on Publish** (`pim/amazon-offer-writes.ts:1-14`) | No (`products.price.edit`) | Pin: `PRICE_UPDATE` Q30; `null` = follow master again; held when paused / draft (`follower-price.ts:47-49`) | CHECKED. Follow vs pinned = `followMasterPrice`. Two Amazon behaviours (Matrix = live, sheet = draft) — the plan must pick one. |
| Sale price / window | `ChannelListing.salePrice` (1639) + `salePriceStart/End` (NOT in schema; raw SQL, `pim/sale-window.ts:1-12`) | MX `sale` cell; `readSaleWindows` batches listing ids | MX `salePrice` → price door; needs both dates (Amazon schedule) | No (`products.price.edit`) | Rides the same `PRICE_UPDATE` (price + sale together) | CHECKED. Columns exist only where migrated (`saleWindowColumnsExist`). |
| Scheduled price | `ScheduledProductChange` (15886), kind `PRICE` / `STATUS` | `GET /api/products/:id/scheduled-changes` (≤100, `pricing/scheduled-price.service.ts:14`) | `POST /api/products/:id/scheduled-changes` (`products-catalog.routes.ts:2039`) | No | Cron applies via master price service at `scheduledFor` | CHECKED (store + routes); cron path GUESS. Per product only; no bulk route. |
| Amazon Business price / tiers | `ChannelListing.businessPriceRule/Percent/businessPrice/businessTiers` (1648-1652) | MX business cells; SS shows them read-only (`studio-stock.ts:16-18`) | MX `businessPrice` / `businessTiers` → `business-price-write.service.ts` | No (`products.price.edit`) | `BUSINESS_PRICE_UPDATE` Q30 (`business-price-write.service.ts:17-21`) | CHECKED. Amazon only, never a parent. |
| Cost | `Product.costPrice` (229) | SS/MS (`costPrice` in select); **stripped from responses without the costs permission** (`lib/auth/financial-fields.ts:34`, `field-filter.ts`) | PB `costPrice` (needs `pricing.costs.edit`, `bulk-edit.service.ts:281,289`); `PATCH /api/products/costs` (`product-costs.routes.ts:16`) | No | Never sent to a channel | CHECKED. `bulkSetCosts` = loop of single updates, no audit row, silently cut at 5000 (`product-costs.service.ts:76-96`). |
| Min / max price, min margin | `Product.minPrice` (231), `maxPrice` (232), `minMargin` (230) | SS; MS | PB (price fields need `products.price.edit`) | No | Not sent; every price write REFUSES a price outside them (`price-bounds.service.ts:1-27`) | CHECKED. Master currency only. |
| Stock (own warehouses) | `StockLevel.quantity` per `StockLocation` type `WAREHOUSE` (9844, 9907) | GraphQL `Inventory.poolTotal` (`graph/schema.ts`); `GET /api/stock/product/:id`; products list rolls StockLevel up live | `POST /api/stock/adjust-locations` (≤500, `stock.routes.ts:2379`) → `adjustOneLocation` → stock movement | No | Stock movement cascades to listings that follow stock → `QUANTITY_UPDATE` (`stock-movement.service.ts:768-770`) | CHECKED. `Product.totalStock` (103) is legacy + "measurably stale" (`list-products.service.ts:289-292`); PB `totalStock` lands on IT-MAIN only (`stock-movement.service.ts:458-462`). Use per-location writes. |
| Listing quantity mode / qty / buffer | `ChannelListing.followMasterQuantity` (1743), `quantity` (1656), `stockBuffer` (1588), `syncPaused` (1751) | MX `sync` cell; SS `stock_mode/qty/buffer` (from one Matrix read per family) | MX `syncMode` / `syncQty` / `syncBuffer`; PB refuses these keys (`bulk-edit.service.ts:1057`) | No (`inventory.adjust` for source) | `QUANTITY_UPDATE` Q30; Amazon EU region cell writes every EU row in one transaction (`matrix-write.service.ts:28-29`) | CHECKED. |
| Amazon FBA quantity | `FbaInventoryDetail` (10397) / FBA mirror location `AMAZON-EU-FBA` | MX `fba` (read only); SS `stock_fba` locked (`studio-stock.ts:13-15,49`) | **None.** PB refuses `stock_fba` (`bulk-edit.service.ts:1062`); MX refuses any write on an Amazon-managed live offer (`matrix-write.service.ts:183-203`); stock movement refuses the FBA location (`stock-movement.service.ts:465-470`) | — | Never. `buildAmazonListingPatch` drops the quantity for FBA (`outbound-sync.service.ts:452-462`) | CHECKED. Owner rule holds in code; the grid must show it read-only. |
| Brand | `Product.brand` (116); channel overrides in `ChannelListing.overrideData` (1706) / `platformAttributes` (1663) | SS; MS | PB `brand` (master) or `attr_brand` + `target:'channel'` | No | **Not queued** by the writer; goes on Publish (GUESS for the publish part; CHECKED that the writer queues nothing) | Also `POST /products/bulk-set-field` (≤200, audited, `products-catalog.routes.ts:2092`). |
| GTIN / EAN / UPC | `Product.gtin` (301), `ean` (115), `upc` (114) | SS; MS | PB: `gtin` 8–14 digits or refused (`bulk-edit.service.ts:1399`); all barcodes checked + duplicates WARNED, stored anyway (`:1680-1690`) | No | Not queued; on Publish (GUESS) | CHECKED. Per variation (`PER_VARIANT_KEYS`, `sheet-columns.service.ts`). Bulk paste of barcodes is risky (duplicates only warn). |
| Category / product type | `Product.productType` (147); family + categories via classification | SS; MS (`productTypes=` filter) | PB `productType`; `PATCH /api/products/:id/studio/classification` (version-checked, `product-studio.routes.ts:491`) | No | Not queued; changes the Amazon schema and so the columns | CHECKED. Keep read-only in the bulk grid. |
| Fulfilment (FBA / FBM) | `Product.fulfillmentMethod` (134), `fulfillmentChannel` (275); `ChannelListing.fulfillmentMethod` (1597) | MX `fulfilment` cell | MX: a direct cell write is refused, only a confirmed verb converts (`matrix-write.service.ts:95-100`). **But** PB accepts `fulfillmentChannel` (`master-field-gate.ts`, `bulk-edit.service.ts:1438`) and bulk-set-field accepts `fulfillmentMethod` (`products-catalog.routes.ts:2140`) | No | `isFbaCoordinate` reads `Product.fulfillmentMethod` (`lib/amazon-fulfillment.ts`) | CHECKED. **Never in the bulk grid** (see risks). |

## 2. Existing bulk write endpoints and their limits

| Endpoint | Limit | Transaction / partial | Undo | Notes |
|---|---|---|---|---|
| `PATCH /api/products/bulk` | 1000 changes (`bulk-edit.service.ts:595`), 5 MB, 300/min (`products.routes.ts:937-946`) | One transaction; per-cell `errors[]`; content judged per row only for the sheet (`contentPerRow`) | `BulkOperation` row stores the changes (`:3442`), audit per product+field (`:3467`); no undo endpoint | `expectedVersion` forces ONE product per request (`:651-660`); channel price edits need the listing version (`:1760, 2209`). |
| `POST /api/products/bulk-save` | 2000 units, 10 000 cells, 16 MB, 120/min, 120 s (`bulk-save.service.ts:40-43`) | ONE transaction, each unit in a savepoint; up to 5 restarts on a lost race (`sheet-stamp-door.ts:193`) | Idempotency-Key = operationId; sheet undo is client-side (`_studio/sheet/sheetUndo.ts`) | **Best fit**: each unit = one product + one destination + its own version. |
| `PATCH /api/products/:id/studio/matrix` | 500 cells, one FAMILY (`studio-matrix.routes.ts:66`) | CAS per listing; stamps let a moved row go ahead if the cell did not change | — | Price / sale / B2B / qty / buffer / source. |
| `POST …/studio/matrix/verbs` (+ `/revert`) | 2000 targets, one family (`:88`) | Preview → commit re-checks each change; one `BulkOperation` kind `studio-matrix-verb` | Revert within 24 h (`matrix-write.service.ts:106`), only cells still holding the run's value | set/adjust/copy prices, pin qty, follow, buffer, fulfilment, B2B. |
| `POST /api/listings/bulk-action` | 1000 listings (`listings-syndication.routes.ts:2369`) | Async job (202) | `undo` only for `unfollow-master` | set-price, follow/unfollow, pricing rule; runs UNGUARDED (`listings-bulk-action` reason, `channel-price-write.service.ts:98`). |
| `POST /api/pricing/bulk-override` | — | snapshot run, unguarded | — | `pricing.routes.ts:1017`. |
| `POST /api/products/bulk-status` | 200 products, 1000 after family expansion (`products-catalog.routes.ts:906,1541`) | one transaction, per-row errors | — | Nexus-only now. |
| `POST /api/products/bulk-set-field` | 200 products | one `updateMany` + audit rows | — | brand, productType, manufacturer, description, fulfillmentMethod, lowStockThreshold, costPrice, minMargin. **No cost permission check** in the handler (CHECKED: no `can(` in `products-catalog.routes.ts:2092-2240`). |
| `PATCH /api/products/costs` | silently cut at 5000 | none (loop) | none | no audit. |
| `POST /api/stock/adjust-locations` | 500 changes | each change alone, audited | — | per-location absolute values. |
| `POST /api/bulk-operations` (BulkActionJob) | job | async, items, SSE progress | `/:id/rollback` (`bulk-operations.routes.ts:406`) | PRICING / INVENTORY / STATUS / ATTRIBUTE / LISTING_SYNC; uses the same services (`bulk-action.service.ts:1289-1336, 3119, 3478`). This is what the current Bulk Operations "History" shows. |
| MCP `bulk-price-change`, `set-master-prices`, `bulk-attribute-change` | 250 products (`agents/tools/bulk.tools.ts:44`) | dry-run through `applyProductBulkEdits`, then run | full undo (`PRICES_UNDO`) | `alwaysAsk`, needs `products.price.edit` + `products.bulk.run` (`:592-596`). The nexus:bulk-reprice skill uses these. |
| MCP `submit-change-plan` | 200 steps (`agents/tool-types.ts:156`) | step by step, stale steps skipped | per step | Claude only. |

Two history stores: `BulkOperation` (sheet saves, imports, Matrix verbs; schema 7639) and `BulkActionJob` (bulk jobs;
3059). The current Bulk Operations history page reads only `BulkActionJob` (`services/bulk/bulk-history.service.ts`).

## 3. Reading many products

- **`GET /api/products/sheet?market=IT&page&limit&search&status&productTypes&parentIds`** — CHECKED
  (`products-sheet.routes.ts:78-108`, `sheet-rows.service.ts:449-658`). Pages FAMILIES (parent + all variations, never
  split), limit 1–200 families. Cost: 1 count + 1 findMany with children, 1 eBay-category read, columns (cached 5 min),
  1 listings findMany for the market's coordinates, then pure work (resolve + readiness per row × coordinate). No N+1.
  Returns per row: master values with provenance, `basePrice`, `version`, and per coordinate `listings[...]` (`id`,
  `version`, `price`, `quantity`, `listingStatus`, `isPublished`, `offerActive`, `syncPaused`, `follows`) + readiness.
  Missing for this grid: `pricingRule`, `priceAdjustmentPercent`, sale + window, B2B, currency, stock mode/buffer, FBA,
  per-listing pinned title. One market per call.
- **`GET /api/products` / `POST /api/products/grid`** — the products list (`list-products.service.ts`), limit ≤ 500
  (`:368`), reads `ProductReadCache` (sku, name, brand, basePrice, totalStock, status, imageUrl, coverage). Good for
  filters, thumbs and counts; no listing prices or titles.
- **Studio reads are per family**: `GET …/studio/sheet` (one family, plus one Matrix read per family for stock cells,
  `studio-sheet.service.ts:2039`) and `GET …/studio/matrix`. N families = N calls. Measured in code comments: a 50-row
  family once took 9 045 ms (`studio-sheet.service.ts:1075`); the Matrix ~840 ms on GALE (`matrix.service.ts:8`).
- **GraphQL** `products(skus)` — by SKU list only, no paging or filters, no listing price (`graph/schema.ts:113-121`).
- **Scale the code assumes** (comments, CHECKED): "3,200 SKUs × multiple marketplaces" (`master-price.service.ts`
  header); 977 listings / 355 products on the local DB (`sheet-rows.service.ts`); a 250-variation family (`bulk-save.service.ts`
  header); perf seed capped at 20k products (`products.routes.ts` seed route).

## 4. Rules

**Price.** The number sent is `ChannelListing.price`; nothing else (`channel-price-write.service.ts` header). A listing
either FOLLOWS the master (`followMasterPrice=true`) or is PINNED (its own typed price). A following listing's price =
its rule on `Product.basePrice`: FIXED = master; PERCENT_OF_MASTER = master × (1 + % / 100); MATCH_AMAZON = no price
from the master (`packages/shared/listing-price.ts:58-68`). Rounding: cents, half-up (`roundCents`, `:28-30`). Bounds:
`Product.minPrice/maxPrice` REFUSE, never clamp (`price-bounds.service.ts`). Currency: master currency
`NEXUS_MASTER_CURRENCY` default EUR (`fx-rate.service.ts:34`); market currency from `Marketplace.currency` (schema 2065,
`pim/market-currency.ts`); a market in another currency gets NO master price — refuse, don't convert
(`master-price.service.ts` header; Matrix verbs refuse money in another currency, `matrix-contract.ts:550-555`). FX is
used only by the display engine `pricing-engine.service.ts` (SCHEDULED_SALE → OFFER_OVERRIDE → CHANNEL_OVERRIDE →
CHANNEL_RULE → PRICING_RULE → MASTER_INHERIT × FX → FALLBACK), which is in no publish path ("M8").
The "pinned → linked → master → default" chain from the brief: I found no "linked" price tier (GUESS: it means the
follow/rule link). Paused or still-draft listings keep the price in Nexus as a HELD row, sent on resume/publish
(`follower-price.ts:47-80`).

**Title.** Three tiers: source (`Product.name`, primary language) → language (`ProductTranslation`) → pin per listing
(`ChannelListingTranslation`, plus legacy `titleOverride/title`) (`content-resolver.ts:200-221`). Limits: eBay 80
(`channel-specs/ebay.ts:138`), Etsy 140 (`channel-specs/etsy.ts:22`), Amazon from the product-type schema plus a hard
200 warning (`bulk-edit.service.ts:1352-1356`). Over the cap = stored with a WARNING; Publish blocks it. Shopify cap:
not found (open).

**Versions.** `Product.version` guards only the single-product path (most writers do not bump it,
`bulk-edit.service.ts:161-185` comment); listing writes check `ChannelListing.version`, which differs from the product's
on 89% of rows (`sheet-rows.service.ts:105-112`). Field stamps let a write go ahead when only OTHER fields moved
(`sheet-stamp-door.ts`, `matrix-stamp`).

## 5. Risks

1. **Bulk master price = many live pushes.** One `basePrice` change queues a `PRICE_UPDATE` for every following listing
   after 30 s. 1000 products × N markets → thousands of gateway calls; Amazon's default bucket is 10 burst / 5 per s per
   account (`gateway/rate.ts:18-24`). A shared title change does the same with `CONTENT_UPDATE`.
2. **A channel-scope write on a product that has no listing there STARTS A DRAFT listing** (inert, paused) in the same
   transaction (`bulk-edit.service.ts:2155-2200`). A bulk paste across a market can create many drafts.
3. **Amazon price: two doors.** Matrix writes live (queued); the product sheet saves an offer draft on a live listing,
   sent on Publish (`pim/amazon-offer-writes.ts:1-14`). The grid must say which one it uses.
4. **FBA.** Quantity is guarded in four places (see the FBA row). The hole is fulfilment itself: `fulfillmentChannel`
   (PB) and `fulfillmentMethod` (bulk-set-field) are bulk-writable, and `isFbaCoordinate` reads
   `Product.fulfillmentMethod`. Clearing it on a listing with no other FBA evidence could let a merchant quantity go
   out (the B2 FBA→FBM flip, `outbound-sync.service.ts:1363-1390`). GUESS on reachability; keep both read-only.
5. **Never bulk-write:** FBA qty, fulfilment, SKU (master or channel), product type / classification, variation theme
   (`channel-field-map.ts:32-41`), channel IDs (ASIN, Item ID), and status-to-channel (a Publish step).
6. **Stock via `totalStock` is wrong**: legacy, stale, lands on IT-MAIN only. Use per-location `StockLevel` writes;
   every stock writer takes the product stock lock (`stock-movement.service.ts:455`).
7. **Permissions:** price fields need `products.price.edit`, cost needs `pricing.costs.edit` in PB/BS; `costPrice` is
   stripped on read without the costs permission. `bulk-set-field` writes cost without that check (gap).
8. **Row-level security:** every route above uses `prisma` from `db.ts` (workspace adapter), so a new read is scoped
   automatically. Raw SQL (sale windows) has no `workspaceId` filter, only RLS (`packages/database/CLAUDE.md`). A new
   endpoint must never use `new PrismaClient()`.
9. **Readiness rebuild cost:** a write rebuilds family readiness; inline for ≤ 2 families
   (`readiness-index.service.ts:86`), else after commit. The 250-request fill of 2026-09-29 deadlocked 42 times; that is
   why `bulk-save` exists (`bulk-save.service.ts:1-20`). A bulk grid must save one operation per request, not per row.
10. **Price read mismatch:** MS shows `priceOverride ?? price`, the Matrix shows `price` (the sent number). Normally equal
    (the door writes both); a legacy row can differ.

## 6. Open questions

1. Amazon listing price in the grid: live (Matrix door) or draft-until-Publish (sheet door)?
2. One market per view (like MS and the studio sheet), or several markets as column groups (needs one listings read per
   market, or a widened read)?
3. Extend `GET /api/products/sheet` with pricing/stock facts (rule, %, sale, B2B, currency, quantity mode, FBA), or a new
   read? Matrix logic (sync ledgers, EU guard) is per family today; batching it across 200 families is new work.
4. Cross-family Matrix writes: call `PATCH …/studio/matrix` once per family, or add a multi-family door?
5. Should the grid offer "follow master" ↔ "pin" per listing price (it exists: `price: null` / `follow: true`)?
6. Should bulk saves show in the Bulk Operations History (today it lists `BulkActionJob` only, not `BulkOperation`)?
7. Shopify title cap and Shopify/Etsy price column routing on the sheet (GUESS: same price door) — confirm.
