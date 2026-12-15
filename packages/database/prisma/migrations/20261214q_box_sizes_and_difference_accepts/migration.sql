-- FBA v3 FW-29 (1) and FW-30 (4) (docs/fulfillment-redesign/fba-v3; boards design/fba-v3/F51 Cartons, F52 Pack & weigh).
--   · "BoxSize": the business's own box sizes, the list behind Cartons' Box select. A send copies the size it picks, so
--     nothing refers to a row here and a deleted size changes no send.
--   · "FbaPackedBox"."acceptedDifferences": which differences from the plan a person accepted for a box (who, when).
-- The Owner's yes: isr-v2/LEDGER.md 2026-12-15 13:17, the 7 FBA items before the walk. Additive only: one new
-- business-owned table, and one column with a constant default (no row is rewritten).
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs (not expressible in schema.prisma); (3) grants +
-- row-level security from workspaceModelSql('BoxSize').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "FbaPackedBox" ADD COLUMN "acceptedDifferences" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "BoxSize" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "lengthCm" DECIMAL(6,1) NOT NULL,
    "widthCm" DECIMAL(6,1) NOT NULL,
    "heightCm" DECIMAL(6,1) NOT NULL,
    "emptyKg" DECIMAL(6,2) NOT NULL,
    "maxKg" DECIMAL(6,2) NOT NULL,
    "updatedBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoxSize_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoxSize_workspaceId_idx" ON "BoxSize"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "BoxSize_workspace_name_key" ON "BoxSize"("workspaceId", "name");

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_accepted_check" CHECK (jsonb_typeof("acceptedDifferences") = 'array');
ALTER TABLE "BoxSize" ADD CONSTRAINT "BoxSize_numbers_check" CHECK ("version" >= 1 AND "lengthCm" > 0 AND "widthCm" > 0 AND "heightCm" > 0 AND "emptyKg" >= 0 AND "maxKg" > "emptyKg");
ALTER TABLE "BoxSize" ADD CONSTRAINT "BoxSize_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 60);

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BoxSize" TO nexus_workspace_runtime;
ALTER TABLE "BoxSize" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BoxSize" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BoxSize";
CREATE POLICY nexus_workspace_isolation ON "BoxSize" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BoxSize"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BoxSize"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BoxSize";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BoxSize" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
