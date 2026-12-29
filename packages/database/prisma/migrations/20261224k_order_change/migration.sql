-- Orders, change size (24 December 2026): additions only; no row is written and no old column changes.
--   OrderItem.orderedSku / orderedProductId   what the buyer ordered, when another size is sent; empty = sent as ordered
--   OrderLineChange                           every try: from, to, who, why, what Shopify said, undone; at most one open per
--                                             order ("openOrderId" is the order's id while it is open, else null)
--   Order.changeOpen                          ASKED or NOT_SURE while Shopify is asked: no label goes out meanwhile

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "changeOpen" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "orderedProductId" TEXT,
ADD COLUMN     "orderedSku" TEXT;

-- CreateTable
CREATE TABLE "OrderLineChange" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "openOrderId" TEXT,
    "channel" TEXT NOT NULL,
    "way" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ASKING',
    "fromProductId" TEXT NOT NULL,
    "fromSku" TEXT NOT NULL,
    "fromSize" TEXT,
    "toProductId" TEXT NOT NULL,
    "toSku" TEXT NOT NULL,
    "toSize" TEXT,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT,
    "fromLineRef" TEXT,
    "toLineRef" TEXT,
    "channelWords" TEXT,
    "undoOfId" TEXT,
    "askedBy" TEXT,
    "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    "settledBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderLineChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderLineChange_orderId_askedAt_idx" ON "OrderLineChange"("orderId", "askedAt");

-- CreateIndex
CREATE INDEX "OrderLineChange_orderItemId_idx" ON "OrderLineChange"("orderItemId");

-- CreateIndex
CREATE INDEX "OrderLineChange_state_idx" ON "OrderLineChange"("state");

-- CreateIndex
CREATE INDEX "OrderLineChange_workspaceId_idx" ON "OrderLineChange"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineChange_workspace_openOrderId_key" ON "OrderLineChange"("workspaceId", "openOrderId");

-- AddForeignKey
ALTER TABLE "OrderLineChange" ADD CONSTRAINT "OrderLineChange_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLineChange" ADD CONSTRAINT "OrderLineChange_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "OrderLineChange" TO nexus_workspace_runtime;

ALTER TABLE "OrderLineChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderLineChange" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "OrderLineChange";
CREATE POLICY nexus_workspace_isolation ON "OrderLineChange" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "OrderLineChange"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "OrderLineChange"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "OrderLineChange";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "OrderLineChange" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Order","from":"orderId","to":"id"},{"model":"OrderItem","from":"orderItemId","to":"id"}]');

