-- Orders that a channel sent and Nexus could not take in (24 December 2026). One new table; no row is written and no old column
-- changes. The version before this one runs with it too.
--   OrderNotTaken   one row per order of a channel that could not be written, with the reason, how often it was read, when Nexus
--                   asks the channel for it again, and how it ended: it came in, or a person did it by hand and says so. It is
--                   written outside the failed write, which is rolled back (apps/api/src/services/orders/not-taken/).

-- CreateTable
CREATE TABLE "OrderNotTaken" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "connectionId" TEXT,
    "channelOrderId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "words" TEXT NOT NULL,
    "partly" BOOLEAN NOT NULL DEFAULT false,
    "eventId" TEXT,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "times" INTEGER NOT NULL DEFAULT 1,
    "nextTryAt" TIMESTAMP(3),
    "toldAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "settledHow" TEXT,
    "settledBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderNotTaken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderNotTaken_settledAt_nextTryAt_idx" ON "OrderNotTaken"("settledAt", "nextTryAt");

-- CreateIndex
CREATE INDEX "OrderNotTaken_connectionId_idx" ON "OrderNotTaken"("connectionId");

-- CreateIndex
CREATE INDEX "OrderNotTaken_workspaceId_idx" ON "OrderNotTaken"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderNotTaken_channel_channelOrderId_key" ON "OrderNotTaken"("workspaceId", "channel", "channelOrderId");

-- AddForeignKey
ALTER TABLE "OrderNotTaken" ADD CONSTRAINT "OrderNotTaken_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "OrderNotTaken" TO nexus_workspace_runtime;

ALTER TABLE "OrderNotTaken" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "OrderNotTaken" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS nexus_workspace_isolation ON "OrderNotTaken";

CREATE POLICY nexus_workspace_isolation ON "OrderNotTaken" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "OrderNotTaken"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "OrderNotTaken"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));

DROP TRIGGER IF EXISTS nexus_workspace_references ON "OrderNotTaken";

CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "OrderNotTaken" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"ChannelConnection","from":"connectionId","to":"id"}]');
