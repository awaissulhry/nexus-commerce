-- CreateEnum
CREATE TYPE "ChatWaitState" AS ENUM ('WAITS', 'GOING', 'SENT', 'UNDONE', 'FAILED');

-- CreateEnum
CREATE TYPE "MessageOkWord" AS ENUM ('OK', 'LATER');

-- AlterTable
ALTER TABLE "MessageErasure" ADD COLUMN     "byWorkerId" UUID,
ALTER COLUMN "byId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ChatWait" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID,
    "partyId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "fromPortal" BOOLEAN NOT NULL DEFAULT false,
    "portalCompanyId" UUID,
    "answers" UUID[] DEFAULT ARRAY[]::UUID[],
    "bodyText" TEXT NOT NULL DEFAULT '',
    "attachmentFileIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "extra" JSONB NOT NULL DEFAULT '{}',
    "state" "ChatWaitState" NOT NULL DEFAULT 'WAITS',
    "goesAt" TIMESTAMPTZ(3) NOT NULL,
    "messageId" UUID,
    "problem" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatWait_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageOk" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "threadId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "partyId" UUID,
    "byKind" "MessageAuthorKind" NOT NULL,
    "byId" UUID NOT NULL,
    "word" "MessageOkWord" NOT NULL DEFAULT 'OK',
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageOk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatWait_tenantId_authorId_recordType_recordId_idx" ON "ChatWait"("tenantId", "authorId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "ChatWait_tenantId_state_goesAt_idx" ON "ChatWait"("tenantId", "state", "goesAt");

-- CreateIndex
CREATE INDEX "ChatWait_tenantId_partyId_idx" ON "ChatWait"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "ChatWait_tenantId_messageId_idx" ON "ChatWait"("tenantId", "messageId");

-- CreateIndex
CREATE INDEX "MessageOk_tenantId_threadId_messageId_idx" ON "MessageOk"("tenantId", "threadId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageOk_tenantId_messageId_byId_key" ON "MessageOk"("tenantId", "messageId", "byId");

-- AddForeignKey
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_tenantId_messageId_fkey" FOREIGN KEY ("tenantId", "messageId") REFERENCES "Message"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageOk" ADD CONSTRAINT "MessageOk_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

