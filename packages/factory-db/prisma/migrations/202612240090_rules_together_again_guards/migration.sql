-- Functions that two folders wrote, once more and whole: a folder that has run on a database is never changed and never runs again, so what comes
-- after it stands here, the same on a new database and on one that has the folders before.
--
--   factory_deposit_request_guard   …_order_and_price_rules_together_guards (a cancel taken back asks for the same deposit; paid by mistake: asked for
--                                again) AND …_deposit_right_part_stays_guards (only a draft of its invoice stops it at once; what is issued is
--                                weighed at the end of the transaction)

CREATE OR REPLACE FUNCTION "factory_deposit_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A deposit said paid by mistake is asked for again: only what the payment wrote goes.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidAt', 'version', 'updatedAt'];
  reopened boolean := false;
  state text;
  back boolean := false;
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
    -- Take back: a cancel taken back asks for the same deposit again, with its amount and its day.
    back := OLD."status" = 'CANCELLED' AND NEW."status" = 'OPEN' AND "factory_override_allows"('TAKE_BACK_CANCEL')
            AND (to_jsonb(NEW) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt']));
    reopened := OLD."status" = 'PAID' AND NEW."status" = 'OPEN';
    IF NOT back AND OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END)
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
    IF NEW."status" <> OLD."status" AND NOT back AND NOT reopened AND NOT (OLD."status" = 'OPEN' AND NEW."status" IN ('PAID', 'WAIVED', 'CANCELLED')) THEN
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
