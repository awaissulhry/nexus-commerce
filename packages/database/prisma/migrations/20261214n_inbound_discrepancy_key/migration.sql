-- ISR v2 IB-9: the report tap's key. A retried problem report (its first answer lost) finds the problem it already made.
-- Additive: one nullable column and one partial unique index; old rows keep NULL and are not covered.
ALTER TABLE "InboundDiscrepancy" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "InboundDiscrepancy_workspace_idempotency_key"
  ON "InboundDiscrepancy"("workspaceId", "idempotencyKey") WHERE "idempotencyKey" IS NOT NULL;
