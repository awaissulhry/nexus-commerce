-- Written by hand (Prisma does not model functions). No table, no column, no policy changes. Additive: one more status move.
--
-- Lane OWR-S5, glitch hunt before go-live (lead 43, 2026-12-07), row S5-04 (the rest), under the schema token.
-- A fabric cut order started at a table (IN_PROGRESS) had no end when none of its lays was cut and the lays left will not be cut:
-- only the table's last scan moves it to CUT (one lay CUT at least), and Cancel refuses a started one. Now the office's
-- "Cancel this lay…" on the last lay still to cut cancels the cut order with it (production/cutorders/plan.ts cancelLay).
--
-- REDEFINED here: factory_cut_order_guard (latest body: 202610318501_cutting_room_w2b_guards) — word for word but for the lines
-- marked owr-s5-gh-lastlay: IN_PROGRESS → CANCELLED is allowed for a FABRIC cut order once every lay of it is CANCELLED (so none
-- is CUT). Its time and reason are the CANCELLED rule's own (cancelledAt and cancelReason, checked at the end as before). The floor
-- still moves a cut order only RELEASED → IN_PROGRESS and IN_PROGRESS → CUT. A leather cut order (no lays) is not changed.
-- The triggers stay as they are (CREATE OR REPLACE keeps them).

CREATE OR REPLACE FUNCTION "factory_cut_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  marker CONSTANT text[] := ARRAY['markerName', 'markerLength', 'markerUom', 'markerWidthCm', 'markerFileId'];
  progress CONSTANT text[] := ARRAY['stationId', 'dueDate', 'status', 'releasedAt', 'releasedById', 'cutAt', 'reconciledAt', 'reconciledById', 'cancelledAt',
                                    'cancelReason', 'note', 'version', 'updatedAt'];
  floor_moves CONSTANT text[] := ARRAY['status', 'cutAt', 'version', 'updatedAt'];
  released boolean;
  item_tracking text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cutting: cut order % is cancelled, never deleted', OLD."number"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PLANNED' OR NEW."releasedAt" IS NOT NULL OR NEW."cutAt" IS NOT NULL OR NEW."reconciledAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'cutting: cut order % starts PLANNED, not yet released, cut or reconciled', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT i."tracking"::text INTO item_tracking FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND item_tracking <> (CASE NEW."kind" WHEN 'LEATHER' THEN 'HIDE' ELSE 'LOT' END) THEN
      RAISE EXCEPTION 'cutting: cut order % is %; its material is tracked by % (item % is tracked by %)', NEW."number", NEW."kind",
        CASE NEW."kind" WHEN 'LEATHER' THEN 'HIDE' ELSE 'LOT (its rolls)' END, NEW."itemId", item_tracking
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - (kept || marker || progress)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || marker || progress)) THEN
      RAISE EXCEPTION 'cutting: the company, number, kind, material, colour and creation of cut order % never change', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('RECONCILED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'cutting: cut order % is %; only its note changes', OLD."number", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'PLANNED' AND (to_jsonb(NEW) -> 'markerName', to_jsonb(NEW) -> 'markerLength', to_jsonb(NEW) -> 'markerUom', to_jsonb(NEW) -> 'markerWidthCm', to_jsonb(NEW) -> 'markerFileId')
                                     IS DISTINCT FROM
                                     (to_jsonb(OLD) -> 'markerName', to_jsonb(OLD) -> 'markerLength', to_jsonb(OLD) -> 'markerUom', to_jsonb(OLD) -> 'markerWidthCm', to_jsonb(OLD) -> 'markerFileId') THEN
      RAISE EXCEPTION 'cutting: cut order % is %; its marker changes only while PLANNED (its tickets carry it)', OLD."number", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'PLANNED' AND NEW."status" IN ('RELEASED', 'CANCELLED'))
                OR (OLD."status" = 'RELEASED' AND NEW."status" IN ('IN_PROGRESS', 'PLANNED', 'CANCELLED'))
                OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" = 'CUT')
                -- owr-s5-gh-lastlay: a started fabric cut order none of whose lays was cut is cancelled once every lay of it is
                -- CANCELLED (the office cancels the last lay still to cut; checked below).
                OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" = 'CANCELLED' AND NEW."kind" = 'FABRIC')
                OR (OLD."status" = 'CUT' AND NEW."status" = 'RECONCILED')) THEN
      RAISE EXCEPTION 'cutting: cut order % cannot move from % to %', OLD."number", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - (kept || floor_moves)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || floor_moves))
            OR (NEW."status" <> OLD."status" AND NOT ((OLD."status" = 'RELEASED' AND NEW."status" = 'IN_PROGRESS') OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" = 'CUT')))) THEN
      RAISE EXCEPTION 'cutting: at the table a cut order only starts (RELEASED → IN_PROGRESS) and is cut (IN_PROGRESS → CUT); the office does the rest (cut order %)', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" THEN
      IF NEW."status" = 'RELEASED' AND OLD."status" = 'PLANNED'
         AND NOT EXISTS (SELECT 1 FROM "CutOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."cutOrderId" = NEW."id") THEN
        RAISE EXCEPTION 'cutting: cut order % has no line; it is released with a work order cell at least', NEW."number"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status" = 'PLANNED'
         AND EXISTS (SELECT 1 FROM "CutTicket" t WHERE t."tenantId" = NEW."tenantId" AND t."cutOrderId" = NEW."id" AND t."status" IN ('STARTED', 'DONE')) THEN
        RAISE EXCEPTION 'cutting: cut order %: a ticket of it was scanned at a table; it does not go back to PLANNED', NEW."number"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status" = 'CUT' AND NEW."kind" = 'FABRIC'
         AND (EXISTS (SELECT 1 FROM "Lay" y WHERE y."tenantId" = NEW."tenantId" AND y."cutOrderId" = NEW."id" AND y."status" NOT IN ('CUT', 'CANCELLED'))
              OR NOT EXISTS (SELECT 1 FROM "Lay" y WHERE y."tenantId" = NEW."tenantId" AND y."cutOrderId" = NEW."id" AND y."status" = 'CUT')) THEN
        RAISE EXCEPTION 'cutting: cut order % is CUT once every lay of it is CUT or CANCELLED, and one at least is CUT', NEW."number"
          USING ERRCODE = 'check_violation';
      END IF;
      -- owr-s5-gh-lastlay: IN_PROGRESS → CANCELLED only with every lay CANCELLED (so none CUT; nothing left on a table).
      IF NEW."status" = 'CANCELLED' AND OLD."status" = 'IN_PROGRESS'
         AND (EXISTS (SELECT 1 FROM "Lay" y WHERE y."tenantId" = NEW."tenantId" AND y."cutOrderId" = NEW."id" AND y."status" <> 'CANCELLED')
              OR NOT EXISTS (SELECT 1 FROM "Lay" y WHERE y."tenantId" = NEW."tenantId" AND y."cutOrderId" = NEW."id")) THEN
        RAISE EXCEPTION 'cutting: cut order % was started; it is cancelled only once every lay of it is CANCELLED (none cut)', NEW."number"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status" = 'RECONCILED'
         AND EXISTS (SELECT 1 FROM "CutOrderLine" l
                      WHERE l."tenantId" = NEW."tenantId" AND l."cutOrderId" = NEW."id"
                        AND NOT EXISTS (SELECT 1 FROM "CutReconciliation" r WHERE r."tenantId" = l."tenantId" AND r."cutOrderLineId" = l."id")) THEN
        RAISE EXCEPTION 'cutting: cut order % is RECONCILED once every line of it has its reconciliation', NEW."number"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF NEW."kind" = 'LEATHER' AND num_nonnulls(NEW."markerName", NEW."markerLength", NEW."markerUom", NEW."markerWidthCm", NEW."markerFileId") > 0 THEN
    RAISE EXCEPTION 'cutting: cut order % cuts leather hide by hide; it has no marker', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."markerLength" IS NULL) <> (NEW."markerUom" IS NULL) OR NEW."markerLength" <= 0 OR NEW."markerUom" NOT IN ('M', 'CM', 'MM')
     OR NEW."markerWidthCm" <= 0 OR btrim(NEW."markerName") = '' THEN
    RAISE EXCEPTION 'cutting: cut order % has a marker named in words, its length above 0 in M, CM or MM (both or neither) and its width above 0', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  released := NEW."status" IN ('RELEASED', 'IN_PROGRESS', 'CUT', 'RECONCILED');
  IF NEW."kind" = 'FABRIC' AND released AND (NEW."markerName" IS NULL OR NEW."markerLength" IS NULL) THEN
    RAISE EXCEPTION 'cutting: cut order % is % with no marker; a fabric cut order is released with its marker (name and length)', NEW."number", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (released AND NEW."releasedAt" IS NULL) OR (NEW."status" = 'PLANNED' AND NEW."releasedAt" IS NOT NULL)
     OR (NEW."releasedAt" IS NULL) <> (NEW."releasedById" IS NULL)
     OR (NEW."status" IN ('CUT', 'RECONCILED')) <> (NEW."cutAt" IS NOT NULL)
     OR (NEW."status" = 'RECONCILED') <> (NEW."reconciledAt" IS NOT NULL)
     OR (NEW."reconciledAt" IS NULL) <> (NEW."reconciledById" IS NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'cutting: cut order % is % with the wrong times: released (when, by whom) from RELEASED on, cut from CUT on, reconciled (when, by whom) exactly when RECONCILED, cancelled exactly with its time and reason', NEW."number", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
