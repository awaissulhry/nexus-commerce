-- Money of a deposit goes onto the invoices of its goods as far as each is open, the rest stays on the deposit (hand-written). Two functions, whole.
--
--   factory_payment_allocation_check       the money a reversal took off a deposit is placed in parts: on invoices of its order, and on the same
--                                          deposit again, never more than was taken
--   factory_payment_allocation_carry_due   at commit those parts are all of it, and at least one is on an invoice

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

  -- W2b: a carry places the money a reversal of the same payment took back from a deposit request of an order: on issued TD01 / TD24 of that
  -- order, and what they do not take on the same request again. The reversal waits for all of it at commit (PaymentAllocation_carry_due).
  IF NEW."carriedFromId" IS NOT NULL THEN
    IF NEW."amount" <= 0 OR NEW."reversalOfId" IS NOT NULL THEN
      RAISE EXCEPTION 'payments: allocation % carries the money of a deposit: it is above 0, and no reversal', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT c."amount" AS amount, c."reversalOfId" AS reversal_of, c."depositRequestId" AS deposit INTO carried
      FROM "PaymentAllocation" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."carriedFromId";
    IF FOUND THEN
      IF carried.reversal_of IS NULL OR carried.deposit IS NULL THEN
        RAISE EXCEPTION 'payments: allocation % carries allocation %, which is not a reversal of a deposit request''s allocation', NEW."id", NEW."carriedFromId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."depositRequestId" IS NOT NULL AND NEW."depositRequestId" <> carried.deposit THEN
        RAISE EXCEPTION 'payments: allocation % puts the money of deposit request % on deposit request %; what no invoice takes stays on its own', NEW."id", carried.deposit, NEW."depositRequestId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."status"::text AS status, r."fiscalDocument"::text AS fiscal, r."orderId" AS order_id INTO deposit
        FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = carried.deposit;
      IF FOUND THEN
        IF deposit.order_id IS NULL OR deposit.status NOT IN ('OPEN', 'PAID') THEN
          RAISE EXCEPTION 'payments: allocation % carries the money of deposit request %, which is % with document %; what is paid on an OPEN or PAID deposit of an order is carried onto its invoice', NEW."id", carried.deposit, deposit.status, deposit.fiscal
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."invoiceId" IS NOT NULL AND NOT EXISTS (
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

  -- The parts of one reversal never pass it (counted under the payment's lock).
  IF NEW."carriedFromId" IS NOT NULL THEN
    SELECT coalesce(sum(c."amount"), 0) INTO allocated FROM "PaymentAllocation" c WHERE c."tenantId" = NEW."tenantId" AND c."carriedFromId" = NEW."carriedFromId";
    IF allocated + NEW."amount" > -carried.amount THEN
      RAISE EXCEPTION 'payments: allocation % places % of the money allocation % took back, which was % and has % placed again already', NEW."id", NEW."amount", NEW."carriedFromId", -carried.amount, allocated
        USING ERRCODE = 'check_violation';
    END IF;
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
        -- What no invoice takes stays on the deposit, also on one that is PAID.
        IF target_state <> 'OPEN' AND NOT (target_state = 'PAID' AND NEW."carriedFromId" IS NOT NULL) THEN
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
  carried bigint;
  onto bigint;
  placed bigint;
  invoiced bigint;
BEGIN
  SELECT r."status"::text AS status, r."fiscalDocument"::text AS fiscal INTO deposit
    FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."depositRequestId";
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(c."amount"), 0), coalesce(sum(c."amount") FILTER (WHERE c."invoiceId" IS NOT NULL), 0) INTO carried, onto
    FROM "PaymentAllocation" c WHERE c."tenantId" = NEW."tenantId" AND c."carriedFromId" = NEW."id";
  -- Placed again: all of it, and not only back where it was.
  IF carried <> 0 AND (carried <> -NEW."amount" OR onto = 0) THEN
    RAISE EXCEPTION 'payments: reversal % took % from deposit request %; % of it is placed again, % on invoices of its order: all of it is, and some on an invoice', NEW."id", -NEW."amount", NEW."depositRequestId", carried, onto
      USING ERRCODE = 'check_violation';
  END IF;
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
  IF deposit.status = 'PAID' AND carried = 0 THEN
    RAISE EXCEPTION 'payments: reversal % takes money back from deposit request %, which is PAID; in the same command it is carried onto an invoice of its order (an allocation naming it as carriedFromId)', NEW."id", NEW."depositRequestId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
