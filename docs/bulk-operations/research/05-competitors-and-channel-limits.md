# R5: Competitors and channel limits for a bulk price/title editor

Research helper R5. All web pages were checked on **2026-12-08**. No sign-in was used.
How to read it:
- Every fact has its source link.
- **GUESS** = my own estimate or arithmetic, not from a source.
- **3rd-party** = the fact comes from a vendor or blog, not from the channel's own docs.
- **CONFLICT** = two sources disagree. Check before building on it.

Note: `developer-docs.amazon.com` now redirects (301) to `developer-docs.amazon`. The links below use the new host.

---

## 0. Ten things that matter most

1. **The best tools all use the same order of steps:** filter → select → stage edits → preview old vs new → apply as a background job → history with undo. Few native channel tools do all of it. Shopify apps such as Ablestar do ([Ablestar](https://apps.shopify.com/bulk-product-editor)).
2. **Native channel editors are weak.** Shopify's bulk editor has no preview and no undo ([Shopify help](https://help.shopify.com/en/manual/shopify-admin/productivity-tools/bulk-editing.md)). eBay's bulk edit can change a price by % or by an amount, but it cannot undo ([eBay forum](https://community.ebay.com/forum/selling-57920/topic/bulk-editing-question-159245/)). Amazon pushes big changes to spreadsheet uploads ([Amazon forum](https://sellercentral-europe.amazon.com/seller-forums/discussions/t/e1bc214e89c232983fa8aa678c03d8a2)). Preview, undo and scheduling are how we can beat them.
3. **Amazon titles changed on 27 Jul 2026.** In non-media categories the title (`item_name`) is now **75 characters**. A new field, Item Highlights (`title_differentiation`), takes **125** more characters ([SP-API modular titles](https://developer-docs.amazon/sp-api/docs/submit-modular-titles)). A title column for Amazon needs a counter for both fields.
4. **One Amazon call can price every EU market.** One `patchListingsItem` call can set `purchasable_offer` for IT, DE, FR, ES, NL and the other markets of the same region ([SP-API multi-marketplace](https://developer-docs.amazon/sp-api/docs/update-price-for-multiple-marketplace)).
5. **Amazon limit is 5 requests a second per seller for each Listings operation** ([rate limits](https://developer-docs.amazon/sp-api/docs/listings-items-api-rate-limits)). Above about 1,500 items Amazon says to use `JSON_LISTINGS_FEED` instead: up to 25,000 items and 10 MB per feed, and it can take up to 8 hours ([Feeds FAQ](https://developer-docs.amazon/sp-api/docs/feeds-api-faq)).
6. **eBay batch sizes:** `bulkUpdatePriceQuantity` takes 25 SKUs per call ([eBay bulk updates](https://developer.ebay.com/api-docs/sell/static/inventory/bulk-updates.html)). Trading `ReviseInventoryStatus` takes 4 items per call ([eBay](https://developer.ebay.com/DevZone/xml/docs/Reference/eBay/ReviseInventoryStatus.html)). Titles are 80 characters at most ([eBay](https://developer.ebay.com/api-docs/user-guides/static/trading-user-guide/listing-title.html)).
7. **Shopify updates one product per call** with `productVariantsBulkUpdate`. It is all-or-nothing by default. Its cost is about 10 + 0.2 points per variant ([changelog](https://shopify.dev/changelog/dynamic-complexity-for-productvariantsbulkcreate-and-productvariantsbulkupdate-mutations)). For very large edits, `bulkOperationRunMutation` has no rate limit ([bulk imports](https://shopify.dev/docs/api/usage/bulk-operations/imports)).
8. **Etsy needs two calls per listing.** A listing with variations needs `updateListingInventory`, which is a PUT that must send the whole product set ([Etsy tutorial](https://developer.etsy.com/documentation/tutorials/listings)). So a price change is read + write. Daily caps per app are low, and Etsy does not publish the defaults ([Etsy rate limits](https://developer.etsy.com/documentation/essentials/rate-limits/)).
9. **Amazon min/max price guards can hide an offer.** If the price is outside the min/max seller allowed price, Amazon suppresses the offer as a "potential price error". A bulk price tool must show min/max next to the new price ([Amazon page via search](https://sell.amazon.com/tools/automate-pricing); details in §2.1).
10. **"Accepted" is not "done" on the channels.** Amazon answers ACCEPTED plus a submissionId ([SP-API](https://developer-docs.amazon/sp-api/docs/update-price-for-multiple-marketplace)), and feeds finish hours later. A job screen needs a status per row and per channel, and a "retry failed only" action.

---

## 1. Competitors and references

### 1.1 Short notes per tool

**Shopify admin bulk editor** ([help](https://help.shopify.com/en/manual/shopify-admin/productivity-tools/bulk-editing.md))
- Picking products: tick checkboxes on the Products list, then click **Bulk edit**. The help page names no product limit. It says to use CSV for large batches.
- Columns: you add or remove them with the **Columns** button (price, SKU, compare-at price…). There is one row per product or variant.
- Editing: arrow keys, Shift-click for a range, Cmd/Alt-click for separate cells, drag to select. A **fill handle** drags a value up or down. "When multiple cells are selected, apply any edits to the outlined active cell to update all selected cells."
- Saving: **Save**. If a value is invalid, you fix it and save again. Errors are found only at save time.
- Missing: no % or amount adjust, no preview, no undo, no per-market prices.

**Amazon Seller Central**
- Manage All Inventory (new version since 2024): you can customise the table view, variations sit in one expandable group, you can sort by sales, page views and rank, pricing pop-ups exist, and you can search several products at once ([Ask Amazon post](https://sellercentral-europe.amazon.com/seller-forums/discussions/t/7923eccc-0a83-4a80-a3b8-1645368a8fa7)). Sellers ask for saved views; Amazon has not answered (same thread). Amazon's help only describes per-SKU editing: Action → Edit details ([Amazon help, via search](https://sellercentral.amazon.com/gp/help/external/G201576660); the page itself did not render when fetched).
- Bulk route: download the **Price & Quantity** spreadsheet, edit it, upload it. It has min/max price columns ([forum](https://sellercentral-europe.amazon.com/seller-forums/discussions/t/e1bc214e89c232983fa8aa678c03d8a2)).
- **Automate Pricing**: rules against the Featured Offer, the lowest price or an external price, plus sales-based and business-price rules. Each rule has a min price and an optional max. Updates usually take "less than 15 minutes". Rule changes do "not count toward the daily price update allotment" ([Amazon](https://sell.amazon.com/tools/automate-pricing)).
- **Build International Listings**: copies offers from a source market to target markets with price rules, and can follow exchange rates ([Amazon FR, via search](https://sell.amazon.fr/etendre-a-travers-l-europe); a forum post says the opposite: [forum](https://sellercentral-europe.amazon.com/forums/t/does-changing-prices-in-gbp-automatically-change-them-in-eur/275229)). **Risk:** if a seller uses it, it can overwrite prices that our bulk tool set in the target markets. GUESS: we should detect this and warn.

**eBay Seller Hub**
- Active listings → select (or Select all) → Edit → **Bulk edit** → pick a field. A Buy It Now pop-up lets you "increase or decrease pricing across multiple listings by applying a total percentage or dollar amount" ([eBay help, via search](https://www.ebay.com/help/selling/listings/listing-tips/bulk-listing-tool?id=4160); [forum](https://community.ebay.com/forum/selling-57920/topic/bulk-editing-question-159245/)).
- Title and subtitle can be bulk-edited. I found no native find & replace (3rd-party: the BulkBay Chrome extension adds it).
- No undo. Sellers warn that a % change is hard to reverse because every listing had a different price ([forum](https://community.ebay.com/forum/selling-57920/topic/bulk-editing-question-159245/)). So we must store the old values.
- Large files: Seller Hub Reports upload (CSV) ([eBay](https://www.ebay.com/help/selling/ebay-tools/file-exchange?id=4096)).

**Linnworks**
- One price per item plus channel-specific prices. The "Price Change" setting sends edits to channels automatically ([help](https://help.linnworks.com/support/solutions/articles/7000058709-price-updates)). Updates can take up to 15 minutes ([help, via search](https://help.linnworks.com/support/solutions/articles/7000023899)).
- Listings tool: "Create or update up to 500 products per channel in a single action, with required fields flagged before publish". It is a paid add-on ([Linnworks](https://www.linnworks.com/multi-channel)).
- Formula during import: for example `v{New Price}*1.4` ([help](https://help.linnworks.com/support/solutions/articles/7000009837-data-import-simple-expressions)).
- The old LinnLive tool had "Change the price by" a % or units for selected channels ([doc](https://www.linnworks.com/Doc/linnlive_inventory.html)). I could not confirm this in today's Linnworks.
- Amazon 75-character titles: Linnworks does not shorten titles. "Amazon will reject that specific revision until the title is updated" ([help](https://help.linnworks.com/support/solutions/articles/7000100095-amazon-listing-title-character-limit-changes)). This disagrees with the SP-API doc, see §2.2.

**Rithum (ChannelAdvisor)**: the public detail is thin. Its help centre is not public.
- "Bulk Edit" is listed as an automated task ([Rithum data sheet](https://rithum.com/wp-content/uploads/2025/01/Rithum-Marketplaces-Data-Sheet.pdf)).
- Per-channel values come from **business rules** and channel template mapping. Rules can target all products, a group or one SKU, and can do currency conversion (3rd-party: [Capterra](https://www.capterra.com/p/32810/ChannelAdvisor-Enterprise/reviews/), [case study](https://www.casestudies.com/company/rithum/case-study/targeted-product-updates-save-time-and-money)).
- Reviews say setup is hard and the UI is dated.

**Sellbrite**
- Inventory Bulk Editor: a spreadsheet-like grid for On Hand quantities. You can paste from a spreadsheet ([help, via search](https://intercom.help/sellbrite/en/articles/3367248-adjust-inventory-quantities-in-sellbrite)).
- Prices: edit via CSV ([help](https://support.sellbrite.com/en/articles/3367192-edit-product-information-using-a-csv)).
- **Pricing Rules** per channel: + or − an amount or a %, and "Price Rounding" to .99 (e.g. 5.76 → 5.99). They apply only if Price Sync is on ([help](https://support.sellbrite.com/en/articles/3367194-how-to-use-pricing-rules)).
- Presets push bulk changes to live listings. Changed listings show "Edited" until you publish them ([help, via search](https://support.sellbrite.com/en/articles/3406759-editing-bigcommerce-listings)).

**Zentail**
- **QuickEdit** grid: Add Column, a filter per column (e.g. price > X), and per-channel **override** columns such as "Amazon Price Override" ([help](https://help.zentail.com/en/articles/5918200-doing-cool-things-with-quick-edit-and-bulk-actions)).
- **Bulk Actions → Set Value** takes a formula, e.g. `item_price*0.9`. The action runs only on rows that match the QuickEdit filter (same page).
- **Rules** run whenever a field they read changes, with no schedule. You choose "Apply now" or "Future changes only". Each change waits 5 minutes before it is written, and a rule can be paused (same page).
- Overrides can also be set by CSV import ([help](https://help.zentail.com/import-export/how-to-set-a-price-description-or-title-override-on-a-per-channel-basis-through-a-bulk-import)).

**3Dsellers (eBay tool)**: increase or decrease by an amount or %, set price, "Round prices to 0.99", and "Include Variations" ([help](https://help.3dsellers.com/en/articles/15502634-bulk-edit-price-and-selling-details-listing-tool)).

**Shopify apps (the best reference for preview, undo and scheduling)**
- **Ablestar**: filters (collection, tag, vendor, type, SKU, inventory, metafield). It edits prices, compare-at prices, costs and **Markets prices**, and does find & replace in titles. It can "preview old and new values, then run or schedule it". Scheduled sales "auto-revert at the end". It has "Undo edits in one click", progress monitoring, and a 60-day edit history on the Basic plan ([app page](https://apps.shopify.com/bulk-product-editor)).
- **Editback**: rounding to .99 or .95 and a scheduled revert. **DG Bulk Price Editor**: rounding to .99 or .49 and a one-click roll back. **Hextom**: scheduled or recurring tasks, logs, revert (3rd-party app listings, via search: [Editback](https://apps.shopify.com/editback), [DG](https://apps.shopify.com/quick-bulk-price-editor)).

**Akeneo PIM** ([bulk actions help](https://help.akeneo.com/serenity-boost-your-productivity/1-serenity-bulk-actions-on-products))
- Picking: filter the product grid, then select All, All visible or None. Bulk actions need permissions.
- Actions: edit, add or remove attribute values; change family; categories; groups; associations; enable or disable.
- Runs "as a background task, so you can continue to work". You get a notification when it ends, there is a Process Tracker, and it works in batches of 100.
- **Weak spot:** an edit applies only to the scope and locale chosen in the grid, so several markets need several bulk actions. We should not copy this.
- Edits can go to approval (a workflow). Existing drafts on those attributes are replaced.

**Plytix PIM** ([help](https://knowledge.plytix.com/help/bulk-editing-products/))
- Select in Product Overview (filters, All products, parents or variants view) → **Edit products**.
- Up to 10 attributes per bulk edit, "Clear content", **find & replace** with match case (text attributes only), and "Include all variants of selected parent products".
- Limits: one category action per edit, and HTML attributes cannot be bulk-edited.

**Salsify PIM**: a 2017 blog says bulk edit can use **formulas** to compute values ([Salsify blog](https://www.salsify.com/blog/how-leading-brands-juggle-changing-data-requirements)). The help pages found were 2019 customer subdomains: select a list → Actions → download a sheet → fill → import ([help](https://ors-help.salsify.com/help/updating-all-property-content-for-a-list-of-products)). Its current UI could not be checked.

**AG Grid (project notes say the Nexus grid is built on AG Grid; verify)**
- **Batch editing**: edits stay as *pending* values until a commit or cancel, and a committed batch is **one undo step** ([AG Grid batch](https://www.ag-grid.com/react-data-grid/cell-editing-batch/)). It works only through the API and only with the Client-Side Row Model.
- **Undo/redo** covers fill handle, paste, cut and clear. Sort, filter or group **clears the undo stack** ([AG Grid undo](https://www.ag-grid.com/react-data-grid/undo-redo-edits/)). GUESS: so undo across a bulk job must be our own server-side history, not the grid's stack.

**Airtable**: fill handle over adjacent cells; paste one value into a selected range ([Airtable fill handle](https://support.airtable.com/hc/en-us/articles/208330098); [shortcuts](https://support.airtable.com/docs/airtable-keyboard-shortcuts)). Its own advice: if a big paste goes wrong, undo and paste in smaller batches of "200–300 records" ([via search](https://support.airtable.com/docs/appending-data-to-an-existing-table-with-copy-and-paste)).

**Google Sheets**: version history with restore, and an edit history per cell ([Google help](https://support.google.com/docs/answer/190843)). Undo works only within the current session. Idea for us: an "edit history" per cell (who, when, old → new, which channel push).

### 1.2 Feature matrix (Y = yes, P = partial, N = no, ? = not found)

| Feature | Shopify admin | Amazon SC | eBay Hub | Linnworks | Zentail | Sellbrite | Ablestar (app) | Akeneo | Plytix |
|---|---|---|---|---|---|---|---|---|---|
| Filters / saved views | P (list filters) | P (no saved views) | P | ? | Y (column filters) | ? | Y | Y | Y |
| Inline cell edit | Y | P (per row) | N (pop-up) | ? | Y | Y (stock) | N (form) | N | N |
| Fill handle / multi-cell | Y | N | N | ? | ? | ? | N | N | N |
| Paste from Excel | ? | N (file upload) | N (file upload) | import | CSV | Y (stock) | CSV | import | import |
| Find & replace (text) | N | N | N | ? | ? | ? | Y | N | Y |
| Set / adjust by % or amount | N | rules only | Y | import formula | Y (formula) | Y (rules) | Y | N | N |
| Round to .99 | N | N | N | ? | via formula? | Y | ? | N | N |
| Per-channel values side by side | N | per market | per site | Y (channel price) | Y (override columns) | per channel rule | Markets prices | per scope (one at a time) | ? |
| Preview old → new | N | N | N | ? | N | "Edited" state | Y | P (structure only) | N |
| Undo / rollback | N | N | N | ? | N | N | Y (one click) | N | ? (version history) |
| Scheduled change + auto-revert | N | P (sale price dates) | N | ? | rules (on change) | N | Y | N | N |
| Background job + progress | P (says it takes long) | feeds | ? | Y (up to 15 min) | rules wait 5 min | sync every 15 min–2 h | Y | Y (tracker) | ? |
| Validation before apply | at save | after upload | ? | Y (flags required fields) | ? | ? | ? | Y (wizard) | ? |

### 1.3 Table stakes (must have)
- Filter the catalogue (brand, category, channel, market, status, stock, price range) and select "all N matching", not only the visible page. Show "[#] selected" (eBay playbook wording: [eBay Playbook](https://playbook.ebay.com/design-system/patterns/bulk-editing)).
- Pick which columns to show (title, price per channel or market, stock, SKU, status).
- Inline cell edit with keyboard navigation, range selection, fill handle, and multi-cell paste from Excel (Shopify, Airtable, AG Grid).
- Bulk action: **set** a value, or **adjust** by % or amount, on the selected cells or rows (eBay, 3Dsellers, Sellbrite, Zentail).
- **Rounding** to .99 or .90 (3Dsellers, Sellbrite, Editback).
- Find & replace in titles (Ablestar, Plytix, BulkBay).
- Validate against each channel's limits before sending (title length, allowed characters, price > 0, min/max).
- Background job with per-row result and the errors listed (Akeneo, Linnworks).
- Include variants or children when a parent is selected (Plytix, 3Dsellers).

### 1.4 Differentiators (few tools have them)
- **Preview of old → new, per channel and per market, before Apply.** Only the Shopify apps do this well (Ablestar).
- **One-click undo of a whole job**, from a stored snapshot of the old values (Ablestar, DG, NV Scheduler). This is important for % changes (eBay forum).
- **Scheduled change with auto-revert** (a sale from date to date) (Ablestar, Editback). Amazon has a native `discounted_price` with start and end ([SP-API](https://developer-docs.amazon/sp-api/docs/manage-purchasable-offer)).
- **Channel and market columns side by side** (Amazon IT | DE | FR | ES | NL, eBay IT | DE, Shopify, Etsy) with "follows master" vs "override" shown in each cell (Zentail overrides, Linnworks channel prices). Akeneo's one-scope-at-a-time is the anti-pattern.
- **Formula / rule columns** (Zentail `item_price*0.9`, Salsify formulas, Linnworks import expressions). Example: "Amazon DE = master × 1.05, round .99".
- **Live length counters per channel** in the title cell: Amazon 75 + 125, eBay 80, Etsy 140, Shopify 255.
- **Guard warnings shown in the grid**: Amazon min/max, Build International Listings or Automate Pricing that may overwrite, eBay revision caps, Etsy daily quota left.
- **A short delay or "pause" before writing** (Zentail waits 5 minutes) so a mistake can be stopped.
- **Edit history per cell** (Google Sheets idea).

---

## 2. Channel limits for bulk writes (official docs unless marked)

### 2.1 Amazon SP-API: prices

**Listings Items API v2021-08-01 rate limits** ([rate limits](https://developer-docs.amazon/sp-api/docs/listings-items-api-rate-limits))

| Operation | Per seller-app pair | Per app (all sellers) | Burst |
|---|---|---|---|
| patchListingsItem | 5 /s | 500 /s | 5 |
| putListingsItem | 5 /s | 100 /s | 5 |
| getListingsItem | 5 /s | 100 /s | 5 |
| searchListingsItems | 5 /s | 100 /s | 5 |
| deleteListingsItem | 5 /s | 100 /s | 5 |

- A patch that carries product data such as `item_name` (title) or relationship attributes: max **100 /s per app**. **Validation preview**: max **20 /s per app** (same page).
- One patch can update **several marketplaces of the same region** (EU = IT, DE, FR, ES, NL, …): send a `replace` on `/attributes/purchasable_offer` with one entry per `marketplace_id` and `currency`. The answer is `ACCEPTED` plus a `submissionId` ([multi-marketplace](https://developer-docs.amazon/sp-api/docs/update-price-for-multiple-marketplace)).
- GUESS (arithmetic): at 5 /s, 2,000 SKUs × all EU markets in one patch each ≈ 400 s ≈ 7 min.

**JSON_LISTINGS_FEED (the bulk path)**
- Up to **25,000 items** per feed (raised from 10,000) ([changelog](https://developer-docs.amazon/sp-api/changelog/update-feed-size-and-rate-limit-changes-for-the-json_listings_feed); [FAQ](https://developer-docs.amazon/sp-api/docs/feeds-api-faq)).
- A feed document is capped at **10 MB**. Processing can take **up to 8 hours** ([FAQ](https://developer-docs.amazon/sp-api/docs/feeds-api-faq)).
- Submissions: **5 per 5 minutes per region** (was 1 per 5 min) ([changelog](https://developer-docs.amazon/sp-api/changelog/update-feed-size-and-rate-limit-changes-for-the-json_listings_feed)). CONFLICT: the older Best Practices page says one feed of a type every 20 minutes ([best practices](https://developer-docs.amazon.com/sp-api/docs/feeds-api-best-practices)).
- Amazon's advice: use the feed for **more than 1,500 items**. The `FEED_PROCESSING_FINISHED` notification arrives when it ends, and you get per-item issues via `includedData` ([FAQ](https://developer-docs.amazon/sp-api/docs/feeds-api-faq)).
- In the feed, a multi-marketplace `PATCH` supports only `purchasable_offer`. `UPDATE` and `PARTIAL_UPDATE` cannot span several marketplaces ([multi-marketplace](https://developer-docs.amazon/sp-api/docs/update-price-for-multiple-marketplace)).
- Old XML and flat-file listing feeds (e.g. `POST_FLAT_FILE_PRICEANDQUANTITYONLY_UPDATE_DATA`) were removed on **31 Jul 2025** ([changelog](https://developer-docs.amazon.com/sp-api/changelog/update-removal-date-of-feeds-api-support-for-xml-and-flat-file-listings-feeds-changed-to-july-31-2025-1)).

**Price fields (`purchasable_offer`)** ([manage purchasable offer](https://developer-docs.amazon/sp-api/docs/manage-purchasable-offer))
- Each offer is keyed by `marketplace_id` + `currency` + `audience` (default `ALL`; `B2B` = Amazon Business). Always send all three.
- `our_price` → `[{schedule:[{value_with_tax}]}]`. It can be updated but **never deleted**.
- `minimum_seller_allowed_price` and `maximum_seller_allowed_price`: same shape, and both can be deleted.
- `discounted_price` = a sale price with `start_at` and `end_at` inside the schedule. This is a native scheduled sale.
- `start_at` and `end_at` on the offer. An `end_at` in the past soft-closes the offer.
- `quantity_discount_plan` works **only for B2B** offers. A B2B patch does not change the `ALL` offer.
- Semantics: `merge` changes one sub-attribute (null deletes it). `replace` changes what you send and does **not** delete what you leave out. `delete` removes the whole offer.
- Min/max guard: a price outside min/max → the offer is suppressed and the SKU goes inactive as a "potential price error" (quoted from Amazon's automate-pricing help in a search result; the page I fetched did not show this text, so mark it "verify": [Amazon](https://sell.amazon.com/tools/automate-pricing)). Sellers also report "Offer price is greater than the Reference price" deactivations even inside min/max ([forum](https://sellercentral.amazon.com/forums/t/anyone-else-getting-potential-pricing-error-listing-deactivations-for-items-that-are-properly-priced/424063), 3rd-party).
- A "daily price update allotment" exists (Automate Pricing does not count toward it), but its size is not public ([Amazon](https://sell.amazon.com/tools/automate-pricing)). GUESS: hand-made bulk price changes do count toward it.

### 2.2 Amazon: title rules

| Rule | Value | Source |
|---|---|---|
| Since 21 Jan 2025 | ≤ **200 characters incl. spaces** for most categories. Limits vary by category and store. | [Amazon EU forum notice](https://sellercentral-europe.amazon.com/seller-forums/discussions/t/3781c84d-4778-40fe-9dde-30039a0948f6) |
| Banned characters | `! $ ? _ { } ^ ¬ ¦` unless part of the brand name | same |
| Repetition | the same word at most **2 times** (prepositions, articles and conjunctions excepted) | same |
| Brand owners | 14 days to act on Amazon's suggestions, then Amazon rewrites. Listings stay active. | same |
| **Since 27 Jul 2026** (non-media) | `item_name` ≤ **75 characters** incl. spaces; new `title_differentiation` (Item Highlights) ≤ **125**; 200 in total | [SP-API modular titles](https://developer-docs.amazon/sp-api/docs/submit-modular-titles); [US forum](https://sellercentral.amazon.com/seller-forums/discussions/t/96ae90ba-6fdf-4985-a0c4-52917ff5ab88) |
| API detail | `title_differentiation` is accepted only if `item_name` ≤ 75. Otherwise error **100476** (ERROR, `ATTRIBUTE_SUPPRESSED`). Check that the attribute exists via `getDefinitionsProductType` (property group `product_identity`). | [modular titles](https://developer-docs.amazon/sp-api/docs/submit-modular-titles) |
| Older long titles | SP-API doc: an `item_name` of up to 200 is still accepted and Amazon may split it. Existing listings change only when updated. | same |
| Display | Highlights show under the title from 10 Aug 2026 | [US forum](https://sellercentral.amazon.com/seller-forums/discussions/t/96ae90ba-6fdf-4985-a0c4-52917ff5ab88); [amalytix DE](https://www.amalytix.com/wissen/seo/amazon-produkttitel/) (3rd-party) |
| Enforcement | AI rewrites long titles step by step. Brand Registry gets 14 days to review. | [PPC Land](https://ppc.land/amazon-cuts-product-title-limit-to-75-characters-on-july-27/) (3rd-party) |
| Category-specific lower limits | e.g. apparel 80 vs 125. Unclear; the sources disagree. | [forum](https://sellercentral-europe.amazon.com/forums/t/80-character-limit-on-title-listings/172346) (3rd-party) |

- **CONFLICT:** the SP-API doc says a 200-character `item_name` is still accepted. Linnworks says Amazon "will reject that specific revision" over 75 ([Linnworks](https://help.linnworks.com/support/solutions/articles/7000100095-amazon-listing-title-character-limit-changes)). GUESS: build a hard warning at 75, test one real SKU per EU market, and read the issues that come back.
- **EU scope:** the sources talk about the US. amalytix (a German site) treats it as live and says to check per marketplace whether the field exists. GUESS: read `getDefinitionsProductType` for each EU marketplace.
- "200 bytes": today's Amazon text says **characters**, not bytes. GUESS: count characters, but test titles with accents (é, ü, ß).

### 2.3 eBay

| Item | Limit | Source |
|---|---|---|
| Inventory API `bulkUpdatePriceQuantity` | up to **25 inventory items** (SKUs) and their active offers per call; price and/or quantity; not for unpublished offers (use `updateOffer`) | [bulk updates](https://developer.ebay.com/api-docs/sell/static/inventory/bulk-updates.html); [method](https://developer.ebay.com/api-docs/sell/inventory/resources/inventory_item/methods/bulkUpdatePriceQuantity) |
| Trading `ReviseInventoryStatus` | **4** items or variations per call; `StartPrice` and/or `Quantity`; variations by SKU | [ReviseInventoryStatus](https://developer.ebay.com/DevZone/xml/docs/Reference/eBay/ReviseInventoryStatus.html) |
| Burst cap | ≤ 6,000 ReviseInventoryStatus calls per 15 s per seller, else blocked for 15 s | same |
| Listings made by the Inventory API | **cannot** be revised with ReviseInventoryStatus / ReviseItem / ReviseFixedPriceItem | same |
| Revisions per listing | 250 per calendar day (note at the top) **vs** 150 (usage details). **CONFLICT** on the same page. | [ReviseFixedPriceItem](https://www.developer.ebay.com/DevZone/XML/docs/Reference/ebay/ReviseFixedPriceItem.html) |
| Revisions per month | 2,000 per item per month (all revise calls together), from the change history | [ReviseInventoryStatus](https://developer.ebay.com/DevZone/xml/docs/Reference/eBay/ReviseInventoryStatus.html) |
| Title | **80** characters; subtitle 55 (paid) | [listing title](https://developer.ebay.com/api-docs/user-guides/static/trading-user-guide/listing-title.html) |
| Title after a sale | on a multi-quantity fixed-price listing, the Title (and category, duration, type) cannot change after the first sale | [ReviseFixedPriceItem](https://www.developer.ebay.com/DevZone/XML/docs/Reference/ebay/ReviseFixedPriceItem.html) |
| Daily call limits (default) | Inventory API **2,000,000**/day; Trading API **5,000**/day; raised via the Application Growth Check | [API call limits](https://developer.ebay.com/develop/get-started/api-call-limits) (page refused our fetcher, HTTP 403; numbers from the search snippet of that page) |
| Feed path (Trading listings) | `LMS_REVISE_INVENTORY_STATUS` 400 feeds / 24 h per seller; file ≤ **15 MB** | [data file limits](https://developer.ebay.com/api-docs/sell/static/feed/data-file-limits.html) |
| Selling limits | a seller who reached the monthly selling limit cannot raise prices | [eBay help, via search](https://www.ebay.com/help/selling/listings/selling-limits?id=4107) |

- GUESS (arithmetic): 2,000 SKUs = 80 Inventory API calls, or 500 Trading calls (10% of the default 5,000 per day).
- eBay IT and eBay DE are separate marketplaces. In the Inventory API each offer has its own `marketplaceId` (known API shape; not re-checked today). One SKU can have offers on several sites, and `bulkUpdatePriceQuantity` addresses offers by `offerId`.

### 2.4 Shopify Admin GraphQL

| Item | Limit | Source |
|---|---|---|
| Restore rate | Standard 100, Advanced 200, Plus 1,000, Enterprise 2,000 points/s; Standard bucket 2,000 | [rate limits](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits) |
| Single query | ≤ 1,000 points; a mutation's default cost is 10 | same |
| Input arrays | ≤ **250** items in any array argument | [limits](https://shopify.dev/docs/api/usage/limits) |
| `productVariantsBulkUpdate` | **one product** per call; `allowPartialUpdates` defaults to **false** (one bad variant blocks all); 2,048 variants per product; needs `write_products` | [mutation](https://shopify.dev/docs/api/admin-graphql/latest/mutations/productVariantsBulkUpdate) |
| Cost | 10 + 0.2 × variants + 0.6 × variant media + 0.4 × variant metafields + 1.9 × product media (since Sep/Oct 2025) | [changelog](https://shopify.dev/changelog/dynamic-complexity-for-productvariantsbulkcreate-and-productvariantsbulkupdate-mutations) |
| Inventory quantities | ≤ 50,000 per mutation | [changelog](https://shopify.dev/changelog/inventoryquantities-limit-in-mutations) |
| Bulk mutation | `bulkOperationRunMutation`: JSONL ≤ **100 MB**, must finish in **24 h**, **not rate-limited**, up to **5** at once per shop from API 2026-01 | [bulk imports](https://shopify.dev/docs/api/usage/bulk-operations/imports) |
| Market (price list) prices | `priceListFixedPricesUpdate` / `…ByProductUpdate`; 250 per call (Shopify staff in the forum) | [forum](https://community.shopify.dev/t/pricelistfixedpricesadd-limit/21835); [mutation](https://shopify.dev/docs/api/admin-graphql/latest/mutations/pricelistfixedpricesupdate) |
| Title | **255** characters ("Title is too long (maximum is 255 characters)") | 3rd-party: [Matrixify](https://matrixify.app/documentation/shopify-limits/), [Shopify community](https://community.shopify.com/t/shopify-missing-products-from-uploaded-csv/248282) |

- GUESS: up to 250 variants per call follows from the general array cap. GUESS (arithmetic): 1,000 products at about 11–20 points each ≈ 11k–20k points ≈ 2–3.5 min on Standard. Above a few thousand products, use a bulk mutation.

### 2.5 Etsy Open API v3

| Item | Limit | Source |
|---|---|---|
| Rate limits | per API key: QPS plus QPD over a **sliding 24 h** window; 429 with `retry-after`; headers `x-limit-per-second`, `x-remaining-today`, … Defaults are **not stated** (the example shows 150 QPS / 100,000 QPD). Email developer@etsy.com for more. | [rate limits](https://developer.etsy.com/documentation/essentials/rate-limits/) |
| Reported defaults | 10 QPS / 10,000 QPD (3rd-party guides); 5 QPS / 5,000 QPD for an app awaiting approval (developer report) | [GitHub discussion](https://github.com/etsy/open-api/discussions/1387) (3rd-party) |
| `updateListing` | PATCH. Returns **409** if a physical listing has variations or more than one product. | [listings tutorial](https://developer.etsy.com/documentation/tutorials/listings) |
| `updateListingInventory` | PUT; "the entire set of products … must be in the products array" (read first with `getListingInventory`); price is a float = amount ÷ divisor | [tutorial](https://developer.etsy.com/documentation/tutorials/listings); [OAS spec](https://www.etsy.com/openapi/generated/oas/3.0.0.json) |
| Products per inventory call | 1 variation: 70; 2 variations: 4,900; 3 variations: 2,500; using `*_on_property`: 400 | [tutorial](https://developer.etsy.com/documentation/tutorials/listings) |
| Title | ≤ **140** characters; only letters, numbers, punctuation, math symbols, spaces, ™ © ®; `%` `:` `&` `+` once each; Etsy suggests < 15 words | [Etsy help](https://help.etsy.com/hc/en-us/articles/115015628707-How-to-Create-a-Listing); [OAS spec](https://www.etsy.com/openapi/generated/oas/3.0.0.json) |
| Price range | 0.20 – 50,000 USD | 3rd-party only: [listingview](https://listingview.io/documents/bulk-editor-pricing) (GUESS-level) |

- GUESS (arithmetic): a price change = 2 calls per listing (read + write). With 5,000–10,000 calls a day (the reported defaults), a catalogue of a few thousand listings across all fields may need more than one day. Show the quota left in the job screen.

### 2.6 One-glance table

| Channel | Best single write | Batch per call | Bulk path | Seller-level rate | Title max |
|---|---|---|---|---|---|
| Amazon (EU) | `patchListingsItem` | 1 SKU, all EU markets | `JSON_LISTINGS_FEED` 25k items / 10 MB / ≤ 8 h | 5 req/s | 75 + 125 highlights (since 27 Jul 2026), 200 total |
| eBay | `bulkUpdatePriceQuantity` | 25 SKUs | LMS feeds (Trading listings) | 2M/day Inventory API; 5k/day Trading | 80 |
| Shopify | `productVariantsBulkUpdate` | 1 product (≤ 250 variants, GUESS) | `bulkOperationRunMutation` 100 MB | 100–2,000 points/s by plan | 255 (3rd-party) |
| Etsy | `updateListingInventory` (PUT) | 1 listing | none | QPS/QPD per app (not public) | 140 |

---

## 3. UX patterns: "what will change" and long jobs

### 3.1 Before Apply: show the change
- **Stage first, write later.** Edits stay pending until "Review changes" (AG Grid batch editing: [AG Grid](https://www.ag-grid.com/react-data-grid/cell-editing-batch/)). One commit = one undo step.
- **Review screen as a diff table.** Columns: product · field · channel/market · **before → after** · status. Apply is disabled when nothing changes ([modx preview table](https://docs.modx.pro/en/components/msbulkeditor/interface/preview-and-apply), 3rd-party). Basis says to use a preview for complex bulk edits and to show the completed changes after a find & replace ([Basis design](https://design.basis.com/patterns/bulk-editing)).
- **Summary on top:** "312 products · 1,248 channel prices · 4 markets · 18 warnings · 2 blocked". Then a list with a filter: only errors, only one channel (Smart Interface Design Patterns: "view only the rows with errors": [article](https://smart-interface-design-patterns.com/articles/bulk-ux/)).
- **Per-channel validation inline:** title counters (Amazon 75/125, eBay 80, Etsy 140, Shopify 255), banned characters (Amazon `! $ ? _ { } ^ ¬ ¦`, Etsy's character set), new price vs Amazon min/max, eBay "title locked after first sale", a large % jump (GUESS: warn above ±30%).
- **Show where a value comes from:** master price, a rule or formula, or a per-channel override. Show what else may overwrite it (Amazon Automate Pricing, Build International Listings, Sellbrite-style channel rules).
- **Sample before all:** for a large change, push 1–5 SKUs first, show the channel result, then "continue with the rest". GUESS, but in line with Amazon's "test on a small number of listings" for feeds ([modular titles](https://developer-docs.amazon/sp-api/docs/submit-modular-titles)). Amazon's **validation preview** mode (20 /s per app) can pre-check payloads without writing ([rate limits](https://developer-docs.amazon/sp-api/docs/listings-items-api-rate-limits)).
- **Schedule and auto-revert** right in the Apply dialog: "start at / end at, then put old prices back" (Ablestar). For Amazon, map this to `discounted_price` with start and end.

### 3.2 During and after: long-running jobs
- **A job record**, not a spinner. The user can leave the page and gets a notification when it ends (Akeneo background task + notification + process tracker).
- **Counts per channel and per market:** queued · sent · accepted · applied · failed. Amazon "ACCEPTED" is not "applied". Feeds can take 8 h ([FAQ](https://developer-docs.amazon/sp-api/docs/feeds-api-faq)).
- **ETA from the real limits:** Amazon 5/s, eBay 25 per call, Shopify points, Etsy QPD left. GUESS: show "about 7 min" or "about 2 days (Etsy daily limit)".
- **Partial failure is normal.** List each failed row with the channel's message and offer **Retry failed only**. Eleken notes that users get lost when some items silently do not change ([Eleken](https://www.eleken.co/blog-posts/bulk-actions-ux), 3rd-party).
- **Undo the whole job** from a stored snapshot of the old values per channel and market (Ablestar "undo in one click", DG roll back). This is important because a % change cannot be undone by hand (eBay forum). It needs the same channel limits again, so undo is a new job.
- **History:** a list of jobs (who, when, filter used, change rule, counts, undo button) and an edit history per cell (Google Sheets idea). Ablestar keeps 60 days on its basic plan.
- **Safety delay / pause:** Zentail waits 5 minutes before writing and allows pause. GUESS: a short "starting in 30 s, Cancel" banner for large jobs.
- **Keep the selection count clear:** "[#] selected" / "All [#] items selected" in a sticky action bar ([eBay Playbook](https://playbook.ebay.com/design-system/patterns/bulk-editing)).

---

## 4. Open points and conflicts to check
1. Amazon: is a 76–200 character `item_name` rejected or accepted on EU markets today? (The SP-API doc and Linnworks disagree.) Test one SKU per market.
2. Amazon: is `title_differentiation` available for our product types on IT, DE, FR, ES and NL? Check with `getDefinitionsProductType`.
3. Amazon feed submission rate: 5 per 5 min (changelog) vs 1 per 20 min (old best practice).
4. eBay revisions per listing per day: 250 vs 150 (same doc page).
5. eBay call limits page blocks automated fetches. Read our own limits with the Developer Analytics `getRateLimits` call.
6. Etsy: our app's real QPS and QPD (response headers or the developer portal).
7. Shopify: the title limit of 255 comes only from 3rd-party sources plus a quoted validation message. There is no Shopify doc page for it.
8. Amazon's daily price update allotment: the size is unknown.
