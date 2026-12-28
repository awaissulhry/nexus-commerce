-- Inbound: which pieces of a delivery stand in a claim to the supplier, and the supplier of a delivery without a purchase order
-- (28 December 2026). Additive only: one new business-owned table and one empty column. No row is rewritten, nothing is sent, and the
-- running release neither reads nor writes them (services/supply/inbound-claims.ts works out older problems when it meets them).

-- AlterTable
ALTER TABLE "InboundShipment" ADD COLUMN     "supplierId" TEXT;

-- CreateTable
CREATE TABLE "InboundClaimLine" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "discrepancyId" TEXT NOT NULL,
    "inboundShipmentItemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "held" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "scrapped" INTEGER NOT NULL DEFAULT 0,
    "costImpactCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboundClaimLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboundShipment_supplierId_idx" ON "InboundShipment"("supplierId");

-- CreateIndex
CREATE INDEX "InboundClaimLine_discrepancyId_idx" ON "InboundClaimLine"("discrepancyId");

-- CreateIndex
CREATE INDEX "InboundClaimLine_inboundShipmentItemId_idx" ON "InboundClaimLine"("inboundShipmentItemId");

-- CreateIndex
CREATE INDEX "InboundClaimLine_workspaceId_idx" ON "InboundClaimLine"("workspaceId");

-- AddForeignKey
ALTER TABLE "InboundShipment" ADD CONSTRAINT "InboundShipment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboundClaimLine" ADD CONSTRAINT "InboundClaimLine_discrepancyId_fkey" FOREIGN KEY ("discrepancyId") REFERENCES "InboundDiscrepancy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboundClaimLine" ADD CONSTRAINT "InboundClaimLine_inboundShipmentItemId_fkey" FOREIGN KEY ("inboundShipmentItemId") REFERENCES "InboundShipmentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security, as workspaceModelSql('InboundClaimLine') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "InboundClaimLine" TO nexus_workspace_runtime;
ALTER TABLE "InboundClaimLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InboundClaimLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "InboundClaimLine";
CREATE POLICY nexus_workspace_isolation ON "InboundClaimLine" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InboundClaimLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InboundClaimLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "InboundClaimLine";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "InboundClaimLine" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"InboundDiscrepancy","from":"discrepancyId","to":"id"},{"model":"InboundShipmentItem","from":"inboundShipmentItemId","to":"id"}]');

-- The guard of a shipment knows its supplier too: it must be one of the same business. Only the guard is made again; the lock is short.
DROP TRIGGER IF EXISTS nexus_workspace_references ON "InboundShipment";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "InboundShipment" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Warehouse","from":"warehouseId","to":"id"},{"model":"PurchaseOrder","from":"purchaseOrderId","to":"id"},{"model":"WorkOrder","from":"workOrderId","to":"id"},{"model":"Supplier","from":"supplierId","to":"id"}]');
