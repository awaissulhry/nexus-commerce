-- A supplier's credit note that was tied to the wrong claim is taken off it again, and what that tie closed opens again (hand-written). Three
-- functions, each whole.
--
--   factory_supplier_invoice_guard     claimId and claimSiteId of a credit note that is not voided may go back to none; never straight to another claim
--   factory_supplier_claim_guard       CLOSED -> ACCEPTED: only the close goes (status, closedAt, closeNote), for a credit, and no credit note names it
--   factory_receipt_discrepancy_guard  CLOSED -> SENT, AGREED or CREDITED: only the close goes, while an accepted claim is about it

CREATE OR REPLACE FUNCTION "factory_supplier_invoice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  said CONSTANT text[] := ARRAY['partyId', 'kind', 'docType', 'number', 'issueDate', 'receivedOn', 'sdiIdentifier', 'sdiFileName', 'currency',
    'netTotal', 'vatTotal', 'grossTotal', 'withholdingAmount', 'stampDutyAmount', 'vatSummary', 'paymentTerms', 'dueDate', 'creditOfId',
    'sdiFileId', 'sdiBodyIndex'];
  journal CONSTANT text[] := ARRAY['partyId', 'kind', 'docType', 'number', 'issueDate', 'receivedOn', 'currency', 'netTotal', 'vatTotal', 'grossTotal',
    'withholdingAmount', 'stampDutyAmount', 'vatSummary'];
  approved_moves CONSTANT text[] := ARRAY['status', 'approvedAt', 'approvedById', 'approvalNote', 'paidOn', 'paymentRef', 'internalNote', 'version', 'updatedAt',
    'claimId', 'claimSiteId'];
  -- W2b: the claim a credit note settles is named in any status but VOIDED (a PAID credit note too), and taken off again when it was wrong.
  claim_columns CONSTANT text[] := ARRAY['claimId', 'claimSiteId'];
  -- A "paid" that was wrong is taken back: only what the payment wrote goes, the approval stays.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidOn', 'paymentRef'];
  taken_back boolean := false;
  -- Which invoice an open credit note is for: a person says it (also of one the tax office's channel brought without it), and may change it.
  names boolean := false;
  credited_kind text;
  credited_currency text;
  bad uuid;
  claim_company uuid;
  delivery record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payables: supplier invoice % (number %) is kept, never deleted (a typed one is voided; an SDI one is answered by a credit note)', OLD."id", OLD."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'RECEIVED' THEN
      RAISE EXCEPTION 'payables: supplier invoice % starts RECEIVED, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."source", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."source", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'payables: the company, source and creation of supplier invoice % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    taken_back := OLD."status" = 'PAID' AND NEW."status" = 'APPROVED';
    names := OLD."kind" = 'CREDIT_NOTE' AND OLD."status" IN ('RECEIVED', 'APPROVED', 'DISPUTED');
    IF OLD."status" IN ('PAID', 'VOIDED')
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN OLD."status" = 'PAID' THEN claim_columns ELSE '{}'::text[] END || CASE WHEN taken_back THEN paid_columns ELSE '{}'::text[] END))
           IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN OLD."status" = 'PAID' THEN claim_columns ELSE '{}'::text[] END || CASE WHEN taken_back THEN paid_columns ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'payables: supplier invoice % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND (to_jsonb(NEW) - (kept || approved_moves || CASE WHEN names THEN ARRAY['creditOfId'] ELSE '{}'::text[] END))
         IS DISTINCT FROM (to_jsonb(OLD) - (kept || approved_moves || CASE WHEN names THEN ARRAY['creditOfId'] ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'payables: supplier invoice % is APPROVED; it is paid, or its approval is withdrawn before anything else changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."source" = 'SDI' THEN
      IF (SELECT jsonb_object_agg(k, to_jsonb(NEW) -> k) FROM unnest(said) AS k WHERE NOT (names AND k = 'creditOfId'))
         IS DISTINCT FROM (SELECT jsonb_object_agg(k, to_jsonb(OLD) -> k) FROM unnest(said) AS k WHERE NOT (names AND k = 'creditOfId'))
         OR (OLD."xmlFileId" IS NOT NULL AND NEW."xmlFileId" IS DISTINCT FROM OLD."xmlFileId")
         OR (OLD."pdfFileId" IS NOT NULL AND NEW."pdfFileId" IS DISTINCT FROM OLD."pdfFileId") THEN
        RAISE EXCEPTION 'payables: supplier invoice % came through SDI (%); what it says never changes and its XML and PDF are named once (the supplier''s credit note corrects it)', OLD."id", OLD."sdiIdentifier"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- Never changed for another one in one step: what the first tie closed is opened again before the next.
    IF OLD."claimId" IS NOT NULL AND NEW."claimId" IS NOT NULL AND (NEW."claimId", NEW."claimSiteId") IS DISTINCT FROM (OLD."claimId", OLD."claimSiteId") THEN
      RAISE EXCEPTION 'payables: credit note % settles claim %; the claim it settles is taken off before another is named', OLD."id", OLD."claimId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'RECEIVED' AND NEW."status" IN ('APPROVED', 'DISPUTED', 'VOIDED'))
      OR (OLD."status" = 'DISPUTED' AND NEW."status" IN ('RECEIVED', 'VOIDED'))
      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('PAID', 'RECEIVED'))
      OR taken_back) THEN
      RAISE EXCEPTION 'payables: supplier invoice % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' OR NEW."currency" !~ '^[A-Z]{3}$'
     OR NEW."netTotal" < 0 OR NEW."vatTotal" < 0 OR NEW."grossTotal" < 0 OR NEW."withholdingAmount" < 0 OR NEW."stampDutyAmount" < 0
     OR jsonb_typeof(NEW."vatSummary") <> 'array' OR (NEW."paymentTerms" IS NOT NULL AND jsonb_typeof(NEW."paymentTerms") <> 'object')
     OR NEW."docType" !~ '^TD[0-9]{2}$' THEN
    RAISE EXCEPTION 'payables: supplier invoice % has a number, an ISO currency, amounts of 0 or more, its VAT summary as a list, its payment terms as an object and a TipoDocumento TDnn when given', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'SDI') <> (NEW."sdiIdentifier" IS NOT NULL) OR btrim(NEW."sdiIdentifier") = '' OR (NEW."source" = 'SDI' AND NEW."docType" IS NULL) THEN
    RAISE EXCEPTION 'payables: supplier invoice % has its IdentificativoSdI and TipoDocumento exactly when it came through SDI', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: the claim a credit note settles (claims' credit.matched).
  IF (NEW."claimId" IS NULL) <> (NEW."claimSiteId" IS NULL) OR (NEW."claimId" IS NOT NULL AND NEW."kind" <> 'CREDIT_NOTE') THEN
    RAISE EXCEPTION 'payables: only a supplier''s credit note names the claim it settles, with the claim''s site (%)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."claimId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."claimId" IS DISTINCT FROM OLD."claimId") THEN
    SELECT c."companyId" INTO claim_company FROM "SupplierClaim" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."claimId";
    IF FOUND AND claim_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'payables: credit note % settles claim %, a claim of another company', NEW."id", NEW."claimId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b: an invoice of a file of several (a lotto): the file and its body, both or neither; SDI only; the file's
  -- IdentificativoSdI and day, a body of the file.
  IF (NEW."sdiFileId" IS NULL) <> (NEW."sdiBodyIndex" IS NULL) OR (NEW."sdiFileId" IS NOT NULL AND NEW."source" <> 'SDI') OR NEW."sdiBodyIndex" < 1 THEN
    RAISE EXCEPTION 'payables: supplier invoice % names the SDI file of several invoices it came in and its body (from 1), both or neither, only when it came through SDI', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."source" = 'SDI' AND (TG_OP = 'INSERT' OR (NEW."sdiIdentifier", NEW."sdiFileId") IS DISTINCT FROM (OLD."sdiIdentifier", OLD."sdiFileId")) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.payables.sdi', NEW."tenantId", NEW."sdiIdentifier"), 0));
    IF NEW."sdiFileId" IS NOT NULL THEN
      SELECT f."sdiIdentifier" AS sdi, f."invoiceCount" AS bodies, f."receivedOn" AS received INTO delivery
        FROM "SupplierInvoiceFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."sdiFileId";
      IF FOUND AND (delivery.sdi <> NEW."sdiIdentifier" OR NEW."sdiBodyIndex" > delivery.bodies OR delivery.received <> NEW."receivedOn") THEN
        RAISE EXCEPTION 'payables: supplier invoice % is body % of SDI file % (%, % invoices, received %): it carries the file''s IdentificativoSdI and day, as one of its bodies', NEW."id", NEW."sdiBodyIndex", NEW."sdiFileId", delivery.sdi, delivery.bodies, delivery.received
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM "SupplierInvoiceFile" f WHERE f."tenantId" = NEW."tenantId" AND f."sdiIdentifier" = NEW."sdiIdentifier") THEN
      RAISE EXCEPTION 'payables: SDI delivery % is a file of several invoices; each of them names the file and its body', NEW."sdiIdentifier"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."creditOfId" IS NOT NULL THEN
    IF NEW."kind" <> 'CREDIT_NOTE' OR NEW."creditOfId" = NEW."id" THEN
      RAISE EXCEPTION 'payables: only a supplier''s credit note names the invoice it credits (%)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' OR NEW."creditOfId" IS DISTINCT FROM OLD."creditOfId" THEN
      SELECT c."kind"::text, c."currency" INTO credited_kind, credited_currency FROM "SupplierInvoice" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."creditOfId";
      IF FOUND AND credited_kind <> 'INVOICE' THEN
        RAISE EXCEPTION 'payables: credit note % credits %, which is a credit note itself', NEW."id", NEW."creditOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF FOUND AND credited_currency <> NEW."currency" THEN
        RAISE EXCEPTION 'payables: credit note % in % credits invoice % in %; a credit note comes off an invoice of its own currency', NEW."id", NEW."currency", NEW."creditOfId", credited_currency
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" IN ('APPROVED', 'PAID')) <> (NEW."approvedAt" IS NOT NULL)
     OR (NEW."approvalNote" IS NOT NULL AND NEW."approvedAt" IS NULL) THEN
    RAISE EXCEPTION 'payables: supplier invoice % is approved (who, when) exactly from APPROVED on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedById" IS NOT NULL AND NEW."approvedById" = NEW."createdById" THEN
    RAISE EXCEPTION 'payables: supplier invoice % is approved by another person than the one who registered it (separation of duties)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."source" = 'SDI' AND NEW."status" IN ('APPROVED', 'PAID') AND NEW."xmlFileId" IS NULL THEN
    RAISE EXCEPTION 'payables: supplier invoice % came through SDI; it is approved with its XML (the legal document) named', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DISPUTED') <> (NEW."disputedAt" IS NOT NULL)
     OR (NEW."disputedAt" IS NULL) <> (NEW."disputedById" IS NULL)
     OR (NEW."disputedAt" IS NULL) <> (NEW."disputeReason" IS NULL) OR btrim(NEW."disputeReason") = ''
     OR (NEW."status" = 'PAID') <> (NEW."paidOn" IS NOT NULL)
     OR (NEW."paidOn" IS NULL) <> (NEW."paymentRef" IS NULL) OR btrim(NEW."paymentRef") = ''
     OR (NEW."status" = 'VOIDED') <> (NEW."voidedAt" IS NOT NULL)
     OR (NEW."voidedAt" IS NULL) <> (NEW."voidReason" IS NULL) OR btrim(NEW."voidReason") = '' THEN
    RAISE EXCEPTION 'payables: supplier invoice % is disputed (who, when, why) exactly while DISPUTED, paid (the bank''s date and reference) exactly when PAID, voided (when, why) exactly when VOIDED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'VOIDED' AND NEW."source" = 'SDI' THEN
    RAISE EXCEPTION 'payables: supplier invoice % came through SDI (%): it is a fiscal document, never voided; the supplier''s credit note answers it', NEW."id", NEW."sdiIdentifier"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'APPROVED' AND (TG_OP = 'INSERT' OR OLD."status" <> 'APPROVED') THEN
    IF NEW."matchStatus" NOT IN ('MATCHED', 'DIFFERENCES', 'NO_PO') THEN
      RAISE EXCEPTION 'payables: supplier invoice % is %; it is approved once it is matched (not while PENDING or WAITING_GOODS)', NEW."id", NEW."matchStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT m."id" INTO bad FROM "SupplierInvoiceMatch" m
     WHERE m."tenantId" = NEW."tenantId" AND m."invoiceId" = NEW."id" AND NOT m."withinTolerance" AND m."acceptedAt" IS NULL
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: supplier invoice % has a difference outside the tolerance (match %) that nobody accepted; accept it in words, or dispute the invoice', NEW."id", bad
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."receivedOn", format('supplier invoice %s (number %s)', NEW."id", NEW."number"));
  ELSIF (SELECT jsonb_object_agg(k, to_jsonb(NEW) -> k) FROM unnest(journal) AS k) IS DISTINCT FROM (SELECT jsonb_object_agg(k, to_jsonb(OLD) -> k) FROM unnest(journal) AS k) THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", OLD."receivedOn", format('supplier invoice %s (number %s)', OLD."id", OLD."number"));
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."receivedOn", format('supplier invoice %s (number %s)', NEW."id", NEW."number"));
  END IF;
  IF NEW."paidOn" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."paidOn" IS NULL) THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."paidOn", format('the payment of supplier invoice %s (number %s)', NEW."id", NEW."number"));
  END IF;
  IF taken_back THEN
    PERFORM "factory_period_refuse_locked"(OLD."tenantId", OLD."companyId", OLD."paidOn", format('taking back the payment of supplier invoice %s (number %s)', OLD."id", OLD."number"));
    IF EXISTS (SELECT 1 FROM "BankMatch" b WHERE b."tenantId" = OLD."tenantId" AND b."supplierInvoiceId" = OLD."id" AND b."acceptedAt" IS NOT NULL AND b."reversedAt" IS NULL) THEN
      RAISE EXCEPTION 'payables: the bank says supplier invoice % (number %) is paid; the bank line is taken back first', OLD."id", OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_supplier_claim_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- The credit note that closed it was not for it: the claim is accepted again, and only what the close wrote goes.
  opened_again boolean := false;
  free CONSTANT text[] := ARRAY['tenantId', 'siteId', 'partyId', 'internalNote', 'version', 'updatedAt'];
  close_columns CONSTANT text[] := ARRAY['status', 'closedAt', 'closeNote'];
  receipt_supplier uuid;
  receipt_order uuid;
  order_party uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supply: claim % is cancelled or closed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'supply: claim % starts as DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'supply: the company, number and creation of claim % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    opened_again := OLD."status" = 'CLOSED' AND NEW."status" = 'ACCEPTED';
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'CANCELLED'))
                OR (OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'REJECTED', 'CLOSED'))
                OR (OLD."status" = 'ACCEPTED' AND NEW."status" = 'CLOSED')
                OR (OLD."status" = 'REJECTED' AND NEW."status" IN ('SENT', 'CLOSED'))
                OR opened_again) THEN
      RAISE EXCEPTION 'supply: claim % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT'
       AND (NEW."kind", NEW."goodsReceiptId", NEW."purchaseOrderId", NEW."foundAt", NEW."reason", NEW."currency")
           IS DISTINCT FROM (OLD."kind", OLD."goodsReceiptId", OLD."purchaseOrderId", OLD."foundAt", OLD."reason", OLD."currency") THEN
      RAISE EXCEPTION 'supply: claim % is %; what it is about is fixed once it is sent', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CLOSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (free || CASE WHEN opened_again THEN close_columns ELSE '{}'::text[] END))
           IS DISTINCT FROM (to_jsonb(OLD) - (free || CASE WHEN opened_again THEN close_columns ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'supply: claim % is %; only its internal note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF opened_again AND (NEW."remedy" IS DISTINCT FROM 'CREDIT' OR NEW."closeNote" IS NOT NULL
       OR EXISTS (SELECT 1 FROM "SupplierInvoice" i WHERE i."tenantId" = OLD."tenantId" AND i."claimId" = OLD."id" AND i."status" <> 'VOIDED')) THEN
      RAISE EXCEPTION 'supply: claim % opens again only as a claim for a credit that no credit note settles any more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."sentAt", NEW."sentById") IS DISTINCT FROM (OLD."sentAt", OLD."sentById") AND NOT (NEW."status" = 'SENT' AND OLD."status" <> 'SENT') THEN
      RAISE EXCEPTION 'supply: claim % records its send in a move to SENT', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."supplierAnswer", NEW."answeredAt") IS DISTINCT FROM (OLD."supplierAnswer", OLD."answeredAt")
       AND NOT (OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'REJECTED')) THEN
      RAISE EXCEPTION 'supply: claim % records the supplier''s answer in the move to ACCEPTED or REJECTED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR (NEW."goodsReceiptId", NEW."purchaseOrderId", NEW."partyId") IS DISTINCT FROM (OLD."goodsReceiptId", OLD."purchaseOrderId", OLD."partyId") THEN
    IF NEW."goodsReceiptId" IS NOT NULL THEN
      SELECT r."supplierId", r."purchaseOrderId" INTO receipt_supplier, receipt_order
        FROM "GoodsReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."goodsReceiptId";
      IF FOUND AND (receipt_supplier <> NEW."partyId" OR (NEW."purchaseOrderId" IS NOT NULL AND receipt_order IS DISTINCT FROM NEW."purchaseOrderId")) THEN
        RAISE EXCEPTION 'supply: claim % names a goods receipt of its supplier (and of its purchase order)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."purchaseOrderId" IS NOT NULL THEN
      SELECT o."partyId" INTO order_party FROM "PurchaseOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."purchaseOrderId";
      IF FOUND AND order_party <> NEW."partyId" THEN
        RAISE EXCEPTION 'supply: claim % names a purchase order of its supplier', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF btrim(NEW."reason") = '' OR NEW."expectedCreditAmount" < 0 OR NEW."currency" !~ '^[A-Z]{3}$'
     OR (NEW."status" NOT IN ('DRAFT', 'CANCELLED') AND NEW."remedy" IS NULL)
     OR (NEW."status" IN ('SENT', 'ACCEPTED', 'REJECTED', 'CLOSED')) <> (NEW."sentAt" IS NOT NULL)
     OR (NEW."sentAt" IS NULL AND NEW."sentById" IS NOT NULL)
     OR (NEW."status" IN ('ACCEPTED', 'REJECTED') AND NEW."answeredAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND (NEW."answeredAt" IS NOT NULL OR NEW."supplierAnswer" IS NOT NULL))
     OR (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED' AND btrim(coalesce(NEW."cancelReason", '')) = '') THEN
    RAISE EXCEPTION 'supply: claim % is % with the wrong fields (a reason; a remedy from SENT on; sent from SENT on; answered when ACCEPTED or REJECTED; closed or cancelled with its time and reason; no negative credit)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_receipt_discrepancy_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- The claim that closed it is open again (its credit note was for something else): it stands where it stood before.
  opened_again boolean := false;
  free CONSTANT text[] := ARRAY['tenantId', 'siteId', 'version', 'updatedAt'];
  close_columns CONSTANT text[] := ARRAY['status', 'closedAt', 'resolutionNote'];
  receipt_state text;
  receipt_supplier uuid;
  line_receipt uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'inventory: discrepancy % is %; only an OPEN one (never sent) is removed', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'inventory: discrepancy % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT r."status"::text, r."supplierId" INTO receipt_state, receipt_supplier
      FROM "GoodsReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."receiptId";
    IF FOUND AND (receipt_state NOT IN ('OPEN', 'POSTED') OR receipt_supplier <> NEW."supplierId") THEN
      RAISE EXCEPTION 'inventory: discrepancy % is recorded on an OPEN or POSTED goods receipt (this one is %), naming its supplier', NEW."id", receipt_state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."receiptId", NEW."supplierId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."receiptId", OLD."supplierId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'inventory: the receipt, supplier and creation of discrepancy % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    opened_again := OLD."status" = 'CLOSED' AND NEW."status" IN ('SENT', 'AGREED', 'CREDITED');
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('SENT', 'CLOSED'))
                OR (OLD."status" = 'SENT' AND NEW."status" IN ('AGREED', 'CLOSED'))
                OR (OLD."status" = 'AGREED' AND NEW."status" IN ('CREDITED', 'CLOSED'))
                OR (OLD."status" = 'CREDITED' AND NEW."status" = 'CLOSED')
                OR opened_again) THEN
      RAISE EXCEPTION 'inventory: discrepancy % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CLOSED'
       AND (to_jsonb(NEW) - (free || CASE WHEN opened_again THEN close_columns ELSE '{}'::text[] END))
           IS DISTINCT FROM (to_jsonb(OLD) - (free || CASE WHEN opened_again THEN close_columns ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'inventory: discrepancy % is CLOSED; it changes no more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF opened_again AND NOT EXISTS (
         SELECT 1 FROM "SupplierClaimLine" l JOIN "SupplierClaim" c ON c."tenantId" = l."tenantId" AND c."id" = l."claimId"
          WHERE l."tenantId" = OLD."tenantId" AND l."discrepancyId" = OLD."id" AND c."status" = 'ACCEPTED') THEN
      RAISE EXCEPTION 'inventory: discrepancy % opens again only with the accepted claim that is about it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN'
       AND (NEW."seq", NEW."receiptLineId", NEW."kind", NEW."quantity", NEW."uom", NEW."note")
           IS DISTINCT FROM (OLD."seq", OLD."receiptLineId", OLD."kind", OLD."quantity", OLD."uom", OLD."note") THEN
      RAISE EXCEPTION 'inventory: discrepancy % is %; what was found changes only while it is OPEN', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."sentAt", NEW."sentById") IS DISTINCT FROM (OLD."sentAt", OLD."sentById") AND NOT (OLD."status" = 'OPEN' AND NEW."status" = 'SENT') THEN
      RAISE EXCEPTION 'inventory: discrepancy % records its report to the supplier in the move to SENT', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."receiptLineId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."receiptLineId" IS DISTINCT FROM OLD."receiptLineId") THEN
    SELECT l."receiptId" INTO line_receipt FROM "GoodsReceiptLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."receiptLineId";
    IF FOUND AND line_receipt <> NEW."receiptId" THEN
      RAISE EXCEPTION 'inventory: discrepancy % names a line of its own goods receipt', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."quantity" IS NULL) <> (NEW."uom" IS NULL) OR NEW."quantity" <= 0
     OR (NEW."status" IN ('SENT', 'AGREED', 'CREDITED') AND NEW."sentAt" IS NULL) OR (NEW."status" = 'OPEN' AND NEW."sentAt" IS NOT NULL)
     OR (NEW."sentAt" IS NULL AND NEW."sentById" IS NOT NULL)
     OR (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: discrepancy % is % with a quantity above 0 and its unit (or neither), sent from SENT on and closed exactly when CLOSED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
