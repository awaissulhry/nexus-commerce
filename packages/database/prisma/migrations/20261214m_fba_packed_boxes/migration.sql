-- FBA v3 FB-15 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/F52, F52 phone, F53, F57) —
-- the packing station: one row per real box packed for a plan (what was scanned into it, its real size and weight, the
-- photo and scale proof, its state). Amazon's setPackingInformation gets these boxes, not the plan's.
-- Pre-approved by the Owner (isr-v2/RULINGS.md O10, FB-15 in P1-backend.md §3.4). Additive only: one new
-- business-owned table, nothing else changes.
--   · planId / photoProofId / scaleProofId are scalars (no FK), like FbaProofFile.planId;
--   · one row per box number in a plan: a unique index on (workspaceId, planId, boxNumber);
--   · version is bumped by every change, so two people never overwrite each other (409).
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word and number columns (not expressible in
-- schema.prisma); (3) grants + row-level security from workspaceModelSql('FbaPackedBox').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "FbaPackedBox" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "boxNumber" INTEGER NOT NULL,
    "packingGroupId" TEXT,
    "contents" JSONB NOT NULL DEFAULT '[]',
    "lengthCm" DECIMAL(6,1),
    "widthCm" DECIMAL(6,1),
    "heightCm" DECIMAL(6,1),
    "weightKg" DECIMAL(6,2),
    "weightSource" TEXT,
    "weightVerified" BOOLEAN NOT NULL DEFAULT false,
    "photoProofId" TEXT,
    "scaleProofId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "packedBy" TEXT NOT NULL,
    "packedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaPackedBox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaPackedBox_workspaceId_idx" ON "FbaPackedBox"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaPackedBox_workspaceId_planId_state_idx" ON "FbaPackedBox"("workspaceId", "planId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "FbaPackedBox_workspace_plan_box_key" ON "FbaPackedBox"("workspaceId", "planId", "boxNumber");


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_state_check" CHECK ("state" IN ('OPEN', 'PACKED', 'WEIGHED', 'SENT', 'CHANGED'));
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_weight_source_check" CHECK ("weightSource" IS NULL OR "weightSource" IN ('SCALE', 'TYPED', 'TEMPLATE'));
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_numbers_check" CHECK ("boxNumber" >= 1 AND "version" >= 1 AND ("lengthCm" IS NULL OR "lengthCm" > 0) AND ("widthCm" IS NULL OR "widthCm" > 0) AND ("heightCm" IS NULL OR "heightCm" > 0) AND ("weightKg" IS NULL OR "weightKg" > 0));
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_verified_check" CHECK (NOT "weightVerified" OR ("weightSource" = 'SCALE' AND "scaleProofId" IS NOT NULL));
ALTER TABLE "FbaPackedBox" ADD CONSTRAINT "FbaPackedBox_contents_check" CHECK (jsonb_typeof("contents") = 'array');

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaPackedBox" TO nexus_workspace_runtime;
ALTER TABLE "FbaPackedBox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaPackedBox" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaPackedBox";
CREATE POLICY nexus_workspace_isolation ON "FbaPackedBox" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaPackedBox"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaPackedBox"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaPackedBox";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaPackedBox" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
