/**
 * Durable Idempotency-Key handling for commands a double-click must not run twice.
 *
 * Replaces the NN.2 in-memory cache (`services/idempotency.service.ts`, removed), which lived
 * in one process: a second API replica or a restart ran the command again, and two
 * simultaneous requests both missed it. Receipts live in the database, so every
 * replica sees the same claim before the handler runs.
 *
 * Semantics follow the IETF Idempotency-Key draft:
 *   - The first request with a key claims a pending receipt, then runs the handler.
 *   - The same key and request while that runs → 409. After a 2xx → the stored
 *     response is replayed and the handler does not run.
 *   - The same key with a different request (params, query, body or actor) → 422.
 *   - A non-2xx response releases the key: a failed command may be retried as is,
 *     exactly as with the old cache, which only kept successes.
 *   - Except a FINAL refusal (FINAL_REFUSAL_CODES): a 409 that says money already moved
 *     (a label bought, a label voided at the carrier) is stored and replayed like a
 *     success. Running the command again could buy or void a second time.
 *   - And except a 502 with `outcomeUnknown: true` (a carrier booking whose answer was
 *     lost): stored and replayed, so a resend never books a second time (storesResponse).
 *   - A receipt lasts RECEIPT_WINDOW_MS, the old cache's window. The web builds some
 *     keys from content (`pim-attach:<parent>:<ids>`), so a long window would turn a
 *     deliberate repeat (attach, detach, attach again) into a silent replay. After
 *     the window an abandoned pending receipt (its server died mid-request) is
 *     replaced, so the command can run again.
 *
 * The response is captured before serialization and stored as JSON, so a replay is
 * compressed (or not) for the client asking, not for the one that asked first.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { withWorkspace, workspaceContext, type WorkspaceContext } from './workspace-context.js'

export const RECEIPT_WINDOW_MS = 10 * 60_000

/** POST routes whose Idempotency-Key is honoured, keyed by Fastify route URL. */
const COMMAND_SCOPES: Record<string, string> = {
  // Channels and Change history: one press fills in and sends once, takes one change back once, deletes for good once.
  '/api/channel-desk/problems/fix': 'channel-fix',
  '/api/change-history/:id/undo': 'change-undo',
  '/api/deleted/for-good': 'delete-for-good',
  // Insights: a note on a day of the chart, once for one press.
  '/api/insights/tabs/notes': 'insights-note',
  // Data and privacy: what a buyer asked to delete is deleted once for one look (the key is made from what the person saw).
  '/api/settings/privacy/buyer/forget': 'buyer-forget',
  // One mail to the accountant for one press.
  '/api/insights/tabs/tax/export/send': 'insights-tax-mail',
  // The Calendar: one press, one note.
  '/api/calendar/entries': 'calendar-entry',
  // Pricing: one press, one change of prices, one sale, one answer to a suggestion; a resend replays its answer.
  '/api/pricing/prices': 'pricing-prices',
  '/api/pricing/prices/send-again': 'pricing-send-again',
  '/api/pricing/changes/:id/undo': 'pricing-undo',
  '/api/pricing/sales': 'pricing-sale',
  '/api/pricing/sales/:id/end': 'pricing-sale-end',
  '/api/pricing/planned': 'pricing-planned',
  // Products, print sheets: "Send by mail" to a shop.
  '/api/products-tabs/sheets/mail': 'print-sheets-mail',
  // Products, "Read from the shop": one listing taken over once for one press, and taken back once. A resend after a lost answer replays
  // it, so the person still gets the Undo of what was saved.
  '/api/products-tabs/read-live/take': 'read-live-take',
  '/api/products-tabs/read-live/undo': 'read-live-undo',
  // Products, "Copy to other markets" for many: one product copied once for one press, and taken back once; after a lost answer a
  // resend still brings the Undo. The studio: a preset fills one draft listing once, and is taken back once.
  '/api/products-tabs/copy/:id/do': 'copy-markets-do',
  '/api/products-tabs/copy/undo': 'copy-markets-undo',
  '/api/wizard-templates/:id/listing/do': 'preset-listing-do',
  '/api/wizard-templates/listing/undo': 'preset-listing-undo',
  // The studio: a listing is saved as a preset once for one press, and that is taken back once.
  '/api/wizard-templates/from-listing/do': 'preset-save-do',
  '/api/wizard-templates/from-listing/undo': 'preset-save-undo',
  // "Buy more, pay less": one press, one offer in the list. What goes to eBay is counted on its row (services/ebay-offer-once.ts).
  '/api/ebay/volume-promotions': 'ebay-offer-create',
  '/api/pricing/planned/end': 'pricing-planned-end',
  '/api/pricing/planned/undo-end': 'pricing-planned-undo-end',
  '/api/pricing/sales/leftovers/end': 'pricing-leftovers-end',
  '/api/pricing/sales/:id/undo-end': 'pricing-sale-undo-end',
  '/api/pricing/sales/:id/put-back': 'pricing-sale-back',
  '/api/pricing/auto/rules': 'pricing-rule',
  '/api/pricing/auto/suggestions/use': 'pricing-use',
  // Listings, many at once: one press of Set price, Follow master, Stop following master, Push now or Undo, one job.
  '/api/listings/bulk-action': 'listings-bulk',
  '/api/pim/attach-to-parent': 'pim-attach',
  '/api/pim/promote-to-parent': 'pim-promote',
  '/api/listing-wizard/:id/submit': 'wizard-submit',
  // "Retry" of one channel or of all failed ones: a press after a lost answer reads the answer of the first one.
  '/api/listing-wizard/:id/retry': 'wizard-retry',
  // Attribute parity P3 — one "Download rules" click, one sequential run of provider fetches.
  '/api/categories/schema/download': 'schema-download',
  // "Fill other eBay sites" — one Assign press, one run of rules downloads and category reviews.
  '/api/pim/category-workspace/EBAY/site-assignments': 'ebay-site-assign',
  // One sheet operation (fill, paste, undo): a resend after a lost connection replays its stored answer, never re-applies.
  '/api/products/bulk-save': 'products-bulk-save',
  // MCP full control C5 — Claude's brakes: one Pause or Resume per press (Resume spends a one-time 2FA code).
  '/api/claude/pause': 'claude-pause',
  '/api/claude/resume': 'claude-resume',
  // C8 — one Undo per click on the activity page.
  '/api/claude/changes/:id/undo': 'claude-undo',
  // C6 — one smaller plan per press of "Update plan".
  '/api/agent/fleet/approvals/:id/plan-amend': 'plan-amend',
  // R16 — one press of an engine's switch in the Control Room, one move (a double press never flips it twice).
  '/api/advertising/automation/engine-switch/:key': 'engine-switch',
  // Ads wave 4a — one "Read this market's data" / "Stop reading" press, one switch of that account.
  '/api/advertising/connection/set-active': 'ads-read-switch',
  // Item ID control (step I1) — one Link or Clear press on the sheet's eBay Item ID cell, one write.
  '/api/listings/:id/channel-id/link': 'channel-id-link',
  '/api/listings/:id/channel-id/unlink': 'channel-id-unlink',
  // S10 — one "Delete the old SKU again" press, one try of the old SKU's delete.
  '/api/products/:id/studio-publication/:reviewId/delete-old-sku': 'delete-old-sku',
  // Add rows (R2, R3) — one SKU typed into an empty sheet row, one new variation or one new listing alias, even when the
  // answer is lost and the row sends again (the row keeps its key while the outcome is unknown).
  '/api/catalog/products/:parentId/children': 'variation-create',
  '/api/products/:id/aliases': 'alias-create',
  // CC-24 / CM-33 — one launch click, one set of Amazon campaigns. A launch runs every Amazon call inside its request;
  // when the edge proxy drops the answer, the builder's retry (same key) waits for the run or replays its result
  // instead of building the campaigns a second time.
  '/api/advertising/campaign-builder/sp-super-wizard/launch': 'ads-spw-launch',
  '/api/advertising/campaign-builder/single/launch': 'ads-single-launch',
  '/api/advertising/makers/starts/:id/finish': 'ads-start-finish',
  '/api/advertising/blueprints/replicate': 'ads-replicate',
  '/api/advertising/ai-goals': 'ads-goal-create',
  '/api/advertising/ai-goals/:id/materialize': 'ads-goal-materialize',
  // CM-33 — one add (campaign, ad group, keyword, product ad, target, negative, creative) per press, even when the
  // answer is lost and the screen sends it again.
  '/api/advertising/campaigns/create': 'ads-campaign-create',
  '/api/advertising/adgroups/create': 'ads-adgroup-create',
  '/api/advertising/keywords/create': 'ads-keyword-create',
  '/api/advertising/product-ads/create': 'ads-product-ad-create',
  '/api/advertising/targets/create': 'ads-target-create',
  '/api/advertising/negative-targets/create': 'ads-negative-target-create',
  '/api/advertising/negative-keywords': 'ads-negative-keyword-create',
  '/api/advertising/sb-creatives/create': 'ads-sb-creative-create',
  // The plan of Nexus for the campaigns of one start: asked for again after a lost answer, it is not made twice.
  '/api/advertising/autopilot-plans': 'ads-autopilot-plan-create',
  // eBay ads — one press, one new campaign (eBay bills it from the start); one file, one run of its lines. Both write at eBay
  // inside the request, so an answer that is lost on the way is asked for again with the same key.
  '/api/ebay-ads/builder/launch': 'ebay-ads-launch',
  '/api/ebay-ads/builder/finish': 'ebay-ads-finish',
  '/api/ebay-ads/import': 'ebay-ads-import',
  // Step 4 Send to FBA — one "Add to draft" press, one change of the draft; one "Send to Amazon" press, one plan and one
  // set of holds; one pick confirmed at Amazon; one cancel, one "Try again", one "Mark shipped" (one stock movement) per
  // press, even when the answer is lost.
  '/api/fba/inbound/drafts': 'fba-draft-add',
  // Easy Send — one "Send 36 units" press, one answer (a second press adds nothing by itself: the need is in the draft).
  '/api/fba/inbound/drafts/from-need': 'fba-draft-from-need',
  // One "Copy into a new draft" per press; one arrival in Inbound per press for a parcel Amazon sent back.
  '/api/fba/inbound/plans/:id/copy': 'fba-plan-copy',
  '/api/fulfillment/fba/removals/parcels/:id/expect': 'fba-removal-expect',
  '/api/fba/inbound/plans/:id/send': 'fba-plan-send',
  '/api/fba/inbound/plans/:id/choice': 'fba-plan-choice',
  '/api/fba/inbound/plans/:id/cancel': 'fba-plan-cancel',
  '/api/fba/inbound/plans/:id/retry': 'fba-plan-retry',
  '/api/fba/inbound/plans/:id/stop-run': 'fba-plan-stop-run',
  // Easy Send — one Shipped press for the whole send. The answer may say that a shipment is still open; the next press then
  // carries a new key (the same key repeats this answer).
  '/api/fba/inbound/plans/:id/shipped': 'fba-plan-shipped',
  '/api/fba/inbound/shipments/:id/shipped': 'fba-shipment-shipped',
  // Visual pass B5c — FBA automation: one new rule per Save, one Run now, one Approve (one change of the draft), one Skip
  // and one Undo per press, even when the answer is lost. The Test (…/test) saves nothing and carries no key.
  '/api/fba/inbound/automation/rules': 'fba-auto-rule-create',
  '/api/fba/inbound/automation/rules/:id/run': 'fba-auto-run-now',
  '/api/fba/inbound/automation/proposals/:id/approve': 'fba-auto-approve',
  '/api/fba/inbound/automation/proposals/:id/skip': 'fba-auto-skip',
  '/api/fba/inbound/automation/proposals/:id/undo': 'fba-auto-undo',
  // One "Wake up now" of a snoozed SKU per press.
  '/api/fba/inbound/automation/snoozes/:id/wake': 'fba-auto-wake',
  // ISR v2 F (FB-13) — a person's fix on an exception card (or its window).
  '/api/fba/inbound/automation/exceptions/:id/decide': 'fba-auto-exception-decide',
  // FBA v3 FB-14 — one proof upload per press: a resend after a lost answer replays it, never keeps the file twice.
  '/api/fba/inbound/plans/:planId/proof': 'fba-proof-add',
  // ISR v2 F (FB-15) — one box opened per press at the packing station (a resend replays it, never opens a second box),
  // and one "Send the boxes to Amazon" per press (a resend replays the answer, never a second setPackingInformation).
  '/api/fba/inbound/plans/:planId/boxes': 'fba-packing-box-open',
  '/api/fba/inbound/plans/:planId/packing/send': 'fba-packing-send',
  // ISR v2 S (FW-30) — one difference from the plan accepted per press: a resend replays it, never a 409 for its own accept.
  '/api/fba/inbound/plans/:planId/boxes/:boxId/accept': 'fba-packing-accept',
  // ISR v2 S (FW-29) — one of the business's own box sizes added per press.
  '/api/fba/box-sizes': 'fba-box-size-create',
  // ISR v2 F (FB-16) — one "Print all" per press: a resend replays the answer (the same kept PDF), never asks Amazon for
  // the new SKUs' item labels twice.
  '/api/fba/inbound/plans/:planId/labels': 'fba-labels-build',
  // ISR v2 F (FB-17) — one Emergency stop and one Start again per press; one "Book now" (one booking at Amazon) and one
  // "Void now" (one cancel at Amazon) per press, even when the answer is lost: a resend replays the answer.
  '/api/fba/inbound/automation/stop': 'fba-auto-stop',
  '/api/fba/inbound/automation/start': 'fba-auto-start',
  '/api/fba/inbound/plans/:id/book': 'fba-plan-book',
  '/api/fba/inbound/plans/:id/void': 'fba-plan-void',
  // ISR v2 F (FB-18) — one "Get the pallet quote" per press (a resend replays it, never asks Amazon twice) and one "Book the
  // pallet" per press (one booking at Amazon, even when the answer is lost).
  '/api/fba/inbound/plans/:id/pallets': 'fba-plan-pallets-quote',
  '/api/fba/inbound/plans/:id/pallets/book': 'fba-plan-pallets-book',
  // FBA v3 FB-9 — one "weighed a real case" per press: a resend replays it, never stamps the weight twice.
  '/api/fba/case-packs/:productId/weighed': 'fba-case-weighed',
  // ISR v2 F (FB-19) — one claim draft (or refresh) per press, one "Filed" with its case id and one Resolved / Rejected per
  // press: a resend replays the answer, never a second audit row or a 409 for its own first write.
  '/api/fba/inbound/shipments/:id/claim': 'fba-claim-draft',
  '/api/fba/inbound/claims/:id/file': 'fba-claim-file',
  '/api/fba/inbound/claims/:id/resolve': 'fba-claim-resolve',
  // Outbound T10 — one Retry and one "Send missing" per press on Tracking to channels: a resend replays the answer, so a
  // double press never queues a second upload for a shipment (the paced job sends; nothing here calls a channel).
  // The Undo of "Release" for ticked orders: a second press gets the first one's answer.
  '/api/fulfillment/outbound/orders/release/undo': 'order-release-undo',
  // "Send another carrier name": one press, one name on the parcel and one retry.
  '/api/fulfillment/outbound/tracking-uploads/:id/carrier': 'tracking-carrier',
  // The shipping rules again on the open shipments: a resend after a lost answer reads what the first press did.
  '/api/fulfillment/shipments/rules-rerun': 'shipping-rules-rerun',
  '/api/fulfillment/outbound/tracking-uploads/retry': 'tracking-upload-retry',
  '/api/fulfillment/outbound/tracking-uploads/send-missing': 'tracking-upload-send-missing',
  // Outbound v2 Carriers (O31) — one "Refresh carrier numbers" per press: a resend after a lost answer replays it, never
  // rebuilds the numbers twice. Never the webhook secret's rotate: a receipt stores its answer, and that answer is the new
  // secret in plain text.
  '/api/fulfillment/carriers/metrics/refresh': 'carrier-metrics-refresh',
  // The carrier window's Accounts and Services tabs — one Save account (one account, never a second with the same keys),
  // one account Test, one Sync services and one Save mapping per press. The stored answer of Save account is the new
  // account's id, label and mode only; its keys are in the request, of which a receipt keeps a hash.
  '/api/fulfillment/carriers/:code/accounts': 'carrier-account-create',
  '/api/fulfillment/carriers/:code/accounts/:id/test': 'carrier-account-test',
  '/api/fulfillment/carriers/:code/services/sync': 'carrier-services-sync',
  '/api/fulfillment/carriers/:code/mappings': 'carrier-mapping-save',
  // The carrier window's Connect, Test and Disconnect — one connect (one carrier row, one audit line), one test and one
  // disconnect per press. No answer carries a secret: connect answers with the carrier's id, code, name and isActive
  // only (the keys are in the request, of which a receipt keeps a hash); test with ok and the Sendcloud user name or
  // the reason; disconnect with counts.
  '/api/fulfillment/carriers/:code/connect': 'carrier-connect',
  '/api/fulfillment/carriers/:code/test': 'carrier-test',
  '/api/fulfillment/carriers/:code/disconnect': 'carrier-disconnect',
  // Book pickup — one press books one pickup at the carrier (a resend replays the answer, never a second booking); one
  // Cancel press cancels once, never tells the carrier twice.
  '/api/fulfillment/carriers/:code/pickups': 'carrier-pickup-book',
  '/api/fulfillment/carriers/:code/pickups/:id/cancel': 'carrier-pickup-cancel',
  // Outbound v2 Warehouse routing (O32) — one Save of a NEW rule makes one rule: the editor keeps its key while the
  // outcome is unknown, so a second Save after a lost answer replays it, never adds a twin. Edit (PATCH), Delete and the
  // switch repeat safely; the Test (POST …/preview) is a read and carries no key.
  '/api/fulfillment/routing-rules': 'routing-rule-create',
  // ISR v2 RP-4a — one "Save event" press, one custom retail event (a resend replays the answer, never a second event).
  '/api/fulfillment/replenishment/events': 'replenishment-event-create',
  // Outbound v2 FNSKU labels (O26) — one "Save as template" press under a new name makes one template: a resend after a
  // lost answer replays it, never adds a twin. A save over a template (PUT) and a delete repeat safely; the PDF and ZPL
  // routes make a file and change nothing, so they carry no key.
  '/api/fulfillment/fnsku/templates': 'fnsku-template-create',
  // Outbound v2 — one Buy label press buys one label (a resend replays its answer); one Split press makes one parcel.
  '/api/fulfillment/shipments/:id/print-label': 'shipment-print-label',
  '/api/fulfillment/shipments/:id/split': 'shipment-split',
  // A void press voids once: a resend after VOIDED_STATE_CHANGED (the carrier voided it) replays, never voids again.
  '/api/fulfillment/shipments/:id/void-label': 'shipment-void-label',
  // One "It was voided / It was not voided" press after an unknown void records one answer; a resend replays it.
  '/api/fulfillment/shipments/:id/void-checked': 'shipment-void-checked',
  // Outbound B1 — one batch create, one Mark picked, one take-out and one cancel per press: a resend replays the answer,
  // so a double click never makes a second batch (the shipment row lock refuses it anyway) or re-stamps pickedAt.
  '/api/fulfillment/pick-batches': 'pick-batch-create',
  '/api/fulfillment/pick-batches/:id/picked': 'pick-batch-picked',
  '/api/fulfillment/pick-batches/:id/remove': 'pick-batch-remove',
  '/api/fulfillment/pick-batches/:id/cancel': 'pick-batch-cancel',
  // Outbound v2 — one "Save draft" per press of Contact buyer: a resend replays its answer, never saves a second draft.
  '/api/orders/:id/buyer-messages/draft': 'buyer-message-draft',
  // Messages — one Send per press, one "Send again" per press, one automatic draft sent per press: a resend after a lost
  // answer replays it, and the row's own key (BuyerMessage.sendKey) keeps the message single for ever.
  '/api/messages/threads/:id/messages': 'message-send',
  '/api/messages/messages/:id/again': 'message-send-again',
  '/api/messages/automation/runs/:id/send': 'message-run-send',
  // Outbound v2 — one Add note press adds one note: a resend after a lost answer replays it, never a second note.
  '/api/orders/:id/notes': 'order-note-add',
  // Cancelled here, shipped on the channel: one press takes the pieces out once, and one Undo puts them back once.
  '/api/orders/:id/cancel/answer': 'order-it-shipped',
  '/api/orders/:id/cancel/answer/undo': 'order-it-shipped-undo',
  // Another size: one press asks Shopify once and moves the pieces once.
  '/api/orders/:id/change-size': 'order-change-size',
  '/api/orders/:id/change-size/:changeId/undo': 'order-change-size-undo',
  // Outbound v2 order page (B7) — one review request per press: a resend never asks the buyer twice.
  '/api/orders/:id/request-review': 'order-request-review',
  // One "Send to SDI" per press: a resend replays the answer, never sends the e-invoice to SDI twice.
  '/api/orders/:id/fattura-pa/dispatch': 'order-sdi-dispatch',
  // One "Issue invoice(s)" per press: a resend replays the counts, never takes a second invoice number.
  '/api/orders/bulk-issue-invoices': 'order-invoice-issue',
  // One Move to Trash and one Restore per press: a resend replays the counts, never flips the orders twice.
  '/api/orders/bulk-soft-delete': 'order-trash',
  '/api/orders/bulk-restore': 'order-restore',
  // One bulk "Mark shipped" per press: a resend never ships, uploads tracking or takes stock twice.
  '/api/fulfillment/shipments/bulk-mark-shipped': 'shipment-bulk-mark-shipped',
  // Ads brain page A5 — one request (or one decision) per press on the brain page, even when the answer is lost and the
  // page sends it again: a double click never asks twice, kills twice or approves twice.
  '/api/advertising/automation/brain/control': 'brain-control',
  '/api/advertising/automation/brain/kill': 'brain-kill',
  '/api/advertising/automation/brain/bid-brain/enrollment': 'brain-bid-enrollment',
  // Bid page R4 — one Undo of approved asks per click: a resend replays its answer, never puts back twice.
  '/api/advertising/bid-rules/:id/asks/undo': 'bid-ask-undo',
  // Keyword Harvest page (lane HCORE) — a harvest change set and its undo: one apply-harvest request each.
  '/api/advertising/harvest/apply': 'harvest-apply',
  '/api/advertising/harvest/undo': 'harvest-undo',
  '/api/advertising/automation/brain/requests/:approvalId/decide': 'brain-request-decide',
  // Negative Targeting page (lane NWRITE) — one request (or one decision, one skip) per press, even when the answer is
  // lost and the page sends it again: a double click never asks twice, approves twice or skips twice.
  // Analytics — one request per press of "Stop the second", even when the answer is lost and the page sends it again.
  '/api/advertising/insight/clashes/stop': 'insight-clash-stop',
  '/api/advertising/waste/apply': 'waste-apply',
  '/api/advertising/waste/skip': 'waste-skip',
  '/api/advertising/waste/unskip': 'waste-unskip',
  '/api/advertising/waste/waiting/decide': 'waste-waiting-decide',
  // Reviews Inbox (PR B) — one reply per Send press (a channel reply cannot be taken back), one import per "Import N
  // reviews" press, one bulk change (assign, tag, status, Draft with AI) per Apply press, even when the answer is lost
  // and the page sends it again.
  '/api/reviews/:id/reply/send': 'review-reply-send',
  '/api/reviews/import/apply': 'review-import-apply',
  '/api/reviews/inbox/bulk': 'review-inbox-bulk',
  // Reviews › Requests (PR C) — one "Run now" per press, one snooze / skip / send now of the picked requests, one test
  // e-mail, one on / off / delete of the picked rules, even when the answer is lost and the page sends it again.
  '/api/review-queue/run': 'review-queue-run',
  '/api/review-queue/bulk': 'review-queue-bulk',
  '/api/review-emails/test': 'review-email-test',
  '/api/review-rules/bulk': 'review-rules-bulk',
  // Reviews › Insights (PR E) — one change plan per "Send for approval" press (one fix, or the ticked fixes), one
  // brief per Generate (10 a day, an AI call), one acknowledge / resolve / "Suggest fixes" of the ticked alerts, even
  // when the answer is lost and the page sends it again.
  '/api/reviews/action-items/:id/propose': 'review-fix-propose',
  '/api/reviews/action-items/bulk': 'review-fix-bulk',
  '/api/reviews/spotlight/generate': 'review-brief-generate',
  '/api/reviews/spikes/bulk': 'review-alert-bulk',
  // Reviews › Amazon seller feedback (Phase 3) — one "Fetch now" per press.
  '/api/reviews/amazon/seller-feedback/fetch': 'review-seller-feedback-fetch',
  // Reviews › Requests (audit A11, 2026-10-27) — the pages already send a key for these: one new rule, one copy ("Duplicate
  // as A/B"), one "Queue these N", one rules import, one "Seed defaults", one timing / send-hour reset, one pause or
  // resume, one "Allow again", even when the answer is lost and the page sends it again.
  '/api/review-rules': 'review-rule-create',
  '/api/review-rules/:id/duplicate': 'review-rule-duplicate',
  '/api/review-rules/:id/run': 'review-rule-queue',
  '/api/review-rules/import': 'review-rules-import',
  '/api/review-rules/seed-default': 'review-rules-seed',
  '/api/review-timing-defaults/seed': 'review-timing-seed',
  '/api/review-send-windows/seed': 'review-send-windows-seed',
  '/api/review-queue/pause': 'review-queue-pause',
  '/api/review-queue/resume': 'review-queue-resume',
  '/api/review-requests/:id/unsuppress': 'review-request-allow-again',
  // Reviews › Requests timing tests and A/B splits (PR J) — one new test or split per "Start test — send for approval"
  // (made, then ONE approval asked), one "Start test" again, one Stop, one "Apply winner — send for approval" and one
  // "Keep day N" per press, even when the answer is lost and the page sends it again.
  '/api/review-timing-tests': 'review-timing-test-create',
  '/api/review-timing-tests/ab': 'review-ab-test-create',
  '/api/review-timing-tests/:id/start': 'review-timing-test-start',
  '/api/review-timing-tests/:id/stop': 'review-timing-test-stop',
  '/api/review-timing-tests/:id/apply': 'review-timing-test-apply',
  '/api/review-timing-tests/:id/keep': 'review-timing-test-keep',
  // Reviews › eBay (PR G) — one approval request (one sale, or ONE change plan for the ticked sales) per "Send for
  // approval" press of "Leave feedback for buyers", even when the answer is lost and the page sends it again.
  '/api/reviews/area/ebay/buyer-feedback/send': 'review-ebay-buyer-feedback-send',
  // ISR v2 RP-1a (B4) — one "Draft PO" press (one product, or the selection grouped per supplier) makes one set of drafts:
  // a resend after a lost answer replays it, never a second draft.
  '/api/fulfillment/replenishment/bulk-draft-po': 'replenishment-bulk-draft-po',
  // One mail with the factory pack per press. (A mail to a supplier is counted on its own line: services/supply/supplier-email.service.ts.)
  '/api/fulfillment/development/projects/:id/send-pack': 'factory-pack-mail',
  '/api/fulfillment/replenishment/:productId/draft-po': 'replenishment-draft-po',
  // ISR v2 R — one Undo / Bring back press brings the dismissed suggestions back once.
  '/api/fulfillment/replenishment/recommendations/restore': 'replenishment-recommendation-restore',
  // ISR v2 RE-8: the slow-movers actions kept on Replenishment › Insights — one markdown suggestion / write-off flag per press.
  '/api/fulfillment/replenishment/slow-movers/:id/suggest-markdown': 'replenishment-slow-movers-markdown',
  '/api/fulfillment/replenishment/slow-movers/:id/flag-write-off': 'replenishment-slow-movers-write-off',
  // Stock breach #2 — one Restock press, one restock: a resend with the same key replays its answer (the Return row lock
  // answers a second, keyless press with 409 ALREADY_RESTOCKED).
  '/api/fulfillment/returns/:id/restock': 'return-restock',
  // Returns — one press, one payment, one check (goods, stock, money and note), one swap, one yes: a resend gets the first answer. An
  // answer that never came from the channel is kept too (502 with outcomeUnknown), so the same press never pays again. Their routes
  // refuse a press without a key (routes/returns-desk.routes.ts).
  '/api/returns/desk/:id/pay': 'return-pay',
  '/api/returns/desk/:id/paid': 'return-paid-outside',
  '/api/returns/desk/:id/compare/again': 'return-pay-again',
  '/api/returns/desk/:id/check': 'return-check',
  '/api/returns/desk/:id/approve': 'return-approve',
  '/api/returns/desk/:id/decline': 'return-decline',
  '/api/returns/desk/:id/swap': 'return-swap',
  '/api/returns/desk/from-order': 'return-from-order',
  '/api/returns/desk/parcel': 'return-parcel',
  '/api/returns/desk/bulk/pay': 'returns-bulk-pay',
  '/api/returns/desk/bulk/approve': 'returns-bulk-approve',
  '/api/returns/desk/bulk/decline': 'returns-bulk-decline',
  '/api/returns/desk/bulk/here': 'returns-bulk-here',
  // Stock W2-1 — one hold, one release and one write-off per press: a resent write-off replays its answer, never writes off
  // twice.
  '/api/stock/holds': 'stock-hold-place',
  '/api/stock/holds/:id/release': 'stock-hold-release',
  '/api/stock/holds/:id/write-off': 'stock-hold-write-off',
  // Stock W2-3 — transfer orders: one create, one Ready (one set of holds), one Ship (one TRANSFER_OUT per line), one
  // receive, one close and one cancel per press. A resent receive replays its answer, never receives twice.
  '/api/stock/transfer-orders': 'stock-transfer-create',
  '/api/stock/transfer-orders/:id/ready': 'stock-transfer-ready',
  '/api/stock/transfer-orders/:id/ship': 'stock-transfer-ship',
  '/api/stock/transfer-orders/:id/receive': 'stock-transfer-receive',
  '/api/stock/transfer-orders/:id/undo-receipt': 'stock-transfer-undo-receipt',
  '/api/stock/transfer-orders/:id/close': 'stock-transfer-close',
  '/api/stock/transfer-orders/:id/cancel': 'stock-transfer-cancel',
  // ISR v2 SK-1a — one stock write per press on the Stock pages: a count, a batch of counts (and its Undo, sent with its
  // own key), a move, a bulk move, a reserve, a release and a Pause. A resend after a lost answer replays it, never moves
  // stock twice. A row the server refused (non-2xx) releases its key, so "Retry" with the same key runs again.
  '/api/stock/adjust-location': 'stock-adjust-location',
  '/api/stock/adjust-locations': 'stock-adjust-locations',
  '/api/stock/transfer': 'stock-move',
  '/api/stock/bulk-transfer': 'stock-bulk-move',
  // The page sent a key for these two, and nobody looked at it: pressed once more after no answer, the pieces moved to the other bin
  // a second time, and the note about a buyer stood there twice.
  '/api/stock/bins/move': 'stock-bin-move',
  '/api/customers/:id/notes': 'buyer-note-add',
  '/api/stock/reserve': 'stock-reserve',
  '/api/stock/release/:reservationId': 'stock-release',
  '/api/stock/pause': 'stock-pause',
  // Stock › Valuation: cost layers put right, and taken back, once for one press.
  '/api/stock/layer-check/match': 'stock-layer-match',
  '/api/stock/layer-check/undo': 'stock-layer-undo',
  // Stock W2-4 — one conversion of an old Inbound TRANSFER shipment per press: a resent one replays its answer.
  '/api/stock/transfer-orders/inbound-cutover/:inboundId': 'stock-transfer-inbound-cutover',
  // Outbound v2 MCF orders — one Cancel at Amazon per order per press: a resend after a lost answer replays it, never
  // hands the order back to the warehouse twice. Never the MCF Sync: it is a read at Amazon, and a replayed answer would
  // show an old status.
  '/api/stock/mcf/:id/cancel': 'mcf-cancel',
  // FBA v3 FB-7 — one "Send a test" of the low-stock alerts' webhook per press: a resend replays the answer.
  '/api/settings/notifications/supply-alerts/test': 'supply-alert-test',
}

/**
 * PATCH and DELETE routes whose Idempotency-Key is honoured, keyed by `METHOD url`. Kept apart from COMMAND_SCOPES, which
 * is POST only: a PATCH or DELETE on a route URL listed there (`/api/fulfillment/routing-rules/:id`) stays unkeyed.
 */
const METHOD_COMMAND_SCOPES: Record<string, string> = {
  // Outbound v2 order page (B7) — one VAT change per press: a resend replays its answer, never writes the line twice.
  'PATCH /api/orders/:id/items/:itemId/vat': 'order-item-vat',
  // One note Pin / Unpin and one note Delete per press: a resend replays the answer (a second delete never answers 404).
  'PATCH /api/orders/:id/notes/:noteId': 'order-note-change',
  'DELETE /api/orders/:id/notes/:noteId': 'order-note-delete',
  // Outbound v2 FNSKU labels (plan PR 6): Save over a template, Set default, Rename and Delete, one per press; a resend
  // after a lost answer replays it (a second Delete never answers 404, a second Set default never flips twice).
  'PUT /api/fulfillment/fnsku/templates/:id': 'fnsku-template-update',
  'DELETE /api/fulfillment/fnsku/templates/:id': 'fnsku-template-delete',
  // FBA v3 FB-10 — one market's Save (terms tick, capacity, pallets, box content) per press: a resend replays the answer.
  'PUT /api/fba/inbound/settings/markets/:marketplace': 'fba-market-settings-save',
  // Visual pass B5c — one level move and one settings save per press (a resend replays, never moves the switch twice).
  'PUT /api/fba/inbound/automation/level': 'fba-auto-level',
  'PUT /api/fba/inbound/settings': 'fba-settings-save',
  // FBA v3 FB-11 — one limits Save per press (a resend replays the answer, no second audit row).
  'PUT /api/fba/inbound/automation/limits': 'fba-auto-limits-save',
  // FBA v3 FB-9 — one case-pack template Save per press (a resend replays its answer).
  'PUT /api/fba/case-packs/:productId': 'fba-case-template',
  // ISR v2 S (FW-29) — a box size changed or deleted once per press (a resend replays the answer, never a 409 or 404).
  'PUT /api/fba/box-sizes/:id': 'fba-box-size-save',
  'DELETE /api/fba/box-sizes/:id': 'fba-box-size-delete',
  // FBA v3 FB-14 — one proof Delete per press (a resend replays the answer, never a 409 DELETED for its own delete).
  'DELETE /api/fba/inbound/proof/:id': 'fba-proof-delete',
  // ISR v2 F (FB-15) — one box change per press (a scan, size, weight, photo, close): a resend replays the answer, never
  // scans the same item twice or keeps a scale reading twice.
  'PATCH /api/fba/inbound/plans/:planId/boxes/:boxId': 'fba-packing-box-change',
  // ISR v2 F (FB-19) — one claim change per press (reason, note, text, amount, deadline): a resend replays the answer.
  'PATCH /api/fba/inbound/claims/:id': 'fba-claim-change',
  // ISR v2 SK-1a — one Adjust (a signed change on one stock level) per press: a resend replays, never moves stock twice.
  'PATCH /api/stock/:id': 'stock-level-change',
  // ISR v2 RP-4 — one event Save / Delete and one scenario Save per press: a resend replays the answer (never a
  // STALE_EVENT 409 for its own first write, never a 404 for its own delete).
  'PATCH /api/fulfillment/replenishment/events/:id': 'replenishment-event-update',
  'DELETE /api/fulfillment/replenishment/events/:id': 'replenishment-event-delete',
  'PATCH /api/fulfillment/replenishment/scenarios/:id': 'replenishment-scenario-update',
  // FBA v3 FB-6 — one alert-settings Save, one snooze and one Undo / unmute per press (a resend replays the answer).
  'PUT /api/settings/notifications/supply-alerts': 'supply-alert-settings-save',
  'PUT /api/notifications/supply/snoozes/:productId': 'supply-alert-snooze',
  'DELETE /api/notifications/supply/snoozes/:productId': 'supply-alert-unsnooze',
}

/**
 * Outbound v2 — 409 answers whose `code` means money already moved: the key is never released for them, the answer is
 * stored and replayed (services/fulfillment/picked-rate.ts). Every other non-2xx still releases the key.
 */
export const FINAL_REFUSAL_CODES: readonly string[] = Object.freeze(['LABEL_BOUGHT_STATE_CHANGED', 'VOIDED_STATE_CHANGED'])

/**
 * A response the receipt keeps: a success, a 409 with a final code, or a 502 whose body says `outcomeUnknown: true`.
 *
 * The 502: the command reached a carrier and its answer was lost (a pickup booking: Sendcloud timed out, answered 5xx or
 * answered without the pickup's id — services/fulfillment/pickup.service.ts). Releasing the key would let a resend
 * book a second pickup; stored, a resend with the same key replays "outcome unknown, check the Sendcloud panel" and
 * never runs again. Only the pickup booking and the label void (VOID_STATE_UNKNOWN) answer a 502 with outcomeUnknown (grep, 2026-12-11); a plain 502 (a
 * gateway, a carrier that refused before anything was sent) still releases the key.
 * The SDI dispatch (order-sdi-dispatch) has no real provider call yet: when one lands, a lost answer must be a 502 with
 * `outcomeUnknown: true`, or a resend with the same key submits the e-invoice to SDI twice.
 */
export function storesResponse(statusCode: number, payload: unknown): boolean {
  if (statusCode >= 200 && statusCode < 300) return true
  if (statusCode === 502 && payload && typeof payload === 'object' && (payload as { outcomeUnknown?: unknown }).outcomeUnknown === true) return true
  const code = statusCode === 409 && payload && typeof payload === 'object' ? (payload as { code?: unknown }).code : undefined
  return typeof code === 'string' && FINAL_REFUSAL_CODES.includes(code)
}

/** The POST routes whose Idempotency-Key is honoured (for the tests that hold a route to it). */
export const COMMAND_SCOPE_ROUTES: readonly string[] = Object.freeze(Object.keys(COMMAND_SCOPES))

/** The PATCH / DELETE routes whose Idempotency-Key is honoured, as `METHOD url`. */
export const METHOD_COMMAND_SCOPE_ROUTES: readonly string[] = Object.freeze(Object.keys(METHOD_COMMAND_SCOPES))

/** The scope of a request, or undefined when its key is not honoured. POST looks in COMMAND_SCOPES only. */
function commandScope(method: string, url: string): string | undefined {
  return method === 'POST' ? COMMAND_SCOPES[url] : METHOD_COMMAND_SCOPES[`${method} ${url}`]
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/** Key order must not change the fingerprint of an otherwise identical request. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
  }
  return value ?? null
}

/**
 * A keyless wizard submit is keyed on the wizard's saved state. Two submits of the same
 * state coalesce; a submit changes `updatedAt`, so a deliberate retry after a FAILED
 * result is a new command rather than a replay of the failure.
 */
async function wizardFallbackKey(request: FastifyRequest): Promise<string | null> {
  const { id } = request.params as { id: string }
  const wizard = await prisma.listingWizard.findUnique({ where: { id }, select: { updatedAt: true } })
  return wizard ? `wizard:${id}:${wizard.updatedAt.toISOString()}` : null // no row: the route answers 404
}

type Claim =
  | { kind: 'owner'; id: string }
  | { kind: 'replay'; httpStatus: number; response: unknown }
  | { kind: 'running' }
  | { kind: 'mismatch' }

async function claimReceipt(scope: string, keyHash: string, requestHash: string, actorUserId: string | null): Promise<Claim> {
  // Two rounds: an expired receipt is removed in the first and re-claimed in the second.
  for (let round = 0; round < 2; round++) {
    const now = new Date()
    const id = randomUUID()
    const created = await prisma.commandReceipt.createMany({
      data: [{ id, scope, keyHash, requestHash, actorUserId, expiresAt: new Date(now.getTime() + RECEIPT_WINDOW_MS) }],
      skipDuplicates: true,
    })
    if (created.count === 1) return { kind: 'owner', id }

    const existing = await prisma.commandReceipt.findUnique({
      where: { scope_keyHash: workspaceKey({ scope, keyHash }) },
    })
    if (!existing) continue // released between the insert and the read
    if (existing.expiresAt <= now) {
      // Conditional on updatedAt: a request that re-claimed it meanwhile keeps its claim.
      await prisma.commandReceipt.deleteMany({ where: { id: existing.id, updatedAt: existing.updatedAt } })
      continue
    }
    if (existing.requestHash !== requestHash) return { kind: 'mismatch' }
    if (existing.status === 'completed' && existing.httpStatus !== null) {
      return { kind: 'replay', httpStatus: existing.httpStatus, response: existing.response }
    }
    return { kind: 'running' }
  }
  return { kind: 'running' }
}

/** Register after the workspace and RBAC hooks, so a replay is never served to a caller they refuse. */
export function registerCommandIdempotency(app: FastifyInstance): void {
  // The business context is kept with the claim: the receipt is row-level secured,
  // and onResponse runs after the request's context may have ended.
  const owned = new WeakMap<FastifyRequest, { id: string; completed: boolean; context: WorkspaceContext }>()

  app.addHook('preHandler', async (request, reply) => {
    const scope = commandScope(request.method, request.routeOptions.url ?? '')
    if (!scope) return
    const header = request.headers['idempotency-key']
    if (header !== undefined && (typeof header !== 'string' || !header.trim())) {
      return reply.code(400).send({ error: 'Idempotency-Key must be a non-empty string.' })
    }
    // The workspace hook runs first and always sets a business (the legacy one when
    // profiles are off). A route outside it has no receipt to claim.
    const context = workspaceContext()
    if (!context) return
    const key = typeof header === 'string' ? header : scope === 'wizard-submit' ? await wizardFallbackKey(request) : null
    if (!key) return

    const actorUserId = context.actorUserId ?? null
    // An API-key caller is part of the fingerprint too: two keys of one business sending the same Idempotency-Key get a
    // mismatch, never the other key's stored answer (a person's fingerprint is unchanged: no apiKeyId field).
    const fingerprint = canonical({ params: request.params, query: request.query, body: request.body, actorUserId, ...(context.apiKeyId ? { apiKeyId: context.apiKeyId } : {}) })
    const claim = await claimReceipt(scope, sha256(key), sha256(JSON.stringify(fingerprint)), actorUserId)
    switch (claim.kind) {
      case 'owner':
        owned.set(request, { id: claim.id, completed: false, context })
        return
      case 'replay':
        return reply.code(claim.httpStatus).send(claim.response)
      case 'mismatch':
        return reply.code(422).send({ error: 'This Idempotency-Key was already used for a different request.' })
      case 'running':
        return reply.code(409).header('retry-after', '1')
          .send({ error: 'The same request is still running. Wait for its result before sending it again.' })
    }
  })

  // Objects only: every command above answers with a JSON object. A string or
  // buffer response is not stored; onResponse releases its key instead.
  app.addHook('preSerialization', async (request, reply, payload) => {
    const receipt = owned.get(request)
    if (!receipt || !storesResponse(reply.statusCode, payload)) return payload
    try {
      const stored = await withWorkspace(receipt.context, () => prisma.commandReceipt.updateMany({
        where: { id: receipt.id, status: 'pending' },
        data: { status: 'completed', httpStatus: reply.statusCode, response: JSON.parse(JSON.stringify(payload)) },
      }))
      receipt.completed = stored.count === 1
    } catch (error) {
      // The command already ran; its caller still gets the real response. The
      // pending receipt refuses duplicates until the window closes.
      logger.error('[command-idempotency] could not store a command response', {
        receiptId: receipt.id, error: error instanceof Error ? error.message : String(error),
      })
    }
    return payload
  })

  app.addHook('onResponse', async request => {
    const receipt = owned.get(request)
    if (!receipt || receipt.completed) return
    owned.delete(request)
    await withWorkspace(receipt.context, () => prisma.commandReceipt.deleteMany({ where: { id: receipt.id, status: 'pending' } })).catch(error => {
      logger.error('[command-idempotency] could not release a command key', {
        receiptId: receipt.id, error: error instanceof Error ? error.message : String(error),
      })
    })
  })
}
