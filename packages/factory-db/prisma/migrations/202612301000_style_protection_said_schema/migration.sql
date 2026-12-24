-- The rows of before were said, but for those the next step finds (202612301001); from now on who does not say it writes "not said".
-- AlterTable
ALTER TABLE "Style" ADD COLUMN     "protectionSaid" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Style" ALTER COLUMN "protectionSaid" SET DEFAULT false;
