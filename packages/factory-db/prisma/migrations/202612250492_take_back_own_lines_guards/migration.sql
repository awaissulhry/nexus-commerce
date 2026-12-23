-- Written by hand (Prisma does not model functions). No table or column changes here.
--
--   OrderPrint   REDEFINED `factory_order_print_check` (202612250491_take_back_one_print_guards, word for word) with one more line that does not
--                stop a take-back: one this print did not start, also when no other print stands (it waited behind its first piece, and
--                somebody released its work by hand since).

CREATE OR REPLACE FUNCTION "factory_order_print_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_company uuid;
  taken_kind text;
  taken_order uuid;
BEGIN
  IF (NEW."kind"::text = 'AGAIN') = (NEW."reason" IS NULL) THEN
    RAISE EXCEPTION 'production: print % of an order gives a reason exactly when it prints AGAIN (a first print gives none)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."reason" IS NOT DISTINCT FROM 'SMALL_CHANGE' AND btrim(coalesce(NEW."note", '')) = '')
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 2000)) THEN
    RAISE EXCEPTION 'production: print % for a small change says what changed in words (1 to 2000 characters, not blank)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."pages"::jsonb) IS DISTINCT FROM 'array' OR jsonb_typeof(NEW."cards"::jsonb) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'production: print % names its pages and its basket cards as lists', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT o."companyId" INTO order_company FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId";
  IF FOUND AND order_company <> NEW."companyId" THEN
    RAISE EXCEPTION 'production: print % is of its order''s company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Take back: a TAKEN_BACK row names the first print it takes back (a FIRST one of the same order; once: the unique key); no other print does.
  IF (NEW."kind"::text = 'TAKEN_BACK') <> (NEW."takesBackId" IS NOT NULL) THEN
    RAISE EXCEPTION 'production: print % names the print it takes back exactly when it takes one back', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."takesBackId" IS NOT NULL THEN
    SELECT p."kind"::text, p."salesOrderId" INTO taken_kind, taken_order FROM "OrderPrint" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."takesBackId";
    IF FOUND AND (taken_kind <> 'FIRST' OR taken_order <> NEW."salesOrderId") THEN
      RAISE EXCEPTION 'production: print % takes back the first print of its own order, never another print', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The work it started: none of its baskets was scanned, moved or cut, and nothing of its work orders was given out.
    IF EXISTS (SELECT 1
                 FROM "WorkOrderSize" c
                 JOIN "SalesOrderLine" l ON l."tenantId" = c."tenantId" AND l."id" = c."salesOrderLineId" AND l."orderId" = NEW."salesOrderId"
                 JOIN "Bundle" u ON u."tenantId" = c."tenantId" AND u."workOrderId" = c."workOrderId" AND u."madeAtPrint"
                WHERE c."tenantId" = NEW."tenantId"
                  -- A first piece is no part of a print.
                  AND NOT EXISTS (SELECT 1 FROM "FirstPiece" f WHERE f."tenantId" = c."tenantId" AND f."workOrderId" = c."workOrderId")
                  -- Nor is a line it did not start: each print keeps the structure of its own lines (one from before that kept none: the whole order).
                  AND (NOT EXISTS (SELECT 1 FROM "OrderLineStructureKept" k WHERE k."tenantId" = NEW."tenantId" AND k."printId" = NEW."takesBackId")
                       OR EXISTS (SELECT 1 FROM "OrderLineStructureKept" k WHERE k."tenantId" = NEW."tenantId" AND k."printId" = NEW."takesBackId" AND k."salesOrderLineId" = l."id"))
                  -- Nor is a line that another first print started, one that stands: an order that started in parts.
                  AND NOT EXISTS (SELECT 1
                                    FROM "OrderPrint" p, jsonb_array_elements(p."pages"::jsonb) AS e(page)
                                   WHERE p."tenantId" = NEW."tenantId" AND p."salesOrderId" = NEW."salesOrderId" AND p."kind"::text = 'FIRST' AND p."id" <> NEW."takesBackId"
                                     AND e.page ->> 'salesOrderLineId' = l."id"::text
                                     AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id"))
                  AND (u."status"::text = 'ACTIVE'
                       OR EXISTS (SELECT 1 FROM "OperationScan" s WHERE s."tenantId" = u."tenantId" AND s."bundleId" = u."id"))) THEN
      RAISE EXCEPTION 'production: the start of order % cannot be taken back: a basket of it is on the floor', NEW."salesOrderId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
