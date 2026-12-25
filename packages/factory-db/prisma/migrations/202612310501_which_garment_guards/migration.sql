-- A number is one garment.
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_one_garment_check" CHECK ("garmentSerial" IS NULL OR "baseQuantity" = 1);
-- A move is never about itself.
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_of_move_check" CHECK ("ofMoveId" IS DISTINCT FROM "id");
