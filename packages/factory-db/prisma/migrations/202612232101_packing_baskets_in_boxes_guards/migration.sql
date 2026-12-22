-- Written by hand (Prisma does not model checks or triggers), after the generated …_packing_baskets_in_boxes_schema and before the policy
-- migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- Which basket lies in which carton (packing.prisma ParcelBasket). ADDITIVE: no earlier function is redefined, no earlier row changes.
-- apps/factory-api checks everything first and answers in words; these rules are the last word, for every login. Refusals are
-- check_violation (SQLSTATE 23514), in the words "packing: …" the API passes on.
--
--   ParcelBasket   written and removed only while its shipment is a DRAFT, never changed (another number of garments is a new row); it
--                  holds from 1 to all garments of the basket; the basket is of the cell it names, and the shipment carries that cell; over
--                  its cartons that are still going (cancelled and returned shipments left out) a basket never holds more than its garments.
--                  Removing an empty carton takes its rows with it.

CREATE FUNCTION "factory_parcel_basket_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part_of uuid;
  state text;
  basket record;
  inside bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'packing: basket % in carton % never changes: take it out and scan it again', OLD."bundleId", OLD."parcelId"
      USING ERRCODE = 'check_violation';
  END IF;
  part_of := CASE WHEN TG_OP = 'DELETE' THEN OLD."shipmentId" ELSE NEW."shipmentId" END;
  SELECT sh."status"::text INTO state FROM "Shipment" sh WHERE sh."tenantId" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenantId" ELSE NEW."tenantId" END) AND sh."id" = part_of;
  IF state IS NOT NULL AND state <> 'DRAFT' THEN
    RAISE EXCEPTION 'packing: shipment % is %; what lies in its cartons changes only while it is a DRAFT', part_of, state
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- One scan of a basket at a time, whatever shipment it is for.
  PERFORM pg_advisory_xact_lock(hashtextextended('factory.basket-in-cartons|' || NEW."tenantId"::text || '|' || NEW."bundleId"::text, 0));
  SELECT b."quantity", b."workOrderSizeId" AS cell, b."status"::text AS status INTO basket
    FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId";
  IF basket IS NULL OR basket.cell <> NEW."workOrderSizeId" OR basket.status = 'VOID' THEN
    RAISE EXCEPTION 'packing: basket % is no live basket of that colour and size', NEW."bundleId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."shipmentId" AND l."workOrderSizeId" = NEW."workOrderSizeId") THEN
    RAISE EXCEPTION 'packing: shipment % carries no garment of that colour and size', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(other."quantity"), 0) INTO inside
    FROM "ParcelBasket" other
    JOIN "Shipment" sh ON sh."tenantId" = other."tenantId" AND sh."id" = other."shipmentId"
   WHERE other."tenantId" = NEW."tenantId" AND other."bundleId" = NEW."bundleId" AND other."id" <> NEW."id" AND sh."status" NOT IN ('CANCELLED', 'RETURNED');
  IF NEW."quantity" < 1 OR inside + NEW."quantity" > basket.quantity THEN
    RAISE EXCEPTION 'packing: basket % holds % garments, % of them lie in cartons: not % more', NEW."bundleId", basket.quantity, inside, NEW."quantity"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ParcelBasket_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ParcelBasket"
  FOR EACH ROW EXECUTE FUNCTION "factory_parcel_basket_guard"();
CREATE TRIGGER "ParcelBasket_no_truncate" BEFORE TRUNCATE ON "ParcelBasket"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_packing_refuse_truncate"();
