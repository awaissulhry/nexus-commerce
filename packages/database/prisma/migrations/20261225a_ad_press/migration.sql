-- One press of a person that asked for the 20 seconds to stop it (AdPress): open while its lines are being queued.
-- Additive only: one new business-owned table. Nothing reads it before the release that writes it.

-- CreateTable
CREATE TABLE "AdPress" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "pressedBy" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aliveAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),

    CONSTRAINT "AdPress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdPress_closedAt_aliveAt_idx" ON "AdPress"("closedAt", "aliveAt");

-- CreateIndex
CREATE INDEX "AdPress_workspaceId_idx" ON "AdPress"("workspaceId");

-- Row-level security, as workspaceModelSql('AdPress') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AdPress" TO nexus_workspace_runtime;
ALTER TABLE "AdPress" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdPress" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AdPress";
CREATE POLICY nexus_workspace_isolation ON "AdPress" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdPress"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdPress"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AdPress";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AdPress" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
