-- Written by hand (Prisma does not model functions). No table, no column, no policy changes. Numbered after 202612032071 (owr-ov-a39a48),
-- when this lane took the migration token; the policy migration after it is the generator's output again.
--
-- owr-ov-c6b — the database half of flow C's cutting stops (design/finish-audit-2026-12-03 BLOCKS C58, C62), on the override kit
-- (202612031600_platform_overrides_guards): a business check asks "factory_override_allows"('<CODE>'), true only inside a transaction
-- whose command passed that code with a reason (apps/factory-api platform/overrides passChecks), asked only when the stop applies. Two
-- trigger functions of 202610318501_cutting_room_w2b_guards redefined whole (their triggers unchanged):
--
--   factory_cut_order_line_guard  C58 CELL_FULL: a cut-order line beyond its cell's garments ("Cut extra": spares, samples)
--   factory_lay_roll_guard        C62 MIXED_SHADE: a lay spread from two shades
--
-- Every other rule of both stays: the cut order's state, the material and colour, a roll used up, returned or scrapped, the plies.

-- ---- factory_cut_order_line_guard ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_cut_order_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cut_order record;
  order_state text;
  cell_quantity integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."cutOrderId" IS DISTINCT FROM OLD."cutOrderId" THEN
      RAISE EXCEPTION 'cutting: cut order line % never moves to another cut order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT c."number", c."status"::text AS status, c."kind"::text AS kind, c."itemId", c."itemColourId" INTO cut_order
    FROM "CutOrder" c
   WHERE c."tenantId" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenantId" ELSE NEW."tenantId" END)
     AND c."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."cutOrderId" ELSE NEW."cutOrderId" END)
     FOR SHARE;
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF cut_order.status <> 'PLANNED' THEN
    RAISE EXCEPTION 'cutting: cut order % is %; its lines change only while it is PLANNED', cut_order."number", cut_order.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" < 1
     OR (cut_order.kind = 'FABRIC' AND (NEW."ratio" IS NULL OR NEW."plies" IS NULL OR NEW."ratio" < 1 OR NEW."plies" < 1 OR NEW."ratio" * NEW."plies" <> NEW."quantity"))
     OR (cut_order.kind = 'LEATHER' AND (NEW."ratio" IS NOT NULL OR NEW."plies" IS NOT NULL)) THEN
    RAISE EXCEPTION 'cutting: line % of cut order % has at least one garment; a fabric line has a ratio and plies from 1 that give its garments (ratio × plies), a leather line neither', NEW."id", cut_order."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR (NEW."workOrderId", NEW."workOrderSizeId", NEW."quantity") IS DISTINCT FROM (OLD."workOrderId", OLD."workOrderSizeId", OLD."quantity") THEN
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF FOUND AND order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'cutting: work order % is %; a cut order takes RELEASED or IN_PROGRESS work orders', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."quantity" INTO cell_quantity FROM "WorkOrderSize" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."workOrderSizeId";
    -- owr-ov-c6b (BLOCKS C58): "Cut extra" — a line beyond its cell's garments (spares, samples), passed with a reason (CELL_FULL).
    IF FOUND AND NEW."quantity" > cell_quantity AND NOT "factory_override_allows"('CELL_FULL') THEN
      RAISE EXCEPTION 'cutting: line % of cut order % cuts % garment(s); its cell makes %', NEW."id", cut_order."number", NEW."quantity", cell_quantity
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM "WorkOrderMaterial" m
                              WHERE m."tenantId" = NEW."tenantId" AND m."workOrderId" = NEW."workOrderId" AND m."workOrderSizeId" = NEW."workOrderSizeId"
                                AND m."itemId" = cut_order."itemId" AND (cut_order."itemColourId" IS NULL OR m."itemColourId" = cut_order."itemColourId")) THEN
      RAISE EXCEPTION 'cutting: the cell of line % does not take the material of cut order % (item %, colour %) in its planned materials; a cut order groups work orders of one material and colour',
        NEW."id", cut_order."number", cut_order."itemId", coalesce(cut_order."itemColourId"::text, 'any')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_lay_roll_guard ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_lay_roll_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lay record;
  roll record;
  other record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."layId" IS DISTINCT FROM OLD."layId" THEN
      RAISE EXCEPTION 'cutting: lay roll % never moves to another lay', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT y."id", y."status"::text AS status, c."number", c."status"::text AS order_state, c."itemId", c."itemColourId" INTO lay
    FROM "Lay" y JOIN "CutOrder" c ON c."tenantId" = y."tenantId" AND c."id" = y."cutOrderId"
   WHERE y."tenantId" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenantId" ELSE NEW."tenantId" END)
     AND y."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."layId" ELSE NEW."layId" END)
     FOR SHARE OF y;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF lay.status NOT IN ('PLANNED', 'SPREADING') OR lay.order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'cutting: lay % is % (cut order % is %); its rolls change only while it is spread (PLANNED or SPREADING) and its cut order RELEASED or IN_PROGRESS', lay."id", lay.status, lay."number", lay.order_state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."plies" < 1 OR NEW."splices" < 0 OR NEW."endLoss" < 0 OR NEW."endReturned" < 0 THEN
    RAISE EXCEPTION 'cutting: lay roll % gives plies from 1, with splices, end loss and roll end returned from 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT f."code", f."itemId", f."state"::text AS state, f."length", f."shadeGroupId", f."shade", l."itemColourId" INTO roll
    FROM "FabricRoll" f LEFT JOIN "Lot" l ON l."tenantId" = f."tenantId" AND l."id" = f."lotId"
   WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."rollId";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW."endLoss" > roll."length" OR NEW."endReturned" > roll."length" THEN
    RAISE EXCEPTION 'cutting: lay roll %: the end loss and the roll end returned are each at most roll %''s length (%)', NEW."id", roll."code", roll."length"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."rollId" IS DISTINCT FROM OLD."rollId" THEN
    IF roll."itemId" <> lay."itemId" OR (lay."itemColourId" IS NOT NULL AND roll."itemColourId" IS DISTINCT FROM lay."itemColourId") THEN
      RAISE EXCEPTION 'cutting: roll % is not of the material (and colour) cut order % cuts', roll."code", lay."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF roll.state IN ('CONSUMED', 'SCRAPPED', 'RETURNED') THEN
      RAISE EXCEPTION 'cutting: roll % is %; it is not spread', roll."code", roll.state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT f."code", f."shadeGroupId", f."shade" INTO other
      FROM "LayRoll" r JOIN "FabricRoll" f ON f."tenantId" = r."tenantId" AND f."id" = r."rollId"
     WHERE r."tenantId" = NEW."tenantId" AND r."layId" = NEW."layId" AND r."id" <> NEW."id"
       AND (f."shadeGroupId", f."shade") IS DISTINCT FROM (roll."shadeGroupId", roll."shade")
     LIMIT 1;
    -- owr-ov-c6b (BLOCKS C62): a lay of two shades, passed with a reason (MIXED_SHADE: the lead's PIN at the table, production.cut.override).
    IF FOUND AND NOT "factory_override_allows"('MIXED_SHADE') THEN
      RAISE EXCEPTION 'cutting: roll % (shade %) is of another shade than roll % (shade %) in the same lay; one lay is spread from one shade group (MES-037)',
        roll."code", coalesce(roll."shade", '(none)'), other."code", coalesce(other."shade", '(none)')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
