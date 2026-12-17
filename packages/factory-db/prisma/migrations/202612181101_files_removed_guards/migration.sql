-- s3-files (owner round 2026-12-17, Session 3 PR 1 "Files like Gmail", wishes N11 + N31; Owner D2 = A), hand-written, after the
-- generated schema folder …_files_removed_schema (FileStatus REMOVED: a new enum value is used only after the step that adds it).
--
-- A person takes a file out of an order's files (REMOVED: the bytes stay, it can be put back) instead of deleting it. Here:
--   factory_stored_file_guard                 REDEFINED (…_customer_page_guards, its newest body), word for word but for the lines
--                                             marked s3-files: AVAILABLE → REMOVED, REMOVED → AVAILABLE (put back) and REMOVED →
--                                             DELETED (only the API's system purges ask it: privacy erasure, dated retention and
--                                             expiry purges; the hold / retention check refuses it as every delete); a removed file
--                                             keeps its availableAt; while removed it is never shared more widely.
--   the six link functions an order file reaches, each REDEFINED from its newest body, word for word but for the marked line: a
--   REMOVED file is refused where a DELETED one is (only when the link is set or changed, so a link to a file removed later stays):
--     factory_order_brand_price_guard          (…_customer_page_guards)               the customer's price row's source PO
--     factory_file_ask_guard                   (…_order_files_guards)                 the files that answer an ask
--     factory_order_picture_check              (…_order_workflow_guards)              the order's (and a request's) picture
--     factory_shipment_warehouse_leg_guard     (…_order_workflow_guards)              the customer's label of a warehouse leg
--     factory_scan_code_placement_guard        (…_order_structures_guards)            the design page a scan code is placed on
--     factory_measurement_page_placement_guard (…_owr_s3_measurement_placement_guards) the measurement sheet placed on a page
-- No trigger is recreated; no table, grant or policy changes.

-- =====================================================================================================================
-- StoredFile (files.prisma): REDEFINES factory_stored_file_guard (…_customer_page_guards, its newest).
CREATE OR REPLACE FUNCTION "factory_stored_file_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- What a superseded version may still change (everything else stays as it was when it was superseded).
  superseded_moves CONSTANT text[] := ARRAY['status', 'availableAt', 'deletedAt', 'quarantineReason', 'visibility', 'floorSiteId', 'partyId',
                                            'retainUntil', 'deleteAfter', 'legalHold', 'scanStatus', 'scannedAt', 'scanEngine', 'scanFinding',
                                            'thumbnailKey', 'exifStrippedAt', 'version', 'updatedAt',
                                            -- B-CP-005: the price lock reaches every version of a series.
                                            'priced'];
  root uuid;
  first_series uuid;
  first_company uuid;
  first_record_type text;
  first_record uuid;
  first_kind text;
  next_number integer;
  source_sha256 text;
  source_size integer;
  source_type text;
  source_status text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'files: TRUNCATE on "%" is refused', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'files: file % is never deleted; it keeps its row in status DELETED', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."visibility" IS NULL OR NOT ('OFFICE' = ANY (NEW."visibility")) THEN
    RAISE EXCEPTION 'files: file % must be visible to the office', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF ('FLOOR' = ANY (NEW."visibility")) <> (NEW."floorSiteId" IS NOT NULL) THEN
    RAISE EXCEPTION 'files: file % names a floor site exactly when it is shared with the floor', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."floorSiteId" IS NOT NULL AND NEW."companyId" IS NULL THEN
    RAISE EXCEPTION 'files: file % is shared with a floor, so it belongs to that site''s company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF ('PARTNER' = ANY (NEW."visibility") OR 'LINK' = ANY (NEW."visibility")) <> (NEW."partyId" IS NOT NULL) THEN
    RAISE EXCEPTION 'files: file % names a party exactly when it is shared with a portal or a link', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'FISCAL_ARCHIVE') <> (NEW."storageKey" LIKE 'legal/%') THEN
    RAISE EXCEPTION 'files: file % is in the legal store exactly when it is a fiscal archive file', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'FISCAL_ARCHIVE' AND NEW."retainUntil" IS NULL THEN
    RAISE EXCEPTION 'files: fiscal archive file % needs its retention date', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sizeBytes" < 1 THEN
    RAISE EXCEPTION 'files: file % has no content', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'AVAILABLE' AND NEW."availableAt" IS NULL)
     OR (NEW."status" = 'QUARANTINED' AND NEW."quarantineReason" IS NULL)
     OR ((NEW."status" = 'DELETED') <> (NEW."deletedAt" IS NOT NULL))
     -- s3-files (N11): a removed file was available (it keeps its time; it can be put back).
     OR (NEW."status" = 'REMOVED' AND NEW."availableAt" IS NULL) THEN
    RAISE EXCEPTION 'files: file % is % without its time or reason', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."scanStatus" IN ('CLEAN', 'INFECTED', 'FAILED')) <> (NEW."scannedAt" IS NOT NULL)
     OR (NEW."scanStatus" IN ('CLEAN', 'INFECTED', 'FAILED')) <> (NEW."scanEngine" IS NOT NULL AND btrim(NEW."scanEngine") <> '')
     OR (NEW."scanStatus" IN ('INFECTED', 'FAILED')) <> (NEW."scanFinding" IS NOT NULL AND btrim(NEW."scanFinding") <> '') THEN
    RAISE EXCEPTION 'files: the scan of file % (%) has its time and scanner exactly with a verdict, and says what it found exactly when INFECTED or FAILED', NEW."id", NEW."scanStatus"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'AVAILABLE' AND NEW."scanStatus" = 'INFECTED' THEN
    RAISE EXCEPTION 'files: file % is infected; it is never available', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b wave 18/22: versions, copies, expiry, thumbnails.
  IF NEW."versionNo" < 1 OR (NEW."seriesId" IS NULL) <> (NEW."versionNo" = 1) OR NEW."seriesId" = NEW."id" THEN
    RAISE EXCEPTION 'files: file % is version %; a first version (1) names no series, a later one (2 and on) names its series'' first version, never itself', NEW."id", NEW."versionNo"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sourceFileId" = NEW."id" THEN
    RAISE EXCEPTION 'files: file % is not a copy of itself', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."expiryRemindedAt" IS NOT NULL AND NEW."expiresOn" IS NULL THEN
    RAISE EXCEPTION 'files: file % has an expiry reminder but no expiry date', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."thumbnailKey" IS NULL) <> (NEW."exifStrippedAt" IS NULL)
     OR (NEW."thumbnailKey" IS NOT NULL AND (btrim(NEW."thumbnailKey") = '' OR NEW."thumbnailKey" = NEW."storageKey" OR NEW."thumbnailKey" LIKE 'legal/%')) THEN
    RAISE EXCEPTION 'files: the thumbnail of file % is a second object of its own (not blank, not the file''s key, never in the legal store), made with the EXIF and location data stripped (both or neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('PENDING_UPLOAD', 'AVAILABLE') THEN
      RAISE EXCEPTION 'files: a new file is PENDING_UPLOAD or AVAILABLE, not %', NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."scanStatus" <> 'NOT_SCANNED' THEN
      RAISE EXCEPTION 'files: a new file is NOT_SCANNED (its scan starts when the upload is confirmed), not %', NEW."scanStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."supersededAt" IS NOT NULL OR NEW."expiryRemindedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'files: a new file % is neither superseded nor reminded of its expiry yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."thumbnailKey" IS NOT NULL AND NEW."status" <> 'AVAILABLE' THEN
      RAISE EXCEPTION 'files: a new file % has a thumbnail only when it is born AVAILABLE (a document the system made)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF "factory_quality_plant_in_scope"(NEW."tenantId", NULL) IS TRUE THEN
      IF NEW."seriesId" IS NOT NULL THEN
        SELECT f."seriesId", f."companyId", f."recordType", f."recordId", f."kind"::text
          INTO first_series, first_company, first_record_type, first_record, first_kind
          FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."seriesId";
        IF NOT FOUND OR first_series IS NOT NULL THEN
          RAISE EXCEPTION 'files: version % of file % names a series by its first version, which is not there', NEW."versionNo", NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF (first_company, first_record_type, first_record, first_kind) IS DISTINCT FROM (NEW."companyId", NEW."recordType", NEW."recordId", NEW."kind"::text) THEN
          RAISE EXCEPTION 'files: a version (file %) is of its first version''s record, company and kind', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF first_kind = 'FISCAL_ARCHIVE' THEN
          RAISE EXCEPTION 'files: a fiscal archive file has no later version (file %); a correction is a new document', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM "StoredFile" v
                    WHERE v."tenantId" = NEW."tenantId" AND (v."id" = NEW."seriesId" OR v."seriesId" = NEW."seriesId") AND v."status" = 'PENDING_UPLOAD') THEN
          RAISE EXCEPTION 'files: a new version (file %) waits until the upload of the series'' earlier version is confirmed or given up', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        SELECT max(v."versionNo") + 1 INTO next_number FROM "StoredFile" v
         WHERE v."tenantId" = NEW."tenantId" AND (v."id" = NEW."seriesId" OR v."seriesId" = NEW."seriesId");
        IF NEW."versionNo" <> next_number THEN
          RAISE EXCEPTION 'files: the next version of the series is %, not % (file %)', next_number, NEW."versionNo", NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW."sourceFileId" IS NOT NULL THEN
        SELECT s."sha256", s."sizeBytes", s."contentType", s."status"::text INTO source_sha256, source_size, source_type, source_status
          FROM "StoredFile" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."sourceFileId";
        IF NOT FOUND OR source_status <> 'AVAILABLE' THEN
          RAISE EXCEPTION 'files: copy % names a source that is not an available file', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF (source_sha256, source_size, source_type) IS DISTINCT FROM (NEW."sha256", NEW."sizeBytes", NEW."contentType") THEN
          RAISE EXCEPTION 'files: copy % has its source''s bytes (the same SHA-256, size and type)', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."companyId", NEW."recordType", NEW."recordId", NEW."kind", NEW."originalName", NEW."contentType",
      NEW."sizeBytes", NEW."sha256", NEW."storeAccountId", NEW."storageKey", NEW."createdAt", NEW."createdById",
      NEW."seriesId", NEW."versionNo", NEW."sourceFileId")
     IS DISTINCT FROM
     (OLD."id", OLD."companyId", OLD."recordType", OLD."recordId", OLD."kind", OLD."originalName", OLD."contentType",
      OLD."sizeBytes", OLD."sha256", OLD."storeAccountId", OLD."storageKey", OLD."createdAt", OLD."createdById",
      OLD."seriesId", OLD."versionNo", OLD."sourceFileId") THEN
    RAISE EXCEPTION 'files: the content of file % never changes; a new version is a new file', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'DELETED'
     AND (NEW."status", NEW."visibility", NEW."floorSiteId", NEW."partyId", NEW."retainUntil", NEW."legalHold",
          NEW."quarantineReason", NEW."availableAt", NEW."deletedAt", NEW."scanStatus", NEW."scannedAt", NEW."scanEngine", NEW."scanFinding",
          NEW."supersededAt", NEW."expiresOn", NEW."expiryRemindedAt", NEW."thumbnailKey", NEW."exifStrippedAt")
         IS DISTINCT FROM
         (OLD."status", OLD."visibility", OLD."floorSiteId", OLD."partyId", OLD."retainUntil", OLD."legalHold",
          OLD."quarantineReason", OLD."availableAt", OLD."deletedAt", OLD."scanStatus", OLD."scannedAt", OLD."scanEngine", OLD."scanFinding",
          OLD."supersededAt", OLD."expiresOn", OLD."expiryRemindedAt", OLD."thumbnailKey", OLD."exifStrippedAt") THEN
    RAISE EXCEPTION 'files: file % is deleted; it changes no more', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."scanStatus" <> OLD."scanStatus"
     AND NOT ((OLD."scanStatus" = 'NOT_SCANNED' AND NEW."scanStatus" = 'PENDING')
              OR (OLD."scanStatus" = 'PENDING' AND NEW."scanStatus" IN ('CLEAN', 'INFECTED', 'FAILED'))
              OR (OLD."scanStatus" IN ('CLEAN', 'FAILED') AND NEW."scanStatus" = 'PENDING')) THEN
    RAISE EXCEPTION 'files: the scan of file % cannot move from % to %', OLD."id", OLD."scanStatus", NEW."scanStatus"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" <> OLD."status"
     AND NOT ((OLD."status" = 'PENDING_UPLOAD' AND NEW."status" IN ('AVAILABLE', 'QUARANTINED', 'DELETED'))
              OR (OLD."status" IN ('AVAILABLE', 'QUARANTINED') AND NEW."status" = 'DELETED')
              -- s3-files (N11): taken out of a record's files (the bytes stay) and put back; a removed file is deleted only by a
              -- system purge (the API's file machine refuses every person's delete of it; the hold check below still holds).
              OR (OLD."status" = 'AVAILABLE' AND NEW."status" = 'REMOVED')
              OR (OLD."status" = 'REMOVED' AND NEW."status" IN ('AVAILABLE', 'DELETED'))
              OR (OLD."status" = 'QUARANTINED' AND NEW."status" = 'AVAILABLE' AND OLD."quarantineReason" = 'scan_pending'
                  AND OLD."scanStatus" = 'PENDING' AND NEW."scanStatus" = 'CLEAN')
              OR (OLD."status" = 'AVAILABLE' AND NEW."status" = 'QUARANTINED' AND NEW."scanStatus" = 'INFECTED')) THEN
    RAISE EXCEPTION 'files: file % cannot move from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- s3-files (N11): while removed, a file is never shared more widely (no new audience, floor or party): put it back first.
  IF OLD."status" = 'REMOVED' AND NEW."status" = 'REMOVED'
     AND (NOT (NEW."visibility" <@ OLD."visibility")
          OR (NEW."floorSiteId" IS NOT NULL AND NEW."floorSiteId" IS DISTINCT FROM OLD."floorSiteId")
          OR (NEW."partyId" IS NOT NULL AND NEW."partyId" IS DISTINCT FROM OLD."partyId")) THEN
    RAISE EXCEPTION 'files: file % is removed: it is never shared more widely (no new audience, floor or party) until it is put back', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" = 'AVAILABLE' AND OLD."status" <> 'AVAILABLE' AND NEW."scanStatus" NOT IN ('NOT_SCANNED', 'CLEAN') THEN
    RAISE EXCEPTION 'files: file % becomes available only unscanned (no scanner) or clean, not %', OLD."id", NEW."scanStatus"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" = 'DELETED' AND OLD."status" <> 'DELETED'
     AND (NEW."legalHold" OR (NEW."retainUntil" IS NOT NULL AND NEW."retainUntil" > now())) THEN
    RAISE EXCEPTION 'files: file % is retained (legal hold or retention date); it cannot be deleted', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."retainUntil" IS NOT NULL AND (NEW."retainUntil" IS NULL OR NEW."retainUntil" < OLD."retainUntil") THEN
    RAISE EXCEPTION 'files: the retention date of file % only moves later', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- W2b wave 18/22.
  IF OLD."supersededAt" IS NOT NULL THEN
    IF (to_jsonb(NEW) - superseded_moves) IS DISTINCT FROM (to_jsonb(OLD) - superseded_moves) THEN
      RAISE EXCEPTION 'files: file % is a superseded version: it stays as it is (only its deletion, scan, retention, thumbnail and a narrower sharing change)', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT (NEW."visibility" <@ OLD."visibility")
       OR (NEW."floorSiteId" IS NOT NULL AND NEW."floorSiteId" IS DISTINCT FROM OLD."floorSiteId")
       OR (NEW."partyId" IS NOT NULL AND NEW."partyId" IS DISTINCT FROM OLD."partyId") THEN
      RAISE EXCEPTION 'files: file % is a superseded version: it is never shared more widely (no new audience, floor or party)', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."supersededAt" IS NOT NULL AND "factory_quality_plant_in_scope"(NEW."tenantId", NULL) IS TRUE THEN
    root := coalesce(OLD."seriesId", OLD."id");
    IF NOT EXISTS (SELECT 1 FROM "StoredFile" l
                    WHERE l."tenantId" = NEW."tenantId" AND (l."id" = root OR l."seriesId" = root)
                      AND l."versionNo" > OLD."versionNo" AND l."status" = 'AVAILABLE') THEN
      RAISE EXCEPTION 'files: file % is superseded only once a later version of its series is available', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW."expiresOn" IS DISTINCT FROM OLD."expiresOn" THEN
    IF NEW."expiryRemindedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'files: a new expiry date of file % starts without a reminder', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF OLD."expiryRemindedAt" IS NOT NULL AND (NEW."expiryRemindedAt" IS NULL OR NEW."expiryRemindedAt" < OLD."expiryRemindedAt") THEN
    RAISE EXCEPTION 'files: the expiry reminder of file % only moves later', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."thumbnailKey", NEW."exifStrippedAt") IS DISTINCT FROM (OLD."thumbnailKey", OLD."exifStrippedAt")
     AND (OLD."thumbnailKey" IS NOT NULL OR NEW."status" <> 'AVAILABLE') THEN
    RAISE EXCEPTION 'files: the thumbnail of file % is made once, while the file is AVAILABLE, and never changes', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_order_brand_price_guard (…_customer_page_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_order_brand_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  -- What a carry moves with its line (a split): its order and its line; nothing else of a PORTAL row changes by the office.
  move_columns CONSTANT text[] := ARRAY['salesOrderId', 'salesOrderLineId', 'version', 'updatedAt'];
  order_status text;
  order_currency text;
  line_order uuid;
  file_record_type text;
  file_record uuid;
  file_status text;
  file_party uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF partner AND OLD."salesOrderLineId" IS NULL THEN
      RAISE EXCEPTION 'prices: the customer''s total of order % is the factory''s to remove', OLD."salesOrderId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF partner THEN
      SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."salesOrderId";
    ELSE
      SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."salesOrderId" FOR SHARE;
    END IF;
    IF order_status IN ('CLOSED', 'CANCELLED') THEN
      RAISE EXCEPTION 'prices: order % is %; the customer''s prices stay as they were', OLD."salesOrderId", order_status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'prices: a new customer''s price is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt") THEN
      RAISE EXCEPTION 'prices: the company, the customer and the creation of customer''s price % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'prices: the version of customer''s price % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."salesOrderId" <> OLD."salesOrderId") <> (NEW."salesOrderLineId" IS DISTINCT FROM OLD."salesOrderLineId")
       OR (NEW."salesOrderId" <> OLD."salesOrderId" AND (OLD."salesOrderLineId" IS NULL OR NEW."salesOrderLineId" IS NULL))
       OR (partner AND NEW."salesOrderId" <> OLD."salesOrderId") THEN
      RAISE EXCEPTION 'prices: customer''s price % moves to another order only with its line (a split of the order)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."salesOrderId" <> OLD."salesOrderId" THEN
      SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."id" = OLD."salesOrderId" FOR SHARE;
      IF order_status IN ('CLOSED', 'CANCELLED') THEN
        RAISE EXCEPTION 'prices: order % is %; the customer''s prices stay as they were', OLD."salesOrderId", order_status
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- Who writes which source.
  IF partner THEN
    IF NEW."source" <> 'PORTAL' OR NEW."salesOrderLineId" IS NULL OR (TG_OP = 'UPDATE' AND OLD."source" <> 'PORTAL') THEN
      RAISE EXCEPTION 'prices: the portal writes the customer''s own price per line (PORTAL); a price the factory typed is removed first'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."source" = 'PORTAL' AND TG_OP = 'UPDATE'
        AND (OLD."source" <> 'PORTAL' OR (to_jsonb(NEW) - move_columns) IS DISTINCT FROM (to_jsonb(OLD) - move_columns)) THEN
    RAISE EXCEPTION 'prices: customer''s price % came from the portal; the factory carries it with its line or types its own (CUSTOMER_PO, OFFICE)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'PORTAL') <> (NEW."enteredById" IS NULL) THEN
    RAISE EXCEPTION 'prices: customer''s price % names who in the factory typed it exactly when the factory typed it (CUSTOMER_PO, OFFICE)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- The shapes.
  IF (NEW."salesOrderLineId" IS NOT NULL AND (NEW."unitPrice" IS NULL) = (NEW."netAmount" IS NULL))
     OR (NEW."salesOrderLineId" IS NULL AND (NEW."unitPrice" IS NOT NULL OR NEW."netAmount" IS NULL))
     OR NEW."unitPrice" < 0 OR NEW."netAmount" < 0 THEN
    RAISE EXCEPTION 'prices: customer''s price % is a line''s unit price or line total (exactly one), or the order''s total (an amount), at least 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."currency" !~ '^[A-Z]{3}$'
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'prices: customer''s price % has an ISO currency and a note of up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Its order: open, in the same currency (no exchange rate, ever). The partner role reads its own orders only (it holds no
  -- lock on them).
  IF partner THEN
    SELECT o."status"::text, o."currency" INTO order_status, order_currency FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId";
  ELSE
    SELECT o."status"::text, o."currency" INTO order_status, order_currency FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId" FOR SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'prices: customer''s price % is of an order this session does not see', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF order_status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'prices: order % is %; the customer''s prices stay as they were', NEW."salesOrderId", order_status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."currency" <> order_currency THEN
    RAISE EXCEPTION 'prices: customer''s price % is in the order''s currency (%), not %', NEW."id", order_currency, NEW."currency"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Its line: one of its own order (the reference holds the customer, this the order).
  IF NEW."salesOrderLineId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."salesOrderLineId" IS DISTINCT FROM OLD."salesOrderLineId") THEN
    SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
    IF NOT FOUND OR line_order <> NEW."salesOrderId" THEN
      RAISE EXCEPTION 'prices: customer''s price % is of a line of its own order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Its source file: a file of its own order, not deleted, shared with no other customer (a file this session does not see
  -- is not one of its order's).
  IF NEW."sourceFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."sourceFileId" IS DISTINCT FROM OLD."sourceFileId") THEN
    SELECT f."recordType", f."recordId", f."status"::text, f."partyId" INTO file_record_type, file_record, file_status, file_party
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."sourceFileId";
    IF NOT FOUND OR file_record_type <> 'SalesOrder' OR file_record <> NEW."salesOrderId" OR file_status IN ('DELETED', 'REMOVED') -- s3-files (N11): a removed file is no source either
       OR (file_party IS NOT NULL AND file_party <> NEW."partyId") THEN
      RAISE EXCEPTION 'prices: the source of customer''s price % is a file of its own order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_file_ask_guard (…_order_files_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_file_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allowed text[];
  order_company uuid;
  order_party uuid;
  order_status text;
  work_company uuid;
  work_site uuid;
  work_party uuid;
  work_status text;
  work_kind text;
  role_audience text;
  role_archived timestamptz;
  team_site uuid;
  team_status text;
  target_type text;
  target_id uuid;
  matched integer;
  addressee_changed boolean;
BEGIN
  -- Rule 1.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'files: ask % is accepted or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."fileIds" IS NULL OR NEW."taskIds" IS NULL THEN
    RAISE EXCEPTION 'files: ask % keeps its files and tasks as lists (empty, never NULL)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Rule 2.
    IF NEW."status" <> 'OPEN' OR cardinality(NEW."fileIds") <> 0 OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL
       OR NEW."acceptedAt" IS NOT NULL OR NEW."acceptedById" IS NOT NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL
       OR NEW."lastChasedAt" IS NOT NULL OR NEW."rounds" <> 0 OR NEW."lastReason" IS NOT NULL OR NEW."checkTaskId" IS NOT NULL THEN
      RAISE EXCEPTION 'files: a new ask (%) is OPEN: no files, answer, decision, cancel, chase, round or check task yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."askedById") THEN
      RAISE EXCEPTION 'files: ask % is made by an active office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Rule 7: the kind asked for (fixed from here on).
    IF NEW."fileKind" NOT IN ('DOCUMENT', 'PHOTO', 'ATTACHMENT') THEN
      RAISE EXCEPTION 'files: ask % asks for a DOCUMENT, a PHOTO or an ATTACHMENT, not a %', NEW."id", NEW."fileKind"
        USING ERRCODE = 'check_violation';
    END IF;

    -- Rule 3: the order (locked against a close in the same instant).
    SELECT o."companyId", o."partyId", o."status"::text INTO order_company, order_party, order_status
      FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId" FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'files: ask % names an order of this session''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (order_company, order_party) IS DISTINCT FROM (NEW."companyId", NEW."partyId") THEN
      RAISE EXCEPTION 'files: ask % carries its order''s company and customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF order_status IN ('CLOSED', 'CANCELLED') THEN
      RAISE EXCEPTION 'files: order % is %: no new asks', NEW."salesOrderId", order_status
        USING ERRCODE = 'check_violation';
    END IF;

    -- Rule 4: where it lands.
    IF NEW."target" = 'SALES_ORDER' THEN
      IF NEW."salesOrderLineId" IS NOT NULL OR NEW."workOrderId" IS NOT NULL OR NEW."workOrderOperationId" IS NOT NULL OR NEW."siteId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % lands on the order itself: no line, work order, step or site', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."target" = 'SALES_ORDER_LINE' THEN
      IF NEW."salesOrderLineId" IS NULL OR NEW."workOrderId" IS NOT NULL OR NEW."workOrderOperationId" IS NOT NULL OR NEW."siteId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % lands on a line: the line only, no work order, step or site', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      PERFORM 1 FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId" AND l."orderId" = NEW."salesOrderId";
      IF NOT FOUND THEN
        RAISE EXCEPTION 'files: ask % lands on a line of its own order', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      IF NEW."workOrderId" IS NULL OR NEW."siteId" IS NULL OR NEW."salesOrderLineId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % lands on a work order: the work order and its site, no line', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT w."companyId", w."siteId", w."partyId", w."status"::text, w."kind"::text INTO work_company, work_site, work_party, work_status, work_kind
        FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
      IF NOT FOUND OR (work_company, work_party, work_site) IS DISTINCT FROM (NEW."companyId", NEW."partyId", NEW."siteId") THEN
        RAISE EXCEPTION 'files: ask % lands on a work order of its order''s company and customer, on that work order''s site', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF work_status = 'CANCELLED' OR work_kind = 'REPAIR' THEN
        RAISE EXCEPTION 'files: work order % is % (%): no asks land on it', NEW."workOrderId", work_status, work_kind
          USING ERRCODE = 'check_violation';
      END IF;
      PERFORM 1 FROM "WorkOrderSize" s
        JOIN "SalesOrderLine" l ON l."tenantId" = s."tenantId" AND l."id" = s."salesOrderLineId"
       WHERE s."tenantId" = NEW."tenantId" AND s."workOrderId" = NEW."workOrderId" AND l."orderId" = NEW."salesOrderId";
      IF NOT FOUND THEN
        RAISE EXCEPTION 'files: ask % lands on a work order that makes a line of its own order', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."workOrderOperationId" IS NOT NULL THEN
        PERFORM 1 FROM "WorkOrderOperation" op WHERE op."tenantId" = NEW."tenantId" AND op."id" = NEW."workOrderOperationId" AND op."workOrderId" = NEW."workOrderId";
        IF NOT FOUND THEN
          RAISE EXCEPTION 'files: ask % names a step of its own work order', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    addressee_changed := true;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    -- Rule 8: what the ask is about never changes.
    IF (NEW."id", NEW."tenantId", NEW."companyId", NEW."partyId", NEW."siteId", NEW."salesOrderId", NEW."target", NEW."salesOrderLineId",
        NEW."workOrderId", NEW."workOrderOperationId", NEW."fileKind", NEW."priced", NEW."bodyData", NEW."askedById", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."tenantId", OLD."companyId", OLD."partyId", OLD."siteId", OLD."salesOrderId", OLD."target", OLD."salesOrderLineId",
        OLD."workOrderId", OLD."workOrderOperationId", OLD."fileKind", OLD."priced", OLD."bodyData", OLD."askedById", OLD."createdAt") THEN
      RAISE EXCEPTION 'files: what ask % is about, where it lands, its kind, its prices and body data marks, who asked and when never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Rule 9: the move, and the columns it may change.
    IF OLD."status" IN ('ACCEPTED', 'CANCELLED') THEN
      RAISE EXCEPTION 'files: ask % is % (final): nothing of it changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    ELSIF OLD."status" = 'OPEN' AND NEW."status" = 'OPEN' THEN
      allowed := ARRAY['words', 'dueOn', 'addressee', 'addresseeUserId', 'addresseeRoleId', 'addresseeTeamId', 'taskIds', 'lastChasedAt', 'version', 'updatedAt'];
    ELSIF OLD."status" = 'OPEN' AND NEW."status" = 'ARRIVED' THEN
      allowed := ARRAY['status', 'fileIds', 'answeredAt', 'answeredById', 'checkTaskId', 'version', 'updatedAt'];
    ELSIF OLD."status" = 'ARRIVED' AND NEW."status" = 'ARRIVED' THEN
      allowed := ARRAY['checkTaskId', 'version', 'updatedAt'];
    ELSIF OLD."status" = 'ARRIVED' AND NEW."status" = 'OPEN' THEN
      allowed := ARRAY['status', 'fileIds', 'answeredAt', 'answeredById', 'rounds', 'lastReason', 'version', 'updatedAt'];
    ELSIF OLD."status" = 'ARRIVED' AND NEW."status" = 'ACCEPTED' THEN
      allowed := ARRAY['status', 'acceptedAt', 'acceptedById', 'version', 'updatedAt'];
    ELSIF NEW."status" = 'CANCELLED' THEN
      allowed := ARRAY['status', 'cancelledAt', 'cancelledById', 'cancelReason', 'version', 'updatedAt'];
    ELSE
      RAISE EXCEPTION 'files: ask % cannot move from % to % (OPEN → ARRIVED or CANCELLED; ARRIVED → ACCEPTED, CANCELLED or OPEN, asked again)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
      RAISE EXCEPTION 'files: ask % (% → %) changes only %', OLD."id", OLD."status", NEW."status", array_to_string(array_remove(array_remove(allowed, 'version'), 'updatedAt'), ', ')
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'ARRIVED' AND NEW."status" = 'OPEN' AND NEW."rounds" <> OLD."rounds" + 1 THEN
      RAISE EXCEPTION 'files: ask % asked again counts one more round (%), with its reason', OLD."id", OLD."rounds" + 1
        USING ERRCODE = 'check_violation';
    END IF;
    -- Rule 11: the chase only moves later.
    IF NEW."lastChasedAt" IS DISTINCT FROM OLD."lastChasedAt"
       AND (NEW."lastChasedAt" IS NULL OR (OLD."lastChasedAt" IS NOT NULL AND NEW."lastChasedAt" <= OLD."lastChasedAt")) THEN
      RAISE EXCEPTION 'files: ask % was last chased at %: the chase only moves later', OLD."id", OLD."lastChasedAt"
        USING ERRCODE = 'check_violation';
    END IF;
    addressee_changed := (NEW."addressee", NEW."addresseeUserId", NEW."addresseeRoleId", NEW."addresseeTeamId")
                         IS DISTINCT FROM (OLD."addressee", OLD."addresseeUserId", OLD."addresseeRoleId", OLD."addresseeTeamId");
  END IF;

  -- Rule 9: each state with its columns (every row).
  IF NEW."status" = 'OPEN' THEN
    IF cardinality(NEW."fileIds") <> 0 OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL
       OR NEW."acceptedAt" IS NOT NULL OR NEW."acceptedById" IS NOT NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'files: ask % is OPEN: no files, no answer, no decision, not cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."status" IN ('ARRIVED', 'ACCEPTED') THEN
    IF cardinality(NEW."fileIds") NOT BETWEEN 1 AND 10 OR NEW."answeredAt" IS NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'files: ask % is %: 1 to 10 files and when they arrived, not cancelled', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."status" = 'ACCEPTED') <> (NEW."acceptedAt" IS NOT NULL AND NEW."acceptedById" IS NOT NULL)
       OR (NEW."status" = 'ARRIVED' AND (NEW."acceptedAt" IS NOT NULL OR NEW."acceptedById" IS NOT NULL)) THEN
      RAISE EXCEPTION 'files: ask % is accepted (when and by whom, both) exactly when ACCEPTED', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."cancelledAt" IS NULL OR NEW."cancelledById" IS NULL OR NEW."cancelReason" IS NULL
       OR NEW."acceptedAt" IS NOT NULL OR NEW."acceptedById" IS NOT NULL THEN
      RAISE EXCEPTION 'files: ask % is cancelled with when, by whom and why, all three (never accepted)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT ((cardinality(NEW."fileIds") = 0 AND NEW."answeredAt" IS NULL AND NEW."answeredById" IS NULL)
            OR (cardinality(NEW."fileIds") BETWEEN 1 AND 10 AND NEW."answeredAt" IS NOT NULL)) THEN
      RAISE EXCEPTION 'files: ask % keeps the files and the answer it had when it was cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."rounds" < 0 OR (NEW."rounds" = 0) <> (NEW."lastReason" IS NULL) THEN
    RAISE EXCEPTION 'files: ask % carries the newest reason exactly once it was asked again (rounds %)', NEW."id", NEW."rounds"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Rule 7: the words and the reasons, when written.
  IF TG_OP = 'INSERT' OR NEW."words" IS DISTINCT FROM OLD."words" THEN
    IF NOT "factory_recall_words_ok"(NEW."words", 500, false) THEN
      RAISE EXCEPTION 'files: ask % says what is needed in one line of 1 to 500 characters', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."lastReason" IS DISTINCT FROM OLD."lastReason" AND NEW."lastReason" IS NOT NULL
     AND (NOT "factory_recall_words_ok"(NEW."lastReason", 500, false) OR char_length(btrim(NEW."lastReason")) < 3) THEN
    RAISE EXCEPTION 'files: ask % is asked again with a reason in one line of 3 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason" AND NEW."cancelReason" IS NOT NULL
     AND (NOT "factory_recall_words_ok"(NEW."cancelReason", 500, false) OR char_length(btrim(NEW."cancelReason")) < 3) THEN
    RAISE EXCEPTION 'files: ask % is cancelled with a reason in one line of 3 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Rules 5 and 6: the addressee, at the ask and on every reassign.
  IF addressee_changed THEN
    IF NEW."addressee" IN ('FLOOR_ROLE', 'FLOOR_TEAM', 'STEP') THEN
      IF NEW."target" <> 'WORK_ORDER' THEN
        RAISE EXCEPTION 'files: ask % to the floor (a floor team, a floor role or whoever works a step) lands on a work order', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."priced" OR NEW."bodyData" THEN
        RAISE EXCEPTION 'files: ask % to the floor never asks for a file with prices or body data', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."addressee" = 'PERSON' THEN
      IF NEW."addresseeUserId" IS NULL OR NEW."addresseeRoleId" IS NOT NULL OR NEW."addresseeTeamId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % to a person names the person only (no role, no team)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."addresseeUserId") THEN
        RAISE EXCEPTION 'files: ask % to a person is to an active office person', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."addressee" IN ('OFFICE_ROLE', 'FLOOR_ROLE') THEN
      IF NEW."addresseeRoleId" IS NULL OR NEW."addresseeUserId" IS NOT NULL OR NEW."addresseeTeamId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % to a role names the role only (no person, no team)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."audience"::text, r."archivedAt" INTO role_audience, role_archived FROM "Role" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."addresseeRoleId";
      IF NOT FOUND OR role_archived IS NOT NULL
         OR role_audience IS DISTINCT FROM (CASE NEW."addressee" WHEN 'OFFICE_ROLE' THEN 'OFFICE' ELSE 'FLOOR' END) THEN
        RAISE EXCEPTION 'files: ask % to an % names a live role of that audience (an office role of the office, a floor role of the floor)', NEW."id", lower(replace(NEW."addressee"::text, '_', ' '))
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."addressee" = 'FLOOR_TEAM' THEN
      IF NEW."addresseeTeamId" IS NULL OR NEW."addresseeUserId" IS NOT NULL OR NEW."addresseeRoleId" IS NOT NULL THEN
        RAISE EXCEPTION 'files: ask % to a team names the team only (no person, no role)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT t."siteId", t."status"::text INTO team_site, team_status FROM "Team" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."addresseeTeamId";
      IF NOT FOUND OR team_site IS DISTINCT FROM NEW."siteId" OR team_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'files: ask % to a team names an active team of the work order''s site', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      IF NEW."addresseeUserId" IS NOT NULL OR NEW."addresseeRoleId" IS NOT NULL OR NEW."addresseeTeamId" IS NOT NULL OR NEW."workOrderOperationId" IS NULL THEN
        RAISE EXCEPTION 'files: ask % to whoever works a step names the step, and no person, role or team', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- Who answered, accepted or cancelled: an active office person when named (the floor answers with no one: answeredById null).
  IF (NEW."answeredById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."answeredById" IS DISTINCT FROM OLD."answeredById")
      AND NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."answeredById"))
     OR (NEW."acceptedById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."acceptedById" IS DISTINCT FROM OLD."acceptedById")
      AND NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."acceptedById"))
     OR (NEW."cancelledById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."cancelledById" IS DISTINCT FROM OLD."cancelledById")
      AND NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."cancelledById")) THEN
    RAISE EXCEPTION 'files: ask % is answered, accepted or cancelled by an active office person (the floor answers as the floor, with no one named)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- The Tasks it names: Tasks about its own order, each once.
  IF (TG_OP = 'INSERT' AND cardinality(NEW."taskIds") > 0) OR (TG_OP = 'UPDATE' AND NEW."taskIds" IS DISTINCT FROM OLD."taskIds") THEN
    IF NOT "factory_supplier_list_ok"(NEW."taskIds") THEN
      RAISE EXCEPTION 'files: ask % names each of its tasks once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO matched FROM "Task" t
     WHERE t."tenantId" = NEW."tenantId" AND t."id" = ANY (NEW."taskIds") AND t."recordType" = 'SalesOrder' AND t."recordId" = NEW."salesOrderId";
    IF matched <> cardinality(NEW."taskIds") THEN
      RAISE EXCEPTION 'files: ask % names tasks about its own order only', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."checkTaskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."checkTaskId" IS DISTINCT FROM OLD."checkTaskId") THEN
    PERFORM 1 FROM "Task" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."checkTaskId" AND t."recordType" = 'SalesOrder' AND t."recordId" = NEW."salesOrderId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'files: ask % names a check task about its own order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Rule 10: the files sent for it.
  IF TG_OP = 'UPDATE' AND OLD."status" = 'OPEN' AND NEW."status" = 'ARRIVED' THEN
    target_type := CASE NEW."target" WHEN 'SALES_ORDER' THEN 'SalesOrder' WHEN 'SALES_ORDER_LINE' THEN 'SalesOrderLine' ELSE 'WorkOrder' END;
    target_id := CASE NEW."target" WHEN 'SALES_ORDER' THEN NEW."salesOrderId" WHEN 'SALES_ORDER_LINE' THEN NEW."salesOrderLineId" ELSE NEW."workOrderId" END;
    IF NOT "factory_supplier_list_ok"(NEW."fileIds") THEN
      RAISE EXCEPTION 'files: ask % is answered with each file once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO matched FROM "StoredFile" f
     WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."fileIds") AND f."recordType" = target_type AND f."recordId" = target_id
       AND f."status" NOT IN ('DELETED', 'REMOVED'); -- s3-files (N11): a removed file never answers an ask
    IF matched <> cardinality(NEW."fileIds") THEN
      RAISE EXCEPTION 'files: ask % is answered with files of the record it lands on (a %), none deleted', NEW."id", target_type
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."fileIds") AND f."scanStatus" = 'INFECTED';
    IF FOUND THEN
      RAISE EXCEPTION 'files: the virus scan found something in a file sent for ask %: it never answers an ask', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'ARRIVED' AND NEW."status" = 'ACCEPTED' THEN
    SELECT count(*) INTO matched FROM "StoredFile" f
     WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."fileIds") AND f."status" = 'AVAILABLE';
    IF matched <> cardinality(NEW."fileIds") THEN
      RAISE EXCEPTION 'files: ask % is accepted only once every file sent for it is available (none still held by the virus scan)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_order_picture_check (…_order_workflow_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_order_picture_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  what CONSTANT text := CASE TG_TABLE_NAME WHEN 'SalesOrder' THEN 'order ' || NEW."number" ELSE 'order request ' || coalesce(NEW."number", NEW."id"::text) END;
  picture record;
  picture_type text;
  record_known boolean;
  record_party uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."pictureFileId", NEW."pictureSetAt", NEW."pictureSetById") IS NOT DISTINCT FROM (OLD."pictureFileId", OLD."pictureSetAt", OLD."pictureSetById") THEN
    RETURN NULL;
  END IF;
  IF (NEW."pictureFileId" IS NULL) <> (NEW."pictureSetAt" IS NULL) OR (NEW."pictureFileId" IS NULL) <> (NEW."pictureSetById" IS NULL) THEN
    RAISE EXCEPTION 'sales: the picture of % names its file, when and who set it: all three or none', what
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."pictureFileId" IS NULL OR (TG_OP = 'UPDATE' AND NEW."pictureFileId" IS NOT DISTINCT FROM OLD."pictureFileId") THEN
    RETURN NULL;
  END IF;
  SELECT f."companyId" AS company, f."partyId" AS party, f."recordType" AS record_type, f."recordId" AS record, f."kind"::text AS kind,
         f."category"::text AS category, f."contentType" AS content_type, f."status"::text AS status, f."priced" AS priced
    INTO picture
    FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."pictureFileId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales: the picture of % is a file this person can open', what
      USING ERRCODE = 'check_violation';
  END IF;
  picture_type := "factory_files_type_of"(picture.content_type);
  IF NOT ((picture_type LIKE 'image/%' AND NOT "factory_files_is_design_type"(picture_type)) OR picture_type = 'application/pdf')
     OR picture.kind IN ('FISCAL_ARCHIVE', 'AUDIO')
     OR coalesce(picture.category IN ('MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO'), false)
     OR picture.status IN ('DELETED', 'QUARANTINED', 'REMOVED') -- s3-files (N11)
     OR picture.priced THEN
    RAISE EXCEPTION 'sales: the picture of % is an image or a PDF everybody on the order may see: never a fiscal archive, a voice note, body data (measurements, a body, made-to-measure or fitting photo) or a priced file, nor one deleted or quarantined', what
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r.known, r.party INTO record_known, record_party FROM "factory_file_record_party"(NEW."tenantId", picture.record_type, picture.record) r;
  IF (picture.company IS NOT NULL AND picture.company <> NEW."companyId")
     OR (picture.party IS NOT NULL AND picture.party <> NEW."partyId")
     OR (record_known AND record_party IS NOT NULL AND record_party <> NEW."partyId") THEN
    RAISE EXCEPTION 'sales: the picture of % is a file of its own company and customer, or of the whole factory; never another customer''s', what
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_shipment_warehouse_leg_guard (…_order_workflow_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_shipment_warehouse_leg_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shipment_company uuid;
  shipment_party uuid;
  shipment_site uuid;
  shipment_status text;
  warehouse_kind text;
  warehouse_company uuid;
  label record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % is kept, never deleted', OLD."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."companyId", s."partyId", s."siteId", s."status"::text INTO shipment_company, shipment_party, shipment_site, shipment_status
    FROM "Shipment" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."shipmentId";
  IF TG_OP = 'INSERT' THEN
    IF NEW."arrivedAt" IS NOT NULL OR NEW."arrivedById" IS NOT NULL OR NEW."forwardedAt" IS NOT NULL OR NEW."forwardedById" IS NOT NULL
       OR NEW."forwardedWithoutLabel" OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'shipping: a new warehouse leg has not arrived and was not sent on, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF shipment_status IN ('DELIVERED', 'RETURNED', 'CANCELLED') OR shipment_party <> NEW."partyId" OR shipment_site <> NEW."siteId" THEN
      RAISE EXCEPTION 'shipping: a warehouse leg is planned for a shipment of its own customer and site that is not delivered, returned or cancelled (shipment %)', NEW."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."shipmentId", NEW."companyId", NEW."partyId", NEW."siteId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."shipmentId", OLD."companyId", OLD."partyId", OLD."siteId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'shipping: the shipment, company, customer, site and creation of the warehouse leg of shipment % never change', OLD."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'shipping: the version of the warehouse leg of shipment % goes up by one', OLD."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."arrivedAt" IS NOT NULL AND (NEW."arrivedAt", NEW."arrivedById", NEW."warehouseSiteId") IS DISTINCT FROM (OLD."arrivedAt", OLD."arrivedById", OLD."warehouseSiteId"))
       OR (OLD."forwardedAt" IS NOT NULL AND (NEW."forwardedAt", NEW."forwardedById", NEW."forwardedWithoutLabel", NEW."customerLabelFileId", NEW."customerLabelAt", NEW."customerLabelById")
                                              IS DISTINCT FROM (OLD."forwardedAt", OLD."forwardedById", OLD."forwardedWithoutLabel", OLD."customerLabelFileId", OLD."customerLabelAt", OLD."customerLabelById")) THEN
      RAISE EXCEPTION 'shipping: the warehouse leg of shipment % records its arrival (and the warehouse) once and its sending on (and the label) once', OLD."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."arrivedAt" IS NULL AND NEW."arrivedAt" IS NOT NULL AND shipment_status IS DISTINCT FROM 'SHIPPED' THEN
      RAISE EXCEPTION 'shipping: the goods of shipment % arrive at our warehouse only once it left (SHIPPED; it is %)', NEW."shipmentId", shipment_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."arrivedAt" IS NULL) <> (NEW."arrivedById" IS NULL) OR (NEW."forwardedAt" IS NULL) <> (NEW."forwardedById" IS NULL)
     OR (NEW."forwardedAt" IS NOT NULL AND (NEW."arrivedAt" IS NULL OR NEW."forwardedAt" < NEW."arrivedAt")) THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % records its arrival and its sending on each with when and who, sent on only after it arrived', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."customerLabelFileId" IS NULL) <> (NEW."customerLabelAt" IS NULL) OR (NEW."customerLabelFileId" IS NULL) <> (NEW."customerLabelById" IS NULL)
     OR (NEW."forwardedWithoutLabel" AND (NEW."forwardedAt" IS NULL OR NEW."customerLabelFileId" IS NOT NULL))
     OR (NEW."forwardedAt" IS NOT NULL AND NEW."customerLabelFileId" IS NULL AND NOT NEW."forwardedWithoutLabel") THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % names the customer''s label with when and who, and is sent on with it or as sent on without it, never both', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."warehouseSiteId" IS DISTINCT FROM OLD."warehouseSiteId" THEN
    SELECT w."kind"::text, w."companyId" INTO warehouse_kind, warehouse_company FROM "Site" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."warehouseSiteId";
    IF FOUND AND (warehouse_kind <> 'WAREHOUSE' OR warehouse_company IS DISTINCT FROM shipment_company) THEN
      RAISE EXCEPTION 'shipping: the warehouse leg of shipment % goes through a WAREHOUSE site of the shipment''s company', NEW."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."customerLabelFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."customerLabelFileId" IS DISTINCT FROM OLD."customerLabelFileId") THEN
    SELECT f."recordType" AS record_type, f."recordId" AS record, f."category"::text AS category, f."status"::text AS status INTO label
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."customerLabelFileId";
    IF NOT FOUND OR label.record_type <> 'Shipment' OR label.record <> NEW."shipmentId"
       OR label.category IS DISTINCT FROM 'CUSTOMER_LABEL' OR label.status IN ('DELETED', 'QUARANTINED', 'REMOVED') THEN -- s3-files (N11)
      RAISE EXCEPTION 'shipping: the customer''s label of shipment % is a CUSTOMER_LABEL file of that shipment, neither deleted nor quarantined', NEW."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_scan_code_placement_guard (…_order_structures_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_scan_code_placement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_order uuid;
  design record;
  design_type text;
  record_known boolean;
  record_party uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new place of a scan code is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."fileId", NEW."page")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."fileId", OLD."page") THEN
      RAISE EXCEPTION 'production: a scan code moves on its own page; its order, line, file and page never change (another page is a new place)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'production: the version of a scan code''s place goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."page" < 1 OR NEW."xMm" < 0 OR NEW."yMm" < 0 OR NEW."sizeMm" < 20 THEN
    RAISE EXCEPTION 'production: a scan code sits on page 1 or later, 0 mm or more from the top and left edges, and is at least 20 mm wide so the floor can read it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RETURN NULL;
  END IF;
  SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF FOUND AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'production: a scan code is placed for a line of its own order'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT f."companyId" AS company, f."partyId" AS party, f."recordType" AS record_type, f."recordId" AS record, f."kind"::text AS kind,
         f."category"::text AS category, f."contentType" AS content_type, f."status"::text AS status, f."priced" AS priced
    INTO design
    FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'production: the design page of a scan code is a file this person can open'
      USING ERRCODE = 'check_violation';
  END IF;
  design_type := "factory_files_type_of"(design.content_type);
  IF NOT ((design_type LIKE 'image/%' AND NOT "factory_files_is_design_type"(design_type)) OR design_type = 'application/pdf')
     OR design.kind IN ('FISCAL_ARCHIVE', 'AUDIO')
     OR coalesce(design.category IN ('MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO'), false)
     OR design.status IN ('DELETED', 'QUARANTINED', 'REMOVED') -- s3-files (N11)
     OR design.priced THEN
    RAISE EXCEPTION 'production: a scan code is placed on an image or a PDF page the floor may see: never a design source, a fiscal archive, a voice note, body data or a priced file, nor one deleted or quarantined'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r.known, r.party INTO record_known, record_party FROM "factory_file_record_party"(NEW."tenantId", design.record_type, design.record) r;
  IF (design.company IS NOT NULL AND design.company <> NEW."companyId")
     OR (design.party IS NOT NULL AND design.party <> NEW."partyId")
     OR (record_known AND record_party IS NOT NULL AND record_party <> NEW."partyId") THEN
    RAISE EXCEPTION 'production: a scan code is placed on a file of its own order''s company and customer, or of the whole factory; never another customer''s'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_measurement_page_placement_guard (…_owr_s3_measurement_placement_guards), its newest body; s3-files: REMOVED beside DELETED.
CREATE OR REPLACE FUNCTION "factory_measurement_page_placement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_order uuid;
  sheet record;
  sheet_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new place of a scan code on a measurement page is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."fileId", NEW."page")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."fileId", OLD."page") THEN
      RAISE EXCEPTION 'production: a scan code moves on its own measurement page; its order, line, file and page never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'production: the version of a scan code''s place on a measurement page goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."page" < 1 OR NEW."pageWidthMm" <= 0 OR NEW."pageWidthMm" > 2000 OR NEW."pageHeightMm" <= 0 OR NEW."pageHeightMm" > 2000
     OR NEW."xMm" < 0 OR NEW."yMm" < 0 OR NEW."sizeMm" < 20
     OR NEW."xMm" + NEW."sizeMm" > NEW."pageWidthMm" OR NEW."yMm" + NEW."sizeMm" > NEW."pageHeightMm" THEN
    RAISE EXCEPTION 'production: a scan code sits on page 1 or later of a page up to 2000 mm, wholly inside it, and is at least 20 mm wide so the floor can read it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RETURN NULL;
  END IF;
  SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF FOUND AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'production: a scan code is placed for a line of its own order'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT f."recordType" AS record_type, f."recordId" AS record, f."category"::text AS category, f."contentType" AS content_type, f."status"::text AS status
    INTO sheet
    FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'production: the measurement page of a scan code is a file this person can open'
      USING ERRCODE = 'check_violation';
  END IF;
  sheet_type := "factory_files_type_of"(sheet.content_type);
  IF coalesce(sheet.category, '') <> 'MEASUREMENTS' OR sheet.record_type IS DISTINCT FROM 'SalesOrderLine' OR sheet.record IS DISTINCT FROM NEW."salesOrderLineId"
     OR NOT (sheet_type LIKE 'image/%' OR sheet_type = 'application/pdf') OR sheet.status IN ('DELETED', 'QUARANTINED', 'REMOVED') THEN -- s3-files (N11)
    RAISE EXCEPTION 'production: a scan code on a measurement page sits on a picture or a PDF of the line''s own measurements, neither deleted nor quarantined'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

