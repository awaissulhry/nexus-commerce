-- Written by hand (Prisma does not model functions). No table or column changes here. ITS NUMBER IS PART OF IT: it redefines a function that
-- 202612231413_orders_first_price_guards redefines too, and has that step's words in it, so it runs after it.
--
--   SalesOrderLine  REDEFINED `factory_sales_order_line_guard` (202612181313_s2_order_line_taken_out with the first price of
--                   202612231413_orders_first_price_guards, word for word) with one more change that passes on a PARTLY_SHIPPED order: the version
--                   of the product a line is made to, while the order was never printed. Only a first piece leaves before the first print; it is
--                   made to be changed, and before this what the customer asked for could reach the rest of the order only by a new order.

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
     -- The first piece left before the rest was started (no first print yet): what the customer wants changed on it still reaches the rest.
     AND NOT (TG_OP = 'UPDATE' AND state = 'PARTLY_SHIPPED' AND (to_jsonb(NEW) - made_to) = (to_jsonb(OLD) - made_to)
              AND NOT EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = OLD."tenantId" AND p."salesOrderId" = OLD."orderId" AND p."kind"::text = 'FIRST'))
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
