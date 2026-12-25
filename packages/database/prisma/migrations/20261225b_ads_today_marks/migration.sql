-- The pages Suggestions, Alerts & health and Change log remember what a person said there. Additive only: one nullable column
-- and two new business-owned tables. Old rows keep their meaning: no end date is "quiet for good", as before. No rule and no
-- engine reads the two tables, and nothing here reaches a shop.

-- AlterTable
ALTER TABLE "AdsSuggestionMute" ADD COLUMN     "until" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AdsAlertMark" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "until" TIMESTAMP(3),
    "markedBy" TEXT,
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trouble" TEXT,
    "title" TEXT,
    "note" TEXT,
    "moneyCents" INTEGER,
    "currency" TEXT,

    CONSTRAINT "AdsAlertMark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdsAlertLimit" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "trouble" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "number" DOUBLE PRECISION,
    "setBy" TEXT,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdsAlertLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdsAlertMark_state_markedAt_idx" ON "AdsAlertMark"("state", "markedAt");

-- CreateIndex
CREATE INDEX "AdsAlertMark_workspaceId_idx" ON "AdsAlertMark"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AdsAlertMark_workspace_key_state_key" ON "AdsAlertMark"("workspaceId", "key", "state");

-- CreateIndex
CREATE INDEX "AdsAlertLimit_workspaceId_idx" ON "AdsAlertLimit"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AdsAlertLimit_workspace_trouble_key" ON "AdsAlertLimit"("workspaceId", "trouble");

-- Row-level security, as workspaceModelSql('AdsAlertMark') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AdsAlertMark" TO nexus_workspace_runtime;
ALTER TABLE "AdsAlertMark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdsAlertMark" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AdsAlertMark";
CREATE POLICY nexus_workspace_isolation ON "AdsAlertMark" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsAlertMark"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsAlertMark"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AdsAlertMark";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AdsAlertMark" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

-- Row-level security, as workspaceModelSql('AdsAlertLimit') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AdsAlertLimit" TO nexus_workspace_runtime;
ALTER TABLE "AdsAlertLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdsAlertLimit" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AdsAlertLimit";
CREATE POLICY nexus_workspace_isolation ON "AdsAlertLimit" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsAlertLimit"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsAlertLimit"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AdsAlertLimit";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AdsAlertLimit" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
