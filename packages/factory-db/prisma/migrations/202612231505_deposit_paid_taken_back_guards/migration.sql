-- A deposit said paid by mistake is asked for again (hand-written). Two functions of earlier hand-written migrations, each its whole body
-- (their triggers stay as they are), and one rule at the end of the transaction:
--
--   factory_deposit_request_guard         (…_sales_guards) PAID → OPEN: only what the payment wrote goes; not while a deposit invoice of it
--                                         stands (a draft, or one issued and not credited whole)
--   factory_sales_order_milestone_guard   (…_sales_advance_invoice_guards) PAID → OPEN: a step paid with that deposit, once the deposit is
--                                         no longer PAID
--   DepositRequest_reopened_short         at commit: a deposit asked for again has less money on it than it asks

CREATE OR REPLACE FUNCTION "factory_deposit_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A deposit said paid by mistake is asked for again: only what the payment wrote goes.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidAt', 'version', 'updatedAt'];
  reopened boolean := false;
  state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: deposit request % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."quoteVersionId" IS NOT NULL THEN
      SELECT v."status"::text INTO state FROM "QuoteVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."quoteVersionId";
      IF FOUND AND state <> 'ACCEPTED' THEN
        RAISE EXCEPTION 'sales: deposit request % is for quote version %, which is %, not ACCEPTED', NEW."id", NEW."quoteVersionId", state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    reopened := OLD."status" = 'PAID' AND NEW."status" = 'OPEN';
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END)
       IS DISTINCT FROM (to_jsonb(OLD) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END) THEN
      RAISE EXCEPTION 'sales: deposit request % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - (kept || ARRAY['status', 'paidAt', 'statusNote', 'dueDate', 'orderId', 'version', 'updatedAt']))
       IS DISTINCT FROM
       (to_jsonb(OLD) - (kept || ARRAY['status', 'paidAt', 'statusNote', 'dueDate', 'orderId', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'sales: the amount, currency, kind, fiscal decision, party and version of deposit request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."orderId" IS NOT NULL AND NEW."orderId" IS DISTINCT FROM OLD."orderId" THEN
      RAISE EXCEPTION 'sales: the order of deposit request % is named once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT reopened AND NOT (OLD."status" = 'OPEN' AND NEW."status" IN ('PAID', 'WAIVED', 'CANCELLED')) THEN
      RAISE EXCEPTION 'sales: deposit request % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its deposit invoice stands (a draft, or one issued and not credited whole): the money it says stays on the deposit.
    IF reopened AND EXISTS (
         SELECT 1 FROM "Invoice" i
          WHERE i."tenantId" = NEW."tenantId" AND i."depositRequestId" = NEW."id" AND i."docType" = 'TD02' AND i."status" <> 'REJECTED'
            AND (i."status" = 'DRAFT' OR "factory_invoice_credited"(i."tenantId", i."id", NULL) < i."grossTotal")) THEN
      RAISE EXCEPTION 'sales: deposit request % has a deposit invoice that stands; a credit note first', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'sales: the amount of deposit request % is above 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quoteVersionId" IS NULL AND NEW."orderId" IS NULL THEN
    RAISE EXCEPTION 'sales: deposit request % names its accepted quote version or its order', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'sales: deposit request % is % with the wrong payment time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_milestone_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A step paid with a deposit that is asked for again is open again with it.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidAt', 'version', 'updatedAt'];
  reopened boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: payment schedule step % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'sales: payment schedule step % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."orderId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."orderId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'sales: the order and creation of payment schedule step % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    reopened := OLD."status" = 'PAID' AND NEW."status" = 'OPEN' AND NEW."depositRequestId" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "DepositRequest" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."depositRequestId" AND d."status" = 'PAID');
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END)
       IS DISTINCT FROM (to_jsonb(OLD) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END) THEN
      RAISE EXCEPTION 'sales: payment schedule step % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."amount" <= 0 OR (NEW."sharePct" IS NOT NULL AND (NEW."sharePct" <= 0 OR NEW."sharePct" > 100)) THEN
    RAISE EXCEPTION 'sales: payment schedule step % has an amount above 0 and a share above 0 and at most 100 percent, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."depositRequestId" IS NOT NULL AND NEW."kind" NOT IN ('DEPOSIT', 'BEFORE_SHIPPING') THEN
    RAISE EXCEPTION 'sales: payment schedule step % names a deposit request but is not the DEPOSIT step or a BEFORE_SHIPPING step (an ON_DELIVERY or ON_INVOICE step falls due with the goods'' invoice)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL)
     OR (NEW."status" IN ('WAIVED', 'CANCELLED')) <> (coalesce(btrim(NEW."statusNote"), '') <> '') THEN
    RAISE EXCEPTION 'sales: payment schedule step % is % with the wrong payment time or note', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION "factory_deposit_request_reopened_short"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  placed bigint;
BEGIN
  SELECT d."status"::text INTO state FROM "DepositRequest" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."id";
  IF state = 'OPEN' THEN
    SELECT coalesce(sum(a."amount"), 0) INTO placed FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."depositRequestId" = NEW."id";
    IF placed >= NEW."amount" THEN
      RAISE EXCEPTION 'sales: deposit request % is asked for again with % of % still on it', NEW."id", placed, NEW."amount"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "DepositRequest_reopened_short" AFTER UPDATE ON "DepositRequest"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD."status" = 'PAID' AND NEW."status" = 'OPEN')
  EXECUTE FUNCTION "factory_deposit_request_reopened_short"();
