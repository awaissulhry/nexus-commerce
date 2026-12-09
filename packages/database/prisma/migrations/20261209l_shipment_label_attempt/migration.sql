-- T11 (Outbound redesign, G12 / N5 / N6) — one paid label per shipment.
--
-- `Shipment.labelAttemptId` / `labelAttemptAt`: print-label claims the shipment with a conditional update before any
-- carrier call (labelAttemptId = a fresh id, labelAttemptAt = now). Two simultaneous clicks: one wins, the other is
-- refused (409 LABEL_IN_PROGRESS). The claim is cleared when the label is recorded or the carrier refused; after a
-- timeout it stays, and jobs/label-purchase-reconcile.job.ts (every 10 min) asks the carrier by the attempt id.
-- `Shipment.carrierShipmentId`: the carrier's id of the bought label (Amazon Buy Shipping ShipmentId — needed to void
-- it; the Sendcloud parcel id).
--
-- Additive only: three nullable columns and one index on an existing business-owned table. No backfill. No policy
-- change (the table's row-level security covers every column).

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "labelAttemptId" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "labelAttemptAt" TIMESTAMP(3);
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "carrierShipmentId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Shipment_labelAttemptId_idx" ON "Shipment"("labelAttemptId");
