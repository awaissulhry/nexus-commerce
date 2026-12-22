-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- A wrong shipment is taken back on a later day too (factory-domain shipping/undo): with a reason, never after an invoice, a scan of the
-- carrier, a sheet closed with the driver, its arrival at our warehouse or the customs' word that it left.
--
--   factory_shipment_carriers_check   REDEFINED from 202611190101_order_page_guards (its newest body), word for word but the lines
--                                     marked `take back`: a shipment leaves a day's sheet the app closed by itself, only with that undo.
--
-- The move SHIPPED back to PACKED itself (…_owr_ov_dundo_guards) never asked for the same day.

CREATE OR REPLACE FUNCTION "factory_shipment_carriers_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file record;
  sheet record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  -- A carrier booked by hand: its tracking number typed, only for a CARRIER shipment with no Sendcloud shipment.
  IF NEW."manualTrackingNumber" IS NOT NULL
     AND (NEW."transportBy" <> 'CARRIER' OR NEW."carrierShipmentId" IS NOT NULL OR NOT "factory_recall_words_ok"(NEW."manualTrackingNumber", 100, false)) THEN
    RAISE EXCEPTION 'carriers: shipment % has a tracking number typed by hand (1 to 100 characters on one line) only when a carrier booked outside Sendcloud carries it (CARRIER, no Sendcloud shipment)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-OP-005 (N5): the tracking link typed for it, only with its typed tracking number: https, up to 500 characters on one
  -- line, no user name or password in it (the host is letters, digits, dots and hyphens, a port at most; then a path, a
  -- query or a fragment without spaces).
  IF NEW."manualTrackingUrl" IS NOT NULL
     AND (NEW."manualTrackingNumber" IS NULL OR char_length(NEW."manualTrackingUrl") > 500
          OR NEW."manualTrackingUrl" !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$') THEN
    RAISE EXCEPTION 'carriers: shipment % has a tracking link typed by hand only with its typed tracking number: https, up to 500 characters on one line, no user name or password in it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The customer's own collection: who, the plate and the signature, only when the customer collects (RECIPIENT).
  IF (NEW."collectedByName" IS NOT NULL OR NEW."vehiclePlate" IS NOT NULL OR NEW."collectionSignatureFileId" IS NOT NULL)
     AND NEW."transportBy" <> 'RECIPIENT' THEN
    RAISE EXCEPTION 'carriers: shipment % records who collected it, the plate and the signature only when the customer collects (RECIPIENT)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."collectedByName", 200, false) THEN
    RAISE EXCEPTION 'carriers: who collected shipment % is 1 to 200 characters on one line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."vehiclePlate" IS NOT NULL AND NEW."vehiclePlate" !~ '^[A-Z0-9][A-Z0-9 -]{0,19}$' THEN
    RAISE EXCEPTION 'carriers: the plate of the vehicle that collected shipment % is 1 to 20 capitals, digits, spaces or hyphens', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."collectionSignatureFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."collectionSignatureFileId" IS DISTINCT FROM OLD."collectionSignatureFileId") THEN
    SELECT f."recordType", f."recordId", f."companyId" INTO file FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."collectionSignatureFileId";
    IF FOUND AND (file."recordType", file."recordId", file."companyId") IS DISTINCT FROM ('Shipment', NEW."id", NEW."companyId") THEN
      RAISE EXCEPTION 'carriers: the signature of shipment %''s collection is a file of the shipment and its company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- The day's sheet: a CARRIER shipment of the sheet's carrier, PACKED or gone; on or off only while the sheets are open.
  IF NEW."manifestId" IS NOT NULL THEN
    IF NEW."transportBy" <> 'CARRIER' OR NEW."status" IN ('DRAFT', 'CANCELLED') THEN
      RAISE EXCEPTION 'carriers: shipment % is on a day''s sheet only while a carrier carries it and it is PACKED or left (take it off the sheet first)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' OR NEW."manifestId" IS DISTINCT FROM OLD."manifestId" OR NEW."carrierCode" IS DISTINCT FROM OLD."carrierCode" THEN
      SELECT m."carrierCode", m."closedAt" INTO sheet FROM "DispatchManifest" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."manifestId" FOR SHARE;
      IF FOUND AND NEW."carrierCode" IS DISTINCT FROM sheet."carrierCode" THEN
        RAISE EXCEPTION 'carriers: shipment % goes with carrier %, not on the day''s sheet of %', NEW."id", coalesce(NEW."carrierCode", 'none'), sheet."carrierCode"
          USING ERRCODE = 'check_violation';
      END IF;
      IF FOUND AND (TG_OP = 'INSERT' OR NEW."manifestId" IS DISTINCT FROM OLD."manifestId") AND sheet."closedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'carriers: the day''s sheet % is closed; shipment % goes on the next one', NEW."manifestId", NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."manifestId" IS NOT NULL AND NEW."manifestId" IS DISTINCT FROM OLD."manifestId" THEN
    SELECT m."closedAt", m."closedById" INTO sheet FROM "DispatchManifest" m WHERE m."tenantId" = OLD."tenantId" AND m."id" = OLD."manifestId" FOR SHARE;
    -- take back: a sheet nobody closed is closed by the app at night: that is no hand-over to a driver. "Undo shipped" (SHIPPED back to
    -- PACKED, with its reason: SHIP_UNDO) takes the shipment off it; the sheet's PDF keeps what it said that night.
    IF FOUND AND sheet."closedAt" IS NOT NULL
       AND NOT (NEW."manifestId" IS NULL AND OLD."status" = 'SHIPPED' AND NEW."status" = 'PACKED' AND sheet."closedById" IS NULL
                AND "factory_override_allows"('SHIP_UNDO')) THEN
      RAISE EXCEPTION 'carriers: the day''s sheet % is closed; shipment % stays on it', OLD."manifestId", OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
