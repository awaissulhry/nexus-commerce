-- Garments that go off into a basket of their own: how many of them have their label. Asked only of a basket with SOME labels (with none, or
-- one on every garment, nobody has to be asked). Additive; null: not asked, also every row there is.
ALTER TABLE "Bundle" ADD COLUMN "labelsTaken" INTEGER;
ALTER TABLE "Bundle" ADD CONSTRAINT "Bundle_labelsTaken_check" CHECK ("labelsTaken" IS NULL OR ("parentBundleId" IS NOT NULL AND "labelsTaken" BETWEEN 0 AND "quantity"));
