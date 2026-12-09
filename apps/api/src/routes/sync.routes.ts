import type { FastifyInstance } from "fastify";
import { runSyncDriftDetection } from "../jobs/sync-drift-detection.job.js";
import { CRON_JOBS, readCronCard } from "../services/runtime-status/cron-status.service.js";
import { logger } from "../utils/logger.js";

export async function syncRoutes(app: FastifyInstance) {
  /**
   * P.2 — Manual trigger for the master-drift detector.
   *
   * Same logic as the cron (`sync-drift-detection.job.ts`); returns
   * the per-run summary so an operator who's just edited the catalog
   * can verify the impact without waiting up to 30 minutes for the
   * next tick.
   */
  app.post('/sync/detect-drift', async (_request, reply) => {
    try {
      const result = await runSyncDriftDetection();
      return reply.send({ ok: true, result });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error('POST /api/sync/detect-drift failed', { error });
      return reply.code(500).send({ ok: false, error });
    }
  });

  /**
   * P.2 — Cron status for the drift detector. Useful for ops to
   * confirm the cron is wired up + see when it last ran without
   * grepping logs. Scheduled = registered in the scheduler process;
   * runs from CronRun (runtime-status/cron-status.service.ts).
   */
  app.get('/sync/detect-drift/status', async (_request, reply) => {
    return reply.send(await readCronCard(CRON_JOBS.syncDriftDetection, { memoryOnly: ['lastResult'] }));
  });

  // Stock breach #5 — POST /sync/amazon/catalog, GET /sync/amazon/catalog/:syncId and POST …/:syncId/retry were
  // removed: they wrote Product.totalStock from client-sent "Amazon" numbers through services/amazon-sync.service.ts
  // and had no caller (the web's /api/sync/amazon/catalog and …/:syncId are its own Next route handlers).

  // L.0e — the prior /sync/amazon/catalog/history endpoint was a
  // placeholder that always returned `{syncs:[], total:0}`. Its only
  // consumer (apps/web/src/components/inventory/SyncHistoryDisplay.tsx)
  // was itself unmounted in the app. Removed rather than left as a
  // misleading 200. The unified /sync-logs hub (Phase L2) will expose
  // a real history endpoint backed by typed queries on SyncLog +
  // AuditLog + CronRun.

  logger.info("Sync routes registered");
}
