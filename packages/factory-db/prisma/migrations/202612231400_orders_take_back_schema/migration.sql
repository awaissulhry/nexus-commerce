-- AlterEnum
ALTER TYPE "OrderPrintKind" ADD VALUE 'TAKEN_BACK';

-- DropIndex
DROP INDEX "OrderLineStructureKept_tenantId_salesOrderLineId_key";

-- AlterTable
ALTER TABLE "OrderLineStructureKept" ADD COLUMN     "printId" UUID;

-- AlterTable
ALTER TABLE "OrderPrint" ADD COLUMN     "takesBackId" UUID;

-- CreateIndex
CREATE INDEX "OrderLineStructureKept_tenantId_salesOrderLineId_idx" ON "OrderLineStructureKept"("tenantId", "salesOrderLineId");

-- CreateIndex (by hand: NULLS NOT DISTINCT, which Prisma does not write: a line kept without a print is kept once too)
CREATE UNIQUE INDEX "OrderLineStructureKept_tenantId_printId_salesOrderLineId_key" ON "OrderLineStructureKept"("tenantId", "printId", "salesOrderLineId") NULLS NOT DISTINCT;

-- CreateIndex
CREATE UNIQUE INDEX "OrderPrint_tenantId_id_key" ON "OrderPrint"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OrderPrint_tenantId_takesBackId_key" ON "OrderPrint"("tenantId", "takesBackId");

-- AddForeignKey
ALTER TABLE "OrderPrint" ADD CONSTRAINT "OrderPrint_tenantId_takesBackId_fkey" FOREIGN KEY ("tenantId", "takesBackId") REFERENCES "OrderPrint"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderLineStructureKept" ADD CONSTRAINT "OrderLineStructureKept_tenantId_printId_fkey" FOREIGN KEY ("tenantId", "printId") REFERENCES "OrderPrint"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

