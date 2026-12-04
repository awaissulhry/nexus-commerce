-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-ov-f — flow F's business stops become warnings passed with a reason (design/finish-audit-2026-12-03 BLOCKS F, the plan
-- build/notes/owr-ov-fmig-plan.md; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden"). Built
-- on the override kit (202612031600_platform_overrides_guards): a business check asks "factory_override_allows"('<CODE>'),
-- true only inside a transaction whose command passed that code with a reason (apps/factory-api platform/overrides
-- passChecks); always nested (IF <stop> THEN IF NOT … THEN RAISE), so it is asked only when the stop applies. No table,
-- column or policy changes: fifteen trigger functions redefined whole from their latest body (their triggers unchanged).
--
--   factory_purchase_order_guard          F12 CHANGE_AFTER_GOODS (PARTLY_RECEIVED / RECEIVED back to DRAFT); new hard rule:
--                                         an order goods came against is never CANCELLED
--   factory_purchase_order_line_guard     new hard rule: a line goods came against keeps item, colour, unit, price, variant,
--                                         certificate, and never asks less than came
--   factory_goods_receipt_guard           F13 (a bug) a revision draft or one waiting for its yes is received; F14, F16
--                                         RECEIVE_ORDER_<CHANGES_PROPOSED | DECLINED | RECEIVED | CLOSED>; CANCELLED never
--   factory_goods_receipt_line_guard      F20 RECEIVE_OTHER_ARTICLE / RECEIVE_OTHER_COLOUR (on INSERT or a re-pointed line;
--                                         another article keeps the line's base unit)
--   factory_goods_receipt_line_w2a_guard  F16 RECEIVE_LINE_ENDED
--   factory_stock_move_check              F22 LOT_QUARANTINE / LOT_BLOCKED (never REJECTED, a Cr VI result not PASS, a PPE
--                                         part); F40 (a bug) the words name the real reason, the law only where it applies
--   factory_cut_log_check                 F22, F40 as above for a cut hide; F23 QUALITY_HOLD for a quality-held work order
--   factory_stock_move_quality_hold_check F23 QUALITY_HOLD (lot, hide, work order; after the hold's wait)
--   factory_cut_log_quality_hold_check    F23 QUALITY_HOLD
--   factory_work_order_gate               F23 QUALITY_HOLD, for a cut (CutLog) of a quality-held work order only
--   factory_stock_move_work_order_check   F26 LATE_ISSUE (COMPLETED only, never CLOSED); F23 QUALITY_HOLD
--   factory_stock_move_warehouse_check    F33 LOCATION_BLOCKED (never a COUNT block, never a frozen count line)
--   factory_incoming_inspection_guard     F25 (the decide half) INCOMING_MANDATORY_MISSING / INCOMING_CRITICAL
--   factory_material_substitution_guard   F27 NOT_ON_THE_LINE / OTHER_COLOUR (on INSERT; the own material also when its lot changes; four eyes stays)
--   factory_reservation_guard             F30 (the floor half) RESERVED_FOR_OTHER: the floor lowers or releases another
--                                         order's reservation
--
-- Every wall, law (REACH Annex XVII entry 47, Reg. (EU) 2016/425), money rule (F32, F34, F35, a closed work order's cost),
-- the customer-owned stock wall and the four eyes stay hard; F19 and the frozen count line are kept (the lead's decisions).

-- ---- factory_purchase_order_guard ------------------------------------------------------------------------------------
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
  -- owr-ov-f (BLOCKS F12): a partly or fully received order back to DRAFT for its next revision, passed with a reason.
  revising boolean := false;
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
    -- owr-ov-f (BLOCKS F12, the override kit): once goods came, a revision of the open part (PARTLY_RECEIVED or RECEIVED back
    -- to DRAFT) is passed with a reason (CHANGE_AFTER_GOODS); the received lines keep what they bought (the line guard).
    IF OLD."status" IN ('PARTLY_RECEIVED', 'RECEIVED') AND NEW."status" = 'DRAFT' THEN
      revising := "factory_override_allows"('CHANGE_AFTER_GOODS');
    END IF;
    -- owr-ov-f (a new hard rule): an order goods were received against (or are at the dock for) is never cancelled: the rest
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
    IF OLD."status" <> 'DRAFT' AND (to_jsonb(NEW) - (kept || progress)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || progress)) THEN
      RAISE EXCEPTION 'supply: purchase order % is %; its terms change only while it is DRAFT (recall it to change it)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CLOSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'])) THEN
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

-- ---- factory_purchase_order_line_guard -------------------------------------------------------------------------------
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
    IF (OLD."cancelledAt" IS NOT NULL OR OLD."closedShortAt" IS NOT NULL)
       AND (to_jsonb(NEW) - (kept || ARRAY['version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'supply: purchase order line % is cancelled or closed short; it changes no more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF state IS NOT NULL AND state <> 'DRAFT'
       AND (to_jsonb(NEW) - (kept || answer || ending)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer || ending)) THEN
      RAISE EXCEPTION 'supply: purchase order % is %; its lines change only while it is DRAFT (recall it to change them)', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-ov-f (a new hard rule, BLOCKS F12, F13, F16): a line goods were received against (or are at the dock for) keeps
    -- what it bought — its item, colour, unit, price, variant and certificate — and never asks less than came. A partner
    -- session changes none of these (its own rule below says so) and reads no receipt, so it is not asked here.
    IF ((NEW."itemId", NEW."itemColourId", NEW."uom", NEW."unitPrice", NEW."variantCode", NEW."certificateId")
          IS DISTINCT FROM (OLD."itemId", OLD."itemColourId", OLD."uom", OLD."unitPrice", OLD."variantCode", OLD."certificateId")
        OR NEW."baseQuantity" < OLD."baseQuantity") AND current_user <> 'factory_partner_runtime' THEN
      IF EXISTS (SELECT 1 FROM "GoodsReceiptLine" g JOIN "GoodsReceipt" r ON r."tenantId" = g."tenantId" AND r."id" = g."receiptId"
                  WHERE g."tenantId" = NEW."tenantId" AND g."purchaseOrderLineId" = NEW."id" AND r."status" IN ('OPEN', 'POSTED')) THEN
        IF (NEW."itemId", NEW."itemColourId", NEW."uom", NEW."unitPrice", NEW."variantCode", NEW."certificateId")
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

-- ---- factory_goods_receipt_guard -------------------------------------------------------------------------------------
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
    IF OLD."status" <> 'OPEN'
       AND (to_jsonb(NEW) - (kept || progress || CASE WHEN OLD."status" = 'POSTED' THEN ddt_fix ELSE ARRAY[]::text[] END))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || progress || CASE WHEN OLD."status" = 'POSTED' THEN ddt_fix ELSE ARRAY[]::text[] END)) THEN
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
      -- owr-ov-f (BLOCKS F13, a bug): an order being changed (its next revision a draft, or waiting for its yes) is still the
      -- order the supplier holds (the revision before): its goods are received. F14, F16 (the override kit): an order whose
      -- supplier proposed changes, declined, received in full or closed takes goods passed with a reason
      -- (RECEIVE_ORDER_<STATE>); a CANCELLED order, and a first draft or one waiting for its first yes, never.
      IF order_state NOT IN ('SENT', 'CONFIRMED', 'PARTLY_RECEIVED')
         AND NOT (order_state IN ('DRAFT', 'PENDING_APPROVAL') AND order_revision > 1) THEN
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

-- ---- factory_goods_receipt_line_guard --------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_goods_receipt_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
  receipt_order uuid;
  line_order uuid;
  line_item uuid;
  line_colour uuid;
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
  IF state IS NOT NULL AND state <> 'OPEN' THEN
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
    IF FOUND AND line_order IS DISTINCT FROM receipt_order THEN
      RAISE EXCEPTION 'inventory: goods receipt line % receives against a line of its receipt''s purchase order, of the same item and colour', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-ov-f (BLOCKS F20, the override kit): another article or colour against the line, passed with a reason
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

-- ---- factory_goods_receipt_line_w2a_guard ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_goods_receipt_line_w2a_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ended boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW."receivedQuantity" IS NULL) <> (NEW."receivedUom" IS NULL) OR (NEW."receivedQuantity" IS NULL) <> (NEW."receivedFactor" IS NULL) THEN
    RAISE EXCEPTION 'inventory: goods receipt line % names how it came (quantity, unit and factor) all together or not at all', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."receivedQuantity" IS NOT NULL
     AND (NEW."receivedQuantity" <= 0 OR NEW."receivedFactor" <= 0 OR NEW."baseQuantity" <> round(NEW."receivedQuantity" * NEW."receivedFactor", 4)) THEN
    RAISE EXCEPTION 'inventory: goods receipt line % came as % % of % base units each: its base quantity is % (not %)', NEW."id", NEW."receivedQuantity", NEW."receivedUom", NEW."receivedFactor", round(NEW."receivedQuantity" * NEW."receivedFactor", 4), NEW."baseQuantity"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."purchaseOrderLineId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."purchaseOrderLineId" IS DISTINCT FROM OLD."purchaseOrderLineId") THEN
    SELECT (l."cancelledAt" IS NOT NULL OR l."closedShortAt" IS NOT NULL) INTO ended
      FROM "PurchaseOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."purchaseOrderLineId";
    -- owr-ov-f (BLOCKS F16, the override kit): goods against a line cancelled or closed short, passed with a reason
    -- (RECEIVE_LINE_ENDED); the line stays ended (it counts as complete).
    IF ended THEN
      IF NOT "factory_override_allows"('RECEIVE_LINE_ENDED') THEN
        RAISE EXCEPTION 'inventory: purchase order line % is cancelled or closed short; it takes no more goods (goods receipt line %)', NEW."purchaseOrderLineId", NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_stock_move_check ----------------------------------------------------------------------------------------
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
       OR (item_tracking = 'NONE' AND NEW."lotId" IS NOT NULL) THEN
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

-- ---- factory_cut_log_check -------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_cut_log_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  -- owr-ov-f (BLOCKS F23): a work order held by a quality hold, from RELEASED or IN_PROGRESS.
  order_held_by text;
  order_held_from text;
  -- owr-ov-f (BLOCKS F22, F40): why the hide's lot is not RELEASED, as far as the law goes.
  lot_cr_vi boolean;
  lot_ppe boolean;
  hide record;
  original record;
  at_order numeric;
  cut numeric;
BEGIN
  SELECT w."status"::text, w."holdRecordType", w."heldFromStatus"::text INTO order_state, order_held_by, order_held_from
    FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
    -- owr-ov-f (BLOCKS F23, the override kit): a work order held by a quality hold (from RELEASED or IN_PROGRESS) is cut
    -- under the hold with a reason (QUALITY_HOLD); a production or customer hold, and every other state, never.
    IF NOT (order_state = 'ON_HOLD' AND order_held_by = 'QualityHold' AND order_held_from IN ('RELEASED', 'IN_PROGRESS')) THEN
      RAISE EXCEPTION 'production: work order % is %; hides are cut only for a RELEASED or IN_PROGRESS work order', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'production: work order % is %; hides are cut only for a RELEASED or IN_PROGRESS work order', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."areaUsed" <= 0 OR NEW."baseAreaUsed" <= 0 OR NEW."remnantArea" < 0 OR NEW."baseRemnantArea" < 0
     OR NEW."uom" NOT IN ('M2', 'DM2', 'FT2') OR btrim(NEW."clientEventId") = '' THEN
    RAISE EXCEPTION 'production: cut log entry % uses an area above 0 and leaves a remnant from 0, in M2, DM2 or FT2 (and in the base unit), with its client event id', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'cut log entry', NEW."id");

  SELECT h."state"::text AS state, h."itemId", l."qualityStatus"::text AS quality, i."baseUom"::text AS base_uom INTO hide
    FROM "Hide" h
    JOIN "Lot" l ON l."tenantId" = h."tenantId" AND l."siteId" = h."siteId" AND l."id" = h."lotId"
    JOIN "Item" i ON i."tenantId" = h."tenantId" AND i."id" = h."itemId"
   WHERE h."tenantId" = NEW."tenantId" AND h."siteId" = NEW."siteId" AND h."id" = NEW."hideId";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW."uom"::text = hide.base_uom AND (NEW."areaUsed" <> NEW."baseAreaUsed" OR NEW."remnantArea" <> NEW."baseRemnantArea") THEN
    RAISE EXCEPTION 'production: cut log entry % is entered in the base unit %; its areas are its base areas', NEW."id", hide.base_uom
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.hide-cut', NEW."tenantId", NEW."siteId", NEW."hideId"), 0));

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT c."workOrderId", c."hideId", c."uom"::text AS uom, c."areaUsed", c."baseAreaUsed", c."remnantArea", c."baseRemnantArea", c."reversalOfId"
      INTO original
      FROM "CutLog" c WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF (original."workOrderId", original."hideId", original.uom, original."areaUsed", original."baseAreaUsed", original."remnantArea", original."baseRemnantArea")
         IS DISTINCT FROM
         (NEW."workOrderId", NEW."hideId", NEW."uom"::text, NEW."areaUsed", NEW."baseAreaUsed", NEW."remnantArea", NEW."baseRemnantArea") THEN
        RAISE EXCEPTION 'production: cut log entry % reverses entry %: the same work order, hide, unit and areas', NEW."id", NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF original."reversalOfId" IS NOT NULL THEN
        RAISE EXCEPTION 'production: cut log entry % is itself a reversal; it is not reversed (log the cut again instead)', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "CutLog" r WHERE r."tenantId" = NEW."tenantId" AND r."siteId" = NEW."siteId" AND r."reversalOfId" = NEW."reversalOfId") THEN
        RAISE EXCEPTION 'production: cut log entry % is reversed already', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- owr-ov-f (BLOCKS F40, a bug): the refusal names the real reason; the law only for chromium VI and a PPE part. F22 (the
  -- override kit): a hide of a lot in plain quarantine or blocked is cut under concession with a reason (LOT_QUARANTINE /
  -- LOT_BLOCKED); REJECTED, a chromium VI result that is not a PASS (REACH Annex XVII entry 47) and a PPE part never.
  IF hide.quality <> 'RELEASED' THEN
    SELECT l."requiresCrViTest" AND l."crViStatus"::text <> 'PASS', i."isPpeComponent" INTO lot_cr_vi, lot_ppe
      FROM "Hide" h
      JOIN "Lot" l ON l."tenantId" = h."tenantId" AND l."id" = h."lotId"
      JOIN "Item" i ON i."tenantId" = l."tenantId" AND i."id" = l."itemId"
     WHERE h."tenantId" = NEW."tenantId" AND h."siteId" = NEW."siteId" AND h."id" = NEW."hideId";
    IF lot_cr_vi THEN
      RAISE EXCEPTION 'production: hide % is of a lot that is %; only RELEASED leather is cut (REACH Annex XVII entry 47: Cr VI)', NEW."hideId", hide.quality
        USING ERRCODE = 'check_violation';
    END IF;
    IF lot_ppe THEN
      RAISE EXCEPTION 'production: hide % is of a lot that is %; only RELEASED leather is cut (a PPE part: Reg. (EU) 2016/425)', NEW."hideId", hide.quality
        USING ERRCODE = 'check_violation';
    END IF;
    IF hide.quality NOT IN ('QUARANTINE', 'BLOCKED') THEN
      RAISE EXCEPTION 'production: hide % is of a lot that is %; only RELEASED leather is cut', NEW."hideId", hide.quality
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('LOT_' || hide.quality) THEN
      RAISE EXCEPTION 'production: hide % is of a lot that is %; only RELEASED leather is cut', NEW."hideId", hide.quality
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF hide.state IN ('CONSUMED', 'SCRAPPED') THEN
    RAISE EXCEPTION 'production: hide % is %; it is not cut', NEW."hideId", hide.state
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(CASE WHEN m."fromLocationId" IS NOT NULL AND m."toLocationId" IS NULL THEN m."baseQuantity"
                           WHEN m."fromLocationId" IS NULL AND m."toLocationId" IS NOT NULL THEN -m."baseQuantity"
                           ELSE 0 END), 0)
    INTO at_order
    FROM "StockMove" m
   WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."itemId" = hide."itemId" AND m."lotId" = NEW."lotId"
     AND m."hideId" = NEW."hideId" AND m."workOrderId" = NEW."workOrderId" AND m."reason" IN ('ISSUE', 'RETURN', 'REMNANT');
  SELECT coalesce(sum(CASE WHEN c."reversalOfId" IS NULL THEN c."baseAreaUsed" ELSE -c."baseAreaUsed" END), 0)
    INTO cut
    FROM "CutLog" c
   WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."hideId" = NEW."hideId" AND c."workOrderId" = NEW."workOrderId";
  IF cut + NEW."baseAreaUsed" > at_order THEN
    RAISE EXCEPTION 'production: hide % has % (base unit) at work order % (issued minus returned, in the stock ledger) and % of it was cut; a cut of % does not fit', NEW."hideId", at_order, NEW."workOrderId", cut, NEW."baseAreaUsed"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_stock_move_quality_hold_check ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_stock_move_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held uuid;
BEGIN
  -- owr-ov-f (BLOCKS F23, the override kit): issued under an open quality hold with a reason (QUALITY_HOLD), after the
  -- hold's wait; the hold stays open. The release, pack and ship checks of held garments stay as they are.
  PERFORM "factory_quality_hold_wait"(NEW."tenantId", ARRAY[NEW."lotId", NEW."hideId", NEW."workOrderId"]);
  held := "factory_quality_hold_of"(NEW."tenantId", 'Lot', ARRAY[NEW."lotId"]);
  IF held IS NOT NULL THEN
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'quality: lot % is on hold (hold %); its stock is not issued until the hold is released (QHS-074)', NEW."lotId", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  held := "factory_quality_hold_of"(NEW."tenantId", 'Hide', ARRAY[NEW."hideId"]);
  IF held IS NOT NULL THEN
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'quality: hide % is on hold (hold %); it is not issued until the hold is released (QHS-074)', NEW."hideId", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  held := "factory_quality_hold_of"(NEW."tenantId", 'WorkOrder', ARRAY[NEW."workOrderId"]);
  IF held IS NOT NULL THEN
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'quality: work order % is on hold (hold %); nothing is issued to it until the hold is released (MES-008)', NEW."workOrderId", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_cut_log_quality_hold_check ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_cut_log_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held uuid;
BEGIN
  -- owr-ov-f (BLOCKS F23, the override kit): cut under an open quality hold with a reason (QUALITY_HOLD); the hold stays open.
  PERFORM "factory_quality_hold_wait"(NEW."tenantId", ARRAY[NEW."lotId", NEW."hideId", NEW."workOrderId"]);
  held := coalesce("factory_quality_hold_of"(NEW."tenantId", 'Hide', ARRAY[NEW."hideId"]), "factory_quality_hold_of"(NEW."tenantId", 'Lot', ARRAY[NEW."lotId"]));
  IF held IS NOT NULL THEN
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'quality: hide % (lot %) is on hold (hold %); it is not cut until the hold is released (QHS-074)', NEW."hideId", NEW."lotId", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  held := "factory_quality_hold_of"(NEW."tenantId", 'WorkOrder', ARRAY[NEW."workOrderId"]);
  IF held IS NOT NULL THEN
    IF NOT "factory_override_allows"('QUALITY_HOLD') THEN
      RAISE EXCEPTION 'quality: work order % is on hold (hold %); nothing is cut for it until the hold is released (MES-008)', NEW."workOrderId", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_work_order_gate -----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_work_order_gate"(tenant uuid, work_order uuid, what text, row_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  reason text;
  held_by text;
  held_from text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(concat_ws('|', 'factory.work-order-gate', tenant, work_order), 0));
  SELECT w."status"::text, w."holdReason", w."holdRecordType", w."heldFromStatus"::text INTO order_state, reason, held_by, held_from
    FROM "WorkOrder" w WHERE w."tenantId" = tenant AND w."id" = work_order;
  IF FOUND AND order_state = 'ON_HOLD' THEN
    -- owr-ov-f (BLOCKS F23, the override kit): a cut for a work order held by a quality hold (from RELEASED or IN_PROGRESS)
    -- passes with a reason (QUALITY_HOLD); every other table of this gate, and a production or customer hold, never.
    IF what = 'CutLog' AND held_by = 'QualityHold' AND held_from IN ('RELEASED', 'IN_PROGRESS') THEN
      IF "factory_override_allows"('QUALITY_HOLD') THEN
        RETURN;
      END IF;
    END IF;
    RAISE EXCEPTION 'production: work order % is ON_HOLD (%); % % waits until the hold is lifted (MES-008)', work_order, reason, what, row_id
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- ---- factory_stock_move_work_order_check -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_stock_move_work_order_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  order_held_by text;
  order_held_from text;
BEGIN
  IF NEW."workOrderId" IS NULL THEN
    -- An ISSUE or RETURN without its work order: StockMove_check refuses it, with its own words.
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.work-order-issue', NEW."tenantId", NEW."workOrderId"), 0));
  SELECT w."status"::text, w."holdRecordType", w."heldFromStatus"::text INTO order_state, order_held_by, order_held_from
    FROM "WorkOrder" w
   WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inventory: stock move % is an % for work order %, which is not a work order of its site', NEW."id", NEW."reason", NEW."workOrderId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF order_state = 'DRAFT' THEN
    RAISE EXCEPTION 'inventory: work order % is DRAFT; nothing is issued to it or returned from it (stock move %)', NEW."workOrderId", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-f (the override kit): BLOCKS F26 a late issue to a COMPLETED work order with a reason (LATE_ISSUE: its cost
  -- follows); F23 an issue to a work order held by a quality hold (from RELEASED or IN_PROGRESS) with a reason
  -- (QUALITY_HOLD). DRAFT, CANCELLED, CLOSED (it takes no cost entry) and a production or customer hold never.
  IF NEW."reason" = 'ISSUE' AND NEW."reversalOfId" IS NULL AND order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
    IF NOT (order_state = 'COMPLETED' OR (order_state = 'ON_HOLD' AND order_held_by = 'QualityHold' AND order_held_from IN ('RELEASED', 'IN_PROGRESS'))) THEN
      RAISE EXCEPTION 'inventory: work order % is %; stock is issued only to a RELEASED or IN_PROGRESS work order (stock move %)', NEW."workOrderId", order_state, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"(CASE WHEN order_state = 'COMPLETED' THEN 'LATE_ISSUE' ELSE 'QUALITY_HOLD' END) THEN
      RAISE EXCEPTION 'inventory: work order % is %; stock is issued only to a RELEASED or IN_PROGRESS work order (stock move %)', NEW."workOrderId", order_state, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_stock_move_warehouse_check ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_stock_move_warehouse_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  floor_session boolean := current_user = 'factory_floor_runtime';
  line record;
  original_line uuid;
  blocked record;
  frozen record;
  limit_days integer;
  entered date;
BEGIN
  -- 1. The transfer line.
  IF NEW."reason" IN ('TRANSFER_OUT', 'TRANSFER_IN') AND NEW."transferLineId" IS NULL THEN
    RAISE EXCEPTION 'inventory: stock move % is a % and names its transfer line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."transferLineId" IS NOT NULL AND NEW."reason" NOT IN ('TRANSFER', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT') THEN
    RAISE EXCEPTION 'inventory: stock move % is a %; only a TRANSFER, TRANSFER_OUT, TRANSFER_IN or ADJUSTMENT names a transfer line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversalOfId" IS NULL
     AND ((NEW."reason" = 'TRANSFER_OUT' AND NOT (NEW."fromLocationId" IS NOT NULL AND NEW."toLocationId" IS NULL))
          OR (NEW."reason" = 'TRANSFER_IN' AND NOT (NEW."toLocationId" IS NOT NULL AND NEW."fromLocationId" IS NULL))) THEN
    RAISE EXCEPTION 'inventory: stock move % is a % with the wrong locations (a TRANSFER_OUT only leaves one, a TRANSFER_IN only enters one)', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT m."transferLineId" INTO original_line FROM "StockMove" m
     WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = NEW."reversalOfId";
    IF FOUND AND original_line IS DISTINCT FROM NEW."transferLineId" THEN
      RAISE EXCEPTION 'inventory: stock move % reverses move % and names its transfer line', NEW."id", NEW."reversalOfId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."transferLineId" IS NOT NULL THEN
    IF floor_session THEN
      RAISE EXCEPTION 'inventory: transfers between sites are posted by the office (stock move %)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."fromSiteId", l."toSiteId", l."itemId", l."itemColourId", l."lotId", l."hideId", l."toLotId", l."toHideId",
           t."status"::text AS status, t."transitLocationId", t."number"
      INTO line
      FROM "TransferLine" l JOIN "TransferOrder" t ON t."tenantId" = l."tenantId" AND t."id" = l."transferId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."transferLineId";
    IF FOUND THEN
      IF NEW."itemId" <> line."itemId" OR NEW."itemColourId" IS DISTINCT FROM line."itemColourId" THEN
        RAISE EXCEPTION 'inventory: stock move % carries a line of transfer %: its item in its colour', NEW."id", line."number"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."reason" = 'TRANSFER_IN' THEN
        IF NEW."siteId" <> line."toSiteId" OR NEW."lotId" IS DISTINCT FROM line."toLotId" OR NEW."hideId" IS DISTINCT FROM line."toHideId" THEN
          RAISE EXCEPTION 'inventory: stock move % receives a line of transfer % at the receiving site, as the lot and hide the line names there (name them on the line first)', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM "Location" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId"
                    AND x."id" = coalesce(NEW."toLocationId", NEW."fromLocationId") AND x."kind" = 'TRANSIT') THEN
          RAISE EXCEPTION 'inventory: stock move % receives a line of transfer % into a place of the site, not a transit one', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        IF NEW."siteId" <> line."fromSiteId" OR NEW."lotId" IS DISTINCT FROM line."lotId" OR NEW."hideId" IS DISTINCT FROM line."hideId" THEN
          RAISE EXCEPTION 'inventory: stock move % moves a line of transfer % at the sending site, of the lot and hide the line sends', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."reversalOfId" IS NULL
           AND ((NEW."reason" = 'TRANSFER' AND NEW."toLocationId" IS DISTINCT FROM line."transitLocationId")
                OR (NEW."reason" IN ('TRANSFER_OUT', 'ADJUSTMENT')
                    AND (NEW."fromLocationId" IS DISTINCT FROM line."transitLocationId" OR NEW."toLocationId" IS NOT NULL))) THEN
          RAISE EXCEPTION 'inventory: stock move % of transfer %: the ship moves its goods onto the transfer''s transit location (a TRANSFER), the receipt (TRANSFER_OUT) and a difference written off (an ADJUSTMENT) take them off it', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW."reversalOfId" IS NULL
         AND ((NEW."reason" = 'TRANSFER' AND line.status NOT IN ('DRAFT', 'SHIPPED'))
              OR (NEW."reason" IN ('TRANSFER_OUT', 'TRANSFER_IN') AND line.status NOT IN ('SHIPPED', 'PARTLY_RECEIVED'))
              OR (NEW."reason" = 'ADJUSTMENT' AND line.status NOT IN ('SHIPPED', 'PARTLY_RECEIVED', 'RECEIVED'))) THEN
        RAISE EXCEPTION 'inventory: transfer % is %: its goods leave with the ship (while it is DRAFT, in the ship''s command), are received while it is SHIPPED or PARTLY_RECEIVED, and a difference is written off from SHIPPED on (stock move %, a %)', line."number", line.status, NEW."id", NEW."reason"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- 2. A TRANSIT location moves only with a transfer.
  IF NEW."transferLineId" IS NULL
     AND EXISTS (SELECT 1 FROM "Location" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId"
                  AND x."id" IN (NEW."fromLocationId", NEW."toLocationId") AND x."kind" = 'TRANSIT') THEN
    RAISE EXCEPTION 'inventory: stock move % enters or leaves a transit location without its transfer; goods in transit move only with their transfer (the ship, the receipt, a difference written off)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- 3. A blocked location (SCM-181).
  IF NEW."reason" <> 'COUNT' THEN
    SELECT x."code", x."blockReason"::text AS why INTO blocked FROM "Location" x
     WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" IN (NEW."fromLocationId", NEW."toLocationId")
       AND x."blockedAt" IS NOT NULL AND (x."blockedUntil" IS NULL OR x."blockedUntil" >= "factory_money_rome_day"(now()))
     LIMIT 1;
    -- owr-ov-f (BLOCKS F33, the override kit): a move in or out of a blocked place passes with a reason
    -- (LOCATION_BLOCKED); a place blocked by a count (COUNT), and a frozen count line (4.), never.
    IF FOUND THEN
      IF blocked.why IS NOT DISTINCT FROM 'COUNT' OR NOT "factory_override_allows"('LOCATION_BLOCKED') THEN
        RAISE EXCEPTION 'inventory: location % is blocked (%); it takes no move in or out until it is unblocked (stock move %)', blocked."code", blocked.why, NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- 4. A frozen count line (SCM-226).
  IF NEW."reason" <> 'COUNT' THEN
    SELECT c."number", x."code" INTO frozen
      FROM "StockCountLine" l
      JOIN "StockCount" c ON c."tenantId" = l."tenantId" AND c."id" = l."countId"
      JOIN "Location" x ON x."tenantId" = l."tenantId" AND x."id" = l."locationId"
     WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."itemId" = NEW."itemId"
       AND l."locationId" IN (NEW."fromLocationId", NEW."toLocationId") AND l."frozenAt" IS NOT NULL
       AND c."status" = 'COUNTING'
       AND (l."countedAt" IS NULL OR (l."recountRequestedAt" IS NOT NULL AND l."recountedAt" IS NULL))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'inventory: count % is counting this material at location % (a frozen line); its moves wait until the line is counted (stock move %)', frozen."number", frozen."code", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- 5. The posting date (SCM-196).
  IF NEW."postingDate" IS NOT NULL THEN
    entered := "factory_money_rome_day"(now());
    IF floor_session AND NEW."postingDate" <> entered THEN
      RAISE EXCEPTION 'inventory: a move posted from the floor counts on the day it is entered (%), not % (stock move %)', entered, NEW."postingDate", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."postingDate" > entered THEN
      RAISE EXCEPTION 'inventory: the posting date % of stock move % is not after the day it is entered (%)', NEW."postingDate", NEW."id", entered
        USING ERRCODE = 'check_violation';
    END IF;
    limit_days := "factory_wh_back_dating_days"(NEW."tenantId", NEW."companyId");
    IF limit_days IS NOT NULL AND NEW."postingDate" < entered - limit_days THEN
      RAISE EXCEPTION 'inventory: the posting date % of stock move % goes back further than its company allows (% days: from %)', NEW."postingDate", NEW."id", limit_days, entered - limit_days
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_incoming_inspection_guard -------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_incoming_inspection_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  problem text;
  critical_failed boolean;
  computed "InspectionResult";
  whole_accepted boolean;
  whole_rejected boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: incoming inspection % is kept (cancelled when abandoned), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'quality: incoming inspection % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM "factory_inspection_version_usable"(NEW."tenantId", NEW."planVersionId", ARRAY['INCOMING'], 'incoming inspection', NEW."id");
    IF NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'incoming inspection', NEW."id");
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."lotId", NEW."itemId", NEW."subcontractReceiptId", NEW."workOrderId", NEW."planVersionId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."lotId", OLD."itemId", OLD."subcontractReceiptId", OLD."workOrderId", OLD."planVersionId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the company, subject, plan version and creation of incoming inspection % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: incoming inspection % is %; a decided or cancelled inspection never changes (a correction is an amendment)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."aqlProfileId" IS DISTINCT FROM OLD."aqlProfileId" AND NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'incoming inspection', NEW."id");
    END IF;
    IF (NEW."aqlProfileId", NEW."codeLetter") IS DISTINCT FROM (OLD."aqlProfileId", OLD."codeLetter")
       AND (NEW."foundCritical" > 0 OR NEW."foundMajor" > 0 OR NEW."foundMinor" > 0
            OR "factory_inspection_counting_started"(NEW."tenantId", NULL, NEW."id", NULL)
            OR EXISTS (SELECT 1 FROM "IncomingHideResult" h WHERE h."tenantId" = NEW."tenantId" AND h."incomingInspectionId" = NEW."id")
            OR EXISTS (SELECT 1 FROM "IncomingRollResult" r WHERE r."tenantId" = NEW."tenantId" AND r."incomingInspectionId" = NEW."id")
            OR EXISTS (SELECT 1 FROM "IncomingComponentResult" c WHERE c."tenantId" = NEW."tenantId" AND c."incomingInspectionId" = NEW."id")) THEN
      RAISE EXCEPTION 'quality: the AQL profile of incoming inspection % is frozen once counting starts', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."lotId" IS NULL) = (NEW."subcontractReceiptId" IS NULL)
     OR (NEW."lotId" IS NULL) <> (NEW."itemId" IS NULL)
     OR (NEW."subcontractReceiptId" IS NULL) <> (NEW."workOrderId" IS NULL) THEN
    RAISE EXCEPTION 'quality: incoming inspection % is of a lot with its item, or of a workshop''s receipt with its work order, exactly one of the two', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lotSize" <= 0 OR NEW."sampleSize" < 1 OR NEW."sampleSize" > NEW."lotSize" THEN
    RAISE EXCEPTION 'quality: incoming inspection % has a lot above 0 and a sample from 1 up to the lot', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF num_nonnulls(NEW."inspectionLevel", NEW."aqlMajor", NEW."aqlMinor", NEW."acceptMajor", NEW."acceptMinor") NOT IN (0, 5)
     OR btrim(NEW."inspectionLevel") = '' OR NEW."aqlMajor" < 0 OR NEW."aqlMinor" < 0
     OR NEW."acceptMajor" < 0 OR NEW."acceptMinor" < 0 OR NEW."acceptMajor" > NEW."sampleSize" OR NEW."acceptMinor" > NEW."sampleSize" THEN
    RAISE EXCEPTION 'quality: incoming inspection % keeps its sampling plan whole or not at all: level, AQLs from 0, acceptance numbers from 0 up to the sample', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."foundCritical" NOT BETWEEN 0 AND NEW."sampleSize" OR NEW."foundMajor" NOT BETWEEN 0 AND NEW."sampleSize" OR NEW."foundMinor" NOT BETWEEN 0 AND NEW."sampleSize" THEN
    RAISE EXCEPTION 'quality: incoming inspection % counts units with a defect from 0 up to its sample of %', NEW."id", NEW."sampleSize"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."codeLetter" IS NOT NULL AND NOT "factory_inspection_letter_ok"(NEW."codeLetter") THEN
    RAISE EXCEPTION 'quality: incoming inspection % has an ISO 2859-1 code letter (A to R, no I or O), not %', NEW."id", NEW."codeLetter"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."inspectorWorkerId" IS NOT NULL AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: incoming inspection % names one inspector: a worker of the site or an office user', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the inspection of a worker (the signed-in floor inspector), not of an office user (incoming inspection %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DECIDED') <> (NEW."decidedAt" IS NOT NULL)
     OR (NEW."status" = 'DECIDED') <> (btrim(coalesce(NEW."signatureSha256", '')) <> '')
     OR num_nonnulls(NEW."acceptedQuantity", NEW."rejectedQuantity", NEW."toSortQuantity") <> (CASE WHEN NEW."status" = 'DECIDED' THEN 3 ELSE 0 END)
     OR (NEW."status" = 'DECIDED' AND NEW."inspectorWorkerId" IS NULL AND NEW."inspectorUserId" IS NULL) THEN
    RAISE EXCEPTION 'quality: incoming inspection % is %; its inspector, time, signature and three quantities are set exactly when DECIDED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'DECIDED' AND (NEW."computedResult" IS NOT NULL OR NEW."overrideReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: incoming inspection % is %; only a decided inspection has a computed result or an override reason', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'quality: incoming inspection % is %; when and why it was cancelled are set exactly when CANCELLED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'OPEN' AND NEW."status" = 'DECIDED' THEN
    IF NEW."acceptedQuantity" < 0 OR NEW."rejectedQuantity" < 0 OR NEW."toSortQuantity" < 0
       OR NEW."acceptedQuantity" + NEW."rejectedQuantity" + NEW."toSortQuantity" <> NEW."lotSize" THEN
      RAISE EXCEPTION 'quality: incoming inspection % decides accepted, rejected and to sort from 0, adding up to the lot of %', NEW."id", NEW."lotSize"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "IncomingHideResult" h WHERE h."tenantId" = NEW."tenantId" AND h."incomingInspectionId" = NEW."id" AND h."decision" IS NULL)
       OR EXISTS (SELECT 1 FROM "IncomingRollResult" r WHERE r."tenantId" = NEW."tenantId" AND r."incomingInspectionId" = NEW."id" AND r."decision" IS NULL)
       OR EXISTS (SELECT 1 FROM "IncomingComponentResult" c WHERE c."tenantId" = NEW."tenantId" AND c."incomingInspectionId" = NEW."id" AND c."decision" IS NULL) THEN
      RAISE EXCEPTION 'quality: incoming inspection % is decided with a decision on every hide, roll and component', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    whole_accepted := NEW."acceptedQuantity" = NEW."lotSize";
    whole_rejected := NEW."rejectedQuantity" = NEW."lotSize";
    problem := "factory_inspection_results_problem"(NEW."tenantId", NEW."planVersionId", NULL, NEW."id", NULL);
    critical_failed := "factory_inspection_failed_critical"(NEW."tenantId", NEW."planVersionId", NULL, NEW."id", NULL) IS NOT NULL;
    computed := CASE WHEN NEW."foundCritical" > 0 OR critical_failed
                       OR NEW."foundMajor" > coalesce(NEW."acceptMajor", NEW."sampleSize") OR NEW."foundMinor" > coalesce(NEW."acceptMinor", NEW."sampleSize")
                     THEN 'FAIL'::"InspectionResult" ELSE 'PASS'::"InspectionResult" END;
    NEW."computedResult" := computed;
    -- owr-ov-f (BLOCKS F25, the decide half; the override kit): the whole lot accepted under concession, with a reason, over a
    -- missing mandatory check (INCOMING_MANDATORY_MISSING) or a critical defect or failed critical check
    -- (INCOMING_CRITICAL); the finding stays on the inspection, and a PPE part still waits for its certificate at the lot's
    -- release (the law). The shared helpers above are not changed.
    IF whole_accepted AND problem IS NOT NULL THEN
      IF problem LIKE 'mandatory check %' THEN
        IF NOT "factory_override_allows"('INCOMING_MANDATORY_MISSING') THEN
          RAISE EXCEPTION 'quality: incoming inspection % does not accept the whole lot: %', NEW."id", problem
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF critical_failed THEN
        IF NOT "factory_override_allows"('INCOMING_CRITICAL') THEN
          RAISE EXCEPTION 'quality: incoming inspection % does not accept the whole lot: %', NEW."id",
            CASE WHEN problem LIKE 'mandatory check %' THEN format('critical check %s failed', "factory_inspection_failed_critical"(NEW."tenantId", NEW."planVersionId", NULL, NEW."id", NULL)) ELSE problem END
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    IF whole_accepted AND NEW."foundCritical" > 0 THEN
      IF NOT "factory_override_allows"('INCOMING_CRITICAL') THEN
        RAISE EXCEPTION 'quality: incoming inspection % found % unit(s) with a critical defect; a critical defect is never accepted', NEW."id", NEW."foundCritical"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF ((whole_accepted AND computed = 'FAIL') OR (whole_rejected AND computed = 'PASS')) <> (btrim(coalesce(NEW."overrideReason", '')) <> '') THEN
      RAISE EXCEPTION 'quality: incoming inspection % carries the inspector''s reason exactly when the whole lot is decided against its computed result (%)', NEW."id", computed
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_material_substitution_guard -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_material_substitution_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  floor_session boolean := current_user = 'factory_floor_runtime';
  floor_issue CONSTANT text[] := ARRAY['status', 'issuedAt', 'moveIds', 'toLotId', 'version', 'updatedAt'];
  moved boolean := false;
  order_state text;
  alternate record;
  lot record;
  asker_user uuid;
  wanted integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'WAITING' OR NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL OR NEW."refuseReason" IS NOT NULL
       OR NEW."issuedAt" IS NOT NULL OR cardinality(NEW."moveIds") > 0 OR NEW."withdrawnAt" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL THEN
      RAISE EXCEPTION 'warehouse: substitution % is asked first (WAITING, nothing decided, issued or withdrawn)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
    IF FOUND AND order_state NOT IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD') THEN
      RAISE EXCEPTION 'warehouse: work order % is %; a substitute is asked for a work order that is not done', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    moved := NEW."status" <> OLD."status";
    IF (NEW."siteId", NEW."workOrderId", NEW."styleRevisionId", NEW."bomLineId", NEW."fromItemId", NEW."toItemId", NEW."toItemColourId",
        NEW."alternateId", NEW."quantity", NEW."uom", NEW."baseQuantity", NEW."reasonCode", NEW."reason", NEW."ruleAnswer",
        NEW."requestedById", NEW."requestedByWorkerId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."siteId", OLD."workOrderId", OLD."styleRevisionId", OLD."bomLineId", OLD."fromItemId", OLD."toItemId", OLD."toItemColourId",
        OLD."alternateId", OLD."quantity", OLD."uom", OLD."baseQuantity", OLD."reasonCode", OLD."reason", OLD."ruleAnswer",
        OLD."requestedById", OLD."requestedByWorkerId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'warehouse: what substitution % replaces and by what, how much, why, the rule''s answer, who asked and its creation never change (ask again)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF moved AND NOT ((OLD."status" = 'WAITING' AND NEW."status" IN ('APPROVED', 'REFUSED', 'WITHDRAWN'))
                      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('ISSUED', 'WITHDRAWN'))) THEN
      RAISE EXCEPTION 'warehouse: substitution % moves WAITING → APPROVED | REFUSED | WITHDRAWN, APPROVED → ISSUED | WITHDRAWN (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('ISSUED', 'REFUSED', 'WITHDRAWN')
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'warehouse: substitution % is % and never changes (only the note)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."approvalTaskId" IS NOT NULL OR OLD."status" <> 'WAITING') AND NEW."approvalTaskId" IS DISTINCT FROM OLD."approvalTaskId" THEN
      RAISE EXCEPTION 'warehouse: the approval task of substitution % is named once, while it waits', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND NEW."status" IN ('APPROVED', 'ISSUED', 'WITHDRAWN')
       AND (NEW."decidedAt", NEW."decidedById") IS DISTINCT FROM (OLD."decidedAt", OLD."decidedById") THEN
      RAISE EXCEPTION 'warehouse: the yes of substitution % is given once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF floor_session
       AND (NOT (moved AND OLD."status" = 'APPROVED' AND NEW."status" = 'ISSUED')
            OR (to_jsonb(NEW) - floor_issue) IS DISTINCT FROM (to_jsonb(OLD) - floor_issue)) THEN
      RAISE EXCEPTION 'warehouse: on the floor substitution % is asked for and, once approved, issued; the office decides and withdraws it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."reason" IS NULL OR NOT "factory_recall_words_ok"(NEW."reason", 1000, true)
     OR NOT "factory_wh_code_ok"(NEW."reasonCode") OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'warehouse: substitution % says how much (above 0) and why (1 to 1000 characters; a reason code without spaces)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."ruleAnswer") IS DISTINCT FROM 'object' OR jsonb_typeof(NEW."ruleAnswer" -> 'may') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'warehouse: substitution % keeps the alternate rule''s answer as it was given ({ "may": true | false, … })', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."requestedById" IS NULL) = (NEW."requestedByWorkerId" IS NULL) OR (floor_session AND TG_OP = 'INSERT' AND NEW."requestedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % is asked by an office user or a worker of the site, exactly one (a floor session as its worker)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-f (BLOCKS F27, the override kit): another material that is no alternate of the line (NOT_ON_THE_LINE), or the
  -- line's own material without a lot (OTHER_COLOUR: an untracked item in another colour), asked with a reason; checked when
  -- the row is written (what it uses never changes after), and the own material again when its lot changes; its later yes,
  -- issue (the floor names the lot it took) or withdrawal passes as it is. The own material naming an alternate never;
  -- every substitution still names its BOM line, and nobody decides their own request (below).
  IF (NEW."toItemId" = NEW."fromItemId" AND NEW."alternateId" IS NOT NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % uses another material as an alternate of its BOM line, or another lot of the line''s own material', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF ((NEW."toItemId" <> NEW."fromItemId" AND NEW."alternateId" IS NULL) OR (NEW."toItemId" = NEW."fromItemId" AND NEW."toLotId" IS NULL))
     AND (TG_OP = 'INSERT' OR (NEW."toItemId" = NEW."fromItemId" AND NEW."toLotId" IS DISTINCT FROM OLD."toLotId")) THEN
    IF NOT "factory_override_allows"(CASE WHEN NEW."toItemId" <> NEW."fromItemId" THEN 'NOT_ON_THE_LINE' ELSE 'OTHER_COLOUR' END) THEN
      RAISE EXCEPTION 'warehouse: substitution % uses another material as an alternate of its BOM line, or another lot of the line''s own material', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" IN ('APPROVED', 'ISSUED', 'REFUSED')) AND NEW."decidedAt" IS NULL
     OR (NEW."status" = 'WAITING' AND (NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL))
     OR (NEW."decidedById" IS NOT NULL AND NEW."decidedAt" IS NULL)
     OR (NEW."status" = 'REFUSED') <> (NEW."refuseReason" IS NOT NULL)
     OR (NEW."status" = 'REFUSED' AND NEW."decidedById" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."refuseReason", 1000, true)
     OR (NEW."status" IN ('APPROVED', 'ISSUED') AND NEW."approvalTaskId" IS NOT NULL AND NEW."decidedById" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % is decided (when) from APPROVED or REFUSED on; by whom when a yes was asked, and a no with who and why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."decidedById" IS NOT NULL AND (NEW."decidedById" = NEW."requestedById" OR NEW."decidedById" = NEW."createdById") THEN
    RAISE EXCEPTION 'warehouse: % asked for substitution %; nobody decides their own request', NEW."decidedById", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ISSUED') <> (NEW."issuedAt" IS NOT NULL) OR (NEW."status" = 'ISSUED') <> (cardinality(NEW."moveIds") > 0)
     OR NOT "factory_styles_distinct"(NEW."moveIds") OR NEW."moveIds" IS NULL THEN
    RAISE EXCEPTION 'warehouse: substitution % is issued (when, and its moves: at least one, each once) exactly when ISSUED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."withdrawnAt" IS NULL) <> (NEW."withdrawReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."withdrawReason", 500, true) THEN
    RAISE EXCEPTION 'warehouse: substitution % is withdrawn with when and why (1 to 500 characters) exactly when WITHDRAWN', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt" OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt" OR NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt")
     AND NOT ("factory_recall_not_future"(NEW."decidedAt") AND "factory_recall_not_future"(NEW."issuedAt") AND "factory_recall_not_future"(NEW."withdrawnAt")) THEN
    RAISE EXCEPTION 'warehouse: substitution % is decided, issued or withdrawn at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (when set or changed; a row this session cannot see is skipped).
  IF NEW."decidedById" IS NOT NULL AND NEW."requestedByWorkerId" IS NOT NULL AND NOT floor_session
     AND (TG_OP = 'INSERT' OR NEW."decidedById" IS DISTINCT FROM OLD."decidedById") THEN
    SELECT w."userId" INTO asker_user FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."requestedByWorkerId";
    IF FOUND AND asker_user = NEW."decidedById" THEN
      RAISE EXCEPTION 'warehouse: % asked for substitution % on the floor; nobody decides their own request', NEW."decidedById", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."alternateId" IS NOT NULL AND TG_OP = 'INSERT' THEN
    SELECT a."bomLineId", a."itemId" INTO alternate FROM "BomLineAlternate" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."alternateId";
    IF FOUND AND (alternate."bomLineId" <> NEW."bomLineId" OR alternate."itemId" <> NEW."toItemId") THEN
      RAISE EXCEPTION 'warehouse: substitution % uses an alternate of its own BOM line, of the substitute''s material', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLotId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLotId" IS DISTINCT FROM OLD."toLotId") THEN
    SELECT l."qualityStatus"::text AS quality, l."itemColourId" INTO lot FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."toLotId";
    IF FOUND AND (lot.quality = 'REJECTED' OR lot."itemColourId" IS DISTINCT FROM NEW."toItemColourId") THEN
      RAISE EXCEPTION 'warehouse: substitution % uses a lot that is not rejected, in the substitute''s colour', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'ISSUED' AND (TG_OP = 'INSERT' OR NEW."moveIds" IS DISTINCT FROM OLD."moveIds") THEN
    wanted := cardinality(NEW."moveIds");
    IF (SELECT count(*) FROM "StockMove" m
         WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = ANY (NEW."moveIds")
           AND m."reason" = 'ISSUE' AND m."reversalOfId" IS NULL AND m."workOrderId" = NEW."workOrderId"
           AND m."itemId" = NEW."toItemId" AND (NEW."toLotId" IS NULL OR m."lotId" = NEW."toLotId")) <> wanted THEN
      RAISE EXCEPTION 'warehouse: substitution % is issued by ISSUE moves of its work order and of the substitute (its lot, when named)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- factory_reservation_guard ---------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_reservation_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  office_moves CONSTANT text[] := ARRAY['quantity', 'issuedQuantity', 'needDate', 'status', 'issuedAt', 'releasedAt',
    'releasedById', 'releaseReason', 'note', 'version', 'updatedAt'];
  floor_moves CONSTANT text[] := ARRAY['issuedQuantity', 'status', 'issuedAt', 'version', 'updatedAt'];
  item_tracking text;
  lot_colour uuid;
  lot_state text;
  hide_state text;
  work_state text;
  line_company uuid;
  line_site uuid;
  order_state text;
  line_closed timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reservations: reservation % is released, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."status" <> 'ACTIVE' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'reservations: reservation % is %; it changes no more', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' THEN
      IF (to_jsonb(NEW) - (kept || floor_moves)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || floor_moves))
         OR NEW."status" NOT IN ('ACTIVE', 'ISSUED') THEN
        -- owr-ov-f (BLOCKS F30, the floor half; the override kit): stock reserved for another order taken anyway, with a reason
        -- (RESERVED_FOR_OTHER): the floor lowers that reservation (never below what was issued) or releases it, with when
        -- and why; nothing else of it changes.
        IF NOT ((to_jsonb(NEW) - (kept || office_moves)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || office_moves))
                AND NEW."quantity" <= OLD."quantity" AND NEW."issuedQuantity" = OLD."issuedQuantity"
                AND NEW."issuedAt" IS NOT DISTINCT FROM OLD."issuedAt" AND NEW."needDate" IS NOT DISTINCT FROM OLD."needDate"
                AND NEW."note" IS NOT DISTINCT FROM OLD."note" AND NEW."status" IN ('ACTIVE', 'RELEASED')) THEN
          RAISE EXCEPTION 'reservations: a floor session records only what was issued against reservation % (and ISSUED)', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('RESERVED_FOR_OTHER') THEN
          RAISE EXCEPTION 'reservations: a floor session records only what was issued against reservation % (and ISSUED)', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    ELSIF (to_jsonb(NEW) - (kept || office_moves)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || office_moves)) THEN
      RAISE EXCEPTION 'reservations: what reservation % holds and what for never change; release it and reserve again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."status" <> 'ACTIVE' OR NEW."issuedQuantity" <> 0 OR NEW."issuedAt" IS NOT NULL OR NEW."releasedAt" IS NOT NULL
       OR NEW."releasedById" IS NOT NULL OR NEW."releaseReason" IS NOT NULL THEN
      RAISE EXCEPTION 'reservations: reservation % starts ACTIVE, with nothing issued or released', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."quantity" <= 0 OR NEW."issuedQuantity" < 0 OR NEW."issuedQuantity" > NEW."quantity" THEN
    RAISE EXCEPTION 'reservations: reservation % holds a quantity above 0, of which 0 up to all of it was issued', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ISSUED') <> (NEW."issuedAt" IS NOT NULL)
     OR (NEW."status" = 'ISSUED' AND NEW."issuedQuantity" <> NEW."quantity") THEN
    RAISE EXCEPTION 'reservations: reservation % is ISSUED exactly with its time, once all of it was issued', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: by whom, unless the system released it (releasedById null) once its demand was done (below).
  IF (NEW."status" = 'RELEASED') <> (NEW."releasedAt" IS NOT NULL)
     OR (NEW."releasedAt" IS NULL AND NEW."releasedById" IS NOT NULL)
     OR (NEW."releasedAt" IS NULL) <> (btrim(coalesce(NEW."releaseReason", '')) = '') THEN
    RAISE EXCEPTION 'reservations: reservation % is RELEASED exactly with when, by whom and why (SCM-210)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b (B-W2a-11): the system releases (no person) only what nobody needs any more: the rest of a reservation whose work
  -- order is COMPLETED, CLOSED or CANCELLED, or whose order line is closed short or of an order no longer open.
  IF TG_OP = 'UPDATE' AND NEW."status" = 'RELEASED' AND OLD."status" = 'ACTIVE' AND NEW."releasedById" IS NULL THEN
    IF NEW."workOrderId" IS NOT NULL THEN
      SELECT w."status"::text INTO work_state
        FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
      -- owr-ov-f (BLOCKS F30): taken anyway on the floor (RESERVED_FOR_OTHER), it is released while its order still needs it.
      IF FOUND AND work_state NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED') THEN
        IF NOT "factory_override_allows"('RESERVED_FOR_OTHER') THEN
          RAISE EXCEPTION 'reservations: reservation % is released by the system only once its work order % is done (it is %); a person releases it now, with the reason', NEW."id", NEW."workOrderId", work_state
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    ELSE
      SELECT o."status"::text, l."closedShortAt" INTO order_state, line_closed
        FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."orderId"
        WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
      IF FOUND AND line_closed IS NULL AND order_state IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED') THEN
        IF NOT "factory_override_allows"('RESERVED_FOR_OTHER') THEN
          RAISE EXCEPTION 'reservations: reservation % is released by the system only once its order line is closed or its order is no longer open (it is %); a person releases it now, with the reason', NEW."id", order_state
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  IF (NEW."kind" = 'HIDE') <> (NEW."hideId" IS NOT NULL) OR (NEW."hideId" IS NOT NULL AND NEW."lotId" IS NULL) THEN
    RAISE EXCEPTION 'reservations: reservation % names its hide and lot when it is a HIDE, and no hide otherwise', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."workOrderId" IS NULL) = (NEW."salesOrderLineId" IS NULL) OR (NEW."partyId" IS NULL) <> (NEW."salesOrderLineId" IS NULL) THEN
    RAISE EXCEPTION 'reservations: reservation % is held for exactly one work order or one sales order line (with its party)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT i."tracking"::text INTO item_tracking FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND (NEW."kind" = 'QUANTITY') = (item_tracking = 'HIDE') THEN
      RAISE EXCEPTION 'reservations: reservation % is a % of an item tracked %: leather tracked hide by hide is reserved by AREA or HIDE, any other item by QUANTITY', NEW."id", NEW."kind", item_tracking
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."itemColourId" IS NULL
       AND EXISTS (SELECT 1 FROM "ItemColour" c WHERE c."tenantId" = NEW."tenantId" AND c."itemId" = NEW."itemId") THEN
      RAISE EXCEPTION 'reservations: reservation % names the colour it holds: its item comes in colours', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."lotId" IS NOT NULL THEN
      SELECT l."itemColourId", l."qualityStatus"::text INTO lot_colour, lot_state
        FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."lotId";
      IF FOUND AND (lot_colour IS DISTINCT FROM NEW."itemColourId" OR lot_state = 'REJECTED') THEN
        RAISE EXCEPTION 'reservations: reservation % holds lot % in the lot''s own colour, and never a REJECTED lot', NEW."id", NEW."lotId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."hideId" IS NOT NULL THEN
      SELECT h."state"::text INTO hide_state
        FROM "Hide" h WHERE h."tenantId" = NEW."tenantId" AND h."siteId" = NEW."siteId" AND h."id" = NEW."hideId";
      IF FOUND AND hide_state IN ('CONSUMED', 'SCRAPPED', 'RETURNED') THEN
        RAISE EXCEPTION 'reservations: hide % is %; nothing of it can be reserved', NEW."hideId", hide_state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."workOrderId" IS NOT NULL THEN
      SELECT w."status"::text INTO work_state
        FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
      IF FOUND AND work_state NOT IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD') THEN
        RAISE EXCEPTION 'reservations: work order % is %; stock is reserved only for an open work order', NEW."workOrderId", work_state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."salesOrderLineId" IS NOT NULL THEN
      SELECT l."companyId", l."siteId", o."status"::text INTO line_company, line_site, order_state
        FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."orderId"
        WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
      IF FOUND AND (line_company <> NEW."companyId" OR (line_site IS NOT NULL AND line_site <> NEW."siteId")
                    OR order_state NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED')) THEN
        RAISE EXCEPTION 'reservations: sales order line % is not a line of an open order of the company made at this site', NEW."salesOrderLineId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
