-- owr-s2-ov1 guards (lane S2, BLOCKS.md flow A on the override kit; plan design/finish-audit-2026-12-03/plan-S2-ov1.md).
-- PLACEHOLDER NAME: the folder gets its timestamp in S2's schema-token turn (the lead's queue), with ov1c's schema + policies.
--
-- ov1b (A1): factory_inquiry_guard REDEFINED from 202611170611_threads_later_th_guards (word for word but for the lines marked
-- owr-s2-ov1b): a DECLINED / LOST inquiry may open again (NEW, or ASSIGNED when it has an assignee) only when the command set the
-- override REOPEN_DECLINED / REOPEN_LOST ("factory_override_allows", 202612031600_platform_overrides_guards), and only its status
-- and its close (declineReason, closeNote, closedAt, closedById) change with it. Every other rule of the guard holds as before.
--
-- ov1c (A3): written by hand between ov1c's generated schema folder (…_owr_s2_ov1_schema: PortalOrderRequest.inquiryId, its unique
-- index per tenant and its foreign key to the request of the same tenant) and its policy folder (…_owr_s2_ov1_policies, the
-- generator's output again: the partner role holds no grant on the new column, ownership/portal-sales.json hiddenColumns). When the
-- migrations are renumbered, keep this file as it is under its new timestamp (between the two).
-- REDEFINED: factory_portal_order_request_guard from its newest body (202612021501_portal_sales_floor_restrict_guards; no later
-- migration redefines it), word for word but for the lines marked owr-s2-ov1c: a draft is started from a request (Inquiry) by the
-- office only, of the draft's own company and customer, and keeps that request for ever. ADDITIVE: a new nullable column; no row of
-- before changes meaning. Its trigger stays as it is.

CREATE OR REPLACE FUNCTION "factory_inquiry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  open_states CONSTANT text[] := ARRAY['NEW', 'ASSIGNED', 'NEED_INFO'];
  prospect CONSTANT text[] := ARRAY['prospectName', 'prospectCompany', 'prospectEmail', 'prospectPhone', 'prospectErasedAt', 'prospectErasedById'];
  loose CONSTANT text[] := ARRAY['note', 'version', 'updatedAt'];
  problem text;
  mail_company uuid;
  user_audience text;
  user_status text;
  quote_company uuid;
  usable integer;
  closer_party uuid; -- B-TH-090
  -- owr-s2-ov1b (BLOCKS A1; the Owner 12-04 "everything overridable"): a DECLINED or LOST request opens again (NEW or ASSIGNED) only
  -- with the command's override REOPEN_DECLINED / REOPEN_LOST (the kit's transaction-local setting, a reason given); only its close
  -- (reason, note, when, who) is cleared with it. QUOTED, ORDERED and WITHDRAWN stay final (integrity: the quote, the order, the
  -- customer's own act).
  reopen boolean := false;
  reopen_cols CONSTANT text[] := ARRAY['status', 'declineReason', 'closeNote', 'closedAt', 'closedById'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status"::text NOT IN ('NEW', 'ASSIGNED') OR NEW."closedAt" IS NOT NULL OR NEW."closedById" IS NOT NULL OR NEW."quoteId" IS NOT NULL
       OR NEW."salesOrderId" IS NOT NULL -- B-TH-022
       OR NEW."prospectErasedAt" IS NOT NULL OR NEW."prospectErasedById" IS NOT NULL THEN
      RAISE EXCEPTION 'customers: inquiry % is logged open (NEW, or ASSIGNED to someone), not closed, quoted, ordered or erased', NEW."id" -- B-TH-022
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    reopen := OLD."status"::text IN ('DECLINED', 'LOST') AND NEW."status"::text IN ('NEW', 'ASSIGNED')
              AND "factory_override_allows"('REOPEN_' || OLD."status"::text); -- owr-s2-ov1b
    IF reopen AND (to_jsonb(NEW) - (loose || reopen_cols)) IS DISTINCT FROM (to_jsonb(OLD) - (loose || reopen_cols)) THEN
      RAISE EXCEPTION 'customers: reopening inquiry % changes only its status and clears its close', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."companyId", NEW."source", NEW."sourceEmailId", NEW."receivedAt", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."source", OLD."sourceEmailId", OLD."receivedAt", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'customers: the company, source, mail, received time and creation of inquiry % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT reopen -- owr-s2-ov1b
       AND NOT (OLD."status"::text = ANY (open_states) AND NEW."status"::text IN ('NEW', 'ASSIGNED', 'NEED_INFO', 'QUOTED', 'ORDERED', 'DECLINED', 'LOST', 'WITHDRAWN')) THEN -- B-TH-090
      RAISE EXCEPTION 'customers: inquiry % cannot move from % to % (QUOTED, ORDERED, DECLINED, LOST and WITHDRAWN are final)', OLD."id", OLD."status", NEW."status" -- B-TH-090
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD."status"::text = ANY (open_states)) AND NOT reopen -- owr-s2-ov1b
       AND (to_jsonb(NEW) - (loose || prospect)) IS DISTINCT FROM (to_jsonb(OLD) - (loose || prospect)) THEN
      RAISE EXCEPTION 'customers: inquiry % is % and never changes (only its note, and the erasure of its prospect)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD."status"::text = ANY (open_states)) AND NOT reopen AND NEW."prospectErasedAt" IS NULL -- owr-s2-ov1b
       AND (to_jsonb(NEW) - loose) IS DISTINCT FROM (to_jsonb(OLD) - loose) THEN
      RAISE EXCEPTION 'customers: inquiry % is %; its prospect is only erased now, not changed', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."prospectErasedAt" IS NOT NULL
       AND (NEW."prospectErasedAt", NEW."prospectErasedById") IS DISTINCT FROM (OLD."prospectErasedAt", OLD."prospectErasedById") THEN
      RAISE EXCEPTION 'customers: the prospect of inquiry % was erased; the erasure is never changed or undone', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."quoteId" IS NOT NULL AND NEW."quoteId" IS DISTINCT FROM OLD."quoteId" THEN
      RAISE EXCEPTION 'customers: the quote of inquiry % is named once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-TH-022: the order it became is named once, as its quote is.
    IF OLD."salesOrderId" IS NOT NULL AND NEW."salesOrderId" IS DISTINCT FROM OLD."salesOrderId" THEN
      RAISE EXCEPTION 'customers: the order of inquiry % is named once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row: the words and shapes.
  IF NEW."request" IS NULL OR NOT "factory_recall_words_ok"(NEW."request", 20000, true)
     OR NOT "factory_recall_words_ok"(NEW."note", 4000, true) THEN
    RAISE EXCEPTION 'customers: inquiry % says what is asked (1 to 20000 characters) and has notes up to 4000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."currency" !~ '^[A-Z]{3}$' OR (NEW."targetUnitPrice" IS NOT NULL AND NEW."targetUnitPrice" < 0) THEN
    RAISE EXCEPTION 'customers: inquiry % has a target price of 0 or more in a currency (ISO 4217: EUR), not % %', NEW."id", NEW."targetUnitPrice", NEW."currency"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."techPackFileIds" IS NULL OR cardinality(NEW."techPackFileIds") > 50 OR NOT "factory_styles_distinct"(NEW."techPackFileIds")
     OR NOT "factory_recall_words_ok"(NEW."techPackVersion", 100, false) THEN
    RAISE EXCEPTION 'customers: the tech pack of inquiry % is at most 50 files, each once, and its version one line up to 100 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'MAIL') <> (NEW."sourceEmailId" IS NOT NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % names the mail it came from exactly when its source is MAIL', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NOT "factory_recall_not_future"(NEW."receivedAt") THEN
    RAISE EXCEPTION 'customers: inquiry % came at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Who asks: a party, a prospect, or an erased prospect; a contact only with its party.
  IF NEW."partyId" IS NULL AND NEW."prospectErasedAt" IS NULL
     AND coalesce(NEW."prospectName", NEW."prospectCompany", NEW."prospectEmail") IS NULL THEN
    RAISE EXCEPTION 'customers: inquiry % names its customer (a party) or a prospect (a name, company or e-mail)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."contactId" IS NOT NULL AND NEW."partyId" IS NULL THEN
    RAISE EXCEPTION 'customers: inquiry % names a contact only with the party it is a contact of', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."prospectName", 200, false) OR NOT "factory_recall_words_ok"(NEW."prospectCompany", 200, false)
     OR NOT "factory_intake_email_ok"(NEW."prospectEmail") OR NOT "factory_intake_phone_ok"(NEW."prospectPhone") THEN
    RAISE EXCEPTION 'customers: the prospect of inquiry % has a name and a company of one line up to 200 characters, an e-mail address (trimmed, lower case) and a phone number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."prospectLawfulBasis" IS NULL AND coalesce(NEW."prospectName", NEW."prospectCompany", NEW."prospectEmail", NEW."prospectPhone") IS NOT NULL THEN
    RAISE EXCEPTION 'customers: the prospect of inquiry % is kept with its lawful basis (GDPR art. 6(1))', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."prospectErasedAt" IS NULL) <> (NEW."prospectErasedById" IS NULL) THEN
    RAISE EXCEPTION 'customers: the erasure of the prospect of inquiry % has when and by whom, both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."prospectErasedAt" IS NOT NULL
     AND coalesce(NEW."prospectName", NEW."prospectCompany", NEW."prospectEmail", NEW."prospectPhone") IS NOT NULL THEN
    RAISE EXCEPTION 'customers: the prospect of inquiry % was erased; its name, company, e-mail and phone stay blank for good', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."prospectErasedAt" IS DISTINCT FROM OLD."prospectErasedAt") AND NOT "factory_recall_not_future"(NEW."prospectErasedAt") THEN
    RAISE EXCEPTION 'customers: the prospect of inquiry % was erased at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- The status and what goes with it.
  IF (NEW."status" = 'NEW' AND NEW."assigneeId" IS NOT NULL) OR (NEW."status" = 'ASSIGNED' AND NEW."assigneeId" IS NULL)
     OR (NEW."assigneeId" IS NULL) <> (NEW."assignedAt" IS NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % is NEW with nobody assigned, ASSIGNED with its assignee and since when', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'QUOTED') <> (NEW."quoteId" IS NOT NULL) OR (NEW."quoteId" IS NOT NULL AND NEW."partyId" IS NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % is QUOTED exactly with the quote it became (a quote of its party)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-TH-022: ORDERED exactly with the order it became, of its own party (the reference holds its company and party).
  IF (NEW."status"::text = 'ORDERED') <> (NEW."salesOrderId" IS NOT NULL) OR (NEW."salesOrderId" IS NOT NULL AND NEW."partyId" IS NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % is ORDERED exactly with the order it became (an order of its customer)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DECLINED') <> (NEW."declineReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % is DECLINED exactly with its reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status"::text = ANY (open_states)) <> (NEW."closedAt" IS NULL) OR (NEW."closedAt" IS NULL AND NEW."closedById" IS NOT NULL) THEN
    RAISE EXCEPTION 'customers: inquiry % is % with the wrong closing time (QUOTED, ORDERED, DECLINED, LOST and WITHDRAWN have one, an open inquiry none)', NEW."id", NEW."status" -- B-TH-090
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-TH-090: WITHDRAWN only for a request of a customer, closed by a portal person of that customer (the API does it in the
  -- portal's name).
  IF NEW."status"::text = 'WITHDRAWN' AND (NEW."partyId" IS NULL OR NEW."closedById" IS NULL) THEN -- B-TH-090
    RAISE EXCEPTION 'customers: inquiry % is WITHDRAWN only by its customer, who is named (a prospect''s request is not withdrawn: it is lost or declined)', NEW."id" -- B-TH-090
      USING ERRCODE = 'check_violation'; -- B-TH-090
  END IF; -- B-TH-090
  IF NEW."status"::text = 'WITHDRAWN' AND (TG_OP = 'INSERT' OR NEW."status" IS DISTINCT FROM OLD."status" OR NEW."closedById" IS DISTINCT FROM OLD."closedById") THEN -- B-TH-090
    SELECT u."audience"::text, u."partyId" INTO user_audience, closer_party FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."closedById"; -- B-TH-090
    IF NOT FOUND OR user_audience <> 'PARTNER' OR closer_party IS DISTINCT FROM NEW."partyId" THEN -- B-TH-090
      RAISE EXCEPTION 'customers: inquiry % is withdrawn by a portal person of its own customer, not by anyone else', NEW."id" -- B-TH-090
        USING ERRCODE = 'check_violation'; -- B-TH-090
    END IF; -- B-TH-090
  END IF; -- B-TH-090
  IF NOT "factory_recall_words_ok"(NEW."closeNote", 2000, true)
     OR (NEW."closeNote" IS NOT NULL AND NEW."status" NOT IN ('DECLINED', 'LOST'))
     OR (NEW."closeNote" IS NULL AND (NEW."status" = 'LOST' OR NEW."declineReason" = 'OTHER')) THEN
    RAISE EXCEPTION 'customers: inquiry % says in words (up to 2000 characters) why it was lost or declined for another reason, and only then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."closedAt" IS DISTINCT FROM OLD."closedAt")
     AND NEW."closedAt" IS NOT NULL AND (NOT "factory_recall_not_future"(NEW."closedAt") OR NEW."closedAt" < NEW."receivedAt") THEN
    RAISE EXCEPTION 'customers: inquiry % was closed at a time not before it came and not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' AND NEW."sourceEmailId" IS NOT NULL THEN
    SELECT m."companyId" INTO mail_company FROM "InboundEmail" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."sourceEmailId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'customers: inquiry % is made from mail %, which is not a mail received by the tenant', NEW."id", NEW."sourceEmailId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF mail_company IS NOT NULL AND mail_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'customers: inquiry % is made from a mail of another company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."partyId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."partyId" IS DISTINCT FROM OLD."partyId") THEN
    problem := "factory_intake_customer_problem"(NEW."tenantId", NEW."partyId", NEW."companyId", true);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'customers: inquiry % names party %, which %', NEW."id", NEW."partyId", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."assigneeId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."assigneeId" IS DISTINCT FROM OLD."assigneeId") THEN
    SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."assigneeId";
    IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'customers: inquiry % is assigned to an active office user, not one that is % (%)', NEW."id", user_status, user_audience
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."quoteId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."quoteId" IS DISTINCT FROM OLD."quoteId") THEN
    SELECT q."companyId" INTO quote_company FROM "Quote" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."quoteId";
    IF FOUND AND quote_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'customers: inquiry % became a quote of its own company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF cardinality(NEW."techPackFileIds") > 0 AND (TG_OP = 'INSERT' OR NEW."techPackFileIds" IS DISTINCT FROM OLD."techPackFileIds") THEN
    SELECT count(*) INTO usable FROM "StoredFile" f
     WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."techPackFileIds") AND f."status" <> 'DELETED'
       AND ((f."recordType" = 'Inquiry' AND f."recordId" = NEW."id")
            OR (f."recordType" = 'InboundEmail' AND f."recordId" = NEW."sourceEmailId"));
    IF usable <> cardinality(NEW."techPackFileIds") THEN
      RAISE EXCEPTION 'customers: the tech pack of inquiry % is files of the inquiry or of the mail it came from, not deleted', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- owr-s2-ov1c (BLOCKS A3) ----------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "factory_portal_order_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- B-CP-005: the parts sent later and who saved it last are draft columns too. OD s.1 (5): and the subject (both doors).
  -- owb G1 (a): and the order's picture, its three columns (both doors).
  draft_columns CONSTANT text[] := ARRAY['source', 'customerRef', 'shipToAddressId', 'requestedDate', 'note', 'currency', 'laterParts', 'lastEditedById', 'lastEditedAt', 'subject', 'pictureFileId', 'pictureSetAt', 'pictureSetById', 'version', 'updatedAt'];
  -- owr-s2-22: + the customer's own number, given by the database at the first Send (…_customer_seq below); every other move keeps it.
  send_columns CONSTANT text[] := ARRAY['status', 'number', 'sentAt', 'sentById', 'version', 'updatedAt', 'customerSeq'];
  decide_columns CONSTANT text[] := ARRAY['status', 'decidedAt', 'decidedById', 'refuseReason', 'salesOrderId', 'quoteId', 'version', 'updatedAt'];
  withdraw_columns CONSTANT text[] := ARRAY['status', 'withdrawnAt', 'version', 'updatedAt'];
  -- owb G1 (b): the picture of a sent request (both doors). owb G1 (c): "Take it back", SENT → DRAFT (both doors).
  picture_columns CONSTANT text[] := ARRAY['pictureFileId', 'pictureSetAt', 'pictureSetById'];
  take_back_columns CONSTANT text[] := ARRAY['status', 'sentAt', 'sentById', 'version', 'updatedAt'];
  -- end owb G1 (b), (c)
  sent_head_columns CONSTANT text[] := ARRAY['subject', 'requestedDate']; -- owb-of-wf5: the office's two head cells of a sent order
  -- owr-s2-fl4: "Restrict on the floor" of a DRAFT or SENT order — the office's alone (hidden from the partner role, no grant either).
  restrict_columns CONSTANT text[] := ARRAY['floorRestricted', 'floorRestrictedAt', 'floorRestrictedById'];
  allowed text[];
  sent boolean;
  decided boolean;
  address_kinds text[];
  address_status text;
  quote_company uuid;
  -- OD s.1 (4), (6): line_count and empty_lines dropped with the rules that counted them (Send needs nothing).
  inquiry_company uuid; -- owr-s2-ov1c
  inquiry_party uuid; -- owr-s2-ov1c
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'portal: order request % is %; only a draft is discarded', coalesce(OLD."number", OLD."id"::text), OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owb G1 (e): a draft taken back keeps the number of its earlier Send: it is withdrawn, never discarded.
    IF OLD."number" IS NOT NULL THEN
      RAISE EXCEPTION 'portal: order request % was sent once and keeps its number; it is withdrawn, never discarded', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owb G1 (e)
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."number" IS NOT NULL OR NEW."sentAt" IS NOT NULL OR NEW."sentById" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'portal: a new order request is a DRAFT, unnumbered and unsent, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    -- OD s.1 (3): a new request starts with no style draft made for it (the style drafts check says the same: it also reads
    -- every later change of the list; this guard keeps the insert's whole shape in one place).
    IF coalesce(cardinality(NEW."styleIds"), -1) <> 0 THEN
      RAISE EXCEPTION 'portal: a new order request starts with no style draft made for it yet'
        USING ERRCODE = 'check_violation';
    END IF;
    -- end OD s.1 (3)
    -- owr-s2-ov1c (BLOCKS A3): the request (Inquiry) a draft is started from ("Make order") is the office's to name (the partner role
    -- holds no grant on it either), and it is a request of the draft's own company and customer (the brand wall: never another
    -- customer's, never a prospect's). A request this session cannot see is skipped (the foreign key holds that it exists).
    IF NEW."inquiryId" IS NOT NULL THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: only the office starts an order request from a request (inquiry)'
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT i."companyId", i."partyId" INTO inquiry_company, inquiry_party
        FROM "Inquiry" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."inquiryId";
      IF FOUND AND (inquiry_company <> NEW."companyId" OR inquiry_party IS DISTINCT FROM NEW."partyId") THEN
        RAISE EXCEPTION 'portal: order request % is started from a request (inquiry) of its own company and customer', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- end owr-s2-ov1c
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'portal: the company, customer and creation of order request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s2-ov1c: the request (Inquiry) it was started from is named at its insert and never changes (no move below lists it).
    IF NEW."inquiryId" IS DISTINCT FROM OLD."inquiryId" THEN
      RAISE EXCEPTION 'portal: order request % keeps the request (inquiry) it was started from, for ever', coalesce(OLD."number", OLD."id"::text)
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owr-s2-ov1c
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: the version of order request % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('ACCEPTED', 'REFUSED', 'WITHDRAWN') THEN
      RAISE EXCEPTION 'portal: order request % is %; it never changes again', coalesce(OLD."number", OLD."id"::text), OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
      -- OD s.1 (1): the office edits a DRAFT too (the API checks orders.manage over the company and the customer, Owner's yes
      -- 1a); only the office names the style drafts it made for it.
      allowed := draft_columns;
      IF NOT partner THEN
        allowed := draft_columns || ARRAY['styleIds'] || restrict_columns; -- owr-s2-fl4: and Restrict on the floor
      END IF;
      -- end OD s.1 (1)
    -- OD s.1 (2): a SENT request, not decided yet, stays SENT while the office names the style drafts it made for it (design
    -- work goes on after the customer's Send); nothing else of it changes, and the customer changes nothing of it.
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'SENT' THEN
      -- owb G1 (b): the order's picture changes while SENT too (design § 5zj A, O96: "change the thumbnails of the orders
      -- already sent"): the customer changes it and nothing else (was: nothing at all); the office the style drafts and it.
      IF partner THEN
        allowed := picture_columns || ARRAY['version', 'updatedAt'];
        IF (to_jsonb(NEW) - (kept || allowed)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || allowed)) THEN
          RAISE EXCEPTION 'portal: order request % was sent; the customer changes only its picture (the office names the style drafts it made for it)', OLD."number"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        -- owb-of-wf5 (the design's canEditOrder, sheet.js `can`): and its subject and wanted day (the office's head cells of a sent
        -- order); nothing else of the head (named after the earlier ones, so the words keep their start).
        allowed := ARRAY['styleIds'] || picture_columns || ARRAY['version', 'updatedAt'] || sent_head_columns || restrict_columns; -- owr-s2-fl4
      END IF;
      -- end owb G1 (b)
    -- end OD s.1 (2)
    ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' THEN
      allowed := send_columns;
      IF partner THEN
        allowed := send_columns || draft_columns;
      END IF;
    ELSIF OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'REFUSED') THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: the office decides order request %, not the customer', OLD."number"
          USING ERRCODE = 'check_violation';
      END IF;
      allowed := decide_columns;
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'WITHDRAWN' THEN
      allowed := withdraw_columns;
    -- owb G1 (c): NEW move SENT → DRAFT, "Take it back" (design § 5zi; the customer's portal or the office, before the factory
    -- decided): only the status, when and who sent it (both cleared, the state rule below), the version and updatedAt change;
    -- the number stays (it is not among them) and a later Send keeps it (the number rule below). A DRAFT again: its header,
    -- lines, sizes and people are edited as before (their guards read only the status).
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'DRAFT' THEN
      -- owb G1 (c2) (PL-review § 2.8): refused once the factory acted on it — the office named a style draft for it (taking it
      -- back would leave that work behind).
      IF coalesce(cardinality(OLD."styleIds"), 0) > 0 THEN
        RAISE EXCEPTION 'portal: the factory already started work on request %; ask the factory', OLD."number"
          USING ERRCODE = 'check_violation';
      END IF;
      -- end owb G1 (c2)
      allowed := take_back_columns;
    -- owb G1 (e): a draft taken back (it has the number of its earlier Send) is withdrawn as a sent one is, with when; a draft
    -- that was never sent is discarded instead (DELETE), never withdrawn.
    ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'WITHDRAWN' THEN
      IF OLD."number" IS NULL THEN
        RAISE EXCEPTION 'portal: order request % was never sent; a draft is discarded, not withdrawn', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      allowed := withdraw_columns;
    -- end owb G1 (c), (e)
    ELSE
      -- owb G1 (c), (e): the words name the two new moves.
      RAISE EXCEPTION 'portal: order request % moves DRAFT → SENT → ACCEPTED, REFUSED or WITHDRAWN (SENT → DRAFT when taken back; a draft taken back → WITHDRAWN), not % → %', coalesce(OLD."number", OLD."id"::text), OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - (kept || allowed)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || allowed)) THEN
      RAISE EXCEPTION 'portal: order request % (% → %) changes only %', coalesce(OLD."number", OLD."id"::text), OLD."status", NEW."status", array_to_string(allowed, ', ')
        USING ERRCODE = 'check_violation';
    END IF;
    -- owb G1 (c), (d): the number is given once, at the first Send, and never changes again: a Send after "Take it back" sends
    -- the request under the same number (only DRAFT → SENT may write the number at all).
    IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
      RAISE EXCEPTION 'portal: order request % keeps its number for ever; a Send after it was taken back sends it under the same number', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owb G1 (c), (d)
  END IF;

  IF NEW."currency" !~ '^[A-Z]{3}$'
     OR (NEW."customerRef" IS NOT NULL AND (btrim(NEW."customerRef") <> NEW."customerRef" OR NEW."customerRef" = '' OR length(NEW."customerRef") > 100))
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 4000))
     OR (NEW."number" IS NOT NULL AND (btrim(NEW."number") <> NEW."number" OR NEW."number" = '' OR length(NEW."number") > 40)) THEN
    RAISE EXCEPTION 'portal: order request % has an ISO currency, a reference of 1 to 100 trimmed characters, a note of up to 4000, a number of up to 40', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- OD s.1 (5): the subject, as a mail's: none (null) or 1 to 200 trimmed characters.
  IF NEW."subject" IS NOT NULL AND (btrim(NEW."subject") <> NEW."subject" OR NEW."subject" = '' OR length(NEW."subject") > 200) THEN
    RAISE EXCEPTION 'portal: order request % has a subject of 1 to 200 trimmed characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (5)
  -- B-CP-005: the parts sent later, each once (a list, maybe empty); who saved it last together with when.
  IF NEW."laterParts" IS NULL
     OR EXISTS (SELECT 1 FROM unnest(NEW."laterParts") p WHERE p IS NULL)
     OR cardinality(NEW."laterParts") <> (SELECT count(DISTINCT p) FROM unnest(NEW."laterParts") p)
     OR (NEW."lastEditedById" IS NULL) <> (NEW."lastEditedAt" IS NULL) THEN
    RAISE EXCEPTION 'portal: order request % names the parts it sends later each once, and who saved it last together with when (both or neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end B-CP-005
  sent := NEW."status" <> 'DRAFT';
  decided := NEW."status" IN ('ACCEPTED', 'REFUSED');
  -- owb G1 (d): every state after DRAFT has its number, and a DRAFT may keep the number of an earlier Send (taken back); a new
  -- request is still unnumbered (the INSERT rule above). When and who sent it: together; set while SENT and once decided;
  -- never on a DRAFT (taken back clears them); a request withdrawn keeps what it had (sent, or a draft taken back: none).
  -- Was: the number, when and who exactly from SENT on.
  IF (sent AND NEW."number" IS NULL)
     OR (NEW."sentAt" IS NULL) <> (NEW."sentById" IS NULL)
     OR (NEW."status" IN ('SENT', 'ACCEPTED', 'REFUSED') AND NEW."sentAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."sentAt" IS NOT NULL)
     OR NEW."sentAt" < NEW."createdAt" THEN
    RAISE EXCEPTION 'portal: order request % is %: its number, when and who sent it from SENT on, together (a draft taken back keeps its number only; a withdrawn one keeps what it had)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end owb G1 (d)
  IF decided <> (NEW."decidedAt" IS NOT NULL) OR decided <> (NEW."decidedById" IS NOT NULL) OR NEW."decidedAt" < NEW."sentAt"
     OR (NEW."status" = 'REFUSED') <> (btrim(coalesce(NEW."refuseReason", '')) <> '') OR length(NEW."refuseReason") > 2000
     OR (NEW."status" = 'ACCEPTED') <> ((NEW."salesOrderId" IS NULL) <> (NEW."quoteId" IS NULL))
     OR (NEW."status" <> 'ACCEPTED' AND (NEW."salesOrderId" IS NOT NULL OR NEW."quoteId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'portal: order request % is %: the decision (when, who) exactly when ACCEPTED or REFUSED, words exactly when REFUSED, the order or quote it became (one) exactly when ACCEPTED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR NEW."withdrawnAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'portal: order request % is %: withdrawn (when) exactly when WITHDRAWN', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."shipToAddressId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."shipToAddressId" IS DISTINCT FROM OLD."shipToAddressId") THEN
    SELECT a."kinds"::text[], a."status"::text INTO address_kinds, address_status
      FROM "PartyAddress" a WHERE a."tenantId" = NEW."tenantId" AND a."partyId" = NEW."partyId" AND a."id" = NEW."shipToAddressId";
    IF FOUND AND (NOT ('SHIP_TO' = ANY (address_kinds)) OR address_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'portal: order request % is delivered to one of the customer''s SHIP_TO addresses, not archived', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' THEN
    -- OD s.1 (4), (6) (addendum R1): Send needs NOTHING — no line, no pieces (what the order needs is asked at the office's
    -- Confirm). The B-CP-005 count of the lines and of the lines without pieces, and both its raises, are dropped.
    IF NEW."requestedDate" < "factory_money_rome_day"(NEW."sentAt") THEN
      RAISE EXCEPTION 'portal: order request % asks for % , before the day it is sent', NEW."id", NEW."requestedDate"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."quoteId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."quoteId" IS DISTINCT FROM OLD."quoteId") THEN
    SELECT q."companyId" INTO quote_company FROM "Quote" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."quoteId";
    IF FOUND AND quote_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'portal: order request % became a quote of its own company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
