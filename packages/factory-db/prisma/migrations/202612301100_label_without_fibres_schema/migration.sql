-- AlterEnum
ALTER TYPE "HoldPassKind" ADD VALUE 'LABEL_FIBRES';

-- AlterTable
ALTER TABLE "HoldPass" ADD COLUMN     "named" TEXT[] DEFAULT ARRAY[]::TEXT[];
