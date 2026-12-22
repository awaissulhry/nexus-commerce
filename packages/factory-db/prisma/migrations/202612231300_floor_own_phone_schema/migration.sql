-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "staySignedIn" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "FloorSettings" ADD COLUMN     "emergencyConfirmedAt" TIMESTAMPTZ(3),
ADD COLUMN     "emergencyConfirmedById" UUID,
ADD COLUMN     "emergencyNumber" TEXT;

