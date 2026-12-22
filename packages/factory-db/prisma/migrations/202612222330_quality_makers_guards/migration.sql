-- Written by hand (Prisma does not model functions), after 202612221601_quality_check_once_guards. When the migrations are renumbered,
-- keep this file as it is under its new timestamp.
--
-- Who worked on the garments of a work order: ONE answer for the database and for apps/factory-api (modules/quality/final/store.ts
-- makersOf reads the same function). ADDITIVE and only stricter: everybody who was a maker stays one. Every refusal stays a
-- check_violation (SQLSTATE 23514) of the functions that ask (factory_quality_check_not_maker, unchanged).
--
-- NEW here:
--   factory_quality_makers              one row per person who worked on them ("madeBy" a worker, "madeByUser" an office user); a row
--                                       with neither: somebody did whom the records do not name. A person is one by
--                                         a cut log;
--                                         a report, a correction or a part-count (PARTIAL: somebody else went on) of a step that works ON
--                                           the garment — its own worker, and every member of the team named on it;
--                                         "Done" again at such a step on a basket that had come back: that Done writes no second report, it
--                                           moves the basket on, so the move names who mended it;
--                                         a basket made (bundled) by hand — not one the office printed.
--                                       Nobody is named when such a record names nobody (the site records stations; the office moved a
--                                       mended basket on), and when a hand moved a basket over a step of making that nobody reported
--                                       in that round. A basket moved back by mistake was not worked on: nothing is asked of it.
--   factory_quality_route_step_seq      where a step stands on ONE basket's own route (its route edits: skipped, put back, added before
--                                       the last step); null: the basket does not pass it.
--
-- REDEFINED here, each from its newest body (202612221601_quality_check_once_guards), to read factory_quality_makers:
--   factory_quality_worker_made, factory_quality_makers_unnamed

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
    SELECT o."id" FROM "WorkOrderOperation" o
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
    -- Each step of making a hand took the basket on from, or over; "began": when the basket last came back to it or before it.
    SELECT v."id", v."bundleId", v."kind", v."workerId", v."serverTime", m."id" AS "stepId", v."fromOperationId" = m."id" AS "own",
           (SELECT max(r."serverTime") FROM returns r WHERE r."bundleId" = v."bundleId" AND r."serverTime" < v."serverTime"
               AND r."toSeq" <= "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id")) AS "began"
      FROM moves v JOIN making m
        ON "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id") >= v."fromSeq"
       AND "factory_quality_route_step_seq"(tenant, work_order, v."bundleId", m."id") < v."toSeq"
     WHERE v."kind" IN ('FORWARD', 'TAKEN_HERE')
  )
  SELECT c."workerId", NULL::uuid FROM "CutLog" c WHERE c."tenantId" = tenant AND c."workOrderId" = work_order AND c."reversalOfId" IS NULL
  UNION
  SELECT s."workerId", NULL::uuid FROM scans s
  UNION
  SELECT t."workerId", NULL::uuid FROM scans s JOIN "OperationScanMember" t ON t."tenantId" = tenant AND t."siteId" = s."siteId" AND t."scanId" = s."id"
  UNION
  -- Nobody reported that work since: "Done" again of a mended basket is the move itself, so it names who mended it; any other hand names
  -- nobody who did it — until somebody's Done says so later.
  SELECT CASE WHEN p."kind" = 'FORWARD' AND p."own" AND p."began" IS NOT NULL THEN p."workerId" END, NULL::uuid FROM passed p
   WHERE NOT EXISTS (SELECT 1 FROM scans s
                      WHERE s."bundleId" = p."bundleId" AND s."workOrderOperationId" = p."stepId" AND s."kind" <> 'PARTIAL' AND (p."began" IS NULL OR s."serverTime" > p."began")
                        AND NOT EXISTS (SELECT 1 FROM "OperationScan" x WHERE x."tenantId" = tenant AND x."bundleId" = s."bundleId" AND x."correctsId" = s."id"))
     AND NOT EXISTS (SELECT 1 FROM moves l WHERE l."bundleId" = p."bundleId" AND l."kind" = 'FORWARD' AND l."fromOperationId" = p."stepId" AND l."workerId" IS NOT NULL
                      AND l."serverTime" > p."serverTime" AND p."began" IS NOT NULL)
  UNION
  SELECT CASE WHEN b."deviceId" IS NOT NULL THEN b."createdById" END, CASE WHEN b."deviceId" IS NULL THEN b."createdById" END
    FROM "Bundle" b
   WHERE b."tenantId" = tenant AND b."workOrderId" = work_order AND b."status" <> 'VOID' AND NOT b."madeAtPrint"
     AND (b."deviceId" IS NOT NULL OR b."createdById" IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION "factory_quality_worker_made"(tenant uuid, work_order uuid, worker uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "factory_quality_makers"(tenant, work_order) k WHERE k."madeBy" = worker)
      -- A basket of the office's own hand: its maker is asked for by name too, as before (a worker is never an office user's id).
      OR EXISTS (SELECT 1 FROM "factory_quality_makers"(tenant, work_order) k WHERE k."madeByUser" = worker)
$$;

CREATE OR REPLACE FUNCTION "factory_quality_makers_unnamed"(tenant uuid, work_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "factory_quality_makers"(tenant, work_order) k WHERE k."madeBy" IS NULL AND k."madeByUser" IS NULL)
$$;
