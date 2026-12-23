-- AlterTable
ALTER TABLE "BankMatch" ADD COLUMN     "moreSupplierInvoiceIds" UUID[] DEFAULT ARRAY[]::UUID[];
