-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "keptInsideAt" TIMESTAMPTZ(3),
ADD COLUMN     "keptInsideById" UUID;

