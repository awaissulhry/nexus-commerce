-- Publish on a day (28 December 2026): a publish that a person reviewed and planned for a later hour. One new business-owned
-- table and nothing else: no row is read differently and nothing goes to a channel by this step. The running release neither
-- reads nor writes it (services/publish-plan/run.service.ts, jobs/planned-publish.job.ts).

-- CreateTable
CREATE TABLE "PlannedPublish" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "familySku" TEXT NOT NULL,
    "familyName" TEXT,
    "groupId" TEXT,
    "request" JSONB NOT NULL,
    "seen" JSONB NOT NULL,
    "places" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "summary" TEXT NOT NULL,
    "goesAt" TIMESTAMP(3) NOT NULL,
    "day" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "personId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "checkToken" TEXT,
    "checkUntil" TIMESTAMP(3),
    "tries" INTEGER NOT NULL DEFAULT 0,
    "nextTryAt" TIMESTAMP(3),
    "askedAt" TIMESTAMP(3),
    "askKind" TEXT,
    "askWhy" JSONB,
    "sentAt" TIMESTAMP(3),
    "batchId" TEXT,
    "result" TEXT,
    "resultWords" TEXT,
    "resultAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedById" TEXT,

    CONSTRAINT "PlannedPublish_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlannedPublish_workspaceId_idx" ON "PlannedPublish"("workspaceId");

-- CreateIndex
CREATE INDEX "PlannedPublish_workspaceId_status_goesAt_idx" ON "PlannedPublish"("workspaceId", "status", "goesAt");

-- CreateIndex
CREATE INDEX "PlannedPublish_workspaceId_familyId_idx" ON "PlannedPublish"("workspaceId", "familyId");

-- Row-level security, as workspaceModelSql('PlannedPublish') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PlannedPublish" TO nexus_workspace_runtime;
ALTER TABLE "PlannedPublish" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlannedPublish" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "PlannedPublish";
CREATE POLICY nexus_workspace_isolation ON "PlannedPublish" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PlannedPublish"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PlannedPublish"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "PlannedPublish";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "PlannedPublish" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
