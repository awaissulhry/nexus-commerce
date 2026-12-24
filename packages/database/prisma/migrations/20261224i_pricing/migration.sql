-- Pricing (24 December 2026): additions only; no row is written and no old column goes away.
--   PriceSale, PriceSaleLine   one sale with chosen products on any number of channels, and each of its prices
--   RepricingRule              a rule may be for many prices: a name, markets, product types or products, its settings.
--                              "productId", "minPrice" and "maxPrice" may be empty for such a rule (they were NOT NULL)
--   RepricingDecision          the row as a suggestion: which listing, waits / used / no / gone, who said it

-- AlterTable
ALTER TABLE "RepricingRule" ADD COLUMN     "copiedFrom" TEXT,
ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastLook" JSONB,
ADD COLUMN     "markets" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "name" TEXT,
ADD COLUMN     "params" JSONB,
ADD COLUMN     "place" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "productTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "removedAt" TIMESTAMP(3),
ALTER COLUMN "productId" DROP NOT NULL,
ALTER COLUMN "minPrice" DROP NOT NULL,
ALTER COLUMN "maxPrice" DROP NOT NULL;

-- AlterTable
ALTER TABLE "RepricingDecision" ADD COLUMN     "changeId" TEXT,
ADD COLUMN     "channelListingId" TEXT,
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decidedBy" TEXT,
ADD COLUMN     "facts" JSONB,
ADD COLUMN     "seenAt" TIMESTAMP(3),
ADD COLUMN     "state" TEXT,
ADD COLUMN     "waitsFor" TEXT;

-- CreateTable
CREATE TABLE "PriceSale" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "how" TEXT NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,
    "currency" TEXT,
    "endsIn90" BOOLEAN NOT NULL DEFAULT false,
    "firstDay" DATE NOT NULL,
    "lastDay" DATE,
    "source" TEXT NOT NULL DEFAULT 'PERSON',
    "eventId" TEXT,
    "madeFrom" TEXT,
    "createdBy" TEXT,
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceSaleLine" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "channelListingId" TEXT,
    "productId" TEXT,
    "sku" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "marketplace" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "way" TEXT NOT NULL,
    "wasPrice" DECIMAL(10,2) NOT NULL,
    "salePrice" DECIMAL(10,2) NOT NULL,
    "lowestBefore" DECIMAL(10,2),
    "state" TEXT NOT NULL DEFAULT 'PLANNED',
    "words" TEXT,
    "putBack" JSONB,
    "markdownId" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceSaleLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PriceSale_firstDay_lastDay_idx" ON "PriceSale"("firstDay", "lastDay");

-- CreateIndex
CREATE INDEX "PriceSale_eventId_idx" ON "PriceSale"("eventId");

-- CreateIndex
CREATE INDEX "PriceSale_workspaceId_idx" ON "PriceSale"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceSale_workspace_madeFrom_key" ON "PriceSale"("workspaceId", "madeFrom");

-- CreateIndex
CREATE INDEX "PriceSaleLine_saleId_idx" ON "PriceSaleLine"("saleId");

-- CreateIndex
CREATE INDEX "PriceSaleLine_channelListingId_state_idx" ON "PriceSaleLine"("channelListingId", "state");

-- CreateIndex
CREATE INDEX "PriceSaleLine_state_idx" ON "PriceSaleLine"("state");

-- CreateIndex
CREATE INDEX "PriceSaleLine_workspaceId_idx" ON "PriceSaleLine"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "RepricingRule_workspace_copiedFrom_key" ON "RepricingRule"("workspaceId", "copiedFrom");

-- CreateIndex
CREATE INDEX "RepricingDecision_channelListingId_idx" ON "RepricingDecision"("channelListingId");

-- CreateIndex
CREATE INDEX "RepricingDecision_state_createdAt_idx" ON "RepricingDecision"("state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RepricingDecision_workspace_waitsFor_key" ON "RepricingDecision"("workspaceId", "waitsFor");

-- AddForeignKey
ALTER TABLE "RepricingDecision" ADD CONSTRAINT "RepricingDecision_channelListingId_fkey" FOREIGN KEY ("channelListingId") REFERENCES "ChannelListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceSale" ADD CONSTRAINT "PriceSale_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RetailEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceSaleLine" ADD CONSTRAINT "PriceSaleLine_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PriceSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceSaleLine" ADD CONSTRAINT "PriceSaleLine_channelListingId_fkey" FOREIGN KEY ("channelListingId") REFERENCES "ChannelListing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PriceSale", "PriceSaleLine" TO nexus_workspace_runtime;

ALTER TABLE "PriceSale" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PriceSale" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "PriceSale";
CREATE POLICY nexus_workspace_isolation ON "PriceSale" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PriceSale"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PriceSale"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "PriceSale";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "PriceSale" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"RetailEvent","from":"eventId","to":"id"}]');

ALTER TABLE "PriceSaleLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PriceSaleLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "PriceSaleLine";
CREATE POLICY nexus_workspace_isolation ON "PriceSaleLine" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PriceSaleLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "PriceSaleLine"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "PriceSaleLine";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "PriceSaleLine" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"PriceSale","from":"saleId","to":"id"},{"model":"ChannelListing","from":"channelListingId","to":"id"}]');

ALTER TABLE "RepricingRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RepricingRule" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "RepricingRule";
CREATE POLICY nexus_workspace_isolation ON "RepricingRule" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "RepricingRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "RepricingRule"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "RepricingRule";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "RepricingRule" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Product","from":"productId","to":"id"}]');

ALTER TABLE "RepricingDecision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RepricingDecision" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "RepricingDecision";
CREATE POLICY nexus_workspace_isolation ON "RepricingDecision" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "RepricingDecision"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "RepricingDecision"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "RepricingDecision";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "RepricingDecision" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"RepricingRule","from":"ruleId","to":"id"},{"model":"ChannelListing","from":"channelListingId","to":"id"}]');
