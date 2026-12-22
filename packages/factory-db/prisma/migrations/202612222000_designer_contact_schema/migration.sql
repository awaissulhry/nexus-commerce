-- CreateEnum
CREATE TYPE "DesignerContactStep" AS ENUM ('NONE', 'PASS', 'WRITE');

-- CreateEnum
CREATE TYPE "DesignerContactUntil" AS ENUM ('DESIGN_APPROVED', 'DAY', 'NO_END');

-- CreateEnum
CREATE TYPE "DesignerContactEnd" AS ENUM ('CHANGED', 'STOPPED', 'UNDONE', 'DESIGN_APPROVED');

-- CreateEnum
CREATE TYPE "DesignerPassKind" AS ENUM ('MESSAGE', 'DESIGN', 'ASK', 'SHOWN');

-- CreateEnum
CREATE TYPE "DesignerPassState" AS ENUM ('WAITS', 'SENT', 'DECLINED', 'TAKEN_BACK');

-- CreateTable
CREATE TABLE "DesignerContact" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "step" "DesignerContactStep" NOT NULL,
    "recordType" TEXT,
    "recordId" UUID,
    "until" "DesignerContactUntil" NOT NULL,
    "untilDay" DATE,
    "actId" UUID NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "endReason" "DesignerContactEnd",
    "endedById" UUID,
    "endActId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "DesignerContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesignerPass" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "kind" "DesignerPassKind" NOT NULL,
    "state" "DesignerPassState" NOT NULL,
    "bodyText" TEXT NOT NULL DEFAULT '',
    "attachmentFileIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "threadId" UUID,
    "messageId" UUID,
    "approvalRequestId" UUID,
    "sentMessageId" UUID,
    "movedById" UUID,
    "movedAt" TIMESTAMPTZ(3),
    "movedWords" TEXT,
    "movedActId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "DesignerPass_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_userId_idx" ON "DesignerContact"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_partyId_idx" ON "DesignerContact"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_actId_idx" ON "DesignerContact"("tenantId", "actId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_recordType_recordId_idx" ON "DesignerPass"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_state_partyId_idx" ON "DesignerPass"("tenantId", "state", "partyId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_userId_idx" ON "DesignerPass"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_threadId_messageId_idx" ON "DesignerPass"("tenantId", "threadId", "messageId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_sentMessageId_idx" ON "DesignerPass"("tenantId", "sentMessageId");

-- AddForeignKey
ALTER TABLE "DesignerContact" ADD CONSTRAINT "DesignerContact_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_sentMessageId_fkey" FOREIGN KEY ("tenantId", "sentMessageId") REFERENCES "Message"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

