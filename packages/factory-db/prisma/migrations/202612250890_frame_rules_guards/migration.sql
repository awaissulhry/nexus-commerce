-- The people of an accident: the two columns of 202612250800_incident_days_answer_schema (the answer "INAIL needs no report by days for them").
-- 1. The guard of the table, whole, as 202610318801_protected_safety_w2b_guards wrote it: the two may change while the accident is open.
CREATE OR REPLACE FUNCTION "factory_incident_person_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['involvement', 'employeeId', 'outsideName', 'bodyParts', 'bodySide', 'nature', 'firstAidGiven', 'sentToHospital', 'noDaysReportAt', 'noDaysReportById', 'version', 'updatedAt'];
  incident record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") IS NOT TRUE THEN
      RETURN NEW;
    END IF;
    IF (NEW."employeeId" IS NULL) = (NEW."outsideName" IS NULL) OR NOT "factory_protected_words_ok"(NEW."outsideName", 200) THEN
      RAISE EXCEPTION 'incidents: person % of an incident is a person of the company or someone from outside by name, exactly one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF cardinality(NEW."bodyParts") <> (SELECT count(DISTINCT part) FROM unnest(NEW."bodyParts") part)
       OR (NEW."bodySide" IS NOT NULL AND cardinality(NEW."bodyParts") = 0) THEN
      RAISE EXCEPTION 'incidents: person % of an incident names each body part once, and a side only with the parts', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."involvement" = 'INVOLVED'
       AND (cardinality(NEW."bodyParts") > 0 OR NEW."nature" IS NOT NULL OR NEW."firstAidGiven" OR NEW."sentToHospital") THEN
      RAISE EXCEPTION 'incidents: person % was involved, not hurt: no injury, first aid or hospital is recorded', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF current_user <> 'factory_floor_runtime' THEN
    SELECT i."kind"::text AS kind, i."status"::text AS status INTO incident
      FROM "Incident" i WHERE i."tenantId" = coalesce(NEW."tenantId", OLD."tenantId") AND i."id" = coalesce(NEW."incidentId", OLD."incidentId") FOR SHARE;
    IF FOUND THEN
      IF incident.status <> 'OPEN' THEN
        RAISE EXCEPTION 'incidents: the people of incident % change only while it is OPEN (it is %)', coalesce(NEW."incidentId", OLD."incidentId"), incident.status
          USING ERRCODE = 'check_violation';
      END IF;
      IF TG_OP <> 'DELETE' AND NEW."involvement" = 'INJURED' AND incident.kind <> 'INJURY' THEN
        RAISE EXCEPTION 'incidents: person % is injured, so incident % is an injury, not a %', NEW."id", NEW."incidentId", incident.kind
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) THEN
    RAISE EXCEPTION 'incidents: the incident and creation of person % never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- 2. The rule of the two, in a function of its own: somebody's answer at a time (both or none), for a hurt person only, and never while the person
--    is written down (a tablet writes people, and does not answer for them).
CREATE FUNCTION "factory_incident_days_answer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."noDaysReportAt" IS NOT NULL THEN
    RAISE EXCEPTION 'incidents: person % is written down first; if INAIL needs a report by days is answered after, in the office', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."noDaysReportAt" IS NULL) <> (NEW."noDaysReportById" IS NULL) OR (NEW."noDaysReportAt" IS NOT NULL AND NEW."involvement" <> 'INJURED') THEN
    RAISE EXCEPTION 'incidents: "no report by days" for person % is the answer of somebody at a time, for a hurt person only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "IncidentPerson_factory_days_answer_guard" BEFORE INSERT OR UPDATE ON "IncidentPerson" FOR EACH ROW EXECUTE FUNCTION "factory_incident_days_answer_guard"();
