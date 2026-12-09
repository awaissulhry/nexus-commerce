-- Outbound R1 (docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §A) — FBA removal orders.
-- Additive only: three new business-owned tables. Nothing existing changes: no column is added to an existing table,
-- so no existing reference guard is re-made. Nexus never writes FBA stock from these rows; R1 has no Amazon call.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word and quantity columns; (3) row-level
-- security for the three tables from workspaceModelSql('<Model>'), plus the runtime grant.

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "FbaRemovalOrder" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "marketplaceId" TEXT NOT NULL,
    "merchantOrderId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'NEXUS',
    "disposition" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "amazonStatus" TEXT,
    "shipToWarehouseId" TEXT,
    "shipTo" JSONB,
    "feedId" TEXT,
    "feedResult" JSONB,
    "feeCents" INTEGER,
    "currency" TEXT,
    "createdById" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "lastReportAt" TIMESTAMP(3),
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FbaRemovalOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaRemovalLine" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "removalId" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT NOT NULL,
    "fnsku" TEXT,
    "sellableQty" INTEGER NOT NULL DEFAULT 0,
    "unsellableQty" INTEGER NOT NULL DEFAULT 0,
    "requestedQty" INTEGER NOT NULL DEFAULT 0,
    "cancelledQty" INTEGER NOT NULL DEFAULT 0,
    "disposedQty" INTEGER NOT NULL DEFAULT 0,
    "shippedQty" INTEGER NOT NULL DEFAULT 0,
    "inProcessQty" INTEGER NOT NULL DEFAULT 0,
    "feeCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaRemovalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FbaRemovalShipment" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "removalId" TEXT NOT NULL,
    "amazonShipmentKey" TEXT NOT NULL,
    "carrier" TEXT,
    "trackingNumber" TEXT,
    "shippedAt" TIMESTAMP(3),
    "lines" JSONB NOT NULL DEFAULT '[]',
    "inboundShipmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FbaRemovalShipment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FbaRemovalOrder_workspaceId_status_idx" ON "FbaRemovalOrder"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "FbaRemovalOrder_connectionId_idx" ON "FbaRemovalOrder"("connectionId");

-- CreateIndex
CREATE INDEX "FbaRemovalOrder_shipToWarehouseId_idx" ON "FbaRemovalOrder"("shipToWarehouseId");

-- CreateIndex
CREATE INDEX "FbaRemovalOrder_workspaceId_idx" ON "FbaRemovalOrder"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaRemovalOrder_connectionId_merchantOrderId_key" ON "FbaRemovalOrder"("workspaceId", "connectionId", "merchantOrderId");

-- CreateIndex
CREATE INDEX "FbaRemovalLine_productId_idx" ON "FbaRemovalLine"("productId");

-- CreateIndex
CREATE INDEX "FbaRemovalLine_workspaceId_idx" ON "FbaRemovalLine"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaRemovalLine_removalId_sku_key" ON "FbaRemovalLine"("workspaceId", "removalId", "sku");

-- CreateIndex
CREATE INDEX "FbaRemovalShipment_inboundShipmentId_idx" ON "FbaRemovalShipment"("inboundShipmentId");

-- CreateIndex
CREATE INDEX "FbaRemovalShipment_workspaceId_idx" ON "FbaRemovalShipment"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FbaRemovalShipment_removalId_amazonShipmentKey_key" ON "FbaRemovalShipment"("workspaceId", "removalId", "amazonShipmentKey");

-- AddForeignKey
ALTER TABLE "FbaRemovalOrder" ADD CONSTRAINT "FbaRemovalOrder_shipToWarehouseId_fkey" FOREIGN KEY ("shipToWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaRemovalLine" ADD CONSTRAINT "FbaRemovalLine_removalId_fkey" FOREIGN KEY ("removalId") REFERENCES "FbaRemovalOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaRemovalLine" ADD CONSTRAINT "FbaRemovalLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaRemovalShipment" ADD CONSTRAINT "FbaRemovalShipment_removalId_fkey" FOREIGN KEY ("removalId") REFERENCES "FbaRemovalOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FbaRemovalShipment" ADD CONSTRAINT "FbaRemovalShipment_inboundShipmentId_fkey" FOREIGN KEY ("inboundShipmentId") REFERENCES "InboundShipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The words @nexus/shared/fba-removal uses (FBA_REMOVAL_SOURCES, FBA_REMOVAL_DISPOSITIONS, FBA_REMOVAL_STATUSES).
ALTER TABLE "FbaRemovalOrder" ADD CONSTRAINT "FbaRemovalOrder_source_check" CHECK ("source" IN ('NEXUS', 'SELLER_CENTRAL'));
ALTER TABLE "FbaRemovalOrder" ADD CONSTRAINT "FbaRemovalOrder_disposition_check" CHECK ("disposition" IN ('RETURN', 'DISPOSE'));
ALTER TABLE "FbaRemovalOrder" ADD CONSTRAINT "FbaRemovalOrder_status_check" CHECK ("status" IN ('DRAFT', 'SENDING', 'SENT', 'REJECTED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'FAILED'));
ALTER TABLE "FbaRemovalLine" ADD CONSTRAINT "FbaRemovalLine_quantities_check" CHECK ("sellableQty" >= 0 AND "unsellableQty" >= 0 AND "requestedQty" >= 0 AND "cancelledQty" >= 0 AND "disposedQty" >= 0 AND "shippedQty" >= 0 AND "inProcessQty" >= 0);

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaRemovalOrder" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaRemovalLine" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FbaRemovalShipment" TO nexus_workspace_runtime;
ALTER TABLE "FbaRemovalOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaRemovalOrder" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaRemovalOrder";
CREATE POLICY nexus_workspace_isolation ON "FbaRemovalOrder" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalOrder"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalOrder"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaRemovalOrder";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaRemovalOrder" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Warehouse","from":"shipToWarehouseId","to":"id"}]');
ALTER TABLE "FbaRemovalLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaRemovalLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaRemovalLine";
CREATE POLICY nexus_workspace_isolation ON "FbaRemovalLine" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaRemovalLine";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaRemovalLine" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"FbaRemovalOrder","from":"removalId","to":"id"},{"model":"Product","from":"productId","to":"id"}]');
ALTER TABLE "FbaRemovalShipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FbaRemovalShipment" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FbaRemovalShipment";
CREATE POLICY nexus_workspace_isolation ON "FbaRemovalShipment" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalShipment"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FbaRemovalShipment"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FbaRemovalShipment";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FbaRemovalShipment" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"FbaRemovalOrder","from":"removalId","to":"id"},{"model":"InboundShipment","from":"inboundShipmentId","to":"id"}]');
