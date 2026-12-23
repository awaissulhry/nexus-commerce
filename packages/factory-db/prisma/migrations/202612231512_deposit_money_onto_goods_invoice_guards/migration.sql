-- Money of a deposit that came after the goods left or were invoiced goes onto the invoice of the goods, never on a second invoice
-- (hand-written). Four functions, each its whole body; their triggers stay as they are.
--
--   factory_payment_allocation_check       (…_money_gb02_guards) a deposit with an invoice of its own (TD02), open or paid, may be carried onto
--                                          an issued invoice of its order's goods, like one that never has an invoice (NONE)
--   factory_payment_allocation_carry_due   (…_followups_quality_money_w2b_guards) at commit: what comes off a PAID deposit is carried in the same
--                                          command, and a deposit keeps what its own invoices say (drafts too), whoever takes money off it
--   factory_deposit_request_guard          PAID -> OPEN only for the command that names itself (TAKE_BACK_PAID)
--   factory_sales_order_milestone_guard    with it
--
-- The last two also say what …_orders_end_back_guards says (a cancel taken back, TAKE_BACK_CANCEL: CANCELLED -> OPEN with its amount and its
-- day): the folders between that one and this one are read after it, so both ways back stand here together.

CREATE OR REPLACE FUNCTION "factory_payment_allocation_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  payment_amount int;
  payment_state text;
  payment_currency text;
  allocated bigint;
  original record;
  target_state text;
  target_type text;
  target_amount int;
  target_currency text;
  credited bigint;
  refunded bigint;
  target_fiscal text;
  target_order uuid;
  carried record;
  deposit record;
  written bigint;
BEGIN
  IF (NEW."invoiceId" IS NULL) = (NEW."depositRequestId" IS NULL) THEN
    RAISE EXCEPTION 'payments: allocation % pays exactly one deposit request or invoice', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount" = 0 OR (NEW."reversalOfId" IS NOT NULL) <> (NEW."amount" < 0)
     OR (NEW."reversalOfId" IS NOT NULL AND btrim(coalesce(NEW."note", '')) = '') THEN
    RAISE EXCEPTION 'payments: allocation % has an amount above 0, or is a reversal with a negative amount and a note saying why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- W2b: a carry places on an issued TD01 / TD24 of the order the money a reversal of the same payment took back from
  -- the order's PAID deposit request that issues no deposit invoice (NONE); the reversal waits for it at commit
  -- (PaymentAllocation_carry_due).
  IF NEW."carriedFromId" IS NOT NULL THEN
    IF NEW."invoiceId" IS NULL OR NEW."amount" <= 0 OR NEW."reversalOfId" IS NOT NULL THEN
      RAISE EXCEPTION 'payments: allocation % carries a deposit onto an invoice: it pays an invoice, above 0, and is no reversal', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT c."amount" AS amount, c."reversalOfId" AS reversal_of, c."depositRequestId" AS deposit INTO carried
      FROM "PaymentAllocation" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."carriedFromId";
    IF FOUND THEN
      IF carried.reversal_of IS NULL OR carried.deposit IS NULL OR NEW."amount" <> -carried.amount THEN
        RAISE EXCEPTION 'payments: allocation % carries allocation %, which is not a reversal of a deposit request''s allocation of the opposite amount', NEW."id", NEW."carriedFromId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."status"::text AS status, r."fiscalDocument"::text AS fiscal, r."orderId" AS order_id INTO deposit
        FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = carried.deposit;
      IF FOUND THEN
        IF deposit.order_id IS NULL
           OR NOT ((deposit.fiscal = 'NONE' AND deposit.status = 'PAID') OR (deposit.fiscal = 'TD02' AND deposit.status IN ('OPEN', 'PAID'))) THEN
          RAISE EXCEPTION 'payments: allocation % carries the money of deposit request %, which is % with document %; the deposit of an order is carried onto its invoice once it is PAID (NONE), or when no deposit invoice is due for the money (TD02)', NEW."id", carried.deposit, deposit.status, deposit.fiscal
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM "Invoice" i
           WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId"
             AND (i."salesOrderId" = deposit.order_id
                  OR EXISTS (SELECT 1 FROM "InvoiceLine" l JOIN "SalesOrderLine" o ON o."tenantId" = l."tenantId" AND o."id" = l."salesOrderLineId"
                              WHERE l."tenantId" = i."tenantId" AND l."invoiceId" = i."id" AND o."orderId" = deposit.order_id))) THEN
          RAISE EXCEPTION 'payments: allocation % carries deposit request %''s money onto invoice %, which is not an invoice of its order %', NEW."id", carried.deposit, NEW."invoiceId", deposit.order_id
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;

  PERFORM "factory_money_lock"('payment', NEW."tenantId", NEW."paymentId");
  IF NEW."invoiceId" IS NOT NULL THEN
    PERFORM "factory_money_lock"('invoice', NEW."tenantId", NEW."invoiceId");
  ELSE
    PERFORM "factory_money_lock"('deposit', NEW."tenantId", NEW."depositRequestId");
  END IF;

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT a."amount" AS amount, a."invoiceId" AS invoice, a."depositRequestId" AS deposit, a."reversalOfId" AS reversal_of
      INTO original FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF original.reversal_of IS NOT NULL
         OR (original.invoice, original.deposit) IS DISTINCT FROM (NEW."invoiceId", NEW."depositRequestId")
         OR NEW."amount" <> -original.amount THEN
        RAISE EXCEPTION 'payments: reversal % takes back allocation % exactly: the same target and the opposite amount (%), never a reversal', NEW."id", NEW."reversalOfId", -original.amount
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."reversalOfId" = NEW."reversalOfId") THEN
        RAISE EXCEPTION 'payments: allocation % is reversed already', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      -- W2b-6 (schema wave 50/57): an allocation whose short payment is written off is reversed after its write-off.
      IF EXISTS (SELECT 1 FROM "PaymentWriteOff" w WHERE w."tenantId" = NEW."tenantId" AND w."allocationId" = NEW."reversalOfId"
                  GROUP BY w."allocationId" HAVING sum(w."amount") <> 0) THEN
        RAISE EXCEPTION 'payments: allocation % has a write-off still standing; reverse the write-off first', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  SELECT p."amount", p."status"::text, p."currency" INTO payment_amount, payment_state, payment_currency
    FROM "Payment" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."paymentId";
  IF FOUND THEN
    IF payment_state <> 'RECEIVED' THEN
      RAISE EXCEPTION 'payments: payment % is %; it pays nothing', NEW."paymentId", payment_state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(a."amount"), 0) INTO allocated FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."paymentId" = NEW."paymentId";
    -- W2a: what is refunded of the payment's unplaced part (DUE or PAID; receivables.prisma Refund) counts too.
    SELECT coalesce(sum(r."amount"), 0) INTO refunded FROM "Refund" r WHERE r."tenantId" = NEW."tenantId" AND r."paymentId" = NEW."paymentId" AND r."status" IN ('DUE', 'PAID');
    -- W2b-6 (schema wave 50/57): what is written off of the payment's unplaced part (OVERPAYMENT; bank.prisma PaymentWriteOff) counts too.
    SELECT coalesce(sum(w."amount"), 0) INTO written FROM "PaymentWriteOff" w WHERE w."tenantId" = NEW."tenantId" AND w."paymentId" = NEW."paymentId" AND w."kind" = 'OVERPAYMENT';
    IF allocated + refunded + written + NEW."amount" > payment_amount THEN
      IF written <> 0 THEN
        RAISE EXCEPTION 'payments: payment % of % has % allocated; % more passes it (% of it refunded or due to be, % written off)', NEW."paymentId", payment_amount, allocated, NEW."amount", refunded, written
          USING ERRCODE = 'check_violation';
      END IF;
      RAISE EXCEPTION 'payments: payment % of % has % allocated; % more passes it (% of it refunded or due to be)', NEW."paymentId", payment_amount, allocated, NEW."amount", refunded
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."invoiceId" IS NOT NULL THEN
    SELECT i."status"::text, i."docType"::text, i."grossTotal", i."currency" INTO target_state, target_type, target_amount, target_currency
      FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId";
    IF FOUND AND NEW."amount" > 0 THEN
      -- B-W2b-GB02 (G150): a debit note (TD05) is paid like an invoice.
      IF target_state = 'DRAFT' OR target_type NOT IN ('TD01', 'TD24', 'TD05') THEN
        RAISE EXCEPTION 'payments: invoice % is a % %; payments go to issued TD01, TD24 and TD05 invoices (a TD02 is paid through its deposit request, a TD04 is not paid)', NEW."invoiceId", target_state, target_type
          USING ERRCODE = 'check_violation';
      END IF;
      IF target_currency IS DISTINCT FROM coalesce(payment_currency, target_currency) THEN
        RAISE EXCEPTION 'payments: payment % in % cannot pay invoice % in %', NEW."paymentId", payment_currency, NEW."invoiceId", target_currency
          USING ERRCODE = 'check_violation';
      END IF;
      credited := "factory_invoice_credited"(NEW."tenantId", NEW."invoiceId", NULL);
      SELECT coalesce(sum(a."amount"), 0) INTO allocated FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."invoiceId" = NEW."invoiceId";
      -- W2b-6 (schema wave 50/57): what is written off of the invoice's short payments (UNDERPAYMENT) counts too.
      SELECT coalesce(sum(w."amount"), 0) INTO written FROM "PaymentWriteOff" w
        JOIN "PaymentAllocation" a ON a."tenantId" = w."tenantId" AND a."id" = w."allocationId"
       WHERE w."tenantId" = NEW."tenantId" AND a."invoiceId" = NEW."invoiceId" AND w."kind" = 'UNDERPAYMENT';
      IF allocated + written + NEW."amount" > target_amount - credited THEN
        IF written <> 0 THEN
          RAISE EXCEPTION 'payments: invoice % is open for % (gross %, credited %, paid %, written off %); % more passes it', NEW."invoiceId", target_amount - credited - allocated - written, target_amount, credited, allocated, written, NEW."amount"
            USING ERRCODE = 'check_violation';
        END IF;
        RAISE EXCEPTION 'payments: invoice % is open for % (gross %, credited %, paid %); % more passes it', NEW."invoiceId", target_amount - credited - allocated, target_amount, credited, allocated, NEW."amount"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    SELECT r."status"::text, r."amount", r."currency", r."fiscalDocument"::text, r."orderId" INTO target_state, target_amount, target_currency, target_fiscal, target_order
      FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."depositRequestId";
    IF FOUND THEN
      IF NEW."amount" > 0 THEN
        IF target_state <> 'OPEN' THEN
          RAISE EXCEPTION 'payments: deposit request % is %; payments are allocated to an OPEN request', NEW."depositRequestId", target_state
            USING ERRCODE = 'check_violation';
        END IF;
        IF target_currency IS DISTINCT FROM coalesce(payment_currency, target_currency) THEN
          RAISE EXCEPTION 'payments: payment % in % cannot pay deposit request % in %', NEW."paymentId", payment_currency, NEW."depositRequestId", target_currency
            USING ERRCODE = 'check_violation';
        END IF;
        SELECT coalesce(sum(a."amount"), 0) INTO allocated FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."depositRequestId" = NEW."depositRequestId";
        IF allocated + NEW."amount" > target_amount THEN
          RAISE EXCEPTION 'payments: deposit request % asks for % and has % paid; % more passes it', NEW."depositRequestId", target_amount, allocated, NEW."amount"
            USING ERRCODE = 'check_violation';
        END IF;
      -- W2b: a PAID deposit of an order that issues no deposit invoice (NONE) is carried onto the order's invoice: its
      -- reversal is followed by the carry in the same command (PaymentAllocation_carry_due holds it at commit).
      -- Money of a deposit with an invoice of its own (TD02) moves too, once an invoice of the order's goods has its number: the goods left or
      -- were invoiced before it, so no deposit invoice is due for it. The end of the transaction weighs what stays.
      ELSIF target_state = 'PAID' AND NOT (target_fiscal = 'NONE' AND target_order IS NOT NULL) AND NOT (target_fiscal = 'TD02' AND target_order IS NOT NULL AND EXISTS (
              SELECT 1 FROM "Invoice" g
               WHERE g."tenantId" = NEW."tenantId" AND g."docType" IN ('TD01', 'TD24') AND g."status" NOT IN ('DRAFT', 'REJECTED')
                 AND (g."salesOrderId" = target_order
                      OR EXISTS (SELECT 1 FROM "InvoiceLine" gl JOIN "SalesOrderLine" gs ON gs."tenantId" = gl."tenantId" AND gs."id" = gl."salesOrderLineId"
                                  WHERE gl."tenantId" = g."tenantId" AND gl."invoiceId" = g."id" AND gs."orderId" = target_order)))) THEN
        RAISE EXCEPTION 'payments: deposit request % is PAID (final); its allocations stay', NEW."depositRequestId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_payment_allocation_carry_due"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  deposit record;
  carried boolean;
  placed bigint;
  invoiced bigint;
BEGIN
  SELECT r."status"::text AS status, r."fiscalDocument"::text AS fiscal INTO deposit
    FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."depositRequestId";
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  carried := EXISTS (SELECT 1 FROM "PaymentAllocation" c WHERE c."tenantId" = NEW."tenantId" AND c."carriedFromId" = NEW."id");
  -- What comes off a deposit with an invoice of its own is only what that invoice does not say; a draft of it stops it too.
  IF deposit.fiscal = 'TD02' THEN
    SELECT coalesce(sum(a."amount"), 0) INTO placed FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."depositRequestId" = NEW."depositRequestId";
    SELECT coalesce(sum(i."grossTotal" - "factory_invoice_credited"(i."tenantId", i."id", NULL)), 0) INTO invoiced FROM "Invoice" i
     WHERE i."tenantId" = NEW."tenantId" AND i."depositRequestId" = NEW."depositRequestId" AND i."docType" = 'TD02' AND i."status" <> 'REJECTED';
    IF placed < invoiced THEN
      RAISE EXCEPTION 'payments: deposit request % would keep % and its deposit invoices say %; that money stays on it', NEW."depositRequestId", placed, invoiced
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF deposit.status = 'PAID' AND NOT carried THEN
    RAISE EXCEPTION 'payments: reversal % takes money back from deposit request %, which is PAID; in the same command it is carried onto an invoice of its order (an allocation naming it as carriedFromId)', NEW."id", NEW."depositRequestId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_deposit_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A deposit said paid by mistake is asked for again: only what the payment wrote goes.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidAt', 'version', 'updatedAt'];
  reopened boolean := false;
  back boolean := false;
  state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: deposit request % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."quoteVersionId" IS NOT NULL THEN
      SELECT v."status"::text INTO state FROM "QuoteVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."quoteVersionId";
      IF FOUND AND state <> 'ACCEPTED' THEN
        RAISE EXCEPTION 'sales: deposit request % is for quote version %, which is %, not ACCEPTED', NEW."id", NEW."quoteVersionId", state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    -- Only the command that takes its money back opens a paid one: it names itself.
    reopened := OLD."status" = 'PAID' AND NEW."status" = 'OPEN' AND "factory_override_allows"('TAKE_BACK_PAID');
    -- Take back: a cancel taken back asks for the same deposit again, with its amount and its day.
    back := OLD."status" = 'CANCELLED' AND NEW."status" = 'OPEN' AND "factory_override_allows"('TAKE_BACK_CANCEL')
            AND (to_jsonb(NEW) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt']));
    IF NOT back AND OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END)
       IS DISTINCT FROM (to_jsonb(OLD) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END) THEN
      RAISE EXCEPTION 'sales: deposit request % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - (kept || ARRAY['status', 'paidAt', 'statusNote', 'dueDate', 'orderId', 'version', 'updatedAt']))
       IS DISTINCT FROM
       (to_jsonb(OLD) - (kept || ARRAY['status', 'paidAt', 'statusNote', 'dueDate', 'orderId', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'sales: the amount, currency, kind, fiscal decision, party and version of deposit request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."orderId" IS NOT NULL AND NEW."orderId" IS DISTINCT FROM OLD."orderId" THEN
      RAISE EXCEPTION 'sales: the order of deposit request % is named once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT reopened AND NOT back AND NOT (OLD."status" = 'OPEN' AND NEW."status" IN ('PAID', 'WAIVED', 'CANCELLED')) THEN
      RAISE EXCEPTION 'sales: deposit request % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- A draft of its deposit invoice stands: it is deleted or issued first. (What is issued is weighed at the end of the transaction.)
    IF reopened AND EXISTS (
         SELECT 1 FROM "Invoice" i
          WHERE i."tenantId" = NEW."tenantId" AND i."depositRequestId" = NEW."id" AND i."docType" = 'TD02' AND i."status" = 'DRAFT') THEN
      RAISE EXCEPTION 'sales: deposit request % has a draft of its deposit invoice; issue or delete it first', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'sales: the amount of deposit request % is above 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quoteVersionId" IS NULL AND NEW."orderId" IS NULL THEN
    RAISE EXCEPTION 'sales: deposit request % names its accepted quote version or its order', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'sales: deposit request % is % with the wrong payment time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_milestone_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- A step paid with a deposit that is asked for again is open again with it.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidAt', 'version', 'updatedAt'];
  reopened boolean := false;
  back boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: payment schedule step % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'sales: payment schedule step % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."orderId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."orderId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'sales: the order and creation of payment schedule step % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    reopened := OLD."status" = 'PAID' AND NEW."status" = 'OPEN' AND NEW."depositRequestId" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "DepositRequest" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."depositRequestId" AND d."status" = 'PAID');
    -- Take back: a cancel taken back asks for the same step again, with its amount and its day.
    back := OLD."status" = 'CANCELLED' AND NEW."status" = 'OPEN' AND "factory_override_allows"('TAKE_BACK_CANCEL')
            AND (to_jsonb(NEW) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['status', 'statusNote', 'version', 'updatedAt']));
    IF NOT back AND OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END)
       IS DISTINCT FROM (to_jsonb(OLD) - kept - CASE WHEN reopened THEN paid_columns ELSE '{}'::text[] END) THEN
      RAISE EXCEPTION 'sales: payment schedule step % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."amount" <= 0 OR (NEW."sharePct" IS NOT NULL AND (NEW."sharePct" <= 0 OR NEW."sharePct" > 100)) THEN
    RAISE EXCEPTION 'sales: payment schedule step % has an amount above 0 and a share above 0 and at most 100 percent, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."depositRequestId" IS NOT NULL AND NEW."kind" NOT IN ('DEPOSIT', 'BEFORE_SHIPPING') THEN
    RAISE EXCEPTION 'sales: payment schedule step % names a deposit request but is not the DEPOSIT step or a BEFORE_SHIPPING step (an ON_DELIVERY or ON_INVOICE step falls due with the goods'' invoice)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL)
     OR (NEW."status" IN ('WAIVED', 'CANCELLED')) <> (coalesce(btrim(NEW."statusNote"), '') <> '') THEN
    RAISE EXCEPTION 'sales: payment schedule step % is % with the wrong payment time or note', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
