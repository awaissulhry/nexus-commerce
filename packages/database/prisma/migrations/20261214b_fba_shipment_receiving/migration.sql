-- Outbound visual pass B3a (docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR3a) — honest Amazon
-- shipment status + receiving columns. Additive only:
--   * three new "ShipmentStatus" values (Amazon's CANCELLED / DELETED / ERROR, kept instead of folded into CLOSED).
--     PostgreSQL 12+ allows ADD VALUE inside a transaction block; nothing in this migration uses the new values.
--     An older release that reads such a row through Prisma would throw on the unknown value: only the poll writes
--     them, and it ships in the same release.
--   * nullable columns on "FBAShipment" (Amazon's raw status + when read, receiving sync time, first seen shipped)
--     and "FBAShipmentItem" (msku, fnsku, Amazon's shipped quantity, when received changed);
--   * two indexes. No new model, no policy.
-- AlterEnum

ALTER TYPE "ShipmentStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "ShipmentStatus" ADD VALUE 'DELETED';
ALTER TYPE "ShipmentStatus" ADD VALUE 'ERROR';

-- AlterTable
ALTER TABLE "FBAShipment" ADD COLUMN     "amazonShippedSeenAt" TIMESTAMP(3),
ADD COLUMN     "amazonStatus" TEXT,
ADD COLUMN     "amazonStatusAt" TIMESTAMP(3),
ADD COLUMN     "receivedSyncedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "FBAShipmentItem" ADD COLUMN     "fnsku" TEXT,
ADD COLUMN     "msku" TEXT,
ADD COLUMN     "quantityShippedAmazon" INTEGER,
ADD COLUMN     "receivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "FBAShipment_workspaceId_status_idx" ON "FBAShipment"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "FBAShipmentItem_shipmentId_idx" ON "FBAShipmentItem"("shipmentId");

