-- CreateEnum
CREATE TYPE "ReturnLineKind" AS ENUM ('SOLD', 'FREE');

-- CreateEnum
CREATE TYPE "ReturnPriceSide" AS ENUM ('BRAND', 'FACTORY');

-- AlterEnum
ALTER TYPE "ReturnOutcomeWanted" ADD VALUE 'NOTICE_ONLY';

-- AlterTable
ALTER TABLE "ReturnLine" ADD COLUMN     "kind" "ReturnLineKind" NOT NULL DEFAULT 'SOLD',
ADD COLUMN     "outcomeWanted" "ReturnOutcomeWanted",
ADD COLUMN     "removeReason" TEXT,
ADD COLUMN     "removedAt" TIMESTAMPTZ(3),
ADD COLUMN     "removedById" UUID;

-- CreateTable
CREATE TABLE "ReturnPriceProposal" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "returnLineId" UUID NOT NULL,
    "side" "ReturnPriceSide" NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "note" TEXT,
    "acceptsId" UUID,
    "enteredById" UUID,
    "withdrawnAt" TIMESTAMPTZ(3),
    "withdrawnById" UUID,
    "withdrawReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReturnPriceProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReturnPriceProposal_tenantId_returnId_idx" ON "ReturnPriceProposal"("tenantId", "returnId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnPriceProposal_tenantId_returnLineId_id_key" ON "ReturnPriceProposal"("tenantId", "returnLineId", "id");

-- AddForeignKey
ALTER TABLE "ReturnPriceProposal" ADD CONSTRAINT "ReturnPriceProposal_tenantId_companyId_partyId_returnId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "returnId") REFERENCES "ReturnAuthorisation"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReturnPriceProposal" ADD CONSTRAINT "ReturnPriceProposal_tenantId_returnId_returnLineId_fkey" FOREIGN KEY ("tenantId", "returnId", "returnLineId") REFERENCES "ReturnLine"("tenantId", "returnId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReturnPriceProposal" ADD CONSTRAINT "ReturnPriceProposal_tenantId_returnLineId_acceptsId_fkey" FOREIGN KEY ("tenantId", "returnLineId", "acceptsId") REFERENCES "ReturnPriceProposal"("tenantId", "returnLineId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

