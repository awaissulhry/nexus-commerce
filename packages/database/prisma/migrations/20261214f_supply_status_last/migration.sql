-- FBA v3 FB-4b (ruling O10a, docs/fulfillment-redesign/isr-v2/RULINGS.md) — SupplyStatusLast: the last supply state
-- `supply.status_changed` compared against, per business + SKU. The outbox keeps events only
-- EVENT_OUTBOX_RETENTION_DAYS (7), so change detection that reads the outbox misses "back to OK" after a long risk.
-- Additive only: one new business-owned table; nothing existing is modified. With no rows the service falls back to
-- the last outbox event once per SKU (the rows written before this migration), then keeps this table current.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) a CHECK on the level word; (3) grant + row-level security
-- from workspaceModelSql('SupplyStatusLast') (scripts/workspace-policies.mjs).

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- CreateTable
CREATE TABLE "SupplyStatusLast" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "nextPage" TEXT,
    "publishedAt" TIMESTAMP(3),
    "eventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyStatusLast_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplyStatusLast_workspaceId_idx" ON "SupplyStatusLast"("workspaceId");

-- CreateIndex
CREATE INDEX "SupplyStatusLast_productId_idx" ON "SupplyStatusLast"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyStatusLast_workspace_productId_key" ON "SupplyStatusLast"("workspaceId", "productId");

-- AddForeignKey
ALTER TABLE "SupplyStatusLast" ADD CONSTRAINT "SupplyStatusLast_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The one supply ladder (ruling L8).
ALTER TABLE "SupplyStatusLast" ADD CONSTRAINT "SupplyStatusLast_level_check" CHECK ("level" IN ('OUT', 'CRITICAL', 'LOW', 'OK', 'OVER'));

-- (3) Row-level security ──────────────────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupplyStatusLast" TO nexus_workspace_runtime;
ALTER TABLE "SupplyStatusLast" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplyStatusLast" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "SupplyStatusLast";
CREATE POLICY nexus_workspace_isolation ON "SupplyStatusLast" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyStatusLast"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "SupplyStatusLast"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "SupplyStatusLast";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "SupplyStatusLast" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Product","from":"productId","to":"id"}]');
