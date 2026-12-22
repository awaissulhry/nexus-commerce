-- CreateEnum
CREATE TYPE "SalesOrderStepSetEnd" AS ENUM ('UNDONE', 'REPLACED', 'FACTS');

-- CreateTable
CREATE TABLE "SalesOrderStepSet" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "step" "SalesOrderStatus" NOT NULL,
    "factStatusAtSet" "SalesOrderStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "showCustomer" BOOLEAN NOT NULL DEFAULT true,
    "groupId" UUID,
    "setById" UUID NOT NULL,
    "setAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "endedHow" "SalesOrderStepSetEnd",
    "endedById" UUID,

    CONSTRAINT "SalesOrderStepSet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesOrderStepSet_tenantId_orderId_setAt_idx" ON "SalesOrderStepSet"("tenantId", "orderId", "setAt");

-- CreateIndex
CREATE INDEX "SalesOrderStepSet_tenantId_groupId_idx" ON "SalesOrderStepSet"("tenantId", "groupId");

-- AddForeignKey
ALTER TABLE "SalesOrderStepSet" ADD CONSTRAINT "SalesOrderStepSet_tenantId_companyId_partyId_orderId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "orderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

