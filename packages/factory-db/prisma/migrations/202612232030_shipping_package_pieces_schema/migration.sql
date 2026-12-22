-- AlterTable
ALTER TABLE "PackageLine" ADD COLUMN     "boxPieces" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "warehousePartId" UUID;

-- AlterTable
ALTER TABLE "ShipmentWarehousePart" ADD COLUMN     "arrivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "arrivedById" UUID,
ADD COLUMN     "collectedByName" TEXT,
ADD COLUMN     "vehiclePlate" TEXT;

-- CreateIndex
CREATE INDEX "PackageLine_tenantId_warehousePartId_idx" ON "PackageLine"("tenantId", "warehousePartId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentWarehousePart_tenantId_partyId_id_key" ON "ShipmentWarehousePart"("tenantId", "partyId", "id");

-- AddForeignKey
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_tenantId_partyId_warehousePartId_fkey" FOREIGN KEY ("tenantId", "partyId", "warehousePartId") REFERENCES "ShipmentWarehousePart"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
