/**
 * MCP.2 — every agent tool, run for real, against a real PostgreSQL with the
 * production schema and the business-isolation policies (PGlite). No mocked
 * tool, no mocked query.
 *
 * Two promises the one door (call-tool.ts) makes to the in-app assistant and
 * to the MCP endpoint, proven on real rows:
 *
 *   MONEY — a person who may act but may not see money gets the same answer as
 *   a money-cleared person, minus exactly the money: no restricted key, and no
 *   value that sat under one. A revenue-only grant reveals revenue and nothing
 *   else.
 *
 *   BUSINESS — a tool run for business A never returns a row of business B,
 *   not when handed B's ids and not when it lists or searches.
 *
 * Every registered tool is covered: a new tool fails the coverage test until
 * it is given arguments here (or is listed as an AI draft, whose output is
 * text the model wrote).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Pick<Awaited<ReturnType<typeof formulaDatabase>>, 'client' | 'close' | 'db'>
// MCP.10 — wrapped as db.ts wraps it: inside a transaction, `prisma.x` is that transaction's client. The
// product bulk writer (behind the bulk tools' dry run) opens one and queries through `prisma` inside it;
// on the raw client those queries waited for the pool's only connection, which the transaction held.
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})

// The live channel reads never leave this machine: channel logins are sealed with the production key, and a test must
// never reach a marketplace. The Shopify scope of the sheet is not configured here (no Shopify market), so it refuses.
// PR 10 — a label is asked for only with a price: Sendcloud's own dry-run rates, without a stored account.
vi.mock('../sendcloud/index.js', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })) }))
vi.mock('../live-read/index.js', () => ({
  readLiveListing: async () => ({ readAt: '2026-10-01T00:00:00.000Z', source: 'ebay-trading-item', destination: {}, revision: null, content: {}, variations: null, errors: [], raw: null, cached: false }),
  publicLiveRead: (read: Record<string, unknown>) => { const { raw: _raw, ...rest } = read; return rest },
}))

import { callTool, ToolAccessError, type ToolPrincipal, type UserPrincipal } from './call-tool.js'
import { listTools } from './tool-registry.js'
import type { AgentTool, ToolResult } from './tool-types.js'

const A = LEGACY_WORKSPACE_ID
const B = 'mcp_money_business_bravo'
/** Written into every business-B row a tool could return. It must never come back for A. */
const B_MARK = 'BRAVO'

interface Seeded {
  productId: string; orderId: string; approvalId: string; changeId: string; automationRuleId: string; replenishmentRuleId: string; pausedRuleId: string
  shipmentId: string; draftProductId: string; aliasId: string; campaignId: string
  /** W4-1 — an hourly bid plan holding the campaign. */
  hourlyPlanId: string
  /** W4-5 / W4-6 — the campaign's ad group (targets, negatives, a harvest destination and the ad group tools name it). */
  adGroupId: string
  publicationId: string; familyId: string; variantId: string; variantDraftId: string
  /** P4 — a channel account and the trace of one channel call. */
  connectionId: string; traceId: string
  /** P7 — an alert rule and its event, a filed image, a workflow stage the product can move to. */
  ruleId: string; alertEventId: string; assetId: string; stageId: string; themeId: string
  /** P8 — an attribute, a product family and a category to rename (integration: `familyId` is L6's parent product). */
  attributeId: string; productFamilyId: string; categoryId: string
  /** 07 O6 — a customer and a review of the product. */
  customerId: string; reviewId: string
  /** 07 O8 — an order with no shipment yet, a draft shipment, and one with a Sendcloud label. */
  freeOrderId: string; draftShipmentId: string; parcelShipmentId: string; sentShipmentId: string
  /** An order of a size, and the other size on the shelf. */
  sizedOrderId: string
  /** 07 O11 — a Shopify order whose buyer may be e-mailed. */
  messageOrderId: string
  /** Messages (29 December 2026) — the chat of that order: its buyer wrote and waits. And a saved answer. */
  chatId: string; savedAnswerId: string
  /** Automatic messages (29 December 2026) — one that is on, and its draft for that order. */
  automaticMessageId: string; automaticDraftId: string
  /** 07 O12 — a REQUESTED return of the paid order; a shipped order with a line to return; an inspected return. */
  returnId: string; returnableOrderId: string; billableOrderId: string; returnableLineId: string; inspectedReturnId: string
  /** 07 O13 — an Amazon order delivered 10 days ago (a review may be asked for). */
  reviewableOrderId: string
  /** Reviews eBay REST (PR G) — an eBay sale waiting for the seller's feedback for the buyer. */
  buyerFeedbackLineId: string
  /** Reviews PR J — a timing test not started yet; a finished one whose winner was applied (its undo previews). */
  timingTestId: string; doneTimingTestId: string
  /** Reviews N3 — a finished A/B split of a Shopify rule whose winner was applied (its undo previews). */
  doneAbTestId: string
  /** 07 O17 — an eBay account, inactive until sync-orders-now runs (ENV_AND_ROWS below), so no other tool reaches it. */
  syncAccountId: string
  /** 08 S6–S13 — two stock locations (codes), a count, a pricing rule (integration: `ruleId` is P7's alert rule), a
   *  promotion, a scheduled change, a supplier, a PO, an inbound shipment (integration: `shipmentId` is 07's), an eBay
   *  listing and an FBA plan. */
  location: string; second: string; countId: string; lotId: string; pricingRuleId: string; promotionId: string; scheduledId: string
  supplierId: string; purchaseOrderId: string; inboundShipmentId: string; listingId: string; planId: string
  /** Fulfilment PR 2 — an FBA shipment that Amazon received short. */
  fbaShipmentId: string
  pickBatchId: string
  /** Plan mcp-tools PR 5 — an FBA proposal that waits for a person. */
  fbaProposalId: string
  /** L7–L11 — an unused product to bin, a Matrix operation to revert, a photo nothing uses. */
  unusedId: string; matrixOpId: string; photoId: string
  /** Integration (I9 × P4): an eBay listing (of its own product) that names no account. */
  noAccountListingId: string
  /** T4 — an eBay Priority campaign with an ad group, a keyword (its bid is money) and the keyword's fees. */
  ebayCampaignId: string
  /** P9 — the product's SKU (an import names rows by SKU) and a finished bulk price job to undo. */
  sku: string; bulkJobId: string
}
const seeded: Record<string, Seeded> = {}

const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace(business(workspaceId), work)

function principal(workspaceId: string, permissions: string[]): UserPrincipal {
  return {
    kind: 'user',
    userId: 'u-money',
    label: 'Money test',
    permissions: { isOwner: false, permissions: new Set(permissions) },
    workspace: business(workspaceId),
    via: 'app',
  }
}

const EVERY_ACTION = Object.values(FEATURES)
/** Can do everything, sees every money field. */
const cleared = (workspaceId: string) => principal(workspaceId, [...EVERY_ACTION, ...Object.values(FIELDS)])
/** Can do everything, sees no money field. */
const operator = (workspaceId: string) => principal(workspaceId, EVERY_ACTION)

/** Output is AI-written text: nothing structured to filter, and it calls a model. */
/**
 * T11 — tools that read a marketplace live (a Shopify store, a listing on its channel). This seed has no store and no
 * channel login can be opened here, so they answer in words instead of reading; their own tests stand the channel in
 * (channel-content.tools.vitest.test.ts). They still run below: no money key, and never a row of the other business.
 */
const LIVE_READS = new Set(['shop-discounts', 'set-shop-discount', 'shop-collections', 'set-shop-collection', 'shopify-content', 'set-shopify-content', 'listing-live-content', 'shopify-changes', 'send-shopify-changes'])

const AI_DRAFTS = new Set([
  'draft-alt-text',
  'draft-listing-content',
  'draft-seo',
  'translate-content',
  'draft-customer-message',
])

/**
 * L5/L6 — tools whose dry run needs what this suite does not seed (a live channel, a channel category schema), so here
 * they answer with a refusal. They are not held to "reads the seeded rows"; their answer is still compared for money
 * and for the other business. Each is run for real in its own suite.
 */
const REFUSED_WITHOUT_A_CHANNEL: Record<string, string> = {
  'confirm-fba-placement': 'it needs Amazon writes switched on, which they never are here (fba-amazon.tools test)',
  'ship-fba-shipment': 'it needs a send whose labels are ready at Amazon (fba-amazon.tools test)',
  'update-mcf-shipment': 'it needs the connection to Amazon Multi-Channel Fulfilment, which this suite has not (carrier-change.tools test)',
  'publish-listing': 'the studio review of a new Etsy listing (no Etsy listing here), refused while Etsy publishing is off on this server (publish-listing.tools test)',
  'set-listing-fields': 'its writer checks an attribute against the channel category schema, which is not seeded here (listing-create.tools test)',
  'close-listing': 'a close needs a channel\'s own state (eBay\'s out-of-stock option, an Amazon offer, the Etsy gate) (listing-close.tools test)',
  'reopen-listing': 'a reopen needs a closed listing and its channel (listing-close.tools test)',
  'end-listing': 'an End needs a live eBay or Shopify listing on its account (listing-lifecycle.tools test)',
  'relist-listing': 'a Relist needs an Ended eBay or Shopify listing on its account (listing-lifecycle.tools test)',
  'delete-listing': 'a Delete needs a listing on its account and the channel\'s gate (listing-lifecycle.tools test)',
  'add-photo-from-url': 'it fetches a web link and stores the file (Cloudinary), neither of which this suite has (photos-link.tools test)',
  'plan-fba-shipment': 'a Send to FBA plan needs an Amazon account selling in the market, a warehouse with its address and the SKU\'s Amazon listing, none of which this seed has (fba-plan-tools test)',
  'set-bid-brain-enrollment': 'a campaign goes LIVE under the bid brain only from the live-write allowlist, which the seeded campaign is not on (bid-brain/live-postgres test)',
  'retire-ads-writers': 'a retirement needs a product enrolled in the brain with every lever AUTO or the Owner\'s choice under the live server switch, which this seed has not (brain/retire-postgres test)',
  'harvest-destinations': 'a product\'s harvest places are its own Sponsored Products campaigns, and the seeded campaign carries no ad product, so the product owns none here (tools/ads-harvest-postgres test)',
  'google-ads-live': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-change.tools test)',
  'google-ads-numbers': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-live.tools test)',
  'google-ads-query': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-live.tools test)',
  'set-google-negative-list': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-change.tools test)',
  'set-google-account-exclusions': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-exclusions.tools test)',
  'set-google-campaign-exclusions': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-exclusions.tools test)',
  'set-google-exclusion-list': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-exclusions.tools test)',
  'set-google-targeting': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-campaigns.tools test)',
  'set-google-audiences': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-audiences.tools test)',
  'set-google-demographics': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-audiences.tools test)',
  'set-google-status': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-campaigns.tools test)',
  'remove-google-ads-items': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-campaigns.tools test)',
  'create-google-rsa': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-ads-assets.tools test)',
  'set-google-assets': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-ads-assets.tools test)',
  'set-google-negatives': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-keywords.tools test)',
  'edit-google-rsa': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-edit.tools test)',
  'edit-google-assets': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-edit.tools test)',
  'add-google-assets': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-assets-all.tools test)',
  'edit-google-campaign-type-ads': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-campaign-types.tools test)',
  'set-google-asset-links': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-assets-all.tools test)',
  'set-google-urls': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-edit.tools test)',
  'move-google-ads': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-edit.tools test)',
  'set-google-inventory-filter': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-shopping.tools test)',
  'set-google-shopping-settings': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-shopping.tools test)',
  'set-google-labels': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-labels.tools test)',
  'set-google-page-feed': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-pmax.tools test)',
  'enable-google-pmax-brand-guidelines': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-pmax.tools test)',
  'remove-google-labels': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-labels.tools test)',
  'dismiss-google-recommendations': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-recommendations.tools test)',
  'set-google-auto-apply': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-recommendations.tools test)',
  'set-google-account-settings': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-account.tools test)',
  'set-google-user-access': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-account.tools test)',
  'set-google-account-links': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-account.tools test)',
  'set-meta-connection': 'it reads what the business\'s Meta system user can see live from Meta, and no business here has Meta connected (meta-ads-connection.tools test)',
  'set-meta-status': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-status.tools test)',
  'set-meta-campaign': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-campaign-settings.tools test)',
  'set-meta-ad-set': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-campaign-settings.tools test)',
  'set-meta-budget-schedule': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-campaign-settings.tools test)',
  'create-meta-campaign': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-create.tools test)',
  'create-meta-ad-set': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-create.tools test)',
  'copy-meta-ads': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-create.tools test)',
  'remove-meta-ads-items': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-remove.tools test)',
  'set-meta-labels': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-labels-rules.tools test)',
  'set-meta-value-rules': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-labels-rules.tools test)',
  'create-meta-reach-frequency': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-labels-rules.tools test)',
  'apply-meta-recommendations': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-optimize-changes.tools test)',
  'create-meta-experiment': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-optimize-changes.tools test)',
  'set-meta-experiment': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-optimize-changes.tools test)',
  'end-meta-experiment': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-optimize-changes.tools test)',
  'set-meta-ad-rule': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-rules.tools test)',
  'remove-meta-ad-rule': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-rules.tools test)',
  'set-meta-brand-safety': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-brand-safety.tools test)',
  'set-meta-block-list': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-brand-safety.tools test)',
  'remove-meta-block-list': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-brand-safety.tools test)',
  'create-meta-lead-form': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-lead-forms.tools test)',
  'set-meta-lead-form': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-lead-forms.tools test)',
  'set-meta-webhooks': 'it reads the business\'s Meta app and chosen ad account live from Meta, and no business here has Meta connected (meta-ads-webhooks.tools test)',
  'set-meta-alert-subscription': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-webhooks.tools test)',
  'remove-meta-alert-subscription': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-webhooks.tools test)',
  'set-meta-targeting': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-targeting-change.tools test)',
  'set-meta-placements': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-targeting-change.tools test)',
  'set-meta-account-controls': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-targeting-change.tools test)',
  'create-meta-catalog': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-admin.tools test)',
  'set-meta-catalog': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-admin.tools test)',
  'set-meta-catalog-access': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-admin.tools test)',
  'set-meta-product-set': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-admin.tools test)',
  'remove-meta-catalog-items': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-admin.tools test)',
  'set-meta-account-settings': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-account-settings.tools test)',
  'set-meta-spend-cap': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-account-settings.tools test)',
  'set-meta-insights-features': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-account-settings.tools test)',
  'set-meta-comments': 'it reads the business\'s chosen Meta ad account, Page and Instagram account live from Meta, and no business here has Meta connected (meta-ads-comments.tools test)',
  // Meta ads step 24: organic posts read the business's chosen Meta ad account, Page and Instagram account live (meta-ads-posts.tools test).
  'create-meta-page-post': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-posts.tools test)',
  'set-meta-page-post': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-posts.tools test)',
  'remove-meta-page-post': 'it reads the business\'s chosen Meta ad account, Page and Instagram account live from Meta, and no business here has Meta connected (meta-ads-posts.tools test)',
  'create-meta-instagram-post': 'it reads the business\'s chosen Meta ad account and Instagram account live from Meta, and no business here has Meta connected (meta-ads-posts.tools test)',
  'set-meta-user-access': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-access.tools test)',
  'set-meta-partner-access': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-access.tools test)',
  'set-meta-catalog-items': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-items.tools test)',
  'set-meta-catalog-feed': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-catalog-items.tools test)',
  'set-meta-instagram-product-tags': 'it reads the business\'s chosen Meta ad account and Instagram account live from Meta, and no business here has Meta connected (meta-ads-catalog-items.tools test)',
  // Meta ads step 38: messages, labels, templates and the messaging setup read the chosen Page (or WhatsApp account) live from Meta.
  'create-meta-message': 'it reads the business\'s chosen Meta Page and a person\'s conversation live from Meta, and no business here has Meta connected (meta-ads-messaging-changes.tools test)',
  'set-meta-conversation-labels': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has Meta connected (meta-ads-messaging-changes.tools test)',
  'set-meta-message-templates': 'it reads the business\'s chosen Meta Page or WhatsApp account live from Meta, and no business here has Meta connected (meta-ads-messaging-changes.tools test)',
  'set-meta-messaging-setup': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has Meta connected (meta-ads-messaging-changes.tools test)',
  // Meta ads step 42: the business-admin guides read the chosen ad account's business portfolio live from Meta (D1: read only).
  'set-meta-business-settings': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-admin.tools test)',
  'set-meta-business-people': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-admin.tools test)',
  'create-meta-system-user': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-admin.tools test)',
  // Meta ads step 43: the asset and billing guides read the chosen ad account's business portfolio live (D1: read only); create-meta-backed-account reads Meta live.
  'set-meta-business-assets': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-assets.tools test)',
  'remove-meta-business-asset': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-assets.tools test)',
  'create-meta-ad-account': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business-assets.tools test)',
  'create-meta-appeal': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-business-assets.tools test)',
  'create-meta-backed-account': 'it reads the business\'s chosen Meta Page or Instagram account live from Meta, and no business here has Meta connected (meta-ads-business-assets-changes.tools test)',
  'set-meta-billing': 'it reads the business\'s chosen Meta business portfolio\'s credit line live from Meta, and no business here has Meta connected (meta-ads-business-assets.tools test)',
  'google-ads-experiments': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'create-google-experiment': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'set-google-experiment': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'schedule-google-experiment': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'end-google-experiment': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'set-google-campaign-draft': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-experiments.tools test)',
  'set-google-conversion-actions': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-conversions.tools test)',
  'remove-google-conversion-actions': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-conversions.tools test)',
  'set-google-conversion-goals': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-conversions.tools test)',
  'set-google-custom-goals': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-goals-audiences.tools test)',
  'set-google-custom-audiences': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-goals-audiences.tools test)',
  'set-google-user-lists': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-goals-audiences.tools test)',
  'set-google-reusable-audiences': 'it reads the business\'s chosen Google Ads account live from Google, and no business here has one (google-ads-goals-audiences.tools test)',
  'google-merchant-live': 'it reads the business\'s chosen Merchant Center account live from Google, and no business here has one (google-ads-merchant.tools test)',
  'set-google-merchant-products': 'it reads the business\'s chosen Merchant Center account live from Google, and no business here has one (google-ads-merchant.tools test)',
  'set-google-merchant-data-sources': 'it reads the business\'s chosen Merchant Center account live from Google, and no business here has one (google-ads-merchant.tools test)',
  'set-google-merchant-promotions': 'it reads the business\'s chosen Merchant Center account live from Google, and no business here has one (google-ads-merchant.tools test)',
  'set-harvest-rules': 'the seeded rule is not a harvest rule, so there is nothing to archive (tools/ads-harvest-postgres test)',
  'set-harvest-sources': 'the seeded ad group feeds no terms to harvest (a manual campaign with no ad product), so it is no source (tools/ads-harvest-postgres test)',
  'aplus-content': 'it reads and changes A+ content live at Amazon, and no business here has an Amazon account (aplus tools tests)',
  'sd-audiences': 'it reads Amazon Ads live for the market\'s profile, and no business here has one (ads-sd.tools test)',
  'sd-categories': 'it reads Amazon Ads live for the market\'s profile, and no business here has one (ads-sd.tools test)',
  'sd-targeting-recommendations': 'it reads Amazon Ads live for an SD ad group or market, and no business here has one (ads-sd.tools test)',
  'sd-bid-recommendations': 'it reads Amazon Ads live for an SD ad group or market, and no business here has one (ads-sd.tools test)',
  'meta-ads-live': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-read.tools test)',
  'meta-ads-graph-read': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-read.tools test)',
  // Meta ads step 9: targeting search and checks read Meta live (meta-ads-targeting.tools test runs them on an account).
  'meta-targeting-search': 'it reads Meta live for the business\'s Meta connection, and no business here has one (meta-ads-targeting.tools test)',
  'meta-targeting-check': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-targeting.tools test)',
  // Meta ads step 6: the detailed reads of campaigns, ad sets, ads, creatives, labels and value rules.
  'meta-campaigns': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-objects.tools test)',
  'meta-ad-sets': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-objects.tools test)',
  'meta-ad-details': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-objects.tools test)',
  'meta-labels': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-objects.tools test)',
  'meta-value-rules': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-objects.tools test)',
  'meta-media-library': 'it reads the business\'s chosen Meta ad account, Page or Instagram account live from Meta, and no business here has one (meta-ads-media.tools test)',
  'meta-page-posts': 'it reads the business\'s chosen Meta ad account, Page or Instagram account live from Meta, and no business here has one (meta-ads-media.tools test)',
  'meta-instagram-media': 'it reads the business\'s chosen Meta ad account, Page or Instagram account live from Meta, and no business here has one (meta-ads-media.tools test)',
  'meta-ad-preview': 'it reads the business\'s chosen Meta ad account, Page or Instagram account live from Meta, and no business here has one (meta-ads-media.tools test)',
  'meta-instant-experiences': 'it reads the business\'s chosen Meta ad account, Page or Instagram account live from Meta, and no business here has one (meta-ads-media.tools test)',
  // Meta ads step 16: partnership content, research, brand safety and webhooks read Meta live (their own tests run them on an account).
  'meta-partnership-content': 'it reads the business\'s chosen Meta Page and Instagram account live from Meta, and no business here has one (meta-ads-partners.tools test)',
  'meta-ad-library': 'it reads Meta live through the business\'s Meta connection, and no business here has one (meta-ads-partners.tools test)',
  'meta-brand-safety': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-safety.tools test)',
  'meta-webhooks': 'it reads the business\'s Meta app and chosen ad account live from Meta, and no business here has one (meta-ads-safety.tools test)',
  // Meta ads step 8: the score and recommendations, tests and studies, and Meta's rules read Meta live (meta-ads-optimize.tools test).
  'meta-recommendations': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-optimize.tools test)',
  'meta-experiments': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-optimize.tools test)',
  'meta-ad-rules': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-optimize.tools test)',
  // Meta ads step 14: lead forms, leads and comments read the chosen Page, Instagram account or ad account live from Meta.
  'meta-lead-forms': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has one (meta-ads-engagement.tools test)',
  'meta-leads': 'it reads the business\'s chosen Meta Page or ad account live from Meta, and no business here has one (meta-ads-engagement.tools test)',
  'meta-comments': 'it reads the business\'s chosen Meta Page or Instagram account live from Meta, and no business here has one (meta-ads-engagement.tools test)',
  // Meta ads step 12: the catalog reads read Meta live for the chosen account's business portfolio (meta-ads-catalog.tools test).
  'meta-catalogs': 'it reads the business\'s Meta catalogs live from Meta, and no business here has Meta (meta-ads-catalog.tools test)',
  'meta-catalog-items': 'it reads the business\'s Meta catalogs live from Meta, and no business here has Meta (meta-ads-catalog.tools test)',
  'meta-catalog-feeds': 'it reads the business\'s Meta catalogs live from Meta, and no business here has Meta (meta-ads-catalog.tools test)',
  'meta-catalog-health': 'it reads the business\'s Meta catalogs live from Meta, and no business here has Meta (meta-ads-catalog.tools test)',
  // Meta ads step 3: the account itself, its billing and who has access read Meta live.
  'meta-ad-account': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-account.tools test)',
  'meta-billing': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-account.tools test)',
  'meta-account-access': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-account.tools test)',
  // Meta ads step 5: the change history reads the chosen ad account live (meta-account-health's default view needs no call).
  'meta-activity-log': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-health.tools test)',
  // Meta ads step 11: audiences and datasets read Meta live (their own tests run them on an account).
  'meta-audiences': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-audiences.tools test)',
  'meta-datasets': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-datasets.tools test)',
  // Meta ads step 13: product sets, commerce accounts and Instagram product tags read Meta live (meta-ads-commerce.tools test).
  'meta-product-sets': 'it reads the business\'s Meta catalogs live from Meta, and no business here has Meta (meta-ads-commerce.tools test)',
  'meta-commerce': 'it reads the business\'s chosen Meta Page and business portfolio live from Meta, and no business here has Meta (meta-ads-commerce.tools test)',
  'meta-instagram-product-tags': 'it reads the business\'s chosen Instagram account live from Meta, and no business here has Meta (meta-ads-commerce.tools test)',
  // Meta ads step 23: an upload reads the business's chosen Meta ad account before anything (meta-ads-media-upload.tools test).
  'create-meta-media': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-media-upload.tools test)',
  // Meta ads step 25: a creative reads the business's chosen Meta ad account before anything (meta-ads-creatives.tools test).
  'create-meta-creative': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-creatives.tools test)',
  'set-meta-creative': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-creatives.tools test)',
  // Meta ads step 7: the numbers, report runs and saved reports read the chosen ad account live from Meta (meta-ads-insights.tools test).
  'meta-ads-numbers': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-insights.tools test)',
  'meta-ads-report': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-insights.tools test)',
  'meta-ads-saved-reports': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has one (meta-ads-insights.tools test)',
  // Meta ads step 31: the audience changes read the business's chosen Meta ad account live (their own test runs them).
  'create-meta-audience': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-audience-changes.tools test)',
  'set-meta-audience': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-audience-changes.tools test)',
  // Consent PR 2 — an add or a replace reads the business's own "Upload customer lists to Meta" switch first (off by default).
  'set-meta-audience-members': 'it reads the business\'s chosen Meta ad account live from Meta (an add or a replace the business\'s own uploads switch first, off by default), and no business here has Meta connected (meta-ads-audience-changes.tools test)',
  'set-meta-audience-sharing': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-audience-changes.tools test)',
  'remove-meta-audience': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-audience-changes.tools test)',
  // Meta ads step 26: a boost and a partnership change read the business's chosen Meta account first (meta-ads-boosts.tools test).
  'create-meta-boost': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-boosts.tools test)',
  'set-meta-partnership-access': 'it reads the business\'s chosen Meta Instagram account live from Meta, and no business here has Meta connected (meta-ads-boosts.tools test)',
  // Meta ads step 27: an ad reads the business's chosen Meta ad account first (meta-ads-ads.tools test).
  'create-meta-ad': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-ads.tools test)',
  'set-meta-ad': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-ads.tools test)',
  // Meta ads step 32: datasets and custom conversions read and change Meta live (their own test runs them).
  'create-meta-dataset': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-signals.tools test)',
  'set-meta-dataset': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-signals.tools test)',
  'set-meta-dataset-access': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-signals.tools test)',
  'set-meta-custom-conversion': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-signals.tools test)',
  'remove-meta-signal-items': 'it reads the business\'s chosen Meta ad account live from Meta, and no business here has Meta connected (meta-ads-signals.tools test)',
  // Meta ads step 33: off by default per business, and no business here has Meta (meta-ads-events.tools test runs it).
  'upload-meta-events': 'it is switched off for every business by default, and no business here has Meta connected (meta-ads-events.tools test)',
  // Meta ads step 27b: Instant Experiences read the business's chosen Meta ad account and Page live (meta-ads-instant-experiences.tools test).
  'create-meta-instant-experience': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-instant-experiences.tools test)',
  'set-meta-instant-experience': 'it reads the business\'s chosen Meta ad account and Page live from Meta, and no business here has Meta connected (meta-ads-instant-experiences.tools test)',
  // Meta ads step 15: conversations, templates and the messaging setup read the chosen Page, Instagram or WhatsApp account live from Meta.
  'meta-conversations': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has one (meta-ads-messaging.tools test)',
  'meta-message-templates': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has one (meta-ads-messaging.tools test)',
  'meta-messaging-setup': 'it reads the business\'s chosen Meta Page live from Meta, and no business here has one (meta-ads-messaging.tools test)',
  // Meta ads step 4: the business portfolio reads read Meta live (meta-ads-business.tools test runs every view on an account).
  'meta-business': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business.tools test)',
  'meta-business-people': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business.tools test)',
  'meta-business-assets': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business.tools test)',
  'meta-business-partners': 'it reads the business\'s chosen Meta business portfolio live from Meta, and no business here has Meta connected (meta-ads-business.tools test)',
  'set-aplus-content': 'it reads and changes A+ content live at Amazon, and no business here has an Amazon account (aplus tools tests)',
  'set-aplus-asins': 'it reads and changes A+ content live at Amazon, and no business here has an Amazon account (aplus tools tests)',
  'submit-aplus-content': 'it reads and changes A+ content live at Amazon, and no business here has an Amazon account (aplus tools tests)',
  'ad-creatives': 'the seeded campaign is Sponsored Products, and creatives are Sponsored Display\'s (tools/ads-sd-creatives test)',
  'set-ad-creative': 'the seeded campaign is Sponsored Products, and creatives are Sponsored Display\'s (tools/ads-sd-creatives test)',
  'upload-ad-asset': 'no photo here is named: an upload reads a photo before it asks (tools/ads-sd-creatives test)',
  'sd-optimization-rules': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'set-sd-optimization-rule': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'sd-budget-rules': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'sd-budget-insights': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'set-sd-budget-rule': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'sd-forecast': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'sd-brand-safety': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
  'set-sd-brand-safety': 'it reads and changes Sponsored Display rules or the deny list live at Amazon, and Amazon Ads runs in sandbox mode here (ads-sd tools tests)',
}

/**
 * I9 — tools whose preview must read the channel first (link-channel-id verifies an Item ID on eBay). The seeded listing
 * names no account, so they refuse before any read: still checked for leaks and money, not for having read rows.
 */
const NEEDS_CHANNEL = new Set(['link-channel-id'])

/** Arguments per tool, for the business whose rows it should read. */
const DAY_OF_SALE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
const ARGS: Record<string, (ids: Seeded) => Record<string, unknown>> = {
  'product-snapshot': (ids) => ({ productId: ids.productId }),
  'product-search': () => ({ query: 'MONEY' }),
  'order-search': () => ({}),
  'order-detail': (ids) => ({ orderId: ids.orderId }),
  'stock-levels': (ids) => ({ productId: ids.productId }),
  'price-status': (ids) => ({ productId: ids.productId }),
  'listing-health': (ids) => ({ productId: ids.productId }),
  'product-analytics': (ids) => ({ productId: ids.productId, days: 30 }),
  'channel-stock-drift': () => ({}),
  'replenishment-forecast': (ids) => ({ productId: ids.productId }),
  'insights-metric': () => ({ days: 30 }),
  'detect-anomalies': () => ({}),
  'set-price': (ids) => ({ productId: ids.productId, price: 25 }),
  // L5 — its dry run is the studio review: aimed at Etsy for a product with no Etsy listing (a create), refused here because Etsy publishing is off.
  'publish-listing': (ids) => ({ productId: ids.productId, channel: 'ETSY', marketplace: 'GLOBAL' }),
  // 07 O11 — an e-mail goes only to a Shopify, Etsy or own-shop buyer (an eBay buyer is refused).
  'send-customer-message': (ids) => ({ orderId: ids.messageOrderId, message: 'Your parcel ships today.' }),
  // Messages — reading: the list, the chat of the same order, the pictures of its buyer (Claude's door only: buyer-chats.tools.vitest.test.ts).
  'buyer-chats': () => ({}),
  'buyer-chat': (ids) => ({ chatId: ids.chatId }),
  'buyer-chat-photo': (ids) => ({ chatId: ids.chatId }),
  // Messages — an answer in the chat of the same order, a draft for it, one text for many (dry runs only here).
  'answer-buyer': (ids) => ({ chatId: ids.chatId, seenMessageId: 'none', text: 'Your parcel ships today.', language: 'en' }),
  'save-answer-draft': (ids) => ({ chatId: ids.chatId, text: 'Your parcel ships today.', language: 'en' }),
  'message-buyers': (ids) => ({ orderIds: [ids.messageOrderId], texts: { en: 'Your parcel ships today.' } }),
  // Messages — the chat of the same order, a saved answer, the settings (dry runs only here).
  'update-buyer-chats': (ids) => ({ action: 'done', chatIds: [ids.chatId] }),
  'saved-answers': () => ({}),
  'set-saved-answer': (ids) => ({ action: 'change', answerId: ids.savedAnswerId, texts: { en: 'Your parcel leaves tomorrow.' } }),
  'message-settings': () => ({}),
  'set-message-settings': () => ({ action: 'settings', goals: { EBAY: 12 } }),
  // Automatic messages — one message and its draft for the same order (dry runs only here).
  'automatic-messages': () => ({}),
  'set-automatic-message': (ids) => ({ action: 'change', message: ids.automaticMessageId, texts: [{ place: 'all', en: 'Hello {first name}, thank you for your order {order number}. We pack it today.' }] }),
  'run-automatic-messages': () => ({ action: 'drafts' }),
  'decide-automatic-drafts': (ids) => ({ action: 'stop', drafts: [ids.automaticDraftId] }),
  'stop-automatic-messages': (ids) => ({ action: 'one-message', message: ids.automaticMessageId }),
  'apply-content': (ids) => ({ productId: ids.productId, title: 'A better title' }),
  'create-negative-keyword': () => ({ externalCampaignId: 'none', keywordText: 'free', matchType: 'NEGATIVE_EXACT' }),
  'graduate-keyword': () => ({ query: 'jacket', sourceExternalCampaignId: 'none', destExternalCampaignId: 'none' }),
  'set-target-bid': () => ({ targetId: 'none', proposedBidCents: 55 }),
  'approval-status': (ids) => ({ approvalId: ids.approvalId }),
  'listing-issues': (ids) => ({ productId: ids.productId }),
  'channel-price-stock': (ids) => ({ productId: ids.productId }),
  'out-of-sync-listings': (ids) => ({ productId: ids.productId }),
  // MCP.10 — previews only here: a queued bulk change shows its prices and values, never a cost.
  'bulk-price-change': (ids) => ({ products: [ids.productId], operation: 'percent', value: 10 }),
  'bulk-attribute-change': (ids) => ({ products: [ids.productId], attributes: { lining_note: 'Quilted' } }),
  // C2 — each product to its own price (the undo of a bulk price change), and undo itself (its dry run reads a change).
  'set-master-prices': (ids) => ({ prices: [{ product: ids.productId, price: 25 }] }),
  'undo-change': (ids) => ({ changeId: ids.changeId }),
  // C8 — what Claude did: the seeded request came over a Claude connection, so its preview (with a cost) is listed.
  'claude-activity': () => ({}),
  // R6 — the automations, and one ads rule with a money cap.
  'list-automations': () => ({}),
  'automation-detail': (ids) => ({ automation: 'A1', rowId: ids.automationRuleId }),
  'automation-activity': (ids) => ({ automation: 'A1', rowId: ids.automationRuleId }),
  // R8 — a replenishment rule's preview: its own area's view and the shared money filter (an ads preview needs
  // financials.adspend.view outright; automation-preview.vitest.test.ts holds that).
  'preview-automation': (ids) => ({ automation: 'N6', rowId: ids.replenishmentRuleId }),
  // 07 O5 — the fulfilment reads (rates: Sendcloud is not connected here, so no carrier is asked).
  'shipping-queue': () => ({}),
  'shipment-detail': (ids) => ({ shipmentId: ids.shipmentId }),
  'shipping-rates': (ids) => ({ shipmentId: ids.shipmentId }),
  // 07 O6 — the after-sale reads.
  'return-search': () => ({}),
  'customer-lookup': () => ({}),
  'review-search': (ids) => ({ productId: ids.productId }),
  'review-requests': (ids) => ({ orderIds: [ids.reviewableOrderId] }),
  'order-report': () => ({ kind: 'orders' }),
  'privacy-requests': () => ({}),
  // 08 S3 — stock reads (stock-levels above).
  'stock-search': () => ({ query: 'MONEY' }),
  'stock-locations': () => ({}),
  'stock-movements': (ids) => ({ productId: ids.productId }),
  'stock-reservations': () => ({}),
  'cycle-counts': () => ({}),
  'shared-stock': () => ({ sku: 'ALPHA-MONEY' }),
  'fba-inventory': (ids) => ({ productId: ids.productId }),
  // 08 S4 — supply reads.
  'supplier-search': () => ({}),
  'purchase-orders': () => ({}),
  'inbound-shipments': () => ({}),
  'product-costs': (ids) => ({ productId: ids.productId }),
  // 08 S5 — pricing reads (price-status above).
  'pricing-rules': () => ({}),
  'price-promotions': () => ({}),
  'price-sales': () => ({}),
  'scheduled-price-changes': (ids) => ({ productId: ids.productId }),
  'price-explain': (ids) => ({ productId: ids.productId, channel: 'EBAY', marketplace: 'IT' }),
  'replenishment-suggestions': () => ({}),
  // MCP full control T3 — the content reads: the family's text per row, and its translation status.
  'product-content': (ids) => ({ product: ids.productId }),
  'translation-status': (ids) => ({ products: [ids.productId], languages: ['it', 'de'] }),
  // T4 — the glossary and brand voice (no business argument: the business is the caller's).
  'content-guidelines': () => ({ market: 'IT' }),
  // T9 — the recorded readiness that is not ready.
  'content-gaps': () => ({}),
  // T5 — the shared text in one language (a preview here: it shows text, never a cost).
  'set-content': (ids) => ({ product: ids.productId, language: 'it', title: 'A better title', englishMeaning: { title: 'A better title' } }),
  // T7 — one listing's own text, on the listing the seed puts on eBay IT.
  // T8 — several products' text in one approval (one here).
  'bulk-content-change': (ids) => ({ language: 'it', items: [{ product: ids.productId, title: 'A better title', englishMeaning: { title: 'A better title' } }] }),
  // T11 — content read from the channel itself (no Shopify store or channel login here: they answer in words).
  'shopify-content': (ids) => ({ product: ids.productId }),
  'set-shopify-content': (ids) => ({ product: ids.productId, fields: { vendor: 'A vendor' } }),
  // Round 37 — its own suite stands a store in (shop-send.tools test).
  'shopify-changes': (ids) => ({ product: ids.productId }),
  'send-shopify-changes': (ids) => ({ products: [ids.productId] }),
  'listing-live-content': (ids) => ({ product: ids.productId, channel: 'EBAY', market: 'IT' }),
  // Amazon A+ (2026-10-19) — read and changed live at Amazon (aplus tools tests).
  'aplus-content': () => ({ market: 'IT' }),
  'sd-audiences': () => ({ market: 'IT', words: 'helmet' }),
  'sd-categories': () => ({ market: 'IT', words: 'helmets' }),
  'sd-targeting-recommendations': (ids) => ({ adGroupId: ids.adGroupId }),
  'sd-bid-recommendations': (ids) => ({ adGroupId: ids.adGroupId }),
  'set-aplus-content': () => ({ op: 'create', market: 'IT', name: 'Money test A+', modules: [{ contentModuleType: 'STANDARD_TEXT', standardText: { body: { textList: [{ value: 'A short text.' }] } } }], summary: 'A short text.' }),
  'set-aplus-asins': () => ({ market: 'IT', contentReferenceKey: 'money-key', add: ['B000000001'] }),
  'submit-aplus-content': () => ({ op: 'submit', market: 'IT', contentReferenceKey: 'money-key' }),
  // SD creatives (2026-10-20) — read and changed live at Amazon (tools/ads-sd-creatives test); the seeded campaign is
  // Sponsored Products, so the creative tools refuse it by name, and the library reads nothing in sandbox.
  'ad-creatives': (ids) => ({ campaignId: ids.campaignId }),
  'ad-assets': () => ({ market: 'IT' }),
  'set-ad-creative': (ids) => ({ op: 'create', adGroupId: ids.adGroupId, headline: 'Money test headline' }),
  'upload-ad-asset': () => ({ market: 'IT', use: 'brandLogo', photoId: 'da_money-none' }),
  // Sponsored Display extras (P3c) — read and changed live at Amazon (ads-sd tools tests).
  'sd-optimization-rules': () => ({ market: 'IT' }),
  'set-sd-optimization-rule': (ids) => ({ op: 'attach', adGroupId: ids.adGroupId, ruleId: 'money-rule' }),
  'sd-budget-rules': () => ({ market: 'IT' }),
  'sd-budget-insights': () => ({ market: 'IT' }),
  'set-sd-budget-rule': (ids) => ({ op: 'attach', campaignId: ids.campaignId, ruleId: 'money-rule' }),
  'sd-forecast': () => ({ market: 'IT', startDate: '2099-01-01', bidOptimization: 'clicks', skus: ['MONEY-SKU'], targets: [{ kind: 'category', value: '12345', bidCents: 50 }] }),
  'sd-brand-safety': () => ({ market: 'IT' }),
  'set-sd-brand-safety': () => ({ op: 'add', market: 'IT', domains: [{ name: 'example.com', type: 'website' }] }),
  // Phase 3 T3 — a category the business loaded on eBay IT (seeded per business): read from Nexus, no eBay call.
  'ebay-categories': () => ({ market: 'IT', categoryId: '177104' }),
  'set-listing-content': (ids) => ({ product: ids.productId, coordinate: { channel: 'EBAY', market: 'IT' }, language: 'it', pin: { title: 'A better title' }, englishMeaning: { title: 'A better title' } }),
  // I2 — the identity checks of the business the call runs in.
  'identity-audit': () => ({}),
  'identity-issues': () => ({}),
  // I10 — identity fixes (previews only here). set-listing-sku needs the listing-SKU column, added in beforeAll.
  'set-product-sku': (ids) => ({ productId: ids.draftProductId, sku: 'MONEY-RENAMED-SKU' }),
  'set-gtin': (ids) => ({ productId: ids.productId, code: '4006381333931' }),
  'set-brand': (ids) => ({ brands: [{ product: ids.productId, brand: 'Money Brand' }] }),
  'set-listing-sku': (ids) => ({ extraListingId: ids.aliasId, sku: 'MONEY-ALIAS-SKU' }),
  // I11 — mark the draft product as a parent; merge the draft product (it holds nothing) into the product.
  'fix-parent': (ids) => ({ action: 'promote', productId: ids.draftProductId }),
  'merge-duplicate-products': (ids) => ({ duplicateId: ids.draftProductId, keeperId: ids.productId }),
  // I3 — one family's ids, and what an id is (here: a Nexus product id).
  'product-identity': (ids) => ({ productId: ids.productId }),
  'find-by-id': (ids) => ({ query: ids.productId }),
  // A2 — the ad reads, aimed at the seeded campaign where they take one (business B's reads as not found from A).
  // A10 — undo of an ad change set (it needs money: refused for a person without it).
  'undo-ad-change': () => ({ changeSetId: 'none' }),
  'undo-worse-ad-change': () => ({ judgementId: 'none' }),
  'apply-brain-harvest': () => ({ harvestId: 'none' }),
  // Keyword Harvest page (lane HCORE) — a candidate of no product of this business: refused, nothing read of another.
  'apply-harvest': () => ({ items: [{ candidateId: 'IT|none|touring jacket' }] }),
  // Keyword Harvest page (lane HMCP) — the page's reads on the engine (money only under its money keys) and its skip
  // (Nexus only, names no money): the seeded product's candidates, history and places; a skip of one of its terms.
  'harvest-candidates': () => ({ market: 'IT' }),
  'harvest-history': () => ({ market: 'IT' }),
  'harvest-destinations': (ids) => ({ market: 'IT', productId: ids.productId }),
  'skip-harvest-terms': (ids) => ({ ids: [`IT|${ids.productId}|money jacket`], period: '7d' }),
  // HMCP round 2 — the Rules and Sources views (reads), the archive of a rule and a source pause (Nexus only, no money).
  'harvest-rules': () => ({ view: 'list' }),
  'harvest-sources': () => ({ market: 'IT' }),
  'set-harvest-rules': (ids) => ({ op: 'archive', ids: [ids.automationRuleId] }),
  'set-harvest-sources': (ids) => ({ op: 'pause', market: 'IT', adGroupIds: [ids.adGroupId] }),
  // AB-15 — the kill switch of one lever of the seeded product (Nexus only; nothing seeded is money).
  'set-brain-kill-switch': (ids) => ({ op: 'kill', lever: 'budgets', productId: ids.productId, market: 'IT', why: 'test stop' }),
  // AB-20 — the duplicate writers of the seeded product (Nexus only; it is not enrolled, so a refusal naming it either way).
  'retire-ads-writers': (ids) => ({ op: 'retire', productId: ids.productId, market: 'IT' }),
  // A6 — campaign budget and placements (they need money: refused for a person without it).
  'set-campaign-budget': (ids) => ({ campaignId: ids.campaignId, dailyBudgetCents: 2500 }),
  'set-placement-multipliers': (ids) => ({ campaignId: ids.campaignId, topOfSearchPct: 30 }),
  // W4-7 — budgets (they need money: refused for a person without it): a plan for the seeded campaign's market, a new
  // schedule and a new pool for it, its restore to baseline (it has none: a refusal either way), and the read.
  'set-monthly-ad-budget': (ids) => ({ market: 'IT', monthlyBudgetCents: 50000, stopOverSpend: true, campaignLimits: [{ campaignId: ids.campaignId, minCents: null, maxCents: 4000 }] }),
  'set-budget-schedule': (ids) => ({ op: 'create', name: 'Money schedule', campaignIds: [ids.campaignId], windows: [{ day: 1, start: '08:00', end: '12:00', adj: 'incPct', value: 20 }] }),
  'set-budget-pool': (ids) => ({ op: 'create', name: 'Money pool', totalDailyBudgetCents: 5000, add: [{ campaignId: ids.campaignId }] }),
  'restore-budget-baselines': (ids) => ({ campaignIds: [ids.campaignId] }),
  'ad-budgets': () => ({ market: 'IT' }),
  // A7 — a selection moved by a percent (it needs money: refused for a person without it).
  'bulk-ad-bid-change': (ids) => ({ campaignId: ids.campaignId, percent: 10 }),
  // A8 — the no-pause stop shows counts only (no money needed); a restore lists the bids it puts back (money needed).
  'suppress-campaign': (ids) => ({ campaignId: ids.campaignId }),
  'restore-campaign': (ids) => ({ campaignId: ids.campaignId }),
  // A12 — the live-write allowlist (no money in it).
  'set-campaign-live-writes': (ids) => ({ campaignId: ids.campaignId, enabled: true }),
  'set-bid-brain-enrollment': (ids) => ({ campaignId: ids.campaignId, op: 'live' }),
  // AA-W2-12 — a real pause and an enable name the budgets that stop or start spending (they need money).
  'pause-ads': (ids) => ({ campaignIds: [ids.campaignId] }),
  'enable-ads': (ids) => ({ campaignIds: [ids.campaignId] }),
  // AA-W2-13 — an archive names the budgets that stop for good (it needs money).
  'archive-ads': (ids) => ({ campaignIds: [ids.campaignId] }),
  // W4-3 — portfolios: the read hides each cap and its spend from a person without ad-spend money; the two changes
  // name budget caps and the campaigns' strategy facts (they need money: refused for a person without it).
  'ad-portfolios': () => ({ market: 'IT', days: 30 }),
  'set-portfolio': () => ({ op: 'create', market: 'IT', name: 'Money portfolio' }),
  'set-campaign-settings': (ids) => ({ campaignIds: [ids.campaignId], biddingStrategy: 'manual' }),
  // W4-5 — targets, negatives and a harvest name bids, spend and orders (they need money: refused for a person without
  // it); a harvest destination names no money (Nexus only: its preview reads the campaign's ad group).
  'add-ad-targets': (ids) => ({ adGroupId: ids.adGroupId, keywords: [{ text: 'money jacket', matchType: 'EXACT', bidCents: 45 }] }),
  'add-negative-targets': (ids) => ({ adGroupIds: [ids.adGroupId], keywords: [{ text: 'money free', matchType: 'NEGATIVE_EXACT' }] }),
  'retire-negatives': (ids) => ({ negativeIds: [ids.campaignId] }),
  'harvest-search-term': (ids) => ({ query: 'money cheap jacket', sourceAdGroupId: ids.adGroupId, destAdGroupId: ids.adGroupId, negateSource: false }),
  'set-harvest-destination': (ids) => ({ scope: 'campaign', scopeId: ids.campaignId, adGroupId: ids.adGroupId }),
  // W3-3 — stock-aware bids: the read shows units and days (no money); the two changes list bids (they need money).
  'ad-stock-risk': (ids) => ({ campaignIds: [ids.campaignId], show: 'all' }),
  'lower-ad-bids-for-stock': (ids) => ({ campaignIds: [ids.campaignId] }),
  'restore-ad-bids-after-stock': (ids) => ({ campaignIds: [ids.campaignId] }),
  'set-campaign-target-acos': (ids) => ({ campaignIds: [ids.campaignId], targetAcosPct: 25 }),
  // Ads autonomy W1-2 — the strategy for the seeded campaign's market: its targets, bids and caps are money.
  'ads-strategy': (ids) => ({ market: 'IT', campaignId: ids.campaignId }),
  'bid-brain': (ids) => ({ view: 'why', campaignId: ids.campaignId }),
  // AB-3 — the brain's map of one campaign (every lever's owner, the writers set up and those that wrote).
  'ads-brain': (ids) => ({ view: 'map', campaignId: ids.campaignId }),
  // Ads playbook PB-2 — the seeded product's playbook in IT: its daily budget and base bid are money, and so are the
  // strategy's numbers shown beside it.
  'ads-playbook': (ids) => ({ market: 'IT', productId: ids.productId }),
  // Ads playbook PB-3 — a product row's change: its budget and bids are money (a person without them is refused).
  'set-ads-playbook': (ids) => ({ channel: 'AMAZON', kind: 'playbook', market: 'IT', level: 'product', productId: ids.productId, values: { nameToken: 'TESTTOKEN' } }),
  // Ads autonomy W1-3 — needs financials.adspend.view (targets, bids and caps are ad-spend money): a person without
  // money is refused outright. The seeded market strategy's highest bid lowered: a preview, nothing written.
  'set-ads-strategy': () => ({ channel: 'AMAZON', market: 'IT', level: 'market', values: { maxBidCents: 4242 } }),
  // A14/A15 — the eBay ad changes (they need money: refused for a person without it).
  'set-ebay-ad-rates': () => ({ ebayCampaignId: 'none', rates: [{ ebayItemId: '110000000001', ratePct: 5 }] }),
  'promote-ebay-listings': () => ({ ebayCampaignId: 'none', ads: [{ ebayItemId: '110000000001' }] }),
  'set-ebay-campaign-budget': () => ({ ebayCampaignId: 'none', dailyBudgetCents: 1500 }),
  'ebay-keywords-change': () => ({ ebayCampaignId: 'none', keywordBids: [{ ebayKeywordId: 'none', bidCents: 40 }] }),
  'create-ebay-campaign': () => ({ market: 'EBAY_IT', name: 'Money launch' }),
  // PB-5a — a build's campaigns name budgets and bids (it needs money: refused for a person without it); the seeded
  // product has no playbook row, so the answer is a refusal either way.
  'apply-ads-playbook': (ids) => ({ op: 'build', market: 'IT', productId: ids.productId }),
  // B-3 — a one-off SP Super Wizard set names budgets and bids (it needs money: refused for a person without it).
  'build-sp-wizard-campaigns': (ids) => ({ market: 'IT', productGroupName: 'Money set', skus: [ids.productId], structure: 'standard', keywords: { category: ['jacket'] }, dailyBudgetCents: 1500, defaultBidCents: 50 }),
  // B-1 — a copy names budgets and bids (it needs money: refused for a person without it); the seeded campaign is its source.
  'replicate-ad-structure': (ids) => ({ sourceMarket: 'IT', campaignIds: [ids.campaignId], sourceProductToken: 'TEST', market: 'IT', productToken: 'COPY', skus: [ids.sku] }),
  // A11 — a new campaign's plan names a budget and bids (it needs money: refused for a person without it).
  'create-ad-campaign': (ids) => ({ market: 'IT', name: 'Money launch', skus: [ids.productId], dailyBudgetCents: 1500, defaultBidCents: 50, keywords: [{ text: 'jacket', matchType: 'EXACT' }] }),
  // W4-1 — the hourly plans: the read shows placement % and base bids under money keys (stripped for a person without
  // money; business B's plan never shows from A); a plan change needs money (refused for a person without it).
  'ad-hourly-plans': (ids) => ({ campaignId: ids.campaignId }),
  'set-hourly-bid-plan': (ids) => ({ op: 'rename', planId: ids.hourlyPlanId, name: 'Money plan renamed' }),
  // AB-13 — the brain's painting of the seeded plan (none stored: refused, and it needs money).
  'apply-brain-hourly-plan': (ids) => ({ planId: ids.hourlyPlanId }),
  // One brain — enrolling the seeded product in IT (a preview, nothing written; it needs money: the brain decides budgets).
  'set-ads-brain': (ids) => ({ op: 'enroll', productId: ids.productId, market: 'IT' }),
  // W4-6 — the ad groups of the seeded campaign (default bids and metrics are money, stripped for a person without it);
  // a new ad group, product ads and an ad group change name bids (they need money: refused for a person without it).
  'ad-groups': (ids) => ({ campaignId: ids.campaignId, status: 'all' }),
  'create-ad-group': (ids) => ({ campaignId: ids.campaignId, name: 'Money group', defaultBidCents: 40, skus: [ids.sku], keywords: [{ text: 'jacket', matchType: 'EXACT' }] }),
  'add-product-ads': (ids) => ({ adGroupId: ids.adGroupId, skus: [ids.sku] }),
  'set-ad-group': (ids) => ({ adGroupId: ids.adGroupId, defaultBidCents: 30 }),
  // B-2 — an AI goal's plan names budgets and bids (it needs money: refused for a person without it).
  'create-ai-goal-campaigns': (ids) => ({ market: 'IT', name: 'Money goal', goalProducts: [{ sku: ids.productId, dailyBudgetCents: 1500 }], seedKeywords: ['jacket'] }),
  // Ads autonomy W4-1 — a run report states each market's spend and sales (it needs money: refused for a person
  // without it); the run history shows them under the money keys only.
  'report-ads-run': () => ({ op: 'finish', markets: [{ market: 'IT', lines: ['Money test run'] }] }),
  'ads-manager-runs': () => ({ days: 7 }),
  // W4-2 — the business's expected report time (no money; a preview, nothing written).
  'set-ads-report-time': () => ({ time: '08:30', timeZone: 'Europe/Rome' }),
  'ads-overview': () => ({}),
  'ad-campaigns': () => ({}),
  'ad-targets': (ids) => ({ campaignId: ids.campaignId, status: 'all' }),
  // SD reports below the campaign (2026-10-20) — what shoppers bought after a Display ad: sales are money.
  'ad-purchased-products': (ids) => ({ campaignId: ids.campaignId }),
  'ad-search-terms': (ids) => ({ campaignId: ids.campaignId }),
  // Negative Targeting (#546): every view of the page's read, in the seeded campaign; money stripped, one business.
  'ad-waste': (ids) => ({ view: 'rows', show: 'all', campaignId: ids.campaignId }),
  'ad-changes': (ids) => ({ campaignId: ids.campaignId }),
  'ad-recommendations': (ids) => ({ campaignId: ids.campaignId }),
  // T4 — an eBay campaign's keywords: bids and fees are money.
  'ebay-ad-details': (ids) => ({ view: 'keywords', campaignId: ids.ebayCampaignId }),
  // Google Ads step 1b — the Google ad details: no business here has a Google sign-in, so each answers why there is
  // nothing to read (no money, nothing of the other business); google-ad-details.vitest.test.ts reads every view.
  'google-ad-details': () => ({ view: 'keywords' }),
  // Google Ads changes (2026-10-15) — the live read and the change tools: no business here has a Google Ads account, so
  // each answers why there is nothing to read or change, before any Google call (google-ads-change.tools.vitest.test.ts
  // runs them on an account).
  'google-ads-live': () => ({ view: 'campaigns' }),
  // Meta ads step 1: the connection as Nexus keeps it (no Meta call; this seed has no Meta connection, so it says so).
  'meta-connection': () => ({ view: 'summary' }),
  'set-meta-connection': () => ({ adAccountId: '1234567890' }),
  // Meta ads step 2: the stored read answers (empty: no Meta account here); the chosen list needs no call; the live reads
  // refuse in words because no business here has Meta (meta-ads-read.tools.vitest.test.ts runs them on an account).
  'meta-ad-accounts': () => ({ list: 'chosen' }),
  'meta-ads-overview': () => ({ view: 'overview' }),
  'meta-ads-live': () => ({ view: 'campaigns' }),
  'meta-ads-graph-read': () => ({ path: 'act_1234567890/campaigns' }),
  // Meta ads step 17: the write base's status change refuses in words here (no business has Meta; its own test runs it).
  'set-meta-status': () => ({ items: [{ kind: 'campaign', id: '120000000000001' }], status: 'PAUSED' }),
  // Meta ads step 18: the settings changes refuse in words here (no business has Meta; their own test runs them).
  'set-meta-campaign': () => ({ campaignId: '120000000000001', dailyBudgetCents: 5000 }),
  'set-meta-ad-set': () => ({ adSetId: '120000000000002', bidAmountCents: 150 }),
  'set-meta-budget-schedule': () => ({ action: 'switch', level: 'campaign', objectId: '120000000000001', enabled: false }),
  // Meta ads step 19: the creates and copies refuse in words here (no business has Meta; their own test runs them).
  'create-meta-campaign': () => ({ name: 'Campaign A', objective: 'OUTCOME_SALES', dailyBudgetCents: 5000 }),
  'create-meta-ad-set': () => ({ campaignId: '120000000000001', name: 'Ad set B', optimizationGoal: 'LINK_CLICKS', targeting: { countries: ['IT'] } }),
  'copy-meta-ads': () => ({ kind: 'campaign', sourceId: '120000000000001' }),
  // Meta ads step 22: the delete refuses in words here (no business has Meta; its own test runs it).
  'remove-meta-ads-items': () => ({ items: [{ kind: 'campaign', id: '120000000000001' }], confirmDelete: true }),
  // Meta ads step 21: labels, value rules and reach & frequency refuse in words here (no business has Meta; their own test runs them).
  'set-meta-labels': () => ({ action: 'add', objects: [{ kind: 'campaign', id: '120000000000001' }], labelNames: ['Label A'] }),
  'set-meta-value-rules': () => ({ action: 'detach', adSetId: '120000000000002' }),
  'create-meta-reach-frequency': () => ({ action: 'cancel', predictionId: '120000000000090' }),
  // Meta ads step 28: recommendations and experiments refuse in words here (no business has Meta; their own test runs them).
  'apply-meta-recommendations': () => ({ signature: '1234567' }),
  'create-meta-experiment': () => ({ kind: 'ab-test', name: 'Test A', startTime: '2099-01-01T00:00:00Z', endTime: '2099-01-15T00:00:00Z', cells: [{ name: 'A', percent: 50, adSetIds: ['120000000000002'] }, { name: 'B', percent: 50, adSetIds: ['120000000000003'] }] }),
  'set-meta-experiment': () => ({ action: 'update', studyId: '120000000000041', name: 'Test B' }),
  'end-meta-experiment': () => ({ studyId: '120000000000041', endAt: '2099-01-01T00:15:00Z' }),
  // Meta ads step 29: Meta's rules refuse in words here (no business has Meta; their own test runs them).
  'set-meta-ad-rule': () => ({ action: 'status', ruleId: '120000000000101', enabled: false }),
  'remove-meta-ad-rule': () => ({ ruleId: '120000000000101', confirmDelete: true }),
  // Meta ads step 39: the brand-safety changes refuse in words here (no business has Meta; their own test runs them).
  'set-meta-brand-safety': () => ({ adSets: [{ adSetId: '120000000000002', addCategories: ['gambling'] }] }),
  'set-meta-block-list': () => ({ action: 'apply-account', blockListId: '120000000000601' }),
  'remove-meta-block-list': () => ({ kind: 'publisher', blockListId: '120000000000601', confirmDelete: true }),
  // Meta ads step 36: lead forms and test leads refuse in words here (no business has Meta; their own test runs them).
  'create-meta-lead-form': () => ({ name: 'Form A', questions: [{ type: 'FULL_NAME' }, { type: 'EMAIL' }], privacyPolicy: { url: 'https://example.com/privacy' } }),
  'set-meta-lead-form': () => ({ action: 'archive', formId: '600000000000001' }),
  // Meta ads step 30 part 2: the webhook and alert subscription changes refuse in words here (their own test runs them).
  'set-meta-webhooks': () => ({ action: 'connect-ad-account' }),
  'set-meta-alert-subscription': () => ({ action: 'create', eventType: 'OBJECT_CREATED', entityType: 'CAMPAIGN' }),
  'remove-meta-alert-subscription': () => ({ subscriptionId: '120000000000040', confirmDelete: true }),
  // Meta ads step 20: targeting, placements and the account's controls refuse in words here (no business has Meta; their own test runs them).
  'set-meta-targeting': () => ({ adSets: [{ adSetId: '120000000000002', ageMin: 21 }] }),
  'set-meta-placements': () => ({ adSets: [{ adSetId: '120000000000002', advantagePlacements: true }] }),
  'set-meta-account-controls': () => ({ ageMin: 21 }),
  // Meta ads step 34: the catalog changes refuse in words here (no business has Meta; their own test runs them).
  'create-meta-catalog': () => ({ name: 'Catalog A' }),
  'set-meta-catalog': () => ({ action: 'settings', catalogId: '120000000000100', name: 'Catalog B' }),
  'set-meta-catalog-access': () => ({ action: 'unshare', catalogId: '120000000000100', partnerBusinessId: '120000000000091' }),
  'set-meta-product-set': () => ({ action: 'change', productSetId: '120000000000110', name: 'Set B' }),
  'remove-meta-catalog-items': () => ({ kind: 'product-set', productSetId: '120000000000110', confirmDelete: true }),
  // Meta ads step 40: the account's own settings refuse in words here (no business has Meta; their own test runs them).
  'set-meta-account-settings': () => ({ name: 'Shop A ads' }),
  'set-meta-spend-cap': () => ({ action: 'set', capCents: 50000 }),
  'set-meta-insights-features': () => ({ feature: 'impression_device' }),
  // Meta ads step 37: a comment change refuses in words here (no business has Meta; its own test runs it).
  'set-meta-comments': () => ({ action: 'hide', platform: 'facebook', postId: '120000000000010_500000000000001', commentId: '500000000000001_900000000000001' }),
  // Meta ads step 24: a post change refuses in words here (no business has Meta; its own test runs it).
  'create-meta-page-post': () => ({ format: 'text', publish: 'dark', message: 'Shop A news' }),
  'set-meta-page-post': () => ({ postId: '120000000000010_500000000000001', hidden: true }),
  'remove-meta-page-post': () => ({ platform: 'facebook', postId: '120000000000010_500000000000001', confirmDelete: true }),
  'create-meta-instagram-post': () => ({ kind: 'image', image: { imageUrl: 'https://example.com/a.jpg' }, caption: 'Shop A news' }),
  // Meta ads step 41: people and partner access refuse in words here (no business has Meta; their own test runs them).
  'set-meta-user-access': () => ({ asset: 'ad-account', action: 'set', personId: '120000000000002', tasks: ['ANALYZE'] }),
  'set-meta-partner-access': () => ({ action: 'share', asset: 'ad-account', partnerBusinessId: '120000000000070', permittedTasks: ['ANALYZE'] }),
  // Meta ads step 35: item, feed and Instagram tag changes refuse in words here (no business has Meta; their own test runs them).
  'set-meta-catalog-items': () => ({ action: 'update', catalogId: '120000000000100', items: [{ retailerId: 'SKU-A', availability: 'in stock' }] }),
  'set-meta-catalog-feed': () => ({ action: 'labels', catalogId: '120000000000100', feedId: '120000000000130', via: 'shopify-feed', labelItems: [{ retailerId: 'SKU-A', internalLabels: ['summer'] }] }),
  'set-meta-instagram-product-tags': () => ({ action: 'tag', mediaId: '170000000000001', tags: [{ productId: '120000000000120', x: 0.5, y: 0.8 }] }),
  // Meta ads step 38: each refuses in words here (no business has Meta; meta-ads-messaging-changes.tools.vitest.test.ts runs them).
  'create-meta-message': () => ({ action: 'message', platform: 'messenger', personId: '300000000000001', text: 'Your parcel ships today.' }),
  'set-meta-conversation-labels': () => ({ action: 'create', name: 'return asked' }),
  'set-meta-message-templates': () => ({ platform: 'messenger', action: 'create', name: 'order_update', language: 'it_IT', category: 'UTILITY', body: { text: 'Your order {{1}} ships today.', examples: ['1001'] } }),
  'set-meta-messaging-setup': () => ({ section: 'nlp', nlpEnabled: false }),
  // Meta ads step 42: each refuses in words here (no business has Meta; meta-ads-business-admin.tools.vitest.test.ts runs them).
  'set-meta-business-settings': () => ({ twoFactorType: 'admin_required' }),
  'set-meta-business-people': () => ({ action: 'invite', role: 'employee' }),
  'create-meta-system-user': () => ({ action: 'create', name: 'Shop A reports', role: 'employee' }),
  // Meta ads step 43: each refuses in words here (no business has Meta; the step's tools tests run them).
  'set-meta-business-assets': () => ({ action: 'claim-page', pageId: '120000000000010' }),
  'remove-meta-business-asset': () => ({ asset: 'page', id: '120000000000010' }),
  'create-meta-ad-account': () => ({ name: 'Shop A outlet' }),
  'create-meta-appeal': () => ({ subject: 'ad-account' }),
  'create-meta-backed-account': () => ({ kind: 'instagram-for-page' }),
  'set-meta-billing': () => ({ action: 'rename-group', invoiceGroupId: '120000000000310', name: 'Group B' }),
  // Meta ads step 9: no business here has Meta, so both refuse in words before any call.
  'meta-targeting-search': () => ({ kind: 'interest', q: 'helmet' }),
  'meta-targeting-check': () => ({ check: 'reach', targeting: { geo_locations: { countries: ['IT'] } } }),
  // Meta ads step 6: each tool's default view refuses in words (no business here has Meta; meta-ads-objects.tools.vitest.test.ts
  // runs every view on an account).
  'meta-campaigns': () => ({ view: 'list' }),
  'meta-ad-sets': () => ({ view: 'list' }),
  'meta-ad-details': () => ({ view: 'ads' }),
  'meta-labels': () => ({ view: 'labels' }),
  'meta-value-rules': () => ({ view: 'sets' }),
  // Meta ads step 10: the media, post, Instagram, preview and Instant Experience reads refuse in words because no business
  // here has Meta (meta-ads-media.tools.vitest.test.ts runs them on an account).
  'meta-media-library': () => ({ view: 'images' }),
  'meta-page-posts': () => ({ view: 'feed' }),
  'meta-instagram-media': () => ({ view: 'media' }),
  'meta-ad-preview': () => ({ view: 'ad', adId: '120000000000001' }),
  'meta-instant-experiences': () => ({ view: 'list' }),
  // Meta ads step 16: no business here has Meta, so each refuses in words before any call.
  'meta-partnership-content': () => ({ view: 'search' }),
  'meta-ad-library': () => ({ view: 'search', searchTerms: 'casco', countries: ['IT'] }),
  'meta-brand-safety': () => ({ view: 'block-lists' }),
  'meta-webhooks': () => ({ view: 'all' }),
  // Meta ads step 8: the three reads refuse in words here (no business has Meta; meta-ads-optimize.tools.vitest.test.ts runs them).
  'meta-recommendations': () => ({ view: 'overview' }),
  'meta-experiments': () => ({ view: 'list' }),
  'meta-ad-rules': () => ({ view: 'list' }),
  // Meta ads step 14: each refuses in words because no business here has Meta (meta-ads-engagement.tools.vitest.test.ts
  // runs every view on an account).
  'meta-lead-forms': () => ({ view: 'list' }),
  'meta-leads': () => ({ view: 'form', formId: '600000000000001' }),
  'meta-comments': () => ({ view: 'post', postId: '120000000000010_500000000000001' }),
  // Meta ads step 12: the catalog reads refuse in words because no business here has Meta (meta-ads-catalog.tools.vitest.test.ts
  // runs every view on an account).
  'meta-catalogs': () => ({ view: 'list' }),
  'meta-catalog-items': () => ({ view: 'list', catalogId: '120000000000700' }),
  'meta-catalog-feeds': () => ({ view: 'list', catalogId: '120000000000700' }),
  'meta-catalog-health': () => ({ view: 'readiness', catalogId: '120000000000700' }),
  // Meta ads step 3: each tool's default view refuses in words because no business here has Meta
  // (meta-ads-account.tools.vitest.test.ts runs every view on an account).
  'meta-ad-account': () => ({ view: 'settings' }),
  'meta-billing': () => ({ view: 'spend' }),
  'meta-account-access': () => ({ view: 'people' }),
  // Meta ads step 5: the health summary is Nexus's own records (no Meta here: it says so); the history refuses in words
  // (meta-ads-health.tools.vitest.test.ts runs every view on an account).
  'meta-account-health': () => ({ view: 'summary' }),
  'meta-activity-log': () => ({ scope: 'account' }),
  // Meta ads step 11: no business here has Meta, so both refuse in words before any call.
  'meta-audiences': () => ({ view: 'list' }),
  'meta-datasets': () => ({ view: 'sources' }),
  // Meta ads step 13: refused in words because no business here has Meta (meta-ads-commerce.tools.vitest.test.ts runs every view).
  'meta-product-sets': () => ({ view: 'list', catalogId: '120000000000700' }),
  'meta-commerce': () => ({ view: 'accounts' }),
  'meta-instagram-product-tags': () => ({ view: 'eligibility' }),
  // Meta ads step 23: an upload refuses in words before any fetch or call (no business here has Meta; its own test runs it).
  'create-meta-media': () => ({ kind: 'image', images: [{ libraryImageId: 'da_test_asset' }] }),
  // Meta ads step 25: a creative refuses in words before any call (no business here has Meta; its own test runs it).
  'create-meta-creative': () => ({ name: 'Creative A', story: { link_data: { link: 'https://www.example.com/', message: 'Hello', image_hash: 'abc123' } } }),
  'set-meta-creative': () => ({ creativeId: '120000000000301', name: 'Creative B' }),
  // Meta ads step 7: each refuses in words because no business here has Meta (meta-ads-insights.tools.vitest.test.ts runs
  // every view on an account).
  'meta-ads-numbers': () => ({ view: 'numbers' }),
  'meta-ads-report': () => ({ action: 'status', reportRunId: '6000000000001' }),
  'meta-ads-saved-reports': () => ({ view: 'mmm-reports' }),
  // Meta ads step 31: no business here has Meta, so each refuses in words before any call.
  'create-meta-audience': () => ({ kind: 'customer_list', name: 'List A' }),
  'set-meta-audience': () => ({ audienceId: '120000000000040', name: 'List B' }),
  'set-meta-audience-members': () => ({ mode: 'opt_out_everywhere' }),
  'set-meta-audience-sharing': () => ({ audienceId: '120000000000040', action: 'share', adAccountIds: ['1234567891'] }),
  'remove-meta-audience': () => ({ audienceIds: ['120000000000040'], confirmDelete: true }),
  // Meta ads step 26: a boost and a partnership change refuse in words before any call (no business here has Meta).
  'create-meta-boost': () => ({ name: 'Boost A', source: 'facebook-post', postId: '120000000000010_500000000000001' }),
  'set-meta-partnership-access': () => ({ action: 'approve-creators', creators: [{ instagramId: '17841400000000099' }] }),
  // Meta ads step 27: an ad refuses in words before any call (no business here has Meta).
  'create-meta-ad': () => ({ name: 'Ad A', adSetId: '120000000000002', creativeId: '120000000000301' }),
  'set-meta-ad': () => ({ adId: '120000000000003', name: 'Ad B' }),
  // Meta ads step 32: no business here has Meta, so each refuses in words before any call.
  'create-meta-dataset': () => ({ name: 'Shop A dataset' }),
  'set-meta-dataset': () => ({ pixelId: '120000000000050', name: 'Shop A dataset' }),
  'set-meta-dataset-access': () => ({ pixelId: '120000000000050', action: 'connect-ad-account' }),
  'set-meta-custom-conversion': () => ({ action: 'update', customConversionId: '120000000000060', name: 'Shop A thanks' }),
  'remove-meta-signal-items': () => ({ items: [{ kind: 'customConversion', id: '120000000000060' }], confirmDelete: true }),
  // Meta ads step 33: refuses in words (the business's switch is off; no business here has Meta).
  'upload-meta-events': () => ({ orderIds: ['order-1'], manualAs: 'phone_call' }),
  // Meta ads step 27b: no business here has Meta, so each refuses in words before any call.
  'create-meta-instant-experience': () => ({ name: 'Experience A', parts: [{ type: 'text', text: 'Hello' }] }),
  'set-meta-instant-experience': () => ({ action: 'hide', canvasId: '120000000000701' }),
  // Meta ads step 15: each refuses in words because no business here has Meta (meta-ads-messaging.tools.vitest.test.ts runs every view).
  'meta-conversations': () => ({ view: 'messenger' }),
  'meta-message-templates': () => ({ view: 'messenger' }),
  'meta-messaging-setup': () => ({ view: 'profile' }),
  // Meta ads step 4: each tool's default view refuses in words because no business here has Meta.
  'meta-business': () => ({ view: 'portfolio' }),
  'meta-business-people': () => ({ view: 'people' }),
  'meta-business-assets': () => ({ view: 'pages' }),
  'meta-business-partners': () => ({ view: 'agencies' }),
  // Programme 2, G1: live numbers and the GAQL catch-all (google-ads-live.tools.vitest.test.ts runs them on an account).
  'google-ads-numbers': () => ({ level: 'campaign' }),
  'google-ads-query': () => ({ query: 'SELECT campaign.id, metrics.cost_micros FROM campaign' }),
  'set-google-budget': () => ({ amounts: [{ budgetId: '11', budgetCents: 1000 }] }),
  'set-google-negative-list': () => ({ listId: '31', addKeywords: [{ text: 'gratis', matchType: 'PHRASE' }] }),
  'set-google-account-exclusions': () => ({ add: [{ kind: 'placement', value: 'example.com' }] }),
  'set-google-campaign-exclusions': () => ({ campaignId: '21', add: [{ kind: 'content-label', value: 'TRAGEDY' }] }),
  'set-google-exclusion-list': () => ({ create: { name: 'List Z', type: 'NEGATIVE_PLACEMENTS' } }),
  // PR 6: build, copy and the check of a build.
  'build-google-campaigns': () => ({ campaigns: [{ type: 'SEARCH', name: 'Search Z', budget: { dailyBudgetCents: 500 } }] }),
  'copy-google-campaign': () => ({ campaignId: '21', name: 'Copy Z' }),
  // Programme 2 G10: Performance Max build / copy / change and customer acquisition (google-ads-pmax.tools test).
  'build-google-pmax': () => ({ campaigns: [{ name: 'PMax Z', dailyBudgetCents: 500, bidding: { strategy: 'MAXIMIZE_CONVERSIONS' } }] }),
  'copy-google-pmax': () => ({ campaignId: '21', name: 'PMax copy' }),
  'set-google-pmax': () => ({ campaignId: '21', automation: { finalUrlExpansion: false } }),
  'set-google-customer-acquisition': () => ({ campaignId: '21', mode: 'ONLY_NEW' }),
  // Programme 2 G14b: a page feed (URL inclusions) of the account.
  'set-google-page-feed': () => ({ pageFeedId: '77', addUrls: [{ url: 'https://shop.example/a' }] }),
  'enable-google-pmax-brand-guidelines': () => ({ campaignId: '21', confirmIrreversible: true }),
  'check-google-ads-build': () => ({ campaigns: [{ type: 'SEARCH', name: 'Search Z', budget: { dailyBudgetCents: 500 } }] }),
  'create-google-campaign': () => ({ type: 'SEARCH', name: 'Search A', dailyBudgetCents: 500 }),
  'set-google-campaign': () => ({ campaignId: '21', searchPartners: false }),
  'set-google-targeting': () => ({ campaignId: '21', addLocations: [{ id: '2380' }] }),
  // Programme 2 G2 — audiences and demographics: no Google Ads account here either (google-ads-audiences.tools test).
  'set-google-audiences': () => ({ campaignId: '21', add: [{ kind: 'USER_LIST', id: '301' }] }),
  'set-google-demographics': () => ({ campaignId: '21', changes: [{ dimension: 'AGE_RANGE', value: 'AGE_RANGE_18_24', adGroupId: '51', exclude: true }] }),
  'set-google-status': () => ({ items: [{ kind: 'campaign', id: '21' }], status: 'PAUSED' }),
  'remove-google-ads-items': () => ({ items: [{ kind: 'campaign', id: '21' }], confirmRemove: true }),
  'set-google-product-groups': () => ({ campaignId: '21', adGroupId: '51', itemIds: ['sku-1'], bidCents: 30 }),
  // G4: a Shopping campaign's inventory filter and Shopping settings (google-ads-shopping.tools test).
  'set-google-inventory-filter': () => ({ campaignId: '21', filter: [{ dimension: 'BRAND', value: 'Brand A' }] }),
  'set-google-shopping-settings': () => ({ campaignId: '21', localInventory: false }),
  'create-google-rsa': () => ({ campaignId: '21', adGroupId: '51', pauseAdIds: ['701'] }),
  'set-google-assets': () => ({ campaignId: '21', callouts: ['Free returns'] }),
  // Google Ads changes PR 3 — ad groups, keywords, negatives: no Google Ads account here either (google-ads-keywords.tools test).
  'set-google-ad-groups': () => ({ campaignId: '21', change: [{ adGroupId: '51', defaultBidCents: 40 }] }),
  'set-google-keywords': () => ({ campaignId: '21', bids: [{ keywordId: '51~601', bidCents: 40 }] }),
  'set-google-negatives': () => ({ campaignId: '21', add: [{ text: 'gratis', matchType: 'PHRASE' }] }),
  // Programme 2 G3 — edit in place, URLs and tracking, replace and move: no Google Ads account here either (google-ads-edit.tools test).
  'edit-google-rsa': () => ({ ads: [{ id: '51~701', finalUrl: 'https://shop.example/a' }] }),
  'edit-google-assets': () => ({ assets: [{ assetId: '9', calloutText: 'Free returns' }] }),
  // Programme 2 G6 — assets of every type at every level: no Google Ads account here either (google-ads-assets-all.tools test).
  'add-google-assets': () => ({ callouts: ['Free returns'], linkTo: [{ level: 'account' }] }),
  'set-google-asset-links': () => ({ items: [{ level: 'campaign', campaignId: '21', assetId: '9', fieldType: 'CALLOUT', action: 'pause' }] }),
  'set-google-urls': () => ({ items: [{ level: 'campaign', id: '21', finalUrlSuffix: 'src=google' }] }),
  // Programme 2 G11 — Demand Gen, Display and App campaigns: no Google Ads account here either (google-ads-campaign-types.tools test).
  'create-google-demand-gen-campaign': () => ({ name: 'Shop DG', dailyBudgetCents: 2000, bidding: { strategy: 'MAXIMIZE_CLICKS' }, adGroups: [{ name: 'Group A' }] }),
  'create-google-display-campaign': () => ({ name: 'Shop Display', dailyBudgetCents: 2000, adGroups: [{ name: 'Group A', defaultBidCents: 30 }] }),
  'create-google-app-campaign': () => ({ name: 'Shop App', dailyBudgetCents: 2000, app: { appId: 'com.example.app', appStore: 'GOOGLE_APP_STORE', goal: 'OPTIMIZE_INSTALLS_WITHOUT_TARGET_INSTALL_COST' }, adGroups: [{ name: 'Group A' }] }),
  'add-google-campaign-type-ads': () => ({ campaignId: '21', adGroups: [{ name: 'Group B' }] }),
  'set-google-campaign-type': () => ({ campaignId: '21', name: 'Shop New' }),
  'edit-google-campaign-type-ads': () => ({ ads: [{ id: '51~701', headlines: ['New A'] }] }),
  'replace-google-keywords': () => ({ campaignId: '21', keywords: [{ keywordId: '51~601', matchType: 'PHRASE' }], confirmRemove: true }),
  'move-google-ads': () => ({ campaignId: '21', adGroupId: '51', toAdGroupId: '52', adIds: ['701'], confirmRemove: true }),
  // G5 — labels, Google's recommendations and portfolio bid strategies: no Google Ads account here either (their own tests).
  'set-google-labels': () => ({ create: [{ name: 'Label Z' }] }),
  'remove-google-labels': () => ({ labelIds: ['61'], confirmRemove: true }),
  'apply-google-recommendations': () => ({ recommendations: [{ recommendationId: 'r-1', budgetCents: 1500 }] }),
  'dismiss-google-recommendations': () => ({ recommendationIds: ['r-1'] }),
  'set-google-auto-apply': () => ({ types: [{ type: 'KEYWORD', status: 'PAUSED' }] }),
  'set-google-account-settings': () => ({ autoTagging: true }),
  'set-google-user-access': () => ({ action: 'change-role', userId: '61', role: 'READ_ONLY' }),
  'set-google-account-links': () => ({ action: 'link-merchant-center', merchantCenterId: '555' }),
  'set-google-billing': () => ({ action: 'change-account-budget', accountBudgetId: '91', spendingLimitCents: 50000 }),
  // Programme 2 G12: Merchant Center (google-ads-merchant.tools.vitest.test.ts runs them on an account).
  'google-merchant-live': () => ({ view: 'overview' }),
  'set-google-merchant-products': () => ({ action: 'set', dataSourceId: '71', offerId: 'SKU-A', contentLanguage: 'it', feedLabel: 'IT', attributes: { customLabel0: 'top' } }),
  'set-google-merchant-data-sources': () => ({ action: 'create-supplemental', displayName: 'Nexus A' }),
  'set-google-merchant-promotions': () => ({ action: 'set', dataSourceId: '72', promotionId: 'PROMO-A', title: 'Ten off', type: 'PERCENT_OFF', percentOff: 10, products: 'all', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-08T00:00:00Z' }),
  'set-google-bid-strategy': () => ({ change: [{ strategyId: '81', targetCpaCents: 1200 }] }),
  'remove-google-bid-strategy': () => ({ strategyIds: ['81'], confirmRemove: true }),
  // G9 — experiments and campaign drafts: no Google Ads account here either (google-ads-experiments.tools test).
  'google-ads-experiments': () => ({}),
  'create-google-experiment': () => ({ type: 'SEARCH_CUSTOM', campaignId: '21', name: 'Test Z' }),
  'set-google-experiment': () => ({ experimentId: '11', name: 'Test Y' }),
  'schedule-google-experiment': () => ({ experimentId: '11' }),
  'end-google-experiment': () => ({ experimentId: '11' }),
  'promote-google-experiment': () => ({ experimentId: '11' }),
  'graduate-google-experiment': () => ({ experimentId: '11', budgetId: '14' }),
  'set-google-campaign-draft': () => ({ create: { campaignId: '21', name: 'Draft Z' } }),
  'promote-google-campaign-draft': () => ({ draftId: '21~3' }),
  // G8a — conversions, goals, value rules, sales sent to Google: no Google Ads account here either (their own tests).
  'set-google-conversion-actions': () => ({ change: [{ conversionActionId: '71', primary: true }] }),
  'remove-google-conversion-actions': () => ({ conversionActionIds: ['71'], confirmRemove: true }),
  'set-google-conversion-goals': () => ({ accountGoals: [{ category: 'PURCHASE', origin: 'WEBSITE', biddable: true }] }),
  // Programme 2 G14a: custom goals, custom segments, user lists, reusable audiences (google-ads-goals-audiences.tools test).
  'set-google-custom-goals': () => ({ create: [{ name: 'Goal Z', conversionActionIds: ['71'] }] }),
  'set-google-custom-audiences': () => ({ create: [{ name: 'Segment Z', members: [{ type: 'KEYWORD', value: 'moto jacket' }] }] }),
  'set-google-user-lists': () => ({ create: [{ name: 'List Z', visitors: { include: [{ anyOf: [{ allOf: [{ operator: 'CONTAINS', text: '/jackets' }] }] }] } }] }),
  'set-google-reusable-audiences': () => ({ create: [{ name: 'Audience Z', genders: { values: ['MALE'] } }] }),
  'set-google-value-rules': () => ({ create: [{ multiply: 1.2, devices: ['MOBILE'] }] }),
  'upload-google-sales': () => ({ conversionActionId: '72', orderIds: ['5001'] }),
  'adjust-google-sales': () => ({ conversionActionId: '72', retract: ['5001'] }),
  // L2 — listing reads: where each listing lives, its stock and price per market, its photo plan.
  'listing-coordinates': (ids) => ({ productId: ids.productId }),
  'listing-matrix': (ids) => ({ productId: ids.productId }),
  'media-plan': (ids) => ({ productId: ids.productId }),
  // L3 — the studio's review on Etsy (no channel read: Etsy is read only while sending to Etsy is on) and a publication's stored result.
  'publish-review': (ids) => ({ productId: ids.productId, channel: 'ETSY', market: 'GLOBAL' }),
  'publication-status': (ids) => ({ publicationId: ids.publicationId }),
  // L6 — drafts on the Etsy shop, an untouched draft removed, a family's listing leaving one variation out.
  'create-draft-listings': (ids) => ({ productId: ids.productId, channel: 'ETSY', market: 'GLOBAL' }),
  'remove-draft-listings': (ids) => ({ listingIds: [ids.variantDraftId] }),
  'set-listing-fields': (ids) => ({ productId: ids.variantId, channel: 'ETSY', market: 'GLOBAL', values: { attr_materials: ['cotton'] } }),
  // MCP full control P4 — the business, its accounts (one by id), their health (one trace) and its team.
  'business-overview': () => ({}),
  'channel-connections': (ids) => ({ connectionId: ids.connectionId }),
  'channel-health': (ids) => ({ traceId: ids.traceId }),
  'team-access': () => ({}),
  // MCP full control P6 — the summary report, the alerts inbox, one product's audit trail, the queue, AI usage.
  'insights-report': () => ({ report: 'summary' }),
  'alerts-inbox': () => ({}),
  'audit-trail': (ids) => ({ entityId: ids.productId }),
  'sync-activity': () => ({ kind: 'queue' }),
  'ai-usage': () => ({}),
  // Platform health watchdog — the newest daily run of the checks (none stored here: says so), and one check live.
  'platform-health-checks': () => ({}),
  // Best Sellers Rank — the product's stored reads (a family parent covers its variations).
  'sales-rank': (ids) => ({ productId: ids.productId }),
  // MCP full control P7 — previews of the organizing changes.
  'set-product-tags': (ids) => ({ productId: ids.productId, tags: ['MONEY tag'] }),
  'move-workflow-stage': (ids) => ({ productId: ids.productId, stageId: ids.stageId }),
  'save-view': () => ({ name: 'MONEY view 2' }),
  'set-alert-rule': (ids) => ({ ruleId: ids.ruleId, threshold: 150 }),
  'acknowledge-alerts': (ids) => ({ alertEventIds: [ids.alertEventId], action: 'acknowledge' }),
  'organize-image-library': (ids) => ({ assetIds: [ids.assetId], folderId: null }),
  // MCP full control P8 — previews of the structure changes.
  'save-channel-mapping': () => ({ channel: 'EBAY', market: 'IT', rules: [{ fieldKey: 'title', rule: { source: 'sku' } }] }),
  'save-listing-template': (ids) => ({ themeId: ids.themeId, name: 'Renamed' }),
  // MCP full control P10 — one brand field (the preview shows the legal identity).
  'set-business-settings': () => ({ websiteUrl: 'https://example.test/money' }),
  // 09 §4, P-3 — catalog rows; the product's cost is a money column.
  'export-rows': () => ({ entity: 'products' }),
  // P9 — an import's preview (one product renamed), and the undo of a bulk price job.
  'import-catalog': (ids) => ({ text: `SKU,Name\n${ids.sku},MONEY renamed`, mapping: { skuColumn: 'SKU', market: 'IT', mode: 'update', bindings: [{ source: 'Name', entity: 'Products', field: 'name' }] } }),
  'rollback-bulk-operation': (ids) => ({ jobId: ids.bulkJobId }),
  'save-attribute': (ids) => ({ kind: 'attribute', attributeId: ids.attributeId, label: 'MONEY attribute 2' }),
  'save-product-family': (ids) => ({ familyId: ids.productFamilyId, label: 'MONEY family 2' }),
  'save-category': (ids) => ({ categoryId: ids.categoryId, name: 'MONEY category 2' }),
  // MCP full control P5 — the attributes, the mapping rules, the image library, saved views and import history.
  'catalog-structure': () => ({ kind: 'attributes' }),
  'channel-mappings': () => ({}),
  'image-library': () => ({}),
  'saved-views': () => ({}),
  'job-history': () => ({ kind: 'import' }),
  // C7 — confirm-change's own dry run only checks its shape (Claude's door checks everything else).
  'confirm-change': (ids) => ({ approvalId: ids.approvalId, planHash: 'f'.repeat(64), code: '000000' }),
  // C6 — a plan's own dry run only checks its shape (the gate dry-runs each step as the caller).
  'submit-change-plan': (ids) => ({ title: 'Money plan', steps: [{ tool: 'set-price', args: { productId: ids.productId, price: 25 } }] }),
  // R9 — a rule save needs financials.adspend.view: a person without money is refused outright.
  'save-ad-rule': (ids) => ({ kind: 'amazon-ads', ruleId: ids.automationRuleId, name: 'Renamed rule' }),
  // R10 — level moves of the ads rule (OBSERVE): up to PROPOSE, down to OFF.
  'turn-up-automation': (ids) => ({ automation: 'A1', rowId: ids.automationRuleId, level: 'PROPOSE' }),
  'turn-down-automation': (ids) => ({ automation: 'A1', rowId: ids.automationRuleId, level: 'OFF' }),
  // R11 — needs financials.adspend.view: a person without money is refused outright.
  'decide-automation-suggestions': (ids) => ({ kind: 'amazon-ads', decisions: [{ suggestionId: ids.automationRuleId, decide: 'dismiss' }] }),
  // Ads autonomy W3-1 — need financials.adspend.view: a person without money is refused outright.
  'apply-ad-recommendations': (ids) => ({ recommendationIds: [`budget:${ids.campaignId}`], why: 'money test apply' }),
  'mute-ad-recommendations': (ids) => ({ recommendationIds: [`budget:${ids.campaignId}`], op: 'unmute', why: 'money test unmute' }),
  // R12 — stop the restock rule; resume the one switched off.
  'stop-automation': (ids) => ({ area: 'rules', domain: 'replenishment', ruleIds: [ids.replenishmentRuleId], reason: 'money test stop' }),
  'resume-automation': (ids) => ({ area: 'rules', domain: 'replenishment', ruleIds: [ids.pausedRuleId] }),
  // R13 — needs financials.adspend.view: a person without money is refused outright.
  'set-ad-guardrail': () => ({ kind: 'protected-term', op: 'set', term: 'money test term' }),
  // Ads autonomy W3-2 — needs financials.adspend.view (the bids and budgets it names): a person without money is refused outright.
  'cancel-queued-ad-write': (ids) => ({ changeSetId: ids.approvalId, why: 'money test cancel' }),
  // R14 — needs financials.adspend.view: a person without money is refused outright.
  'tune-ad-engine': () => ({ setting: 'breaker', breaker: { maxActionsPerHour: 100 } }),
  // Ads autonomy W4-8 — need financials.adspend.view (rules, engines and their runs name money): refused outright without it.
  'assign-ad-rules': (ids) => ({ ruleId: ids.automationRuleId, op: 'add', campaignIds: [ids.campaignId] }),
  'set-coverage-set': () => ({ op: 'seed', portfolioId: 'MONEY-TEST-PORTFOLIO' }),
  'run-ad-engine-now': () => ({ engine: 'rules' }),
  // R15 — a run now, previewed (no model call): no money in it.
  'steer-fleet': () => ({ action: 'run-now', charterKey: 'amazon-bid-tuner' }),
  // R17 — a new repricing rule, previewed: its range and what it would pick; no money field.
  'save-price-rule': (ids) => ({ productId: ids.productId, channel: 'EBAY', marketplace: 'IT', minPrice: 10, maxPrice: 20, strategy: 'match_buy_box' }),
  // R18 — a new replenishment rule, previewed: its value cap is money (financials.adspend.view, as the automation reads).
  'save-ops-rule': () => ({ domain: 'replenishment', name: 'Money test rule', trigger: 'cron_tick', conditions: [{ field: 'product.sku', op: 'eq', value: 'TEST-SKU-1' }], actions: [{ type: 'notify' }], maxExecutionsPerDay: 5, maxValueCentsEur: 100 }),
  // 07 O7 — the order desk's changes (previews only here).
  'update-order': (ids) => ({ orderId: ids.orderId, note: 'Money test note' }),
  'update-customer': (ids) => ({ customerId: ids.customerId, note: 'Money test note' }),
  'triage-reviews': (ids) => ({ reviews: [{ reviewId: ids.reviewId, status: 'IN_PROGRESS' }] }),
  // 07 O8 — shipments and labels (previews only; no carrier is connected here).
  'create-shipments': (ids) => ({ orderIds: [ids.freeOrderId] }),
  'update-shipment': (ids) => ({ shipments: [{ shipmentId: ids.draftShipmentId, action: 'hold' }] }),
  'buy-shipping-label': (ids) => ({ shipmentIds: [ids.draftShipmentId] }),
  'void-shipping-label': (ids) => ({ shipmentIds: [ids.parcelShipmentId] }),
  // 07 O9 — confirm a labelled shipment (preview only).
  'confirm-shipment': (ids) => ({ shipments: [{ shipmentId: ids.parcelShipmentId }] }),
  // 07 O10 — previews only here.
  'cancel-order': (ids) => ({ orderId: ids.freeOrderId, reason: 'The buyer asked to cancel (money test)' }),
  // Another size (preview only; its switch is on: ENV below).
  'change-order-size': (ids) => ({ orderId: ids.sizedOrderId, size: '43' }),
  'set-order-address': (ids) => ({ orderId: ids.sizedOrderId, address: { name: 'Test Person', company: null, street: 'Testweg 1', street2: null, postalCode: '10115', city: 'Teststadt', province: null, country: 'DE', phone: null } }),
  // 07 O12 — returns and refunds (previews only here; the eBay refund is not sent).
  'create-return': (ids) => ({ orderId: ids.returnableOrderId, items: [{ orderItemId: ids.returnableLineId, quantity: 1 }] }),
  'update-return': (ids) => ({ returns: [{ returnId: ids.returnId, action: 'authorize' }] }),
  'dispose-return-items': (ids) => ({ returns: [{ returnId: ids.inspectedReturnId, action: 'restock' }] }),
  'issue-refund': (ids) => ({ returnId: ids.returnId, amount: 10 }),
  // 07 O13 — previews only (an eBay reply needs eBay replies on: ENV below).
  'request-review': (ids) => ({ orderId: ids.reviewableOrderId }),
  // Many at once is refused while sending is off (ENV below lets Amazon's be on; the dry run sends nothing).
  'request-reviews': (ids) => ({ orderIds: [ids.reviewableOrderId] }),
  // Round 37 — its own suite stands a store in (shop-collection.tools test).
  'shop-collections': () => ({}),
  'set-shop-collection': (ids) => ({ action: 'add-products', collection: 'Test collection', products: [ids.productId] }),
  'shop-discounts': () => ({}),
  'set-shop-discount': () => ({ action: 'create', code: 'TEST10', percent: 10, englishMeaning: 'Test 10' }),
  'set-review-requests': (ids) => ({ action: 'dont-ask', orderIds: [ids.reviewableOrderId] }),
  'reply-to-review': (ids) => ({ reviewId: ids.reviewId, body: 'Thank you for your feedback' }),
  // Reviews eBay REST (PR G) — preview only (a dry run while eBay posting is off).
  'leave-buyer-feedback': (ids) => ({ lineId: ids.buyerFeedbackLineId, text: 'Thank you, great buyer' }),
  'start-review-timing-test': (ids) => ({ testId: ids.timingTestId }),
  'apply-review-timing-winner': (ids) => ({ testId: ids.doneTimingTestId, armId: 'before' }),
  'apply-review-ab-winner': (ids) => ({ testId: ids.doneAbTestId, armId: 'before' }),
  // 07 O14 — preview only (the company identity is seeded below).
  // An order with a total: without one no number is given (fiscal-paper.ts).
  'issue-fiscal-document': (ids) => ({ orderIds: [ids.billableOrderId] }),
  // 07 O17 — previews only (the pickup carrier is MANUAL; the account is switched on for its runs only).
  'schedule-pickup': () => ({ carrier: 'MANUAL', date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) }),
  'sync-orders-now': (ids) => ({ channel: 'EBAY', accountId: ids.syncAccountId }),
  // 08 S6 — stock changes (dry runs only here).
  'set-stock': (ids) => ({ items: [{ productId: ids.productId, location: ids.location, quantity: 9 }] }),
  'transfer-stock': (ids) => ({ items: [{ productId: ids.productId, fromLocation: ids.location, toLocation: ids.second, quantity: 1 }] }),
  'stock-count': (ids) => ({ action: 'record', countId: ids.countId, items: [{ productId: ids.productId, counted: 5 }] }),
  'reconcile-stock-count': (ids) => ({ countId: ids.countId }),
  'reserve-stock': (ids) => ({ action: 'reserve', productId: ids.productId, location: ids.location, quantity: 1 }),
  'set-stock-location': (ids) => ({ action: 'rename', location: ids.location, name: 'Renamed warehouse' }),
  'update-transfer-order': (ids) => ({ action: 'create', fromLocation: ids.location, toLocation: ids.second, lines: [{ productId: ids.productId, quantity: 1 }] }),
  'update-recall': (ids) => ({ action: 'open', lotId: ids.lotId, reason: 'Money test' }),
  'set-reorder-settings': (ids) => ({ action: 'low-level', items: [{ productId: ids.productId, minStock: 4 }] }),
  'set-retail-event': () => ({ action: 'create', name: 'Money test', startDate: '2026-12-20', endDate: '2026-12-21', expectedLift: 2 }),
  'run-supply-scenario': () => ({ action: 'create', kind: 'PROMOTIONAL_UPLIFT', name: 'Money test', params: { upliftPct: 50 } }),
  'resend-tracking': (ids) => ({ shipmentIds: [ids.sentShipmentId] }),
  'update-mcf-shipment': (ids) => ({ action: 'refresh', mcfShipmentId: ids.parcelShipmentId }),
  // 08 S12 — pricing records (dry runs only here).
  'set-pricing-rule': (ids) => ({ action: 'update', ruleId: ids.pricingRuleId, priority: 3 }),
  'set-promotion': (ids) => ({ action: 'end', promotionId: ids.promotionId }),
  'set-price-sale': (ids) => ({ action: 'make', name: 'Test sale', how: 'percent', value: 20, firstDay: DAY_OF_SALE, lastDay: DAY_OF_SALE, products: [ids.productId], where: ['EBAY:IT'], alsoUnderFloor: true }),
  'schedule-price-change': (ids) => ({ action: 'cancel', productId: ids.productId, scheduledChangeId: ids.scheduledId }),
  // 08 S8 — business A borrows from a lender that has A's SKU (seeded below).
  'set-stock-source': (ids) => ({ productIds: [ids.productId], to: 'pool', lender: 'Money lender' }),
  // 08 S7 — Sync Control (dry runs only here): pause the seeded eBay listing's sync; pause eBay IT pushes.
  'bulk-listing-stock': (ids) => ({ action: 'PAUSE', listingIds: [ids.listingId] }),
  'set-stock-policy': () => ({ channel: 'EBAY', marketplace: 'IT', pushesPaused: true }),
  // 08 S11 — prices (dry runs only here): a floor on the product, the eBay listing 5 % up, its price sent again.
  'set-price-bounds': (ids) => ({ items: [{ productId: ids.productId, minPrice: 1 }] }),
  'bulk-listing-price-change': (ids) => ({ listingIds: [ids.listingId], mode: 'percent', value: 5 }),
  'resend-prices': (ids) => ({ listingIds: [ids.listingId] }),
  // 08 S9 — suppliers and purchase orders (dry runs only here; upsert-supplier needs supplier money to be judged).
  'upsert-supplier': (ids) => ({ supplierId: ids.supplierId, leadTimeDays: 30 }),
  'draft-purchase-order': (ids) => ({ supplierId: ids.supplierId, lines: [{ productId: ids.productId, quantity: 3 }] }),
  'advance-purchase-order': (ids) => ({ purchaseOrderId: ids.purchaseOrderId, transition: 'submit-for-review' }),
  'cancel-purchase-order': (ids) => ({ purchaseOrderId: ids.purchaseOrderId, reason: 'Money test' }),
  'email-supplier': (ids) => ({ supplierId: ids.supplierId, purchaseOrderId: ids.purchaseOrderId, message: 'Please confirm the delivery date.' }),
  // 08 S10 — receiving, inbound shipments, costs, replenishment (dry runs only here).
  'receive-stock': (ids) => ({ shipmentId: ids.inboundShipmentId, lines: [{ productId: ids.productId, quantity: 2 }] }),
  'update-inbound-shipment': (ids) => ({ shipmentId: ids.inboundShipmentId, notes: 'Money note' }),
  'set-product-costs': (ids) => ({ costs: [{ productId: ids.productId, costPrice: 4300 }] }),
  'replenishment-action': (ids) => ({ productIds: [ids.productId] }),
  // 08 S13 — an eBay markdown, an FBA plan and its options (dry runs; Step 4: the options Nexus stored).
  'set-ebay-price-promotion': (ids) => ({ listingIds: [ids.listingId], discountValue: 10 }),
  'plan-fba-shipment': (ids) => ({ marketplace: 'IT', lines: [{ productId: ids.productId, units: 2 }] }),
  'fba-shipment-options': (ids) => ({ planId: ids.planId, show: ['details', 'boxes', 'labels', 'booking', 'pallets'] }),
  // Fulfilment PR 2 — the FBA reads (their amounts in sentences and checks: tools/fba-read.tools.vitest.test.ts).
  'fba-send-needs': (ids) => ({ marketplace: 'IT', from: seeded[A].location, productIds: [ids.productId] }),
  'fba-today': () => ({}),
  'fba-proposals': () => ({}),
  'fba-rules': () => ({}),
  'fba-receiving': (ids) => ({ shipmentId: ids.fbaShipmentId }),
  // Plan mcp-tools PR 5 — the FBA changes (what each does: tools/fba-change.tools.vitest.test.ts).
  'decide-fba-proposal': (ids) => ({ action: 'skip', proposalId: ids.fbaProposalId, reason: 'Not this week' }),
  'set-fba-rule': () => ({ action: 'limits', limits: { sendEurCents: 1 } }),
  'set-case-sizes': (ids) => ({ action: 'save', productIds: [ids.productId], sizes: [{ unitsPerCase: 6, weightKg: 4 }] }),
  'set-fba-boxes': (ids) => ({ action: 'open', planId: ids.planId }),
  'send-fba-shipment': (ids) => ({ action: 'options', planId: ids.planId }),
  'confirm-fba-placement': (ids) => ({ action: 'book', planId: ids.planId }),
  'ship-fba-shipment': (ids) => ({ action: 'labels', planId: ids.planId }),
  'update-fba-claim': (ids) => ({ action: 'draft', shipmentId: ids.fbaShipmentId }),
  // PR 6 — own orders.
  'update-pick-batch': (ids) => ({ action: 'cancel', batchId: ids.pickBatchId }),
  'hold-orders': (ids) => ({ action: 'snooze', orderIds: [ids.freeOrderId], until: new Date(Date.now() + 86_400_000).toISOString() }),
  // Fulfilment PR 3 — the stock and supply reads (a cost in the notes of an order run: tools/supply-stock-read.tools.vitest.test.ts).
  'supply-status': (ids) => ({ productIds: [ids.productId] }),
  'replenishment-setup': () => ({ view: 'automatic-orders' }),
  'transfer-orders': () => ({}),
  'lot-trace': (ids) => ({ productId: ids.productId, includeEmpty: true }),
  // Fulfilment PR 4 — the own-order reads (no money in them; the buyer: tools/outbound-read.tools.vitest.test.ts).
  'outbound-today': () => ({ view: 'shipments', tab: 'label_to_buy' }),
  'pick-batches': () => ({ pickers: true }),
  'mcf-shipments': () => ({}),
  // I8 — the seeded listing names no account: nothing is read from a channel here.
  'channel-identity-check': (ids) => ({ productId: ids.productId }),
  // I9 — unlink previews here; link verifies on the channel first, which this seed cannot reach (see NEEDS_CHANNEL).
  'unlink-channel-id': (ids) => ({ listingId: ids.listingId }),
  // Integration (I9 × P4): the eBay IT listing is on the business's account (round 1), so link names the one without.
  'link-channel-id': (ids) => ({ listingId: ids.noAccountListingId, externalId: '510000000001' }),
  // L7 — a new product (it names no row), a new size of the seeded family, an unused product to the recycle bin.
  'create-product': () => ({ sku: 'MONEY-NEW-PRODUCT', name: 'A new jacket', basePrice: 25 }),
  'create-variations': (ids) => ({ productId: ids.familyId, axisValues: { Size: ['L'] }, skuPattern: '{parent}-{Size.code}' }),
  'discard-new-products': (ids) => ({ productIds: [ids.unusedId] }),
  // L8 — the family's Etsy drafts in the Matrix: resume their stock sync, set a price; revert a stored Matrix operation.
  'set-listing-stock': (ids) => ({ productId: ids.familyId, action: 'resume-sync', targets: [{ rowId: ids.variantId, coordinateKey: 'ETSY:GLOBAL' }] }),
  'set-listing-price': (ids) => ({ productId: ids.familyId, action: 'set-price', price: 31, targets: [{ rowId: ids.variantId, coordinateKey: 'ETSY:GLOBAL' }] }),
  'revert-listing-change': (ids) => ({ productId: ids.productId, operationId: ids.matrixOpId }),
  // L9 — the seeded live eBay listing (its account's out-of-stock option cannot be read here: refused).
  'close-listing': (ids) => ({ listingIds: [ids.listingId] }),
  'reopen-listing': (ids) => ({ listingIds: [ids.listingId] }),
  // Phase 3 (T1) — the same listing (it names no account here: refused before any engine read).
  'end-listing': (ids) => ({ listingIds: [ids.listingId], confirmSku: 'MONEY-FAMILY' }),
  'relist-listing': (ids) => ({ listingIds: [ids.listingId], confirmSku: 'MONEY-FAMILY' }),
  'delete-listing': (ids) => ({ listingIds: [ids.listingId], confirmSku: 'MONEY-FAMILY' }),
  // L10 — the product's photo plan (seeded on the media plan): one gallery, no picture axis.
  'arrange-photos': (ids) => ({ productId: ids.productId, address: { layer: 'SHARED' }, ops: [{ op: 'axis', axis: null }] }),
  // L11 — a photo from a link (refused here: no web, no photo store), and the seeded unused photo removed.
  'add-photo-from-url': (ids) => ({ productId: ids.productId, url: 'https://photos.example.test/money.png' }),
  'remove-unused-photo': (ids) => ({ productId: ids.productId, photoId: ids.photoId }),
}

/** A switch a tool's preview reads, set for that tool's runs only (07 O13: an eBay reply is refused while replies are off). */
const ENV: Record<string, Record<string, string>> = { 'set-price-sale': { NEXUS_EBAY_MARKDOWN_LIVE: '1' }, 'change-order-size': { NEXUS_ENABLE_CHANGE_SIZE: 'true' }, 'reply-to-review': { NEXUS_EBAY_REAL_API: 'true' }, 'request-reviews': { NEXUS_ENABLE_AMAZON_SOLICITATIONS: 'true' } }
/** 07 O17 — rows a tool's preview needs live only for its own runs (an active account would reach other tools). */
const ROWS: Record<string, { on: () => Promise<unknown>; off: () => Promise<unknown> }> = {
  'sync-orders-now': {
    on: () => inside(A, () => database.client.channelConnection.update({ where: { id: seeded[A].syncAccountId }, data: { isActive: true } })),
    off: () => inside(A, () => database.client.channelConnection.update({ where: { id: seeded[A].syncAccountId }, data: { isActive: false } })),
  },
}
async function withEnv<T>(toolName: string, work: () => Promise<T>): Promise<T> {
  const env = ENV[toolName] ?? {}
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  await ROWS[toolName]?.on()
  try {
    return await work()
  } finally {
    await ROWS[toolName]?.off()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function seedBusiness(workspaceId: string, mark: string): Promise<Seeded> {
  return inside(workspaceId, async () => {
    const db = database.client
    // MCP.10 — the market the listing below is on: the bulk writer builds its attribute rules from it.
    await db.marketplace.create({
      data: {
        channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'EBAY_IT',
        // MCP full control P5 — one mapping rule, so channel-mappings has one to show.
        schemaMapping: { version: 1, fields: { title: { source: 'name', notes: `${mark} title rule` } } },
      } as never,
    })
    // Phase 3 T3 — the business's loaded details of one eBay IT category (what "Load eBay fields" stores): ebay-categories
    // reads them without calling eBay, and business A must never read B's.
    await db.categorySchema.create({
      data: {
        channel: 'EBAY', marketplace: 'IT', productType: '177104', schemaVersion: `${mark}-ebay-177104`, expiresAt: new Date(Date.now() + 86_400_000),
        schemaDefinition: { aspects: [{ id: 'aspect_Brand', label: `${mark} Marca`, localizedName: `${mark} Marca`, englishName: 'Brand', options: [`${mark} brand`], enumMode: 'open', required: true, cardinality: 'SINGLE' }], conditions: [{ value: 'NEW', label: 'Nuovo' }] },
      },
    })
    // L3 — an Etsy shop and its market, so publish-review reviews a destination without reading a channel.
    await db.marketplace.create({
      data: { channel: 'ETSY', code: 'GLOBAL', name: 'Etsy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never,
    })
    const etsy = await db.channelConnection.create({ data: { channelType: 'ETSY', isActive: true, accountLabel: `${mark} Etsy shop`, externalAccountId: `${mark}-ETSY-SHOP` } })
    // L6 — a family with its untouched Etsy drafts (what remove-draft-listings and set-listing-fields act on).
    const family = await db.product.create({ data: { sku: `${mark}-FAMILY`, name: `${mark} family`, basePrice: '30.00', isParent: true, variationAxes: ['Size'] } as never })
    const variant = await db.product.create({ data: { sku: `${mark}-FAMILY-M`, name: `${mark} family M`, basePrice: '30.00', parentId: family.id, variantAttributes: { Size: 'M' } } as never })
    const draft = (productId: string) => db.channelListing.create({ data: { productId, channel: 'ETSY', marketplace: 'GLOBAL', channelMarket: 'ETSY_GLOBAL', region: 'GLOBAL',
      channelConnectionId: etsy.id, listingStatus: 'DRAFT', isPublished: false, syncPaused: true } as never })
    await draft(family.id)
    const variantDraft = await draft(variant.id)
    // L7 — a product nobody used yet (discard-new-products moves it to the recycle bin).
    const unused = await db.product.create({ data: { sku: `${mark}-UNUSED`, name: `${mark} unused`, basePrice: '5.00' } })
    const product = await db.product.create({
      data: {
        sku: `${mark}-MONEY-SKU`,
        name: `${mark} MONEY jacket`,
        basePrice: '19.90',
        costPrice: '4242.42',
        totalStock: 7,
        // MCP.10 — a saved attribute, so bulk-attribute-change has one it may set.
        categoryAttributes: { lining_note: `${mark} mesh` },
      },
    })
    // Best Sellers Rank — one stored read of the product (what sales-rank reads), its category named with the mark.
    await db.amazonSalesRank.create({
      data: { marketplace: 'IT', asin: `B0${mark.slice(0, 4)}RANK1`.slice(0, 10), productId: product.id, classificationRanks: [{ id: '900001', title: `${mark} jackets`, rank: 7 }], displayGroupRanks: [], bestRank: 7, runId: `${mark}-rank-run` },
    })
    const order = await db.order.create({
      data: {
        channel: 'EBAY',
        channelOrderId: `${mark}-ORDER-1`,
        marketplace: 'IT',
        currencyCode: 'EUR',
        totalPrice: '3000.03',
        customerName: `${mark} Buyer`,
        customerEmail: `${mark.toLowerCase()}.buyer@example.test`,
        shippingAddress: { city: 'Milano' },
        purchaseDate: new Date(),
        items: { create: [{ sku: product.sku, productId: product.id, quantity: 3, price: '1000.01' }] },
      },
    })
    await db.order.create({
      data: {
        channel: 'AMAZON',
        channelOrderId: `${mark}-ORDER-2`,
        marketplace: 'DE',
        currencyCode: 'EUR',
        totalPrice: '7.77',
        customerName: `${mark} Second`,
        customerEmail: `${mark.toLowerCase()}.second@example.test`,
        shippingAddress: { city: 'Berlin' },
        purchaseDate: new Date(),
      },
    })
    const listing = await db.channelListing.create({
      data: {
        productId: product.id,
        channelMarket: 'EBAY_IT',
        channel: 'EBAY',
        region: 'IT',
        marketplace: 'IT',
        title: `${mark} listing`,
        price: '21.50',
        quantity: 5,
        listingStatus: 'ACTIVE',
        externalListingId: `${mark}-ITEM-1`,
      },
    })
    // MCP.9 — what the cross-channel tools read: an open channel issue and a read-back that found a difference.
    await db.listingIssue.create({
      data: {
        listingId: listing.id,
        code: 'CODE-1',
        severity: 'ERROR',
        message: `${mark} brand is required`,
        attributeNames: ['brand'],
        categories: [],
        fingerprint: 'CODE-1::brand',
      },
    })
    const checkedAt = new Date().toISOString()
    await db.channelDrift.create({
      data: {
        channelListingId: listing.id,
        channel: 'EBAY',
        marketplace: 'IT',
        driftCount: 1,
        driftedFields: [{ field: 'quantity', ours: 5, theirs: 4, source: 'ebay-trading-getitem', checkedAt }],
        lastCheckedAt: new Date(checkedAt),
        checkedBySource: { 'ebay-trading-getitem': { at: checkedAt, outcome: 'compared', differing: 1 } },
      },
    })
    await db.channelStockEvent.create({
      data: {
        channel: 'EBAY',
        channelEventId: `${mark}-EVT-1`,
        sku: product.sku,
        productId: product.id,
        channelReportedQty: 4,
        localQtyAtObservation: 7,
        drift: -3,
      },
    })
    await db.replenishmentRecommendation.create({
      data: {
        productId: product.id,
        sku: product.sku,
        velocity: '0.5',
        velocitySource: 'test',
        leadTimeDays: 10,
        leadTimeSource: 'test',
        safetyDays: 3,
        totalAvailable: 7,
        inboundWithinLeadTime: 0,
        effectiveStock: 7,
        reorderPoint: 9,
        reorderQuantity: 20,
        urgency: 'HIGH',
        needsReorder: true,
      },
    })
    const rule = await db.alertRule.create({
      data: { name: `${mark} queue rule`, metric: 'queueDepth', operator: 'gt', threshold: 100, notificationChannels: [] },
    })
    const alertEvent = await db.alertEvent.create({ data: { ruleId: rule.id, value: 250 } })
    // A queued change whose stored preview carries money the reader may not see — asked for over a Claude connection
    // (C8: claude-activity lists it, through the reader's money filter).
    const run = await db.agentRun.create({ data: { agentKey: 'claude', trigger: 'manual', status: 'done', via: 'claude', oauthGrantId: `grant-${mark}` } })
    const approval = await db.agentApproval.create({
      data: {
        agentRunId: run.id,
        toolName: 'apply-content',
        riskTier: 'medium',
        args: { productId: product.id, title: `${mark} title` },
        preview: { action: 'apply-content', changes: { title: { from: product.name, to: `${mark} title` } }, costPrice: '4242.42' },
        status: 'pending',
      },
    })
    // C2 — a change that ran (19.90 is what it wrote and what is stored), so undo-change has one it may undo.
    const change = await db.agentChange.create({
      data: {
        approvalId: approval.id,
        toolName: 'set-price',
        via: 'app',
        reversibility: 'full',
        before: { productId: product.id, sku: product.sku, price: 18 },
        after: { productId: product.id, price: 19.9 },
      },
    })
    // R6 — an ads rule with a per-run money cap: the automation tools show it to a money-cleared person only.
    const automationRule = await db.automationRule.create({
      data: { domain: 'advertising', name: `${mark} MONEY rule`, trigger: 'SCHEDULE', enabled: true, autonomyLevel: 'OBSERVE', maxValueCentsEur: 4343, actions: [{ type: 'log_only' }] },
    })
    const replenishmentRule = await db.automationRule.create({
      data: { domain: 'replenishment', name: `${mark} MONEY restock rule`, trigger: 'recommendation_generated', enabled: true, actions: [{ type: 'log_only' }] },
    })
    // 07 O6 — a customer with a total spend (revenue), a return and a review.
    const customer = await db.customer.create({
      data: { id: `${mark.toLowerCase()}-customer`, email: `${mark.toLowerCase()}.buyer@example.test`, name: `${mark} Buyer`, totalOrders: 1, totalSpentCents: 300003n, lastOrderAt: new Date() } as never,
    })
    const ret = await db.return.create({ data: { orderId: order.id, channel: 'EBAY', marketplace: 'IT', rmaNumber: `${mark}-RMA-1`, refundCents: 1000 } as never })
    const review = await db.review.create({
      data: { channel: 'EBAY', marketplace: 'IT', externalReviewId: `${mark}-REVIEW-1`, productId: product.id, sku: product.sku, rating: 4, body: `${mark} fits well`, authorName: `${mark} Reviewer`, postedAt: new Date() } as never,
    })
    // 07 O5 — a shipment with a label cost (a cost the operator may not see).
    const shipment = await db.shipment.create({
      data: { orderId: order.id, carrierCode: 'MANUAL', status: 'LABEL_PRINTED', trackingNumber: `${mark}-TRACK-1`, costCents: 4343 } as never,
    })
    // I10 — a product not live anywhere (its SKU may be renamed) and an extra listing (its SKU may be recorded).
    const draftProduct = await db.product.create({ data: { sku: `${mark}-MONEY-DRAFT`, name: `${mark} draft jacket`, basePrice: '9.90' } })
    const alias = await db.productListingAlias.create({ data: { productId: product.id, channel: 'EBAY', marketplace: 'IT', label: `${mark} second listing`, position: 2 } })
    // A2 — an Amazon campaign with a target, a day of spend, a wasteful search term and a bid change: the ad reads
    // have money to strip, and business B's campaign carries its mark.
    // W4-3 — the campaign sits in a portfolio with a budget cap (money ad-portfolios hides from a person without it).
    await db.amazonAdsPortfolio.create({ data: { profileId: `${mark}-PROFILE`, externalPortfolioId: `${mark}-PF`, name: `${mark} portfolio`, state: 'ENABLED', budgetAmount: '2718.28', budgetCurrencyCode: 'EUR', budgetPolicy: 'MONTHLY_RECURRING' } })
    const campaign = await db.campaign.create({
      data: { name: `${mark} MONEY campaign`, type: 'SP', marketplace: 'IT', externalCampaignId: `${mark}-CMP`, dailyBudget: '31.41', startDate: new Date(), targetingType: 'MANUAL', portfolioId: `${mark}-PF` } as never,
    })
    const adGroup = await db.adGroup.create({ data: { campaignId: campaign.id, name: `${mark} ad group`, externalAdGroupId: `${mark}-AG` } })
    // Ads autonomy W1-2 — the product is advertised in that ad group, and the market and the product have a strategy whose
    // target, bids and caps are money (ads-strategy hides them from a person without ad-spend money).
    await db.adProductAd.create({ data: { adGroupId: adGroup.id, productId: product.id, asin: `${mark}-ASIN-1` } })
    await db.adsStrategy.create({ data: { market: 'IT', level: 'MARKET', label: `${mark} strategy (IT)`, targetKind: 'ACOS', targetPct: 37, maxBidCents: 8181, monthlySpendCapCents: 727272, maxChangePct: 20, updatedBy: 'user:u-money' } })
    await db.adsStrategy.create({ data: { market: 'IT', level: 'PRODUCT', scopeId: product.id, label: `${mark} product strategy (IT)`, minBidCents: 1919, harvestMinOrders: 2, harvestMinClicks: 4, harvestMaxAcosPct: 63, harvestWindowDays: 60, updatedBy: 'user:u-money' } })
    // Ads playbook PB-2 — the product's playbook row: its daily budget and base bid are money (ads-playbook hides them).
    await db.adsPlaybook.create({ data: { market: 'IT', level: 'PRODUCT', scopeId: product.id, label: `${mark} playbook (IT)`, enrolled: true, dailyBudgetCents: 646464, baseBidCents: 5353, updatedBy: 'user:u-money' } })
    const target = await db.adTarget.create({ data: { adGroupId: adGroup.id, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `${mark} jacket`, bidCents: 4747 } })
    // W4-1 — an hourly bid plan over that campaign: its target's placement % and base bid are money.
    await db.rankTarget.create({ data: { key: `${mark.toLowerCase()}-push`, name: `${mark} push`, biasPct: 137, bidMode: 'absolute', bidValueCents: 6161 } })
    const hourlyPlan = await db.rankScheduleGroup.create({ data: { name: `${mark} hourly plan`, marketplace: 'IT', windows: [], defaultTargetKey: `${mark.toLowerCase()}-push`, enabled: false } })
    await db.adSchedule.create({ data: { campaignId: campaign.id, name: `${mark} hourly plan member`, windows: [], defaultTargetKey: `${mark.toLowerCase()}-push`, enabled: false, groupId: hourlyPlan.id } })
    const yesterday = new Date(Date.now() - 86_400_000)
    await db.amazonAdsDailyPerformance.create({
      data: { profileId: 'P1', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: yesterday, entityType: 'CAMPAIGN', entityId: `${mark}-CMP`, localEntityId: campaign.id, impressions: 321, clicks: 17, costMicros: 73_730_000n, currencyCode: 'EUR', sales7dCents: 9191, orders7d: 1, reportedAt: new Date() } as never,
    })
    await db.amazonAdsSearchTerm.create({
      data: { profileId: 'P1', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: yesterday, campaignId: `${mark}-CMP`, adGroupId: `${mark}-AG`, query: `${mark.toLowerCase()} cheap jacket`, impressions: 222, clicks: 19, costMicros: 26_260_000n, currencyCode: 'EUR', orders7d: 0, sales7dCents: 0 },
    })
    await db.campaignBidHistory.create({
      data: { entityType: 'AD_TARGET', entityId: target.id, campaignId: campaign.id, field: 'bid', oldValue: '4646', newValue: '4747', changedBy: 'user:u-money', reason: `${mark} raised to 47.47` },
    })
    // L10 — the product is on the media plan (its Shared layer): arrange-photos edits it.
    await db.productMediaPlan.create({ data: { productId: product.id, layer: 'SHARED', plan: { version: 1, sets: {} } } })
    // L11 — a photo nothing uses (remove-unused-photo may remove it).
    const photo = await db.productImage.create({ data: { productId: product.id, url: `https://images.example.test/${mark}/side.jpg`, alt: `${mark} side`, type: 'ALT' } })
    // L8 — a Matrix operation that can still be reverted (revert-listing-change reads it).
    const matrixOp = await db.bulkOperation.create({ data: { userId: null, status: 'COMPLETED', productCount: 1, changeCount: 0, expiresAt: new Date(Date.now() + 3600_000),
      changes: { kind: 'studio-matrix-verb', verb: 'set-buffer', productId: product.id, before: [], changes: [], outcomes: [], phase: 'apply' } } })
    // L3 — a publication with its stored result (publication-status reads it without asking the channel).
    const publication = await db.bulkOperation.create({
      data: {
        userId: null, status: 'ACCEPTED', productCount: 1, changeCount: 1,
        changes: {
          kind: 'studio-publication', productId: product.id, scope: { channel: 'EBAY', marketplace: 'IT', accountId: 'none' },
          result: { id: 'stored', status: 'ACCEPTED', message: `${mark} accepted`, results: [{ sku: product.sku, status: 'ACCEPTED', message: 'Accepted' }] },
        },
      },
    })
    // MCP full control P4 — a channel account with an event, a channel call with a trace, the brand and a role.
    const connection = await db.channelConnection.create({
      data: { channelType: 'EBAY', managedBy: 'oauth', isActive: true, accountLabel: `${mark} eBay account`, authStatus: 'connected', externalAccountId: `${mark}-SELLER` },
    })
    // Integration (P4 × T7): with an eBay account in the business, the product sheet puts the eBay IT listing on that
    // account, so T7's set-listing-content previews only a listing that is on it (see the integration report).
    await db.channelListing.updateMany({ where: { productId: product.id, channel: 'EBAY', marketplace: 'IT' }, data: { channelConnectionId: connection.id } })
    // Integration (I9 × P4): a product of its own with an eBay IT listing that names no account — what link-channel-id
    // refuses before any channel read (the main product's eBay IT listing is on the business's account above).
    const linkProduct = await db.product.create({ data: { sku: `${mark}-LINK-ONLY`, name: `${mark} link jacket`, basePrice: '9.90' } })
    const noAccountListing = await db.channelListing.create({
      data: { productId: linkProduct.id, channelMarket: 'EBAY_IT', channel: 'EBAY', region: 'IT', marketplace: 'IT', title: `${mark} link listing`, price: '9.90', quantity: 1, listingStatus: 'ACTIVE' },
    })
    await db.connectionEvent.create({ data: { connectionId: connection.id, channelKey: 'ebay', type: 'heartbeat.ok', detail: { note: `${mark} heartbeat` } } })
    // T4 — an eBay Priority campaign on that account: an ad group, a keyword with its bid, and the keyword's fees.
    const ebayCampaign = await db.ebayCampaign.create({
      data: { channelConnectionId: connection.id, marketplace: 'EBAY_IT', externalCampaignId: `${mark}-EBAY-CMP`, name: `${mark} eBay campaign`, fundingStrategy: 'COST_PER_CLICK', fundingModel: 'COST_PER_CLICK', status: 'RUNNING', startDate: new Date(), budgetCurrency: 'EUR' } as never,
    })
    const ebayAdGroup = await db.ebayAdGroup.create({ data: { campaignId: ebayCampaign.id, externalAdGroupId: `${mark}-EBAY-AG`, name: `${mark} eBay ad group`, status: 'ACTIVE', defaultBidCents: 3939 } })
    await db.ebayKeyword.create({ data: { campaignId: ebayCampaign.id, adGroupId: ebayAdGroup.id, externalKeywordId: `${mark}-EBAY-KW`, text: `${mark.toLowerCase()} race jacket`, matchType: 'EXACT', bidCents: 4848, status: 'ACTIVE' } })
    await db.ebayAdsDailyPerformance.create({
      data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_CLICK', entityType: 'KEYWORD', entityId: `${mark}-EBAY-KW`, date: yesterday, impressions: 222, clicks: 11, adFeesCents: 5252, salesCents: 6363, soldQty: 1, currency: 'EUR', reportedAt: new Date() },
    })
    const traceId = `${mark}-TRACE-1`
    await db.outboundApiCallLog.create({ data: { channel: 'EBAY', operation: `${mark}-getItem`, success: true, latencyMs: 90, traceId } })
    // Integration (P4 + 07 O14): one company row — the name P4 reads and the identity an invoice needs (invented).
    await db.brandSettings.create({ data: { companyName: `${mark} company`, contactEmail: 'office@example.test', piva: 'IT00000000000', addressLines: ['Via Test 1', '00100 Testborgo'] } as never })
    await db.role.create({ data: { workspaceId, key: `business_${randomUUID()}`, name: `${mark} role`, permissions: [FEATURES.productsView] } })
    // MCP full control P6 — an audit row with money inside its before/after, a queued change, an AI call.
    await db.auditLog.create({
      data: { entityType: 'Product', entityId: product.id, action: 'update', ip: '10.0.0.9', userId: 'u-money',
        before: { name: `${mark} old name`, costPrice: '4242.42' }, after: { name: `${mark} MONEY jacket`, costPrice: '4343.43' } },
    })
    await db.outboundSyncQueue.create({ data: { productId: product.id, targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', retryCount: 1, payload: { price: 19.9 } } })
    await db.aiUsageLog.create({ data: { provider: 'anthropic', model: 'test-model', feature: `${mark}-feature`, inputTokens: 10, outputTokens: 5, costUSD: '1.2345' } })
    // MCP full control P5 — an attribute, a filed and tagged image, a saved view and an import of the person's.
    const group = await db.attributeGroup.create({ data: { code: `${mark.toLowerCase()}_group`, label: `${mark} group` } })
    const attribute = await db.customAttribute.create({ data: { code: `${mark.toLowerCase()}_attribute`, label: `${mark} attribute`, groupId: group.id, type: 'text' } })
    const folder = await db.assetFolder.create({ data: { name: `${mark} folder` } })
    const tag = await db.tag.create({ data: { name: `${mark} tag` } })
    const asset = await db.digitalAsset.create({ data: { label: `${mark} photo`, sizeBytes: 100, mimeType: 'image/jpeg', storageId: `${mark}-storage`, url: `https://example.test/${mark}.jpg`, folderId: folder.id } })
    await db.assetTag.create({ data: { assetId: asset.id, tagId: tag.id } })
    await db.savedView.create({ data: { userId: 'u-money', surface: 'products', name: `${mark} view`, filters: { search: product.sku } } })
    await db.importJob.create({ data: { jobName: `${mark} import`, fileKind: 'csv', targetEntity: 'product', createdBy: 'u-money' } })
    // MCP full control P7 — a workflow the product is on (draftStage), with a stage to move it to (review).
    const workflow = await db.productWorkflow.create({ data: { code: `${mark.toLowerCase()}_flow`, label: `${mark} flow` } })
    const draftStage = await db.workflowStage.create({ data: { workflowId: workflow.id, code: 'draft', label: `${mark} draft`, sortOrder: 0, isInitial: true } })
    const reviewStage = await db.workflowStage.create({ data: { workflowId: workflow.id, code: 'review', label: `${mark} review`, sortOrder: 1 } })
    await db.product.update({ where: { id: product.id }, data: { workflowStageId: draftStage.id } })
    // MCP full control P8 — an eBay description theme.
    const theme = await db.ebayDescriptionTheme.create({ data: { name: `${mark} theme`, html: '<div>{{description}}</div>' } })
    // MCP full control P8 — a product family and a category (with its closure row) to rename.
    const productFamily = await db.productFamily.create({ data: { code: `${mark.toLowerCase()}_family`, label: `${mark} family` } })
    const category = await db.category.create({ data: { slug: `${mark.toLowerCase()}-category`, name: { en: { name: `${mark} category` }, it: {} } } })
    await db.categoryClosure.create({ data: { ancestorId: category.id, descendantId: category.id, depth: 0 } })
    const pausedRule = await db.automationRule.create({
      data: { domain: 'replenishment', name: `${mark} MONEY paused rule`, trigger: 'recommendation_generated', enabled: false, actions: [{ type: 'log_only' }] },
    })
    // 07 O8 — what the shipping tools act on.
    const shippable = (n: number) => db.order.create({
      data: {
        channel: 'EBAY', channelOrderId: `${mark}-ORDER-SHIP-${n}`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '0.00', status: 'PROCESSING',
        customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.ship@example.test`, fulfillmentMethod: 'MFN',
        shippingAddress: { AddressLine1: 'Via Test 1', City: 'Milano', PostalCode: '20100', CountryCode: 'IT' }, purchaseDate: new Date(),
      } as never,
    })
    const freeOrder = await shippable(1)
    const messageOrder = await db.order.create({
      data: {
        channel: 'SHOPIFY', channelOrderId: `${mark}-ORDER-MSG`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '0.00', status: 'PROCESSING',
        customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.msg@example.test`, shippingAddress: { city: 'Milano' }, purchaseDate: new Date(),
      } as never,
    })
    // Messages — a chat of that order whose buyer waits for an answer, and a saved answer.
    const chat = await db.buyerThread.create({
      data: {
        channel: 'SHOPIFY', marketplace: 'IT', threadKey: `${mark}-chat`, orderId: messageOrder.id, buyerName: `${mark} Buyer`, state: 'TO_ANSWER', topic: 'DELIVERY', language: 'en', lastAt: new Date(), lastInAt: new Date(), firstInAt: new Date(), answerSince: new Date(), unread: 1, lastWords: `${mark} where is my parcel?`,
        messages: { create: [{ direction: 'IN', channel: 'SHOPIFY', route: 'EMAIL', language: 'en', body: `${mark} where is my parcel?`, status: 'RECEIVED', via: 'mail', channelAt: new Date(), orderId: messageOrder.id }] },
      } as never,
    })
    const savedAnswer = await db.messageTemplate.create({ data: { name: `${mark} leaves today`, shortcut: `${mark.toLowerCase()}`, texts: { en: { text: `${mark}: your parcel leaves today.` } } } as never })
    // Automatic messages — “order received” is on in this shop, and it wrote a draft for that order.
    const automatic = await db.messageRule.create({
      data: { kind: 'ORDER_RECEIVED', name: `${mark} order received`, isOn: true, mode: 'INHERIT', channels: ['SHOPIFY'], markets: [], startsAt: 'PAID', delayMinutes: 0, scope: { all: true, types: [], familyIds: [], lineIds: [], productIds: [], never: [] }, twoSizes: false, waitHours: null, onSilence: 'SHIP', skipWhen: [], sendFrom: 8, sendTo: 21, dailyCap: 20,
        texts: { create: [{ level: 'ALL', targetId: '', texts: { en: { text: `${mark}: thank you for your order {order number}.` } } }] } } as never,
    })
    const automaticRun = await db.messageRuleRun.create({ data: { ruleId: automatic.id, kind: 'ORDER_RECEIVED', orderId: messageOrder.id, onceKey: `ORDER_RECEIVED:${messageOrder.id}`, state: 'DRAFT', threadId: chat.id, plannedFor: new Date() } as never })
    await db.buyerMessage.create({ data: { threadId: chat.id, orderId: messageOrder.id, direction: 'OUT', channel: 'SHOPIFY', route: 'EMAIL', language: 'en', body: `${mark}: thank you for your order.`, status: 'DRAFT', via: 'rule', runId: automaticRun.id } as never })
    // 07 O12 — a shipped order (no money: the revenue checks above stay as they are) and an inspected return of it.
    const returnable = await db.order.create({
      data: {
        channel: 'EBAY', channelOrderId: `${mark}-ORDER-RET`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '0.00', status: 'DELIVERED', fulfillmentMethod: 'MFN',
        customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.ret@example.test`, shippingAddress: { city: 'Milano' }, purchaseDate: new Date(),
        items: { create: [{ sku: `${mark}-RET-SKU`, quantity: 2, price: '0.00' }] },
      } as never,
      include: { items: true },
    })
    // A paid order with a total and the name of its buyer (eBay's customerName is the nickname), for the invoice; years old, so that no number of today changes.
    const billable = await db.order.create({
      data: {
        channel: 'EBAY', channelOrderId: `${mark}-ORDER-BILL`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '12.20', status: 'DELIVERED', fulfillmentMethod: 'MFN',
        customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.bill@example.test`, shippingAddress: { name: `${mark} Payer`, city: 'Milano' }, purchaseDate: new Date('2020-01-10T10:00:00Z'),
        items: { create: [{ sku: `${mark}-BILL-SKU`, quantity: 1, price: '12.20' }] },
      } as never,
    })
    const inspected = await db.return.create({
      data: { orderId: returnable.id, channel: 'EBAY', marketplace: 'IT', rmaNumber: `${mark}-RMA-2`, status: 'INSPECTING', items: { create: [{ sku: `${mark}-RET-SKU`, quantity: 1, conditionGrade: 'GOOD' }] } } as never,
    })
    // 07 O17 — a MANUAL carrier (pickups) and an eBay account kept inactive (sync-orders-now switches it on for its runs).
    await db.carrier.create({ data: { code: 'MANUAL', name: 'Manual', isActive: true } as never })
    // Integration (O17 × P4): its own seller id — P4's active account is `${mark}-SELLER`, and one active account per seller.
    const syncAccount = await db.channelConnection.create({ data: { channelType: 'EBAY', isActive: false, externalAccountId: `${mark}-SYNC-SELLER` } as never })
    // 07 O13 — an Amazon order delivered 10 days ago (no money: the revenue checks stay as they are).
    const reviewable = await db.order.create({
      data: {
        channel: 'AMAZON', channelOrderId: `${mark}-ORDER-REV`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '0.00', status: 'DELIVERED', fulfillmentMethod: 'MFN',
        customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.rev@example.test`, shippingAddress: { city: 'Milano' }, purchaseDate: new Date(),
        deliveredAt: new Date(Date.now() - 10 * 86_400_000),
      } as never,
    })
    const draftShipment = await db.shipment.create({ data: { orderId: (await shippable(2)).id, carrierCode: 'SENDCLOUD', status: 'DRAFT' } as never })
    // Plan mcp-tools PR 6 — a pick batch in a warehouse of its own.
    const batchWarehouse = await db.warehouse.create({ data: { code: `${mark}-PICK`, name: `${mark} pick warehouse` } })
    const pickBatch = await db.pickBatch.create({ data: { code: `${mark}-BATCH`, warehouseId: batchWarehouse.id } })
    const labelled = await db.shipment.create({ data: { orderId: (await shippable(3)).id, carrierCode: 'SENDCLOUD', status: 'LABEL_PRINTED', sendcloudParcelId: `${mark}-PARCEL`, trackingNumber: `${mark}-TRACK-2` } as never })
    // Plan mcp-tools PR 10 — a parcel that left with no tracking upload.
    const sent = await db.shipment.create({ data: { orderId: (await shippable(4)).id, carrierCode: 'MANUAL', status: 'SHIPPED', trackingNumber: `${mark}-TRACK-4` } as never })
    // 08 S6 — stock the stock changes act on: two own warehouses, a level, and a count with a counted item.
    const warehouse = await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: `${mark}-WH`, name: `${mark} warehouse` } })
    const second = await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: `${mark}-WH2`, name: `${mark} second warehouse` } })
    const boots = await db.product.create({ data: { sku: `${mark}-BOOTS`, name: `${mark} boots`, basePrice: 0, isParent: true } as never })
    const sizes = await Promise.all(['42', '43'].map((size) => db.product.create({ data: { sku: `${mark}-BOOTS-${size}`, name: `${mark} boots ${size}`, basePrice: 0, parentId: boots.id, variantAttributes: { Size: size } } as never })))
    await db.stockLevel.create({ data: { productId: sizes[1].id, locationId: second.id, quantity: 3, available: 3 } })
    const sizedOrder = await db.order.create({ data: { channel: 'EBAY', channelOrderId: `${mark}-ORDER-SIZE`, marketplace: 'IT', currencyCode: 'EUR', totalPrice: '0.00', status: 'PROCESSING', customerName: `${mark} Buyer`, customerEmail: `${mark.toLowerCase()}.size@example.test`, shippingAddress: { city: 'Milano' }, purchaseDate: new Date(), items: { create: [{ sku: sizes[0].sku, productId: sizes[0].id, quantity: 1, price: '0.00' }] } } as never })
    await db.stockLevel.create({ data: { productId: product.id, locationId: warehouse.id, quantity: 7, reserved: 0, available: 7 } })
    const lot = await db.lot.create({ data: { productId: product.id, lotNumber: `${mark}-LOT`, unitsReceived: 5, unitsRemaining: 5 } })
    const count = await db.cycleCount.create({
      data: { locationId: warehouse.id, status: 'IN_PROGRESS', items: { create: [{ productId: product.id, sku: product.sku, expectedQuantity: 7, countedQuantity: 6, status: 'COUNTED' }] } },
    })
    // 08 S12 — a pricing rule, a running promotion and a scheduled price change.
    const pricingRule = await db.pricingRule.create({ data: { name: `${mark} rule`, type: 'MATCH_LOW', priority: 1, parameters: {} } })
    const promotion = await db.retailEvent.create({ data: { name: `${mark} sale`, startDate: new Date(Date.now() - 86_400_000), endDate: new Date(Date.now() + 86_400_000), expectedLift: '1', prepLeadTimeDays: 1 } })
    const scheduled = await db.scheduledProductChange.create({ data: { productId: product.id, kind: 'PRICE', payload: { basePrice: 21 }, scheduledFor: new Date(Date.now() + 86_400_000), status: 'PENDING' } })
    // 08 S9 — a supplier of the product (its price is money) and a DRAFT purchase order of it.
    const supplier = await db.supplier.create({
      data: { name: `${mark} supplier`, email: `${mark.toLowerCase()}.supplier@example.test`, products: { create: [{ productId: product.id, costCents: 3131, moq: 1 }] } },
    })
    const purchaseOrder = await db.purchaseOrder.create({
      data: {
        poNumber: `${mark}-PO-1`, supplierId: supplier.id, status: 'DRAFT', totalCents: 6262, currencyCode: 'EUR',
        items: { create: [{ productId: product.id, sku: product.sku, quantityOrdered: 2, unitCostCents: 3131, lineOrder: 0 }] },
      },
    })
    // 08 S10 — an arrived shipment of the PO into a warehouse of its own (where a receive lands).
    const receiving = await db.warehouse.create({ data: { code: `${mark}-W`, name: `${mark} receiving warehouse` } })
    await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: `${mark}-RECV`, name: `${mark} receiving`, warehouseId: receiving.id } })
    const inboundShipment = await db.inboundShipment.create({
      data: {
        type: 'SUPPLIER', status: 'ARRIVED', reference: `${mark}-RECEIPT`, warehouseId: receiving.id, purchaseOrderId: purchaseOrder.id, shippingCostCents: 4545,
        items: { create: [{ productId: product.id, sku: product.sku, quantityExpected: 5, unitCostCents: 3131, purchaseOrderItemId: (await db.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: purchaseOrder.id } })).id }] },
      },
    })
    // 08 S13 — the Amazon market an FBA plan goes to, and a Send to FBA plan waiting for a choice: Amazon's options as the
    // job stored them (Step 4), with Amazon's fees and a carrier quote (money).
    await db.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    const fbaOptions = {
      readAt: '2026-10-07T10:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z',
      placements: [{ placementOptionId: 'TEST-PLACE-1', status: 'OFFERED', expiresAt: null,
        fees: [{ type: 'FEE', target: 'Placement Services', description: null, value: { amount: 4141.41, currency: 'EUR' } }], discounts: [],
        shipments: [{ shipmentId: 'TEST-SH-1', destinationFc: 'MXP5', destinationTown: null, deliveryWindows: [],
          transport: [{ transportationOptionId: 'TEST-TR-1', shipmentId: 'TEST-SH-1', carrierName: 'TEST carrier', carrierCode: 'TST', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: { amount: 4242.42, currency: 'EUR' }, expiresAt: null, voidableUntil: null }, preconditions: [] }] }] }],
    }
    const fbaPlan = await db.fbaInboundPlanV2.create({ data: { name: `${mark} FBA plan`, planId: `${mark}-PLAN-1`, status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', source: 'matrix', marketplaceId: 'TEST-MKT-IT', options: fbaOptions as never } })
    // Fulfilment PR 2 — the product at Amazon, so fba-send-needs works its units out.
    const fbaPool = await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: `${mark}-EU-FBA`, name: `${mark} FBA`, servesMarketplaces: ['IT'] } })
    await db.stockLevel.create({ data: { productId: product.id, locationId: fbaPool.id, quantity: 1, reserved: 0, available: 1 } })
    const fbaShipment = await db.fBAShipment.create({ data: { shipmentId: `${mark}-FBA-SHIP`, status: 'CLOSED', destinationFC: 'MXP5', planRowId: fbaPlan.id, amazonShipmentId: 'TEST-SH-1', shippedAt: new Date(), items: { create: [{ productId: product.id, quantitySent: 5, quantityReceived: 4 }] } } as never })
    // MCP full control P9 — a finished bulk price job (19.90 is what it wrote and what is stored), so its undo previews.
    const buyerLine = await db.ebayBuyerFeedback.create({ data: { connectionId: connection.id, orderLineItemId: `${mark}-LINE-1`, title: `${mark} gloves` } as never })
    // Reviews PR J — a timing test not started yet (the start and the winner tools read it).
    const timingTest = await db.reviewTimingTest.create({
      data: { kind: 'TIMING', channel: 'AMAZON', market: 'DE', productType: `${mark.toLowerCase()} gloves`, holdoutPct: 10, arms: { create: [{ label: 'Day 4 (now)', position: 0, delayDays: 4 }, { label: 'Day 7', position: 1, delayDays: 7 }, { label: 'Not asked (holdout)', position: 2, holdout: true }] } },
      include: { arms: { orderBy: { position: 'asc' } } },
    } as never) as unknown as { id: string; arms: Array<{ id: string }> }
    const doneTimingTest = await db.reviewTimingTest.create({
      data: {
        kind: 'TIMING', channel: 'AMAZON', market: 'FR', productType: `${mark.toLowerCase()} boots`, status: 'DONE', startedAt: new Date('2026-08-01T00:00:00Z'), endedAt: new Date('2026-09-20T00:00:00Z'),
        arms: { create: [{ label: 'Day 4 (now)', position: 0, delayDays: 4 }, { label: 'Day 7', position: 1, delayDays: 7 }] },
        result: { applied: { armId: 'arm-day-7', label: 'Day 7', delayDays: 7, ruleId: 'rule-applied', ruleName: `${mark} France boots`, created: true, before: { sendDelayDays: null, minDays: 4, maxDays: 25, isActive: false }, at: '2026-09-21T08:00:00.000Z', by: 'app:someone' } },
      },
    } as never) as unknown as { id: string }
    // Reviews N3 — a Shopify rule A and its copy B; their finished A/B split, B's settings applied to A. Fixed ids: these
    // rows take no generated id, so every later row keeps the id it gets without them (the money check reads ids as text).
    const abA = await db.reviewRule.create({ data: { id: `${mark}-n3-rule-a`, name: `${mark} shop`, scope: 'SHOPIFY', isActive: true, emailText: { en: { subject: `${mark} how is it?`, body: 'Hi {first_name}\n\n{review_button}\n\n{unsubscribe_link}' } } } as never })
    const abB = await db.reviewRule.create({ data: { id: `${mark}-n3-rule-b`, name: `${mark} shop (variant 1)`, scope: 'SHOPIFY', isActive: false } as never })
    const doneAbTest = await db.reviewTimingTest.create({
      data: {
        id: `${mark}-n3-ab`, kind: 'AB', channel: 'SHOPIFY', market: '*', ruleId: abA.id, status: 'DONE', startedAt: new Date('2026-08-01T00:00:00Z'), endedAt: new Date('2026-09-20T00:00:00Z'),
        arms: { create: [{ id: `${mark}-n3-arm-a`, label: 'A', position: 0, ruleId: abA.id }, { id: `${mark}-n3-arm-b`, label: 'B', position: 1, ruleId: abB.id }] },
        result: { applied: { kind: 'AB', armId: 'arm-b', label: 'B', ruleId: abA.id, ruleName: `${mark} shop`, winnerRuleName: `${mark} shop (variant 1)`, changed: ['E-mail text in English'], before: { sendDelayDays: null, anchor: 'DELIVERY', sendHourLocal: null, skipWeekends: false, shiftToBestDay: false, minDaysSinceDelivery: 7, maxDaysSinceDelivery: 25, useSentimentDiversion: false, fallbackOnNoResponse: true, emailText: null }, at: '2026-09-21T08:00:00.000Z', by: 'app:someone' } },
      },
    } as never) as unknown as { id: string }
    // Plan mcp-tools PR 5 — an FBA rule and its waiting proposal. Fixed ids, as above.
    await db.fbaAutomationRule.create({ data: { id: `${mark}-fba-rule`, name: `${mark} FBA rule`, level: 'PROPOSE', market: 'IT', trigger: { reorderPoint: true }, createdBy: 'auto' } as never })
    await db.fbaAutomationProposal.create({ data: {
      id: `${mark}-fba-proposal`, ruleId: `${mark}-fba-rule`, market: 'IT', fromLocationId: warehouse.id, runDay: new Date('2026-12-15'), units: 1, skus: 1, expiresAt: new Date('2099-01-01'),
      lines: [{ productId: product.id, sku: product.sku, cases: [], looseUnits: 1, units: 1, snapshotId: null, skipped: false, proposedUnits: 1 }],
    } as never })
    const bulkJob = await db.bulkActionJob.create({
      data: { jobName: `${mark} price rise`, actionType: 'PRICING_UPDATE', targetProductIds: [product.id], targetVariationIds: [], actionPayload: {}, status: 'COMPLETED', totalItems: 1, completedAt: new Date('2026-09-30T08:00:00Z') },
    })
    await db.bulkActionItem.create({ data: { jobId: bulkJob.id, productId: product.id, status: 'SUCCEEDED', beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } } })
    return {
      pausedRuleId: pausedRule.id,
      productId: product.id, orderId: order.id, approvalId: approval.id, changeId: change.id,
      automationRuleId: automationRule.id, replenishmentRuleId: replenishmentRule.id, shipmentId: shipment.id,
      draftProductId: draftProduct.id, aliasId: alias.id, campaignId: campaign.id, adGroupId: adGroup.id, hourlyPlanId: hourlyPlan.id,
      publicationId: publication.id, familyId: family.id, variantId: variant.id, variantDraftId: variantDraft.id,
      connectionId: connection.id, traceId,
      ruleId: rule.id, alertEventId: alertEvent.id, assetId: asset.id, stageId: reviewStage.id, themeId: theme.id,
      attributeId: attribute.id, productFamilyId: productFamily.id, categoryId: category.id,
      customerId: customer.id, reviewId: review.id,
      sizedOrderId: sizedOrder.id, freeOrderId: freeOrder.id, draftShipmentId: draftShipment.id, parcelShipmentId: labelled.id, sentShipmentId: sent.id, messageOrderId: messageOrder.id, chatId: chat.id, savedAnswerId: savedAnswer.id, automaticMessageId: automatic.id, automaticDraftId: automaticRun.id,
      returnId: ret.id, returnableOrderId: returnable.id, billableOrderId: billable.id, returnableLineId: (returnable as unknown as { items: Array<{ id: string }> }).items[0].id, inspectedReturnId: inspected.id,
      reviewableOrderId: reviewable.id,
      buyerFeedbackLineId: buyerLine.id,
      timingTestId: timingTest.id, doneTimingTestId: doneTimingTest.id, doneAbTestId: doneAbTest.id,
      syncAccountId: syncAccount.id,
      location: warehouse.code, second: second.code, countId: count.id, lotId: lot.id, pricingRuleId: pricingRule.id, promotionId: promotion.id,
      scheduledId: scheduled.id, supplierId: supplier.id, purchaseOrderId: purchaseOrder.id, inboundShipmentId: inboundShipment.id,
      listingId: listing.id, planId: fbaPlan.id, fbaShipmentId: fbaShipment.id, pickBatchId: pickBatch.id, fbaProposalId: `${mark}-fba-proposal`,
      unusedId: unused.id, matrixOpId: matrixOp.id, photoId: photo.id, noAccountListingId: noAccountListing.id,
      ebayCampaignId: ebayCampaign.id,
      sku: product.sku, bulkJobId: bulkJob.id,
    }
  })
}

async function run(who: ToolPrincipal, tool: string, args: Record<string, unknown>) {
  try {
    const call = await callTool(who, tool, args)
    return { raw: call.raw, visible: call.visible, refused: null as ToolAccessError | null }
  } catch (error) {
    if (error instanceof ToolAccessError) return { raw: null, visible: null, refused: error }
    throw error
  }
}

/** Every key anywhere in a value, and every primitive that sits under a money key. */
function walk(value: unknown, restricted: (key: string) => boolean) {
  const keys = new Set<string>()
  const money: string[] = []
  const visit = (v: unknown, underMoney: boolean) => {
    if (v == null) return
    if (typeof v !== 'object' || (v as object).constructor?.name === 'Decimal') {
      if (underMoney) money.push(String(v))
      return
    }
    if (v instanceof Date) return
    for (const [key, child] of Object.entries(v)) {
      keys.add(key)
      visit(child, underMoney || restricted(key))
    }
  }
  visit(value, false)
  return { keys, money }
}

/**
 * The money values that stand anywhere in `text`. A made row id (cuid, uuid) is random, so it can hold "1000" by chance:
 * a whole id is taken out first. Every other text, name and number is searched as before.
 */
const ROW_ID = /(?<![\w-])(?:c[a-z0-9]{24}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![\w-])/g
const leaked = (money: string[], text: string) => {
  const searched = text.replace(ROW_ID, '<id>')
  return money.filter((v) => v.length >= 4 && searched.includes(v))
}

const restrictedFor = (tool: AgentTool) => (key: string) =>
  Object.prototype.hasOwnProperty.call(RESTRICTED_FIELDS, key) ||
  Object.prototype.hasOwnProperty.call(tool.restrictedFields ?? {}, key)

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  const owner = await database.client.userProfile.create({
    data: { email: `${randomUUID()}@example.test`, status: 'active' },
  })
  await database.client.workspace.create({
    data: { id: B, name: 'Bravo money business', createdByUserId: owner.id, creationKey: randomUUID() },
  })
  // I10 — the listing-SKU column, as the eBay import by SKU's migration adds it, so set-listing-sku can preview here.
  await database.db.query(`ALTER TABLE "ProductListingAlias" ADD COLUMN IF NOT EXISTS "sku" TEXT`)
  seeded[A] = await seedBusiness(A, 'ALPHA')
  seeded[B] = await seedBusiness(B, B_MARK)
  // 08 S8 — a third business lends A its warehouse, and holds A's SKU: A may switch that product to the shared stock.
  const LENDER = 'mcp_money_lender'
  let grantId = ''
  await database.client.workspace.create({ data: { id: LENDER, name: 'Money lender', createdByUserId: owner.id, creationKey: randomUUID() } })
  // The database lets an owner of the lender who also owns the borrower offer and accept (stock-pool guards).
  const ownerRole = await database.client.role.create({ data: { key: 'OWNER', name: 'Owner', isSystem: true, permissions: [] } })
  for (const workspaceId of [LENDER, A]) {
    const membership = await database.client.workspaceMembership.create({ data: { workspaceId, userId: owner.id, status: 'active' } })
    await database.client.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: ownerRole.id } })
  }
  const asOwner = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: owner.id, membershipId: null, roleKeys: ['OWNER'] }, work)
  await asOwner(LENDER, async () => {
    const db = database.client
    const warehouse = await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'LENDER-WH', name: 'Lender warehouse' } })
    const twin = await db.product.create({ data: { sku: 'ALPHA-MONEY-SKU', name: 'Lent jacket', basePrice: '19.90', totalStock: 5 } })
    await db.stockLevel.create({ data: { productId: twin.id, locationId: warehouse.id, quantity: 5, reserved: 0, available: 5 } })
    grantId = (await (await import('../stock-pool/pool-grants.service.js')).offerGrant({ borrowerWorkspaceId: A, locationIds: [warehouse.id] })).id
  })
  // A grant starts pending; the borrower accepts it.
  await asOwner(A, async () => (await import('../stock-pool/pool-grants.service.js')).borrowerDecision(grantId, 'accept', { expectedVersion: 1 }))
}, 120_000)

afterAll(async () => {
  vi.unstubAllEnvs()
  await database?.close()
}, 30_000)

/**
 * Meta ads step 44 — the two checks below run EVERY registered tool (twice each, and the business check once per id set)
 * against PGlite: past 300 tools they take well over vitest's 10 s default on a loaded machine. Each gets this much time;
 * what they check is unchanged.
 */
const EVERY_TOOL_TIMEOUT = 120_000

describe('MCP.2 — coverage', () => {
  it('every registered tool is exercised here or is an AI draft', () => {
    const missing = listTools()
      .map((tool) => tool.name)
      .filter((name) => !ARGS[name] && !AI_DRAFTS.has(name))
    expect(missing).toEqual([])
  })
})

describe('MCP.2 — money a person may not see never comes back', () => {
  // C7 — confirm-change is Claude's door only and returns its own arguments: no stored money to filter. W4-1 —
  // report-ads-run is Claude's door only too; it needs the ad-spend money permission (ads-manager.tools.vitest.test.ts).
  // Meta ads step 10 — meta-ad-preview is Claude's door only as well (its public links never reach the in-app chat); it holds no money.
  // Meta ads step 14 — so are meta-leads and meta-comments (people's data is never kept in an in-app run); no money either.
  // Meta ads step 15 — and meta-conversations (people's messages); its only money is the WhatsApp cost.
  // Messages — and automatic-messages, decide-automatic-drafts (drafts to buyers); no money. The two businesses: tools/automatic-message.tools test.
  const mcpOnlyMeta = new Set(['set-order-address', 'answer-buyer', 'save-answer-draft', 'message-buyers', 'automatic-messages', 'decide-automatic-drafts', 'buyer-chats', 'buyer-chat', 'buyer-chat-photo', 'meta-ad-preview', 'meta-leads', 'meta-comments', 'meta-conversations'])
  const tools = () => listTools().filter((tool) => !AI_DRAFTS.has(tool.name) && tool.name !== 'confirm-change' && tool.name !== 'report-ads-run' && !mcpOnlyMeta.has(tool.name))

  it('the money-cleared run really reads the seeded money (positive control)', async () => {
    // Sales are without VAT since 2026-12-24 (services/numbers/definition.ts). The buyers paid 3,000.03 in Italy (22 %) and
    // 7.77 on Amazon Germany (19 %): 2,459.04 + 6.53.
    const analytics = await run(cleared(A), 'product-analytics', ARGS['product-analytics'](seeded[A]))
    expect(analytics.visible?.data).toMatchObject({ unitsSold: 3, revenueByCurrency: { EUR: 2459.04 } })
    const insights = await run(cleared(A), 'insights-metric', ARGS['insights-metric'](seeded[A]))
    expect(insights.visible?.data).toMatchObject({ revenueByCurrency: { EUR: 2465.57 } })
  })

  it('a money value is found wherever it stands, but not inside a random row id', () => {
    const id = 'cmxq6j5x1000kfcnjbp505y2c', uuid = '1000a2b4-1000-4c1d-9e2f-10001000abcd'
    expect(leaked(['1000'], JSON.stringify({ id, uuid }))).toEqual([])
    for (const answer of [{ id, total: 1000 }, { id, note: 'costs 1000 cents' }, { id, sku: 'SKU-1000' }, { id: `${id}-1000` }, { id: `${id}1000` }, { a: '1000' }]) {
      expect(leaked(['1000'], JSON.stringify(answer)), JSON.stringify(answer)).toEqual(['1000'])
    }
  })

  /**
   * price-explain works its floor out from the cost: under a key that is no money when a person typed the floor. Without the right to costs
   * the answer is made without that floor and says so (pricing-read.vitest.test.ts holds both answers). Here: all the rest is the same.
   */
  const withoutCostFloor = (name: string, answer: any): any => {
    if (name !== 'price-explain' || !answer?.data) return answer
    const { floor: _floor, floorHidden: _hidden, ...constraints } = answer.data.constraints
    return { ...answer, data: { ...answer.data, constraints, warnings: answer.data.warnings.filter((words: string) => !/ below the floor /.test(words)) } }
  }

  it('for every tool: the same answer minus exactly the money', async () => {
    const problems: string[] = []
    for (const tool of tools()) {
      const args = ARGS[tool.name](seeded[A])
      const full = await withEnv(tool.name, () => run(cleared(A), tool.name, args))
      const partial = await withEnv(tool.name, () => run(operator(A), tool.name, args))
      if (full.refused) {
        problems.push(`${tool.name}: refused a fully cleared person (${full.refused.message})`)
        continue
      }
      const needsMoney = tool.requires.some((permission) => permission.startsWith('financials.'))
      // A tool that returned nothing proves nothing: each one must read the seeded rows. The ads
      // tools need ads data this seed does not have; they are covered by the refusal below.
      if (!needsMoney && !LIVE_READS.has(tool.name) && !full.raw?.ok && !REFUSED_WITHOUT_A_CHANNEL[tool.name] && !NEEDS_CHANNEL.has(tool.name)) problems.push(`${tool.name}: read nothing (${full.raw?.error})`)
      if (needsMoney) {
        // A tool that cannot be judged without money refuses the person outright.
        if (partial.refused?.code !== 'forbidden') problems.push(`${tool.name}: ran for a person without money`)
        continue
      }
      if (partial.refused) {
        problems.push(`${tool.name}: refused (${partial.refused.message})`)
        continue
      }
      const restricted = restrictedFor(tool)
      const seen = walk(partial.visible, restricted)
      const leakedKeys = [...seen.keys].filter(restricted)
      if (leakedKeys.length) problems.push(`${tool.name}: returned ${leakedKeys.join(', ')}`)
      const text = JSON.stringify(partial.visible)
      const leakedValues = leaked(walk(full.visible, restricted).money, text)
      if (leakedValues.length) problems.push(`${tool.name}: returned money value ${leakedValues.join(', ')}`)
      // Nothing else changed: the partial answer is the full one with money keys removed.
      const stripped = JSON.parse(
        JSON.stringify(full.visible, (key, value) => (key && restricted(key) ? undefined : value)),
      )
      if (JSON.stringify(withoutCostFloor(tool.name, stripped)) !== JSON.stringify(withoutCostFloor(tool.name, partial.visible))) problems.push(`${tool.name}: differs beyond the money`)
    }
    expect(problems).toEqual([])
  }, EVERY_TOOL_TIMEOUT)

  it('a revenue grant reveals revenue, and only revenue', async () => {
    const revenueOnly = principal(A, [...EVERY_ACTION, FIELDS.financialsRevenueView])
    const out = await run(revenueOnly, 'product-analytics', ARGS['product-analytics'](seeded[A]))
    expect(out.visible?.data).toMatchObject({ revenueByCurrency: { EUR: 2459.04 } }) // 3,000.03 without 22 % VAT
    const operatorOut = await run(operator(A), 'product-analytics', ARGS['product-analytics'](seeded[A]))
    expect(operatorOut.visible?.data).not.toHaveProperty('revenueByCurrency')
    expect(operatorOut.visible?.data).toMatchObject({ unitsSold: 3 })
  })
})

describe('MCP.2 — a tool reads only the business it runs in', () => {
  it('the other business’s rows are real and findable from inside it (positive control)', async () => {
    const out = await run(operator(B), 'product-search', ARGS['product-search'](seeded[B]))
    expect(JSON.stringify(out.visible)).toContain(B_MARK)
  })

  it('for every tool: business A never returns a row of business B', async () => {
    const leaks: string[] = []
    for (const tool of listTools().filter((t) => !AI_DRAFTS.has(t.name))) {
      // Handed its own ids, and handed business B's ids.
      for (const ids of [seeded[A], seeded[B]]) {
        const out = await run(cleared(A), tool.name, ARGS[tool.name](ids))
        const result: ToolResult | null = out.raw
        if (JSON.stringify(result ?? {}).includes(B_MARK)) leaks.push(`${tool.name} (${ids === seeded[B] ? "B's ids" : 'own ids'})`)
      }
    }
    expect(leaks).toEqual([])
  }, EVERY_TOOL_TIMEOUT)

  it('business B’s ids are simply not found from business A', async () => {
    const out = await run(cleared(A), 'order-detail', ARGS['order-detail'](seeded[B]))
    expect(out.raw).toEqual({ ok: false, error: 'Order not found' })
  })
})
