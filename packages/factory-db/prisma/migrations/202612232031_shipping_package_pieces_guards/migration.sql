-- A customer's package asks for some pieces of a box that lies in our warehouse, not only for the whole box (schema
-- …_shipping_package_pieces_schema: PackageLine "boxPieces", "warehousePartId").
--   PackageLine_box_pieces_check    some pieces are always of a named box; only they leave with a sending of their own
--   factory_package_line_guard      REDEFINED (…_packages_guards, its newest body), word for word but for the lines marked pieces: whether the
--                                   whole box or some pieces were asked never changes; the sending of a line is one of its own box
--   factory_shipment_warehouse_part_guard  REDEFINED (…_shipping_warehouse_parts_guards, its newest body), word for word but for the lines marked
--                                   arrived: a sending arrived, and is said not to have, while it is not taken back; who fetched it is
--                                   named once, as it was sent
-- Lock: a sending and the line that names it are written in one command, under the shipment's row and the customer's lock.

ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_box_pieces_check" CHECK ((NOT "boxPieces" OR "warehouseShipmentId" IS NOT NULL) AND ("warehousePartId" IS NULL OR "boxPieces"));

CREATE OR REPLACE FUNCTION "factory_package_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  package_company uuid;
  asked record;
  other record;
  sending record; -- pieces
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'packages: line % of a package is taken out, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."packageId", NEW."seq", NEW."place", NEW."warehouseShipmentId", NEW."boxPieces", NEW."salesOrderLineId", NEW."size", NEW."quantity", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."partyId", OLD."packageId", OLD."seq", OLD."place", OLD."warehouseShipmentId", OLD."boxPieces", OLD."salesOrderLineId", OLD."size", OLD."quantity", OLD."createdAt") THEN
      RAISE EXCEPTION 'packages: what was asked on line % never changes: the line is taken out and another one asked', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- pieces: a line knows the sending its pieces left our warehouse with: of the same shipment, standing, while the answer says that they go.
  IF NEW."warehousePartId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."warehousePartId" IS DISTINCT FROM OLD."warehousePartId") THEN
    SELECT s."shipmentId" AS shipment, s."takenBackAt" AS back INTO sending
      FROM "ShipmentWarehousePart" s WHERE s."tenantId" = NEW."tenantId" AND s."partyId" = NEW."partyId" AND s."id" = NEW."warehousePartId";
    IF sending.shipment IS DISTINCT FROM NEW."warehouseShipmentId" OR sending.back IS NOT NULL OR NEW."answer" IS DISTINCT FROM 'KEEP' OR NEW."takenOutAt" IS NOT NULL THEN
      RAISE EXCEPTION 'packages: line % left our warehouse with a sending of its own box that stands, and only once it was answered that it goes', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT p."companyId" INTO package_company FROM "Package" p WHERE p."tenantId" = NEW."tenantId" AND p."partyId" = NEW."partyId" AND p."id" = NEW."packageId";
  SELECT l."companyId", l."styleId", l."colourwayId", l."measurementProfileId", l."kind"::text AS kind INTO asked
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."salesOrderLineId";
  IF asked."companyId" IS NOT NULL AND package_company IS NOT NULL AND asked."companyId" <> package_company THEN
    RAISE EXCEPTION 'packages: line % asks for a piece another company sold: a package holds the pieces of one company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."insteadSalesOrderLineId" IS NOT NULL THEN
    SELECT l."companyId", l."styleId", l."colourwayId", l."measurementProfileId", l."kind"::text AS kind INTO other
      FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."insteadSalesOrderLineId";
    IF other."companyId" IS NOT NULL AND package_company IS NOT NULL AND other."companyId" <> package_company THEN
      RAISE EXCEPTION 'packages: line % is answered with a piece another company sold: a package holds the pieces of one company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- "The same piece" goes without the customer's yes, so it is one: the same product, colour and size, never made to measure.
    IF NEW."answer" = 'SAME_PIECE' AND other."styleId" IS NOT NULL AND asked."styleId" IS NOT NULL
       AND ((other."styleId", other."colourwayId", NEW."insteadSize") IS DISTINCT FROM (asked."styleId", asked."colourwayId", NEW."size")
            OR other.kind = 'MADE_TO_MEASURE' OR asked.kind = 'MADE_TO_MEASURE') THEN
      RAISE EXCEPTION 'packages: line % calls another piece the same: the same product, colour and size (never made to measure), else the customer says yes to it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_shipment_warehouse_part_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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
    IF NEW."companyId" <> shipment_company OR NEW."version" <> 1 OR NEW."takenBackAt" IS NOT NULL OR NEW."arrivedAt" IS NOT NULL OR NEW."ddtId" IS NOT NULL THEN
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
    IF (NEW."id", NEW."companyId", NEW."siteId", NEW."partyId", NEW."shipmentId", NEW."warehouseSiteId", NEW."seq", NEW."pieces", NEW."shipTo", NEW."transportBy", NEW."collectedByName", NEW."vehiclePlate", NEW."packages",
        NEW."grossWeightKg", NEW."labelFileId", NEW."sentAt", NEW."sentById", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."siteId", OLD."partyId", OLD."shipmentId", OLD."warehouseSiteId", OLD."seq", OLD."pieces", OLD."shipTo", OLD."transportBy", OLD."collectedByName", OLD."vehiclePlate", OLD."packages",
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
  -- arrived: only goods the customer fetches name who took them; those of before this rule say none.
  IF NEW."transportBy" <> 'RECIPIENT' AND (NEW."collectedByName" IS NOT NULL OR NEW."vehiclePlate" IS NOT NULL) THEN
    RAISE EXCEPTION 'shipping: only a sending the customer fetches names who took it'
      USING ERRCODE = 'check_violation';
  END IF;
  -- arrived: when and who together, never before it left, and never of what is taken back.
  IF (NEW."arrivedAt" IS NULL) <> (NEW."arrivedById" IS NULL) OR (NEW."arrivedAt" IS NOT NULL AND (NEW."arrivedAt" < NEW."sentAt" OR NEW."takenBackAt" IS NOT NULL)) THEN
    RAISE EXCEPTION 'shipping: a sending arrived with when and who says so, after it left, and what arrived is not taken back'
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
