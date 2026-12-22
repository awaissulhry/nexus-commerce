-- Written by hand (Prisma does not model functions), after 202611011403_buying_depth_w2b_guards, whose section 6 it redefines. When the
-- migrations are renumbered, keep this file as it is under its new timestamp. ADDITIVE: one more move of one function, no data changes.
--
-- A request to buy opens again. "Send the order" makes a purchase order of what people asked for and is taken back while the order is
-- still a draft; a line is removed from a draft, and a draft is cancelled. Until now a request made into an order line stayed CONVERTED
-- for ever, so none of these could be done for it (its reference to the line is Restrict). Now:
--
--   CONVERTED -> OPEN   while the purchase order line it names is on a DRAFT order, clearing when, by whom and into which line it was
--                       converted. What was asked, by whom, when and why stays as it is. Every other rule of the guard is unchanged:
--                       REJECTED and CANCELLED stay final, and so does CONVERTED once the order was sent.

CREATE OR REPLACE FUNCTION "factory_purchase_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_item uuid;
  order_state text;
  opens_again boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('OPEN', 'PENDING_APPROVAL')
       OR NEW."rejectedAt" IS NOT NULL OR NEW."rejectedById" IS NOT NULL OR NEW."rejectReason" IS NOT NULL
       OR NEW."convertedAt" IS NOT NULL OR NEW."convertedById" IS NOT NULL OR NEW."purchaseOrderLineId" IS NOT NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'buying: request to buy % starts OPEN (or PENDING_APPROVAL when a rule asks a yes), not yet refused, converted or cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_buying_depth_not_future"(NEW."requestedAt") THEN
      RAISE EXCEPTION 'buying: request to buy % is asked now or before, not in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."siteId", NEW."requestedById", NEW."requestedAt", NEW."source", NEW."workOrderId", NEW."shortage", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."siteId", OLD."requestedById", OLD."requestedAt", OLD."source", OLD."workOrderId", OLD."shortage", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'buying: who asked for request to buy %, when, where, for which work order and from where never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" = 'CONVERTED' AND NEW."status" = 'OPEN' THEN
      SELECT o."status"::text INTO order_state
        FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."purchaseOrderId"
       WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."purchaseOrderLineId";
      opens_again := order_state = 'DRAFT';
      IF opens_again IS NOT TRUE THEN
        RAISE EXCEPTION 'buying: request to buy % opens again only while its purchase order line is on a draft', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" <> OLD."status" AND NOT opens_again
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('PENDING_APPROVAL', 'CONVERTED', 'REJECTED', 'CANCELLED'))
                OR (OLD."status" = 'PENDING_APPROVAL' AND NEW."status" IN ('OPEN', 'REJECTED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'buying: request to buy % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CONVERTED', 'REJECTED', 'CANCELLED') AND NOT opens_again
       AND (to_jsonb(NEW) - ARRAY['version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['version', 'updatedAt']) THEN
      RAISE EXCEPTION 'buying: request to buy % is %; it changes no more', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD."status" = 'OPEN' AND NEW."status" = 'OPEN')
       AND (NEW."itemId", NEW."itemColourId", NEW."description", NEW."quantity", NEW."uom", NEW."needDate", NEW."reason")
           IS DISTINCT FROM (OLD."itemId", OLD."itemColourId", OLD."description", OLD."quantity", OLD."uom", OLD."needDate", OLD."reason") THEN
      RAISE EXCEPTION 'buying: what request to buy % asks changes only while it is OPEN (it is %)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."approvalTaskId" IS DISTINCT FROM OLD."approvalTaskId" AND NOT (NEW."status" = 'PENDING_APPROVAL' AND OLD."status" <> 'PENDING_APPROVAL') THEN
      RAISE EXCEPTION 'buying: request to buy % names its approval task when it asks its yes, and keeps it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."rejectedAt", NEW."rejectedById", NEW."rejectReason") IS DISTINCT FROM (OLD."rejectedAt", OLD."rejectedById", OLD."rejectReason")
       AND NOT (NEW."status" = 'REJECTED' AND OLD."status" <> 'REJECTED') THEN
      RAISE EXCEPTION 'buying: the refusal of request to buy % is written once, when it is refused', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."convertedAt", NEW."convertedById", NEW."purchaseOrderLineId") IS DISTINCT FROM (OLD."convertedAt", OLD."convertedById", OLD."purchaseOrderLineId")
       AND NOT opens_again AND NOT (NEW."status" = 'CONVERTED' AND OLD."status" <> 'CONVERTED') THEN
      RAISE EXCEPTION 'buying: the conversion of request to buy % is written once, when the buyer converts it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."cancelledAt", NEW."cancelReason") IS DISTINCT FROM (OLD."cancelledAt", OLD."cancelReason")
       AND NOT (NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED') THEN
      RAISE EXCEPTION 'buying: the cancellation of request to buy % is written once, when it is cancelled', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."itemId" IS NULL AND NEW."description" IS NULL) OR (NEW."itemColourId" IS NOT NULL AND NEW."itemId" IS NULL)
     OR NOT "factory_buying_depth_words_ok"(NEW."description", 2000) OR NEW."quantity" <= 0
     OR NEW."reason" IS NULL OR NOT "factory_buying_depth_words_ok"(NEW."reason", 2000) THEN
    RAISE EXCEPTION 'buying: request to buy % names a material (its colour only with it) or says what in words (at most 2000 characters), a quantity above 0 and why (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'SHORTAGE' AND (NEW."workOrderId" IS NULL OR NEW."itemId" IS NULL OR NEW."shortage" IS NULL OR jsonb_typeof(NEW."shortage") <> 'object'))
     OR (NEW."source" = 'OFFICE' AND NEW."shortage" IS NOT NULL) THEN
    RAISE EXCEPTION 'buying: request to buy % from a shortage names its work order, its material and the shortage as seen (an object); one asked in the office holds no shortage', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PENDING_APPROVAL' AND NEW."approvalTaskId" IS NULL)
     OR (NEW."status" = 'REJECTED') <> (NEW."rejectedAt" IS NOT NULL)
     OR (NEW."rejectedAt" IS NULL AND (NEW."rejectedById" IS NOT NULL OR NEW."rejectReason" IS NOT NULL))
     OR (NEW."status" = 'REJECTED' AND (NEW."rejectedById" IS NULL OR NEW."rejectReason" IS NULL OR NOT "factory_buying_depth_words_ok"(NEW."rejectReason", 2000)))
     OR (NEW."status" = 'CONVERTED') <> (NEW."convertedAt" IS NOT NULL)
     OR (NEW."convertedAt" IS NULL AND (NEW."convertedById" IS NOT NULL OR NEW."purchaseOrderLineId" IS NOT NULL))
     OR (NEW."status" = 'CONVERTED' AND (NEW."convertedById" IS NULL OR NEW."purchaseOrderLineId" IS NULL))
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."cancelledAt" IS NULL AND NEW."cancelReason" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED' AND (NEW."cancelReason" IS NULL OR NOT "factory_buying_depth_words_ok"(NEW."cancelReason", 2000))) THEN
    RAISE EXCEPTION 'buying: request to buy % is % with the wrong approval task, refusal, conversion or cancellation (each exactly with its state: when, by whom, why or the line)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."purchaseOrderLineId" IS NOT NULL AND NEW."itemId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."purchaseOrderLineId" IS DISTINCT FROM OLD."purchaseOrderLineId") THEN
    SELECT l."itemId" INTO line_item FROM "PurchaseOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."purchaseOrderLineId";
    IF FOUND AND line_item <> NEW."itemId" THEN
      RAISE EXCEPTION 'buying: request to buy % is converted into a purchase order line of its own material', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
