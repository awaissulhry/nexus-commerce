-- Written by hand (Prisma does not model triggers). Its columns come from …_repairs_one_record_schema. When the migrations are renumbered,
-- keep this file as it is under its new timestamp, after that schema folder.
--
-- A repair is one record from "broken" to "works again", and each of its acts has a way back. Earlier functions redefined here, each its
-- whole body (…_plant_care_w2b_guards for the request and the job, …_quality_plant_w2a_guards for the machine):
--   factory_maintenance_request_guard   "I go" is taken back (nobody on the way; the "seen" of the same press goes with it, so the
--                                       request is NEW again and still escalates); a works-again goes when its job is back at work.
--   factory_maintenance_job_guard       a CLOSED job opens again (IN_PROGRESS; the hand-back and the closing are cleared, nothing else
--                                       changes); a start is taken back (IN_PROGRESS to NEW or PLANNED); the part it waits for in words.
--                                       Both ways back are the office's, never the floor role's.
--   factory_machine_guard               a RETIRED machine comes back in use (RUNNING), by the office.
-- Everything else is as it was. H1 is unchanged: a machine locked as unsafe runs again only after a technician signs it safe (at commit:
-- "Machine_lock_kept", "MaintenanceRequest_locks_machine"). Every refusal is a check_violation (SQLSTATE 23514).

CREATE OR REPLACE FUNCTION "factory_maintenance_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  -- What a triaged request still takes: the sign-safe and the progress.
  triaged_allowed CONSTANT text[] := ARRAY['tenantId', 'siteId', 'signedSafeAt', 'signedSafeById', 'signedSafeByWorkerId', 'signedSafeNote',
                                           'onTheWayAt', 'onTheWayById', 'onTheWayByWorkerId', 'confirmedWorksAt', 'confirmedWorksById',
                                           'confirmedWorksByWorkerId', 'version', 'updatedAt'];
  -- What the floor changes: never an office user's column, never the routing.
  floor_allowed CONSTANT text[] := ARRAY['tenantId', 'siteId', 'status', 'acknowledgedAt', 'acknowledgedByWorkerId', 'onTheWayAt', 'onTheWayByWorkerId',
                                         'confirmedWorksAt', 'confirmedWorksByWorkerId', 'signedSafeAt', 'signedSafeByWorkerId', 'signedSafeNote',
                                         'version', 'updatedAt'];
  other_machine uuid;
  job_status text;
  going_taken_back boolean := false;
  seen_taken_back boolean := false;
  works_taken_back boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'plant: request % is closed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'NEW' OR NEW."acknowledgedAt" IS NOT NULL OR NEW."jobId" IS NOT NULL OR NEW."mergedIntoId" IS NOT NULL OR NEW."closedAt" IS NOT NULL
       OR NEW."signedSafeAt" IS NOT NULL OR NEW."onTheWayAt" IS NOT NULL OR NEW."confirmedWorksAt" IS NOT NULL OR NEW."escalationLevel" <> 0 THEN
      RAISE EXCEPTION 'plant: request % starts NEW, untriaged and not signed safe, with nobody on the way, nothing confirmed and not escalated', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' AND NEW."reportedById" IS NOT NULL THEN
      RAISE EXCEPTION 'plant: the floor reports request % as a worker or as the station, never as an office user', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."machineId", NEW."unsafe", NEW."reportedAt", NEW."reportedById", NEW."reportedByWorkerId", NEW."stationId", NEW."deviceId",
        NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."machineId", OLD."unsafe", OLD."reportedAt", OLD."reportedById", OLD."reportedByWorkerId", OLD."stationId", OLD."deviceId",
        OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'plant: the machine of request %, whether it is unsafe, who reported it and when never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- "I go" taken back: nobody is on the way any more; the one press that also said "seen" takes the seen back too.
    going_taken_back := OLD."onTheWayAt" IS NOT NULL AND NEW."onTheWayAt" IS NULL AND NEW."onTheWayById" IS NULL AND NEW."onTheWayByWorkerId" IS NULL
                        AND NEW."confirmedWorksAt" IS NULL AND NEW."status" IN ('NEW', 'ACKNOWLEDGED', 'JOB_MADE');
    seen_taken_back := going_taken_back AND OLD."status" = 'ACKNOWLEDGED' AND NEW."status" = 'NEW' AND OLD."acknowledgedAt" = OLD."onTheWayAt"
                       AND NEW."acknowledgedAt" IS NULL AND NEW."acknowledgedById" IS NULL AND NEW."acknowledgedByWorkerId" IS NULL;
    IF NEW."status" <> OLD."status"
       AND NOT (OLD."status" IN ('NEW', 'ACKNOWLEDGED') AND NEW."status" IN ('ACKNOWLEDGED', 'JOB_MADE', 'MERGED', 'CLOSED'))
       AND NOT seen_taken_back THEN
      RAISE EXCEPTION 'plant: request % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('JOB_MADE', 'MERGED', 'CLOSED') AND (to_jsonb(NEW) - triaged_allowed) IS DISTINCT FROM (to_jsonb(OLD) - triaged_allowed) THEN
      RAISE EXCEPTION 'plant: request % is %; only its sign-safe and its progress are still written', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The works-again goes only when its job is back at work: the confirmation spoke of a hand-back that no longer stands.
    IF OLD."confirmedWorksAt" IS NOT NULL AND NEW."confirmedWorksAt" IS NULL AND NEW."confirmedWorksById" IS NULL AND NEW."confirmedWorksByWorkerId" IS NULL
       AND NEW."status" = 'JOB_MADE' AND current_user <> 'factory_floor_runtime' THEN
      SELECT j."status"::text INTO job_status FROM "MaintenanceJob" j WHERE j."tenantId" = NEW."tenantId" AND j."id" = NEW."jobId";
      works_taken_back := FOUND AND job_status = 'IN_PROGRESS';
    END IF;
    IF (OLD."acknowledgedAt" IS NOT NULL AND NOT seen_taken_back
        AND (NEW."acknowledgedAt", NEW."acknowledgedById", NEW."acknowledgedByWorkerId") IS DISTINCT FROM (OLD."acknowledgedAt", OLD."acknowledgedById", OLD."acknowledgedByWorkerId"))
       OR (OLD."signedSafeAt" IS NOT NULL
           AND (NEW."signedSafeAt", NEW."signedSafeById", NEW."signedSafeByWorkerId", NEW."signedSafeNote")
               IS DISTINCT FROM (OLD."signedSafeAt", OLD."signedSafeById", OLD."signedSafeByWorkerId", OLD."signedSafeNote"))
       OR (OLD."onTheWayAt" IS NOT NULL AND NOT going_taken_back
           AND (NEW."onTheWayAt", NEW."onTheWayById", NEW."onTheWayByWorkerId") IS DISTINCT FROM (OLD."onTheWayAt", OLD."onTheWayById", OLD."onTheWayByWorkerId"))
       OR (OLD."confirmedWorksAt" IS NOT NULL AND NOT works_taken_back
           AND (NEW."confirmedWorksAt", NEW."confirmedWorksById", NEW."confirmedWorksByWorkerId")
               IS DISTINCT FROM (OLD."confirmedWorksAt", OLD."confirmedWorksById", OLD."confirmedWorksByWorkerId")) THEN
      RAISE EXCEPTION 'plant: the acknowledgement, the sign-safe, the on-the-way and the works-again of request % are each written once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."escalationLevel" < OLD."escalationLevel"
       OR (NEW."escalationLevel" > OLD."escalationLevel" AND OLD."escalatedAt" IS NOT NULL AND NEW."escalatedAt" <= OLD."escalatedAt")
       OR (NEW."escalationLevel" = OLD."escalationLevel" AND NEW."escalatedAt" IS DISTINCT FROM OLD."escalatedAt") THEN
      RAISE EXCEPTION 'plant: request % escalates only further, each time later', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - floor_allowed) IS DISTINCT FROM (to_jsonb(OLD) - floor_allowed)
            OR (NEW."status" <> OLD."status" AND NOT (OLD."status" = 'NEW' AND NEW."status" = 'ACKNOWLEDGED') AND NOT seen_taken_back)) THEN
      RAISE EXCEPTION 'plant: the floor signs request % safe (a technician with the PIN), acknowledges it, is on the way and confirms the machine works, as a worker; nothing else', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."reportedById" IS NULL AND NEW."reportedByWorkerId" IS NULL AND NEW."stationId" IS NULL)
     OR (NEW."reportedById" IS NOT NULL AND NEW."reportedByWorkerId" IS NOT NULL) THEN
    RAISE EXCEPTION 'plant: request % names who reported it: an office user, a worker or the station (at most one person)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'NEW' AND NEW."acknowledgedAt" IS NOT NULL) OR (NEW."status" = 'ACKNOWLEDGED' AND NEW."acknowledgedAt" IS NULL)
     OR ((NEW."acknowledgedById" IS NOT NULL OR NEW."acknowledgedByWorkerId" IS NOT NULL) AND NEW."acknowledgedAt" IS NULL)
     OR (NEW."acknowledgedById" IS NOT NULL AND NEW."acknowledgedByWorkerId" IS NOT NULL)
     OR (NEW."status" = 'JOB_MADE') <> (NEW."jobId" IS NOT NULL)
     OR (NEW."status" = 'MERGED') <> (NEW."mergedIntoId" IS NOT NULL) OR NEW."mergedIntoId" = NEW."id"
     OR (NEW."status" IN ('MERGED', 'CLOSED')) <> (NEW."closedAt" IS NOT NULL)
     OR (NEW."closedById" IS NOT NULL AND NEW."closedAt" IS NULL)
     OR (NEW."status" = 'CLOSED') <> (NEW."closeReason" IS NOT NULL)
     OR (NEW."status" <> 'CLOSED' AND NEW."closeNote" IS NOT NULL)
     OR (NEW."closeReason" = 'OTHER' AND btrim(coalesce(NEW."closeNote", '')) = '') THEN
    RAISE EXCEPTION 'plant: request % is % with the wrong triage: acknowledged from ACKNOWLEDGED on (by at most one person), its job exactly while JOB_MADE, the request it joined exactly while MERGED, closed (when) exactly when MERGED or CLOSED, why exactly when CLOSED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."signedSafeAt" IS NOT NULL AND NOT NEW."unsafe")
     OR (NEW."signedSafeAt" IS NULL) <> (NEW."signedSafeById" IS NULL AND NEW."signedSafeByWorkerId" IS NULL)
     OR (NEW."signedSafeById" IS NOT NULL AND NEW."signedSafeByWorkerId" IS NOT NULL)
     OR (NEW."signedSafeAt" IS NULL) <> (btrim(coalesce(NEW."signedSafeNote", '')) = '') THEN
    RAISE EXCEPTION 'plant: request % is signed safe only when it was unsafe, all at once: when, one technician and what was checked (H1)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."unsafe" AND NEW."signedSafeAt" IS NULL AND NEW."status" IN ('MERGED', 'CLOSED') THEN
    RAISE EXCEPTION 'plant: request % locked its machine as unsafe; it is neither merged nor closed before a technician signs the machine safe (H1)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The progress (QHS-180).
  IF (NEW."onTheWayAt" IS NULL) <> (NEW."onTheWayById" IS NULL AND NEW."onTheWayByWorkerId" IS NULL)
     OR (NEW."onTheWayById" IS NOT NULL AND NEW."onTheWayByWorkerId" IS NOT NULL)
     OR (NEW."confirmedWorksAt" IS NULL AND (NEW."confirmedWorksById" IS NOT NULL OR NEW."confirmedWorksByWorkerId" IS NOT NULL))
     OR (NEW."confirmedWorksById" IS NOT NULL AND NEW."confirmedWorksByWorkerId" IS NOT NULL) THEN
    RAISE EXCEPTION 'plant: request % has the technician on the way with when and exactly one person, and its works-again with when and at most one person (none: the station)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."onTheWayAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."onTheWayAt" IS NULL) AND NEW."status" NOT IN ('ACKNOWLEDGED', 'JOB_MADE') THEN
    RAISE EXCEPTION 'plant: a technician is on the way to request % only while it is ACKNOWLEDGED or JOB_MADE, not %', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."confirmedWorksAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."confirmedWorksAt" IS NULL) THEN
    IF NEW."unsafe" AND NEW."signedSafeAt" IS NULL THEN
      RAISE EXCEPTION 'plant: request % locked its machine as unsafe; nobody confirms it works before a technician signs it safe (H1)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" NOT IN ('JOB_MADE', 'MERGED') THEN
      RAISE EXCEPTION 'plant: the machine of request % is confirmed working once its job is handed back (JOB_MADE) or the request joined another (MERGED), not while %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'JOB_MADE' THEN
      SELECT j."status"::text INTO job_status FROM "MaintenanceJob" j WHERE j."tenantId" = NEW."tenantId" AND j."id" = NEW."jobId";
      IF FOUND AND job_status NOT IN ('HANDED_BACK', 'CLOSED') THEN
        RAISE EXCEPTION 'plant: the machine of request % is confirmed working once its job % is handed back, not while it is %', NEW."id", NEW."jobId", job_status
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  -- The routing (QHS-179).
  IF (NEW."routedTeamId" IS NOT NULL AND NEW."routedEmployeeId" IS NOT NULL)
     OR (NEW."routingRuleId" IS NOT NULL AND NEW."routedTeamId" IS NULL AND NEW."routedEmployeeId" IS NULL)
     OR NEW."escalationLevel" NOT BETWEEN 0 AND 2 OR (NEW."escalationLevel" > 0) <> (NEW."escalatedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'plant: request % is routed to at most one of a team and a person (a rule only with one), and escalated 0 to 2 times, with when exactly from the first', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."jobId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."jobId" IS DISTINCT FROM OLD."jobId") THEN
    SELECT j."machineId" INTO other_machine FROM "MaintenanceJob" j WHERE j."tenantId" = NEW."tenantId" AND j."id" = NEW."jobId";
    IF FOUND AND other_machine <> NEW."machineId" THEN
      RAISE EXCEPTION 'plant: request % is about machine %; its job % is about another machine', NEW."id", NEW."machineId", NEW."jobId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."mergedIntoId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."mergedIntoId" IS DISTINCT FROM OLD."mergedIntoId") THEN
    SELECT r."machineId" INTO other_machine FROM "MaintenanceRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."mergedIntoId";
    IF FOUND AND other_machine <> NEW."machineId" THEN
      RAISE EXCEPTION 'plant: request % joins a request of another machine', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_maintenance_job_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  floor_allowed CONSTANT text[] := ARRAY['tenantId', 'siteId', 'status', 'startedAt', 'handedBackAt', 'handedBackByWorkerId', 'workDone', 'machineAfter',
                                         'failureCode', 'minutesSpent', 'leadConfirmedAt', 'leadConfirmedByWorkerId', 'version', 'updatedAt'];
  opened_again CONSTANT text[] := ARRAY['tenantId', 'siteId', 'status', 'closedAt', 'closedById', 'handedBackAt', 'handedBackById', 'handedBackByWorkerId',
                                        'workDone', 'machineAfter', 'failureCode', 'minutesSpent', 'leadConfirmedAt', 'leadConfirmedById', 'leadConfirmedByWorkerId',
                                        'version', 'updatedAt'];
  lock_request uuid;
  result record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'plant: maintenance job % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('NEW', 'PLANNED') OR NEW."startedAt" IS NOT NULL OR NEW."handedBackAt" IS NOT NULL OR NEW."closedAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'plant: maintenance job % starts NEW or PLANNED, not started', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."machineId", NEW."source", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."number", OLD."machineId", OLD."source", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'plant: the company, number, machine, source and creation of maintenance job % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."status" = 'CANCELLED' OR (OLD."status" = 'CLOSED' AND NEW."status" <> 'IN_PROGRESS')) AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'plant: maintenance job % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'NEW' AND NEW."status" IN ('PLANNED', 'IN_PROGRESS', 'CANCELLED'))
                OR (OLD."status" = 'PLANNED' AND NEW."status" IN ('NEW', 'IN_PROGRESS', 'CANCELLED'))
                OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('WAITING_PARTS', 'HANDED_BACK', 'CANCELLED', 'NEW', 'PLANNED'))
                OR (OLD."status" = 'WAITING_PARTS' AND NEW."status" IN ('IN_PROGRESS', 'CANCELLED'))
                OR (OLD."status" = 'HANDED_BACK' AND NEW."status" IN ('IN_PROGRESS', 'CLOSED'))
                OR (OLD."status" = 'CLOSED' AND NEW."status" = 'IN_PROGRESS')) THEN
      RAISE EXCEPTION 'plant: maintenance job % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Opened again after it was closed: only what the opening writes (the start stays, the hand-back and the closing go).
    IF OLD."status" = 'CLOSED' AND NEW."status" = 'IN_PROGRESS' AND (to_jsonb(NEW) - opened_again) IS DISTINCT FROM (to_jsonb(OLD) - opened_again) THEN
      RAISE EXCEPTION 'plant: maintenance job % opens again with its own facts: only its hand-back and its closing are cleared', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
       AND NOT (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('NEW', 'PLANNED') AND NEW."startedAt" IS NULL) THEN
      RAISE EXCEPTION 'plant: maintenance job % started at %; its start is set once', OLD."id", OLD."startedAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."checkResultId" IS NOT NULL AND NEW."checkResultId" IS DISTINCT FROM OLD."checkResultId" THEN
      RAISE EXCEPTION 'plant: maintenance job % was made from check result %; that never changes', OLD."id", OLD."checkResultId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."leadConfirmedAt" IS NOT NULL AND NEW."leadConfirmedAt" IS NOT NULL
        AND (NEW."leadConfirmedAt", NEW."leadConfirmedById", NEW."leadConfirmedByWorkerId") IS DISTINCT FROM (OLD."leadConfirmedAt", OLD."leadConfirmedById", OLD."leadConfirmedByWorkerId"))
       OR (OLD."leadConfirmedAt" IS NULL AND NEW."leadConfirmedAt" IS NOT NULL AND OLD."status" <> 'HANDED_BACK') THEN
      RAISE EXCEPTION 'plant: the line lead confirms maintenance job % once, while it is HANDED_BACK', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - floor_allowed) IS DISTINCT FROM (to_jsonb(OLD) - floor_allowed) OR NEW."status" IN ('CLOSED', 'CANCELLED')
            OR (OLD."status" = 'CLOSED' AND NEW."status" <> 'CLOSED') OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('NEW', 'PLANNED'))) THEN
      RAISE EXCEPTION 'plant: the floor starts, pauses, hands back and confirms maintenance job % (a technician, the line lead); closing, cancelling and planning it are the office''s', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' OR btrim(NEW."problem") = '' OR (NEW."assigneeId" IS NOT NULL AND NEW."assigneeWorkerId" IS NOT NULL) THEN
    RAISE EXCEPTION 'plant: maintenance job % has a number, a problem and at most one technician', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- What it waits for: words that are not blank, and the request to buy only beside them.
  IF btrim(coalesce(NEW."waitsFor", 'x')) = '' OR length(NEW."waitsFor") > 200 OR (NEW."partRequestId" IS NOT NULL AND NEW."waitsFor" IS NULL) THEN
    RAISE EXCEPTION 'plant: maintenance job % says in at most 200 characters which part it waits for, the request to buy it only with those words', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('NEW', 'PLANNED') AND NEW."startedAt" IS NOT NULL)
     OR (NEW."status" IN ('IN_PROGRESS', 'WAITING_PARTS', 'HANDED_BACK', 'CLOSED') AND NEW."startedAt" IS NULL) THEN
    RAISE EXCEPTION 'plant: maintenance job % is % with the wrong start: started from IN_PROGRESS on, never while NEW or PLANNED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('HANDED_BACK', 'CLOSED')) <> (NEW."handedBackAt" IS NOT NULL)
     OR (NEW."status" IN ('HANDED_BACK', 'CLOSED')) <> (NEW."machineAfter" IS NOT NULL)
     OR (NEW."status" IN ('HANDED_BACK', 'CLOSED')) <> (btrim(coalesce(NEW."workDone", '')) <> '')
     OR (NEW."status" IN ('HANDED_BACK', 'CLOSED')) <> ((NEW."handedBackById" IS NULL) <> (NEW."handedBackByWorkerId" IS NULL))
     OR (NEW."status" NOT IN ('HANDED_BACK', 'CLOSED') AND (NEW."handedBackById" IS NOT NULL OR NEW."handedBackByWorkerId" IS NOT NULL))
     OR (NEW."machineAfter" IS NOT NULL AND NEW."machineAfter" NOT IN ('RUNNING', 'DO_NOT_USE', 'RETIRED')) THEN
    RAISE EXCEPTION 'plant: maintenance job % is % with the wrong hand-back: exactly while HANDED_BACK or CLOSED, with when, one person, what was done and the machine after (RUNNING, DO_NOT_USE or RETIRED)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The one-screen close (QHS-190) and the line lead's confirmation (QHS-180, QHS-191): part of the hand-back.
  IF (NEW."status" NOT IN ('HANDED_BACK', 'CLOSED')
      AND (NEW."failureCode" IS NOT NULL OR NEW."minutesSpent" IS NOT NULL OR NEW."leadConfirmedAt" IS NOT NULL))
     OR NEW."failureCode" !~ '^[A-Z][A-Z0-9_]*$'
     OR NEW."minutesSpent" NOT BETWEEN 0 AND 525600
     OR (NEW."leadConfirmedAt" IS NULL) <> (NEW."leadConfirmedById" IS NULL AND NEW."leadConfirmedByWorkerId" IS NULL)
     OR (NEW."leadConfirmedById" IS NOT NULL AND NEW."leadConfirmedByWorkerId" IS NOT NULL) THEN
    RAISE EXCEPTION 'plant: maintenance job % has its failure code (upper-case letters, digits, underscores), its minutes (0 to 525600) and the line lead''s confirmation (when, exactly one person) only while HANDED_BACK or CLOSED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) OR (NEW."closedById" IS NOT NULL AND NEW."closedAt" IS NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'plant: maintenance job % is % with the wrong closing or cancellation', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."machineAfter" = 'RUNNING' AND NEW."status" IN ('HANDED_BACK', 'CLOSED') AND (TG_OP = 'INSERT' OR OLD."status" NOT IN ('HANDED_BACK', 'CLOSED') OR OLD."machineAfter" IS DISTINCT FROM 'RUNNING') THEN
    lock_request := "factory_machine_lock_of"(NEW."tenantId", NEW."machineId");
    IF lock_request IS NOT NULL THEN
      RAISE EXCEPTION 'plant: maintenance job % hands machine % back running, but request % locked it as unsafe and no technician signed it safe yet (H1: sign it safe first)', NEW."id", NEW."machineId", lock_request
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- A job made from a check (QHS-205: a failed check makes the job).
  IF NEW."checkResultId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."checkResultId" IS NULL) THEN
    IF NEW."source" <> 'STATUTORY_CHECK' THEN
      RAISE EXCEPTION 'plant: maintenance job % names a check result, so its source is STATUTORY_CHECK', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT r."machineId", r."outcome"::text AS outcome INTO result FROM "MachineCheckResult" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."checkResultId";
    IF FOUND AND (result."machineId" <> NEW."machineId" OR result.outcome = 'PASSED') THEN
      RAISE EXCEPTION 'plant: maintenance job % is made from a failed or remarked check of its own machine', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_machine_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  floor_allowed CONSTANT text[] := ARRAY['tenantId', 'siteId', 'status', 'statusSince', 'statusReason', 'version', 'updatedAt'];
  back_in_use CONSTANT text[] := ARRAY['tenantId', 'siteId', 'status', 'statusSince', 'statusReason', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'plant: machine % is retired, never deleted (its history stays)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'RETIRED' THEN
      RAISE EXCEPTION 'plant: machine % is registered in use; it is retired later', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."assetNumber", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."assetNumber", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'plant: the company, asset number and creation of machine % never change (its tag carries the number)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Back in use: the office takes a retired machine back, running, with nothing else changed in the same step.
    IF OLD."status" = 'RETIRED' AND NEW."status" <> 'RETIRED'
       AND (NEW."status" <> 'RUNNING' OR current_user = 'factory_floor_runtime'
            OR (to_jsonb(NEW) - back_in_use) IS DISTINCT FROM (to_jsonb(OLD) - back_in_use)) THEN
      RAISE EXCEPTION 'plant: machine % is RETIRED; the office takes it back in use, running, and changes nothing else with it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'RETIRED' AND NEW."status" = 'RETIRED'
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'plant: machine % is RETIRED; only its note changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - floor_allowed) IS DISTINCT FROM (to_jsonb(OLD) - floor_allowed) OR NEW."status" = 'RETIRED') THEN
      RAISE EXCEPTION 'plant: the floor changes only the status of machine % (down or unsafe from a report, under maintenance and running from a job), never retires it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW."assetNumber") = '' OR NEW."assetNumber" ~ '\s' OR (NEW."year" IS NOT NULL AND (NEW."year" < 1900 OR NEW."year" > 2100))
     OR coalesce(NEW."purchaseCost", 0) < 0 OR (NEW."status" = 'DO_NOT_USE' AND btrim(coalesce(NEW."statusReason", '')) = '') THEN
    RAISE EXCEPTION 'plant: machine % has an asset number without spaces, a year from 1900 to 2100, a cost from 0, and a reason when it is DO_NOT_USE', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
