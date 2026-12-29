-- Written by hand (Prisma models no triggers). factory_number_series_floor_guard (202610318801_protected_safety_w2b_guards), its whole body, but for one
-- thing: in a company that has NO series of a kind at all, a tablet may add the first one (the first use makes the series: factory-api
-- platform/numbering/first-use). A series that exists, closed ones too, is still the office's: then a tablet adds only a new year of it. Its trigger stays.

CREATE OR REPLACE FUNCTION "factory_number_series_floor_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  site_company uuid;
BEGIN
  IF current_user <> 'factory_floor_runtime' THEN
    RETURN NULL;
  END IF;
  IF NEW."fiscal" OR NEW."kind"::text IN ('DDT', 'INVOICE', 'DEPOSIT_INVOICE', 'CREDIT_NOTE')
     OR NEW."kind"::text NOT IN ('GOODS_RECEIPT', 'LOT', 'INSPECTION', 'RELEASE', 'HOLD', 'NCR', 'INCOMING_INSPECTION', 'INCIDENT') THEN
    RAISE EXCEPTION 'number series %: a tablet numbers goods receipts, lots, inspections, releases, holds, NCRs, incoming inspections and incidents only, never from a fiscal series; a % series is the office''s', NEW."id", (CASE WHEN NEW."fiscal" THEN 'fiscal ' ELSE '' END) || NEW."kind"::text
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."companyId" INTO site_company FROM "Site" s WHERE s."id" = NULLIF(current_setting('factory.site_id', true), '')::uuid;
  IF site_company IS DISTINCT FROM NEW."companyId" THEN
    RAISE EXCEPTION 'number series %: a tablet numbers the documents of its own site''s company only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."tenantId", NEW."companyId", NEW."kind", NEW."code", NEW."scopeKey", NEW."reset", NEW."pattern", NEW."fiscal",
        NEW."startValue", NEW."status", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."tenantId", OLD."companyId", OLD."kind", OLD."code", OLD."scopeKey", OLD."reset", OLD."pattern", OLD."fiscal",
        OLD."startValue", OLD."status", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'number series %: a tablet moves only its counter (the next number and the last date); the series is the office''s', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."nextValue" <> OLD."nextValue" AND NEW."nextValue" <> OLD."nextValue" + 1 THEN
      RAISE EXCEPTION 'number series %: a tablet moves the counter one number at a time (% to %)', OLD."id", OLD."nextValue", NEW."nextValue"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."nextValue" = OLD."nextValue" + 1 AND NOT EXISTS (
      SELECT 1 FROM "NumberAllocation" a WHERE a."tenantId" = OLD."tenantId" AND a."seriesId" = OLD."id" AND a."value" = OLD."nextValue"
    ) THEN
      RAISE EXCEPTION 'number series %: a tablet moves the counter only past a number it recorded (number % has no NumberAllocation)', OLD."id", OLD."nextValue"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  -- INSERT: the first series of its kind the company ever had (allocateNumber's first use): the report of an accident, a delivery at the dock and what a
  -- check finds never wait for the office to set a series up. Its one shape is the office's usual one: the code MAIN, active, counting from 1.
  IF NOT EXISTS (
    SELECT 1 FROM "NumberSeries" s
    WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId" AND s."kind" = NEW."kind" AND s."id" <> NEW."id"
  ) THEN
    IF NEW."code" <> 'MAIN' OR NEW."status" <> 'ACTIVE' OR NEW."startValue" <> 1 OR NEW."nextValue" <> 1 OR NEW."lastIssuedDate" IS NOT NULL THEN
      RAISE EXCEPTION 'number series %: the first series of a kind made at a tablet is MAIN, active, counting from 1, nothing issued yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  -- INSERT: else the first row of a new year of a yearly series (allocateNumber's rollover on the year's first number).
  IF NEW."reset" <> 'YEARLY' OR NEW."status" <> 'ACTIVE' OR NEW."startValue" <> 1 OR NEW."nextValue" <> 1 OR NEW."lastIssuedDate" IS NOT NULL THEN
    RAISE EXCEPTION 'number series %: a tablet adds only a new year of a yearly series: active, counting from 1, nothing issued yet', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "NumberSeries" s
    WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId" AND s."kind" = NEW."kind" AND s."pattern" = NEW."pattern"
      AND s."reset" = 'YEARLY' AND s."id" <> NEW."id" AND s."scopeKey" < NEW."scopeKey"
  ) THEN
    RAISE EXCEPTION 'number series %: a tablet adds a new year only to a series the office set up (an earlier year of % %)', NEW."id", NEW."kind", NEW."pattern"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
