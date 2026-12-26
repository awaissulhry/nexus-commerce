-- A stop (bids lowered instead of a pause) that was lifted, and whose bids are not all back at Amazon yet: since when, and by
-- whom — on the campaign, and on an ad group stopped on its own. The remembered bids stay until Amazon took them, so a
-- give-back that is refused or fails is asked again instead of leaving the bid at the stop's 2¢.
--
-- Additive and nullable: every existing row keeps NULL = "not being lifted", which is how the running release reads it.
-- No new table: ownership, grants and row-level security of Campaign and AdGroup are unchanged.

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN IF NOT EXISTS "bidsGiveBackAt" TIMESTAMP(3);
ALTER TABLE "Campaign" ADD COLUMN IF NOT EXISTS "bidsGiveBackBy" TEXT;
ALTER TABLE "AdGroup" ADD COLUMN IF NOT EXISTS "bidsGiveBackAt" TIMESTAMP(3);
ALTER TABLE "AdGroup" ADD COLUMN IF NOT EXISTS "bidsGiveBackBy" TEXT;
