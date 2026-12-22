-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "markValues" JSONB;

-- AlterTable
ALTER TABLE "ShippingMarkTemplate" ADD COLUMN     "logoFileId" UUID,
ADD COLUMN     "rows" JSONB,
ADD COLUMN     "secondLogoFileId" UUID,
ADD COLUMN     "showCode" BOOLEAN NOT NULL DEFAULT true;

-- AddForeignKey
ALTER TABLE "ShippingMarkTemplate" ADD CONSTRAINT "ShippingMarkTemplate_tenantId_logoFileId_fkey" FOREIGN KEY ("tenantId", "logoFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShippingMarkTemplate" ADD CONSTRAINT "ShippingMarkTemplate_tenantId_secondLogoFileId_fkey" FOREIGN KEY ("tenantId", "secondLogoFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

