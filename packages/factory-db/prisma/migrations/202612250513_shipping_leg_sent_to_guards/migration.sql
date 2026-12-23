-- The address goods went on to from our own warehouse stands on the leg, written with the press that sent them on: a label or a customs paper made
-- later says where the box really goes, whatever the order's address becomes. Never before the press, never changed after it.

CREATE FUNCTION "factory_shipment_warehouse_leg_sent_to_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."sentTo" IS NOT NULL AND (NEW."forwardedAt" IS NULL OR jsonb_typeof(NEW."sentTo") <> 'object') THEN
    RAISE EXCEPTION 'shipping: the warehouse leg of shipment % keeps the address the goods went on to, only once they were sent on', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."forwardedAt" IS NOT NULL AND NEW."forwardedAt" IS NOT NULL AND NEW."sentTo" IS DISTINCT FROM OLD."sentTo" THEN
    RAISE EXCEPTION 'shipping: the address the goods of shipment % went on to is written with the press that sent them on and never changes', NEW."shipmentId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ShipmentWarehouseLeg_sent_to_check" AFTER INSERT OR UPDATE OF "sentTo", "forwardedAt" ON "ShipmentWarehouseLeg"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipment_warehouse_leg_sent_to_check"();
