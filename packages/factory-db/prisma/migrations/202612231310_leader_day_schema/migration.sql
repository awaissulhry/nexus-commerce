-- AlterEnum
ALTER TYPE "FloorLateState" ADD VALUE 'TAKEN_BACK';

-- AlterTable
ALTER TABLE "HandoverNote" ADD COLUMN     "seenAt" TIMESTAMPTZ(3),
ADD COLUMN     "takenBackAt" TIMESTAMPTZ(3),
ADD COLUMN     "teamId" UUID,
ALTER COLUMN "lineId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "HandoverNote_tenantId_teamId_shiftDate_shiftLabel_key" ON "HandoverNote"("tenantId", "teamId", "shiftDate", "shiftLabel");

-- AddForeignKey
ALTER TABLE "HandoverNote" ADD CONSTRAINT "HandoverNote_tenantId_siteId_teamId_fkey" FOREIGN KEY ("tenantId", "siteId", "teamId") REFERENCES "Team"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

