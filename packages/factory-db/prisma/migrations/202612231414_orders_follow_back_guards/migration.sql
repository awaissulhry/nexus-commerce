-- Written by hand (Prisma does not model functions). No table or column changes here.
--
-- AN ORDER FOLLOWS ITS SHIPMENTS BACK: "Undo delivered" and "Undo shipped" brought the shipment back and left the order "Delivered" for ever.
--
--   SalesOrder   REDEFINED `factory_sales_order_guard` (202612231412_orders_end_back_guards, word for word) and
--                `factory_sales_order_delivered_check` (202611140703_delivery_customs_w2b_guards, word for word) with the moves back that only
--                the follow of an undone shipment makes (it names SHIPMENT_UNDONE): DELIVERED -> SHIPPED, which clears the delivered time, and
--                SHIPPED or PARTLY_SHIPPED -> CONFIRMED when nothing of it left and no work order is on the floor. A plain update is refused as before.

CREATE OR REPLACE FUNCTION "factory_sales_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  state text;
  quote_company uuid;
  back boolean := false;
  ended CONSTANT text[] := ARRAY['status', 'cancelReason', 'closedAt', 'version', 'updatedAt'];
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
    -- Take back: a cancel, or a close, taken back by its own command, which changes the status and what the end wrote, nothing else.
    IF OLD."status" = 'CANCELLED' AND NEW."status" IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PENDING_APPROVAL') AND "factory_override_allows"('TAKE_BACK_CANCEL') THEN
      back := true;
    ELSIF OLD."status" = 'CLOSED' AND NEW."status" IN ('SHIPPED', 'DELIVERED') AND "factory_override_allows"('TAKE_BACK_CLOSE') THEN
      back := true;
    END IF;
    IF back AND (to_jsonb(NEW) - (kept || ended)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ended)) THEN
      RAISE EXCEPTION 'sales: taking the end of sales order % back changes only %', OLD."id", array_to_string(ended, ', ')
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT back AND OLD."status" IN ('CLOSED', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'sales: sales order % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT back
       AND ((NEW."status" = 'CLOSED' AND OLD."status" NOT IN ('SHIPPED', 'DELIVERED'))
            OR (NEW."status" = 'CANCELLED' AND OLD."status" NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PENDING_APPROVAL'))
            -- W2b-6 (B-W2b-372; LOG-067): DELIVERED only from SHIPPED; out of it only CLOSED.
            OR (NEW."status" = 'DELIVERED' AND OLD."status" <> 'SHIPPED')
            -- A delivery taken back (its shipment travels again) takes the order back to SHIPPED; only the follow that names it.
            OR (OLD."status" = 'DELIVERED' AND NEW."status" <> 'CLOSED' AND NOT (NEW."status" = 'SHIPPED' AND "factory_override_allows"('SHIPMENT_UNDONE')))) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Take back: the start of the work taken back before any basket was started brings the order back to CONFIRMED; only that command.
    IF NEW."status" = 'CONFIRMED' AND NOT back AND OLD."status" NOT IN ('CONFIRMED', 'PENDING_APPROVAL') AND NOT (OLD."status" = 'IN_PRODUCTION' AND "factory_override_allows"('TAKE_BACK_PRINT'))
       AND NOT (OLD."status" IN ('PARTLY_SHIPPED', 'SHIPPED') AND "factory_override_allows"('SHIPMENT_UNDONE')) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-5 (B-W2b-281; SAL-205): an order waits for a yes only from its making; the yes confirms it, a no cancels it.
    -- Take back: the confirm taken back lets a CONFIRMED order (its print taken back in the same command) wait for the yes again; only the
    -- command that names TAKE_BACK_CONFIRM, never a plain update.
    IF NEW."status" <> OLD."status" AND NOT back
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

CREATE OR REPLACE FUNCTION "factory_sales_order_delivered_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delivered bigint;
  travelling bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."status", NEW."deliveredAt") IS NOT DISTINCT FROM (OLD."status", OLD."deliveredAt") THEN
    RETURN NULL;
  END IF;
  IF (NEW."status" = 'DELIVERED' AND NEW."deliveredAt" IS NULL)
     OR (NEW."deliveredAt" IS NOT NULL AND NEW."status" NOT IN ('DELIVERED', 'CLOSED')) THEN
    RAISE EXCEPTION 'sales: sales order % is % with the wrong delivered time: it has one exactly while DELIVERED, and keeps it once closed', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- A delivery taken back: the order travels again and takes a new time when it arrives.
  IF TG_OP = 'UPDATE' AND OLD."status" = 'DELIVERED' AND NEW."status" = 'SHIPPED' AND NEW."deliveredAt" IS NULL AND "factory_override_allows"('SHIPMENT_UNDONE') THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."deliveredAt" IS NOT NULL AND NEW."deliveredAt" IS DISTINCT FROM OLD."deliveredAt" THEN
    RAISE EXCEPTION 'sales: the delivered time of sales order % never changes', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."deliveredAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."deliveredAt" IS NULL) THEN
    IF TG_OP = 'INSERT' OR OLD."status" <> 'SHIPPED' OR NEW."status" <> 'DELIVERED' THEN
      RAISE EXCEPTION 'sales: sales order % takes its delivered time with the move from SHIPPED to DELIVERED', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_recall_not_future"(NEW."deliveredAt") THEN
      RAISE EXCEPTION 'sales: sales order % is delivered in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its shipments are those it is the first order of and those that carry its garments (202611190101).
    SELECT count(*) FILTER (WHERE s."status" = 'DELIVERED'), count(*) FILTER (WHERE s."status" = 'SHIPPED') INTO delivered, travelling
      FROM "Shipment" s
     WHERE s."tenantId" = NEW."tenantId"
       AND s."id" IN (SELECT x."shipment_id" FROM "factory_order_shipments"(NEW."tenantId", NEW."id") x);
    IF delivered = 0 OR travelling > 0 THEN
      RAISE EXCEPTION 'sales: sales order % is DELIVERED once a shipment of it was delivered and none still travels (% delivered, % on the way)', NEW."id", delivered, travelling
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
