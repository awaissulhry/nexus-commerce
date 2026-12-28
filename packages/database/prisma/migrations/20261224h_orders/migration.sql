-- Orders (24 December 2026): additions only; no row is written and no old column changes.
--   ChannelCancel          every try to cancel an order at its channel: why, what was asked, what the channel said; at most
--                          one open per order ("openOrderId" is the order's id while it is open, else null)
--   Order.cancelOpen       ASKED or NOT_SURE while such a try is open: every door of the parcel wait reads it; null else
--   Customer.joinedInto…   a person joined this buyer into another one; undo = null. No order changes.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cancelOpen" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "joinedAt" TIMESTAMP(3),
ADD COLUMN     "joinedBy" TEXT,
ADD COLUMN     "joinedIntoId" TEXT;

-- CreateTable
CREATE TABLE "ChannelCancel" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "openOrderId" TEXT,
    "channel" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ASKING',
    "reason" TEXT NOT NULL,
    "channelReason" TEXT,
    "channelRef" TEXT,
    "channelWords" TEXT,
    "askedBy" TEXT,
    "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lookedAt" TIMESTAMP(3),
    "lookAgainAt" TIMESTAMP(3),
    "looks" INTEGER NOT NULL DEFAULT 0,
    "settledAt" TIMESTAMP(3),
    "settledBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelCancel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChannelCancel_orderId_askedAt_idx" ON "ChannelCancel"("orderId", "askedAt");

-- CreateIndex
CREATE INDEX "ChannelCancel_state_lookAgainAt_idx" ON "ChannelCancel"("state", "lookAgainAt");

-- CreateIndex
CREATE INDEX "ChannelCancel_workspaceId_idx" ON "ChannelCancel"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelCancel_workspace_openOrderId_key" ON "ChannelCancel"("workspaceId", "openOrderId");

-- CreateIndex
CREATE INDEX "Customer_joinedIntoId_idx" ON "Customer"("joinedIntoId");

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_joinedIntoId_fkey" FOREIGN KEY ("joinedIntoId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelCancel" ADD CONSTRAINT "ChannelCancel_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ChannelCancel" TO nexus_workspace_runtime;

ALTER TABLE "ChannelCancel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChannelCancel" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ChannelCancel";
CREATE POLICY nexus_workspace_isolation ON "ChannelCancel" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ChannelCancel"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ChannelCancel"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ChannelCancel";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ChannelCancel" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Order","from":"orderId","to":"id"}]');

ALTER TABLE "Customer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Customer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "Customer";
CREATE POLICY nexus_workspace_isolation ON "Customer" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "Customer"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "Customer"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "Customer";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "Customer" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Customer","from":"joinedIntoId","to":"id"}]');

