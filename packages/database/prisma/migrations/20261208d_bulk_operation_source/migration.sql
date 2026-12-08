-- HIST-2b (Bulk Operations, 2026-12-08) — which page made a sheet save.
--
-- `POST /api/products/bulk-save` takes an optional `source` ('studio' | 'bulk-operations'), sent by that page's sender,
-- and every BulkOperation row the save writes carries it. History › Edits shows it as From (Studio · Bulk operations);
-- null (the API, Claude's tools, other callers, rows written before this) shows "—".
--
-- Additive only: one nullable column on an existing business-owned table. No policy change (the table's row-level
-- security covers every column). Existing rows keep null.

-- AlterTable
ALTER TABLE "BulkOperation" ADD COLUMN IF NOT EXISTS "source" TEXT;
