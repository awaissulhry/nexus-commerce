-- SAFE-2 (Bulk Operations, 2026-12-08) — which bulk save operation a BulkOperation row belongs to.
--
-- One sheet operation (`POST /api/products/bulk-save`) writes one BulkOperation row per unit. History › Edits must list
-- the operation once, so every row of it now carries the operation's id (the client's operation id, which is also its
-- Idempotency-Key, else one the server made). The rows also name the person (`userId`, an existing column).
--
-- Additive only: one nullable column on an existing business-owned table, and one index. No policy change (the table's
-- row-level security covers every column). Existing rows keep null ("not a bulk save, or written before this").

-- AlterTable
ALTER TABLE "BulkOperation" ADD COLUMN IF NOT EXISTS "operationId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BulkOperation_workspaceId_operationId_idx" ON "BulkOperation"("workspaceId", "operationId");
