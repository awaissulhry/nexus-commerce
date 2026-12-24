-- Returns: money and goods are two stories (24 December 2026). Additive only: nullable columns, one flag with a
-- default, one new enum value, one new partial index. Nothing that the previous release reads or writes changes.
-- IF NOT EXISTS keeps a re-run harmless on a database where the file was applied directly.

-- "Sent, but the channel gave no clear answer": money may have moved.
ALTER TYPE "RefundChannelStatus" ADD VALUE IF NOT EXISTS 'UNKNOWN';

ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "requestedAt" TIMESTAMP(3);
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "authorizedAt" TIMESTAMP(3);
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "inTransitAt" TIMESTAMP(3);
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "scrappedAt" TIMESTAMP(3);
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "buyerComment" TEXT;
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "channelState" TEXT;
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "channelDisposition" TEXT;
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "channelRespondBy" TIMESTAMP(3);
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "channelData" JSONB;
ALTER TABLE "Return" ADD COLUMN IF NOT EXISTS "returnLabelIsTest" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Refund" ADD COLUMN IF NOT EXISTS "confirmedHow" TEXT;
ALTER TABLE "Refund" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);
ALTER TABLE "Refund" ADD COLUMN IF NOT EXISTS "confirmedBy" TEXT;

-- One open or paid refund per return, now also when its answer is unknown. Written as NOT IN, because a new enum value
-- may not be named in the transaction that adds it. "Refund_oneActivePerReturn" stays for the previous release.
CREATE UNIQUE INDEX IF NOT EXISTS "Refund_oneOpenPerReturn"
  ON "Refund"("returnId")
  WHERE "channelStatus" NOT IN ('FAILED', 'NOT_IMPLEMENTED');
