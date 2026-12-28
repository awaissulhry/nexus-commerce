-- Messages (24 December 2026) — every buyer message of every channel in one place: a chat (BuyerThread), its messages both
-- ways (BuyerMessage, which existed for what we send), their files, where each account is read (MessageSource), the
-- automatic messages (rule, texts, one run per order), saved answers, settings, body size tables, and why a parcel waits.
-- Additive only: nine new business-owned tables, new nullable or defaulted columns on BuyerMessage and Order, and one
-- loosened rule (BuyerMessage.orderId may be empty: a question before a sale). Old rows and the old code keep working:
-- the previous release always writes an order, and every new column has a default. Nothing is sent by it.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) grants + row-level security from workspaceModelSql(…), again for
-- BuyerMessage because its references grew; (3) the mailbox lookup, byte-for-byte workspaces/message-mailbox.sql.

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "shipSnoozeKind" TEXT,
ADD COLUMN     "shipSnoozeReason" TEXT,
ADD COLUMN     "shipSnoozeRunId" TEXT;

-- AlterTable
ALTER TABLE "BuyerMessage" ADD COLUMN     "action" TEXT,
ADD COLUMN     "actionState" JSONB,
ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "authorName" TEXT,
ADD COLUMN     "bodyEn" TEXT,
ADD COLUMN     "bodyEnBy" TEXT,
ADD COLUMN     "channelAt" TIMESTAMP(3),
ADD COLUMN     "channelKind" TEXT,
ADD COLUMN     "connectionId" TEXT,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "direction" TEXT NOT NULL DEFAULT 'OUT',
ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "externalMessageId" TEXT,
ADD COLUMN     "readByBuyerAt" TIMESTAMP(3),
ADD COLUMN     "runId" TEXT,
ADD COLUMN     "savedByUserId" TEXT,
ADD COLUMN     "seenMessageId" TEXT,
ADD COLUMN     "sendAfter" TIMESTAMP(3),
ADD COLUMN     "sendKey" TEXT,
ADD COLUMN     "sendingAt" TIMESTAMP(3),
ADD COLUMN     "templateId" TEXT,
ADD COLUMN     "threadId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "orderId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "BuyerThread" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT,
    "connectionId" TEXT,
    "sourceId" TEXT,
    "threadKey" TEXT NOT NULL,
    "externalThreadId" TEXT,
    "buyerName" TEXT,
    "replyTo" TEXT,
    "subject" TEXT,
    "buyerKey" TEXT,
    "orderId" TEXT,
    "orderBasis" TEXT,
    "customerId" TEXT,
    "productId" TEXT,
    "externalListingId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'BUYER',
    "state" TEXT NOT NULL DEFAULT 'TO_ANSWER',
    "topic" TEXT,
    "topicBy" TEXT,
    "language" TEXT,
    "unread" INTEGER NOT NULL DEFAULT 0,
    "hasFailed" BOOLEAN NOT NULL DEFAULT false,
    "assignedToUserId" TEXT,
    "snoozedUntil" TIMESTAMP(3),
    "answerSince" TIMESTAMP(3),
    "answerBy" TIMESTAMP(3),
    "clockKind" TEXT,
    "firstInAt" TIMESTAMP(3),
    "lastInAt" TIMESTAMP(3),
    "lastOutAt" TIMESTAMP(3),
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastWords" TEXT,
    "lastWordsEn" TEXT,
    "sizeAnswer" JSONB,
    "doneAt" TIMESTAMP(3),
    "doneBy" TEXT,
    "doneAs" TEXT,
    "purgeAt" TIMESTAMP(3),
    "purgedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuyerThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyerMessageFile" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT,
    "bytes" INTEGER,
    "origin" TEXT NOT NULL,
    "sourceRef" TEXT,
    "storageKey" TEXT,
    "sha256" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuyerMessageFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageSource" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "connectionId" TEXT,
    "sourceKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "markets" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "address" TEXT,
    "sendingAddress" TEXT,
    "isOn" BOOLEAN NOT NULL DEFAULT true,
    "cursorAt" TIMESTAMP(3),
    "lastReadAt" TIMESTAMP(3),
    "lastInAt" TIMESTAMP(3),
    "lastReadError" TEXT,
    "lastFailureAt" TIMESTAMP(3),
    "lastFailureWords" TEXT,
    "silentAfterHours" INTEGER NOT NULL DEFAULT 48,
    "stepsDone" JSONB NOT NULL DEFAULT '{}',
    "testAskedAt" TIMESTAMP(3),
    "testOkAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageRule" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isOn" BOOLEAN NOT NULL DEFAULT false,
    "mode" TEXT NOT NULL DEFAULT 'INHERIT',
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "markets" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startsAt" TEXT NOT NULL DEFAULT 'PAID',
    "delayMinutes" INTEGER NOT NULL DEFAULT 0,
    "scope" JSONB NOT NULL DEFAULT '{}',
    "twoSizes" BOOLEAN NOT NULL DEFAULT true,
    "waitHours" INTEGER,
    "onSilence" TEXT NOT NULL DEFAULT 'SHIP',
    "skipWhen" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sendFrom" INTEGER NOT NULL DEFAULT 8,
    "sendTo" INTEGER NOT NULL DEFAULT 21,
    "dailyCap" INTEGER NOT NULL DEFAULT 20,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MessageRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageRuleText" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "targetId" TEXT NOT NULL DEFAULT '',
    "texts" JSONB NOT NULL DEFAULT '{}',
    "never" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageRuleText_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageRuleRun" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "ruleId" TEXT,
    "kind" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT,
    "onceKey" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PLANNED',
    "reason" TEXT,
    "reasonWords" TEXT,
    "plannedFor" TIMESTAMP(3),
    "lastMoment" TIMESTAMP(3),
    "waitUntil" TIMESTAMP(3),
    "threadId" TEXT,
    "messageId" TEXT,
    "answer" TEXT,
    "answerSize" TEXT,
    "answeredAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageRuleRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "topic" TEXT,
    "shortcut" TEXT,
    "texts" JSONB NOT NULL DEFAULT '{}',
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageSettings" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "automation" TEXT NOT NULL DEFAULT 'OFF',
    "sendYesBy" TEXT,
    "sendYesAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "pausedBy" TEXT,
    "goals" JSONB NOT NULL DEFAULT '{}',
    "redBeforeHours" INTEGER NOT NULL DEFAULT 4,
    "owners" JSONB NOT NULL DEFAULT '[]',
    "signatureOn" BOOLEAN NOT NULL DEFAULT false,
    "signature" TEXT,
    "keepMonths" INTEGER NOT NULL DEFAULT 24,
    "translateIn" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BodySizeTable" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "measures" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BodySizeTable_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BuyerThread_workspaceId_kind_state_answerBy_idx" ON "BuyerThread"("workspaceId", "kind", "state", "answerBy");

-- CreateIndex
CREATE INDEX "BuyerThread_workspaceId_lastAt_idx" ON "BuyerThread"("workspaceId", "lastAt");

-- CreateIndex
CREATE INDEX "BuyerThread_workspaceId_buyerKey_idx" ON "BuyerThread"("workspaceId", "buyerKey");

-- CreateIndex
CREATE INDEX "BuyerThread_orderId_idx" ON "BuyerThread"("orderId");

-- CreateIndex
CREATE INDEX "BuyerThread_connectionId_idx" ON "BuyerThread"("connectionId");

-- CreateIndex
CREATE INDEX "BuyerThread_sourceId_idx" ON "BuyerThread"("sourceId");

-- CreateIndex
CREATE INDEX "BuyerThread_customerId_idx" ON "BuyerThread"("customerId");

-- CreateIndex
CREATE INDEX "BuyerThread_productId_idx" ON "BuyerThread"("productId");

-- CreateIndex
CREATE INDEX "BuyerThread_purgeAt_idx" ON "BuyerThread"("purgeAt");

-- CreateIndex
CREATE INDEX "BuyerThread_workspaceId_idx" ON "BuyerThread"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerThread_workspace_threadKey_key" ON "BuyerThread"("workspaceId", "threadKey");

-- CreateIndex
CREATE INDEX "BuyerMessageFile_messageId_idx" ON "BuyerMessageFile"("messageId");

-- CreateIndex
CREATE INDEX "BuyerMessageFile_workspaceId_idx" ON "BuyerMessageFile"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageSource_address_key" ON "MessageSource"("address");

-- CreateIndex
CREATE INDEX "MessageSource_connectionId_idx" ON "MessageSource"("connectionId");

-- CreateIndex
CREATE INDEX "MessageSource_workspaceId_idx" ON "MessageSource"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageSource_workspace_sourceKey_key" ON "MessageSource"("workspaceId", "sourceKey");

-- CreateIndex
CREATE INDEX "MessageRule_workspaceId_idx" ON "MessageRule"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageRule_workspace_name_key" ON "MessageRule"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "MessageRuleText_ruleId_idx" ON "MessageRuleText"("ruleId");

-- CreateIndex
CREATE INDEX "MessageRuleText_workspaceId_idx" ON "MessageRuleText"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageRuleText_workspace_rule_target_key" ON "MessageRuleText"("workspaceId", "ruleId", "level", "targetId");

-- CreateIndex
CREATE INDEX "MessageRuleRun_workspaceId_state_plannedFor_idx" ON "MessageRuleRun"("workspaceId", "state", "plannedFor");

-- CreateIndex
CREATE INDEX "MessageRuleRun_ruleId_idx" ON "MessageRuleRun"("ruleId");

-- CreateIndex
CREATE INDEX "MessageRuleRun_orderId_idx" ON "MessageRuleRun"("orderId");

-- CreateIndex
CREATE INDEX "MessageRuleRun_threadId_idx" ON "MessageRuleRun"("threadId");

-- CreateIndex
CREATE INDEX "MessageRuleRun_workspaceId_idx" ON "MessageRuleRun"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageRuleRun_workspace_onceKey_key" ON "MessageRuleRun"("workspaceId", "onceKey");

-- CreateIndex
CREATE INDEX "MessageTemplate_workspaceId_idx" ON "MessageTemplate"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_workspace_name_key" ON "MessageTemplate"("workspaceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_workspace_shortcut_key" ON "MessageTemplate"("workspaceId", "shortcut");

-- CreateIndex
CREATE UNIQUE INDEX "MessageSettings_workspaceId_key" ON "MessageSettings"("workspaceId");

-- CreateIndex
CREATE INDEX "BodySizeTable_workspaceId_idx" ON "BodySizeTable"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "BodySizeTable_workspace_target_key" ON "BodySizeTable"("workspaceId", "level", "targetId");

-- CreateIndex
CREATE INDEX "BuyerMessage_threadId_createdAt_idx" ON "BuyerMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "BuyerMessage_status_sendAfter_idx" ON "BuyerMessage"("status", "sendAfter");

-- CreateIndex
CREATE INDEX "BuyerMessage_templateId_idx" ON "BuyerMessage"("templateId");

-- CreateIndex
CREATE INDEX "BuyerMessage_runId_idx" ON "BuyerMessage"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerMessage_workspace_externalMessage_key" ON "BuyerMessage"("workspaceId", "channel", "externalMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerMessage_workspace_sendKey_key" ON "BuyerMessage"("workspaceId", "sendKey");

-- AddForeignKey
ALTER TABLE "BuyerMessage" ADD CONSTRAINT "BuyerMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "BuyerThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerMessage" ADD CONSTRAINT "BuyerMessage_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerMessage" ADD CONSTRAINT "BuyerMessage_runId_fkey" FOREIGN KEY ("runId") REFERENCES "MessageRuleRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerThread" ADD CONSTRAINT "BuyerThread_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerThread" ADD CONSTRAINT "BuyerThread_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MessageSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerThread" ADD CONSTRAINT "BuyerThread_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerThread" ADD CONSTRAINT "BuyerThread_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerThread" ADD CONSTRAINT "BuyerThread_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyerMessageFile" ADD CONSTRAINT "BuyerMessageFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "BuyerMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageSource" ADD CONSTRAINT "MessageSource_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageRuleText" ADD CONSTRAINT "MessageRuleText_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "MessageRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageRuleRun" ADD CONSTRAINT "MessageRuleRun_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "MessageRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageRuleRun" ADD CONSTRAINT "MessageRuleRun_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageRuleRun" ADD CONSTRAINT "MessageRuleRun_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "BuyerThread"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BuyerThread" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BuyerMessageFile" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageSource" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageRule" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageRuleText" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageRuleRun" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageTemplate" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MessageSettings" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BodySizeTable" TO nexus_workspace_runtime;

ALTER TABLE "BuyerThread" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerThread" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BuyerThread";
CREATE POLICY nexus_workspace_isolation ON "BuyerThread" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerThread"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerThread"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BuyerThread";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BuyerThread" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"ChannelConnection","from":"connectionId","to":"id"},{"model":"MessageSource","from":"sourceId","to":"id"},{"model":"Order","from":"orderId","to":"id"},{"model":"Customer","from":"customerId","to":"id"},{"model":"Product","from":"productId","to":"id"}]');

ALTER TABLE "BuyerMessageFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerMessageFile" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BuyerMessageFile";
CREATE POLICY nexus_workspace_isolation ON "BuyerMessageFile" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerMessageFile"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerMessageFile"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BuyerMessageFile";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BuyerMessageFile" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"BuyerMessage","from":"messageId","to":"id"}]');

ALTER TABLE "MessageSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageSource" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageSource";
CREATE POLICY nexus_workspace_isolation ON "MessageSource" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageSource"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageSource"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageSource";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageSource" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"ChannelConnection","from":"connectionId","to":"id"}]');

ALTER TABLE "MessageRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageRule" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageRule";
CREATE POLICY nexus_workspace_isolation ON "MessageRule" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageRule";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageRule" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "MessageRuleText" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageRuleText" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageRuleText";
CREATE POLICY nexus_workspace_isolation ON "MessageRuleText" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRuleText"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRuleText"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageRuleText";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageRuleText" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"MessageRule","from":"ruleId","to":"id"}]');

ALTER TABLE "MessageRuleRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageRuleRun" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageRuleRun";
CREATE POLICY nexus_workspace_isolation ON "MessageRuleRun" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRuleRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageRuleRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageRuleRun";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageRuleRun" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"MessageRule","from":"ruleId","to":"id"},{"model":"Order","from":"orderId","to":"id"},{"model":"BuyerThread","from":"threadId","to":"id"}]');

ALTER TABLE "MessageTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageTemplate" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageTemplate";
CREATE POLICY nexus_workspace_isolation ON "MessageTemplate" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageTemplate"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageTemplate"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageTemplate";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageTemplate" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "MessageSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageSettings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MessageSettings";
CREATE POLICY nexus_workspace_isolation ON "MessageSettings" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageSettings"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MessageSettings"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MessageSettings";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MessageSettings" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "BodySizeTable" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BodySizeTable" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BodySizeTable";
CREATE POLICY nexus_workspace_isolation ON "BodySizeTable" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BodySizeTable"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BodySizeTable"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BodySizeTable";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BodySizeTable" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "BuyerMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyerMessage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BuyerMessage";
CREATE POLICY nexus_workspace_isolation ON "BuyerMessage" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerMessage"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyerMessage"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BuyerMessage";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BuyerMessage" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Order","from":"orderId","to":"id"},{"model":"BuyerThread","from":"threadId","to":"id"},{"model":"MessageTemplate","from":"templateId","to":"id"},{"model":"MessageRuleRun","from":"runId","to":"id"}]');

-- (3) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Messages — which business and which source a reading address belongs to, for a mail that has just arrived.
--
-- A mail names only an address, and the receiver has no business yet, so row-level security hides every MessageSource row
-- from it. An address belongs to one business (unique over all of them), so this answers one row or none:
--
--   * only for verified ingress: a call with a signed-in person (nexus.actor_id) is refused, so nobody can ask from the
--     app who owns an address;
--   * only the business id and the source id: never a name, a label or another address;
--   * a source that is switched off, or a business that is not active, answers nothing.
--
-- SECURITY DEFINER so it can read before a business is known; EXECUTE to the runtime role only.
CREATE OR REPLACE FUNCTION nexus_message_mailbox(mail_address text)
RETURNS TABLE ("workspaceId" text, "sourceId" text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('nexus.actor_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Mailbox lookup is only available to verified ingress' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT s."workspaceId", s.id FROM "MessageSource" s JOIN "Workspace" w ON w.id = s."workspaceId"
    WHERE s.address = lower(btrim(mail_address)) AND s."isOn" AND w.status = 'active';
END $$;
REVOKE ALL ON FUNCTION nexus_message_mailbox(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nexus_message_mailbox(text) TO nexus_workspace_runtime;
