-- Written by hand (Prisma does not model triggers), after …_label_without_fibres_schema (HoldPassKind LABEL_FIBRES).
--
-- A garment label that names no fibres for a textile part prints once somebody who may print labels says "Print without them", with a
-- reason (Reg. (EU) 1007/2011 asks for the fibres; a stop would hold garments whose label is right as it is). The reason is kept as a
-- HoldPass of the work order, naming the label (LabelTemplate): one yes for all its garments. Fibres filled in later are printed.
--
--   factory_hold_pass_check   REDEFINED from 202612032031_production_floor_overrides_guards, its whole body; LABEL_FIBRES marks what is new:
--                             no basket, the code LABEL_WITHOUT_FIBRES, a label of the work order's own product or a shared one, what it is for (named),
--                             and never the same thing twice for one work order
-- No grant and no policy changes: HoldPass keeps its own.

CREATE OR REPLACE FUNCTION "factory_hold_pass_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code text;
  plain record;
BEGIN
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF char_length(btrim(NEW."reason")) < 3 OR char_length(NEW."reason") > 500 THEN
    RAISE EXCEPTION 'production: hold pass % says why in 3 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind"::text IN ('FIRST_PIECE', 'LABEL_FIBRES')) <> (NEW."bundleId" IS NULL) THEN
    RAISE EXCEPTION 'production: hold pass % names its basket, except a FIRST_PIECE pass (the whole run of its first piece) and a LABEL_FIBRES pass (every label of the work order)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."givenByUserId" IS NOT NULL AND NEW."givenByWorkerId" IS NOT NULL)
     OR (current_user = 'factory_floor_runtime' AND (NEW."givenByUserId" IS NOT NULL OR NEW."deviceId" IS NULL)) THEN
    RAISE EXCEPTION 'production: hold pass % is given by an office person or a floor worker (a floor session names its device, never an office person)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."givenByWorkerId", NEW."employeeId", 'hold pass', NEW."id");

  code := CASE NEW."kind"::text WHEN 'QUALITY_HOLD' THEN 'QUALITY_HOLD' WHEN 'PRODUCTION_HOLD' THEN 'WORK_ORDER_ON_HOLD' WHEN 'LABEL_FIBRES' THEN 'LABEL_WITHOUT_FIBRES' ELSE 'FIRST_PIECE_PENDING' END;
  IF NOT "factory_override_allows"(code) THEN
    RAISE EXCEPTION 'production: hold pass % is given only in an act that passes % with a reason (the override kit)', NEW."id", code
      USING ERRCODE = 'check_violation';
  END IF;

  -- What a LABEL_FIBRES yes was for: something, each once; nothing for the other kinds.
  IF NEW."named" IS NULL OR (NEW."kind"::text = 'LABEL_FIBRES') <> (cardinality(NEW."named") > 0)
     OR cardinality(NEW."named") <> (SELECT count(DISTINCT n) FROM unnest(NEW."named") AS n WHERE btrim(n) <> '') THEN
    RAISE EXCEPTION 'production: hold pass % names what it is for, each once, when it lets a label print without fibres, and only then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."kind" = 'QUALITY_HOLD' THEN
    IF NOT EXISTS (SELECT 1 FROM "QualityHold" h
                    WHERE h."tenantId" = NEW."tenantId" AND h."id" = NEW."recordId" AND h."status" = 'ACTIVE'
                      AND ((h."subjectType" = 'Bundle' AND h."subjectIds" && ARRAY[NEW."bundleId"])
                           OR (h."subjectType" = 'WorkOrder' AND h."subjectIds" && ARRAY[NEW."workOrderId"]))) THEN
      RAISE EXCEPTION 'production: hold pass % names quality hold %, which is not an ACTIVE hold of its basket or of its work order', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'PRODUCTION_HOLD' THEN
    SELECT h."kind"::text AS kind, h."status"::text AS status INTO plain
      FROM "WorkOrderHold" h WHERE h."tenantId" = NEW."tenantId" AND h."id" = NEW."recordId" AND h."workOrderId" = NEW."workOrderId";
    IF NOT FOUND OR plain.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'production: hold pass % names hold %, which is not an ACTIVE hold of its work order', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF plain.kind <> 'PRODUCTION' THEN
      RAISE EXCEPTION 'production: hold % is the customer''s pause (%): it is never passed on the floor, the office lifts it (work made during a customer''s pause may not be paid)', NEW."recordId", plain.kind
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind"::text = 'LABEL_FIBRES' THEN
    -- The label of the garments the work order makes: a label of another product is no label of theirs, one that is
    -- shared by several products (no styleId) is.
    IF NOT EXISTS (SELECT 1 FROM "LabelTemplate" l JOIN "WorkOrder" w ON w."tenantId" = l."tenantId" AND (l."styleId" IS NULL OR w."styleId" = l."styleId")
                    WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."recordId" AND w."id" = NEW."workOrderId") THEN
      RAISE EXCEPTION 'production: hold pass % names label %, which is not a label of the product its work order makes', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM "InProcessCheck" c
                    WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."recordId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE'
                      AND c."status" <> 'CANCELLED' AND c."outcome" IS DISTINCT FROM 'APPROVED') THEN
      RAISE EXCEPTION 'production: hold pass % names check %, which is not a first piece of its work order still waiting (not cancelled, not approved)', NEW."id", NEW."recordId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.hold-pass', NEW."tenantId", NEW."recordId", NEW."bundleId"), 0));
  IF EXISTS (SELECT 1 FROM "HoldPass" p
              WHERE p."tenantId" = NEW."tenantId" AND p."recordId" = NEW."recordId" AND p."kind" = NEW."kind" AND p."bundleId" IS NOT DISTINCT FROM NEW."bundleId"
                AND (NEW."kind"::text <> 'LABEL_FIBRES' OR (p."workOrderId" = NEW."workOrderId" AND p."named" && NEW."named"))) THEN
    RAISE EXCEPTION 'production: record % is passed already for this basket (or run); a pass is given once', NEW."recordId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
