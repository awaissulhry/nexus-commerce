-- CreateEnum
CREATE TYPE "OtherCostCategory" AS ENUM ('FREIGHT', 'DUTY', 'PACKAGING', 'COMMISSION', 'SUBCONTRACT', 'OTHER');

-- CreateTable
CREATE TABLE "StyleOtherCost" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "styleId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" "OtherCostCategory" NOT NULL,
    "amount" DECIMAL(18,6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "StyleOtherCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StyleOtherCost_tenantId_styleId_companyId_idx" ON "StyleOtherCost"("tenantId", "styleId", "companyId");

-- AddForeignKey
ALTER TABLE "StyleOtherCost" ADD CONSTRAINT "StyleOtherCost_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StyleOtherCost" ADD CONSTRAINT "StyleOtherCost_tenantId_styleId_fkey" FOREIGN KEY ("tenantId", "styleId") REFERENCES "Style"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

