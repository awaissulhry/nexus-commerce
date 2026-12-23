-- AlterTable
ALTER TABLE "FloorSession" ADD COLUMN     "helpSaidAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Inspection" ADD COLUMN     "lotBaskets" JSONB;
