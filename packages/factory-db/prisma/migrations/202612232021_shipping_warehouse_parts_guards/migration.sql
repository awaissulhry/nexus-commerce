-- Some pieces of a shipment that lies in one of our warehouses go out on their own (schema …_shipping_warehouse_parts).
--   NEW  factory_shipment_warehouse_part_guard        a part starts while its shipment is SHIPPED, arrived at that warehouse and was not
--                                                     sent on; then only its note, its tracking number and being taken back once change;
--                                                     taken back only while the shipment is SHIPPED and its note is annulled; never deleted
--   NEW  factory_shipment_warehouse_part_line_guard   with the other parts that stand never more garments than the line has; the numbers of
--                                                     garments that have one: as many as the quantity, of that line, each out once; never
--                                                     changed or deleted
--   NEW  factory_shipment_warehouse_part_adds_up      (deferred) its lines add up to its pieces; what left is always counted from the lines
--   factory_ddt_check                                 REDEFINED (…_quality_plant_w2a_guards, its newest body), word for word but for the
--                                                     lines marked parts: a part is a source of a delivery note, always a SALE, whose site
--                                                     is the warehouse it leaves from
--   factory_shipment_warehouse_leg_guard              REDEFINED (…_files_removed_guards, its newest body), word for word but for the lines
--                                                     marked parts: with parts the leg ends exactly when the last garment left, and opens
--                                                     again only when a part of it was taken back
-- Lock: a part and its lines are written under the shipment's row (the command bumps its version) and take the leg's row here.

CREATE FUNCTION "factory_shipment_warehouse_part_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shipment_status text;
  shipment_company uuid;
  leg record;
  note record;
  label record;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'shipping: what left our warehouse is never deleted; it is taken back'
      USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT s."status"::text, s."companyId" INTO shipment_status, shipment_company FROM "Shipment" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."shipmentId";
  IF TG_OP = 'INSERT' THEN
    SELECT l."warehouseSiteId" AS warehouse, l."arrivedAt" AS arrived, l."forwardedAt" AS forwarded INTO leg
      FROM "ShipmentWarehouseLeg" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."shipmentId" FOR UPDATE;
    IF NOT FOUND OR leg.arrived IS NULL OR leg.forwarded IS NOT NULL OR shipment_status IS DISTINCT FROM 'SHIPPED' OR leg.warehouse <> NEW."warehouseSiteId" THEN
      RAISE EXCEPTION 'shipping: pieces leave a warehouse on their own while their shipment (%) lies in it: it arrived there and was not sent on', NEW."shipmentId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."companyId" <> shipment_company OR NEW."version" <> 1 OR NEW."takenBackAt" IS NOT NULL OR NEW."ddtId" IS NOT NULL THEN
      RAISE EXCEPTION 'shipping: what leaves our warehouse starts at version 1, of its shipment''s company, without a note yet'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."seq" < 1 OR NEW."pieces" < 1 OR NEW."packages" < 1 OR NEW."grossWeightKg" <= 0 OR jsonb_typeof(NEW."shipTo") <> 'object'
       OR btrim(coalesce(NEW."shipTo" ->> 'name', '')) = '' OR btrim(coalesce(NEW."shipTo" ->> 'country', '')) = ''
       OR (NEW."transportBy" = 'CARRIER' AND btrim(coalesce(NEW."carrierName", '')) = '') THEN
      RAISE EXCEPTION 'shipping: what leaves our warehouse has its pieces and boxes from 1, a weight above 0, to whom it goes, and its courier when one carries it'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."siteId", NEW."partyId", NEW."shipmentId", NEW."warehouseSiteId", NEW."seq", NEW."pieces", NEW."shipTo", NEW."transportBy", NEW."packages",
        NEW."grossWeightKg", NEW."labelFileId", NEW."sentAt", NEW."sentById", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."siteId", OLD."partyId", OLD."shipmentId", OLD."warehouseSiteId", OLD."seq", OLD."pieces", OLD."shipTo", OLD."transportBy", OLD."packages",
        OLD."grossWeightKg", OLD."labelFileId", OLD."sentAt", OLD."sentById", OLD."createdAt") THEN
      RAISE EXCEPTION 'shipping: what left our warehouse stays as it was sent; only its note, its courier and number change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'shipping: the version of a sending from our warehouse goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."takenBackAt" IS NOT NULL THEN
      RAISE EXCEPTION 'shipping: a sending taken back stays as it is'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."transportBy" = 'CARRIER' AND btrim(coalesce(NEW."carrierName", '')) = '' THEN
      RAISE EXCEPTION 'shipping: a sending with a courier names it'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."takenBackAt" IS NULL) <> (NEW."takenBackById" IS NULL) OR (NEW."takenBackAt" IS NULL) <> (NEW."takenBackWhy" IS NULL)
     OR (NEW."takenBackWhy" IS NOT NULL AND length(btrim(NEW."takenBackWhy")) < 3) THEN
    RAISE EXCEPTION 'shipping: a sending is taken back with when, by whom and why'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."takenBackAt" IS NOT NULL THEN
    IF shipment_status IS DISTINCT FROM 'SHIPPED' THEN
      RAISE EXCEPTION 'shipping: the shipment is %; what left our warehouse is taken back only while it is SHIPPED', shipment_status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."ddtId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."tenantId" = NEW."tenantId" AND c."ddtId" = NEW."ddtId") THEN
      RAISE EXCEPTION 'shipping: the delivery note of a sending is annulled before the sending is taken back'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW."ddtId" IS DISTINCT FROM OLD."ddtId" THEN
    SELECT d."sourceType" AS kind, d."sourceId" AS source, EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."tenantId" = d."tenantId" AND c."ddtId" = d."id") AS annulled INTO note
      FROM "Ddt" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."ddtId";
    IF NOT FOUND OR note.kind IS DISTINCT FROM 'ShipmentWarehousePart' OR note.source IS DISTINCT FROM NEW."id" OR note.annulled
       OR (OLD."ddtId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."tenantId" = NEW."tenantId" AND c."ddtId" = OLD."ddtId")) THEN
      RAISE EXCEPTION 'shipping: a sending names its own delivery note, and another one only once the note before it is annulled'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW."labelFileId" IS NOT NULL THEN
    SELECT f."recordType" AS record_type, f."recordId" AS record, f."category"::text AS category, f."status"::text AS status INTO label
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."labelFileId";
    IF NOT FOUND OR label.record_type <> 'Shipment' OR label.record <> NEW."shipmentId" OR label.category IS DISTINCT FROM 'CUSTOMER_LABEL' OR label.status <> 'AVAILABLE' THEN
      RAISE EXCEPTION 'shipping: the courier''s label of a sending is a CUSTOMER_LABEL file of its shipment'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ShipmentWarehousePart_guard" AFTER INSERT OR UPDATE OR DELETE ON "ShipmentWarehousePart"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipment_warehouse_part_guard"();
CREATE TRIGGER "ShipmentWarehousePart_no_truncate" BEFORE TRUNCATE ON "ShipmentWarehousePart"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_shipment_warehouse_part_guard"();

CREATE FUNCTION "factory_shipment_warehouse_part_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  garments integer;
  gone bigint;
  numbered bigint;
  back boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'shipping: the pieces that left our warehouse stay as they were written'
      USING ERRCODE = 'restrict_violation';
  END IF;
  PERFORM 1 FROM "ShipmentWarehouseLeg" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."shipmentId" FOR UPDATE;
  SELECT p."takenBackAt" IS NOT NULL INTO back FROM "ShipmentWarehousePart" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partId";
  SELECT s."quantity" INTO garments FROM "ShipmentLine" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."shipmentLineId";
  SELECT coalesce(sum(l."quantity"), 0) INTO gone FROM "ShipmentWarehousePartLine" l
    JOIN "ShipmentWarehousePart" p ON p."tenantId" = l."tenantId" AND p."id" = l."partId"
   WHERE l."tenantId" = NEW."tenantId" AND l."shipmentLineId" = NEW."shipmentLineId" AND p."takenBackAt" IS NULL;
  IF back OR NEW."quantity" < 1 OR gone > garments THEN
    RAISE EXCEPTION 'shipping: % garments of a line of % would have left our warehouse', gone, garments
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO numbered FROM "GarmentSerial" g WHERE g."tenantId" = NEW."tenantId" AND g."shipmentLineId" = NEW."shipmentLineId";
  IF cardinality(coalesce(NEW."serials", '{}')) <> (CASE WHEN numbered = 0 THEN 0 ELSE NEW."quantity" END)
     OR (SELECT count(DISTINCT n) FROM unnest(NEW."serials") n) <> cardinality(coalesce(NEW."serials", '{}'))
     OR EXISTS (SELECT 1 FROM unnest(NEW."serials") n WHERE NOT EXISTS (
          SELECT 1 FROM "GarmentSerial" g WHERE g."tenantId" = NEW."tenantId" AND g."shipmentLineId" = NEW."shipmentLineId" AND g."serial" = n))
     OR EXISTS (SELECT 1 FROM "ShipmentWarehousePartLine" l JOIN "ShipmentWarehousePart" p ON p."tenantId" = l."tenantId" AND p."id" = l."partId"
                 WHERE l."tenantId" = NEW."tenantId" AND l."shipmentLineId" = NEW."shipmentLineId" AND l."id" <> NEW."id" AND p."takenBackAt" IS NULL AND l."serials" && NEW."serials") THEN
    RAISE EXCEPTION 'shipping: garments with a number of their own leave our warehouse by their numbers, each once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ShipmentWarehousePartLine_guard" AFTER INSERT OR UPDATE OR DELETE ON "ShipmentWarehousePartLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipment_warehouse_part_line_guard"();
CREATE TRIGGER "ShipmentWarehousePartLine_no_truncate" BEFORE TRUNCATE ON "ShipmentWarehousePartLine"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_shipment_warehouse_part_line_guard"();

CREATE FUNCTION "factory_shipment_warehouse_part_adds_up"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pieces integer;
  written bigint;
BEGIN
  SELECT p."pieces" INTO pieces FROM "ShipmentWarehousePart" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partId";
  SELECT coalesce(sum(l."quantity"), 0) INTO written FROM "ShipmentWarehousePartLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partId" = NEW."partId";
  IF pieces IS NOT NULL AND pieces <> written THEN
    RAISE EXCEPTION 'shipping: a sending of % pieces from our warehouse has lines of %', pieces, written
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "ShipmentWarehousePartLine_adds_up" AFTER INSERT ON "ShipmentWarehousePartLine"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "factory_shipment_warehouse_part_adds_up"();

-- =====================================================================================================================
-- REDEFINES factory_ddt_check (…_quality_plant_w2a_guards), its newest body.
CREATE OR REPLACE FUNCTION "factory_ddt_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  series_kind text;
  state text;
  parcels bigint;
  source_found boolean := false;
  source_company uuid;
  source_site uuid;
  source_party uuid;
  source_state text;
  repaired_unchecked boolean := false;
BEGIN
  -- W2a (LOG-056): a shipment, or another source record, exactly one.
  IF (NEW."shipmentId" IS NULL) = (NEW."sourceType" IS NULL) OR (NEW."sourceType" IS NULL) <> (NEW."sourceId" IS NULL) THEN
    RAISE EXCEPTION 'shipping: DDT % carries the goods of a shipment or of another source record (a type and an id), exactly one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."number") = '' OR btrim(NEW."appearance") = '' THEN
    RAISE EXCEPTION 'shipping: DDT % has a number and the goods'' appearance (DPR 472/1996)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reason" = 'OTHER' AND btrim(coalesce(NEW."reasonText", '')) = '' THEN
    RAISE EXCEPTION 'shipping: DDT % says its reason for the transport in words (causale OTHER)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."transportBy" = 'CARRIER'
     AND (NEW."carrier" IS NULL OR jsonb_typeof(NEW."carrier") <> 'object' OR btrim(coalesce(NEW."carrier" ->> 'name', '')) = '') THEN
    RAISE EXCEPTION 'shipping: DDT % names its carrier (DPR 472/1996: the carrier''s identity)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."packages" < 1 OR NEW."grossWeightKg" <= 0
     OR (NEW."netWeightKg" IS NOT NULL AND (NEW."netWeightKg" <= 0 OR NEW."netWeightKg" > NEW."grossWeightKg")) THEN
    RAISE EXCEPTION 'shipping: DDT % has packages from 1, a gross weight above 0 and a net weight above 0 and at most the gross', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."sender") <> 'object' OR jsonb_typeof(NEW."recipient") <> 'object'
     OR (NEW."destination" IS NOT NULL AND jsonb_typeof(NEW."destination") <> 'object')
     OR jsonb_typeof(NEW."lines") <> 'array' OR jsonb_array_length(NEW."lines") = 0 THEN
    RAISE EXCEPTION 'shipping: DDT % holds its sender, recipient (and place of delivery) as objects and its goods as a list of at least one line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."kind"::text INTO series_kind FROM "NumberSeries" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."numberSeriesId";
  IF FOUND AND series_kind <> 'DDT' THEN
    RAISE EXCEPTION 'shipping: DDT % is numbered from a DDT series, not a % series', NEW."id", series_kind
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."shipmentId" IS NOT NULL THEN
    SELECT sh."status"::text INTO state FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId";
    IF FOUND THEN
      IF state NOT IN ('PACKED', 'SHIPPED') THEN
        RAISE EXCEPTION 'shipping: shipment % is %; a DDT is issued for a PACKED or SHIPPED shipment', NEW."shipmentId", state
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT count(*) INTO parcels FROM "Parcel" p WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."shipmentId";
      IF parcels > 0 AND NEW."packages" <> parcels THEN
        RAISE EXCEPTION 'shipping: DDT % states % package(s); shipment % has % parcel(s)', NEW."id", NEW."packages", NEW."shipmentId", parcels
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- W2a (LOG-056): a DDT for another reason. A sale travels with its shipment; each source gives its own reasons (OTHER,
  -- in words, always); the source is of the DDT's company, site and party, in a state its goods leave in.
  IF NEW."sourceType" NOT IN ('SubcontractOrder', 'SupplierClaim', 'RepairOrder', 'ReturnAuthorisation', 'ShipmentWarehousePart') THEN -- parts
    RAISE EXCEPTION 'shipping: DDT % carries the goods of a %; a DDT without a shipment carries a subcontract order''s kit, a supplier claim''s return, a repair or a return', NEW."id", NEW."sourceType"
      USING ERRCODE = 'check_violation';
  END IF;
  -- parts: pieces that leave our warehouse on their own are sold; the one note without a shipment that is a sale.
  IF NEW."sourceType" = 'ShipmentWarehousePart' AND NEW."reason" <> 'SALE' THEN
    RAISE EXCEPTION 'shipping: DDT % of pieces that leave our warehouse gives the reason SALE, not %', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sourceType" <> 'ShipmentWarehousePart' AND NOT (NEW."reason" = 'OTHER'
          OR (NEW."sourceType" = 'SubcontractOrder' AND NEW."reason" = 'WORK_ON_ACCOUNT')
          OR (NEW."sourceType" = 'SupplierClaim' AND NEW."reason" = 'RETURN')
          OR (NEW."sourceType" = 'RepairOrder' AND NEW."reason" IN ('REPAIR', 'RETURN_FROM_WORK'))
          OR (NEW."sourceType" = 'ReturnAuthorisation' AND NEW."reason" = 'RETURN')) THEN
    RAISE EXCEPTION 'shipping: DDT % of a % gives the reason %; a subcontract kit goes on conto lavorazione (WORK_ON_ACCOUNT), a supplier claim''s goods and a return go back as RETURN, a repair as REPAIR or RETURN_FROM_WORK (OTHER in words for anything else)', NEW."id", NEW."sourceType", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sourceType" = 'ShipmentWarehousePart' THEN
    SELECT p."companyId", p."warehouseSiteId", p."partyId", CASE WHEN p."takenBackAt" IS NULL THEN 'SENT' ELSE 'TAKEN_BACK' END, true
      INTO source_company, source_site, source_party, source_state, source_found
      FROM "ShipmentWarehousePart" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."sourceId";
    IF source_found AND source_state <> 'SENT' THEN
      RAISE EXCEPTION 'shipping: the sending % was taken back; its pieces are in our warehouse', NEW."sourceId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."sourceType" = 'SubcontractOrder' THEN
    SELECT o."companyId", o."siteId", o."partyId", o."status"::text, true
      INTO source_company, source_site, source_party, source_state, source_found
      FROM "SubcontractOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."sourceId";
    IF source_found AND source_state NOT IN ('ISSUED', 'AT_WORKSHOP', 'PARTLY_RECEIVED') THEN
      RAISE EXCEPTION 'shipping: subcontract order % is %; its kit travels while it is ISSUED, AT_WORKSHOP or PARTLY_RECEIVED', NEW."sourceId", source_state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."sourceType" = 'SupplierClaim' THEN
    SELECT c."companyId", c."siteId", c."partyId", c."status"::text, true
      INTO source_company, source_site, source_party, source_state, source_found
      FROM "SupplierClaim" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."sourceId";
    IF source_found AND source_state NOT IN ('SENT', 'ACCEPTED') THEN
      RAISE EXCEPTION 'shipping: supplier claim % is %; its goods go back once it is SENT or ACCEPTED', NEW."sourceId", source_state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."sourceType" = 'RepairOrder' THEN
    SELECT r."companyId", r."siteId", r."partyId", r."stage"::text, true,
           (r."stage" = 'REPAIRED' AND r."safetyCheckRequired"
            AND (r."safetyCheckResult" IS DISTINCT FROM 'PASS' OR r."safetyCheckedAt" IS NULL OR r."safetyCheckedAt" < r."repairedAt"))
      INTO source_company, source_site, source_party, source_state, source_found, repaired_unchecked
      FROM "RepairOrder" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."sourceId";
    IF source_found AND source_state NOT IN ('RECEIVED', 'ESTIMATED', 'REPAIRED', 'SHIPPED') THEN
      RAISE EXCEPTION 'shipping: repair % is %; the garment goes back from RECEIVED, ESTIMATED or REPAIRED (a new DDT while SHIPPED replaces a cancelled one)', NEW."sourceId", source_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF source_found AND repaired_unchecked THEN
      RAISE EXCEPTION 'shipping: repair % is a repaired PPE garment; it goes back only after a passed safety check made after the repair', NEW."sourceId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT a."companyId", a."siteId", a."partyId", a."status"::text, true
      INTO source_company, source_site, source_party, source_state, source_found
      FROM "ReturnAuthorisation" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."sourceId";
    IF source_found AND source_state NOT IN ('RECEIVED', 'INSPECTED', 'CLOSED') THEN
      RAISE EXCEPTION 'shipping: return % is %; its goods are sent back once they arrived (RECEIVED, INSPECTED or CLOSED)', NEW."sourceId", source_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF source_found AND (source_company <> NEW."companyId" OR source_site <> NEW."siteId" OR source_party <> NEW."partyId") THEN
    RAISE EXCEPTION 'shipping: DDT % is of the company, site and party of its % %', NEW."id", NEW."sourceType", NEW."sourceId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT coalesce(source_found, false) AND "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") THEN
    RAISE EXCEPTION 'shipping: DDT % names % %, which is not a record of its tenant', NEW."id", NEW."sourceType", NEW."sourceId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- =====================================================================================================================
-- REDEFINES factory_shipment_warehouse_leg_guard (…_files_removed_guards), its newest body.
CREATE OR REPLACE FUNCTION "factory_shipment_warehouse_leg_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shipment_company uuid;
  shipment_party uuid;
  shipment_site uuid;
  shipment_status text;
  warehouse_kind text;
  warehouse_company uuid;
  label record;
  -- parts: the garments of the shipment, those that left with parts that stand, and whether a part was taken back.
  garments bigint;
  gone bigint;
  reopened boolean := false;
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
    -- parts: once pieces left on their own the leg ends when the last one left, and opens again when one of them is taken back.
    IF NEW."forwardedAt" IS DISTINCT FROM OLD."forwardedAt" THEN
      SELECT coalesce(sum(l."quantity"), 0) INTO garments FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."shipmentId";
      SELECT coalesce(sum(l."quantity") FILTER (WHERE p."takenBackAt" IS NULL), 0), coalesce(bool_or(p."takenBackAt" IS NOT NULL), false) INTO gone, reopened
        FROM "ShipmentWarehousePart" p LEFT JOIN "ShipmentWarehousePartLine" l ON l."tenantId" = p."tenantId" AND l."partId" = p."id"
       WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."shipmentId";
      IF NEW."forwardedAt" IS NOT NULL AND gone > 0 AND gone <> garments THEN
        RAISE EXCEPTION 'shipping: % of % garments of shipment % left our warehouse on their own; it is sent on when the last one left', gone, garments, NEW."shipmentId"
          USING ERRCODE = 'check_violation';
      END IF;
      reopened := reopened AND NEW."forwardedAt" IS NULL AND gone < garments AND shipment_status = 'SHIPPED';
    END IF;
    IF (OLD."arrivedAt" IS NOT NULL AND (NEW."arrivedAt", NEW."arrivedById", NEW."warehouseSiteId") IS DISTINCT FROM (OLD."arrivedAt", OLD."arrivedById", OLD."warehouseSiteId"))
       OR (OLD."forwardedAt" IS NOT NULL AND NOT reopened AND (NEW."forwardedAt", NEW."forwardedById", NEW."forwardedWithoutLabel", NEW."customerLabelFileId", NEW."customerLabelAt", NEW."customerLabelById")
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
