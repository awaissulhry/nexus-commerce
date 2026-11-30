-- Written by hand (Prisma does not model triggers), between this wave's generated schema folder (…_owr_s2_portal_no_schema:
-- PortalOrderRequest.customerSeq and its unique index per company and customer) and its policy folder (…_owr_s2_portal_no_policies,
-- the generator's output again). When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).

-- owr-s2-22 (owr- "orders, both doors", S2; lead 14, 2026-11-30; design prototype core.js:352 `portalNo`: every SENT portal order is
-- "Your order n"): the customer's own number of an order is ONE series per tenant, company and customer, shared by the order request
-- (given at its first Send) and the sales order (given when it is made). So the order made from a sent request at Confirm, or from the
-- quote that request became, says the SAME number — never two numbers for one order — and a request sent or an order made meanwhile
-- takes the next one. A draft has none (D7). Per customer: customer B's numbers never tell anything of customer A's (no shared
-- series, no gap of another customer's). ADDITIVE: a nullable column; no row of before changes meaning. apps/factory-api reads it
-- (the portal's "Your order n" of a sent request) and passes the request's number to the order it makes at Confirm; these rules are
-- the last word, for every login.
--
-- NEW here:
--   factory_portal_order_request_customer_seq   + trigger PortalOrderRequest_customer_seq (BEFORE INSERT OR UPDATE OF "status",
--                                                "customerSeq"): a new request (a DRAFT, the request's guard holds it) has no
--                                                number, whatever the writer gave; the first DRAFT → SENT gives the next of the
--                                                customer's series (the highest of its orders and of its requests, + 1), whatever
--                                                the writer gave; once given it never changes (a Send after "Take it back" keeps
--                                                it, a decision or a withdrawal keeps it); no other write gives or names one.
--   factory_sales_order_customer_seq_give       + trigger SalesOrder_customer_seq RECREATED on it (it ran the shared
--                                                factory_customer_seq_give of …_sales_customer_numbers_th_guards, which keeps
--                                                Inquiry's and Quote's triggers as they are, untouched): as before — given by the
--                                                database once, never changed, a writer's value replaced, the next of the new
--                                                customer's when an order moves to another — but the next number also counts the
--                                                customer's requests (one series), and an order made naming the number of its
--                                                customer's request that has no order yet KEEPS it: Confirm (the request SENT, the
--                                                order of no quote) or the order of the quote the request became (the request
--                                                ACCEPTED as a quote, the order of a version of that quote) — while no order of the
--                                                customer holds that number.
--   Both take the SAME transaction-level advisory lock per company and customer (the key the order's trigger took before), so a
--   Send and an order of one customer take turns; the unique indexes (tenant, company, party, customerSeq) are the last word. The
--   highest is read under the writer's own policies: the office reads its whole tenant; a partner session (which never makes an
--   order) reads its own party's rows, which are exactly that customer's.
--
-- REDEFINED, word for word but the line marked owr-s2-22:
--   factory_portal_order_request_guard (…_owb_wf5_sent_edit_guards, 202611301000: its newest; no later migration redefines it) —
--   "customerSeq" joins the Send's columns (DRAFT → SENT may write it; the whole-row compare keeps it in every other move). Its
--   trigger stays as it is.
-- VERIFIED, NOT REDEFINED: factory_customer_seq_give (Inquiry, Quote: as they are); factory_sales_order_guard leaves an open
-- order's columns free and is not about the number; the request's line, size and person guards read only the request's status.
--
-- The requests sent before this wave are numbered here once, with the table's own triggers off for these two statements (a decided
-- request never changes for any login): only the new column is written. A request that became an order takes that order's own
-- number (one request per order: the first decided); every other request sent once (SENT, REFUSED, WITHDRAWN, ACCEPTED as a quote,
-- a draft taken back and then withdrawn) the next numbers after the customer's highest, in the order they were sent. A DRAFT (even
-- one taken back) keeps none: its next Send gives one.
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.

ALTER TABLE "PortalOrderRequest" DISABLE TRIGGER USER;
UPDATE "PortalOrderRequest" t SET "customerSeq" = n."customerSeq"
  FROM (SELECT DISTINCT ON (r."tenantId", r."salesOrderId") r."id", o."customerSeq"
          FROM "PortalOrderRequest" r
          JOIN "SalesOrder" o ON o."tenantId" = r."tenantId" AND o."companyId" = r."companyId" AND o."partyId" = r."partyId" AND o."id" = r."salesOrderId"
         WHERE r."status" = 'ACCEPTED' AND o."customerSeq" IS NOT NULL
         ORDER BY r."tenantId", r."salesOrderId", r."decidedAt", r."id") n
 WHERE t."id" = n."id";
UPDATE "PortalOrderRequest" t SET "customerSeq" = n.seq
  FROM (SELECT r."id",
               greatest(
                 (SELECT coalesce(max(o."customerSeq"), 0) FROM "SalesOrder" o
                   WHERE o."tenantId" = r."tenantId" AND o."companyId" = r."companyId" AND o."partyId" = r."partyId"),
                 (SELECT coalesce(max(x."customerSeq"), 0) FROM "PortalOrderRequest" x
                   WHERE x."tenantId" = r."tenantId" AND x."companyId" = r."companyId" AND x."partyId" = r."partyId")
               ) + row_number() OVER (PARTITION BY r."tenantId", r."companyId", r."partyId" ORDER BY r."sentAt" NULLS LAST, r."createdAt", r."id") AS seq
          FROM "PortalOrderRequest" r
         WHERE r."status" <> 'DRAFT' AND r."customerSeq" IS NULL) n
 WHERE t."id" = n."id";
ALTER TABLE "PortalOrderRequest" ENABLE TRIGGER USER;

-- =====================================================================================================================
-- PortalOrderRequest: the customer's own number, given at the first Send.
CREATE FUNCTION "factory_portal_order_request_customer_seq"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  next_seq integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- D7: a new request is a DRAFT (the request's guard holds it) and has no number, whatever the writer gave.
    NEW."customerSeq" := NULL;
    RETURN NEW;
  END IF;
  IF OLD."customerSeq" IS NOT NULL THEN
    IF NEW."customerSeq" IS DISTINCT FROM OLD."customerSeq" THEN
      RAISE EXCEPTION 'portal: the customer''s own number of order request % is given by the database once and never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' THEN
    -- The order's key: a Send and an order of one customer take turns (factory_sales_order_customer_seq_give below).
    PERFORM pg_advisory_xact_lock(hashtextextended(format('factory.customer_seq:%s:%s:%s:%s', 'SalesOrder', NEW."tenantId", NEW."companyId", NEW."partyId"), 0));
    SELECT greatest(
             (SELECT coalesce(max(o."customerSeq"), 0) FROM "SalesOrder" o
               WHERE o."tenantId" = NEW."tenantId" AND o."companyId" = NEW."companyId" AND o."partyId" = NEW."partyId"),
             (SELECT coalesce(max(r."customerSeq"), 0) FROM "PortalOrderRequest" r
               WHERE r."tenantId" = NEW."tenantId" AND r."companyId" = NEW."companyId" AND r."partyId" = NEW."partyId" AND r."id" <> NEW."id")
           ) + 1
      INTO next_seq;
    NEW."customerSeq" := next_seq;
    RETURN NEW;
  END IF;
  IF NEW."customerSeq" IS NOT NULL THEN
    RAISE EXCEPTION 'portal: order request % takes the customer''s own number from the database at its first Send, never from a writer', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "PortalOrderRequest_customer_seq" BEFORE INSERT OR UPDATE OF "status", "customerSeq" ON "PortalOrderRequest"
  FOR EACH ROW EXECUTE FUNCTION "factory_portal_order_request_customer_seq"();

-- =====================================================================================================================
-- SalesOrder: the customer's own number, one series with its requests; Confirm keeps the request's number.
CREATE FUNCTION "factory_sales_order_customer_seq_give"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  next_seq integer;
  asked CONSTANT integer := NEW."customerSeq";
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."partyId" IS NOT DISTINCT FROM OLD."partyId" THEN
    IF NEW."customerSeq" IS DISTINCT FROM OLD."customerSeq" THEN
      RAISE EXCEPTION 'sales: the customer''s own number of SalesOrder % is given by the database once and never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."partyId" IS NULL THEN
    NEW."customerSeq" := NULL;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('factory.customer_seq:%s:%s:%s:%s', 'SalesOrder', NEW."tenantId", NEW."companyId", NEW."partyId"), 0));
  -- owr-s2-22: the order made from its customer's request that has no order yet keeps that request's number (Confirm: the request
  -- SENT, the order of no quote; the quote the request became: the request ACCEPTED as a quote, the order of a version of it),
  -- while no order of the customer holds it. Any other number a writer names is replaced by the next.
  IF TG_OP = 'INSERT' AND asked IS NOT NULL
     AND EXISTS (SELECT 1 FROM "PortalOrderRequest" r
                  WHERE r."tenantId" = NEW."tenantId" AND r."companyId" = NEW."companyId" AND r."partyId" = NEW."partyId"
                    AND r."customerSeq" = asked AND r."salesOrderId" IS NULL
                    AND ((r."status" = 'SENT' AND NEW."quoteVersionId" IS NULL)
                         OR (r."status" = 'ACCEPTED' AND r."quoteId" IS NOT NULL
                             AND EXISTS (SELECT 1 FROM "QuoteVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."quoteVersionId" AND v."quoteId" = r."quoteId"))))
     AND NOT EXISTS (SELECT 1 FROM "SalesOrder" o
                      WHERE o."tenantId" = NEW."tenantId" AND o."companyId" = NEW."companyId" AND o."partyId" = NEW."partyId"
                        AND o."customerSeq" = asked AND o."id" <> NEW."id") THEN
    RETURN NEW;
  END IF;
  -- The next of the customer's ONE series: the highest of its orders and of its requests, + 1.
  SELECT greatest(
           (SELECT coalesce(max(o."customerSeq"), 0) FROM "SalesOrder" o
             WHERE o."tenantId" = NEW."tenantId" AND o."companyId" = NEW."companyId" AND o."partyId" = NEW."partyId" AND o."id" <> NEW."id"),
           (SELECT coalesce(max(r."customerSeq"), 0) FROM "PortalOrderRequest" r
             WHERE r."tenantId" = NEW."tenantId" AND r."companyId" = NEW."companyId" AND r."partyId" = NEW."partyId")
         ) + 1
    INTO next_seq;
  NEW."customerSeq" := next_seq;
  RETURN NEW;
END
$$;

DROP TRIGGER "SalesOrder_customer_seq" ON "SalesOrder";
CREATE TRIGGER "SalesOrder_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "SalesOrder"
  FOR EACH ROW EXECUTE FUNCTION "factory_sales_order_customer_seq_give"();

-- =====================================================================================================================
-- PortalOrderRequest (portal-sales.prisma): REDEFINES factory_portal_order_request_guard (…_owb_wf5_sent_edit_guards, its newest), word
-- for word but for the line marked owr-s2-22. Its trigger stays as it is.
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
  allowed text[];
  sent boolean;
  decided boolean;
  address_kinds text[];
  address_status text;
  quote_company uuid;
  -- OD s.1 (4), (6): line_count and empty_lines dropped with the rules that counted them (Send needs nothing).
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
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'portal: the company, customer and creation of order request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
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
        allowed := draft_columns || ARRAY['styleIds'];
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
        allowed := ARRAY['styleIds'] || picture_columns || ARRAY['version', 'updatedAt'] || sent_head_columns;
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
