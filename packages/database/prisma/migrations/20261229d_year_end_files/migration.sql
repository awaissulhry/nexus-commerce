-- Everything behind the year-end files for the accountant, kept in the same moment as the value of the stock (Stock > Valuation > Year-end).
-- One empty column: no old row is written, no old column changes.
--   YearEndSnapshot.files   products and what they cost, pieces per place, open cost layers, goods on the way
-- null = saved before this step: the download names what that year does not hold.

-- AlterTable
ALTER TABLE "YearEndSnapshot" ADD COLUMN     "files" JSONB;
