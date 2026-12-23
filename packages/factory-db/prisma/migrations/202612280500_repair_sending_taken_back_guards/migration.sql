-- "Send back" of a repair was pressed and the garment did not leave: the sending is taken back. The repair goes to the stage it left from
-- (RECEIVED, ESTIMATED or REPAIRED: its last stage event into SHIPPED says which), its sending time goes, and nothing else of it changes. The
-- stage event of the way back is written like every other (RepairOrder_stage_has_event). A repair that was sent changes in no other way, and one
-- that is cancelled never. The rest of the guard is as it was (202610302201_sales_w2a_guards).
CREATE OR REPLACE FUNCTION "factory_repair_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  -- What the way back of a sending changes, and nothing else.
  taken CONSTANT text[] := ARRAY['tenantId', 'siteId', 'stage', 'shippedAt', 'version', 'updatedAt'];
  left_from text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'returns: repair order % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."stage" NOT IN ('AWAITING_GOODS', 'RECEIVED') THEN
      RAISE EXCEPTION 'returns: repair order % starts AWAITING_GOODS or RECEIVED, not %', NEW."id", NEW."stage"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."partyId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'returns: the company, customer, number and creation of repair order % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."stage" = 'SHIPPED' AND NEW."stage" IN ('RECEIVED', 'ESTIMATED', 'REPAIRED') THEN
      SELECT e."fromStage"::text INTO left_from FROM "RepairStageEvent" e
       WHERE e."tenantId" = OLD."tenantId" AND e."repairId" = OLD."id" AND e."stage" = 'SHIPPED'
       ORDER BY e."repairVersion" DESC LIMIT 1;
      IF left_from IS DISTINCT FROM NEW."stage"::text OR (to_jsonb(NEW) - taken) IS DISTINCT FROM (to_jsonb(OLD) - taken) THEN
        RAISE EXCEPTION 'returns: the sending of repair order % is taken back to the stage it left from, and changes nothing else', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF OLD."stage" IN ('SHIPPED', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'returns: repair order % is %; it never changes', OLD."id", OLD."stage"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."stage" <> OLD."stage"
       AND NOT ((OLD."stage" = 'AWAITING_GOODS' AND NEW."stage" IN ('RECEIVED', 'CANCELLED'))
                OR (OLD."stage" = 'RECEIVED' AND NEW."stage" IN ('ESTIMATED', 'IN_REPAIR', 'SHIPPED', 'CANCELLED'))
                OR (OLD."stage" = 'ESTIMATED' AND NEW."stage" IN ('APPROVED', 'SHIPPED', 'CANCELLED'))
                OR (OLD."stage" = 'APPROVED' AND NEW."stage" IN ('IN_REPAIR', 'CANCELLED'))
                OR (OLD."stage" = 'IN_REPAIR' AND NEW."stage" IN ('REPAIRED', 'CANCELLED'))
                OR (OLD."stage" = 'REPAIRED' AND NEW."stage" IN ('IN_REPAIR', 'SHIPPED'))
                OR (OLD."stage" = 'SHIPPED' AND NEW."stage" IN ('RECEIVED', 'ESTIMATED', 'REPAIRED'))) THEN
      RAISE EXCEPTION 'returns: repair order % cannot move from % to %', OLD."id", OLD."stage", NEW."stage"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' OR btrim(NEW."problem") = '' THEN
    RAISE EXCEPTION 'returns: repair order % has a number and the problem', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."colourwayId" IS NOT NULL AND NEW."styleId" IS NULL THEN
    RAISE EXCEPTION 'returns: repair order % names a colourway without its style', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stage" NOT IN ('AWAITING_GOODS', 'CANCELLED') AND NEW."receivedAt" IS NULL)
     OR (NEW."stage" = 'AWAITING_GOODS' AND NEW."receivedAt" IS NOT NULL)
     OR (NEW."stage" = 'REPAIRED' AND NEW."repairedAt" IS NULL)
     OR (NEW."stage" IN ('AWAITING_GOODS', 'RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR') AND NEW."repairedAt" IS NOT NULL)
     OR (NEW."stage" = 'SHIPPED') <> (NEW."shippedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'returns: repair order % is % with the wrong arrival, repair or shipping time', NEW."id", NEW."stage"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stage" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."stage" = 'CANCELLED') <> (coalesce(btrim(NEW."cancelReason"), '') <> '') THEN
    RAISE EXCEPTION 'returns: repair order % has its cancel time and reason exactly when it is CANCELLED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."safetyCheckResult" IS NULL) <> (NEW."safetyCheckedAt" IS NULL)
     OR (NEW."safetyCheckResult" IS NULL) <> (NEW."safetyCheckedById" IS NULL)
     OR (NEW."safetyCheckResult" IS NULL) <> (NEW."safetyChecklist" IS NULL)
     OR (NEW."safetyChecklist" IS NOT NULL AND jsonb_typeof(NEW."safetyChecklist") <> 'object') THEN
    RAISE EXCEPTION 'returns: the safety check of repair order % has its points (an object), result, time and who, or none of them', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stage" = 'SHIPPED' AND NEW."repairedAt" IS NOT NULL AND NEW."safetyCheckRequired"
     AND (NEW."safetyCheckResult" IS DISTINCT FROM 'PASS' OR NEW."safetyCheckedAt" < NEW."repairedAt") THEN
    RAISE EXCEPTION 'returns: repair order % is a PPE garment: it goes back only after a passed safety check made after the repair', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
