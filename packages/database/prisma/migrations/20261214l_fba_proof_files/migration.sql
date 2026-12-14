-- FBA v3 FB-14 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/F57, F59) — the proof
-- store: the box photos, scale weights, box content sent, label / BOL PDFs, carrier proof of delivery and Amazon receipt
-- evidence a claim draft is built from (FB-15 packing writes them, FB-19 claims hold them). Kept 18 months.
-- Pre-approved by the Owner (isr-v2/RULINGS.md O10). Additive only: one new business-owned table, nothing else changes.
--   · planId / shipmentId / productId are scalars (no FK): a deleted draft plan never takes its proof with it;
--   · keepUntil defaults to the insert time + 18 months; the retention cron (gated, default off) reads it;
--   · one live copy of the same bytes per plan: a partial unique index on (workspaceId, planId, sha256).
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word and number columns and the partial
-- unique index (neither expressible in schema.prisma); (3) grants + row-level security from workspaceModelSql('FbaProofFile').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "FbaProofFile" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "shipmentId" TEXT,
    "boxRef" TEXT,
    "productId" TEXT,
    "kind" TEXT NOT NULL,
    "storageKey" TEXT,
    "url" TEXT,
    "filename" TEXT,
    "mime" TEXT,
    "bytes" INTEGER,
    "sha256" TEXT,
    "weightGrams" INTEGER,
    "takenAt" TIMESTAMP(3),
    "uploadedBy" TEXT NOT NULL,
    "note" TEXT,
    "heldBy" TEXT,
    "keepUntil" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP + '1 year 6 mons'::interval),
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,
    "deleteReason" TEXT,
    "purgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FbaProofFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaProofFile_workspaceId_idx" ON "FbaProofFile"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaProofFile_workspaceId_planId_idx" ON "FbaProofFile"("workspaceId", "planId");

-- CreateIndex
CREATE INDEX "FbaProofFile_workspaceId_keepUntil_idx" ON "FbaProofFile"("workspaceId", "keepUntil");


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "FbaProofFile" ADD CONSTRAINT "FbaProofFile_kind_check" CHECK ("kind" IN ('BOX_PHOTO', 'SCALE_WEIGHT', 'BOX_CONTENT', 'LABEL_PDF', 'BOL_PDF', 'CARRIER_PROOF', 'RECEIPT_EVIDENCE', 'OTHER'));
ALTER TABLE "FbaProofFile" ADD CONSTRAINT "FbaProofFile_content_check" CHECK ("storageKey" IS NOT NULL OR ("kind" = 'SCALE_WEIGHT' AND "weightGrams" IS NOT NULL));
ALTER TABLE "FbaProofFile" ADD CONSTRAINT "FbaProofFile_numbers_check" CHECK (("bytes" IS NULL OR "bytes" >= 0) AND ("weightGrams" IS NULL OR "weightGrams" > 0));
CREATE UNIQUE INDEX "FbaProofFile_live_sha256_key" ON "FbaProofFile"("workspaceId", "planId", "sha256") WHERE "deletedAt" IS NULL AND "sha256" IS NOT NULL;

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaProofFile" TO nexus_workspace_runtime;
ALTER TABLE "FbaProofFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaProofFile" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaProofFile";
CREATE POLICY nexus_workspace_isolation ON "FbaProofFile" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaProofFile"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaProofFile"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaProofFile";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaProofFile" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
