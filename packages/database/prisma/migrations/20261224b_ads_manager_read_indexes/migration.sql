-- Two indexes for the lists of the Ad Manager (apps/api/src/services/advertising/manager/): they sum every campaign, ad,
-- keyword or search of a business over a window of days, and until now nothing led to "this business, this kind, these days".
-- Measured on made-up data (5,000 campaigns, 90 days, 2.6 million rows): all campaigns 4.8 s -> 0.4 s; the searches a third less.
-- Additive only. Plain CREATE INDEX (Prisma runs a migration in a transaction, so no CONCURRENTLY): the build holds the
-- writes of the nightly report intake for seconds. No new model, no policy.
-- CreateIndex
CREATE INDEX "AmazonAdsDailyPerformance_workspaceId_entityType_date_idx" ON "AmazonAdsDailyPerformance"("workspaceId", "entityType", "date");

-- CreateIndex
CREATE INDEX "AmazonAdsSearchTerm_workspaceId_date_idx" ON "AmazonAdsSearchTerm"("workspaceId", "date");
