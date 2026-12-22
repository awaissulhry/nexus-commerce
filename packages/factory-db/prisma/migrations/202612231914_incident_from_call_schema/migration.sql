-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "healthErasedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Incident" ADD COLUMN     "helpCallId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Incident_tenantId_siteId_helpCallId_key" ON "Incident"("tenantId", "siteId", "helpCallId");

-- AddForeignKey
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_tenantId_siteId_helpCallId_fkey" FOREIGN KEY ("tenantId", "siteId", "helpCallId") REFERENCES "HelpCall"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

