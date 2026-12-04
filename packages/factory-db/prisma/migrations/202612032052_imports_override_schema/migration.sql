-- AlterTable
ALTER TABLE "ImportJob" ADD COLUMN     "overrideCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "overrideReason" TEXT,
ADD COLUMN     "warningCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ImportRow" ADD COLUMN     "warningCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "warnings" JSONB;

