-- Written by hand (Prisma models neither checks nor triggers), after the generated 202701030401_goods_without_invoice_schema.
--
--   PurchaseOrderLine    noInvoice: its price is 0 and stays the price; a present is worth 0, new goods for bad ones are worth what those were and
--                        name the claim they answer (the foreign key: of the same supplier and site). Without a reason there is neither a worth nor
--                        a claim. The line's guard is the one of 202701020401, with these columns beside the price that is written afterwards.

ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_no_invoice_check" CHECK (
  ("noInvoice" IS NULL AND "worthPerBase" IS NULL AND "replacesClaimId" IS NULL)
  OR ("noInvoice" = 'GIFT' AND "unitPrice" = 0 AND "worthPerBase" = 0 AND "replacesClaimId" IS NULL)
  OR ("noInvoice" = 'REPLACEMENT' AND "unitPrice" = 0 AND "worthPerBase" > 0 AND "replacesClaimId" IS NOT NULL)
);

CREATE OR REPLACE FUNCTION "factory_purchase_order_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId', 'partyId'];
  answer CONSTANT text[] := ARRAY['confirmedQuantity', 'confirmedDate', 'proposedQuantity', 'proposedDate', 'proposedSplitQuantity',
    'proposedSplitDate', 'proposalReason', 'proposedSubstituteItemId', 'proposedSubstituteNote', 'proposalNeedsBuyer', 'version', 'updatedAt'];
  ending CONSTANT text[] := ARRAY['cancelledAt', 'cancelledById', 'cancelReason', 'closedShortAt', 'closedShortById', 'closeShortReason'];
  state text;
  part_of uuid;
  item_needs_test boolean;
  -- W2b-5 (schema wave 40/44, SCM-088): a confirmed date moved after it was set, with its date change.
  redated boolean := false;
  -- A line that went "as agreed" (price 0) gets its price afterwards: from 0, once, by the office, and nothing else of it changes. Or it is said that
  -- no invoice comes for it (noInvoice), and what its goods are worth. New goods for bad ones may still get a price, or wait for one again: the
  -- supplier gave the money back after all. A present stays one.
  priced_later boolean := false;
  price_columns CONSTANT text[] := ARRAY['unitPrice', 'netAmount', 'noInvoice', 'worthPerBase', 'replacesClaimId', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."purchaseOrderId" <> OLD."purchaseOrderId" THEN
      RAISE EXCEPTION 'supply: purchase order line % never moves to another order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    part_of := NEW."purchaseOrderId";
    SELECT o."status"::text INTO state FROM "PurchaseOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."purchaseOrderId" FOR SHARE;
  ELSE
    part_of := OLD."purchaseOrderId";
    SELECT o."status"::text INTO state FROM "PurchaseOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."purchaseOrderId" FOR SHARE;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF state IS NOT NULL AND state <> 'DRAFT' THEN
      RAISE EXCEPTION 'supply: purchase order % is %; its lines are removed only while it is DRAFT', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF state IS NOT NULL AND state <> 'DRAFT' THEN
      RAISE EXCEPTION 'supply: purchase order % is %; lines are added only while it is DRAFT', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."confirmedQuantity" IS NOT NULL OR NEW."confirmedDate" IS NOT NULL
       OR NEW."proposedQuantity" IS NOT NULL OR NEW."proposedDate" IS NOT NULL OR NEW."proposedSplitQuantity" IS NOT NULL
       OR NEW."proposedSplitDate" IS NOT NULL OR NEW."proposalReason" IS NOT NULL
       OR NEW."proposedSubstituteItemId" IS NOT NULL OR NEW."proposedSubstituteNote" IS NOT NULL OR NEW."proposalNeedsBuyer" THEN
      RAISE EXCEPTION 'supply: purchase order line % is new; the supplier has not confirmed it yet (nor proposed a change)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."cancelledAt" IS NOT NULL OR NEW."closedShortAt" IS NOT NULL THEN
      RAISE EXCEPTION 'supply: purchase order line % is new; it is not cancelled or closed short yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    priced_later := OLD."unitPrice" = 0 AND OLD."cancelledAt" IS NULL AND current_user = 'factory_runtime'
      AND ((NEW."unitPrice" > 0 AND OLD."noInvoice" IS DISTINCT FROM 'GIFT')
           OR (OLD."noInvoice" IS NULL AND NEW."noInvoice" IS NOT NULL)
           OR (OLD."noInvoice" = 'REPLACEMENT' AND NEW."noInvoice" IS NULL))
      AND state IN ('SENT', 'CONFIRMED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED')
      AND (to_jsonb(NEW) - (kept || price_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || price_columns));
    IF (OLD."cancelledAt" IS NOT NULL OR OLD."closedShortAt" IS NOT NULL) AND NOT priced_later
       AND (to_jsonb(NEW) - (kept || ARRAY['version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'supply: purchase order line % is cancelled or closed short; it changes no more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF state IS NOT NULL AND state <> 'DRAFT' AND NOT priced_later
       AND (to_jsonb(NEW) - (kept || answer || ending)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer || ending)) THEN
      RAISE EXCEPTION 'supply: purchase order % is %; its lines change only while it is DRAFT (recall it to change them)', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
    -- a line goods were received against (or are at the dock for) keeps
    -- what it bought — its item, colour, unit, price, variant and certificate — and never asks less than came. A partner
    -- session changes none of these (its own rule below says so) and reads no receipt, so it is not asked here.
    IF ((NEW."itemId", NEW."itemColourId", NEW."uom", NEW."unitPrice", NEW."variantCode", NEW."certificateId")
          IS DISTINCT FROM (OLD."itemId", OLD."itemColourId", OLD."uom", OLD."unitPrice", OLD."variantCode", OLD."certificateId")
        OR NEW."baseQuantity" < OLD."baseQuantity") AND current_user <> 'factory_partner_runtime' THEN
      IF EXISTS (SELECT 1 FROM "GoodsReceiptLine" g JOIN "GoodsReceipt" r ON r."tenantId" = g."tenantId" AND r."id" = g."receiptId"
                  WHERE g."tenantId" = NEW."tenantId" AND g."purchaseOrderLineId" = NEW."id" AND r."status" IN ('OPEN', 'POSTED')) THEN
        -- A price that was not known yet (0) may be written when the goods are here; a known one stays.
        IF (NEW."itemId", NEW."itemColourId", NEW."uom", CASE WHEN OLD."unitPrice" = 0 THEN 0 ELSE NEW."unitPrice" END, NEW."variantCode", NEW."certificateId")
           IS DISTINCT FROM (OLD."itemId", OLD."itemColourId", OLD."uom", OLD."unitPrice", OLD."variantCode", OLD."certificateId") THEN
          RAISE EXCEPTION 'supply: goods were received against purchase order line %; its item, colour, unit, price, variant and certificate stay as they were', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."baseQuantity" < (SELECT coalesce(sum(g."baseQuantity"), 0) FROM "GoodsReceiptLine" g JOIN "GoodsReceipt" r ON r."tenantId" = g."tenantId" AND r."id" = g."receiptId"
                                  WHERE g."tenantId" = NEW."tenantId" AND g."purchaseOrderLineId" = NEW."id" AND r."status" IN ('OPEN', 'POSTED')) THEN
          RAISE EXCEPTION 'supply: purchase order line % asks less than was received against it', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    -- W2b-5 (SCM-088): once set, the confirmed date moves (the quantity as it is) only to the toDate of the line's newest
    -- date change, whose fromDate is the date it had, while the order is open (SENT, CHANGES_PROPOSED, CONFIRMED,
    -- PARTLY_RECEIVED); a partner session never moves it (it records no date change).
    IF OLD."confirmedDate" IS NOT NULL AND NEW."confirmedDate" IS NOT NULL AND NEW."confirmedDate" <> OLD."confirmedDate"
       AND NEW."confirmedQuantity" IS NOT DISTINCT FROM OLD."confirmedQuantity"
       AND state IN ('SENT', 'CHANGES_PROPOSED', 'CONFIRMED', 'PARTLY_RECEIVED') AND current_user <> 'factory_partner_runtime' THEN
      IF NOT "factory_po_date_change_backs"(NEW."tenantId", NEW."id", NULL, OLD."confirmedDate", NEW."confirmedDate") THEN
        RAISE EXCEPTION 'supply: the confirmed date of purchase order line % moves from % to % only with its date change (the line''s newest PoDateChange from % to %)', OLD."id", OLD."confirmedDate", NEW."confirmedDate", OLD."confirmedDate", NEW."confirmedDate"
          USING ERRCODE = 'check_violation';
      END IF;
      redated := true;
    END IF;
    IF (NEW."confirmedQuantity", NEW."confirmedDate") IS DISTINCT FROM (OLD."confirmedQuantity", OLD."confirmedDate")
       AND NOT redated
       AND NOT (state IS NOT DISTINCT FROM 'DRAFT' AND NEW."confirmedQuantity" IS NULL AND NEW."confirmedDate" IS NULL)
       AND ((OLD."confirmedQuantity" IS NOT NULL AND NEW."confirmedQuantity" IS DISTINCT FROM OLD."confirmedQuantity")
            OR (OLD."confirmedDate" IS NOT NULL AND NEW."confirmedDate" IS DISTINCT FROM OLD."confirmedDate")
            OR (state IS NOT NULL AND state NOT IN ('SENT', 'CHANGES_PROPOSED', 'CONFIRMED'))) THEN
      RAISE EXCEPTION 'supply: the supplier''s confirmation of purchase order line % is set once, while its order is SENT or CONFIRMED (or CHANGES_PROPOSED, when the buyer accepts the supplier''s changes), and cleared only while its order is DRAFT for a new revision', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."proposedQuantity", NEW."proposedDate", NEW."proposedSplitQuantity", NEW."proposedSplitDate", NEW."proposalReason",
        NEW."proposedSubstituteItemId", NEW."proposedSubstituteNote", NEW."proposalNeedsBuyer")
       IS DISTINCT FROM
       (OLD."proposedQuantity", OLD."proposedDate", OLD."proposedSplitQuantity", OLD."proposedSplitDate", OLD."proposalReason",
        OLD."proposedSubstituteItemId", OLD."proposedSubstituteNote", OLD."proposalNeedsBuyer")
       AND state IS NOT NULL AND state <> 'SENT'
       AND NOT (state = 'DRAFT' AND NEW."proposedQuantity" IS NULL AND NEW."proposedDate" IS NULL AND NEW."proposedSplitQuantity" IS NULL
                AND NEW."proposedSplitDate" IS NULL AND NEW."proposalReason" IS NULL
                AND NEW."proposedSubstituteItemId" IS NULL AND NEW."proposedSubstituteNote" IS NULL AND NOT NEW."proposalNeedsBuyer") THEN
      RAISE EXCEPTION 'supply: the supplier''s proposal for purchase order line % is written only while its order is SENT (and cleared only while it is DRAFT)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."cancelledAt", NEW."cancelledById", NEW."cancelReason") IS DISTINCT FROM (OLD."cancelledAt", OLD."cancelledById", OLD."cancelReason")
       AND NOT (OLD."cancelledAt" IS NULL AND NEW."cancelledAt" IS NOT NULL AND btrim(coalesce(NEW."cancelReason", '')) <> ''
                AND (state IS NULL OR state NOT IN ('RECEIVED', 'CLOSED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'supply: purchase order line % is cancelled once, with its time and reason, while its order is not received, closed or cancelled', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."closedShortAt", NEW."closedShortById", NEW."closeShortReason") IS DISTINCT FROM (OLD."closedShortAt", OLD."closedShortById", OLD."closeShortReason")
       AND NOT (OLD."closedShortAt" IS NULL AND NEW."closedShortAt" IS NOT NULL AND btrim(coalesce(NEW."closeShortReason", '')) <> ''
                AND (state IS NULL OR state = 'PARTLY_RECEIVED')) THEN
      RAISE EXCEPTION 'supply: purchase order line % is closed short once, with its time and reason, while its order is PARTLY_RECEIVED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_partner_runtime'
       AND ((to_jsonb(NEW) - (kept || answer)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer))
            OR ((NEW."confirmedQuantity", NEW."confirmedDate") IS DISTINCT FROM (OLD."confirmedQuantity", OLD."confirmedDate") AND state IS DISTINCT FROM 'SENT')) THEN
      RAISE EXCEPTION 'supply: a partner session only confirms the lines of its SENT purchase order, or proposes changes to them (line %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."unitPrice" < 0 OR NEW."netAmount" < 0 OR NEW."confirmedQuantity" < 0
     OR NEW."estimatedHides" < 0 OR NEW."areaTolerancePct" < 0 OR NEW."thicknessMinMm" > NEW."thicknessMaxMm" THEN
    RAISE EXCEPTION 'supply: purchase order line % has a quantity above 0, no negative price, amount, confirmed quantity, hides or tolerance, and a thickness range from low to high', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."proposedQuantity" < 0
     OR (NEW."proposedSplitQuantity" IS NULL) <> (NEW."proposedSplitDate" IS NULL)
     OR NEW."proposedSplitQuantity" <= 0
     OR (NEW."proposedSplitQuantity" IS NOT NULL AND (NEW."proposedQuantity" IS NULL OR NEW."proposedQuantity" <= 0 OR NEW."proposedDate" IS NULL)) THEN
    RAISE EXCEPTION 'supply: purchase order line % has no negative proposed quantity, and a second delivery with its quantity and date after a first one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b (wave 22/22, SCM-086): the substitute and the buyer's yes.
  IF NEW."proposedSubstituteItemId" = NEW."itemId"
     OR (NEW."proposedSubstituteNote" IS NOT NULL AND (btrim(NEW."proposedSubstituteNote") = '' OR length(NEW."proposedSubstituteNote") > 2000))
     OR ((NEW."proposedSubstituteItemId" IS NOT NULL OR NEW."proposedSubstituteNote" IS NOT NULL) AND NOT NEW."proposalNeedsBuyer")
     OR (NEW."proposalNeedsBuyer" AND NEW."proposedQuantity" IS NULL AND NEW."proposedDate" IS NULL AND NEW."proposalReason" IS NULL
         AND NEW."proposedSubstituteItemId" IS NULL AND NEW."proposedSubstituteNote" IS NULL) THEN
    RAISE EXCEPTION 'supply: purchase order line % proposes a substitute other than its own item (its words not blank, at most 2000 characters) that always waits for the buyer, and waits for the buyer only with a proposal', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."cancelledAt" IS NOT NULL AND NEW."closedShortAt" IS NOT NULL)
     OR (NEW."cancelledAt" IS NULL AND (NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL))
     OR (NEW."closedShortAt" IS NULL AND (NEW."closedShortById" IS NOT NULL OR NEW."closeShortReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'supply: purchase order line % is cancelled or closed short (not both), each with its own time', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."itemId" <> OLD."itemId" OR NEW."requiresCrViTest" <> OLD."requiresCrViTest" THEN
    SELECT i."requiresCrViTest" INTO item_needs_test FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND item_needs_test AND NOT NEW."requiresCrViTest" THEN
      RAISE EXCEPTION 'supply: item % needs Cr VI evidence (REACH Annex XVII entry 47); purchase order line % must say so', NEW."itemId", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
