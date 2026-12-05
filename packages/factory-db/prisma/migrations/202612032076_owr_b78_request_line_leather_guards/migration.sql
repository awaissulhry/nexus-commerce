-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Lane owr-, BASE: owr-b-78 (the lead, 12-05 — a data bug: a Draft / Sent line's leather picked as a choice was dropped at Confirm).
-- The leather of a request line, PortalOrderRequestLine.materialValueId, is now WRITTEN when the line's material choice (or its product)
-- changes (portal-ordering/requests.ts changeLine; choice-leather.ts: this style's MATERIAL value of that name, or none), so the ONE
-- price function and the Confirm read it as they do. The office changes a SENT line's choices and product (owb-of-wf5); its leather now
-- goes with them: materialValueId joins the office's SENT-editable columns. The customer still changes nothing of a SENT line but her
-- own price (owr-b-8 D6), so this is the office's only.
--
-- REDEFINED here: factory_portal_order_request_line_guard (latest body: 202611301000_owb_wf5_sent_edit_guards) — word for word but for
-- the line marked owr-b-78 (sent_edit_columns + 'materialValueId'). The leather check (factory_portal_request_line_material_check,
-- 202611290112_owr_book_prices_guards) is unchanged: a leather is one its style offers, written with the style in one update.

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
  sent_edit_columns CONSTANT text[] := ARRAY['styleId', 'colourwayId', 'sourceOrderLineId', 'note', 'kind', 'description', 'colourText', 'garmentType', 'quantity', 'byPerson', 'sizing', 'choices', 'materialValueId', 'removedAt', 'removedById', 'version', 'updatedAt'];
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


