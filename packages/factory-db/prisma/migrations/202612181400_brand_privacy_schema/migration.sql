-- CreateEnum
CREATE TYPE "DesignerShareWhat" AS ENUM ('PRICE', 'ADDRESS', 'END_CUSTOMER');

-- CreateTable
CREATE TABLE "DesignerShare" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "what" "DesignerShareWhat" NOT NULL,
    "recordType" TEXT,
    "recordId" UUID,
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "DesignerShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DesignerShare_tenantId_partyId_idx" ON "DesignerShare"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "DesignerShare_tenantId_recordType_recordId_idx" ON "DesignerShare"("tenantId", "recordType", "recordId");

-- AddForeignKey
ALTER TABLE "DesignerShare" ADD CONSTRAINT "DesignerShare_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

