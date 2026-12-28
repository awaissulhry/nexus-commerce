-- One setting for each business: "New invoices and takings count shipping and discounts" (24 December 2026).
--   Workspace.takingsRuleFrom   means now: null = not turned on (papers and takings as before); a moment = turned on, and the
--                               takings of the days that start from it on count what the buyers paid. 20261224m put the moment
--                               of the release here; nobody turned anything on yet, so it is empty again for every business.
--   Workspace.takingsRulePast   the days between "on" and "off" of before: [{from, until}]; their takings keep their sums
--   OrderItem.itVatNature       why a line has 0 % VAT (the code "Natura" of the electronic invoice), beside its VAT rate
-- Two new empty columns; the only value written is the one of 20261224m, which no released code has read.

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "takingsRulePast" JSONB;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "itVatNature" TEXT;

UPDATE "Workspace" SET "takingsRuleFrom" = NULL WHERE "takingsRuleFrom" IS NOT NULL;
