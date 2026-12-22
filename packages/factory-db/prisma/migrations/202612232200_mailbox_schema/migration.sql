-- CreateEnum
CREATE TYPE "EmailWaitReason" AS ENUM ('DAILY_LIMIT', 'PAUSED', 'SIGN_IN', 'NO_ANSWER', 'NOT_NOW');

-- AlterEnum
ALTER TYPE "IntegrationProvider" ADD VALUE 'MAILBOX';

-- AlterTable
ALTER TABLE "EmailOutbound" ADD COLUMN     "failureCode" TEXT,
ADD COLUMN     "textKept" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "waitingFor" "EmailWaitReason",
ADD COLUMN     "waitingSince" TIMESTAMPTZ(3);

