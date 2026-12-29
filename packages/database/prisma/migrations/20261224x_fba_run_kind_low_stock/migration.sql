-- A send planned because stock is low is a run of the kind LOW_STOCK (fba-automation/run.service.ts). The rule of this table knew only
-- SCHEDULED and MANUAL, so the database refused every such run. The rule is made again with the third word: no row is written or
-- changed, and the version before this one keeps working.
ALTER TABLE "FbaAutomationRun" DROP CONSTRAINT IF EXISTS "FbaAutomationRun_kind_check";
ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT "FbaAutomationRun_kind_check" CHECK ("kind" IN ('SCHEDULED', 'MANUAL', 'LOW_STOCK'));
