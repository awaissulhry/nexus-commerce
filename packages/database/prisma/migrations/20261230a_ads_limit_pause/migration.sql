-- At the month limit Nexus pauses the campaigns that very low bids cannot stop, and switches on again what it paused itself.
-- One new business-owned table with its notes (services/advertising/limit-pause.service.ts), and one empty list on the ads
-- switches: the markets where a person switched that off. No old row is written. The running release neither reads nor
-- writes either of them.

-- AlterTable
ALTER TABLE "AdsAutomationState" ADD COLUMN "goOnAtLimitMarkets" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "AdsLimitPause" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "capCents" INTEGER NOT NULL,
    "by" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "pausedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "arrivedAt" TIMESTAMP(3),
    "backAt" TIMESTAMP(3),
    "backWhy" TEXT,
    "backBy" TEXT,
    "askedAt" TIMESTAMP(3),
    "tries" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "endedAt" TIMESTAMP(3),
    "endedWhy" TEXT,
    "endedBy" TEXT,

    CONSTRAINT "AdsLimitPause_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdsLimitPause_campaignId_endedAt_idx" ON "AdsLimitPause"("campaignId", "endedAt");

-- CreateIndex
CREATE INDEX "AdsLimitPause_marketplace_month_idx" ON "AdsLimitPause"("marketplace", "month");

-- CreateIndex
CREATE INDEX "AdsLimitPause_workspaceId_idx" ON "AdsLimitPause"("workspaceId");

-- One open note for a campaign: two looks at the same moment never pause it twice (Prisma does not know a partial key).
CREATE UNIQUE INDEX "AdsLimitPause_one_open_per_campaign" ON "AdsLimitPause"("workspaceId", "campaignId") WHERE "endedAt" IS NULL;

-- Row-level security, as workspaceModelSql('AdsLimitPause') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AdsLimitPause" TO nexus_workspace_runtime;
ALTER TABLE "AdsLimitPause" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdsLimitPause" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AdsLimitPause";
CREATE POLICY nexus_workspace_isolation ON "AdsLimitPause" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsLimitPause"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AdsLimitPause"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AdsLimitPause";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AdsLimitPause" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
