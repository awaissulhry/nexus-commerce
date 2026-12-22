-- CreateEnum
CREATE TYPE "DocumentLookScope" AS ENUM ('EVERYBODY', 'CUSTOMER', 'PAPER');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "documentLookId" UUID,
ADD COLUMN     "paperKept" JSONB,
ADD COLUMN     "paperWords" JSONB;

-- CreateTable
CREATE TABLE "DocumentLook" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "scope" "DocumentLookScope" NOT NULL DEFAULT 'EVERYBODY',
    "partyId" UUID,
    "revision" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "design" JSONB NOT NULL,
    "papers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usedAt" TIMESTAMPTZ(3),
    "usedById" UUID,
    "stoppedAt" TIMESTAMPTZ(3),
    "stoppedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "DocumentLook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentLook_tenantId_companyId_usedAt_idx" ON "DocumentLook"("tenantId", "companyId", "usedAt");

-- CreateIndex
CREATE INDEX "DocumentLook_tenantId_partyId_idx" ON "DocumentLook"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLook_tenantId_key_key" ON "DocumentLook"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLook_tenantId_companyId_id_key" ON "DocumentLook"("tenantId", "companyId", "id");

-- CreateIndex
CREATE INDEX "Invoice_tenantId_documentLookId_idx" ON "Invoice"("tenantId", "documentLookId");

-- AddForeignKey
ALTER TABLE "DocumentLook" ADD CONSTRAINT "DocumentLook_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DocumentLook" ADD CONSTRAINT "DocumentLook_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_tenantId_companyId_documentLookId_fkey" FOREIGN KEY ("tenantId", "companyId", "documentLookId") REFERENCES "DocumentLook"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

