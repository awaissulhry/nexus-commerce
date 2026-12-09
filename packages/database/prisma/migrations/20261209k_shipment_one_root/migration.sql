-- Outbound K4 (G5, 2026-12-09) — at most one active parcel set per order.
--
-- A parcel set is one ROOT shipment ("splitFromShipmentId" IS NULL) plus the children a split made from it. The API now
-- creates every shipment through createOrderShipmentInTx (apps/api/src/services/fulfillment/shipment.service.ts),
-- under a per-order lock; this index holds the same rule in the database: an order has at most one root shipment that
-- is not CANCELLED and not deleted.
--
-- Additive. One nullable column (+ its FK and index), a metadata-only backfill, one partial unique index.
-- Order matters: the backfill runs BEFORE the index, in this same transaction, so the index never meets a duplicate.
--
-- Backfill (dedupe): for every order with more than one live root today (live = not CANCELLED, not deleted), the
-- OLDEST one (createdAt, then id) stays the root and every later one gets "splitFromShipmentId" = the oldest. Earlier
-- split children are exactly such later rows (the old split wrote no marker), so they are found this way too. Only
-- the new column is written: no status, item, label, tracking or stock changes; nothing is cancelled. A labelled or
-- shipped extra simply stops being a root.
--
-- The cross-business reference trigger is switched off for the backfill only: it re-checks every relation of a row
-- on UPDATE, so one old row with a stale reference would fail the whole migration (P3009 blocks every deploy). The
-- value written is a shipment of the same order, so of the same business. It is switched back on before the index.
--
-- Rollback: forward only. The code can be reverted while the column and index stay; a later migration may drop them.

-- The whole file is one transaction: no shipment can be written between the backfill and the index.
LOCK TABLE "Shipment" IN SHARE ROW EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN "splitFromShipmentId" TEXT;

-- CreateIndex
CREATE INDEX "Shipment_splitFromShipmentId_idx" ON "Shipment"("splitFromShipmentId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_splitFromShipmentId_fkey" FOREIGN KEY ("splitFromShipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: later live roots of one order become children of its oldest live root.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" DISABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;
UPDATE "Shipment" s
   SET "splitFromShipmentId" = live.root
  FROM (
    SELECT id,
           first_value(id) OVER (PARTITION BY "orderId" ORDER BY "createdAt", id) AS root,
           row_number()    OVER (PARTITION BY "orderId" ORDER BY "createdAt", id) AS n
      FROM "Shipment"
     WHERE "orderId" IS NOT NULL AND "splitFromShipmentId" IS NULL AND status <> 'CANCELLED' AND "deletedAt" IS NULL
  ) live
 WHERE s.id = live.id AND live.n > 1;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references') THEN
    ALTER TABLE "Shipment" ENABLE TRIGGER nexus_workspace_references;
  END IF;
END $$;

-- One live root shipment per order (SQL only: Prisma cannot express a partial index).
CREATE UNIQUE INDEX "Shipment_one_root_per_order" ON "Shipment"("orderId")
  WHERE "orderId" IS NOT NULL AND "splitFromShipmentId" IS NULL AND status <> 'CANCELLED' AND "deletedAt" IS NULL;
