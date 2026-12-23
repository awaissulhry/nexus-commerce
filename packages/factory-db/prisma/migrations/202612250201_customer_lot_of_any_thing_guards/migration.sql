-- Written by hand (Prisma does not model functions). ADDITIVE: no data changes. Four whole functions, each with ONE exception more than in its
-- last text: factory_lot_guard and factory_transfer_line_guard (202611011003), factory_stock_move_check (202612032000) and
-- factory_goods_receipt_line_customer_supplied_check (202611011303). When the migrations are renumbered, keep this file as it is, after every
-- other that redefines one of them.
--
-- Whose a thing is stands on its lot alone. A thing kept without lots had none, so what a customer gave of it could not be told from ours, and
-- could not come in at all. Now a lot that belongs to a customer may exist and move, also of such a thing. Our own pieces of it stay without a
-- lot. Whose a lot is never changes ("Lot_owner_check"), and it is given out only to work for its customer ("StockMove_customer_owned").

CREATE OR REPLACE FUNCTION "factory_lot_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  item_tracking text;
  item_needs_test boolean;
  item_limit numeric;
  line_item uuid;
  line_colour uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inventory: lot % is rejected, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."qualityStatus" NOT IN ('QUARANTINE', 'RELEASED') THEN
      RAISE EXCEPTION 'inventory: lot % starts in QUARANTINE (or RELEASED), not %', NEW."id", NEW."qualityStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT i."tracking"::text, i."requiresCrViTest", i."crViLimitMgKg" INTO item_tracking, item_needs_test, item_limit
      FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND THEN
      -- What a customer gives us is always a lot of theirs, also of a thing we keep without lots: theirs and ours are never one number.
      IF item_tracking NOT IN ('LOT', 'HIDE') AND NOT (item_tracking = 'NONE' AND NEW."ownerPartyId" IS NOT NULL) THEN
        RAISE EXCEPTION 'inventory: item % is tracked by %; only an item tracked by LOT or HIDE, or a customer''s own goods, has lots (lot %)', NEW."itemId", item_tracking, NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF item_needs_test AND NOT NEW."requiresCrViTest" THEN
        RAISE EXCEPTION 'inventory: item % needs Cr VI evidence (REACH Annex XVII entry 47), so does its lot %', NEW."itemId", NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."crViLimitMgKg" > item_limit THEN
        RAISE EXCEPTION 'inventory: the Cr VI limit of lot % is its item''s (% mg/kg) or lower', NEW."id", item_limit
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."receiptLineId" IS NOT NULL THEN
      SELECT l."itemId", l."itemColourId" INTO line_item, line_colour
        FROM "GoodsReceiptLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."receiptLineId";
      IF FOUND AND (line_item <> NEW."itemId" OR line_colour IS DISTINCT FROM NEW."itemColourId") THEN
        RAISE EXCEPTION 'inventory: lot % is of its receipt line''s item and colour', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."itemId", NEW."itemColourId", NEW."code", NEW."supplierId", NEW."receiptLineId",
        NEW."requiresCrViTest", NEW."crViLimitMgKg", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."itemId", OLD."itemColourId", OLD."code", OLD."supplierId", OLD."receiptLineId",
        OLD."requiresCrViTest", OLD."crViLimitMgKg", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'inventory: the item, colour, number, supplier, receipt, Cr VI requirement and creation of lot % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."qualityStatus" <> OLD."qualityStatus"
       AND NOT ((OLD."qualityStatus" = 'QUARANTINE' AND NEW."qualityStatus" IN ('RELEASED', 'REJECTED', 'BLOCKED'))
                OR (OLD."qualityStatus" = 'RELEASED' AND NEW."qualityStatus" = 'BLOCKED')
                OR (OLD."qualityStatus" = 'BLOCKED' AND NEW."qualityStatus" IN ('RELEASED', 'REJECTED'))) THEN
      RAISE EXCEPTION 'inventory: lot % cannot move from % to %', OLD."id", OLD."qualityStatus", NEW."qualityStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."qualityStatus" = 'REJECTED'
       AND (to_jsonb(NEW) - (kept || ARRAY['qualityNote', 'lifecycle', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['qualityNote', 'lifecycle', 'version', 'updatedAt'])) THEN
      -- W2b-5 (wave 36/44): and its lifecycle (BLOCKED until its stock left, then RETURNED or DEPLETED).
      RAISE EXCEPTION 'inventory: lot % is REJECTED; only its quality note (and W2b-5: its lifecycle) changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."crViStatus" <> OLD."crViStatus"
       AND NOT ((OLD."crViStatus" = 'PENDING' AND NEW."crViStatus" IN ('PASS', 'FAIL'))
                OR (OLD."crViStatus" = 'PASS' AND NEW."crViStatus" = 'FAIL')) THEN
      RAISE EXCEPTION 'inventory: the Cr VI result of lot % cannot move from % to %', OLD."id", OLD."crViStatus", NEW."crViStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."crViMgKg", NEW."crViEvidence", NEW."crViTestedAt") IS DISTINCT FROM (OLD."crViMgKg", OLD."crViEvidence", OLD."crViTestedAt")
       AND OLD."crViStatus" <> 'PENDING' AND NOT (OLD."crViStatus" = 'PASS' AND NEW."crViStatus" = 'FAIL') THEN
      RAISE EXCEPTION 'inventory: the Cr VI result of lot % is %; it changes only to FAIL, on later evidence', OLD."id", OLD."crViStatus"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."requiresCrViTest" <> (NEW."crViStatus" <> 'NOT_REQUIRED') OR NEW."requiresCrViTest" <> (NEW."crViLimitMgKg" IS NOT NULL)
     OR NEW."crViLimitMgKg" <= 0 OR NEW."crViLimitMgKg" > 3 OR NEW."crViMgKg" < 0 THEN
    RAISE EXCEPTION 'inventory: lot % needs the Cr VI test exactly when it has a limit (above 0, at most 3 mg/kg: REACH Annex XVII entry 47) and a result other than NOT_REQUIRED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."crViStatus" = 'PASS' AND NEW."crViMgKg" >= NEW."crViLimitMgKg") OR (NEW."crViStatus" = 'FAIL' AND NEW."crViMgKg" < NEW."crViLimitMgKg") THEN
    RAISE EXCEPTION 'inventory: lot % measured % mg/kg of Cr VI against a limit of %: below the limit is a PASS, at or above it a FAIL', NEW."id", NEW."crViMgKg", NEW."crViLimitMgKg"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."crViStatus" IN ('PASS', 'FAIL') AND NEW."crViEvidence" IS NULL THEN
    RAISE EXCEPTION 'inventory: the Cr VI result of lot % names its evidence (a report on the lot, or the supplier''s report)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."qualityStatus" = 'RELEASED' AND NEW."requiresCrViTest" AND NEW."crViStatus" <> 'PASS' THEN
    RAISE EXCEPTION 'inventory: lot % needs Cr VI evidence (REACH Annex XVII entry 47); its result is %, and it is released only with a PASS', NEW."id", NEW."crViStatus"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."qualityStatus" <> 'QUARANTINE') <> (NEW."qualityDecidedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: lot % is % with the wrong quality decision time', NEW."id", NEW."qualityStatus"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_stock_move_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  enters boolean;
  leaves boolean;
  original record;
  item_tracking text;
  base_uom text;
  lot_status text;
  lot_colour uuid;
  lot_line uuid;
  -- owr-ov-f (BLOCKS F22, F40): why a lot is not RELEASED, as far as the law goes.
  lot_cr_vi boolean;
  lot_ppe boolean;
  line_item uuid;
  line_colour uuid;
  receipt_state text;
  hide_state text;
  on_hand numeric;
  returned record;
  shipped record;
BEGIN
  enters := NEW."toLocationId" IS NOT NULL AND NEW."fromLocationId" IS NULL;
  leaves := NEW."fromLocationId" IS NOT NULL AND NEW."toLocationId" IS NULL;
  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 THEN
    RAISE EXCEPTION 'inventory: stock move % moves a quantity above 0 (its locations give the direction)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."fromLocationId" IS NULL AND NEW."toLocationId" IS NULL) OR NEW."fromLocationId" = NEW."toLocationId" THEN
    RAISE EXCEPTION 'inventory: stock move % leaves a location, enters one, or both (two different ones)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."reversalOfId" IS NULL THEN
    IF (NEW."reason" IN ('OPENING', 'RECEIPT', 'RETURN', 'CUSTOMER_RETURN', 'REMNANT') AND NOT enters)
       OR (NEW."reason" IN ('ISSUE', 'SCRAP', 'SUPPLIER_RETURN', 'SHIPMENT') AND NOT leaves)
       OR (NEW."reason" = 'TRANSFER' AND (NEW."fromLocationId" IS NULL OR NEW."toLocationId" IS NULL))
       OR (NEW."reason" IN ('ADJUSTMENT', 'COUNT') AND NOT (enters OR leaves)) THEN
      RAISE EXCEPTION 'inventory: stock move % is a % with the wrong locations (OPENING, RECEIPT, RETURN, CUSTOMER_RETURN and REMNANT only enter one; ISSUE, SCRAP, SUPPLIER_RETURN and SHIPMENT only leave one; TRANSFER both; ADJUSTMENT and COUNT one side)', NEW."id", NEW."reason"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT m."reason", m."itemId", m."itemColourId", m."lotId", m."hideId", m."baseQuantity", m."receiptLineId", m."workOrderId",
           m."returnLineId", m."shipmentLineId", m."fromLocationId", m."toLocationId", m."reversalOfId"
      INTO original
      FROM "StockMove" m WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF (original."reason", original."itemId", original."itemColourId", original."lotId", original."hideId", original."baseQuantity",
          original."receiptLineId", original."workOrderId", original."returnLineId", original."shipmentLineId")
         IS DISTINCT FROM
         (NEW."reason", NEW."itemId", NEW."itemColourId", NEW."lotId", NEW."hideId", NEW."baseQuantity", NEW."receiptLineId", NEW."workOrderId",
          NEW."returnLineId", NEW."shipmentLineId")
         OR original."fromLocationId" IS DISTINCT FROM NEW."toLocationId"
         OR original."toLocationId" IS DISTINCT FROM NEW."fromLocationId" THEN
        RAISE EXCEPTION 'inventory: stock move % reverses move %: the same reason, item, colour, lot, hide, quantity and document, with its locations swapped', NEW."id", NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF original."reversalOfId" IS NOT NULL THEN
        RAISE EXCEPTION 'inventory: move % is itself a reversal; it is not reversed (post the move again instead)', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF (NEW."reason" = 'RECEIPT') <> (NEW."receiptLineId" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: stock move % is a %; a RECEIPT, and only it, names its goods receipt line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reason" IN ('ISSUE', 'RETURN', 'REMNANT') AND NEW."workOrderId" IS NULL THEN
    RAISE EXCEPTION 'inventory: stock move % is an % without its work order', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b wave 12/16: a REMNANT is an offcut of a hide.
  IF NEW."reason" = 'REMNANT' AND NEW."hideId" IS NULL THEN
    RAISE EXCEPTION 'inventory: stock move % is a REMNANT without its hide', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: a CUSTOMER_RETURN, and only it, names its return line (with that line's customer); a SHIPMENT, and only it, its
  -- shipment line.
  IF (NEW."reason" = 'CUSTOMER_RETURN') <> (NEW."returnLineId" IS NOT NULL) OR (NEW."returnLineId" IS NULL) <> (NEW."returnPartyId" IS NULL) THEN
    RAISE EXCEPTION 'inventory: stock move % is a %; a CUSTOMER_RETURN, and only it, names its return line (with the line''s customer)', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."reason" = 'SHIPMENT') <> (NEW."shipmentLineId" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: stock move % is a %; a SHIPMENT, and only it, names its shipment line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: the reason code is a code (no blank, no spaces); it may say why instead of the note.
  IF NEW."reasonCode" IS NOT NULL AND NEW."reasonCode" !~ '^\S+$' THEN
    RAISE EXCEPTION 'inventory: stock move % names its reason code without spaces', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reason" IN ('ADJUSTMENT', 'COUNT', 'SCRAP') AND NEW."reversalOfId" IS NULL AND btrim(coalesce(NEW."note", '')) = '' AND NEW."reasonCode" IS NULL THEN
    RAISE EXCEPTION 'inventory: stock move % is a % and says why (SCM-192)', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT i."tracking"::text, i."baseUom"::text INTO item_tracking, base_uom FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
  IF FOUND THEN
    IF (item_tracking IN ('LOT', 'HIDE') AND NEW."lotId" IS NULL)
       OR (item_tracking = 'HIDE' AND NEW."hideId" IS NULL)
       OR (item_tracking <> 'HIDE' AND NEW."hideId" IS NOT NULL)
       OR (item_tracking = 'NONE' AND NEW."lotId" IS NOT NULL AND "factory_lot_owner_of"(NEW."tenantId", NEW."lotId") IS NULL) THEN
      RAISE EXCEPTION 'inventory: item % is tracked by %; stock move % names its lot (LOT, HIDE) and hide (HIDE) exactly then', NEW."itemId", item_tracking, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."uom"::text = base_uom AND NEW."quantity" <> NEW."baseQuantity" THEN
      RAISE EXCEPTION 'inventory: stock move % is entered in the base unit %; its quantity is its base quantity', NEW."id", base_uom
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."lotId" IS NOT NULL THEN
    SELECT l."qualityStatus"::text, l."itemColourId", l."receiptLineId" INTO lot_status, lot_colour, lot_line
      FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."lotId";
    IF FOUND THEN
      IF lot_colour IS DISTINCT FROM NEW."itemColourId" THEN
        RAISE EXCEPTION 'inventory: stock move % is of the colour of its lot %', NEW."id", NEW."lotId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."reason" = 'RECEIPT' AND lot_line IS DISTINCT FROM NEW."receiptLineId" THEN
        RAISE EXCEPTION 'inventory: stock move % receives lot %, which is not a lot of its receipt line', NEW."id", NEW."lotId"
          USING ERRCODE = 'check_violation';
      END IF;
      -- owr-ov-f (BLOCKS F40, a bug): the refusal names the real reason; the law only for chromium VI (REACH Annex XVII entry
      -- 47) and a PPE part (Reg. (EU) 2016/425). F22 (the override kit): a plain quarantine or block is used under concession
      -- with a reason (LOT_QUARANTINE / LOT_BLOCKED); REJECTED, a chromium VI result that is not a PASS and a PPE part never.
      IF NEW."reason" = 'ISSUE' AND NEW."reversalOfId" IS NULL AND lot_status <> 'RELEASED' THEN
        SELECT l."requiresCrViTest" AND l."crViStatus"::text <> 'PASS', i."isPpeComponent" INTO lot_cr_vi, lot_ppe
          FROM "Lot" l JOIN "Item" i ON i."tenantId" = l."tenantId" AND i."id" = l."itemId"
         WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."lotId";
        IF lot_cr_vi THEN
          RAISE EXCEPTION 'inventory: lot % is %; only RELEASED stock is issued (REACH Annex XVII entry 47: Cr VI)', NEW."lotId", lot_status
            USING ERRCODE = 'check_violation';
        END IF;
        IF lot_ppe THEN
          RAISE EXCEPTION 'inventory: lot % is %; only RELEASED stock is issued (a PPE part: Reg. (EU) 2016/425)', NEW."lotId", lot_status
            USING ERRCODE = 'check_violation';
        END IF;
        IF lot_status NOT IN ('QUARANTINE', 'BLOCKED') THEN
          RAISE EXCEPTION 'inventory: lot % is %; only RELEASED stock is issued', NEW."lotId", lot_status
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('LOT_' || lot_status) THEN
          RAISE EXCEPTION 'inventory: lot % is %; only RELEASED stock is issued', NEW."lotId", lot_status
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  IF NEW."receiptLineId" IS NOT NULL THEN
    SELECT l."itemId", l."itemColourId", r."status"::text INTO line_item, line_colour, receipt_state
      FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" r ON r."tenantId" = l."tenantId" AND r."id" = l."receiptId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."receiptLineId";
    IF FOUND THEN
      IF line_item <> NEW."itemId" OR line_colour IS DISTINCT FROM NEW."itemColourId" THEN
        RAISE EXCEPTION 'inventory: stock move % posts receipt line %, of another item or colour', NEW."id", NEW."receiptLineId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (NEW."reversalOfId" IS NULL AND receipt_state <> 'OPEN') OR (NEW."reversalOfId" IS NOT NULL AND receipt_state NOT IN ('POSTED', 'REVERSED')) THEN
        RAISE EXCEPTION 'inventory: the goods receipt of line % is %; its moves are posted while it is OPEN (with its posting), reversed while it is POSTED (with its reversal)', NEW."receiptLineId", receipt_state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW."hideId" IS NOT NULL AND NEW."reason" = 'ISSUE' AND NEW."reversalOfId" IS NULL THEN
    SELECT h."state"::text INTO hide_state FROM "Hide" h WHERE h."tenantId" = NEW."tenantId" AND h."id" = NEW."hideId";
    IF FOUND AND hide_state IN ('CONSUMED', 'SCRAPPED', 'RETURNED') THEN
      RAISE EXCEPTION 'inventory: hide % is %; it is not issued', NEW."hideId", hide_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b: a CUSTOMER_RETURN's line is of a return of the move's company and site; a SHIPMENT's line of a shipment of the
  -- move's company, and the garments it takes are of the line's work order (never another batch's).
  IF NEW."returnLineId" IS NOT NULL THEN
    SELECT l."siteId", r."companyId" INTO returned
      FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r."tenantId" = l."tenantId" AND r."id" = l."returnId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."returnLineId";
    IF FOUND AND (returned."siteId" <> NEW."siteId" OR returned."companyId" <> NEW."companyId") THEN
      RAISE EXCEPTION 'inventory: stock move % puts back the goods of return line %, a line of a return of another company or site', NEW."id", NEW."returnLineId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."shipmentLineId" IS NOT NULL THEN
    SELECT s."companyId", l."workOrderId" INTO shipped
      FROM "ShipmentLine" l JOIN "Shipment" s ON s."tenantId" = l."tenantId" AND s."id" = l."shipmentId"
     WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."shipmentLineId";
    IF FOUND AND (shipped."companyId" <> NEW."companyId" OR (NEW."workOrderId" IS NOT NULL AND NEW."workOrderId" <> shipped."workOrderId")) THEN
      RAISE EXCEPTION 'inventory: stock move % ships the garments of shipment line %: a line of a shipment of its company, garments of the line''s work order', NEW."id", NEW."shipmentLineId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLocationId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "Location" l
                  WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."toLocationId" AND l."status" = 'ARCHIVED') THEN
    RAISE EXCEPTION 'inventory: location % is archived; it takes no stock', NEW."toLocationId"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."fromLocationId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."fromLocationId") THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.stock', NEW."tenantId", NEW."siteId", NEW."fromLocationId",
      NEW."itemId", coalesce(NEW."itemColourId"::text, '-'), coalesce(NEW."lotId"::text, '-'), coalesce(NEW."hideId"::text, '-')), 0));
    SELECT coalesce(sum(CASE WHEN m."toLocationId" = NEW."fromLocationId" THEN m."baseQuantity" ELSE -m."baseQuantity" END), 0)
      INTO on_hand
      FROM "StockMove" m
     WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."itemId" = NEW."itemId"
       AND m."itemColourId" IS NOT DISTINCT FROM NEW."itemColourId"
       AND m."lotId" IS NOT DISTINCT FROM NEW."lotId"
       AND m."hideId" IS NOT DISTINCT FROM NEW."hideId"
       AND (m."toLocationId" = NEW."fromLocationId" OR m."fromLocationId" = NEW."fromLocationId");
    IF on_hand < NEW."baseQuantity" THEN
      RAISE EXCEPTION 'inventory: stock move % takes % from location %, which holds % of it; stock never goes below zero', NEW."id", NEW."baseQuantity", NEW."fromLocationId", on_hand
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_goods_receipt_line_customer_supplied_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item_tracking text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."purchaseOrderLineId", NEW."itemId", NEW."receiptId") IS NOT DISTINCT FROM (OLD."purchaseOrderLineId", OLD."itemId", OLD."receiptId") THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "GoodsReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."siteId" = NEW."siteId" AND r."id" = NEW."receiptId" AND r."kind" = 'CUSTOMER_SUPPLIED') THEN
    RETURN NULL;
  END IF;
  SELECT i."tracking"::text INTO item_tracking FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
  IF NEW."purchaseOrderLineId" IS NOT NULL OR item_tracking NOT IN ('LOT', 'HIDE', 'NONE') THEN
    RAISE EXCEPTION 'inventory: receipt line % holds goods a customer sent (CUSTOMER_SUPPLIED): it names no purchase order line, and it comes as lots, which name their owner (its material is kept by %)', NEW."id", item_tracking
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_transfer_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  receiving CONSTANT text[] := ARRAY['receivedQuantity', 'toLocationId', 'toLotId', 'toHideId', 'toRollId'];
  difference CONSTANT text[] := ARRAY['differenceReasonCode', 'differenceNote', 'differenceResolution', 'resolvedAt', 'resolvedById'];
  state text;
  found_transfer boolean;
  tracking text;
  lot_colour uuid;
  roll_lot uuid;
  place record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT t."status"::text INTO state FROM "TransferOrder" t WHERE t."tenantId" = OLD."tenantId" AND t."id" = OLD."transferId";
    IF FOUND AND state <> 'DRAFT' THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer is kept; lines are removed while the transfer is DRAFT', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  SELECT t."status"::text INTO state FROM "TransferOrder" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."transferId" FOR SHARE;
  found_transfer := FOUND;
  IF TG_OP = 'INSERT' AND found_transfer AND state <> 'DRAFT' THEN
    RAISE EXCEPTION 'warehouse: lines are added to a transfer while it is DRAFT, not % (line %)', state, NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."transferId", NEW."fromSiteId", NEW."toSiteId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."transferId", OLD."fromSiteId", OLD."toSiteId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'warehouse: the transfer and creation of line % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF found_transfer AND state <> 'DRAFT'
       AND (to_jsonb(NEW) - (receiving || difference || ARRAY['note', 'version', 'updatedAt']))
           IS DISTINCT FROM (to_jsonb(OLD) - (receiving || difference || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer: what was sent is fixed once it left; what arrived, where it was put and the difference change', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    IF found_transfer AND state IN ('RECEIVED', 'CANCELLED')
       AND (to_jsonb(NEW) - (difference || ARRAY['note', 'version', 'updatedAt']))
           IS DISTINCT FROM (to_jsonb(OLD) - (difference || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer: only its difference and note change', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."receivedQuantity" < OLD."receivedQuantity"
       OR (OLD."toLotId" IS NOT NULL AND NEW."toLotId" IS DISTINCT FROM OLD."toLotId")
       OR (OLD."toHideId" IS NOT NULL AND NEW."toHideId" IS DISTINCT FROM OLD."toHideId")
       OR (OLD."toRollId" IS NOT NULL AND NEW."toRollId" IS DISTINCT FROM OLD."toRollId") THEN
      RAISE EXCEPTION 'warehouse: on line %, what arrived never goes back, and the lot, hide and roll made at the other site are named once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."resolvedAt" IS NOT NULL
       AND (NEW."differenceReasonCode", NEW."differenceResolution", NEW."resolvedAt", NEW."resolvedById")
           IS DISTINCT FROM (OLD."differenceReasonCode", OLD."differenceResolution", OLD."resolvedAt", OLD."resolvedById") THEN
      RAISE EXCEPTION 'warehouse: the difference of line % was settled; it is settled once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."seq" < 1 OR NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."shippedQuantity" < 0 OR NEW."receivedQuantity" < 0
     OR NEW."receivedQuantity" > coalesce(NEW."shippedQuantity", 0) THEN
    RAISE EXCEPTION 'warehouse: line % has a place from 1 and quantities above 0; what left 0 or more; what arrived 0 to what left', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."hideId" IS NOT NULL AND NEW."lotId" IS NULL) OR (NEW."rollId" IS NOT NULL AND NEW."lotId" IS NULL)
     OR (NEW."hideId" IS NOT NULL AND NEW."rollId" IS NOT NULL)
     OR (NEW."toHideId" IS NOT NULL AND NEW."toLotId" IS NULL) OR (NEW."toRollId" IS NOT NULL AND NEW."toLotId" IS NULL)
     OR (NEW."toHideId" IS NOT NULL AND NEW."toRollId" IS NOT NULL) THEN
    RAISE EXCEPTION 'warehouse: line % sends (and receives) a hide or a roll with its lot, not both', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_wh_code_ok"(NEW."differenceReasonCode") OR NOT "factory_recall_words_ok"(NEW."differenceNote", 1000, true)
     OR NOT "factory_recall_words_ok"(NEW."note", 1000, true)
     OR ((NEW."differenceReasonCode" IS NOT NULL OR NEW."differenceNote" IS NOT NULL) AND NEW."shippedQuantity" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: the difference of line % is said once something left: a reason code without spaces (up to 60) and words (up to 1000)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."resolvedAt" IS NULL) <> (NEW."differenceResolution" IS NULL) OR (NEW."resolvedById" IS NOT NULL AND NEW."resolvedAt" IS NULL)
     OR (NEW."differenceResolution" IS NOT NULL AND NEW."differenceReasonCode" IS NULL)
     OR ((TG_OP = 'INSERT' OR NEW."resolvedAt" IS DISTINCT FROM OLD."resolvedAt") AND NOT "factory_recall_not_future"(NEW."resolvedAt")) THEN
    RAISE EXCEPTION 'warehouse: the difference of line % is settled with how and when (by whom optional), after its reason, at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (when set or changed; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' OR (NEW."itemId", NEW."lotId", NEW."hideId") IS DISTINCT FROM (OLD."itemId", OLD."lotId", OLD."hideId") THEN
    SELECT i."tracking"::text INTO tracking FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND ((tracking IN ('LOT', 'HIDE') AND NEW."lotId" IS NULL) OR (tracking = 'HIDE' AND NEW."hideId" IS NULL)
                  OR (tracking = 'NONE' AND NEW."lotId" IS NOT NULL AND "factory_lot_owner_of"(NEW."tenantId", NEW."lotId") IS NULL)) THEN
      RAISE EXCEPTION 'warehouse: line % sends an item tracked by %: its lot (LOT, HIDE) and its hide (HIDE: one line per hide) exactly then', NEW."id", tracking
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."lotId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."lotId", NEW."itemColourId") IS DISTINCT FROM (OLD."lotId", OLD."itemColourId")) THEN
    SELECT l."itemColourId" INTO lot_colour FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."lotId";
    IF FOUND AND lot_colour IS DISTINCT FROM NEW."itemColourId" THEN
      RAISE EXCEPTION 'warehouse: line % sends lot % in the lot''s own colour', NEW."id", NEW."lotId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLotId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLotId" IS DISTINCT FROM OLD."toLotId") THEN
    SELECT l."itemColourId" INTO lot_colour FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."toLotId";
    IF FOUND AND lot_colour IS DISTINCT FROM NEW."itemColourId" THEN
      RAISE EXCEPTION 'warehouse: line % arrives as lot % in the line''s colour', NEW."id", NEW."toLotId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."rollId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."rollId", NEW."lotId") IS DISTINCT FROM (OLD."rollId", OLD."lotId")) THEN
    SELECT r."lotId" INTO roll_lot FROM "FabricRoll" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."rollId";
    IF FOUND AND roll_lot IS DISTINCT FROM NEW."lotId" THEN
      RAISE EXCEPTION 'warehouse: line % sends roll % of its own lot', NEW."id", NEW."rollId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toRollId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toRollId" IS DISTINCT FROM OLD."toRollId") THEN
    SELECT r."lotId" INTO roll_lot FROM "FabricRoll" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."toRollId";
    IF FOUND AND roll_lot IS DISTINCT FROM NEW."toLotId" THEN
      RAISE EXCEPTION 'warehouse: line % arrives as roll % of the lot it arrived as', NEW."id", NEW."toRollId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."fromLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fromLocationId" IS DISTINCT FROM OLD."fromLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."fromSiteId" AND l."id" = NEW."fromLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: line % is picked from a place of the sending site that is not archived and not a transit place', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLocationId" IS DISTINCT FROM OLD."toLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."toSiteId" AND l."id" = NEW."toLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: line % is put into a place of the receiving site that is not archived and not a transit place', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
