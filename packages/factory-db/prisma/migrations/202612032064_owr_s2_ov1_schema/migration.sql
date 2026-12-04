-- AlterTable
ALTER TABLE "PortalOrderRequest" ADD COLUMN     "inquiryId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "PortalOrderRequest_tenantId_inquiryId_key" ON "PortalOrderRequest"("tenantId", "inquiryId");

-- AddForeignKey
ALTER TABLE "PortalOrderRequest" ADD CONSTRAINT "PortalOrderRequest_tenantId_inquiryId_fkey" FOREIGN KEY ("tenantId", "inquiryId") REFERENCES "Inquiry"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
