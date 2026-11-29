-- Written by hand (Prisma does not model CHECK constraints), after the generated 202611290100_packaging_garments_per_carton_schema
-- and before the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp.

-- owb-pd-f5 (order workflow build, S4 fix round 5; lead 88's yes): a packaging default's garments per carton
-- (PackagingDefault.garmentsPerCarton), which the live cost components read for the carton's share of one garment when no number
-- is typed. Additive: a CHECK only, for every login. No earlier function is redefined.
--   PackagingDefault_garments_per_carton_range   null (not said), or 1 to 10 000 garments.
ALTER TABLE "PackagingDefault" ADD CONSTRAINT "PackagingDefault_garments_per_carton_range"
  CHECK ("garmentsPerCarton" IS NULL OR "garmentsPerCarton" BETWEEN 1 AND 10000);
