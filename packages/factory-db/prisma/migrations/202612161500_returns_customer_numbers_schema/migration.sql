-- AlterTable
ALTER TABLE "Complaint" ADD COLUMN     "customerSeq" INTEGER;

-- AlterTable
ALTER TABLE "ReturnAuthorisation" ADD COLUMN     "customerSeq" INTEGER;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "askedEmail" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_tenantId_companyId_partyId_customerSeq_key" ON "Complaint"("tenantId", "companyId", "partyId", "customerSeq");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnAuthorisation_tenantId_companyId_partyId_customerSeq_key" ON "ReturnAuthorisation"("tenantId", "companyId", "partyId", "customerSeq");

