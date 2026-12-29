-- Settings › Mail (29 December 2026): the mail service of one business. One new business-owned table and two empty columns, nothing
-- else: no row is made or changed, so after this step every business still sends (or does not send) by the lines of the server, as before.
-- The running release neither reads nor writes any of it.

-- CreateTable
CREATE TABLE "BusinessMail" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "credentials" TEXT,
    "credentialsKeyId" TEXT,
    "keyRefusedAt" TIMESTAMP(3),
    "domain" TEXT,
    "domainId" TEXT,
    "domainStatus" TEXT,
    "sendingOk" BOOLEAN NOT NULL DEFAULT false,
    "records" JSONB,
    "connect" JSONB,
    "senderName" TEXT NOT NULL DEFAULT 'mail',
    "startedAt" TIMESTAMP(3),
    "buyerMails" BOOLEAN,
    "buyerMailsAt" TIMESTAMP(3),
    "boxDomain" TEXT,
    "boxDomainId" TEXT,
    "boxStatus" TEXT,
    "boxOk" BOOLEAN NOT NULL DEFAULT false,
    "boxRecords" JSONB,
    "boxConnect" JSONB,
    "boxHookId" TEXT,
    "boxHookSecret" TEXT,
    "boxHookKeyId" TEXT,
    "lookedAt" TIMESTAMP(3),
    "lookError" TEXT,
    "lookUntil" TIMESTAMP(3),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessMail_workspaceId_key" ON "BusinessMail"("workspaceId");

-- "Label by itself" of the rules for returns: a rule from before keeps an empty value here and sleeps until somebody saves it again.
ALTER TABLE "ReturnPolicy" ADD COLUMN "autoLabelAt" TIMESTAMP(3);

-- "Later" on the card "What is left to set up" (Today), for one person.
ALTER TABLE "DashboardLayout" ADD COLUMN "setupLaterUntil" TIMESTAMP(3);

-- Row-level security, as workspaceModelSql('BusinessMail') in scripts/workspace-policies.mjs writes it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "BusinessMail" TO nexus_workspace_runtime;
ALTER TABLE "BusinessMail" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BusinessMail" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "BusinessMail";
CREATE POLICY nexus_workspace_isolation ON "BusinessMail" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BusinessMail"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "BusinessMail"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "BusinessMail";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "BusinessMail" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[]');
