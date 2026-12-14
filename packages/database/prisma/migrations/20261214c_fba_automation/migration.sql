-- Outbound visual pass B5a (docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR5a, P2-fba-spec.md §B) —
-- the FBA automation's tables. Additive only: four new business-owned tables and new BrandSettings columns (constant
-- defaults, so ADD COLUMN ... NOT NULL is metadata-only). Nothing existing changes meaning: no rule exists, so no run
-- happens; the business level lives in "AutomationSwitch" (key 'fba-send', no row = OFF) and the cron is behind
-- NEXUS_ENABLE_FBA_AUTOMATION_CRON (off).
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word columns; (3) grants + row-level security for the
-- four tables from workspaceModelSql('<Model>').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "BrandSettings" ADD COLUMN     "fbaAutoFeedLocationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "fbaAutoIgnoreStuckDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "fbaAutoKill" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fbaAutoMaxUnitsPerRun" INTEGER,
ADD COLUMN     "fbaAutoMaxUnitsPerSku" INTEGER,
ADD COLUMN     "fbaAutoMinUnits" INTEGER,
ADD COLUMN     "fbaAutoRunAt" TEXT NOT NULL DEFAULT '06:30',
ADD COLUMN     "fbaAutoStaleHours" INTEGER NOT NULL DEFAULT 26;

-- CreateTable
CREATE TABLE "FbaAutomationRule" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'OFF',
    "scope" TEXT NOT NULL DEFAULT 'BUSINESS',
    "market" TEXT NOT NULL,
    "fromLocationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "brands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "productTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "trigger" JSONB NOT NULL,
    "overrides" JSONB,
    "maxUnitsPerSku" INTEGER,
    "minLineUnits" INTEGER,
    "minDraftUnits" INTEGER,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FbaAutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaAutomationRun" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "runDay" DATE NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "skipReason" TEXT,
    "settings" JSONB NOT NULL,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "dataAges" JSONB,
    "fbaSyncAt" TIMESTAMP(3),
    "startedBy" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "FbaAutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaAutomationSkuSnapshot" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "fromLocationId" TEXT NOT NULL,
    "runDay" DATE NOT NULL,
    "inputs" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "band" TEXT,
    "cover" DOUBLE PRECISION,
    "need" INTEGER NOT NULL,
    "ours" INTEGER,
    "decision" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FbaAutomationSkuSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaAutomationProposal" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "ruleId" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "fromLocationId" TEXT NOT NULL,
    "runDay" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "lines" JSONB NOT NULL DEFAULT '[]',
    "units" INTEGER NOT NULL DEFAULT 0,
    "skus" INTEGER NOT NULL DEFAULT 0,
    "editedBy" TEXT,
    "editedAt" TIMESTAMP(3),
    "planId" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "skipReason" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaAutomationProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaAutomationRule_workspaceId_idx" ON "FbaAutomationRule"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaAutomationRule_workspaceId_level_idx" ON "FbaAutomationRule"("workspaceId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "FbaAutomationRule_workspace_name_key" ON "FbaAutomationRule"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "FbaAutomationRun_workspaceId_idx" ON "FbaAutomationRun"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaAutomationRun_workspaceId_runDay_idx" ON "FbaAutomationRun"("workspaceId", "runDay");

-- CreateIndex
CREATE INDEX "FbaAutomationRun_ruleId_idx" ON "FbaAutomationRun"("ruleId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaAutomationRun_workspace_dedupeKey_key" ON "FbaAutomationRun"("workspaceId", "dedupeKey");

-- CreateIndex
CREATE INDEX "FbaAutomationSkuSnapshot_workspaceId_idx" ON "FbaAutomationSkuSnapshot"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaAutomationSkuSnapshot_workspaceId_productId_runDay_idx" ON "FbaAutomationSkuSnapshot"("workspaceId", "productId", "runDay");

-- CreateIndex
CREATE INDEX "FbaAutomationSkuSnapshot_runId_idx" ON "FbaAutomationSkuSnapshot"("runId");

-- CreateIndex
CREATE INDEX "FbaAutomationProposal_workspaceId_idx" ON "FbaAutomationProposal"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaAutomationProposal_workspaceId_status_idx" ON "FbaAutomationProposal"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "FbaAutomationProposal_workspaceId_ruleId_status_idx" ON "FbaAutomationProposal"("workspaceId", "ruleId", "status");

-- CreateIndex
CREATE INDEX "FbaAutomationProposal_runId_idx" ON "FbaAutomationProposal"("runId");

-- AddForeignKey
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "FbaAutomationRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaAutomationSkuSnapshot" ADD CONSTRAINT "FbaAutomationSkuSnapshot_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FbaAutomationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaAutomationProposal" ADD CONSTRAINT "FbaAutomationProposal_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FbaAutomationRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The words the automation uses (level OFF | OBSERVE | PROPOSE: "Send by itself" is not built).
ALTER TABLE "FbaAutomationRule" ADD CONSTRAINT "FbaAutomationRule_level_check" CHECK ("level" IN ('OFF', 'OBSERVE', 'PROPOSE'));
ALTER TABLE "FbaAutomationRule" ADD CONSTRAINT "FbaAutomationRule_scope_check" CHECK ("scope" IN ('BUSINESS', 'BRAND', 'SKU'));
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_kind_check" CHECK ("kind" IN ('SCHEDULED', 'MANUAL'));
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_level_check" CHECK ("level" IN ('OFF', 'OBSERVE', 'PROPOSE'));
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_status_check" CHECK ("status" IN ('RUNNING', 'DONE', 'SKIPPED', 'FAILED'));
ALTER TABLE "FbaAutomationSkuSnapshot" ADD CONSTRAINT "FbaAutomationSkuSnapshot_decision_check" CHECK ("decision" IN ('PROPOSE', 'OBSERVE', 'OK', 'SKIP', 'IN_DRAFT', 'CAPPED', 'BELOW_MIN'));
ALTER TABLE "FbaAutomationProposal" ADD CONSTRAINT "FbaAutomationProposal_status_check" CHECK ("status" IN ('PENDING', 'OBSERVED', 'APPROVED', 'SKIPPED', 'EXPIRED'));

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaAutomationRule" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaAutomationRun" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaAutomationSkuSnapshot" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaAutomationProposal" TO nexus_workspace_runtime;
ALTER TABLE "FbaAutomationRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaAutomationRule" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaAutomationRule";
CREATE POLICY nexus_workspace_isolation ON "FbaAutomationRule" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaAutomationRule";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaAutomationRule" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
ALTER TABLE "FbaAutomationRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaAutomationRun" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaAutomationRun";
CREATE POLICY nexus_workspace_isolation ON "FbaAutomationRun" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaAutomationRun";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaAutomationRun" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"FbaAutomationRule","from":"ruleId","to":"id"}]');
ALTER TABLE "FbaAutomationSkuSnapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaAutomationSkuSnapshot" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaAutomationSkuSnapshot";
CREATE POLICY nexus_workspace_isolation ON "FbaAutomationSkuSnapshot" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationSkuSnapshot"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationSkuSnapshot"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaAutomationSkuSnapshot";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaAutomationSkuSnapshot" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"FbaAutomationRun","from":"runId","to":"id"}]');
ALTER TABLE "FbaAutomationProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaAutomationProposal" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaAutomationProposal";
CREATE POLICY nexus_workspace_isolation ON "FbaAutomationProposal" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationProposal"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAutomationProposal"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaAutomationProposal";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaAutomationProposal" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"FbaAutomationRun","from":"runId","to":"id"}]');
