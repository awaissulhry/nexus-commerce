-- AlterTable
ALTER TABLE "PortalOrderRequest" ADD COLUMN     "customerSeq" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "PortalOrderRequest_tenantId_companyId_partyId_customerSeq_key" ON "PortalOrderRequest"("tenantId", "companyId", "partyId", "customerSeq");

