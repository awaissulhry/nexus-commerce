-- A paper for the tax office does not go with its order (25 December 2026).
--
-- Until now an order that was deleted for good took its invoice with it, and a refund took its credit note (ON DELETE CASCADE).
-- Such a paper must stay ten years. Now the database refuses to delete an order that still has an invoice, and a refund that still
-- has a credit note. The code asks first and says why (services/orders/order-retention.ts); this holds every way the code forgets.
--
-- No row is read differently or changed, no column changes. The code before this change is refused where it deleted a paper before.
-- Each key is replaced NOT VALID and then checked, so writes do not wait for a full scan. It can run twice.

ALTER TABLE "FiscalInvoice" DROP CONSTRAINT IF EXISTS "FiscalInvoice_orderId_fkey";
ALTER TABLE "FiscalInvoice" ADD CONSTRAINT "FiscalInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalInvoice" VALIDATE CONSTRAINT "FiscalInvoice_orderId_fkey";

ALTER TABLE "CreditNote" DROP CONSTRAINT IF EXISTS "CreditNote_refundId_fkey";
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CreditNote" VALIDATE CONSTRAINT "CreditNote_refundId_fkey";
