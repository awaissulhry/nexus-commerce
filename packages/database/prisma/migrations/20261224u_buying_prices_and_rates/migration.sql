-- Buying: a price that is 0 on purpose, and a cost that is not sure (24 December 2026). Additive only: four new columns, no old
-- row is written, no old column changes. The version before this one runs with them too.
--   PurchaseOrderItem.freeOfCharge   a person marked the line "Free of charge"; else a price of 0 is "not known" and the order stays
--   PoTemplateItem.freeOfCharge      the same mark on a line of a repeat list
--   StockCostLayer.costUnsure        why the cost of these pieces is an estimate (NO_RATE, NO_PRICE, NO_COST); null = it is right
--   InboundShipment.exchangeRateOf   the day of the stored rate that was taken when the goods came in; null = typed by a person

-- AlterTable
ALTER TABLE "PurchaseOrderItem" ADD COLUMN     "freeOfCharge" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PoTemplateItem" ADD COLUMN     "freeOfCharge" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StockCostLayer" ADD COLUMN     "costUnsure" TEXT;

-- AlterTable
ALTER TABLE "InboundShipment" ADD COLUMN     "exchangeRateOf" TIMESTAMP(3);
