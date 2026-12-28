-- Who buys, on the papers for the tax office (24 December 2026): three empty columns. No old row is written, no old column changes.
--   Order.invoiceBuyer       the name and address for the invoice, typed by a person when the channel gave none (Amazon never does)
--   FiscalInvoice.words      who buys and what each line is called, kept with the number as its sums are; null = numbered before
--   CreditNote.words         the same for a credit note
-- They hold personal data: the database client leaves them out of every answer that does not ask for them by name.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceBuyer" JSONB;

-- AlterTable
ALTER TABLE "FiscalInvoice" ADD COLUMN     "words" JSONB;

-- AlterTable
ALTER TABLE "CreditNote" ADD COLUMN     "words" JSONB;
