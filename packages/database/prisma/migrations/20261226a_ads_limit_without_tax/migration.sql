-- What a sale leaves for ads, with the sales tax taken out.
--
--   EbayListingEconomics   both numbers beside the one in force ("breakEvenAdRatePct", which every reader keeps reading): with the
--                          tax counted as ours, and without it. The nightly rebuild fills them.
--   taxOutAt / taxOutBy    the switch, one for Amazon (AdsAutomationState) and one for eBay (MarketingAutomationState): since when
--                          the number without the tax is the one in force, and who switched it on. NULL = off.
--
-- Additive and nullable: every existing row keeps NULL, which is the number of today, and the running release reads none of them.
-- No new table: ownership, grants and row-level security of the three tables are unchanged.

-- AlterTable
ALTER TABLE "EbayListingEconomics" ADD COLUMN IF NOT EXISTS "breakEvenTodayPct" DECIMAL(6,2);
ALTER TABLE "EbayListingEconomics" ADD COLUMN IF NOT EXISTS "breakEvenWithoutTaxPct" DECIMAL(6,2);
ALTER TABLE "AdsAutomationState" ADD COLUMN IF NOT EXISTS "taxOutAt" TIMESTAMP(3);
ALTER TABLE "AdsAutomationState" ADD COLUMN IF NOT EXISTS "taxOutBy" TEXT;
ALTER TABLE "MarketingAutomationState" ADD COLUMN IF NOT EXISTS "taxOutAt" TIMESTAMP(3);
ALTER TABLE "MarketingAutomationState" ADD COLUMN IF NOT EXISTS "taxOutBy" TEXT;
