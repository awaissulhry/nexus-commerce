-- Which markets the switch "without the sales tax" counts for: the ones that its press showed.
--
-- A market can get ready after the press: its tax rate is filled in, or it is proven what Amazon counts as ad sales there. Without this
-- list its limits would go down with a release or with a saved rate, and nobody saw it. It waits for a press of its own instead.
--
-- Additive. Every existing row gets the empty list, and the switch is off everywhere, so no number changes.

-- AlterTable
ALTER TABLE "AdsAutomationState" ADD COLUMN IF NOT EXISTS "taxOutMarkets" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MarketingAutomationState" ADD COLUMN IF NOT EXISTS "taxOutMarkets" TEXT[] DEFAULT ARRAY[]::TEXT[];
