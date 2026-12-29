-- Only a tablet that sits at no station stands at the warehouse: a line tablet, a line board and a person's own phone have places of their own.
ALTER TABLE "Device" ADD CONSTRAINT "Device_at_warehouse_check" CHECK (NOT "atWarehouse" OR ("stationId" IS NULL AND "mode" = 'STATION'));

-- The office says it, as it chooses the mode ("factory_device_mode_check"); the floor never does.
CREATE FUNCTION "factory_device_at_warehouse_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'factory_floor_runtime' THEN
    RAISE EXCEPTION 'devices: that device % stands at the warehouse is said in the office, never on the floor', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Device_at_warehouse_guard" BEFORE UPDATE ON "Device"
  FOR EACH ROW WHEN (NEW."atWarehouse" IS DISTINCT FROM OLD."atWarehouse") EXECUTE FUNCTION "factory_device_at_warehouse_guard"();
