-- CreateTable
CREATE TABLE "ParcelBasket" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "shipmentId" UUID NOT NULL,
    "parcelId" UUID NOT NULL,
    "workOrderId" UUID NOT NULL,
    "bundleId" UUID NOT NULL,
    "workOrderSizeId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "ParcelBasket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ParcelBasket_tenantId_bundleId_idx" ON "ParcelBasket"("tenantId", "bundleId");

-- CreateIndex
CREATE INDEX "ParcelBasket_tenantId_shipmentId_idx" ON "ParcelBasket"("tenantId", "shipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ParcelBasket_tenantId_parcelId_bundleId_key" ON "ParcelBasket"("tenantId", "parcelId", "bundleId");

-- AddForeignKey
ALTER TABLE "ParcelBasket" ADD CONSTRAINT "ParcelBasket_tenantId_siteId_shipmentId_parcelId_fkey" FOREIGN KEY ("tenantId", "siteId", "shipmentId", "parcelId") REFERENCES "Parcel"("tenantId", "siteId", "shipmentId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ParcelBasket" ADD CONSTRAINT "ParcelBasket_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ParcelBasket" ADD CONSTRAINT "ParcelBasket_tenantId_siteId_workOrderId_workOrderSizeId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "workOrderSizeId") REFERENCES "WorkOrderSize"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ParcelBasket" ADD CONSTRAINT "ParcelBasket_tenantId_siteId_partyId_shipmentId_fkey" FOREIGN KEY ("tenantId", "siteId", "partyId", "shipmentId") REFERENCES "Shipment"("tenantId", "siteId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

