-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Owner round 2026-12-17, session 2, PR 3 (plan item 8; reviews 8 and 17): the change asks widened. The schema folder …_s2_order_line_ask_schema
-- added the columns: OrderChangeRequestLine.note, materialText, shipToAsOrder (shipTo, shipToAddressId: …_s2_order_grid_schema) and
-- OrderChangeRequest.addsToId.
--
-- REDEFINED, its newest body (…_order_apply_guards) word for word with the s2-lines-tabs lines added:
--   factory_order_change_request_line_guard   a CHANGE may ask something of a line as a whole: its note, its material, where it goes. One row of
--                                             the line with no size, its pieces as they are; no other row says any of them. Written with the
--                                             request, never changed (as before). The address' shape: OrderChangeRequestLine_ship_to_check; the
--                                             lengths: OrderChangeRequestLine_asked_words.
-- NEW:
--   factory_order_change_request_adds_to      + trigger OrderChangeRequest_adds_to: a change that takes another one in names a CHANGE of the SAME
--                                             order, withdrawn in the same write (its customer: the reference; once: the unique). The whole row
--                                             compare of factory_order_change_request_guard already keeps it as it was written.

CREATE OR REPLACE FUNCTION "factory_order_change_request_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_status text;
  request_kind text;
  request_order uuid;
  line_order uuid;
  -- B-PR-23
  line_style uuid;
  line_colourway uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'portal: what change request % asked is never changed or removed', OLD."requestId"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."status"::text, r."kind"::text, r."orderId" INTO request_status, request_kind, request_order
    FROM "OrderChangeRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."requestId" FOR SHARE;
  IF FOUND AND request_status <> 'OPEN' THEN
    RAISE EXCEPTION 'portal: change request % is %; what it asks is written while it is OPEN', NEW."requestId", request_status
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: and the line's style and colourway.
  SELECT l."orderId", l."styleId", l."colourwayId" INTO line_order, line_style, line_colourway
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."orderLineId";
  IF request_order IS NOT NULL AND line_order IS NOT NULL AND line_order <> request_order THEN
    RAISE EXCEPTION 'portal: change request % asks for a line of its own order', NEW."requestId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quantity" < 0 OR NEW."quantity" > 100000 OR NEW."quantityBefore" < 0 OR NEW."quantityBefore" > 100000
     OR (request_kind = 'CANCEL' AND NEW."quantity" <> 0)
     -- B-PR-23: a change asks a different number, or the same number in another colourway.
     -- s2-lines-tabs: or something of the line as a whole.
     OR (request_kind = 'CHANGE' AND NEW."quantity" = NEW."quantityBefore" AND NEW."colourwayId" IS NULL
         AND NEW."note" IS NULL AND NEW."materialText" IS NULL AND NEW."shipTo" IS NULL AND NEW."shipToAsOrder" IS NULL)
     OR (NEW."size" IS NOT NULL AND (btrim(NEW."size") <> NEW."size" OR NEW."size" = '' OR length(NEW."size") > 40)) THEN
    RAISE EXCEPTION 'portal: change request % (%) asks 0 to 100000 pieces, before and asked: a cancel asks 0, a change a different number; a size of 1 to 40 trimmed characters', NEW."requestId", request_kind
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: another colourway only on a change: of the line's own style (the colourway's reference key), both or neither, not
  -- the one the line has.
  IF (NEW."styleId" IS NULL) <> (NEW."colourwayId" IS NULL)
     OR (NEW."colourwayId" IS NOT NULL AND request_kind IS NOT NULL AND request_kind <> 'CHANGE')
     OR (NEW."colourwayId" IS NOT NULL AND line_style IS NOT NULL AND (NEW."styleId" <> line_style OR NEW."colourwayId" = line_colourway)) THEN
    RAISE EXCEPTION 'portal: change request % asks another colourway only on a change: one of the line''s own style (style and colourway, both or neither), not the one the line has', NEW."requestId"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: a rush, a pause or a resume asks for the whole order (no lines); a split shipment's first part ships 1 to the
  -- pieces of each cell; a sample round names one line.
  IF request_kind IN ('RUSH', 'HOLD', 'RESUME')
     OR (request_kind = 'SPLIT_SHIPMENT' AND (NEW."quantity" < 1 OR NEW."quantity" > NEW."quantityBefore"))
     OR (request_kind = 'SAMPLE_ROUND'
         AND EXISTS (SELECT 1 FROM "OrderChangeRequestLine" x WHERE x."tenantId" = NEW."tenantId" AND x."requestId" = NEW."requestId" AND x."id" <> NEW."id")) THEN
    RAISE EXCEPTION 'portal: change request % (%): a rush, a pause or a resume asks for the whole order (no lines), a split shipment''s first part ships 1 to the pieces of each cell, a sample round names one line', NEW."requestId", request_kind
      USING ERRCODE = 'check_violation';
  END IF;
  -- s2-lines-tabs: a change's row with no size asks something of the line as a whole (its note, its material, where it goes): its
  -- pieces as they are, the line's own colour, one such row per line. Only such a row says any of them.
  IF request_kind = 'CHANGE' AND NEW."size" IS NULL AND NEW."colourwayId" IS NULL
     AND (NEW."note" IS NOT NULL OR NEW."materialText" IS NOT NULL OR NEW."shipTo" IS NOT NULL OR NEW."shipToAsOrder" IS NOT NULL) THEN
    IF NEW."quantity" <> NEW."quantityBefore"
       OR NEW."shipToAsOrder" IS FALSE OR (NEW."shipToAsOrder" AND NEW."shipTo" IS NOT NULL)
       OR (NEW."materialText" IS NOT NULL AND btrim(NEW."materialText") = '')
       OR EXISTS (SELECT 1 FROM "OrderChangeRequestLine" x
                   WHERE x."tenantId" = NEW."tenantId" AND x."requestId" = NEW."requestId" AND x."orderLineId" = NEW."orderLineId" AND x."size" IS NULL AND x."id" <> NEW."id") THEN
      RAISE EXCEPTION 'portal: change request % asks a line''s note, material or address in one row of the line, its pieces as they are; its own address or the order''s, not both', NEW."requestId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."note" IS NOT NULL OR NEW."materialText" IS NOT NULL OR NEW."shipTo" IS NOT NULL OR NEW."shipToAddressId" IS NOT NULL OR NEW."shipToAsOrder" IS NOT NULL THEN
    RAISE EXCEPTION 'portal: change request % (%) asks a line''s note, material or address only on a change, in a row with no size', NEW."requestId", request_kind
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-SA-005: a design change names each of its lines once (a null size is no key of the unique), as a whole (no size), the
  -- pieces as they are; at least one line: OrderChangeRequest_design_has_lines, at commit.
  IF request_kind = 'DESIGN'
     AND (NEW."size" IS NOT NULL OR NEW."quantity" <> NEW."quantityBefore"
          OR EXISTS (SELECT 1 FROM "OrderChangeRequestLine" x
                      WHERE x."tenantId" = NEW."tenantId" AND x."requestId" = NEW."requestId" AND x."orderLineId" = NEW."orderLineId" AND x."id" <> NEW."id")) THEN
    RAISE EXCEPTION 'portal: design change request % names each of its lines once, as a whole (no size), the pieces as they are', NEW."requestId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION "factory_order_change_request_adds_to"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  earlier record;
BEGIN
  SELECT r."kind"::text AS kind, r."orderId" AS order_id, r."status"::text AS status INTO earlier
    FROM "OrderChangeRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."addsToId";
  IF NOT FOUND OR NEW."kind"::text <> 'CHANGE' OR earlier.kind <> 'CHANGE' OR earlier.order_id <> NEW."orderId" OR earlier.status <> 'WITHDRAWN' THEN
    RAISE EXCEPTION 'portal: change request % takes in a change of its own order, withdrawn in the same write', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "OrderChangeRequest_adds_to" AFTER INSERT ON "OrderChangeRequest"
  FOR EACH ROW WHEN (NEW."addsToId" IS NOT NULL)
  EXECUTE FUNCTION "factory_order_change_request_adds_to"();
