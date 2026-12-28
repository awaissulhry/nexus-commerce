-- Replenishment, what round 30 left (28 December 2026). Additive only: two new business-owned tables, each with no row = today's
-- behaviour (ceiling AUTO: every rule does what its own level says; no pin: Nexus picks the forecast method itself), and two empty
-- columns of the supply alerts (repeat: null = one alert per level change; providerMessageId: the mail service's id, to find a mail
-- that bounced). The running release neither reads nor writes any of them.

-- CreateTable
CREATE TABLE "ReplenishmentAutomationState" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "ceiling" TEXT NOT NULL DEFAULT 'AUTO',
    "stoppedAt" TIMESTAMP(3),
    "stoppedBy" TEXT,
    "stoppedRuleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplenishmentAutomationState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForecastMethodPin" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "pinnedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ForecastMethodPin_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "SupplyAlertSetting" ADD COLUMN "repeat" TEXT;

-- AlterTable
ALTER TABLE "SupplyAlertDelivery" ADD COLUMN "providerMessageId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ReplenishmentAutomationState_workspaceId_key" ON "ReplenishmentAutomationState"("workspaceId");

-- CreateIndex
CREATE INDEX "ForecastMethodPin_workspaceId_idx" ON "ForecastMethodPin"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ForecastMethodPin_workspace_kind_key" ON "ForecastMethodPin"("workspaceId", "kind");

-- CreateIndex
CREATE INDEX "SupplyAlertDelivery_workspaceId_providerMessageId_idx" ON "SupplyAlertDelivery"("workspaceId", "providerMessageId");

-- The words these columns may hold.
ALTER TABLE "ReplenishmentAutomationState" ADD CONSTRAINT "ReplenishmentAutomationState_ceiling_check" CHECK ("ceiling" IN ('OFF', 'PROPOSE', 'AUTO'));
ALTER TABLE "ForecastMethodPin" ADD CONSTRAINT "ForecastMethodPin_kind_check" CHECK ("kind" IN ('STEADY', 'NOW_AND_THEN', 'UNEVEN'));
ALTER TABLE "SupplyAlertSetting" ADD CONSTRAINT "SupplyAlertSetting_repeat_check" CHECK ("repeat" IS NULL OR "repeat" IN ('ONCE', 'DAILY_OUT', 'WEEKLY'));

-- Row-level security, as workspaceModelSql('<Model>') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReplenishmentAutomationState" TO nexus_workspace_runtime;
ALTER TABLE "ReplenishmentAutomationState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReplenishmentAutomationState" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ReplenishmentAutomationState";
CREATE POLICY nexus_workspace_isolation ON "ReplenishmentAutomationState" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReplenishmentAutomationState"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ReplenishmentAutomationState"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ReplenishmentAutomationState";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ReplenishmentAutomationState" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ForecastMethodPin" TO nexus_workspace_runtime;
ALTER TABLE "ForecastMethodPin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ForecastMethodPin" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ForecastMethodPin";
CREATE POLICY nexus_workspace_isolation ON "ForecastMethodPin" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ForecastMethodPin"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ForecastMethodPin"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ForecastMethodPin";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ForecastMethodPin" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
