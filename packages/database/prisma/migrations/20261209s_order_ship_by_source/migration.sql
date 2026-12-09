-- Outbound T13 (2026-12-09) — where an order's ship-by date came from.
--
-- "shipBySource" says how "shipByDate" was decided (apps/api/src/services/fulfillment/ship-by.ts):
--   CHANNEL            the channel's own date (Amazon LatestShipDate, eBay lineItemFulfillmentInstructions.shipByDate,
--                      Etsy expected_ship_date)
--   HANDLING_TIME      purchase + the channel's handling days (eBay without a ship-by: the old +24 h)
--   BUSINESS_DAY_RULE  Shopify: purchase + 1 business day, Europe/Rome (Owner decision D5)
--   UNKNOWN            nothing to go on
-- Every order importer writes it on create and update; a CHANNEL date is never replaced by a rule.
--
-- Additive only: one nullable column on an existing business-owned table. No policy change (the table's row-level
-- security covers every column). No backfill here: existing rows stay null until the next import or until the Owner
-- runs POST /api/fulfillment/outbound/ship-by/backfill (dry run first).

-- AlterTable
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shipBySource" TEXT;
