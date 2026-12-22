-- A garment label is on the basket it was printed for: each entry of the label log may name it. So the labels of a basket that still waits
-- for its paper never hide that another basket of the same size was released without. Null: of no basket that is known (every row there is, a
-- whole lot, and what somebody says of a size). A garment with its own serial names its basket on the serial already.
ALTER TABLE "GarmentLabelPrint" ADD COLUMN "bundleId" UUID;
CREATE INDEX "GarmentLabelPrint_tenantId_bundleId_idx" ON "GarmentLabelPrint"("tenantId", "bundleId");
ALTER TABLE "GarmentLabelPrint" ADD CONSTRAINT "GarmentLabelPrint_tenantId_siteId_workOrderId_bundleId_fkey" FOREIGN KEY ("tenantId", "siteId", "workOrderId", "bundleId") REFERENCES "Bundle"("tenantId", "siteId", "workOrderId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- The basket is of the size its labels are for, and only labels of a BATCH style name one here.
CREATE FUNCTION "factory_garment_label_print_basket_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  basket_cell uuid;
BEGIN
  IF NEW."tracking" = 'SERIAL' THEN
    RAISE EXCEPTION 'production: label print % is of a style traced by serial; its serials name their baskets', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT b."workOrderSizeId" INTO basket_cell FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
  -- Outside this session's scope the policies and the reference refuse the row.
  IF FOUND AND basket_cell <> NEW."workOrderSizeId" THEN
    RAISE EXCEPTION 'production: label print % names basket %, which is of another size', NEW."id", NEW."bundleId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "GarmentLabelPrint_basket_check" BEFORE INSERT ON "GarmentLabelPrint"
  FOR EACH ROW WHEN (NEW."bundleId" IS NOT NULL) EXECUTE FUNCTION "factory_garment_label_print_basket_check"();
