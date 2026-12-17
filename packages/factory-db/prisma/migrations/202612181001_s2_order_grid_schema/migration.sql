-- AlterTable
ALTER TABLE "OrderChangeRequestLine" ADD COLUMN     "shipTo" JSONB,
ADD COLUMN     "shipToAddressId" UUID;

-- AlterTable
ALTER TABLE "PortalOrderRequest" ADD COLUMN     "lineLayout" JSONB;

-- AlterTable
ALTER TABLE "PortalOrderRequestLine" ADD COLUMN     "clientKey" TEXT,
ADD COLUMN     "shipTo" JSONB,
ADD COLUMN     "shipToAddressId" UUID;

-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "lineLayout" JSONB;

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "shipTo" JSONB,
ADD COLUMN     "shipToAddressId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "PortalOrderRequestLine_tenantId_requestId_clientKey_key" ON "PortalOrderRequestLine"("tenantId", "requestId", "clientKey");

-- AddForeignKey
ALTER TABLE "PortalOrderRequestLine" ADD CONSTRAINT "PortalOrderRequestLine_tenantId_partyId_shipToAddressId_fkey" FOREIGN KEY ("tenantId", "partyId", "shipToAddressId") REFERENCES "PartyAddress"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderChangeRequestLine" ADD CONSTRAINT "OrderChangeRequestLine_tenantId_partyId_shipToAddressId_fkey" FOREIGN KEY ("tenantId", "partyId", "shipToAddressId") REFERENCES "PartyAddress"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_tenantId_partyId_shipToAddressId_fkey" FOREIGN KEY ("tenantId", "partyId", "shipToAddressId") REFERENCES "PartyAddress"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

