-- Papers for the tax office (24 December 2026): three empty columns. No old row is written and no old column changes.
--   FiscalInvoice.sums, CreditNote.sums   what the paper says, kept with its number; null = numbered before, drawn as then
--   Workspace.takingsRuleFrom             this moment, for every business there is: a day of takings that was over by now
--                                         keeps its old sum. The default is taken away again, so a later business has none.

-- AlterTable
ALTER TABLE "FiscalInvoice" ADD COLUMN     "sums" JSONB;

-- AlterTable
ALTER TABLE "CreditNote" ADD COLUMN     "sums" JSONB;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "takingsRuleFrom" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Workspace" ALTER COLUMN "takingsRuleFrom" DROP DEFAULT;
