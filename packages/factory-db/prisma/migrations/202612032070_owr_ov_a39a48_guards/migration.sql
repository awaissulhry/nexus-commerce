-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-ov-a39a48 — flow A rows A39 and A48 of design/finish-audit-2026-12-03/BLOCKS.md (the plan build/notes/owr-ov-a5-a7-plan.md
-- with the lead's yes, the decisions of design/order-workflow-rest-2026-11-29/log.md 2026-12-04 12:07; the Owner 2026-12-04: "in
-- manufacturing, everything should be able to be overridden"). Four functions redefined whole from their latest bodies (their
-- triggers unchanged); only the lines marked owr-ov-a39a48 differ:
--
--   factory_sales_order_amendment_check   (…_sales_w2a_guards; not redefined since) A39, a bug: an order waiting for a yes
--                                         (PENDING_APPROVAL) is amended too — nothing of it was made or shipped, and its lines
--                                         already change meanwhile (…_followups_sales_w2b5_guards); the office lowers a quantity
--                                         to fit the credit. Its SALES_ORDER request goes STALE at the yes (the fingerprint holds
--                                         the lines) and is asked again.
--   factory_sales_line_delivery_guard     (…_sales_pricing_w2b_guards; not redefined since) A39: an order line's delivery
--                                         schedule, also while the order waits for a yes
--   factory_sales_line_option_guard       (…_sales_pricing_w2b_guards; not redefined since) A39: an order line's options, also
--                                         while the order waits for a yes
--   factory_approval_request_guard        (…_brand_asks_guards; not redefined since) A48, an override: a REVISED_ORDER or a PROOF
--                                         is decided for the party (the office records the answer the customer gave by mail or on
--                                         a PDF) only when the command passed OWN_WORD with a reason ("factory_override_allows", the
--                                         override kit 202612031600_platform_overrides_guards); a CONCESSION (QHS-085) and a
--                                         SIGNATURE (the law) never; never by the person who asked it (A49, four eyes); the
--                                         reversal of all four own-word kinds stays refused.

-- SalesOrderAmendment: REDEFINED from 202610302201_sales_w2a_guards.
CREATE OR REPLACE FUNCTION "factory_sales_order_amendment_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF NEW."revision" < 1 OR btrim(NEW."reason") = '' OR btrim(NEW."requestId") = '' THEN
    RAISE EXCEPTION 'sales: amendment % has a revision from 1, a reason and its request', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."before") IS DISTINCT FROM 'object' OR jsonb_typeof(NEW."after") IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'sales: amendment % keeps the order before and after as objects', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId" FOR SHARE;
  -- owr-ov-a39a48 (BLOCKS A39): also while it waits for a yes (nothing of it was made or shipped).
  IF FOUND AND state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY') THEN
    RAISE EXCEPTION 'sales: sales order % is %; it is amended only while CONFIRMED, IN_PRODUCTION or READY, or while it waits for a yes', NEW."orderId", state
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;


-- QuoteLineDelivery, SalesOrderLineDelivery: REDEFINED from 202611011203_sales_pricing_w2b_guards.
CREATE OR REPLACE FUNCTION "factory_sales_line_delivery_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_tenant uuid;
  row_line uuid;
  state text;
  line_kind text;
  part_of uuid;
  problem text;
  entry record;
  have integer;
  planned integer;
  deliveries integer;
  is_quote CONSTANT boolean := TG_TABLE_NAME = 'QuoteLineDelivery';
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    row_tenant := OLD."tenantId";
    row_line := OLD."lineId";
  ELSE
    row_tenant := NEW."tenantId";
    row_line := NEW."lineId";
  END IF;
  IF is_quote THEN
    SELECT v."status"::text, l."kind"::text, v."id" INTO state, line_kind, part_of
      FROM "QuoteLine" l JOIN "QuoteVersion" v ON v."tenantId" = l."tenantId" AND v."id" = l."versionId"
      WHERE l."tenantId" = row_tenant AND l."id" = row_line FOR SHARE OF v;
    IF state IS NOT NULL AND state <> 'DRAFT' THEN
      RAISE EXCEPTION 'sales pricing: quote version % is %; its delivery schedule changes only while it is DRAFT', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT o."status"::text, l."kind"::text, o."id" INTO state, line_kind, part_of
      FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."orderId"
      WHERE l."tenantId" = row_tenant AND l."id" = row_line FOR SHARE OF o;
    -- owr-ov-a39a48 (BLOCKS A39): also while the order waits for a yes.
    IF state IS NOT NULL AND state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY') THEN
      RAISE EXCEPTION 'sales pricing: sales order % is %; its delivery schedule changes only while it is CONFIRMED, IN_PRODUCTION or READY, or waits for a yes', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."lineId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."lineId", OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'sales pricing: delivery % never moves to another line', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."note", 500, true) THEN
    RAISE EXCEPTION 'sales pricing: delivery % has a note of 1 to 500 characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF line_kind IS NULL THEN
    RETURN NULL;
  END IF;
  IF line_kind = 'FEE' THEN
    RAISE EXCEPTION 'sales pricing: line % is a fee: it has no delivery schedule', row_line
      USING ERRCODE = 'check_violation';
  END IF;
  -- The line's deliveries in turns, so that two schedules written at once never bring more than the line has.
  PERFORM pg_advisory_xact_lock(hashtextextended('factory.sales-line-delivery:' || row_line::text, 0));
  IF line_kind = 'MADE_TO_MEASURE' THEN
    IF NEW."sizeQuantities" IS NOT NULL OR NEW."quantity" <> 1 THEN
      RAISE EXCEPTION 'sales pricing: delivery % of made-to-measure line % brings its one unit (no sizes)', NEW."id", row_line
        USING ERRCODE = 'check_violation';
    END IF;
    IF is_quote THEN
      SELECT count(*) INTO deliveries FROM "QuoteLineDelivery" d WHERE d."tenantId" = row_tenant AND d."lineId" = row_line;
    ELSE
      SELECT count(*) INTO deliveries FROM "SalesOrderLineDelivery" d WHERE d."tenantId" = row_tenant AND d."lineId" = row_line;
    END IF;
    IF deliveries > 1 THEN
      RAISE EXCEPTION 'sales pricing: made-to-measure line % has one delivery: its one unit', row_line
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  problem := "factory_sales_pricing_pieces_problem"(NEW."sizeQuantities", 100);
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'sales pricing: delivery % of size grid line %: %', NEW."id", row_line, problem
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quantity" <> "factory_sales_pricing_pieces_total"(NEW."sizeQuantities") THEN
    RAISE EXCEPTION 'sales pricing: delivery % brings % pieces, the sum of its sizes, not %', NEW."id", "factory_sales_pricing_pieces_total"(NEW."sizeQuantities"), NEW."quantity"
      USING ERRCODE = 'check_violation';
  END IF;
  FOR entry IN SELECT e.key AS size FROM jsonb_each(NEW."sizeQuantities") AS e LOOP
    IF is_quote THEN
      SELECT s."quantity" INTO have FROM "QuoteLineSize" s WHERE s."tenantId" = row_tenant AND s."lineId" = row_line AND s."size" = entry.size;
      SELECT coalesce(sum((d."sizeQuantities" ->> entry.size)::integer), 0) INTO planned
        FROM "QuoteLineDelivery" d WHERE d."tenantId" = row_tenant AND d."lineId" = row_line;
    ELSE
      SELECT s."quantity" INTO have FROM "SalesOrderLineSize" s WHERE s."tenantId" = row_tenant AND s."lineId" = row_line AND s."size" = entry.size;
      SELECT coalesce(sum((d."sizeQuantities" ->> entry.size)::integer), 0) INTO planned
        FROM "SalesOrderLineDelivery" d WHERE d."tenantId" = row_tenant AND d."lineId" = row_line;
    END IF;
    IF have IS NULL THEN
      RAISE EXCEPTION 'sales pricing: delivery % brings size %, which line % does not have', NEW."id", entry.size, row_line
        USING ERRCODE = 'check_violation';
    END IF;
    IF planned > have THEN
      RAISE EXCEPTION 'sales pricing: the deliveries of line % bring % pieces of size %, but the line has %', row_line, planned, entry.size, have
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;


-- QuoteLineOption, SalesOrderLineOption: REDEFINED from 202611011203_sales_pricing_w2b_guards.
CREATE OR REPLACE FUNCTION "factory_sales_line_option_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_tenant uuid;
  row_line uuid;
  state text;
  line_kind text;
  line_style uuid;
  part_of uuid;
  takes_text boolean;
  text_length integer;
  text_pattern text;
  is_quote CONSTANT boolean := TG_TABLE_NAME = 'QuoteLineOption';
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    row_tenant := OLD."tenantId";
    row_line := OLD."lineId";
  ELSE
    row_tenant := NEW."tenantId";
    row_line := NEW."lineId";
  END IF;
  IF is_quote THEN
    SELECT v."status"::text, l."kind"::text, l."styleId", v."id" INTO state, line_kind, line_style, part_of
      FROM "QuoteLine" l JOIN "QuoteVersion" v ON v."tenantId" = l."tenantId" AND v."id" = l."versionId"
      WHERE l."tenantId" = row_tenant AND l."id" = row_line FOR SHARE OF v;
    IF state IS NOT NULL AND state <> 'DRAFT' THEN
      RAISE EXCEPTION 'sales pricing: quote version % is %; the options of its lines change only while it is DRAFT', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT o."status"::text, l."kind"::text, l."styleId", o."id" INTO state, line_kind, line_style, part_of
      FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."orderId"
      WHERE l."tenantId" = row_tenant AND l."id" = row_line FOR SHARE OF o;
    -- owr-ov-a39a48 (BLOCKS A39): also while the order waits for a yes.
    IF state IS NOT NULL AND state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY') THEN
      RAISE EXCEPTION 'sales pricing: sales order % is %; the options of its lines change only while it is CONFIRMED, IN_PRODUCTION or READY, or waits for a yes', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."lineId", NEW."groupId", NEW."valueId", NEW."createdAt", NEW."createdById")
                          IS DISTINCT FROM (OLD."lineId", OLD."groupId", OLD."valueId", OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'sales pricing: option % keeps its line, group and value (another choice is another row)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF line_kind = 'FEE' THEN
    RAISE EXCEPTION 'sales pricing: line % is a fee: it takes no options', row_line
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND line_style IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "StyleOptionGroup" g WHERE g."tenantId" = row_tenant AND g."styleId" = line_style AND g."groupId" = NEW."groupId") THEN
    RAISE EXCEPTION 'sales pricing: option % is of a group the style of line % does not offer', NEW."id", row_line
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."freeText" IS DISTINCT FROM OLD."freeText" THEN
    SELECT v."freeText", v."freeTextMaxLength", v."freeTextPattern" INTO takes_text, text_length, text_pattern
      FROM "OptionValue" v WHERE v."tenantId" = row_tenant AND v."id" = NEW."valueId";
    IF takes_text IS NOT NULL AND takes_text <> (NEW."freeText" IS NOT NULL) THEN
      RAISE EXCEPTION 'sales pricing: option % has the customer''s text exactly when its value takes one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."freeText" IS NOT NULL
       AND (NOT "factory_recall_words_ok"(NEW."freeText", coalesce(text_length, 500), false)
            OR (text_pattern IS NOT NULL AND NEW."freeText" !~ text_pattern)) THEN
      RAISE EXCEPTION 'sales pricing: the text of option % is one line of at most % characters%', NEW."id", coalesce(text_length, 500),
        CASE WHEN text_pattern IS NULL THEN '' ELSE ' matching the value''s pattern' END
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."itemColourId" IS NOT NULL AND NEW."itemId" IS NULL THEN
    RAISE EXCEPTION 'sales pricing: option % names a material''s colour only with the material', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."surchargeAmount" IS NOT NULL AND (NEW."surchargeAmount" = 0 OR abs(NEW."surchargeAmount") >= 1000000000000))
     OR (NEW."surchargePct" IS NOT NULL AND (NEW."surchargePct" = 0 OR NEW."surchargePct" < -100 OR NEW."surchargePct" > 1000 OR NEW."surchargeAmount" IS NULL)) THEN
    RAISE EXCEPTION 'sales pricing: option % has a surcharge never 0, and a percent (-100 to 1000, never 0) only with the amount it gave', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;


-- ApprovalRequest: REDEFINED from 202611170801_brand_asks_guards.
CREATE OR REPLACE FUNCTION "factory_approval_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  answer_columns CONSTANT text[] := ARRAY['status', 'answer', 'typedName', 'markupFileId', 'answeredAt', 'answeredByUserId',
                                          'answeredViaLinkId', 'answerRequestId', 'answerIpHash', 'answerUserAgent', 'version', 'updatedAt'];
  -- B-PR-23: an answered request's reversal, written once; the kinds nobody decides for the party or reverses (the law, or
  -- the consumer's own sign-off).
  reversal_columns CONSTANT text[] := ARRAY['reversedAt', 'reversedById', 'reverseReason', 'version', 'updatedAt'];
  own_word_kinds CONSTANT text[] := ARRAY['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF'];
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
                AND (to_jsonb(NEW) - (kept || reversal_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || reversal_columns))) THEN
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

