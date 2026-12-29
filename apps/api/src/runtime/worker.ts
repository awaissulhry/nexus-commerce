import './registrations.js'
import { initializeQueue, closeQueue } from '../lib/queue.js'
import { initializeBullMQWorker } from '../workers/bullmq-sync.worker.js'
import { initializeChannelSyncWorker } from '../workers/channel-sync.worker.js'
import { initializeBulkListWorker } from '../workers/bulk-list.worker.js'
import { initializeBulkJobWorker } from '../workers/bulk-job.worker.js'
import { initializePublicationBatchWorker } from '../workers/publication-batch.worker.js'
import { initializeFbaInboundWorker } from '../workers/fba-inbound.worker.js'
import { initializeFbaLowStockWorker } from '../workers/fba-low-stock.worker.js'
import { initializeReadCacheWorker } from '../workers/read-cache.worker.js'
import { initializeReadinessWorker } from '../workers/readiness.worker.js'
import { initializeAgentPlanWorker } from '../workers/agent-plan.worker.js'
import { initializeEbayOrderNoticeWorker } from '../workers/ebay-order-notice.worker.js'
import { initializeGoogleAdsSyncWorker } from '../workers/google-ads-sync.worker.js'
import { initializeMetaAdsSyncWorker } from '../workers/meta-ads-sync.worker.js'
import { initializeSearchIndexWorker } from '../workers/search-index.worker.js'
import { initializeAdsSyncWorker } from '../workers/ads-sync.worker.js'
import { initializeBuyerMessageSendWorker } from '../workers/buyer-message-send.worker.js'
import { initializeSyncWorker } from '../workers/sync.worker.js'
import { startEventInfrastructure, stopEventInfrastructure } from '../workers/event-relay.worker.js'
import { closeBroker } from '../lib/events/index.js'
import { startStockPoolWorker } from '../services/stock-pool/pool-tasks.js'
import { startAssortmentSyncWorker } from '../services/assortment/sync-worker.js'
import { startShopifyColourSyncWorker } from '../workers/shopify-colour-sync.worker.js'
import { startMediaPublishWorker } from '../workers/media-publish.worker.js'
import { startAplusSendWorker } from '../workers/aplus-send.worker.js'
import { startAmazonMediaWorker, stopAmazonMediaWorker } from '../jobs/amazon-media.job.js'
import { stopScheduledTasks } from '../lib/cron/clustered.js'
import { envEnabled } from '../utils/env-flag.js'
import { startAmazonSqsPollCron } from '../jobs/amazon-sqs-poll.job.js'
import { startAmazonSecretRotationCron } from '../jobs/amazon-secret-rotation.job.js'
import { startAmsSqsPollCron } from '../jobs/ams-sqs-poll.job.js'
import { startInboundRetryCron } from '../jobs/inbound-retry.job.js'
import { registerStatusSection } from '../lib/runtime-status/process-snapshot.js'
import { amsPollerFacts } from '../services/ams-sqs.service.js'

/** The API may enqueue work with ENABLE_QUEUE_WORKERS=1 but never consumes it. */
export async function startWorker(): Promise<() => Promise<void>> {
  if (process.env.ENABLE_QUEUE_WORKERS !== '1') throw new Error('Worker requires ENABLE_QUEUE_WORKERS=1')
  const workers: Array<{ close(): Promise<void> }> = []
  const stopPollers: Array<() => Promise<void>> = []
  const stop = async () => {
    await Promise.all([...stopPollers.map(stopPoller => stopPoller()), stopScheduledTasks(), stopAmazonMediaWorker(), ...workers.map(worker => worker.close())])
    await stopEventInfrastructure()
    await closeBroker()
    await closeQueue()
  }
  try {
    await initializeQueue()
    for (const initialize of [initializeBullMQWorker, initializeChannelSyncWorker, initializeBulkListWorker, initializeBulkJobWorker, initializeReadCacheWorker, initializeReadinessWorker, initializePublicationBatchWorker, initializeFbaInboundWorker, initializeAgentPlanWorker, initializeEbayOrderNoticeWorker, initializeGoogleAdsSyncWorker, initializeMetaAdsSyncWorker]) {
      workers.push(initialize())
    }
    if (process.env.SEARCH_ENGINE_ENABLED === '1') workers.push(initializeSearchIndexWorker())
    if (envEnabled('NEXUS_ENABLE_AMAZON_ADS_CRON')) workers.push(initializeAdsSyncWorker())
    // FBA v3 FB-5: the on-low-stock FBA proposal (services/supply/supply-listener.service.ts); default OFF.
    if (envEnabled('NEXUS_ENABLE_FBA_LOW_STOCK_RUN')) workers.push(initializeFbaLowStockWorker())
    // Messages: carries queued messages to buyers out (services/messages/send.service.ts). It reaches nobody until a person switches
    // "Answers from Nexus go out" on for the channel (Messages › Settings, born Off: message-ways.ts); =0 stops it.
    if (envEnabled('NEXUS_ENABLE_MESSAGES', true)) workers.push(initializeBuyerMessageSendWorker())
    await startEventInfrastructure({ relay: true, intake: false, watchdog: true })
    initializeSyncWorker()
    startAmazonSqsPollCron()
    startAmazonSecretRotationCron()
    startInboundRetryCron()
    if (envEnabled('NEXUS_ENABLE_AMAZON_ADS_CRON')) startAmsSqsPollCron()
    // GET /api/advertising/cron-status reads the AMS poller's configuration from here, where it runs.
    registerStatusSection('ams', amsPollerFacts)
    if (process.env.NEXUS_ENABLE_STOCK_POOL_WORKER !== '0') stopPollers.push(startStockPoolWorker())
    if (process.env.NEXUS_ENABLE_ASSORTMENT_SYNC !== '0') stopPollers.push(startAssortmentSyncWorker())
    stopPollers.push(startShopifyColourSyncWorker())
    stopPollers.push(startMediaPublishWorker())
    stopPollers.push(startAplusSendWorker())
    startAmazonMediaWorker()
    return stop
  } catch (error) {
    await stop()
    throw error
  }
}
