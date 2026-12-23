-- CreateEnum
CREATE TYPE "BankLineAsideKind" AS ENUM ('BANK_COST', 'NOT_OURS');

-- CreateTable
CREATE TABLE "BankLineAside" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "bankLineId" UUID NOT NULL,
    "kind" "BankLineAsideKind" NOT NULL,
    "putAwayAt" TIMESTAMPTZ(3) NOT NULL,
    "putAwayById" UUID NOT NULL,
    "backAt" TIMESTAMPTZ(3),
    "backById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankLineAside_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BankLineAside_tenantId_bankLineId_idx" ON "BankLineAside"("tenantId", "bankLineId");

-- AddForeignKey
ALTER TABLE "BankLineAside" ADD CONSTRAINT "BankLineAside_tenantId_companyId_bankLineId_fkey" FOREIGN KEY ("tenantId", "companyId", "bankLineId") REFERENCES "BankLine"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
