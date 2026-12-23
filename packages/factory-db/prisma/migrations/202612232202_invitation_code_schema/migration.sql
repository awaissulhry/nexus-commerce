-- The code the office tells a new person beside the mailed invitation, and how often a wrong one was typed.
ALTER TABLE "Invitation" ADD COLUMN     "codeHash" TEXT,
ADD COLUMN     "failedCodes" INTEGER NOT NULL DEFAULT 0;
