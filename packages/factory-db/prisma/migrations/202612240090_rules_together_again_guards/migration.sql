-- Written by hand (Prisma does not model triggers). No table, column, index, grant or policy changes. It stands after every guards folder it
-- names: a folder with a lower number can run later on a database that has the step before, so the last text of each function that two parts
-- write is here, whole; the triggers stay.
--
--   factory_agreed_price_guard   …_order_and_price_rules_together_guards (the price agreed before counts while a new one waits; a customer's yes
--                                that waits some seconds) AND …_agreed_price_yes_and_standing_guards (that price is the one that was agreed,
--                                with who and when)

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
