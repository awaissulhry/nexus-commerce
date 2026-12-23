-- Written by hand (Prisma does not model functions), after 202612230015_production_help_call_place_guards. When the migrations are renumbered, keep
-- this file as it is under its new timestamp. The policies folder after it is generated (the office role writes BasketFlag now).
--
-- The office's page Production takes three answers back that were final before:
--   HelpCall           "Solved" pressed by mistake: SOLVED -> the state the call's own times say (ON_THE_WAY, SEEN, SENT). The office only.
--                      Its closing (when, who, how, the words) leaves the row; the audit trail keeps it. CANCELLED stays final. One open call
--                      for each station, type and basket stays (the partial unique indexes: a newer open call refuses it).
--   FloorLateWarning   "The date holds" / the promise changed: answered again with the other one, or the answer taken back (OPEN).
--
-- REDEFINED here, each from its newest body, word for word but for the part named:
--   factory_help_call_guard            (202610316301_floor_work_w2b_guards)       + "opened again" in its UPDATE branch
--   factory_floor_late_warning_guard   (202611280101_order_workflow_guards)       the UPDATE branch: a second answer, an answer taken back
-- Their triggers stay as they are.
--
-- VERIFIED, NOT REDEFINED: factory_basket_flag_guard (202611280901_production_floor_baskets_2_guards) already knows the office
-- (setByUserId, clearedByUserId, no device); the triggers HelpCall_spot, HelpCall_request, HelpCall_team, HelpCall_ask_to and
-- HelpCall_customer_ask fire on their own columns, which an opening again never touches.
-- HelpCall_place (…_production_help_call_place_guards) fires on its own columns too: an opening again changes neither whose call it is
-- (`perPerson`, the person) nor where the sender stands, and this guard refuses it if it did. Its unique indexes count the call again: one
-- open SAFETY call for each person, one open call for each device and person from no station, one for each station (or basket) else.

CREATE OR REPLACE FUNCTION "factory_help_call_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rank_old integer;
  rank_new integer;
  type_active boolean;
  station_line uuid;
  reopened boolean := false; -- opened again
  reopen_columns CONSTANT text[] := ARRAY['tenantId', 'status', 'solvedAt', 'solvedById', 'resolutionCode', 'resolutionNote', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'andon: help call % is solved or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT t."active" INTO type_active FROM "HelpCallType" t WHERE t."tenantId" = NEW."tenantId" AND t."siteId" = NEW."siteId" AND t."id" = NEW."typeId";
    IF FOUND AND NOT type_active THEN
      RAISE EXCEPTION 'andon: help-call type % is inactive; no call is sent with it', NEW."typeId"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."lineId" INTO station_line FROM "Station" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."stationId";
    IF FOUND AND NEW."lineId" IS DISTINCT FROM station_line THEN
      RAISE EXCEPTION 'andon: help call % carries the line of its station (%)', NEW."id", coalesce(station_line::text, 'none')
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."workerId" IS NOT NULL THEN
      PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'help call', NEW."id");
    END IF;
    PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'help call', NEW."id");
  ELSE
    IF (NEW."typeId", NEW."stationId", NEW."lineId", NEW."workerId", NEW."employeeId", NEW."workOrderId", NEW."bundleId", NEW."sentAt", NEW."deviceId", NEW."clientEventId", NEW."deviceTime", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."typeId", OLD."stationId", OLD."lineId", OLD."workerId", OLD."employeeId", OLD."workOrderId", OLD."bundleId", OLD."sentAt", OLD."deviceId", OLD."clientEventId", OLD."deviceTime", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'andon: the type, station, caller, subject and sending of help call % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Opened again: the office takes "solved" back, and the call is what its own times say. Its closing leaves the row (the audit keeps
    -- it); every other column, but the version and when it was updated, stays.
    reopened := OLD."status"::text = 'SOLVED' AND NEW."status"::text IN ('SENT', 'SEEN', 'ON_THE_WAY');
    IF reopened THEN
      IF current_user = 'factory_floor_runtime' THEN
        RAISE EXCEPTION 'andon: only the office opens help call % again', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status"::text <> (CASE WHEN OLD."onTheWayAt" IS NOT NULL THEN 'ON_THE_WAY' WHEN OLD."seenAt" IS NOT NULL THEN 'SEEN' ELSE 'SENT' END)
         OR (NEW."solvedAt", NEW."solvedById", NEW."resolutionCode", NEW."resolutionNote") IS DISTINCT FROM (NULL::timestamptz, NULL::uuid, NULL::text, NULL::text)
         OR (to_jsonb(NEW) - reopen_columns) IS DISTINCT FROM (to_jsonb(OLD) - reopen_columns) THEN
        RAISE EXCEPTION 'andon: help call % is opened again as it was before it was solved; nothing else of it changes', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END IF;
    IF (OLD."seenAt" IS NOT NULL AND (NEW."seenAt", NEW."seenById") IS DISTINCT FROM (OLD."seenAt", OLD."seenById"))
       OR (OLD."onTheWayAt" IS NOT NULL AND (NEW."onTheWayAt", NEW."onTheWayById") IS DISTINCT FROM (OLD."onTheWayAt", OLD."onTheWayById"))
       OR (OLD."solvedAt" IS NOT NULL AND (NEW."solvedAt", NEW."solvedById", NEW."resolutionCode", NEW."resolutionNote") IS DISTINCT FROM (OLD."solvedAt", OLD."solvedById", OLD."resolutionCode", OLD."resolutionNote"))
       OR (OLD."cancelledAt" IS NOT NULL AND (NEW."cancelledAt", NEW."cancelledById") IS DISTINCT FROM (OLD."cancelledAt", OLD."cancelledById"))
       OR (OLD."escalatedAt" IS NOT NULL AND NEW."escalatedAt" IS DISTINCT FROM OLD."escalatedAt")
       OR (OLD."outcomeRecordType" IS NOT NULL AND (NEW."outcomeRecordType", NEW."outcomeRecordId") IS DISTINCT FROM (OLD."outcomeRecordType", OLD."outcomeRecordId")) THEN
      RAISE EXCEPTION 'andon: a time of help call % (and who took it), its escalation and what it led to are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    rank_old := array_position(ARRAY['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED'], OLD."status"::text);
    rank_new := array_position(ARRAY['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED'], NEW."status"::text);
    IF OLD."status"::text IN ('SOLVED', 'CANCELLED') AND NEW."status" <> OLD."status" THEN
      RAISE EXCEPTION 'andon: help call % is %; it is final', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> 'CANCELLED' AND rank_new < rank_old THEN
      RAISE EXCEPTION 'andon: help call % moves forward only (Sent → Seen → On the way → Solved), not from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status"::text IN ('SOLVED', 'CANCELLED') AND NEW."escalatedAt" IS DISTINCT FROM OLD."escalatedAt" THEN
      RAISE EXCEPTION 'andon: help call % is %; it is no longer escalated', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."bundleId" IS NOT NULL AND NEW."workOrderId" IS NULL)
     OR NEW."seenAt" < NEW."sentAt" OR NEW."onTheWayAt" < coalesce(NEW."seenAt", NEW."sentAt")
     OR NEW."solvedAt" < coalesce(NEW."onTheWayAt", NEW."seenAt", NEW."sentAt") OR NEW."cancelledAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'andon: help call % names a bundle with its work order, and each time after the one before it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SENT' AND (NEW."seenAt" IS NOT NULL OR NEW."onTheWayAt" IS NOT NULL))
     OR (NEW."status" = 'SEEN' AND (NEW."seenAt" IS NULL OR NEW."onTheWayAt" IS NOT NULL))
     OR (NEW."status" = 'ON_THE_WAY' AND NEW."onTheWayAt" IS NULL)
     OR (NEW."status" = 'SOLVED') <> (NEW."solvedAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."seenById" IS NOT NULL AND NEW."seenAt" IS NULL) OR (NEW."onTheWayById" IS NOT NULL AND NEW."onTheWayAt" IS NULL)
     OR (NEW."solvedById" IS NOT NULL AND NEW."solvedAt" IS NULL) OR (NEW."cancelledById" IS NOT NULL AND NEW."cancelledAt" IS NULL)
     OR (NEW."status" <> 'SOLVED' AND (NEW."resolutionCode" IS NOT NULL OR NEW."resolutionNote" IS NOT NULL))
     OR NEW."resolutionCode" !~ '^\S+$'
     OR (NEW."outcomeRecordType" IS NULL) <> (NEW."outcomeRecordId" IS NULL) OR NEW."outcomeRecordType" !~ '^[A-Z][A-Za-z]+$'
     OR (NEW."clientEventId" IS NOT NULL AND btrim(NEW."clientEventId") = '') THEN
    RAISE EXCEPTION 'andon: help call % is % with the wrong times: each state with its time (and who took it), no time beyond the state reached, a resolution only when SOLVED, what it led to as type and id', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_floor_late_warning_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  answer CONSTANT text[] := ARRAY['state', 'answeredAt', 'answeredById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: late warning % is answered, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state"::text <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new late warning is OPEN, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."days" NOT IN (1, 2, 3, 5) THEN
      RAISE EXCEPTION 'production: late warning % says late by 1, 2, 3 or 5 days', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."bundleId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId" AND b."siteId" = NEW."siteId" AND b."workOrderId" = NEW."workOrderId") THEN
      RAISE EXCEPTION 'production: late warning % names a basket of its own work order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  -- Answered (KEPT, CHANGED), answered again with the other one, or the answer taken back (OPEN): each with its own when and who.
  IF NEW."state" = OLD."state"
     OR (NEW."state"::text = 'OPEN') <> (NEW."answeredAt" IS NULL) OR (NEW."state"::text = 'OPEN') <> (NEW."answeredById" IS NULL)
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version")
     OR (to_jsonb(NEW) - answer - 'tenantId') IS DISTINCT FROM (to_jsonb(OLD) - answer - 'tenantId') THEN
    RAISE EXCEPTION 'production: late warning % is answered KEPT or CHANGED with when and who, answered again, or its answer taken back (OPEN, neither); nothing else of it changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
