-- Written by hand (Prisma does not model functions). No table or column changes here: 202612231400_orders_take_back_schema has them.
--
-- TAKING BACK a confirm, and the start of the work (print and start), while nobody has begun:
--
--   SalesOrder              REDEFINED `factory_sales_order_guard` (…_delivery_customs_w2b_guards, word for word) with two moves that a plain
--                           update is still refused: CONFIRMED -> PENDING_APPROVAL only while the command names TAKE_BACK_CONFIRM, and
--                           IN_PRODUCTION -> CONFIRMED only while it names TAKE_BACK_PRINT ("factory_override_allows"). Any other move back to
--                           CONFIRMED is refused too (before, only the API refused it).
--   OrderPrint              stays append-only: a print is taken back by a NEW row, TAKEN_BACK, that names it. REDEFINED
--                           `factory_order_print_check` (…_order_workflow_guards) with its rules: only a FIRST print of the same order, once, and
--                           only when no basket of the print is active or was ever scanned (they are voided before the row is written).
--   OrderLineStructureKept  stays append-only: kept once for each print. A row kept before this step names no print (nobody changes a ledger
--                           row): it belongs to its order's only first print, as long as none was taken back. REDEFINED
--                           `factory_order_line_structure_kept_check` (…_order_structures_guards) with the print's rule.
--   SalesOrderLineRoute     REDEFINED `factory_sales_order_line_route_guard` (…_owr_s4_eb_overrides_guards, word for word): "printed" means a
--                           first print that stands.

CREATE OR REPLACE FUNCTION "factory_sales_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  state text;
  quote_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: sales order % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."quoteVersionId" IS NOT NULL THEN
      SELECT v."status"::text, q."companyId" INTO state, quote_company
        FROM "QuoteVersion" v JOIN "Quote" q ON q."tenantId" = v."tenantId" AND q."id" = v."quoteId"
        WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."quoteVersionId";
      IF FOUND AND (state <> 'ACCEPTED' OR quote_company <> NEW."companyId") THEN
        RAISE EXCEPTION 'sales: sales order % is made only from an ACCEPTED version of a quote of its own company (version % is %)', NEW."id", NEW."quoteVersionId", state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."number", NEW."quoteVersionId", NEW."currency", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."partyId", OLD."number", OLD."quoteVersionId", OLD."currency", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'sales: the company, party, number, quote version, currency and creation of sales order % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."originalPromiseDate" IS NOT NULL AND NEW."originalPromiseDate" IS DISTINCT FROM OLD."originalPromiseDate" THEN
      RAISE EXCEPTION 'sales: the first promised date of sales order % is set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CLOSED', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'sales: sales order % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND ((NEW."status" = 'CLOSED' AND OLD."status" NOT IN ('SHIPPED', 'DELIVERED'))
            OR (NEW."status" = 'CANCELLED' AND OLD."status" NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PENDING_APPROVAL'))
            -- W2b-6 (B-W2b-372; LOG-067): DELIVERED only from SHIPPED; out of it only CLOSED.
            OR (NEW."status" = 'DELIVERED' AND OLD."status" <> 'SHIPPED')
            OR (OLD."status" = 'DELIVERED' AND NEW."status" <> 'CLOSED')) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Take back: the start of the work taken back before any basket was started brings the order back to CONFIRMED; only that command.
    IF NEW."status" = 'CONFIRMED' AND OLD."status" NOT IN ('CONFIRMED', 'PENDING_APPROVAL') AND NOT (OLD."status" = 'IN_PRODUCTION' AND "factory_override_allows"('TAKE_BACK_PRINT')) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-5 (B-W2b-281; SAL-205): an order waits for a yes only from its making; the yes confirms it, a no cancels it.
    -- Take back: the confirm taken back lets a CONFIRMED order (its print taken back in the same command) wait for the yes again; only the
    -- command that names TAKE_BACK_CONFIRM, never a plain update.
    IF NEW."status" <> OLD."status"
       AND ((NEW."status" = 'PENDING_APPROVAL' AND NOT (OLD."status" = 'CONFIRMED' AND "factory_override_allows"('TAKE_BACK_CONFIRM')))
            OR (OLD."status" = 'PENDING_APPROVAL' AND NEW."status" NOT IN ('CONFIRMED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %: an order waits for a yes (PENDING_APPROVAL) only from its making, and leaves it CONFIRMED with the yes or CANCELLED with a no', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."status" = 'CANCELLED') <> (coalesce(btrim(NEW."cancelReason"), '') <> '') THEN
    RAISE EXCEPTION 'sales: sales order % has a cancel reason exactly when it is CANCELLED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('CLOSED', 'CANCELLED')) <> (NEW."closedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'sales: sales order % is % with the wrong closing time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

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
                  AND (u."status"::text = 'ACTIVE'
                       OR EXISTS (SELECT 1 FROM "OperationScan" s WHERE s."tenantId" = u."tenantId" AND s."bundleId" = u."id"))) THEN
      RAISE EXCEPTION 'production: the start of order % cannot be taken back: a basket of it is on the floor', NEW."salesOrderId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_order_line_structure_kept_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_order uuid;
  rule_structure uuid;
  print_order uuid;
  print_kind text;
BEGIN
  SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF FOUND AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'production: a line keeps its structure on its own order'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."keptFrom"::text = 'RULE' AND (NEW."ruleId" IS NULL OR NEW."structureId" IS NULL))
     OR (NEW."keptFrom"::text = 'ORDER' AND NEW."ruleId" IS NOT NULL)
     OR (NEW."keptFrom"::text = 'NORMAL' AND (NEW."ruleId" IS NOT NULL OR NEW."structureId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'production: a structure kept from a RULE names the rule and its structure, one by hand on the ORDER names no rule, and the NORMAL way names neither'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ruleId" IS NOT NULL THEN
    SELECT r."structureId" INTO rule_structure FROM "OrderStructureRule" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."ruleId";
    IF FOUND AND rule_structure IS DISTINCT FROM NEW."structureId" THEN
      RAISE EXCEPTION 'production: a structure kept from a rule is the structure that rule gives'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."snapshot" IS NULL OR jsonb_typeof(NEW."snapshot") <> 'object' THEN
    RAISE EXCEPTION 'production: a kept structure keeps what it was as one object { steps, teams, people }'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Take back: it is kept at a first print of its own order, one that stands.
  IF NEW."printId" IS NOT NULL THEN
    SELECT p."salesOrderId", p."kind"::text INTO print_order, print_kind FROM "OrderPrint" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."printId";
    IF FOUND AND (print_order <> NEW."salesOrderId" OR print_kind <> 'FIRST'
                  OR EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = NEW."tenantId" AND b."takesBackId" = NEW."printId")) THEN
      RAISE EXCEPTION 'production: a line keeps its structure at the standing first print of its own order'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_line_route_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  set_route boolean := true;
  set_steps boolean := true;
  line_seen boolean;
  line_order uuid;
  line_style uuid;
  line_revision uuid;
  route_seen boolean;
  route_style uuid;
  route_revision uuid;
  route_party uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."salesOrderLineId") THEN
      RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = OLD."tenantId" AND p."salesOrderId" = OLD."salesOrderId" AND p."kind" = 'FIRST'
                AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id")) THEN
      -- owr-s4-ec E23: changed after the print with a reason (then "Print again").
      IF NOT "factory_override_allows"('ROUTE_AFTER_PRINT') THEN
        RAISE EXCEPTION 'sales: the route of an order line is fixed once the order''s work papers are printed (Print and start the work)'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
  END IF;
  PERFORM 1 FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId" FOR SHARE;
  IF EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = NEW."tenantId" AND p."salesOrderId" = NEW."salesOrderId" AND p."kind" = 'FIRST'
                AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id")) THEN
    -- owr-s4-ec E23: changed after the print with a reason (then "Print again").
    IF NOT "factory_override_allows"('ROUTE_AFTER_PRINT') THEN
      RAISE EXCEPTION 'sales: the route of an order line is fixed once the order''s work papers are printed (Print and start the work)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'sales: a new route of an order line is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'sales: the order, line and creation of an order line''s route never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'sales: the version of an order line''s route goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
    set_route := NEW."styleRouteId" IS DISTINCT FROM OLD."styleRouteId";
    set_steps := NEW."exceptionSteps"::jsonb IS DISTINCT FROM OLD."exceptionSteps"::jsonb;
  END IF;

  SELECT true, l."orderId", l."styleId", l."styleRevisionId" INTO line_seen, line_order, line_style, line_revision
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF TG_OP = 'INSERT' AND line_seen AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'sales: a route is kept for a line of its own order'
      USING ERRCODE = 'check_violation';
  END IF;

  IF (NEW."styleRouteId" IS NULL) <> (NEW."pickedAt" IS NULL) OR (NEW."pickedById" IS NOT NULL AND NEW."pickedAt" IS NULL) THEN
    RAISE EXCEPTION 'sales: a route picked on an order line carries when it was picked (and by whom), and only a picked one'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."exceptionSteps" IS NULL) <> (NEW."exceptionReason" IS NULL) OR (NEW."exceptionSteps" IS NULL) <> (NEW."exceptionAt" IS NULL)
     OR (NEW."exceptionById" IS NOT NULL AND NEW."exceptionSteps" IS NULL) THEN
    RAISE EXCEPTION 'sales: "Only this order" comes with its steps, why and when (and by whom), all together or none'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."exceptionReason", 500, true) THEN
    RAISE EXCEPTION 'sales: why an order line takes its own route is said in 1 to 500 characters, not blank'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."exceptionSteps" IS NOT NULL AND set_steps THEN
    -- One test after the other (a list first, then each step by the helper): SQL does not promise the order of an OR, and a
    -- list function on a scalar raises.
    IF jsonb_typeof(NEW."exceptionSteps"::jsonb) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are a list of 1 to 50 steps, each { departmentId, minutes } with 0 to 10000 minutes or none'
        USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(NEW."exceptionSteps"::jsonb) NOT BETWEEN 1 AND 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."exceptionSteps"::jsonb) AS e(step) WHERE NOT "factory_product_routes_step_ok"(e.step)) THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are a list of 1 to 50 steps, each { departmentId, minutes } with 0 to 10000 minutes or none'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."exceptionSteps"::jsonb) AS e(step)
                 LEFT JOIN "Department" d ON d."tenantId" = NEW."tenantId" AND d."id" = (e.step ->> 'departmentId')::uuid
                WHERE d."id" IS NULL OR (d."companyId" IS NOT NULL AND d."companyId" <> NEW."companyId")) THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are departments of the order''s company or of the whole factory'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."styleRouteId" IS NOT NULL AND set_route THEN
    SELECT true, r."styleId", r."revisionId", r."partyId" INTO route_seen, route_style, route_revision, route_party
      FROM "StyleRoute" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."styleRouteId";
    IF route_seen AND line_seen THEN
      IF route_style <> line_style
         OR (line_revision IS NOT NULL AND route_revision <> line_revision)
         OR (line_revision IS NULL AND NOT EXISTS (SELECT 1 FROM "StyleRevision" v
                                                    WHERE v."tenantId" = NEW."tenantId" AND v."id" = route_revision AND v."status" = 'RELEASED')) THEN
        RAISE EXCEPTION 'sales: an order line picks a route of its own product and revision (the released revision when the line names none)'
          USING ERRCODE = 'check_violation';
      END IF;
      IF route_party IS NOT NULL AND route_party <> NEW."partyId" THEN
        RAISE EXCEPTION 'sales: an order line picks a model route or a route of its own customer, never another customer''s'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;
