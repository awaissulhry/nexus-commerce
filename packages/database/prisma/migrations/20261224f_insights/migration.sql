-- Insights, the true numbers (24 December 2026): three new tables, nothing else. No old table changes and no row is written.
--   VatRate          the VAT rate a person set for a country or a special area, from a day on (percent)
--   InsightsNote     notes on the days of the chart
--   InsightsDayText  "The day in short", one text for each day and language

-- CreateTable
CREATE TABLE "VatRate" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "area" TEXT NOT NULL DEFAULT '',
    "ratePercent" DECIMAL(5,2) NOT NULL,
    "fromDay" DATE NOT NULL,
    "setBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VatRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsightsNote" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "text" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "InsightsNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsightsDayText" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "writtenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "writtenBy" TEXT,

    CONSTRAINT "InsightsDayText_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VatRate_workspaceId_idx" ON "VatRate"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "VatRate_country_area_fromDay_key" ON "VatRate"("workspaceId", "country", "area", "fromDay");

-- CreateIndex
CREATE INDEX "InsightsNote_day_idx" ON "InsightsNote"("day");

-- CreateIndex
CREATE INDEX "InsightsNote_workspaceId_idx" ON "InsightsNote"("workspaceId");

-- CreateIndex
CREATE INDEX "InsightsDayText_workspaceId_idx" ON "InsightsDayText"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "InsightsDayText_day_language_key" ON "InsightsDayText"("workspaceId", "day", "language");

-- Each row belongs to one business: grants and row-level security, from workspaces/model-ownership.json.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "VatRate" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "InsightsNote" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "InsightsDayText" TO nexus_workspace_runtime;

ALTER TABLE "VatRate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VatRate" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "VatRate";
CREATE POLICY nexus_workspace_isolation ON "VatRate" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "VatRate"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "VatRate"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "VatRate";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "VatRate" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "InsightsNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InsightsNote" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "InsightsNote";
CREATE POLICY nexus_workspace_isolation ON "InsightsNote" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InsightsNote"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InsightsNote"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "InsightsNote";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "InsightsNote" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "InsightsDayText" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InsightsDayText" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "InsightsDayText";
CREATE POLICY nexus_workspace_isolation ON "InsightsDayText" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InsightsDayText"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InsightsDayText"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "InsightsDayText";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "InsightsDayText" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
