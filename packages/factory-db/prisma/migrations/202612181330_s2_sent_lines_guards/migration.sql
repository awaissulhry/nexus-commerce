-- Written by hand (Prisma does not model functions). No table, no column, no grant and no policy changes.
--
-- Owner round 2026-12-17, session 2, PR 4 ("Lines like spreadsheet tabs"; plan N8/N10, the lead's yes of 2026-12-17). Two moves of the
-- OFFICE (factory_runtime) on the lines of a SENT request, and a person counted before anyone named it.
--
-- REDEFINED here, each word for word but for the lines marked s2-sent-lines:
--   factory_portal_order_request_line_guard    (latest body: 202612181002_s2_order_grid_guards): the office puts a line it took out of a
--                                               SENT request back — removedAt and removedById go empty, with the version and the time,
--                                               and nothing else of the line changes in that write.
--   factory_portal_order_request_person_guard  (latest body: 202611190104_customer_page_guards): a made-to-measure row typed "3" has
--                                               three people before they are named: a person may have NO NAME YET (an empty name; the
--                                               screens say "Person 2" by its place) while it has no number, note, size or sheet and
--                                               is measured LATER. On a SENT request the office adds and takes away such people, and
--                                               only such: a person with anything filled in stays, and no person is changed.
-- The customer's portal (factory_partner_runtime) is refused both on a SENT request, by name; on its own DRAFT it adds, changes and takes
-- away lines and people as before. Their triggers stay as they are.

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
  put_back_columns CONSTANT text[] := ARRAY['removedAt', 'removedById', 'version', 'updatedAt']; -- s2-sent-lines: "Put it back" of a SENT line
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
              AND (to_jsonb(NEW) - sent_edit_columns) = (to_jsonb(OLD) - sent_edit_columns))
     -- s2-sent-lines: on a SENT request the office puts a line taken out back: who took it out and when go empty (with its version and
     -- time), nothing else of it changes in the same write. This replaces "a line taken out stays out" just above, for the office alone.
     AND NOT (TG_OP = 'UPDATE' AND request_status = 'SENT' AND office
              AND OLD."removedAt" IS NOT NULL AND NEW."removedAt" IS NULL AND NEW."removedById" IS NULL
              AND (to_jsonb(NEW) - put_back_columns) = (to_jsonb(OLD) - put_back_columns)) THEN
    -- s2-sent-lines: the customer's portal (factory_partner_runtime) never puts a line of a SENT request back: said by itself.
    IF partner AND TG_OP = 'UPDATE' AND request_status = 'SENT' AND OLD."removedAt" IS NOT NULL AND NEW."removedAt" IS NULL THEN
      RAISE EXCEPTION 'portal: a line taken out of order request %, which is SENT, is put back by the factory only', request_id
        USING ERRCODE = 'check_violation';
    END IF;
    -- end s2-sent-lines
    -- owr-b-8 D6: the words say what still changes while it is SENT (owb-of-wf3: and that the office adds a line; owb-of-wf4: and
    -- types our price; owb-of-wf5: and changes or takes out a line, never a price on it)
    -- (s2-sent-lines: and puts back a line taken out)
    RAISE EXCEPTION 'portal: the lines of order request % change only while it is a DRAFT (it is %); while it is SENT only the customer changes her own price, in her portal, and the office adds a new line with no price, changes or takes out a line (never a price on it), puts back a line taken out (nothing else of it changes then) or types our price', request_id, request_status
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

CREATE OR REPLACE FUNCTION "factory_portal_order_request_person_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_id uuid;
  request_status text;
  line_request uuid;
  line_by_person boolean;
  file_record_type text;
  file_record uuid;
  file_category text;
  file_status text;
  partner CONSTANT boolean := current_user = 'factory_partner_runtime'; -- s2-sent-lines: the customer's portal
  office CONSTANT boolean := current_user = 'factory_runtime'; -- s2-sent-lines: the office (the API's office scope)
  blank_person boolean := false; -- s2-sent-lines: the person added or taken away is one nobody filled in yet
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
  -- s2-sent-lines: a person nobody filled in yet — no name (an empty one), no number, no note, no size, no sheet, measured later.
  IF TG_OP = 'INSERT' THEN
    blank_person := NEW."name" = '' AND NEW."number" IS NULL AND NEW."note" IS NULL AND NEW."size" IS NULL AND NEW."measurementFileId" IS NULL AND NEW."measureBy" = 'LATER';
  ELSIF TG_OP = 'DELETE' THEN
    blank_person := OLD."name" = '' AND OLD."number" IS NULL AND OLD."note" IS NULL AND OLD."size" IS NULL AND OLD."measurementFileId" IS NULL AND OLD."measureBy" = 'LATER';
  END IF;
  -- end s2-sent-lines
  IF request_status IS NOT NULL AND request_status <> 'DRAFT'
     -- s2-sent-lines: on a SENT request the office alone adds people nobody filled in yet, or takes such people away (the number typed on a
     -- made-to-measure row); it changes none, and a person with anything filled in is neither added nor taken away.
     AND NOT (request_status = 'SENT' AND office AND TG_OP IN ('INSERT', 'DELETE') AND blank_person) THEN
    -- s2-sent-lines: the customer's portal (factory_partner_runtime) changes no people of a SENT request: said by itself.
    IF partner AND request_status = 'SENT' THEN
      RAISE EXCEPTION 'portal: the people of order request % change only while it is a DRAFT (it is SENT); while it is SENT the number of people is changed by the factory only', request_id
        USING ERRCODE = 'check_violation';
    END IF;
    -- s2-sent-lines: the words say what still changes while it is SENT
    RAISE EXCEPTION 'portal: the people of order request % change only while it is a DRAFT (it is %); while it is SENT the office only adds or takes away people nobody filled in yet (no name, number, note, size or sheet, measured later)', request_id, request_status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."requestId", NEW."lineId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."partyId", OLD."requestId", OLD."lineId", OLD."createdAt", OLD."createdById")
       OR NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: person % stays on its line of its request; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."version" <> 1 THEN
    RAISE EXCEPTION 'portal: a new person of a request line is at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."requestId", l."byPerson" INTO line_request, line_by_person
    FROM "PortalOrderRequestLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."lineId";
  IF FOUND AND (line_request <> NEW."requestId" OR NOT line_by_person) THEN
    RAISE EXCEPTION 'portal: person % is on a by-person line of its own request', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."seq" < 1
     OR btrim(NEW."name") <> NEW."name" OR length(NEW."name") > 120
     -- s2-sent-lines: no name yet (an empty one) only while nothing else of the person is filled in and the measures come later
     OR (NEW."name" = '' AND (NEW."number" IS NOT NULL OR NEW."note" IS NOT NULL OR NEW."size" IS NOT NULL OR NEW."measurementFileId" IS NOT NULL OR NEW."measureBy" <> 'LATER'))
     OR (NEW."number" IS NOT NULL AND (btrim(NEW."number") <> NEW."number" OR NEW."number" = '' OR length(NEW."number") > 10))
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'portal: person % has its place (1 or more), a name of 1 to 120 trimmed characters, a number of up to 10, a note of up to 1000; no name yet only while nothing else is filled in and the measures come later', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."measureBy" = 'SIZE') <> (NEW."size" IS NOT NULL)
     OR (NEW."measureBy" = 'SHEET') <> (NEW."measurementFileId" IS NOT NULL)
     OR (NEW."size" IS NOT NULL AND (btrim(NEW."size") <> NEW."size" OR NEW."size" = '' OR length(NEW."size") > 40)) THEN
    RAISE EXCEPTION 'portal: person % is measured by a size (1 to 40 trimmed characters), a measurement sheet or later, exactly one way (%)', NEW."id", NEW."measureBy"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."measurementFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."measurementFileId" IS DISTINCT FROM OLD."measurementFileId") THEN
    SELECT f."recordType", f."recordId", f."category"::text, f."status"::text INTO file_record_type, file_record, file_category, file_status
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."measurementFileId";
    IF NOT FOUND OR file_status = 'DELETED' OR file_category IS DISTINCT FROM 'MEASUREMENTS'
       OR NOT ((file_record_type = 'PortalOrderRequest' AND file_record = NEW."requestId")
               OR (file_record_type = 'PortalOrderRequestLine'
                   AND EXISTS (SELECT 1 FROM "PortalOrderRequestLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = file_record AND l."requestId" = NEW."requestId"))) THEN
      RAISE EXCEPTION 'portal: the measurement sheet of person % is a measurement sheet of its own request', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
