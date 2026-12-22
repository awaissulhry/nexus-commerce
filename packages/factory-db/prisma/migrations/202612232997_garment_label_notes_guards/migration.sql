-- The guard of the garment label log, REDEFINED from 202610285601_production_garment_labels_guards with the two notes of
-- 202612232996_garment_label_notes_schema: each says why, a garment with its own serial has no label from elsewhere, and a note is written
-- as long as a reprint is. A first print is taken on a CLOSED work order too, for a size that has a release: its garments may lie in the house
-- without the label they are owed. Everything else is the same rule in the same words.
-- A MISSING note only takes labels away: it is taken in every state of the order, also while it is ON_HOLD. Quality holds the order and takes the
-- released garments back, and what was said of their labels goes with them in the same command. So the hold's gate on this table
-- (202610305001_production_w2a_guards) asks every entry but this one.
CREATE OR REPLACE FUNCTION "factory_garment_label_print_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  order_batch text;
  style_tracking text;
  named integer;
  usable integer;
BEGIN
  IF NEW."quantity" < 1 THEN
    RAISE EXCEPTION 'production: label print % prints at least one label', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'REPRINT' AND btrim(coalesce(NEW."reason", '')) = '' THEN
    RAISE EXCEPTION 'production: label reprint % says why the labels are printed again (PRD-348)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind"::text IN ('ELSEWHERE', 'MISSING') AND btrim(coalesce(NEW."reason", '')) = '' THEN
    RAISE EXCEPTION 'production: label note % says why (a label from elsewhere, or none after all)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The label of a garment with its own serial carries that number: none from elsewhere does.
  IF NEW."kind"::text = 'ELSEWHERE' AND NEW."tracking" = 'SERIAL' THEN
    RAISE EXCEPTION 'production: label note % is of a style traced by serial; its label is printed here', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'PRINT' AND NEW."reason" IS NOT NULL THEN
    RAISE EXCEPTION 'production: label print % is a first print; only a reprint has a reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."serialIds" IS NULL OR cardinality(NEW."serialIds") <> (SELECT count(DISTINCT s) FROM unnest(NEW."serialIds") AS s) THEN
    RAISE EXCEPTION 'production: label print % names each serial once', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."batchNumber") = '' THEN
    RAISE EXCEPTION 'production: label print % carries its work order''s batch number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT w."status"::text, w."batchNumber", s."garmentTracking"::text INTO order_state, order_batch, style_tracking
    FROM "WorkOrder" w JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
   WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  -- Outside this session's scope the policies refuse the row.
  IF FOUND THEN
    -- After it was closed only a garment that was released gets the label it is owed.
    IF NEW."kind" = 'PRINT' AND order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED')
       AND NOT (order_state = 'CLOSED' AND EXISTS (SELECT 1 FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")) THEN
      RAISE EXCEPTION 'production: work order % is %; its garment labels are printed while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind"::text IN ('REPRINT', 'ELSEWHERE') AND order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED') THEN
      RAISE EXCEPTION 'production: work order % is %; its garment labels are not printed again', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF order_batch IS DISTINCT FROM NEW."batchNumber" THEN
      RAISE EXCEPTION 'production: label print % carries batch %, work order % has batch %', NEW."id", NEW."batchNumber", NEW."workOrderId", order_batch
        USING ERRCODE = 'check_violation';
    END IF;
    IF style_tracking <> NEW."tracking"::text THEN
      RAISE EXCEPTION 'production: label print % is %, the style of work order % traces by % (Q31)', NEW."id", NEW."tracking", NEW."workOrderId", style_tracking
        USING ERRCODE = 'check_violation';
    END IF;
    -- The serials it names, read in the session's scope like its work order (outside it the policies refuse the row).
    IF NEW."tracking" = 'SERIAL' THEN
      SELECT count(*) INTO usable FROM "GarmentSerial" g
       WHERE g."tenantId" = NEW."tenantId" AND g."workOrderSizeId" = NEW."workOrderSizeId" AND g."id" = ANY (NEW."serialIds")
         AND g."status" NOT IN ('VOID', 'SHIPPED');
      IF usable <> cardinality(NEW."serialIds") THEN
        RAISE EXCEPTION 'production: label print % names serials that are not of cell %, or are void or shipped', NEW."id", NEW."workOrderSizeId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  named := cardinality(NEW."serialIds");
  IF NEW."tracking" = 'BATCH' AND named > 0 THEN
    RAISE EXCEPTION 'production: label print % is of a batch-tracked style; it names no serial', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."tracking" = 'SERIAL' AND named <> NEW."quantity" THEN
    RAISE EXCEPTION 'production: label print % prints % label(s) and names % serial(s): one label per serial', NEW."id", NEW."quantity", named
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "GarmentLabelPrint_awaits_hold" ON "GarmentLabelPrint";
CREATE TRIGGER "GarmentLabelPrint_awaits_hold" BEFORE INSERT ON "GarmentLabelPrint"
  FOR EACH ROW WHEN (NEW."kind" <> 'MISSING') EXECUTE FUNCTION "factory_work_order_gate_check"();
