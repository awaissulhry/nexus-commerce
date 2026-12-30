/**
 * ACP.1 — capability/tool registry. Aggregates the per-domain tool files
 * into one lookup. Types live in tool-types.ts (avoids an import cycle
 * between the registry and the tool files).
 */

import type { AgentTool } from './tool-types.js'
import { READ_TOOLS } from './tools/read.tools.js'
import { ANALYTICS_TOOLS } from './tools/analytics.tools.js'
import { DRAFT_TOOLS } from './tools/draft.tools.js'
import { MUTATE_TOOLS } from './tools/mutate.tools.js'
import { ADS_PROPOSE_TOOLS } from './tools/ads-propose.tools.js'
import { ADS_READ_TOOLS } from './tools/ads-read.tools.js'
import { ADS_RECOMMENDATION_TOOLS } from './tools/ads-recommendations-apply.tools.js'
import { ADS_CHANGE_TOOLS } from './tools/ads-change.tools.js'
import { ADS_TARGET_ACOS_TOOLS } from './tools/ads-target-acos.tools.js'
import { ADS_STRATEGY_TOOLS } from './tools/ads-strategy.tools.js'
import { ADS_BID_BRAIN_TOOLS } from './tools/ads-bid-brain.tools.js'
import { ADS_BID_BRAIN_ENROLLMENT_TOOLS } from './tools/ads-bid-brain-enrollment.tools.js'
import { ADS_BRAIN_TOOLS } from './tools/ads-brain.tools.js'
import { ADS_WASTE_TOOLS } from './tools/ads-waste.tools.js'
import { ADS_BRAIN_HARVEST_TOOLS } from './tools/ads-brain-harvest.tools.js'
// Keyword Harvest page (lane HCORE) — the one harvest change set (apply-harvest), the page's and Claude's alike.
import { HARVEST_ENGINE_TOOLS } from '../advertising/harvest/tool.js'
// Keyword Harvest page (lane HMCP) — the page's reads (candidates, destinations, history) and its skip, on the same engine.
import { ADS_HARVEST_TOOLS } from './tools/ads-harvest.tools.js'
import { ADS_HARVEST_RULE_TOOLS } from './tools/ads-harvest-rules.tools.js'
import { ADS_BRAIN_KILL_TOOLS } from './tools/ads-brain-kill.tools.js'
import { ADS_BRAIN_RETIRE_TOOLS } from './tools/ads-brain-retire.tools.js'
import { ADS_PLAYBOOK_TOOLS } from './tools/ads-playbook.tools.js'
import { ADS_MANAGER_TOOLS } from './tools/ads-manager.tools.js'
import { ADS_CREATE_TOOLS } from './tools/ads-create.tools.js'
import { ADS_PLAYBOOK_APPLY_TOOLS } from './tools/ads-playbook-apply.tools.js'
import { ADS_SP_WIZARD_TOOLS } from './tools/ads-sp-wizard.tools.js'
import { ADS_REPLICATE_TOOLS } from './tools/ads-replicate.tools.js'
import { ADS_AI_GOAL_TOOLS } from './tools/ads-ai-goal.tools.js'
import { ADS_STATUS_TOOLS } from './tools/ads-status.tools.js'
// ADS AUTONOMY W4-7 — budgets: the monthly plan, schedules, pools, baselines, and their read.
import { ADS_BUDGET_PLAN_TOOLS } from './tools/ads-budget-plan.tools.js'
import { ADS_BUDGET_SCHEDULE_TOOLS } from './tools/ads-budget-schedule.tools.js'
import { ADS_BUDGET_POOL_TOOLS } from './tools/ads-budget-pool.tools.js'
import { ADS_BUDGET_READ_TOOLS } from './tools/ads-budget-read.tools.js'
import { ADS_STOCK_TOOLS } from './tools/ads-stock.tools.js'
import { ADS_PORTFOLIO_TOOLS } from './tools/ads-portfolio.tools.js'
import { ADS_CAMPAIGN_SETTINGS_TOOLS } from './tools/ads-campaign-settings.tools.js'
import { ADS_HOURLY_PLAN_TOOLS } from './tools/ads-hourly-plan.tools.js'
import { ADS_TARGET_TOOLS } from './tools/ads-targets.tools.js'
import { ADS_NEGATIVE_TOOLS } from './tools/ads-negatives.tools.js'
import { ADS_AD_GROUP_TOOLS } from './tools/ads-ad-groups.tools.js'
import { ADS_SD_CREATIVE_TOOLS } from './tools/ads-sd-creatives.tools.js'
import { ADS_SD_TOOLS } from './tools/ads-sd.tools.js'
import { ADS_QUEUED_WRITE_TOOLS } from './tools/ads-queued-write.tools.js'
import { ADS_AUTO_UNDO_TOOLS } from './tools/ads-auto-undo.tools.js'
// One brain AB-13 — the brain's painted hourly plan, applied only after a person's approval.
import { ADS_BRAIN_HOURS_TOOLS } from './tools/ads-brain-hours.tools.js'
// One brain — the Owner's control of a product's brain (enroll, levels, locks, exclusions, values, leave).
import { ADS_BRAIN_CONTROL_TOOLS } from './tools/ads-brain-control.tools.js'
import { EBAY_AD_TOOLS } from './tools/ebay-ads.tools.js'
import { GOOGLE_ADS_CHANGE_TOOLS } from './tools/google-ads-change.tools.js'
import { GOOGLE_ADS_GOALS_AUDIENCES_TOOLS } from './tools/google-ads-goals-audiences.tools.js'
import { GOOGLE_ADS_PMAX_TOOLS } from './tools/google-ads-pmax.tools.js'
import { GOOGLE_ADS_EXCLUSIONS_TOOLS } from './tools/google-ads-exclusions.tools.js'
import { GOOGLE_ADS_ACCOUNT_TOOLS } from './tools/google-ads-account.tools.js'
import { GOOGLE_ADS_MERCHANT_TOOLS } from './tools/google-ads-merchant.tools.js'
import { GOOGLE_ADS_EXPERIMENT_TOOLS } from './tools/google-ads-experiments.tools.js'
import { GOOGLE_ADS_CONVERSIONS_TOOLS } from './tools/google-ads-conversions.tools.js'
import { GOOGLE_ADS_EDIT_TOOLS } from './tools/google-ads-edit.tools.js'
import { GOOGLE_ADS_ASSETS_ALL_TOOLS } from './tools/google-ads-assets-all.tools.js'
import { GOOGLE_ADS_CAMPAIGN_TYPES_TOOLS } from './tools/google-ads-campaign-types.tools.js'
import { GOOGLE_ADS_AUDIENCES_TOOLS } from './tools/google-ads-audiences.tools.js'
import { GOOGLE_ADS_LABELS_TOOLS } from './tools/google-ads-labels.tools.js'
import { GOOGLE_ADS_RECOMMENDATIONS_TOOLS } from './tools/google-ads-recommendations.tools.js'
import { GOOGLE_ADS_STRATEGY_TOOLS } from './tools/google-ads-strategies.tools.js'
import { GOOGLE_ADS_PRODUCT_GROUPS_TOOLS } from './tools/google-ads-product-groups.tools.js'
import { GOOGLE_ADS_SHOPPING_TOOLS } from './tools/google-ads-shopping.tools.js'
import { GOOGLE_ADS_ADS_ASSETS_TOOLS } from './tools/google-ads-ads-assets.tools.js'
import { GOOGLE_ADS_KEYWORDS_TOOLS } from './tools/google-ads-keywords.tools.js'
import { GOOGLE_ADS_LIVE_TOOLS } from './tools/google-ads-live.tools.js'
import { GOOGLE_ADS_CAMPAIGN_TOOLS } from './tools/google-ads-campaigns.tools.js'
import { GOOGLE_ADS_BUILD_TOOLS } from './tools/google-ads-build.tools.js'
// Meta ads step 1 (2026-10-20): the Meta connection, read only.
import { META_ADS_CONNECTION_TOOLS } from './tools/meta-ads-connection.tools.js'
// Meta ads step 2 (2026-10-20): the ad accounts, the stored daily read, the live reads and the catch-all GET.
import { META_ADS_READ_TOOLS } from './tools/meta-ads-read.tools.js'
import { META_ADS_STATUS_TOOLS } from './tools/meta-ads-status.tools.js'
// Meta ads step 9 (2026-10-21): targeting search and checks (read only).
import { META_ADS_TARGETING_TOOLS } from './tools/meta-ads-targeting.tools.js'
// Meta ads step 6 (2026-10-21): campaigns, ad sets, ads, creatives, labels and value rules in detail (read only).
import { META_ADS_OBJECTS_TOOLS } from './tools/meta-ads-objects.tools.js'
import { META_ADS_MEDIA_TOOLS } from './tools/meta-ads-media.tools.js'
// Meta ads step 16 (2026-10-21): partnership content, research, brand safety, webhooks (read only).
import { META_ADS_PARTNERS_TOOLS } from './tools/meta-ads-partners.tools.js'
import { META_ADS_SAFETY_TOOLS } from './tools/meta-ads-safety.tools.js'
// Meta ads step 8 (2026-10-21): the opportunity score and recommendations, tests and studies, Meta's rules (read only).
import { META_ADS_OPTIMIZE_TOOLS } from './tools/meta-ads-optimize.tools.js'
// Meta ads step 14 (2026-10-21): lead forms, leads and comments (read only; leads and comments are Claude's door only).
import { META_ADS_ENGAGEMENT_TOOLS } from './tools/meta-ads-engagement.tools.js'
import { META_ADS_CATALOG_TOOLS } from './tools/meta-ads-catalog.tools.js'
import { META_ADS_ACCOUNT_TOOLS } from './tools/meta-ads-account.tools.js'
import { META_ADS_HEALTH_TOOLS } from './tools/meta-ads-health.tools.js'
// Meta ads step 11 (2026-10-21): audiences and datasets (pixels), read only.
import { META_ADS_AUDIENCES_TOOLS } from './tools/meta-ads-audiences.tools.js'
import { META_ADS_DATASETS_TOOLS } from './tools/meta-ads-datasets.tools.js'
import { META_ADS_CAMPAIGN_SETTINGS_TOOLS } from './tools/meta-ads-campaign-settings.tools.js'
import { META_ADS_CREATE_TOOLS } from './tools/meta-ads-create.tools.js'
import { META_ADS_REMOVE_TOOLS } from './tools/meta-ads-remove.tools.js'
import { META_ADS_LABELS_RULES_TOOLS } from './tools/meta-ads-labels-rules.tools.js'
// Meta ads step 28 (2026-10-21): apply recommendations; make, change and end experiments.
import { META_ADS_OPTIMIZE_CHANGES_TOOLS } from './tools/meta-ads-optimize-changes.tools.js'
import { META_ADS_COMMERCE_TOOLS } from './tools/meta-ads-commerce.tools.js'
import { META_ADS_MEDIA_UPLOAD_TOOLS } from './tools/meta-ads-media-upload.tools.js'
// Meta ads step 25 (2026-10-21): creatives (create-meta-creative, set-meta-creative).
import { META_ADS_CREATIVES_TOOLS } from './tools/meta-ads-creatives.tools.js'
// Meta ads step 29 (2026-10-21): Meta's automated rules.
import { META_ADS_RULES_TOOLS } from './tools/meta-ads-rules.tools.js'
// Meta ads step 7 (2026-10-21): insights at every level, background report runs, saved and partner reports (read only).
import { META_ADS_INSIGHTS_TOOLS } from './tools/meta-ads-insights.tools.js'
// Meta ads step 39 (2026-10-21): brand safety — set-meta-brand-safety, set-meta-block-list, remove-meta-block-list.
import { META_ADS_BRAND_SAFETY_TOOLS } from './tools/meta-ads-brand-safety.tools.js'
// Meta ads step 31 (2026-10-21): audiences — create, change, people (opt-outs out; D8), sharing, delete.
import { META_ADS_AUDIENCE_CHANGES_TOOLS } from './tools/meta-ads-audience-changes.tools.js'
// Meta ads step 36 (2026-10-21): lead forms and test leads (changes made as the chosen Page).
import { META_ADS_LEAD_FORMS_TOOLS } from './tools/meta-ads-lead-forms.tools.js'
// Meta ads step 26 (2026-10-21): boosts of existing posts and partnership access (create-meta-boost, set-meta-partnership-access).
import { META_ADS_BOOSTS_TOOLS } from './tools/meta-ads-boosts.tools.js'
// Meta ads step 27 (2026-10-21): ads (create-meta-ad, set-meta-ad).
import { META_ADS_ADS_TOOLS } from './tools/meta-ads-ads.tools.js'
// Meta ads step 32 (2026-10-21): datasets and custom conversions (changes).
import { META_ADS_SIGNALS_TOOLS } from './tools/meta-ads-signals.tools.js'
import { META_ADS_WEBHOOKS_TOOLS } from './tools/meta-ads-webhooks.tools.js'
// Meta ads step 20 (2026-10-21): targeting, placements, account controls — set-meta-targeting, set-meta-placements, set-meta-account-controls.
import { META_ADS_TARGETING_CHANGE_TOOLS } from './tools/meta-ads-targeting-change.tools.js'
import { META_ADS_EVENTS_TOOLS } from './tools/meta-ads-events.tools.js'
import { META_ADS_CATALOG_ADMIN_TOOLS } from './tools/meta-ads-catalog-admin.tools.js'
// Meta ads step 40 (2026-10-21): the ad account's own settings, its spending limit, its insights features.
import { META_ADS_ACCOUNT_SETTINGS_TOOLS } from './tools/meta-ads-account-settings.tools.js'
// Meta ads step 27b (2026-10-21): Instant Experiences of the chosen Page (changes made as the Page).
import { META_ADS_INSTANT_EXPERIENCE_TOOLS } from './tools/meta-ads-instant-experiences.tools.js'
// Meta ads step 37 (2026-10-21): comments and moderation (Facebook and Instagram as the chosen Page, Threads ads).
import { META_ADS_COMMENTS_TOOLS } from './tools/meta-ads-comments.tools.js'
// Meta ads step 15 (2026-10-25): conversations, message templates, messaging setup (read only; conversations are Claude's door only).
import { META_ADS_MESSAGING_TOOLS } from './tools/meta-ads-messaging.tools.js'
// Meta ads step 4 (2026-10-25): the business portfolio — itself, its people, assets and partners (read only).
import { META_ADS_BUSINESS_TOOLS } from './tools/meta-ads-business.tools.js'
// Meta ads step 24 (2026-10-25): organic posts of the chosen Page and Instagram account (changes made as the Page).
import { META_ADS_POSTS_TOOLS } from './tools/meta-ads-posts.tools.js'
// Meta ads step 41 (2026-10-25): people and partner access of the chosen ad account, Page and Instagram account.
import { META_ADS_ACCESS_TOOLS } from './tools/meta-ads-access.tools.js'
// Meta ads step 35 — catalog items, feeds, Instagram product tags.
import { META_ADS_CATALOG_ITEMS_TOOLS } from './tools/meta-ads-catalog-items.tools.js'
// Meta ads step 38 (2026-10-26): messages, inbox labels, templates, messaging setup (changes made as the chosen Page; WhatsApp).
import { META_ADS_MESSAGING_CHANGE_TOOLS } from './tools/meta-ads-messaging-changes.tools.js'
// Meta ads step 42 (2026-10-26): the business portfolio's admin acts as the Owner's steps in Meta's screens (D1: read only).
import { META_ADS_BUSINESS_ADMIN_TOOLS } from './tools/meta-ads-business-admin.tools.js'
// Meta ads step 43 (2026-10-26): business assets and invoice groups as the Owner's steps in Meta's screens (D1: read only), and
// the one change Nexus's own token may make (backed accounts).
import { META_ADS_BUSINESS_ASSETS_TOOLS } from './tools/meta-ads-business-assets.tools.js'
import { META_ADS_BUSINESS_ASSET_CHANGE_TOOLS } from './tools/meta-ads-business-assets-changes.tools.js'
import { BUYER_CHAT_TOOLS } from './tools/buyer-chats.tools.js'
import { BUYER_ANSWER_TOOLS } from './tools/buyer-answer.tools.js'
import { CHAT_WORK_TOOLS } from './tools/chat-work.tools.js'
import { AUTOMATIC_MESSAGE_TOOLS } from './tools/automatic-message.tools.js'
import { REVIEW_REQUEST_TOOLS } from './tools/review-request.tools.js'
import { SHOP_SEND_TOOLS } from './tools/shop-send.tools.js'
import { PRICE_SALE_TOOLS } from './tools/price-sale.tools.js'
import { SHOP_DISCOUNT_TOOLS } from './tools/shop-discount.tools.js'
import { SHOP_COLLECTION_TOOLS } from './tools/shop-collection.tools.js'
import { ORDER_ADDRESS_TOOLS } from './tools/order-address.tools.js'
import { APPROVAL_TOOLS } from './tools/approval.tools.js'
import { CHANNEL_TOOLS } from './tools/channel.tools.js'
import { BULK_TOOLS } from './tools/bulk.tools.js'
import { CONTROL_TOOLS } from './tools/control.tools.js'
import { ACTIVITY_TOOLS } from './tools/activity.tools.js'
import { AUTOMATION_READ_TOOLS } from './tools/automation-read.tools.js'
import { ORDER_READ_TOOLS } from './tools/order-read.tools.js'
import { FULFILMENT_TOOLS } from './tools/fulfilment.tools.js'
import { ORDER_CARE_TOOLS } from './tools/order-care.tools.js'
import { STOCK_READ_TOOLS } from './tools/stock-read.tools.js'
import { SUPPLY_READ_TOOLS } from './tools/supply-read.tools.js'
import { PRICING_READ_TOOLS } from './tools/pricing-read.tools.js'
import { CONTENT_TOOLS } from './tools/content.tools.js'
import { CONTENT_CHANGE_TOOLS } from './tools/content-change.tools.js'
import { IDENTITY_TOOLS } from './tools/identity.tools.js'
import { IDENTITY_FIX_TOOLS } from './tools/identity-fix.tools.js'
import { IDENTITY_MERGE_TOOLS } from './tools/identity-merge.tools.js'
import { LISTING_READ_TOOLS } from './tools/listing-read.tools.js'
import { PUBLISH_TOOLS } from './tools/publish.tools.js'
import { LISTING_CREATE_TOOLS } from './tools/listing-create.tools.js'
import { PLATFORM_BUSINESS_TOOLS } from './tools/platform-business.tools.js'
import { CATALOG_STRUCTURE_TOOLS } from './tools/catalog-structure.tools.js'
import { PLATFORM_LIBRARY_TOOLS } from './tools/platform-library.tools.js'
import { REPORT_TOOLS } from './tools/reports.tools.js'
import { PLATFORM_ACTIVITY_TOOLS } from './tools/platform-activity.tools.js'
import { PLATFORM_HEALTH_TOOLS } from './tools/platform-health.tools.js'
import { SALES_RANK_TOOLS } from './tools/sales-rank.tools.js'
import { ORGANIZE_CATALOG_TOOLS } from './tools/organize-catalog.tools.js'
import { ORGANIZE_PLATFORM_TOOLS } from './tools/organize-platform.tools.js'
import { STRUCTURE_CHANGE_TOOLS } from './tools/structure-change.tools.js'
import { MAPPING_CHANGE_TOOLS } from './tools/mapping-change.tools.js'
import { BUSINESS_SETTINGS_TOOLS } from './tools/business-settings.tools.js'
import { AUTOMATION_CHANGE_TOOLS } from './tools/automation-change.tools.js'
import { ADS_ENGINE_SETTINGS_TOOLS } from './tools/ads-engine-settings.tools.js'
import { ORDER_DESK_TOOLS } from './tools/order-desk.tools.js'
import { SHIPPING_TOOLS } from './tools/shipping.tools.js'
import { ORDER_ACTION_TOOLS } from './tools/order-actions.tools.js'
import { ORDER_SIZE_TOOLS } from './tools/order-size.tools.js'
import { RETURN_TOOLS } from './tools/return.tools.js'
import { REVIEW_ACTION_TOOLS } from './tools/review-actions.tools.js'
import { REVIEW_TIMING_TEST_TOOLS } from './tools/review-timing-tests.tools.js'
import { FISCAL_TOOLS } from './tools/fiscal.tools.js'
import { STOCK_CHANGE_TOOLS } from './tools/stock.tools.js'
import { STOCK_SYNC_TOOLS } from './tools/stock-sync.tools.js'
import { PRICING_CHANGE_TOOLS } from './tools/pricing.tools.js'
import { PRICE_CHANGE_TOOLS } from './tools/price-change.tools.js'
import { SUPPLY_CHANGE_TOOLS } from './tools/supply.tools.js'
import { FBA_INBOUND_TOOLS } from './tools/fba-inbound.tools.js'
import { OUTBOUND_READ_TOOLS } from './tools/outbound-read.tools.js'
import { SUPPLY_STOCK_READ_TOOLS } from './tools/supply-stock-read.tools.js'
import { FBA_READ_TOOLS } from './tools/fba-read.tools.js'
import { FBA_CHANGE_TOOLS } from './tools/fba-change.tools.js'
import { OWN_ORDER_CHANGE_TOOLS } from './tools/own-order-change.tools.js'
import { STOCK_ORDER_CHANGE_TOOLS } from './tools/stock-order-change.tools.js'
import { REORDER_CHANGE_TOOLS } from './tools/reorder-change.tools.js'
import { CARRIER_CHANGE_TOOLS } from './tools/carrier-change.tools.js'
import { FBA_AMAZON_TOOLS } from './tools/fba-amazon.tools.js'
import { CHANNEL_CONTENT_TOOLS } from './tools/channel-content.tools.js'
import { LISTING_STOCK_TOOLS } from './tools/listing-stock.tools.js'
import { LISTING_CLOSE_TOOLS } from './tools/listing-close.tools.js'
import { LISTING_LIFECYCLE_TOOLS } from './tools/listing-lifecycle.tools.js'
import { PHOTO_TOOLS } from './tools/photos.tools.js'
import { DATA_TRANSFER_TOOLS } from './tools/data-transfer.tools.js'
import { EBAY_CATEGORY_TOOLS } from './tools/ebay-category.tools.js'
import { APLUS_READ_TOOLS } from './tools/aplus-read.tools.js'
import { APLUS_CHANGE_TOOLS } from './tools/aplus-change.tools.js'
import { ADS_SD_OPTIMIZATION_RULE_TOOLS } from './tools/ads-sd-optimization-rules.tools.js'
import { ADS_SD_BUDGET_RULE_TOOLS } from './tools/ads-sd-budget-rules.tools.js'
import { ADS_SD_FORECAST_TOOLS } from './tools/ads-sd-forecast.tools.js'
import { ADS_SD_BRAND_SAFETY_TOOLS } from './tools/ads-sd-brand-safety.tools.js'

export type {
  RiskTier,
  ToolContext,
  ToolResult,
  AgentTool,
} from './tool-types.js'

const ALL: AgentTool[] = [
  ...READ_TOOLS,
  // MCP full control 07 — order, fulfilment, return, customer and review reads (buyer data masked).
  ...ORDER_READ_TOOLS,
  ...FULFILMENT_TOOLS,
  ...ORDER_CARE_TOOLS,
  // MCP full control 07 O7+ — the order desk's changes.
  ...ORDER_DESK_TOOLS,
  ...SHIPPING_TOOLS,
  ...ORDER_ACTION_TOOLS,
  ...ORDER_SIZE_TOOLS,
  ...RETURN_TOOLS,
  ...REVIEW_ACTION_TOOLS,
  // Reviews PR J — start a timing test or A/B split; apply its winner (each approved by a person).
  ...REVIEW_TIMING_TEST_TOOLS,
  ...FISCAL_TOOLS,
  ...ANALYTICS_TOOLS,
  ...DRAFT_TOOLS,
  ...MUTATE_TOOLS,
  // NAF.C — preview-only ads propose tools (no execute until Phase F).
  ...ADS_PROPOSE_TOOLS,
  // MCP full control A2 — advertising reads: overview, campaigns, targets, search terms, change log, recommendations.
  ...ADS_READ_TOOLS,
  // Ads autonomy W3-1 — the engines' recommendations carried out by id (one change plan), and muted by id.
  ...ADS_RECOMMENDATION_TOOLS,
  // MCP full control A6–A12 — Claude's further Amazon ad changes (undo first), each approved by a person.
  ...ADS_CHANGE_TOOLS,
  // Phase 3 T5 — campaign target ACoS (one target per market), Nexus only.
  ...ADS_TARGET_ACOS_TOOLS,
  // Ads autonomy W1-2/W1-3 — the Owner's ads strategy per market, category and product: read, and set (a raise is a person's, never a rule's).
  ...ADS_STRATEGY_TOOLS,
  // Bid brain BB-4 — what the shadow bid brain decides (why this bid, what-if for a target, the shadow vs actual diff), read.
  ...ADS_BID_BRAIN_TOOLS,
  // BB-6 — a campaign under the bid brain (LIVE with the approver's code), held, released, back to shadow or given back.
  ...ADS_BID_BRAIN_ENROLLMENT_TOOLS,
  // One brain AB-3 — the brain's map: who owns each lever of each campaign, the clashes and what is not set up, read.
  ...ADS_BRAIN_TOOLS,
  // Negative Targeting page (2026-10-11) — ad-waste: the page's reads (wasting rows, stopped, one row, history), same code.
  ...ADS_WASTE_TOOLS,
  ...ADS_BRAIN_HARVEST_TOOLS,
  ...HARVEST_ENGINE_TOOLS,
  ...ADS_HARVEST_TOOLS,
  ...ADS_HARVEST_RULE_TOOLS,
  // One brain AB-15 — the kill switch per lever: stop one lever of the brain for one product or every product.
  ...ADS_BRAIN_KILL_TOOLS,
  // One brain AB-20 — the duplicate writers of a product switched off once its brain runs every lever, and given back.
  ...ADS_BRAIN_RETIRE_TOOLS,
  // Ads playbook PB-2 — how a product's ads are built and run (templates, rows per market, category and product), read.
  ...ADS_PLAYBOOK_TOOLS,
  // Ads autonomy W4-1 — the daily Claude ads run reports itself (bell + one e-mail a day), and its history.
  ...ADS_MANAGER_TOOLS,
  ...ADS_CREATE_TOOLS,
  ...ADS_PLAYBOOK_APPLY_TOOLS,
  // Builders for Claude B-3 — a one-off campaign set built by the SP Super Wizard's own launch, born at the floor.
  ...ADS_SP_WIZARD_TOOLS,
  // Ads autonomy B-1 — copy a running structure onto another product with the Replicate Structure builder (born safe).
  ...ADS_REPLICATE_TOOLS,
  // Ads autonomy B-2 — an AI Advertising goal and its campaigns, through the AI Goal builder's own launch (born safe).
  ...ADS_AI_GOAL_TOOLS,
  // Ads autonomy AA-W2-12 — a real pause of Amazon ads, and switching back on what a Claude request paused.
  ...ADS_STATUS_TOOLS,
  ...ADS_BUDGET_PLAN_TOOLS,
  ...ADS_BUDGET_SCHEDULE_TOOLS,
  ...ADS_BUDGET_POOL_TOOLS,
  ...ADS_BUDGET_READ_TOOLS,
  // Ads autonomy W3-3 — stock-aware bids: which ad groups are short of stock; lower their bids, give them back (never FBA).
  ...ADS_STOCK_TOOLS,
  // Ads autonomy W4-3 — portfolios (read; create, rename, cap, archive) and campaign settings (portfolio, name, end
  // date, bidding strategy), through the Portfolios page's and the campaign Details tab's own services.
  ...ADS_PORTFOLIO_TOOLS,
  ...ADS_CAMPAIGN_SETTINGS_TOOLS,
  // Ads autonomy W4-1 — the Hourly Bids page's plans: read one week by week, and change ONE plan (paint, members, switch).
  ...ADS_HOURLY_PLAN_TOOLS,
  // Ads autonomy W4-5 — keywords and product or category targets, harvests and their destination; negatives in the list
  // form, and retiring any negative.
  ...ADS_TARGET_TOOLS,
  ...ADS_NEGATIVE_TOOLS,
  // Ads autonomy W4-6 — ad groups and product ads: read them, create one (born at the floor), add product ads, change one.
  ...ADS_AD_GROUP_TOOLS,
  // SD creatives (2026-10-20) — a Sponsored Display ad group's creative and the asset library, read live from Amazon;
  // a creative made or changed, or an asset uploaded, after a person's approval.
  ...ADS_SD_CREATIVE_TOOLS,
  // SD-AUD — Sponsored Display lookups read live from Amazon: audiences, categories, targeting and bid recommendations.
  ...ADS_SD_TOOLS,
  // Ads autonomy W3-2 — cancel an ad write Nexus queued and has not sent yet (a brake: nothing reaches Amazon).
  ...ADS_QUEUED_WRITE_TOOLS,
  // ADS AUTONOMY — auto-undo (A19): one undo of an automatic change it judged clearly worse, a person decides it.
  ...ADS_AUTO_UNDO_TOOLS,
  // One brain AB-13 — the week the brain painted for one hourly plan, saved as a new version once a person approves it.
  ...ADS_BRAIN_HOURS_TOOLS,
  // One brain — set-ads-brain: the Owner's control of a product's brain; a lever to AUTO needs the approver's code.
  ...ADS_BRAIN_CONTROL_TOOLS,
  ...EBAY_AD_TOOLS,
  // Google Ads changes (2026-10-15): the live read and the change tools (google-ads-kit.ts).
  ...GOOGLE_ADS_LIVE_TOOLS,
  ...GOOGLE_ADS_CHANGE_TOOLS,
  // Programme 2 G14a: custom conversion goals, custom segments, user lists and reusable audiences.
  ...GOOGLE_ADS_GOALS_AUDIENCES_TOOLS,
  // Programme 2 G12: Merchant Center — live read, product inputs, data sources and promotions (google-merchant-kit.ts).
  ...GOOGLE_ADS_MERCHANT_TOOLS,
  ...GOOGLE_ADS_CAMPAIGN_TYPES_TOOLS,
  // Programme 2 G10: Performance Max — build, copy and change (asset groups, assets, product trees, signals, exclusions,
  // brand assets, Google's automation) and customer acquisition.
  ...GOOGLE_ADS_PMAX_TOOLS,
  // G7 (2026-10-15): account and campaign exclusions, the account's negative keyword list, placement and brand lists.
  ...GOOGLE_ADS_EXCLUSIONS_TOOLS,
  // Programme 2 G8b: the account itself — settings, who may use it, its links and its billing.
  ...GOOGLE_ADS_ACCOUNT_TOOLS,
  // Programme 2 G6: assets of every type, linked at the account, campaigns and ad groups.
  ...GOOGLE_ADS_ASSETS_ALL_TOOLS,
  // G9 (2026-10-15): experiments and campaign drafts (schedule, end, promote, graduate) and their live read.
  ...GOOGLE_ADS_EXPERIMENT_TOOLS,
  // Programme 2 G8a: conversion actions, goals, value rules, Shopify sales sent to Google and their adjustments.
  ...GOOGLE_ADS_CONVERSIONS_TOOLS,
  ...GOOGLE_ADS_EDIT_TOOLS,
  // Programme 2 G2: audience segments and demographics of a campaign and its ad groups.
  ...GOOGLE_ADS_AUDIENCES_TOOLS,
  // G4 (2026-10-15): a Shopping campaign's inventory filter and Shopping settings.
  ...GOOGLE_ADS_SHOPPING_TOOLS,
  // G5 (2026-10-15): labels, Google's recommendations (apply / dismiss / auto-apply) and portfolio bid strategies.
  ...GOOGLE_ADS_LABELS_TOOLS,
  ...GOOGLE_ADS_RECOMMENDATIONS_TOOLS,
  ...GOOGLE_ADS_STRATEGY_TOOLS,
  ...GOOGLE_ADS_CAMPAIGN_TOOLS,
  ...GOOGLE_ADS_PRODUCT_GROUPS_TOOLS,
  ...GOOGLE_ADS_ADS_ASSETS_TOOLS,
  // PR 6: build, copy and check a whole structure in one request.
  ...GOOGLE_ADS_BUILD_TOOLS,
  // Google Ads changes PR 3 (2026-10-15): ad groups, keywords and negative keywords of a campaign.
  ...GOOGLE_ADS_KEYWORDS_TOOLS,
  // Meta ads step 1 (2026-10-20): meta-connection — the connection, its token health and its picks (read only).
  ...META_ADS_CONNECTION_TOOLS,
  // Meta ads step 2 (2026-10-20): meta-ad-accounts, meta-ads-overview, meta-ads-live, meta-ads-graph-read (read only).
  ...META_ADS_READ_TOOLS,
  // Meta ads step 17 (2026-10-21): the write base's first change — set-meta-status (pause, switch on, archive).
  ...META_ADS_STATUS_TOOLS,
  // Meta ads step 9 (2026-10-21): meta-targeting-search, meta-targeting-check (read only).
  ...META_ADS_TARGETING_TOOLS,
  // Meta ads step 6 (2026-10-21): meta-campaigns, meta-ad-sets, meta-ad-details, meta-labels, meta-value-rules (read only).
  ...META_ADS_OBJECTS_TOOLS,
  // Meta ads step 10 (2026-10-21): meta-media-library, meta-page-posts, meta-instagram-media, meta-ad-preview,
  // meta-instant-experiences (read only).
  ...META_ADS_MEDIA_TOOLS,
  // Meta ads step 16 (2026-10-21): meta-partnership-content, meta-ad-library, meta-brand-safety, meta-webhooks (read only).
  ...META_ADS_PARTNERS_TOOLS,
  ...META_ADS_SAFETY_TOOLS,
  // Meta ads step 8 (2026-10-21): meta-recommendations, meta-experiments, meta-ad-rules (read only).
  ...META_ADS_OPTIMIZE_TOOLS,
  // Meta ads step 14 (2026-10-21): meta-lead-forms, meta-leads, meta-comments (read only).
  ...META_ADS_ENGAGEMENT_TOOLS,
  // Meta ads step 12 (2026-10-21): meta-catalogs, meta-catalog-items, meta-catalog-feeds, meta-catalog-health (read only).
  ...META_ADS_CATALOG_TOOLS,
  // Meta ads step 3 (2026-10-21): meta-ad-account, meta-billing, meta-account-access (read only).
  ...META_ADS_ACCOUNT_TOOLS,
  // Meta ads step 5 (2026-10-21): meta-account-health, meta-activity-log (read only).
  ...META_ADS_HEALTH_TOOLS,
  // Meta ads step 11 (2026-10-21): meta-audiences, meta-datasets (read only; datasets view sources = the D2 check).
  ...META_ADS_AUDIENCES_TOOLS,
  ...META_ADS_DATASETS_TOOLS,
  // Meta ads step 18 (2026-10-21): set-meta-campaign, set-meta-ad-set, set-meta-budget-schedule (settings, budgets, bids).
  ...META_ADS_CAMPAIGN_SETTINGS_TOOLS,
  // Meta ads step 19 (2026-10-21): create-meta-campaign, create-meta-ad-set, copy-meta-ads (born PAUSED; undo deletes what they made).
  ...META_ADS_CREATE_TOOLS,
  // Meta ads step 22 (2026-10-21): remove-meta-ads-items (delete for good, on the person's explicit ask only; no undo).
  ...META_ADS_REMOVE_TOOLS,
  // Meta ads step 21 (2026-10-21): set-meta-labels, set-meta-value-rules, create-meta-reach-frequency (a booking SPENDS MONEY).
  ...META_ADS_LABELS_RULES_TOOLS,
  // Meta ads step 28 (2026-10-21): apply-meta-recommendations, create-meta-experiment, set-meta-experiment, end-meta-experiment.
  ...META_ADS_OPTIMIZE_CHANGES_TOOLS,
  // Meta ads step 13 (2026-10-21): meta-product-sets, meta-commerce, meta-instagram-product-tags (read only).
  ...META_ADS_COMMERCE_TOOLS,
  // Meta ads step 23 (2026-10-21): create-meta-media — images, videos and folders into the chosen ad account, and the undo.
  ...META_ADS_MEDIA_UPLOAD_TOOLS,
  // Meta ads step 25 (2026-10-21): create-meta-creative (every format, silent features off) and set-meta-creative.
  ...META_ADS_CREATIVES_TOOLS,
  // Meta ads step 29 (2026-10-21): set-meta-ad-rule (make, change, switch, run Meta's rules), remove-meta-ad-rule.
  ...META_ADS_RULES_TOOLS,
  // Meta ads step 7 (2026-10-21): meta-ads-numbers, meta-ads-report, meta-ads-saved-reports (read only).
  ...META_ADS_INSIGHTS_TOOLS,
  // Meta ads step 39 (2026-10-21): set-meta-brand-safety, set-meta-block-list, remove-meta-block-list.
  ...META_ADS_BRAND_SAFETY_TOOLS,
  // Meta ads step 31 (2026-10-21): create-meta-audience, set-meta-audience, set-meta-audience-members,
  // set-meta-audience-sharing, remove-meta-audience.
  ...META_ADS_AUDIENCE_CHANGES_TOOLS,
  // Meta ads step 36 (2026-10-21): create-meta-lead-form, set-meta-lead-form (lead forms and test leads, as the Page).
  ...META_ADS_LEAD_FORMS_TOOLS,
  // Meta ads step 26 (2026-10-21): create-meta-boost (an existing post as a creative, partnership ads) and
  // set-meta-partnership-access (the chosen Instagram account's partnership side).
  ...META_ADS_BOOSTS_TOOLS,
  // Meta ads step 27 (2026-10-21): create-meta-ad (born PAUSED, Meta's check with its integrity review) and set-meta-ad.
  ...META_ADS_ADS_TOOLS,
  // Meta ads step 32 (2026-10-21): create-meta-dataset, set-meta-dataset, set-meta-dataset-access, set-meta-custom-conversion,
  // remove-meta-signal-items.
  ...META_ADS_SIGNALS_TOOLS,
  // Meta ads step 30 part 2 (2026-10-21): set-meta-webhooks, set-meta-alert-subscription, remove-meta-alert-subscription.
  ...META_ADS_WEBHOOKS_TOOLS,
  // Meta ads step 20 (2026-10-21): set-meta-targeting, set-meta-placements, set-meta-account-controls.
  ...META_ADS_TARGETING_CHANGE_TOOLS,
  // Meta ads step 33 (2026-10-21): upload-meta-events (Conversions API; off by default per business, D2).
  ...META_ADS_EVENTS_TOOLS,
  // Meta ads step 34 (2026-10-21): create-meta-catalog, set-meta-catalog, set-meta-catalog-access, set-meta-product-set,
  // remove-meta-catalog-items (catalog admin and product sets; D7: no item field; deletes on explicit ask only).
  ...META_ADS_CATALOG_ADMIN_TOOLS,
  // Meta ads step 40 (2026-10-21): set-meta-account-settings, set-meta-spend-cap (a raise, removal or reset SPENDS MONEY),
  // set-meta-insights-features (one-way).
  ...META_ADS_ACCOUNT_SETTINGS_TOOLS,
  // Meta ads step 27b (2026-10-21): create-meta-instant-experience (parts + the experience, UNPUBLISHED; undo hides it) and
  // set-meta-instant-experience (edit while unpublished, publish one way, hide / show again) — as the chosen Page.
  ...META_ADS_INSTANT_EXPERIENCE_TOOLS,
  // Meta ads step 37 (2026-10-21): set-meta-comments (hide, delete, reply, edit, like, block, comments off, mention replies).
  ...META_ADS_COMMENTS_TOOLS,
  // Meta ads step 15 (2026-10-25): meta-conversations, meta-message-templates, meta-messaging-setup (read only).
  ...META_ADS_MESSAGING_TOOLS,
  // Meta ads step 4 (2026-10-25): meta-business, meta-business-people, meta-business-assets, meta-business-partners (read only).
  ...META_ADS_BUSINESS_TOOLS,
  // Meta ads step 24 (2026-10-25): create-meta-page-post, set-meta-page-post, remove-meta-page-post, create-meta-instagram-post
  // (organic posts of the chosen Page and Instagram account, as the Page; nothing spends).
  ...META_ADS_POSTS_TOOLS,
  // Meta ads step 41 (2026-10-25): set-meta-user-access, set-meta-partner-access (never the last admin, never Nexus's own
  // system user, only people and partners named; Meta needs the Full access tier).
  ...META_ADS_ACCESS_TOOLS,
  // Meta ads step 35 (2026-10-25): set-meta-catalog-items, set-meta-catalog-feed, set-meta-instagram-product-tags (D7: items
  // only where Nexus may write them; on a Shopify catalog only the D7 labels, by an update-only file).
  ...META_ADS_CATALOG_ITEMS_TOOLS,
  // Meta ads step 38 (2026-10-26): create-meta-message (gated as send-customer-message: a message cannot be recalled),
  // set-meta-conversation-labels, set-meta-message-templates, set-meta-messaging-setup.
  ...META_ADS_MESSAGING_CHANGE_TOOLS,
  // Meta ads step 42 (2026-10-26): set-meta-business-settings, set-meta-business-people, create-meta-system-user — D1: the
  // Owner makes these admin acts in Meta's screens; read only: the exact steps and the result read again, nothing sent to Meta.
  ...META_ADS_BUSINESS_ADMIN_TOOLS,
  // Meta ads step 43 (2026-10-26): set-meta-business-assets, remove-meta-business-asset, create-meta-ad-account, create-meta-appeal,
  // set-meta-billing — D1: read only, the Owner makes them in Meta's screens; create-meta-backed-account — a change a person approves.
  ...META_ADS_BUSINESS_ASSETS_TOOLS,
  ...META_ADS_BUSINESS_ASSET_CHANGE_TOOLS,
  // Messages for Claude (29 December 2026): read the chats, answer in them, work with them, the automatic messages, review requests.
  ...BUYER_CHAT_TOOLS,
  ...BUYER_ANSWER_TOOLS,
  ...CHAT_WORK_TOOLS,
  ...AUTOMATIC_MESSAGE_TOOLS,
  ...REVIEW_REQUEST_TOOLS,
  // Round 37 — the Shopify store: what waits is sent, sales, discount codes, collections, the address of an order.
  ...SHOP_SEND_TOOLS,
  ...PRICE_SALE_TOOLS,
  ...SHOP_DISCOUNT_TOOLS,
  ...SHOP_COLLECTION_TOOLS,
  ...ORDER_ADDRESS_TOOLS,
  // MCP.7 — what became of a queued change (Claude follows up; only a person decides).
  ...APPROVAL_TOOLS,
  // MCP full control C8 — what Claude did in the business (read only).
  ...ACTIVITY_TOOLS,
  // MCP.9 — cross-channel reads: listing issues, channel price and stock, out-of-sync listings.
  ...CHANNEL_TOOLS,
  // MCP.10 — bulk master price and master attribute changes, always approved by a person.
  ...BULK_TOOLS,
  // MCP full control C2 — control tools: they run in the door and ask for changes through the same gate.
  ...CONTROL_TOOLS,
  // MCP full control R6 — every automation, read-only: the 39 of plan part 06 and their rules, plans and schedules.
  ...AUTOMATION_READ_TOOLS,
  // MCP full control 08 S3 — stock reads: per location, ledger, locations and policies, reservations, counts, shared stock, FBA.
  ...STOCK_READ_TOOLS,
  // MCP full control 08 S4 — supply reads: suppliers, purchase orders, inbound shipments, product costs.
  ...SUPPLY_READ_TOOLS,
  // MCP full control 08 S5 — pricing reads: prices with currency, bounds and held rows; rules; promotions; scheduled changes.
  ...PRICING_READ_TOOLS,
  // MCP full control (section 03) — content reads: a family's text and attributes, translation status.
  ...CONTENT_TOOLS,
  // Section 03 — content changes: shared text in any language, always approved by a person, Nexus only.
  ...CONTENT_CHANGE_TOOLS,
  // MCP full control I2/I3 — product identity: where ids disagree, and what an id is (read-only).
  ...IDENTITY_TOOLS,
  // I10 — identity fixes (SKU, barcode, brand, extra listing SKU), Nexus only, always approved by a person.
  ...IDENTITY_FIX_TOOLS,
  // I11 — broken families and duplicate products (safe merges and shell adoption only), always approved by a person.
  ...IDENTITY_MERGE_TOOLS,
  // MCP full control L2 — where each listing lives, its stock and price per market, and its photo plan.
  ...LISTING_READ_TOOLS,
  // MCP full control L3 — the studio's review of a publish (saves nothing) and a publication's result in the business.
  ...PUBLISH_TOOLS,
  // MCP full control L6 — draft listings and a listing's own fields, in Nexus only.
  ...LISTING_CREATE_TOOLS,
  // MCP full control P4 — the business, its channel accounts, their health and its team, read.
  ...PLATFORM_BUSINESS_TOOLS,
  // MCP full control P5 — catalog structure, channel mappings, the image library, saved views and job history, read.
  ...CATALOG_STRUCTURE_TOOLS,
  ...PLATFORM_LIBRARY_TOOLS,
  // MCP full control P6 — reports, the alerts inbox, the audit trail, sync activity and AI usage, read.
  ...REPORT_TOOLS,
  ...PLATFORM_ACTIVITY_TOOLS,
  // Platform health watchdog (2026-10-07) — the daily checks of crons, feeds, ad writes, approvals, automation and queues.
  ...PLATFORM_HEALTH_TOOLS,
  ...SALES_RANK_TOOLS,
  // MCP full control P7 — organizing changes: tags, workflow stage, saved views, alert rules, acknowledging alerts, the image library.
  ...ORGANIZE_CATALOG_TOOLS,
  ...ORGANIZE_PLATFORM_TOOLS,
  // MCP full control P8 — structure changes: attributes, families, categories, channel mappings, listing templates.
  ...STRUCTURE_CHANGE_TOOLS,
  ...MAPPING_CHANGE_TOOLS,
  // MCP full control P10 — the business's own settings and brand.
  ...BUSINESS_SETTINGS_TOOLS,
  // MCP full control R9–R15 — automation changes, each a request a person approves.
  ...AUTOMATION_CHANGE_TOOLS,
  // ADS AUTONOMY W4-8 — engine settings: which campaigns a rule acts on, a coverage set's seed and terms, an engine's Run now.
  ...ADS_ENGINE_SETTINGS_TOOLS,
  // MCP full control 08 S6 — stock changes in Nexus: counts, transfers, stock counts, holds, own warehouses.
  ...STOCK_CHANGE_TOOLS,
  // MCP full control 08 S7 — Sync Control: many listings' stock mode at once; stock policies and location feeds.
  ...STOCK_SYNC_TOOLS,
  // MCP full control 08 S12 — pricing records: pricing rules, promotions, scheduled price changes.
  ...PRICING_CHANGE_TOOLS,
  // MCP full control 08 S11 — prices across many listings: floor and ceiling, bulk listing prices, send prices again.
  ...PRICE_CHANGE_TOOLS,
  // MCP full control 08 S9 — suppliers and purchase orders: keep a supplier, draft, move on and cancel a PO.
  ...SUPPLY_CHANGE_TOOLS,
  // MCP full control 08 S13 — FBA inbound: create the plan at Amazon, read its options (a person confirms them).
  ...FBA_INBOUND_TOOLS,
  ...FBA_READ_TOOLS,
  ...FBA_CHANGE_TOOLS,
  ...OWN_ORDER_CHANGE_TOOLS,
  ...STOCK_ORDER_CHANGE_TOOLS,
  ...REORDER_CHANGE_TOOLS,
  ...CARRIER_CHANGE_TOOLS,
  ...FBA_AMAZON_TOOLS,
  ...SUPPLY_STOCK_READ_TOOLS,
  ...OUTBOUND_READ_TOOLS,
  // Section 03 phase 2 — content read from the channel itself (Shopify's store fields, a listing's live content).
  ...CHANNEL_CONTENT_TOOLS,
  // MCP full control L8 — stock and price per listing and market, through the Matrix door.
  ...LISTING_STOCK_TOOLS,
  // MCP full control L9 — reversible close and reopen of live listings.
  ...LISTING_CLOSE_TOOLS,
  // MCP full control, phase 3 (T1) — the product page's End, Relist and Delete, each approved by a person in Nexus.
  ...LISTING_LIFECYCLE_TOOLS,
  // MCP full control L10/L11 — a family's photo plan.
  ...PHOTO_TOOLS,
  // MCP full control (09 §4, P-3) — catalog rows into the conversation, money filtered. The import half (P9) is on hold.
  ...DATA_TRANSFER_TOOLS,
  // MCP phase 3 T3 — find an eBay category and read its item specifics and conditions (cached, else live, never stored).
  ...EBAY_CATEGORY_TOOLS,
  // Amazon A+ content (2026-10-19) — read live from Amazon; drafts, ASINs and submissions changed there after a person's approval.
  ...APLUS_READ_TOOLS,
  ...APLUS_CHANGE_TOOLS,
  // Sponsored Display extras (P3c, 2026-10-20) — optimization rules (cost control), budget rules, budget insights, forecasts
  // and the brand-safety deny list, read live from Amazon; each change there after a person's approval.
  ...ADS_SD_OPTIMIZATION_RULE_TOOLS,
  ...ADS_SD_BUDGET_RULE_TOOLS,
  ...ADS_SD_FORECAST_TOOLS,
  ...ADS_SD_BRAND_SAFETY_TOOLS,
]
const REGISTRY = new Map<string, AgentTool>(ALL.map((t) => [t.name, t]))

export function getTool(name: string): AgentTool | undefined {
  return REGISTRY.get(name)
}
export function listTools(): AgentTool[] {
  return [...REGISTRY.values()]
}
