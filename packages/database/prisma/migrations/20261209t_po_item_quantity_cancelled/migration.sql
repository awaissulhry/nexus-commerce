-- Inbound close short (docs/fulfillment-redesign/inbound/plan.md §4 and §7): a shipment closed with units missing closes
-- those units on the PO line too, so the shortfall stops counting as stock on order. Additive: a new column, 0 for
-- every row today (nothing was ever closed short), no data change.
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "quantityCancelled" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_quantityCancelled_check" CHECK ("quantityCancelled" >= 0);
