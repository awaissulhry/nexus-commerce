-- Written by hand (Prisma does not model functions), after 202612221601_quality_check_once_guards. When the migrations are renumbered,
-- keep this file as it is under its new timestamp.
--
-- Who worked on the garments of a work order: ONE answer for the database and for apps/factory-api (modules/quality/final/store.ts
-- makersOf reads the same function). ADDITIVE, and stricter but for the one question named at the release below: everybody who was a
-- maker stays one. Every refusal stays a
-- check_violation (SQLSTATE 23514) of the functions that ask (factory_quality_check_not_maker: the same words).
--
-- NEW here:
--   factory_quality_makers              one row per person who worked on them ("madeBy" a worker, "madeByUser" an office user); a row
--                                       with neither: somebody did whom the records do not name. A person is one by
--                                         a cut log;
--                                         a report, a correction or a part-count (PARTIAL: somebody else went on) of a step that works ON
--                                           the garment — its own worker, and every member of the team named on it;
--                                         "Done" again at such a step on a basket that had come back: that Done writes no second report, it
--                                           moves the basket on, so the move names who mended it — for good: neither a later round nor a
--                                           corrected count takes the name off;
--                                         a basket made (bundled) by hand — not one the office printed.
--                                       Nobody is named when such a record names nobody (the site records stations), and when a basket
--                                       that came back to be worked on again was moved on by a hand that is not its mender's, and nobody
--                                       reported that work (a corrected count is no work of that round; a cut log answers for the cutting).
--                                       A basket moved back by mistake was not worked on: nothing is asked of it. Nor of a scan that was
--                                       only forgotten — the office moves such a basket on every day: no record says anything of it.
--   factory_quality_route_step_seq      where a step stands on ONE basket's own route (its route edits: skipped, put back, added before
--                                       the last step); null: the basket does not pass it.
--
-- REDEFINED here, each from its newest body:
--   factory_quality_worker_made, factory_quality_makers_unnamed   (202612221601_quality_check_once_guards) read factory_quality_makers
--   factory_quality_check_not_maker                               (the same) asks the same with the same words, and reads the makers once
--   factory_quality_release_check                                 (202612032040_owr_ov_d_overrides_guards) no longer asks the inspector's
--                                       written sentence ("I made none of these garments") again at the release from a SIGNED check: it
--                                       was asked at the signature, of the records as they stood. What happens to the work order after it
--                                       (another basket comes back, is mended and moved on by hand) says nothing of the garments that were
--                                       judged. A check nobody signed is asked it, as before;
--                                       so is every new signature. Who made the garments, inspector or releaser, never releases them. The
--                                       rest is word for word the same (marked "check once").

CREATE FUNCTION "factory_quality_route_step_seq"(tenant uuid, work_order uuid, basket uuid, step uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE
           WHEN edit."kind" = 'SKIP' THEN NULL
           WHEN o."scanRequired" THEN o."seq"::numeric
           -- An added step stands just before the last one, whatever its own number.
           WHEN edit."kind" IN ('ADD', 'PUT_BACK') THEN (SELECT max(l."seq") FROM "WorkOrderOperation" l WHERE l."tenantId" = tenant AND l."workOrderId" = work_order AND l."scanRequired")::numeric - 0.5
         END
    FROM "WorkOrderOperation" o
    LEFT JOIN LATERAL (SELECT e."kind"::text AS "kind" FROM "BasketRouteEdit" e
                        WHERE e."tenantId" = tenant AND e."bundleId" = basket AND (e."operationId" = step OR e."kind" = 'NORMAL')
                        ORDER BY e."serverTime" DESC, e."id" DESC LIMIT 1) edit ON true
   WHERE o."tenantId" = tenant AND o."id" = step
$$;

CREATE FUNCTION "factory_quality_makers"(tenant uuid, work_order uuid) RETURNS TABLE ("madeBy" uuid, "madeByUser" uuid) LANGUAGE sql STABLE AS $$
  WITH making AS (
    SELECT o."id", coalesce((SELECT w."kind"::text = 'CUTTING' FROM "WorkCentre" w WHERE w."tenantId" = tenant AND w."id" = o."workCentreId"), false) AS "cutting"
      FROM "WorkOrderOperation" o
     WHERE o."tenantId" = tenant AND o."workOrderId" = work_order AND "factory_quality_scan_is_making"(tenant, o."id")
  ), scans AS (
    SELECT s."id", s."siteId", s."kind"::text AS "kind", s."bundleId", s."workOrderOperationId", s."workerId", s."serverTime"
      FROM "OperationScan" s
     WHERE s."tenantId" = tenant AND s."workOrderId" = work_order AND s."kind" IN ('REPORT', 'CORRECTION', 'PARTIAL')
       AND s."workOrderOperationId" IN (SELECT m."id" FROM making m)
  ), moves AS (
    -- The basket's hand moves that count (not undone), with both steps' places on its own route.
    SELECT v."id", v."bundleId", v."kind"::text AS "kind", v."reason"::text AS "reason", v."workerId", v."fromOperationId", v."serverTime",
           "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", v."fromOperationId") AS "fromSeq",
           CASE WHEN v."toOperationId" IS NULL THEN 'Infinity'::numeric ELSE "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", v."toOperationId") END AS "toSeq"
      FROM "BasketMove" v JOIN "Bundle" b ON b."tenantId" = v."tenantId" AND b."id" = v."bundleId" AND b."status" <> 'VOID'
     WHERE v."tenantId" = tenant AND v."workOrderId" = work_order AND v."kind" <> 'UNDO'
       AND NOT EXISTS (SELECT 1 FROM "BasketMove" u WHERE u."tenantId" = v."tenantId" AND u."bundleId" = v."bundleId" AND u."undoesId" = v."id")
  ), returns AS (
    -- It came back to be worked on again (moved back by mistake: nothing was).
    SELECT v.* FROM moves v
     WHERE (v."kind" = 'BACK' AND v."reason" <> 'MISTAKE') OR (v."kind" = 'TAKEN_HERE' AND (v."fromSeq" IS NULL OR v."toSeq" < v."fromSeq"))
  ), passed AS (
    -- Each step of making a hand took a basket that had come back on from, or over; "began": when it last came back to it or before it.
    SELECT p.* FROM (
    SELECT v."id", v."bundleId", v."kind", v."workerId", v."serverTime", m."id" AS "stepId", m."cutting", v."fromOperationId" = m."id" AS "own",
           (SELECT max(r."serverTime") FROM returns r WHERE r."bundleId" = v."bundleId" AND r."serverTime" < v."serverTime"
               AND r."toSeq" <= "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id")) AS "began"
      FROM moves v JOIN making m
        ON "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id") >= v."fromSeq"
       AND "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id") < v."toSeq"
     WHERE v."kind" IN ('FORWARD', 'TAKEN_HERE') AND EXISTS (SELECT 1 FROM returns r WHERE r."bundleId" = v."bundleId")
    ) p WHERE p."began" IS NOT NULL
  )
  SELECT c."workerId", NULL::uuid FROM "CutLog" c WHERE c."tenantId" = tenant AND c."workOrderId" = work_order AND c."reversalOfId" IS NULL
  UNION
  SELECT s."workerId", NULL::uuid FROM scans s
  UNION
  SELECT t."workerId", NULL::uuid FROM scans s JOIN "OperationScanMember" t ON t."tenantId" = tenant AND t."siteId" = s."siteId" AND t."scanId" = s."id"
  UNION
  -- "Done" again of a mended basket is the move itself: it names who mended it. Who worked on it once stays a maker, whatever comes after.
  SELECT p."workerId", NULL::uuid FROM passed p WHERE p."kind" = 'FORWARD' AND p."own" AND p."workerId" IS NOT NULL
  UNION
  -- Any other hand names nobody who did the work again: nobody is known, unless the step was reported in that round, a cut log says who cut, or
  -- somebody's Done says it later.
  SELECT NULL::uuid, NULL::uuid FROM passed p
   WHERE NOT (p."kind" = 'FORWARD' AND p."own" AND p."workerId" IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM scans s
                      WHERE s."bundleId" = p."bundleId" AND s."workOrderOperationId" = p."stepId" AND s."kind" = 'REPORT' AND s."serverTime" > p."began"
                        AND NOT EXISTS (SELECT 1 FROM "OperationScan" x WHERE x."tenantId" = tenant AND x."bundleId" = s."bundleId" AND x."correctsId" = s."id" AND x."kind" = 'UNDO'))
     AND NOT EXISTS (SELECT 1 FROM moves l WHERE l."bundleId" = p."bundleId" AND l."kind" = 'FORWARD' AND l."fromOperationId" = p."stepId" AND l."workerId" IS NOT NULL
                      AND l."serverTime" > p."serverTime")
     AND NOT (p."cutting" AND EXISTS (SELECT 1 FROM "CutLog" c
                                       WHERE c."tenantId" = tenant AND c."workOrderId" = work_order AND c."reversalOfId" IS NULL AND c."serverTime" > p."began"
                                         AND NOT EXISTS (SELECT 1 FROM "CutLog" r WHERE r."tenantId" = tenant AND r."reversalOfId" = c."id")))
  UNION
  SELECT CASE WHEN b."deviceId" IS NOT NULL THEN b."createdById" END, CASE WHEN b."deviceId" IS NULL THEN b."createdById" END
    FROM "Bundle" b
   WHERE b."tenantId" = tenant AND b."workOrderId" = work_order AND b."status" <> 'VOID' AND NOT b."madeAtPrint"
     AND (b."deviceId" IS NOT NULL OR b."createdById" IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION "factory_quality_worker_made"(tenant uuid, work_order uuid, worker uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  -- A basket of the office's own hand: its maker is asked for by name too, as before (a worker is never an office user's id).
  SELECT EXISTS (SELECT 1 FROM "factory_quality_makers"(tenant, work_order) k WHERE k."madeBy" = worker OR k."madeByUser" = worker)
$$;

CREATE OR REPLACE FUNCTION "factory_quality_makers_unnamed"(tenant uuid, work_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "factory_quality_makers"(tenant, work_order) k WHERE k."madeBy" IS NULL AND k."madeByUser" IS NULL)
$$;

-- ---- factory_quality_check_not_maker (from 202612221601_quality_check_once_guards) -------------------------------
CREATE OR REPLACE FUNCTION "factory_quality_check_not_maker"(tenant uuid, work_order uuid, worker uuid, office_user uuid, signed_statement boolean, what text, row_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  linked uuid;
  makers uuid[];
  unnamed boolean;
BEGIN
  -- check once: the makers are read ONE time for every question below (factory_quality_worker_made and _makers_unnamed ask the same).
  SELECT coalesce(array_agg(coalesce(k."madeBy", k."madeByUser")) FILTER (WHERE coalesce(k."madeBy", k."madeByUser") IS NOT NULL), ARRAY[]::uuid[]),
         coalesce(bool_or(k."madeBy" IS NULL AND k."madeByUser" IS NULL), false)
    INTO makers, unnamed
    FROM "factory_quality_makers"(tenant, work_order) k;
  IF worker IS NOT NULL THEN
    IF worker = ANY (makers) THEN -- check once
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
       WHERE w."tenantId" = tenant AND w."userId" = office_user AND w."id" = ANY (makers) -- check once
       LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'quality: user % is worker %, who made garments of work order %; the % % is by someone who made none of them (four-eyes, Reg. 2016/425)', office_user, linked, work_order, what, row_id
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NOT signed_statement THEN
    IF unnamed THEN -- check once
      RAISE EXCEPTION 'quality: the floor records of work order % do not name every maker (the site records the station, MES-278); the % % carries the inspector''s signed statement that they made none of the garments (PLAN §2.8)', work_order, what, row_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END
$$;

-- ---- factory_quality_release_check (from 202612032040_owr_ov_d_overrides_guards) ---------------------------------
CREATE OR REPLACE FUNCTION "factory_quality_release_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  style_id uuid;
  inspection record;
  cell record;
  released bigint;
  from_inspection bigint;
  category text;
  zone text;
  release_day date;
  stale uuid;
  reasons "ReleaseSecondPersonReason"[] := ARRAY[]::"ReleaseSecondPersonReason"[];
  company_rule text;
  tenant_rule text;
  company_parties uuid[];
  tenant_parties uuid[];
  company_conditions "ReleaseSecondPersonReason"[];
  tenant_conditions "ReleaseSecondPersonReason"[];
  conditions "ReleaseSecondPersonReason"[];
  same_person boolean;
  -- owr-ov-d (BLOCKS D9): released from an OPEN or FAILED inspection with a reason (RELEASE_WITHOUT_PASSED_INSPECTION).
  unpassed boolean := false;
BEGIN
  IF NEW."quantity" < 1 OR btrim(NEW."signatureSha256") = '' THEN
    RAISE EXCEPTION 'quality: release % is of at least one garment, signed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."releasedById" IS NULL) = (NEW."releasedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'quality: release % names exactly one releaser: an office user or a floor inspector of the site', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."releasedById" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the release of a worker (the signed-in floor inspector), not of an office user (release %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Why a second person is needed (Owner answer Q1 (a)): written here from the inspection and the company's rules.
  NEW."secondPersonReasons" := ARRAY[]::"ReleaseSecondPersonReason"[];
  SELECT w."status"::text, w."styleId" INTO order_state, style_id
    FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') THEN
    RAISE EXCEPTION 'quality: work order % is %; its garments are released while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT i."status"::text AS status, i."lotSize", i."inspectorWorkerId", i."inspectorUserId", i."notMakerStatement", i."overrideReason" INTO inspection
    FROM "Inspection" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."inspectionId";
  -- owr-ov-d (BLOCKS D9): an OPEN or FAILED inspection releases with a reason (RELEASE_WITHOUT_PASSED_INSPECTION), and a second
  -- person always releases it (OVERRIDE, below); a CANCELLED one never. The lot cap, the makers and four eyes hold as before.
  IF FOUND AND inspection.status <> 'PASSED' THEN
    IF inspection.status NOT IN ('OPEN', 'FAILED') THEN
      RAISE EXCEPTION 'quality: inspection % is %; garments are released only from a PASSED inspection (QHS-058)', NEW."inspectionId", inspection.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('RELEASE_WITHOUT_PASSED_INSPECTION') THEN
      RAISE EXCEPTION 'quality: inspection % is %; garments are released only from a PASSED inspection (QHS-058)', NEW."inspectionId", inspection.status
        USING ERRCODE = 'check_violation';
    END IF;
    unpassed := true;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', NEW."tenantId", NEW."workOrderId"), 0));
  SELECT c."quantity", c."colourwayId", c."size", c."measurementProfileId", c."partyId" INTO cell
    FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."workOrderSizeId";
  IF FOUND THEN
    SELECT (SELECT coalesce(sum(r."quantity"), 0) FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")
         - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."workOrderSizeId" = NEW."workOrderSizeId")
      INTO released;
    -- owr-ov-d (BLOCKS D11): overproduction released above the cell's pieces with a reason (RELEASE_OVER_CELL); the inspection's
    -- lot cap below stays (overs are released only from a lot that judged them).
    IF released + NEW."quantity" > cell."quantity" THEN
      IF NOT "factory_override_allows"('RELEASE_OVER_CELL') THEN
        RAISE EXCEPTION 'quality: cell % has % piece(s) and % released (less reversals); release % of % more is refused', NEW."workOrderSizeId", cell."quantity", released, NEW."id", NEW."quantity"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF inspection.status IS NOT NULL THEN
    SELECT coalesce(sum(r."quantity"), 0) INTO from_inspection
      FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."inspectionId" = NEW."inspectionId";
    IF from_inspection + NEW."quantity" > inspection."lotSize" THEN
      RAISE EXCEPTION 'quality: inspection % judged a lot of % garment(s), % released already; release % of % more is refused', NEW."inspectionId", inspection."lotSize", from_inspection, NEW."id", NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
    -- check once: a signed check was asked the sentence at its signature, and is not asked again.
    PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", inspection."inspectorWorkerId", inspection."inspectorUserId",
      inspection."notMakerStatement" OR inspection.status <> 'OPEN', 'inspection', NEW."inspectionId");
  END IF;
  PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", NEW."releasedByWorkerId", NEW."releasedById", true, 'release', NEW."id");

  -- Four eyes as a setting (Owner answer Q1 (a); QualitySettings: the company's row, else the tenant-wide one, else
  -- WHEN_REQUIRED; the customers listed on either row): OVERRIDE when the inspection overrode its computed result,
  -- CUSTOMER when the cell's customer is listed, ALWAYS when the rule asks it for every release. W2b (B-W2b-79; design
  -- qs-sod "Four-eyes release for"): OVERRIDE and CUSTOMER apply while fourEyesConditions names them: a company's list
  -- adds to the tenant-wide one; no row at all: both.
  SELECT q."releaseFourEyes"::text, q."secondPersonPartyIds", q."fourEyesConditions" INTO company_rule, company_parties, company_conditions
    FROM "QualitySettings" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."companyId";
  SELECT q."releaseFourEyes"::text, q."secondPersonPartyIds", q."fourEyesConditions" INTO tenant_rule, tenant_parties, tenant_conditions
    FROM "QualitySettings" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."tenantId";
  conditions := CASE WHEN company_conditions IS NULL AND tenant_conditions IS NULL THEN ARRAY['OVERRIDE', 'CUSTOMER']::"ReleaseSecondPersonReason"[]
                     ELSE coalesce(company_conditions, ARRAY[]::"ReleaseSecondPersonReason"[]) || coalesce(tenant_conditions, ARRAY[]::"ReleaseSecondPersonReason"[]) END;
  -- owr-ov-d (BLOCKS D9): a release from an inspection that did not pass always needs a second person.
  IF unpassed OR ('OVERRIDE' = ANY (conditions) AND inspection.status IS NOT NULL AND inspection."overrideReason" IS NOT NULL) THEN
    reasons := reasons || 'OVERRIDE'::"ReleaseSecondPersonReason";
  END IF;
  IF 'CUSTOMER' = ANY (conditions) AND cell."partyId" IS NOT NULL
     AND cell."partyId" = ANY (coalesce(company_parties, ARRAY[]::uuid[]) || coalesce(tenant_parties, ARRAY[]::uuid[])) THEN
    reasons := reasons || 'CUSTOMER'::"ReleaseSecondPersonReason";
  END IF;
  IF coalesce(company_rule, tenant_rule, 'WHEN_REQUIRED') = 'ALWAYS' THEN
    reasons := reasons || 'ALWAYS'::"ReleaseSecondPersonReason";
  END IF;
  NEW."secondPersonReasons" := reasons;
  -- Then the release is the second signature: the releaser is not the inspector who signed the result (the same worker,
  -- the same user, or, read only by the office, a worker linked to the other's user).
  IF cardinality(reasons) > 0 AND inspection.status IS NOT NULL THEN
    same_person := (NEW."releasedByWorkerId" IS NOT NULL AND NEW."releasedByWorkerId" = inspection."inspectorWorkerId")
                OR (NEW."releasedById" IS NOT NULL AND NEW."releasedById" = inspection."inspectorUserId");
    IF NOT same_person AND current_user <> 'factory_floor_runtime' THEN
      same_person := EXISTS (SELECT 1 FROM "Worker" w
                              WHERE w."tenantId" = NEW."tenantId"
                                AND ((w."id" = inspection."inspectorWorkerId" AND w."userId" = NEW."releasedById")
                                     OR (w."id" = NEW."releasedByWorkerId" AND w."userId" = inspection."inspectorUserId")));
    END IF;
    IF same_person THEN
      RAISE EXCEPTION 'quality: release % needs a second person (%): the inspector who signed inspection % does not release it alone (four eyes, Owner answer Q1)', NEW."id", array_to_string(reasons, ', '), NEW."inspectionId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT s."ppeCategory"::text INTO category FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = style_id;
  IF FOUND AND category <> 'NOT_PPE' THEN
    SELECT coalesce(co."timezone", 'Europe/Rome') INTO zone FROM "Company" co WHERE co."tenantId" = NEW."tenantId" AND co."id" = NEW."companyId";
    release_day := (NEW."releasedAt" AT TIME ZONE coalesce(zone, 'Europe/Rome'))::date;
    IF cardinality(NEW."certificateIds") = 0 THEN
      RAISE EXCEPTION 'quality: style % is PPE (%); release % names the certificates that cover it (the certificate gate, Reg. 2016/425)', style_id, category, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT x."id" INTO stale FROM unnest(NEW."certificateIds") AS x("id")
     WHERE NOT EXISTS (SELECT 1 FROM "Certificate" ce
                        WHERE ce."tenantId" = NEW."tenantId" AND ce."id" = x."id" AND ce."status" = 'VALID'
                          AND release_day BETWEEN ce."validFrom" AND ce."validTo")
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'quality: certificate % is not VALID on %; release % names only certificates valid that day', stale, release_day, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF cell."quantity" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "CertificateCoverage" v
                        WHERE v."tenantId" = NEW."tenantId" AND v."certificateId" = ANY (NEW."certificateIds") AND v."styleId" = style_id
                          AND v."status" = 'ACTIVE'
                          AND (cardinality(v."colourwayIds") = 0 OR cell."colourwayId" = ANY (v."colourwayIds"))
                          AND (cardinality(v."sizes") = 0 OR cell."size" = ANY (v."sizes"))
                          AND (cell."measurementProfileId" IS NULL OR v."allowsMadeToMeasure")) THEN
      RAISE EXCEPTION 'quality: no certificate named by release % covers style % in colourway % and size % (the certificate gate, A1 §2.5)', NEW."id", style_id, cell."colourwayId", cell."size"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
