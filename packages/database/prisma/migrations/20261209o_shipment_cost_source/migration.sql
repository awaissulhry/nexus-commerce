-- T3 (Outbound redesign, S3 / D6) — where a shipment's label cost came from.
--
-- `Shipment.costSource`: BUY_SHIPPING_QUOTE (the charge Amazon Buy Shipping returned when the label was bought),
-- SENDCLOUD_ESTIMATE (the price of the chosen Sendcloud method for the destination country: an estimate, not an
-- invoice), CARRIER_INVOICE (a carrier invoice import; none yet) or MANUAL (typed by an operator; none yet).
-- Null = unknown. Each label writer sets it with costCents; GET /api/fulfillment/outbound/analytics splits the cost
-- totals by it and marks the Sendcloud part as estimated.
--
-- Additive only: one nullable column on an existing business-owned table. No policy change (the table's row-level
-- security covers every column). No index (analytics reads it next to costCents on rows it already loads).
--
-- Backfill, only where it is certain: before this change the one writer of Shipment.costCents was Amazon Buy Shipping
-- (print-label and the Buy Shipping service, both with carrierCode AMAZON_BUY_SHIPPING), so a row with that carrier and
-- a cost gets BUY_SHIPPING_QUOTE. Every other row stays null (unknown).
--
-- Rollback: forward only. The code can be reverted while the column stays.

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "costSource" TEXT;

-- Backfill
-- The cross-business reference trigger is switched off for this backfill only (same pattern as 20261209k): it
-- re-checks every relation of a row on UPDATE, so one old row with a stale reference would fail the migration
-- (P3009 blocks every deploy). Only the new column is written. It is switched back on right after.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" DISABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;
UPDATE "Shipment"
   SET "costSource" = 'BUY_SHIPPING_QUOTE'
 WHERE "carrierCode" = 'AMAZON_BUY_SHIPPING'
   AND "costCents" IS NOT NULL
   AND "costSource" IS NULL;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" ENABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;
