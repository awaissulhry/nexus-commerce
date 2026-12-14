-- FBA v3 FB-10 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; ruling O10, docs/fulfillment-redesign/isr-v2/RULINGS.md)
-- FbaMarketSetting: per business + Amazon market, what Nexus cannot read from Amazon and a person types in FBA Settings
-- (board F41): the partnered-carrier terms tick, the pallet path switch, the box content mode, the monthly capacity.
-- And the FBA automation's run time default moves 06:30 → 02:00 for rows made from now on.
--
-- Additive only: one new business-owned table and one column default. `ALTER COLUMN ... SET DEFAULT` changes only the
-- catalogue: no existing BrandSettings row is rewritten, so a business that has a row keeps the time it holds.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word column and the JSON shape; (3) grant +
-- row-level security from workspaceModelSql('FbaMarketSetting') (scripts/workspace-policies.mjs).

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "BrandSettings" ALTER COLUMN "fbaAutoRunAt" SET DEFAULT '02:00';

-- CreateTable
CREATE TABLE "FbaMarketSetting" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "partneredTermsAcceptedAt" TIMESTAMP(3),
    "partneredTermsAcceptedBy" TEXT,
    "palletPcpConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "palletPcpConfirmedAt" TIMESTAMP(3),
    "palletPcpConfirmedBy" TEXT,
    "boxContentMode" TEXT NOT NULL DEFAULT 'API',
    "capacity" JSONB,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaMarketSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaMarketSetting_workspaceId_idx" ON "FbaMarketSetting"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaMarketSetting_workspace_marketplace_key" ON "FbaMarketSetting"("workspaceId", "marketplace");

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "FbaMarketSetting" ADD CONSTRAINT "FbaMarketSetting_boxContentMode_check" CHECK ("boxContentMode" IN ('API', 'BARCODE_2D'));
ALTER TABLE "FbaMarketSetting" ADD CONSTRAINT "FbaMarketSetting_marketplace_check" CHECK ("marketplace" ~ '^[A-Z]{2}$');
ALTER TABLE "FbaMarketSetting" ADD CONSTRAINT "FbaMarketSetting_capacity_check" CHECK ("capacity" IS NULL OR jsonb_typeof("capacity") = 'object');

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaMarketSetting" TO nexus_workspace_runtime;
ALTER TABLE "FbaMarketSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaMarketSetting" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaMarketSetting";
CREATE POLICY nexus_workspace_isolation ON "FbaMarketSetting" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaMarketSetting"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaMarketSetting"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaMarketSetting";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaMarketSetting" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
