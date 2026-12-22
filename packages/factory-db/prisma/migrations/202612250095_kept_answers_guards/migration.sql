-- Written by hand (Prisma does not model functions or checks). No table and no column changes. When the migrations are renumbered, keep this
-- file as it is under its new timestamp: after ..._portal_answer_holds_guards and ..._order_price_ask_guards, before the policy migration.
--
-- THE PROOF OF AN ANSWER IS NOT KEPT FOR EVER. Three tables keep the hashed client address and the browser of a person who answered, beside the
-- name they signed with. They prove an answer that stands, for as long as the paper it decided is kept; they prove nothing of an answer that
-- was taken back.
--
--   ApprovalAnswerHold   an answer that waits some seconds: when it ends, however it ends, its address and browser go in the same act (given: the
--                        request keeps the only copy; taken back or refused: there is nothing to prove). Rows that ended before are emptied
--                        here. An erasure (GDPR art. 17) takes the name and the words of an ended one, with its erasure record.
--   ApprovalRequest      an answer that stands: answerIpHash and answerUserAgent to NULL, and nothing else of it, only inside the APPLY sweep of
--                        a switched-on ApprovalRequest rule that is written in the same transaction, counted from the answer.
--   LinkEvidence         append-only, for every login. One exception, through ONE door (factory_link_proof_emptied): ipHash and userAgent to
--                        NULL, and nothing else, only inside such a sweep of a LinkEvidence rule, counted from what was done. No row ever goes.
--
-- REDEFINED whole, every rule not named here carried over word for word (their triggers stay as they are):
--   factory_approval_answer_hold_guard   (..._portal_answer_holds_guards)
--   factory_approval_request_guard       (..._order_price_ask_guards)
--   factory_refuse_audit_change          (..._privacy_erasure_w2b_guards; it guards other ledgers too: for them nothing changes)

-- =====================================================================================================================
-- Whether an UPDATE is the retention sweep's: the two columns of the proof as they were or NULL, at least one made NULL, everything else as it
-- was; and a RetentionSweep written by this transaction, RUNNING, APPLY, ANONYMISE, of an active, switched-on rule for this record type of the
-- record's company (or of every company, when the record's company has no active rule of its own), counted from before the sweep's cut-off day
-- (its first instant, Europe/Rome). As factory_privacy_ops_mail_swept_ok for received mails.
CREATE FUNCTION "factory_privacy_ops_proof_swept_ok"(record_type text, old_row jsonb, new_row jsonb, proof text[], counts_from timestamptz, company uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  column_name text;
  emptied boolean := false;
BEGIN
  IF counts_from IS NULL OR company IS NULL OR (old_row - proof) IS DISTINCT FROM (new_row - proof) THEN
    RETURN false;
  END IF;
  FOREACH column_name IN ARRAY proof LOOP
    IF (new_row -> column_name) IS DISTINCT FROM (old_row -> column_name) THEN
      IF jsonb_typeof(new_row -> column_name) IS DISTINCT FROM 'null' THEN
        RETURN false;
      END IF;
      emptied := true;
    END IF;
  END LOOP;
  IF NOT emptied THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM "RetentionSweep" s JOIN "RetentionRule" r ON r."tenantId" = s."tenantId" AND r."id" = s."ruleId"
     WHERE s."tenantId" = (old_row ->> 'tenantId')::uuid AND s."status" = 'RUNNING' AND s."mode" = 'APPLY' AND s."thenAction" = 'ANONYMISE'
       AND r."recordType" = record_type AND r."thenAction" = 'ANONYMISE' AND r."active" AND r."applyOn"
       AND "factory_privacy_ops_written_now"(s.xmin)
       AND counts_from < (s."cutoffOn"::timestamp AT TIME ZONE 'Europe/Rome')
       AND (r."companyId" = company
            OR (r."companyId" IS NULL AND NOT EXISTS (
                  SELECT 1 FROM "RetentionRule" o
                   WHERE o."tenantId" = r."tenantId" AND o."recordType" = record_type AND o."active" AND o."companyId" = company))));
END
$$;

-- =====================================================================================================================
-- An answer that waits (..._portal_answer_holds_guards, whole) + its proof goes with its end, and an erasure takes the name and the words.
CREATE OR REPLACE FUNCTION "factory_approval_answer_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ending CONSTANT text[] := ARRAY['state', 'endedAt', 'version', 'updatedAt'];
  -- The proof of who pressed: it goes with the end of the wait.
  proof CONSTANT text[] := ARRAY['ipHash', 'userAgent'];
  request record;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals: the kept answer % is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- One that ended before this rule loses its proof later: those two columns, to nothing, and no other.
    IF OLD."state" <> 'WAITING' AND NEW."ipHash" IS NULL AND NEW."userAgent" IS NULL AND (to_jsonb(NEW) - proof) IS NOT DISTINCT FROM (to_jsonb(OLD) - proof) THEN
      RETURN NEW;
    END IF;
    -- An erasure takes the name and the words of an ended one, in the transaction of its erasure record.
    IF OLD."state" <> 'WAITING' AND "factory_privacy_ops_erasure_ok"('ApprovalAnswerHold', to_jsonb(OLD), to_jsonb(NEW), '{"signedAs": "—", "answer": "—"}'::jsonb, '{}'::text[], '{}'::text[]) THEN
      RETURN NEW;
    END IF;
    IF OLD."state" <> 'WAITING' THEN
      RAISE EXCEPTION 'approvals: the kept answer % is %; it never changes again', OLD."id", OLD."state"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."state" = 'WAITING' OR (to_jsonb(NEW) - (ending || proof)) IS DISTINCT FROM (to_jsonb(OLD) - (ending || proof)) OR NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'approvals: the kept answer % only ends (given, taken back or refused); nothing else of it changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Whoever ends it, and whatever they write: the proof goes in the same act.
    NEW."ipHash" := NULL;
    NEW."userAgent" := NULL;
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

-- The rows that ended before this rule.
UPDATE "ApprovalAnswerHold" SET "ipHash" = NULL, "userAgent" = NULL WHERE "state" <> 'WAITING' AND ("ipHash" IS NOT NULL OR "userAgent" IS NOT NULL);
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_proof_check" CHECK ("state" = 'WAITING' OR ("ipHash" IS NULL AND "userAgent" IS NULL));

-- =====================================================================================================================
-- An answer that stands (..._order_price_ask_guards, whole) + its address and browser go when their time is over.
CREATE OR REPLACE FUNCTION "factory_approval_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  answer_columns CONSTANT text[] := ARRAY['status', 'answer', 'typedName', 'markupFileId', 'answeredAt', 'answeredByUserId',
                                          'answeredViaLinkId', 'answerRequestId', 'answerIpHash', 'answerUserAgent', 'version', 'updatedAt'];
  -- B-PR-23: an answered request's reversal, written once; the kinds nobody decides for the party or reverses (the law, or
  -- the consumer's own sign-off).
  reversal_columns CONSTANT text[] := ARRAY['reversedAt', 'reversedById', 'reverseReason', 'version', 'updatedAt'];
  own_word_kinds CONSTANT text[] := ARRAY['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF', 'ORDER_PRICE'];
  -- owr-ov-a39a48 (BLOCKS A48): of those, the ones nobody ever decides for the party (the law; QHS-085). A revised order or a
  -- proof is decided for it only past the OWN_WORD warning, with a reason (the override kit).
  never_decided_kinds CONSTANT text[] := ARRAY['CONCESSION', 'SIGNATURE'];
  answered boolean;
  concession_party uuid;
  concession_status text;
  link_purpose text;
  link_type text;
  link_record uuid;
  link_revoked timestamptz;
  -- B-PR-23
  record_party uuid;
  record_company uuid;
  record_status text;
  user_audience text;
  user_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'links: approval request % is withdrawn, never deleted', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'links: a new approval request is OPEN, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF "factory_link_pay_record"(NEW."recordType") THEN
      RAISE EXCEPTION 'links: no approval is asked outside on a % (it holds pay figures)', NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'CONCESSION' THEN
      IF NEW."recordType" <> 'NcrConcession' THEN
        RAISE EXCEPTION 'links: a CONCESSION request names an NCR''s concession (record type NcrConcession), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT c."partyId", c."status"::text INTO concession_party, concession_status
        FROM "NcrConcession" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."recordId";
      IF FOUND AND (concession_party <> NEW."partyId" OR concession_status <> 'ASKED') THEN
        RAISE EXCEPTION 'links: request % asks concession % of its own customer, while the concession is ASKED', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- B-PR-23: a COUNTER_OFFER counters an OPEN change request of its own company and customer.
    IF NEW."kind" = 'COUNTER_OFFER' THEN
      IF NEW."recordType" <> 'OrderChangeRequest' THEN
        RAISE EXCEPTION 'links: a COUNTER_OFFER request names a change request (record type OrderChangeRequest), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."partyId", r."companyId", r."status"::text INTO record_party, record_company, record_status
        FROM "OrderChangeRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
      IF FOUND AND (record_party <> NEW."partyId" OR record_company <> NEW."companyId" OR record_status <> 'OPEN') THEN
        RAISE EXCEPTION 'links: request % counters change request % of its own company and customer, while it is OPEN', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- B-PR-23: a REPROMISE asks about a sales order of its own company and customer (the date stands either way).
    IF NEW."kind" = 'REPROMISE' THEN
      IF NEW."recordType" <> 'SalesOrder' THEN
        RAISE EXCEPTION 'links: a REPROMISE request names a sales order (record type SalesOrder), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT o."partyId", o."companyId" INTO record_party, record_company
        FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
      IF FOUND AND (record_party <> NEW."partyId" OR record_company <> NEW."companyId") THEN
        RAISE EXCEPTION 'links: request % asks about sales order % of its own company and customer', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- A price for one order: asked on the customer's request or on the order it became, of its own company and customer.
    IF NEW."kind"::text = 'ORDER_PRICE' THEN
      IF NEW."recordType" NOT IN ('PortalOrderRequest', 'SalesOrder') THEN
        RAISE EXCEPTION 'links: an ORDER_PRICE request names an order request or a sales order, not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."recordType" = 'SalesOrder' THEN
        SELECT o."partyId", o."companyId" INTO record_party, record_company
          FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
      ELSE
        SELECT r."partyId", r."companyId" INTO record_party, record_company
          FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
      END IF;
      IF NOT FOUND OR record_party <> NEW."partyId" OR record_company <> NEW."companyId" THEN
        RAISE EXCEPTION 'links: request % asks the price of an order of its own company and customer', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."recordType", NEW."recordId", NEW."partyId", NEW."kind", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."recordType", OLD."recordId", OLD."partyId", OLD."kind", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'links: the record, party, kind and asking of approval request % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept)
       -- B-PR-23: but an answered one may be reversed, once (its reversal columns only).
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED') AND OLD."reversedAt" IS NULL AND NEW."reversedAt" IS NOT NULL
                AND (to_jsonb(NEW) - (kept || reversal_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || reversal_columns)))
       -- And the address and the browser of an answer go when their time is over, inside the sweep of a switched-on rule; nothing else of it.
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
                AND "factory_privacy_ops_proof_swept_ok"('ApprovalRequest', to_jsonb(OLD), to_jsonb(NEW), ARRAY['answerIpHash', 'answerUserAgent'], OLD."answeredAt", OLD."companyId")) THEN
      RAISE EXCEPTION 'links: approval request % is %; it never changes again (an answered one may be reversed, once)', OLD."id", OLD."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'links: the version of approval request % goes up by one', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" = 'EXPIRED' AND OLD."status" = 'OPEN' AND now() < NEW."dueAt" THEN
      RAISE EXCEPTION 'links: approval request % is due at %; it expires only after that', OLD."id", NEW."dueAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_partner_runtime'
       AND (NEW."status" NOT IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
            OR (to_jsonb(NEW) - (kept || answer_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer_columns))) THEN
      RAISE EXCEPTION 'links: a partner session only answers its OPEN approval request (request %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW."question") = '' OR length(NEW."question") > 4000 THEN
    RAISE EXCEPTION 'links: approval request % asks its question in words, up to 4000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueAt" <= NEW."createdAt" THEN
    RAISE EXCEPTION 'links: approval request % is due after it was made', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  answered := NEW."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED');
  IF answered <> (NEW."answeredAt" IS NOT NULL)
     OR answered <> (btrim(coalesce(NEW."typedName", '')) <> '')
     OR answered <> (btrim(coalesce(NEW."answerRequestId", '')) <> '')
     -- B-PR-23: exactly one answerer of three when answered (the portal user, the link, the office person who decided for
     -- the party), none otherwise.
     OR num_nonnulls(NEW."answeredByUserId", NEW."answeredViaLinkId", NEW."decidedForPartyById") <> answered::integer
     OR (NOT answered AND (NEW."answer" IS NOT NULL OR NEW."markupFileId" IS NOT NULL OR NEW."answerIpHash" IS NOT NULL OR NEW."answerUserAgent" IS NOT NULL))
     OR (NEW."status" IN ('APPROVED_WITH_CHANGES', 'REFUSED') AND btrim(coalesce(NEW."answer", '')) = '')
     OR (answered AND NEW."answeredAt" < NEW."createdAt")
     OR length(NEW."typedName") > 200 OR length(NEW."answer") > 4000 OR length(NEW."answerRequestId") > 200 OR length(NEW."answerUserAgent") > 512 THEN
    RAISE EXCEPTION 'links: approval request % is % with the wrong answer: time, typed name, request and one answerer exactly when answered, words for a change or a refusal, nothing of an answer otherwise', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: decided for the party with why (1 to 1000), never by the person who asked it (four eyes), never on a concession or
  -- a signature (the law, QHS-085).
  IF (NEW."decidedForPartyById" IS NULL) <> (NEW."decidedForPartyReason" IS NULL)
     OR (NEW."decidedForPartyReason" IS NOT NULL AND (btrim(NEW."decidedForPartyReason") = '' OR length(NEW."decidedForPartyReason") > 1000))
     OR NEW."decidedForPartyById" = NEW."createdById"
     OR (NEW."decidedForPartyById" IS NOT NULL AND NEW."kind"::text = ANY (never_decided_kinds)) THEN
    RAISE EXCEPTION 'links: approval request % is decided for its party only by someone who did not ask it, with why (up to 1000 characters), and never on a concession or a signature', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-buildc-ns9f (no-stops § 3): the customer's own mail or PDF an answer was recorded from goes only with an answer the office
  -- recorded for the party (decidedForPartyById), never on an open request (an answered one never changes again: above).
  IF NEW."evidenceFileId" IS NOT NULL AND (NEW."decidedForPartyById" IS NULL OR NOT answered) THEN
    RAISE EXCEPTION 'links: approval request % keeps the customer''s mail or PDF only with an answer the office recorded for its party', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-a39a48 (BLOCKS A48): a revised order or a design proof is the customer's own word: the office records the answer the
  -- customer gave it (by mail, on a PDF) only when the command passed OWN_WORD with a reason (the override kit).
  IF NEW."decidedForPartyById" IS NOT NULL AND NEW."kind"::text = ANY (own_word_kinds) AND NOT (NEW."kind"::text = ANY (never_decided_kinds))
     AND NOT "factory_override_allows"('OWN_WORD') THEN
    RAISE EXCEPTION 'links: approval request % is the customer''s own word (a revised order or a proof): it is decided for its party only past the OWN_WORD warning, with a reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: reversed with when, by whom and why (1 to 1000), all or none, only once answered (not before the answer), never
  -- on a concession, a revised order, a signature or a proof.
  IF (NEW."reversedAt" IS NULL) <> (NEW."reversedById" IS NULL) OR (NEW."reversedAt" IS NULL) <> (NEW."reverseReason" IS NULL)
     OR (NEW."reverseReason" IS NOT NULL AND (btrim(NEW."reverseReason") = '' OR length(NEW."reverseReason") > 1000))
     OR (NEW."reversedAt" IS NOT NULL AND (NOT answered OR NEW."reversedAt" < NEW."answeredAt" OR NEW."kind"::text = ANY (own_word_kinds))) THEN
    RAISE EXCEPTION 'links: approval request % is reversed with when, by whom and why (up to 1000 characters), only once answered, and never on a concession, a revised order, a signature or a proof', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL)
     OR (NEW."withdrawnAt" IS NULL AND (NEW."withdrawnById" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'links: approval request % is % with the wrong withdrawal: its time exactly when WITHDRAWN', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF answered AND (TG_OP = 'INSERT' OR OLD."status" = 'OPEN') THEN
    IF NEW."answeredViaLinkId" IS NOT NULL THEN
      SELECT l."purpose"::text, l."recordType", l."recordId", l."revokedAt" INTO link_purpose, link_type, link_record, link_revoked
        FROM "OneOffLink" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."answeredViaLinkId";
      IF FOUND AND (link_purpose <> 'APPROVAL' OR link_revoked IS NOT NULL
                    OR NOT ((link_type = 'ApprovalRequest' AND link_record = NEW."id") OR (link_type = NEW."recordType" AND link_record = NEW."recordId"))) THEN
        RAISE EXCEPTION 'links: approval request % is answered through an APPROVAL link of it or of its record, not revoked', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."markupFileId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."markupFileId"
                    AND (f."recordType" <> 'ApprovalRequest' OR f."recordId" <> NEW."id")) THEN
      RAISE EXCEPTION 'links: the markup of approval request % is a file of the request (record type ApprovalRequest)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-buildc-ns9f: the customer's mail or PDF is a stored file of this request (record type ApprovalRequest), for the office
    -- only (never shared with a floor, a portal or a link when it is kept).
    IF NEW."evidenceFileId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."evidenceFileId"
                    AND (f."recordType" <> 'ApprovalRequest' OR f."recordId" <> NEW."id" OR f."status"::text <> 'AVAILABLE'
                         OR f."visibility" <> ARRAY['OFFICE']::"FileAudience"[])) THEN
      RAISE EXCEPTION 'links: the customer''s mail or PDF of approval request % is a stored file of the request, for the office only', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: the person who decides for the party is an active office person.
    IF NEW."decidedForPartyById" IS NOT NULL THEN
      SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."decidedForPartyById";
      IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
        RAISE EXCEPTION 'links: approval request % is decided for its party by an active office person', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  -- B-PR-23: the person who reverses an answer is an active office person.
  IF NEW."reversedById" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."reversedById" IS NULL) THEN
    SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."reversedById";
    IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'links: the answer of approval request % is reversed by an active office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- What was done with a link: append-only (..._privacy_erasure_w2b_guards, whole) + the two columns of the proof when their time is over.
CREATE OR REPLACE FUNCTION "factory_refuse_audit_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_LEVEL = 'ROW' AND TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'AuditLog' THEN
    IF "factory_privacy_ops_erasure_ok"('AuditLog', to_jsonb(OLD), to_jsonb(NEW), '{}'::jsonb, '{}'::text[], ARRAY['before', 'after']) THEN
      RETURN NEW;
    END IF;
  END IF;
  -- What was done with a link: its address and its browser go when their time is over, inside the sweep of a switched-on rule. Those two
  -- columns (ipHash, userAgent), to nothing, and no other; the row stays for ever.
  IF TG_OP = 'UPDATE' AND TG_LEVEL = 'ROW' AND TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'LinkEvidence' THEN
    IF "factory_privacy_ops_proof_swept_ok"('LinkEvidence', to_jsonb(OLD), to_jsonb(NEW), ARRAY['ipHash', 'userAgent'], OLD."at",
         (SELECT l."companyId" FROM "OneOffLink" l WHERE l."tenantId" = OLD."tenantId" AND l."id" = (to_jsonb(OLD) ->> 'linkId')::uuid)) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'append-only: % on "%" is refused; record a correction as a new row', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;

-- The one door: no runtime role has an UPDATE grant on LinkEvidence (scripts/factory/check-append-only.mjs), so the sweep empties its due rows
-- through this function. It writes ipHash and userAgent and nothing else, only in the caller's tenant; the row's own guard above says for each
-- row if its time is over, and one that is not refuses the whole sweep. The answer: how many rows it emptied.
CREATE FUNCTION "factory_link_proof_emptied"(evidence uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant CONSTANT uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  emptied integer;
BEGIN
  IF tenant IS NULL OR NULLIF(current_setting('factory.party_id', true), '') IS NOT NULL OR NULLIF(current_setting('factory.site_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'links: only the tenant''s own sweep empties the proof of what was done with a link'
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public."LinkEvidence" e SET "ipHash" = NULL, "userAgent" = NULL
   WHERE e."tenantId" = tenant AND e."id" = ANY(evidence) AND (e."ipHash" IS NOT NULL OR e."userAgent" IS NOT NULL);
  GET DIAGNOSTICS emptied = ROW_COUNT;
  RETURN emptied;
END
$$;
REVOKE ALL ON FUNCTION "factory_link_proof_emptied"(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_link_proof_emptied"(uuid[]) TO "factory_runtime";
