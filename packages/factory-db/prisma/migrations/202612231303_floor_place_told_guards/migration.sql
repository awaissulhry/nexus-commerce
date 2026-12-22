-- Written by hand (Prisma does not model checks), after the generated 202612231302_floor_place_told_schema and before the policy migration.
-- When the migrations are renumbered, keep this file as it is under its new timestamp.
--
--   FloorSession_place_told   "said today" always says a place: a time stands only beside a department.
-- ADDITIVE: every row of today passes (the column is empty).

ALTER TABLE "FloorSession" ADD CONSTRAINT "FloorSession_place_told" CHECK ("placeToldAt" IS NULL OR "departmentId" IS NOT NULL);
