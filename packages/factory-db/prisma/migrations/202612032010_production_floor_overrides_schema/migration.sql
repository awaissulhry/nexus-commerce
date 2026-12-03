-- CreateEnum
CREATE TYPE "HoldPassKind" AS ENUM ('QUALITY_HOLD', 'PRODUCTION_HOLD', 'FIRST_PIECE');

-- CreateTable
CREATE TABLE "HoldPass" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "workOrderId" UUID NOT NULL,
    "bundleId" UUID,
    "kind" "HoldPassKind" NOT NULL,
    "recordId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "givenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "givenByUserId" UUID,
    "givenByWorkerId" UUID,
    "employeeId" UUID,
    "deviceId" UUID,

    CONSTRAINT "HoldPass_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HoldPass_tenantId_bundleId_idx" ON "HoldPass"("tenantId", "bundleId");

-- CreateIndex
CREATE INDEX "HoldPass_tenantId_workOrderId_idx" ON "HoldPass"("tenantId", "workOrderId");

-- CreateIndex
CREATE INDEX "HoldPass_tenantId_recordId_idx" ON "HoldPass"("tenantId", "recordId");

-- CreateIndex
CREATE INDEX "HoldPass_tenantId_employeeId_idx" ON "HoldPass"("tenantId", "employeeId");

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_siteId_workOrderId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId") REFERENCES "WorkOrder"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_siteId_givenByWorkerId_fkey" FOREIGN KEY ("tenantId", "siteId", "givenByWorkerId") REFERENCES "Worker"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_employeeId_fkey" FOREIGN KEY ("tenantId", "employeeId") REFERENCES "Employee"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HoldPass" ADD CONSTRAINT "HoldPass_tenantId_siteId_deviceId_fkey" FOREIGN KEY ("tenantId", "siteId", "deviceId") REFERENCES "Device"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

