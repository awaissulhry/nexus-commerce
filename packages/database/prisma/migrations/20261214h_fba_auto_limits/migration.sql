-- FBA v3 FB-11 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/F32, F33, F34, F38) —
-- "Auto within limits": the business limits, a rule's narrower limits and one limits decision per proposed send.
-- Pre-approved by the Owner (isr-v2/RULINGS.md O10). Additive only:
--   · BrandSettings.fbaAutoLimits and FbaAutomationRule.limits: new JSONB columns with a constant default ('{}' = the
--     defaults in @nexus/shared/fba-limits), so ADD COLUMN ... NOT NULL is metadata-only;
--   · FbaSendDecision: a new business-owned table (a record only: nothing is booked, confirmed or sent — FB-17);
--   · the level CHECKs of FbaAutomationRule / FbaAutomationRun WIDEN to admit 'AUTO' (every stored row already passes;
--     nothing is rewritten). Auto stays born OFF: no row is AUTO, and setting it needs NEXUS_ENABLE_FBA_AUTO_LEVEL=1 and
--     the Owner (O11). An older release reading an 'AUTO' rule treats it as OFF (isFbaAutoLevel), never as more.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word columns; (3) grants + row-level security
-- from workspaceModelSql('FbaSendDecision').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "BrandSettings" ADD COLUMN     "fbaAutoLimits" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "FbaAutomationRule" ADD COLUMN     "limits" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "FbaSendDecision" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "proposalId" TEXT,
    "planRowId" TEXT,
    "ruleId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "checks" JSONB NOT NULL DEFAULT '[]',
    "money" JSONB NOT NULL DEFAULT '{}',
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedBy" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FbaSendDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaSendDecision_workspaceId_idx" ON "FbaSendDecision"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaSendDecision_workspaceId_decidedAt_idx" ON "FbaSendDecision"("workspaceId", "decidedAt");

-- CreateIndex
CREATE INDEX "FbaSendDecision_workspaceId_proposalId_idx" ON "FbaSendDecision"("workspaceId", "proposalId");

-- CreateIndex
CREATE INDEX "FbaSendDecision_workspaceId_runId_idx" ON "FbaSendDecision"("workspaceId", "runId");


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Why drop + re-add: the two level CHECKs are only WIDENED to admit 'AUTO' (Owner ruling O10, 2026-12-14). Every stored row passes the new CHECK; no row is rewritten; AUTO stays born OFF.
ALTER TABLE "FbaAutomationRule" DROP CONSTRAINT IF EXISTS "FbaAutomationRule_level_check";
ALTER TABLE "FbaAutomationRule" ADD CONSTRAINT "FbaAutomationRule_level_check" CHECK ("level" IN ('OFF', 'OBSERVE', 'PROPOSE', 'AUTO'));
ALTER TABLE "FbaAutomationRun" DROP CONSTRAINT IF EXISTS "FbaAutomationRun_level_check";
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_level_check" CHECK ("level" IN ('OFF', 'OBSERVE', 'PROPOSE', 'AUTO'));
ALTER TABLE "FbaSendDecision" ADD CONSTRAINT "FbaSendDecision_level_check" CHECK ("level" IN ('PROPOSE', 'AUTO'));
ALTER TABLE "FbaSendDecision" ADD CONSTRAINT "FbaSendDecision_verdict_check" CHECK ("verdict" IN ('PASS', 'STOP', 'NEEDS_PERSON'));

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaSendDecision" TO nexus_workspace_runtime;
ALTER TABLE "FbaSendDecision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaSendDecision" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaSendDecision";
CREATE POLICY nexus_workspace_isolation ON "FbaSendDecision" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaSendDecision"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaSendDecision"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaSendDecision";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaSendDecision" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
