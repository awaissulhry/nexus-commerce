-- CreateEnum
CREATE TYPE "ApprovalHoldState" AS ENUM ('WAITING', 'GIVEN', 'TAKEN_BACK', 'REFUSED');

-- AlterEnum
ALTER TYPE "PaymentNoticeState" ADD VALUE 'TAKEN_BACK';

-- AlterTable
ALTER TABLE "AgreedPrice" ADD COLUMN     "yesHeldById" UUID,
ADD COLUMN     "yesHeldUntil" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "PaymentNotice" ADD COLUMN     "invoiceId" UUID,
ADD COLUMN     "takenBackAt" TIMESTAMPTZ(3),
ADD COLUMN     "takenBackById" UUID;

-- AlterTable
ALTER TABLE "PortalOrderRequest" ADD COLUMN     "discardAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "ApprovalAnswerHold" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "decision" "ApprovalStatus" NOT NULL,
    "answer" TEXT,
    "heldById" UUID NOT NULL,
    "signedAs" TEXT NOT NULL,
    "requestVersion" INTEGER NOT NULL,
    "seesPrices" BOOLEAN NOT NULL DEFAULT false,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "state" "ApprovalHoldState" NOT NULL DEFAULT 'WAITING',
    "finalAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalAnswerHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalAnswerHold_tenantId_requestId_state_idx" ON "ApprovalAnswerHold"("tenantId", "requestId", "state");

-- CreateIndex
CREATE INDEX "ApprovalAnswerHold_tenantId_partyId_state_finalAt_idx" ON "ApprovalAnswerHold"("tenantId", "partyId", "state", "finalAt");

-- CreateIndex
CREATE INDEX "PaymentNotice_tenantId_invoiceId_state_idx" ON "PaymentNotice"("tenantId", "invoiceId", "state");

-- AddForeignKey
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_tenantId_partyId_requestId_fkey" FOREIGN KEY ("tenantId", "partyId", "requestId") REFERENCES "ApprovalRequest"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ApprovalAnswerHold" ADD CONSTRAINT "ApprovalAnswerHold_tenantId_heldById_fkey" FOREIGN KEY ("tenantId", "heldById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PaymentNotice" ADD CONSTRAINT "PaymentNotice_tenantId_companyId_partyId_invoiceId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "invoiceId") REFERENCES "Invoice"("tenantId", "companyId", "buyerPartyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

