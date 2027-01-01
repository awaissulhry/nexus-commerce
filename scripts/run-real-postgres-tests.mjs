#!/usr/bin/env node
/**
 * AE.1 + AE.3 — run the tests that need a REAL, multi-connection PostgreSQL, for the pre-push hook.
 *
 * WHY A REAL SERVER
 * The normal test database (PGlite behind one connection) queues every transaction. Two things cannot
 * be tested there:
 *   · `stock-concurrency.vitest.test.ts` (AE.1) — simultaneous stock writes lose nothing. A race cannot
 *     happen on one connection, so the test would pass whether or not the code is safe.
 *   · `stock-transfer-concurrency.vitest.test.ts` (MCP full control 08 S2, 2026-10-01) — a transfer racing sales
 *     commits both movements together: no reader sees units in flight, and a failed arrival loses nothing.
 *   · `stock/stock-reconcile-concurrency.vitest.test.ts` (MCP full control 08 S6, 2026-10-01) — Claude's count
 *     reconcile racing sales: the variance is applied once, every sale counts, nothing goes below zero.
 *   · `stock/cycle-count-apply-once-postgres.vitest.test.ts` (Stock breach #13, 2026-12-09) — a count applies counted − live
 *     on hand under the stock lock; two applies of one item at once book once (compare-and-swap), a racing sale once.
 *   · `stock/stock-source-tool-postgres.vitest.test.ts` (MCP full control 08 S8, 2026-10-02) — Claude's switch to
 *     another business's lent stock by SKU: owner only, the listing follows the pool, undo switches back.
 *   · `supply/receive-concurrency.vitest.test.ts` (MCP full control 08 S10, 2026-10-02) — two identical receives through
 *     the inbound receive route at once add the stock once: each line is locked while it is read and moved.
 *   · `supply/po-transition-concurrency.vitest.test.ts` (MCP full control 08 S9, 2026-10-02) — a PO transition is a
 *     compare-and-set: concurrent sends e-mail the supplier once; a send and a cancel cannot both happen.
 *   · `agents/tools/tool-races-postgres.vitest.test.ts` (ISR v2, 2026-12-15) — Claude's update-shipment against a label
 *     purchase, and transfer-stock and the page's move route against an order's hold, each forced between the tool's check and its write.
 *   · `copy-run.vitest.test.ts` (AE.3, R-AE-16) — a first copy end to end through the real catalog
 *     transfer engine, whose apply holds a transaction while it checkpoints on a second connection.
 *   · `stock-pool-concurrency.vitest.test.ts` (shared stock, plan 2026-09-19) — two businesses selling the
 *     same units at the same moment through their own writers and the pool doors: one winner, no lost
 *     update, and a control that removes the door's lock and must break.
 *   · `stock-pool-e2e.vitest.test.ts` (shared stock) — the switches end to end through the real services,
 *     cascade and pool worker; the worker runs on several connections at once.
 *   · `stock-pool-sku-e2e.vitest.test.ts` (shared stock by SKU, 2026-10-01) — connect by the same SKU with no
 *     product share, every listing kind, and the worker woken by the database's LISTEN/NOTIFY within 2 s of a sale.
 *   · `listing-end-times.vitest.test.ts` (shared stock step 3) — "Fixed number until …" and "Paused
 *     until …" end to end: the Sync Control route and Excel import, the end-time job, the real writer and
 *     cascade, and the database triggers that clear an end time with its mode.
 *   · `order-stock-once-postgres.vitest.test.ts` (hotfix 2026-09-26) — an order line's stock is taken once:
 *     re-reads of shipped orders, an oversold line taken once stock arrives, surplus holds, the reconcile, races.
 *   · `stock-pool-orders.vitest.test.ts` (shared stock step 4) — orders through the doors: the real eBay
 *     ingest, holds / take out / give back, cancellations, the returns route, the guard and the repair job.
 *   · `fulfillment/ship-takes-stock-postgres.vitest.test.ts` (Outbound K5, 2026-12-09) — Mark shipped is the one writer of
 *     SHIPPED; with NEXUS_SHIP_TAKES_STOCK it takes the held stock once (double ship, split parcels, short stock, flag off).
 *   · `orders/change-size/change-size-race-postgres.vitest.test.ts` (Orders, 2026-12-24) — "Send another size" by two at once: the
 *     last piece goes once, and a label, a parcel or a channel's reader never works with the size from before.
 *   · `fba-automation/suggested-sends-postgres.vitest.test.ts` (FBA, 2026-12-28) — a suggested send approved into a new draft by many
 *     at once makes one draft; a snooze set while the run works is kept.
 *   · `fba-automation/send-demand-postgres.vitest.test.ts` (FBA v3 FB-8) — the facts behind "how many pieces to send to Amazon".
 *   · `fulfillment/order-wait-race-postgres.vitest.test.ts` (Messages, 2026-12-24) — a wait that begins at the moment a label
 *     is bought: either the label is claimed or the parcel waits, never both.
 *   · `messages/automation/send-alone-postgres.vitest.test.ts` (Messages, 2026-12-29) — an automatic message that goes by itself: two runners, many
 *     workers, a sender that dies in the middle and a person who presses "Pause all": one order, one message, one call.
 *   · `agents/tools/automatic-drafts-postgres.vitest.test.ts` (Messages for Claude, 2026-12-29) — one automatic draft sent from two approvals,
 *     by a person and stopped at the same moment: one message, one call; an owner's yes beside a change of the words.
 *   · `agents/tools/order-address-race-postgres.vitest.test.ts` (Shopify for Claude, 2026-12-30) — another address for an order beside a person
 *     and beside a label, and one public reply to a review of the shop: one of them wins, the others are told.
 *   · `agents/tools/buyer-answer-race-postgres.vitest.test.ts` (Messages for Claude, 2026-12-29) — an answer of Claude, one text for many and a
 *     new message run several times at once, beside a person who presses Send and a buyer who writes: every buyer reads it once, or not.
 *   · `messages/automation/messages-once-postgres.vitest.test.ts` (Messages, 2026-12-24) — two planners and two runners at
 *     once: one question per order, one draft, the daily limit; "Pause all" in the middle leaves nothing behind.
 *   · `pricing/sales/sale-race-postgres.vitest.test.ts` (Prices, 2026-12-25) — the clock and an Undo pressed by several at once: a
 *     price is sent by one hand, the price to put back is never the sale price, one discount goes to eBay.
 *   · `pricing/sales/offer-once-postgres.vitest.test.ts` (Prices, 2026-12-27) — one eBay offer for one wish: pressed by six at once, or
 *     once more after a broken line; and a window from before never saves over a newer sale or offer.
 *   · `supply/partner-mail-once-postgres.vitest.test.ts` (Buying, 2026-12-27) — one mail to a supplier: six presses, or a second one after
 *     no answer; "Approve and send" of an old window never sends numbers nobody saw.
 *   · `change-history/undo-once-postgres.vitest.test.ts` (Settings, 2026-12-25) — eight Undos of one stock step take it back once.
 *   · `amazon-money-again-postgres.vitest.test.ts` (Insights, 2026-12-29) — old Amazon days read again by two at once: never two rows for one event.
 *   · `year-end/year-end-postgres.vitest.test.ts` (Stock › Valuation, 2026-12-29) — what is kept of a year is of one moment, and it is kept once.
 *   · `settings/company-postgres.vitest.test.ts` (Settings, 2026-12-25) — eight saves of one opened company form: one is saved.
 *   · `settings/mail/mail-setup-postgres.vitest.test.ts` (Settings › Mail, 2026-12-29) — the mail service of a business, set up by several at
 *     once: one row, one domain, one webhook, one yes; a new key never takes the yes of the old one.
 *   · `pim/family-moves-race-postgres.vitest.test.ts` (Products › Families, 2026-12-25) — five persons put sizes into five families at
 *     once and all are done; two who want the same size: one gets it, the other one reads why not.
 *   · `publish-plan/planned-publish-postgres.vitest.test.ts` (Publish on a day, 2026-12-28) — three servers that look at once, a server
 *     whose lease ended, a take-back or a move at the moment of the hand-over: one batch or none, never two.
 *   · `products-tabs/read-live-race-postgres.vitest.test.ts` (Products, 2026-12-28) — "Read from the shop" pressed by six at once is
 *     one change; what somebody types at that moment is never lost.
 *   · `products-tabs/ai-facts-postgres.vitest.test.ts` (Products, 2026-12-29) — what the AI proposed and a person ticked, once, with its Undo
 *   · `products-tabs/copy-many-postgres.vitest.test.ts` and `copy-preset-postgres.vitest.test.ts` (Products, 2026-12-28) — a copy to
 *     another market, and a preset in a draft listing: two presses at once are one change, an Undo gives back only its own.
 *   · `products-tabs/save-preset-postgres.vitest.test.ts` (Products, 2026-12-28) — a listing saved as a preset: what is saved is what
 *     another product is filled with; six people with one name make one preset, six Undos take it back once.
 *   · `fulfillment/part-ship-race-postgres.vitest.test.ts` (part shipments, 2026-12-10) — "Ship what we have" clicked twice or
 *     five times at once splits the order once; an Amazon partial read never takes the held parcel's holds.
 *   · `fulfillment/outbound-events-postgres.vitest.test.ts` (Outbound T7, 2026-12-09) — shipment.created from the one creator and
 *     order.shipped once per order from the one SHIPPED writer, both in the outbox in the writing transaction.
 *   · `ebay-hold-at-import-postgres.vitest.test.ts` (Outbound K6, 2026-12-09) — with NEXUS_EBAY_HOLD_AT_IMPORT an eBay sale is held at
 *     import (G1: `available`, never negative) and taken once on ship; old orders ship 0 and give back once; flag off = today.
 *   · `stock/hold-change-recascade-postgres.vitest.test.ts` (Outbound K3, 2026-12-09) — every hold change re-pushes the
 *     listing quantities of its products once, after the commit (checked from a second connection); none on a rollback.
 *   · `stock-model-postgres.vitest.test.ts` (stock model 2026-09-26) — one stock model across channels: a
 *     shipped order whose stock work died healed by the next poll and the reconcile, per-product totals,
 *     hold identity across own ↔ shared stock switches, one shortfall class, and a poll, a reconcile, a
 *     cancellation and a stock-page release racing on one order.
 *   · `assortment/sync.vitest.test.ts` (shared stock step 6, AE.4) — live product sync: the capture
 *     trigger, the worker through the real transfer engine, overrides and "Follow again", images, SKU
 *     holds, new variations, retries, no chains, and the delay measured with the real LISTEN/NOTIFY.
 *   · `assortment/copy-unknown-market.vitest.test.ts` (AE.3, 2026-09-21) — a first copy into a business
 *     that sells NOWHERE YET: the column model reads Marketplace and ChannelListing, so only a real server
 *     can show that the reference market belongs to the SHARING business and that the receiving profile,
 *     which has no Marketplace row, must not be refused by the strict check.
 *   · `assortment/copy-inherited-attribute.vitest.test.ts` (AE.3, 2026-09-29) — a Link copy whose variations
 *     inherit an attribute the receiving family keeps off the master sheet: only the REAL column model shows
 *     that such a variation has no column there, and that its inherited row must link, not be refused.
 *   · `category-tree-concurrency.vitest.test.ts` (2026-09-26) — concurrent category moves, creates, membership
 *     replacements and Categories workspace commands serialize on the business's category-tree lock.
 *   · `fiscal-numbering-postgres.vitest.test.ts` (MCP full control #14, 2026-10-01) — invoice and credit-note numbers:
 *     the counter's ON CONFLICT target must be its real key, and a forced race numbers 1…N with no duplicate or gap;
 *     two businesses numbering the same year at the same moment each get their own series (plan O2).
 *   · `services/meta/meta-links-postgres.vitest.test.ts` (Meta step 1, 2026-10-20) — one Meta ad account, Page or Instagram
 *     account in ONE business: the SECURITY DEFINER function that tells a business which of the ids it asks about another
 *     business uses (never which), set-meta-connection across two businesses under the real unique index, and the Meta
 *     token's expiry warning once per level and expiry date.
 *   · `services/identity/identity-foreign-postgres.vitest.test.ts` (MCP full control I5, 2026-10-01) — the SECURITY DEFINER
 *     function that tells a business which of its own channel ids another business holds: as the runtime login, with
 *     members and non-members, it must name nothing it may not and answer no id the caller does not hold.
 *   · `services/identity/identity-merge-postgres.vitest.test.ts` (MCP full control I11, 2026-10-01) — merging a duplicate
 *     product while a stock writer or an order line reaches it: the merge waits on the product row and then refuses.
 *   · `amazon-money-records-race-postgres.vitest.test.ts` (24 December 2026) — two reads of Amazon's money records at the
 *     same moment write each record once.
 *   · `refunds/refund-cap-postgres.vitest.test.ts` (MCP full control 07, 2026-10-02) — two refunds of two returns of one
 *     order at the same moment never exceed what the order paid (forced race on the order's row lock).
 *   · `services/identity/channel-item-claim-postgres.vitest.test.ts` (MCP full control I12, 2026-10-02) — the trigger that
 *     claims a seller-owned channel id for one listing, under two businesses writing it at the same moment.
 *   · `routes/mcp-cross-business-postgres.vitest.test.ts` (MCP.8, 2026-09-30) — Claude's connection for one business
 *     never reaches another: the /mcp route, the Approvals and Connected apps routes and every tool, run as the
 *     restricted runtime login, so row-level security holds exactly as it does in production.
 *   · `services/automation-state-two-business-postgres.vitest.test.ts` (MCP full control R1, 2026-10-01) — the ads
 *     automation dial and halt, the fleet halt and the review mailer pause are one row PER BUSINESS under row security:
 *     a halt in one business never stops another, and the legacy business keeps its old row id.
 *   · `services/advertising/bid-brain/live-postgres.vitest.test.ts` (bid brain BB-6, 2026-10-08) — the live bid brain: one
 *     writer per campaign through the real write gate under row security, a person's bid held, give-back restored.
 *   · `services/advertising/bid-brain/plans-postgres.vitest.test.ts` (bid brain BB-7, 2026-10-08) — an owned campaign's hourly
 *     plan carried out by the brain: placements inside the CPC ceiling, Min-bid floors with the anti-flap, the bids given back;
 *     AB-2: the stop recipe — lanes at 0 % and down only during a stop, everything given back exactly when it lifts.
 *   · `services/advertising/limit-pause-postgres.vitest.test.ts` (2026-12-30) — what the budget guard pauses at a month limit: many looks,
 *     sends and presses at the same moment pause and bring back each campaign once, a person's press wins, no business sees another's.
 *   · `services/advertising/stop-writes-count-postgres.vitest.test.ts` (2026-12-30) — the brake on all ads automation tells the
 *     writes of a stop apart (a raw query under row security): each business is judged by its own writes, started by the clock.
 *   · `services/advertising/bid-brain/brain-back-postgres.vitest.test.ts` (2026-12-29) — a stop of the brain (its switch, or a
 *     campaign that leaves it) in every moment of a low bid: each bid comes back to the one from before, and nothing else moves.
 *   · `services/advertising/bid-brain/hook-postgres.vitest.test.ts` (bid brain BB-10, 2026-10-08) — the auto-undo hook: the
 *     run-completed event in the outbox, holds and releases, and the hold after an approved undo of a brain change.
 *   · `services/advertising/brain/enrollment-postgres.vitest.test.ts` (one brain AB-1, 2026-10-08) — a product's brain: its
 *     tables under row security, the campaign → product resolver, the bids lever adopting and driving BidBrainEnrollment,
 *     the Owner's overrides (exclude, lock, levels, settings), the per-campaign tool kept in step with them, and two changes
 *     on one version (one wins).
 *   · `services/advertising/brain/read-map-postgres.vitest.test.ts` (one brain AB-3, 2026-10-08) — the ads-brain map on a GALE
 *     IT shape: each lever's owner from what is set up and from the action log, the clashes and the gaps, the setup.
 *   · `services/advertising/brain/gate-levers-postgres.vitest.test.ts` (one brain AB-5, 2026-10-08) — one owner per lever at
 *     the real write gate: a product's brain owns a lever (refuses another engine's change through the real write paths),
 *     OBSERVE refuses nothing, the Owner's lock holds the brain too, an exclusion and another business are judged as before.
 *   · `services/advertising/brain/engine-skips-postgres.vitest.test.ts` (one brain AB-6, 2026-10-08) — every engine leaves a
 *     lever another owner holds before it asks: a rule's budget action a named skip counted in its refusal record, a
 *     budget schedule and a pool leave the brain's campaign; the Owner's lock the same; nothing enrolled and another
 *     business as before.
 *   · `services/advertising/brain/undo-postgres.vitest.test.ts` (one brain AB-15, 2026-10-08) — auto-undo per lever and the kill
 *     switch per lever: nothing enrolled → no brain pass and the bid brain's raise judged as before; a money raise that only
 *     bought spend judged, put back through the Undo's path at AUTO and held 7 days; a killed lever asks instead and the real
 *     gate refuses the brain's actor on it only; a kill of every product; a WORSE harvest put back as a pair; another
 *     business as before.
 *   · `services/advertising/brain/cycle-postgres.vitest.test.ts` (one brain AB-14, 2026-10-08) — the product cycle with every
 *     lever's real module: its table under row security, off runs nothing, on every lever's own cron leaves the product, one
 *     cycle in the design's order, a rerun writes nothing, an earlier step's hold reaches the bids, the change set in a write.
 *   · `services/advertising/brain/negatives-postgres.vitest.test.ts` (one brain AB-10, 2026-10-08) — the negatives module: its log
 *     under row security, the day logged in shadow, AUTO through the one negative write service and the real gate (owned →
 *     written as the brain, the revive queued; not owned → nothing, the gate refuses the brain's actor), PROPOSE as one plan.
 *   · `services/advertising/brain/terms-postgres.vitest.test.ts` (one brain AB-9, 2026-10-08) — the term ledger and the market
 *     arbiter in shadow: its two tables under row security, one decision per term of an enrolled product, two siblings on
 *     one term → one lead, a rerun changes nothing, the read view's money hidden, nothing at Amazon.
 *   · `services/advertising/brain/native-rules-postgres.vitest.test.ts` (one brain AB-4, 2026-10-08) — Amazon's own rules on
 *     brain campaigns: the snapshot table under row security, the daily read only while the brain is live or a product is
 *     enrolled, each rule on a brain campaign a clash in the map, and a lever refused AUTO where Amazon's rule acts on it.
 *   · `services/advertising/brain/budget-shadow-postgres.vitest.test.ts` (one brain AB-7, 2026-10-08) — the money shadow: its
 *     log table under row security, one product's plan (envelope, pace, brake, portfolio cap, campaign budgets) logged on change
 *     and once a budget day, one base move a day from the day's logged opening, nothing written at Amazon, the money view's dry
 *     run and its money hidden without the permission.
 *   · `services/advertising/places/places-postgres.vitest.test.ts` (the places of the advertising pages, 2026-12-24) — two
 *     businesses with the same markets, campaign ids and days read their own numbers only, also both at the same moment.
 *   · `services/advertising/manager/manager-postgres.vitest.test.ts` (the lists of the Ad Manager, 2026-12-24) — two businesses
 *     with the same campaign ids, SKUs, words and days read their own lines, totals, tabs and names only, also both at the same
 *     moment; the ids of the other business find nothing.
 *   · `services/advertising/ams-grain-postgres.vitest.test.ts` (bid brain BB-16, 2026-10-08) — the Marketing Stream at ad group ×
 *     placement grain: its tables under row security, the row-count guard per business, one record on eight connections
 *     added once, twenty records on one new row all added, and a redelivery waiting on the first delivery's lock adding nothing.
 *   · `services/advertising/brain/budget-live-postgres.vitest.test.ts` (one brain AB-8, 2026-10-08) — the money writer through
 *     the real write gate: nothing enrolled writes nothing (the bid brain's LIVE campaigns keep their budgets); OBSERVE logs,
 *     PROPOSE asks once, AUTO queues the base moves and the ladder's rung past the ceiling as the brain and writes the cap;
 *     the next day gives the ladder back; the Owner's lock, cap amount and the spend floor win; the value cap refuses.
 *   · `services/advertising/brain/state-postgres.vitest.test.ts` (one brain AB-12, 2026-10-08) — the state lever: its log
 *     table under row security; a long stock-out logged in shadow; at AUTO the brain's pause through the real status path and
 *     write gate (owned → one queued status write; not owned, excluded or locked → refused, nothing written); a person's pause
 *     held; the resume back to ENABLED with the stop's memory untouched; an archive only ever asked through the approval queue.
 *   · `services/advertising/brain/bidding-mode-postgres.vitest.test.ts` (one brain AB-17, 2026-10-08) — the bidding-strategy
 *     lever: its three tables under row security; a shadow switch; a person's strategy held; N4's request through the real
 *     approval queue, approved as the brain's own (no STRATEGY hold); AUTO through the real gate; the gate's refusals (a stop,
 *     not owned, the Owner's lock); a worse switchback test switched back, no flip-flop; the cycle's step; the view.
 *   · `services/advertising/brain/hours-postgres.vitest.test.ts` (one brain AB-13, 2026-10-08) — the brain's hourly research,
 *     painting and proposal: its table under row security, nothing done with no product enrolled, OBSERVE stored in shadow,
 *     PROPOSE one approval with the research and the grid, a rejection leaving the plan as it was, an approval saving the
 *     painted week as a new version as the approver (the Owner's locked hour kept), a stale approval not run, the view.
 *   · `services/advertising/brain/control-postgres.vitest.test.ts` (one brain, the Owner's control tool, 2026-10-08) —
 *     set-ads-brain through the real approval path: enroll, set-level, lock, unlock, exclude, include, set-value and leave,
 *     a lever to AUTO only with the approver's code, refusals said and nothing queued, precedence in the map, a stale
 *     approval not run, Amazon's own rule refusing AUTO, leave's give-back as the approver, another business nothing.
 *   · `services/advertising/bid-brain/probe-postgres.vitest.test.ts` (bid brain BB-21, 2026-10-08) — the switchback probes:
 *     the BidProbe ledger under row security; off writes nothing; shadow keeps every decision byte for byte and plans one
 *     SHADOW probe per busy held keyword, a rerun adds nothing; a run a day to the measurement (a placebo, no reading); a
 *     LIVE reading read back by the response; on with the campaign enrolled LIVE — the arm written once as the brain.
 *   · `services/advertising/brain/structure-postgres.vitest.test.ts` (one brain AB-16, 2026-10-08) — the structure lever: its
 *     table under row security; OBSERVE logs the single-keyword campaign, the split and the portfolio move in shadow; PROPOSE
 *     asks each builder as the brain; an approved build → BUILT → its go-live as one change plan with no code inside the caps.
 *   · `services/advertising/harvest-stored-destination-postgres.vitest.test.ts` (batch 2 review fix, 2026-10-08) — a harvest
 *     that names no destination lands where the Owner stored one, at the portfolio grain too, through the real resolver:
 *     negate-at-source off kept, a gone or other-market destination refused, a paused only candidate refused, one
 *     harvest's graph scoped to its products and markets, another business's row never read.
 *   · `services/advertising/brain/harvest-postgres.vitest.test.ts` (one brain AB-11, 2026-10-08) — the harvest module: its
 *     table under row security; shadow rows at OBSERVE; the pair asked of a person and a new campaign through
 *     create-ad-campaign at PROPOSE; an approved pair written whole (keyword + source negatives, the excluded campaign left);
 *     at AUTO the brain's pair through the real write gate, a gate refusal writing neither half, a failed negative retried;
 *     the judgement after the window proposing the undo, the undo approved; the view's money hidden; another business none.
 *   · `services/advertising/harvest-landing-guard-postgres.vitest.test.ts` (harvest fix B1 + B10, 2026-10-10) — a harvest lands
 *     only where the term serves, through the real harvest write: an archived keyword of the term or a negative that blocks
 *     it in the destination holds it (nothing sent, the source never negated), a paused one is switched on again at the
 *     start bid and its source negated only once Amazon confirmed the switch, a paused or stopped destination never
 *     negates the source.
 *   · `services/advertising/brain/off-amazon-postgres.vitest.test.ts` (one brain AB-18, 2026-10-08) — the off-Amazon lane through
 *     the ads-brain money view: the share, "limit suggested" on the campaign above the band in both weeks, a shared campaign
 *     never summed, none reported (never "no spend"), the money hidden; the map's owner; OFF, a refused PROPOSE and the
 *     Owner's lock; nothing written; another business none.
 *   · `services/advertising/brain/retire-postgres.vitest.test.ts` (one brain AB-20, 2026-10-08) — the duplicate writers of a
 *     product retired once every lever is AUTO or the Owner's choice, through the real approval path: exactly the rows wholly
 *     its own and held switched off with their records, a stale approval not run, the give-back on a lever back from AUTO,
 *     on leave, on the server switch leaving live, on a kill switch and on a person's word, a person's edit left; the A/B
 *     proof by difference-in-differences against a matched product; another business nothing.
 *   · `services/advertising/waste/follow-up-postgres.vitest.test.ts` (Negative Targeting step 4, 2026-10-25) — Remove protection
 *     and stop finishes on the server: two runners at once send the negative once, as the removal's approver; the cron sends
 *     it when the page is gone; a rejected removal sends nothing; another business sees no follow-up.
 *   · `services/advertising/waste/hold-postgres.vitest.test.ts` (Negative Targeting, 2026-10-11) — the kept-paused lock in the
 *     one target write door (every automatic writer, a plain click and a bulk-sheet rollback refused a turn-on; only a person's
 *     release passes), Amazon's turn-on shown as drift with the hold kept, and the author of every negative stored by the door.
 *   · `services/advertising/waste-rules/waste-rules-postgres.vitest.test.ts` (Negative Targeting, 2026-10-11) — the stop-waste
 *     rules: late-order-safe contexts, an Auto keyword-pause rule through the evaluator's real pass inside its product's day cap
 *     and the never-list (D1), the ad-group grain end to end, the rules API, Claude's keyword-pause rule save (D4).
 *   · `services/agents/change-plan-postgres.vitest.test.ts` (MCP full control C6, 2026-10-01) — a 200-step change plan:
 *     a stopped worker resumes, two workers at once run every step exactly once, a stale step is skipped.
 *   · `services/advertising/ads-claude-bulk-postgres.vitest.test.ts` (MCP full control A7, 2026-10-02) — an approved
 *     bulk bid change and an engine write on one target: when the drain claims both at once, exactly one wins.
 *   · `services/stock/stock-cases-postgres.vitest.test.ts` (Step 3 cases, 2026-10-07) — sealed cases × units per case
 *     never exceed the units: sales at once, a case count racing a sale, a case-size change racing a sale.
 *   · `services/fba-inbound/fba-draft-lines-postgres.vitest.test.ts` (R-14 FBA send quantity, 2026-12-10) — the draft-lines and
 *     marked-shipped readers under row security: drafts only, per draft with From and market, never another business.
 *   · `services/fba-inbound/fba-send-postgres.vitest.test.ts` (Step 4 Send to FBA, 2026-10-07) — a double-click on
 *     "Create plan" through the route makes one plan and one set of holds; two cancels release each hold once; "Mark
 *     shipped" twice moves the units once; "Mark shipped" racing a sale keeps units, holds and sealed cases right.
 *   · `services/advertising/bid-brain/shadow-postgres.vitest.test.ts` (bid brain BB-3, 2026-10-07) — the shadow bid brain's
 *     loaders (a decayed evidence aggregate, DISTINCT ON reads) and its run under row security: it decides allowlisted
 *     IT/DE keywords, stores only changes and a daily snapshot, brakes on a halt or stale data, and writes nothing else.
 *   · `services/advertising/bid-brain/lag-curve-postgres.vitest.test.ts` (bid brain BB-15, 2026-10-08) — the attribution lag
 *     curve's table under row security and its fit's raw SQL, and the nowcast's grouped evidence aggregate: with the switch
 *     off or no curve the brain decides as before; in shadow byte for byte, with the difference named in the why.
 *   · `services/advertising/bid-brain/intraday-postgres.vitest.test.ts` (bid brain BB-17, 2026-10-08) — the intraday
 *     brakes' reads (the campaign grain's grouped hours, BB-16's placement grain and capped days, the money plan's JSON,
 *     the Owner's overrides) under row security; in shadow every decision and write as off; on, the cut written through
 *     the real gate, held by a rerun and a light tick, given back the next day; a capped day and a silent feed brake nothing.
 *   · `services/advertising/bid-brain/hour-factors-postgres.vitest.test.ts` (bid brain BB-22, 2026-10-08) — learned hour
 *     factors: their table under row security, learned in the full run from the stored hours and plans, shadow writes the
 *     approved placements and names the learned move, on moves the lanes inside the cell's limits where the product's brain
 *     owns the hours lever, the Owner's lock and a capped day honoured, the read view, another business untouched.
 *   · `services/advertising/bid-brain/response-explore-postgres.vitest.test.ts` (bid brain BB-19 / BB-20, 2026-10-08) — the
 *     bid response's reads (clean moves found with LAG / LEAD over the bid history, matched clicks, the top-of-search share
 *     joined through the campaign, capped days) and exploration's (activity to yesterday, the revive memory in the stored
 *     decisions, the market row's budget) under row security: off says nothing, shadow keeps every decision, on picks.
 *   · `services/advertising/bid-brain/share-postgres.vitest.test.ts` (lane 5, 2026-10-10) — the target top-of-search
 *     impression share's reads (the Owner's tosTargetPct overrides, the keyword's AD_TARGET and its campaign's CAMPAIGN
 *     rows, the last share move from the stored decisions' jsonb) under row security: no target reads nothing more.
 *   · `services/advertising/bid-brain/keyword-own-postgres.vitest.test.ts` (KAPI-B, 2026-10-10) — a person's own goal, max
 *     and lock of one keyword (one AdsBrainOverride read, refs target:/adGroup:) through a real shadow run and a tick with no
 *     evidence, and his hand-back to Auto releasing his bid, under row security; another business never read.
 *   · `services/advertising/bid-rules/ask-undo-postgres.vitest.test.ts` (Bid page R4, 2026-10-11) — an approved rule ask
 *     undone as the rule, never as a person's bid: through the real approval and the real write gate, under row security.
 *   · `services/advertising/rule-maker/rule-maker-postgres.vitest.test.ts` (the page "New rule", 2026-12-24) — the test of a
 *     rule that is not saved, all seven kinds, with a login that PostgreSQL itself keeps read only.
 * Both therefore SKIP unless given a multi-connection server, which means a normal suite run verifies
 * nothing. This script supplies one.
 *
 * WHAT IT DOES
 *   1. Docker unavailable, or no PostgreSQL 17 image on this machine → prints a named SKIP and exits 0.
 *      It never pulls an image during a push.
 *   2. Starts ONE container on a random 127.0.0.1 port, data on tmpfs, removed on exit (also on Ctrl-C).
 *      Each test file creates and drops its own randomly named database in it. The files run ONE AFTER
 *      ANOTHER: each applies the generated policies, which create a server-wide role, and two files doing
 *      that at once fail with "duplicate key value violates unique constraint pg_authid_rolname_index"
 *      (measured 2026-09-17: the second suite then skipped every test).
 *   3. Runs the suites with that server. DATABASE_URL points at a dead port, so no un-mocked client can
 *      reach a shared database, and REDIS_URL too, because apps/api/.env names a production Redis.
 *   4. Exit 0 only if vitest exits 0 AND, for EVERY suite, its own file reports exactly the expected
 *      number of passed tests, none skipped and none failed. Counts are read per file from vitest's JSON
 *      report, so one suite's passes can never cover for another's skips. A suite that skipped measured
 *      nothing: that is a failure here, not a pass.
 *
 * PARTS (CI, 2026-09-30)
 *   In one CI job the suites took about 10.5 minutes (median of 15 runs, 2026-09-29): the longest step of every
 *   deploy. `--part N/M` runs one of M parts, so M jobs run side by side. The split is the API shards' split
 *   (scripts/ci/api-test-plan.mjs): longest suite first, each to the lightest part, by the times in
 *   scripts/ci/real-postgres-durations.json. Part 1 starts with a head start for the steps only it runs
 *   (PART_ONE_HEAD_START), so the jobs, not only their suites, end together.
 *   The same commit gives the same split on every machine, so the M jobs together run every suite once.
 *   Before any container starts, the split is checked. A suite in no part or in two, a suite listed twice,
 *   a suite whose name or expected count changed, or an empty part is REFUSED. Each suite keeps its "expect".
 *   CI takes M from the size of its matrix and records what each part passed (--record); db-security then
 *   checks that the parts together passed every suite once. A matrix that loses a part cannot stay green.
 *
 *   node scripts/run-real-postgres-tests.mjs                     # production-equivalent owner by default
 *   node scripts/run-real-postgres-tests.mjs --owner production   # as a non-superuser owner, production's rights
 *   node scripts/run-real-postgres-tests.mjs --required           # CI: missing Docker or image FAILS instead of skipping
 *   node scripts/run-real-postgres-tests.mjs --part 1/2           # CI: one of two parts (see PARTS)
 *   node scripts/run-real-postgres-tests.mjs --part 1/2 --list    # print that part's files and expected counts; no Docker
 *   node scripts/run-real-postgres-tests.mjs --record <file>      # after a pass: write each suite's file and passed count, as --list does
 *   node scripts/run-real-postgres-tests.mjs --write-durations    # after a whole run: average its times into those --part uses
 *   node scripts/run-real-postgres-tests.mjs --self-test          # the split check refuses planted faults (a static gate)
 *   node scripts/run-real-postgres-tests.mjs --suites '[{"name":"x","file":"src/…","expect":1}]'   # harness use
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shards } from './ci/api-test-plan.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const API = `${ROOT}/apps/api`
const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const SUITES = flag('--suites') ? JSON.parse(flag('--suites')) : [
  { name: 'Shopify colour sync (durable debounce, rollback, claims and stale completion)', file: 'src/services/shopify/colour-products/sync-postgres.vitest.test.ts', expect: 11 },
  { name: 'disposable database teardown (autovacuum retried, a leaked connection fails at once)', file: 'src/test-support/concurrent-database.vitest.test.ts', expect: 4 },
  { name: 'no answer tells our costs to a person without the money right (every reading address of the whole app)', file: 'src/lib/auth/no-cost-leaks-postgres.vitest.test.ts', expect: 4 },
  { name: 'saved listing issues (account and profile isolation, live keyset pages)', file: 'src/services/cx/listing-issues-postgres.vitest.test.ts', expect: 7 },
  { name: 'inbound receipt identity (simultaneous delivery and profile isolation)', file: 'src/services/cx/ingress/receipt-postgres.vitest.test.ts', expect: 8 },
  { name: 'retained inbound history (archive/replay races and database deletion guards)', file: 'src/services/cx/ingress/archive-postgres.vitest.test.ts', expect: 14 },
  { name: 'durable eBay receipt claims and atomic domain commit', file: 'src/services/cx/ingress/ebay-claims-postgres.vitest.test.ts', expect: 15 },
  { name: 'fenced manual eBay replay (clock skew, claims and concurrent operators)', file: 'src/services/cx/ingress/ebay-replay-postgres.vitest.test.ts', expect: 7 },
  { name: 'private eBay admission and recovery (ownership, quarantine, handoff and transfer races; order notices routed by seller id)', file: 'src/services/cx/ingress/ebay-admission-postgres.vitest.test.ts', expect: 39 },
  { name: 'eBay deletion review after acknowledgement (worker claims, first payload, RLS, atomic notices, races)', file: 'src/services/cx/ingress/ebay-erasure-review-postgres.vitest.test.ts', expect: 119 },
  { name: 'eBay deletion quarantine and read-only operator census (authority, retention, migration)', file: 'src/services/cx/ingress/ebay-deletion-quarantine-postgres.vitest.test.ts', expect: 11 },
  { name: 'private quarantine maintenance and inventory (roles, CAS, audit, snapshots and handoff races)', file: 'src/services/cx/ingress/ebay-quarantine-maintenance-postgres.vitest.test.ts', expect: 33 },
  { name: 'cold quarantine verification (closed snapshots, private body door, concurrent changes and CLI)', file: 'src/services/cx/ingress/ebay-quarantine-verification-postgres.vitest.test.ts', expect: 12 },
  { name: 'operator quarantine rewrap (audited CAS, closed transactions across KMS, contention and CLI)', file: 'src/services/cx/ingress/ebay-quarantine-rewrap-postgres.vitest.test.ts', expect: 7 },
  { name: 'mixed-version eBay rollout (held admission and atomic activation)', file: 'src/services/cx/ingress/ebay-rollout-postgres.vitest.test.ts', expect: 9 },
  { name: 'stored eBay execution (claims, holds, warnings, selection and worker integration)', file: 'src/services/cx/ingress/ebay-processing-postgres.vitest.test.ts', expect: 17 },
  { name: 'atomic grant versions (reconnect, rollback, inspection and concurrent replacement)', file: 'src/services/cx/grant-version-postgres.vitest.test.ts', expect: 10 },
  { name: 'eBay seller grant fence (cross-record reconnects and fresh committed reads)', file: 'src/services/cx/ebay-identity-postgres.vitest.test.ts', expect: 10 },
  { name: 'credential maintenance races (rotation, backfill, rollback and shared-account isolation)', file: 'src/services/cx/credential-writers-postgres.vitest.test.ts', expect: 12 },
  { name: 'transactional eBay revocation and unresolved owner warnings', file: 'src/services/cx/revocation-postgres.vitest.test.ts', expect: 25 },
  { name: 'durable webhook claims and retention', file: 'src/services/cx/ingress/claims.vitest.test.ts', expect: 25 },
  { name: 'one owner per inbound row type (eBay leases × processing claims, retention archive)', file: 'src/services/cx/ingress/inbound-ownership-postgres.vitest.test.ts', expect: 13 },
  { name: 'redelivery identity and bounded inbound retention (binding, reconnects, payload expiry by UPDATE)', file: 'src/services/cx/ingress/inbound-redelivery-retention-postgres.vitest.test.ts', expect: 7 },
  { name: 'transactional event producers and duplicate consumers', file: 'src/services/event-durability.vitest.test.ts', expect: 5 },
  { name: 'Etsy shop routing (backfill, ownership and identity namespaces)', file: 'src/services/etsy/ingress-routing-postgres.vitest.test.ts', expect: 5 },
  { name: 'Etsy receipt ingest (one writer: S1 per-product holds, whole-receipt take, partial notice, R5 dispositions, H1 activation, webhook defer/refusals, fair polling, lease, freshness)', file: 'src/services/etsy/etsy-order-ingest-postgres.vitest.test.ts', expect: 62 },
  { name: 'guarded connection delete (fresh counts and FK race)', file: 'src/services/connection-delete-concurrency.vitest.test.ts', expect: 2 },
  { name: 'Amazon Finances dry run and order attribution on the base schema (A2, A5; A3/A4 held)', file: 'src/services/amazon-finances-base-postgres.vitest.test.ts', expect: 9 },
  { name: 'stock race test (AE.1; W2-1 non-sellable holds: a write-off settles once, a quarantine and an order hold race for the last units)', file: 'src/services/stock-concurrency.vitest.test.ts', expect: 12 },
  { name: 'a transfer racing sales is one transaction (08 S2 F8: no units in flight, a failed arrival loses nothing; W2-5: each move writes exactly one RECEIVED transfer, concurrent moves too)', file: 'src/services/stock-transfer-concurrency.vitest.test.ts', expect: 5 },
  { name: 'transfer orders race themselves (Stock W2-3: two and five Ship presses ship once; a receive racing a close counts every unit once; a cancel racing a ship leaves no hold; two Undo presses on one receipt take it back once)', file: 'src/services/stock/stock-transfer-concurrency.vitest.test.ts', expect: 6 },
  { name: 'a stock count reconciled by Claude while sales land (08 S6: the variance once, every sale counted, never below zero)', file: 'src/services/stock/stock-reconcile-concurrency.vitest.test.ts', expect: 3 },
  { name: 'a stock count applied once (Stock breach #13: counted − live on hand under the stock lock; two applies of one item at once book once, the second refused; a sale racing the apply never booked twice)', file: 'src/services/stock/cycle-count-apply-once-postgres.vitest.test.ts', expect: 3 },
  { name: 'set-stock-source end to end (08 S8: preview per listing, a non-owner refused, the owner switches to the lent stock and undo switches back, other business not found)', file: 'src/services/stock/stock-source-tool-postgres.vitest.test.ts', expect: 4 },
  { name: 'Buying at the same moment (2026-12-24: one press one order, one mail, one turn of the repeat clock)', file: 'src/services/buying/buying-race-postgres.vitest.test.ts', expect: 6 },
  { name: 'Sales at the same moment (six clocks on the first day note the old price once; six Undos of End now make one discount at eBay; the same sale asked for six times at once is one sale; an old price that is put back never ends the next sale)', file: 'src/services/pricing/sales/sale-race-postgres.vitest.test.ts', expect: 4 },
  { name: 'one eBay offer for one wish (six Sends at once, a Send after a broken line; an old window never saves over a newer sale or offer)', file: 'src/services/pricing/sales/offer-once-postgres.vitest.test.ts', expect: 13 },
  { name: 'one mail to a supplier (six presses at once, a press after no answer; an old window never approves numbers nobody saw)', file: 'src/services/supply/partner-mail-once-postgres.vitest.test.ts', expect: 7 },
  { name: 'a stock step taken back once (eight Undos of one step at once, two steps of one product at once, pieces that are sold)', file: 'src/services/change-history/undo-once-postgres.vitest.test.ts', expect: 3 },
  { name: 'the company form saved once (eight saves of one opened form at once: one is saved, seven hear it)', file: 'src/services/settings/company-postgres.vitest.test.ts', expect: 1 },
  { name: 'the mail service of a business, pressed by several at once (one row, one domain, one webhook whose secret is the kept one, one yes; a new key does not take the yes of the old one)', file: 'src/services/settings/mail/mail-setup-postgres.vitest.test.ts', expect: 4 },
  { name: 'read from the shop, several at once (six press the same ticks: one change, one Undo; four Undos: once; a value typed at the same moment is never lost; another business sees nothing of it)', file: 'src/services/products-tabs/read-live-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'copy to other markets, one product and many (two people copy into one field: one is saved; an Undo runs once, gives back only its own and never empties a list somebody typed in; a size left out is not brought back; another business sees nothing of it)', file: 'src/services/products-tabs/copy-many-postgres.vitest.test.ts', expect: 14 },
  { name: 'AI fills the facts (nothing is saved by asking; two people who choose a category or save one fact at once: one is saved; a kind goes only where none stands; Undo leaves what somebody chose since; no legal word, price or size; another business sees nothing of it)', file: 'src/services/products-tabs/ai-facts-postgres.vitest.test.ts', expect: 10 },
  { name: 'a listing preset fills the draft listing (two presses at once fill it once; what a person chose stays, before and after; a listing at the shop is never touched; Undo; another business sees nothing of it)', file: 'src/services/products-tabs/copy-preset-postgres.vitest.test.ts', expect: 8 },
  { name: 'a listing saved as a preset (the round trip: another product is filled with exactly what was saved, at Amazon and eBay; six saves of one name at once are one preset, six Undos take it back once; a preset somebody changed since stays; another business sees nothing of it)', file: 'src/services/products-tabs/save-preset-postgres.vitest.test.ts', expect: 7 },
  { name: 'family moves at the same moment (five moves into five families all go; one size wanted by two goes once)', file: 'src/services/pim/family-moves-race-postgres.vitest.test.ts', expect: 2 },
  { name: 'a purchase order moves once (08 S9: five sends at once, one e-mail; a send racing a cancel, one wins)', file: 'src/services/supply/po-transition-concurrency.vitest.test.ts', expect: 3 },
  { name: 'the create_po rule action drafts once (Replenishment PR 2: five runs on one recommendation at once, one DRAFT)', file: 'src/services/replenishment/automation-create-po-postgres.vitest.test.ts', expect: 2 },
  { name: 'replenishment draft once per supplier (ISR v2 RP-1a: five presses at once, one DRAFT, the line once; a later product joins it; five raises at once set the line once; a raise never changes a sent PO)', file: 'src/services/replenishment/draft-po-postgres.vitest.test.ts', expect: 4 },
  { name: 'one receive per arrival through the route (08 S10: five identical receives add the stock once; two different ones end at one; two receivers who saw the same total both count)', file: 'src/services/supply/receive-concurrency.vitest.test.ts', expect: 4 },
  { name: 'one paid label per shipment (T11: two and eight simultaneous print-label clicks, one carrier call, one audit row)', file: 'src/services/fulfillment/label-purchase-race-postgres.vitest.test.ts', expect: 2 },
  { name: 'another size, two at once (the last piece, one line changed by two people, a label or a parcel at the same moment, a channel read from before)', file: 'src/services/orders/change-size/change-size-race-postgres.vitest.test.ts', expect: 6 },
  { name: 'a parcel that waits against its label (the wait and the label claim lock the order: forty rounds at once, always exactly one of the two)', file: 'src/services/fulfillment/order-wait-race-postgres.vitest.test.ts', expect: 4 },
  { name: 'one automatic question per order (four planners and runners at once: one run, one wait, one draft; address or size, never both; the daily limit; Pause all in the middle)', file: 'src/services/messages/automation/messages-once-postgres.vitest.test.ts', expect: 4 },
  { name: 'automatic messages that go by themselves (four runners and a crowd of workers: one order, one message, one call; a sender that dies in the middle is never followed by a second call; the limit of the day; "Pause all", Off, "Drafts first" and the switch of the channel in the middle; too many refusals pause once)', file: 'src/services/messages/automation/send-alone-postgres.vitest.test.ts', expect: 9 },
  { name: 'automatic drafts that Claude sends (two approvals, one approval twice and a person at once: one draft, one message, one call; send and stop together; an owner\'s yes beside a change of the words; a pause that never frees more parcels than was said)', file: 'src/services/agents/tools/automatic-drafts-postgres.vitest.test.ts', expect: 4 },
  { name: 'one address, one reply (two requests of Claude and a person change the address of one order; a label at the same moment; four replies to one review of the shop)', file: 'src/services/agents/tools/order-address-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'Claude writes to a buyer once (one request run by four processes and two ticks; the same answer asked for twice beside a person who presses Send; a buyer who writes in the middle; one text for many run three times; a new message asked for twice; a draft beside a person who types)', file: 'src/services/agents/tools/buyer-answer-race-postgres.vitest.test.ts', expect: 6 },
  { name: 'two Claude tools racing the page (update-shipment: a carrier change, a cancel and the undo refused while a label is bought, the page\'s rule the same; transfer-stock: units an order reserves before or under the write never move, the undo too; the page\'s POST /api/stock/transfer the same)', file: 'src/services/agents/tools/tool-races-postgres.vitest.test.ts', expect: 23 },
  { name: 'one PO line count per receipt (inbound A1: five shipments of one PO line received at once add up; a correction racing a receive ends at the sum)', file: 'src/services/supply/po-received-counter-concurrency.vitest.test.ts', expect: 2 },
  { name: 'held units released once (inbound A2: four releases racing over 5 held units book 3; a double click moves once; a receive racing a release adds up)', file: 'src/services/supply/qc-release-concurrency.vitest.test.ts', expect: 3 },
  { name: 'no piece is claimed from the supplier twice (Quality check: one press one claim for each delivery; two people at once, a scrap racing a claim, a pass, a problem by hand, a waived claim opened again, older problems; another business finds nothing; every note stays)', file: 'src/services/supply/inbound-claims-postgres.vitest.test.ts', expect: 9 },
  { name: 'one expected line per unit owed (inbound A3: five Receive clicks on an older PO make one shipment; a send racing two clicks too)', file: 'src/services/supply/po-expected-inbound-concurrency.vitest.test.ts', expect: 2 },
  { name: 'supply alerts (FBA v3 FB-6: one settings row per business, another business never reads it, one snooze per person + SKU, an alert claimed twice is one delivery)', file: 'src/services/supply/supply-alerts-postgres.vitest.test.ts', expect: 5 },
  { name: 'one supply status for every page (FBA v3 FB-3: Replenishment\'s suggestion feeds the own lane, the FBA send read the FBA lane, one level from the ladder, the story, the page that acts and the brand as filters, another business never read)', file: 'src/services/supply/supply-status-postgres.vitest.test.ts', expect: 12 },
  { name: 'a work order is completed once (eight presses at once book its pieces once; a done or a cancelled one books nothing; a booking that fails leaves the order open; pieces received in Inbound are not booked again; only into an own warehouse that is on; the push goes after the commit)', file: 'src/services/replenishment/work-order-complete-postgres.vitest.test.ts', expect: 7 },
  { name: 'one level for all replenishment rules (at Propose nothing changes, at Off nothing is looked at, a raise to Auto needs the list the person saw; the emergency stop keeps its list and Start again switches on exactly those, once; another business has its own)', file: 'src/services/replenishment/automation-state-postgres.vitest.test.ts', expect: 4 },
  { name: 'the small reads of Replenishment (new SKUs, sales jumps, old reorder points, one rule tested on one SKU, a rule that is not saved tested on all of them: neither writes anything; another business never read)', file: 'src/services/replenishment/small-reads-postgres.vitest.test.ts', expect: 5 },
  { name: 'Replenishment › Plan (the weeks of a what-if add up to its totals, "If …" beside Cash flow writes nothing, the 12-month plan, one budget for each month saved once and never over a newer one, "Ask an admin" pressed by four at once is one notice, a what-if for a brand; two businesses)', file: 'src/services/replenishment/plan/plan-postgres.vitest.test.ts', expect: 9 },
  { name: 'FBA SKUs on the Amazon lane (ISR v2: a SKU sold out at Amazon with no Offer keeps its Amazon lane, a SKU never sold on FBA gets none, the send quantity sees the same SKUs, the first sweep after go-live sends nothing)', file: 'src/services/replenishment/fba-sku-postgres.vitest.test.ts', expect: 5 },
  { name: 'the older days of Amazon\'s money, read again by two servers at once (one mark, each record once, a stored refund gets its fees once; beside the daily read; two businesses)', file: 'src/services/amazon-money-again-postgres.vitest.test.ts', expect: 2 },
  { name: 'the end of a year (everything that is kept is of one view of the database: a sale booked while Nexus reads is in none of it; two schedulers and a person at once keep the year once and write nothing over; two businesses)', file: 'src/services/year-end/year-end-postgres.vitest.test.ts', expect: 3 },
  { name: 'Slow movers (ISR v2: the cost is the product\'s cost price as on Overview, then its average cost, then the suggestion\'s; not known is never 0; the bucket and the days are applied before the limit)', file: 'src/services/replenishment/slow-movers-postgres.vitest.test.ts', expect: 5 },
  { name: 'supply.status_changed through the outbox (FBA v3 FB-4 + FB-4b: published once per level or next-page change, the last level read from SupplyStatusLast or the outbox, a silent first seed, this business only)', file: 'src/services/supply/supply-status-event-postgres.vitest.test.ts', expect: 7 },
  { name: 'low-stock alerts really sent (FBA v3 FB-7: a silent first seed, the Owner\'s defaults per level, a signed webhook with its tries, dedupe on redelivery, snooze, quiet hours held then released once, filters, another business isolated, the digest once a day, Send a test)', file: 'src/services/supply/supply-alert-sender-postgres.vitest.test.ts', expect: 15 },
  { name: 'a return is restocked once (stock breach #2: five restocks at once add the units once; five scraps write off once; a restock racing a scrap ends where it started)', file: 'src/services/returns/return-restock-once-postgres.vitest.test.ts', expect: 3 },
  { name: 'one piece comes back once (two people return the only piece at once: one return; the same press twice; two parcels tied to one order)', file: 'src/services/returns/return-lines-race-postgres.vitest.test.ts', expect: 4 },
  { name: 'Returns at the same moment (three "Done" are one check, two buyers for the last piece of a size, the carrier scan and the job make one parcel, one process tells the channel, a yes to several buys no label that nobody asked for, never money AND a swap, one claim for one return)', file: 'src/services/returns/desk/returns-desk-postgres.vitest.test.ts', expect: 7 },
  { name: 'Mark shipped takes the held stock once (Outbound K5: flag on takes held units and a later channel shipped read takes 0; a double ship, also at once, takes once and queues one tracking row; split parcels; short stock left to the #3100 path; flag off takes nothing, but for an own order, which no channel reports; refusals; a MANUAL shipment before its label, and an order with no shipment created and shipped)', file: 'src/services/fulfillment/ship-takes-stock-postgres.vitest.test.ts', expect: 9 },
  { name: 'shipment and order events through the outbox (Outbound T7: shipment.created on single, bulk, split and Buy Shipping create, none on a refused or rolled-back create; order.shipped once for two parcels in turn, at once, a double ship, none on a rolled-back ship)', file: 'src/services/fulfillment/outbound-events-postgres.vitest.test.ts', expect: 5 },
  { name: 'rule context product facts (Replenishment PR 1: the raw DailySalesAggregate query, velocityTrend and daysOfHistory per SKU over channels, another business never counted)', file: 'src/services/replenishment/rule-context-facts-postgres.vitest.test.ts', expect: 1 },
  { name: 'shipment-create race (Outbound K4: five bulk creates and a single vs bulk create of one order leave one root; split children allowed; a split racing the order\'s delete refused, not a 500; a cancelled order refused; the hold\'s warehouse; the one-root migration on seeded duplicates)', file: 'src/services/fulfillment/shipment-create-race-postgres.vitest.test.ts', expect: 7 },
  { name: 'part shipments (Ship what we have: two and five clicks at once split once; Amazon FBM PartiallyShipped read takes no hold of the held parcel, a stale Unshipped read keeps PARTIALLY_SHIPPED)', file: 'src/services/fulfillment/part-ship-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'one active tracking upload per shipment and channel (Outbound T10b: the migration retires older active duplicates and keeps history; five uploads queued at once leave one active row; a dead row with an active sibling is refused ALREADY_QUEUED, two dead rows retried at once wake one)', file: 'src/services/fulfillment/tracking-one-active-postgres.vitest.test.ts', expect: 3 },
  { name: 'a cancel on eBay is asked once (six presses at the same moment make one call; no clear answer is never asked again; a clear no frees the order)', file: 'src/services/order-cancellation/ebay-cancel-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'review requests (four senders on the same due requests, “ask these” three times at once beside a “send now” and the hourly run: each buyer hears once, one request for each order; a run that died after it took a request writes to nobody at once)', file: 'src/services/reviews/review-request-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'messages to buyers (one press or five leave one row; workers, ticks and Undo at once make one call to the channel or none; a crash is never sent again; one incoming message read by five readers is one; one chat per order)', file: 'src/services/messages/messages-send-race-postgres.vitest.test.ts', expect: 7 },
  { name: 'chats of Instagram, Messenger and WhatsApp (three readers of one Page at once leave every message once; an answer that comes back while it leaves is one; the same WhatsApp delivery five times is one)', file: 'src/services/messages/messages-meta-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'pick batch create race (Outbound B1: five creates of the same shipments leave one batch; overlapping creates give a shipment to one batch and the loser takes nothing; creates of different shipments get distinct codes)', file: 'src/services/fulfillment/pick-batch-race-postgres.vitest.test.ts', expect: 3 },
  { name: 'an order line is taken once (re-reads, oversold lines, surplus holds and splits, reconcile, races; Amazon FBM, Shopify, MCF; an owed FBM order taken by the reconcile alone, and its one shortfall alert; K1: holds know their side, MCF touches only its own holds, an import take counts in the cap; K2: every Amazon FBM shipped read takes open warehouse holds, once)', file: 'src/services/order-stock-once-postgres.vitest.test.ts', expect: 33 },
  { name: 'one stock model across channels (crash heal, multi-line totals, cancellation after shipment, races)', file: 'src/services/stock-model-postgres.vitest.test.ts', expect: 51 },
  { name: 'every hold change re-pushes its products once, after commit (Outbound K3: an order hold, a re-read, many holds in one transaction, a rolled-back hold, a release, a cancellation settled in the caller\'s transaction, a capped consume, the stock page; Etsy included, FBA never)', file: 'src/services/stock/hold-change-recascade-postgres.vitest.test.ts', expect: 8 },
  { name: 'Shopify order import from its start date (no start date, orders before it, orders after it as before, one start, switch off; a stray product webhook changes no Nexus product or listing)', file: 'src/services/shopify/order-start-date-postgres.vitest.test.ts', expect: 6 },
  { name: 'assortment copy test (AE.3)', file: 'src/services/assortment/copy-run.vitest.test.ts', expect: 8 },
  { name: 'shared stock race test (pool doors)', file: 'src/services/stock-pool/stock-pool-concurrency.vitest.test.ts', expect: 6 },
  { name: 'shared stock end to end (switches, worker, cascade)', file: 'src/services/stock-pool/stock-pool-e2e.vitest.test.ts', expect: 9 },
  { name: 'shared stock by SKU end to end (no product share: connect by SKU, every listing, real-time wake under 2 s, D1 SKU lock, disconnect)', file: 'src/services/stock-pool/stock-pool-sku-e2e.vitest.test.ts', expect: 7 },
  { name: 'listing end times (Sync Control, the job, the database rule)', file: 'src/services/listing-end-times.vitest.test.ts', expect: 25 },
  { name: 'shared stock orders (sales, holds, cancellations, returns, repair, stock pages)', file: 'src/services/stock-pool/stock-pool-orders.vitest.test.ts', expect: 27 },
  { name: 'transactional eBay order writer (atomic lines and stock, shortfalls, races, locks, attribution)', file: 'src/services/ebay-order-writer-postgres.vitest.test.ts', expect: 37 },
  { name: 'eBay holds at import and takes on ship (Outbound K6, NEXUS_EBAY_HOLD_AT_IMPORT × NEXUS_SHIP_TAKES_STOCK: import holds, G1 shortfall never negative and held on a later read, Mark shipped or the eBay shipped read takes once, rollback, old orders ship 0 and give back once on cancel, held cancel releases, mixed order, flag off = today)', file: 'src/services/ebay-hold-at-import-postgres.vitest.test.ts', expect: 12 },
  { name: 'eBay mixed own and pool stock (global Product locks, durable cancellation retries; K6 flag-on twin: own and pooled holds, taken once on the shipped read)', file: 'src/services/ebay-order-pool-postgres.vitest.test.ts', expect: 13 },
  { name: 'eBay ORDER_CONFIRMATION execution (held until switched on; seller checked; one read, own account, atomic receipt)', file: 'src/services/cx/ingress/ebay-order-processing-postgres.vitest.test.ts', expect: 20 },
  { name: 'an eBay order notice racing the poll on one order (own and pool stock, both arrival orders, one notice per line): one order, each line once, stock once', file: 'src/services/cx/ingress/ebay-order-notice-race-postgres.vitest.test.ts', expect: 5 },
  { name: 'eBay order notice run now (a kick and the minute sweep at once: one claim, one read, one write; holds, other business, a job through runWorkspaceJob under row security, sweep fallback)', file: 'src/workers/ebay-order-notice-postgres.vitest.test.ts', expect: 6 },
  { name: 'order cancellation gives back what the order took at ingest, never shipped units (eBay, Amazon FBM/FBA, Shopify; markers, races, re-run, owner notice)', file: 'src/services/order-cancellation/order-cancellation-postgres.vitest.test.ts', expect: 23 },
  { name: 'invoice and credit-note numbers (counter conflict key; sequential, and a forced race gives 1…N with no duplicate or gap; two businesses each number their own series; midnight in Rome parts the years)', file: 'src/services/fiscal-numbering-postgres.vitest.test.ts', expect: 7 },
  { name: 'refund cap under a forced race (two returns of one order: what was paid is never exceeded)', file: 'src/services/refunds/refund-cap-postgres.vitest.test.ts', expect: 4 },
  { name: 'Amazon money records under a forced race (two reads at once: each record once)', file: 'src/services/amazon-money-records-race-postgres.vitest.test.ts', expect: 1 },
  { name: 'live product sync (AE.4: capture, worker, overrides, images, SKU, variations, listener)', file: 'src/services/assortment/sync.vitest.test.ts', expect: 17 },
  { name: 'shared copy into a business with no marketplace (AE.3)', file: 'src/services/assortment/copy-unknown-market.vitest.test.ts', expect: 3 },
  { name: 'Link copy: variations inherit an attribute with no column in the receiving business (AE.3)', file: 'src/services/assortment/copy-inherited-attribute.vitest.test.ts', expect: 3 },
  { name: 'one photo everywhere (images server: the same file from two windows is one photo, delete and replace with their way back)', file: 'src/services/images/media-library-edit.service.vitest.test.ts', expect: 16 },
  { name: 'publish photos as a job (images server: the same press at the same moment sends once, stop, retry, lost answers)', file: 'src/services/images/media-publish.service.vitest.test.ts', expect: 19 },
  { name: 'only the photos of many products (one press, a run for each family: the same press and two people at the same moment send once; stop, retry, another business)', file: 'src/services/images/photos-many.service.vitest.test.ts', expect: 21 },
  { name: 'media plan layers (images rebuild P1: edits to one layer, compare-and-swap retry under a real race, account, alias and Amazon market checks)', file: 'src/services/images/media-plan.service.vitest.test.ts', expect: 23 },
  { name: 'product media pop-up save (Lane C: one save bound by expect; two pop-ups on one set or one list, one wins; a gallery save is announced)', file: 'src/services/images/media-popup-save.vitest.test.ts', expect: 4 },
  { name: 'price door race (product sheet Step 2.2 Gate 2, A-17 retry)', file: 'src/services/pim/price-door-concurrency.vitest.test.ts', expect: 14 },
  { name: 'draft listings race (product sheet create path step 2: two concurrent first saves create one set)', file: 'src/services/pim/draft-listing-postgres.vitest.test.ts', expect: 2 },
  { name: 'publication batch races (sheet publish parity step 5: two senders claim once, cancel vs send, two batches from one set of reviews)', file: 'src/services/pim/publication-batch-postgres.vitest.test.ts', expect: 3 },
  { name: 'mixed Publish lifecycle children (build shape v2 P6: two resumes of one batch, and two runs past the header, never send a Status change or Delete twice)', file: 'src/services/pim/publication-batch-lifecycle-postgres.vitest.test.ts', expect: 2 },
  { name: 'publish on a day: never twice (three servers at once, a lease that ends in the middle, a take-back or a move at the moment of the hand-over, two windows for one place) and the mark of a Shopify product', file: 'src/services/publish-plan/planned-publish-postgres.vitest.test.ts', expect: 6 },
  { name: 'live listings race (step 7: two recorders, or a draft creator and a recorder, leave one live row)', file: 'src/services/pim/live-listing-postgres.vitest.test.ts', expect: 2 },
  { name: 'first theme save race (product sheet create path step 4: two concurrent version-0 saves, one draft, one 409)', file: 'src/services/pim/family-projection-postgres.vitest.test.ts', expect: 1 },
  { name: 'eBay price read-back dedupe (JSON-path key, classes, 24 h, per business)', file: 'src/services/ebay-price-readback-postgres.vitest.test.ts', expect: 4 },
  { name: 'master-price currency refusal (own transaction, caller rollback and commit)', file: 'src/services/master-price-currency-postgres.vitest.test.ts', expect: 3 },
  { name: 'pending readiness vs a concurrent rebuild (attributes P2)', file: 'src/services/pim/readiness-pending-race.vitest.test.ts', expect: 2 },
  { name: 'the rebuild after a sheet save: never old values as current (a second save, a bulk edit, a drain, a crash before the follow-up, a family with no rows yet, a save that read before the rebuild committed and writes after it), never another save restarted or stalled by a deadlock (editing speed, positive controls)', file: 'src/services/pim/readiness-after-response-race.vitest.test.ts', expect: 15 },
  { name: 'transaction commit conflict (real adapter error, fresh snapshot and committed effects)', file: 'src/lib/database-context-postgres.vitest.test.ts', expect: 1 },
  { name: 'one sheet operation = one transaction (250 rows, one readiness rebuild, row savepoints, RLS, two operations at once)', file: 'src/services/products/bulk-save-postgres.vitest.test.ts', expect: 5 },
  { name: 'one bulk save locks its products once, in order, briefly (SAFE-4: a 25-product price part next to a stock writer — no deadlock; next to 5 sales — every sale lands, the save runs once; one family of 60 is one part; 26 products in two families refused whole)', file: 'src/services/products/bulk-save-lock-order-postgres.vitest.test.ts', expect: 4 },
  { name: 'platform batch saves (SQL budget, per-unit receipts, rollback, content, formulas, runtime RLS and same-token race)', file: 'src/services/products/bulk-save-platform.vitest.test.ts', expect: 15 },
  { name: 'qualified content receipts (final pairs after the real producer, producer failure, restarted attempts, a Name B race, unit rollback)', file: 'src/services/pim/content-version-receipts-postgres.vitest.test.ts', expect: 5 },
  { name: 'eBay family clear (21 and 105 rows within 15 statements a row, a forced sibling race, savepoint and attempt rollback, runtime RLS)', file: 'src/services/products/ebay-family-clear-postgres.vitest.test.ts', expect: 5 },
  { name: 'product cache batch writes (exact values, parents, deletion, full rollback, runtime RLS and retry races)', file: 'src/services/product-read-cache-batch.vitest.test.ts', expect: 7 },
  { name: 'category tree races (moves, creates, memberships and workspace commands serialize on the tree lock)', file: 'src/services/category-tree-concurrency.vitest.test.ts', expect: 5 },
  { name: 'Amazon Ads drift closes on evidence, per profile (structural reconcile under row security)', file: 'src/services/advertising/ads-structural-reconcile-postgres.vitest.test.ts', expect: 1 },
  { name: 'automation brakes per business (ads dial and halt, fleet halt, review mailer pause, the breaker / target ACOS / halt Claude tunes, and the R16 engine switches: one business never stops another; legacy ids kept)', file: 'src/services/automation-state-two-business-postgres.vitest.test.ts', expect: 5 },
  { name: 'the live bid brain (BB-6: an owned campaign gets exactly the brain\'s writes and a shadow one none, a rerun writes nothing, another engine refused by the gate, a stop and a person pass, the person\'s bid held, engines leave it, give-back restores the snapshot and AB-2 the strategy a stop switched, LIVE needs the approver\'s code)', file: 'src/services/advertising/bid-brain/live-postgres.vitest.test.ts', expect: 6 },
  { name: 'an owned campaign\'s hourly plan through the brain (BB-7: placements once inside the CPC ceiling, rank-defend leaves it, the receipt; a Min-bid hour floors every keyword with one anti-flap entry; the hour after gives the bids back in one write; the floors\' memory and a hand-back given back by rank-defend; op shadow refused without memory; light ticks; out of stock and back, a refused give-back, a plan switched off during its floor; a stop declared during a Min-bid hour stays, a second owner\'s stop outlives the first; op shadow refused while a give-back waits; the second owner\'s stop takes the mark at its own floor when the first lifts, and the retail guard lifts it once it no longer flags the campaign; a Min-bid hour zeroes every placement in the same tick, the serving hour sets the lanes again, a give-back brings the LIVE-time placements back; AB-2: a monthly-cap stop on an up-and-down campaign at 900 % top of search zeroes the lanes and switches to down only in the same tick, 60¢ → 3¢, the lift gives the bids, lanes and strategy back exactly, another engine may not touch the strategy, a campaign not owned and a shadow ceiling get nothing; a second stop the same UTC day keeps down only until the next day; a person\'s own strategy during a stop is a hold the brain leaves until it ends; with the switch off the stop owner\'s restore (or a person\'s Restore) gives the lanes and strategy back; op shadow, approved, puts them back and clears them; op live is refused while a memory is still owed; a give-back whose placement write is refused keeps the saved lanes, says so, and runs again; a campaign leaves the brain in two stops, by the tool: no bid goes up before the second one ends)', file: 'src/services/advertising/bid-brain/plans-postgres.vitest.test.ts', expect: 20 },
  { name: 'pinned places of a campaign that the bid brain runs, in a stop (0 % and back to the pinned percents, past the real write gate; Amazon busy, unanswered or changed by hand; the hours of the plan leave them alone; random days)', file: 'src/services/advertising/bid-brain/pinned-places-postgres.vitest.test.ts', expect: 21 },
  { name: 'the pause at the month limit (many looks, sends and presses at the same moment: paused once, on again once, a person wins, each business alone)', file: 'src/services/advertising/limit-pause-postgres.vitest.test.ts', expect: 4 },
  { name: 'the brake and the writes of a stop (the first lowering of a bid and its first way back do not halt ads automation, the second does; each business by its own writes, as the runtime login, started by the clock)', file: 'src/services/advertising/stop-writes-count-postgres.vitest.test.ts', expect: 3 },
  { name: 'a stop of the brain leaves no bid low (its switch for one product, one market and all, while the way back waits, in a sold-out product, in a low hour: every bid back to the one from before, the brain writes nothing else; a campaign that left the brain is asked for again; a way back that the release before had queued is refused once and asked for again; the full look, with other wishes of the goal; a write that did not arrive after a later look had counted on it; a climb in steps with a small stock; the places come back, the bidding type stays)', file: 'src/services/advertising/bid-brain/brain-back-postgres.vitest.test.ts', expect: 62 },
  { name: 'the bid brain\'s auto-undo hook (BB-10: one run-completed event per run that wrote, with each bid\'s action-log row; hold and release, the later end wins; a held campaign gets no raise; a brain change an approved undo put back pins its keyword and holds its campaign 7 days; an AUTO undo of a brain cut stays through the next ticks)', file: 'src/services/advertising/bid-brain/hook-postgres.vitest.test.ts', expect: 4 },
  { name: '"New attribute" race (sheet pop-up A3: two creates of one name leave one attribute and one family link)', file: 'src/services/pim/own-axis-attribute-postgres.vitest.test.ts', expect: 1 },
  { name: 'Claude sends to the Shopify store (two approvals at once, the product page beside one, stock numbers that move the row: each change written once; another business is never read or sent)', file: 'src/services/agents/tools/shop-send-postgres.vitest.test.ts', expect: 4 },
  { name: 'Shopify sheet draft saves racing (Lane B: one winner per cell, nothing lost, a refused save is not in the draft)', file: 'src/services/shopify/channel-sheet-race-postgres.vitest.test.ts', expect: 2 },
  { name: 'Shopify sheet root-creation proof (one action across 1,000-cell requests; business, account, family, alias and actor bounds; recreated roots; current cell state; expiry; refusal, rollback and a forced first-create race; lost answer)', file: 'src/services/shopify/channel-sheet-root-proof-postgres.vitest.test.ts', expect: 18 },
  { name: 'Claude for one business never reaches another (MCP.8: every tool with the other business\'s ids, the chats with buyers with one of its ids beside our own, header and query, membership, role, revocation, approvals, tool policy, one URL per business and the same SKU in both, trust levels, Pause and activity, shared accounts, canary scan)', file: 'src/routes/mcp-cross-business-postgres.vitest.test.ts', expect: 33 },
  { name: 'identity: own channel ids another business holds, named only to its members (MCP full control I5: no probe, deleted and ASIN ignored, runtime-only EXECUTE, audit check #2)', file: 'src/services/identity/identity-foreign-postgres.vitest.test.ts', expect: 8 },
  { name: 'Meta: one Meta id in one business (nexus_meta_links_taken answers only ids asked, never which business, runtime-only EXECUTE; a taken asset by id only; set-meta-connection refused, saved and undone across two businesses; an Instagram account of another business\'s Page refused; one expiry warning per level and expiry; step 17: a forged id of another business\'s campaign refused by the gateway\'s chosen-account check after one live read)', file: 'src/services/meta/meta-links-postgres.vitest.test.ts', expect: 10 },
  { name: 'identity: a merge against a concurrent stock write or order (MCP full control I11: the merge waits and refuses, two merges of one duplicate — one wins)', file: 'src/services/identity/identity-merge-postgres.vitest.test.ts', expect: 5 },
  { name: 'a 200-step change plan (MCP full control C6: one approval, a stopped worker resumed, two workers at once, each step exactly once, a stale step skipped)', file: 'src/services/agents/change-plan-postgres.vitest.test.ts', expect: 2 },
  { name: 'identity: one channel item, two businesses, the same moment (MCP full control I12: report mode both succeed with one claim; enforce mode one wins)', file: 'src/services/identity/channel-item-claim-postgres.vitest.test.ts', expect: 2 },
  { name: 'Claude\'s approved bulk bid change and an engine write on one target (MCP full control A7: both queued, one claim wins, the other waits for it)', file: 'src/services/advertising/ads-claude-bulk-postgres.vitest.test.ts', expect: 2 },
  { name: 'Sells from: a sale takes stock from the first listed location with enough (Step 2)', file: 'src/services/stock/sale-location-postgres.vitest.test.ts', expect: 6 },
  { name: 'sealed cases under concurrency (Step 3: ten sales at once end at floor(units / case size), a case count racing a sale, a case size replaced while a sale runs)', file: 'src/services/stock/stock-cases-postgres.vitest.test.ts', expect: 3 },
  { name: 'Send to FBA races (Step 4: a double-click on Send to Amazon sends the draft once with one set of holds, cancel releases the holds once, Mark shipped twice moves once, Mark shipped racing a sale keeps units and sealed cases right, two Add to draft at once make one draft and two sends hold once, two "Send 36 units" at once put the need in one draft once, three "Book" at once book one time at the price shown, Shipped for the whole send pressed twice / by two people / beside one shipment\'s own button / racing a sale moves each shipment once)', file: 'src/services/fba-inbound/fba-send-postgres.vitest.test.ts', expect: 8 },
  { name: 'FBA draft lines and marked shipped (R-14 FBA send quantity: open Send-to-FBA drafts only, one entry per draft with its From and market, plans under way / cancelled / wizard plans and another business never; marked shipped from READY_TO_SHIP / SHIPPED only; openPlanUnits still leaves drafts out; BrandSettings takes the FBA board defaults)', file: 'src/services/fba-inbound/fba-draft-lines-postgres.vitest.test.ts', expect: 3 },
  { name: 'FBA auto limits (FBA v3 FB-11: a business\'s limits are its own, staff never raises a € limit, a decision is never read by another business, the CHECKs admit AUTO on a rule and refuse a level or verdict the code never writes)', file: 'src/services/fba-automation/auto-limits-postgres.vitest.test.ts', expect: 3 },
  { name: 'how many pieces to send to Amazon (FBA v3 FB-8: forecast, days without stock, Amazon and own shipping apart, the season; another business never counts)', file: 'src/services/fba-automation/send-demand-postgres.vitest.test.ts', expect: 1 },
  { name: 'FBA exceptions (FBA v3 FB-13: the migration adds exactly the four proposal columns, a card\'s exceptions are listed in its business only, two picks on one card at once: one wins, the other 409 "Decided by someone else")', file: 'src/services/fba-automation/exceptions-postgres.vitest.test.ts', expect: 3 },
  { name: 'FBA suggested sends (Approve into a new draft pressed by six at once on one card: one draft; by two on two cards: two drafts with names of their own; Skip and snooze by two at once: one does it; Wake up now by two: it ends once; a snooze beside the running run: no card proposes a sleeping SKU; another business never sees, wakes or keeps to a snooze; the migration makes exactly the schema\'s table)', file: 'src/services/fba-automation/suggested-sends-postgres.vitest.test.ts', expect: 6 },
  { name: 'FBA proof store (FBA v3 FB-14: the migration creates exactly the schema\'s columns and keeps 18 months, its CHECKs refuse a kind or an empty row, another business never reads, lists, deletes or purges the proof, the same bytes twice at once keep one row)', file: 'src/services/fba-automation/proof-files-postgres.vitest.test.ts', expect: 4 },
  { name: 'FBA packed boxes (FBA v3 FB-15: the migration creates exactly the schema\'s columns, its CHECKs refuse a state, weight source or number the code never writes, another business never lists, opens into or changes the boxes, two changes of one box at once: one wins, the other 409, two packers at once never pass the plan\'s units)', file: 'src/services/fba-inbound/packing-postgres.vitest.test.ts', expect: 5 },
  { name: 'FBA inbound claims (FBA v3 FB-19: the migration creates exactly the schema\'s columns, its CHECKs refuse a status, reason or value basis the code never writes, FILED / REJECTED without the case id, another business never reads, drafts, changes or files a claim, two first drafts at once make one claim, two changes with one version: one wins, the other 409)', file: 'src/services/fba-inbound/claims-postgres.vitest.test.ts', expect: 3 },
  { name: 'FBA market settings (FBA v3 FB-10: one row per business + market, another business never reads it and keeps its own, the CHECKs refuse words the code never writes, the run-time SET DEFAULT 02:00 rewrites no row)', file: 'src/services/fba-automation/market-settings-postgres.vitest.test.ts', expect: 3 },
  { name: 'the harvest engine (Keyword Harvest page, HCORE: candidates one row per term × product — READY with every source blocked and the funnel block, B10 a negative in the exact ad group, a new campaign needed, the home only when asked; skip and unskip; a change set previewed and run as the approving person through the real write gate, one record for the person, a moved plan refused; a person\'s harvest judged worse; undo lifts the blocks then pauses; history offers Undo only when the undo would put something back; a builder rule bound by its mapping only on its mapped ad groups, the mode route setting its Manual/Automate; a request through an older name WAITING with its destination; N1 a HALF_DONE completion keeps its keyword, landing and keywordBefore, one that does not land stays HALF_DONE; N3 own-limit warnings; polish: every waiting request a row with its plan, a rule ask decided on the page, lastHarvest undo/keyword/judge, the keyword\'s numbers since it landed, rule totals without the brain, one window, Rome time, the brain\'s products and sources, its terms one line; a rule\'s preview, its own numbers only narrowing; release review R1 R9 RS4; Auto counts only when picked on the harvest path; another business sees nothing; the scope filter lists: OR inside, AND across, a singular merged in, the totals follow, an unknown product 404)', file: 'src/services/advertising/harvest/engine-postgres.vitest.test.ts', expect: 24 },
  { name: 'Claude\'s harvest tools on the one harvest engine (Keyword Harvest page, HMCP: harvest-candidates and harvest-destinations read the page\'s rows and places; harvest-search-term asks for the same change set as apply-harvest — same planHash and steps — runs it as the approver, and its undo is apply-harvest op undo; graduate-keyword by Amazon\'s ids the same, with the card the fleet reads, a shared campaign refused; skip-harvest-terms previewed, run, an already skipped term left, undone by unskip; harvest-history by actor; a harvest made before the engine put back the engine\'s way; round 2 — the Sources view read, paused and assigned with their undos, the Rules view listed, previewed, its mode set as the page sets it (a builder rule\'s Manual/Automate with it) and archived, each with its undo; harvest-search-term through the real approval gate and through the sweep\'s commit (its staleness dry run passes, it runs as the approver); a request from before the engine closed once with its reason (an undo asked again as an undo) and a control-history row, never handed back; another business sees nothing)', file: 'src/services/agents/tools/ads-harvest-postgres.vitest.test.ts', expect: 12 },
  { name: 'the ads brain map (AB-3: each lever\'s owner on a GALE IT shape from what is set up and from the action log — the brain and a market rule clash on LIVE campaigns, auto-bid\'s writes as evidence, a person\'s budget, an old write left out; one campaign; the market\'s products; clashes and the gaps — a keyword blocked where it is targeted, a harvest rule with no destination, a keyword two products bid on; setup — engines held off with their fix, a product LIVE one campaign at a time but not enrolled)', file: 'src/services/advertising/brain/read-map-postgres.vitest.test.ts', expect: 4 },
  { name: 'one owner per lever at the real write gate (AB-5: nothing enrolled — every automatic write as before; a product\'s brain owns budgets, state, negatives and harvest — a rule\'s budget raise, keyword pause, negative retire, new negative and new keyword refused through the real write paths, naming the lever and the brain, nothing left behind; the brain, a person and the safety owners pass, another product\'s campaign and the keyword bids as before; OBSERVE refuses nothing; the Owner\'s lock refuses the brain too, a person passes, the lock holds a shared campaign, ending it frees the lever; another business with nothing enrolled as before; an excluded campaign as before)', file: 'src/services/advertising/brain/gate-levers-postgres.vitest.test.ts', expect: 7 },
  { name: 'engines leave a lever a product\'s brain owns before they ask (AB-6: nothing enrolled — a rule\'s budget action writes as before; GALE\'s budgets owned — the rule\'s action on its campaign a named skip, nothing written, BRAIN_OWNED:budgets counted, MISANO\'s written; a budget schedule enters its window on MISANO\'s campaign only and its line says so; a live pool keeps GALE\'s budget and shares the rest; the Owner\'s lock the same in its words (OWNER_LOCKED:budgets), ended frees it; another business as before)', file: 'src/services/advertising/brain/engine-skips-postgres.vitest.test.ts', expect: 6 },
  { name: 'auto-undo per lever and the kill switch per lever (AB-15: nothing enrolled — no brain pass, the answer and its line as before, the money raise left alone as the brain\'s, the bid brain\'s raise judged as before; enrolled — a dry run records nothing, the money raise that only bought spend judged worse (OBSERVE would undo it), the bid brain\'s judgement word for word as before; AUTO — put back through the Undo\'s own path as auto-undo, the raise marked undone, the brain holds that budget 7 days, a rerun does nothing more; the kill switch on a product\'s budgets — auto-undo asks a person instead, the real gate refuses the money writer there (brain_killed), a person\'s edit passes, another engine refused as before, the state writer on the same campaign passes, the map shows the kill; every product\'s state lever stopped and ended, kept with who ended it; AB-11\'s WORSE harvest put back as a pair at AUTO (keyword paused, source negative retired, the harvest UNDONE), a rerun nothing more; another business sees nothing)', file: 'src/services/advertising/brain/undo-postgres.vitest.test.ts', expect: 7 },
  { name: 'the product cycle (AB-14: its table under row security, one cycle per product × market × data day; off — the tick runs nothing and the state cron runs the enrolled jacket as before; on — the state, term ledger, negatives and harvest crons and the money at the full slot leave the jacket, the bid brain\'s full run leaves its own campaigns and still decides the pinned one; the cycle — every step of the jacket in the design\'s order with the real modules, the bid brain on its own campaigns only, the day\'s report through the view; a rerun on the same data day changes no row anywhere; the state lever at PROPOSE asks for the pauses and the bids hold the raise on the campaign it asks to pause; at AUTO under the live switch the brain\'s pause goes through the real gate with the cycle\'s change set in its evidence; another business sees nothing)', file: 'src/services/advertising/brain/cycle-postgres.vitest.test.ts', expect: 8 },
  { name: 'the negatives module (AB-10: its log table under row security; nothing enrolled — nothing decided, nothing written; the jacket in shadow — its playbook set in every keyword and auto ad group, the waste term exact where it served, the home\'s term isolated, a rule\'s negative over a term that converted where it stands revived, never the brand, the protected term or the shared campaign, nothing at Amazon, a rerun changes nothing; AUTO owned — each add written as the brain through the one negative write service and the real gate with its audit row, the revive queued, a rerun writes nothing; not owned — an excluded campaign takes nothing, the gate refuses the brain\'s negatives actor on another product\'s campaign, OBSERVE only logs; PROPOSE — one change plan waiting for a person, a rerun asks nothing again; the negatives view — the day decided now, every entity against the limit, the log, the market\'s logs, money hidden without the ad-spend permission; another business sees nothing)', file: 'src/services/advertising/brain/negatives-postgres.vitest.test.ts', expect: 7 },
  { name: 'the term ledger and the market arbiter in shadow (AB-9: its two tables under row security; nothing enrolled — the tick decides and writes nothing; the enrolled jacket — one decision per term: targeted, harvest candidate with its own exact destination, negate candidate past the pooled test and the spend gate, brand and protected terms PROTECTED, a keyword blocked in its own ad group targeted with the clash, too little evidence watched, the shared campaign\'s terms no product\'s; two siblings on one term → one lead by profit per click, the other capped at 0.8 × its bid; nothing at Amazon; a rerun changes nothing, an order turns a negate candidate to watch, a term that left is removed; the terms view — stored, by state, the market, a dry run stored nowhere, every amount hidden without the ad-spend permission; both levers OFF → not due, the prune still runs; another business sees nothing)', file: 'src/services/advertising/brain/terms-postgres.vitest.test.ts', expect: 6 },
  { name: 'Amazon\'s own rules on brain campaigns (AB-4: the snapshot table under row security; no read while the bid brain is not live and no product is enrolled; the LIVE campaign, then every campaign of the enrolled product read once, archived and another product\'s left out, another business reads none; each rule on a brain campaign a clash and a writer of its lever, one elsewhere apart, setup says what was read; ending an adopted OBSERVE where Amazon runs the bids is refused by name and changes nothing, a budget rule does not refuse bids, back to a known strategy it passes)', file: 'src/services/advertising/brain/native-rules-postgres.vitest.test.ts', expect: 7 },
  { name: 'the money shadow (AB-7: the log table under row security; nothing planned with no product enrolled; the ads-brain money view plans a product before it is enrolled — its envelope, pace, brake, portfolio-cap plan and campaign budgets, a step bounded around the day\'s logged opening — and stores nothing; enrolled, one row, a rerun none (one base move a day), the next day a change, the day after a snapshot, the Owner\'s cap a change, nothing at Amazon; the plan beside the logged one, the market split, every amount hidden without the ad-spend permission; the 30-day prune also with nothing watched, budgets OFF not planned, another business nothing)', file: 'src/services/advertising/brain/budget-shadow-postgres.vitest.test.ts', expect: 6 },
  { name: 'the Marketing Stream at ad group × placement grain (BB-16: both tables under row security — invisible to another business, refused without one, forced, policy and reference guard; the same Amazon ids in two businesses are two rows and the row-count guard counts one business\'s rows, its capped-day mark the capped business\'s alone; one record delivered on eight connections at once adds once; twenty different records on one new row at once all add, one row created; a redelivery waiting on the uncommitted first delivery adds nothing, a different record waiting adds)', file: 'src/services/advertising/ams-grain-postgres.vitest.test.ts', expect: 5 },
  { name: 'the places of the advertising pages (two businesses with the same channels, markets, campaign ids and days: each reads its own places, cost, sales, shop and profit; both at once on many connections never mix; a business without ads has none; without a business nothing is answered)', file: 'src/services/advertising/places/places-postgres.vitest.test.ts', expect: 4 },
  { name: 'the lists of the Ad Manager (two businesses with the same campaign ids, SKUs, words, portfolios and days: every level, the tabs, the names for the filters and the comparison answer with the own lines and sums only; both at once on many connections never mix, the kept numbers included; the ids of the other business find nothing; a business without ads has empty lists; without a business nothing is answered)', file: 'src/services/advertising/manager/manager-postgres.vitest.test.ts', expect: 6 },
  { name: 'the ads money of a month and shared money (one line for each market and channel with the read days alone; two businesses asked at the same moment read their own; what the write gate would do with each change; shared money made, changed, switched and removed)', file: 'src/services/advertising/money-pages/month-postgres.vitest.test.ts', expect: 8 },
  { name: 'the money writer (AB-8: nothing enrolled — nothing planned, asked or written, the money actor refused on the bid brain\'s LIVE campaigns, their budgets unchanged; OBSERVE logs only; PROPOSE asks one request a day for the campaigns and one for the cap, a rerun none; AUTO through the real gate queues the base moves and a rung past the day-move ceiling as the brain with its evidence and writes the monthly cap, others untouched, a rerun writes and logs nothing, a rule\'s same rung refused; the next day the ladder goes back to its base, Amazon\'s cap usage read; the Owner\'s lock, his cap amount and the spend floor win; a cap above the portfolio cap limit (Owner decision 2A: the Owner\'s own, else €2,000 — never the €500 per-write cap) is held before any write and said once a month, the person\'s own portfolio path refused above it too, a person\'s €1,500 cap passes and a €2,500 one is refused with the reason, a €600 daily budget still meets the €500 per-write cap; six runs asking one request at once make one; the caps\' usage read once at a full slot for a product at PROPOSE / AUTO, never at a 15-minute tick or at OBSERVE; another business nothing)', file: 'src/services/advertising/brain/budget-live-postgres.vitest.test.ts', expect: 9 },
  { name: 'the stop-waste rules (Negative Targeting: the page\'s one test — late-order-safe, stock-out days left out; a rule on one ad group stored with its campaign, born at Watch, the evaluator and Simulate on that ad group only; M1 — an older Auto rule without the page\'s test asks every change; D1 — the page\'s Auto keyword-pause rule acts alone up to 10 pauses for the product a day, reserved with each change, the rest and the never-list ask (skip, Harvest\'s negative, an unowned campaign); the negatives never-list; the builder\'s draft previewed, writing nothing, a campaign-wide negative never alone; the list with its pseudo-rows, history with undo handles, another business sees nothing; the mode through the dial, archive and restore; wave 4 — a builder rule with "Pause keyword" rides the keyword test on its mapped ad group, its trigger following the kind; D4 — Claude saves a keyword-pause rule, born OBSERVE, never by rule)', file: 'src/services/advertising/waste-rules/waste-rules-postgres.vitest.test.ts', expect: 10 },
  { name: 'the state lever (AB-12: the log table under row security; nothing decided with nothing enrolled; JACKET out of stock with a purchase order due in 10 days logged as a SHADOW pause, nothing queued; at AUTO the brain\'s pause through the real status path and gate — one queued status write as the brain, its memory logged, the stop\'s memory untouched, the excluded campaign left alone, a rerun writes nothing; the brain\'s state writer refused where no brain owns the lever; a person\'s pause held; stock back, the pause resumed to ENABLED with only the status written; the Owner\'s lock refuses the brain in his words; a dead campaign paused through the real status path, never archived, nothing asked, its pause kept; another business decides and sees nothing; the ads-brain view state stores nothing; a resume refused at dispatch waits 24 hours, then lands)', file: 'src/services/advertising/brain/state-postgres.vitest.test.ts', expect: 12 },
  { name: 'the bidding-strategy lever (AB-17: its three tables under row security; nothing enrolled — nothing decided, no clock; OBSERVE — a thin product\'s up-and-down campaigns logged as SHADOW switches to down only, the floored one held, nothing asked or queued, a rerun writes no row; a person\'s own strategy on the bid brain\'s campaign a STRATEGY hold the brain leaves; AUTO with a fresh clock — the switch asked through the real approval queue as the brain (N4), a test opened, nothing queued, asked once; approved — run as the person through the tool\'s own write, no STRATEGY hold (the brain\'s own request), the test started from when it landed; AUTO after the approval days — the brain\'s switch through the real campaign path and gate, one queued write with its layer, a rerun writes nothing; the gate refuses the brain\'s strategy writer under a stop, where no brain owns it and under the Owner\'s lock, the lock ending its test; a worse switchback test switched back as the brain with its windows, no flip-flop after; the cycle\'s step holds a campaign the state step pauses; another business nothing; the ads-brain view bidding stores nothing)', file: 'src/services/advertising/brain/bidding-mode-postgres.vitest.test.ts', expect: 12 },
  { name: 'the brain\'s hourly research, painting and proposal (AB-13: its table under row security — invisible to another business, refused without one, forced, policy and reference guard; nothing enrolled → nothing read, stored or asked; OBSERVE → researched from the stored hours and daily reports, painted (Min bid at night where nothing converts and the spend is real), stored in shadow, nothing asked or written, not due again the same day; PROPOSE with one hour locked → one approval request carrying the research, the grid, the expected effect and the lock, the plan unchanged, a second ask refused; rejected → the plan exactly as it was, REJECTED; approved → the painted week saved as a new version as the approver, the locked hour kept, the members\' schedules too, recorded for undo through set-hourly-bid-plan, the next research paints nothing more; the Owner\'s edit after the painting → the approval not run, his edit kept; the view with money hidden without ad-spend money; another business nothing)', file: 'src/services/advertising/brain/hours-postgres.vitest.test.ts', expect: 9 },
  { name: 'the Owner\'s control of a product\'s brain (set-ads-brain through the real approval path: the enroll preview names every campaign, every refusal said at once and nothing queued, the adopted AUTO a big door; rejected → nothing written; a plain approve of a big door runs nothing, with the code it runs as the approver — no campaign moved, nothing at Amazon, the change recorded; set-level AUTO with the code, OBSERVE on one campaign a normal approval, campaign > product > default in the settings and the map with who and why, undo asks for the inverse; locks of a whole lever and of one hour cell in the map, a bad ref and a value out of bounds refused, an unlock that lets AUTO apply a big door; an exclusion in the map, include a big door; values per product and campaign, a raise said with no code, a raised portfolio cap limit a big door (a lower one not), out of bounds, the wrong scope and nothing-changes refused; a keyword\'s own tosTargetPct (ref target:<id>) stored as that keyword\'s value only, a ref elsewhere refused, undo and reset keep it; the keyword bids — OBSERVE back to shadow, AUTO LIVE again with the code; a stale approval not run; Amazon\'s own budget rule refuses AUTO by name; leave — every lever OFF, locks and the exclusion kept, the LIVE campaign given back as the approver, undo asks to enroll again; another business nothing)', file: 'src/services/advertising/brain/control-postgres.vitest.test.ts', expect: 13 },
  { name: 'the structure lever (AB-16: its table under row security; nothing enrolled — nothing decided, no run; OBSERVE on the weekly day — the single-keyword campaign of the term with most of the orders through create-ad-campaign, the split of the shared campaign into one copy per product (the jacket\'s copy leaves out the term its own campaign buys, budgets by spend share held to the first-budget cap) and the move into the jacket\'s portfolio, each SHADOW, nothing asked, a rerun only stamps, Tuesday decides nothing; PROPOSE under the live ceiling — create-ad-campaign and set-campaign-settings asked as the brain, the split asked as one change plan or held with the builder\'s words; the build approved — BUILT, its go-live asked as one change plan (allowlist + restore) with no authenticator code inside the caps (D1 = B), a budget above the cap outside, live → LIVE; a declined move DECLINED and not asked again; the harvest counts the structure\'s campaigns in its caps; an excluded campaign never moved; the structure view with its money hidden; another business nothing)', file: 'src/services/advertising/brain/structure-postgres.vitest.test.ts', expect: 8 },
  { name: 'the duplicate writers retired and given back, and the proof (AB-20: nothing enrolled — nothing ready, the tool refuses, every writer on, the tick reads nothing, no brain product to prove; every lever AUTO or the Owner\'s level — exactly an assigned budget rule, a portfolio rule, a budget schedule, a pool, a classic dayparting schedule, a coverage set and an autopilot plan listed, the rest staying with why (the whole business, a bid directive, a notify, another product\'s campaign, a lever kept OFF), the hourly plan never a candidate; the proof — six weeks before and since against the matched glove, ad profit, ACoS, TACoS and orders by difference-in-differences, the margin from the cost price; a request approved after a row changed not run, approved again exactly those rows switched off with their records, nothing at Amazon, a rerun has nothing; budgets back to OBSERVE through set-ads-brain gives back its rows at once; a row a person changed LEFT, leave gives back the rest; the server switch leaving live gives everything back at the next tick; op give-back un-retires one row; a kill switch gives back its lever\'s rows; another business nothing)', file: 'src/services/advertising/brain/retire-postgres.vitest.test.ts', expect: 8 },
  { name: 'a harvest with no destination named honours the Owner\'s stored one (batch 2 review fix: found at the portfolio grain, this business\'s only; a rule\'s harvest lands in his portfolio destination though two exact ad groups could take it, the source never negated; a later handover once that keyword meets the harvest bar still negates no source and its card proposes none, with negate-at-source on it hands over; a recommendation\'s accept keeps the source with negate-at-source off and negates it with it on; a destination gone or in another market refused by name; a paused only candidate — campaign, then ad group — refused, enabled it lands; a destination stored for the product line read; one harvest\'s graph only its sources\' products in their markets and the stored destinations)', file: 'src/services/advertising/harvest-stored-destination-postgres.vitest.test.ts', expect: 8 },
  { name: 'the harvest module (AB-11: its table under row security; nothing enrolled — nothing decided; OBSERVE — one SHADOW harvest per candidate with its exact destination, start bid and sources, the excluded campaign left, the glove\'s new campaign, nothing at Amazon, a rerun only stamps; PROPOSE under the live ceiling — the pair asked of a person, the new campaign asked through create-ad-campaign; approved — the keyword and both source negatives as one change set carrying the approval, DONE, judged after 7 days + 72 h, not run twice; AUTO — the brain\'s pair through the real gate as its actor, a source off the allowlist refuses its negative so neither half is written, a failed negative leaves it HALF_DONE and the next run completes it; judged WORSE after the window — the undo asked of a person, approved: the keyword paused and the negatives retired; the harvest view with its money hidden; another business nothing)', file: 'src/services/advertising/brain/harvest-postgres.vitest.test.ts', expect: 8 },
  { name: 'a harvest lands only where the term serves (harvest fix B1 + B10: an archived exact keyword of the term in the destination held by name — no keyword sent, the source never negated; an exact negative of the term in the destination ad group and a phrase negative of its campaign hold the same, an unblocked term lands and its source is negated; a paused exact keyword switched on again at the start bid through the keyword state write path — one patch, one action log row as the writer, its queue row sent at once — no create and NO source negative, not on a second harvest either, until its switch is settled at Amazon, then the next harvest negates the source; an enabled one negates the source with no create; a destination whose campaign is paused or whose bids are suppressed gets the keyword and never negates the source, a paused keyword there is never switched on; servingLandings keeps only an enabled, confirmed, serving, unblocked keyword, and another business reads none)', file: 'src/services/advertising/harvest-landing-guard-postgres.vitest.test.ts', expect: 5 },
  { name: 'the off-Amazon lane (AB-18: the ads-brain money view on one product — its share of spend from the placement report, "limit suggested" on the campaign whose off-Amazon ACoS stayed above the band in both weeks, the shared campaign listed and never summed, the line for the Owner and "could not verify" — and on the market, each product\'s share, one with no off-Amazon row "none reported"; every amount hidden without the ad-spend permission; the map\'s owner of the lever; enrolled OBSERVE, OFF judging nothing, PROPOSE refused, the Owner\'s lock at LIMIT; nothing written; another business nothing)', file: 'src/services/advertising/brain/off-amazon-postgres.vitest.test.ts', expect: 5 },
  { name: 'a product\'s brain (AB-1: its tables under row security; the campaign → product resolver on real rows; enrolling adopts the bids lever, keeps own campaigns in shadow with an adopted OBSERVE and writes no campaign row; adopted brakes hold, ending one is a big door that runs only on its approved basis; an excluded or bids-locked campaign leaves the bid brain and the per-campaign tool refuses it; an exclusion wins on a shared LIVE campaign; the tool\'s op shadow is kept as a campaign choice; settings campaign > product > default with the warning never above the maximum; two changes on one version, one wins; refusals, a weaker outer transaction included, change nothing; a product lock holds a campaign set to AUTO by hand; an exclusion on a campaign at a brain floor waits, held; bids OBSERVE takes the own campaigns back to shadow, a HELD one included, and names the campaigns it does not reach; give-back always runs once a product is enrolled — archived campaign, deleted family root, plain; a stop\'s saved settings still owed make a named skip of the product\'s AUTO, and its shadow step gives them back)', file: 'src/services/advertising/brain/enrollment-postgres.vitest.test.ts', expect: 16 },
  { name: 'the shadow bid brain (BB-3: allowlisted IT/DE keywords only, no write path, changes and a daily snapshot stored, halt and stale-data brakes, 30-day prune, one business; BB-4: why, what-if, diff; BB-5: a TACoS target with its band from the family\'s sales; BB-8: overrides from their sources, the bids going back; BB-9: a rule\'s bid action on an owned campaign stored as the brain\'s input and obeyed)', file: 'src/services/advertising/bid-brain/shadow-postgres.vitest.test.ts', expect: 9 },
  { name: 'the bid brain\'s lag curve and nowcast (BB-15: the curve table under row security, fitted from nightly copies and the 1d/7d seed, rewritten by a rerun, none in another business; before any curve shadow and on decide exactly as off; with it shadow keeps every decision byte for byte and names the nowcast\'s difference in the why; on ends the window yesterday and decides what the shadow named; the read tool\'s calibration view)', file: 'src/services/advertising/bid-brain/lag-curve-postgres.vitest.test.ts', expect: 5 },
  { name: 'the bid brain\'s intraday brakes (BB-17: read on real rows — a spend cut against the median day, the money plan\'s day instead, the Owner\'s campaign value, a top-of-search CPC spike held to 2 × its median, a budget that runs out before the best hours; another business reads none, off reads nothing; shadow keeps every decision and write as off and names the cut in the why and the line; on writes the cut as the brain through the real gate, a rerun and a light tick hold it, the next budget day gives it back; a capped grain day leaves the CPC brake out, a silent feed every brake)', file: 'src/services/advertising/bid-brain/intraday-postgres.vitest.test.ts', expect: 4 },
  { name: 'the bid brain\'s learned hour factors (BB-22: the table under row security; a full run learns the product once from the stored hours and its plan, a light tick and a second full run the same day learn nothing; shadow writes the approved placements and names the learned move in the why; off reads nothing; on leaves a product whose brain does not own the hours lever as approved and says why, and with the hours lever at PROPOSE writes the learned lanes inside the cell\'s limits as the brain, the keyword bids unchanged; the Owner\'s lock puts the approved lanes back; a capped day left out; the read view with its marks; another business nothing)', file: 'src/services/advertising/bid-brain/hour-factors-postgres.vitest.test.ts', expect: 9 },
  { name: 'the bid brain\'s switchback probes (BB-21: the BidProbe ledger refuses a row without a business and shows another business none; off reads and writes nothing; shadow keeps every decision byte for byte, one SHADOW probe per busy keyword the goal holds — symmetric arms around 45¢, day 1 recorded, the why says what it would bid, the two orders alternate — and a rerun adds nothing; a run a day records each day, MEASURING after the last, measured 3 days later — a placebo DONE with each side\'s days, clicks and cost, no reading; a DONE live reading read back by the response (1 probe in the market); on with the campaign enrolled LIVE — its running shadow probe stops, a LIVE probe\'s arm is the decision, layer probe, queued once as the brain, the bid at the arm, a rerun confirms the day and writes nothing; the read view; another business reads none of it)', file: 'src/services/advertising/bid-brain/probe-postgres.vitest.test.ts', expect: 8 },
  { name: 'the bid brain\'s response and exploration (BB-19: the one clean move read with its matched days and control, not the nightly floor toggles; the top-of-search share through the campaign, the capped days; off says nothing; shadow keeps every decision byte for byte and logs the profit-best bid, ε and the marginal ACoS beside the goal\'s; BB-20: explore shadow keeps every decision, the thin keyword and the silent seller say what they would bid inside the default budget, a rerun stores nothing; the revive memory read back three days later, step 2; on makes them layer explore / revive and leaves the rest; the market row\'s 0 switches it off; another business reads none of it)', file: 'src/services/advertising/bid-brain/response-explore-postgres.vitest.test.ts', expect: 8 },
  { name: 'the bid brain\'s target top-of-search impression share (lane 5: no target anywhere reads nothing more and stores every decision as before; the campaign\'s 40 % over a 20 % keyword-grain reading of 4 days moves the keyword one step up as layer share, its evidence the reading and the move, a rerun the same day waits; the keyword\'s own empty value wins, a budget-capped reading day moves nothing and the goal\'s why says so; another business\'s override never read; a floor after a share move gives back the share\'s bid)', file: 'src/services/advertising/bid-brain/share-postgres.vitest.test.ts', expect: 5 },
  { name: 'Remove protection and stop finishes on the server (Negative Targeting step 4: nothing sent before the removal ran; two runners at once send the negative once, as the person who approved the removal, through the page\'s write; the cron sends it when the page is gone; another business sees no follow-up; a rejected removal sends nothing, said in words)', file: 'src/services/advertising/waste/follow-up-postgres.vitest.test.ts', expect: 3 },
  { name: 'the kept-paused lock and the negative write door (Negative Targeting, lane NWRITE: pause-ads keepPaused approved by a person — paused with the hold and its history on the change set; a rule, enable_target, a person\'s plain click and a bulk-sheet rollback each refused a turn-on by name and recorded as kept_paused, nothing written or queued; enable-ads refuses a kept-paused keyword by name, a release run by rule does not run, a person\'s approval switches it on and ends the hold; pause_target keeps it paused as the rule, off the allowlist refused at once with no hold, the Undo of its pause releases it; Amazon reporting it ENABLED — an EXTERNAL_CHANGE drift row, the status as Amazon has it, the hold kept; a pause that never landed ends its hold; the author of every new negative stored — brain funnel, Claude, a rule through the recorded push-only path, Harvest; retire-negatives refuses a Harvest negative unless forced with a reason, never by rule; AdsWasteSkip under row security; review fixes — the turn-on alert once whichever sync reads Amazon first, a cancelled keeping pause leaves no hold, a person\'s release lifts a rule\'s pause with a warning, the retire service itself refuses Harvest unless forced)', file: 'src/services/advertising/waste/hold-postgres.vitest.test.ts', expect: 10 },
  { name: 'a person\'s own goal, max and lock of one keyword (KAPI-B: nothing set reads nothing more and the run decides as before; the keyword\'s own max below its bid brings it down on the full run and on a tick with no evidence, named "Your max for this keyword"; its own target ACoS beats a rule\'s GOAL directive; the Owner\'s lock of its ad group\'s bids pins it; a person\'s bid of the last 60 days holds it until his hand-back to Auto, and a newer bid holds it again; another business\'s override never read)', file: 'src/services/advertising/bid-brain/keyword-own-postgres.vitest.test.ts', expect: 6 },
  { name: 'an approved rule ask undone as the rule (R4: the real approval on a campaign the brain does not run — the bid back as the rule, the ask waiting again, no BidHold, not a person\'s bid, the owner the one before the approval; on a campaign the brain runs — its input ended, nothing written, no 60-day hold, the brain still the owner; a write approved before the brain took the campaign — the gate refuses the rule\'s undo, nothing written, no hold; another business\'s ask not found)', file: 'src/services/advertising/bid-rules/ask-undo-postgres.vitest.test.ts', expect: 4 },
  { name: 'the page "New rule" (the test of a rule that is not saved, for all seven kinds, writes nothing: the app\'s login is read only for PostgreSQL itself; its numbers are the existing previews\' numbers; a line that stays says why — the rule\'s own limit, no sale, low on purpose, a campaign Nexus may not change, a protected word; which check stops how many; other rules, a budget schedule and an hourly plan on the same campaigns; the places a rule can be given, with the highest normal bid; another business sees nothing)', file: 'src/services/advertising/rule-maker/rule-maker-postgres.vitest.test.ts', expect: 10 },
  { name: 'low bids and the way back, many hands at once (two owners stop one campaign in the same moment: both stops kept; engines, a person, the low-bid watch, two workers and the hourly read overlapping for 40 rounds, some of them halted or with Amazon busy: the bid from before a stop is never lost, and comes back when every owner lifted its stop)', file: 'src/services/advertising/low-bid-race-postgres.vitest.test.ts', expect: 2 },
  { name: 'the month limit of an eBay market, many looks at once (eight looks stop it once and start it once; a look with the old limit against a person who raises it; the first look after the release never leaves the market free)', file: 'src/services/marketing/ebay-month-limit-postgres.vitest.test.ts', expect: 3 },
  { name: 'the switches that take the sales tax out of what a sale leaves for ads (five people press at once: one press and one line in the log; a second business has a switch of its own)', file: 'src/services/advertising/tax-switch-postgres.vitest.test.ts', expect: 5 },
  { name: 'a press of a person, many hands at once (the stop and two workers at the last moment: all of it was stopped or all of it is sent; a person and a rule on one bid: the person\'s arrives; a stop while the lines are still being queued; one id sent twice at once is one press; a stop and its press at the same moment; a yes that is marked while it is stopped; a worker takes no line of an open press; one stop takes ten thousand lines back; the number an hour has made, set by a person, stopped and set by somebody else)', file: 'src/services/advertising/person-press-postgres.vitest.test.ts', expect: 9 },
  { name: 'an ads write needs one database connection (a pool of one: a bid, a budget, a press that is stopped, a stop of the campaign and the worker; a pool of three: twenty bids at the same moment are all saved)', file: 'src/services/advertising/ads-one-connection-postgres.vitest.test.ts', expect: 2 },
  { name: 'one question of a rule, many hands at once (two people say yes, 0 to 117 ms apart, 40 rounds: a bid, a budget and a place take one step, the other hears that it is answered; a yes against a no; the rule looks again and Nexus looks for yeses left behind while one is on its way; a pool of one connection)', file: 'src/services/advertising/yes-race-postgres.vitest.test.ts', expect: 5 },
]
const IMAGES = ['pgvector/pgvector:pg17', 'postgres:17', 'postgres:17-alpine']
const DEAD = 'postgresql://nobody@127.0.0.1:1/real_pg_no_stray_writes_test'
const DURATIONS = join(ROOT, 'scripts', 'ci', 'real-postgres-durations.json')

/** Measured wall milliseconds per suite file; used only to balance --part. A suite with no entry counts as 1 s. */
function measured() {
  return existsSync(DURATIONS) ? JSON.parse(readFileSync(DURATIONS, 'utf8')).files ?? {} : {}
}

// Part 1 also runs the postgres job's one-off steps (ci.yml): durability off and the image pull ~4 s, RBAC coverage
// ~8 s, the migration upgrade check ~11 s, the database package ~9 s (medians of 15 CI runs, 2026-09-29). Their 32 s
// are 5 % of the 630 s the suites took in the same runs (median), so part 1 starts the split with 32/630 of the
// suites' total. A share, not seconds: the stored times are local, and a refresh on a faster or slower machine
// scales them all. Moving a step between parts, or a step that becomes much slower, means changing this number.
const PART_ONE_HEAD_START = 32 / 630

/** `count` parts of `suites`, balanced by `weights`, part 1 with its head start; each part keeps the SUITES order. */
function split(suites, count, weights) {
  const files = suites.map((suite) => suite.file)
  const headStart = PART_ONE_HEAD_START * files.reduce((sum, file) => sum + (weights[file] ?? 1000), 0) // 1 s: as shards()
  return shards(files, count, weights, [headStart]).map((bin) => suites.filter((suite) => bin.files.includes(suite.file)))
}

/** What is wrong with `parts` as a split of `suites`: every suite must be in exactly one part, unchanged. */
function checkParts(suites, parts) {
  const problems = []
  const same = (a, b) => a.name === b.name && a.file === b.file && a.expect === b.expect
  for (const [i, part] of parts.entries()) if (part.length === 0) problems.push(`part ${i + 1}/${parts.length} has no suites`)
  // One line per suite file. A file listed twice is placed once per copy, so its placement says nothing more:
  // the duplicate is the fault, and its line names the parts it reached.
  for (const file of new Set(suites.map((suite) => suite.file))) {
    const copies = suites.filter((suite) => suite.file === file).length
    const where = parts.flatMap((part, i) => part.filter((s) => s.file === file).map(() => i + 1))
    const distinct = [...new Set(where)]
    const named = distinct.length > 1 ? `parts ${distinct.join(' and ')}` : `part ${distinct[0]}`
    if (copies > 1) problems.push(`listed ${copies} times in SUITES${where.length ? ` (placed in ${named})` : ''}: ${file}`)
    else if (where.length === 0) problems.push(`in no part: ${file}`)
    else if (where.length > 1) problems.push(`in ${where.length} places (${named}): ${file}`)
  }
  for (const suite of parts.flat()) {
    const listed = suites.find((s) => s.file === suite.file)
    if (!listed) problems.push(`in a part but not in SUITES: ${suite.file}`)
    else if (!same(listed, suite)) problems.push(`name or expected count changed on the way: ${suite.file}`)
  }
  return [...new Set(problems)]
}

const expected = (suites) => suites.reduce((sum, suite) => sum + suite.expect, 0)

// Proves the check refuses each kind of bad split, on the real list. A static gate (scripts/ci/run-static-gates.mjs).
if (args.includes('--self-test')) {
  const weights = measured()
  const failures = []
  for (const count of [1, 2, 3, 4]) {
    const problems = checkParts(SUITES, split(SUITES, count, weights))
    if (problems.length) failures.push(`the real split into ${count} was refused: ${problems.join('; ')}`)
  }
  if (JSON.stringify(split(SUITES, 2, weights)) !== JSON.stringify(split(SUITES, 2, weights))) failures.push('two splits of one list differ')
  const [one, two] = split(SUITES, 2, weights)
  const doubled = [...SUITES, SUITES[0]]
  const planted = {
    'a suite listed twice': [doubled, [one, two]],
    'a suite in no part': [SUITES, [one, two.slice(1)]],
    'a suite in both parts': [SUITES, [one, [...two, one[0]]]],
    'a suite twice in one part': [SUITES, [[...one, one[0]], two]],
    'a changed expected count': [SUITES, [[{ ...one[0], expect: one[0].expect + 1 }, ...one.slice(1)], two]],
    'a suite not in SUITES': [SUITES, [[...one, { ...one[0], file: `${one[0].file}.planted` }], two]],
    'an empty part': [SUITES.slice(0, 1), split(SUITES.slice(0, 1), 2, weights)],
  }
  for (const [fault, [suites, parts]] of Object.entries(planted)) if (checkParts(suites, parts).length === 0) failures.push(`not refused: ${fault}`)
  // A duplicate is placed once per copy; the refusal still names it on ONE line.
  const lines = checkParts(doubled, split(doubled, 2, weights)).filter((p) => p.endsWith(`: ${SUITES[0].file}`))
  if (lines.length !== 1) failures.push(`a suite listed twice gave ${lines.length} lines, not 1: ${lines.join(' | ')}`)
  if (failures.length) { console.error(`❌ real-PostgreSQL split self-test:\n${failures.map((f) => `  ${f}`).join('\n')}`); process.exit(1) }
  console.log(`✓ real-PostgreSQL split self-test: splits into 1–4 parts hold all ${SUITES.length} suites once; ${Object.keys(planted).length} planted faults refused`)
  process.exit(0)
}

// Which suites THIS run owns. Checked before Docker, so a bad split fails even where Docker is missing.
const partArg = args.includes('--part') ? /^(\d+)\/(\d+)$/.exec(flag('--part') ?? '') : null
const part = partArg ? { index: Number(partArg[1]), count: Number(partArg[2]) } : null
if (args.includes('--part') && !(part && part.index >= 1 && part.index <= part.count)) {
  console.error(`❌ --part must look like n/m (part n of m, e.g. 1/2), got ${flag('--part') ?? 'nothing'}`)
  process.exit(1)
}
const record = flag('--record')
if (args.includes('--record') && !(record && !record.startsWith('--'))) {
  console.error(`❌ --record needs a file to write, got ${record ?? 'nothing'}`)
  process.exit(1)
}
if (args.includes('--write-durations') && (part || flag('--suites'))) {
  console.error('❌ --write-durations needs a whole run of SUITES (no --part, no --suites): times from a part would change the split the other parts read')
  process.exit(1)
}
const parts = split(SUITES, part?.count ?? 1, measured())
const problems = checkParts(SUITES, parts)
if (problems.length) {
  console.error(`❌ real-PostgreSQL tests REFUSED — the split does not run every suite exactly once:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  process.exit(1)
}
const RUN = parts[(part?.index ?? 1) - 1]
if (args.includes('--list')) {
  for (const suite of RUN) console.log(`${suite.file}\t${suite.expect}`)
  process.exit(0)
}
if (part) console.log(`real-PostgreSQL part ${part.index}/${part.count}: ${RUN.length} of ${SUITES.length} suites, ${expected(RUN)} of ${expected(SUITES)} expected passes`)

const docker = (...cmd) => execFileSync('docker', cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim()

function skip(reason) {
  console.log(`⚠ real-PostgreSQL tests SKIPPED — ${reason}. They prove no stock update is lost under concurrency and that a shared-product copy completes end to end; run them where Docker is available.`)
  // In CI, or with --required, a skip measured nothing and must fail (docs/ci-plan.md §2.3).
  process.exit(args.includes('--required') || process.env.CI === 'true' ? 1 : 0)
}

try { docker('info', '--format', '{{.ServerVersion}}') } catch { skip('Docker is not available here') }
const image = IMAGES.find((name) => { try { docker('image', 'inspect', name); return true } catch { return false } })
if (!image) skip(`no PostgreSQL 17 image on this machine (docker pull ${IMAGES[0]})`)

const name = `nexus-real-pg-${process.pid}`
const reportDir = mkdtempSync(join(tmpdir(), 'nexus-real-pg-'))
let started = false
let preserveEvidence = false
const stop = () => {
  if (started) {
    started = false
    try { docker('stop', name) } catch { /* already gone */ }
  }
  if (!preserveEvidence) rmSync(reportDir, { recursive: true, force: true })
}
process.on('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop(); process.exit(130) })

try {
  docker('run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '--tmpfs', '/var/lib/postgresql/data', image)
  started = true
  const port = docker('port', name, '5432/tcp').split('\n')[0].split(':').pop()
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) {
    try { docker('exec', name, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'); ready = true } catch { spawnSync('sleep', ['0.5']) }
  }
  if (!ready) { console.error('❌ real-PostgreSQL tests: the throwaway PostgreSQL did not become ready in 30 s'); process.exit(1) }
  // --owner production: the suites connect as a NON-superuser that bypasses row security — the rights
  // production's migration role was measured with (neondb_owner: rolsuper false, rolbypassrls true) — so
  // every door, trigger and policy is created and run without a superuser (shared stock plan risk 8).
  const owner = flag('--owner') ?? 'production'
  if (!['superuser', 'production'].includes(owner)) { console.error(`❌ --owner must be superuser or production, not ${owner}`); process.exit(1) }
  const user = owner === 'production' ? 'nexus_owner' : 'postgres'
  if (owner === 'production') {
    for (let i = 0; i < 20; i++) {
      try { docker('exec', name, 'psql', '-U', 'postgres', '-h', '127.0.0.1', '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE ROLE nexus_owner LOGIN NOSUPERUSER BYPASSRLS CREATEDB CREATEROLE'); break }
      catch (error) { if (i === 19) throw error; spawnSync('sleep', ['0.5']) }
    }
    console.log('real-PostgreSQL tests run as nexus_owner (NOSUPERUSER BYPASSRLS CREATEDB CREATEROLE)')
  }

  const reportPath = join(reportDir, 'report.json')
  const run = spawnSync('npx', ['vitest', 'run', ...RUN.map((suite) => suite.file), '--no-file-parallelism', '--reporter=default', '--reporter=json', `--outputFile.json=${reportPath}`], {
    cwd: API,
    encoding: 'utf8',
    env: {
      ...process.env,
      NEXUS_TEST_CONCURRENT_PG_URL: `postgresql://${user}@127.0.0.1:${port}/postgres`,
      DATABASE_URL: DEAD,
      DIRECT_URL: DEAD,
      REDIS_URL: 'redis://127.0.0.1:1',
    },
    // 15 minutes. At 10 the CI step ran 9 m 41 s – 9 m 58 s on most runs of 2026-09-28 (database start included), so
    // a slow runner timed out with no test failed: one PR check and one deploy that day. The job's own 20-minute limit
    // still holds, and a real hang still ends the run.
    timeout: 900_000,
    maxBuffer: 64 * 1024 * 1024,
  })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
  let report = null
  try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* judged below as "no report" */ }

  // A suite's wall time: its tests plus the import and setup before them. The suites run one after another, so
  // this is the time from the previous suite's end to its own; vitest's per-file time leaves out the import and
  // setup, a third of the run measured 2026-09-30 (186 of 558 s). The time is on each ✓ line, so a CI log shows how
  // even the parts really are. Only --write-durations, after a whole local run, changes the times the split reads.
  const wall = new Map()
  let previousEnd = report?.startTime ?? 0
  for (const result of [...(report?.testResults ?? [])].sort((a, b) => a.startTime - b.startTime)) {
    wall.set(resolve(result.name), Math.max(0, Math.round(result.endTime - previousEnd)))
    previousEnd = result.endTime
  }

  const verdicts = RUN.map((suite) => {
    const file = report?.testResults?.find((result) => resolve(result.name) === resolve(API, suite.file))
    const statuses = file?.assertionResults?.map((test) => test.status) ?? []
    const count = (status) => statuses.filter((s) => s === status).length
    const passed = count('passed'), failed = count('failed'), skipped = statuses.length - passed - failed
    const ok = file?.status === 'passed' && passed === suite.expect && failed === 0 && skipped === 0
    const detail = file ? `${passed} passed, ${failed} failed, ${skipped} skipped; suite ${file.status}` : 'not in the report'
    const ms = wall.get(resolve(API, suite.file)) ?? 0
    return { suite, ok, ms, passed, line: `${suite.name}: ${detail} (expected ${suite.expect} passed; ${(ms / 1000).toFixed(1)} s)` }
  })

  if (run.status === 0 && report && verdicts.every((v) => v.ok)) {
    for (const v of verdicts) console.log(`✓ ${v.line}`)
    console.log(`✓ real-PostgreSQL tests passed (throwaway PostgreSQL, ${image})${part ? ` — part ${part.index}/${part.count}, ${RUN.length} suites, ${expected(RUN)} passes` : ''}`)
    if (record) {
      // The same lines as --list, so db-security can compare the parts' records with the whole list.
      writeFileSync(record, verdicts.map((v) => `${v.suite.file}\t${v.passed}\n`).join(''))
      console.log(`✓ recorded ${verdicts.length} passed suites in ${record}`)
    }
    if (args.includes('--write-durations')) {
      // One run is not enough: local times move with the machine's load. On 2026-09-30 the same 55 suites took 558 s,
      // then 331 s, and a split from one run was 58/42 by the other's times; from both averaged, 51/49 by either.
      // So a refresh averages this run with the stored times, the stored ones scaled to this run's total: the newest
      // run weighs half, the one before a quarter, and so on. A suite new to the file takes this run's time.
      const stored = measured()
      const known = verdicts.filter((v) => stored[v.suite.file] > 0)
      const scale = known.reduce((sum, v) => sum + v.ms, 0) / (known.reduce((sum, v) => sum + stored[v.suite.file], 0) || 1)
      const time = (v) => (stored[v.suite.file] > 0 ? Math.round((v.ms + stored[v.suite.file] * scale) / 2) : v.ms)
      const files = Object.fromEntries(verdicts.map((v) => [v.suite.file, time(v)]).sort(([a], [b]) => a.localeCompare(b)))
      const note = 'Per-suite wall time (ms), import and setup included, from whole local real-PostgreSQL runs; only used to balance --part. Each --write-durations refresh averages its run with the stored times, so the newest run weighs half. measuredAt is the UTC time of the last refresh.'
      writeFileSync(DURATIONS, `${JSON.stringify({ '//': note, measuredAt: `${new Date().toISOString().slice(0, 16)}Z`, files }, null, 2)}\n`)
      console.log(`✓ wrote ${verdicts.length} suite times to ${relative(ROOT, DURATIONS)} (${known.length} averaged with the stored times)`)
    }
    process.exit(0)
  }
  console.error(`❌ real-PostgreSQL tests FAILED${part ? ` (part ${part.index}/${part.count})` : ''} — vitest exit ${run.status}${report ? '' : '; no JSON report was written'}`)
  for (const v of verdicts) console.error(`${v.ok ? '  ✓' : '  ✗'} ${v.line}`)
  preserveEvidence = true
  writeFileSync(join(reportDir, 'output.log'), output)
  for (const file of report?.testResults ?? []) {
    for (const assertion of file.assertionResults ?? []) {
      if (assertion.status === 'failed') console.error(`FAILED TEST: ${assertion.fullName}\n${(assertion.failureMessages ?? []).join('\n')}`)
    }
  }
  console.error(`Full local test evidence retained at ${reportDir}`)
  // A disposable database's teardown logs the backends that blocked its DROP on one line (concurrent-database.ts).
  for (const line of output.split('\n').filter((l) => l.includes('[real-pg] '))) console.error(line)
  // Hook failures can leave every assertion green and JSON's file.message empty.
  // Surface the actual failure before ordinary application/Redis log noise.
  const hookFailure = output.indexOf('Failed Suites')
  if (hookFailure >= 0) console.error(output.slice(hookFailure).split('\n').slice(0, 40).join('\n'))
  console.error(output.split('\n').filter((l) => /FAIL|AssertionError|Error:|expected|skipped/.test(l)).slice(0, 40).join('\n'))
  process.exit(1)
} finally {
  stop()
}
