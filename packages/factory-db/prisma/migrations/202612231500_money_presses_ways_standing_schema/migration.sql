-- CreateEnum
CREATE TYPE "MoneyPressKind" AS ENUM ('INVOICE_SEND', 'REMINDER_SEND');

-- CreateEnum
CREATE TYPE "MoneyPressStatus" AS ENUM ('WAITING', 'TAKEN_BACK', 'REFUSED', 'ACTED', 'DONE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PaymentMethod" ADD VALUE 'CASH';
ALTER TYPE "PaymentMethod" ADD VALUE 'BY_HAND';

-- AlterTable
ALTER TABLE "AgreedPrice" ADD COLUMN     "standingAgreedAt" TIMESTAMPTZ(3),
ADD COLUMN     "standingAgreedById" UUID,
ADD COLUMN     "standingPrice" DECIMAL(18,6);

-- CreateTable
CREATE TABLE "MoneyPress" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "kind" "MoneyPressKind" NOT NULL,
    "recordId" UUID NOT NULL,
    "recordVersion" INTEGER NOT NULL,
    "madeRecord" BOOLEAN NOT NULL DEFAULT false,
    "asked" JSONB NOT NULL,
    "status" "MoneyPressStatus" NOT NULL DEFAULT 'WAITING',
    "goesAt" TIMESTAMPTZ(3) NOT NULL,
    "takenBackAt" TIMESTAMPTZ(3),
    "takenBackById" UUID,
    "actedAt" TIMESTAMPTZ(3),
    "doneAt" TIMESTAMPTZ(3),
    "problem" JSONB,
    "outcome" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "MoneyPress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MoneyPress_tenantId_companyId_status_idx" ON "MoneyPress"("tenantId", "companyId", "status");

-- CreateIndex
CREATE INDEX "MoneyPress_tenantId_recordId_idx" ON "MoneyPress"("tenantId", "recordId");

-- CreateIndex
CREATE INDEX "MoneyPress_tenantId_partyId_idx" ON "MoneyPress"("tenantId", "partyId");

-- AddForeignKey
ALTER TABLE "MoneyPress" ADD CONSTRAINT "MoneyPress_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MoneyPress" ADD CONSTRAINT "MoneyPress_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

