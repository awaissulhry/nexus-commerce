-- Written by hand (Prisma does not model triggers). No schema folder of its own: its policy folder (the generator's output again,
-- …_production_redo_start_policies) follows it and is the last migration (check-policy-parity). When the migrations are renumbered,
-- keep this file as it is under its new timestamp (before its policy folder).

-- owr-s5-13 (look row W-93, design walk 93: Tilde taps a done step of B-0405 → Cutting → "Work again"; the basket is back at that step TO
-- BE WORKED AGAIN). Before this, the team leader's BACK move with reason REDO put the basket back, but the worker's Start was refused:
-- this function refused EVERY START at a step with a standing REPORT or CORRECTION ("work on it does not start again").
-- The Owner's yes, 2026-11-30 (design/order-workflow-rest-2026-11-29/OWNER-YES.md, W-93; relayed by the S5 lead): "One small database
-- change. After Work again, the step may start again. The worker taps Start, then Done, as in your design. The redo round adds no pay
-- and no cost. This loosens one existing safety rule (only for Work again; Moved by mistake stays blocked)."
--
--   factory_operation_scan_timing_check   REDEFINED from its only body (…_floor_work_w2b_guards, 202610316301; no later migration
--                                         redefines it), word for word but for the lines marked owr-s5-13 (five DECLARE lines and
--                                         the START branch): a standing REPORT or CORRECTION of the bundle at the step no longer
--                                         refuses a START when the bundle's newest BACK move that counts (not an UNDO, not undone by
--                                         one) has the reason REDO, went back to this step or an earlier one (by the work order's
--                                         operation seq), and is not older than that report (report.serverTime <= move.serverTime,
--                                         basketPlace's rule in factory-domain production/baskets/place.ts). A newer BACK with
--                                         MISTAKE or OTHER, the Undo of the REDO move, and a report newer than the REDO move keep
--                                         today's refusal. The one-open-stretch rule and everything else stay as they were.
-- Its trigger "OperationScan_timing_check" stays as it is. The REDO round writes no second REPORT (the one-report rule stays): its Done
-- is the owb-fl2 second Done (a FORWARD BasketMove), which closes the round's open stretch with a HAND_BACK first (apps/factory-api
-- modules/production/terminal/redo-close.ts). START and HAND_BACK are time marks: no pay (people/earnings pays REPORT, CORRECTION and
-- PARTIAL only; factory_earnings_entry_check refuses the rest) and no cost (costing/actual books LABOUR from good garments of a REPORT
-- or CORRECTION). No grant opens: the floor runtime already reads BasketMove and WorkOrderOperation at its own site.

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
  IF NEW."kind"::text IN ('START', 'RESUME', 'PARTIAL') AND order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'production: work order % is %; work on it starts or goes on only while it is RELEASED or IN_PROGRESS', NEW."workOrderId", order_state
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

