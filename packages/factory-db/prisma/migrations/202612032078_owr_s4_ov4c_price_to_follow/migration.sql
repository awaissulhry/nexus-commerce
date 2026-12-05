-- Written by hand (Prisma does not model functions); the column as Prisma writes it.
--
-- owr-s4-ov4c — "Price to follow" (design/finish-audit-2026-12-03 BLOCKS A19, S2's row handed over by lead d3; the plan
-- build/notes/owr-s4-ov4c-plan.md; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden").
-- The office saves an order line no price list prices (or that its person may not price) with its price to follow and a reason
-- (the override kit, PRICE_TO_FOLLOW): unit price and net 0, the line marked; a price holder sets its price later, which clears
-- the mark. Money integrity (hard, never overridden): a marked line is priced 0, and no invoice line bills it.
--
--   SalesOrderLine.priceToFollow       the mark (false for every line there is)
--   factory_sales_order_line_guard     REDEFINED whole from 202611140103_followups_sales_w2b5_guards: a marked line has unit
--                                      price and net 0; the mark is set only on a NEW line written with PRICE_TO_FOLLOW
--                                      ("factory_override_allows"), never by an update; an update only clears it
--   factory_invoice_line_guard         REDEFINED whole from 202610307001_money_w2a_guards: an invoice line never bills an order
--                                      line whose price is to follow

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "priceToFollow" BOOLEAN NOT NULL DEFAULT false;

-- SalesOrderLine: REDEFINED from 202611140103_followups_sales_w2b5_guards.
CREATE OR REPLACE FUNCTION "factory_sales_order_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  short CONSTANT text[] := ARRAY['closedShortQuantity', 'closedShortAt', 'closedShortById', 'closeShortReason', 'closedShortReasonCode', 'version', 'updatedAt'];
  -- W2b-6 (wave 45/57): a FEE line's credit against the bulk order changes whatever its order's state.
  credit CONSTANT text[] := ARRAY['feeCreditOrderId', 'feeCreditedAt', 'version', 'updatedAt'];
  state text;
  part_of uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."orderId" IS DISTINCT FROM OLD."orderId" THEN
      RAISE EXCEPTION 'sales: sales order line % never moves to another order', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    part_of := NEW."orderId";
    SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId" FOR SHARE;
  ELSE
    part_of := OLD."orderId";
    SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."orderId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY')
     AND NOT (TG_OP = 'UPDATE' AND state = 'PARTLY_SHIPPED' AND (to_jsonb(NEW) - short) = (to_jsonb(OLD) - short))
     AND NOT (TG_OP = 'UPDATE' AND (to_jsonb(NEW) - credit) = (to_jsonb(OLD) - credit)) THEN
    RAISE EXCEPTION 'sales: sales order % is %; its lines change only while it is CONFIRMED, IN_PRODUCTION or READY, or waits for a yes (once PARTLY_SHIPPED, a line is only closed short or reopened)', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW."quantity" < 1
     OR (NEW."kind" = 'MADE_TO_MEASURE') <> (NEW."measurementProfileId" IS NOT NULL)
     OR (NEW."kind" = 'MADE_TO_MEASURE' AND NEW."quantity" <> 1) THEN
    RAISE EXCEPTION 'sales: sales order line % is a size grid of at least one piece, or one made-to-measure unit with its measurement profile', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."closedShortAt" IS NULL) <> (NEW."closedShortQuantity" IS NULL)
     OR (NEW."closedShortAt" IS NULL) <> (NEW."closedShortById" IS NULL)
     OR (NEW."closedShortAt" IS NULL) <> (coalesce(btrim(NEW."closeShortReason"), '') = '') THEN
    RAISE EXCEPTION 'sales: sales order line % is closed short with its pieces, time, who and why, or not at all', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."closedShortQuantity" IS NOT NULL AND (NEW."closedShortQuantity" < 1 OR NEW."closedShortQuantity" > NEW."quantity") THEN
    RAISE EXCEPTION 'sales: sales order line % closes short 1 to % pieces, not %', NEW."id", NEW."quantity", NEW."closedShortQuantity"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."closedShortReasonCode" IS NOT NULL
     AND (NEW."closedShortAt" IS NULL OR NEW."closedShortReasonCode" !~ '^[A-Z][A-Z0-9_]*$') THEN
    RAISE EXCEPTION 'sales: sales order line % names a closed-short reason code (upper-case letters, digits and underscores) only while it is closed short', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-s4-ov4c (BLOCKS A19): a line with its price to follow is priced 0 (money integrity: never overridden) …
  IF NEW."priceToFollow" AND (NEW."unitPrice" <> 0 OR NEW."netAmount" <> 0) THEN
    RAISE EXCEPTION 'sales: sales order line % has its price to follow, so its unit price and net amount are 0 until a price holder sets its price', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- … and is marked only when the office writes it new with "price to follow" and a reason (the override kit); an update only
  -- clears the mark (a price holder set its price).
  IF NEW."priceToFollow" AND (TG_OP = 'UPDATE' AND NOT OLD."priceToFollow" OR TG_OP = 'INSERT' AND NOT "factory_override_allows"('PRICE_TO_FOLLOW')) THEN
    RAISE EXCEPTION 'sales: sales order line % takes its price to follow only when the office writes it new with a reason (PRICE_TO_FOLLOW)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- InvoiceLine: REDEFINED from 202610307001_money_w2a_guards.
CREATE OR REPLACE FUNCTION "factory_invoice_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  invoice_party uuid;
  invoice_type text;
  invoice_company uuid;
  part_of uuid;
  deposit_state text;
  deposit_type text;
  deposit_company uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."invoiceId" <> OLD."invoiceId" OR NEW."buyerPartyId" <> OLD."buyerPartyId" THEN
      RAISE EXCEPTION 'invoicing: invoice line % never moves to another invoice', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    part_of := OLD."invoiceId";
    SELECT i."status"::text, i."partyId", i."docType"::text, i."companyId" INTO state, invoice_party, invoice_type, invoice_company
      FROM "Invoice" i WHERE i."tenantId" = OLD."tenantId" AND i."id" = OLD."invoiceId" FOR SHARE;
  ELSE
    part_of := NEW."invoiceId";
    SELECT i."status"::text, i."partyId", i."docType"::text, i."companyId" INTO state, invoice_party, invoice_type, invoice_company
      FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND state NOT IN ('DRAFT', 'REJECTED') THEN
    IF TG_OP = 'UPDATE' AND OLD."partyId" IS NULL AND NEW."partyId" IS NOT DISTINCT FROM invoice_party
       AND (to_jsonb(NEW) - ARRAY['tenantId', 'partyId']) = (to_jsonb(OLD) - ARRAY['tenantId', 'partyId']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'invoicing: invoice % is %; its lines are written only while it is a DRAFT, or REJECTED to correct the file (an invoice SDI took never changes: a credit note corrects it)', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF state = 'DRAFT' AND NEW."partyId" IS NOT NULL THEN
    RAISE EXCEPTION 'invoicing: line % belongs to a DRAFT; it has no party key until the invoice is issued', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF state = 'REJECTED' THEN
    IF NEW."partyId" IS NULL AND TG_OP = 'INSERT' THEN
      NEW."partyId" := invoice_party;
    END IF;
    IF NEW."partyId" IS DISTINCT FROM invoice_party THEN
      RAISE EXCEPTION 'invoicing: line % of issued invoice % has the invoice''s party key %', NEW."id", part_of, invoice_party
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."seq" < 1 OR btrim(NEW."description") = '' OR NEW."quantity" <= 0
     OR (NEW."discountPct" IS NOT NULL AND (NEW."discountPct" <= 0 OR NEW."discountPct" >= 100)) THEN
    RAISE EXCEPTION 'invoicing: line % has a place from 1, a description, a quantity above 0 and a discount above 0 and below 100', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."vatRatePct" < 0 OR (NEW."vatNature" IS NOT NULL) <> (NEW."vatRatePct" = 0)
     OR (NEW."vatLegalRef" IS NOT NULL) <> (NEW."vatNature" IS NOT NULL)
     OR NEW."vatNature" !~ '^N[1-7](\.[0-9])?$' OR btrim(NEW."vatLegalRef") = '' THEN
    RAISE EXCEPTION 'invoicing: line % is taxed at a rate above 0, or at 0 with its Natura (N1 … N7) and the law that says why (DPR 633/1972 art. 21 c.6)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'DEPOSIT_DEDUCTION') <> (NEW."depositInvoiceId" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: a DEPOSIT_DEDUCTION line (and only it) names the deposit invoice it deducts (line %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'DEPOSIT_DEDUCTION' THEN
    IF NEW."netAmount" >= 0 OR NEW."unitPrice" >= 0 OR NEW."salesOrderLineId" IS NOT NULL OR NEW."ddtId" IS NOT NULL
       OR (invoice_type IS NOT NULL AND invoice_type NOT IN ('TD01', 'TD24')) THEN
      RAISE EXCEPTION 'invoicing: deduction line % of a TD01 or TD24 takes a negative amount off, with no order line or DDT', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT d."status"::text, d."docType"::text, d."companyId" INTO deposit_state, deposit_type, deposit_company
      FROM "Invoice" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."depositInvoiceId";
    IF FOUND AND (deposit_state = 'DRAFT' OR deposit_type <> 'TD02' OR deposit_company IS DISTINCT FROM coalesce(invoice_company, deposit_company)) THEN
      RAISE EXCEPTION 'invoicing: line % deducts invoice %, a % %; a deduction names an issued TD02 of the company', NEW."id", NEW."depositInvoiceId", deposit_state, deposit_type
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."netAmount" < 0 OR NEW."unitPrice" < 0 OR NEW."grossAmount" < 0 THEN
    RAISE EXCEPTION 'invoicing: line % has an amount and price of 0 or more (a credit is a TD04 with positive amounts)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- W2a (wave 7/7): charge lines (FIN-060), the return line a credit note's line credits (FIN-070), the step of the
  -- payment schedule a line bills (FIN-058).
  IF (NEW."kind" = 'CHARGE') <> (NEW."chargeKind" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: a CHARGE line (and only it) names what it charges: freight, packaging, samples, a fee (line %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'CHARGE' AND (NEW."salesOrderLineId" IS NOT NULL OR NEW."size" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: charge line % bills no order line or size (the goods are GOODS lines; a FREIGHT charge may name its DDT)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."returnLineId" IS NOT NULL AND (NEW."kind" IN ('DEPOSIT_DEDUCTION', 'CHARGE') OR invoice_type <> 'TD04') THEN
    RAISE EXCEPTION 'invoicing: only a credit note''s line (not a deduction or a charge) names the return line it credits (line %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."milestoneId" IS NOT NULL AND NEW."kind" IN ('DEPOSIT_DEDUCTION', 'CHARGE') THEN
    RAISE EXCEPTION 'invoicing: a deduction or a charge line bills no step of the payment schedule (line %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-s4-ov4c (BLOCKS A19; money integrity, never overridden): an order line whose price is to follow is not billed until a
  -- price holder sets its price.
  IF NEW."salesOrderLineId" IS NOT NULL AND EXISTS (
       SELECT 1 FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId" AND l."priceToFollow") THEN
    RAISE EXCEPTION 'invoicing: order line % has its price to follow; a price holder sets its price before it is invoiced (line %)', NEW."salesOrderLineId", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
