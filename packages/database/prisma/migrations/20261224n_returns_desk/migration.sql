-- Returns desk (24 December 2026). Additions only: nullable columns, columns with a default, six new tables. No row is
-- written, and nothing that the previous release reads or writes changes.
--   Return, ReturnItem, Refund, ReturnPolicy   what a person or a rule decided, beside the facts that stand there already
--   ReturnSwap          another size goes out in place of the one that comes back; at most one stands per return
--   ReturnChannelStep   what the channel has to hear, one row for each try
--   ReturnClaim         money that others owe us, with its last day
--   ReturnException, ReturnSettings   the page Rules
--   ReturnNote          notes for the team
--   Order.replacesReturnId   the parcel of a swap: no sale

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "replacesReturnId" TEXT;

-- AlterTable
ALTER TABLE "Return" ADD COLUMN     "arrivalFrom" TEXT,
ADD COLUMN     "buyerCommentEn" TEXT,
ADD COLUMN     "buyerKeeps" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "checkedBy" TEXT,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedBy" TEXT,
ADD COLUMN     "closedWhy" TEXT,
ADD COLUMN     "labelCostCents" INTEGER,
ADD COLUMN     "labelPaidBy" TEXT,
ADD COLUMN     "lastScanAt" TIMESTAMP(3),
ADD COLUMN     "offPercent" INTEGER,
ADD COLUMN     "reasonId" TEXT;

-- AlterTable
ALTER TABLE "ReturnItem" ADD COLUMN     "foundProductId" TEXT,
ADD COLUMN     "oddKind" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "breakdown" JSONB;

-- AlterTable
ALTER TABLE "ReturnPolicy" ADD COLUMN     "autoLabel" BOOLEAN,
ADD COLUMN     "autoYes" BOOLEAN,
ADD COLUMN     "keepItMaxCents" INTEGER,
ADD COLUMN     "noteOnArrival" BOOLEAN,
ADD COLUMN     "payAfterCheck" TEXT,
ADD COLUMN     "swapFree" BOOLEAN,
ADD COLUMN     "swapLeaves" TEXT,
ADD COLUMN     "whoPaysBack" TEXT;

-- CreateTable
CREATE TABLE "ReturnException" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "countries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "productTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "boughtFrom" TIMESTAMP(3),
    "boughtTo" TIMESTAMP(3),
    "companies" BOOLEAN NOT NULL DEFAULT false,
    "windowDays" INTEGER,
    "backUntil" TIMESTAMP(3),
    "askFirst" BOOLEAN NOT NULL DEFAULT false,
    "feePercent" INTEGER,
    "notTaken" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnSettings" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "grades" JSONB NOT NULL DEFAULT '{}',
    "addresses" JSONB NOT NULL DEFAULT '[]',
    "reasonWords" JSONB NOT NULL DEFAULT '{}',
    "texts" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnSwap" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "openReturnId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'KEPT',
    "returnItemId" TEXT NOT NULL,
    "fromProductId" TEXT NOT NULL,
    "fromSku" TEXT NOT NULL,
    "fromSize" TEXT,
    "toProductId" TEXT NOT NULL,
    "toSku" TEXT NOT NULL,
    "toSize" TEXT,
    "quantity" INTEGER NOT NULL,
    "leaves" TEXT NOT NULL DEFAULT 'POSTED',
    "reservationId" TEXT,
    "keptUntil" TIMESTAMP(3) NOT NULL,
    "newOrderId" TEXT,
    "askedBy" TEXT,
    "sentAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedWhy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnSwap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnChannelStep" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'WAITS',
    "sendAfter" TIMESTAMP(3),
    "payload" JSONB,
    "channelWords" TEXT,
    "askedBy" TEXT,
    "doneAt" TIMESTAMP(3),
    "doneBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnChannelStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnClaim" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "returnId" TEXT,
    "orderId" TEXT,
    "productId" TEXT,
    "sku" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT,
    "carrier" TEXT,
    "amountCents" INTEGER,
    "currencyCode" TEXT NOT NULL DEFAULT 'EUR',
    "opensAt" TIMESTAMP(3),
    "lastDay" TIMESTAMP(3),
    "takenAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentBy" TEXT,
    "caseNumber" TEXT,
    "result" TEXT,
    "resultCents" INTEGER,
    "resultAt" TIMESTAMP(3),
    "resultFrom" TEXT,
    "resultBy" TEXT,
    "resultWhy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnNote" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ReturnNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReturnException_workspaceId_idx" ON "ReturnException"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnSettings_workspaceId_key" ON "ReturnSettings"("workspaceId");

-- CreateIndex
CREATE INDEX "ReturnSwap_returnId_idx" ON "ReturnSwap"("returnId");

-- CreateIndex
CREATE INDEX "ReturnSwap_state_keptUntil_idx" ON "ReturnSwap"("state", "keptUntil");

-- CreateIndex
CREATE INDEX "ReturnSwap_workspaceId_idx" ON "ReturnSwap"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnSwap_workspace_openReturnId_key" ON "ReturnSwap"("workspaceId", "openReturnId");

-- CreateIndex
CREATE INDEX "ReturnChannelStep_returnId_createdAt_idx" ON "ReturnChannelStep"("returnId", "createdAt");

-- CreateIndex
CREATE INDEX "ReturnChannelStep_state_sendAfter_idx" ON "ReturnChannelStep"("state", "sendAfter");

-- CreateIndex
CREATE INDEX "ReturnChannelStep_workspaceId_idx" ON "ReturnChannelStep"("workspaceId");

-- CreateIndex
CREATE INDEX "ReturnClaim_returnId_idx" ON "ReturnClaim"("returnId");

-- CreateIndex
CREATE INDEX "ReturnClaim_orderId_idx" ON "ReturnClaim"("orderId");

-- CreateIndex
CREATE INDEX "ReturnClaim_result_sentAt_lastDay_idx" ON "ReturnClaim"("result", "sentAt", "lastDay");

-- CreateIndex
CREATE INDEX "ReturnClaim_workspaceId_idx" ON "ReturnClaim"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnClaim_workspace_sourceKey_key" ON "ReturnClaim"("workspaceId", "sourceKey");

-- CreateIndex
CREATE INDEX "ReturnNote_returnId_createdAt_idx" ON "ReturnNote"("returnId", "createdAt");

-- CreateIndex
CREATE INDEX "ReturnNote_workspaceId_idx" ON "ReturnNote"("workspaceId");

-- AddForeignKey
ALTER TABLE "ReturnSwap" ADD CONSTRAINT "ReturnSwap_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "Return"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnChannelStep" ADD CONSTRAINT "ReturnChannelStep_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "Return"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnClaim" ADD CONSTRAINT "ReturnClaim_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "Return"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnNote" ADD CONSTRAINT "ReturnNote_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "Return"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnException" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnSettings" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnSwap" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnChannelStep" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnClaim" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReturnNote" TO nexus_workspace_runtime;

ALTER TABLE "ReturnException" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnException" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnException";
CREATE POLICY nexus_workspace_isolation ON "ReturnException" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnException"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnException"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnException";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnException" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
ALTER TABLE "ReturnSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnSettings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnSettings";
CREATE POLICY nexus_workspace_isolation ON "ReturnSettings" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnSettings"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnSettings"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnSettings";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnSettings" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
ALTER TABLE "ReturnSwap" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnSwap" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnSwap";
CREATE POLICY nexus_workspace_isolation ON "ReturnSwap" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnSwap"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnSwap"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnSwap";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnSwap" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Return","from":"returnId","to":"id"}]');
ALTER TABLE "ReturnChannelStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnChannelStep" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnChannelStep";
CREATE POLICY nexus_workspace_isolation ON "ReturnChannelStep" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnChannelStep"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnChannelStep"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnChannelStep";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnChannelStep" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Return","from":"returnId","to":"id"}]');
ALTER TABLE "ReturnClaim" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnClaim" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnClaim";
CREATE POLICY nexus_workspace_isolation ON "ReturnClaim" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnClaim"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnClaim"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnClaim";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnClaim" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Return","from":"returnId","to":"id"}]');
ALTER TABLE "ReturnNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReturnNote" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReturnNote";
CREATE POLICY nexus_workspace_isolation ON "ReturnNote" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnNote"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReturnNote"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReturnNote";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReturnNote" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Return","from":"returnId","to":"id"}]');
