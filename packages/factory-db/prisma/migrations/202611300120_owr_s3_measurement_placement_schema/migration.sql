-- CreateTable
CREATE TABLE "MeasurementPagePlacement" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "salesOrderId" UUID NOT NULL,
    "salesOrderLineId" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "page" INTEGER NOT NULL,
    "pageWidthMm" DECIMAL(8,2) NOT NULL,
    "pageHeightMm" DECIMAL(8,2) NOT NULL,
    "xMm" DECIMAL(8,2) NOT NULL,
    "yMm" DECIMAL(8,2) NOT NULL,
    "sizeMm" DECIMAL(8,2) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "placedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "placedById" UUID,

    CONSTRAINT "MeasurementPagePlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MeasurementPagePlacement_tenantId_salesOrderId_idx" ON "MeasurementPagePlacement"("tenantId", "salesOrderId");

-- CreateIndex
CREATE INDEX "MeasurementPagePlacement_tenantId_fileId_idx" ON "MeasurementPagePlacement"("tenantId", "fileId");

-- CreateIndex
CREATE UNIQUE INDEX "MeasurementPagePlacement_tenantId_salesOrderLineId_fileId_p_key" ON "MeasurementPagePlacement"("tenantId", "salesOrderLineId", "fileId", "page");

-- AddForeignKey
ALTER TABLE "MeasurementPagePlacement" ADD CONSTRAINT "MeasurementPagePlacement_tenantId_companyId_partyId_salesO_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "salesOrderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MeasurementPagePlacement" ADD CONSTRAINT "MeasurementPagePlacement_tenantId_partyId_salesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MeasurementPagePlacement" ADD CONSTRAINT "MeasurementPagePlacement_tenantId_fileId_fkey" FOREIGN KEY ("tenantId", "fileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

