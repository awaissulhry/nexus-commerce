-- Images server (Product Edit Studio, tab Media; 24 December 2026) — what the server needs for the new Images page:
-- the alt text per language on a photo, the photos made for an Amazon ZIP, the uploads, "Publish photos" as a job (one
-- press = one run, one line per SKU and place), the live photos as last read, a family's move to the photo plan and a
-- photo's removal, both with their way back.
-- Additive only: one nullable column and seven new business-owned tables. Nothing else changes, nothing is sent.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) grants + row-level security from workspaceModelSql(…).

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "ProductImage" ADD COLUMN     "altByLanguage" JSONB;

-- CreateTable
CREATE TABLE "MediaZipPhoto" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "asIs" BOOLEAN NOT NULL DEFAULT false,
    "bytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "sourceBytes" INTEGER,
    "sourceWidth" INTEGER,
    "sourceHeight" INTEGER,
    "crc32" TEXT,
    "data" BYTEA,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaZipPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaUpload" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "message" TEXT,
    "assetId" TEXT,
    "candidateId" TEXT,
    "target" JSONB,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "savingKey" TEXT,

    CONSTRAINT "MediaUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPublishRun" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "actorId" TEXT,
    "stopRequestedAt" TIMESTAMP(3),
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaPublishRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPublishLine" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "placeKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "aliasKey" TEXT NOT NULL DEFAULT '',
    "lineKey" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "message" TEXT,
    "photos" JSONB NOT NULL,
    "reference" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "openKey" TEXT,
    "sentAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaPublishLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaLiveRead" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "placeKey" TEXT NOT NULL,
    "market" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "readAt" TIMESTAMP(3),
    "error" TEXT,
    "rows" JSONB,
    "digest" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaLiveRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPlanMove" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "numbers" JSONB,
    "report" JSONB,
    "error" TEXT,
    "layers" JSONB,
    "importedIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actorId" TEXT,
    "movedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaPlanMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPhotoRemoval" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "photoId" TEXT NOT NULL,
    "photo" JSONB NOT NULL,
    "layers" JSONB NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),

    CONSTRAINT "MediaPhotoRemoval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MediaZipPhoto_workspaceId_idx" ON "MediaZipPhoto"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaZipPhoto_workspaceId_sourceKey_key" ON "MediaZipPhoto"("workspaceId", "sourceKey");

-- CreateIndex
CREATE INDEX "MediaUpload_workspaceId_idx" ON "MediaUpload"("workspaceId");

-- CreateIndex
CREATE INDEX "MediaUpload_workspaceId_productId_createdAt_idx" ON "MediaUpload"("workspaceId", "productId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaUpload_workspaceId_savingKey_key" ON "MediaUpload"("workspaceId", "savingKey");

-- CreateIndex
CREATE INDEX "MediaPublishRun_workspaceId_idx" ON "MediaPublishRun"("workspaceId");

-- CreateIndex
CREATE INDEX "MediaPublishRun_workspaceId_productId_createdAt_idx" ON "MediaPublishRun"("workspaceId", "productId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaPublishRun_status_createdAt_idx" ON "MediaPublishRun"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaPublishRun_workspaceId_requestKey_key" ON "MediaPublishRun"("workspaceId", "requestKey");

-- CreateIndex
CREATE INDEX "MediaPublishLine_workspaceId_idx" ON "MediaPublishLine"("workspaceId");

-- CreateIndex
CREATE INDEX "MediaPublishLine_workspaceId_runId_idx" ON "MediaPublishLine"("workspaceId", "runId");

-- CreateIndex
CREATE INDEX "MediaPublishLine_workspaceId_productId_updatedAt_idx" ON "MediaPublishLine"("workspaceId", "productId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaPublishLine_workspaceId_openKey_key" ON "MediaPublishLine"("workspaceId", "openKey");

-- CreateIndex
CREATE INDEX "MediaLiveRead_workspaceId_idx" ON "MediaLiveRead"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaLiveRead_workspaceId_productId_placeKey_market_key" ON "MediaLiveRead"("workspaceId", "productId", "placeKey", "market");

-- CreateIndex
CREATE INDEX "MediaPlanMove_workspaceId_idx" ON "MediaPlanMove"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaPlanMove_workspaceId_productId_key" ON "MediaPlanMove"("workspaceId", "productId");

-- CreateIndex
CREATE INDEX "MediaPhotoRemoval_workspaceId_idx" ON "MediaPhotoRemoval"("workspaceId");

-- CreateIndex
CREATE INDEX "MediaPhotoRemoval_workspaceId_productId_createdAt_idx" ON "MediaPhotoRemoval"("workspaceId", "productId", "createdAt");

-- (2) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaZipPhoto" TO nexus_workspace_runtime;
ALTER TABLE "MediaZipPhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaZipPhoto" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaZipPhoto";
CREATE POLICY nexus_workspace_isolation ON "MediaZipPhoto" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaZipPhoto"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaZipPhoto"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaZipPhoto";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaZipPhoto" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaUpload" TO nexus_workspace_runtime;
ALTER TABLE "MediaUpload" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaUpload" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaUpload";
CREATE POLICY nexus_workspace_isolation ON "MediaUpload" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaUpload"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaUpload"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaUpload";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaUpload" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaPublishRun" TO nexus_workspace_runtime;
ALTER TABLE "MediaPublishRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaPublishRun" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaPublishRun";
CREATE POLICY nexus_workspace_isolation ON "MediaPublishRun" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPublishRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPublishRun"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaPublishRun";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaPublishRun" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaPublishLine" TO nexus_workspace_runtime;
ALTER TABLE "MediaPublishLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaPublishLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaPublishLine";
CREATE POLICY nexus_workspace_isolation ON "MediaPublishLine" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPublishLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPublishLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaPublishLine";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaPublishLine" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaLiveRead" TO nexus_workspace_runtime;
ALTER TABLE "MediaLiveRead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaLiveRead" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaLiveRead";
CREATE POLICY nexus_workspace_isolation ON "MediaLiveRead" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaLiveRead"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaLiveRead"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaLiveRead";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaLiveRead" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaPlanMove" TO nexus_workspace_runtime;
ALTER TABLE "MediaPlanMove" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaPlanMove" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaPlanMove";
CREATE POLICY nexus_workspace_isolation ON "MediaPlanMove" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPlanMove"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPlanMove"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaPlanMove";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaPlanMove" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MediaPhotoRemoval" TO nexus_workspace_runtime;
ALTER TABLE "MediaPhotoRemoval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MediaPhotoRemoval" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "MediaPhotoRemoval";
CREATE POLICY nexus_workspace_isolation ON "MediaPhotoRemoval" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPhotoRemoval"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "MediaPhotoRemoval"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "MediaPhotoRemoval";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "MediaPhotoRemoval" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
