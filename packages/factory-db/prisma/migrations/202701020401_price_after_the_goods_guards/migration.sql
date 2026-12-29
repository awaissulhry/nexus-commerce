-- A price that comes after the goods.
--
-- Goods come that nobody ordered, or on an order that went "price as agreed" (its line holds 0). They are in stock and have no value yet: never 0,
-- not known. When the price is known, the office writes it where every price of a purchase stands, on an order, so the supplier's invoice finds it:
--
--   GoodsReceipt, GoodsReceiptLine   a POSTED receipt without an order names it once, and its lines their order's lines (the same thing and colour);
--                                    while that order is a first draft (it was taken back before it went) the names go away again, the lines first
--   PurchaseOrderLine                a price of 0 becomes a price above 0, once, also when the order went and the goods are here; nothing else changes
--   PurchaseOrder                    its amount follows: exactly the sum of its lines
--
-- The office alone: no floor and no partner session. All else in these four functions is as 202612032000 left it. No row is changed by this folder.

-- ---- factory_goods_receipt_guard ----------------------------------------
CREATE OR REPLACE FUNCTION "factory_goods_receipt_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  progress CONSTANT text[] := ARRAY['status', 'postedAt', 'postedById', 'reversedAt', 'reversedById', 'reversalReason', 'cancelledAt',
    'note', 'version', 'updatedAt'];
  -- W2b (B-W2a-31): the supplier's DDT number and date, still corrected while POSTED, with the correction.
  ddt_fix CONSTANT text[] := ARRAY['supplierDdtNumber', 'supplierDdtDate', 'supplierDdtCorrectedAt', 'supplierDdtCorrectedById',
    'supplierDdtCorrectionReason'];
  ddt_changed boolean := false;
  fix_changed boolean := false;
  order_party uuid;
  order_state text;
  order_revision integer;
  -- Goods nobody ordered name their order afterwards (null to one order), or lose it again while it is a first draft.
  named_later boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inventory: goods receipt % is cancelled or reversed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'inventory: goods receipt % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'inventory: the company, number and creation of goods receipt % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('POSTED', 'CANCELLED'))
                OR (OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED')) THEN
      RAISE EXCEPTION 'inventory: goods receipt % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Goods that came without an order name it afterwards: the office, once, on a POSTED receipt of our own goods. The name goes away only
    -- while that order is a first draft (it was taken back before it went) and no line of the receipt names one of its lines any more.
    IF OLD."status" = 'POSTED' AND NEW."status" = 'POSTED' AND NEW."purchaseOrderId" IS DISTINCT FROM OLD."purchaseOrderId" THEN
      IF current_user <> 'factory_runtime' OR NEW."kind" = 'CUSTOMER_SUPPLIED' OR (OLD."purchaseOrderId" IS NOT NULL AND NEW."purchaseOrderId" IS NOT NULL) THEN
        RAISE EXCEPTION 'inventory: goods receipt % is POSTED; the office names the order of goods that came without one, once', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."purchaseOrderId" IS NULL
         AND (EXISTS (SELECT 1 FROM "GoodsReceiptLine" l WHERE l."tenantId" = OLD."tenantId" AND l."receiptId" = OLD."id" AND l."purchaseOrderLineId" IS NOT NULL)
              OR NOT EXISTS (SELECT 1 FROM "PurchaseOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."purchaseOrderId"
                              AND o."status" IN ('DRAFT', 'PENDING_APPROVAL') AND o."revision" = 1)) THEN
        RAISE EXCEPTION 'inventory: goods receipt % keeps its purchase order: it is taken off only while that order is a first draft, its lines first', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      named_later := true;
    END IF;
    IF OLD."status" <> 'OPEN'
       AND (to_jsonb(NEW) - (kept || progress || CASE WHEN named_later THEN ARRAY['purchaseOrderId'] ELSE ARRAY[]::text[] END || CASE WHEN OLD."status" = 'POSTED' THEN ddt_fix ELSE ARRAY[]::text[] END))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || progress || CASE WHEN named_later THEN ARRAY['purchaseOrderId'] ELSE ARRAY[]::text[] END || CASE WHEN OLD."status" = 'POSTED' THEN ddt_fix ELSE ARRAY[]::text[] END)) THEN
      RAISE EXCEPTION 'inventory: goods receipt % is %; what was received changes only while it is OPEN (W2b: a POSTED receipt''s supplier DDT number and date with their correction)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b: on a POSTED receipt, the supplier's DDT number or date changes only with a new, later correction (when, who,
    -- why), and a correction is recorded only with such a change.
    IF OLD."status" = 'POSTED' THEN
      ddt_changed := (NEW."supplierDdtNumber", NEW."supplierDdtDate") IS DISTINCT FROM (OLD."supplierDdtNumber", OLD."supplierDdtDate");
      fix_changed := (NEW."supplierDdtCorrectedAt", NEW."supplierDdtCorrectedById", NEW."supplierDdtCorrectionReason")
                     IS DISTINCT FROM (OLD."supplierDdtCorrectedAt", OLD."supplierDdtCorrectedById", OLD."supplierDdtCorrectionReason");
    END IF;
    IF OLD."status" = 'POSTED'
       AND (ddt_changed <> fix_changed
            OR (ddt_changed AND (NEW."supplierDdtCorrectedAt" IS NULL OR NEW."supplierDdtCorrectedAt" <= coalesce(OLD."supplierDdtCorrectedAt", '-infinity'::timestamptz)))) THEN
      RAISE EXCEPTION 'inventory: goods receipt % is POSTED; its supplier DDT number or date is corrected with a new correction (when, by whom and why), and a correction comes only with such a change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('REVERSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'inventory: goods receipt % is %; only its note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'POSTED' AND (NEW."postedAt", NEW."postedById") IS DISTINCT FROM (OLD."postedAt", OLD."postedById") THEN
      RAISE EXCEPTION 'inventory: goods receipt % was posted; its posting never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" IN ('POSTED', 'REVERSED')) <> (NEW."postedAt" IS NOT NULL)
     OR (NEW."status" = 'REVERSED') <> (NEW."reversedAt" IS NOT NULL)
     OR (NEW."status" = 'REVERSED' AND btrim(coalesce(NEW."reversalReason", '')) = '')
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: goods receipt % is % with the wrong posting, reversal (time and reason) or cancellation', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: a correction is all three (when, by whom, why) or none, and only on a POSTED or REVERSED receipt.
  IF (NEW."supplierDdtCorrectedAt" IS NULL) <> (NEW."supplierDdtCorrectedById" IS NULL)
     OR (NEW."supplierDdtCorrectedAt" IS NULL) <> (btrim(coalesce(NEW."supplierDdtCorrectionReason", '')) = '')
     OR (NEW."supplierDdtCorrectedAt" IS NOT NULL AND NEW."status" NOT IN ('POSTED', 'REVERSED')) THEN
    RAISE EXCEPTION 'inventory: goods receipt % records a supplier DDT correction with when, by whom and why (all or none), only once it is POSTED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."purchaseOrderId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR (NEW."purchaseOrderId", NEW."supplierId") IS DISTINCT FROM (OLD."purchaseOrderId", OLD."supplierId")) THEN
    SELECT o."partyId", o."status"::text, o."revision" INTO order_party, order_state, order_revision
      FROM "PurchaseOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."purchaseOrderId";
    IF FOUND THEN
      IF order_party <> NEW."supplierId" THEN
        RAISE EXCEPTION 'inventory: goods receipt % comes from the supplier of its purchase order %', NEW."id", NEW."purchaseOrderId"
          USING ERRCODE = 'check_violation';
      END IF;
      -- an order being changed (its next revision a draft, or waiting for its yes) is still the
      -- order the supplier holds (the revision before): its goods are received. F14, F16 (the override kit): an order whose
      -- supplier proposed changes, declined, received in full or closed takes goods passed with a reason
      -- (RECEIVE_ORDER_<STATE>); a CANCELLED order, and a first draft or one waiting for its first yes, never.
      IF order_state NOT IN ('SENT', 'CONFIRMED', 'PARTLY_RECEIVED')
         -- The order written afterwards for goods that are here is still a first draft when they name it.
         AND NOT (order_state IN ('DRAFT', 'PENDING_APPROVAL') AND (order_revision > 1 OR named_later)) THEN
        IF order_state NOT IN ('CHANGES_PROPOSED', 'DECLINED', 'RECEIVED', 'CLOSED') THEN
          RAISE EXCEPTION 'inventory: purchase order % is %; goods are received against a SENT, CONFIRMED or PARTLY_RECEIVED order', NEW."purchaseOrderId", order_state
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('RECEIVE_ORDER_' || order_state) THEN
          RAISE EXCEPTION 'inventory: purchase order % is %; goods are received against a SENT, CONFIRMED or PARTLY_RECEIVED order', NEW."purchaseOrderId", order_state
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_goods_receipt_line_guard ----------------------------------------
CREATE OR REPLACE FUNCTION "factory_goods_receipt_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
  receipt_order uuid;
  line_order uuid;
  line_item uuid;
  line_colour uuid;
  -- The line of goods nobody ordered names its order's line afterwards, or loses it again while that order is a first draft.
  named_later boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."receiptId" <> OLD."receiptId" THEN
      RAISE EXCEPTION 'inventory: goods receipt line % never moves to another receipt', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    part_of := NEW."receiptId";
    SELECT r."status"::text, r."purchaseOrderId" INTO state, receipt_order
      FROM "GoodsReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."receiptId" FOR SHARE;
  ELSE
    part_of := OLD."receiptId";
    SELECT r."status"::text, r."purchaseOrderId" INTO state, receipt_order
      FROM "GoodsReceipt" r WHERE r."tenantId" = OLD."tenantId" AND r."id" = OLD."receiptId" FOR SHARE;
  END IF;
  IF TG_OP = 'UPDATE' AND state = 'POSTED' AND current_user = 'factory_runtime'
     AND (to_jsonb(NEW) - ARRAY['purchaseOrderLineId', 'version', 'updatedAt']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['purchaseOrderLineId', 'version', 'updatedAt']) THEN
    named_later := (OLD."purchaseOrderLineId" IS NULL AND NEW."purchaseOrderLineId" IS NOT NULL)
      OR (NEW."purchaseOrderLineId" IS NULL
          AND EXISTS (SELECT 1 FROM "PurchaseOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = receipt_order AND o."status" IN ('DRAFT', 'PENDING_APPROVAL') AND o."revision" = 1));
  END IF;
  IF state IS NOT NULL AND state <> 'OPEN' AND NOT named_later THEN
    RAISE EXCEPTION 'inventory: goods receipt % is %; its lines change only while it is OPEN', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."hideCount" < 0 THEN
    RAISE EXCEPTION 'inventory: goods receipt line % has a quantity above 0 and no negative hide count', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."purchaseOrderLineId" IS NOT NULL AND state IS NOT NULL THEN
    SELECT l."purchaseOrderId", l."itemId", l."itemColourId" INTO line_order, line_item, line_colour
      FROM "PurchaseOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."purchaseOrderLineId";
    -- Goods that name their order afterwards are the very thing of its line: no other article, no other colour, and no reason passes it.
    IF FOUND AND (line_order IS DISTINCT FROM receipt_order OR (named_later AND (line_item <> NEW."itemId" OR line_colour IS DISTINCT FROM NEW."itemColourId"))) THEN
      RAISE EXCEPTION 'inventory: goods receipt line % receives against a line of its receipt''s purchase order, of the same item and colour', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- another article or colour against the line, passed with a reason
    -- (RECEIVE_OTHER_ARTICLE / RECEIVE_OTHER_COLOUR) when the line is written or re-pointed (a later change of the row, an
    -- approver's yes, passes as it is); another article keeps the line's base unit (the received sums add up).
    IF FOUND AND (line_item <> NEW."itemId" OR line_colour IS DISTINCT FROM NEW."itemColourId")
       AND (TG_OP = 'INSERT' OR (NEW."purchaseOrderLineId", NEW."itemId", NEW."itemColourId") IS DISTINCT FROM (OLD."purchaseOrderLineId", OLD."itemId", OLD."itemColourId")) THEN
      IF line_item <> NEW."itemId"
         AND (SELECT i."baseUom" FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = line_item)
             IS DISTINCT FROM (SELECT i."baseUom" FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId") THEN
        RAISE EXCEPTION 'inventory: goods receipt line % receives another article against its purchase order line in another base unit; it is received apart', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT "factory_override_allows"(CASE WHEN line_item <> NEW."itemId" THEN 'RECEIVE_OTHER_ARTICLE' ELSE 'RECEIVE_OTHER_COLOUR' END) THEN
        RAISE EXCEPTION 'inventory: goods receipt line % receives against a line of its receipt''s purchase order, of the same item and colour', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_purchase_order_guard ----------------------------------------
CREATE OR REPLACE FUNCTION "factory_purchase_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId', 'partyId'];
  proposal_columns CONSTANT text[] := ARRAY['proposedAt', 'proposalLinkId', 'proposedByUserId', 'proposedByName', 'proposalSupplierRef', 'proposalNote',
    'proposalDecision', 'proposalDecidedAt', 'proposalDecidedById', 'proposalDecisionNote'];
  progress CONSTANT text[] := ARRAY['status', 'revision', 'sentAt', 'sentById', 'confirmBy', 'confirmedAt', 'confirmedVia', 'confirmLinkId', 'confirmedByUserId',
    'confirmedByName', 'supplierRef', 'confirmNote', 'declinedAt', 'declineReason', 'closedAt', 'cancelledAt', 'cancelReason',
    'internalNote', 'version', 'updatedAt'] || proposal_columns;
  answer CONSTANT text[] := ARRAY['status', 'confirmedAt', 'confirmedVia', 'confirmLinkId', 'confirmedByUserId', 'confirmedByName', 'supplierRef',
    'confirmNote', 'declinedAt', 'declineReason', 'version', 'updatedAt'] || proposal_columns;
  line_count integer;
  line_total bigint;
  still_confirmed integer;
  person_audience text;
  person_party uuid;
  person_status text;
  -- W2b-5 (schema wave 40/44): the send's checks of the delivery schedule.
  still_scheduled integer;
  unscheduled_seq integer;
  -- a partly or fully received order back to DRAFT for its next revision, passed with a reason.
  revising boolean := false;
  -- A line that went "as agreed" (price 0) got its price afterwards: the order's amount follows its lines.
  priced_later boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supply: purchase order % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'supply: purchase order % starts as DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    -- A new proposal replaces the last one: the buyer's last decision is cleared with it.
    IF OLD."status" = 'SENT' AND NEW."status" = 'CHANGES_PROPOSED' THEN
      NEW."proposalDecision" := NULL;
      NEW."proposalDecidedAt" := NULL;
      NEW."proposalDecidedById" := NULL;
      NEW."proposalDecisionNote" := NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'supply: the company, number and creation of purchase order % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- once goods came, a revision of the open part (PARTLY_RECEIVED or RECEIVED back
    -- to DRAFT) is passed with a reason (CHANGE_AFTER_GOODS); the received lines keep what they bought (the line guard).
    IF OLD."status" IN ('PARTLY_RECEIVED', 'RECEIVED') AND NEW."status" = 'DRAFT' THEN
      revising := "factory_override_allows"('CHANGE_AFTER_GOODS');
    END IF;
    -- an order goods were received against (or are at the dock for) is never cancelled: the rest
    -- is closed short. The server refused it already; with revisions and late receipts now possible, the database says so too.
    -- A partner session never cancels (its own rule below says so) and reads no receipt, so it is not asked here (nested: a
    -- statement naming GoodsReceipt is refused to it before it runs).
    IF NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED' AND current_user <> 'factory_partner_runtime' THEN
      IF EXISTS (SELECT 1 FROM "GoodsReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."purchaseOrderId" = NEW."id" AND r."status" IN ('OPEN', 'POSTED')) THEN
        RAISE EXCEPTION 'supply: goods were received against purchase order % (or are at the dock); it is never cancelled: close the rest short', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT revising
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'PENDING_APPROVAL', 'CANCELLED'))
                -- W2b-5: a yes asked before the send; sent with the yes, or back to DRAFT (refused, withdrawn, to change it).
                OR (OLD."status" = 'PENDING_APPROVAL' AND NEW."status" IN ('SENT', 'DRAFT', 'CANCELLED'))
                OR (OLD."status" = 'SENT' AND NEW."status" IN ('CONFIRMED', 'DECLINED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'DRAFT', 'CANCELLED'))
                OR (OLD."status" = 'CHANGES_PROPOSED' AND NEW."status" IN ('CONFIRMED', 'SENT', 'DRAFT'))
                OR (OLD."status" = 'DECLINED' AND NEW."status" IN ('DRAFT', 'CANCELLED'))
                OR (OLD."status" = 'CONFIRMED' AND NEW."status" IN ('PARTLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'DRAFT'))
                OR (OLD."status" IN ('PARTLY_RECEIVED', 'RECEIVED') AND NEW."status" IN ('PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CONFIRMED', 'SENT'))) THEN
      RAISE EXCEPTION 'supply: purchase order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The amount of an order that went goes up only to what its lines say now: one of them had no price yet (the line's own guard: from 0, once).
    IF OLD."status" NOT IN ('DRAFT', 'PENDING_APPROVAL', 'CANCELLED') AND NEW."status" = OLD."status" AND NEW."netAmount" > OLD."netAmount" AND current_user = 'factory_runtime' THEN
      SELECT coalesce(sum(l."netAmount"), 0) INTO line_total FROM "PurchaseOrderLine" l
       WHERE l."tenantId" = NEW."tenantId" AND l."purchaseOrderId" = NEW."id" AND l."cancelledAt" IS NULL;
      priced_later := line_total = NEW."netAmount";
    END IF;
    IF OLD."status" <> 'DRAFT' AND (to_jsonb(NEW) - (kept || progress || CASE WHEN priced_later THEN ARRAY['netAmount'] ELSE ARRAY[]::text[] END))
         IS DISTINCT FROM (to_jsonb(OLD) - (kept || progress || CASE WHEN priced_later THEN ARRAY['netAmount'] ELSE ARRAY[]::text[] END)) THEN
      RAISE EXCEPTION 'supply: purchase order % is %; its terms change only while it is DRAFT (recall it to change it)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CLOSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN priced_later THEN ARRAY['netAmount'] ELSE ARRAY[]::text[] END))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN priced_later THEN ARRAY['netAmount'] ELSE ARRAY[]::text[] END)) THEN
      RAISE EXCEPTION 'supply: purchase order % is %; only its internal note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."confirmedAt", NEW."confirmedVia", NEW."confirmLinkId", NEW."confirmedByUserId", NEW."confirmedByName", NEW."supplierRef", NEW."confirmNote")
       IS DISTINCT FROM
       (OLD."confirmedAt", OLD."confirmedVia", OLD."confirmLinkId", OLD."confirmedByUserId", OLD."confirmedByName", OLD."supplierRef", OLD."confirmNote")
       AND NOT (OLD."status" IN ('SENT', 'CHANGES_PROPOSED') AND NEW."status" = 'CONFIRMED' AND OLD."confirmedAt" IS NULL)
       -- W2a: a confirmed order going back to DRAFT as its next revision loses its confirmation (all of it).
       AND NOT ((OLD."status" = 'CONFIRMED' OR revising) AND NEW."status" = 'DRAFT' AND NEW."confirmedAt" IS NULL AND NEW."confirmedVia" IS NULL
                AND NEW."confirmLinkId" IS NULL AND NEW."confirmedByUserId" IS NULL AND NEW."confirmedByName" IS NULL AND NEW."supplierRef" IS NULL AND NEW."confirmNote" IS NULL) THEN
      RAISE EXCEPTION 'supply: the supplier''s confirmation of purchase order % is set once, when it moves from SENT to CONFIRMED (or from CHANGES_PROPOSED, accepted), and cleared only when a confirmed order goes back to DRAFT for a new revision', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."proposedAt", NEW."proposalLinkId", NEW."proposedByUserId", NEW."proposedByName", NEW."proposalSupplierRef", NEW."proposalNote")
       IS DISTINCT FROM
       (OLD."proposedAt", OLD."proposalLinkId", OLD."proposedByUserId", OLD."proposedByName", OLD."proposalSupplierRef", OLD."proposalNote")
       AND NOT (OLD."status" = 'SENT' AND NEW."status" = 'CHANGES_PROPOSED') THEN
      RAISE EXCEPTION 'supply: the supplier''s proposal for purchase order % is written only when it moves from SENT to CHANGES_PROPOSED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."proposalDecision", NEW."proposalDecidedAt", NEW."proposalDecidedById", NEW."proposalDecisionNote")
       IS DISTINCT FROM
       (OLD."proposalDecision", OLD."proposalDecidedAt", OLD."proposalDecidedById", OLD."proposalDecisionNote")
       AND NOT ((OLD."status" = 'CHANGES_PROPOSED' AND NEW."status" IN ('CONFIRMED', 'SENT', 'DRAFT')) OR (OLD."status" = 'SENT' AND NEW."status" = 'CHANGES_PROPOSED')) THEN
      RAISE EXCEPTION 'supply: the buyer''s decision on the proposal for purchase order % is written only when it leaves CHANGES_PROPOSED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CHANGES_PROPOSED' AND NEW."status" <> OLD."status"
       AND ((NEW."status" = 'CONFIRMED'
             AND (NEW."proposalDecision" IS DISTINCT FROM 'ACCEPTED'
                  OR NOT ((NEW."proposalLinkId" IS NOT NULL AND NEW."confirmedVia" IS NOT DISTINCT FROM 'LINK' AND NEW."confirmLinkId" IS NOT DISTINCT FROM NEW."proposalLinkId")
                          OR (NEW."proposedByUserId" IS NOT NULL AND NEW."confirmedVia" IS NOT DISTINCT FROM 'PORTAL' AND NEW."confirmedByUserId" IS NOT DISTINCT FROM NEW."proposedByUserId"))))
            OR (NEW."status" IN ('SENT', 'DRAFT') AND NEW."proposalDecision" IS DISTINCT FROM 'REFUSED')) THEN
      RAISE EXCEPTION 'supply: purchase order % leaves CHANGES_PROPOSED only by the buyer''s decision: ACCEPTED to CONFIRMED (through the proposal''s link, or PORTAL by the person who proposed it in the portal) or REFUSED back to SENT (or to DRAFT, to counter-propose a new revision)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."declinedAt", NEW."declineReason") IS DISTINCT FROM (OLD."declinedAt", OLD."declineReason")
       AND NOT (OLD."status" = 'SENT' AND NEW."status" = 'DECLINED') THEN
      RAISE EXCEPTION 'supply: the supplier''s decline of purchase order % is written only when it moves from SENT to DECLINED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."sentAt", NEW."sentById") IS DISTINCT FROM (OLD."sentAt", OLD."sentById")
       AND NOT ((OLD."status" IN ('DRAFT', 'PENDING_APPROVAL') AND NEW."status" = 'SENT') OR (OLD."status" IN ('SENT', 'DECLINED', 'CONFIRMED', 'CHANGES_PROPOSED') AND NEW."status" = 'DRAFT') OR revising) THEN
      RAISE EXCEPTION 'supply: purchase order % gets its send time when it is sent, and loses it when it goes back to DRAFT', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."revision" NOT IN (OLD."revision", OLD."revision" + 1)
       OR (NEW."status" = 'DRAFT' AND (OLD."status" IN ('SENT', 'DECLINED', 'CONFIRMED', 'CHANGES_PROPOSED') OR revising)) <> (NEW."revision" = OLD."revision" + 1) THEN
      RAISE EXCEPTION 'supply: the revision of purchase order % goes up by one exactly when a SENT, DECLINED, CONFIRMED or CHANGES_PROPOSED order goes back to DRAFT', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-5: the same checks when it asks its yes (the approver sees the order as it will be sent) and when it is sent with it.
    IF OLD."status" IN ('DRAFT', 'PENDING_APPROVAL') AND NEW."status" IN ('SENT', 'PENDING_APPROVAL') AND NEW."status" <> OLD."status" THEN
      SELECT count(*) FILTER (WHERE l."cancelledAt" IS NULL),
             coalesce(sum(l."netAmount") FILTER (WHERE l."cancelledAt" IS NULL), 0),
             count(*) FILTER (WHERE l."cancelledAt" IS NULL AND l."closedShortAt" IS NULL AND (l."confirmedQuantity" IS NOT NULL OR l."confirmedDate" IS NOT NULL))
        INTO line_count, line_total, still_confirmed
        FROM "PurchaseOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."purchaseOrderId" = NEW."id";
      IF line_count = 0 THEN
        RAISE EXCEPTION 'supply: purchase order % has no line; it cannot be sent (a cancelled line does not count)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF line_total <> NEW."netAmount" THEN
        RAISE EXCEPTION 'supply: the amount of purchase order % (%) is not the sum of its lines (%)', NEW."id", NEW."netAmount", line_total
          USING ERRCODE = 'check_violation';
      END IF;
      IF still_confirmed > 0 THEN
        RAISE EXCEPTION 'supply: % line(s) of purchase order % still hold the confirmation of an earlier revision; clear it before sending revision %', still_confirmed, NEW."id", NEW."revision"
          USING ERRCODE = 'check_violation';
      END IF;
      -- W2b-5 (SCM-052): each live line's deliveries add up to the line (quantity and base quantity), the first on its
      -- need date; none still holds an earlier revision's confirmed date.
      SELECT count(*) FILTER (WHERE d."confirmedDate" IS NOT NULL) INTO still_scheduled
        FROM "PurchaseOrderLineDelivery" d JOIN "PurchaseOrderLine" l ON l."tenantId" = d."tenantId" AND l."id" = d."purchaseOrderLineId"
       WHERE l."tenantId" = NEW."tenantId" AND l."purchaseOrderId" = NEW."id" AND l."cancelledAt" IS NULL AND l."closedShortAt" IS NULL;
      IF still_scheduled > 0 THEN
        RAISE EXCEPTION 'supply: % delivery(ies) of purchase order % still hold the confirmed date of an earlier revision; clear it before sending revision %', still_scheduled, NEW."id", NEW."revision"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT l."seq" INTO unscheduled_seq
        FROM "PurchaseOrderLine" l
        JOIN LATERAL (SELECT count(*) AS n, sum(d."quantity") AS quantity, sum(d."baseQuantity") AS base, min(d."needDate") AS first
                        FROM "PurchaseOrderLineDelivery" d WHERE d."tenantId" = l."tenantId" AND d."purchaseOrderLineId" = l."id") s ON true
       WHERE l."tenantId" = NEW."tenantId" AND l."purchaseOrderId" = NEW."id" AND l."cancelledAt" IS NULL AND s.n > 0
         AND (s.quantity <> l."quantity" OR s.base <> l."baseQuantity" OR s.first <> l."needDate")
       ORDER BY l."seq" LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'supply: the deliveries of line % of purchase order % do not add up to the line (its quantity and base quantity, the first delivery on its need date); it cannot be sent or asked a yes for', unscheduled_seq, NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF current_user = 'factory_partner_runtime'
       AND ((to_jsonb(NEW) - (kept || answer)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer))
            OR (NEW."status" <> OLD."status" AND NOT (OLD."status" = 'SENT' AND NEW."status" IN ('CONFIRMED', 'DECLINED', 'CHANGES_PROPOSED')))) THEN
      RAISE EXCEPTION 'supply: a partner session only confirms or declines its SENT purchase order, or answers it with changes (order %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."revision" < 1 OR NEW."netAmount" < 0 THEN
    RAISE EXCEPTION 'supply: purchase order % has a revision from 1 and no negative amount', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('DRAFT', 'PENDING_APPROVAL') AND NEW."sentAt" IS NOT NULL) OR (NEW."status" NOT IN ('DRAFT', 'PENDING_APPROVAL', 'CANCELLED') AND NEW."sentAt" IS NULL) THEN
    RAISE EXCEPTION 'supply: purchase order % is % with the wrong send time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."confirmBy" IS NOT NULL AND NEW."sentAt" IS NOT NULL AND NEW."confirmBy" <= NEW."sentAt" THEN
    RAISE EXCEPTION 'supply: purchase order % is to be confirmed by a time after it was sent', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."confirmedAt" IS NULL) <> (NEW."confirmedVia" IS NULL)
     OR (NEW."confirmedAt" IS NULL AND (NEW."confirmLinkId" IS NOT NULL OR NEW."confirmedByUserId" IS NOT NULL OR NEW."confirmedByName" IS NOT NULL OR NEW."supplierRef" IS NOT NULL OR NEW."confirmNote" IS NOT NULL))
     OR (NEW."confirmedVia" IS NOT DISTINCT FROM 'LINK') <> (NEW."confirmLinkId" IS NOT NULL)
     OR (NEW."confirmedVia" IS NOT DISTINCT FROM 'PORTAL') <> (NEW."confirmedByUserId" IS NOT NULL)
     OR (NEW."status" = 'CONFIRMED' AND NEW."confirmedAt" IS NULL)
     OR (NEW."status" IN ('DRAFT', 'PENDING_APPROVAL', 'SENT', 'DECLINED', 'CHANGES_PROPOSED') AND NEW."confirmedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'supply: purchase order % is % with an inconsistent confirmation (its time and channel go together, from CONFIRMED on: LINK with its link, PORTAL with its person, OFFICE with neither)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CHANGES_PROPOSED' AND (NEW."proposedAt" IS NULL OR (NEW."proposalLinkId" IS NULL AND NEW."proposedByUserId" IS NULL) OR NEW."proposalDecision" IS NOT NULL))
     OR (NEW."proposalLinkId" IS NOT NULL AND NEW."proposedByUserId" IS NOT NULL)
     OR (NEW."proposedAt" IS NULL AND (NEW."proposalLinkId" IS NOT NULL OR NEW."proposedByUserId" IS NOT NULL OR NEW."proposedByName" IS NOT NULL OR NEW."proposalSupplierRef" IS NOT NULL OR NEW."proposalNote" IS NOT NULL OR NEW."proposalDecision" IS NOT NULL))
     OR (NEW."proposalDecision" IS NULL) <> (NEW."proposalDecidedAt" IS NULL)
     OR (NEW."proposalDecision" IS NULL AND (NEW."proposalDecidedById" IS NOT NULL OR NEW."proposalDecisionNote" IS NOT NULL)) THEN
    RAISE EXCEPTION 'supply: purchase order % is % with an inconsistent proposal (CHANGES_PROPOSED with its time, its link or its portal person (exactly one) and no decision yet; a decision with its time)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."confirmedByUserId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."confirmedByUserId" IS DISTINCT FROM OLD."confirmedByUserId") THEN
    SELECT u."audience"::text, u."partyId", u."status"::text INTO person_audience, person_party, person_status
      FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."confirmedByUserId";
    -- Accepted, a portal proposal's person confirms it even if they left since (the buyer accepts what they proposed).
    IF NOT FOUND OR person_audience <> 'PARTNER' OR person_party IS DISTINCT FROM NEW."partyId"
       OR (person_status <> 'ACTIVE' AND NEW."confirmedByUserId" IS DISTINCT FROM NEW."proposedByUserId") THEN
      RAISE EXCEPTION 'supply: purchase order % is confirmed in the portal by an active person of its own supplier (or, accepted, by the one who proposed it)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."proposedByUserId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."proposedByUserId" IS DISTINCT FROM OLD."proposedByUserId") THEN
    SELECT u."audience"::text, u."partyId", u."status"::text INTO person_audience, person_party, person_status
      FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."proposedByUserId";
    IF NOT FOUND OR person_audience <> 'PARTNER' OR person_party IS DISTINCT FROM NEW."partyId" OR person_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'supply: the changes to purchase order % are proposed in the portal by an active person of its own supplier', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" = 'DECLINED' AND NEW."declinedAt" IS NULL) OR (NEW."declinedAt" IS NULL AND NEW."declineReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'supply: purchase order % is % with the wrong decline time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-5 (SCM-078): an order waiting for its yes names the approval task (by id: another wave's table).
  IF NEW."status" = 'PENDING_APPROVAL' AND NEW."approvalTaskId" IS NULL THEN
    RAISE EXCEPTION 'supply: purchase order % waits for a yes (PENDING_APPROVAL) and names its approval task', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED' AND btrim(coalesce(NEW."cancelReason", '')) = '') THEN
    RAISE EXCEPTION 'supply: purchase order % is % with the wrong closing or cancellation (a cancellation has its time and reason)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_purchase_order_line_guard ----------------------------------------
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
  -- A line that went "as agreed" (price 0) gets its price afterwards: from 0, once, by the office, and nothing else of it changes.
  priced_later boolean := false;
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
    priced_later := OLD."unitPrice" = 0 AND NEW."unitPrice" > 0 AND OLD."cancelledAt" IS NULL AND current_user = 'factory_runtime'
      AND state IN ('SENT', 'CONFIRMED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED')
      AND (to_jsonb(NEW) - (kept || ARRAY['unitPrice', 'netAmount', 'version', 'updatedAt'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['unitPrice', 'netAmount', 'version', 'updatedAt']));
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
