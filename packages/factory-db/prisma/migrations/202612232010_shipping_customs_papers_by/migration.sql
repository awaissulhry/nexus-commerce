-- CreateEnum
CREATE TYPE "CustomsPapersBy" AS ENUM ('AGENT', 'US');

-- AlterTable
ALTER TABLE "ShippingSettings" ADD COLUMN     "customsPapersBy" "CustomsPapersBy" NOT NULL DEFAULT 'AGENT';

