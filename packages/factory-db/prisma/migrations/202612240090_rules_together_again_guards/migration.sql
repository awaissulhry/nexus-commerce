-- Functions that two folders wrote, once more and whole: a folder that has run on a database is never changed and never runs again, so what comes
-- after it stands here, the same on a new database and on one that has the folders before.
--
--   factory_deposit_request_guard   …_order_and_price_rules_together_guards (a cancel taken back asks for the same deposit; paid by mistake: asked for
--                                again) AND …_deposit_right_part_stays_guards (only a draft of its invoice stops it at once; what is issued is
--                                weighed at the end of the transaction)
--   factory_agreed_price_guard      …_order_and_price_rules_together_guards (the price agreed before counts while a new one waits; a customer's yes
--                                that waits some seconds) AND …_agreed_price_yes_and_standing_guards (that price is the one that was agreed,
--                                with who and when)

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

CREATE OR REPLACE FUNCTION "factory_agreed_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  said_yes CONSTANT text[] := ARRAY['state', 'agreedAt', 'agreedById', 'standingPrice', 'standingAgreedAt', 'standingAgreedById', 'yesHeldUntil', 'yesHeldById', 'version', 'updatedAt'];
BEGIN
  -- The yes that counts while a new price waits: all of it or none, and none once the price itself is agreed.
  IF (NEW."standingPrice" IS NULL) <> (NEW."standingAgreedAt" IS NULL) OR (NEW."standingPrice" IS NULL) <> (NEW."standingAgreedById" IS NULL)
     OR (NEW."standingPrice" IS NOT NULL AND (NEW."state"::text <> 'OFFER' OR NEW."standingPrice" <= 0)) THEN
    RAISE EXCEPTION 'agreed prices: price % keeps the price agreed before (what, when, who) only while a new one waits for a yes', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."standingPrice" IS NOT NULL THEN
      RAISE EXCEPTION 'agreed prices: a new price % has none agreed before', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'agreed prices: a new agreed price is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."offeredById" AND u."audience"::text = 'OFFICE') THEN
      RAISE EXCEPTION 'agreed prices: price % is offered by an office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId" AND (s."companyId" IS NULL OR s."companyId" = NEW."companyId"))
       OR NOT "factory_style_offers_material"(NEW."tenantId", NEW."styleId", NEW."materialValueId", NEW."partyId") THEN
      RAISE EXCEPTION 'agreed prices: price % is for a product of its company that the customer may see, in a leather the product offers', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF NEW."companyId" IS DISTINCT FROM OLD."companyId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."year" IS DISTINCT FROM OLD."year"
       OR NEW."styleId" IS DISTINCT FROM OLD."styleId" OR NEW."materialValueId" IS DISTINCT FROM OLD."materialValueId" OR NEW."stepId" IS DISTINCT FROM OLD."stepId"
       OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'agreed prices: price % keeps its customer, year, product, leather, step and currency; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The price that stood before is the one both said yes to, with that yes; it is only taken over from it, carried on, or cleared.
    IF NEW."standingPrice" IS NOT NULL
       AND (NEW."standingPrice", NEW."standingAgreedAt", NEW."standingAgreedById") IS DISTINCT FROM (OLD."standingPrice", OLD."standingAgreedAt", OLD."standingAgreedById")
       AND (OLD."state"::text <> 'AGREED' OR (NEW."standingPrice", NEW."standingAgreedAt", NEW."standingAgreedById") IS DISTINCT FROM (OLD."unitPrice", OLD."agreedAt", OLD."agreedById")) THEN
      RAISE EXCEPTION 'agreed prices: the price that stood before price % is the one that was agreed, with who and when', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF partner THEN
      IF (to_jsonb(NEW) - said_yes) IS DISTINCT FROM (to_jsonb(OLD) - said_yes) OR OLD."state"::text <> 'OFFER' OR NEW."state"::text <> 'AGREED'
         OR NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."agreedById") THEN
        RAISE EXCEPTION 'agreed prices: the customer only says yes to an offer (price %), with its own person and time', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END IF;
    IF NEW."unitPrice" <> OLD."unitPrice"
       AND (NEW."yesHeldUntil" IS NOT NULL OR NEW."offeredAt" <= OLD."offeredAt" OR (NEW."state"::text = 'AGREED' AND NEW."agreedAt" IS NOT DISTINCT FROM OLD."agreedAt")) THEN
      RAISE EXCEPTION 'agreed prices: a new price % is a new offer (a later offer time, no yes that waits), agreed again only with a new time', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- A yes that waits is of a portal person of the customer.
  IF NEW."yesHeldById" IS NOT NULL AND NEW."yesHeldById" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."yesHeldById" END)
     AND NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."yesHeldById") THEN
    RAISE EXCEPTION 'agreed prices: the yes that waits on price % is of a portal person of its customer', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."agreedById" IS NOT NULL AND NEW."agreedById" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."agreedById" END)
     AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."agreedById"
                       AND (u."audience"::text = 'OFFICE' OR (u."audience"::text = 'PARTNER' AND u."partyId" = NEW."partyId"))) THEN
    RAISE EXCEPTION 'agreed prices: price % is agreed by a portal person of its customer or an office person', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
