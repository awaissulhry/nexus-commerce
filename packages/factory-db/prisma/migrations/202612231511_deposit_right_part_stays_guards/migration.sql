-- A wrong second part of a deposit goes back although the right first part has its invoice (hand-written). Two functions of
-- …_deposit_reopened_guards, each its whole body; their triggers stay as they are.
--
--   factory_deposit_request_guard             PAID → OPEN: only a draft of its deposit invoice stops it at once
--   factory_deposit_request_reopened_short    at commit: less money on it than it asks, and never less than its issued deposit invoices say
--                                             (their credit notes taken off)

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
    -- A draft of its deposit invoice stands: it is deleted or issued first. (What is issued is weighed at the end of the transaction.)
    IF reopened AND EXISTS (
         SELECT 1 FROM "Invoice" i
          WHERE i."tenantId" = NEW."tenantId" AND i."depositRequestId" = NEW."id" AND i."docType" = 'TD02' AND i."status" = 'DRAFT') THEN
      RAISE EXCEPTION 'sales: deposit request % has a draft of its deposit invoice; issue or delete it first', NEW."id"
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

CREATE OR REPLACE FUNCTION "factory_deposit_request_reopened_short"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  placed bigint;
  invoiced bigint;
BEGIN
  SELECT d."status"::text INTO state FROM "DepositRequest" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."id";
  IF state = 'OPEN' THEN
    SELECT coalesce(sum(a."amount"), 0) INTO placed FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."depositRequestId" = NEW."id";
    IF placed >= NEW."amount" THEN
      RAISE EXCEPTION 'sales: deposit request % is asked for again with % of % still on it', NEW."id", placed, NEW."amount"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(i."grossTotal" - "factory_invoice_credited"(i."tenantId", i."id", NULL)), 0) INTO invoiced FROM "Invoice" i
     WHERE i."tenantId" = NEW."tenantId" AND i."depositRequestId" = NEW."id" AND i."docType" = 'TD02' AND i."status" NOT IN ('DRAFT', 'REJECTED');
    IF placed < invoiced THEN
      RAISE EXCEPTION 'sales: deposit request % keeps % and its deposit invoices say %; a credit note first', NEW."id", placed, invoiced
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
