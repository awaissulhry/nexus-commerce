-- ISR v2 IB-5: the create tap's key. A retried create (its first answer lost) finds the shipment it already made.
-- Additive: one nullable column and one partial unique index; old rows keep NULL and are not covered.
ALTER TABLE "InboundShipment" ADD COLUMN "createKey" TEXT;
CREATE UNIQUE INDEX "InboundShipment_workspace_create_key"
  ON "InboundShipment"("workspaceId", "createKey") WHERE "createKey" IS NOT NULL;
