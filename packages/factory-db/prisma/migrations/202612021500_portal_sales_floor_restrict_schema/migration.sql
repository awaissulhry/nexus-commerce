-- AlterTable
ALTER TABLE "PortalOrderRequest" ADD COLUMN     "floorRestricted" BOOLEAN NOT NULL DEFAULT ('false'::text)::boolean,
ADD COLUMN     "floorRestrictedAt" TIMESTAMPTZ(3),
ADD COLUMN     "floorRestrictedById" UUID;

