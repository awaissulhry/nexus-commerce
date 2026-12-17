-- Written by hand (Prisma does not model functions); the column as Prisma writes it. No table, no policy changes (the policies folder after
-- this one lets the partner role read the column: the customer's order leaves such a line out of its totals too).
--
-- Owner round 2026-12-17, session 2, PR 3 (R6 "nothing is ever deleted"; the lead's check of the totals). Before R6 a change of the order
-- DELETED a line it left out, so the line was in no total and no count. Now the line stays, marked, and still counts nowhere.
--
--   SalesOrderLine.takenOut            the mark (false for every line there is; "Close line" never sets it)
--   factory_sales_order_line_guard     REDEFINED whole from 202612032078_owr_s4_ov4c_price_to_follow: a marked line is closed short whole at
--                                      net and VAT 0; the mark changes with the closed-short columns; putting the line back on a
--                                      PARTLY_SHIPPED order ("Reopen lines") may write its net and VAT again

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "takenOut" BOOLEAN NOT NULL DEFAULT false;

-- SalesOrderLine: REDEFINED from 202612032078_owr_s4_ov4c_price_to_follow.
CREATE OR REPLACE FUNCTION "factory_sales_order_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  short CONSTANT text[] := ARRAY['closedShortQuantity', 'closedShortAt', 'closedShortById', 'closeShortReason', 'closedShortReasonCode', 'takenOut', 'version', 'updatedAt'];
  -- W2b-6 (wave 45/57): a FEE line's credit against the bulk order changes whatever its order's state.
  credit CONSTANT text[] := ARRAY['feeCreditOrderId', 'feeCreditedAt', 'version', 'updatedAt'];
  -- s2-lines-tabs: a line taken out by a change of the order, put back (its money of before comes back with it).
  back CONSTANT text[] := short || ARRAY['netAmount', 'vatAmount'];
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
