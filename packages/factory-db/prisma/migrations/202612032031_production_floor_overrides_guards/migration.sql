-- Written by hand (Prisma does not model triggers), after the generated …_production_floor_overrides_schema (HoldPass, HoldPassKind)
-- and before its policy folder (the generator's output again, …_production_floor_overrides_policies, the last migration:
-- check-policy-parity). When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- The floor's holds become "a warning + do it anyway" (design/finish-audit-2026-12-03/BLOCKS.md § 2; the Owner 2026-12-03/04: "In
-- manufacturing, everything should be able to be overridden"), on the override kit (…_platform_overrides_guards:
-- factory_override_allows). Two lanes in one migration, as the lead's one schema turn for S5 asks:
--
-- owr-s5-ov-c1 (C15, a BUG). A hold — a quality hold of the bundle or of its work order, or the work order ON_HOLD — refused the UNDO
-- of a scan just made and the approval of a correction (the CORRECTION scan that mends a wrong count), while a PAUSE and a HAND_BACK
-- already passed it (…_floor_work_w2b_guards) and the first piece's hold already let UNDO and CORRECTION pass
-- (…_inspection_plans_w2b_guards, OperationScan_awaits_first_piece; factory-domain quality/inprocess HOLD_FREE_SCAN_KINDS). A hold
-- stops new work, never the mending of a count. apps/factory-api says the same first (production/scans undo and corrections: no
-- refuseIfHeld; factory-domain production/scans isMendable). A REPORT, a START, a RESUME and a PARTIAL stay refused as before.
--
-- owr-s5-c15-fold (C12, C13, C19). A person with the pass right lets ONE basket work on under ONE standing hold — a quality hold of
-- the basket or of its work order (QUALITY_HOLD), a PRODUCTION hold of the work order (WORK_ORDER_ON_HOLD) — or a whole run while its
-- first piece waits (FIRST_PIECE_PENDING), with a reason: a HoldPass row naming the record it passes (a hold placed after it stops
-- the basket again). Every act of work on the passed basket declares the pass (apps/factory-api calls factory_override_allow with
-- the pass's codes and reason; its audit row carries `overridden`), and each rule below asks BOTH: the pass row AND the declared
-- code. The hold itself stays ACTIVE: packing, the final release, shipping, stock issue, cut, new bundles, rework, repair, split,
-- recut and every other basket wait for it as before; a customer's pause (a BRAND WorkOrderHold, BLOCKS.md C14: money) is never
-- passed. The rights are the Owner's override rule's (12-03), not the prototype's: quality.holds.pass, production.holds.pass,
-- quality.firstpiece.override on the floor (office: quality.holds.release, workorders.hold, quality.firstpiece.override).
--
-- What this file defines, and the migration each redefined body is copied from (its newest; grep of every migration):
--   factory_hold_pass_of                       NEW: a HoldPass of this kind names this record for this basket (a run: none)
--   factory_quality_hold_unpassed              NEW: the first ACTIVE quality hold of a record NOT passed for the basket
--   factory_work_order_hold_passed             NEW: the work order is ON_HOLD and every hold of it (ACTIVE WorkOrderHold, all
--                                              PRODUCTION; ACTIVE quality hold of the work order) is passed for the basket and
--                                              declared; takes the work order's gate lock SHARED first (as factory_work_order_gate)
--   OperationScan_awaits_quality_hold          (C15) RECREATED with the first piece's WHEN: every kind but PAUSE, HAND_BACK, UNDO and
--                                              CORRECTION
--   factory_operation_scan_gate_check          (C15) NEW, and OperationScan_awaits_hold RECREATED on it (every kind but PAUSE and
--                                              HAND_BACK): an UNDO or a CORRECTION takes the gate lock only and passes ON_HOLD;
--                                              (C12, C13) a basket every hold is passed for passes too; any other runs
--                                              factory_work_order_gate as before (…_production_w2a_guards; not touched)
--   factory_operation_scan_check               REDEFINED from 202610311001_followups_stock_w2b_guards: (C15) an UNDO or a
--                                              CORRECTION also while ON_HOLD; (C13) a REPORT of a passed basket too
--   factory_operation_scan_quality_hold_check  REDEFINED from 202610306001_quality_plant_w2a_guards: (C12) the first hold NOT passed
--   factory_operation_scan_timing_check        REDEFINED from 202611301020_production_redo_start_guards: (C13) START, RESUME,
--                                              PARTIAL of a passed basket while ON_HOLD
--   factory_operation_checklist_result_check   REDEFINED from 202610316301_floor_work_w2b_guards: (C13) a tick of a passed basket
--                                              while ON_HOLD; NEW factory_basket_gate_check, OperationChecklistResult_awaits_hold
--                                              RECREATED on it
--   factory_operation_scan_first_piece_check   REDEFINED from 202610316801_inspection_plans_w2b_guards: (C19) a run every first
--                                              piece of which is passed, the act declaring FIRST_PIECE_PENDING
--   factory_hold_pass_check                    NEW, HoldPass_check / HoldPass_append_only / HoldPass_no_truncate
-- KEEP (not changed here): a NEW correction request while the work order is ON_HOLD stays refused (factory_scan_correction_request_guard
-- and ScanCorrectionRequest_awaits_hold; a quality hold never refused it); four eyes on the approval (that guard's UPDATE) stays; the
-- other tables' gate triggers (CutLog, Bundle, ScanCorrectionRequest, GarmentLabelPrint, Inspection, QualityRelease) keep
-- factory_work_order_gate_check. No grant opens here: the HoldPass grants and policies are the generated policy folder's.

-- =====================================================================================================================
-- owr-s5-c15-fold: the passes, read by the rules below. Each reads only tables the floor role reads at its own site (HoldPass,
-- QualityHold, WorkOrderHold, WorkOrder); a row of another site is not seen, so it is never passed.

-- A HoldPass of this kind names this record for this basket (bundle null: a FIRST_PIECE pass, of the whole run).
CREATE FUNCTION "factory_hold_pass_of"(tenant uuid, pass_kind text, record uuid, bundle uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "HoldPass" p
                  WHERE p."tenantId" = tenant AND p."kind"::text = pass_kind AND p."recordId" = record AND p."bundleId" IS NOT DISTINCT FROM bundle)
$$;

-- The first ACTIVE quality hold of this record (of this type) that is NOT passed for this basket — a pass counts only while the act
-- declared QUALITY_HOLD (factory_override_allows) — or null (as factory_quality_hold_of, of one record).
CREATE FUNCTION "factory_quality_hold_unpassed"(tenant uuid, subject_type text, subject uuid, bundle uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT h."id" FROM "QualityHold" h
   WHERE h."tenantId" = tenant AND h."status" = 'ACTIVE' AND h."subjectType" = subject_type AND h."subjectIds" && ARRAY[subject]
     AND NOT ("factory_override_allows"('QUALITY_HOLD') AND "factory_hold_pass_of"(tenant, 'QUALITY_HOLD', h."id", bundle))
   ORDER BY h."id" LIMIT 1
$$;

-- Whether the work order is ON_HOLD and this basket may work on under it: every ACTIVE WorkOrderHold of it is a PRODUCTION hold with a
-- pass for the basket (a BRAND one, the customer's pause, never: BLOCKS.md C14), every ACTIVE quality hold of the work order has a
-- pass for the basket, at least one of them stands (an ON_HOLD with no record behind it is never passed), and the act declared each
-- kind's code. The work order's gate lock first, SHARED (as factory_work_order_gate: a move to ON_HOLD in flight finishes first).
CREATE FUNCTION "factory_work_order_hold_passed"(tenant uuid, work_order uuid, bundle uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  production_holds integer;
  quality_holds integer;
BEGIN
  IF bundle IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(concat_ws('|', 'factory.work-order-gate', tenant, work_order), 0));
  SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = tenant AND w."id" = work_order;
  IF NOT FOUND OR order_state <> 'ON_HOLD' THEN
    RETURN false;
  END IF;
  SELECT count(*) INTO production_holds FROM "WorkOrderHold" h WHERE h."tenantId" = tenant AND h."workOrderId" = work_order AND h."status" = 'ACTIVE';
  SELECT count(*) INTO quality_holds FROM "QualityHold" h
   WHERE h."tenantId" = tenant AND h."status" = 'ACTIVE' AND h."subjectType" = 'WorkOrder' AND h."subjectIds" && ARRAY[work_order];
  IF production_holds + quality_holds = 0 THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM "WorkOrderHold" h
              WHERE h."tenantId" = tenant AND h."workOrderId" = work_order AND h."status" = 'ACTIVE'
                AND (h."kind" <> 'PRODUCTION' OR NOT "factory_hold_pass_of"(tenant, 'PRODUCTION_HOLD', h."id", bundle))) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM "QualityHold" h
              WHERE h."tenantId" = tenant AND h."status" = 'ACTIVE' AND h."subjectType" = 'WorkOrder' AND h."subjectIds" && ARRAY[work_order]
                AND NOT "factory_hold_pass_of"(tenant, 'QUALITY_HOLD', h."id", bundle)) THEN
    RETURN false;
  END IF;
  RETURN (production_holds = 0 OR "factory_override_allows"('WORK_ORDER_ON_HOLD')) AND (quality_holds = 0 OR "factory_override_allows"('QUALITY_HOLD'));
END
$$;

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
  -- owr-s5-c15-fold (C12, C13): every hold of the work order passed for this basket (and declared by the act) → ON_HOLD passes.
  IF "factory_work_order_hold_passed"(NEW."tenantId", NEW."workOrderId", NEW."bundleId") THEN -- owr-s5-c15-fold
    RETURN NEW; -- owr-s5-c15-fold
  END IF; -- owr-s5-c15-fold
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
  -- owr-s5-c15-fold (C12, C13): a REPORT too, of a basket every hold of the work order is passed for (and declared by the act).
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS') AND NOT (order_state = 'ON_HOLD' AND NEW."kind"::text IN ('UNDO', 'CORRECTION'))
     AND NOT (order_state = 'ON_HOLD' AND NEW."kind" = 'REPORT' AND "factory_work_order_hold_passed"(NEW."tenantId", NEW."workOrderId", NEW."bundleId")) THEN -- owr-s5-c15-fold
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

-- =====================================================================================================================
-- owr-s5-c15-fold (C12): OperationScan, a quality hold — REDEFINES factory_operation_scan_quality_hold_check, its newest body
-- (202610306001_quality_plant_w2a_guards; no later migration redefines it) word for word but for the lines marked owr-s5-c15-fold:
-- the first ACTIVE hold of the bundle, then of its work order, that is NOT passed for this basket stops it, in the same words.
-- Its trigger "OperationScan_awaits_quality_hold" stays as C15 recreated it above.
CREATE OR REPLACE FUNCTION "factory_operation_scan_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held uuid;
BEGIN
  PERFORM "factory_quality_hold_wait"(NEW."tenantId", ARRAY[NEW."bundleId", NEW."workOrderId"]);
  held := "factory_quality_hold_unpassed"(NEW."tenantId", 'Bundle', NEW."bundleId", NEW."bundleId"); -- owr-s5-c15-fold (C12): the first hold not passed
  IF held IS NOT NULL THEN
    RAISE EXCEPTION 'quality: bundle % is on hold (hold %); it is not scanned until the hold is released (MES-008)', NEW."bundleId", held
      USING ERRCODE = 'check_violation';
  END IF;
  held := "factory_quality_hold_unpassed"(NEW."tenantId", 'WorkOrder', NEW."workOrderId", NEW."bundleId"); -- owr-s5-c15-fold (C12)
  IF held IS NOT NULL THEN
    RAISE EXCEPTION 'quality: work order % is on hold (hold %); its bundles are not scanned until the hold is released (MES-008)', NEW."workOrderId", held
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- owr-s5-c15-fold (C13): OperationScan, timing — REDEFINES factory_operation_scan_timing_check, its newest body
-- (202611301020_production_redo_start_guards; no later migration redefines it) word for word but for the lines marked
-- owr-s5-c15-fold: a START, RESUME or PARTIAL also while the work order is ON_HOLD when every hold of it is passed for the basket.
CREATE OR REPLACE FUNCTION "factory_operation_scan_timing_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  bundle record;
  latest record;
  open_state text;
  same boolean;
  counted integer;
  earlier integer;
  open_block uuid;
  redo_reason text; -- owr-s5-13
  redo_at timestamptz; -- owr-s5-13
  redo_seq integer; -- owr-s5-13
  here_seq integer; -- owr-s5-13
  redo_open boolean := false; -- owr-s5-13
BEGIN
  IF NEW."kind"::text IN ('REPORT', 'UNDO', 'CORRECTION') THEN
    IF NEW."pauseReasonCode" IS NOT NULL THEN
      RAISE EXCEPTION 'production: scan % is a %; only a PAUSE names a pause reason', NEW."id", NEW."kind"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF NEW."correctsId" IS NOT NULL OR NEW."approvedById" IS NOT NULL OR btrim(NEW."clientScanId") = ''
     OR (to_jsonb(NEW) ->> 'subcontractReceiptLineId') IS NOT NULL THEN
    RAISE EXCEPTION 'production: timing scan % (%) names no scan it voids, no approval and no receipt line, and has a client scan id', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'PAUSE') <> (NEW."pauseReasonCode" IS NOT NULL) OR NEW."pauseReasonCode" !~ '^\S+$' THEN
    RAISE EXCEPTION 'production: a PAUSE, and only a PAUSE, says why it stopped (a code of the PAUSE reason list, MES-088); scan % is a %', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind"::text IN ('START', 'RESUME', 'PARTIAL') AND order_state NOT IN ('RELEASED', 'IN_PROGRESS')
     AND NOT (order_state = 'ON_HOLD' AND "factory_work_order_hold_passed"(NEW."tenantId", NEW."workOrderId", NEW."bundleId")) THEN -- owr-s5-c15-fold (C13)
    RAISE EXCEPTION 'production: work order % is %; work on it starts or goes on only while it is RELEASED or IN_PROGRESS (or ON_HOLD with every hold passed for the basket)', NEW."workOrderId", order_state -- owr-s5-c15-fold
      USING ERRCODE = 'check_violation';
  END IF;
  counted := NEW."goodQuantity" + NEW."scrapQuantity" + NEW."reworkQuantity";
  IF NEW."goodQuantity" < 0 OR NEW."scrapQuantity" < 0 OR NEW."reworkQuantity" < 0 OR (NEW."kind" <> 'PARTIAL' AND counted <> 0) THEN
    RAISE EXCEPTION 'production: timing scan % (%) carries no counts; only a PARTIAL carries the pieces done so far (from 0 each)', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT b."quantity", b."status"::text AS status INTO bundle
    FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
  IF FOUND THEN
    IF NEW."kind"::text IN ('START', 'RESUME', 'PARTIAL') AND bundle.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'production: bundle % is %; work on it does not start or go on', NEW."bundleId", bundle.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'PARTIAL' AND (counted < 1 OR counted >= bundle."quantity") THEN
      RAISE EXCEPTION 'production: partial % reports the pieces done so far: from 1 to fewer than the % garment(s) of bundle % (the REPORT reports the bundle, MES-092)', NEW."id", bundle."quantity", NEW."bundleId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'timing scan', NEW."id");
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.scan', NEW."tenantId", NEW."siteId", NEW."bundleId", NEW."workOrderOperationId"), 0));

  SELECT s."id", s."kind"::text AS kind, s."workerId", s."stationId" INTO latest
    FROM "OperationScan" s
   WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."bundleId" = NEW."bundleId" AND s."workOrderOperationId" = NEW."workOrderOperationId"
   ORDER BY s."serverTime" DESC, s."id" DESC
   LIMIT 1;
  open_state := CASE WHEN NOT FOUND THEN NULL WHEN latest.kind IN ('START', 'RESUME') THEN 'RUNNING' WHEN latest.kind = 'PAUSE' THEN 'PAUSED' ELSE NULL END;
  same := CASE WHEN NEW."workerId" IS NOT NULL THEN latest."workerId" IS NOT DISTINCT FROM NEW."workerId"
               ELSE latest."workerId" IS NULL AND latest."stationId" IS NOT DISTINCT FROM NEW."stationId" END;

  IF NEW."kind" = 'START' THEN
    -- owr-s5-13 (W-93, "Work again"): the bundle's newest BACK move that counts (not an UNDO, not undone by one) and the seq of the
    -- step it went back to; it reopens this step when its reason is REDO and that step is this one or an earlier one.
    SELECT m."reason"::text, m."serverTime", o."seq" INTO redo_reason, redo_at, redo_seq
      FROM "BasketMove" m
      LEFT JOIN "WorkOrderOperation" o ON o."tenantId" = m."tenantId" AND o."id" = m."toOperationId"
     WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."bundleId" = NEW."bundleId" AND m."kind" = 'BACK'
       AND NOT EXISTS (SELECT 1 FROM "BasketMove" u WHERE u."tenantId" = m."tenantId" AND u."siteId" = m."siteId" AND u."kind" = 'UNDO' AND u."undoesId" = m."id")
     ORDER BY m."serverTime" DESC, m."id" DESC
     LIMIT 1;
    IF FOUND AND redo_reason = 'REDO' AND redo_seq IS NOT NULL THEN
      SELECT o."seq" INTO here_seq FROM "WorkOrderOperation" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."workOrderOperationId";
      redo_open := here_seq IS NOT NULL AND redo_seq <= here_seq;
    END IF;
    IF EXISTS (SELECT 1 FROM "OperationScan" s
                WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."bundleId" = NEW."bundleId"
                  AND s."workOrderOperationId" = NEW."workOrderOperationId" AND s."kind"::text IN ('REPORT', 'CORRECTION')
                  AND NOT EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = s."tenantId" AND v."siteId" = s."siteId" AND v."correctsId" = s."id")
                  AND NOT (redo_open AND s."serverTime" <= redo_at)) THEN -- owr-s5-13: a report no newer than the REDO move is reopened
      RAISE EXCEPTION 'production: bundle % is reported at operation % already; work on it does not start again (undo or correct the report)', NEW."bundleId", NEW."workOrderOperationId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF open_state IS NOT NULL THEN
      RAISE EXCEPTION 'production: work on bundle % at operation % is % (scan %); it is resumed, handed back or reported first (one open stretch per bundle and operation)', NEW."bundleId", NEW."workOrderOperationId", open_state, latest."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'PAUSE' THEN
    IF open_state IS DISTINCT FROM 'RUNNING' OR NOT same THEN
      RAISE EXCEPTION 'production: pause %: only work that runs, started by the same worker (or station), pauses (bundle %, operation %: %)', NEW."id", NEW."bundleId", NEW."workOrderOperationId", coalesce(open_state, 'not started')
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'RESUME' THEN
    IF open_state IS DISTINCT FROM 'PAUSED' OR NOT same THEN
      RAISE EXCEPTION 'production: resume %: only work paused by the same worker (or station) resumes (bundle %, operation %: %)', NEW."id", NEW."bundleId", NEW."workOrderOperationId", coalesce(open_state, 'not started')
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF open_state IS NULL OR NOT same THEN
      RAISE EXCEPTION 'production: % %: only open work (running or paused) of the same worker (or station) is handed back or reported in part (bundle %, operation %)', NEW."kind", NEW."id", NEW."bundleId", NEW."workOrderOperationId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."kind" = 'PARTIAL' AND bundle IS NOT NULL THEN
    SELECT coalesce(sum(s."goodQuantity" + s."scrapQuantity" + s."reworkQuantity"), 0) INTO earlier
      FROM "OperationScan" s
     WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."bundleId" = NEW."bundleId"
       AND s."workOrderOperationId" = NEW."workOrderOperationId" AND s."kind" = 'PARTIAL';
    IF earlier + counted >= bundle."quantity" THEN
      RAISE EXCEPTION 'production: the pieces done so far of bundle % at operation % (% before, % now) stay below its % garment(s); the REPORT reports the bundle', NEW."bundleId", NEW."workOrderOperationId", earlier, counted, bundle."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."kind"::text IN ('START', 'RESUME') THEN
    SELECT e."id" INTO open_block FROM "OffStandardEntry" e
     WHERE e."tenantId" = NEW."tenantId" AND e."siteId" = NEW."siteId" AND e."status" = 'OPEN'
       AND ((NEW."workerId" IS NOT NULL AND e."workerId" = NEW."workerId") OR (NEW."workerId" IS NULL AND e."workerId" IS NULL AND e."stationId" = NEW."stationId"))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'production: % % starts standard work while off-standard block % is open; scanning a bundle ends the block first, in the same command (MES-156)', NEW."kind", NEW."id", open_block
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- owr-s5-c15-fold (C13): OperationChecklistResult — REDEFINES factory_operation_checklist_result_check, its newest body
-- (202610316301_floor_work_w2b_guards; no later migration redefines it) word for word but for the lines marked owr-s5-c15-fold:
-- a step is ticked also while the work order is ON_HOLD when every hold of it is passed for the basket; and its gate trigger
-- "OperationChecklistResult_awaits_hold" is RECREATED on factory_basket_gate_check (the same gate, the pass first).
CREATE OR REPLACE FUNCTION "factory_operation_checklist_result_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  bundle_state text;
BEGIN
  SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS')
     AND NOT (order_state = 'ON_HOLD' AND "factory_work_order_hold_passed"(NEW."tenantId", NEW."workOrderId", NEW."bundleId")) THEN -- owr-s5-c15-fold (C13)
    RAISE EXCEPTION 'production: work order % is %; steps are ticked only while it is RELEASED or IN_PROGRESS (or ON_HOLD with every hold passed for the basket)', NEW."workOrderId", order_state -- owr-s5-c15-fold
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT b."status"::text INTO bundle_state FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
  IF FOUND AND bundle_state <> 'ACTIVE' THEN
    RAISE EXCEPTION 'production: bundle % is %; no step is ticked on it', NEW."bundleId", bundle_state
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stepCode" !~ '^\S+$' OR (NEW."clientEventId" IS NOT NULL AND btrim(NEW."clientEventId") = '') THEN
    RAISE EXCEPTION 'production: ticked step % names its step by a code without spaces (and a client event id that is not blank)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'ticked step', NEW."id");
  PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'ticked step', NEW."id");
  RETURN NEW;
END
$$;

-- The gate of a row of one basket's work (OperationChecklistResult): the pass first (factory_work_order_hold_passed takes the gate's
-- lock SHARED), else wave 5's factory_work_order_gate as before.
CREATE FUNCTION "factory_basket_gate_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF "factory_work_order_hold_passed"(NEW."tenantId", NEW."workOrderId", NEW."bundleId") THEN
    RETURN NEW;
  END IF;
  PERFORM "factory_work_order_gate"(NEW."tenantId", NEW."workOrderId", TG_TABLE_NAME, NEW."id");
  RETURN NEW;
END
$$;

DROP TRIGGER "OperationChecklistResult_awaits_hold" ON "OperationChecklistResult";
CREATE TRIGGER "OperationChecklistResult_awaits_hold" BEFORE INSERT ON "OperationChecklistResult"
  FOR EACH ROW EXECUTE FUNCTION "factory_basket_gate_check"();

-- =====================================================================================================================
-- owr-s5-c15-fold (C19): OperationScan, the first piece — REDEFINES factory_operation_scan_first_piece_check, its newest body
-- (202610316801_inspection_plans_w2b_guards; no later migration redefines it) word for word but for the lines marked
-- owr-s5-c15-fold: a run passes while every first piece holding it has a FIRST_PIECE pass and the act declared
-- FIRST_PIECE_PENDING; a first piece asked after the pass holds the run again. Its trigger "OperationScan_awaits_first_piece" stays.
CREATE OR REPLACE FUNCTION "factory_operation_scan_first_piece_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
BEGIN
  SELECT count(*) AS "asked", count(*) FILTER (WHERE c."outcome" = 'APPROVED') AS "approved", coalesce(bool_or(c."bundleId" = NEW."bundleId"), false) AS "firstBundle"
    INTO run
    FROM "InProcessCheck" c
   WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE' AND c."status" <> 'CANCELLED'
     AND (c."workOrderOperationId" IS NULL OR c."workOrderOperationId" = NEW."workOrderOperationId");
  IF run."asked" > 0 AND run."approved" = 0 AND NOT run."firstBundle"
     -- owr-s5-c15-fold (C19): "Run on, first piece pending" — every first piece holding the run has a pass, and the act declared it.
     AND NOT ("factory_override_allows"('FIRST_PIECE_PENDING') AND NOT EXISTS ( -- owr-s5-c15-fold
       SELECT 1 FROM "InProcessCheck" c -- owr-s5-c15-fold
        WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE' AND c."status" <> 'CANCELLED' -- owr-s5-c15-fold
          AND (c."workOrderOperationId" IS NULL OR c."workOrderOperationId" = NEW."workOrderOperationId") -- owr-s5-c15-fold
          AND NOT "factory_hold_pass_of"(NEW."tenantId", 'FIRST_PIECE', c."id", NULL))) THEN -- owr-s5-c15-fold
    RAISE EXCEPTION 'quality: work order % waits for its first piece: this operation runs once a first piece is approved (QHS-039)', NEW."workOrderId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- owr-s5-c15-fold: HoldPass (baskets.prisma), NEW. INSERT:
--   the record    of its kind and standing: QUALITY_HOLD an ACTIVE quality hold of its basket or of its work order;
--                 PRODUCTION_HOLD an ACTIVE PRODUCTION WorkOrderHold of its work order (a BRAND one — the customer's pause — never:
--                 BLOCKS.md C14, work made during a customer's pause may not be paid); FIRST_PIECE a FIRST_PIECE in-process check of
--                 its work order, not cancelled, not approved
--   the basket    exactly when not FIRST_PIECE (a run's pass names none)
--   the reason    3 to 500 characters, not blank (the kit's)
--   the override  only inside an act that declared the kind's code with a reason (factory_override_allows: QUALITY_HOLD,
--                 WORK_ORDER_ON_HOLD, FIRST_PIECE_PENDING)
--   who           an office person or a floor worker, not both; a floor session names no office person and names its device; the
--                 worker's own employee (factory_floor_work_employee_check)
--   once          one pass per record and basket (run): the pass's own advisory lock, then none before it
-- UPDATE and DELETE refused (append-only, factory_floor_work_refuse_change); TRUNCATE refused.
CREATE FUNCTION "factory_hold_pass_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code text;
  plain record;
BEGIN
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF char_length(btrim(NEW."reason")) < 3 OR char_length(NEW."reason") > 500 THEN
    RAISE EXCEPTION 'production: hold pass % says why in 3 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'FIRST_PIECE') <> (NEW."bundleId" IS NULL) THEN
    RAISE EXCEPTION 'production: hold pass % names its basket, except a FIRST_PIECE pass (the whole run of its first piece)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."givenByUserId" IS NOT NULL AND NEW."givenByWorkerId" IS NOT NULL)
     OR (current_user = 'factory_floor_runtime' AND (NEW."givenByUserId" IS NOT NULL OR NEW."deviceId" IS NULL)) THEN
    RAISE EXCEPTION 'production: hold pass % is given by an office person or a floor worker (a floor session names its device, never an office person)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."givenByWorkerId", NEW."employeeId", 'hold pass', NEW."id");

  code := CASE NEW."kind"::text WHEN 'QUALITY_HOLD' THEN 'QUALITY_HOLD' WHEN 'PRODUCTION_HOLD' THEN 'WORK_ORDER_ON_HOLD' ELSE 'FIRST_PIECE_PENDING' END;
  IF NOT "factory_override_allows"(code) THEN
    RAISE EXCEPTION 'production: hold pass % is given only in an act that passes % with a reason (the override kit)', NEW."id", code
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."kind" = 'QUALITY_HOLD' THEN
    IF NOT EXISTS (SELECT 1 FROM "QualityHold" h
                    WHERE h."tenantId" = NEW."tenantId" AND h."id" = NEW."recordId" AND h."status" = 'ACTIVE'
                      AND ((h."subjectType" = 'Bundle' AND h."subjectIds" && ARRAY[NEW."bundleId"])
                           OR (h."subjectType" = 'WorkOrder' AND h."subjectIds" && ARRAY[NEW."workOrderId"]))) THEN
      RAISE EXCEPTION 'production: hold pass % names quality hold %, which is not an ACTIVE hold of its basket or of its work order', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'PRODUCTION_HOLD' THEN
    SELECT h."kind"::text AS kind, h."status"::text AS status INTO plain
      FROM "WorkOrderHold" h WHERE h."tenantId" = NEW."tenantId" AND h."id" = NEW."recordId" AND h."workOrderId" = NEW."workOrderId";
    IF NOT FOUND OR plain.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'production: hold pass % names hold %, which is not an ACTIVE hold of its work order', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF plain.kind <> 'PRODUCTION' THEN
      RAISE EXCEPTION 'production: hold % is the customer''s pause (%): it is never passed on the floor, the office lifts it (work made during a customer''s pause may not be paid)', NEW."recordId", plain.kind
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM "InProcessCheck" c
                    WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."recordId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE'
                      AND c."status" <> 'CANCELLED' AND c."outcome" IS DISTINCT FROM 'APPROVED') THEN
      RAISE EXCEPTION 'production: hold pass % names check %, which is not a first piece of its work order still waiting (not cancelled, not approved)', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.hold-pass', NEW."tenantId", NEW."recordId", NEW."bundleId"), 0));
  IF EXISTS (SELECT 1 FROM "HoldPass" p
              WHERE p."tenantId" = NEW."tenantId" AND p."recordId" = NEW."recordId" AND p."kind" = NEW."kind" AND p."bundleId" IS NOT DISTINCT FROM NEW."bundleId") THEN
    RAISE EXCEPTION 'production: record % is passed already for this basket (or run); a pass is given once', NEW."recordId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "HoldPass_check" BEFORE INSERT ON "HoldPass"
  FOR EACH ROW EXECUTE FUNCTION "factory_hold_pass_check"();
CREATE TRIGGER "HoldPass_append_only" BEFORE UPDATE OR DELETE ON "HoldPass"
  FOR EACH ROW EXECUTE FUNCTION "factory_floor_work_refuse_change"();
CREATE TRIGGER "HoldPass_no_truncate" BEFORE TRUNCATE ON "HoldPass"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_floor_work_refuse_truncate"();
