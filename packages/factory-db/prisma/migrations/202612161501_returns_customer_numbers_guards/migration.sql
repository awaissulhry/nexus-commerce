-- Written by hand (Prisma does not model triggers), after the generated 202612161500_returns_customer_numbers_schema and before
-- the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).

-- The brand wall (Owner rule 2026-11-16: "one brand must not be able to see anything related to any other brand"), the last two
-- gaps. ADDITIVE: three nullable columns; one earlier function is redefined to allow one more pair (GeneratedDocument, below).
--
--   ReturnAuthorisation, Complaint   customerSeq, "Your return 7", "Your complaint 3": each customer's own running number, given by
--                                    the database as Inquiry's and Quote's are (factory_customer_seq_give of
--                                    202611170111_sales_customer_numbers_th_guards, unchanged: 1, 2, 3 … per tenant, company and
--                                    customer, whoever makes the row — portal, claim link or office; never changed). So no customer
--                                    reads from the shared RETURN and COMPLAINT series how many returns and complaints the others
--                                    have. The rows made before are numbered here once, per customer in the order they were made
--                                    (createdAt, then id), with the tables' own guards off for that one statement each.
--   User.askedEmail                  the address a brand's admin asked to invite while somebody else holds it (the office or another
--                                    organisation). The row is a person who can never sign in: a partner person, INVITED or
--                                    DEACTIVATED, whose e-mail is a placeholder under "held.invalid" (a name that never resolves).
--                                    Held here for every login: such a row never becomes ACTIVE or SUSPENDED.
--   GeneratedDocument                an EIGHT_D is a Capa's or a Complaint's: the customer's own edition of an 8D, with the customer's
--                                    own numbers on it, is a paper of their complaint (its bytes are not the CAPA's report's, so it is
--                                    no StoredFile copy of it).
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.

ALTER TABLE "ReturnAuthorisation" DISABLE TRIGGER USER;
UPDATE "ReturnAuthorisation" t SET "customerSeq" = n.seq
  FROM (SELECT "id", row_number() OVER (PARTITION BY "tenantId", "companyId", "partyId" ORDER BY "createdAt", "id") AS seq FROM "ReturnAuthorisation") n
 WHERE t."id" = n."id";
ALTER TABLE "ReturnAuthorisation" ENABLE TRIGGER USER;

ALTER TABLE "Complaint" DISABLE TRIGGER USER;
UPDATE "Complaint" t SET "customerSeq" = n.seq
  FROM (SELECT "id", row_number() OVER (PARTITION BY "tenantId", "companyId", "partyId" ORDER BY "createdAt", "id") AS seq FROM "Complaint") n
 WHERE t."id" = n."id";
ALTER TABLE "Complaint" ENABLE TRIGGER USER;

CREATE TRIGGER "ReturnAuthorisation_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "ReturnAuthorisation"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_seq_give"();
CREATE TRIGGER "Complaint_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "Complaint"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_seq_give"();

CREATE FUNCTION "factory_user_asked_email_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."askedEmail" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."audience" <> 'PARTNER' OR NEW."status"::text NOT IN ('INVITED', 'DEACTIVATED') OR NEW."email" NOT LIKE '%@held.invalid' THEN
    RAISE EXCEPTION 'portal: person % was asked for at an address that is not free: they wait (INVITED or DEACTIVATED, with no address of their own) and never sign in', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "User_asked_email_guard" BEFORE INSERT OR UPDATE OF "askedEmail", "email", "status", "audience" ON "User"
  FOR EACH ROW EXECUTE FUNCTION "factory_user_asked_email_guard"();

-- REDEFINES factory_generated_document_check (202611140703_delivery_customs_w2b_guards, the last to redefine it), its whole body:
-- an EIGHT_D of a Complaint. The trigger stays.
CREATE OR REPLACE FUNCTION "factory_generated_document_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_company uuid;
  record_site uuid;
  record_kind text;
  file record;
BEGIN
  IF NEW."version" < 1 OR NEW."fingerprint" !~ '^[0-9a-f]{64}$' OR NEW."language" !~ '^[a-z]{2}$'
     OR btrim(coalesce(NEW."layout", 'x')) = '' OR btrim(coalesce(NEW."number", 'x')) = '' THEN
    RAISE EXCEPTION 'documents: generated document % has a version from 1, a SHA-256 fingerprint (lower-case hex), its two-letter language and, when given, a layout and a number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((NEW."kind" = 'PACKING_LIST' AND NEW."recordType" = 'Shipment')
          OR (NEW."kind" = 'CLAIM_LETTER' AND NEW."recordType" = 'SupplierClaim')
          OR (NEW."kind" = 'JOB_SHEET' AND NEW."recordType" IN ('SubcontractOrder', 'MaintenanceJob'))
          OR (NEW."kind" = 'RMA_SHEET' AND NEW."recordType" = 'ReturnAuthorisation')
          OR (NEW."kind" = 'INSPECTION_REPORT' AND NEW."recordType" IN ('Inspection', 'IncomingInspection'))
          OR (NEW."kind" = 'CERTIFICATE_OF_CONFORMITY' AND NEW."recordType" = 'Shipment')
          OR (NEW."kind" = 'NCR_REPORT' AND NEW."recordType" = 'Nonconformance')
          OR (NEW."kind" = 'EIGHT_D' AND NEW."recordType" IN ('Capa', 'Complaint'))
          OR (NEW."kind" = 'COMPLAINT_ANSWER' AND NEW."recordType" = 'Complaint')
          OR (NEW."kind" = 'CHECK_REPORT' AND NEW."recordType" = 'MachineCheckResult')
          OR (NEW."kind" = 'DVR_FROZEN' AND NEW."recordType" = 'RiskAssessmentVersion')
          OR (NEW."kind" = 'PPE_RECEIPT' AND NEW."recordType" = 'PpeIssue')
          OR (NEW."kind" = 'COMPLIANCE_PACK' AND NEW."recordType" = 'Shipment')
          OR (NEW."kind" = 'EVIDENCE_PACK' AND NEW."recordType" = 'EvidencePack')
          OR (NEW."kind" = 'TECH_PACK' AND NEW."recordType" = 'StyleRevision')
          OR (NEW."kind" = 'USER_INFORMATION' AND NEW."recordType" = 'ComplianceDocument')
          OR (NEW."kind" = 'ORDER_CONFIRMATION' AND NEW."recordType" = 'SalesOrder')
          OR (NEW."kind" = 'MTM_WORKSHEET' AND NEW."recordType" = 'MeasurementProfile')
          OR (NEW."kind" = 'PRICE_LIST' AND NEW."recordType" = 'PriceListVersion')
          OR (NEW."kind" = 'PROFORMA' AND NEW."recordType" IN ('Shipment', 'SampleShipment', 'DepositRequest'))
          OR (NEW."kind" = 'MANIFEST' AND NEW."recordType" = 'DispatchManifest')
          OR (NEW."kind" IN ('SHIPPING_MARKS', 'SHIPMENT_PACK') AND NEW."recordType" = 'Shipment')
          OR (NEW."kind" IN ('COMMERCIAL_INVOICE', 'CN22', 'CN23') AND NEW."recordType" = 'Shipment')) THEN
    RAISE EXCEPTION 'documents: generated document % is a % of a %; a packing list is a Shipment''s, a claim letter a SupplierClaim''s, a job sheet a SubcontractOrder''s or a MaintenanceJob''s, an RMA sheet a ReturnAuthorisation''s, a certificate of conformity a Shipment''s, an inspection report an Inspection''s or an IncomingInspection''s, an NCR report a Nonconformance''s, an 8D a Capa''s or a Complaint''s, an answer letter a Complaint''s, a check report a MachineCheckResult''s, a frozen risk assessment a RiskAssessmentVersion''s, a PPE receipt a PpeIssue''s, a compliance pack a Shipment''s, an evidence pack an EvidencePack''s, a tech pack a StyleRevision''s, a user information leaflet a ComplianceDocument''s, an order confirmation a SalesOrder''s, a made-to-measure worksheet a MeasurementProfile''s, a price list a PriceListVersion''s, a proforma a Shipment''s, a SampleShipment''s or a DepositRequest''s, a day sheet a DispatchManifest''s, carton marks, a shipment pack, a commercial invoice, a CN22 and a CN23 a Shipment''s', NEW."id", NEW."kind", NEW."recordType"
      USING ERRCODE = 'check_violation';
  END IF;
  CASE NEW."recordType"
    -- W2b-6 wave 48/57 (B-W2b-367): a day sheet is of its manifest's company and site; a sample shipment's proforma of its
    -- round's company and a deposit request's of the request's company, neither with a site.
    WHEN 'DispatchManifest' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "DispatchManifest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'SampleShipment' THEN
      SELECT o."companyId", NULL::uuid INTO record_company, record_site
        FROM "SampleShipment" r JOIN "SampleRound" o ON o."tenantId" = r."tenantId" AND o."id" = r."roundId"
       WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'DepositRequest' THEN
      SELECT r."companyId", NULL::uuid INTO record_company, record_site FROM "DepositRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- W2b-6 wave 45/57 (B-W2b-363): a price list is of its version's list's company, or of any company of the tenant for a
    -- tenant-wide list (the company whose papers it is); a price list has no site.
    WHEN 'PriceListVersion' THEN
      SELECT coalesce(l."companyId", NEW."companyId"), NULL::uuid INTO record_company, record_site
        FROM "PriceListVersion" r JOIN "PriceList" l ON l."tenantId" = r."tenantId" AND l."id" = r."listId"
       WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- W2b-5 wave 44/44 (B-W2b-297): a made-to-measure worksheet is of a profile, which has no company (a rider's profile is
    -- the party's, tenant-wide): the document is of the company whose papers it is, any company of the tenant; no site.
    WHEN 'MeasurementProfile' THEN
      SELECT NEW."companyId", NULL::uuid INTO record_company, record_site FROM "MeasurementProfile" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- W2b-5 wave 39/44 (B-W2b-281): an order confirmation is of its order's company; an order has no site.
    WHEN 'SalesOrder' THEN
      SELECT r."companyId", NULL::uuid INTO record_company, record_site FROM "SalesOrder" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- W2b-4 wave 32/33 (B-W2b-218): an evidence pack is of its company; a tech pack of its revision's style's company and a
    -- leaflet of its document's company, either for any company of the tenant when the style or document is tenant-wide; the
    -- leaflet's document is user information. None of them has a site.
    WHEN 'EvidencePack' THEN
      SELECT r."companyId", NULL::uuid INTO record_company, record_site FROM "EvidencePack" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'StyleRevision' THEN
      SELECT coalesce(s."companyId", NEW."companyId"), NULL::uuid INTO record_company, record_site
        FROM "StyleRevision" r JOIN "Style" s ON s."tenantId" = r."tenantId" AND s."id" = r."styleId"
       WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'ComplianceDocument' THEN
      SELECT coalesce(r."companyId", NEW."companyId"), NULL::uuid, r."kind"::text INTO record_company, record_site, record_kind
        FROM "ComplianceDocument" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
      IF FOUND AND record_kind <> 'USER_INFORMATION' THEN
        RAISE EXCEPTION 'documents: generated document % is a user information leaflet of a ComplianceDocument of kind USER_INFORMATION (this one is %)', NEW."id", record_kind
          USING ERRCODE = 'check_violation';
      END IF;
    -- W2b wave 15/16 (B-W2b-87): a frozen risk assessment is of its version's company and site, a PPE receipt of its issue's.
    WHEN 'RiskAssessmentVersion' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "RiskAssessmentVersion" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'PpeIssue' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "PpeIssue" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- W2b wave 14/16 (B-W2b-86): a check report is of its result's company and site.
    WHEN 'MachineCheckResult' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "MachineCheckResult" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    -- A record of the whole company has no site, and neither has its document.
    WHEN 'Capa' THEN
      SELECT r."companyId", NULL::uuid INTO record_company, record_site FROM "Capa" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'Complaint' THEN
      SELECT r."companyId", NULL::uuid INTO record_company, record_site FROM "Complaint" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'Inspection' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "Inspection" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'IncomingInspection' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "IncomingInspection" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'Nonconformance' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "Nonconformance" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'Shipment' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "Shipment" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'SupplierClaim' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "SupplierClaim" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'SubcontractOrder' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "SubcontractOrder" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    WHEN 'MaintenanceJob' THEN
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "MaintenanceJob" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    ELSE
      SELECT r."companyId", r."siteId" INTO record_company, record_site FROM "ReturnAuthorisation" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
  END CASE;
  IF FOUND AND (record_company, record_site) IS DISTINCT FROM (NEW."companyId", NEW."siteId") THEN
    RAISE EXCEPTION 'documents: generated document % is of the company and site of its % %', NEW."id", NEW."recordType", NEW."recordId"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT f."recordType", f."recordId", f."companyId" INTO file FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
  IF FOUND AND (file."recordType", file."recordId", file."companyId") IS DISTINCT FROM (NEW."recordType", NEW."recordId", NEW."companyId") THEN
    RAISE EXCEPTION 'documents: the file of generated document % is a file of its own record (% %) and company', NEW."id", NEW."recordType", NEW."recordId"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-6 wave 48/57 (B-W2b-367; LOG-058): a proforma carries the number its record took from the company's PROFORMA series
  -- (the record's NumberAllocation of kind PROFORMA, as printed); its later versions keep it.
  IF NEW."kind" = 'PROFORMA'
     AND NOT EXISTS (SELECT 1 FROM "NumberAllocation" a
                      WHERE a."tenantId" = NEW."tenantId" AND a."recordType" = NEW."recordType" AND a."recordId" = NEW."recordId"
                        AND a."kind" = 'PROFORMA' AND a."companyId" = NEW."companyId" AND a."formatted" = NEW."number") THEN
    RAISE EXCEPTION 'documents: proforma % carries the number its % % took from the company''s PROFORMA series, not %', NEW."id", NEW."recordType", NEW."recordId", coalesce(NEW."number", 'none')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
