-- Written by hand (Prisma does not model triggers), after the generated …_floor_crew_ask_overrides_schema (FloorSettings.crewMaxMembers)
-- and before its policy folder (the generator's output again, …_floor_crew_ask_overrides_policies, the last migration:
-- check-policy-parity). When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- Three rows of design/finish-audit-2026-12-03/BLOCKS.md § 2 become "a warning + do it anyway" (the Owner 2026-12-03/04: "In
-- manufacturing, everything should be able to be overridden"), on the override kit (…_platform_overrides_guards:
-- factory_override_allows). One migration, as the lead's one schema turn for S5 asks (owr-s5-ov-c3b):
--
-- C23. A crew on one station tablet held at most four workers (PLT-059), a hard stop. Now the site's floor settings say how many
-- (FloorSettings.crewMaxMembers, 1–12, 4 without a row: the API checks the range), and a team leader signed in on the tablet adds one
-- more beyond it with a reason (apps/factory-api platform/auth/floor crew-arrive: passChecks CREW_FULL; floor.lead at the site). No
-- ceiling beyond the setting: each extra person is one more reason (main's answer 1, 2026-12-04). The crew and worker locks, the one
-- open crew per worker and every other rule of the guard stay as they were.
--
-- C37 (the office half). A correction of a report was asked only on the floor (the asker a worker, or the station: the floor's subject
-- rule). Now the office (production.scan.correct over the work order) asks one too, for the person who took the report, with the ask's
-- own reason passed as NOT_YOURS (apps/factory-api production/scans askCorrectionFromOffice): no device, no worker, no station, the
-- office user as createdById. FOUR EYES stay hard: the UPDATE below (untouched) already refuses a decision by the scan's worker or
-- creator, the asker or the request's creator (the office asker), and the API refuses the asker and the office account of the scan's
-- worker before (SELF_APPROVAL). Every floor ask is checked exactly as before.
--
-- C63 ("Receive here"; main's pick (ii), a true re-route). A trolley (CutIssue) sent to one line was received only at that line, and
-- its line never changed once SENT. Now a team leader at a station of another line receives it there with a reason (apps/factory-api
-- production/cutissue receiveTrolley: passChecks OTHER_LINE; floor.lead at the site), and the receipt moves the trolley to the
-- receiving line in the same statement (SENT → RECEIVED). Every other line change after LOADING stays refused; the new line must be
-- ACTIVE (the guard's own check, untouched); a worker is refused OTHER_LINE by the API as before.
--
-- What this file defines, and the migration each redefined body is copied from (its newest; grep of every migration):
--   factory_crew_member_guard              REDEFINED from 202610316301_floor_work_w2b_guards (its only body), word for word but for
--                                          the lines marked owr-s5-ov-c3b (C23): the cap is the site's crewMaxMembers (4 without a
--                                          row) and a member beyond it joins only with factory_override_allows('CREW_FULL')
--   factory_scan_correction_request_guard  REDEFINED from 202610316901_followups_floor_w2b_guards, word for word but for the lines
--                                          marked owr-s5-ov-c3b (C37): an office ask (current_user factory_runtime, no device) names
--                                          no worker and no station, keeps its creator, and goes in only with
--                                          factory_override_allows('NOT_YOURS'); it skips the floor's subject check
--   factory_cut_issue_guard                REDEFINED from 202610318501_cutting_room_w2b_guards (its only body), word for word but
--                                          for the lines marked owr-s5-ov-c3b (C63): the line also changes SENT → RECEIVED when the act
--                                          declared factory_override_allows('OTHER_LINE')
-- The triggers CrewMember_guard, ScanCorrectionRequest_guard and CutIssue_guard keep calling them (not recreated). No grant opens
-- here: the office role inserted ScanCorrectionRequest rows already (it decides them), the floor role updates CutIssue already (it
-- sends and receives); the grants and policies are the generated policy folder's.

-- ---------------------------------------------------------------------------------------------------------------------
-- owr-s5-ov-c3b (C23): CrewMember — the crew's size is the site's setting; one more with a team leader's reason.
CREATE OR REPLACE FUNCTION "factory_crew_member_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  crew record;
  worker_state text;
  session record;
  members_in integer;
  crew_cap integer; -- owr-s5-ov-c3b (C23)
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'floor work: crew member % leaves, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."crewSessionId", NEW."workerId", NEW."joinedAt", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."crewSessionId", OLD."workerId", OLD."joinedAt", OLD."createdAt", OLD."createdById")
       OR (OLD."floorSessionId" IS NOT NULL AND NEW."floorSessionId" IS DISTINCT FROM OLD."floorSessionId")
       OR (OLD."leftAt" IS NOT NULL AND (NEW."leftAt", NEW."active") IS DISTINCT FROM (OLD."leftAt", OLD."active")) THEN
      RAISE EXCEPTION 'floor work: the crew, worker, joining and creation of crew member % never change; its floor session is named once; a member who left is final', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."leftAt" < NEW."joinedAt" OR (NEW."leftAt" IS NOT NULL AND NEW."active") THEN
    RAISE EXCEPTION 'floor work: crew member % leaves after joining, and is no longer the active one then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT c."deviceId", c."startedAt", c."endedAt" INTO crew FROM "CrewSession" c WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."id" = NEW."crewSessionId";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW."floorSessionId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."floorSessionId" IS NULL) THEN
    SELECT f."workerId", f."deviceId" INTO session FROM "FloorSession" f WHERE f."tenantId" = NEW."tenantId" AND f."siteId" = NEW."siteId" AND f."id" = NEW."floorSessionId";
    IF FOUND AND (session."workerId", session."deviceId") IS DISTINCT FROM (NEW."workerId", crew."deviceId") THEN
      RAISE EXCEPTION 'floor work: crew member % names a floor session of the same worker on the crew''s device', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."employeeId" IS DISTINCT FROM OLD."employeeId" THEN
    PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'crew member', NEW."id");
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."joinedAt" < crew."startedAt" OR (crew."endedAt" IS NOT NULL AND (NEW."leftAt" IS NULL OR NEW."leftAt" > crew."endedAt")) THEN
      RAISE EXCEPTION 'floor work: crew member % joins crew % while it is open (from its start), or is recorded inside its time', NEW."id", NEW."crewSessionId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."leftAt" IS NULL THEN
      SELECT w."status"::text INTO worker_state FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workerId";
      IF FOUND AND worker_state <> 'ACTIVE' THEN
        RAISE EXCEPTION 'floor work: worker % is %; they do not join a crew', NEW."workerId", worker_state
          USING ERRCODE = 'check_violation';
      END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.crew', NEW."tenantId", NEW."crewSessionId"), 0));
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.crew-worker', NEW."tenantId", NEW."workerId"), 0));
      SELECT count(*) INTO members_in FROM "CrewMember" m WHERE m."tenantId" = NEW."tenantId" AND m."crewSessionId" = NEW."crewSessionId" AND m."leftAt" IS NULL;
      SELECT coalesce((SELECT s."crewMaxMembers" FROM "FloorSettings" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."siteId"), 4) INTO crew_cap; -- owr-s5-ov-c3b (C23)
      IF members_in >= crew_cap AND NOT "factory_override_allows"('CREW_FULL') THEN -- owr-s5-ov-c3b (C23)
        RAISE EXCEPTION 'floor work: crew % holds % workers already, the site''s crew size; a team leader adds one more with a reason (CREW_FULL)', NEW."crewSessionId", members_in -- owr-s5-ov-c3b (C23)
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "CrewMember" m JOIN "CrewSession" c ON c."tenantId" = m."tenantId" AND c."id" = m."crewSessionId"
                  WHERE m."tenantId" = NEW."tenantId" AND m."workerId" = NEW."workerId" AND m."leftAt" IS NULL AND c."endedAt" IS NULL) THEN
        RAISE EXCEPTION 'floor work: worker % is in another open crew; they leave it first', NEW."workerId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- owr-s5-ov-c3b (C37): ScanCorrectionRequest — the office asks a correction for the person who took the report; four eyes stay.
CREATE OR REPLACE FUNCTION "factory_scan_correction_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  deciding CONSTANT text[] := ARRAY['status', 'decidedById', 'decidedAt', 'decisionNote', 'correctionScanId', 'version', 'updatedAt'];
  order_state text;
  garments integer;
  target record;
  answer record;
  scan_worker uuid;
  scan_creator uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: correction request % is decided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PENDING' OR NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."decisionNote" IS NOT NULL OR NEW."correctionScanId" IS NOT NULL THEN
      RAISE EXCEPTION 'production: correction request % is asked PENDING, undecided', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF btrim(NEW."reason") = '' OR btrim(NEW."clientRequestId") = '' THEN
      RAISE EXCEPTION 'production: correction request % says why and carries the device''s id for it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF NOT FOUND THEN
      -- Outside this session's scope: the policies refuse the row.
      RETURN NEW;
    END IF;
    IF order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'production: work order % is %; its scans are corrected only while it is RELEASED or IN_PROGRESS', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT b."quantity" INTO garments FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
    IF NEW."goodQuantity" < 0 OR NEW."scrapQuantity" < 0 OR NEW."reworkQuantity" < 0
       OR NEW."goodQuantity" + NEW."scrapQuantity" + NEW."reworkQuantity" NOT BETWEEN 1 AND coalesce(garments, 0) THEN
      RAISE EXCEPTION 'production: correction request % asks from 1 to the % garment(s) of bundle % (good, scrap and rework together)', NEW."id", garments, NEW."bundleId"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."kind"::text AS kind, s."bundleId", s."workOrderOperationId" INTO target
      FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."scanId";
    IF target.kind NOT IN ('REPORT', 'CORRECTION')
       OR (target."bundleId", target."workOrderOperationId") IS DISTINCT FROM (NEW."bundleId", NEW."workOrderOperationId") THEN
      RAISE EXCEPTION 'production: correction request % names a report or correction of its own bundle and operation', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = NEW."tenantId" AND v."siteId" = NEW."siteId" AND v."correctsId" = NEW."scanId") THEN
      RAISE EXCEPTION 'production: scan % is undone or corrected already; ask a correction of the scan that stands', NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s5-ov-c3b (C37): an OFFICE ask (the office role, no device) is asked for the person who took the report: it names no worker and
    -- no station (no floor record's subject: factory_production_check_subject is the floor's) and keeps who asked (createdById, the
    -- office user: four eyes below), and it goes in only with the reason the act declared (the override kit, NOT_YOURS).
    IF current_user = 'factory_runtime' AND NEW."deviceId" IS NULL THEN -- owr-s5-ov-c3b (C37)
      IF NEW."askedById" IS NOT NULL OR NEW."stationId" IS NOT NULL OR NEW."createdById" IS NULL THEN -- owr-s5-ov-c3b (C37)
        RAISE EXCEPTION 'production: correction request % asked in the office names no worker and no station, and the office user who asked', NEW."id" -- owr-s5-ov-c3b (C37)
          USING ERRCODE = 'check_violation'; -- owr-s5-ov-c3b (C37)
      END IF; -- owr-s5-ov-c3b (C37)
      IF NOT "factory_override_allows"('NOT_YOURS') THEN -- owr-s5-ov-c3b (C37)
        RAISE EXCEPTION 'production: correction request % is asked in the office for the person who took the report, with a reason (NOT_YOURS)', NEW."id" -- owr-s5-ov-c3b (C37)
          USING ERRCODE = 'check_violation'; -- owr-s5-ov-c3b (C37)
      END IF; -- owr-s5-ov-c3b (C37)
      RETURN NEW; -- owr-s5-ov-c3b (C37)
    END IF; -- owr-s5-ov-c3b (C37)
    PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."askedById", NEW."stationId", 'correction request', NEW."id");
    RETURN NEW;
  END IF;

  -- UPDATE: a write that changes nothing (beyond the policy keys) passes; otherwise only the decision, once.
  IF (to_jsonb(NEW) - kept) IS NOT DISTINCT FROM (to_jsonb(OLD) - kept) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - (kept || deciding)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || deciding)) THEN
    RAISE EXCEPTION 'production: correction request % changes only by its decision', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'production: correction request % is % already; a decision is final', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'PENDING' OR NEW."decidedById" IS NULL OR NEW."decidedAt" IS NULL THEN
    RAISE EXCEPTION 'production: correction request % is decided APPROVED or REFUSED, with who decided it and when', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'REFUSED' AND (btrim(coalesce(NEW."decisionNote", '')) = '' OR NEW."correctionScanId" IS NOT NULL) THEN
    RAISE EXCEPTION 'production: a refusal of correction request % says why and writes no correction', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    SELECT s."kind"::text AS kind, s."correctsId" INTO answer
      FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."correctionScanId";
    IF NEW."correctionScanId" IS NULL OR answer.kind IS DISTINCT FROM 'CORRECTION' OR answer."correctsId" IS DISTINCT FROM NEW."scanId" THEN
      RAISE EXCEPTION 'production: correction request % is approved with the CORRECTION scan that voids scan %', OLD."id", NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Four eyes (MES-096): not the scan's worker or creator, not the asker, not the office account of either worker.
  SELECT s."workerId", s."createdById" INTO scan_worker, scan_creator
    FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."scanId";
  IF NEW."decidedById" IN (scan_worker, scan_creator, NEW."askedById", NEW."createdById") THEN
    RAISE EXCEPTION 'production: correction request % is decided by another person than the one who took the scan or asked (four eyes)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-2: a team leader on the floor decides too (decidedById: the worker). A floor session reads no Worker.userId (the
  -- column is hidden from it, and a statement naming it is refused whatever it finds): the office answers for that link
  -- here, B-W2b-83's route for the floor (it reads the link in the tenant's system scope, as involvedOf does).
  IF current_user <> 'factory_floor_runtime' THEN
    IF EXISTS (SELECT 1 FROM "Worker" k WHERE k."tenantId" = NEW."tenantId" AND k."id" IN (scan_worker, NEW."askedById") AND k."userId" = NEW."decidedById") THEN
      RAISE EXCEPTION 'production: correction request % is decided by another person than the one who took the scan or asked (four eyes)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- owr-s5-ov-c3b (C63): CutIssue — "Receive here": a team leader at another line receives the trolley with a reason; it is re-routed.
CREATE OR REPLACE FUNCTION "factory_cut_issue_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  progress CONSTANT text[] := ARRAY['lineId', 'status', 'sentAt', 'receivedAt', 'cancelledAt', 'cancelReason', 'note', 'version', 'updatedAt'];
  line_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cutting: trolley % (issue %) is cancelled, never deleted', OLD."trolleyCode", OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'LOADING' OR NEW."sentAt" IS NOT NULL OR NEW."receivedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'cutting: trolley % starts LOADING', NEW."trolleyCode"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - (kept || progress)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || progress)) THEN
      RAISE EXCEPTION 'cutting: the company, trolley and creation of issue % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('RECEIVED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'cutting: trolley % (issue %) is %; only its note changes', OLD."trolleyCode", OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."lineId" IS DISTINCT FROM OLD."lineId" AND OLD."status" <> 'LOADING'
       AND NOT (OLD."status" = 'SENT' AND NEW."status" = 'RECEIVED' AND "factory_override_allows"('OTHER_LINE')) THEN -- owr-s5-ov-c3b (C63)
      RAISE EXCEPTION 'cutting: trolley % (issue %) is %; its line changes only while LOADING, or at its receipt at another line with a reason (OTHER_LINE)', OLD."trolleyCode", OLD."id", OLD."status" -- owr-s5-ov-c3b (C63)
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'LOADING' AND NEW."status" IN ('SENT', 'CANCELLED')) OR (OLD."status" = 'SENT' AND NEW."status" = 'RECEIVED')) THEN
      RAISE EXCEPTION 'cutting: trolley % (issue %) cannot move from % to %', OLD."trolleyCode", OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'SENT' AND OLD."status" = 'LOADING'
       AND NOT EXISTS (SELECT 1 FROM "CutIssueLine" l WHERE l."tenantId" = NEW."tenantId" AND l."cutIssueId" = NEW."id") THEN
      RAISE EXCEPTION 'cutting: trolley % (issue %) carries no bundle; it is sent with one at least', NEW."trolleyCode", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NOT "factory_inspection_code_ok"(NEW."trolleyCode") THEN
    RAISE EXCEPTION 'cutting: issue % names its trolley by its label, without spaces', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('SENT', 'RECEIVED')) <> (NEW."sentAt" IS NOT NULL)
     OR (NEW."status" = 'RECEIVED') <> (NEW."receivedAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'cutting: trolley % (issue %) is % with the wrong times: sent from SENT on, received exactly when RECEIVED, cancelled exactly with its time and reason', NEW."trolleyCode", NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."lineId" IS DISTINCT FROM OLD."lineId" THEN
    SELECT l."status"::text INTO line_status FROM "Line" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."lineId";
    IF FOUND AND line_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'cutting: line % is %; a trolley goes to an ACTIVE line', NEW."lineId", line_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
