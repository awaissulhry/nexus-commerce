-- Written by hand (Prisma does not model triggers). No schema folder of its own: its policy folder (the generator's output again,
-- …_production_mend_on_hold_policies) follows it and is the last migration (check-policy-parity). When the migrations are renumbered,
-- keep this file as it is under its new timestamp (before its policy folder).

-- owr-s5-ov-c1 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C15, a BUG; the Owner 2026-12-04: "In manufacturing, everything
-- should be able to be overridden"). A hold — a quality hold of the bundle or of its work order, or the work order ON_HOLD — refused
-- the UNDO of a scan just made and the approval of a correction (the CORRECTION scan that mends a wrong count), while a PAUSE and a
-- HAND_BACK already passed it (…_floor_work_w2b_guards) and the first piece's hold already let UNDO and CORRECTION pass
-- (…_inspection_plans_w2b_guards, OperationScan_awaits_first_piece; factory-domain quality/inprocess HOLD_FREE_SCAN_KINDS). A hold
-- stops new work, never the mending of a count. apps/factory-api says the same first (production/scans undo and corrections: no
-- refuseIfHeld; factory-domain production/scans isMendable). A REPORT, a START, a RESUME and a PARTIAL stay refused as before.
--
--   OperationScan_awaits_quality_hold   RECREATED (as …_floor_work_w2b_guards made it) with the first piece's WHEN: it fires for every
--                                       kind but PAUSE, HAND_BACK, UNDO and CORRECTION. Its function
--                                       factory_operation_scan_quality_hold_check (…_quality_plant_w2a_guards) is not touched.
--   factory_operation_scan_gate_check   NEW, and OperationScan_awaits_hold RECREATED on it (the same WHEN: every kind but PAUSE and
--                                       HAND_BACK): an UNDO or a CORRECTION takes the work order's gate lock SHARED (as the gate does:
--                                       a move to ON_HOLD, CLOSED or CANCELLED waits for it, and the count rule below reads the status
--                                       after it) and passes ON_HOLD; any other kind runs factory_work_order_gate as before
--                                       (…_production_w2a_guards; not touched, the other tables' gate triggers keep it).
--   factory_operation_scan_check        REDEFINED from its newest body (…_followups_stock_w2b_guards; no later migration redefines it),
--                                       word for word but for the lines marked owr-s5-ov-c1: an UNDO or a CORRECTION is also taken
--                                       while the work order is ON_HOLD; a REPORT only while RELEASED or IN_PROGRESS (W1's rule). Its
--                                       trigger "OperationScan_check" stays as it is.
-- KEEP (not changed here): a NEW correction request while the work order is ON_HOLD stays refused (factory_scan_correction_request_guard
-- and ScanCorrectionRequest_awaits_hold; a quality hold never refused it); four eyes on the approval (that guard's UPDATE) stays.
-- No grant opens: the floor runtime already inserts these scans.

-- =====================================================================================================================
-- The quality hold: UNDO and CORRECTION pass, as the first piece's hold lets them.
DROP TRIGGER "OperationScan_awaits_quality_hold" ON "OperationScan";
CREATE TRIGGER "OperationScan_awaits_quality_hold" BEFORE INSERT ON "OperationScan"
  FOR EACH ROW WHEN (NEW."kind"::text NOT IN ('PAUSE', 'HAND_BACK', 'UNDO', 'CORRECTION'))
  EXECUTE FUNCTION "factory_operation_scan_quality_hold_check"();

-- =====================================================================================================================
-- The work order's gate: an UNDO or a CORRECTION waits for a move of the status in flight (the gate's lock, SHARED) and passes
-- ON_HOLD; every other kind the gate fires for is refused ON_HOLD as before.
CREATE FUNCTION "factory_operation_scan_gate_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kind"::text IN ('UNDO', 'CORRECTION') THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended(concat_ws('|', 'factory.work-order-gate', NEW."tenantId", NEW."workOrderId"), 0));
    RETURN NEW;
  END IF;
  PERFORM "factory_work_order_gate"(NEW."tenantId", NEW."workOrderId", TG_TABLE_NAME, NEW."id");
  RETURN NEW;
END
$$;

DROP TRIGGER "OperationScan_awaits_hold" ON "OperationScan";
CREATE TRIGGER "OperationScan_awaits_hold" BEFORE INSERT ON "OperationScan"
  FOR EACH ROW WHEN (NEW."kind"::text NOT IN ('PAUSE', 'HAND_BACK'))
  EXECUTE FUNCTION "factory_operation_scan_gate_check"();

-- =====================================================================================================================
-- OperationScan, INSERT: REDEFINES factory_operation_scan_check (…_followups_stock_w2b_guards), its whole body; owr-s5-ov-c1 marks
-- the one rule that changes (an UNDO or a CORRECTION while the work order is ON_HOLD).
CREATE OR REPLACE FUNCTION "factory_operation_scan_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  bundle record;
  target record;
  standing record;
  outside record;
BEGIN
  SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  -- owr-s5-ov-c1 (C15): an UNDO or a CORRECTION mends a count and passes a work order ON_HOLD; a REPORT does not.
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS') AND NOT (order_state = 'ON_HOLD' AND NEW."kind"::text IN ('UNDO', 'CORRECTION')) THEN
    RAISE EXCEPTION 'production: work order % is %; scans are taken only while it is RELEASED or IN_PROGRESS (an undo or a correction also while it is ON_HOLD)', NEW."workOrderId", order_state
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."goodQuantity" < 0 OR NEW."scrapQuantity" < 0 OR NEW."reworkQuantity" < 0 OR btrim(NEW."clientScanId") = '' THEN
    RAISE EXCEPTION 'production: scan % has counts from 0 and a client scan id', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'REPORT') <> (NEW."correctsId" IS NULL) THEN
    RAISE EXCEPTION 'production: scan % is a %; an UNDO or a CORRECTION, and only they, name the scan they void', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'CORRECTION' AND (btrim(coalesce(NEW."reason", '')) = '' OR NEW."approvedById" IS NULL) THEN
    RAISE EXCEPTION 'production: correction % says why and who approved it (MES-096)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b (B-W2a-25, -76): an outside operation is reported by its subcontract receipt line: a REPORT written by the office
  -- (or the system), never by a floor session, naming no worker, station or device.
  IF NEW."subcontractReceiptLineId" IS NOT NULL THEN
    IF NEW."kind" <> 'REPORT' THEN
      RAISE EXCEPTION 'production: scan % is a %; only a REPORT names the subcontract receipt line that reported it', NEW."id", NEW."kind"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' THEN
      RAISE EXCEPTION 'production: a floor session never reports an outside operation (scan %); its subcontract receipt does', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."workerId" IS NOT NULL OR NEW."stationId" IS NOT NULL OR NEW."deviceId" IS NOT NULL THEN
      RAISE EXCEPTION 'production: scan % reports an outside operation from its subcontract receipt line; it names no worker, station or device (the workshop did the work)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT b."quantity", b."status"::text AS status INTO bundle
    FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
  IF FOUND THEN
    IF NEW."kind" = 'UNDO' AND NEW."goodQuantity" + NEW."scrapQuantity" + NEW."reworkQuantity" <> 0 THEN
      RAISE EXCEPTION 'production: undo % carries no counts', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" <> 'UNDO' AND NEW."goodQuantity" + NEW."scrapQuantity" + NEW."reworkQuantity" NOT BETWEEN 1 AND bundle."quantity" THEN
      RAISE EXCEPTION 'production: scan % reports from 1 to the % garment(s) of bundle % (good, scrap and rework together)', NEW."id", bundle."quantity", NEW."bundleId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'REPORT' AND bundle.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'production: bundle % is %; it is not scanned', NEW."bundleId", bundle.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.scan', NEW."tenantId", NEW."siteId", NEW."bundleId", NEW."workOrderOperationId"), 0));

  IF NEW."kind" = 'REPORT' THEN
    IF NEW."subcontractReceiptLineId" IS NULL THEN
      PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'scan', NEW."id");
    ELSE
      -- W2b: the line's bundle, its operation's step of the work order and its counts (good; scrapped as scrap;
      -- defective as rework).
      SELECT l."bundleId", l."goodQuantity", l."defectiveQuantity", l."scrappedQuantity", o."workOrderOperationId" INTO outside
        FROM "SubcontractReceiptLine" l
        JOIN "SubcontractOperation" o ON o."tenantId" = l."tenantId" AND o."id" = l."subcontractOperationId"
       WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."subcontractReceiptLineId";
      IF FOUND AND (outside."bundleId" IS DISTINCT FROM NEW."bundleId" OR outside."workOrderOperationId" <> NEW."workOrderOperationId"
                    OR (outside."goodQuantity", outside."scrappedQuantity", outside."defectiveQuantity")
                       IS DISTINCT FROM (NEW."goodQuantity", NEW."scrapQuantity", NEW."reworkQuantity")) THEN
        RAISE EXCEPTION 'production: scan % reports subcontract receipt line %: the line''s bundle, its operation of the work order, and its counts (good; scrapped as scrap; defective as rework)', NEW."id", NEW."subcontractReceiptLineId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    SELECT s."id", s."workerId", s."stationId", s."serverTime" INTO standing
      FROM "OperationScan" s
     WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."bundleId" = NEW."bundleId"
       AND s."workOrderOperationId" = NEW."workOrderOperationId" AND s."kind" IN ('REPORT', 'CORRECTION')
       AND NOT EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = s."tenantId" AND v."siteId" = s."siteId" AND v."correctsId" = s."id")
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'production: bundle % is reported at operation % already (scan % at %); one scan per bundle per operation (MES-069), undo or correct it instead', NEW."bundleId", NEW."workOrderOperationId", standing."id", standing."serverTime"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT s."kind"::text AS kind, s."bundleId", s."workOrderOperationId", s."workerId", s."stationId" INTO target
      FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."correctsId";
    IF FOUND THEN
      IF target.kind NOT IN ('REPORT', 'CORRECTION') THEN
        RAISE EXCEPTION 'production: % % names scan %, an UNDO; only a report or a correction is undone or corrected', NEW."kind", NEW."id", NEW."correctsId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (target."bundleId", target."workOrderOperationId", target."workerId", target."stationId")
         IS DISTINCT FROM
         (NEW."bundleId", NEW."workOrderOperationId", NEW."workerId", NEW."stationId") THEN
        RAISE EXCEPTION 'production: % % is of the same bundle, operation, worker and station as scan %', NEW."kind", NEW."id", NEW."correctsId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = NEW."tenantId" AND v."siteId" = NEW."siteId" AND v."correctsId" = NEW."correctsId") THEN
        RAISE EXCEPTION 'production: scan % is undone or corrected already', NEW."correctsId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
