-- AlterTable
ALTER TABLE "SalesSettings" ADD COLUMN     "ordersUnreadSince" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "OrderSeen" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "portal" BOOLEAN NOT NULL,
    "salesOrderId" UUID,
    "requestId" UUID,
    "seenAt" TIMESTAMPTZ(3) NOT NULL,
    "markedUnreadAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderSeen_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderSeen_tenantId_requestId_idx" ON "OrderSeen"("tenantId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderSeen_tenantId_personId_salesOrderId_key" ON "OrderSeen"("tenantId", "personId", "salesOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderSeen_tenantId_personId_requestId_key" ON "OrderSeen"("tenantId", "personId", "requestId");

-- AddForeignKey
ALTER TABLE "OrderSeen" ADD CONSTRAINT "OrderSeen_tenantId_personId_fkey" FOREIGN KEY ("tenantId", "personId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderSeen" ADD CONSTRAINT "OrderSeen_tenantId_companyId_partyId_salesOrderId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "salesOrderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderSeen" ADD CONSTRAINT "OrderSeen_tenantId_partyId_requestId_fkey" FOREIGN KEY ("tenantId", "partyId", "requestId") REFERENCES "PortalOrderRequest"("tenantId", "partyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

