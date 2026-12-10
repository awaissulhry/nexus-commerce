-- R-14 FBA send quantity settings (additive): one set per business on BrandSettings, with the board numbers as
-- defaults (days to Amazon 9, safety days 7, target cover 35, keep-back 14, round up, case + loose). Old code ignores
-- the columns; a constant DEFAULT makes ADD COLUMN ... NOT NULL a metadata-only change. No new model, no policy.
ALTER TABLE "BrandSettings" ADD COLUMN "fbaDaysToAmazon" INTEGER NOT NULL DEFAULT 9,
ADD COLUMN "fbaKeepBackDays" INTEGER NOT NULL DEFAULT 14,
ADD COLUMN "fbaPackMode" TEXT NOT NULL DEFAULT 'CASE_AND_LOOSE',
ADD COLUMN "fbaRounding" TEXT NOT NULL DEFAULT 'UP',
ADD COLUMN "fbaSafetyDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN "fbaTargetCoverDays" INTEGER NOT NULL DEFAULT 35;
