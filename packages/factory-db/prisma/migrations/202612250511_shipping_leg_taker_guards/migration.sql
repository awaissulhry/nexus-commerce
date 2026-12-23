-- A whole box the customer fetches at our warehouse: who took it, and the plate, stand on its leg, as a shipment's own collection does. Written with
-- the press that sends it on, never before and never changed after; a leg that opens again names nobody. A trigger of its own: the leg's guard stays.

CREATE FUNCTION "factory_shipment_warehouse_leg_taker_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."collectedByName" IS NOT NULL OR NEW."vehiclePlate" IS NOT NULL) AND NEW."forwardedAt" IS NULL THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % names who took the goods only once they were sent on', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."vehiclePlate" IS NOT NULL AND NEW."collectedByName" IS NULL THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % names a plate only with who took the goods', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."collectedByName", 200, false) THEN
    RAISE EXCEPTION 'shipping: who took the goods of shipment % is 1 to 200 characters on one line', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."vehiclePlate" IS NOT NULL AND NEW."vehiclePlate" !~ '^[A-Z0-9][A-Z0-9 -]{0,19}$' THEN
    RAISE EXCEPTION 'shipping: the plate of the vehicle that took the goods of shipment % is 1 to 20 capitals, digits, spaces or hyphens', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."forwardedAt" IS NOT NULL AND NEW."forwardedAt" IS NOT NULL
     AND (NEW."collectedByName", NEW."vehiclePlate") IS DISTINCT FROM (OLD."collectedByName", OLD."vehiclePlate") THEN
    RAISE EXCEPTION 'shipping: who took the goods of shipment % is written with the press that sent them on and never changes', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ShipmentWarehouseLeg_taker_check" AFTER INSERT OR UPDATE OF "collectedByName", "vehiclePlate", "forwardedAt" ON "ShipmentWarehouseLeg"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipment_warehouse_leg_taker_check"();
