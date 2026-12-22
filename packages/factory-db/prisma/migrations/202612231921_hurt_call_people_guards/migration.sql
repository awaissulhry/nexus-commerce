-- Written by hand. When the migrations are renumbered, keep this file as it is under its new timestamp; it stays after
-- ..._hurt_call_erased_whole_guards and ..._hurt_call_people_schema (the new enum value is used only after the step that adds it).
--
-- 1. "ProtectedView" may say that somebody of the safety people read a call for a hurt person ("HURT_CALL"): the call is one of its company,
--    and the view names no employee. REPLACED: factory_protected_view_check, as it was but for that branch.
-- 2. The erasing keeps every call of an accident whose last call has a report. REPLACED: factory_help_call_erase_guard, as it was but for that.
-- 3. A call for a hurt person that was refused on its way (or a refused answer to one) is no call: it stands in "FloorRefusedAction", with the
--    person and the device, which it cannot be without. After the term of the same retention rule, closed, it goes as a whole:
--    "factory_refused_hurt_calls_away" is the one door, and the row's own guard asks the same. Nothing else of that table is ever deleted.
--    REPLACED: the trigger "FloorRefusedAction_guard" (its function stays), split so that a delete is asked on its own.

CREATE OR REPLACE FUNCTION "factory_protected_view_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_company uuid;
  record_person uuid;
BEGIN
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NULL) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF NEW."recordType" IN ('INCIDENT_PEOPLE_LIST', 'HEALTH_VISIT_LIST') THEN
    IF NEW."recordId" IS NOT NULL OR NEW."what" NOT IN ('LIST', 'PRINT') THEN
      RAISE EXCEPTION 'protected safety data: view % of a list names no record and is a LIST or a PRINT', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."recordId" IS NULL OR NEW."what" = 'LIST' THEN
    RAISE EXCEPTION 'protected safety data: view % of a % names the record, and is OPEN, COPY or PRINT', NEW."id", NEW."recordType"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."recordType" = 'HEALTH_VISIT' THEN
    SELECT v."companyId", v."employeeId" INTO record_company, record_person FROM "HealthVisit" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."recordId";
  ELSIF NEW."recordType" = 'FITNESS_JUDGEMENT' THEN
    SELECT j."companyId", j."employeeId" INTO record_company, record_person FROM "FitnessJudgement" j WHERE j."tenantId" = NEW."tenantId" AND j."id" = NEW."recordId";
  ELSIF NEW."recordType" = 'INCIDENT_PERSON' THEN
    SELECT i."companyId", p."employeeId" INTO record_company, record_person
      FROM "IncidentPerson" p JOIN "Incident" i ON i."tenantId" = p."tenantId" AND i."id" = p."incidentId"
     WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."recordId";
  ELSIF NEW."recordType" = 'HURT_CALL' THEN
    IF NEW."employeeId" IS NOT NULL THEN
      RAISE EXCEPTION 'protected safety data: view % of a call for a hurt person names no employee (the call says who, as long as it may)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."companyId", NULL::uuid INTO record_company, record_person
      FROM "HelpCall" c JOIN "HelpCallType" t ON t."tenantId" = c."tenantId" AND t."siteId" = c."siteId" AND t."id" = c."typeId" AND t."code" = 'SAFETY'
      JOIN "Station" s ON s."tenantId" = c."tenantId" AND s."siteId" = c."siteId" AND s."id" = c."stationId"
     WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."recordId";
  ELSIF NEW."recordType" = 'PRODUCT_SAFETY_INJURY' THEN
    IF NEW."employeeId" IS NOT NULL THEN
      RAISE EXCEPTION 'protected safety data: view % of a safety report''s injury names no employee (the person hurt is outside the company)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT x."companyId", NULL::uuid INTO record_company, record_person FROM "ProductSafetyInjury" x WHERE x."tenantId" = NEW."tenantId" AND x."id" = NEW."recordId";
  ELSE
    SELECT i."companyId", p."employeeId" INTO record_company, record_person
      FROM "InailFiling" f JOIN "Incident" i ON i."tenantId" = f."tenantId" AND i."id" = f."incidentId"
      JOIN "IncidentPerson" p ON p."tenantId" = f."tenantId" AND p."id" = f."incidentPersonId"
     WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."recordId";
  END IF;
  IF FOUND AND (record_company, record_person) IS DISTINCT FROM (NEW."companyId", NEW."employeeId") THEN
    RAISE EXCEPTION 'protected safety data: view % names the company and the person of the % it is of', NEW."id", NEW."recordType"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_help_call_erase_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  erased CONSTANT text[] := ARRAY['workerId', 'employeeId', 'note', 'resolutionNote', 'createdById', 'deviceId', 'clientEventId', 'workOrderId', 'bundleId', 'place',
                                  'seenById', 'onTheWayById', 'solvedById', 'cancelledById', 'healthErasedAt', 'version', 'updatedAt'];
  closers CONSTANT text[] := ARRAY['seenById', 'onTheWayById', 'solvedById', 'cancelledById'];
  closer text;
  caller uuid;
BEGIN
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR current_user = 'factory_floor_runtime' THEN
    RAISE EXCEPTION 'andon: the health of help call % is erased after its term, never when it is sent and never from the floor', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."healthErasedAt" IS NOT NULL OR OLD."status"::text NOT IN ('SOLVED', 'CANCELLED')
     OR NOT EXISTS (SELECT 1 FROM "HelpCallType" t WHERE t."tenantId" = OLD."tenantId" AND t."siteId" = OLD."siteId" AND t."id" = OLD."typeId" AND t."code" = 'SAFETY') THEN
    RAISE EXCEPTION 'andon: only a closed call for a hurt person has its health erased, once (help call %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Of one accident there may be more calls (the person called again from another place): all of them are kept with the report of the last.
  IF EXISTS (
    WITH RECURSIVE goes_on("id") AS (
      SELECT OLD."id"
      UNION
      SELECT c."outcomeRecordId" FROM "HelpCall" c JOIN goes_on g ON c."id" = g."id" WHERE c."tenantId" = OLD."tenantId" AND c."outcomeRecordType" = 'HelpCall' AND c."outcomeRecordId" IS NOT NULL)
    SELECT 1 FROM "Incident" i JOIN goes_on g ON i."helpCallId" = g."id" WHERE i."tenantId" = OLD."tenantId") THEN
    RAISE EXCEPTION 'andon: help call % is kept with the accident report made of it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The sweep counts whole days of the factory; a day and a half covers every time zone.
  IF NOT EXISTS (
    SELECT 1 FROM "RetentionRule" r JOIN "Station" s ON s."tenantId" = OLD."tenantId" AND s."siteId" = OLD."siteId" AND s."id" = OLD."stationId"
     WHERE r."tenantId" = OLD."tenantId" AND r."recordType" = 'HelpCall' AND r."active" AND r."thenAction"::text = 'ANONYMISE'
       AND (r."companyId" IS NULL OR r."companyId" = s."companyId")
       AND coalesce(OLD."solvedAt", OLD."cancelledAt") + make_interval(months => r."keepMonths") < now() + interval '36 hours') THEN
    RAISE EXCEPTION 'andon: the health of help call % is kept until the term of a retention rule has passed', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - erased) IS DISTINCT FROM (to_jsonb(OLD) - erased) THEN
    RAISE EXCEPTION 'andon: erasing the health of help call % changes nothing else', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  caller := coalesce(OLD."workerId", OLD."createdById");
  FOREACH closer IN ARRAY closers LOOP
    IF (to_jsonb(NEW) ->> closer) IS DISTINCT FROM nullif(to_jsonb(OLD) ->> closer, caller::text) THEN
      RAISE EXCEPTION 'andon: erasing help call % clears "%" only where it is the person who called', OLD."id", closer
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- 3. The refused ones.
CREATE FUNCTION "factory_refused_hurt_call_over"(refused uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."FloorRefusedAction" r
     WHERE r."id" = refused AND r."status"::text <> 'OPEN' AND r."kind" IN ('andon.call.send', 'andon.call.answer')
       AND (r."payload" ->> 'code' = 'SAFETY'
            OR EXISTS (SELECT 1 FROM public."HelpCallType" t WHERE t."tenantId" = r."tenantId" AND t."id"::text = r."payload" ->> 'typeId' AND t."code" = 'SAFETY')
            OR EXISTS (SELECT 1 FROM public."HelpCall" c JOIN public."HelpCallType" t ON t."tenantId" = c."tenantId" AND t."siteId" = c."siteId" AND t."id" = c."typeId"
                        WHERE c."tenantId" = r."tenantId" AND c."id"::text = r."payload" ->> 'callId' AND t."code" = 'SAFETY'))
       -- As the calls themselves: a day and a half covers every time zone.
       AND EXISTS (SELECT 1 FROM public."RetentionRule" q
                    WHERE q."tenantId" = r."tenantId" AND q."recordType" = 'HelpCall' AND q."active" AND q."thenAction"::text = 'ANONYMISE'
                      AND (q."companyId" IS NULL OR q."companyId" = r."companyId")
                      AND coalesce(r."discardedAt", r."resolvedAt") + make_interval(months => q."keepMonths") < now() + interval '36 hours'))
$$;

CREATE FUNCTION "factory_floor_refused_away_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF "factory_refused_hurt_call_over"(OLD."id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'floor sync: refused action % is discarded, never deleted', OLD."id"
    USING ERRCODE = 'check_violation';
END
$$;

DROP TRIGGER "FloorRefusedAction_guard" ON "FloorRefusedAction";
CREATE TRIGGER "FloorRefusedAction_guard" BEFORE INSERT OR UPDATE ON "FloorRefusedAction"
  FOR EACH ROW EXECUTE FUNCTION "factory_floor_refused_action_guard"();
CREATE TRIGGER "FloorRefusedAction_away" BEFORE DELETE ON "FloorRefusedAction"
  FOR EACH ROW EXECUTE FUNCTION "factory_floor_refused_away_guard"();

CREATE FUNCTION "factory_refused_hurt_calls_away"(refused uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant CONSTANT uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  gone integer;
BEGIN
  IF tenant IS NULL OR NULLIF(current_setting('factory.party_id', true), '') IS NOT NULL OR NULLIF(current_setting('factory.site_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'floor sync: only the tenant''s own system takes refused calls away'
      USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public."FloorRefusedAction" r WHERE r."tenantId" = tenant AND r."id" = ANY(refused) AND public."factory_refused_hurt_call_over"(r."id");
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END
$$;
REVOKE ALL ON FUNCTION "factory_refused_hurt_calls_away"(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_refused_hurt_calls_away"(uuid[]) TO "factory_runtime";
