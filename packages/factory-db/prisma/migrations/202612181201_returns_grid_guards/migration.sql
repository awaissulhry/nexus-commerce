-- Written by hand (Prisma does not model triggers), after the generated 202612181200_returns_grid_schema and before the
-- policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).

-- Session 4 of the Owner round 2026-12-17, schema wave "returns grid 1/1" (N28 · N29 · N30: returns and claims as ONE grid;
-- design owner-round-2026-12-17/session-4 plan.md, plan-work/plan-server.md S3 as corrected by its review, plan.md § 6).
-- ADDITIVE: no row changes; one earlier function is redefined. apps/factory-api checks all of this first and answers in words;
-- these rules are the last word, for every login, the owner included. The refusals are check_violation (SQLSTATE 23514);
-- their words name no customer (the brand wall).
--
--   ReturnLine           REDEFINED "factory_return_line_guard" from its newest body (…_service_safety_w2b_guards), word for
--                        word but the lines marked `-- s4:` (its trigger ReturnLine_guard, BEFORE INSERT OR UPDATE OR DELETE,
--                        stays):
--                        · a line is never deleted: it is taken out (removedAt, removedById, removeReason) and can be put back;
--                        · kind FREE, a free row in the customer's own words: no order or invoice line, size, price or
--                          discount, a description of 1 to 300, no credit above 0 and no fee; "names what was sold" holds for
--                          SOLD only; FREE → SOLD (the office links it to a delivered line) while it is not decided, also once
--                          the goods arrived (then exactly the link's columns change), only when its amounts in force are in
--                          the currency it was sold in; never SOLD → FREE;
--                        · taken out: when and by whom both or neither, why (1 to 500) only while out; a taken-out row has
--                          nothing received, inspected or decided and is not credited without the goods; it is taken out only
--                          with no amount in force (the API withdraws them first); taken out and put back only before the goods
--                          arrive (the old freeze: the three are not among what changes later); a taken-out row counts in no
--                          sum of what was sold, and the sums run again when it is put back;
--                        · a line split after a partial receipt keeps its parent's kind (a FREE row splits too: review #5).
--   ReturnPriceProposal  NEW "factory_return_price_proposal_guard" (AFTER INSERT OR UPDATE OR DELETE) and no TRUNCATE: inserted in
--                        force; changed only by its withdrawal (when, by whom and why, all three, once; why 1 to 500: the API
--                        writes fixed words when it withdraws by itself, review #9); never deleted; an amount of 0 or more, an
--                        ISO currency, words of 1 to 1000 or none; its RMA (FOR SHARE) not CLOSED, REJECTED or CANCELLED; its line
--                        (FOR SHARE, review #21: a take-out or a decision of the line waits for this write, then sees it) not
--                        taken out and not decided; a new row in the row's currency (review #16: a SOLD line's invoice's, else
--                        its order's; a FREE row's the case's: the currency its live SOLD lines were sold in, else the
--                        customer's); an accept names the other side's in-force row of the same line (FOR SHARE) with the same
--                        amount and currency. At most one in force per side per line: the partial unique index
--                        "ReturnPriceProposal_one_in_force" ("Agreed" needs no index: one in force per side, so at most one pair).
--   ReturnAuthorisation  NOT REDEFINED: NOTICE_ONLY ("Only tell us") is a row's wish; the API contracts keep it off the case's
--                        outcomeWanted, whose rules (…_followups_sales_w2b5_guards' factory_return_request_check) stay as they are.
--
-- NEW helper "factory_return_sold_currency" (the currency a line was sold in). USED FROM EARLIER WAVES, as they are:
-- "factory_sales_refuse_truncate" (…_sales_guards), "factory_service_garment_problem" (…_service_safety_w2b_guards).

-- =====================================================================================================================
-- The currency a return line was sold in: its invoice's, else its order's; null when it names neither (a FREE row).
CREATE FUNCTION "factory_return_sold_currency"(tenant uuid, invoice_line uuid, order_line uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT i."currency" FROM "InvoiceLine" il JOIN "Invoice" i ON i."tenantId" = il."tenantId" AND i."id" = il."invoiceId"
      WHERE il."tenantId" = tenant AND il."id" = invoice_line),
    (SELECT o."currency" FROM "SalesOrderLine" ol JOIN "SalesOrder" o ON o."tenantId" = ol."tenantId" AND o."id" = ol."orderId"
      WHERE ol."tenantId" = tenant AND ol."id" = order_line))
$$;

-- =====================================================================================================================
-- ReturnLine (redefines …_service_safety_w2b_guards' "factory_return_line_guard"; the trigger stays): its newest body word for
-- word, with the lines marked `-- s4:`.

CREATE OR REPLACE FUNCTION "factory_return_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  later CONSTANT text[] := ARRAY['receivedQuantity', 'receivedAt', 'receiptId', 'grade', 'cause', 'conditionNote', 'inspectedAt', 'inspectedById',
                                 'disposition', 'goodsOutcome', 'decidedAt', 'decidedById', 'creditAmount', 'replacementLineId', 'version', 'updatedAt',
                                 'garmentSerial', 'garmentBatch', 'exchangeSize', 'feeRuleId', 'feeAmount', 'creditWithoutReturn'];
  dock CONSTANT text[] := ARRAY['receivedQuantity', 'receivedAt', 'receiptId', 'grade', 'cause', 'conditionNote', 'inspectedAt', 'inspectedById',
                                'disposition', 'goodsOutcome', 'decidedAt', 'decidedById', 'version', 'updatedAt', 'garmentSerial', 'garmentBatch'];
  -- s4: what the office's link of a free row to what was sold changes (FREE → SOLD), also once the goods arrived.
  link CONSTANT text[] := ARRAY['kind', 'salesOrderLineId', 'size', 'invoiceLineId', 'unitPrice', 'discountPct'];
  state text;
  part_of uuid;
  sold numeric;
  taken numeric;
  billed_line uuid;
  billed_size text;
  line_kind text;
  parent record;
  rma_company uuid;
  rule_company uuid;
  rule_active boolean;
  problem text;
  linking boolean := false; -- s4: a free row linked to what was sold in this write
  sold_currency text; -- s4: the currency the linked row was sold in
BEGIN
  -- s4: a line is never deleted: it is taken out and can be put back (the RETURN OLD path below is gone).
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'returns: RMA line % is never deleted; it is taken out and can be put back', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."returnId" IS DISTINCT FROM OLD."returnId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId" THEN
      RAISE EXCEPTION 'returns: RMA line % never moves to another RMA or customer', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."parentLineId" IS DISTINCT FROM OLD."parentLineId" THEN
      RAISE EXCEPTION 'returns: the line RMA line % was split from never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' AND (to_jsonb(NEW) - (kept || dock)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || dock)) THEN
      RAISE EXCEPTION 'returns: the dock writes only what arrived, its grade and its outcome (RMA line %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- s4: a row that names what was sold never becomes a free row; a free row is linked to what was sold (FREE → SOLD) once,
    -- s4: before it is decided.
    IF OLD."kind" = 'SOLD' AND NEW."kind" = 'FREE' THEN
      RAISE EXCEPTION 'returns: RMA line % names what was sold; it never becomes a free row', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    linking := OLD."kind" = 'FREE' AND NEW."kind" = 'SOLD'; -- s4
    IF linking AND (OLD."disposition" IS NOT NULL OR NEW."disposition" IS NOT NULL) THEN -- s4
      RAISE EXCEPTION 'returns: free row % is linked to what was sold only before it is decided', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    part_of := NEW."returnId";
    SELECT r."status"::text INTO state FROM "ReturnAuthorisation" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."returnId" FOR SHARE;
  ELSE
    part_of := OLD."returnId";
    SELECT r."status"::text INTO state FROM "ReturnAuthorisation" r WHERE r."tenantId" = OLD."tenantId" AND r."id" = OLD."returnId" FOR SHARE;
  END IF;
  IF state IN ('CLOSED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'returns: RMA % is %; its lines never change', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-5 (SAL-350): once the goods arrived, a line of which only part came is split: the line keeps what arrived (its
  -- pieces cut down to its received pieces) and a new line, split from it, takes the rest, still expected (checked at commit
  -- by ReturnLine_split_kept). Nothing else of what comes back changes.
  -- s4: but the office's link of a free row to what was sold (exactly the link's columns), until the row is decided.
  IF state IN ('RECEIVED', 'INSPECTED')
     AND NOT (TG_OP = 'INSERT' AND NEW."parentLineId" IS NOT NULL)
     AND (TG_OP <> 'UPDATE'
          OR ((to_jsonb(NEW) - (kept || later)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || later))
              AND NOT ((to_jsonb(NEW) - (kept || later || ARRAY['quantity'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || later || ARRAY['quantity']))
                       AND NEW."quantity" < OLD."quantity" AND NEW."receivedQuantity" >= 1 AND NEW."quantity" = NEW."receivedQuantity")
              AND NOT (linking AND (to_jsonb(NEW) - (kept || later || link)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || later || link))))) THEN -- s4
    -- s4: the words name the link too.
    RAISE EXCEPTION 'returns: the goods of RMA % arrived; what comes back is fixed (only the receipt, inspection and decision of a line change, a line split after a partial receipt, or a free row linked to what was sold)', part_of
      USING ERRCODE = 'check_violation';
  END IF;
  -- s4: (the DELETE path, RETURN OLD, is gone: a DELETE is refused at the top.)

  IF NEW."quantity" < 1 OR NEW."receivedQuantity" < 0 OR NEW."receivedQuantity" > NEW."quantity" THEN
    RAISE EXCEPTION 'returns: RMA line % takes back 1 piece or more, and receives 0 to that many', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- s4: a SOLD line names what was sold; a FREE row names nothing sold (below).
  IF NEW."kind" = 'SOLD' AND ((NEW."salesOrderLineId" IS NULL AND NEW."invoiceLineId" IS NULL) OR (NEW."size" IS NOT NULL AND NEW."salesOrderLineId" IS NULL)) THEN
    RAISE EXCEPTION 'returns: RMA line % names what was sold: an order line (with its size) and/or an invoice line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."reasonCode") = '' OR btrim(NEW."description") = '' THEN
    RAISE EXCEPTION 'returns: RMA line % has a reason and a description', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- s4: a free row (the customer's own words, nothing sold named yet): no order or invoice line, size, price or discount, a
  -- s4: description of 1 to 300; no credit above 0 and no fee: it is credited only once it is linked to what was sold.
  IF NEW."kind" = 'FREE'
     AND (NEW."salesOrderLineId" IS NOT NULL OR NEW."size" IS NOT NULL OR NEW."invoiceLineId" IS NOT NULL
          OR NEW."unitPrice" IS NOT NULL OR NEW."discountPct" IS NOT NULL OR char_length(btrim(NEW."description")) > 300) THEN
    RAISE EXCEPTION 'returns: free row % names nothing sold (no order or invoice line, size, price or discount) and says what it is in 1 to 300 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'FREE' AND (coalesce(NEW."creditAmount", 0) <> 0 OR NEW."feeAmount" IS NOT NULL) THEN -- s4
    RAISE EXCEPTION 'returns: free row % is credited only once it is linked to what was sold (no credit, no fee)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- s4: taken out (never deleted): when and by whom both or neither, why (1 to 500) only while out; nothing of a taken-out row
  -- s4: is received, inspected or decided, and it is not credited without the goods.
  IF (NEW."removedAt" IS NULL) <> (NEW."removedById" IS NULL)
     OR (NEW."removeReason" IS NOT NULL AND (NEW."removedAt" IS NULL OR btrim(NEW."removeReason") = '' OR char_length(NEW."removeReason") > 500)) THEN
    RAISE EXCEPTION 'returns: RMA line % is taken out with when and by whom (both), and why (1 to 500 characters) only while it is out', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."removedAt" IS NOT NULL -- s4
     AND (NEW."receivedQuantity" <> 0 OR NEW."grade" IS NOT NULL OR NEW."disposition" IS NOT NULL OR NEW."creditWithoutReturn") THEN
    RAISE EXCEPTION 'returns: RMA line % is taken out: nothing of it is received, inspected, decided or credited without the goods', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- s4: taken out only with no amount in force (the API withdraws them first; a new amount reads the line FOR SHARE, so this
  -- s4: waits for it and sees it). Two IFs on purpose, never one with AND: each IF is one SQL expression, and with a generic plan
  -- s4: PostgreSQL checks the rights on every table it names, also behind a false AND. The floor has no right on the amounts and
  -- s4: never takes a line out, so it never reaches the inner IF.
  IF NEW."removedAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."removedAt" IS NULL) THEN
    IF EXISTS (SELECT 1 FROM "ReturnPriceProposal" p WHERE p."tenantId" = NEW."tenantId" AND p."returnLineId" = NEW."id" AND p."withdrawnAt" IS NULL) THEN
      RAISE EXCEPTION 'returns: RMA line % has an amount in force: it is withdrawn before the row is taken out', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."unitPrice" < 0 OR NEW."creditAmount" < 0 OR NEW."discountPct" <= 0 OR NEW."discountPct" >= 100 THEN
    RAISE EXCEPTION 'returns: RMA line % has a price and a credit of 0 or more and a discount above 0 and below 100 percent, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."receivedQuantity" > 0) <> (NEW."receivedAt" IS NOT NULL) OR (NEW."receiptId" IS NOT NULL AND NEW."receivedQuantity" = 0) THEN
    RAISE EXCEPTION 'returns: the received pieces of RMA line % have their time (and receipt), and only received pieces do', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."grade" IS NULL) <> (NEW."inspectedAt" IS NULL) OR (NEW."inspectedAt" IS NULL) <> (NEW."inspectedById" IS NULL)
     OR ((NEW."grade" IS NOT NULL OR NEW."cause" IS NOT NULL OR NEW."conditionNote" IS NOT NULL) AND NEW."receivedQuantity" = 0) THEN
    RAISE EXCEPTION 'returns: RMA line % is graded with the inspection''s time and inspector, and only once pieces arrived', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."disposition" IS NULL) <> (NEW."decidedAt" IS NULL) OR (NEW."decidedAt" IS NULL) <> (NEW."decidedById" IS NULL)
     OR (NEW."disposition" IS NOT NULL AND NEW."grade" IS NULL AND NOT NEW."creditWithoutReturn")
     OR (NEW."goodsOutcome" IS NOT NULL AND NEW."disposition" IS NULL)
     OR (NEW."replacementLineId" IS NOT NULL AND (NEW."disposition" IS NULL OR NEW."disposition" NOT IN ('REPLACE', 'SIZE_EXCHANGE'))) THEN
    RAISE EXCEPTION 'returns: RMA line % is decided with its time and who, after its inspection (an outcome only with a disposition, a replacement line only to REPLACE or SIZE_EXCHANGE)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- W2b-5 (SAL-342): credited without the goods coming back: no pieces arrive, no inspection, the decision CREDIT_ONLY.
  IF NEW."creditWithoutReturn"
     AND (NEW."receivedQuantity" > 0 OR NEW."grade" IS NOT NULL OR NEW."goodsOutcome" IS NOT NULL
          OR (NEW."disposition" IS NOT NULL AND NEW."disposition" <> 'CREDIT_ONLY')) THEN
    RAISE EXCEPTION 'returns: RMA line % is credited without the goods coming back: no pieces arrive, it is not inspected, and its decision is CREDIT_ONLY', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-5 (SAL-351): a size exchange names the other size, and only a size exchange does.
  IF coalesce(NEW."disposition"::text = 'SIZE_EXCHANGE', false) <> (NEW."exchangeSize" IS NOT NULL)
     OR (NEW."exchangeSize" IS NOT NULL AND (btrim(NEW."exchangeSize") = '' OR char_length(NEW."exchangeSize") > 20 OR NEW."exchangeSize" IS NOT DISTINCT FROM NEW."size")) THEN
    RAISE EXCEPTION 'returns: RMA line % names the size it is exchanged for exactly when it is a SIZE_EXCHANGE, and another size than its own', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-5 (SAL-343): a fee only with a decision, with the rule it came from, 0 or more; never when the cause found is ours.
  IF NEW."feeAmount" < 0
     OR ((NEW."feeRuleId" IS NOT NULL OR NEW."feeAmount" IS NOT NULL) AND NEW."disposition" IS NULL)
     OR (NEW."feeRuleId" IS NOT NULL AND NEW."feeAmount" IS NULL) THEN
    RAISE EXCEPTION 'returns: RMA line % has a fee of 0 or more only once it is decided, with the rule it came from', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."feeAmount" > 0 AND NEW."cause" = 'OUR_DEFECT' THEN
    RAISE EXCEPTION 'returns: RMA line % has a fee while the cause found is ours: the fee is dropped when the cause is ours', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."feeRuleId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."feeRuleId" IS DISTINCT FROM OLD."feeRuleId") THEN
    SELECT r."companyId" INTO rma_company FROM "ReturnAuthorisation" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."returnId";
    SELECT f."companyId", f."active" INTO rule_company, rule_active FROM "ReturnFeeRule" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."feeRuleId";
    IF FOUND AND (rule_company IS DISTINCT FROM rma_company OR NOT rule_active) THEN
      RAISE EXCEPTION 'returns: RMA line % names fee rule %, which is not an active rule of the RMA''s company', NEW."id", NEW."feeRuleId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b-5 (SAL-336): the garment and lot of ours it is (never a sample made for no order: B-W2b-284's rule).
  IF (NEW."garmentSerial" IS NOT NULL OR NEW."garmentBatch" IS NOT NULL)
     AND (TG_OP = 'INSERT' OR (NEW."garmentSerial", NEW."garmentBatch") IS DISTINCT FROM (OLD."garmentSerial", OLD."garmentBatch")) THEN
    problem := "factory_service_garment_problem"(NEW."tenantId", NEW."garmentSerial", NEW."garmentBatch", true);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'returns: RMA line %: %', NEW."id", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b-5 (SAL-350): a line split from another: a line of the same RMA (the reference), never itself, taking back what
  -- its line took back (what was sold, the reason, the price) after part of it arrived; it starts with nothing received and
  -- no decision.
  -- s4: and its kind (a FREE row splits after a partial receipt too, as a FREE row).
  IF TG_OP = 'INSERT' AND NEW."parentLineId" IS NOT NULL THEN
    SELECT l."salesOrderLineId", l."size", l."invoiceLineId", l."reasonCode", l."unitPrice", l."discountPct", l."receivedQuantity", l."creditWithoutReturn",
           l."kind" -- s4
      INTO parent FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."parentLineId";
    IF NEW."parentLineId" = NEW."id"
       OR (FOUND AND ((NEW."salesOrderLineId", NEW."size", NEW."invoiceLineId", NEW."reasonCode", NEW."unitPrice", NEW."discountPct", NEW."kind") -- s4: + kind
                      IS DISTINCT FROM (parent."salesOrderLineId", parent."size", parent."invoiceLineId", parent."reasonCode", parent."unitPrice", parent."discountPct", parent."kind") -- s4: + kind
                      OR parent."receivedQuantity" < 1 OR parent."creditWithoutReturn"))
       OR NEW."receivedQuantity" <> 0 OR NEW."grade" IS NOT NULL OR NEW."disposition" IS NOT NULL OR NEW."creditWithoutReturn" THEN
      -- s4: the words name the kind too.
      RAISE EXCEPTION 'returns: RMA line % is split from line %: the rest of a line of which part arrived, with its kind, order and invoice line, size, reason and price, nothing received and no decision yet', NEW."id", NEW."parentLineId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- s4: a free row linked to what was sold keeps its amounts in force only in the currency it was sold in (the invoice's,
  -- s4: else the order's); the API refuses the link in words first.
  IF linking THEN
    sold_currency := "factory_return_sold_currency"(NEW."tenantId", NEW."invoiceLineId", NEW."salesOrderLineId");
    IF EXISTS (SELECT 1 FROM "ReturnPriceProposal" p WHERE p."tenantId" = NEW."tenantId" AND p."returnLineId" = NEW."id" AND p."withdrawnAt" IS NULL
                 AND p."currency" IS DISTINCT FROM sold_currency) THEN
      RAISE EXCEPTION 'returns: free row % has an amount in force in another currency than the line it is linked to was sold in (%)', NEW."id", coalesce(sold_currency, '-')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- s4: a taken-out row counts in no sum (skipped while out; the sums run again when it is put back, and leave the
  -- s4: taken-out rows of other RMAs out).
  IF NEW."removedAt" IS NULL
     AND (TG_OP = 'INSERT' OR (NEW."quantity", NEW."salesOrderLineId", NEW."size", NEW."invoiceLineId") IS DISTINCT FROM (OLD."quantity", OLD."salesOrderLineId", OLD."size", OLD."invoiceLineId")
          OR OLD."removedAt" IS NOT NULL) THEN
    IF NEW."invoiceLineId" IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.return-invoiced', NEW."tenantId", NEW."invoiceLineId"), 0));
      SELECT i."quantity", i."salesOrderLineId", i."size" INTO sold, billed_line, billed_size
        FROM "InvoiceLine" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceLineId";
      IF FOUND THEN
        IF NEW."salesOrderLineId" IS NOT NULL
           AND (billed_line IS DISTINCT FROM NEW."salesOrderLineId" OR (billed_size IS NOT NULL AND billed_size IS DISTINCT FROM NEW."size")) THEN
          RAISE EXCEPTION 'returns: RMA line % names invoice line %, which does not bill that order line and size', NEW."id", NEW."invoiceLineId"
            USING ERRCODE = 'check_violation';
        END IF;
        SELECT coalesce(sum(CASE WHEN r."status" = 'CLOSED' THEN l."receivedQuantity" ELSE l."quantity" END), 0) INTO taken
          FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r."tenantId" = l."tenantId" AND r."id" = l."returnId"
          WHERE l."tenantId" = NEW."tenantId" AND l."invoiceLineId" = NEW."invoiceLineId" AND l."id" <> NEW."id" AND r."status" NOT IN ('REJECTED', 'CANCELLED')
            AND l."removedAt" IS NULL; -- s4
        IF taken + NEW."quantity" > sold THEN
          RAISE EXCEPTION 'returns: RMA line % takes back % pieces of invoice line %, which billed %, % of them already on other returns', NEW."id", NEW."quantity", NEW."invoiceLineId", sold, taken
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    IF NEW."salesOrderLineId" IS NOT NULL THEN
      SELECT l."kind"::text INTO line_kind FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
      IF FOUND THEN
        IF line_kind = 'SIZE_GRID' AND NEW."size" IS NULL THEN
          RAISE EXCEPTION 'returns: RMA line % names a size-grid order line without its size', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.return-shipped', NEW."tenantId", NEW."salesOrderLineId", coalesce(NEW."size", '')), 0));
        SELECT coalesce(sum(sl."quantity"), 0) INTO sold
          FROM "ShipmentLine" sl JOIN "Shipment" s ON s."tenantId" = sl."tenantId" AND s."id" = sl."shipmentId"
          WHERE sl."tenantId" = NEW."tenantId" AND sl."salesOrderLineId" = NEW."salesOrderLineId"
            AND (NEW."size" IS NULL OR sl."size" = NEW."size") AND s."status" IN ('SHIPPED', 'DELIVERED');
        SELECT coalesce(sum(CASE WHEN r."status" = 'CLOSED' THEN l."receivedQuantity" ELSE l."quantity" END), 0) INTO taken
          FROM "ReturnLine" l JOIN "ReturnAuthorisation" r ON r."tenantId" = l."tenantId" AND r."id" = l."returnId"
          WHERE l."tenantId" = NEW."tenantId" AND l."salesOrderLineId" = NEW."salesOrderLineId" AND l."size" IS NOT DISTINCT FROM NEW."size"
            AND l."id" <> NEW."id" AND r."status" NOT IN ('REJECTED', 'CANCELLED')
            AND l."removedAt" IS NULL; -- s4
        IF taken + NEW."quantity" > sold THEN
          RAISE EXCEPTION 'returns: RMA line % takes back % pieces of order line % (size %), of which % shipped, % of them already on other returns', NEW."id", NEW."quantity", NEW."salesOrderLineId", coalesce(NEW."size", '-'), sold, taken
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- ReturnPriceProposal (returns.prisma; plan-server S1/S3, review #9, #16, #21, #25)
--   INSERT     in force: no withdraw column set.
--   UPDATE     an UPDATE that changes nothing passes; only the withdraw columns change, from none to all three, once; why 1 to
--              500 trimmed characters (the API's fixed words when it withdraws by itself: a new amount, an accept, a take-out).
--   DELETE     refused (withdrawn, never deleted).
--   every row  an amount of 0 or more; an ISO currency; words of 1 to 1000 trimmed characters, or none; its RMA (FOR SHARE) not
--              CLOSED, REJECTED or CANCELLED; its line (of this RMA: the foreign key; FOR SHARE) not taken out and not decided.
--   INSERT     in the row's currency: a SOLD line's invoice's, else its order's; a FREE row's the case's (the currencies of its
--              RMA's live SOLD lines, else the customer's); an accept (acceptsId) names the other side's in-force row of the same
--              line (the foreign key; FOR SHARE: it is not withdrawn meanwhile) with the same amount and currency.
--   TRUNCATE   refused.
CREATE FUNCTION "factory_return_price_proposal_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  withdraw_columns CONSTANT text[] := ARRAY['withdrawnAt', 'withdrawnById', 'withdrawReason'];
  rma_status text;
  line record;
  line_currency text;
  case_currencies text[];
  accepted record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'returns: amount % of a return row is never deleted; it is withdrawn', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."withdrawnAt" IS NOT NULL OR NEW."withdrawnById" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL THEN
      RAISE EXCEPTION 'returns: amount % of a return row starts in force, not withdrawn', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (to_jsonb(NEW) - withdraw_columns) IS DISTINCT FROM (to_jsonb(OLD) - withdraw_columns) THEN
      RAISE EXCEPTION 'returns: amount % of a return row never changes; it is withdrawn once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."withdrawnAt" IS NOT NULL THEN
      RAISE EXCEPTION 'returns: amount % of a return row is withdrawn already', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."withdrawnAt" IS NULL OR NEW."withdrawnById" IS NULL OR NEW."withdrawReason" IS NULL
       OR btrim(NEW."withdrawReason") = '' OR char_length(NEW."withdrawReason") > 500 THEN
      RAISE EXCEPTION 'returns: amount % of a return row is withdrawn with when, by whom and why (1 to 500 characters), all three', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."amount" < 0 OR NEW."currency" !~ '^[A-Z]{3}$'
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR char_length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'returns: amount % of a return row is 0 or more in an ISO currency, with words of 1 to 1000 characters or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Its RMA open; its line live and not decided. Both read FOR SHARE: a take-out or a decision of the line waits for this
  -- write, then sees it (review #21).
  SELECT r."status"::text INTO rma_status FROM "ReturnAuthorisation" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."returnId" FOR SHARE;
  IF rma_status IN ('CLOSED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'returns: RMA % is %; the amounts of its rows stay as they were', NEW."returnId", rma_status
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."kind"::text AS kind, l."removedAt", l."disposition"::text AS disposition, l."invoiceLineId", l."salesOrderLineId"
    INTO line FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."returnLineId" FOR SHARE;
  IF FOUND AND (line."removedAt" IS NOT NULL OR line."disposition" IS NOT NULL) THEN
    RAISE EXCEPTION 'returns: return row % is taken out or decided; its amounts stay as they were', NEW."returnLineId"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' AND FOUND THEN
    -- The row's currency (review #16).
    IF line."kind" = 'SOLD' THEN
      line_currency := "factory_return_sold_currency"(NEW."tenantId", line."invoiceLineId", line."salesOrderLineId");
      IF NEW."currency" IS DISTINCT FROM line_currency THEN
        RAISE EXCEPTION 'returns: amount % of return row % is in the currency the row was sold in (%)', NEW."id", NEW."returnLineId", coalesce(line_currency, '-')
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      SELECT array_agg(DISTINCT s.c) INTO case_currencies
        FROM (SELECT "factory_return_sold_currency"(l."tenantId", l."invoiceLineId", l."salesOrderLineId") AS c
                FROM "ReturnLine" l
               WHERE l."tenantId" = NEW."tenantId" AND l."returnId" = NEW."returnId" AND l."kind" = 'SOLD' AND l."removedAt" IS NULL) s
       WHERE s.c IS NOT NULL;
      IF case_currencies IS NULL THEN
        SELECT ARRAY[p."currency"] INTO case_currencies FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
      END IF;
      IF (NEW."currency" = ANY (case_currencies)) IS NOT TRUE THEN
        RAISE EXCEPTION 'returns: amount % of free row % is in the return''s currency (%)', NEW."id", NEW."returnLineId", coalesce(array_to_string(case_currencies, ', '), '-')
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- An accept: the other side's row in force on the same line (the foreign key), with the same amount and currency.
  IF TG_OP = 'INSERT' AND NEW."acceptsId" IS NOT NULL THEN
    SELECT p."side"::text AS side, p."amount", p."currency", p."withdrawnAt" INTO accepted
      FROM "ReturnPriceProposal" p WHERE p."tenantId" = NEW."tenantId" AND p."returnLineId" = NEW."returnLineId" AND p."id" = NEW."acceptsId" FOR SHARE;
    IF NOT FOUND OR accepted."side" = NEW."side"::text OR accepted."withdrawnAt" IS NOT NULL
       OR accepted."amount" <> NEW."amount" OR accepted."currency" <> NEW."currency" THEN
      RAISE EXCEPTION 'returns: amount % accepts the other side''s amount in force on the same row, with the same amount and currency', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ReturnPriceProposal_guard" AFTER INSERT OR UPDATE OR DELETE ON "ReturnPriceProposal"
  FOR EACH ROW EXECUTE FUNCTION "factory_return_price_proposal_guard"();
CREATE TRIGGER "ReturnPriceProposal_no_truncate" BEFORE TRUNCATE ON "ReturnPriceProposal"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_sales_refuse_truncate"();

-- At most one amount in force per side of a return row (a partial unique index Prisma cannot express): a new amount withdraws
-- the side's old one first (the index is immediate).
CREATE UNIQUE INDEX "ReturnPriceProposal_one_in_force" ON "ReturnPriceProposal" ("tenantId", "returnLineId", "side") WHERE "withdrawnAt" IS NULL;
