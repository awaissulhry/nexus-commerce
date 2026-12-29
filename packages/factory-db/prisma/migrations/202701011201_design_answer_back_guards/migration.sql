-- Written by hand (Prisma does not model functions or checks). No table and no column changes, no row is read or written, no table is locked. When the migrations are
-- renumbered, keep this file as it is under its new timestamp: after ..._answer_proof_guards, before the policy migration.
--
-- A WRONG "TAKE BACK" CAN BE TAKEN BACK. The office can put a customer's answer back, once. About the design of an order that was final, also when it was a slip of the
-- hand: the customer had to be asked again for a yes they had given. Now the reversal of an answer about the design of an order (kind ARTWORK, on the order, on one of
-- its lines, or on the customer's order that it was made from) can go away again: its three columns to NULL together, and nothing else of the row.
--
-- REDEFINED whole, every rule not named here carried over word for word (its trigger stays as it is):
--   factory_approval_request_guard       (..._answer_proof_guards)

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
       -- And of the design of an order the reversal may be undone: the answer counts again, exactly as it was. Everything else that a reversal changed (a sample
       -- round, a swatch, a gate, a new date) was changed with it and does not come back, so nothing else is ever undone.
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED') AND OLD."reversedAt" IS NOT NULL AND NEW."reversedAt" IS NULL
                AND NEW."kind"::text = 'ARTWORK' AND NEW."recordType" IN ('SalesOrder', 'PortalOrderRequest', 'SalesOrderLine')
                AND (to_jsonb(NEW) - (kept || reversal_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || reversal_columns)))
       -- And the address and the browser of an answer go when their time is over, inside the sweep of a switched-on rule; nothing else of it.
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
                AND "factory_privacy_ops_proof_swept_ok"('ApprovalRequest', to_jsonb(OLD), to_jsonb(NEW), ARRAY['answerIpHash', 'answerUserAgent'], OLD."answeredAt", OLD."companyId")) THEN
      RAISE EXCEPTION 'links: approval request % is %; it never changes again (an answered one may be reversed, once; of the design of an order that may be undone)', OLD."id", OLD."status"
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
     -- Asked when it is written down, not each time the row is touched later: the sweep that empties its proof passes no warning.
     AND (TG_OP = 'INSERT' OR OLD."status"::text = 'OPEN')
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
