-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Owner round 2026-12-17, session 2, PR 3 ("the Lines tabs after Confirm"; plan item 7, O1; the lead's conditions 12-17). The schema folder
-- before this one (…_s2_order_line_ask_schema) adds the table "OrderLineAsk": a new line the customer asks for after Confirm.
--
-- NEW here:
--   factory_order_line_ask_guard             + triggers OrderLineAsk_guard, OrderLineAsk_no_truncate, OrderLineAsk_ship_to_check (the line
--                                            address check of …_s2_order_grid_guards):
--     INSERT    born ASKED, unanswered, at version 1, on an order whose lines may change (CONFIRMED, IN_PRODUCTION, READY); one that repeats
--               an earlier ask names a REFUSED or WITHDRAWN one of the same order.
--     UPDATE    the customer changes what it asks while it waits (the partner role only) and withdraws it (ASKED → WITHDRAWN). Another
--               role withdraws it only when its order is CANCELLED or CLOSED: it ended with its order, nobody answered it. The office
--               answers it once (never the partner role): ASKED → CONFIRMED with the line of the SAME order it became, or ASKED →
--               REFUSED with a reason. Its order, customer, row key, earlier ask and creation never change; the version goes up by one.
--               CONFIRMED, REFUSED and WITHDRAWN never change again.
--     DELETE    refused. TRUNCATE refused.
--     every row the shape of a grid row: a style for a catalogue row, a colour only with its style; words of up to 2000, colours in words of
--               up to 200, a garment type and a size of 1 to 40 trimmed characters, 1 to 100000 pieces, a note of up to 1000; a made-to-
--               measure row has no size and no pieces; the choices as a draft line's; the own values an object of at most 40 entries by
--               column id, each a text of up to 1000, a number or yes / no.
-- An ask holds no price: the table has no such column.
--   SalesOrderLine_customer_words, OrderChangeRequestLine_asked_words   the customer's own words on a confirmed line and on a change asked:
--                                            never blank; a note of up to 1000, a material of up to 200, a size of up to 100 characters.
--   factory_colourway_brand_check            + trigger Colourway_brand_check: a colour added to a product for ONE customer (D7) names that
--                                            customer once, at its making: on a product of our own range, or on that customer's own.

CREATE FUNCTION "factory_order_line_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  cells CONSTANT text[] := ARRAY['kind', 'styleId', 'colourwayId', 'description', 'garmentType', 'colourText', 'size', 'quantity', 'choices', 'note', 'ownValues', 'shipTo', 'shipToAddressId', 'version', 'updatedAt'];
  withdraw CONSTANT text[] := ARRAY['status', 'withdrawnAt', 'version', 'updatedAt'];
  confirm CONSTANT text[] := ARRAY['status', 'answeredAt', 'answeredById', 'salesOrderLineId', 'version', 'updatedAt'];
  refuse CONSTANT text[] := ARRAY['status', 'answeredAt', 'answeredById', 'refuseReason', 'version', 'updatedAt'];
  was jsonb;
  now_is jsonb;
  order_status text;
  line_order uuid;
  earlier_order uuid;
  earlier_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'portal: new-line ask % is confirmed, refused or withdrawn, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status"::text <> 'ASKED' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."refuseReason" IS NOT NULL
       OR NEW."withdrawnAt" IS NOT NULL OR NEW."salesOrderLineId" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'portal: a new-line ask is born ASKED, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId";
    IF FOUND AND order_status NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY') THEN
      RAISE EXCEPTION 'portal: a new line is asked while its order is CONFIRMED, IN_PRODUCTION or READY (it is %)', order_status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."againOfId" IS NOT NULL THEN
      SELECT a."orderId", a."status"::text INTO earlier_order, earlier_status FROM "OrderLineAsk" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."againOfId";
      IF NOT FOUND OR earlier_order <> NEW."orderId" OR earlier_status NOT IN ('REFUSED', 'WITHDRAWN') THEN
        RAISE EXCEPTION 'portal: new-line ask % asks again for a refused or withdrawn one of its own order', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."status"::text <> 'ASKED' THEN
      RAISE EXCEPTION 'portal: new-line ask % is %; it never changes again', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The same version again: a second statement of one write (a JSON cell cleared in SQL).
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: the version of new-line ask % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    was := to_jsonb(OLD) - 'tenantId';
    now_is := to_jsonb(NEW) - 'tenantId';
    CASE NEW."status"::text
      WHEN 'ASKED' THEN
        IF NOT partner OR (now_is - cells) IS DISTINCT FROM (was - cells) THEN
          RAISE EXCEPTION 'portal: what new-line ask % asks is changed by its customer only, while it waits; nothing else of it changes', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
      WHEN 'WITHDRAWN' THEN
        IF NEW."withdrawnAt" IS NULL OR (now_is - withdraw) IS DISTINCT FROM (was - withdraw) THEN
          RAISE EXCEPTION 'portal: new-line ask % is withdrawn with when; nothing else of it changes', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        -- Not by its customer: only because its order ended while it waited (a system cancel, the close). An open order's is answered.
        IF NOT partner THEN
          SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId";
          IF NOT FOUND OR order_status NOT IN ('CANCELLED', 'CLOSED') THEN
            RAISE EXCEPTION 'portal: new-line ask % is withdrawn by its customer; by the factory only when its order is CANCELLED or CLOSED (it is %)', OLD."id", order_status
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
      WHEN 'CONFIRMED' THEN
        IF partner OR NEW."answeredAt" IS NULL OR NEW."answeredById" IS NULL OR NEW."salesOrderLineId" IS NULL OR (now_is - confirm) IS DISTINCT FROM (was - confirm) THEN
          RAISE EXCEPTION 'portal: new-line ask % is confirmed by the office, with when, who and the order line it became; nothing else of it changes', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
        IF NOT FOUND OR line_order <> NEW."orderId" THEN
          RAISE EXCEPTION 'portal: new-line ask % became a line of its own order', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        IF partner OR NEW."answeredAt" IS NULL OR NEW."answeredById" IS NULL OR NEW."refuseReason" IS NULL
           OR btrim(NEW."refuseReason") = '' OR length(NEW."refuseReason") > 2000 OR (now_is - refuse) IS DISTINCT FROM (was - refuse) THEN
          RAISE EXCEPTION 'portal: new-line ask % is refused by the office, with when, who and a reason of 1 to 2000 characters; nothing else of it changes', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
    END CASE;
    IF NEW."status"::text <> 'ASKED' THEN
      RETURN NULL;
    END IF;
  END IF;

  IF NEW."clientKey" IS NOT NULL AND NOT NEW."clientKey" ~ '^[A-Za-z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'portal: new-line ask % has a grid row key of 1 to 64 letters, digits, - or _', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind"::text = 'CATALOGUE' AND NEW."styleId" IS NULL)
     OR (NEW."colourwayId" IS NOT NULL AND NEW."styleId" IS NULL)
     OR (NEW."kind"::text = 'MADE_TO_MEASURE' AND (NEW."size" IS NOT NULL OR NEW."quantity" IS NOT NULL)) THEN
    RAISE EXCEPTION 'portal: new-line ask % (%) names its style when from the catalogue, a colour only with its style, no size and no pieces when made to measure', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."description" IS NOT NULL AND (btrim(NEW."description") = '' OR length(NEW."description") > 2000))
     OR (NEW."colourText" IS NOT NULL AND (btrim(NEW."colourText") = '' OR length(NEW."colourText") > 200))
     OR (NEW."garmentType" IS NOT NULL AND (btrim(NEW."garmentType") <> NEW."garmentType" OR NEW."garmentType" = '' OR length(NEW."garmentType") > 40))
     OR (NEW."size" IS NOT NULL AND (btrim(NEW."size") <> NEW."size" OR NEW."size" = '' OR length(NEW."size") > 40))
     OR (NEW."quantity" IS NOT NULL AND (NEW."quantity" < 1 OR NEW."quantity" > 100000))
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'portal: new-line ask % has words of up to 2000, colours in words of up to 200, a garment type and a size of 1 to 40 trimmed characters, 1 to 100000 pieces, a note of up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."choices" IS NOT NULL AND NOT "factory_portal_draft_choices_ok"(NEW."choices") THEN
    RAISE EXCEPTION 'portal: new-line ask % has its choices as a draft line has them', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ownValues" IS NOT NULL
     AND (jsonb_typeof(NEW."ownValues") <> 'object'
          OR (SELECT count(*) FROM jsonb_object_keys(NEW."ownValues")) > 40
          OR EXISTS (SELECT 1 FROM jsonb_each(NEW."ownValues") e
                      WHERE NOT e.key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         OR jsonb_typeof(e.value) NOT IN ('string', 'number', 'boolean')
                         OR length(e.value #>> '{}') > 1000)) THEN
    RAISE EXCEPTION 'portal: new-line ask % has its own values by column id, at most 40, each a text of up to 1000, a number or yes / no', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderLineAsk_guard" AFTER INSERT OR UPDATE OR DELETE ON "OrderLineAsk"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_line_ask_guard"();
CREATE TRIGGER "OrderLineAsk_no_truncate" BEFORE TRUNCATE ON "OrderLineAsk"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_order_workflow_refuse_truncate"();
CREATE TRIGGER "OrderLineAsk_ship_to_check" AFTER INSERT OR UPDATE OF "shipTo", "shipToAddressId" ON "OrderLineAsk"
  FOR EACH ROW EXECUTE FUNCTION "factory_line_ship_to_check"();

-- ---- the customer's own words on a confirmed line, and on a change asked -------------------------------------------------------------
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_customer_words" CHECK (
  ("customerNote" IS NULL OR (btrim("customerNote") <> '' AND length("customerNote") <= 1000))
  AND ("materialText" IS NULL OR (btrim("materialText") <> '' AND length("materialText") <= 200))
  AND ("sizeText" IS NULL OR (btrim("sizeText") <> '' AND length("sizeText") <= 100))
);
-- A change asked may take the note off the line (an empty text), so only its length is held.
ALTER TABLE "OrderChangeRequestLine" ADD CONSTRAINT "OrderChangeRequestLine_asked_words" CHECK (
  ("note" IS NULL OR length("note") <= 1000) AND ("materialText" IS NULL OR length("materialText") <= 200)
);

-- ---- a colour made for one customer -----------------------------------------------------------------------------------------------------
CREATE FUNCTION "factory_colourway_brand_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  style_brand uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."brandPartyId" IS DISTINCT FROM OLD."brandPartyId" THEN
      RAISE EXCEPTION 'product: the customer colour % was made for never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW."brandPartyId" IS NOT NULL THEN
    SELECT s."brandPartyId" INTO style_brand FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF style_brand IS NOT NULL AND style_brand <> NEW."brandPartyId" THEN
      RAISE EXCEPTION 'product: colour % is made for a customer on a product of our range or on its own, never on another customer''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "Colourway_brand_check" AFTER INSERT OR UPDATE OF "brandPartyId" ON "Colourway"
  FOR EACH ROW EXECUTE FUNCTION "factory_colourway_brand_check"();
