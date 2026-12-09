-- Outbound T5 (2026-12-09) — the Ship queue's snooze lives on the server.
--
-- Until now a snoozed order lived in the browser's localStorage only, so it was lost on another device. The Ship queue's
-- Snoozed tab reads these columns: an order with "shipSnoozedUntil" in the future leaves Ready / Waiting for stock and
-- shows under Snoozed until then. Written only by POST /api/fulfillment/outbound/orders/snooze and /wake;
-- "shipSnoozedBy" is the signed-in user who snoozed it.
--
-- Additive only: two nullable columns and one index on an existing business-owned table. No policy change (the table's
-- row-level security covers every column). Existing rows stay null (not snoozed).

-- AlterTable
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shipSnoozedUntil" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "shipSnoozedBy" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Order_shipSnoozedUntil_idx" ON "Order"("shipSnoozedUntil");
