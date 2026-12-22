-- A closed order may be opened again (hand-written).
--
-- factory_sales_order_guard (…_delivery_customs_w2b_guards, the last to redefine it): its whole body, plus
--   CLOSED → DELIVERED | SHIPPED   back to where it was closed from: DELIVERED when it was delivered, else SHIPPED; only its closing goes,
--                                  nothing else of a closed order changes. A CANCELLED order stays as it is.
-- Its trigger stays.
CREATE OR REPLACE FUNCTION "factory_sales_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A closed order that is open again: only its closing goes.
  closing CONSTANT text[] := ARRAY['status', 'closedAt', 'version', 'updatedAt'];
  reopened boolean := false;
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
    reopened := OLD."status" = 'CLOSED' AND (NEW."status" = 'DELIVERED' OR (NEW."status" = 'SHIPPED' AND NEW."deliveredAt" IS NULL));
    IF OLD."status" IN ('CLOSED', 'CANCELLED') AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN closing ELSE '{}'::text[] END)
       IS DISTINCT FROM (to_jsonb(OLD) - kept - CASE WHEN reopened THEN closing ELSE '{}'::text[] END) THEN
      RAISE EXCEPTION 'sales: sales order % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND ((NEW."status" = 'CLOSED' AND OLD."status" NOT IN ('SHIPPED', 'DELIVERED'))
            OR (NEW."status" = 'CANCELLED' AND OLD."status" NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PENDING_APPROVAL'))
            -- W2b-6 (B-W2b-372; LOG-067): DELIVERED only from SHIPPED; out of it only CLOSED.
            OR (NEW."status" = 'DELIVERED' AND OLD."status" <> 'SHIPPED' AND NOT reopened)
            OR (OLD."status" = 'DELIVERED' AND NEW."status" <> 'CLOSED')) THEN
      RAISE EXCEPTION 'sales: sales order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-5 (B-W2b-281; SAL-205): an order waits for a yes only from its making; the yes confirms it, a no cancels it.
    IF NEW."status" <> OLD."status"
       AND (NEW."status" = 'PENDING_APPROVAL' OR (OLD."status" = 'PENDING_APPROVAL' AND NEW."status" NOT IN ('CONFIRMED', 'CANCELLED'))) THEN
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
