-- Written by hand (Prisma does not model triggers or functions), after the generated 202612221600_quality_check_once_schema. When
-- the migrations are renumbered, keep this file as it is under its new timestamp.
--
-- One check at the quality step: the inspector passes a basket and releases it in one act. ADDITIVE: every row written before
-- keeps its meaning and passes; no rule of the release (the certificate gate, the caps, four eyes, "none of the makers") is
-- weakened. apps/factory-api checks all of this first and answers in words; these rules hold for every login. Every refusal is a
-- check_violation (SQLSTATE 23514).
--
-- NEW here:
--   factory_quality_scan_is_making      is a scan at this operation work ON the garment? Not at a work centre of the kind
--                                       INSPECTION (looking at it) or PACKING (putting it in its bag). An operation this session
--                                       cannot read counts as making (the strict side).
--   factory_production_office_check     is this scan or tick an OFFICE CHECK: written by the office (never a floor session) at a
--                                       quality step, naming the office user who looked (createdById) and no worker, station or
--                                       device? Nobody of the floor did it, so nobody of the floor is named.
--   factory_quality_basket_check        + triggers Inspection_basket_check, QualityRelease_basket_check: an inspection of one
--                                       basket names it when it is opened, for ever, and its lot is at most the basket's
--                                       garments; a release from it names the same basket, is of the basket's cell, and the
--                                       basket's releases (less reversals) are never more than its garments.
--   factory_quality_release_quiet_undo  SECURITY DEFINER with a fixed search path; EXECUTE for factory_runtime and
--                                       factory_floor_runtime. The ONE way a floor session takes a release back: the person who
--                                       released a basket takes that release back, whole, before the next step reported the
--                                       basket. It writes the quiet reversal and puts the release's serials back to MADE, in this
--                                       transaction; the triggers below judge the row as any other. The floor role still has no
--                                       INSERT on QualityReleaseReversal and still never moves a serial out of RELEASED itself
--                                       (factory_garment_serial_guard is untouched).
--
-- REDEFINED here, each from its newest body, word for word but for the lines marked "check once":
--   factory_quality_worker_made, factory_quality_makers_unnamed, factory_quality_check_not_maker  (…_quality_final_release_guards)
--                                       a scan that is no making, and a basket the office printed (Bundle.madeAtPrint), make
--                                       nobody a maker. Who cut, sewed, assembled or finished is refused as before.
--   factory_quality_release_reversal_check  (…_quality_final_release_guards)  exactly one person takes back: an office user, or (a
--                                       quiet one only) the floor inspector; a kind of reason exactly when it is not quiet; what a
--                                       quiet one asks (above).
--   factory_operation_scan_check        (…_production_floor_overrides_guards)  a REPORT that is an office check names no worker.
--   factory_operation_checklist_result_check  (…_production_floor_overrides_guards)  the same for a ticked step; a tick taken off carries no
--                                       photo and no points; the points of a tick are codes, each once.

-- =====================================================================================================================
-- Helpers.
CREATE FUNCTION "factory_quality_scan_is_making"(tenant uuid, operation uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c."tenantId" = o."tenantId" AND c."id" = o."workCentreId"
                      WHERE o."tenantId" = tenant AND o."id" = operation AND c."kind"::text IN ('INSPECTION', 'PACKING'))
$$;

CREATE FUNCTION "factory_production_office_check"(tenant uuid, operation uuid, worker uuid, station uuid, device uuid, creator uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_user <> 'factory_floor_runtime' AND worker IS NULL AND station IS NULL AND device IS NULL AND creator IS NOT NULL
     AND EXISTS (SELECT 1 FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c."tenantId" = o."tenantId" AND c."id" = o."workCentreId"
                  WHERE o."tenantId" = tenant AND o."id" = operation AND c."kind"::text = 'INSPECTION')
$$;

-- =====================================================================================================================
-- The makers (four eyes).
CREATE OR REPLACE FUNCTION "factory_quality_worker_made"(tenant uuid, work_order uuid, worker uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "CutLog" c
                  WHERE c."tenantId" = tenant AND c."workOrderId" = work_order AND c."workerId" = worker AND c."reversalOfId" IS NULL)
      OR EXISTS (SELECT 1 FROM "OperationScan" s
                  WHERE s."tenantId" = tenant AND s."workOrderId" = work_order AND s."workerId" = worker
                    AND s."kind" IN ('REPORT', 'CORRECTION')
                    AND "factory_quality_scan_is_making"(tenant, s."workOrderOperationId")) -- check once
      OR EXISTS (SELECT 1 FROM "Bundle" b
                  WHERE b."tenantId" = tenant AND b."workOrderId" = work_order AND b."createdById" = worker AND b."status" <> 'VOID'
                    AND NOT b."madeAtPrint") -- check once
$$;

CREATE OR REPLACE FUNCTION "factory_quality_makers_unnamed"(tenant uuid, work_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "CutLog" c
                  WHERE c."tenantId" = tenant AND c."workOrderId" = work_order AND c."workerId" IS NULL AND c."reversalOfId" IS NULL)
      OR EXISTS (SELECT 1 FROM "OperationScan" s
                  WHERE s."tenantId" = tenant AND s."workOrderId" = work_order AND s."workerId" IS NULL
                    AND s."kind" IN ('REPORT', 'CORRECTION')
                    AND "factory_quality_scan_is_making"(tenant, s."workOrderOperationId")) -- check once
      OR EXISTS (SELECT 1 FROM "Bundle" b
                  WHERE b."tenantId" = tenant AND b."workOrderId" = work_order AND b."deviceId" IS NOT NULL AND b."createdById" IS NULL
                    AND b."status" <> 'VOID' AND NOT b."madeAtPrint") -- check once
$$;

CREATE OR REPLACE FUNCTION "factory_quality_check_not_maker"(tenant uuid, work_order uuid, worker uuid, office_user uuid, signed_statement boolean, what text, row_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  linked uuid;
BEGIN
  IF worker IS NOT NULL THEN
    IF "factory_quality_worker_made"(tenant, work_order, worker) THEN
      RAISE EXCEPTION 'quality: worker % made garments of work order % (its cut logs or scans name them); the % % is by someone who made none of them (four-eyes, Reg. 2016/425)', worker, work_order, what, row_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- An office user: a bundle made in the office names them; a worker linked to them is read only by the office (the floor
  -- may not read Worker.userId, and never names an office user itself: the API checks the link for a floor release).
  IF office_user IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "Bundle" b
                WHERE b."tenantId" = tenant AND b."workOrderId" = work_order AND b."deviceId" IS NULL AND b."createdById" = office_user
                  AND b."status" <> 'VOID' AND NOT b."madeAtPrint") THEN -- check once
      RAISE EXCEPTION 'quality: user % made bundles of work order %; the % % is by someone who made none of the garments (four-eyes, Reg. 2016/425)', office_user, work_order, what, row_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user <> 'factory_floor_runtime' THEN
      SELECT w."id" INTO linked FROM "Worker" w
       WHERE w."tenantId" = tenant AND w."userId" = office_user AND "factory_quality_worker_made"(tenant, work_order, w."id")
       LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'quality: user % is worker %, who made garments of work order %; the % % is by someone who made none of them (four-eyes, Reg. 2016/425)', office_user, linked, work_order, what, row_id
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NOT signed_statement THEN
    IF "factory_quality_makers_unnamed"(tenant, work_order) THEN
      RAISE EXCEPTION 'quality: the floor records of work order % do not name every maker (the site records the station, MES-278); the % % carries the inspector''s signed statement that they made none of the garments (PLAN §2.8)', work_order, what, row_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END
$$;

-- =====================================================================================================================
-- The basket of an inspection and of its release.
CREATE FUNCTION "factory_quality_basket_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  basket record;
  judged uuid;
  released bigint;
BEGIN
  IF TG_TABLE_NAME = 'Inspection' THEN
    IF TG_OP = 'UPDATE' AND NEW."bundleId" IS DISTINCT FROM OLD."bundleId" THEN
      RAISE EXCEPTION 'quality: the basket of inspection % is named when it is opened and never changes', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."bundleId" IS NOT NULL THEN
      SELECT b."quantity" INTO basket FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId";
      IF FOUND AND NEW."lotSize" > basket."quantity" THEN
        RAISE EXCEPTION 'quality: inspection % judges % garment(s) of a basket of %', NEW."id", NEW."lotSize", basket."quantity"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  SELECT i."bundleId" INTO judged FROM "Inspection" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."inspectionId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF judged IS DISTINCT FROM NEW."bundleId" THEN
    RAISE EXCEPTION 'quality: release % names the basket its inspection % judged (or none, when it judged a lot)', NEW."id", NEW."inspectionId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."bundleId" IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', NEW."tenantId", NEW."workOrderId"), 0));
    SELECT b."quantity", b."workOrderSizeId" INTO basket FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId";
    IF FOUND THEN
      IF basket."workOrderSizeId" <> NEW."workOrderSizeId" THEN
        RAISE EXCEPTION 'quality: release % is of another colour and size than its basket %', NEW."id", NEW."bundleId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT coalesce(sum(r."quantity" - coalesce((SELECT sum(v."quantity") FROM "QualityReleaseReversal" v WHERE v."tenantId" = r."tenantId" AND v."releaseId" = r."id"), 0)), 0)
        INTO released FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."bundleId" = NEW."bundleId";
      IF released + NEW."quantity" > basket."quantity" THEN
        RAISE EXCEPTION 'quality: basket % has % garment(s), % released already; release % of % more is refused', NEW."bundleId", basket."quantity", released, NEW."id", NEW."quantity"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "Inspection_basket_check" BEFORE INSERT OR UPDATE ON "Inspection"
  FOR EACH ROW EXECUTE FUNCTION "factory_quality_basket_check"();
CREATE TRIGGER "QualityRelease_basket_check" BEFORE INSERT ON "QualityRelease"
  FOR EACH ROW EXECUTE FUNCTION "factory_quality_basket_check"();

-- =====================================================================================================================
-- QualityReleaseReversal: the quiet one.
CREATE OR REPLACE FUNCTION "factory_quality_release_reversal_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  release record;
  tracking text;
  reversed bigint;
  released bigint;
  shipped bigint;
  wrong uuid;
BEGIN
  IF NEW."quantity" < 1 OR btrim(NEW."reason") = '' THEN
    RAISE EXCEPTION 'quality: reversal % takes back at least one garment and says why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- check once: exactly one person takes back; a floor inspector only quietly, and a quiet one has no kind of reason.
  IF (NEW."reversedById" IS NULL) = (NEW."reversedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'quality: reversal % names exactly one person who took the garments back: an office user or a floor inspector of the site', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversedByWorkerId" IS NOT NULL AND NOT NEW."quiet" THEN
    RAISE EXCEPTION 'quality: a floor inspector takes back only their own last release, before the next step (reversal %); any other is the office''s', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quiet" AND (NEW."reasonCode" IS NOT NULL OR NEW."serialsTo" = 'VOID') THEN
    RAISE EXCEPTION 'quality: reversal % is the quiet undo of a release; it has no kind of reason and scraps nothing', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reasonCode" IS NULL AND NOT NEW."quiet" THEN -- check once
    RAISE EXCEPTION 'quality: reversal % says why as a kind too (wrong result, defect found later, certificate problem, customer complaint, recall)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (cardinality(NEW."serialIds") > 0) <> (NEW."serialsTo" IS NOT NULL) OR NEW."serialsTo" NOT IN ('MADE', 'VOID') THEN
    RAISE EXCEPTION 'quality: reversal % says where the serials it names go (MADE for rework, VOID for scrap), exactly when it names serials', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."quantity", r."workOrderId", r."bundleId", r."releasedById", r."releasedByWorkerId", r."releasedAt" INTO release -- check once
    FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."releaseId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', NEW."tenantId", NEW."workOrderId"), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ship-cell', NEW."tenantId", NEW."workOrderSizeId"), 0));
  SELECT coalesce(sum(v."quantity"), 0) INTO reversed
    FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."releaseId" = NEW."releaseId";
  IF reversed + NEW."quantity" > release."quantity" THEN
    RAISE EXCEPTION 'quality: release % released % garment(s), % reversed already; reversal % of % more is refused', NEW."releaseId", release."quantity", reversed, NEW."id", NEW."quantity"
      USING ERRCODE = 'check_violation';
  END IF;
  -- check once: the quiet undo is of one basket's release, whole, by the person who released it, before the basket was reported at
  -- a later step (a report of the same act has the release's own time).
  IF NEW."quiet" THEN
    IF release."bundleId" IS NULL OR NEW."quantity" <> release."quantity"
       OR (NEW."reversedById", NEW."reversedByWorkerId") IS DISTINCT FROM (release."releasedById", release."releasedByWorkerId") THEN
      RAISE EXCEPTION 'quality: reversal % is quiet: only the person who released a basket takes that release back, whole; any other is the office''s, with its reason', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "OperationScan" s
                WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."bundleId" = release."bundleId"
                  AND s."kind" IN ('REPORT', 'CORRECTION') AND s."serverTime" > release."releasedAt"
                  AND NOT EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = s."tenantId" AND v."siteId" = s."siteId" AND v."correctsId" = s."id")) THEN
      RAISE EXCEPTION 'quality: basket % was reported after release %; the release is taken back by the office, with its reason (reversal %)', release."bundleId", NEW."releaseId", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT (SELECT coalesce(sum(r."quantity"), 0) FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")
       - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."workOrderSizeId" = NEW."workOrderSizeId")
    INTO released;
  SELECT coalesce(sum(l."quantity"), 0) INTO shipped
    FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
   WHERE l."tenantId" = NEW."tenantId" AND l."workOrderSizeId" = NEW."workOrderSizeId" AND sh."status" <> 'CANCELLED';
  IF released - NEW."quantity" < shipped THEN
    RAISE EXCEPTION 'quality: cell % has % garment(s) released and % on shipments; reversal % of % would take back garments a shipment holds (remove the line or cancel the shipment first)', NEW."workOrderSizeId", released, shipped, NEW."id", NEW."quantity"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s."garmentTracking"::text INTO tracking
    FROM "WorkOrder" w JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
   WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
  IF tracking = 'SERIAL' THEN
    IF cardinality(NEW."serialIds") <> NEW."quantity" OR (SELECT count(DISTINCT x) FROM unnest(NEW."serialIds") AS x) <> NEW."quantity" THEN
      RAISE EXCEPTION 'quality: reversal % of a serial-tracked release names exactly its % serial(s) (Q31)', NEW."id", NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT x INTO wrong FROM unnest(NEW."serialIds") AS x
     WHERE NOT EXISTS (SELECT 1 FROM "GarmentSerial" g
                        WHERE g."tenantId" = NEW."tenantId" AND g."id" = x AND g."workOrderSizeId" = NEW."workOrderSizeId"
                          AND g."releaseId" = NEW."releaseId" AND g."status" = 'RELEASED' AND g."shipmentLineId" IS NULL)
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'quality: reversal % names serial %, which is not a RELEASED, unpacked serial of release %', NEW."id", wrong, NEW."releaseId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF cardinality(NEW."serialIds") > 0 THEN
    RAISE EXCEPTION 'quality: reversal % is of a batch-tracked release; it names no serial', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- OperationScan and OperationChecklistResult: the office check.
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
      -- check once: the office checked the basket at the quality step itself: no worker is named.
      IF NOT "factory_production_office_check"(NEW."tenantId", NEW."workOrderOperationId", NEW."workerId", NEW."stationId", NEW."deviceId", NEW."createdById") THEN
        PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'scan', NEW."id");
      END IF;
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
  -- check once: the points a tick answered are codes, each once; a tick taken off answers nothing and proves nothing.
  IF (SELECT count(DISTINCT p) FROM unnest(NEW."points") AS p WHERE p ~ '^[A-Z0-9][A-Z0-9_]{1,39}$') <> cardinality(NEW."points")
     OR (NEW."outcome"::text = 'TAKEN_OFF' AND (cardinality(NEW."points") > 0 OR NEW."fileId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'production: ticked step % names the points it answered by their codes, each once; a tick taken off names none and has no photo', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- check once: the office checked the basket at the quality step itself: no worker is named.
  IF NOT "factory_production_office_check"(NEW."tenantId", NEW."workOrderOperationId", NEW."workerId", NEW."stationId", NEW."deviceId", NEW."createdById") THEN
    PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'ticked step', NEW."id");
  END IF;
  PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'ticked step', NEW."id");
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- The quiet undo (see the top): answers the serials that went back to MADE (none for a style traced by batch).
CREATE FUNCTION "factory_quality_release_quiet_undo"(p_reversal uuid, p_release uuid, p_worker uuid, p_user uuid, p_reason text, p_at timestamptz) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  scope_site uuid := NULLIF(current_setting('factory.site_id', true), '')::uuid;
  release record;
  serials uuid[];
BEGIN
  -- current_user is this function's owner here: the session's own role is the setting `role`.
  IF current_setting('role', true) = 'factory_floor_runtime' AND (scope_site IS NULL OR p_worker IS NULL OR p_user IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: the floor takes back a release in the name of its signed-in inspector, at its own site'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."id", r."companyId", r."siteId", r."workOrderId", r."workOrderSizeId", r."quantity" INTO release
    FROM public."QualityRelease" r WHERE r."tenantId" = scope_tenant AND r."id" = p_release;
  IF NOT FOUND OR (scope_site IS NOT NULL AND release."siteId" <> scope_site) THEN
    RAISE EXCEPTION 'quality: release % is no release of this site', p_release
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', scope_tenant, release."workOrderId"), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ship-cell', scope_tenant, release."workOrderSizeId"), 0));
  PERFORM 1 FROM public."GarmentSerial" g
    WHERE g."tenantId" = scope_tenant AND g."releaseId" = p_release AND g."status" = 'RELEASED' ORDER BY g."id" FOR UPDATE;
  SELECT coalesce(array_agg(g."id" ORDER BY g."id"), ARRAY[]::uuid[]) INTO serials
    FROM public."GarmentSerial" g WHERE g."tenantId" = scope_tenant AND g."releaseId" = p_release AND g."status" = 'RELEASED';
  INSERT INTO public."QualityReleaseReversal"
    ("id", "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "releaseId", "quantity", "serialIds", "serialsTo",
     "reasonCode", "reason", "quiet", "reversedById", "reversedByWorkerId", "reversedAt", "createdAt", "createdById")
  VALUES (p_reversal, scope_tenant, release."companyId", release."siteId", release."workOrderId", release."workOrderSizeId", release."id", release."quantity", serials,
          CASE WHEN cardinality(serials) > 0 THEN 'MADE'::public."GarmentSerialStatus" END,
          NULL, p_reason, true, p_user, p_worker, p_at, p_at, coalesce(p_user, p_worker));
  UPDATE public."GarmentSerial" g SET "status" = 'MADE', "version" = g."version" + 1, "updatedAt" = p_at
   WHERE g."tenantId" = scope_tenant AND g."id" = ANY (serials);
  RETURN serials;
END
$$;
REVOKE ALL ON FUNCTION "factory_quality_release_quiet_undo"(uuid, uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_quality_release_quiet_undo"(uuid, uuid, uuid, uuid, text, timestamptz) TO "factory_runtime", "factory_floor_runtime";
