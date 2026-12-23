-- AlterTable
ALTER TABLE "FloorSession" ADD COLUMN     "helpDay" DATE,
ADD COLUMN     "helpTeamId" UUID;

-- AddForeignKey
ALTER TABLE "FloorSession" ADD CONSTRAINT "FloorSession_tenantId_siteId_helpTeamId_fkey" FOREIGN KEY ("tenantId", "siteId", "helpTeamId") REFERENCES "Team"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
