-- CreateEnum
CREATE TYPE "PurchaseNoInvoice" AS ENUM ('GIFT', 'REPLACEMENT');

-- AlterTable
ALTER TABLE "PurchaseOrderLine" ADD COLUMN     "noInvoice" "PurchaseNoInvoice",
ADD COLUMN     "replacesClaimId" UUID,
ADD COLUMN     "worthPerBase" DECIMAL(18,6);

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_tenantId_replacesClaimId_idx" ON "PurchaseOrderLine"("tenantId", "replacesClaimId");

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_tenantId_siteId_partyId_replacesClaimId_fkey" FOREIGN KEY ("tenantId", "siteId", "partyId", "replacesClaimId") REFERENCES "SupplierClaim"("tenantId", "siteId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
