-- CreateEnum
CREATE TYPE "FirstPieceState" AS ENUM ('MAKING', 'SAID_YES', 'CHANGE', 'TAKEN_BACK');

-- CreateTable
CREATE TABLE "FirstPiece" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "salesOrderId" UUID NOT NULL,
    "salesOrderLineId" UUID NOT NULL,
    "size" TEXT NOT NULL,
    "siteId" UUID NOT NULL,
    "workOrderId" UUID NOT NULL,
    "state" "FirstPieceState" NOT NULL DEFAULT 'MAKING',
    "note" TEXT,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "FirstPiece_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FirstPiece_tenantId_salesOrderId_createdAt_idx" ON "FirstPiece"("tenantId", "salesOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "FirstPiece_tenantId_siteId_state_idx" ON "FirstPiece"("tenantId", "siteId", "state");

-- CreateIndex
CREATE INDEX "FirstPiece_tenantId_workOrderId_idx" ON "FirstPiece"("tenantId", "workOrderId");

-- AddForeignKey
ALTER TABLE "FirstPiece" ADD CONSTRAINT "FirstPiece_tenantId_companyId_partyId_salesOrderId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "salesOrderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FirstPiece" ADD CONSTRAINT "FirstPiece_tenantId_partyId_salesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FirstPiece" ADD CONSTRAINT "FirstPiece_tenantId_siteId_workOrderId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId") REFERENCES "WorkOrder"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

