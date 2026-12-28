-- FBA suggested sends: "Skip and snooze these SKUs 7 days" (28 December 2026). One new business-owned table and nothing else:
-- no row is read differently and nothing goes to Amazon. The running release neither reads nor writes it
-- (services/fba-automation/snooze.service.ts).

-- CreateTable
CREATE TABLE "FbaSendSnooze" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "fromLocationId" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "proposalId" TEXT,
    "snoozedBy" TEXT NOT NULL,
    "snoozedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,

    CONSTRAINT "FbaSendSnooze_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaSendSnooze_workspaceId_idx" ON "FbaSendSnooze"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaSendSnooze_workspaceId_until_idx" ON "FbaSendSnooze"("workspaceId", "until");

-- CreateIndex
CREATE INDEX "FbaSendSnooze_workspaceId_proposalId_idx" ON "FbaSendSnooze"("workspaceId", "proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaSendSnooze_fromLocationId_market_productId_key" ON "FbaSendSnooze"("workspaceId", "fromLocationId", "market", "productId");

-- Row-level security, as workspaceModelSql('FbaSendSnooze') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaSendSnooze" TO nexus_workspace_runtime;
ALTER TABLE "FbaSendSnooze" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaSendSnooze" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaSendSnooze";
CREATE POLICY nexus_workspace_isolation ON "FbaSendSnooze" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaSendSnooze"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaSendSnooze"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaSendSnooze";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaSendSnooze" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
