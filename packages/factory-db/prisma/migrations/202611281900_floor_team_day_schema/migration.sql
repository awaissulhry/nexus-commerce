-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "teamId" UUID;

-- CreateTable
CREATE TABLE "TeamDayMissing" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "missing" INTEGER NOT NULL,
    "setByWorkerId" UUID,
    "employeeId" UUID,
    "setByUserId" UUID,
    "deviceId" UUID,
    "clientEventId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamDayMissing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamDayMissing_tenantId_siteId_day_idx" ON "TeamDayMissing"("tenantId", "siteId", "day");

-- CreateIndex
CREATE INDEX "TeamDayMissing_tenantId_employeeId_idx" ON "TeamDayMissing"("tenantId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamDayMissing_tenantId_teamId_day_key" ON "TeamDayMissing"("tenantId", "teamId", "day");

-- CreateIndex
CREATE INDEX "HelpCall_tenantId_teamId_status_idx" ON "HelpCall"("tenantId", "teamId", "status");

-- AddForeignKey
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_tenantId_siteId_teamId_fkey" FOREIGN KEY ("tenantId", "siteId", "teamId") REFERENCES "Team"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_tenantId_siteId_teamId_fkey" FOREIGN KEY ("tenantId", "siteId", "teamId") REFERENCES "Team"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_tenantId_siteId_setByWorkerId_fkey" FOREIGN KEY ("tenantId", "siteId", "setByWorkerId") REFERENCES "Worker"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_tenantId_employeeId_fkey" FOREIGN KEY ("tenantId", "employeeId") REFERENCES "Employee"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_tenantId_siteId_deviceId_fkey" FOREIGN KEY ("tenantId", "siteId", "deviceId") REFERENCES "Device"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

