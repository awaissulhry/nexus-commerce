-- A tablet of the warehouse: the office said so, so nobody asks again for its station.
ALTER TABLE "Device" ADD COLUMN     "atWarehouse" BOOLEAN NOT NULL DEFAULT false;
