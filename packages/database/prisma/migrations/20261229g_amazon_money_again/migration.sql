-- The older days of Amazon's money records are read again once, by night (29 December 2026). One new business-owned table that says how far
-- back the read came, and nothing else: no old row is written and nothing goes to Amazon. The running release neither reads nor writes it
-- (apps/api services/amazon-money-again.service.ts).

-- CreateTable
CREATE TABLE "AmazonMoneyAgain" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "upTo" TIMESTAMP(3) NOT NULL,
    "goal" TIMESTAMP(3) NOT NULL,
    "doneTo" TIMESTAMP(3) NOT NULL,
    "added" INTEGER NOT NULL DEFAULT 0,
    "completed" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "lastStop" TEXT,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AmazonMoneyAgain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AmazonMoneyAgain_workspaceId_idx" ON "AmazonMoneyAgain"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AmazonMoneyAgain_workspace_connection_key" ON "AmazonMoneyAgain"("workspaceId", "connectionId");

-- Row-level security, as workspaceModelSql('AmazonMoneyAgain') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AmazonMoneyAgain" TO nexus_workspace_runtime;
ALTER TABLE "AmazonMoneyAgain" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AmazonMoneyAgain" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AmazonMoneyAgain";
CREATE POLICY nexus_workspace_isolation ON "AmazonMoneyAgain" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AmazonMoneyAgain"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AmazonMoneyAgain"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AmazonMoneyAgain";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AmazonMoneyAgain" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
