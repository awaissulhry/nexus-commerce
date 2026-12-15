-- FBA v3 FB-19 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/F57 "Claim draft", F59,
-- Inbound I20) — the claim draft of one FBA shipment Amazon received short. Amazon has no claim API: Nexus drafts it
-- (missing units per SKU, the kept proof, the text for Amazon), a person files it in Seller Central and types the case
-- id back. Pre-approved by the Owner (isr-v2/RULINGS.md O10). Additive only: one new business-owned table.
--   · planId / shipmentId are scalars (no FK), like FbaProofFile / FbaPackedBox; one claim per shipment (unique);
--   · status DRAFT → READY → FILED → RESOLVED | REJECTED; FILED and REJECTED need the case id; RESOLVED / REJECTED a time;
--   · deadlineAt stays null unless a person types Amazon's window from Seller Central (Nexus never guesses it);
--   · version is bumped by every change (409 "Changed by someone else").
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word and number columns (not expressible in
-- schema.prisma); (3) grants + row-level security from workspaceModelSql('FbaInboundClaim').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "FbaInboundClaim" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "shipmentConfirmationId" TEXT NOT NULL,
    "destinationFc" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL DEFAULT 'MISSING_UNITS',
    "lines" JSONB NOT NULL DEFAULT '[]',
    "unitsMissing" INTEGER NOT NULL DEFAULT 0,
    "expectedCents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "valueBasis" TEXT,
    "proofIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "amazonText" TEXT,
    "note" TEXT,
    "deadlineAt" TIMESTAMP(3),
    "caseId" TEXT,
    "filedBy" TEXT,
    "filedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "reimbursedCents" INTEGER,
    "resolution" TEXT,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaInboundClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaInboundClaim_workspaceId_idx" ON "FbaInboundClaim"("workspaceId");

-- CreateIndex
CREATE INDEX "FbaInboundClaim_workspaceId_planId_idx" ON "FbaInboundClaim"("workspaceId", "planId");

-- CreateIndex
CREATE INDEX "FbaInboundClaim_workspaceId_status_idx" ON "FbaInboundClaim"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FbaInboundClaim_workspace_shipment_key" ON "FbaInboundClaim"("workspaceId", "shipmentId");


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_status_check" CHECK ("status" IN ('DRAFT', 'READY', 'FILED', 'RESOLVED', 'REJECTED'));
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_reason_check" CHECK ("reason" IN ('MISSING_UNITS', 'DAMAGED', 'WRONG_ITEM', 'OTHER'));
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_value_basis_check" CHECK ("valueBasis" IS NULL OR "valueBasis" IN ('COST', 'TYPED'));
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_numbers_check" CHECK ("unitsMissing" >= 0 AND ("expectedCents" IS NULL OR "expectedCents" >= 0) AND ("reimbursedCents" IS NULL OR "reimbursedCents" >= 0) AND "version" >= 1);
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_filed_check" CHECK ("status" NOT IN ('FILED', 'REJECTED') OR ("caseId" IS NOT NULL AND "filedAt" IS NOT NULL));
ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "FbaInboundClaim_resolved_check" CHECK ("status" NOT IN ('RESOLVED', 'REJECTED') OR "resolvedAt" IS NOT NULL);

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaInboundClaim" TO nexus_workspace_runtime;
ALTER TABLE "FbaInboundClaim" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaInboundClaim" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaInboundClaim";
CREATE POLICY nexus_workspace_isolation ON "FbaInboundClaim" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaInboundClaim"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaInboundClaim"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaInboundClaim";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaInboundClaim" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
