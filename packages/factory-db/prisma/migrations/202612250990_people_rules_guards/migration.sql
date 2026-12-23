-- Written by hand: the functions of this block that an earlier folder writes too, whole, in their last text. When the migrations are renumbered,
-- keep this file as it is under its new timestamp; it stays after ..._refused_hurt_calls_over_guards.
--
-- A report of an accident that was refused on its way (somebody named in it had left before the phone was online) says who was hurt, as a
-- refused call does: it is over from the moment it came, and it goes after the same term. REPLACED: factory_refused_hurt_call_over, the text
-- of the folder before word for word and one more kind; who asks it stays (the guard of a delete and factory_refused_hurt_calls_away).

CREATE OR REPLACE FUNCTION "factory_refused_hurt_call_over"(refused uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."FloorRefusedAction" r
      CROSS JOIN LATERAL (
        SELECT coalesce(r."discardedAt", r."resolvedAt", r."serverTime" + interval '1 day') AS "at"
         WHERE r."kind" = 'andon.call.send'
           AND (r."payload" ->> 'code' = 'SAFETY'
                OR EXISTS (SELECT 1 FROM public."HelpCallType" t WHERE t."tenantId" = r."tenantId" AND t."id"::text = r."payload" ->> 'typeId' AND t."code" = 'SAFETY'))
        UNION ALL
        SELECT coalesce(c."solvedAt", c."cancelledAt")
          FROM public."HelpCall" c JOIN public."HelpCallType" t ON t."tenantId" = c."tenantId" AND t."siteId" = c."siteId" AND t."id" = c."typeId" AND t."code" = 'SAFETY'
         WHERE r."kind" = 'andon.call.answer' AND c."tenantId" = r."tenantId" AND c."id"::text = r."payload" ->> 'callId'
        UNION ALL
        SELECT r."serverTime"
         WHERE r."kind" = 'safety.incident.report'
           AND (r."payload" ->> 'kind' = 'INJURY'
                OR CASE WHEN jsonb_typeof(r."payload" -> 'people') = 'array' THEN jsonb_array_length(r."payload" -> 'people') > 0 ELSE false END)) ended
     WHERE r."id" = refused AND ended."at" IS NOT NULL
       -- As the calls themselves: a day and a half covers every time zone.
       AND EXISTS (SELECT 1 FROM public."RetentionRule" q
                    WHERE q."tenantId" = r."tenantId" AND q."recordType" = 'HelpCall' AND q."active" AND q."thenAction"::text = 'ANONYMISE'
                      AND (q."companyId" IS NULL OR q."companyId" = r."companyId")
                      AND ended."at" + make_interval(months => q."keepMonths") < now() + interval '36 hours'))
$$;

-- A person of an accident written by hand may be one of the factory (IncidentPerson.colleague). The office says later who it was, so the mark
-- changes with the name, and never stands beside a staff record. REPLACED: factory_incident_person_guard (..._protected_safety_w2b_guards), its
-- text word for word, with the mark among what may change and one rule more. Two columns of a neighbouring block (noDaysReportAt, noDaysReportById:
-- "no day was lost") may change too: named here, so that this function is written in one place; a name of no column changes nothing.

CREATE OR REPLACE FUNCTION "factory_incident_person_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['involvement', 'employeeId', 'outsideName', 'colleague', 'bodyParts', 'bodySide', 'nature', 'firstAidGiven', 'sentToHospital', 'noDaysReportAt', 'noDaysReportById', 'version', 'updatedAt'];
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
    IF NEW."colleague" AND NEW."employeeId" IS NOT NULL THEN
      RAISE EXCEPTION 'incidents: person % of an incident has a staff record: a colleague by hand has none', NEW."id"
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
