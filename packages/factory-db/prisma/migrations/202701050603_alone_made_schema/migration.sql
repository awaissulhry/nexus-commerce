-- AlterTable
ALTER TABLE "Inspection" ADD COLUMN     "saidAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "QualityRelease" ADD COLUMN     "saidAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "QualityHold" ADD COLUMN     "saidAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "InProcessCheck" ADD COLUMN     "saidAlone" BOOLEAN NOT NULL DEFAULT false;
