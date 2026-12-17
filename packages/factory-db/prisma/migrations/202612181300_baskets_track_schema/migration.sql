-- CreateEnum
CREATE TYPE "BasketTrackAct" AS ENUM ('GIVEN', 'TAKEN_BACK', 'PASSED_ON', 'REMOVED', 'HELP_TAKEN', 'TAKEN_OVER', 'MOVED', 'SENT_BACK', 'MOVE_UNDONE', 'TEAM_GIVEN', 'TEAM_TAKEN_OFF', 'STARTED_FOR', 'DONE_FOR');

-- CreateTable
CREATE TABLE "BasketTrack" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "partyId" UUID,
    "salesOrderId" UUID,
    "workOrderId" UUID,
    "bundleId" UUID,
    "act" "BasketTrackAct" NOT NULL,
    "operationId" UUID,
    "departmentId" UUID,
    "toOperationId" UUID,
    "toDepartmentId" UUID,
    "teamId" UUID,
    "workerId" UUID,
    "employeeId" UUID,
    "fromWorkerId" UUID,
    "fromEmployeeId" UUID,
    "byUserId" UUID,
    "byWorkerId" UUID,
    "byEmployeeId" UUID,
    "deviceId" UUID,
    "endsId" UUID,
    "sourceType" TEXT NOT NULL,
    "sourceId" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "reason" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deviceTime" TIMESTAMPTZ(3),

    CONSTRAINT "BasketTrack_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BasketTrack_tenantId_salesOrderId_at_idx" ON "BasketTrack"("tenantId", "salesOrderId", "at");

-- CreateIndex
CREATE INDEX "BasketTrack_tenantId_bundleId_at_idx" ON "BasketTrack"("tenantId", "bundleId", "at");

-- CreateIndex
CREATE INDEX "BasketTrack_tenantId_employeeId_at_idx" ON "BasketTrack"("tenantId", "employeeId", "at");

-- CreateIndex
CREATE INDEX "BasketTrack_tenantId_companyId_at_idx" ON "BasketTrack"("tenantId", "companyId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "BasketTrack_tenantId_siteId_id_key" ON "BasketTrack"("tenantId", "siteId", "id");

-- AddForeignKey
ALTER TABLE "BasketTrack" ADD CONSTRAINT "BasketTrack_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BasketTrack" ADD CONSTRAINT "BasketTrack_tenantId_siteId_workOrderId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId") REFERENCES "WorkOrder"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BasketTrack" ADD CONSTRAINT "BasketTrack_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BasketTrack" ADD CONSTRAINT "BasketTrack_tenantId_siteId_endsId_fkey" FOREIGN KEY ("tenantId", "siteId", "endsId") REFERENCES "BasketTrack"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

