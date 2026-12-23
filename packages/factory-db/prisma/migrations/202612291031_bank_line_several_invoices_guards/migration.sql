-- One transfer of ours for several invoices of the same supplier (hand-written). Functions of their own: the match's guard and the invoice's guard
-- are untouched and look at the first invoice as before; these look at the further ones, by the same rules.
--
--   factory_bank_match_more_guard        the further invoices never change; they come after a first one, each once, never the first again, at most 49;
--                                        each is an INVOICE of the same company and supplier, not VOIDED, in the line's currency
--   factory_supplier_invoice_more_guard  a payment that the bank's line says is not taken back before the line is, also for a further invoice

CREATE FUNCTION "factory_bank_match_more_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item uuid;
  target record;
  line_currency text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."moreSupplierInvoiceIds" IS DISTINCT FROM OLD."moreSupplierInvoiceIds" THEN
      RAISE EXCEPTION 'bank: what match % suggests never changes, also not its further supplier invoices; another one is a new match', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."moreSupplierInvoiceIds" IS NULL THEN
    RAISE EXCEPTION 'bank: match % has a list of further supplier invoices (empty, not missing)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(NEW."moreSupplierInvoiceIds") = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW."supplierInvoiceId" IS NULL OR NOT "factory_supplier_list_ok"(NEW."moreSupplierInvoiceIds") OR cardinality(NEW."moreSupplierInvoiceIds") > 49
     OR NEW."supplierInvoiceId" = ANY (NEW."moreSupplierInvoiceIds") THEN
    RAISE EXCEPTION 'bank: match % names further supplier invoices only after a first one, each once, at most 50 in all', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."currency" INTO line_currency FROM "BankLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."bankLineId";
  FOREACH item IN ARRAY NEW."moreSupplierInvoiceIds" LOOP
    SELECT s."kind"::text AS kind, s."status"::text AS status, s."currency" AS currency, s."companyId" AS company, s."partyId" AS party
      INTO target FROM "SupplierInvoice" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = item;
    IF NOT FOUND OR target.company <> NEW."companyId" OR target.party <> NEW."partyId" OR target.kind <> 'INVOICE' OR target.status = 'VOIDED'
       OR target.currency IS DISTINCT FROM line_currency THEN
      RAISE EXCEPTION 'bank: match % names supplier invoice %, which is not an invoice of the same supplier and company, not VOIDED, in %', NEW."id", item, line_currency
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

CREATE TRIGGER "BankMatch_more_guard" BEFORE INSERT OR UPDATE ON "BankMatch"
  FOR EACH ROW EXECUTE FUNCTION "factory_bank_match_more_guard"();

CREATE FUNCTION "factory_supplier_invoice_more_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'PAID' AND NEW."status" <> 'PAID'
     AND EXISTS (SELECT 1 FROM "BankMatch" b WHERE b."tenantId" = OLD."tenantId" AND b."moreSupplierInvoiceIds" @> ARRAY[OLD."id"] AND b."acceptedAt" IS NOT NULL AND b."reversedAt" IS NULL) THEN
    RAISE EXCEPTION 'payables: the bank says supplier invoice % (number %) is paid; the bank line is taken back first', OLD."id", OLD."number"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "SupplierInvoice_more_guard" BEFORE UPDATE ON "SupplierInvoice"
  FOR EACH ROW EXECUTE FUNCTION "factory_supplier_invoice_more_guard"();
