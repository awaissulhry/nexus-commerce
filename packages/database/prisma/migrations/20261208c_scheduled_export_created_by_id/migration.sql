-- EXP-2 (Bulk Operations, 2026-12-08) — the person a scheduled export's runs follow.
--
-- Every run of a scheduled export follows the rights of one signed-in person: a cost, margin or fee column that person
-- may not see is left out of the file. Until now the schedule's `createdBy` came from the request body, so it could name
-- anyone; this column is set from the session only (at save, or by "Save again", which also writes an audit row).
--
-- Additive only: one nullable column on an existing business-owned table. No policy change (the table's row-level
-- security covers every column). Existing rows stay null: their runs leave money columns out, and the Exports page says
-- "Save this schedule again to include cost columns."

-- AlterTable
ALTER TABLE "ScheduledExport" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
