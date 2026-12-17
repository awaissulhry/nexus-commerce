-- CreateEnum
CREATE TYPE "OrderLineAskStatus" AS ENUM ('ASKED', 'CONFIRMED', 'REFUSED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "Colourway" ADD COLUMN     "brandPartyId" UUID;

-- AlterTable
ALTER TABLE "OrderChangeRequest" ADD COLUMN     "addsToId" UUID;

-- AlterTable
ALTER TABLE "OrderChangeRequestLine" ADD COLUMN     "materialText" TEXT,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "shipToAsOrder" BOOLEAN;

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "customerNote" TEXT,
ADD COLUMN     "materialText" TEXT,
ADD COLUMN     "sizeText" TEXT;

-- CreateTable
CREATE TABLE "OrderLineAsk" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "clientKey" TEXT,
    "status" "OrderLineAskStatus" NOT NULL,
    "kind" "PortalDraftLineKind" NOT NULL,
    "styleId" UUID,
    "colourwayId" UUID,
    "description" TEXT,
    "garmentType" TEXT,
    "colourText" TEXT,
    "size" TEXT,
    "quantity" INTEGER,
    "choices" JSONB,
    "note" TEXT,
    "ownValues" JSONB,
    "shipTo" JSONB,
    "shipToAddressId" UUID,
    "againOfId" UUID,
    "refuseReason" TEXT,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" UUID,
    "withdrawnAt" TIMESTAMPTZ(3),
    "salesOrderLineId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "OrderLineAsk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderLineAsk_tenantId_orderId_status_idx" ON "OrderLineAsk"("tenantId", "orderId", "status");

-- CreateIndex
CREATE INDEX "OrderLineAsk_tenantId_partyId_status_idx" ON "OrderLineAsk"("tenantId", "partyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineAsk_tenantId_partyId_id_key" ON "OrderLineAsk"("tenantId", "partyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineAsk_tenantId_orderId_clientKey_key" ON "OrderLineAsk"("tenantId", "orderId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineAsk_tenantId_salesOrderLineId_key" ON "OrderLineAsk"("tenantId", "salesOrderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineAsk_tenantId_againOfId_key" ON "OrderLineAsk"("tenantId", "againOfId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderChangeRequest_tenantId_addsToId_key" ON "OrderChangeRequest"("tenantId", "addsToId");

-- AddForeignKey
ALTER TABLE "OrderChangeRequest" ADD CONSTRAINT "OrderChangeRequest_tenantId_partyId_addsToId_fkey" FOREIGN KEY ("tenantId", "partyId", "addsToId") REFERENCES "OrderChangeRequest"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_companyId_partyId_orderId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "orderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_styleId_fkey" FOREIGN KEY ("tenantId", "styleId") REFERENCES "Style"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_styleId_colourwayId_fkey" FOREIGN KEY ("tenantId", "styleId", "colourwayId") REFERENCES "Colourway"("tenantId", "styleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_partyId_shipToAddressId_fkey" FOREIGN KEY ("tenantId", "partyId", "shipToAddressId") REFERENCES "PartyAddress"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_partyId_againOfId_fkey" FOREIGN KEY ("tenantId", "partyId", "againOfId") REFERENCES "OrderLineAsk"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineAsk" ADD CONSTRAINT "OrderLineAsk_tenantId_partyId_salesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Colourway" ADD CONSTRAINT "Colourway_tenantId_brandPartyId_fkey" FOREIGN KEY ("tenantId", "brandPartyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

