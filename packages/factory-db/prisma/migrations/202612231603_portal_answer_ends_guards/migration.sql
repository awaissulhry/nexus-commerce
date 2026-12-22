-- Written by hand. How an answer that waited ends (links-depth.prisma ApprovalAnswerHold), and one rule of "I paid". ADDITIVE: one new column.
--
--   ApprovalAnswerHold  an ended one names who took it back, and keeps neither its words, its name nor its evidence: a given answer has them on
--                       its request, one that was not given is nobody's to read.
--   PaymentNotice       the invoice it names must BE an issued one for the writer (it was: must not be a draft the writer sees).
--
-- Both functions are REDEFINED whole, every other rule word for word as in …_portal_answer_holds_guards; their triggers stay as they are.
-- The rows that ended before lose their words first, under the old rules' own table (no guard stands in the way: it is replaced after).

ALTER TABLE "ApprovalAnswerHold" ADD COLUMN "endedById" UUID;
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_tenantId_endedById_fkey" FOREIGN KEY ("tenantId", "endedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ApprovalAnswerHold" DROP CONSTRAINT "ApprovalAnswerHold_words_check";
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_words_check" CHECK (
  "decision" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
  AND ("state" <> 'WAITING' OR "decision" = 'APPROVED' OR btrim(coalesce("answer", '')) <> '')
  AND char_length(coalesce("answer", '')) <= 4000
  AND btrim("signedAs") <> '' AND char_length("signedAs") <= 200
  AND char_length(coalesce("userAgent", '')) <= 512
  AND "requestVersion" >= 1
);

ALTER TABLE "ApprovalAnswerHold" DISABLE TRIGGER "ApprovalAnswerHold_guard";
UPDATE "ApprovalAnswerHold" SET "answer" = NULL, "ipHash" = NULL, "userAgent" = NULL, "signedAs" = '—' WHERE "state" <> 'WAITING';
ALTER TABLE "ApprovalAnswerHold" ENABLE TRIGGER "ApprovalAnswerHold_guard";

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
  -- The reference holds the invoice's customer and company; it is issued: the writer finds it as an issued one, else it is refused (a draft
  -- the writer cannot see is refused too).
  IF NEW."invoiceId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId" AND i."issuedAt" IS NOT NULL) THEN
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
