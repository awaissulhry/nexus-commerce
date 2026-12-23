-- Written by hand. ADDITIVE: two columns; no policy changes here.
--
-- What the customer reads of its order never walks back: beside the stage where the slowest of its pieces is now, the farthest stage they
-- reached and since when. A piece that goes back to be mended moves the first, never the second. The keeper writes both columns.
--
-- The rows of before: what the customer reads today is the farthest it knows. A stage set by hand is what it reads as it is: nothing beside it.

ALTER TABLE "BrandOrderProduction" ADD COLUMN "farthestStage" "BrandStage", ADD COLUMN "farthestAt" TIMESTAMPTZ(3);

UPDATE "BrandOrderProduction" SET "farthestStage" = "stage", "farthestAt" = "stageAt" WHERE "stageSet" IS NULL;

ALTER TABLE "BrandOrderProduction" ADD CONSTRAINT "BrandOrderProduction_farthest_check"
  CHECK (("farthestStage" IS NULL) = ("farthestAt" IS NULL) AND ("farthestStage" IS NULL OR "stageSet" IS NULL));
