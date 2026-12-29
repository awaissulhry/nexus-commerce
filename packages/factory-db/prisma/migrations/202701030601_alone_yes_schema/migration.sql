-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "aloneYesAt" TIMESTAMPTZ(3),
ADD COLUMN     "aloneYesById" UUID,
ADD COLUMN     "aloneYesOffAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "ApprovalTask" ADD COLUMN     "decidedAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PaymentProposal" ADD COLUMN     "approvedAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SupplierInvoice" ADD COLUMN     "approvedAlone" BOOLEAN NOT NULL DEFAULT false;
