-- T4 (Outbound redesign, S4 / A4) — the carrier's last scan on the shipment, for the Shipments screen's Exceptions tab.
--
-- `Shipment.lastTrackingCode`: the code of the newest carrier scan (the TrackingEvent code: ANNOUNCED, PICKED_UP,
-- IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERED, DELIVERY_ATTEMPTED, RETURNED_TO_SENDER, EXCEPTION, CANCELLED, INFO).
-- `Shipment.lastTrackingAt`: when that scan happened (its occurredAt). The Sendcloud webhook sets both when a scan is
-- newer than the one held. GET /api/fulfillment/shipments?tab=exceptions reads them.
--
-- Additive only: two nullable columns and one index on an existing business-owned table. No policy change (the
-- table's row-level security covers every column). Backfill: each shipment gets its newest TrackingEvent (by
-- occurredAt, then createdAt); a shipment with no event keeps null.

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "lastTrackingCode" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "lastTrackingAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Shipment_lastTrackingCode_idx" ON "Shipment"("lastTrackingCode");

-- Backfill from the newest TrackingEvent per shipment
-- The cross-business reference trigger is switched off for this backfill only (same pattern as 20261209k): it
-- re-checks every relation of a row on UPDATE, so one old row with a stale reference would fail the migration
-- (P3009 blocks every deploy). Only the two new columns are written. It is switched back on right after.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" DISABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;
UPDATE "Shipment" AS s
SET "lastTrackingCode" = e."code",
    "lastTrackingAt" = e."occurredAt"
FROM (
    SELECT DISTINCT ON ("shipmentId") "shipmentId", "code", "occurredAt"
    FROM "TrackingEvent"
    ORDER BY "shipmentId", "occurredAt" DESC, "createdAt" DESC
) AS e
WHERE s."id" = e."shipmentId"
  AND s."lastTrackingCode" IS NULL;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" ENABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;

