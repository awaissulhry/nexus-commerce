-- Papers for the tax office (24 December 2026): two empty columns. No old row is written and no old column changes.
--   FiscalInvoice.sums, CreditNote.sums   what the paper says, line by line, kept with its number; null = numbered before,
--                                         drawn by the rule of then

-- AlterTable
ALTER TABLE "FiscalInvoice" ADD COLUMN     "sums" JSONB;

-- AlterTable
ALTER TABLE "CreditNote" ADD COLUMN     "sums" JSONB;
