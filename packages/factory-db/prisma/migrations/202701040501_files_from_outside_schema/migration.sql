-- AlterTable
ALTER TABLE "SecuritySettings" ADD COLUMN     "outsideFiles" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "outsideFilesAt" TIMESTAMPTZ(3);
