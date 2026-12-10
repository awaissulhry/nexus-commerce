-- Pickup form (additive): the province and pickup phone of a warehouse, and the Sendcloud carrier + contract a
-- pickup was booked with. Nullable columns only; old code ignores them.
ALTER TABLE "Warehouse" ADD COLUMN "provinceCode" TEXT;
ALTER TABLE "Warehouse" ADD COLUMN "pickupPhone" TEXT;
ALTER TABLE "PickupSchedule" ADD COLUMN "carrierCode" TEXT;
ALTER TABLE "PickupSchedule" ADD COLUMN "contractId" INTEGER;
