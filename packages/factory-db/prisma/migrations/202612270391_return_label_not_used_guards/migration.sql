-- A return label is USED when the goods reach us. Said by mistake and taken back (202612270300), the carrier had no parcel: the label may be used
-- again. The function of 202611140703, whole.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION "factory_return_label_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  return_state text;
  link record;
  file record;
  not_here boolean := false; -- the arrival that used it was said by mistake
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."siteId", NEW."partyId", NEW."returnId", NEW."carrierCode", NEW."linkId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."siteId", OLD."partyId", OLD."returnId", OLD."carrierCode", OLD."linkId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'delivery: the return, carrier, link and creation of return label % never change (a new label is a new row)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- USED goes back to BOOKED only when the goods never came: every arrival of its return is taken back.
    not_here := OLD."status" = 'USED' AND NEW."status" = 'BOOKED'
      AND (NEW."bookingReference", NEW."labelFileId") IS NOT DISTINCT FROM (OLD."bookingReference", OLD."labelFileId")
      AND EXISTS (SELECT 1 FROM "ReturnReceiptBack" b WHERE b."tenantId" = NEW."tenantId" AND b."returnId" = NEW."returnId")
      AND NOT EXISTS (SELECT 1 FROM "ReturnReceipt" c WHERE c."tenantId" = NEW."tenantId" AND c."returnId" = NEW."returnId"
                        AND NOT EXISTS (SELECT 1 FROM "ReturnReceiptBack" b WHERE b."tenantId" = c."tenantId" AND b."receiptId" = c."id"));
    IF OLD."status" IN ('USED', 'CANCELLED') AND NOT not_here THEN
      RAISE EXCEPTION 'delivery: return label % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT not_here
       AND NOT ((OLD."status" = 'OFFERED' AND NEW."status" IN ('BOOKED', 'CANCELLED'))
                OR (OLD."status" = 'BOOKED' AND NEW."status" IN ('USED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'delivery: return label % cannot move from % to % (OFFERED → BOOKED or CANCELLED, BOOKED → USED or CANCELLED)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."bookingReference" IS NOT NULL AND NEW."bookingReference" IS DISTINCT FROM OLD."bookingReference")
       OR (OLD."labelFileId" IS NOT NULL AND NEW."labelFileId" IS DISTINCT FROM OLD."labelFileId") THEN
      RAISE EXCEPTION 'delivery: the booking reference and the label of return label % are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."status" NOT IN ('OFFERED', 'BOOKED') OR (NEW."status" = 'OFFERED') <> (NEW."linkId" IS NOT NULL) THEN
      RAISE EXCEPTION 'delivery: return label % is made OFFERED with its link, or BOOKED without one (not %)', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_carriers_code_ok"(NEW."carrierCode") THEN
    RAISE EXCEPTION 'delivery: return label % names its carrier by a code of 1 to 40 characters without spaces', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."bookingReference" IS NULL) <> (NEW."labelFileId" IS NULL)
     OR (NEW."status" = 'OFFERED' AND NEW."bookingReference" IS NOT NULL)
     OR (NEW."status" IN ('BOOKED', 'USED') AND NEW."bookingReference" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."bookingReference", 100, false) THEN
    RAISE EXCEPTION 'delivery: return label % is % with the wrong booking: the booking reference (1 to 100 characters on one line) and the label come together, from BOOKED on', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'USED') <> (NEW."usedAt" IS NOT NULL) OR NOT "factory_recall_not_future"(NEW."usedAt") THEN
    RAISE EXCEPTION 'delivery: return label % has the time the carrier had the parcel exactly when USED, not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Made, or booked: the customer may still send the goods.
  IF TG_OP = 'INSERT' OR (NEW."status" = 'BOOKED' AND OLD."status" = 'OFFERED') THEN
    SELECT r."status"::text INTO return_state FROM "ReturnAuthorisation" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."returnId";
    IF FOUND AND return_state NOT IN ('AUTHORISED', 'RECEIVED') THEN
      RAISE EXCEPTION 'delivery: return % is %; a return label is made and booked only while the goods may come back (AUTHORISED or RECEIVED)', NEW."returnId", return_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW."linkId" IS NOT NULL THEN
    SELECT l."purpose"::text AS purpose, l."companyId", l."recordType", l."recordId", l."revokedAt" INTO link
      FROM "OneOffLink" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."linkId";
    IF FOUND AND (link.purpose <> 'RETURN_LABEL' OR (link."companyId", link."recordType", link."recordId") IS DISTINCT FROM (NEW."companyId", 'ReturnAuthorisation'::text, NEW."returnId")
                  OR link."revokedAt" IS NOT NULL) THEN
      RAISE EXCEPTION 'delivery: return label % is offered by a RETURN_LABEL link of its return % that is not revoked', NEW."id", NEW."returnId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."labelFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."labelFileId" IS NULL) THEN
    SELECT f."recordType", f."recordId", f."companyId" INTO file FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."labelFileId";
    IF FOUND AND (file."recordType", file."recordId", file."companyId") IS DISTINCT FROM ('ReturnAuthorisation'::text, NEW."returnId", NEW."companyId") THEN
      RAISE EXCEPTION 'delivery: the label of return label % is a file of its return % and company', NEW."id", NEW."returnId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
