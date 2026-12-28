-- Orders: a late order that has no parcel yet can be held until a person presses Release (28 December 2026).
--
-- Every other wait ends by itself 2 hours before the ship-by time, so an order that is late already could not be held at all.
-- "shipHeldAt" is since when a person holds it: Needs you says how old the hold is. Empty for every other order and wait.
--
-- One empty column, no default: no row is rewritten and no row reads differently. The code before this change does not know the
-- column and never reads it. It can run twice.

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shipHeldAt" TIMESTAMP(3);
