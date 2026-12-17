-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Owner round 2026-12-17, session 2, PR 1 ("server for the grid"; plan items 1, 4, 5; D4, D8). The schema folder before this one
-- (…_s2_order_grid_schema) adds, nullable and with no default: PortalOrderRequest.lineLayout and SalesOrder.lineLayout (the lines
-- grid's layout), PortalOrderRequestLine.clientKey (the grid's row key, unique per request), and the line's own delivery address
-- (shipTo, shipToAddressId) on PortalOrderRequestLine, SalesOrderLine and OrderChangeRequestLine.
--
-- REDEFINED here, each word for word but for the lines marked s2-grid:
--   factory_portal_order_request_guard       (latest body: 202612032065_owr_s2_ov1_guards): lineLayout is a draft column (both
--                                             doors) and changes on a SENT request too (both doors: how the lines are shown).
--   factory_portal_order_request_line_guard  (latest body: 202612032076_owr_b78_request_line_leather_guards): the office changes a
--                                             SENT line's own address (shipTo, shipToAddressId) with its other cells. The customer
--                                             still changes nothing of a SENT line but her own price.
-- NEW here:
--   factory_line_layout_ok(jsonb)            the layout's shape: an object of at most "hidden" (keys), "order" (keys) and
--                                             "labels" ({key: 1 to 40 trimmed characters}); a key is a built-in column's
--                                             (a letter, then up to 39 letters or digits) or "own:<uuid>"; each list each key once,
--                                             at most 200. Checked on PortalOrderRequest and SalesOrder (…_line_layout_check).
--   factory_line_ship_to_ok(jsonb)           a line's own address: the shape of the order's shipTo copy (sales/quotes/send.ts
--                                             shipToSnapshot): line1, postalCode, city (1 to 200 trimmed characters) and a
--                                             two-letter country, name, line2, province, contactName, phone optional (1 to 200);
--                                             nothing else. The address book entry only with the address. Checked on the three
--                                             line tables (…_ship_to_check). OrderChangeRequestLine's guard already refuses any
--                                             update: its address is written with the row only.
--   factory_portal_request_line_key_check    a line's grid row key: 1 to 64 letters, digits, "-" or "_"; set when the line is
--                                             written first or added to a line that has none, never changed or cleared afterwards.

CREATE OR REPLACE FUNCTION "factory_portal_order_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- B-CP-005: the parts sent later and who saved it last are draft columns too. OD s.1 (5): and the subject (both doors).
  -- owb G1 (a): and the order's picture, its three columns (both doors).
  -- s2-grid: and the lines grid's layout (both doors).
  draft_columns CONSTANT text[] := ARRAY['source', 'customerRef', 'shipToAddressId', 'requestedDate', 'note', 'currency', 'laterParts', 'lastEditedById', 'lastEditedAt', 'subject', 'pictureFileId', 'pictureSetAt', 'pictureSetById', 'version', 'updatedAt', 'lineLayout'];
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
  -- s2-grid: the lines grid's layout of a SENT request (both doors: how its lines are shown, never what they are).
  layout_columns CONSTANT text[] := ARRAY['lineLayout'];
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
        allowed := picture_columns || ARRAY['version', 'updatedAt'] || layout_columns; -- s2-grid
        IF (to_jsonb(NEW) - (kept || allowed)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || allowed)) THEN
          RAISE EXCEPTION 'portal: order request % was sent; the customer changes only its picture (the office names the style drafts it made for it)', OLD."number"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        -- owb-of-wf5 (the design's canEditOrder, sheet.js `can`): and its subject and wanted day (the office's head cells of a sent
        -- order); nothing else of the head (named after the earlier ones, so the words keep their start).
        allowed := ARRAY['styleIds'] || picture_columns || ARRAY['version', 'updatedAt'] || sent_head_columns || restrict_columns || layout_columns; -- owr-s2-fl4, s2-grid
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

CREATE OR REPLACE FUNCTION "factory_portal_order_request_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_id uuid;
  request_status text;
  own_price_columns CONSTANT text[] := ARRAY['brandUnitPrice', 'version', 'updatedAt']; -- owr-b-8 D6
  partner CONSTANT boolean := current_user = 'factory_partner_runtime'; -- owr-b-8 D6: the customer's portal
  office CONSTANT boolean := current_user = 'factory_runtime'; -- owb-of-wf3: the office (the API's office scope)
  hand_price_columns CONSTANT text[] := ARRAY['handUnitPrice', 'version', 'updatedAt']; -- owb-of-wf4: our price typed by hand
  -- owb-of-wf5: the columns of a SENT line the office changes (the design's cells: product, colour, words, garment type, pieces,
  -- sizing, choices, note) or takes out (removedAt, removedById) — never a price (unitPriceShown, brandUnitPrice, handUnitPrice),
  -- never its place, its request, its party or its creation.
  -- owr-b-78: + materialValueId (the leather of the line's choice, written with its choices or product by the office).
  -- s2-grid: + shipTo, shipToAddressId (the line's own delivery address, a cell of the office's grid on a sent order).
  sent_edit_columns CONSTANT text[] := ARRAY['styleId', 'colourwayId', 'sourceOrderLineId', 'note', 'kind', 'description', 'colourText', 'garmentType', 'quantity', 'byPerson', 'sizing', 'choices', 'materialValueId', 'removedAt', 'removedById', 'version', 'updatedAt', 'shipTo', 'shipToAddressId'];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    request_id := OLD."requestId";
    SELECT r."status"::text INTO request_status FROM "PortalOrderRequest" r WHERE r."tenantId" = OLD."tenantId" AND r."id" = request_id FOR SHARE;
  ELSE
    request_id := NEW."requestId";
    SELECT r."status"::text INTO request_status FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = request_id FOR SHARE;
  END IF;
  IF request_status IS NOT NULL AND request_status <> 'DRAFT'
     -- owr-b-8 D6: on a SENT request the customer's own price alone may change (with its version and time), by her portal only.
     AND NOT (TG_OP = 'UPDATE' AND request_status = 'SENT' AND partner
              AND (to_jsonb(NEW) - own_price_columns) = (to_jsonb(OLD) - own_price_columns))
     -- owb-of-wf3: on a SENT request the office ADDS a new line (the design's "+" on a sent order), with no price of either side
     -- (no customer's own price, no price shown: the factory's price is the order's, made at Confirm); it changes and removes none.
     AND NOT (TG_OP = 'INSERT' AND request_status = 'SENT' AND office
              AND NEW."brandUnitPrice" IS NULL AND NEW."unitPriceShown" IS NULL
              AND NEW."handUnitPrice" IS NULL) -- owb-of-wf4: no price of ours on it either (typed afterwards, below)
     -- owb-of-wf4: on a SENT request the office types OUR price by hand (the design's fprice of any life), that column alone (with
     -- its version and time).
     AND NOT (TG_OP = 'UPDATE' AND request_status = 'SENT' AND office
              AND (to_jsonb(NEW) - hand_price_columns) = (to_jsonb(OLD) - hand_price_columns))
     -- owb-of-wf5: on a SENT request the office changes a LIVE line's cells or takes it out (the design's canEditOrder: the office
     -- edits a sent order as a confirmed one; rec.js mayOut), those columns only — every price, its place and its creation stay;
     -- a line taken out stays out (no "Put it back" while SENT) and is changed no more.
     AND NOT (TG_OP = 'UPDATE' AND request_status = 'SENT' AND office AND OLD."removedAt" IS NULL
              AND (to_jsonb(NEW) - sent_edit_columns) = (to_jsonb(OLD) - sent_edit_columns)) THEN
    -- owr-b-8 D6: the words say what still changes while it is SENT (owb-of-wf3: and that the office adds a line; owb-of-wf4: and
    -- types our price; owb-of-wf5: and changes or takes out a line, never a price on it)
    RAISE EXCEPTION 'portal: the lines of order request % change only while it is a DRAFT (it is %); while it is SENT only the customer changes her own price, in her portal, and the office adds a new line with no price, changes or takes out a line (never a price on it) or types our price', request_id, request_status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  -- owb-of-wf4: OUR price is the factory's: the customer's portal never writes it (on a draft's line neither).
  IF partner AND ((TG_OP = 'INSERT' AND NEW."handUnitPrice" IS NOT NULL)
                  OR (TG_OP = 'UPDATE' AND NEW."handUnitPrice" IS DISTINCT FROM OLD."handUnitPrice")) THEN
    RAISE EXCEPTION 'portal: our price on request line % is typed by the factory only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end owb-of-wf4
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."requestId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."partyId", OLD."requestId", OLD."createdAt", OLD."createdById")
       OR NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: line % stays on its request; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."version" <> 1 THEN
    RAISE EXCEPTION 'portal: a new request line is at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."seq" < 1 OR NEW."unitPriceShown" < 0
     OR NEW."handUnitPrice" < 0 -- owb-of-wf4
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'portal: request line % has its place (1 or more), a price shown and our price of at least 0, a note of up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-CP-005: the kinds and their shapes, the customer's own price, the people of a by-person line.
  -- OD s.1 (2): a CATALOGUE line names its style, its colourway may wait (was: both). OD s.1 (3): a DESCRIBED line may have no
  -- words yet (was: required). OD s.1 (4): a MADE_TO_MEASURE line may have no garment type yet (was: required); still by person.
  IF (NEW."kind" = 'CATALOGUE' AND NEW."styleId" IS NULL)
     OR (NEW."kind" = 'MADE_TO_MEASURE' AND NOT NEW."byPerson")
     OR (NEW."colourwayId" IS NOT NULL AND NEW."styleId" IS NULL) THEN
    RAISE EXCEPTION 'portal: request line % (%) names its style when from the catalogue (its colourway may wait), its people when made to measure; a colourway only with its style', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (2)-(4)
  -- OD s.1 (5): made to measure exactly when its sizing says so (null sizing: not decided yet, never made to measure).
  IF (NEW."kind" = 'MADE_TO_MEASURE') <> (NEW."sizing" IS NOT DISTINCT FROM 'MADE_TO_MEASURE') THEN
    RAISE EXCEPTION 'portal: request line % is made to measure exactly when its sizing is MADE_TO_MEASURE (it is %, sized %)', NEW."id", NEW."kind", coalesce(NEW."sizing"::text, 'not yet')
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (5)
  IF (NEW."description" IS NOT NULL AND (btrim(NEW."description") = '' OR length(NEW."description") > 2000))
     OR (NEW."colourText" IS NOT NULL AND (btrim(NEW."colourText") = '' OR length(NEW."colourText") > 200))
     OR (NEW."garmentType" IS NOT NULL AND (btrim(NEW."garmentType") <> NEW."garmentType" OR NEW."garmentType" = '' OR length(NEW."garmentType") > 40))
     OR (NEW."quantity" IS NOT NULL AND (NEW."kind" <> 'DESCRIBED' OR NEW."quantity" < 1 OR NEW."quantity" > 100000))
     OR NEW."brandUnitPrice" < 0 THEN
    RAISE EXCEPTION 'portal: request line % has words of up to 2000, colours in words of up to 200, a garment type of 1 to 40 trimmed characters, a total of 1 to 100000 pieces only when described, its own price of at least 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."byPerson" AND NOT NEW."byPerson"
     AND EXISTS (SELECT 1 FROM "PortalOrderRequestPerson" p WHERE p."tenantId" = NEW."tenantId" AND p."lineId" = NEW."id") THEN
    RAISE EXCEPTION 'portal: request line % has its people; remove them before it is no longer by person', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end B-CP-005
  -- OD s.1 (1): the line's open choices, names only: none (null), or 1 to 10 {topic, options, picked} (factory_portal_draft_choices_ok).
  IF NEW."choices" IS NOT NULL AND NOT "factory_portal_draft_choices_ok"(NEW."choices") THEN
    RAISE EXCEPTION 'portal: request line % has its open choices as 1 to 10 entries, each a topic of 1 to 60 trimmed characters, 2 to 6 distinct options of 1 to 60 trimmed characters, and the one picked (one of them) or none yet; no choice at all is null', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (1)
  RETURN NULL;
END
$$;

-- s2-grid: the lines grid's layout (see the head).
CREATE OR REPLACE FUNCTION "factory_line_layout_ok"(layout jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  key_pattern CONSTANT text := '^([a-z][A-Za-z0-9]{0,39}|own:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$';
  part text;
  list jsonb;
BEGIN
  IF layout IS NULL THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(layout) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(layout) k WHERE k NOT IN ('hidden', 'order', 'labels')) THEN
    RETURN false;
  END IF;
  FOREACH part IN ARRAY ARRAY['hidden', 'order'] LOOP
    list := layout -> part;
    IF list IS NOT NULL THEN
      IF jsonb_typeof(list) <> 'array' OR jsonb_array_length(list) > 200
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(list) e WHERE jsonb_typeof(e) <> 'string' OR NOT (e #>> '{}') ~ key_pattern)
         OR (SELECT count(DISTINCT e #>> '{}') FROM jsonb_array_elements(list) e) <> jsonb_array_length(list) THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;
  list := layout -> 'labels';
  IF list IS NOT NULL THEN
    IF jsonb_typeof(list) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(list)) > 200
       OR EXISTS (SELECT 1 FROM jsonb_each(list) e
                  WHERE NOT e.key ~ key_pattern OR jsonb_typeof(e.value) <> 'string'
                     OR btrim(e.value #>> '{}') <> (e.value #>> '{}') OR length(e.value #>> '{}') NOT BETWEEN 1 AND 40) THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION "factory_line_layout_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT "factory_line_layout_ok"(NEW."lineLayout") THEN
    RAISE EXCEPTION 'sales: % % keeps its lines grid''s layout as hidden and order (each a list of column keys, each once, at most 200) and labels (a column key to 1 to 40 trimmed characters), nothing else', TG_TABLE_NAME, NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PortalOrderRequest_line_layout_check" AFTER INSERT OR UPDATE OF "lineLayout" ON "PortalOrderRequest"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_layout_check"();
CREATE TRIGGER "SalesOrder_line_layout_check" AFTER INSERT OR UPDATE OF "lineLayout" ON "SalesOrder"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_layout_check"();

-- s2-grid: a line's own delivery address (see the head).
CREATE OR REPLACE FUNCTION "factory_line_ship_to_ok"(address jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  field text;
BEGIN
  IF address IS NULL THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(address) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(address) k WHERE k NOT IN ('name', 'line1', 'line2', 'postalCode', 'city', 'province', 'country', 'contactName', 'phone')) THEN
    RETURN false;
  END IF;
  FOREACH field IN ARRAY ARRAY['line1', 'postalCode', 'city'] LOOP
    IF jsonb_typeof(address -> field) IS DISTINCT FROM 'string' THEN
      RETURN false;
    END IF;
  END LOOP;
  IF jsonb_typeof(address -> 'country') IS DISTINCT FROM 'string' OR NOT (address ->> 'country') ~ '^[A-Z]{2}$' THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(address) e
             WHERE e.key <> 'country'
               AND (jsonb_typeof(e.value) <> 'string' OR btrim(e.value #>> '{}') <> (e.value #>> '{}') OR length(e.value #>> '{}') NOT BETWEEN 1 AND 200)) THEN
    RETURN false;
  END IF;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION "factory_line_ship_to_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT "factory_line_ship_to_ok"(NEW."shipTo") OR (NEW."shipToAddressId" IS NOT NULL AND NEW."shipTo" IS NULL) THEN
    RAISE EXCEPTION 'sales: % % has its own delivery address as the order''s copy is kept (line1, postalCode, city, a two-letter country; name, line2, province, contactName, phone optional), the address it was copied from only with it', TG_TABLE_NAME, NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PortalOrderRequestLine_ship_to_check" AFTER INSERT OR UPDATE OF "shipTo", "shipToAddressId" ON "PortalOrderRequestLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_ship_to_check"();
CREATE TRIGGER "SalesOrderLine_ship_to_check" AFTER INSERT OR UPDATE OF "shipTo", "shipToAddressId" ON "SalesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_ship_to_check"();
CREATE TRIGGER "OrderChangeRequestLine_ship_to_check" AFTER INSERT OR UPDATE OF "shipTo", "shipToAddressId" ON "OrderChangeRequestLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_ship_to_check"();

-- s2-grid: a line's grid row key (see the head).
CREATE OR REPLACE FUNCTION "factory_portal_request_line_key_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."clientKey" IS NOT NULL AND NOT NEW."clientKey" ~ '^[A-Za-z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'portal: request line % has a grid row key of 1 to 64 letters, digits, - or _', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."clientKey" IS NOT NULL AND NEW."clientKey" IS DISTINCT FROM OLD."clientKey" THEN
    RAISE EXCEPTION 'portal: request line % keeps its grid row key', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PortalOrderRequestLine_key_check" AFTER INSERT OR UPDATE OF "clientKey" ON "PortalOrderRequestLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_portal_request_line_key_check"();
