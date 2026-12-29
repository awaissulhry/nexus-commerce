-- The tax rate that each market counts with while the switch "without the sales tax" is on, and the one before its last change:
-- { "IT": { "pct": 22, "was": 20 } }, in percent.
--
-- A person can change a tax rate now (table VatRate). The limits of the ads follow it, but never without a line in the log: a market
-- counts with the rate that stands here until the new one is written here, together with that line.
--
-- Additive. NULL everywhere, and the switch is off everywhere, so no number changes.

-- AlterTable
ALTER TABLE "AdsAutomationState" ADD COLUMN IF NOT EXISTS "taxOutRates" JSONB;
ALTER TABLE "MarketingAutomationState" ADD COLUMN IF NOT EXISTS "taxOutRates" JSONB;
