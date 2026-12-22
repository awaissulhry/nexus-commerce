-- AlterTable
ALTER TABLE "PasswordReset" ADD COLUMN     "codeHash" TEXT,
ADD COLUMN     "failedCodes" INTEGER NOT NULL DEFAULT 0;

