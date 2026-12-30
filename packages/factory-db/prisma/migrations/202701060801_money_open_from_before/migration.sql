-- What was open before the first day in this app: an invoice of the old program that a customer still pays, or that we still pay to a supplier. Only the
-- money that is still open counts: no VAT, no goods, no journal (hand-written).
--
--   factory_deposit_request_guard        a request may stand for an old invoice: its number and its day, no order, no invoice of its own
--   DepositRequest_one_old_number        one customer's old invoice is written once, while it is not taken out again
--   factory_supplier_invoice_from_before what was open before stays that: what is still to pay, without VAT and without a file


-- AlterTable
ALTER TABLE "DepositRequest" ADD COLUMN     "oldDate" DATE,
ADD COLUMN     "oldNumber" TEXT;

-- AlterTable
ALTER TABLE "SupplierInvoice" ADD COLUMN     "fromBefore" BOOLEAN NOT NULL DEFAULT false;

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
  IF NEW."quoteVersionId" IS NULL AND NEW."orderId" IS NULL AND NEW."oldNumber" IS NULL THEN
    RAISE EXCEPTION 'sales: deposit request % names its accepted quote version, its order, or the old invoice it stands for', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- An invoice made before this app, still to be paid: it has its own number and day, no order here, and no invoice comes of it.
  IF (NEW."oldNumber" IS NULL) <> (NEW."oldDate" IS NULL) OR btrim(NEW."oldNumber") = ''
     OR (NEW."oldNumber" IS NOT NULL AND (NEW."quoteVersionId" IS NOT NULL OR NEW."orderId" IS NOT NULL OR NEW."fiscalDocument" <> 'NONE')) THEN
    RAISE EXCEPTION 'sales: request % stands for an old invoice with its number and its day, of no order, and makes no invoice', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'sales: deposit request % is % with the wrong payment time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE UNIQUE INDEX "DepositRequest_one_old_number" ON "DepositRequest" ("tenantId", "companyId", "partyId", "oldNumber", "oldDate")
  WHERE "oldNumber" IS NOT NULL AND "status" NOT IN ('CANCELLED', 'WAIVED');

CREATE FUNCTION "factory_supplier_invoice_from_before"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."fromBefore" IS DISTINCT FROM OLD."fromBefore" THEN
    RAISE EXCEPTION 'payables: whether supplier invoice % was open before the first day is said once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."fromBefore" AND (NEW."source" = 'SDI' OR NEW."kind" <> 'INVOICE' OR NEW."vatTotal" <> 0 OR NEW."xmlFileId" IS NOT NULL) THEN
    RAISE EXCEPTION 'payables: supplier invoice % was open before the first day: it is what is still to pay, without VAT and without a file', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "SupplierInvoice_from_before" BEFORE INSERT OR UPDATE ON "SupplierInvoice"
  FOR EACH ROW EXECUTE FUNCTION "factory_supplier_invoice_from_before"();
