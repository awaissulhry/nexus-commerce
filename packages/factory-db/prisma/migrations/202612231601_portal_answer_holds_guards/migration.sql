-- Written by hand (Prisma does not model checks, partial indexes or triggers), after the generated …_portal_answer_holds_schema and before the
-- policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- An answer a customer can take back for some seconds (links-depth.prisma ApprovalAnswerHold). ADDITIVE: no earlier function is redefined, no
-- earlier row changes. apps/factory-api checks everything first and answers in words; these rules are the last word, for every login, the
-- owner included. Every refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.
--
--   THE BRAND WALL   stands in the reference to the request: (tenantId, partyId, requestId). Here only what a reference cannot say: the
--                    company is the request's, the person is a partner of the party.
--   A kept answer    never deleted; starts WAITING at version 1, on an OPEN request, for a minute at most, signed with a name, with words
--                    for a change or a no; ends once (GIVEN, TAKEN_BACK or REFUSED) with its time; nothing else ever changes.
--   One at a time    one WAITING answer for a request.
--
-- Two functions are REDEFINED whole, every rule not named here carried over word for word (their triggers stay as they are):
--   factory_payment_notice_guard   (…_order_workflow_guards; not redefined since) the customer takes "I paid" back while nobody answered
--                                  (OPEN → TAKEN_BACK), and an invoice it names is issued.
--   factory_agreed_price_guard     (…_owr_book_prices_guards; not redefined since) a yes that waits some seconds: of a portal person of the
--                                  customer; a new price never keeps one.

CREATE UNIQUE INDEX "ApprovalAnswerHold_one_waiting" ON "ApprovalAnswerHold" ("tenantId", "requestId") WHERE "state" = 'WAITING';

ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_words_check" CHECK (
  "decision" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
  AND ("decision" = 'APPROVED' OR btrim(coalesce("answer", '')) <> '')
  AND char_length(coalesce("answer", '')) <= 4000
  AND btrim("signedAs") <> '' AND char_length("signedAs") <= 200
  AND char_length(coalesce("userAgent", '')) <= 512
  AND "requestVersion" >= 1
);
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_time_check" CHECK (
  "finalAt" > "createdAt" AND "finalAt" <= "createdAt" + interval '1 minute'
  AND ("state" = 'WAITING') = ("endedAt" IS NULL)
  AND ("endedAt" IS NULL OR "endedAt" >= "createdAt")
);

CREATE FUNCTION "factory_approval_answer_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ending CONSTANT text[] := ARRAY['state', 'endedAt', 'version', 'updatedAt'];
  request record;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals: the kept answer % is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."state" <> 'WAITING' THEN
      RAISE EXCEPTION 'approvals: the kept answer % is %; it never changes again', OLD."id", OLD."state"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."state" = 'WAITING' OR (to_jsonb(NEW) - ending) IS DISTINCT FROM (to_jsonb(OLD) - ending) OR NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'approvals: the kept answer % only ends (given, taken back or refused); nothing else of it changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."state" <> 'WAITING' OR NEW."version" <> 1 THEN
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
CREATE TRIGGER "ApprovalAnswerHold_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ApprovalAnswerHold"
  FOR EACH ROW EXECUTE FUNCTION "factory_approval_answer_hold_guard"();

-- ---- PaymentNotice ----------------------------------------------------------------------------------------------------------------
ALTER TABLE "PaymentNotice" ADD CONSTRAINT "PaymentNotice_taken_back_check" CHECK (
  ("state"::text = 'TAKEN_BACK') = ("takenBackAt" IS NOT NULL) AND ("takenBackAt" IS NULL) = ("takenBackById" IS NULL)
);
CREATE OR REPLACE FUNCTION "factory_payment_notice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  answer CONSTANT text[] := ARRAY['state', 'answeredAt', 'answeredById', 'version', 'updatedAt'];
  taking_back CONSTANT text[] := ARRAY['state', 'takenBackAt', 'takenBackById', 'version', 'updatedAt'];
  paid_order uuid;
  proof record;
  record_known boolean;
  record_party uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'portal: payment notice % is answered, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."state"::text <> 'OPEN' THEN
      RAISE EXCEPTION 'portal: payment notice % was answered (%); it never changes again', OLD."id", OLD."state"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The customer takes it back while nobody answered: when and which of its own people, nothing else.
    IF NEW."state"::text = 'TAKEN_BACK' THEN
      IF NEW."takenBackAt" IS NULL OR NEW."takenBackById" IS NULL
         OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version")
         OR (to_jsonb(NEW) - taking_back - 'tenantId') IS DISTINCT FROM (to_jsonb(OLD) - taking_back - 'tenantId')
         OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."takenBackById" AND u."audience"::text = 'PARTNER' AND u."partyId" = NEW."partyId") THEN
        RAISE EXCEPTION 'portal: payment notice % is taken back by a person of its own customer, with when; nothing else of it changes', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END IF;
    IF NEW."state"::text NOT IN ('RECORDED', 'DISMISSED') OR NEW."answeredAt" IS NULL OR NEW."answeredById" IS NULL
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version")
       OR (to_jsonb(NEW) - answer - 'tenantId') IS DISTINCT FROM (to_jsonb(OLD) - answer - 'tenantId') THEN
      RAISE EXCEPTION 'portal: payment notice % is answered once, OPEN → RECORDED or DISMISSED, with when and who; nothing else of it changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW."state"::text <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."takenBackAt" IS NOT NULL OR NEW."takenBackById" IS NOT NULL OR NEW."version" <> 1 THEN
    RAISE EXCEPTION 'portal: a new payment notice is OPEN, unanswered, at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount" <= 0 OR NEW."currency" !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'portal: payment notice % names an amount above 0 in an ISO currency', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."depositRequestId" IS NOT NULL THEN
    SELECT d."orderId" INTO paid_order FROM "DepositRequest" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."depositRequestId";
    IF FOUND AND paid_order IS DISTINCT FROM NEW."salesOrderId" THEN
      RAISE EXCEPTION 'portal: payment notice % pays a deposit request of its own order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."milestoneId" IS NOT NULL AND has_table_privilege('"SalesOrderMilestone"', 'SELECT') THEN
    SELECT m."orderId" INTO paid_order FROM "SalesOrderMilestone" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."milestoneId";
    IF FOUND AND paid_order <> NEW."salesOrderId" THEN
      RAISE EXCEPTION 'portal: payment notice % pays a step of its own order''s payment plan', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- The reference holds the invoice's customer and company; it is issued, never a draft.
  IF NEW."invoiceId" IS NOT NULL AND EXISTS (SELECT 1 FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId" AND i."issuedAt" IS NULL) THEN
    RAISE EXCEPTION 'portal: payment notice % names an invoice that is issued', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."fileId" IS NOT NULL THEN
    SELECT f."partyId" AS party, f."recordType" AS record_type, f."recordId" AS record INTO proof
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'portal: the proof of payment notice % is a file this person can open', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT r.known, r.party INTO record_known, record_party FROM "factory_file_record_party"(NEW."tenantId", proof.record_type, proof.record) r;
    IF (proof.party IS NOT NULL AND proof.party <> NEW."partyId")
       OR (record_known AND record_party IS NOT NULL AND record_party <> NEW."partyId") THEN
      RAISE EXCEPTION 'portal: the proof of payment notice % is a file of its own customer, never another customer''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- AgreedPrice ------------------------------------------------------------------------------------------------------------------
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_yes_held_check" CHECK (
  ("yesHeldUntil" IS NULL) = ("yesHeldById" IS NULL) AND ("yesHeldUntil" IS NULL OR "state"::text = 'OFFER')
);
CREATE OR REPLACE FUNCTION "factory_agreed_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  said_yes CONSTANT text[] := ARRAY['state', 'agreedAt', 'agreedById', 'yesHeldUntil', 'yesHeldById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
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

-- ---- PortalOrderRequest -----------------------------------------------------------------------------------------------------------
-- Only a draft waits for its deletion: a sent order is taken back or withdrawn, never deleted.
ALTER TABLE "PortalOrderRequest" ADD CONSTRAINT "PortalOrderRequest_discard_check" CHECK ("discardAt" IS NULL OR "status"::text = 'DRAFT');
