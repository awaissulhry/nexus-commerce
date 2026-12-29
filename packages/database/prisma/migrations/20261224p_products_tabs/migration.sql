-- Products and Listings tabs (Families, AI texts, Not listed yet; 24 December 2026) — additive only: new nullable or defaulted
-- columns and four new business-owned tables. No row is written or changed, nothing is sent.
--   CatalogOrganizeSession / …Change   who did it, the parents it made, and whether a size came in or went out
--   FamilySuggestionNo                 "No, this is not a family": Nexus does not suggest it again
--   ProductPlaceNo                     "Never on this place"
--   AiTextRun / AiTextDraft            texts an AI wrote and a person reads; deleted 30 days after they were asked for
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) grants + row-level security from workspaceModelSql(…).

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "CatalogOrganizeSession" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "createdByName" TEXT,
ADD COLUMN     "madeParentIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "CatalogOrganizeChange" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'IN';

-- CreateTable
CREATE TABLE "FamilySuggestionNo" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "parentId" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilySuggestionNo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPlaceNo" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductPlaceNo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTextRun" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "kinds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mode" TEXT NOT NULL DEFAULT 'EMPTY',
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTextRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTextDraft" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "productId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "accountId" TEXT,
    "language" TEXT NOT NULL,
    "kinds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "state" TEXT NOT NULL DEFAULT 'WAITS',
    "texts" JSONB,
    "facts" JSONB,
    "problem" TEXT,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "costUsd" DECIMAL(12,6),
    "seconds" INTEGER,
    "writtenAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    "takenCount" INTEGER NOT NULL DEFAULT 0,
    "leftCount" INTEGER NOT NULL DEFAULT 0,
    "undo" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTextDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FamilySuggestionNo_workspaceId_idx" ON "FamilySuggestionNo"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "FamilySuggestionNo_workspaceId_key_key" ON "FamilySuggestionNo"("workspaceId", "key");

-- CreateIndex
CREATE INDEX "ProductPlaceNo_workspaceId_idx" ON "ProductPlaceNo"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPlaceNo_workspaceId_productId_channel_marketplace_key" ON "ProductPlaceNo"("workspaceId", "productId", "channel", "marketplace");

-- CreateIndex
CREATE INDEX "AiTextRun_workspaceId_createdAt_idx" ON "AiTextRun"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "AiTextRun_expiresAt_idx" ON "AiTextRun"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiTextRun_workspaceId_requestKey_key" ON "AiTextRun"("workspaceId", "requestKey");

-- CreateIndex
CREATE INDEX "AiTextDraft_workspaceId_runId_position_idx" ON "AiTextDraft"("workspaceId", "runId", "position");

-- CreateIndex
CREATE INDEX "AiTextDraft_runId_idx" ON "AiTextDraft"("runId");

-- CreateIndex
CREATE INDEX "AiTextDraft_productId_idx" ON "AiTextDraft"("productId");

-- AddForeignKey
ALTER TABLE "AiTextDraft" ADD CONSTRAINT "AiTextDraft_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AiTextRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- (2) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "FamilySuggestionNo" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ProductPlaceNo" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AiTextRun" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AiTextDraft" TO nexus_workspace_runtime;

ALTER TABLE "FamilySuggestionNo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FamilySuggestionNo" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "FamilySuggestionNo";
CREATE POLICY nexus_workspace_isolation ON "FamilySuggestionNo" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FamilySuggestionNo"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "FamilySuggestionNo"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "FamilySuggestionNo";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "FamilySuggestionNo" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "ProductPlaceNo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductPlaceNo" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "ProductPlaceNo";
CREATE POLICY nexus_workspace_isolation ON "ProductPlaceNo" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ProductPlaceNo"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "ProductPlaceNo"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "ProductPlaceNo";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "ProductPlaceNo" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "AiTextRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiTextRun" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AiTextRun";
CREATE POLICY nexus_workspace_isolation ON "AiTextRun" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AiTextRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AiTextRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AiTextRun";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AiTextRun" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "AiTextDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiTextDraft" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AiTextDraft";
CREATE POLICY nexus_workspace_isolation ON "AiTextDraft" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AiTextDraft"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AiTextDraft"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AiTextDraft";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AiTextDraft" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"AiTextRun","from":"runId","to":"id"}]');
