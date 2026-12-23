-- An arrival of returned goods that was said by mistake is taken back by who said it: a row beside the receipt, which itself never changes.
SET lock_timeout = '5s';
CREATE TABLE "ReturnReceiptBack" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "receiptId" UUID NOT NULL,
    "requestId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReturnReceiptBack_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReturnReceiptBack_tenantId_siteId_returnId_receiptId_key" ON "ReturnReceiptBack"("tenantId", "siteId", "returnId", "receiptId");
ALTER TABLE "ReturnReceiptBack" ADD CONSTRAINT "ReturnReceiptBack_tenantId_siteId_returnId_receiptId_fkey" FOREIGN KEY ("tenantId", "siteId", "returnId", "receiptId") REFERENCES "ReturnReceipt"("tenantId", "siteId", "returnId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
