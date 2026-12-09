-- Stock W2-2 (docs/fulfillment-redesign/stock/plan.md §4) — transfer orders between the business's own warehouses.
-- Additive only: one enum, one enum value, two new business-owned tables. Nothing existing is modified; no code reads
-- or writes these tables yet (W2-3 does, and deploys one release later, so no old pod ever sees TRANSIT_LOST).
--
-- Units in transit are held ON THE LINE: quantityShipped − quantityReceived − quantityLost. Never as a fake location.
--
-- Order: (1) the DDL Prisma derives from schema.prisma (enum value with IF NOT EXISTS, as in 20260925a);
-- (2) CHECKs on the line counts; (3) row-level security from workspaceModelSql() in scripts/workspace-policies.mjs.

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM ('DRAFT', 'READY', 'IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "StockMovementReason" ADD VALUE IF NOT EXISTS 'TRANSIT_LOST';

-- CreateTable
CREATE TABLE "StockTransfer" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "reference" TEXT,
    "sourceLocationId" TEXT NOT NULL,
    "destinationLocationId" TEXT NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "createdBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "readyAt" TIMESTAMP(3),
    "shippedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockTransferLine" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variationId" TEXT,
    "quantity" INTEGER NOT NULL,
    "quantityShipped" INTEGER NOT NULL DEFAULT 0,
    "quantityReceived" INTEGER NOT NULL DEFAULT 0,
    "quantityLost" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockTransferLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockTransfer_workspaceId_status_idx" ON "StockTransfer"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "StockTransfer_sourceLocationId_idx" ON "StockTransfer"("sourceLocationId");

-- CreateIndex
CREATE INDEX "StockTransfer_destinationLocationId_idx" ON "StockTransfer"("destinationLocationId");

-- CreateIndex
CREATE INDEX "StockTransfer_workspaceId_idx" ON "StockTransfer"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "StockTransfer_workspace_number_key" ON "StockTransfer"("workspaceId", "number");

-- CreateIndex
CREATE INDEX "StockTransferLine_transferId_idx" ON "StockTransferLine"("transferId");

-- CreateIndex
CREATE INDEX "StockTransferLine_productId_variationId_idx" ON "StockTransferLine"("productId", "variationId");

-- CreateIndex
CREATE INDEX "StockTransferLine_workspaceId_idx" ON "StockTransferLine"("workspaceId");

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_sourceLocationId_fkey" FOREIGN KEY ("sourceLocationId") REFERENCES "StockLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_destinationLocationId_fkey" FOREIGN KEY ("destinationLocationId") REFERENCES "StockLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StockTransfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_variationId_fkey" FOREIGN KEY ("variationId") REFERENCES "ProductVariation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- In transit can never go below zero, and a transfer moves units between two different warehouses.
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_locations_differ" CHECK ("sourceLocationId" <> "destinationLocationId");
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_counts_nonnegative" CHECK ("quantityShipped" >= 0 AND "quantityReceived" >= 0 AND "quantityLost" >= 0);
ALTER TABLE "StockTransferLine" ADD CONSTRAINT "StockTransferLine_in_transit_nonnegative" CHECK ("quantityReceived" + "quantityLost" <= "quantityShipped");

-- (3) Row-level security for the business-owned tables ───────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "StockTransfer" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "StockTransferLine" TO nexus_workspace_runtime;
ALTER TABLE "StockTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockTransfer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "StockTransfer";
CREATE POLICY nexus_workspace_isolation ON "StockTransfer" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "StockTransfer"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "StockTransfer"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "StockTransfer";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "StockTransfer" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"StockLocation","from":"sourceLocationId","to":"id"},{"model":"StockLocation","from":"destinationLocationId","to":"id"}]');
ALTER TABLE "StockTransferLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockTransferLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "StockTransferLine";
CREATE POLICY nexus_workspace_isolation ON "StockTransferLine" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "StockTransferLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "StockTransferLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "StockTransferLine";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "StockTransferLine" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"StockTransfer","from":"transferId","to":"id"},{"model":"Product","from":"productId","to":"id"},{"model":"ProductVariation","from":"variationId","to":"id"}]');
