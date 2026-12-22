-- An agreed price keeps counting while a new one waits for the customer's yes (hand-written). Two functions of
-- …_owr_book_prices_guards, each its whole body; their triggers stay as they are.
--
--   factory_agreed_price_guard       the price agreed before (what, when, who): all three or none, only while the price is an OFFER; the
--                                    customer's yes clears it
--   factory_agreed_price_ask_guard   the office takes its own answer back: DONE → OPEN, unanswered; what was asked never changes

CREATE OR REPLACE FUNCTION "factory_agreed_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  said_yes CONSTANT text[] := ARRAY['state', 'agreedAt', 'agreedById', 'version', 'updatedAt', 'standingPrice', 'standingAgreedAt', 'standingAgreedById'];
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
    IF partner THEN
      IF (to_jsonb(NEW) - said_yes) IS DISTINCT FROM (to_jsonb(OLD) - said_yes) OR OLD."state"::text <> 'OFFER' OR NEW."state"::text <> 'AGREED'
         OR NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."agreedById") THEN
        RAISE EXCEPTION 'agreed prices: the customer only says yes to an offer (price %), with its own person and time', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END IF;
    IF NEW."unitPrice" <> OLD."unitPrice"
       AND (NEW."offeredAt" <= OLD."offeredAt" OR (NEW."state"::text = 'AGREED' AND NEW."agreedAt" IS NOT DISTINCT FROM OLD."agreedAt")) THEN
      RAISE EXCEPTION 'agreed prices: a new price % is a new offer (a later offer time), agreed again only with a new time', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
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

CREATE OR REPLACE FUNCTION "factory_agreed_price_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  answered CONSTANT text[] := ARRAY['state', 'answeredAt', 'answeredById', 'version', 'updatedAt'];
  taken_back boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."state"::text <> 'OPEN' THEN
      RAISE EXCEPTION 'agreed prices: a new price ask is OPEN at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."askedById") THEN
      RAISE EXCEPTION 'agreed prices: price ask % is asked by a portal person of its customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."materialValueId" IS NOT NULL AND NOT "factory_style_offers_material"(NEW."tenantId", NEW."styleId", NEW."materialValueId", NEW."partyId") THEN
      RAISE EXCEPTION 'agreed prices: price ask % names a leather its product offers', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  -- The office takes its own answer back: the ask waits again, unanswered.
  taken_back := NOT partner AND OLD."state"::text = 'DONE' AND NEW."state"::text = 'OPEN' AND NEW."answeredAt" IS NULL AND NEW."answeredById" IS NULL;
  IF (to_jsonb(NEW) - answered) IS DISTINCT FROM (to_jsonb(OLD) - answered)
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") OR (OLD."state"::text <> 'OPEN' AND NOT taken_back) THEN
    RAISE EXCEPTION 'agreed prices: price ask % keeps what was asked; only an OPEN ask is answered or withdrawn, once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF partner THEN
    IF NEW."state"::text <> 'WITHDRAWN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL THEN
      RAISE EXCEPTION 'agreed prices: the customer only withdraws its price ask %', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF taken_back THEN
    RETURN NULL;
  ELSIF NEW."state"::text <> 'DONE'
     OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."answeredById" AND u."audience"::text = 'OFFICE') THEN
    RAISE EXCEPTION 'agreed prices: the factory answers price ask % (DONE, by an office person); only the customer withdraws it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
