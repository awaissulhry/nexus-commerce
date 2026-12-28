-- Who saved the stock value of a year (Stock > Valuation > Year-end). One empty column: no old row is written, no old column changes.
--   YearEndSnapshot.savedBy   a person's id, or 'system' when Nexus saved it by itself on the last night of the year
-- null = saved before this step: nobody kept it.

-- AlterTable
ALTER TABLE "YearEndSnapshot" ADD COLUMN     "savedBy" TEXT;
