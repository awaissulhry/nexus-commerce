
import { legacyIngress } from './lib/workspace-ingress.js'
import "./db.js"; // ensure dotenv loads before anything else
import { initOtel } from "./utils/otel-setup.js";
// L.26.0 — start OTel SDK as early as possible so HTTP/Prisma
// auto-instrumentation hooks are in place before route handlers
// load. Fire-and-forget init: NodeSDK.start() is synchronous and
// the dynamic-import chain inside initOtel is short. The SDK is
// usable on every subsequent require call.
// No-op when NEXUS_OTEL_ENABLED is not '1'.
void initOtel();
import Fastify from "fastify";
import { runWithRequestId } from "./utils/request-context.js";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import { ALLOWED_WEB_ORIGINS } from "./lib/cors-origins.js";
import { resolveTrustProxy, TRUST_PROXY_ENV } from "./lib/trust-proxy.js";
import { apiContentSecurityPolicy } from './lib/api-content-security-policy.js'
import compress from "@fastify/compress";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { LOG_LINES } from "./lib/log-lines.js";
import { listingsRoutes } from "./routes/listings.js";
import { inventoryRoutes } from "./routes/inventory.js";
import { aiRoutes } from "./routes/ai.js";
import { adminRoutes } from "./routes/admin.js";
import recycleBinRoutes from "./routes/recycle-bin.routes.js";
import deletedRoutes from "./routes/deleted.routes.js";
import companyRoutes from "./routes/company.routes.js";
import channelDeskRoutes from "./routes/channel-desk.routes.js";
import changeHistoryRoutes from "./routes/change-history.routes.js";
import { monitoringRoutes } from "./routes/monitoring.js";
import { shopifyWebhookRoutes } from "./routes/shopify-webhooks.js";
import etsyWebhookRoutes from "./routes/etsy-webhooks.routes.js";
import metaWebhookRoutes from "./routes/meta-webhooks.routes.js";
import whatsAppWebhookRoutes from "./routes/whatsapp-webhooks.routes.js";
import { estyRoutes } from "./routes/etsy.js";
import { syncRoutes } from "./routes/sync.routes.js";
import { ebayAuthRoutes } from "./routes/ebay-auth.js";
import { ebayRoutes } from "./routes/ebay.routes.js";
import { ebayOrdersRoutes } from "./routes/ebay-orders.routes.js";
import { catalogRoutes } from "./routes/catalog.routes.js";
import { outboundRoutes } from "./routes/outbound.routes.js";
import { matrixRoutes } from "./routes/matrix.routes.js";
// F.4 (P0 #50) — v2024-03-20 SP-API inbound flow.
import fbaMarketSettingsRoutes from "./routes/fba-market-settings.routes.js";
import fbaInboundV2Routes from "./routes/fba-inbound-v2.routes.js";
import fbaSendRoutes from "./routes/fba-send.routes.js";
import fbaAutomationRoutes from "./routes/fba-automation.routes.js";
import fbaCasePacksRoutes from "./routes/fba-case-packs.routes.js";
import fbaBoxSizesRoutes from "./routes/fba-box-sizes.routes.js";
import fbaProofRoutes from "./routes/fba-proof.routes.js";
import fbaPackingRoutes from "./routes/fba-packing.routes.js";
import fbaLabelsRoutes from "./routes/fba-labels.routes.js";
import fbaClaimsRoutes from "./routes/fba-claims.routes.js";
import fbaRemovalsRoutes from "./routes/fba-removals.routes.js";
import fbaStockRoutes from "./routes/fba-stock.routes.js";
import { sendcloudWebhookRoutes } from "./routes/sendcloud-webhooks.routes.js";
import { ordersRoutes } from "./routes/orders.routes.js";
import ordersDeskRoutes from "./routes/orders-desk.routes.js";
import buyersRoutes from "./routes/buyers.routes.js";
import todayRoutes from "./routes/today.routes.js";
import orderBuyerMessagesRoutes from "./routes/order-buyer-messages.routes.js";
import messagesRoutes from "./routes/messages.routes.js";
import messageSourcesRoutes from "./routes/message-sources.routes.js";
import messageWaysRoutes from "./routes/message-ways.routes.js";
import messageTemplatesRoutes from "./routes/message-templates.routes.js";
import messageAutomationRoutes from "./routes/message-automation.routes.js";
import mailInboundRoutes from "./routes/mail-inbound.routes.js";
import mailSettingsRoutes from "./routes/mail-settings.routes.js";
import { customersRoutes } from "./routes/customers.routes.js";
import { catalogSafeRoutes } from "./routes/catalog-safe.routes.js";
import catalogOrganizeRoutes from "./routes/catalog-organize.routes.js";
import productsTabsRoutes from "./routes/products-tabs.routes.js";
import productsReadLiveRoutes from "./routes/products-read-live.routes.js";
import productsPapersRoutes from "./routes/products-papers.routes.js";
import healthRoutes from "./routes/health.js";
import amazonRoutes from "./routes/amazon.routes.js";
import amazonFlatFileRoutes from "./routes/amazon-flat-file.routes.js";
import amazonCockpitPublishRoutes from "./routes/amazon-cockpit-publish.routes.js";
import amazonPreflightRoutes from "./routes/amazon-preflight.routes.js";
import cockpitTelemetryRoutes from "./routes/cockpit-telemetry.routes.js";
import ebayFlatFileRoutes from "./routes/ebay-flat-file.routes.js";
import ebayDescriptionThemesRoutes from "./routes/ebay-description-themes.routes.js";
import ebayDescriptionPushRoutes from "./routes/ebay-description-push.routes.js";
import ebayCockpitRoutes from "./routes/ebay-cockpit.routes.js";
import ebayVolumePricingRoutes from "./routes/ebay-volume-pricing.routes.js";
import flatFilePullHistoryRoutes from "./routes/flat-file-pull-history.routes.js";
import flatFileUnifiedRoutes from "./routes/flat-file-unified.routes.js";
import flatFileImportRoutes from "./routes/flat-file-import.routes.js";
import marketplacesRoutes from "./routes/marketplaces.routes.js";
import fulfillmentRoutes from "./routes/fulfillment.routes.js";
// Buying — the Purchase orders and Suppliers pages under Replenishment.
import buyingRoutes from "./routes/buying.routes.js";
import inboundFilesRoutes from "./routes/inbound-files.routes.js";
import outboundParcelsRoutes from "./routes/outbound-parcels.routes.js";
import replenishmentRulesRoutes from "./routes/replenishment-rules.routes.js";
// ISR v2 RP-4 — the Replenishment events editor (custom events) and the what-if scenario edit (typed params).
import replenishmentEventsRoutes from "./routes/replenishment-events.routes.js";
import replenishmentScenariosRoutes from "./routes/replenishment-scenarios.routes.js";
// FBA v3 FB-3 — one supply status for every page (GET /api/fulfillment/supply, /:productId, /:productId/story).
import supplyRoutes from "./routes/supply.routes.js";
import trackingUploadsRoutes from "./routes/tracking-uploads.routes.js";
import outboundOverviewRoutes from "./routes/outbound-overview.routes.js";
import shipByBackfillRoutes from "./routes/ship-by-backfill.routes.js";
import returnsRoutes from "./routes/returns.routes.js";
import returnsDeskRoutes from "./routes/returns-desk.routes.js";
import stockRoutes from "./routes/stock.routes.js";
import stockCasesRoutes from "./routes/stock-cases.routes.js";
import stockHoldsRoutes from "./routes/stock-holds.routes.js";
import stockTransfersRoutes from "./routes/stock-transfers.routes.js";
import stockNavRoutes from "./routes/stock-nav.routes.js";
import replenishmentHealthRoutes from "./routes/replenishment-health.routes.js";
import replenishmentFlowRoutes from "./routes/replenishment-flow.routes.js";
import replenishmentPlanRoutes from "./routes/replenishment-plan.routes.js";
import replenishmentRestoreRoutes from "./routes/replenishment-restore.routes.js";
import pickBatchesRoutes from "./routes/pick-batches.routes.js";
import supplierAutoPoRoutes from "./routes/supplier-auto-po.routes.js";
import brandSettingsRoutes from "./routes/brand-settings.routes.js";
import settingsAuditRoutes from "./routes/settings-audit.routes.js";
import profileRoutes from "./routes/profile.routes.js";
import workspacesRoutes from "./routes/workspaces.routes.js";
import { varyByWorkspace, workspaceHook } from "./lib/workspace-hook.js";
import workspaceInvitationsRoutes from './routes/workspace-invitations.routes.js';
import settingsWebhooksRoutes from "./routes/settings-webhooks.routes.js";
import supplyAlertsRoutes from "./routes/supply-alerts.routes.js";
import settingsPrivacyRoutes from "./routes/settings-privacy.routes.js";
import marketingRoutes from "./routes/marketing.routes.js";
import marketingOsRoutes from "./routes/marketing-os.routes.js";
import ebayAdsRoutes from "./routes/ebay-ads.routes.js";
import googleAccountsRoutes from "./routes/google-accounts.routes.js";
import metaConnectionRoutes from "./routes/meta-connection.routes.js";
import metaAdsReadRoutes from "./routes/meta-ads-read.routes.js";
import googleAdsReadRoutes from "./routes/google-ads-read.routes.js";
import advertisingRoutes from "./routes/advertising.routes.js";
import advertisingIntelRoutes from "./routes/advertising-intel.routes.js";
import automationSwitchRoutes from "./routes/automation-switch.routes.js";
import advertisingStrategyRoutes from "./routes/advertising-strategy.routes.js";
import advertisingPlaybookRoutes from "./routes/advertising-playbook.routes.js";
import advertisingBrainRoutes from "./routes/advertising-brain.routes.js";
import advertisingBidRulesRoutes from "./routes/advertising-bid-rules.routes.js";
import advertisingRankShareRoutes from "./routes/advertising-rank-share.routes.js";
import advertisingHarvestRoutes from "./routes/advertising-harvest.routes.js";
import advertisingBidsRoutes from "./routes/advertising-bids.routes.js";
import advertisingWasteRoutes from "./routes/advertising-waste.routes.js";
import advertisingBidModeRoutes from "./routes/advertising-bid-mode.routes.js";
import advertisingPlacesRoutes from "./routes/advertising-places.routes.js";
import advertisingPlacePicksRoutes from "./routes/advertising-place-picks.routes.js";
import advertisingMakersRoutes from "./routes/advertising-makers.routes.js";
import advertisingTopBarRoutes from "./routes/advertising-top-bar.routes.js";
import advertisingHourlyPlansRoutes from "./routes/advertising-hourly-plans.routes.js";
import advertisingManagerRoutes from "./routes/advertising-manager.routes.js";
import advertisingOneRoutes from './routes/advertising-one.routes.js';
import advertisingPressRoutes from './routes/advertising-press.routes.js';
import advertisingTodayRoutes from './routes/advertising-today.routes.js';
import advertisingInsightRoutes from './routes/advertising-insight.routes.js';
import advertisingSettingsRoutes from './routes/advertising-settings.routes.js';
import advertisingCalendarRoutes from './routes/advertising-calendar.routes.js';
import advertisingProductsRoutes from './routes/advertising-products.routes.js';
import advertisingWorksRoutes from './routes/advertising-works.routes.js';
import advertisingRoomRoutes from './routes/advertising-room.routes.js';
import advertisingRuleMakerRoutes from "./routes/advertising-rule-maker.routes.js";
import advertisingMoneyPagesRoutes from "./routes/advertising-money-pages.routes.js";
import advertisingTaxSwitchRoutes from "./routes/advertising-tax-switch.routes.js";
import advertisingOverviewRoutes from "./routes/advertising-overview.routes.js";
// KT.6 — the Keyword Tracker's action endpoints. A separate file: see its header.
import keywordActionsRoutes from "./routes/keyword-actions.routes.js";
import advertisingAiRoutes from "./routes/advertising-ai.routes.js";
import amazonAdsAuthRoutes from "./routes/amazon-ads-auth.routes.js";
import reviewsRoutes from "./routes/reviews.routes.js";
import reviewsAreaRoutes from "./routes/reviews-area.routes.js";
import reviewShopChannelsRoutes from "./routes/review-shop-channels.routes.js";
import brandBrainRoutes from "./routes/brand-brain.routes.js";
import feedTransformRoutes from "./routes/feed-transform.routes.js";
import feedExportRoutes from "./routes/feed-export.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import insightsRoutes from "./routes/insights.routes.js";
import insightsTabsRoutes from "./routes/insights-tabs.routes.js";
import customerSegmentsRoutes from "./routes/customer-segments.routes.js";
import ordersRoutingRoutes from "./routes/orders-routing.routes.js";
import productsRoutes from "./routes/products.routes.js";
import productCreateRoutes from "./routes/product-create.routes.js";
import productsBulkSaveRoutes from "./routes/products-bulk-save.routes.js";
import listingRecoveryRoutes from "./routes/listing-recovery.routes.js";
import familiesRoutes from "./routes/families.routes.js";
import attributesRoutes from "./routes/attributes.routes.js";
import workflowsRoutes from "./routes/workflows.routes.js";
import productWorkflowRoutes from "./routes/product-workflow.routes.js";
import productChannelDataRoutes from "./routes/product-channel-data.routes.js";
import assetsRoutes from "./routes/assets.routes.js";
import contentAplusRoutes from "./routes/content-aplus.routes.js";
import contentMovedRoutes from "./routes/content-moved.routes.js";
import contentLibraryRoutes from "./routes/content-library.routes.js";
import contentBrandRoutes from "./routes/content-brand.routes.js";
import brandKitRoutes from "./routes/brand-kit.routes.js";
import marketingAutomationRoutes from "./routes/marketing-automation.routes.js";
import channelPublishRoutes from "./routes/channel-publish.routes.js";
import cloudinaryWebhookRoutes from "./routes/cloudinary-webhook.routes.js";
import repricingRulesRoutes from "./routes/repricing-rules.routes.js";
import categoriesRoutes from "./routes/categories.routes.js";
import pimCategoriesRoutes from "./routes/pim-categories.routes.js";
import taxonomyRoutes from "./routes/taxonomy.routes.js";
import listingWizardRoutes from "./routes/listing-wizard.routes.js";
import wizardTemplateRoutes from "./routes/wizard-templates.routes.js";
import gtinExemptionRoutes from "./routes/gtin-exemption.routes.js";
import listingContentRoutes from "./routes/listing-content.routes.js";
import terminologyRoutes from "./routes/terminology.routes.js";
import bulkOperationsRoutes from "./routes/bulk-operations.routes.js";
import bulkActionTemplateRoutes from "./routes/bulk-action-templates.routes.js";
import scheduledBulkActionRoutes from "./routes/scheduled-bulk-actions.routes.js";
import bulkAutomationRulesRoutes from "./routes/bulk-automation-rules.routes.js";
import listingAutomationRulesRoutes from "./routes/listing-automation-rules.routes.js";
import bulkAutomationApprovalsRoutes from "./routes/bulk-automation-approvals.routes.js";
import importWizardRoutes from "./routes/import-wizard.routes.js";
import scheduledImportsRoutes from "./routes/scheduled-imports.routes.js";
import scheduledImagePublishesRoutes from "./routes/scheduled-image-publishes.routes.js";
import bulkImagePublishRoutes from "./routes/bulk-image-publish.routes.js";
import exportWizardRoutes from "./routes/export-wizard.routes.js";
import scheduledExportsRoutes from "./routes/scheduled-exports.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import outboundQueueRoutes from "./routes/outbound-queue.routes.js";
import pimRoutes from "./routes/pim.routes.js";
import pimGlobalRoutes from "./routes/pim-global.routes.js";
import productsSheetRoutes from "./routes/products-sheet.routes.js";
import productStudioRoutes from "./routes/product-studio.routes.js";
import publicationHistoryRoutes from "./routes/publication-history.routes.js";
import publicationBatchRoutes from "./routes/publication-batches.routes.js";
import publishPlansRoutes from "./routes/publish-plans.routes.js";
import listingActionRoutes from "./routes/listing-actions.routes.js";
import sheetDeleteRowsRoutes from "./routes/sheet-delete-rows.routes.js";
import channelIdRoutes from "./routes/channel-id.routes.js";
import publishActionRoutes from "./routes/publish-actions.routes.js";
import liveReadRoutes from "./routes/live-read.routes.js"; // PE — read what a channel holds live (read only)
import studioMatrixRoutes from "./routes/studio-matrix.routes.js"; // MX.1 — the Matrix page
import catalogTransferRoutes from "./routes/catalog-transfer.routes.js";
import sheetTransferRoutes from "./routes/sheet-transfer.routes.js";
import pimMappingRoutes from "./routes/pim-mapping.routes.js";
import channelMappingRoutes from "./routes/channel-mapping.routes.js"; // PES.6
import cellFormulaRoutes from "./routes/cell-formula.routes.js"; // PES.6 wave-4
import valueMapRoutes from "./routes/value-map.routes.js";
import mappingPropagationRoutes from "./routes/mapping-propagation.routes.js";
import auditLogRoutes from "./routes/audit-log.routes.js";
import syncLogsRoutes from "./routes/sync-logs.routes.js";
import { listingsSyndicationRoutes } from "./routes/listings-syndication.routes.js";
import { listingHealthRoutes } from "./routes/listing-health.routes.js";
import { fieldLinksRoutes } from "./routes/field-links.routes.js";
import productsCatalogRoutes from "./routes/products-catalog.routes.js";
import productsDeletedRoutes from "./routes/products-deleted.routes.js";
import { delistCascadeRoutes } from "./routes/delist-cascade.routes.js";
import productsSearchRoutes from "./routes/products-search.routes.js";
import productsAiRoutes from "./routes/products-ai.routes.js";
import { productEnrichmentAiRoutes, productAiDraftRoutes } from "./routes/product-enrichment.routes.js";
import productsImagesRoutes from "./routes/products-images.routes.js";
import listingImagesRoutes from "./routes/listing-images.routes.js";
import amazonImagesRoutes from "./routes/images/amazon-images.routes.js";
import imagesWorkspaceRoutes from "./routes/images/images-workspace.routes.js";
import channelImagePublishRoutes from "./routes/images/channel-image-publish.routes.js";
import productTranslationsRoutes from "./routes/product-translations.routes.js";
import productRelationsRoutes from "./routes/product-relations.routes.js";
import productCertificatesRoutes from "./routes/product-certificates.routes.js";
import productImagesCrudRoutes from "./routes/product-images-crud.routes.js";
import productSeoRoutes from "./routes/product-seo.routes.js";
import workflowAssignmentsRoutes from "./routes/workflow-assignments.routes.js";
import forecastRoutes from "./routes/forecast.routes.js";
import aiUsageRoutes from "./routes/ai-usage.routes.js";
import agentRoutes from "./routes/agents.routes.js";
import agentFleetRoutes from "./routes/agent-fleet.routes.js";
import agentFleetTimelineRoutes from "./routes/agent-fleet-timeline.routes.js";
import agentFleetWorkflowRoutes from "./routes/agent-fleet-workflows.routes.js";
import agentFleetWorkerRoutes from "./routes/agent-fleet-workers.routes.js";
import agentFleetApprovalRoutes from "./routes/agent-fleet-approvals.routes.js";
import approvalQueueRoutes from "./routes/approval-queue.routes.js";
import agentFleetAssignmentRoutes from "./routes/agent-fleet-assignments.routes.js";
import agentFleetMapRoutes from "./routes/agent-fleet-map.routes.js";
import amazonReportsRoutes from "./routes/amazon-reports.routes.js";
import amazonEconomicsRoutes from "./routes/amazon-economics.routes.js";
import productCostsRoutes from "./routes/product-costs.routes.js";
import savedViewAlertsRoutes from "./routes/saved-view-alerts.routes.js";
// saved-views CRUD lives in products-catalog.routes.ts (P.3); the
// duplicate plugin in routes/saved-views.routes.ts (O.27) was crashing
// boot with FST_ERR_DUPLICATED_ROUTE on `GET /api/saved-views`. The
// products-catalog version is the one /products + /listings + the
// pending-tab consume (it carries the alertSummary join those UIs
// rely on); the O.27 file is removed.
import notificationsRoutes from "./routes/notifications.routes.js";
import inboxRoutes from "./routes/inbox.routes.js";
import ordersReviewsRoutes from "./routes/orders-reviews.routes.js";
import reviewInsertsRoutes from "./routes/review-inserts.routes.js";
import reviewSendWindowsRoutes from "./routes/review-send-windows.routes.js";
import connectionsRoutes from "./routes/connections.routes.js";
// MAP.0/MAP.1 — uncollapsed account list + the single-account diagnostics proof.
import accountsRoutes from "./routes/accounts.routes.js";
import assortmentsRoutes from "./routes/assortments.routes.js";
import stockPoolRoutes from "./routes/stock-pool.routes.js";
// CX.1 — connection core, plus the other registries every process shares.
import "./runtime/registrations.js";
import cxConnectRoutes from "./routes/cx-connect.routes.js";
import cxConnectionsRoutes from "./routes/cx-connections.routes.js";
import { seedChannelApps } from "./services/cx/apps.service.js";
import { jobMonitorRoutes } from "./routes/job-monitor.routes.js";
import reconciliationRoutes from "./routes/reconciliation.routes.js";
import amazonNotificationsRoutes from "./routes/amazon-notifications.routes.js";
import ebayNotificationRoutes from "./routes/ebay-notification.routes.js";
// P5.1 verification — ONE read-only live Orders 2026-01-01 call, at the Owner's yes.
import amazonOrders2026ProbeRoutes from "./routes/amazon-orders-2026-probe.routes.js";
import connectionDependentsRoutes from "./routes/connection-dependents.routes.js";
import amazonListingAsinRoutes from "./routes/amazon-listing-asin.routes.js";
import shopifyShadowReportRoutes from "./routes/shopify-shadow-report.routes.js";
import shopifyOrderImportRoutes from "./routes/shopify-order-import.routes.js";
import shopifyMarketingConsentRoutes from "./routes/shopify-marketing-consent.routes.js";
import pushHealthRoutes from "./routes/push-health.routes.js";
import pushLatencyRoutes from "./routes/push-latency.routes.js";
import outboundLatencyRoutes from "./routes/outbound-latency.routes.js";
import inventorySyncDiagnosticsRoutes from "./routes/inventory-sync-diagnostics.routes.js";
import syncControlRoutes from "./routes/sync-control.routes.js";
import controlTowerRoutes from "./routes/control-tower.routes.js";
import { getAmazonPublishMode } from "./services/amazon-publish-gate.service.js";
import { getEbayPublishMode } from "./services/ebay-publish-gate.service.js";
import { getShopifyPublishMode } from "./services/shopify-publish-gate.service.js";
import pricingRoutes from "./routes/pricing.routes.js";
import calendarRoutes from "./routes/calendar.routes.js";
import pricingPageRoutes from "./routes/pricing-page.routes.js";
import pricingRulesRoutes from "./routes/pricing-rules.routes.js";
// Phase S1 (auth core) — human authentication endpoints.
import authRoutes from "./routes/auth.routes.js";
import mfaRoutes from "./routes/mfa.routes.js";
import oauthRoutes from './routes/oauth.routes.js';
import oauthGrantsRoutes from './routes/oauth-grants.routes.js';
import claudeControlRoutes from './routes/claude-control.routes.js';
import mcpRoutes from './routes/mcp.routes.js';
import teamRoutes from "./routes/team.routes.js";
// Phase S2 (RBAC engine) — the one global permission gate (shadow/enforce).
import { rbacHook } from "./lib/auth/rbac-hook.js";
// Phase S2 (RBAC engine) — field-level financial stripping (enforce mode).
import { financialFilterHook } from "./lib/auth/field-filter.js";
import { installPlainQuery } from "./lib/plain-query.js";
// Phase S2 (RBAC engine) — converge system roles on boot.
import { seedSystemRoles } from "./services/team-access.service.js";
import { closeQueue } from "./lib/queue.js";
import { closeBroker } from './lib/events/index.js';
import { logger } from "./utils/logger.js";
// EV.1 — outbox relay + cross-replica event fan-out.
import { startEventInfrastructure, stopEventInfrastructure } from "./workers/event-relay.worker.js";
// PH.3 — the read-only product graph at /graphql.
import { registerProductGraph } from "./graph/index.js";
import prisma from "./db.js";
import { registerCommandIdempotency } from './lib/command-idempotency.js';
import { endEventStreamsOnClose } from './lib/sse.js';
import { installStockPoolRefusalReplies } from './lib/stock-pool-refusal.js';
import { installServerBusyReplies } from './lib/server-busy.js';
import { installAdsSavesForReader } from './services/advertising/saves-for-reader.js';
import { markProcessReady } from './lib/runtime-status/process-snapshot.js';
import { startRuntimeStatusPublisher } from './services/runtime-status/publisher.service.js';

process.env.NEXUS_PROCESS_ROLE = 'api';
let stopRuntimeStatus: (() => Promise<void>) | undefined;



/**
 * Seed env-managed connections (Amazon today) into ChannelConnection.
 *
 * Until P2-2 ships per-account LWA OAuth, Amazon SP-API access lives
 * on `process.env.AMAZON_*` and `AWS_*`. The connection-layer audit
 * on 2026-05-06 (TECH_DEBT #45) noted that the synthetic Amazon row
 * was being computed at request time inside connections.routes.ts —
 * which made it impossible for other tables (e.g. VariantChannelListing)
 * to FK onto it. After H.2 we materialise the synthetic row in DB so
 * everything else can treat env-managed and oauth-managed connections
 * uniformly.
 *
 * Failure here MUST NOT crash the API. The connections endpoint has
 * a path that returns a "Misconfigured" Amazon card if the row is
 * missing/inactive, so a transient DB error during seed is degraded
 * but not fatal.
 */
async function seedEnvManagedConnections(): Promise<void> {
  try {
    const amazonConfigured = !!(
      process.env.AMAZON_LWA_CLIENT_ID &&
      process.env.AMAZON_LWA_CLIENT_SECRET &&
      process.env.AMAZON_REFRESH_TOKEN &&
      process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY &&
      process.env.AWS_ROLE_ARN
    );
    const sellerId =
      process.env.AMAZON_SELLER_ID ??
      process.env.AMAZON_MERCHANT_ID ??
      null;

    // findFirst+update-or-create rather than upsert because the
    // identifying tuple (channelType, managedBy) isn't a Prisma
    // @@unique. The H.2 partial unique on (channelType, marketplace)
    // WHERE isActive=true could fight a real OAuth Amazon row landing
    // later, so we do not let this seed step write isActive=true if
    // there's already an OAuth-managed Amazon row active.
    // A disconnected grant is still authoritative history. Recreating an env
    // account on restart would silently undo the operator's disconnect.
    const existingOauth = await prisma.channelConnection.findFirst({
      where: { channelType: "AMAZON", managedBy: "oauth" },
      select: { id: true },
    });
    if (existingOauth) {
      logger.info(
        "seedEnvManagedConnections: persisted Amazon authorization exists — skipping env synthesis",
        { existingId: existingOauth.id },
      );
      return;
    }

    // P6.6 — with the env token retired, do not synthesise a row that depends on it.
    // D1 = A puts the grant in the connection core; an env row created at boot is a
    // credential nothing can revoke, rotate or date.
    if (process.env.NEXUS_AMAZON_ENV_TOKEN === "off") {
      logger.info(
        "seedEnvManagedConnections: the environment refresh token is retired (NEXUS_AMAZON_ENV_TOKEN=off) — not synthesising an Amazon row",
      );
      return;
    }

    const existingEnv = await prisma.channelConnection.findFirst({
      where: { channelType: "AMAZON", managedBy: "env" },
      select: { id: true },
    });

    // CX.1 — no more `lastSyncStatus: "SUCCESS"` stamped at boot (audit S-honesty):
    // the row starts `unknown` and the heartbeat decides within a minute of boot.
    const data = {
      channelType: "AMAZON",
      marketplace: null,
      managedBy: "env",
      isActive: amazonConfigured,
      displayName: sellerId,
      region: "EU",
      authStatus: amazonConfigured ? "unknown" : "disconnected",
      lastSyncError: amazonConfigured
        ? null
        : "Amazon credentials not configured (AMAZON_LWA_* and AWS_* env vars required)",
    };

    if (existingEnv) {
      // CX.1 set `authStatus` here too, so every deploy reset a CONNECTED row to
      // 'unknown' and the page said "Not yet checked" about a connection the
      // heartbeat had verified minutes earlier. A process restart is not new
      // information about Amazon: the seed may say whether credentials are
      // CONFIGURED, but only a real call may say whether they WORK. On update it
      // therefore writes everything except the auth verdict — and still says
      // 'disconnected' when the credentials have gone, because that IS something
      // boot can know.
      const { authStatus, ...updatable } = data;
      await prisma.channelConnection.update({
        where: { id: existingEnv.id },
        data: amazonConfigured ? updatable : { ...updatable, authStatus },
      });
      logger.info("seedEnvManagedConnections: updated env-managed Amazon row", {
        id: existingEnv.id,
        isActive: amazonConfigured,
        sellerId,
      });
    } else {
      const created = await prisma.channelConnection.create({ data });
      logger.info("seedEnvManagedConnections: created env-managed Amazon row", {
        id: created.id,
        isActive: amazonConfigured,
        sellerId,
      });
    }
  } catch (err) {
    logger.error("seedEnvManagedConnections: failed (non-fatal)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// trustProxy: 1 by default — the API sits behind Railway's edge proxy (one hop), so
// without this req.ip is the proxy's address (identical for every client),
// which would collapse the per-IP login throttle into one shared bucket
// and record a useless IP on every audit/session row. `1` (not `true`)
// trusts exactly one hop so X-Forwarded-For cannot be spoofed to bypass
// the throttle. (Phase S1 auth core — review finding H2.)
// NEXUS_TRUST_PROXY overrides it (self-hosted behind cloudflared:
// `loopback,linklocal,uniquelocal`); unset = 1, see lib/trust-proxy.ts.
const app = Fastify({ logger: LOG_LINES, trustProxy: resolveTrustProxy(process.env[TRUST_PROXY_ENV]) });

// Phase S2 (RBAC engine) — record every registered route so the
// rbac-coverage check can prove deny-by-default: every route must resolve
// to a permission in the manifest. onRoute fires as each plugin registers.
export const REGISTERED_ROUTES: { method: string; url: string }[] = [];
app.addHook('onRoute', (r) => {
  const methods = Array.isArray(r.method) ? r.method : [r.method];
  for (const m of methods) REGISTERED_ROUTES.push({ method: String(m), url: r.url });
});
export { app };

// L.12.0 — request context. Every HTTP request runs the handler
// inside an AsyncLocalStorage scope keyed by Fastify's request.id
// (or an incoming x-request-id header). Deep service calls — most
// importantly recordApiCall — read the ID via getRequestId() and
// stamp it on every OutboundApiCallLog row, giving an operator
// the ability to ask "show me every channel API call this one
// order ingestion made".
app.addHook('onRequest', (request, reply, done) => {
  const id =
    typeof request.headers['x-request-id'] === 'string' &&
    request.headers['x-request-id'].length > 0
      ? request.headers['x-request-id']
      : request.id
  reply.header('x-request-id', id)
  // Bind the context for the lifetime of this request. The done()
  // callback completes inside the scope so async work the route
  // handler dispatches still sees it.
  runWithRequestId(id, 'http', () => done())
});

// Phase S1 (auth core) — security headers on every response (S0 finding
// F9). Conservative + safe for a JSON/file API: browsers ignore CSP on
// non-HTML responses, so downloads (PDF/CSV/ZIP) are unaffected, while
// any HTML error page is locked down. HSTS pins TLS; nosniff blocks MIME
// sniffing; frame denial blocks clickjacking.
/**
 * ACR.4.2 — routes that render an EMAIL for the operator to look at.
 *
 * These return our own generated HTML whose entire meaning is carried by inline `style`
 * attributes, and `default-src 'none'` blocks every one of them. Measured: the weekly-digest
 * preview served 101 inline styles and the browser applied zero, so the operator clicking
 * "Preview" saw an unstyled wall of text and would reasonably conclude the digest was broken.
 * The mail itself is fine — no CSP reaches an inbox — so the preview was lying about the
 * product, which is the one thing a preview must never do.
 *
 * `style-src 'unsafe-inline'` is added for these paths ONLY. Everything else stays denied:
 * no scripts, no images, no fonts, no connections, no framing. The payload is server-generated
 * from our own template with every interpolation escaped.
 */
app.addHook('onSend', (request, reply, payload, done) => {
  // DEV-ONLY instrumentation. Cross-origin Resource Timing reads back zeroed
  // without this, so a browser-side lane cannot measure what a request spent
  // where — it is what makes that question answerable at all.
  //
  // BOTH gates, and the env flag is not redundant with NODE_ENV: this API runs
  // in contexts where NODE_ENV is not reliably 'production' (a staging box, a
  // container with the var unset, a `railway run` shell). A missing variable
  // must produce "no header", never "header on production" — so enabling it is
  // the deliberate act, not disabling it.
  //
  //   run recipe: NEXUS_ENABLE_TIMING_ALLOW_ORIGIN=1 on the dev API only
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.NEXUS_ENABLE_TIMING_ALLOW_ORIGIN === '1'
  ) {
    reply.header('Timing-Allow-Origin', '*')
  }
  reply.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
  reply.header('X-Content-Type-Options', 'nosniff')
  reply.header('X-Frame-Options', 'DENY')
  reply.header('Referrer-Policy', 'no-referrer')
  // Set here rather than in the route: this hook runs AFTER the handler, so a header the
  // handler sets would be silently overwritten.
  reply.header('Content-Security-Policy', apiContentSecurityPolicy(request.url ?? '', reply, request.method))
  // A cached answer belongs to one business only (varyByWorkspace).
  reply.header('Vary', varyByWorkspace(reply.getHeader('Vary')))
  done(null, payload)
});

// Compress responses (gzip / brotli). Threshold 1KB so small payloads
// don't pay the compression cost. Critical for /products/bulk-fetch
// at 10k rows (5.4 MB JSON → ~1 MB on the wire).
app.register(compress, {
  global: true,
  threshold: 1024,
  encodings: ['gzip', 'deflate'],
});

// D.4: bulk CSV/XLSX upload. 50 MB cap matches the documented spec
// and prevents an obvious DoS vector. Single-file uploads only.
app.register(multipart, {
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 1,
  },
});

// NN.5 / OO.1 — global rate limit. Default applies to every route
// at a very generous 2000 req/min per IP so a power user with a
// busy bulk-ops grid (poll + autoload + schema fetch + write) never
// hits the cap during normal use. Hot endpoints (/products/bulk,
// AI generation, replicate) opt into stricter per-route caps via
// the route-level config option. Allow-list covers read endpoints
// the UI hits frequently so a fast catalog browsing session can't
// be locked out.
//
// Disable entirely with NEXUS_DISABLE_RATE_LIMIT=1 if a load
// pattern triggers false positives — preferable to losing work.
if (process.env.NEXUS_DISABLE_RATE_LIMIT !== '1') {
  app.register(rateLimit, {
    global: true,
    max: 2000,
    timeWindow: '1 minute',
    allowList: (req) => {
      const url = req.url ?? '';
      // Health checks + the read-heavy product listing endpoints
      // skip the global limiter entirely so an aggressive grid
      // never starves them.
      if (url === '/api/health') return true;
      if (url.startsWith('/api/products/bulk-fetch')) return true;
      if (url.startsWith('/api/inventory')) return true;
      if (url.startsWith('/api/catalog/products')) return true;
      if (url.startsWith('/api/marketplaces')) return true;
      if (url.startsWith('/api/pim/fields')) return true;
      return false;
    },
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      error: 'Too Many Requests',
      code: 'rate_limited',
      message: `Rate limit exceeded — try again in ${Math.ceil(ctx.ttl / 1000)}s`,
      retryAfter: Math.ceil(ctx.ttl / 1000),
    }),
  });
}

// Register CORS to allow cross-origin requests from frontend (Port 3000)
app.register(cors, {
  origin: [...ALLOWED_WEB_ORIGINS],
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT', 'OPTIONS'],
  credentials: true,
});

// Phase S1 (auth core) — cookie parsing/signing. Must register before
// any route reads request.cookies / writes reply.setCookie (the auth
// session + CSRF cookies). No global secret needed: session/CSRF tokens
// are opaque random values validated against the DB, not signed cookies.
app.register(cookie);

// Phase S2 (RBAC engine) — global permission gate. Added BEFORE the route
// plugins so Fastify applies it to every one of them. Deny-by-default via
// the route→permission manifest; runs in shadow mode (log-only) until S3
// flips NEXUS_RBAC_MODE=enforce. Registered as a preHandler so it sits
// after body parsing and can read cookies / short-circuit with a reply.
// Before everything reads the address: no zero byte, one search text.
installPlainQuery(app);
app.addHook('preHandler', workspaceHook);
app.addHook('preHandler', rbacHook);

// Phase S2 (RBAC engine) — strip restricted financial fields from every
// JSON response for callers without the matching financials.* permission.
// preSerialization runs on the raw object (so nested JSON blobs are covered
// too) and is a no-op in shadow mode. SSE + export writers bypass this and
// call filterFinancialPayload() directly (S2 follow-up).
app.addHook('preSerialization', financialFilterHook);
// The answer to a save of the ads, for a person who may change them and not see their money: no bid of now, no limit, also in a refusal.
installAdsSavesForReader(app);
// Shared stock by SKU (Owner D1, 2026-10-01): a rename or delete of a product that shares stock is refused by the
// database; reply 409 with its sentence ("… Disconnect it first …"). Every other error goes on to the default handler.
installStockPoolRefusalReplies(app);
// No free connection, or a transaction that waited too long: one sentence for people, in every answer.
installServerBusyReplies(app);
// Before the routes: open event streams end when shutdown starts (lib/sse.ts).
endEventStreamsOnClose(app);
// After the workspace and RBAC hooks (a replay is served only to callers they
// admit) and after the financial filter (a receipt stores the filtered response).
registerCommandIdempotency(app);

// HTTP routes — all queue references are lazy (see lib/queue.ts), so registering
// these does not open Redis connections. Workers/jobs remain disabled (Phase 2).
// Phase S1 (auth core) — auth endpoints declare full /api/auth/* paths
// inline, so register without a prefix. Protects only its own surface;
// the deny-by-default sweep over the rest of the API is S2.
app.register(authRoutes);
// Phase S5 — self-service TOTP 2FA (/api/auth/2fa/*).
app.register(mfaRoutes);
// MCP.5 — OAuth 2.1 for connecting Claude (/api/oauth/*). 404 unless NEXUS_MCP_ENABLED=1.
app.register(oauthRoutes);
// MCP.6 — Connected apps: a person's own Claude connections and a business's, and revoking them.
app.register(oauthGrantsRoutes, { prefix: '/api' });
// MCP full control C5 — how far Claude may go without a person in a business: levels, limits, Pause, the daily cap.
app.register(claudeControlRoutes, { prefix: '/api' });
// MCP.7 — the /mcp endpoint Claude connects to (+ its RFC 9728 document). 404 unless NEXUS_MCP_ENABLED=1.
app.register(mcpRoutes);
app.register(workspaceInvitationsRoutes);
// Phase S4 — Team & Access API (/api/team/*), gated by the RBAC manifest.
app.register(teamRoutes);
app.register(listingsRoutes);
app.register(inventoryRoutes, { prefix: '/api' });
app.register(aiRoutes);
app.register(adminRoutes);
app.register(recycleBinRoutes, { prefix: '/api' });
app.register(deletedRoutes, { prefix: '/api' });
app.register(companyRoutes, { prefix: '/api' });
// Settings › Mail: the mail service of a business, and the mailbox for its chats.
app.register(mailSettingsRoutes, { prefix: '/api' });
app.register(channelDeskRoutes, { prefix: '/api' });
app.register(changeHistoryRoutes, { prefix: '/api' });
app.register(monitoringRoutes);
app.register(shopifyWebhookRoutes);
// P2.5 — Etsy's receiver. There was no Etsy webhook route at all, and the only Etsy
// order code in the repository has no call site, so no Etsy order has ever entered
// Nexus by any path. Etsy configures webhooks in its portal, not by API, so nothing
// arrives until the Owner points it here and sets ETSY_WEBHOOK_SIGNING_SECRET.
app.register(etsyWebhookRoutes);
// Meta ads step 30 — Meta's webhook receiver (/webhooks/meta/<app id>): signature on the raw bytes with the business's
// own app secret, then the inbound ledger. Nothing arrives until the Owner subscribes the app (set-meta-webhooks).
app.register(metaWebhookRoutes);
// Messages — WhatsApp: Meta tells us each message at an address of its own.
app.register(whatsAppWebhookRoutes);
app.register(estyRoutes);
app.register(syncRoutes, { prefix: '/api' });
app.register(ebayAuthRoutes);
app.register(ebayRoutes);
app.register(ebayOrdersRoutes);
app.register(catalogRoutes, { prefix: '/api/catalog' });
// PH.3 — mercurius at /graphql. Registered with the routes so it sits inside
// the same global hooks: the rbac preHandler gates it, and the financial
// preSerialization filter strips restricted fields from its replies.
registerProductGraph(app);
app.register(catalogOrganizeRoutes, { prefix: '/api/catalog' });
app.register(productsTabsRoutes, { prefix: '/api' });
app.register(productsReadLiveRoutes, { prefix: '/api' });
app.register(productsPapersRoutes, { prefix: '/api' });
// S.0 / C-2 — listing-health.routes declares full /api/catalog/... paths
// internally, so register without a prefix. See DEVELOPMENT.md "Health
// endpoint conventions" for why /api/listings/health and
// /api/catalog/:productId/listing-health coexist as distinct concepts.
app.register(listingHealthRoutes);
app.register(fieldLinksRoutes);
app.register(outboundRoutes);
app.register(matrixRoutes);
app.register(fbaMarketSettingsRoutes, { prefix: '/api' }); // FBA v3 FB-10 — per-market FBA settings: /api/fba/inbound/settings/markets*
app.register(fbaInboundV2Routes, { prefix: '/api' });
app.register(fbaSendRoutes, { prefix: '/api' }); // Step 4 — Send to FBA from the Matrix: /api/fba/inbound/send-draft, /plans…, /shipments/:id/…
app.register(fbaAutomationRoutes, { prefix: '/api' }); // Visual pass B5c — FBA automation: /api/fba/inbound/automation/* + /api/fba/inbound/settings
app.register(fbaBoxSizesRoutes, { prefix: '/api' }); // FBA v3 FW-29 — the business's own box sizes: /api/fba/box-sizes*
app.register(fbaCasePacksRoutes, { prefix: '/api' }); // FBA v3 FB-9 — case-pack templates + the carton/pallet plan: /api/fba/case-packs*
app.register(fbaProofRoutes, { prefix: '/api' }); // FBA v3 FB-14 — the proof store: /api/fba/inbound/plans/:planId/proof, /api/fba/inbound/proof/:id
app.register(fbaLabelsRoutes, { prefix: '/api' }); // FBA v3 FB-16 — the label run: /api/fba/inbound/plans/:planId/labels, …/labels/pdf
app.register(fbaClaimsRoutes, { prefix: '/api' }); // FBA v3 FB-19 — receiving reconcile + claim draft: /api/fba/inbound/shipments/:id/reconcile|claim, /api/fba/inbound/claims/:id(/file|/resolve)
app.register(fbaRemovalsRoutes, { prefix: '/api' }); // Outbound › Removals, read only: /api/fulfillment/fba/removals, …/parcels/:id/expect
app.register(fbaStockRoutes, { prefix: '/api' }); // Stock › Amazon FBA: /api/stock/fba-read (ask Amazon now), /api/stock/fba-compare (FBA vs Nexus)
app.register(fbaPackingRoutes, { prefix: '/api' }); // FBA v3 FB-15 — the packing station: /api/fba/inbound/plans/:planId/boxes…, …/packing/send, …/packing/preview
app.register(sendcloudWebhookRoutes);
app.register(ordersRoutes);
app.register(ordersDeskRoutes, { prefix: '/api' });
app.register(buyersRoutes, { prefix: '/api' });
app.register(todayRoutes, { prefix: '/api' });
app.register(orderBuyerMessagesRoutes, { prefix: '/api' }); // Outbound v2 — Contact buyer saves a DRAFT (never sends)
app.register(customersRoutes);
app.register(catalogSafeRoutes, { prefix: '/api/catalog' });
app.register(healthRoutes, { prefix: '/api' });
app.register(amazonRoutes, { prefix: '/api/amazon' });
app.register(amazonFlatFileRoutes, { prefix: '/api' });
app.register(amazonCockpitPublishRoutes, { prefix: '/api' });
app.register(amazonPreflightRoutes, { prefix: '/api' });
app.register(cockpitTelemetryRoutes, { prefix: '/api' });
app.register(ebayFlatFileRoutes, { prefix: '/api' });
app.register(ebayDescriptionThemesRoutes, { prefix: '/api' }); // ED — dynamic description themes
app.register(ebayDescriptionPushRoutes, { prefix: '/api' }); // ED v2 P4a — description-only push (both lanes) + parity read-back
app.register(ebayCockpitRoutes, { prefix: '/api' });
app.register(ebayVolumePricingRoutes, { prefix: '/api' });
app.register(flatFilePullHistoryRoutes, { prefix: '/api' });
app.register(flatFileUnifiedRoutes, { prefix: '/api' });
app.register(flatFileImportRoutes, { prefix: '/api' }); // FF2.8b
app.register(marketplacesRoutes, { prefix: '/api' });
app.register(fulfillmentRoutes, { prefix: '/api' });
app.register(buyingRoutes, { prefix: '/api' }); // /api/fulfillment/purchase-orders/board, /:id/window … and /api/fulfillment/suppliers/board
app.register(inboundFilesRoutes, { prefix: '/api' }); // /api/fulfillment/inbound/:id/attachments/upload and /:fileId
app.register(outboundParcelsRoutes, { prefix: '/api' }); // /api/fulfillment/shipments/{rules-rerun,:id/mark-delivered}, /outbound/orders/:id/rate
app.register(replenishmentRulesRoutes, { prefix: '/api' }); // ISR v2 RP-2 — /api/fulfillment/replenishment/rules (reorder settings)
app.register(replenishmentEventsRoutes, { prefix: '/api' });
app.register(replenishmentScenariosRoutes, { prefix: '/api' });
app.register(supplyRoutes, { prefix: '/api' }); // FBA v3 FB-3 — /api/fulfillment/supply (kill switch NEXUS_DISABLE_SUPPLY_STATUS)
// Outbound T10 — Tracking to channels (list, retry, send missing; the paced job sends).
app.register(trackingUploadsRoutes, { prefix: '/api' });
// Outbound v2 visual pass (B1) — pipeline strip + today bar counts.
app.register(outboundOverviewRoutes, { prefix: '/api' });
// Outbound T13 — ship-by backfill for open orders (the Owner runs it; dry run first).
app.register(shipByBackfillRoutes, { prefix: '/api' });
app.register(returnsRoutes, { prefix: '/api' });
app.register(returnsDeskRoutes, { prefix: '/api' });
app.register(stockRoutes, { prefix: '/api' });
app.register(stockCasesRoutes, { prefix: '/api' }); // Step 3 — PUT /api/stock/case-packs (case size, dims, FBA prep/label owner)
app.register(stockHoldsRoutes, { prefix: '/api' }); // Stock W2-1 — POST /api/stock/holds, /holds/:id/release, /holds/:id/write-off (non-sellable holds)
app.register(stockNavRoutes, { prefix: '/api' }); // ISR v2 SK-2b — GET /api/stock/nav-counts (the Stock menu's badges in one read)
app.register(stockTransfersRoutes, { prefix: '/api' }); // Stock W2-3 — /api/stock/transfer-orders (draft → ready → in transit → received / closed, cancelled)
app.register(replenishmentHealthRoutes, { prefix: '/api' }); // ISR v2 RP-5a — GET /api/fulfillment/replenishment/health (the 11 jobs)
app.register(replenishmentFlowRoutes, { prefix: '/api' }); // ISR v2 RE-1 — GET /api/fulfillment/replenishment/flow (the buying-flow strip + menu counts)
app.register(replenishmentPlanRoutes, { prefix: '/api' }); // /api/fulfillment/replenishment/{year-plan,buying-budget,scenarios/:id/ask}
app.register(replenishmentRestoreRoutes, { prefix: '/api' }); // ISR v2 R — POST …/recommendations/restore (bring a dismissed suggestion back)
app.register(pickBatchesRoutes, { prefix: '/api' }); // Outbound B1 — /api/fulfillment/pick-batches (create, assign, picked, take out, cancel)
app.register(supplierAutoPoRoutes, { prefix: '/api' }); // ISR v2 RP-3a — PATCH /api/fulfillment/suppliers/:id/auto-po (opt-in + ceilings; the switch stays env-only)
app.register(brandSettingsRoutes, { prefix: '/api' });
app.register(settingsAuditRoutes, { prefix: '/api' });
app.register(profileRoutes, { prefix: '/api' });
app.register(workspacesRoutes, { prefix: '/api' });
app.register(settingsWebhooksRoutes, { prefix: '/api' });
app.register(supplyAlertsRoutes, { prefix: '/api' }); // FBA v3 FB-6 — /api/settings/notifications/supply-alerts* + /api/notifications/supply/snoozes*
app.register(settingsPrivacyRoutes, { prefix: '/api' });
app.register(pricingRoutes, { prefix: '/api' });
app.register(pricingPageRoutes, { prefix: '/api' });
app.register(calendarRoutes, { prefix: '/api' });
app.register(pricingRulesRoutes, { prefix: '/api' });
app.register(marketingRoutes, { prefix: '/api' });
app.register(marketingOsRoutes, { prefix: '/api' });
app.register(ebayAdsRoutes, { prefix: '/api' }); // E3 eBay ads console (reads)
app.register(googleAccountsRoutes, { prefix: '/api' }); // Google Ads step 1a: the connection's account choice (C1–C3)
app.register(metaConnectionRoutes, { prefix: '/api' }); // Meta ads step 1: the Meta connection (system-user token) and its asset choice (C1–C3)
app.register(metaAdsReadRoutes, { prefix: '/api' }); // Meta ads step 2: Ads › Meta reads + read now (read only)
app.register(googleAdsReadRoutes, { prefix: '/api' }); // Google Ads step 1a: R1–R4 + read now (read only)
app.register(advertisingRoutes, { prefix: '/api' });
// R16 — a person's per-business engine switch, from the Control Room lever drawer.
app.register(automationSwitchRoutes, { prefix: '/api' });
app.register(advertisingStrategyRoutes, { prefix: '/api' });
app.register(advertisingPlaybookRoutes, { prefix: '/api' });
app.register(advertisingBrainRoutes, { prefix: '/api' }); // ads brain page A1 — the brain's read views (same code as Claude's ads-brain / bid-brain)
app.register(advertisingBidRulesRoutes, { prefix: '/api' }); // Bid page — bid rules with their honest mode, history, preview of an unsaved rule, archive
app.register(advertisingRankShareRoutes, { prefix: '/api' }); // Rank & share — twelve weeks, one search, the markets, words for a list, the numbers of its rules
app.register(advertisingHarvestRoutes, { prefix: '/api' }); // Keyword Harvest page — the one harvest engine: candidates, destinations, preview, apply (one approval), skip, history, undo, rules, sources
app.register(advertisingBidsRoutes, { prefix: '/api' }); // Bid page — every bid with its one owner (GET /advertising/bids)
app.register(advertisingWasteRoutes, { prefix: '/api' }); // Negative Targeting page — /advertising/waste (reads, writes through the MCP tools, rules)
app.register(advertisingBidModeRoutes, { prefix: '/api' }); // Bid page — one keyword's Auto / Manual (POST /advertising/bids/:targetId/mode)
app.register(advertisingPlacesRoutes, { prefix: '/api' }); // Every ads page — the places (a channel in a market) and the numbers of any choice of them
app.register(advertisingPlacePicksRoutes, { prefix: '/api' }); // Every ads page — a person's own quick picks of the bar "Where"
app.register(advertisingMakersRoutes, { prefix: '/api' }); // New campaign — a person's drafts, and what was started before with every maker
app.register(advertisingTopBarRoutes, { prefix: '/api' }); // Every ads page — the bar on top: is Nexus on, changes today, alerts, questions, what did not arrive
app.register(advertisingHourlyPlansRoutes, { prefix: '/api' }); // Hourly bids — the list in one read, what an unsaved plan would do, a plan's versions
app.register(advertisingPressRoutes, { prefix: '/api' }); // Ad Manager — many changes as one press, stopped as one
app.register(advertisingCalendarRoutes, { prefix: '/api' }); // Calendar — sale days, plans with a date, goods, and what clashes
app.register(advertisingProductsRoutes, { prefix: '/api' }); // Products — stage, one piece, stock by size, next step
app.register(advertisingWorksRoutes, { prefix: '/api' }); // What works — did the changes of Nexus help, and put back what did not
app.register(advertisingRoomRoutes, { prefix: '/api' }); // Control room — every helper of both shops in one list
app.register(advertisingTodayRoutes, { prefix: '/api' }); // Suggestions, Alerts & health, Change log — both shops in one shape
app.register(advertisingInsightRoutes, { prefix: '/api' }); // Analytics: the market of Amazon, and our campaigns against each other
app.register(advertisingSettingsRoutes, { prefix: '/api' }); // Ads settings: the limits in one table, and what is not the same at the shops
app.register(advertisingOneRoutes, { prefix: '/api' }); // one campaign, one ad group, one portfolio
app.register(advertisingManagerRoutes, { prefix: '/api' }); // Ad Manager — its lists: products, portfolios, campaigns, ad groups, keywords, searches, ads
app.register(advertisingRuleMakerRoutes, { prefix: '/api' }); // New rule / Change a rule — the places it can be given, and the test of a rule that is not saved
app.register(advertisingOverviewRoutes, { prefix: '/api' }); // Overview — today by the hour, winners and losers, profit by day, what is not set up yet, one product, the file
app.register(advertisingMoneyPagesRoutes, { prefix: '/api' }); // Budgets and Placements — each page in one read, the rules of both, many campaigns in one request
app.register(advertisingTaxSwitchRoutes, { prefix: '/api' }); // Ads settings — take the sales tax out of what a sale leaves for ads: the two switches, and what they change
app.register(advertisingIntelRoutes, { prefix: '/api' });
app.register(keywordActionsRoutes, { prefix: '/api' });
app.register(advertisingAiRoutes, { prefix: '/api' }); // AIAD — AI Advertising goal wiring
app.register(amazonAdsAuthRoutes, { prefix: '/api' });
app.register(reviewsRoutes, { prefix: '/api' });
app.register(reviewsAreaRoutes, { prefix: '/api' }); // Reviews area — the Overview's reads: /reviews/area/overview, /reviews/area/needs-you
app.register(reviewShopChannelsRoutes, { prefix: '/api' }); // Reviews › Etsy and Shopify pages, the store's review app connection (PR I)
app.register(brandBrainRoutes, { prefix: '/api' });
app.register(feedTransformRoutes, { prefix: '/api/feed-transform' });
app.register(feedExportRoutes, { prefix: '/api/feed-export' });
app.register(analyticsRoutes, { prefix: '/api' });
app.register(insightsRoutes, { prefix: '/api' });
app.register(insightsTabsRoutes, { prefix: '/api' });
app.register(customerSegmentsRoutes, { prefix: '/api' });
app.register(ordersRoutingRoutes, { prefix: '/api' });
app.register(productsRoutes, { prefix: '/api' });
app.register(productCreateRoutes, { prefix: '/api' }); // the Products page's "New product" dialog: one DRAFT product
app.register(productsBulkSaveRoutes, { prefix: '/api' }); // one sheet operation (fill, paste, undo) = one request, one transaction
app.register(listingRecoveryRoutes, { prefix: '/api' });
app.register(familiesRoutes, { prefix: '/api' });
app.register(attributesRoutes, { prefix: '/api' });
app.register(workflowsRoutes, { prefix: '/api' });
app.register(productWorkflowRoutes, { prefix: '/api' });
app.register(productChannelDataRoutes, { prefix: '/api' });
app.register(assetsRoutes, { prefix: '/api' });
app.register(contentAplusRoutes, { prefix: '/api' });
app.register(contentMovedRoutes, { prefix: '/api' });
app.register(contentLibraryRoutes, { prefix: '/api' });
app.register(contentBrandRoutes, { prefix: '/api' });
app.register(brandKitRoutes, { prefix: '/api' });
app.register(marketingAutomationRoutes, { prefix: '/api' });
app.register(channelPublishRoutes, { prefix: '/api' });
app.register(cloudinaryWebhookRoutes, { prefix: '/api' });
app.register(repricingRulesRoutes, { prefix: '/api' });
app.register(categoriesRoutes, { prefix: '/api' });
app.register(pimCategoriesRoutes, { prefix: '/api' });
app.register(taxonomyRoutes, { prefix: '/api' });
app.register(listingWizardRoutes, { prefix: '/api' });
app.register(wizardTemplateRoutes, { prefix: '/api' });
app.register(gtinExemptionRoutes, { prefix: '/api' });
app.register(listingContentRoutes, { prefix: '/api' });
app.register(terminologyRoutes, { prefix: '/api' });
app.register(bulkOperationsRoutes, { prefix: '/api' });
app.register(bulkActionTemplateRoutes, { prefix: '/api' });
app.register(scheduledBulkActionRoutes, { prefix: '/api' });
app.register(bulkAutomationRulesRoutes, { prefix: '/api' });
app.register(listingAutomationRulesRoutes, { prefix: '/api' });
app.register(bulkAutomationApprovalsRoutes, { prefix: '/api' });
app.register(importWizardRoutes, { prefix: '/api' });
app.register(scheduledImportsRoutes, { prefix: '/api' });
app.register(scheduledImagePublishesRoutes, { prefix: '/api' });
app.register(bulkImagePublishRoutes, { prefix: '/api' });
app.register(exportWizardRoutes, { prefix: '/api' });
app.register(scheduledExportsRoutes, { prefix: '/api' });
app.register(dashboardRoutes, { prefix: '/api' });
app.register(outboundQueueRoutes, { prefix: '' });
app.register(pimRoutes, { prefix: '/api' });
app.register(pimGlobalRoutes, { prefix: '/api' });
// MS.1/MS.2 — the master sheet's reads (docs/2026-08-29-master-sheet-design.md).
app.register(productsSheetRoutes, { prefix: '/api' });
// PES.5 — the Product Edit Studio's reads. Under /api/products, so the RBAC
// prefix rule maps GET->products:view and writes->products:edit automatically.
app.register(productStudioRoutes, { prefix: '/api' });
// Sheet publish parity, step 4 — the publish history: /api/publications (products.view; the exact request is products.publish).
app.register(publicationHistoryRoutes, { prefix: '/api' });
// Sheet publish parity, step 5 — one family to several destinations in one action: /api/publication-batches (products.publish).
app.register(publicationBatchRoutes, { prefix: '/api' });
// Publish on a day: plans of a person that go out at their hour (jobs/planned-publish.job.ts): /api/publish-plans.
app.register(publishPlansRoutes, { prefix: '/api' });
// Sheet publish parity, step 7 — the Status column: /api/products/:id/listing-actions (state: products.view; pause/resume/relist: products.publish; end: products.delete).
app.register(listingActionRoutes, { prefix: '/api' });
// Delete rows from the product sheet (Owner 2026-10-06): /api/products/:id/sheet-rows/{delete/preview,delete/run,restore} (preview: products.view; run, restore: products.delete).
app.register(sheetDeleteRowsRoutes, { prefix: '/api' });
// Item ID control (step I1) — the sheet's eBay Item ID cell: /api/listings/:id/channel-id/{check,link,unlink} (listings.recover).
app.register(channelIdRoutes, { prefix: '/api' });
// Build shape v2 — the waiting Action and Status values: /api/products/:id/studio/publish-actions (read: products.view; every value, Delete and Ended included: products.publish).
app.register(publishActionRoutes, { prefix: '/api' });
// PE — GET /api/products/:id/live-read: what the channel holds right now (read only; products:view by the prefix rule).
app.register(liveReadRoutes, { prefix: '/api' });
// MX.1 — the Matrix page's read, write door, verbs and revert (explicit manifest entry, most-specific-first).
app.register(studioMatrixRoutes, { prefix: '/api' });
app.register(catalogTransferRoutes, { prefix: '/api' });
// PSIE — the product sheet's Export and Import (one engine, two buttons).
app.register(sheetTransferRoutes, { prefix: '/api' });
app.register(pimMappingRoutes, { prefix: '/api' });
app.register(channelMappingRoutes, { prefix: '/api' }); // PES.6 — global mapping engine
app.register(cellFormulaRoutes, { prefix: '/api' }); // PES.6 wave-4 — cell formulas + master rules
app.register(valueMapRoutes, { prefix: '/api' });
app.register(mappingPropagationRoutes, { prefix: '/api' });
app.register(auditLogRoutes, { prefix: '/api' });
app.register(syncLogsRoutes, { prefix: '/api' });
app.register(listingsSyndicationRoutes, { prefix: '/api' });
app.register(productsCatalogRoutes, { prefix: '/api' });
app.register(productsDeletedRoutes, { prefix: '/api' });
app.register(delistCascadeRoutes, { prefix: '/api' });
app.register(productsSearchRoutes, { prefix: '/api' });
app.register(productsAiRoutes, { prefix: '/api' });
// PES.8 — generation resolves to ai:run via pfx('/api/ai/'); draft review/approve
// resolves to products:view/products:edit via pfx('/api/products').
app.register(productEnrichmentAiRoutes, { prefix: '/api' });
app.register(productAiDraftRoutes, { prefix: '/api' });
app.register(productsImagesRoutes, { prefix: '/api' });
app.register(listingImagesRoutes, { prefix: '/api' });
app.register(amazonImagesRoutes, { prefix: '/api' });
app.register(imagesWorkspaceRoutes, { prefix: '/api' });
app.register(channelImagePublishRoutes, { prefix: '/api' });
app.register(productTranslationsRoutes, { prefix: '/api' });
app.register(productRelationsRoutes, { prefix: '/api' });
app.register(productCertificatesRoutes, { prefix: '/api' });
app.register(productImagesCrudRoutes, { prefix: '/api' });
app.register(productSeoRoutes, { prefix: '/api' });
app.register(workflowAssignmentsRoutes, { prefix: '/api' });
app.register(forecastRoutes, { prefix: '/api' });
app.register(aiUsageRoutes, { prefix: '/api' });
app.register(agentRoutes, { prefix: '/api' });
app.register(agentFleetRoutes, { prefix: '/api' });
app.register(agentFleetTimelineRoutes, { prefix: '/api' });
app.register(agentFleetWorkflowRoutes, { prefix: '/api' });
app.register(agentFleetWorkerRoutes, { prefix: '/api' });
app.register(agentFleetApprovalRoutes, { prefix: '/api' });
app.register(approvalQueueRoutes, { prefix: '/api' });
app.register(agentFleetAssignmentRoutes, { prefix: '/api' });
app.register(agentFleetMapRoutes, { prefix: '/api' });
app.register(amazonReportsRoutes, { prefix: '/api' });
app.register(amazonEconomicsRoutes, { prefix: '/api' });
app.register(productCostsRoutes, { prefix: '/api' });
app.register(savedViewAlertsRoutes, { prefix: '/api' });
// savedViewsRoutes register removed — see import comment above.
// /api/saved-views{,/...} is owned by products-catalog.routes.ts.
app.register(notificationsRoutes, { prefix: '/api' });
// Messages — the chats with buyers of every channel (services/messages/), their accounts and settings, saved answers,
// automatic messages, and the door for incoming mails.
app.register(messagesRoutes, { prefix: '/api' });
app.register(messageSourcesRoutes, { prefix: '/api' });
app.register(messageWaysRoutes, { prefix: '/api' });
app.register(messageTemplatesRoutes, { prefix: '/api' });
app.register(messageAutomationRoutes, { prefix: '/api' });
app.register(mailInboundRoutes, { prefix: '/api' });
app.register(inboxRoutes, { prefix: '/api' });
app.register(ordersReviewsRoutes, { prefix: '/api' });
app.register(reviewInsertsRoutes, { prefix: '/api' });
app.register(reviewSendWindowsRoutes, { prefix: '/api' });
app.register(connectionsRoutes, { prefix: '/api' });
app.register(accountsRoutes, { prefix: '/api' });
// AE.2 — assortments and assortment shares between business profiles.
app.register(assortmentsRoutes, { prefix: '/api' });
// Shared stock between business profiles (plan 2026-09-19): the profile switch and the product switch.
app.register(stockPoolRoutes, { prefix: '/api' });
app.register(cxConnectRoutes, { prefix: '/api' });
app.register(cxConnectionsRoutes, { prefix: '/api' });
app.register(reconciliationRoutes, { prefix: '/api' });
// IS.2 — real-time cross-channel inventory sync routes
app.register(amazonNotificationsRoutes, { prefix: '/api' });
app.register(ebayNotificationRoutes, { prefix: '/api' });
app.register(amazonOrders2026ProbeRoutes, { prefix: '/api' });
app.register(connectionDependentsRoutes, { prefix: '/api' });
app.register(amazonListingAsinRoutes, { prefix: '/api' });
// Shopify orders shadow report — read-only counts before order ingest (NEXUS_ENABLE_SHOPIFY_SHADOW_REPORT=1).
app.register(shopifyShadowReportRoutes, { prefix: '/api' });
// Shopify order import per account — its start date (T0) and the order webhooks (NEXUS_ENABLE_SHOPIFY_ORDER_INGEST=1).
app.register(shopifyOrderImportRoutes, { prefix: '/api' });
// Shopify marketing consent (2026-10-26) — a person's one-time backfill of buyers' e-mail consent (hashed), per account.
app.register(shopifyMarketingConsentRoutes, { prefix: '/api' });
// RT.1 — unified push-health endpoint feeds the PushHealthChip on
// /orders + /insights/live.
app.register(pushHealthRoutes, { prefix: '/api' });
// RT.3 — push-latency dashboard (p50/p95/p99 + histogram per source).
app.register(pushLatencyRoutes, { prefix: '/api' });
// Phase 0 — outbound push-latency dashboard (complement to RT.3).
app.register(outboundLatencyRoutes, { prefix: '/api' });
// Phase 0 — consolidated inventory-sync diagnostics.
app.register(inventorySyncDiagnosticsRoutes, { prefix: '/api' });
app.register(syncControlRoutes, { prefix: '/api' });
// Phase 6 Task 2 — control-tower aggregation + delta-preview.
app.register(controlTowerRoutes, { prefix: '/api' });
// RT.11 — Shopify webhook registration helper. POST /api/admin/
// setup-shopify-webhooks registers every topic our handlers
// listen for so push delivery is no longer a manual partner-dashboard
// step.
// L.0d — BullMQ admin endpoints. Routes declare full /api/monitoring/...
// paths inline, so register without a prefix. Coexists with
// monitoringRoutes (which uses /monitoring/* without /api/).
app.register(jobMonitorRoutes);

const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;

async function start() {
  try {
    // ── Bind host ────────────────────────────────────────────────
    // Default is UNCHANGED ('0.0.0.0'), so every deployed environment binds
    // exactly as before. The override exists for local browser verification:
    // `localhost` resolves to ::1 (IPv6) BEFORE 127.0.0.1 on macOS, and Chrome
    // honours that order, so it reaches for ::1 where an IPv4-only bind is not
    // listening. Measured here: with host '0.0.0.0' a direct IPv6 request to ::1
    // gets ECONNREFUSED; with '::' it gets HTTP 200. curl and node fall back to
    // IPv4 silently, so in-process probes and curl checks all passed — while
    // Chrome stalled rather than falling back (PES.3 measured the hang in-page),
    // which is what timed out every browser pass and the grid:conformance
    // networkidle gate.
    //
    // `NEXUS_API_HOST=::` binds dual-stack so both families answer.
    const host = process.env.NEXUS_API_HOST ?? '0.0.0.0';
    await app.listen({
      port: port,
      host,
    });

    // Report the host actually bound, not the default — a log line that says
    // 0.0.0.0 while listening on :: is the kind of small lie that costs an hour.
    app.log.info(`API server listening at http://${host}:${port}`);

    // ── Seed env-managed ChannelConnection rows (H.2 Phase 2) ──────
    // Amazon SP-API today is single-tenant via process.env.AMAZON_*
    // and AWS_*. Until P2-2 ships per-account LWA OAuth, we keep the
    // synthetic representation in ChannelConnection so the rest of
    // the codebase can FK to it and the connections endpoint can
    // read uniformly. Idempotent: upsert keyed on (channelType,
    // managedBy='env').
    await legacyIngress(() => seedEnvManagedConnections());
    // CX.1 — our per-channel app credentials become rows (once), so connection rows never carry them.
    await seedChannelApps().catch((err) =>
      logger.error("seedChannelApps failed (non-fatal)", { error: err instanceof Error ? err.message : String(err) }),
    );

    // Phase S2 (RBAC engine) — converge the six system roles to the
    // registry on every boot (idempotent, prod-safe). Runs here (post-
    // listen) so a DB blip never blocks HTTP startup. No version bump —
    // that's the manual seed-roles script — to avoid re-resolving every
    // user's permissions on each deploy.
    try {
      await seedSystemRoles();
    } catch (err) {
      logger.warn('seedSystemRoles failed on boot (non-fatal; retry via script)', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // IM.3.2 — close any stock-import job left in APPLYING by a restart
    // mid-apply. Committed chunks are durable; the row finalizes as PARTIAL
    // with an honest summary. Fire-and-forget: never blocks startup.
    void import('./services/stock-import.service.js')
      .then((m) => m.recoverStuckImportJobs())
      .catch((err) => {
        logger.warn('stock-import stuck-job sweep failed on boot (non-fatal)', {
          error: err instanceof Error ? err.message : String(err),
        });
      });

    // Every HTTP replica needs broadcast intake; relay/consumers run in worker.
    void startEventInfrastructure({ relay: false, intake: true, watchdog: false }).catch(error => {
      logger.error('API event intake failed', { error: String(error) });
    });


    // Every process publishes a runtime heartbeat (lib/runtime-status); the API's carries its own publish
    // circuits and applies circuit resets requested from any replica.
    stopRuntimeStatus = startRuntimeStatusPublisher();
    markProcessReady();

    logger.info('✅ API server initialized', {
      processRole: 'api',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    app.log.error(error);
    logger.error('❌ Failed to start API', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  }
}

// Skip listening / cron + queue startup when the module is imported purely
// to enumerate routes (rbac-coverage check).
if (!process.env.RBAC_COVERAGE) start();

// Stop accepting HTTP and close fan-out before releasing shared connections.
let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 30_000);
  deadline.unref();
  try {
    await app.close();
    await stopRuntimeStatus?.();
    await stopEventInfrastructure();
    await closeBroker();
    await closeQueue();
    await prisma.$disconnect();
    process.exit(0);
  } catch (error) { logger.error('API shutdown failed', { error: String(error) }); process.exit(1); }
});
