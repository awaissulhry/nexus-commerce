-- Buying (purchase orders and suppliers inside Replenishment; 24 December 2026): what "Approve and send", the supplier's
-- answers, the invoice and the one way to make an order need.
-- Additive only: empty columns on four tables, one unique key (empty on every row today), two indexes and one link. No
-- new table, so no new policy. Nothing is sent and no order changes.

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "language" TEXT,
ADD COLUMN     "minOrderCents" INTEGER,
ADD COLUMN     "priceList" JSONB;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "costSplit" TEXT,
ADD COLUMN     "costUsedAt" TIMESTAMP(3),
ADD COLUMN     "createKey" TEXT,
ADD COLUMN     "declineSettledAt" TIMESTAMP(3),
ADD COLUMN     "emailTo" TEXT,
ADD COLUMN     "invoiceCents" INTEGER,
ADD COLUMN     "invoiceCheckedAt" TIMESTAMP(3),
ADD COLUMN     "invoiceCheckedBy" TEXT,
ADD COLUMN     "invoiceDate" TIMESTAMP(3),
ADD COLUMN     "invoiceDueAt" TIMESTAMP(3),
ADD COLUMN     "invoiceFileId" TEXT,
ADD COLUMN     "invoiceNote" TEXT,
ADD COLUMN     "invoiceNumber" TEXT,
ADD COLUMN     "invoiceSavedAt" TIMESTAMP(3),
ADD COLUMN     "language" TEXT,
ADD COLUMN     "paymentTerms" TEXT,
ADD COLUMN     "sendWhenApproved" BOOLEAN,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "supplierAnsweredBy" TEXT,
ADD COLUMN     "supplierDeclineReason" TEXT,
ADD COLUMN     "supplierDeclinedAt" TIMESTAMP(3),
ADD COLUMN     "supplierLinkAskedAt" TIMESTAMP(3),
ADD COLUMN     "supplierOpenedAt" TIMESTAMP(3),
ADD COLUMN     "supplierReference" TEXT;

-- AlterTable
ALTER TABLE "PurchaseOrderRevision" ADD COLUMN     "appliedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SupplierComm" ADD COLUMN     "amountCents" INTEGER,
ADD COLUMN     "currencyCode" TEXT,
ADD COLUMN     "kind" TEXT,
ADD COLUMN     "language" TEXT,
ADD COLUMN     "linkHash" TEXT,
ADD COLUMN     "mailError" TEXT,
ADD COLUMN     "mailState" TEXT,
ADD COLUMN     "messageId" TEXT,
ADD COLUMN     "purchaseOrderId" TEXT,
ADD COLUMN     "sentAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_workspace_createKey_key" ON "PurchaseOrder"("workspaceId", "createKey");

-- CreateIndex
CREATE INDEX "SupplierComm_purchaseOrderId_createdAt_idx" ON "SupplierComm"("purchaseOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierComm_linkHash_idx" ON "SupplierComm"("linkHash");

-- AddForeignKey
ALTER TABLE "SupplierComm" ADD CONSTRAINT "SupplierComm_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

