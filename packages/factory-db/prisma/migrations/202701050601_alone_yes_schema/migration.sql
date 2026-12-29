-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "aloneYesAt" TIMESTAMPTZ(3),
ADD COLUMN     "aloneYesById" UUID,
ADD COLUMN     "aloneYesOffAt" TIMESTAMPTZ(3),
ADD COLUMN     "aloneSaidAt" TIMESTAMPTZ(3),
ADD COLUMN     "aloneSaidById" UUID,
ADD COLUMN     "aloneUntold" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "ApprovalTask" ADD COLUMN     "decidedAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PaymentProposal" ADD COLUMN     "approvedAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SupplierInvoice" ADD COLUMN     "approvedAlone" BOOLEAN NOT NULL DEFAULT false;
