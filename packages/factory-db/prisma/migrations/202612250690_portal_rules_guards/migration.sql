-- Written by hand. ADDITIVE: no table, column, index, grant or policy changes.
--
-- The last text of the rules of the customer's own pages, whole. It runs after every folder that writes the same functions, on a new database
-- and on one that is updated, so both hold the same.
--
--   factory_agreed_price_guard          the price agreed before counts while a new one waits, a customer's yes waits some seconds, and that price
--                                       is the one that was agreed, with who and when (all rules of the folders before, in one text)
--   factory_approval_answer_hold_guard  word for word as in …_portal_answer_ends_guards, and: an update that changes nothing of an answer that
--                                       waited is no change, as with every other record. Its trigger comes AFTER the row, as the agreed prices'
--                                       does: the wall between two companies speaks first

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

CREATE OR REPLACE FUNCTION "factory_approval_answer_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ending CONSTANT text[] := ARRAY['state', 'endedAt', 'endedById', 'answer', 'signedAs', 'ipHash', 'userAgent', 'version', 'updatedAt'];
  request record;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals: the kept answer % is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."state" <> 'WAITING' THEN
      RAISE EXCEPTION 'approvals: the kept answer % is %; it never changes again', OLD."id", OLD."state"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."state" = 'WAITING' OR (to_jsonb(NEW) - ending) IS DISTINCT FROM (to_jsonb(OLD) - ending) OR NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'approvals: the kept answer % only ends (given, taken back or refused); nothing else of it changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its words and its evidence: the request keeps them when it was given; nobody keeps them when it was not.
    IF NEW."answer" IS NOT NULL OR NEW."ipHash" IS NOT NULL OR NEW."userAgent" IS NOT NULL OR NEW."signedAs" <> '—' THEN
      RAISE EXCEPTION 'approvals: the kept answer % ends without its words, its name and its evidence', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."state" = 'TAKEN_BACK') <> (NEW."endedById" IS NOT NULL)
       OR (NEW."endedById" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."endedById" AND u."audience"::text = 'PARTNER' AND u."partyId" = NEW."partyId")) THEN
      RAISE EXCEPTION 'approvals: the kept answer % is taken back by a person of its own customer, and only then it names who', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."endedById" IS NOT NULL OR NEW."state" <> 'WAITING' OR NEW."version" <> 1 THEN
    RAISE EXCEPTION 'approvals: a kept answer starts WAITING at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."companyId", r."status"::text AS status INTO request
    FROM "ApprovalRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."partyId" = NEW."partyId" AND r."id" = NEW."requestId";
  IF FOUND AND (request."companyId" <> NEW."companyId" OR request.status <> 'OPEN') THEN
    RAISE EXCEPTION 'approvals: the kept answer % is of an OPEN request, at its own company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT u."audience"::text AS audience, u."partyId" INTO person FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."heldById";
  IF FOUND AND (person.audience <> 'PARTNER' OR person."partyId" IS DISTINCT FROM NEW."partyId") THEN
    RAISE EXCEPTION 'approvals: the kept answer % is given by a person of the request''s own customer', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "ApprovalAnswerHold_guard" ON "ApprovalAnswerHold";
CREATE TRIGGER "ApprovalAnswerHold_guard" AFTER INSERT OR UPDATE OR DELETE ON "ApprovalAnswerHold"
  FOR EACH ROW EXECUTE FUNCTION "factory_approval_answer_hold_guard"();
