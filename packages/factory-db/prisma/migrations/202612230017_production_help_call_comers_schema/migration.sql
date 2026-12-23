-- CreateEnum
CREATE TYPE "HelpCallComerEnd" AS ENUM ('WITHDREW', 'CLOSED');

-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "lapsedAt" TIMESTAMPTZ(3),
ADD COLUMN     "pressedAgainAt" TIMESTAMPTZ(3),
ADD COLUMN     "rungAt" TIMESTAMPTZ(3),
ADD COLUMN     "rungCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "HelpCallComer" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "comingAt" TIMESTAMPTZ(3) NOT NULL,
    "hereAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "ended" "HelpCallComerEnd",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HelpCallComer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HelpCallComer_tenantId_siteId_callId_idx" ON "HelpCallComer"("tenantId", "siteId", "callId");

-- AddForeignKey
ALTER TABLE "HelpCallComer" ADD CONSTRAINT "HelpCallComer_tenantId_siteId_callId_fkey" FOREIGN KEY ("tenantId", "siteId", "callId") REFERENCES "HelpCall"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

