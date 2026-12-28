/**
 * Messages — carries a queued message out when its 10 seconds are over. The job names only the row; the row's claim
 * (send.service.ts, `deliver`) decides whether this worker, another one or the minute tick sends it: exactly one does.
 * Runs in the job's business (WorkspaceWorker) with no actor. Started only with NEXUS_ENABLE_MESSAGES=1.
 */
import { WorkspaceWorker as Worker } from '../lib/workspace-jobs.js'
import { redis } from '../lib/queue.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'
import { withIngressWorkspace } from '../lib/workspace-ingress.js'
import { logger } from '../utils/logger.js'
import { deliver } from '../services/messages/send.service.js'

export function initializeBuyerMessageSendWorker() {
  const worker = new Worker(
    'buyer-message-send',
    async (job) => {
      const { messageId } = job.data as { messageId?: unknown }
      if (typeof messageId !== 'string' || !messageId) {
        logger.warn('[buyer-message-send] job without a message', { jobId: job.id })
        return
      }
      const outcome = await withIngressWorkspace(workspaceIdForQuery(), () => deliver(messageId))
      logger.info('[buyer-message-send] queued message', { messageId, outcome })
    },
    { connection: redis.connection, concurrency: 4 },
  )
  worker.on('failed', (job, error) => logger.warn('[buyer-message-send] job failed; the minute tick looks at the row', { jobId: job?.id, error: error.message }))
  worker.on('error', (error) => logger.error('[buyer-message-send] worker error', { error: error instanceof Error ? error.message : String(error) }))
  return worker
}
