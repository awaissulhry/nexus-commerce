-- CreateTable
CREATE TABLE "ShipmentWarehousePart" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "shipmentId" UUID NOT NULL,
    "warehouseSiteId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "pieces" INTEGER NOT NULL,
    "shipTo" JSONB NOT NULL,
    "transportBy" "TransportBy" NOT NULL,
    "carrierName" TEXT,
    "trackingNumber" TEXT,
    "packages" INTEGER NOT NULL,
    "grossWeightKg" DECIMAL(18,4) NOT NULL,
    "labelFileId" UUID,
    "ddtId" UUID,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "sentById" UUID NOT NULL,
    "takenBackAt" TIMESTAMPTZ(3),
    "takenBackById" UUID,
    "takenBackWhy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentWarehousePart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentWarehousePartLine" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "shipmentId" UUID NOT NULL,
    "partId" UUID NOT NULL,
    "shipmentLineId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "serials" TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentWarehousePartLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShipmentWarehousePart_tenantId_ddtId_idx" ON "ShipmentWarehousePart"("tenantId", "ddtId");

-- CreateIndex
CREATE INDEX "ShipmentWarehousePart_tenantId_warehouseSiteId_idx" ON "ShipmentWarehousePart"("tenantId", "warehouseSiteId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentWarehousePart_tenantId_siteId_partyId_shipmentId_se_key" ON "ShipmentWarehousePart"("tenantId", "siteId", "partyId", "shipmentId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentWarehousePart_tenantId_siteId_shipmentId_id_key" ON "ShipmentWarehousePart"("tenantId", "siteId", "shipmentId", "id");

-- CreateIndex
CREATE INDEX "ShipmentWarehousePartLine_tenantId_shipmentLineId_idx" ON "ShipmentWarehousePartLine"("tenantId", "shipmentLineId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentWarehousePartLine_tenantId_partId_shipmentLineId_key" ON "ShipmentWarehousePartLine"("tenantId", "partId", "shipmentLineId");

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePart" ADD CONSTRAINT "ShipmentWarehousePart_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePart" ADD CONSTRAINT "ShipmentWarehousePart_tenantId_companyId_warehouseSiteId_fkey" FOREIGN KEY ("tenantId", "companyId", "warehouseSiteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePart" ADD CONSTRAINT "ShipmentWarehousePart_tenantId_siteId_partyId_shipmentId_fkey" FOREIGN KEY ("tenantId", "siteId", "partyId", "shipmentId") REFERENCES "Shipment"("tenantId", "siteId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePart" ADD CONSTRAINT "ShipmentWarehousePart_tenantId_partyId_ddtId_fkey" FOREIGN KEY ("tenantId", "partyId", "ddtId") REFERENCES "Ddt"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePart" ADD CONSTRAINT "ShipmentWarehousePart_tenantId_labelFileId_fkey" FOREIGN KEY ("tenantId", "labelFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePartLine" ADD CONSTRAINT "ShipmentWarehousePartLine_tenantId_siteId_shipmentId_partI_fkey" FOREIGN KEY ("tenantId", "siteId", "shipmentId", "partId") REFERENCES "ShipmentWarehousePart"("tenantId", "siteId", "shipmentId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShipmentWarehousePartLine" ADD CONSTRAINT "ShipmentWarehousePartLine_tenantId_siteId_shipmentId_shipm_fkey" FOREIGN KEY ("tenantId", "siteId", "shipmentId", "shipmentLineId") REFERENCES "ShipmentLine"("tenantId", "siteId", "shipmentId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

