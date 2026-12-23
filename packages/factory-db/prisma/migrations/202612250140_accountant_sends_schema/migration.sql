-- Who gives a company's invoices to the tax office: the app, or its accountant (one word for the company, not one for each invoice).
ALTER TABLE "CompanyEInvoiceSettings" ADD COLUMN "accountantSends" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "accountantSince" TIMESTAMPTZ(3),
ADD COLUMN "accountantUntil" TIMESTAMPTZ(3);
