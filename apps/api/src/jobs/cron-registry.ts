/**
 * L.14.0 — Cron registry.
 *
 * Maps the jobName passed to recordCronRun() (the same string the
 * /sync-logs hub displays) to the per-tick async function. Powers
 * manual triggers from the hub's cron status panel:
 *
 *   POST /api/sync-logs/cron/<jobName>/trigger
 *
 * The endpoint wraps the lookup in recordCronRun(triggeredBy='manual')
 * so the manual run shows up in CronRun alongside its automatic
 * siblings. Operators get a unified history.
 *
 * Why explicit registry rather than dynamic discovery: cron jobs have
 * heterogeneous export shapes (named exports, re-exports, multiple
 * ticks per file). A typed map is the only way to keep this
 * compile-time-safe while still hitting every job.
 */

import { runOrdersPoll as runAmazonOrdersPoll } from './amazon-orders-sync.job.js'
import { runIdentityChannelSweepOnce } from './identity-channel-sweep.job.js'
import { runZeroTotalsBackfill as runAmazonZeroTotalsBackfill } from './amazon-zero-totals-backfill.job.js'
import { runSalesDriftDetector } from './sales-drift-detector.job.js'
import { runAmazonOrderItemsRetry } from './amazon-order-items-retry.job.js'
import { runFinancialSync as runAmazonFinancialSync } from './amazon-financial-sync.job.js'
import { runEbayFinancialSync } from './ebay-financial-sync.job.js'
import { syncEbayAdsEntities } from '../services/marketing/ebay-ads-entity-sync.service.js'
import { discoverEbayListings } from '../services/marketing/ebay-listing-index.service.js'
import { scheduleEbayReportTasks, pollAndIngestEbayReports } from '../services/marketing/ebay-ads-reports.service.js'
import { rebuildEbayListingEconomics } from '../services/ads-core/ebay-margin.js'
import { evaluateEbayAdsRules, runAnomalyGuard, generateWeeklyDigest } from '../services/marketing/ebay-ads-automation.service.js'
import { runInventorySweep as runAmazonInventorySweep } from './amazon-inventory-sync.job.js'
import { runOrdersPoll as runEbayOrdersPoll } from './ebay-orders-sync.job.js'
import { runHeartbeatSweep as runCxHeartbeat } from './cx-heartbeat.job.js'
import { runAmazonSecretRotationTick } from './amazon-secret-rotation.job.js'
import { runCredentialsBackfill, runCredentialsRestore } from './cx1-credentials-backfill.job.js'
import { runAdsCredentialAdopt } from './cx3a-ads-credentials.job.js'
import { runAdsDecisionsReseed } from './cx3b-ads-decisions-reseed.job.js'
import { runAdsRegionReconcile } from './p45b-ads-region-reconcile.job.js'
import { runEtsyContentRefresh } from './etsy-content-refresh.job.js'
import { runEtsyReceiptsPoll } from './etsy-receipts-poll.job.js'
import { runAdsCredentialsArchive, runAdsCredentialsRestore } from './cx3b-ads-credentials-archive.job.js'
import { runCredentialsRotate, runCredentialsStatus, runCredentialsPreflight } from './cx-credentials-rotate.job.js'
import { runSyncDriftDetection } from './sync-drift-detection.job.js'
import { runStockPushHeal } from './stock-push-heal.job.js'
import { runAutoPoCronOnce } from './auto-po-replenishment.job.js'
import { runReplenishmentRecomputeOnce } from './replenishment-recompute.job.js'
import { runSalesAggregateRefreshOnce } from './sales-aggregate-refresh.job.js'
import { runLotExpiryAlertOnce } from './lot-expiry-alert.job.js'
import { runYesterdayIngest as runSalesReportIngest } from './sales-report-ingest.job.js'
import { runForecastTick } from './forecast.job.js'
import { runForecastAccuracyCronOnce } from './forecast-accuracy.job.js'
import { runMCFStatusSyncOnce } from './amazon-mcf-status.job.js'
import { runFbaRestockCronOnce } from './fba-restock-ingestion.job.js'
import { runFbaPanEuSyncOnce } from './fba-pan-eu-sync.job.js'
import { runFbaStatusPoll } from './fba-status-poll.job.js'
import { runPollSweep as runAmazonReturnsPoll } from './amazon-returns-poll.job.js'
import { amazonRemovalsRead } from './amazon-removals-read.job.js'
import { amazonLedgerRead } from './amazon-ledger-read.job.js'
import { runSettlementSync as runAmazonSettlementSync } from './amazon-settlement-sync.job.js'
import { runAplusSync as runAmazonAplusSync } from './amazon-aplus-sync.job.js'
import { runRetrySweep as runRefundRetry } from './refund-retry.job.js'
import { runRefundDeadlineScan } from './refund-deadline-tracker.job.js'
import { runReturnsClaims, runReturnsTick, runShopifyReturns } from './returns-desk.job.js'
import { runReservationSweep } from './reservation-sweep.job.js'
import { runLateShipmentFlagSweep } from './late-shipment-flag.job.js'
import { runLabelPurchaseReconcile } from './label-purchase-reconcile.job.js'
import { runTrackingPushbackSweep } from './tracking-pushback.job.js'
import { runOutboundLateRiskSweep } from './outbound-late-risk.job.js'
import { runCarrierServiceSync } from './carrier-service-sync.job.js'
import { runCarrierMetricsSweep } from './carrier-metrics.job.js'
import { runPickupDispatchSweep } from './pickup-dispatch.job.js'
import { runSavedViewAlertsSweep } from './saved-view-alerts.job.js'
import { runStockoutCronOnce } from './stockout-detector.job.js'
import { runAbcCronOnce } from './abc-classification.job.js'
import { runChannelContractsManual } from './channel-contract.job.js'
import { runListingQualityKeeperCron } from './listing-quality-keeper.job.js'
import { runPricingWatchdogCron } from './pricing-watchdog.job.js'
import { runAutomationRuleCronOnce } from './automation-rule-evaluator.job.js'
import { runCycleCountSchedulerOnce } from './cycle-count-scheduler.job.js'
import { runScheduledChangesOnce } from './scheduled-changes.job.js'
import { runRepricingEvaluatorOnce } from './repricing-evaluator.job.js'
import { tickSales } from '../services/pricing/sales/sale-write.js'
import { runPurgeSoftDeletedOnce } from './purge-soft-deleted-products.job.js'
import { runLeadTimeStatsCronOnce } from './lead-time-stats.job.js'
import { runCatalogRefresh } from './catalog-refresh.job.js'
import { runSchemaRefresh } from './schema-refresh.job.js'
import { runAmazonBusinessOfferAdopt } from './amazon-business-offer-adopt.job.js'
import { runObservabilityRetention } from './observability-retention.job.js'
import { runOrphanBulkJobCleanupOnce } from './bulk-job-orphan-cleanup.job.js'
import { runScheduledBulkActionCronOnce } from './scheduled-bulk-action.job.js'
import { runScheduledImportCronOnce } from './scheduled-import.job.js'
import { runScheduledExportCronOnce } from './scheduled-export.job.js'
import { runBulkAutomationTickOnce } from './bulk-automation-tick.job.js'
import { runAlertEvaluator } from '../services/alert-evaluator.service.js'
import {
  runFxRefresh,
  runSnapshotRefresh,
  runPromotionTick,
  runFeeRefresh,
  runCompetitiveRefresh,
} from './pricing-refresh.job.js'
import { runAllEstySyncJobs } from './etsy-sync.job.js'
// AD.1 + AD.2 — Trading Desk cron entrypoints.
// H.2e: runAdsSyncCron + runAdsMetricsIngestCron retired (replaced by
// v1 export pipeline + Phase 11 async reports respectively).
import {
  runFbaStorageAgeIngestCron,
  runTrueProfitRollupCron,
  runAdsReconcileCron,
  runAutoBidLiveOnce,
} from './ads-sync.job.js'
// AD.3 — advertising-domain AutomationRule evaluator.
import { runAdvertisingRuleEvaluatorLineOnce } from './advertising-rule-evaluator.job.js'
import { runMarketingRuleEvaluatorCron } from './marketing-rule-evaluator.job.js'
import { runMarketingSyncDrainCron } from './marketing-sync-drain.job.js'
import { runMarketingAmazonShadowBackfillCron } from './marketing-amazon-shadow-backfill.job.js'
import { runAdsSyncDrainOnce } from './ads-sync-drain.job.js'
import { runTosDefenseOnce } from './ads-tos-defense.job.js'
import { runAmsSqsPoll } from './ams-sqs-poll.job.js'
import { runSqpIngestOnce } from './sqp-ingest.job.js'
import { runSqpCollectOnce } from './sqp-collect.job.js'
import { runKtDigestOnce } from './kt-digest.job.js'
import { runKeywordRankFeedOnce } from './keyword-rank-feed.job.js'
import { runSalesRankFeedOnce } from './sales-rank-feed.job.js'
import { runDaypartingOnce, daypartingSummaryLine } from './ad-dayparting.job.js'
// AD.5 — cross-marketplace BudgetPool rebalancer.
import { runBudgetPoolRebalanceOnce } from './budget-pool-rebalance.job.js'
// SR.1 — Sentient Review Loop ingest + spike detector.
import {
  runReviewIngestCron,
  runReviewSpikeDetectorCron,
} from './review-pipeline.job.js'
// SR.3 — review-domain AutomationRule evaluator.
import { runReviewRuleEvaluatorCron } from './review-rule-evaluator.job.js'
// OL.D.2 — listings-domain AutomationRule evaluator (price/inventory sweep).
import { runListingAutomationCron } from './listing-automation-evaluator.job.js'
// SR.4 — post-purchase review request mailer.
import { runReviewMailerCron } from './review-request-mailer.job.js'
// RV.7 — orders-delivered backfill via SP-API GET_FLAT_FILE_ALL_ORDERS_DATA_BY_LAST_UPDATE_GENERAL.
import { runOrdersDeliveredBackfillCron } from './orders-delivered-backfill.job.js'
// MB.1 — Brand Brain embedding ingester.
import { runEmbeddingIngesterCron } from './embedding-ingester.job.js'
// CE.2 — Browse node predictor.
import { runBrowseNodePredictorCron } from './browse-node-predictor.job.js'
// CE.5 — Cross-RMN Feed Export.
import { runFeedExportCron } from './feed-export.job.js'
// PA.2 — Listing Quality Snapshot.
import { runListingQualitySnapshotCron } from './listing-quality-snapshot.job.js'
// CI.1 — RFM Scoring.
import { runRFMScoringCron } from './rfm-scoring.job.js'
// CI.2 — Segment Recount.
import { runSegmentRecountCron } from './segment-recount.job.js'

// Each entry returns an unknown (some run functions return summary
// objects, others return void). Manual-trigger callers don't need
// the result — recordCronRun captures the summary string from the
// wrapper that the cron itself uses.
export const CRON_REGISTRY: Record<string, () => Promise<unknown>> = {
  'amazon-orders-sync': () => runAmazonOrdersPoll(),
  // GS-RT.2 — periodic re-fetch of `totalPrice=0` Amazon orders so
  // PENDING+€0 rows recover the moment Amazon releases OrderTotal,
  // without operator intervention.
  'amazon-zero-totals-backfill': () => runAmazonZeroTotalsBackfill(),
  // DA-RT.5 — nightly comparison of Order.totalPrice sum vs
  // DailySalesAggregate.grossRevenue per (day, marketplace). Publishes
  // sales.drift.detected on tolerance breach so the operator notices
  // drift before it accumulates across multiple periods.
  'sales-drift-detector': () => runSalesDriftDetector(),
  // DA-RT.9 — periodically re-fetches getOrderItems for orders that
  // landed with OrderItem.price = 0 (Amazon withheld ItemPrice at
  // ingest). Repairs the items in-place, then triggers a batched
  // zero-totals backfill so Order.totalPrice + DailySalesAggregate
  // update via the GS-RT.7 → DA-RT.6 chain.
  'amazon-order-items-retry': () => runAmazonOrderItemsRetry(),
  'amazon-financial-sync': () => runAmazonFinancialSync(),
  'ebay-financial-sync': () => runEbayFinancialSync(),
  // E2 eBay Ads (raw service fns — the trigger endpoint adds the CronRun wrap)
  'ebay-ads-entity-sync': () => syncEbayAdsEntities(),
  'ebay-listing-discovery': () => discoverEbayListings(),
  // MCP full control I6 — what each channel account holds; does nothing unless NEXUS_IDENTITY_SWEEP=1.
  'identity-channel-sweep': () => runIdentityChannelSweepOnce(),
  'ebay-ads-report-schedule': () => scheduleEbayReportTasks(),
  'ebay-ads-report-poll': () => pollAndIngestEbayReports(),
  'ebay-ads-economics-rebuild': () => rebuildEbayListingEconomics(),
  'ebay-ads-automation-evaluate': () => evaluateEbayAdsRules(),
  'ebay-ads-anomaly-guard': () => runAnomalyGuard(),
  'ebay-ads-digest': () => generateWeeklyDigest(),
  'amazon-inventory-sync': () => runAmazonInventorySweep(),
  'amazon-mcf-status': () => runMCFStatusSyncOnce(),
  'amazon-returns-poll': () => runAmazonReturnsPoll(),
  // Amazon FBA, only read; each does nothing while its switch is off (checked inside).
  'amazon-removals-read': () => amazonRemovalsRead(),
  'amazon-ledger-read': () => amazonLedgerRead(),
  'amazon-settlement-sync': () => runAmazonSettlementSync(),
  'amazon-aplus-sync': () => runAmazonAplusSync(),
  'ebay-orders-sync': () => runEbayOrdersPoll(),
  // CX.1 — the heartbeat replaced the eBay-only token refresh sweep; the old key stays as an alias.
  'ebay-token-refresh': () => runCxHeartbeat(),
  'cx-heartbeat': () => runCxHeartbeat(),
  // P6.1 — automatic Amazon app-secret rotation (no-op without AMAZON_APP_CREDENTIAL_QUEUE_URL).
  'amazon-secret-rotation': () => runAmazonSecretRotationTick(),
  'cx1-credentials-backfill': () => runCredentialsBackfill(),
  'cx1-credentials-restore': () => runCredentialsRestore(),
  'cx3a-ads-credentials': () => runAdsCredentialAdopt(),
  'cx3b-ads-decisions-reseed': () => runAdsDecisionsReseed(),
  'p45b-ads-region-reconcile': () => runAdsRegionReconcile(),
  // P4.6f — Etsy's six-hour content rule. A READ: it writes listingStatus and the freshness
  // stamp, never quantity, price or stock (P4.3a).
  'etsy-content-refresh': () => runEtsyContentRefresh(),
  // CX Etsy E5 — receipt poll. "Run now" writes nothing unless NEXUS_ENABLE_ETSY_ORDER_INGEST=1.
  'etsy-receipts-poll': () => runEtsyReceiptsPoll(),
  'cx3b-ads-credentials-archive': () => runAdsCredentialsArchive(),
  'cx3b-ads-credentials-restore': () => runAdsCredentialsRestore(),
  'cx-credentials-preflight': () => runCredentialsPreflight(),
  'cx-credentials-rotate': () => runCredentialsRotate(),
  'cx-credentials-status': () => runCredentialsStatus(),
  'sync-drift-detection': () => runSyncDriftDetection(),
  'stock-push-heal': () => runStockPushHeal(),
  'auto-po': () => runAutoPoCronOnce(),
  'replenishment-recompute': () => runReplenishmentRecomputeOnce(),
  'sales-aggregate-refresh': () => runSalesAggregateRefreshOnce(),
  'lot-expiry-alert': () => runLotExpiryAlertOnce(),
  'sales-report-ingest': () => runSalesReportIngest(),
  forecast: () => runForecastTick(),
  'forecast-accuracy': () => runForecastAccuracyCronOnce(),
  'fba-restock-ingestion': () => runFbaRestockCronOnce(),
  'fba-pan-eu-sync': () => runFbaPanEuSyncOnce(),
  'fba-status-poll': () => runFbaStatusPoll(),
  'refund-retry': () => runRefundRetry(),
  'refund-deadline-tracker': () => runRefundDeadlineScan(),
  'returns-tick': () => runReturnsTick(),
  'returns-claims': () => runReturnsClaims(),
  'shopify-returns': () => runShopifyReturns(),
  'reservation-sweep': () => runReservationSweep(),
  'late-shipment-flag': () => runLateShipmentFlagSweep(),
  'tracking-pushback': () => runTrackingPushbackSweep(),
  'outbound-late-risk': () => runOutboundLateRiskSweep(),
  'label-purchase-reconcile': () => runLabelPurchaseReconcile(),
  'carrier-service-sync': () => runCarrierServiceSync(),
  'carrier-metrics': () => runCarrierMetricsSweep(),
  'pickup-dispatch': () => runPickupDispatchSweep(),
  'saved-view-alerts': () => runSavedViewAlertsSweep(),
  'stockout-detector': () => runStockoutCronOnce(),
  'abc-classification': () => runAbcCronOnce(),
  'channel-contract-run': () => runChannelContractsManual(),
  'listing-quality-keeper': () => runListingQualityKeeperCron(),
  'pricing-watchdog': () => runPricingWatchdogCron(),
  'automation-rule-evaluator': () => runAutomationRuleCronOnce(),
  'cycle-count-scheduler': () => runCycleCountSchedulerOnce(),
  'scheduled-changes': () => runScheduledChangesOnce(),
  // Pricing: the rules look for suggestions; sales start and end on their days.
  'repricing-evaluator': () => runRepricingEvaluatorOnce(),
  'price-sales': () => tickSales(),
  'purge-soft-deleted-products': () => runPurgeSoftDeletedOnce(),
  'lead-time-stats': () => runLeadTimeStatsCronOnce(),
  'catalog-refresh': () => runCatalogRefresh(),
  'schema-refresh': () => runSchemaRefresh(),
  'amazon-business-offer-adopt': () => runAmazonBusinessOfferAdopt(),
  'observability-retention': () => runObservabilityRetention(),
  'bulk-job-orphan-cleanup': () => runOrphanBulkJobCleanupOnce(),
  'scheduled-bulk-action': () => runScheduledBulkActionCronOnce(),
  'scheduled-import': () => runScheduledImportCronOnce(),
  'scheduled-export': () => runScheduledExportCronOnce(),
  'bulk-automation-tick': () => runBulkAutomationTickOnce(),
  'alert-evaluator': () => runAlertEvaluator(),

  // Multi-tick channels: pricing-refresh exposes 5 distinct ticks
  'pricing-fx-refresh': () => runFxRefresh(),
  'pricing-snapshot-refresh': () => runSnapshotRefresh(),
  'pricing-promotion-scheduler': () => runPromotionTick(),
  'pricing-fee-refresh': () => runFeeRefresh(),
  'pricing-competitive-refresh': () => runCompetitiveRefresh(),

  // Channel sync umbrella functions. Each runAll* invokes the 3
  // sub-ticks (listings/inventory/orders) sequentially. Operators
  // who only want a single sub-tick re-trigger from CLI today —
  // fine-grained sub-tick triggers can be exposed later.
  'etsy-sync': () => runAllEstySyncJobs(),

  // AD.1 + AD.2 — Trading Desk substrate + metrics ingest.
  // AD.3 — advertising-domain AutomationRule evaluator.
  // Gated by NEXUS_ENABLE_AMAZON_ADS_CRON=1; sandbox-safe.
  'fba-storage-age-ingest': () => runFbaStorageAgeIngestCron(),
  'true-profit-rollup': () => runTrueProfitRollupCron(),
  'ads-metrics-reconcile': () => runAdsReconcileCron(),
  // W4-8 — the *Once form (ACR.1.2d below): a hand-run records ONE row with its own line, FAILED when it throws.
  'advertising-rule-evaluator': () => runAdvertisingRuleEvaluatorLineOnce(),
  'marketing-rule-evaluator': () => runMarketingRuleEvaluatorCron(),
  'marketing-sync-drain': () => runMarketingSyncDrainCron(),
  // AX-IE.1 — refresh the Amazon cross-channel shadow (MarketingCampaign /
  // CampaignMetric) from the canonical Campaign / AmazonAdsDailyPerformance
  // tables. Idempotent, scoped to channel=AMAZON, never touches canonical rows.
  'marketing-amazon-shadow-backfill': () => runMarketingAmazonShadowBackfillCron(),
  /**
   * ACR.1.2d — the five ads entries below now match the six added for the Control Room:
   * registered against the function that does the work and returns the summary, NOT the
   * `*Cron` wrapper that opens its own `recordCronRun`.
   *
   * Registering the wrapper wrote TWO CronRun rows per manual trigger — one labelled
   * `manual` whose summary was the literal "manual trigger", and a nested one labelled
   * `cron` carrying the real numbers. So a hand-run appeared twice in the Levers drawer,
   * once uninformative and once claiming to have been scheduled. Two records of one event
   * that disagree about what caused it is this programme's signature defect; it had simply
   * been invisible while nothing rendered the table.
   */
  // Apex A.2c — Redis-free autonomous drain of queued ad bid/budget/state writes.
  'drain-ads-sync': () => runAdsSyncDrainOnce(),
  // Apex D.2 — autonomous Top-of-Search placement-multiplier defense (allowlisted).
  'top-of-search-defense': () => runTosDefenseOnce(),
  // Option C — TOS impression-share ingest (parallel per marketplace, daily).
  'tos-is-ingest': () => import('./ads-tos-is-ingest.job.js').then(m => m.runTosIsIngestCron()),
  // Apex B.1 — drain the AMS SQS queue (hourly SP/SD/SB stream) into hourly perf.
  'ams-sqs-poll': () => runAmsSqsPoll(),
  // ADM-P6 — sample Amazon's own per-campaign budget-usage percentage. Read-only,
  // five calls a tick; it is the ONLY source of Out-of-Budget / Actively Bidding
  // hours, and every tick missed is an hour that cannot be measured later.
  'budget-usage-sample': () => import('./ads-budget-usage.job.js').then(m => m.runBudgetUsageSample()),
  // Apex E.1 — ingest Brand Analytics Search Query Performance (competitive share).
  'sqp-ingest': () => runSqpIngestOnce(),
  // SQP.2 — the collect half; manually triggerable so an operator can drain the queue on demand.
  'sqp-collect': () => runSqpCollectOnce(),
  // KT.7 — the Keyword Tracker digest, manually triggerable so its content can be read on demand.
  'kt-digest': () => runKtDigestOnce(),
  // The Keyword Tracker's feed: search volume per bid-on keyword from Brand Analytics weeks Nexus holds (no Amazon call).
  'keyword-rank-feed': () => runKeywordRankFeedOnce(),
  // Amazon Best Sellers Rank of every live Amazon listing (catalog salesRanks through the gateway).
  'sales-rank-feed': () => runSalesRankFeedOnce(),
  // 1c / 1e — the tick's own summary line: would-apply / waiting / deferred when the dial or the caps held changes back.
  'ad-dayparting': async () => daypartingSummaryLine(await runDaypartingOnce()),
  'budget-pool-rebalance': async () => {
    const s = await runBudgetPoolRebalanceOnce()
    return `pools=${s.poolsConsidered} rebalanced=${s.poolsRebalanced} live=${s.poolsAppliedLive} skipped=${s.poolsSkipped} shift=${s.totalShiftCents}¢ ${s.durationMs}ms`
  },

  /**
   * ACR.1.2 — the six Control Room engines that had NO manual trigger of any kind.
   *
   * The Levers view lists twelve engines; only six were reachable from this registry, and
   * the missing ones were the ones an operator most wants to force — rank-defend,
   * harvest, the bid optimiser. "Run now" on the half that happened to be registered is
   * not a control surface.
   *
   * Registered against the `*Once` functions rather than the `*Cron` wrappers ON PURPOSE.
   * Every `run*Cron` opens its own `recordCronRun`, and so does the trigger route — so
   * wrapping the cron form writes TWO CronRun rows per manual run: one saying
   * `triggeredBy=manual` with the summary "manual trigger", and a nested one carrying the
   * real numbers labelled `triggeredBy=cron`. The Levers drawer reads exactly this table,
   * and a manual run that appears twice, once mislabelled and once uninformative, is the
   * two-vocabularies defect in miniature. Calling `*Once` leaves the route's wrapper as
   * the single row, and these lambdas hand it the same summary string the scheduled tick
   * would have produced.
   *
   * (The ads entries above that predate this still double-write — except the rules evaluator, moved to its *Once form
   * by W4-8 because Claude's run-ad-engine-now starts it and reads its row back.)
   *
   * These engines write live bids. That is the point: a manual run does exactly what the
   * scheduled tick does, and every write still passes ads-write-gate — the account halt,
   * the per-campaign allowlist, the entity bounds and the authority pins all bind a
   * manual run identically.
   *
   * 1e — and before any of that, a manual run of rank-defend, auto-bid, budget enforcement or
   * top-of-search defense passes what the tick passes (ads-engine-lock.ts): this business's
   * switch, the arm flags as the scheduler sees them, and the engine lock. A refused run records
   * "skipped: <why>" — e.g. "a run is already in progress" while a tick holds the lock.
   */
  'ad-rank-defend': () => import('./ad-rank-defend.job.js').then(async (m) => m.rankDefendSummaryLine(await m.runRankDefendOnce())),
  'ad-budget-enforce': () => import('./ad-budget-enforce.job.js').then((m) => m.runBudgetEnforceOnce()),
  'ads-auto-bid': () => runAutoBidLiveOnce(),
  'ads-low-bid-watch': () => import('./ads-low-bid-watch.job.js').then((m) => m.runLowBidWatchOnce()),
  // ADS AUTONOMY — auto-undo (A19): judges the automatic ad changes due a judgement and, at its level, records, asks or
  // puts back. Its own switch (born OBSERVE) and the account dial bind a manual run as they bind the tick.
  'ads-auto-undo': () => import('./ads-auto-undo.job.js').then((m) => m.runAdsAutoUndoOnce()),
  // NAF.B — the nightly analyst sweep (read-only fleet; findings only).
  'fleet-sweep': () => import('./fleet-sweep.job.js').then((m) => m.runFleetSweepOnce()),
  // NAF.C — the weekly council (director + critic; queues approvals, no writes).
  'fleet-council': () => import('./fleet-sweep.job.js').then((m) => m.runFleetCouncilJobOnce()),
  // NAF.AP.4/AP.5 — expire what has run out, run what the undo window released.
  'approval-maintenance': () =>
    import('./approval-maintenance.job.js').then((m) => m.runApprovalMaintenanceOnce()),
  // Negative Targeting step 4 — the negatives that wait for a protected term's removal.
  'waste-follow-up': () => import('./waste-follow-up.job.js').then((m) => m.runWasteFollowUpsOnce()),
  'ads-anomaly-guard': () => import('../services/advertising/ads-anomaly-guard.service.js').then(async (m) => m.anomalyGuardSummary(await m.runAnomalyGuardOnce())),
  'ads-structural-reconcile': () => import('../services/advertising/ads-structural-reconcile.service.js').then(async (m) => {
    const r = await m.runStructuralReconcileOnce()
    return `campaigns=${r.campaignsChecked} entities=${r.entitiesChecked} verified=${r.verified} mismatch=${r.mismatch} driftOpened=${r.driftRowsOpened}`
  }),

  // SR.1 — Sentient Review Loop. Gated by NEXUS_ENABLE_REVIEW_INGEST=1.
  'review-ingest': () => runReviewIngestCron(),
  'review-spike-detector': () => runReviewSpikeDetectorCron(),
  // SR.3 — review-domain AutomationRule evaluator (same gate).
  'review-rule-evaluator': () => runReviewRuleEvaluatorCron(),
  // OL.D.2 — listings-domain AutomationRule evaluator (price/inventory).
  'listing-automation-evaluator': () => runListingAutomationCron(),
  // SR.4 — post-purchase review request mailer (same gate).
  'review-request-mailer': () => runReviewMailerCron(),
  // RV.7 — orders-delivered backfill (real Amazon report → deliveredAt).
  'orders-delivered-backfill': () => runOrdersDeliveredBackfillCron(),
  // MB.1 — Brand Brain embedding ingester. Gate: NEXUS_ENABLE_BRAND_BRAIN=1.
  'embedding-ingester': () => runEmbeddingIngesterCron(),
  // CE.2 — Browse node predictor. Gate: NEXUS_ENABLE_BRAND_BRAIN=1.
  'browse-node-predictor': () => runBrowseNodePredictorCron(),
  // CE.5 — Cross-RMN Feed Export (GMC + Meta). Always on.
  'feed-export': () => runFeedExportCron(),
  // PA.2 — Listing Quality Snapshot (weekly sweep). Always on.
  'listing-quality-snapshot': () => runListingQualitySnapshotCron(),
  // CI.1 — RFM scoring (nightly). Always on.
  'rfm-scoring': () => runRFMScoringCron(),
  // CI.2 — Segment recount (weekly). Always on.
  'segment-recount': () => runSegmentRecountCron(),
  // Incident #42 — custom-label guard (both lanes) manual trigger. The
  // service is called directly (not runEbayLabelGuardOnce) so the trigger
  // route's recordCronRun wrapper is the single CronRun recorder.
  'ebay-label-guard': async () => {
    const { ensureListingLabels } = await import('../services/ebay-label-guard.service.js')
    const s = await ensureListingLabels()
    return `checked ${s.checked} · set ${s.set} · kept ${s.kept} · halfAdopted ${s.halfAdopted} · clLinked ${s.clLinked} · unsupported ${s.unsupported} · failed ${s.failed}`
  },
  // eBay live-image read-back sweep (manual trigger). Read-only vs eBay +
  // full-replace of the ChannelLiveImage replica; never touches the pool.
  'ebay-image-readback': async () => {
    const { readbackAllEbayLiveImages } = await import('../services/images/ebay-live-images.service.js')
    const s = await readbackAllEbayLiveImages()
    return `scanned ${s.scanned} · refreshed ${s.refreshed} · empty ${s.empty} · skipped ${s.skipped} · errored ${s.errored}`
  },
  // P4.2c — the other two channels. eBay has had a read-back sweep since before
  // P4.2; Amazon and Shopify had the FUNCTION and no habit, and a read-back that
  // only runs when somebody opens a screen cannot detect drift.
  //
  // `unconfigured` is reported separately from `empty` on purpose: "it ran and
  // found nothing" and "it could not run" are different answers.
  'image-readback-sweep': async () => {
    const { runImageReadbackSweep } = await import('../services/images/live-image-readback.service.js')
    const runs = await runImageReadbackSweep()
    if (runs.length === 0) return 'off (set NEXUS_ENABLE_IMAGE_READBACK_SWEEP=true)'
    return runs
      .map((s) => `${s.channel}: eligible ${s.eligible} · scanned ${s.scanned} · refreshed ${s.refreshed} · empty ${s.empty} · skipped ${s.skipped} · unconfigured ${s.unconfigured} · errored ${s.errored}${s.capped ? ' · CAPPED' : ''}`)
      .join(' | ')
  },
  // P4.3f — Shopify quantity read-back. This entry is for an on-demand run ONLY:
  // the job is SCHEDULED in index.ts (startShopifyQtyReadbackCron). A registry
  // entry alone is a manual trigger, which is the very state P4.2c mistook for a
  // habit and P4.2d had to correct.
  'shopify-qty-readback': async () => {
    const { runShopifyQtyReadback } = await import('./shopify-qty-readback.job.js')
    return runShopifyQtyReadback()
  },
  // A-39 (R-41) — Step 3.5b's Amazon content read. On-demand run ONLY: the job is SCHEDULED in index.ts
  // (startContentDriftCron). A manual run reads Amazon (≤ 1 read a second) and writes ChannelDrift, as the nightly does.
  'content-drift': async () => {
    // A-39 b2 (R-43) — the eBay pass first (its own slice), then Amazon: the same run as the nightly.
    const { runNightlyContentDrift } = await import('./content-drift.job.js')
    return (await runNightlyContentDrift()).line
  },
  // Google Ads step 1a — a read of this business's chosen Google Ads account, now (read-only; at most once an hour per
  // account, as Ads › Google's "Read now"). The trigger route's recordCronRun is the single run record.
  'google-ads-sync': () => import('./ads-google-sync.job.js').then((m) => m.runGoogleAdsSyncOnce(new Date(), 'MANUAL')),
  // Meta ads step 2 — a read of this business's chosen Meta ad account, now (read-only; at most once an hour per account,
  // as Ads › Meta's "Read now"). The trigger route's recordCronRun is the single run record.
  'meta-ads-sync': () => import('./ads-meta-sync.job.js').then((m) => m.runMetaAdsSyncOnce(new Date(), 'MANUAL')),
  // Meta ads step 37 — the Instagram comment poll of this business, now (read-only; a notice per media with new comments).
  'meta-instagram-comment-poll': () => import('./meta-instagram-comment-poll.job.js').then((m) => m.runMetaInstagramCommentPollOnce()),
  // Platform health watchdog (2026-10-07) — the daily checks of crons, feeds, ad writes, approvals, automation and queues
  // (services/platform-health/), measured, stored and alerted on now. Reads only, plus its own rows and alerts.
  'platform-health-watchdog': () => import('./platform-health-watchdog.job.js').then((m) => m.runPlatformHealthWatchdogOnce('manual')),
  // 2026-09-24 — the readiness reconcile, on demand ONLY (the nightly is scheduled in index.ts at 02:17). A manual run
  // recomputes EVERY family of the request's business now (not only rows older than 20 h), with the nightly's writer
  // and budget; a failed family fails the run, as the cron does.
  'readiness-reconcile': async () => {
    const { runReadinessReconcileNow } = await import('./readiness-reconcile.job.js')
    return runReadinessReconcileNow()
  },
}

export function isKnownCron(jobName: string): boolean {
  return Object.prototype.hasOwnProperty.call(CRON_REGISTRY, jobName)
}

export function listKnownCrons(): string[] {
  return Object.keys(CRON_REGISTRY).sort()
}
