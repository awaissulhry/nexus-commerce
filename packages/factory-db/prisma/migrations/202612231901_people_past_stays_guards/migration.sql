-- Written by hand (Prisma does not model triggers). Its tables come from …_people_past_stays_schema. When the migrations are renumbered,
-- keep this file as it is under its new timestamp, between that schema folder and the policy folder. It redefines no earlier function.
--
-- The times of work that ended before a person came back on the same record, and a person added by mistake.
-- Every refusal is a check_violation (SQLSTATE 23514).

-- EmployeePastStay
--   INSERT     the last day on or after the first, the new first day after the last; not taken back yet. The person is one who had left:
--              the row is written before the record opens again, in the same command.
--   UPDATE     an UPDATE that changes nothing passes; only the taking back is written, once: when and by whom together.
--   DELETE     refused. TRUNCATE refused.
CREATE FUNCTION "factory_employee_past_stay_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'people: the earlier time of work % is never deleted; it is taken back', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - ARRAY['takenBackAt', 'takenBackById']) <> (to_jsonb(OLD) - ARRAY['takenBackAt', 'takenBackById']) THEN
      RAISE EXCEPTION 'people: the earlier time of work % keeps its person and its days', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."takenBackAt" IS NOT NULL THEN
      RAISE EXCEPTION 'people: the coming back of % was taken back already; it never changes again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."takenBackAt" IS NULL) <> (NEW."takenBackById" IS NULL) THEN
    RAISE EXCEPTION 'people: the coming back of % is taken back with when and by whom, both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endDate" < NEW."startDate" OR NEW."returnedOn" <= NEW."endDate" THEN
    RAISE EXCEPTION 'people: the earlier time of work % ends on or after its first day, and the person comes back after its last day', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."takenBackAt" IS NOT NULL THEN
      RAISE EXCEPTION 'people: a coming back starts not taken back (%)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT e."status"::text INTO person_state FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
    IF person_state IS NOT NULL AND person_state <> 'LEFT' THEN
      RAISE EXCEPTION 'people: only a person who left comes back (employee % is %)', NEW."employeeId", person_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "EmployeePastStay_guard" BEFORE INSERT OR UPDATE OR DELETE ON "EmployeePastStay"
  FOR EACH ROW EXECUTE FUNCTION "factory_employee_past_stay_guard"();
CREATE TRIGGER "EmployeePastStay_no_truncate" BEFORE TRUNCATE ON "EmployeePastStay"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_people_w2b_refuse_truncate"();

-- Employee: added by mistake. Beside factory_employee_guard, which stays as it is.
--   Set once, on a record that is LEFT, never cleared; a record added by mistake never works again (the person is added anew).
CREATE FUNCTION "factory_employee_added_by_mistake_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."addedByMistakeAt" IS NOT NULL AND NEW."addedByMistakeAt" IS DISTINCT FROM OLD."addedByMistakeAt" THEN
    RAISE EXCEPTION 'people: record % was taken back as added by mistake; that stays', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."addedByMistakeAt" IS NOT NULL AND NEW."status" <> 'LEFT' THEN
    RAISE EXCEPTION 'people: record % was added by mistake: it does not work here (add the person again)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Employee_added_by_mistake" BEFORE INSERT OR UPDATE OF "addedByMistakeAt", "status" ON "Employee"
  FOR EACH ROW EXECUTE FUNCTION "factory_employee_added_by_mistake_guard"();
