-- Written by hand (Prisma does not model triggers), after the generated 202612231520_core_company_outside_italy.
-- The invoice of a company outside Italy. The rules hold for every login; the app says them first in words.
--   factory_company_outside_italy        new: by the registered office's country, else the company's (factory-domain tax/abroad).
--   factory_invoice_line_guard           REDEFINED whole from 202612032078_owr_s4_ov4c_price_to_follow, with one change: how a line of a
--                                        company outside Italy says its tax. For a company in Italy every rule is word for word the same.
--   factory_company_bank_details_guard   REDEFINED whole from 202610284801_company_bank_details_guards, with one change: an account may be
--                                        named by its number and its bank where there is no IBAN.
--   factory_invoice_outside_italy_check  new, its own trigger on Invoice.
--   factory_company_home_tax_check       new, its own trigger on Company.

CREATE FUNCTION "factory_company_outside_italy"(tenant uuid, company uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT coalesce(nullif(upper(btrim(c."address" ->> 'country')), ''), nullif(upper(btrim(c."country")), ''), 'IT') <> 'IT'
      FROM "Company" c WHERE c."tenantId" = tenant AND c."id" = company), false)
$$;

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
  -- Outside Italy: its rate with a reason in words (why it is 0, or the name of the tax), and no Natura, the Italian code.
  IF "factory_company_outside_italy"(NEW."tenantId", invoice_company) THEN
    IF NEW."vatRatePct" < 0 OR NEW."vatRatePct" > 100 OR NEW."vatNature" IS NOT NULL OR btrim(coalesce(NEW."vatLegalRef", '')) = '' THEN
      RAISE EXCEPTION 'invoicing: line % of a company outside Italy carries a rate from 0 to 100 with its reason in words, and no Natura (an Italian code)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."vatRatePct" < 0 OR (NEW."vatNature" IS NOT NULL) <> (NEW."vatRatePct" = 0)
       OR (NEW."vatLegalRef" IS NOT NULL) <> (NEW."vatNature" IS NOT NULL)
       OR NEW."vatNature" !~ '^N[1-7](\.[0-9])?$' OR btrim(NEW."vatLegalRef") = '' THEN
      RAISE EXCEPTION 'invoicing: line % is taxed at a rate above 0, or at 0 with its Natura (N1 … N7) and the law that says why (DPR 633/1972 art. 21 c.6)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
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

-- Company: the account its customers pay to.
--   every row  no account (every column null), or its holder and EITHER the IBAN OR the number of the account with the name of the bank;
--              the shapes as before.
CREATE OR REPLACE FUNCTION "factory_company_bank_details_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."iban" IS NULL AND NEW."bankAccountNumber" IS NULL THEN
    IF NEW."bankAccountHolder" IS NOT NULL OR NEW."bic" IS NOT NULL OR NEW."bankName" IS NOT NULL THEN
      RAISE EXCEPTION 'company: % has bank details without an IBAN', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."iban" IS NOT NULL AND NEW."bankAccountNumber" IS NOT NULL THEN
    RAISE EXCEPTION 'company: the account of % is named by its IBAN or by its number, not by both', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."iban" IS NOT NULL AND NEW."iban" !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' THEN
    RAISE EXCEPTION 'company: the IBAN of % is not an IBAN (country, check digits, account; upper case, no spaces)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."bankAccountNumber" IS NOT NULL AND (NEW."bankAccountNumber" !~* '^[A-Z0-9][A-Z0-9 /-]{2,33}$' OR btrim(coalesce(NEW."bankName", '')) = '') THEN
    RAISE EXCEPTION 'company: the account number of % is 3 to 34 letters, digits, spaces, hyphens or slashes, with the name of its bank', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."bankAccountHolder" IS NULL OR btrim(NEW."bankAccountHolder") = '' THEN
    RAISE EXCEPTION 'company: the bank account of % names its holder', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."bic" IS NOT NULL AND NEW."bic" !~ '^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$' THEN
    RAISE EXCEPTION 'company: the BIC of % is not a BIC (8 or 11 letters and digits)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "Company_bank_details_guard" ON "Company";
CREATE TRIGGER "Company_bank_details_guard" BEFORE INSERT OR UPDATE OF "bankAccountHolder", "iban", "bic", "bankName", "bankAccountNumber" ON "Company"
  FOR EACH ROW EXECUTE FUNCTION "factory_company_bank_details_guard"();

-- Company: the rate of a sale inside its own country is a percent from 0 to 100, when it is said.
CREATE FUNCTION "factory_company_home_tax_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."homeTaxRatePct" < 0 OR NEW."homeTaxRatePct" > 100 THEN
    RAISE EXCEPTION 'company: the tax rate of % for a sale inside its country is from 0 to 100 percent, not %', NEW."id", NEW."homeTaxRatePct"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "Company_home_tax_check" AFTER INSERT OR UPDATE OF "homeTaxRatePct" ON "Company"
  FOR EACH ROW EXECUTE FUNCTION "factory_company_home_tax_check"();

-- Invoice
--   issue      a company outside Italy issues with its own seller data (kind ABROAD, a tax number, an address) and never as an Italian
--              document: no TD24 and no self-invoice, no Natura in the summary, no stamp duty, no declaration of intent; a company in
--              Italy never with that seller.
--   afterwards an invoice with such a seller stays ISSUED: it is never sent to the Italian tax office, and it names no e-invoice file.
CREATE FUNCTION "factory_invoice_outside_italy_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  outside boolean;
  own_seller boolean := coalesce(NEW."seller" ->> 'kind' = 'ABROAD', false);
BEGIN
  IF OLD."status" = 'DRAFT' AND NEW."status" <> 'DRAFT' THEN
    outside := "factory_company_outside_italy"(NEW."tenantId", NEW."companyId");
    IF outside <> own_seller THEN
      RAISE EXCEPTION 'invoicing: invoice % names its seller as a company % Italy, and the company is not', NEW."id", CASE WHEN own_seller THEN 'outside' ELSE 'in' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF outside AND (btrim(coalesce(NEW."seller" ->> 'vatNumber', NEW."seller" ->> 'fiscalCode', '')) = ''
                    OR jsonb_typeof(NEW."seller" -> 'address') IS DISTINCT FROM 'object') THEN
      RAISE EXCEPTION 'invoicing: invoice % of a company outside Italy names the company''s tax number and address', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF outside AND (NEW."docType" NOT IN ('TD01', 'TD02', 'TD04', 'TD05') OR NEW."stampDutyAmount" IS NOT NULL OR NEW."declarationOfIntentId" IS NOT NULL
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."vatSummary") AS e WHERE e ->> 'nature' IS NOT NULL)) THEN
      RAISE EXCEPTION 'invoicing: invoice % of a company outside Italy is no Italian document: no deferred or self-invoice, no Natura, no stamp duty, no declaration of intent', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF own_seller AND (NEW."status" NOT IN ('DRAFT', 'ISSUED') OR NEW."xmlFileId" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: invoice % is of a company outside Italy: it is never sent to the Italian tax office and has no e-invoice file', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "Invoice_outside_italy_check" AFTER UPDATE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION "factory_invoice_outside_italy_check"();
