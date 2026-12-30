-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "aloneYesList" INTEGER;

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "heardFrom" TEXT,
ADD COLUMN     "heardHow" TEXT,
ADD COLUMN     "heardOn" DATE;
