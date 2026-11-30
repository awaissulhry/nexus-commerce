-- Written by hand (Prisma does not model triggers). It comes between the generated schema folder that adds the column
-- (202611300900_owb_wf4_hand_price) and the regenerated policy migration (202611300902_owb_wf4_policies; check-policy-parity: the
-- newest migration is a policy migration). When the migrations are renumbered, keep this file as it is under its new timestamp
-- (between its schema and policy folders; out of prisma/migrations while `npm run migration` runs).

-- Walk fix owb-of-wf4 (S2, "a SENT office order as the design: our price"): the Owner, 2026-11-30, "Follow the design" (prototype
-- sheet.js:110 fprice and rec.js:328 lineMay: the office with the price right types OUR price on a line of any life; core.js
-- sheetSetLine / priceBack: typed by hand, or back to the agreed price). The column "handUnitPrice" is additive (lead 88's yes).
-- apps/factory-api checks it first and answers in words (modules/pricing prices-writes.ts: the price right, orders.manage over the
-- order, the request still DRAFT or SENT, the line at the version read); this rule is the last word, for every login.
--
--   factory_portal_order_request_line_guard   REDEFINED from its newest body (…_owb_wf3_sent_line_guards, 202611300700), word for
--                                             word but for the lines marked owb-of-wf4:
--                                             - OUR price is the factory's: the customer's portal (factory_partner_runtime) never
--                                               writes "handUnitPrice" — not on a new line, not on a draft's line, never after Send;
--                                             - while the request is SENT, the office (factory_runtime) changes that one column of a
--                                               line (with its version and time), as the customer changes her own price (D6);
--                                             - the office's new line on a SENT request (owb-of-wf3) comes with no price of ours
--                                               either (it is typed afterwards, through the rule above);
--                                             - our price is at least 0.
--                                             Every other column of a sent line stays as it was; ACCEPTED, REFUSED and WITHDRAWN
--                                             freeze everything, our price too. Its trigger stays as it is.
-- NOT here: factory_portal_order_request_size_guard and factory_portal_order_request_guard stay as they are (a price of ours moves
-- only the line's version). No grant opens: both runtimes already update request lines (ownership/portal-sales.json).

CREATE OR REPLACE FUNCTION "factory_portal_order_request_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_id uuid;
  request_status text;
  own_price_columns CONSTANT text[] := ARRAY['brandUnitPrice', 'version', 'updatedAt']; -- owr-b-8 D6
  partner CONSTANT boolean := current_user = 'factory_partner_runtime'; -- owr-b-8 D6: the customer's portal
  office CONSTANT boolean := current_user = 'factory_runtime'; -- owb-of-wf3: the office (the API's office scope)
  hand_price_columns CONSTANT text[] := ARRAY['handUnitPrice', 'version', 'updatedAt']; -- owb-of-wf4: our price typed by hand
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
              AND (to_jsonb(NEW) - hand_price_columns) = (to_jsonb(OLD) - hand_price_columns)) THEN
    -- owr-b-8 D6: the words say what still changes while it is SENT (owb-of-wf3: and that the office adds a line; owb-of-wf4: and
    -- types our price)
    RAISE EXCEPTION 'portal: the lines of order request % change only while it is a DRAFT (it is %); while it is SENT only the customer changes her own price, in her portal, and the office adds a new line with no price or types our price', request_id, request_status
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
