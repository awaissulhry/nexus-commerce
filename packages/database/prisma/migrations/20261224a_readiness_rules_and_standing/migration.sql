-- The studio's dot gives the same answer as Publish (red dot repair, 24 December 2026).
-- Additive only: two nullable columns. Existing rows read NULL = "written by older rules": the readiness-pending job
-- marks them pending after the release and the drain writes them again, so nobody has to open a product for it.
-- IF NOT EXISTS keeps a re-run harmless on a database where the file was applied directly.
ALTER TABLE "ReadinessIndex" ADD COLUMN IF NOT EXISTS "rulesVersion" INTEGER;
ALTER TABLE "ReadinessIndex" ADD COLUMN IF NOT EXISTS "standing" TEXT;
