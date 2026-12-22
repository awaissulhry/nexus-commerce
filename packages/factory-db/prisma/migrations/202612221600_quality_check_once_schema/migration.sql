-- AlterEnum
ALTER TYPE "ChecklistOutcome" ADD VALUE 'TAKEN_OFF';

-- AlterTable
ALTER TABLE "Inspection" ADD COLUMN     "bundleId" UUID;

-- AlterTable
ALTER TABLE "OperationChecklistResult" ADD COLUMN     "points" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "QualityRelease" ADD COLUMN     "bundleId" UUID;

-- AlterTable
ALTER TABLE "QualityReleaseReversal" ADD COLUMN     "quiet" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reversedByWorkerId" UUID,
ALTER COLUMN "reversedById" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "Inspection_tenantId_bundleId_idx" ON "Inspection"("tenantId", "bundleId");

-- CreateIndex
CREATE INDEX "QualityRelease_tenantId_bundleId_idx" ON "QualityRelease"("tenantId", "bundleId");

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRelease" ADD CONSTRAINT "QualityRelease_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityReleaseReversal" ADD CONSTRAINT "QualityReleaseReversal_tenantId_siteId_reversedByWorkerId_fkey" FOREIGN KEY ("tenantId", "siteId", "reversedByWorkerId") REFERENCES "Worker"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

