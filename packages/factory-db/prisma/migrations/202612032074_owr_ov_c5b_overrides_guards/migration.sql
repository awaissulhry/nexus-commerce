-- owr-ov-c5b (lane owr-, flow C; design/finish-audit-2026-12-03/BLOCKS.md § 2 row C54; the Owner's override rule of 2026-12-03/04: a
-- business stop is a warning a person passes with a reason, audited). Written by hand, with no table, column or policy change.
-- Numbered after 202612032073 (owr-ov-c6b), when this lane took the migration token; the policy migration after it is the generator's
-- output again.
--
-- factory_in_process_check_guard (202610316801_inspection_plans_w2b_guards, its latest and only body) is redefined WHOLE: every rule
-- stays but one. A passing outcome (APPROVED, PASS, GREEN) of an IN-PROCESS check on a plan whose CRITICAL check failed goes on
-- "with concession" only inside a command that passed CRITICAL_FAILED with a reason (the override kit: factory_override_allows, set
-- transaction-local by factory_override_allow). A mandatory check with no result is never passed. The final inspection
-- (factory_inspection_plan_link_guard), the incoming inspection and the NCRs are not touched: QHS-002 stays hard there.
-- The marked lines: "owr-ov-c5b".

CREATE OR REPLACE FUNCTION "factory_in_process_check_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  problem text;
  worker_employee uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: in-process check % is kept (cancelled when abandoned), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'CANCELLED' THEN
      RAISE EXCEPTION 'quality: in-process check % starts OPEN, or DECIDED at once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."planVersionId" IS NOT NULL THEN
      PERFORM "factory_inspection_version_usable"(NEW."tenantId", NEW."planVersionId",
        ARRAY[CASE NEW."kind" WHEN 'CUTTING' THEN 'CUTTING' WHEN 'END_OF_LINE' THEN 'END_OF_LINE' ELSE 'IN_LINE' END], 'in-process check', NEW."id");
    END IF;
    IF NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'in-process check', NEW."id");
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."kind", NEW."lineId", NEW."workOrderId", NEW."bundleId", NEW."workOrderOperationId", NEW."planVersionId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."kind", OLD."lineId", OLD."workOrderId", OLD."bundleId", OLD."workOrderOperationId", OLD."planVersionId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the company, kind, place, plan version and creation of in-process check % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: in-process check % is %; a decided or cancelled check never changes (a correction is an amendment)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."aqlProfileId" IS DISTINCT FROM OLD."aqlProfileId" AND NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'in-process check', NEW."id");
    END IF;
    IF (NEW."aqlProfileId", NEW."codeLetter") IS DISTINCT FROM (OLD."aqlProfileId", OLD."codeLetter")
       AND "factory_inspection_counting_started"(NEW."tenantId", NULL, NULL, NEW."id") THEN
      RAISE EXCEPTION 'quality: the AQL profile of in-process check % is frozen once counting starts', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."bundleId" IS NOT NULL OR NEW."workOrderOperationId" IS NOT NULL) AND NEW."workOrderId" IS NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names the work order of its bundle or operation', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'FIRST_PIECE' AND (NEW."workOrderId" IS NULL OR NEW."bundleId" IS NULL))
     OR (NEW."kind" = 'CUTTING' AND NEW."workOrderId" IS NULL)
     OR (NEW."kind" IN ('ROVING', 'END_OF_LINE') AND NEW."lineId" IS NULL AND NEW."workOrderId" IS NULL) THEN
    RAISE EXCEPTION 'quality: in-process check % is % without its place: a first piece names its work order and first bundle, a cutting check its work order, a roving or end-of-line check a line or a work order', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."pieces" < 0 OR NEW."defectivePieces" NOT BETWEEN 0 AND NEW."pieces" OR NEW."defects" < 0 THEN
    RAISE EXCEPTION 'quality: in-process check % counts pieces from 0, those with a defect up to them, and defects from 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."codeLetter" IS NOT NULL AND NOT "factory_inspection_letter_ok"(NEW."codeLetter") THEN
    RAISE EXCEPTION 'quality: in-process check % has an ISO 2859-1 code letter (A to R, no I or O), not %', NEW."id", NEW."codeLetter"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."inspectorWorkerId" IS NOT NULL AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names one inspector: a worker of the site or an office user', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the check of a worker (the signed-in floor inspector), not of an office user (in-process check %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DECIDED') <> (NEW."outcome" IS NOT NULL) OR (NEW."status" = 'DECIDED') <> (NEW."decidedAt" IS NOT NULL)
     OR (NEW."status" = 'DECIDED' AND (NEW."pieces" < 1 OR (NEW."inspectorWorkerId" IS NULL AND NEW."inspectorUserId" IS NULL))) THEN
    RAISE EXCEPTION 'quality: in-process check % is %; its outcome, time, inspector and pieces from 1 are set exactly when DECIDED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'DECIDED' AND NEW."signatureSha256" IS NOT NULL
     OR (NEW."kind" = 'FIRST_PIECE' AND NEW."status" = 'DECIDED' AND btrim(coalesce(NEW."signatureSha256", '')) = '') THEN
    RAISE EXCEPTION 'quality: in-process check % has a signature only when decided, and a first piece always then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."outcome" IS NOT NULL AND NOT (
    CASE NEW."kind"
      WHEN 'FIRST_PIECE' THEN NEW."outcome" IN ('APPROVED', 'REJECTED')
      WHEN 'ROVING' THEN NEW."outcome" IN ('GREEN', 'AMBER', 'RED')
      ELSE NEW."outcome" IN ('PASS', 'FAIL')
    END
  ) THEN
    RAISE EXCEPTION 'quality: a % check is not %', NEW."kind", NEW."outcome"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'quality: in-process check % is %; when and why it was cancelled are set exactly when CANCELLED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."workerId" IS NULL AND NEW."employeeId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names an employee only with their worker', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."workerId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."workerId", NEW."employeeId") IS DISTINCT FROM (OLD."workerId", OLD."employeeId")) THEN
    IF current_user = 'factory_floor_runtime' THEN
      RAISE EXCEPTION 'quality: a floor session never names the operator of a check (in-process check %): results are per operation by default (Statuto art. 4)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "PeopleLegalGate" g WHERE g."tenantId" = NEW."tenantId" AND g."siteId" = NEW."siteId"
                     AND g."purpose" = 'PERFORMANCE' AND g."switchedOffAt" IS NULL) THEN
      RAISE EXCEPTION 'quality: in-process check % names an operator only while the site''s PERFORMANCE legal gate is switched on (Statuto art. 4 c.1; People › Settings)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."employeeId" INTO worker_employee FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workerId";
    IF FOUND AND worker_employee IS DISTINCT FROM NEW."employeeId" THEN
      RAISE EXCEPTION 'quality: in-process check % keeps the operator''s own employee', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."status" = 'DECIDED' AND NEW."planVersionId" IS NOT NULL AND NEW."outcome" IN ('APPROVED', 'PASS', 'GREEN')
     AND (TG_OP = 'INSERT' OR OLD."status" = 'OPEN') THEN
    problem := "factory_inspection_results_problem"(NEW."tenantId", NEW."planVersionId", NULL, NULL, NEW."id");
    -- owr-ov-c5b (C54): a failed CRITICAL check (and only that: no mandatory check left without a result) passes "with concession"
    -- with the override kit's CRITICAL_FAILED and a reason.
    IF problem IS NOT NULL AND NOT (problem LIKE 'critical check %' AND "factory_override_allows"('CRITICAL_FAILED')) THEN
      RAISE EXCEPTION 'quality: in-process check % is not % on its plan: %', NEW."id", NEW."outcome", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
