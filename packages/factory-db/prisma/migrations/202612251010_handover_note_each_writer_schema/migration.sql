-- A handover note never goes over another person's words: one note for each writer of a line's or a team's shift.
-- The two wider rules go first; what stands today fits the narrower ones as it is.

-- DropIndex
DROP INDEX "HandoverNote_tenantId_lineId_shiftDate_shiftLabel_key";

-- DropIndex
DROP INDEX "HandoverNote_tenantId_teamId_shiftDate_shiftLabel_key";

-- CreateIndex
CREATE UNIQUE INDEX "HandoverNote_tenantId_lineId_shiftDate_shiftLabel_createdBy_key" ON "HandoverNote"("tenantId", "lineId", "shiftDate", "shiftLabel", "createdById");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverNote_tenantId_teamId_shiftDate_shiftLabel_createdBy_key" ON "HandoverNote"("tenantId", "teamId", "shiftDate", "shiftLabel", "createdById");
