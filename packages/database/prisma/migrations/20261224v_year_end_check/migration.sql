-- What stands beside the saved year-end sum (25 December 2026): two empty columns. No old row is written, no old column changes.
--   YearEndSnapshot.layerCheck   the cost layers against what lies on our shelves on the day it was saved: pieces and euro, per product
--   YearEndSnapshot.amazonFba    the goods at Amazon on that day, a line of its own; they are not in the sum
-- null = saved before this day, or the check could not be read (the sum is saved all the same).

-- AlterTable
ALTER TABLE "YearEndSnapshot" ADD COLUMN     "layerCheck" JSONB,
ADD COLUMN     "amazonFba" JSONB;
