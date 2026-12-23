-- A collective draft whose last day has passed becomes an ordinary draft (hand-written). One function, whole.
--
--   factory_invoice_guard   the company, buyer, kind and creation of an invoice never change, as before; one kind of change is let through: a
--                           DRAFT that stays a DRAFT, from collective (TD24) to ordinary (TD01). It has no number yet and nobody has it.

CREATE OR REPLACE FUNCTION "factory_invoice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  moving CONSTANT text[] := ARRAY['status', 'version', 'updatedAt', 'internalNote', 'xmlFileId', 'pdfFileId'];
  correctable CONSTANT text[] := ARRAY['seller', 'billTo', 'paymentTerms', 'causale', 'documentRefs', 'netTotal', 'vatTotal',
                                       'grossTotal', 'vatSummary', 'stampDutyAmount'];
  state text;
  doc_type text;
  fiscal_document text;
  allocated bigint;
  credited bigint;
  credited_net bigint;
  deducted_net bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'invoicing: invoice % (number %) is %; an issued invoice is never deleted (a credit note corrects it; DPR 633/1972 art. 26)', OLD."id", OLD."number", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'invoicing: invoice % starts as a DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    -- One change of kind only: a collective draft whose last day passed becomes an ordinary one, while both sides are a DRAFT.
    IF (NEW."id", NEW."companyId", NEW."buyerPartyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."buyerPartyId", OLD."createdAt", OLD."createdById")
       OR (NEW."docType" IS DISTINCT FROM OLD."docType"
           AND NOT (OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' AND OLD."docType" = 'TD24' AND NEW."docType" = 'TD01')) THEN
      RAISE EXCEPTION 'invoicing: the company, buyer, type and creation of invoice % never change (a different invoice is a new one)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' THEN
      IF (to_jsonb(NEW) - (kept || moving || correctable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || moving || correctable)) THEN
        RAISE EXCEPTION 'invoicing: invoice % (number % of %) is issued; its number, series, year, date, party and links never change (DPR 633/1972 art. 26: a credit note corrects it; a rejected file is sent again under the same number and date)', OLD."id", OLD."number", OLD."issueDate"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."status" <> 'REJECTED' THEN
        IF (to_jsonb(NEW) - (kept || moving)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || moving)) THEN
          RAISE EXCEPTION 'invoicing: invoice % is %; its data, totals and text are corrected only while it is REJECTED (a credit note corrects an invoice SDI took; Provv. AdE 89757/2018)', OLD."id", OLD."status"
            USING ERRCODE = 'check_violation';
        END IF;
        IF (OLD."xmlFileId" IS NOT NULL AND NEW."xmlFileId" IS DISTINCT FROM OLD."xmlFileId")
           OR (OLD."pdfFileId" IS NOT NULL AND NEW."pdfFileId" IS DISTINCT FROM OLD."pdfFileId") THEN
          RAISE EXCEPTION 'invoicing: invoice % is %; its XML and PDF are named once (a corrected file only while it is REJECTED)', OLD."id", OLD."status"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" = 'ISSUED')
      OR (OLD."status" = 'ISSUED' AND NEW."status" IN ('SENT', 'ERROR'))
      OR (OLD."status" = 'SENT' AND NEW."status" IN ('DELIVERED', 'NOT_DELIVERABLE', 'REJECTED', 'ERROR'))
      OR (OLD."status" = 'ERROR' AND NEW."status" IN ('SENT', 'DELIVERED', 'NOT_DELIVERABLE', 'REJECTED'))
      OR (OLD."status" = 'REJECTED' AND NEW."status" IN ('SENT', 'ERROR'))) THEN
      RAISE EXCEPTION 'invoicing: invoice % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."status" = 'DRAFT' THEN
    IF NEW."partyId" IS NOT NULL OR NEW."numberSeriesId" IS NOT NULL OR NEW."number" IS NOT NULL OR NEW."year" IS NOT NULL
       OR NEW."issueDate" IS NOT NULL OR NEW."issuedAt" IS NOT NULL OR NEW."issuedById" IS NOT NULL THEN
      RAISE EXCEPTION 'invoicing: invoice % is a DRAFT; a draft has no number, series, year, date or issue, and no party key (the portal never sees it)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."numberSeriesId" IS NULL OR NEW."number" IS NULL OR NEW."year" IS NULL OR NEW."issueDate" IS NULL OR NEW."issuedAt" IS NULL THEN
      RAISE EXCEPTION 'invoicing: invoice % is %; an issued invoice has its series, number, year, date and issue time', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."partyId" IS DISTINCT FROM NEW."buyerPartyId" THEN
      RAISE EXCEPTION 'invoicing: invoice % is issued; its party key is its buyer %', NEW."id", NEW."buyerPartyId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> 'ISSUED' AND NEW."xmlFileId" IS NULL THEN
      RAISE EXCEPTION 'invoicing: invoice % is %; it names its XML (the legal invoice) from the first send on', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."currency" !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'invoicing: the currency of invoice % is an ISO 4217 code, not "%"', NEW."id", NEW."currency"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."billTo") <> 'object' OR (NEW."seller" IS NOT NULL AND jsonb_typeof(NEW."seller") <> 'object')
     OR jsonb_typeof(NEW."vatSummary") <> 'array'
     OR (NEW."paymentTerms" IS NOT NULL AND jsonb_typeof(NEW."paymentTerms") <> 'object')
     OR (NEW."documentRefs" IS NOT NULL AND jsonb_typeof(NEW."documentRefs") <> 'array') THEN
    RAISE EXCEPTION 'invoicing: invoice % holds its buyer (and seller, payment terms) as objects, its VAT summary and references as lists', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."netTotal" < 0 OR NEW."vatTotal" < 0 OR NEW."grossTotal" <> NEW."netTotal" + NEW."vatTotal"
     OR (NEW."stampDutyAmount" IS NOT NULL AND NEW."stampDutyAmount" <= 0) THEN
    RAISE EXCEPTION 'invoicing: invoice % has totals of 0 or more with gross = net + VAT (net %, VAT %, gross %) and stamp duty above 0 when due', NEW."id", NEW."netTotal", NEW."vatTotal", NEW."grossTotal"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."docType" = 'TD02') <> (NEW."depositRequestId" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: a TD02 (and only a TD02) names the deposit request it invoices (invoice %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."docType" = 'TD04') <> (NEW."creditOfId" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: a TD04 (and only a TD04) names the invoice it credits (invoice %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."creditOfId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."creditOfId" IS DISTINCT FROM OLD."creditOfId") THEN
    SELECT o."status"::text, o."docType"::text INTO state, doc_type FROM "Invoice" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."creditOfId";
    IF FOUND AND (state = 'DRAFT' OR doc_type = 'TD04') THEN
      RAISE EXCEPTION 'invoicing: credit note % credits invoice %, which is a % %; a credit note credits an issued invoice that is not a credit note', NEW."id", NEW."creditOfId", state, doc_type
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."depositRequestId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."depositRequestId" IS DISTINCT FROM OLD."depositRequestId") THEN
    SELECT r."fiscalDocument"::text INTO fiscal_document FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."depositRequestId";
    IF FOUND AND fiscal_document <> 'TD02' THEN
      RAISE EXCEPTION 'invoicing: deposit request % needs no deposit invoice (its fiscal document is %: the VAT rule for the party decided it)', NEW."depositRequestId", fiscal_document
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- A corrected (REJECTED) invoice whose totals drop: never below what is paid and credited on it.
  IF TG_OP = 'UPDATE' AND OLD."status" <> 'DRAFT'
     AND (NEW."grossTotal" < OLD."grossTotal" OR NEW."netTotal" < OLD."netTotal") THEN
    PERFORM "factory_money_lock"('invoice', NEW."tenantId", NEW."id");
    credited := "factory_invoice_credited"(NEW."tenantId", NEW."id", NULL);
    SELECT coalesce(sum(a."amount"), 0) INTO allocated FROM "PaymentAllocation" a WHERE a."tenantId" = NEW."tenantId" AND a."invoiceId" = NEW."id";
    IF NEW."grossTotal" < OLD."grossTotal" AND allocated + credited > NEW."grossTotal" THEN
      RAISE EXCEPTION 'invoicing: invoice % has % paid and % credited; its corrected gross total % cannot be below them', NEW."id", allocated, credited, NEW."grossTotal"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."docType" = 'TD02' AND NEW."netTotal" < OLD."netTotal" THEN
      SELECT coalesce(sum(c."netTotal"), 0) INTO credited_net FROM "Invoice" c
       WHERE c."tenantId" = NEW."tenantId" AND c."creditOfId" = NEW."id" AND c."docType" = 'TD04' AND c."status" <> 'DRAFT';
      SELECT coalesce(sum(-l."netAmount"), 0) INTO deducted_net FROM "InvoiceLine" l JOIN "Invoice" i ON i."tenantId" = l."tenantId" AND i."id" = l."invoiceId"
       WHERE l."tenantId" = NEW."tenantId" AND l."depositInvoiceId" = NEW."id" AND i."status" <> 'DRAFT';
      IF credited_net + deducted_net > NEW."netTotal" THEN
        RAISE EXCEPTION 'invoicing: deposit invoice % has % deducted and % credited; its corrected net % cannot be below them', NEW."id", deducted_net, credited_net, NEW."netTotal"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- The issue, and every send of a corrected file: the same checks.
  IF TG_OP = 'UPDATE' AND ((OLD."status" = 'DRAFT' AND NEW."status" = 'ISSUED') OR (OLD."status" = 'REJECTED' AND NEW."status" <> 'REJECTED')) THEN
    PERFORM "factory_invoice_check_issue"(NEW);
  END IF;
  RETURN NEW;
END
$$;
