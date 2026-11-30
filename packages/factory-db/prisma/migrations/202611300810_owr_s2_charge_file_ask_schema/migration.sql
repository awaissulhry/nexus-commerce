-- AlterEnum
ALTER TYPE "SalesFeeKind" ADD VALUE 'CHARGE';

-- AlterTable
ALTER TABLE "CustomerFileAsk" ADD COLUMN     "acceptedAt" TIMESTAMPTZ(3),
ADD COLUMN     "acceptedById" UUID,
ADD COLUMN     "askedAgainAt" TIMESTAMPTZ(3),
ADD COLUMN     "askedAgainWhy" TEXT,
ADD COLUMN     "rounds" INTEGER NOT NULL DEFAULT ('1'::text)::integer;

