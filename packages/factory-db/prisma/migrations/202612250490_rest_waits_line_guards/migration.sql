-- Written by hand (Prisma does not model functions). No table or column changes here.
--
-- An order may start in parts: a product in a colour waits behind its first piece ("Make one first") while the others were printed and started.
-- What waits still takes what the customer asked for: a new version of the product, and the way of that version. Two rules asked the ORDER
-- ("was anything of it printed?") and so refused the whole save; now they ask the LINE.
--
--   factory_rest_waits      NEW: this line's product in its colour has a first piece in its order, and no other work order of the two is out on
--                           the floor, or was (as production/one-first/store piecesWithRest reads it).
--   SalesOrderLine          REDEFINED `factory_sales_order_line_guard` (202612231490_first_piece_line_version_guards, word for word) with that
--                           one clause: on a PARTLY_SHIPPED order the version changes while no first print STANDS (one that was taken back
--                           counted before), or while this line waits.
--   SalesOrderLineRoute     REDEFINED `factory_sales_order_line_route_guard` (202612231401_orders_take_back_guards, word for word): a line that
--                           waits has no printed papers yet.

CREATE OR REPLACE FUNCTION "factory_rest_waits"(tenant uuid, line uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1
                   FROM "SalesOrderLine" l
                   JOIN "FirstPiece" f ON f."tenantId" = l."tenantId" AND f."salesOrderId" = l."orderId" AND f."state"::text <> 'TAKEN_BACK'
                   JOIN "SalesOrderLine" m ON m."tenantId" = f."tenantId" AND m."id" = f."salesOrderLineId" AND m."styleId" = l."styleId" AND m."colourwayId" = l."colourwayId"
                  WHERE l."tenantId" = tenant AND l."id" = line)
     AND NOT EXISTS (SELECT 1
                       FROM "SalesOrderLine" l
                       JOIN "SalesOrderLine" m ON m."tenantId" = l."tenantId" AND m."orderId" = l."orderId" AND m."styleId" = l."styleId" AND m."colourwayId" = l."colourwayId"
                       JOIN "WorkOrderSize" c ON c."tenantId" = m."tenantId" AND c."salesOrderLineId" = m."id"
                       JOIN "WorkOrder" w ON w."tenantId" = c."tenantId" AND w."id" = c."workOrderId" AND w."status"::text NOT IN ('DRAFT', 'CANCELLED') AND w."kind"::text <> 'REPAIR'
                      WHERE l."tenantId" = tenant AND l."id" = line
                        AND NOT EXISTS (SELECT 1 FROM "FirstPiece" f WHERE f."tenantId" = w."tenantId" AND f."workOrderId" = w."id"))
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  short CONSTANT text[] := ARRAY['closedShortQuantity', 'closedShortAt', 'closedShortById', 'closeShortReason', 'closedShortReasonCode', 'takenOut', 'version', 'updatedAt'];
  -- W2b-6 (wave 45/57): a FEE line's credit against the bulk order changes whatever its order's state.
  credit CONSTANT text[] := ARRAY['feeCreditOrderId', 'feeCreditedAt', 'version', 'updatedAt'];
  -- s2-lines-tabs: a line taken out by a change of the order, put back (its money of before comes back with it).
  back CONSTANT text[] := short || ARRAY['netAmount', 'vatAmount'];
  -- A line whose price was "to follow" gets it: the price, its money and where it came from.
  first_price CONSTANT text[] := ARRAY['priceToFollow', 'unitPrice', 'netAmount', 'vatAmount', 'vatRatePct', 'vatNature', 'priceSource', 'agreedUnitPrice', 'version', 'updatedAt'];
  -- The version of the product the line is made to.
  made_to CONSTANT text[] := ARRAY['styleRevisionId', 'version', 'updatedAt'];
  state text;
  part_of uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."orderId" IS DISTINCT FROM OLD."orderId" THEN
      RAISE EXCEPTION 'sales: sales order line % never moves to another order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    part_of := NEW."orderId";
    SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId" FOR SHARE;
  ELSE
    part_of := OLD."orderId";
    SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."orderId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY')
     AND NOT (TG_OP = 'UPDATE' AND state = 'PARTLY_SHIPPED' AND (to_jsonb(NEW) - short) = (to_jsonb(OLD) - short))
     AND NOT (TG_OP = 'UPDATE' AND state = 'PARTLY_SHIPPED' AND OLD."takenOut" AND NOT NEW."takenOut" AND (to_jsonb(NEW) - back) = (to_jsonb(OLD) - back))
     -- The first price, once, also after the goods left: a line "to follow" can not be invoiced before it (factory_invoice_line_guard).
     AND NOT (TG_OP = 'UPDATE' AND state IN ('PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED') AND OLD."priceToFollow" AND NOT NEW."priceToFollow" AND (to_jsonb(NEW) - first_price) = (to_jsonb(OLD) - first_price))
     -- The first piece left before the rest was started: what the customer wants changed on it still reaches the rest. Not started = no first
     -- print of the order stands, or this line still waits behind its first piece while the others were started.
     AND NOT (TG_OP = 'UPDATE' AND state = 'PARTLY_SHIPPED' AND (to_jsonb(NEW) - made_to) = (to_jsonb(OLD) - made_to)
              AND (NOT EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = OLD."tenantId" AND p."salesOrderId" = OLD."orderId" AND p."kind"::text = 'FIRST'
                                AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id"))
                   OR "factory_rest_waits"(OLD."tenantId", OLD."id")))
     AND NOT (TG_OP = 'UPDATE' AND (to_jsonb(NEW) - credit) = (to_jsonb(OLD) - credit)) THEN
    RAISE EXCEPTION 'sales: sales order % is %; its lines change only while it is CONFIRMED, IN_PRODUCTION or READY, or waits for a yes (once PARTLY_SHIPPED, a line is only closed short or reopened)', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" < 1
     OR (NEW."kind" = 'MADE_TO_MEASURE') <> (NEW."measurementProfileId" IS NOT NULL)
     OR (NEW."kind" = 'MADE_TO_MEASURE' AND NEW."quantity" <> 1) THEN
    RAISE EXCEPTION 'sales: sales order line % is a size grid of at least one piece, or one made-to-measure unit with its measurement profile', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."closedShortAt" IS NULL) <> (NEW."closedShortQuantity" IS NULL)
     OR (NEW."closedShortAt" IS NULL) <> (NEW."closedShortById" IS NULL)
     OR (NEW."closedShortAt" IS NULL) <> (coalesce(btrim(NEW."closeShortReason"), '') = '') THEN
    RAISE EXCEPTION 'sales: sales order line % is closed short with its pieces, time, who and why, or not at all', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."closedShortQuantity" IS NOT NULL AND (NEW."closedShortQuantity" < 1 OR NEW."closedShortQuantity" > NEW."quantity") THEN
    RAISE EXCEPTION 'sales: sales order line % closes short 1 to % pieces, not %', NEW."id", NEW."quantity", NEW."closedShortQuantity"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."closedShortReasonCode" IS NOT NULL
     AND (NEW."closedShortAt" IS NULL OR NEW."closedShortReasonCode" !~ '^[A-Z][A-Z0-9_]*$') THEN
    RAISE EXCEPTION 'sales: sales order line % names a closed-short reason code (upper-case letters, digits and underscores) only while it is closed short', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- s2-lines-tabs (R6): a line a change of the order took out counts in no total: closed short whole, at no money.
  IF NEW."takenOut" AND (NEW."closedShortQuantity" IS DISTINCT FROM NEW."quantity" OR NEW."netAmount" <> 0 OR NEW."vatAmount" <> 0) THEN
    RAISE EXCEPTION 'sales: sales order line % was taken out by a change of the order: it is closed short whole and its net and VAT are 0 until it is put back', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-s4-ov4c (BLOCKS A19): a line with its price to follow is priced 0 (money integrity: never overridden) …
  IF NEW."priceToFollow" AND (NEW."unitPrice" <> 0 OR NEW."netAmount" <> 0) THEN
    RAISE EXCEPTION 'sales: sales order line % has its price to follow, so its unit price and net amount are 0 until a price holder sets its price', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- … and is marked only when the office writes it new with "price to follow" and a reason (the override kit); an update only
  -- clears the mark (a price holder set its price).
  IF NEW."priceToFollow" AND (TG_OP = 'UPDATE' AND NOT OLD."priceToFollow" OR TG_OP = 'INSERT' AND NOT "factory_override_allows"('PRICE_TO_FOLLOW')) THEN
    RAISE EXCEPTION 'sales: sales order line % takes its price to follow only when the office writes it new with a reason (PRICE_TO_FOLLOW)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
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
                AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id"))
       AND NOT "factory_rest_waits"(OLD."tenantId", OLD."salesOrderLineId") THEN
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
                AND NOT EXISTS (SELECT 1 FROM "OrderPrint" b WHERE b."tenantId" = p."tenantId" AND b."takesBackId" = p."id"))
     AND NOT "factory_rest_waits"(NEW."tenantId", NEW."salesOrderLineId") THEN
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
