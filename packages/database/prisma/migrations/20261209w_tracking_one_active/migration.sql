-- Outbound T10b (2026-12-09) — at most ONE active tracking upload per shipment and channel.
--
-- Active = status PENDING, IN_FLIGHT or FAILED: the row the tracking-pushback job (apps/api/src/jobs/tracking-pushback.job.ts)
-- may still send. History rows (SUCCESS, DEAD_LETTER) stay unlimited. The API already reads before it writes
-- (apps/api/src/services/fulfillment/tracking-upload.service.ts enqueueTrackingUpload); this index holds the rule when two
-- writers read at the same moment, and the API answers the loser "already queued".
--
-- Additive + data fix. No delete, no new column. Order matters: the dedupe runs BEFORE the index, in this same transaction,
-- so the index never meets a duplicate.
--
-- Dedupe: for every (shipmentId, channel) with two or more active rows, the NEWEST active row (createdAt, then id) stays
-- as it is; every older active row becomes DEAD_LETTER with lastError 'duplicate — superseded', lastErrorCode
-- 'DUPLICATE' and no next attempt. A retired row stays visible on the Tracking to channels page and can be retried by a
-- person once no other active row exists for its shipment and channel.
--
-- The cross-business reference trigger is switched off for the dedupe only: it re-checks every relation of a row on
-- UPDATE, so one old row with a stale reference would fail the whole migration (P3009 blocks every deploy). Only status
-- and error columns are written, never shipmentId. It is switched back on before the index.
--
-- Rollback: forward only. The code can be reverted while the index stays; a later migration may drop it.

-- The whole file is one transaction: no upload row can be written between the dedupe and the index.
LOCK TABLE "TrackingMessageLog" IN SHARE ROW EXCLUSIVE MODE;

-- Dedupe: older active rows of one shipment and channel are retired; the newest stays active.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"TrackingMessageLog"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "TrackingMessageLog" DISABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;
UPDATE "TrackingMessageLog" t
   SET status = 'DEAD_LETTER',
       "lastError" = 'duplicate — superseded',
       "lastErrorCode" = 'DUPLICATE',
       "nextAttemptAt" = NULL,
       "updatedAt" = CURRENT_TIMESTAMP
  FROM (
    SELECT id,
           row_number() OVER (PARTITION BY "shipmentId", channel ORDER BY "createdAt" DESC, id DESC) AS n
      FROM "TrackingMessageLog"
     WHERE status IN ('PENDING', 'IN_FLIGHT', 'FAILED')
  ) active
 WHERE t.id = active.id AND active.n > 1;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"TrackingMessageLog"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "TrackingMessageLog" ENABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;

-- One active upload per shipment and channel (SQL only: Prisma cannot express a partial index).
CREATE UNIQUE INDEX "TrackingMessageLog_one_active_per_shipment_channel" ON "TrackingMessageLog"("shipmentId", channel)
  WHERE status IN ('PENDING', 'IN_FLIGHT', 'FAILED');
