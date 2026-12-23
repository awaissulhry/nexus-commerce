-- Written by hand: a function of this block once more, whole, after ..._people_rules_guards (a folder that ran is never changed). When the
-- migrations are renumbered, keep this file as it is under its new timestamp.
--
-- A report of an accident that was refused on its way from the floor is opened through one door that writes down who read it. REPLACED:
-- factory_protected_view_check (..._hurt_call_people_guards), its text word for word, with one kind of record more.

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
  ELSIF NEW."recordType" = 'REFUSED_REPORT' THEN
    IF NEW."employeeId" IS NOT NULL THEN
      RAISE EXCEPTION 'protected safety data: view % of a refused report names no employee (the report says who, as long as it is there)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT r."companyId", NULL::uuid INTO record_company, record_person
      FROM "FloorRefusedAction" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId" AND r."kind" = 'safety.incident.report';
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
