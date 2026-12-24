-- Daily takings (24 December 2026): one column, no old column changes.
--   Workspace.takingsRuleFrom   this moment, for every business there is: a day of takings that was over by now keeps its
--                               old sum. The default is taken away again, so a business made later has none.

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "takingsRuleFrom" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Workspace" ALTER COLUMN "takingsRuleFrom" DROP DEFAULT;
