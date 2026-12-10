-- Inbound A4: a receipt keeps the lot and bin the operator typed. Additive, all nullable; no backfill.
ALTER TABLE "InboundReceipt" ADD COLUMN IF NOT EXISTS "lotNumber" TEXT;
ALTER TABLE "InboundReceipt" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3);
ALTER TABLE "InboundReceipt" ADD COLUMN IF NOT EXISTS "supplierLotRef" TEXT;
ALTER TABLE "InboundReceipt" ADD COLUMN IF NOT EXISTS "lotNotes" TEXT;
ALTER TABLE "InboundReceipt" ADD COLUMN IF NOT EXISTS "binCode" TEXT;
