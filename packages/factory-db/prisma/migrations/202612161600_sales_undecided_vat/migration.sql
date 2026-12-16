-- AlterTable
ALTER TABLE "QuoteLine" ALTER COLUMN "vatRatePct" DROP NOT NULL;

-- AlterTable
ALTER TABLE "QuoteVersion" ALTER COLUMN "taxMode" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SalesOrder" ALTER COLUMN "taxMode" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SalesOrderLine" ALTER COLUMN "vatRatePct" DROP NOT NULL;

