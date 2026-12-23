-- AlterEnum
ALTER TYPE "ProtectedRecordType" ADD VALUE 'REFUSED_REPORT';

-- CreateIndex
CREATE INDEX "FloorSyncEvent_tenantId_resultType_resultId_idx" ON "FloorSyncEvent"("tenantId", "resultType", "resultId");

