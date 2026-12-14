-- FBA v3 FB-6 (docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md; boards design/fba-v3/X15, X16, X14, X17) —
-- supply alert settings, per-person SKU snoozes and the alert delivery log (its unique key is the dedupe). Pre-approved
-- by the Owner (isr-v2/RULINGS.md O10). Additive only: three new business-owned tables; nothing existing changes. No row
-- in SupplyAlertSetting = the defaults in apps/api/src/services/supply/supply-alert-settings.service.ts. Nothing sends
-- yet (FB-7).
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) CHECKs on the word columns; (3) grants + row-level security
-- from workspaceModelSql('<Model>').

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "SupplyAlertSetting" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "levels" JSONB NOT NULL DEFAULT '{}',
    "soldWithinDays" INTEGER NOT NULL DEFAULT 60,
    "brands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quietHoursOn" BOOLEAN NOT NULL DEFAULT true,
    "quietFrom" TEXT NOT NULL DEFAULT '20:00',
    "quietTo" TEXT NOT NULL DEFAULT '07:30',
    "outIgnoresQuiet" BOOLEAN NOT NULL DEFAULT true,
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Rome',
    "digestOn" BOOLEAN NOT NULL DEFAULT true,
    "digestAt" TEXT NOT NULL DEFAULT '07:30',
    "digestDays" TEXT[] DEFAULT ARRAY['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']::TEXT[],
    "digestRoles" TEXT[] DEFAULT ARRAY['OWNER', 'OPS_MANAGER']::TEXT[],
    "digestUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "digestEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "webhookId" TEXT,
    "seededAt" TIMESTAMP(3),
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyAlertSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplyAlertSnooze" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "until" TIMESTAMP(3),
    "levelAtSnooze" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyAlertSnooze_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplyAlertDelivery" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "productId" TEXT,
    "sku" TEXT,
    "fromLevel" TEXT,
    "level" TEXT,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL DEFAULT '',
    "eventId" TEXT,
    "dayKey" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "answerStatus" INTEGER,
    "answerMs" INTEGER,
    "error" TEXT,
    "skipReason" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyAlertDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplyAlertSetting_workspaceId_key" ON "SupplyAlertSetting"("workspaceId");

-- CreateIndex
CREATE INDEX "SupplyAlertSnooze_workspaceId_idx" ON "SupplyAlertSnooze"("workspaceId");

-- CreateIndex
CREATE INDEX "SupplyAlertSnooze_workspaceId_productId_idx" ON "SupplyAlertSnooze"("workspaceId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyAlertSnooze_userId_productId_key" ON "SupplyAlertSnooze"("workspaceId", "userId", "productId");

-- CreateIndex
CREATE INDEX "SupplyAlertDelivery_workspaceId_idx" ON "SupplyAlertDelivery"("workspaceId");

-- CreateIndex
CREATE INDEX "SupplyAlertDelivery_workspaceId_createdAt_idx" ON "SupplyAlertDelivery"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplyAlertDelivery_workspaceId_status_idx" ON "SupplyAlertDelivery"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "SupplyAlertDelivery_workspaceId_productId_idx" ON "SupplyAlertDelivery"("workspaceId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyAlertDelivery_dedupe_key" ON "SupplyAlertDelivery"("workspaceId", "dedupeKey", "channel", "recipient");


-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "SupplyAlertSnooze" ADD CONSTRAINT "SupplyAlertSnooze_mode_check" CHECK ("mode" IN ('UNTIL', 'LEVEL_CHANGE', 'MUTE'));
ALTER TABLE "SupplyAlertSnooze" ADD CONSTRAINT "SupplyAlertSnooze_until_check" CHECK ("mode" <> 'UNTIL' OR "until" IS NOT NULL);
ALTER TABLE "SupplyAlertDelivery" ADD CONSTRAINT "SupplyAlertDelivery_kind_check" CHECK ("kind" IN ('LEVEL_CHANGE', 'DIGEST', 'TEST'));
ALTER TABLE "SupplyAlertDelivery" ADD CONSTRAINT "SupplyAlertDelivery_channel_check" CHECK ("channel" IN ('IN_APP', 'EMAIL', 'WEBHOOK'));
ALTER TABLE "SupplyAlertDelivery" ADD CONSTRAINT "SupplyAlertDelivery_status_check" CHECK ("status" IN ('PENDING', 'WAITING', 'SENT', 'FAILED', 'BOUNCED', 'SKIPPED'));
ALTER TABLE "SupplyAlertDelivery" ADD CONSTRAINT "SupplyAlertDelivery_level_check" CHECK ("level" IS NULL OR "level" IN ('OUT', 'CRITICAL', 'LOW', 'BACK_TO_OK', 'OVER'));

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupplyAlertSetting" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupplyAlertSnooze" TO nexus_workspace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupplyAlertDelivery" TO nexus_workspace_runtime;
ALTER TABLE "SupplyAlertSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplyAlertSetting" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "SupplyAlertSetting";
CREATE POLICY nexus_workspace_isolation ON "SupplyAlertSetting" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertSetting"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertSetting"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "SupplyAlertSetting";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "SupplyAlertSetting" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
ALTER TABLE "SupplyAlertSnooze" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplyAlertSnooze" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "SupplyAlertSnooze";
CREATE POLICY nexus_workspace_isolation ON "SupplyAlertSnooze" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertSnooze"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertSnooze"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "SupplyAlertSnooze";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "SupplyAlertSnooze" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
ALTER TABLE "SupplyAlertDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplyAlertDelivery" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "SupplyAlertDelivery";
CREATE POLICY nexus_workspace_isolation ON "SupplyAlertDelivery" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertDelivery"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyAlertDelivery"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "SupplyAlertDelivery";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "SupplyAlertDelivery" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
