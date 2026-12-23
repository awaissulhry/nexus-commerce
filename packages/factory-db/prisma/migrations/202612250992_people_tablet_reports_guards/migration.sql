-- The report of an accident from a tablet that many people use.
--
-- 1. "Incident": a report that waited on a tablet names who pressed it, never who is signed in when it arrives. Where nobody knows who pressed, it
--    names the tablet it came from. The guard is the one of 202612231915 with that one rule changed; every other rule stands as it was.
-- 2. A refused report goes after its term whatever it says: who sent it, and its words, are of the safety people from the moment it came. The
--    function is the one of 202612250990 without the question whether somebody is named in it.

-- =====================================================================================================================
-- 1. Who reports.
CREATE OR REPLACE FUNCTION "factory_incident_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['kind', 'occurredAt', 'what', 'areaId', 'stationId', 'machineId', 'place', 'immediateAction', 'maintenanceRequestId', 'helpCallId', 'severity',
                                   'seenAt', 'seenById', 'status', 'closedAt', 'closedById', 'cancelledAt', 'cancelledById', 'cancelReason', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'incidents: incident % is closed or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_protected_words_ok"(NEW."what", 2000) OR NEW."what" IS NULL THEN
    RAISE EXCEPTION 'incidents: incident % says what happened (at most 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF num_nonnulls(NEW."areaId", NEW."stationId", NEW."machineId", NEW."place") = 0
     OR NOT "factory_protected_words_ok"(NEW."place", 500) OR NOT "factory_protected_words_ok"(NEW."immediateAction", 500) THEN
    RAISE EXCEPTION 'incidents: incident % says where it happened: an area, a station, a machine or a place in words (words at most 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."occurredAt" > NEW."reportedAt" THEN
    RAISE EXCEPTION 'incidents: incident % happened at the latest when it was reported', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."seenAt" IS NULL) <> (NEW."seenById" IS NULL) THEN
    RAISE EXCEPTION 'incidents: incident % was seen by safety with when and by whom, both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) OR (NEW."status" = 'CLOSED') <> (NEW."closedById" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledById" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelReason" IS NOT NULL) OR NOT "factory_protected_words_ok"(NEW."cancelReason", 500) THEN
    RAISE EXCEPTION 'incidents: incident % is CLOSED exactly with when and by whom, and CANCELLED exactly with when, by whom and the reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reporterAnonymous" THEN
    IF num_nonnulls(NEW."reportedByWorkerId", NEW."reportedById", NEW."deviceId", NEW."createdById") > 0 THEN
      RAISE EXCEPTION 'incidents: incident % was sent without a name: no reporter, creator or tablet is stored with it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (NEW."reportedVia" = 'FLOOR' AND (num_nonnulls(NEW."reportedByWorkerId", NEW."deviceId") = 0 OR NEW."reportedById" IS NOT NULL))
     OR (NEW."reportedVia" = 'OFFICE' AND (NEW."reportedById" IS NULL OR NEW."reportedByWorkerId" IS NOT NULL OR NEW."deviceId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'incidents: incident % names its reporter: the floor worker of a floor report (or the tablet it came from, when nobody knows who pressed), the office user of an office one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."helpCallId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."helpCallId" IS DISTINCT FROM OLD."helpCallId") THEN
    IF NOT EXISTS (
      SELECT 1 FROM "HelpCall" c JOIN "HelpCallType" t ON t."tenantId" = c."tenantId" AND t."siteId" = c."siteId" AND t."id" = c."typeId"
       WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."id" = NEW."helpCallId" AND t."code" = 'SAFETY') THEN
      RAISE EXCEPTION 'incidents: incident % comes from a call for a person who is hurt, of its own site', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."seenAt" IS NOT NULL THEN
      RAISE EXCEPTION 'incidents: incident % starts OPEN, not seen yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."reportedVia" = 'FLOOR') <> (current_user = 'factory_floor_runtime') THEN
      RAISE EXCEPTION 'incidents: incident % is a % report; a floor report is sent from a floor session, an office one from the office', NEW."id", NEW."reportedVia"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'INJURY' AND NEW."reporterAnonymous" THEN
      RAISE EXCEPTION 'incidents: incident % is an injury; only a near miss or a hazard may be sent without a name', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) THEN
    RAISE EXCEPTION 'incidents: the company, number, reporter, tablet, report time and creation of incident % never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."seenAt" IS NOT NULL AND (NEW."seenAt", NEW."seenById") IS DISTINCT FROM (OLD."seenAt", OLD."seenById") THEN
    RAISE EXCEPTION 'incidents: incident % was seen by safety once; that is never rewritten', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'incidents: incident % is CANCELLED; it no longer changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'CLOSED' AND NEW."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'incidents: incident % is CLOSED; reopen it first', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'CLOSED'
     AND (to_jsonb(NEW) - ARRAY['status', 'closedAt', 'closedById', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'closedAt', 'closedById', 'version', 'updatedAt']) THEN
    RAISE EXCEPTION 'incidents: incident % is CLOSED; reopening it changes nothing else', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'CLOSED' AND OLD."status" <> 'CLOSED' THEN
    IF EXISTS (SELECT 1 FROM "IncidentAction" a WHERE a."tenantId" = NEW."tenantId" AND a."incidentId" = NEW."id" AND a."status" = 'OPEN') THEN
      RAISE EXCEPTION 'incidents: incident % is held open while one of its actions is open', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "InailFiling" f WHERE f."tenantId" = NEW."tenantId" AND f."incidentId" = NEW."id" AND f."status" IN ('WAITING_CERTIFICATE', 'DUE')) THEN
      RAISE EXCEPTION 'incidents: incident % is held open while an INAIL filing of it waits (its certificate, or the filing)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."kind" <> 'INJURY' AND OLD."kind" = 'INJURY'
     AND EXISTS (SELECT 1 FROM "IncidentPerson" p WHERE p."tenantId" = NEW."tenantId" AND p."incidentId" = NEW."id" AND p."involvement" = 'INJURED') THEN
    RAISE EXCEPTION 'incidents: incident % stays an injury while a person is injured in it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- 2. The term of a refused report.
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
         WHERE r."kind" = 'safety.incident.report') ended
     WHERE r."id" = refused AND ended."at" IS NOT NULL
       -- As the calls themselves: a day and a half covers every time zone.
       AND EXISTS (SELECT 1 FROM public."RetentionRule" q
                    WHERE q."tenantId" = r."tenantId" AND q."recordType" = 'HelpCall' AND q."active" AND q."thenAction"::text = 'ANONYMISE'
                      AND (q."companyId" IS NULL OR q."companyId" = r."companyId")
                      AND ended."at" + make_interval(months => q."keepMonths") < now() + interval '36 hours'))
$$;
