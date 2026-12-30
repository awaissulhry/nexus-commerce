-- eBay ads: the month limit of a market stops only that market, and Nexus starts it again by itself (29 December 2026).
--
-- "spentAt" is since when the limit holds the market. It counts only in the month it lies in, so a new month begins free without a job.
--
-- One empty column, no default: no row is rewritten and no row reads differently. The code before this change does not know the
-- column and never reads it. It can run twice.

ALTER TABLE "MarketingSpendCeiling" ADD COLUMN IF NOT EXISTS "spentAt" TIMESTAMP(3);
