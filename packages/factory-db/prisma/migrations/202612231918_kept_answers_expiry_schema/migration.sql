-- CreateIndex
CREATE INDEX "IdempotencyReceipt_tenantId_expiresAt_idx" ON "IdempotencyReceipt"("tenantId", "expiresAt");

