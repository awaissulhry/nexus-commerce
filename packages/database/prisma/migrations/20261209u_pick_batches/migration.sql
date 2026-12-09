-- Outbound B1 (docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §B) — pick batches (waves).
-- Additive only: one new business-owned table and one nullable column on "Shipment". Nothing existing changes meaning:
-- every shipment starts in no batch, and the old pick list reads the same rows as before.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the two word columns; (3) row-level security
-- for "PickBatch" from workspaceModelSql('PickBatch'), and the "Shipment" reference guard re-made from
-- workspaceModelSql('Shipment') so a shipment can only point at a batch of its own business.

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "pickBatchId" TEXT;

-- CreateTable
CREATE TABLE "PickBatch" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "mode" TEXT NOT NULL DEFAULT 'PILE',
    "assignedToUserId" TEXT,
    "assignedToName" TEXT,
    "createdById" TEXT,
    "startedAt" TIMESTAMP(3),
    "pickedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PickBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PickBatch_warehouseId_status_idx" ON "PickBatch"("warehouseId", "status");

-- CreateIndex
CREATE INDEX "PickBatch_workspaceId_status_idx" ON "PickBatch"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "PickBatch_workspaceId_idx" ON "PickBatch"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PickBatch_workspace_code_key" ON "PickBatch"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "Shipment_pickBatchId_idx" ON "Shipment"("pickBatchId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_pickBatchId_fkey" FOREIGN KEY ("pickBatchId") REFERENCES "PickBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickBatch" ADD CONSTRAINT "PickBatch_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The words @nexus/shared/pick-batch uses (PICK_BATCH_STATUSES, PICK_BATCH_MODES).
ALTER TABLE "PickBatch" ADD CONSTRAINT "PickBatch_status_check" CHECK ("status" IN ('OPEN', 'PICKING', 'PICKED', 'CANCELLED'));
ALTER TABLE "PickBatch" ADD CONSTRAINT "PickBatch_mode_check" CHECK ("mode" IN ('PILE', 'ORDER'));

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PickBatch" TO nexus_workspace_runtime;
ALTER TABLE "PickBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PickBatch" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "PickBatch";
CREATE POLICY nexus_workspace_isolation ON "PickBatch" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PickBatch"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PickBatch"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "PickBatch";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "PickBatch" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Warehouse","from":"warehouseId","to":"id"}]');
DROP TRIGGER IF EXISTS nexus_workspace_references ON "Shipment";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "Shipment" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Order","from":"orderId","to":"id"},{"model":"Warehouse","from":"warehouseId","to":"id"},{"model":"PickBatch","from":"pickBatchId","to":"id"}]');
