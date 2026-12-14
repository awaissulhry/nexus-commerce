-- Outbound visual pass B1 (docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR1) — four indexes for
-- the Rome-day "done today" counts (picked / packed / labelled / shipped) on GET /api/fulfillment/outbound/today.
-- Additive only. Plain CREATE INDEX (Prisma runs a migration in a transaction, so no CONCURRENTLY); "Shipment" is
-- small today, the build locks its writes for seconds. No new model, no policy.
-- CreateIndex
CREATE INDEX "Shipment_workspaceId_shippedAt_idx" ON "Shipment"("workspaceId", "shippedAt");

-- CreateIndex
CREATE INDEX "Shipment_workspaceId_labelPrintedAt_idx" ON "Shipment"("workspaceId", "labelPrintedAt");

-- CreateIndex
CREATE INDEX "Shipment_workspaceId_packedAt_idx" ON "Shipment"("workspaceId", "packedAt");

-- CreateIndex
CREATE INDEX "Shipment_workspaceId_pickedAt_idx" ON "Shipment"("workspaceId", "pickedAt");

