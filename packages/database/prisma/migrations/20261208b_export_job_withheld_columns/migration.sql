-- EXP-1 (Bulk Operations, 2026-12-08) — which columns an export left out.
--
-- Every run of an export now follows the rights of the person who made it: a cost or margin column that person may not
-- see is left out of the file. The run records those columns' labels here, so the Exports page can say so on the row
-- ("Cost price left out: the person who made this export may not see costs.") instead of dropping them silently.
--
-- Additive only: one column on an existing business-owned table, with a default, so the previous release's inserts keep
-- working. No policy change (the table's row-level security covers every column). Existing rows read as empty
-- ("nothing left out", which is what those runs did).

-- AlterTable
ALTER TABLE "ExportJob" ADD COLUMN IF NOT EXISTS "withheldColumns" TEXT[] NOT NULL DEFAULT '{}';
