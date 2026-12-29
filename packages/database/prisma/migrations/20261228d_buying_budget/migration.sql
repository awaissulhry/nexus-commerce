-- Open-to-buy: a buying budget for each month (28 December 2026). One new business-owned table and nothing else: no row is read
-- differently, no order waits for a budget, nothing reaches a shop. The running release neither reads nor writes it.

-- CreateTable
CREATE TABLE "BuyingBudget" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuyingBudget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BuyingBudget_workspaceId_idx" ON "BuyingBudget"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyingBudget_workspace_month_key" ON "BuyingBudget"("workspaceId", "month");

-- Row-level security, as workspaceModelSql('BuyingBudget') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BuyingBudget" TO nexus_workspace_runtime;
ALTER TABLE "BuyingBudget" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BuyingBudget" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BuyingBudget";
CREATE POLICY nexus_workspace_isolation ON "BuyingBudget" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyingBudget"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BuyingBudget"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BuyingBudget";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BuyingBudget" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
