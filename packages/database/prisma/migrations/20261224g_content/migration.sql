-- Content (Library, A+ content, Brand Story, Brand kit; 24 December 2026) — additive only: new nullable or defaulted columns
-- and three new business-owned tables. No row is written or changed, nothing is sent.
--   APlusContent           stays the one table of A+ documents and now holds Brand Stories too (kind): what Amazon said last
--                          (amazon…), the account, the way across countries (masterContentId) and the counter of changes
--   AplusSend              one press of "Send to Amazon" as a job · AplusRead: when a market was read from Amazon last
--   LibraryRemoval         the bin of library files · ProductImage / DigitalAsset: name, folder, tags, alt text, prints
--   TerminologyPreference  words to avoid (kind) and the English word · BrandVoice: the voice in English
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) grants + row-level security from workspaceModelSql(…).

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "DigitalAsset" ADD COLUMN     "altByLanguage" JSONB,
ADD COLUMN     "dhash256" TEXT,
ADD COLUMN     "perceptualHash" TEXT;

-- AlterTable
ALTER TABLE "ProductImage" ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "folderId" TEXT,
ADD COLUMN     "tagIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "TerminologyPreference" ADD COLUMN     "english" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'USE';

-- AlterTable
ALTER TABLE "BrandVoice" ADD COLUMN     "english" TEXT;

-- AlterTable
ALTER TABLE "APlusContent" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "amazonAsins" JSONB,
ADD COLUMN     "amazonBadges" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "amazonDocument" JSONB,
ADD COLUMN     "amazonGoneAt" TIMESTAMP(3),
ADD COLUMN     "amazonMessages" JSONB,
ADD COLUMN     "amazonReadAt" TIMESTAMP(3),
ADD COLUMN     "amazonUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "changedAt" TIMESTAMP(3),
ADD COLUMN     "changedById" TEXT,
ADD COLUMN     "english" JSONB,
ADD COLUMN     "isPattern" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'APLUS',
ADD COLUMN     "removedAt" TIMESTAMP(3),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sourceKey" TEXT;

-- CreateTable
CREATE TABLE "AplusSend" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "plan" JSONB NOT NULL,
    "reference" JSONB,
    "message" TEXT,
    "messages" JSONB,
    "openKey" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "actorId" TEXT,
    "sentAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AplusSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AplusRead" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "readAt" TIMESTAMP(3),
    "error" TEXT,
    "documents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AplusRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryRemoval" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "asset" JSONB NOT NULL,
    "usages" JSONB NOT NULL,
    "tagIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "overlays" JSONB NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),

    CONSTRAINT "LibraryRemoval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AplusSend_workspaceId_idx" ON "AplusSend"("workspaceId");

-- CreateIndex
CREATE INDEX "AplusSend_workspaceId_docId_createdAt_idx" ON "AplusSend"("workspaceId", "docId", "createdAt");

-- CreateIndex
CREATE INDEX "AplusSend_status_createdAt_idx" ON "AplusSend"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AplusSend_workspaceId_requestKey_key" ON "AplusSend"("workspaceId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "AplusSend_workspaceId_openKey_key" ON "AplusSend"("workspaceId", "openKey");

-- CreateIndex
CREATE INDEX "AplusRead_workspaceId_idx" ON "AplusRead"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AplusRead_workspaceId_accountId_market_key" ON "AplusRead"("workspaceId", "accountId", "market");

-- CreateIndex
CREATE INDEX "LibraryRemoval_workspaceId_idx" ON "LibraryRemoval"("workspaceId");

-- CreateIndex
CREATE INDEX "LibraryRemoval_workspaceId_createdAt_idx" ON "LibraryRemoval"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "APlusContent_workspaceId_accountId_marketplace_amazonDocume_key" ON "APlusContent"("workspaceId", "accountId", "marketplace", "amazonDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "APlusContent_workspaceId_sourceKey_key" ON "APlusContent"("workspaceId", "sourceKey");

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AplusSend" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AplusRead" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "LibraryRemoval" TO nexus_workspace_runtime;

ALTER TABLE "AplusSend" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AplusSend" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AplusSend";
CREATE POLICY nexus_workspace_isolation ON "AplusSend" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AplusSend"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AplusSend"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AplusSend";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AplusSend" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "AplusRead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AplusRead" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "AplusRead";
CREATE POLICY nexus_workspace_isolation ON "AplusRead" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AplusRead"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "AplusRead"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "AplusRead";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "AplusRead" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

ALTER TABLE "LibraryRemoval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LibraryRemoval" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "LibraryRemoval";
CREATE POLICY nexus_workspace_isolation ON "LibraryRemoval" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "LibraryRemoval"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "LibraryRemoval"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "LibraryRemoval";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "LibraryRemoval" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
