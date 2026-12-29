-- What Amazon itself writes about our pieces, kept to read (28 December 2026): its inventory ledger per month, and how long pieces
-- lie there. Two new business-owned tables and nothing else. No stock number is read from them or written to them, and the running
-- release neither reads nor writes them.

-- CreateTable
CREATE TABLE "FbaLedgerMonth" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "fnsku" TEXT NOT NULL DEFAULT '',
    "asin" TEXT,
    "disposition" TEXT NOT NULL,
    "centre" TEXT NOT NULL DEFAULT '',
    "productId" TEXT,
    "startBalance" INTEGER NOT NULL DEFAULT 0,
    "endBalance" INTEGER NOT NULL DEFAULT 0,
    "inTransit" INTEGER NOT NULL DEFAULT 0,
    "receipts" INTEGER NOT NULL DEFAULT 0,
    "customerShipments" INTEGER NOT NULL DEFAULT 0,
    "customerReturns" INTEGER NOT NULL DEFAULT 0,
    "vendorReturns" INTEGER NOT NULL DEFAULT 0,
    "transfers" INTEGER NOT NULL DEFAULT 0,
    "found" INTEGER NOT NULL DEFAULT 0,
    "lost" INTEGER NOT NULL DEFAULT 0,
    "damaged" INTEGER NOT NULL DEFAULT 0,
    "disposed" INTEGER NOT NULL DEFAULT 0,
    "otherEvents" INTEGER NOT NULL DEFAULT 0,
    "unknownEvents" INTEGER NOT NULL DEFAULT 0,
    "throughDay" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaLedgerMonth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaAgedStock" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "marketplaceId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "asin" TEXT,
    "productId" TEXT,
    "days0to90" INTEGER NOT NULL DEFAULT 0,
    "days91to180" INTEGER NOT NULL DEFAULT 0,
    "days181to270" INTEGER NOT NULL DEFAULT 0,
    "days271to365" INTEGER NOT NULL DEFAULT 0,
    "days365plus" INTEGER NOT NULL DEFAULT 0,
    "readAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaAgedStock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaLedgerMonth_workspaceId_month_idx" ON "FbaLedgerMonth"("workspaceId", "month");

-- CreateIndex
CREATE INDEX "FbaLedgerMonth_workspaceId_productId_idx" ON "FbaLedgerMonth"("workspaceId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaLedgerMonth_row_key" ON "FbaLedgerMonth"("workspaceId", "connectionId", "month", "sku", "fnsku", "disposition", "centre");

-- CreateIndex
CREATE INDEX "FbaAgedStock_workspaceId_idx" ON "FbaAgedStock"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaAgedStock_row_key" ON "FbaAgedStock"("workspaceId", "connectionId", "marketplaceId", "sku");

-- Row-level security, as workspaceModelSql('FbaLedgerMonth') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaLedgerMonth" TO nexus_workspace_runtime;
ALTER TABLE "FbaLedgerMonth" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaLedgerMonth" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaLedgerMonth";
CREATE POLICY nexus_workspace_isolation ON "FbaLedgerMonth" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaLedgerMonth"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaLedgerMonth"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaLedgerMonth";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaLedgerMonth" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

-- Row-level security, as workspaceModelSql('FbaAgedStock') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaAgedStock" TO nexus_workspace_runtime;
ALTER TABLE "FbaAgedStock" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaAgedStock" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaAgedStock";
CREATE POLICY nexus_workspace_isolation ON "FbaAgedStock" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAgedStock"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaAgedStock"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaAgedStock";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaAgedStock" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
