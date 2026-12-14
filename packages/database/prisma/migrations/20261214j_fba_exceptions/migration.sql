-- FBA v3 FB-13 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/F35, F36, F43, F30) —
-- the exception engine: the one code a proposed send shows on its card, every exception with its fixes, and a person's
-- pick of a fix. Pre-approved by the Owner (isr-v2/RULINGS.md O10). Additive only:
--   · FbaAutomationProposal gets four columns: three nullable and "exceptions" JSONB NOT NULL with a constant default
--     ('[]' = none worked out), so ADD COLUMN is metadata-only and no row is rewritten;
--   · one index for the exceptions list (newest first per status).
-- No new table: the proposal's grants, row-level security policy and workspace trigger already cover the new columns.
-- An older release ignores the columns.

-- AlterTable
ALTER TABLE "FbaAutomationProposal" ADD COLUMN     "exceptionAt" TIMESTAMP(3),
ADD COLUMN     "exceptionCode" TEXT,
ADD COLUMN     "exceptionDecision" JSONB,
ADD COLUMN     "exceptions" JSONB NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE INDEX "FbaAutomationProposal_workspaceId_status_exceptionAt_idx" ON "FbaAutomationProposal"("workspaceId", "status", "exceptionAt");
