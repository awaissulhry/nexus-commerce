-- Written by hand (Prisma does not model triggers). It redefines the two functions of …_people_past_stays_guards, adds one, and lets the
-- guard of EmployeePastStay run AFTER the row, as the later guards do: a row of another tenant meets row-level security first. When the migrations are renumbered, keep this file as it is under its new timestamp, after that folder.
--
-- What only the app held until now, held by the database too. Every refusal is a check_violation (SQLSTATE 23514).
--   1. A person who left works again only with the time that ended kept beside the record (an EmployeePastStay row of exactly those days).
--   2. That row carries the days the record had, never others.
--   3. "Added by mistake" is for somebody new: working, added less than a day ago, never signed in, never here before. Without this one
--      UPDATE could hide a person with years of history for good.

-- EmployeePastStay: as before, and on INSERT the days are the record's own.
CREATE OR REPLACE FUNCTION "factory_employee_past_stay_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person record;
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
    SELECT e."status"::text AS state, e."startDate" AS first_day, e."endDate" AS last_day INTO person
      FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
    IF FOUND AND person.state <> 'LEFT' THEN
      RAISE EXCEPTION 'people: only a person who left comes back (employee % is %)', NEW."employeeId", person.state
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND (person.first_day IS DISTINCT FROM NEW."startDate" OR person.last_day IS DISTINCT FROM NEW."endDate") THEN
      RAISE EXCEPTION 'people: the earlier time of work % carries the days of the record (% to %)', NEW."id", person.first_day, person.last_day
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "EmployeePastStay_guard" ON "EmployeePastStay";
CREATE TRIGGER "EmployeePastStay_guard" AFTER INSERT OR UPDATE OR DELETE ON "EmployeePastStay"
  FOR EACH ROW EXECUTE FUNCTION "factory_employee_past_stay_guard"();

-- Employee: added by mistake. As before, and set only on somebody new.
CREATE OR REPLACE FUNCTION "factory_employee_added_by_mistake_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."addedByMistakeAt" IS NOT NULL AND NEW."addedByMistakeAt" IS DISTINCT FROM OLD."addedByMistakeAt" THEN
    RAISE EXCEPTION 'people: record % was taken back as added by mistake; that stays', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."addedByMistakeAt" IS NOT NULL AND NEW."status" <> 'LEFT' THEN
    RAISE EXCEPTION 'people: record % was added by mistake: it does not work here (add the person again)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."addedByMistakeAt" IS NULL OR (TG_OP = 'UPDATE' AND OLD."addedByMistakeAt" IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'people: record % starts as a person who works here; "added by mistake" comes after', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'ACTIVE' THEN
    RAISE EXCEPTION 'people: record % left already: their time of work is history, not a mistake', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."addedByMistakeAt" > OLD."createdAt" + interval '1 day' THEN
    RAISE EXCEPTION 'people: record % was added more than a day ago: the person leaves, the record stays', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "EmployeePastStay" s WHERE s."tenantId" = OLD."tenantId" AND s."employeeId" = OLD."id") THEN
    RAISE EXCEPTION 'people: the person of record % worked here before: it is no mistake', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "FloorSession" f JOIN "Worker" w ON w."tenantId" = f."tenantId" AND w."id" = f."workerId" WHERE w."tenantId" = OLD."tenantId" AND w."employeeId" = OLD."id") THEN
    RAISE EXCEPTION 'people: the person of record % signed in already: it is no mistake', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- Employee: who left works again only with the time that ended kept.
CREATE FUNCTION "factory_employee_comes_back_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'LEFT' AND NEW."status" <> 'LEFT' AND NOT EXISTS (
    SELECT 1 FROM "EmployeePastStay" s
     WHERE s."tenantId" = OLD."tenantId" AND s."employeeId" = OLD."id" AND s."takenBackAt" IS NULL
       AND s."startDate" = OLD."startDate" AND s."endDate" = OLD."endDate"
  ) THEN
    RAISE EXCEPTION 'people: record % left; it opens again only with that time of work kept beside it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Employee_comes_back" BEFORE UPDATE OF "status" ON "Employee"
  FOR EACH ROW EXECUTE FUNCTION "factory_employee_comes_back_guard"();
