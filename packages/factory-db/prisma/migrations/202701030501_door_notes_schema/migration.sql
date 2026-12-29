-- CreateEnum
CREATE TYPE "DoorNoteStatus" AS ENUM ('WAITING', 'USED', 'SENT_BACK', 'TAKEN_BACK');

-- CreateTable
CREATE TABLE "DoorNote" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierId" UUID,
    "lines" JSONB NOT NULL,
    "paper" TEXT,
    "word" TEXT,
    "writtenAt" TIMESTAMPTZ(3) NOT NULL,
    "writtenById" UUID,
    "onFloor" BOOLEAN NOT NULL DEFAULT false,
    "taskId" UUID,
    "status" "DoorNoteStatus" NOT NULL DEFAULT 'WAITING',
    "receiptId" UUID,
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,
    "endedWord" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoorNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DoorNote_tenantId_siteId_status_writtenAt_idx" ON "DoorNote"("tenantId", "siteId", "status", "writtenAt");

-- CreateIndex
CREATE INDEX "DoorNote_tenantId_receiptId_idx" ON "DoorNote"("tenantId", "receiptId");

-- AddForeignKey
ALTER TABLE "DoorNote" ADD CONSTRAINT "DoorNote_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DoorNote" ADD CONSTRAINT "DoorNote_tenantId_siteId_receiptId_fkey" FOREIGN KEY ("tenantId", "siteId", "receiptId") REFERENCES "GoodsReceipt"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

