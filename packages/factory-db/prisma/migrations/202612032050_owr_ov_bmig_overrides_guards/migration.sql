-- Written by hand (Prisma does not model functions). No table, no column, no policy changes. Numbered after 202612032041 (owr-ov-d),
-- when this lane took the migration token; the policy migration after it is the generator's output again.
--
-- owr-ov-bmig — flow B's stops that the database also holds become warnings passed with a reason (design/finish-audit-2026-12-03
-- BLOCKS B4, B10, B12) and one bug (B41), on the override kit (202612031600_platform_overrides_guards): a business check asks
-- "factory_override_allows"('<CODE>'), true only inside a transaction whose command passed that code with a reason (apps/factory-api
-- platform/overrides passChecks), asked only when the stop applies. Three trigger functions redefined whole from their latest body
-- (their triggers unchanged):
--
--   factory_work_order_guard           (…_cost_actuals_w2b_guards) at DRAFT → RELEASED: B10 LABEL_RETIRED (a RETIRED label
--                                      template, never another state); B4 MEASUREMENTS (a made-to-measure unit with no
--                                      measurement profile; still one cell of quantity 1, a size grid never takes one);
--                                      B12 NO_WORK_CENTRE (steps with no active work centre left out, or no step at all; a repair
--                                      keeps at least one operation)
--   factory_work_order_size_guard      (…_order_apply_guards) B41 a held work order's cells follow the status it was held from
--                                      (a held DRAFT's are set, a held released one's go down to the cut); B4 MEASUREMENTS on a
--                                      made-to-measure cell with no profile
--   factory_work_order_material_guard  (…_order_apply_guards) B41 a held work order's planned materials follow its held-from status
--
-- Every wall, money rule and integrity rule stays: the cut floor, one cell of 1 for a unit, the label of the revision, a RELEASED
-- revision, the batch number, the frozen specification after release. B38 is flow F's F26 (LATE_ISSUE, 202612032000); B55 (reopen
-- with no close record) stays hard: money (the cost close and its VARIANCE and CLOSE entries; the lead's decision).

-- ---- factory_work_order_guard ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_work_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  -- W2b: rush moves with the priority.
  progress CONSTANT text[] := ARRAY['status', 'dueDate', 'priority', 'rush', 'note', 'startedAt', 'completedAt', 'closedAt', 'cancelledAt',
    'cancelReason', 'lineId', 'heldFromStatus', 'holdReason', 'heldAt', 'heldById', 'holdRecordType', 'holdRecordId', 'version', 'updatedAt'];
  effective text;
  revision_state text;
  revision_label uuid;
  label_state text;
  line_state text;
  cells integer;
  wrong_cells integer;
  operations integer;
  unmapped integer;
  parent record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: work order % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'production: work order % starts as DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b (MES-010): a split's parent is another work order of the same style and kind, still open.
    IF NEW."splitFromId" IS NOT NULL THEN
      SELECT w."styleId", w."kind"::text AS kind, w."status"::text AS status INTO parent
        FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."splitFromId";
      IF NEW."splitFromId" = NEW."id" OR (FOUND AND (parent."styleId" <> NEW."styleId" OR parent.kind <> NEW."kind"::text)) THEN
        RAISE EXCEPTION 'production: work order % is split from another work order of the same style and kind (MES-010)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF FOUND AND parent.status IN ('CANCELLED', 'CLOSED', 'COMPLETED') THEN
        RAISE EXCEPTION 'production: work order % is %; nothing is split from it', NEW."splitFromId", parent.status
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    -- W2b: the split it came from never changes either.
    IF (NEW."id", NEW."companyId", NEW."number", NEW."kind", NEW."styleId", NEW."splitFromId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."number", OLD."kind", OLD."styleId", OLD."splitFromId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'production: the company, number, kind, style, split and creation of work order % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-W2b-376: CLOSED → COMPLETED (MES-013: its close undone or reopened).
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('RELEASED', 'CANCELLED', 'ON_HOLD'))
                OR (OLD."status" = 'RELEASED' AND NEW."status" IN ('IN_PROGRESS', 'CANCELLED', 'ON_HOLD'))
                OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('COMPLETED', 'CANCELLED', 'ON_HOLD'))
                OR (OLD."status" = 'COMPLETED' AND NEW."status" = 'CLOSED')
                OR (OLD."status" = 'CLOSED' AND NEW."status" = 'COMPLETED')
                OR (OLD."status" = 'ON_HOLD' AND (NEW."status" = OLD."heldFromStatus" OR NEW."status" = 'CANCELLED'))) THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation',
        MESSAGE = format('production: work order %s cannot move from %s to %s%s', OLD."id", OLD."status", NEW."status",
          CASE WHEN OLD."status" = 'ON_HOLD' THEN format(' (lifting its hold puts it back to %s, MES-008)', OLD."heldFromStatus") ELSE '' END);
    END IF;
    IF NEW."status" = 'ON_HOLD' AND OLD."status" <> 'ON_HOLD' AND NEW."heldFromStatus" IS DISTINCT FROM OLD."status" THEN
      RAISE EXCEPTION 'production: work order % is held from the status it is in (%), the status lifting the hold goes back to (MES-008)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'ON_HOLD' AND OLD."status" = 'ON_HOLD'
       AND (NEW."heldFromStatus", NEW."heldAt", NEW."heldById") IS DISTINCT FROM (OLD."heldFromStatus", OLD."heldAt", OLD."heldById") THEN
      RAISE EXCEPTION 'production: the hold of work order % keeps where it was held from, when and by whom; a new hold comes after this one is lifted', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' AND (to_jsonb(NEW) - (kept || progress)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || progress)) THEN
      RAISE EXCEPTION 'production: work order % is %; its frozen specification (revision, label template, batch number) and release never change (MES-005); a different specification is a new work order', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-W2b-376: the move back to COMPLETED also changes the status and the closing time.
    IF OLD."status" IN ('CLOSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt']
                                  || CASE WHEN OLD."status" = 'CLOSED' AND NEW."status" = 'COMPLETED' THEN ARRAY['status', 'closedAt'] ELSE ARRAY[]::text[] END))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt']
                                  || CASE WHEN OLD."status" = 'CLOSED' AND NEW."status" = 'COMPLETED' THEN ARRAY['status', 'closedAt'] ELSE ARRAY[]::text[] END)) THEN
      RAISE EXCEPTION 'production: work order % is %; only its note changes%', OLD."id", OLD."status",
        CASE WHEN OLD."status" = 'CLOSED' THEN ' (or it goes back to COMPLETED when its close is undone)' ELSE '' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'COMPLETED' AND NEW."lineId" IS DISTINCT FROM OLD."lineId" THEN
      RAISE EXCEPTION 'production: work order % is COMPLETED; the line it was made on stays (output is counted per line)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'DRAFT' AND NEW."status" = 'RELEASED' THEN
      IF NEW."styleRevisionId" IS NULL THEN
        RAISE EXCEPTION 'production: work order % is released with a RELEASED revision of its style', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."status"::text, r."labelTemplateId" INTO revision_state, revision_label
        FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."styleId" = NEW."styleId" AND r."id" = NEW."styleRevisionId";
      IF FOUND THEN
        IF revision_state <> 'RELEASED' THEN
          RAISE EXCEPTION 'production: revision % is %; work order % is released only with a RELEASED revision of its style', NEW."styleRevisionId", revision_state, NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."labelTemplateId" IS DISTINCT FROM revision_label THEN
          RAISE EXCEPTION 'production: work order % carries the label template of its revision % (%), frozen with it', NEW."id", NEW."styleRevisionId", coalesce(revision_label::text, 'none')
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW."labelTemplateId" IS NOT NULL THEN
        SELECT t."status"::text INTO label_state FROM "LabelTemplate" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."labelTemplateId";
        IF FOUND AND label_state <> 'ACTIVE' THEN
          -- owr-ov-bmig (BLOCKS B10): a RETIRED one passed with a reason (LABEL_RETIRED); the law's LABEL_PRINT gate stays.
          IF label_state <> 'RETIRED' OR NOT "factory_override_allows"('LABEL_RETIRED') THEN
            RAISE EXCEPTION 'production: label template % is %; work order % is released with an ACTIVE one', NEW."labelTemplateId", label_state, NEW."id"
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
      END IF;
      SELECT count(*),
             count(*) FILTER (WHERE CASE WHEN NEW."kind" = 'REPAIR'
                                         THEN c."measurementProfileId" IS NOT NULL AND c."quantity" <> 1
                                         -- owr-ov-bmig (BLOCKS B4): a made-to-measure unit with no profile passed with a reason
                                         -- (MEASUREMENTS: its measures in the order's files); a size grid never takes one.
                                         ELSE ((c."measurementProfileId" IS NOT NULL) <> (NEW."kind" = 'MADE_TO_MEASURE')
                                               AND NOT (NEW."kind" = 'MADE_TO_MEASURE' AND c."measurementProfileId" IS NULL
                                                        AND "factory_override_allows"('MEASUREMENTS')))
                                              OR (NEW."kind" = 'MADE_TO_MEASURE' AND c."quantity" <> 1) END)
        INTO cells, wrong_cells
        FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."id";
      IF cells = 0 OR wrong_cells > 0 OR (NEW."kind" = 'MADE_TO_MEASURE' AND cells <> 1) THEN
        RAISE EXCEPTION 'production: work order % is released with its cells: a size grid without measurement profiles, one made-to-measure unit of quantity 1 with its profile, or a repair''s garments (a made-to-measure one a single unit with its profile)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT count(*) INTO operations FROM "WorkOrderOperation" o WHERE o."tenantId" = NEW."tenantId" AND o."workOrderId" = NEW."id";
      -- B-W2b-F40: only the steps one of its cells is for (factory-domain product/routing-depth stepIsFor): a step for
      -- every cell, or one only for some sizes, colourways or options when a cell is of them; the others may be left out.
      SELECT count(*) INTO unmapped
        FROM "RoutingOperation" ro
       WHERE ro."tenantId" = NEW."tenantId" AND ro."revisionId" = NEW."styleRevisionId"
         AND EXISTS (SELECT 1 FROM "WorkOrderSize" c
                      WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."id"
                        AND (cardinality(coalesce(ro."appliesToSizes", '{}'::text[])) = 0 OR c."size" = ANY (ro."appliesToSizes"))
                        AND (cardinality(coalesce(ro."appliesToColourwayIds", '{}'::uuid[])) = 0 OR c."colourwayId" = ANY (ro."appliesToColourwayIds"))
                        AND (cardinality(coalesce(ro."appliesToOptionValueIds", '{}'::uuid[])) = 0
                             OR coalesce(c."optionValueIds", '{}'::uuid[]) && ro."appliesToOptionValueIds"))
         AND NOT EXISTS (SELECT 1 FROM "WorkOrderOperation" o
                          WHERE o."tenantId" = NEW."tenantId" AND o."workOrderId" = NEW."id" AND o."routingSeq" = ro."seq");
      IF operations = 0 OR (NEW."kind" <> 'REPAIR' AND unmapped > 0) THEN
        -- owr-ov-bmig (BLOCKS B12): steps with no active work centre on the site left out, or no step at all, passed with a reason
        -- (NO_WORK_CENTRE); a repair keeps at least one operation.
        IF NEW."kind" = 'REPAIR' OR NOT "factory_override_allows"('NO_WORK_CENTRE') THEN
          RAISE EXCEPTION 'production: work order % is released with every step of its revision''s routing as an operation at a work centre of its site (% step(s) missing), but a step only for sizes, colourways or options none of its cells has; a repair with at least one', NEW."id", unmapped
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;

  effective := CASE WHEN NEW."status" = 'ON_HOLD' THEN NEW."heldFromStatus"::text ELSE NEW."status"::text END;

  IF btrim(NEW."number") = '' OR (NEW."batchNumber" IS NOT NULL AND btrim(NEW."batchNumber") = '') THEN
    RAISE EXCEPTION 'production: work order % has a number, and a batch number that is not blank', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ON_HOLD') <> (NEW."heldFromStatus" IS NOT NULL)
     OR (NEW."status" = 'ON_HOLD') <> (NEW."heldAt" IS NOT NULL)
     OR (NEW."status" = 'ON_HOLD') <> (btrim(coalesce(NEW."holdReason", '')) <> '')
     OR (NEW."status" <> 'ON_HOLD' AND (NEW."heldById" IS NOT NULL OR NEW."holdRecordType" IS NOT NULL OR NEW."holdRecordId" IS NOT NULL))
     OR (NEW."heldFromStatus" IS NOT NULL AND NEW."heldFromStatus" NOT IN ('DRAFT', 'RELEASED', 'IN_PROGRESS'))
     OR (NEW."holdRecordType" IS NULL) <> (NEW."holdRecordId" IS NULL)
     OR btrim(coalesce(NEW."holdRecordType", '-')) = '' THEN
    RAISE EXCEPTION 'production: work order % is % with the wrong hold: ON_HOLD exactly with the status it was held from (DRAFT, RELEASED or IN_PROGRESS), when and why (MES-008), and the record behind it as type and id or neither; no hold otherwise', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lineId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."lineId" IS DISTINCT FROM OLD."lineId") THEN
    SELECT l."status"::text INTO line_state FROM "Line" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."lineId";
    IF FOUND AND line_state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'production: line % is %; work order % is allocated to an ACTIVE line of its site (PLN-160)', NEW."lineId", line_state, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (effective IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED') AND NEW."releasedAt" IS NULL)
     OR (effective = 'DRAFT' AND (NEW."releasedAt" IS NOT NULL OR NEW."releasedById" IS NOT NULL))
     OR (NEW."releasedAt" IS NULL) <> (NEW."batchNumber" IS NULL)
     OR (NEW."releasedAt" IS NOT NULL AND NEW."styleRevisionId" IS NULL) THEN
    RAISE EXCEPTION 'production: work order % is % with the wrong release: its release time, revision and batch number (MES-076) are set exactly from RELEASED on', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (effective IN ('IN_PROGRESS', 'COMPLETED', 'CLOSED') AND NEW."startedAt" IS NULL)
     OR (effective IN ('DRAFT', 'RELEASED') AND NEW."startedAt" IS NOT NULL)
     OR (effective IN ('COMPLETED', 'CLOSED')) <> (NEW."completedAt" IS NOT NULL)
     OR (effective = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'production: work order % is % with the wrong start, completion or closing time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'production: work order % is % with the wrong cancellation (a cancelled work order has its time and reason, MES-007)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_work_order_size_guard -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_work_order_size_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  order_kind text;
  part_of uuid;
  line record;
  -- B-SA-005 (R1): what a cell going down may change, and the least it may go down to.
  lowered CONSTANT text[] := ARRAY['quantity', 'version', 'updatedAt'];
  cut_floor integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."workOrderId" <> OLD."workOrderId" THEN
      RAISE EXCEPTION 'production: work order cell % never moves to another work order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    part_of := NEW."workOrderId";
    -- owr-ov-bmig (BLOCKS B41, a bug): a held work order's cells follow the status it was held from (the hold stays).
    SELECT CASE WHEN w."status" = 'ON_HOLD' THEN w."heldFromStatus"::text ELSE w."status"::text END, w."kind"::text INTO state, order_kind
      FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId" FOR SHARE;
  ELSE
    part_of := OLD."workOrderId";
    -- owr-ov-bmig (BLOCKS B41, a bug): a held work order's cells follow the status it was held from (the hold stays).
    SELECT CASE WHEN w."status" = 'ON_HOLD' THEN w."heldFromStatus"::text ELSE w."status"::text END, w."kind"::text INTO state, order_kind
      FROM "WorkOrder" w WHERE w."tenantId" = OLD."tenantId" AND w."id" = OLD."workOrderId" FOR SHARE;
  END IF;
  -- B-SA-005 (R1, production's "Lower to the order"): on a RELEASED or IN_PROGRESS work order a cell may still go down (a lower
  -- quantity, nothing else changed) or go, never below what is already cut, bundled or on a cut order
  -- (factory_work_order_cell_floor; a cell that goes: nothing of it). A raise, a new cell or any other change stays DRAFT only.
  IF state IN ('RELEASED', 'IN_PROGRESS')
     AND (TG_OP = 'DELETE'
          OR (TG_OP = 'UPDATE' AND NEW."quantity" < OLD."quantity" AND (to_jsonb(NEW) - lowered) = (to_jsonb(OLD) - lowered))) THEN
    cut_floor := "factory_work_order_cell_floor"(OLD."tenantId", OLD."id");
    IF (TG_OP = 'DELETE' AND cut_floor > 0) OR (TG_OP = 'UPDATE' AND NEW."quantity" < cut_floor) THEN
      RAISE EXCEPTION 'production: work order % is %; cell % goes down only to what is already cut, bundled or on a cut order (%), never below it', part_of, state, OLD."id", cut_floor
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF state IS NOT NULL AND state <> 'DRAFT' THEN
    RAISE EXCEPTION 'production: work order % is %; its size quantities are frozen (MES-005), they change only while it is DRAFT', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" < 1 OR btrim(NEW."size") = '' THEN
    RAISE EXCEPTION 'production: work order cell % has a size and at least one piece', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-bmig (BLOCKS B4): a made-to-measure unit with no profile, passed with a reason (MEASUREMENTS: its measures in the order's files).
  IF order_kind IS NOT NULL AND order_kind <> 'REPAIR'
     AND (((order_kind = 'MADE_TO_MEASURE') <> (NEW."measurementProfileId" IS NOT NULL)
           AND NOT (order_kind = 'MADE_TO_MEASURE' AND NEW."measurementProfileId" IS NULL AND "factory_override_allows"('MEASUREMENTS')))
          OR (order_kind = 'MADE_TO_MEASURE' AND NEW."quantity" <> 1)) THEN
    RAISE EXCEPTION 'production: work order cell % is one made-to-measure unit with its measurement profile, or a size-grid cell without one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF order_kind = 'REPAIR' AND NEW."measurementProfileId" IS NOT NULL AND NEW."quantity" <> 1 THEN
    RAISE EXCEPTION 'production: repair cell % repairs one made-to-measure garment (one unit with its profile)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-5 (B-W2b-275): the order line and its party both or neither; neither only on a SAMPLE work order (which names its
  -- sample round: B-W2b-212's WorkOrder trigger), for an internal or uncharged round.
  IF (NEW."salesOrderLineId" IS NULL) <> (NEW."partyId" IS NULL) THEN
    RAISE EXCEPTION 'production: work order cell % names its sales order line with that line''s party, or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."salesOrderLineId" IS NULL AND order_kind IS DISTINCT FROM 'SAMPLE' THEN
    RAISE EXCEPTION 'production: work order cell % makes a sales order line: only a SAMPLE work order''s cell may name none (an internal or uncharged sample round)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."styleId", l."colourwayId", l."kind"::text AS kind, l."measurementProfileId" INTO line
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF FOUND
     AND ((line."styleId", line."colourwayId", line."measurementProfileId") IS DISTINCT FROM (NEW."styleId", NEW."colourwayId", NEW."measurementProfileId")
          OR (order_kind IS NOT NULL AND order_kind <> 'REPAIR'
              AND line.kind <> CASE WHEN order_kind = 'SAMPLE' THEN 'SIZE_GRID' ELSE order_kind END)) THEN
    RAISE EXCEPTION 'production: work order cell % makes its sales order line %: the same style, colourway, kind and measurement profile (a repair: any kind; a sample: a size grid''s)', NEW."id", NEW."salesOrderLineId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_work_order_material_guard -------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_work_order_material_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
  base_uom text;
  -- B-SA-005 (R1): what a planned material following its cell down may change.
  lowered CONSTANT text[] := ARRAY['quantity', 'baseQuantity', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."workOrderId" <> OLD."workOrderId" THEN
      RAISE EXCEPTION 'production: planned material % never moves to another work order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    part_of := NEW."workOrderId";
    -- owr-ov-bmig (BLOCKS B41, a bug): a held work order's planned materials follow the status it was held from.
    SELECT CASE WHEN w."status" = 'ON_HOLD' THEN w."heldFromStatus"::text ELSE w."status"::text END INTO state
      FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId" FOR SHARE;
  ELSE
    part_of := OLD."workOrderId";
    -- owr-ov-bmig (BLOCKS B41, a bug): a held work order's planned materials follow the status it was held from.
    SELECT CASE WHEN w."status" = 'ON_HOLD' THEN w."heldFromStatus"::text ELSE w."status"::text END INTO state
      FROM "WorkOrder" w WHERE w."tenantId" = OLD."tenantId" AND w."id" = OLD."workOrderId" FOR SHARE;
  END IF;
  -- B-SA-005 (R1: "planned materials ... follow the new figure"): on a RELEASED or IN_PROGRESS work order a planned material
  -- may still follow its cell down (both quantities lower, nothing else changed) or go with a cell nothing of which is cut,
  -- bundled or on a cut order (factory_work_order_cell_floor 0). Anything else stays DRAFT only.
  IF state IN ('RELEASED', 'IN_PROGRESS')
     AND ((TG_OP = 'UPDATE' AND NEW."quantity" < OLD."quantity" AND NEW."baseQuantity" < OLD."baseQuantity"
           AND (to_jsonb(NEW) - lowered) = (to_jsonb(OLD) - lowered))
          OR (TG_OP = 'DELETE' AND "factory_work_order_cell_floor"(OLD."tenantId", OLD."workOrderSizeId") = 0)) THEN
    NULL;
  ELSIF state IS NOT NULL AND state <> 'DRAFT' THEN
    RAISE EXCEPTION 'production: work order % is %; its planned materials are frozen (MES-005), they change only while it is DRAFT', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 THEN
    RAISE EXCEPTION 'production: planned material % has a quantity above 0 in both units', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT i."baseUom"::text INTO base_uom FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
  IF FOUND AND NEW."uom"::text = base_uom AND NEW."quantity" <> NEW."baseQuantity" THEN
    RAISE EXCEPTION 'production: planned material % is in the base unit %; its quantity is its base quantity', NEW."id", base_uom
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
