-- AlterTable
ALTER TABLE "MaintenanceJob" ADD COLUMN     "partRequestId" UUID,
ADD COLUMN     "waitsFor" TEXT;

