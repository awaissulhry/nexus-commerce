-- Written by hand (Prisma does not model checks or triggers), after the generated 202611300120_owr_s3_measurement_placement_schema and
-- before the policy migration 202611300122_owr_s3_measurement_placement_policies. When the migrations are renumbered under the schema
-- token, keep this file as it is under its new timestamp (between the schema and the policy folder), and keep it out of
-- prisma/migrations while `npm run migration` runs (its trigger needs the new table).

-- MeasurementPagePlacement (production.prisma; lane owr-, S3, owr-s3-6; COVERAGE O2; design "Place the scan code", the Measurement-page
-- switch): where the scan code sits on an order line's MEASUREMENT page. ScanCodePlacement and its guard
-- (…_order_structures_guards factory_scan_code_placement_guard: never body data) are NOT touched: a measurement page has its own row.
-- apps/factory-api modules/production/prints/placements.ts checks all of this first and answers in words; this is the last word, for
-- every login. Refusals are check_violation (SQLSTATE 23514); their words name no person and no measurement.
--
-- NEW here:
--   factory_measurement_page_placement_guard   + triggers MeasurementPagePlacement_guard, MeasurementPagePlacement_no_truncate:
--     INSERT     at version 1; a line of its own order; the file one this person can open, a picture or a PDF of category
--                MEASUREMENTS filed on THAT line (record SalesOrderLine), not deleted or quarantined.
--     UPDATE     an UPDATE that changes nothing passes; the order, line, file and page never change (another page is a new place);
--                the version goes up by one.
--     every row  page 1 or more; the page's sides above 0 and at most 2000 mm; x and y 0 mm or more; the side 20 mm or more; the
--                code wholly inside the page.
--     DELETE     no trigger: the line or the file going takes its places with them (Cascade); no runtime role may delete one (the
--                grants). TRUNCATE refused.

CREATE FUNCTION "factory_measurement_page_placement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_order uuid;
  sheet record;
  sheet_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new place of a scan code on a measurement page is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."fileId", NEW."page")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."fileId", OLD."page") THEN
      RAISE EXCEPTION 'production: a scan code moves on its own measurement page; its order, line, file and page never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'production: the version of a scan code''s place on a measurement page goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."page" < 1 OR NEW."pageWidthMm" <= 0 OR NEW."pageWidthMm" > 2000 OR NEW."pageHeightMm" <= 0 OR NEW."pageHeightMm" > 2000
     OR NEW."xMm" < 0 OR NEW."yMm" < 0 OR NEW."sizeMm" < 20
     OR NEW."xMm" + NEW."sizeMm" > NEW."pageWidthMm" OR NEW."yMm" + NEW."sizeMm" > NEW."pageHeightMm" THEN
    RAISE EXCEPTION 'production: a scan code sits on page 1 or later of a page up to 2000 mm, wholly inside it, and is at least 20 mm wide so the floor can read it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RETURN NULL;
  END IF;
  SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF FOUND AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'production: a scan code is placed for a line of its own order'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT f."recordType" AS record_type, f."recordId" AS record, f."category"::text AS category, f."contentType" AS content_type, f."status"::text AS status
    INTO sheet
    FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'production: the measurement page of a scan code is a file this person can open'
      USING ERRCODE = 'check_violation';
  END IF;
  sheet_type := "factory_files_type_of"(sheet.content_type);
  IF coalesce(sheet.category, '') <> 'MEASUREMENTS' OR sheet.record_type IS DISTINCT FROM 'SalesOrderLine' OR sheet.record IS DISTINCT FROM NEW."salesOrderLineId"
     OR NOT (sheet_type LIKE 'image/%' OR sheet_type = 'application/pdf') OR sheet.status IN ('DELETED', 'QUARANTINED') THEN
    RAISE EXCEPTION 'production: a scan code on a measurement page sits on a picture or a PDF of the line''s own measurements, neither deleted nor quarantined'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "MeasurementPagePlacement_guard" AFTER INSERT OR UPDATE ON "MeasurementPagePlacement"
  FOR EACH ROW EXECUTE FUNCTION "factory_measurement_page_placement_guard"();
CREATE TRIGGER "MeasurementPagePlacement_no_truncate" BEFORE TRUNCATE ON "MeasurementPagePlacement"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();
