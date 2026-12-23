-- Written by hand (Prisma does not model checks), after the generated 202612241300_inspection_lot_baskets_schema and before the policy migration.
-- When the migrations are renumbered, keep this file as it is under its new timestamp.
--
--   Inspection_lot_baskets   only an inspection of a lot names baskets of its lot (the check of one basket has "bundleId"), as a list
-- That a decided or cancelled inspection keeps them needs nothing new: the Inspection_guard trigger lets no column of such a row change.
-- ADDITIVE: every row of today passes (the column is empty).

ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_lot_baskets" CHECK ("lotBaskets" IS NULL OR ("bundleId" IS NULL AND jsonb_typeof("lotBaskets") = 'array'));
