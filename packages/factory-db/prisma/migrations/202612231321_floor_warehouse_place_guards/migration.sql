-- Written by hand (Prisma does not model checks), after the generated 202612231320_floor_warehouse_place_schema and before the policy migration.
-- When the migrations are renumbered, keep this file as it is under its new timestamp.
--
--   FloorSession_one_place   a person who said "I am at the warehouse" stands at no department and at no station: a call for help reads
--                            these columns, and it must never send anybody to the table where the person stood before.
-- ADDITIVE: every row of today passes ("atWarehouse" is false).

ALTER TABLE "FloorSession" ADD CONSTRAINT "FloorSession_one_place"
  CHECK (NOT "atWarehouse" OR ("departmentId" IS NULL AND "stationId" IS NULL));
