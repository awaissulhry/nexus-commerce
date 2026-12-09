-- Inbound A2 (docs/fulfillment-redesign/inbound/plan.md §4) — QC counts units.
-- Additive only: four counters on InboundShipmentItem (default 0) and one new business-owned, append-only table.
-- Then a one-time fill of the counters for lines that already received units. No stock moves here.
--
-- Rule after this release: quantityReceived = quantityPassed + quantityHeld + quantityFailed + quantityScrapped, and
-- only passed units were ever put into stock. A CHECK for it ships in a later release (the old code still serves
-- while this migration runs): prisma/migrations-pending/inbound_qc_counts_check.sql.
--
-- Order: (1) the DDL Prisma derives from schema.prisma; (2) the partial unique key and CHECK of InboundQcAction;
-- (3) row-level security from workspaceModelSql('InboundQcAction'); (4) the fill.

-- (1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- AlterTable
ALTER TABLE "InboundShipmentItem" ADD COLUMN     "quantityFailed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantityHeld" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantityPassed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantityScrapped" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "InboundQcAction" (
    "workspaceId" TEXT NOT NULL DEFAULT NULLIF(current_setting('nexus.workspace_id', true), ''),
    "id" TEXT NOT NULL,
    "inboundShipmentItemId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromBucket" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT,
    "idempotencyKey" TEXT,
    "stockMovementId" TEXT,
    "actor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboundQcAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboundQcAction_inboundShipmentItemId_idx" ON "InboundQcAction"("inboundShipmentItemId");

-- CreateIndex
CREATE INDEX "InboundQcAction_workspaceId_idx" ON "InboundQcAction"("workspaceId");

-- AddForeignKey
ALTER TABLE "InboundQcAction" ADD CONSTRAINT "InboundQcAction_inboundShipmentItemId_fkey" FOREIGN KEY ("inboundShipmentItemId") REFERENCES "InboundShipmentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A repeated key on one line is the same decision (double click, retry, Claude): same pattern as InboundReceipt (h0b).
CREATE UNIQUE INDEX "InboundQcAction_item_idempotency_key"
  ON "InboundQcAction"("inboundShipmentItemId", "idempotencyKey") WHERE "idempotencyKey" IS NOT NULL;
ALTER TABLE "InboundQcAction" ADD CONSTRAINT "InboundQcAction_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "InboundQcAction" ADD CONSTRAINT "InboundQcAction_action_known" CHECK ("action" IN ('RELEASE', 'SCRAP'));
ALTER TABLE "InboundQcAction" ADD CONSTRAINT "InboundQcAction_from_known" CHECK ("fromBucket" IN ('HELD', 'FAILED', 'PASSED'));

-- (3) Row-level security for the business-owned table ─────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "InboundQcAction" TO nexus_workspace_runtime;
ALTER TABLE "InboundQcAction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InboundQcAction" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nexus_workspace_isolation ON "InboundQcAction";
CREATE POLICY nexus_workspace_isolation ON "InboundQcAction" FOR ALL TO nexus_workspace_runtime USING (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InboundQcAction"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active'))))) WITH CHECK (("workspaceId" = NULLIF(current_setting('nexus.workspace_id', true), '') AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id = "InboundQcAction"."workspaceId" AND w.status = 'active'
      AND (NULLIF(current_setting('nexus.actor_id', true), '') IS NULL OR EXISTS (
        SELECT 1 FROM "WorkspaceMembership" m JOIN "UserProfile" u ON u.id = m."userId"
        WHERE m."workspaceId" = w.id AND m."userId" = current_setting('nexus.actor_id', true)
          AND m.status = 'active' AND u.status = 'active')))));
DROP TRIGGER IF EXISTS nexus_workspace_references ON "InboundQcAction";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "InboundQcAction" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"InboundShipmentItem","from":"inboundShipmentItemId","to":"id"}]');

-- (4) The fill ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Passed = the units that really reached stock, never the label:
--   · a line with a product: Σ receipts that booked a stock movement + Σ QC-release movements of that product on the
--     shipment (notes 'QC release:%', the old release) + units received before receipts existed when the line says PASS
--     or nothing (the old receive stocked those);
--   · a line with no product: Σ receipts marked PASS or nothing (no stock moves for such a line, ever).
-- The rest of received goes to the bucket the line's status names: SCRAPPED → scrapped, FAIL → failed, else held. So a
-- line marked PASS whose units never reached stock (the old drawer's QC-only change) shows up as held, and a person's
-- Pass books it. Exception: two lines of one product on one shipment cannot split the old releases, so the rest stays
-- passed (never risk stocking a unit twice); the PR's read-only dry run lists them.
-- Re-runnable: it only touches lines whose counters are still all zero.
WITH receipts AS (
  SELECT r."inboundShipmentItemId" AS id,
         COALESCE(SUM(r.quantity), 0)::int AS all_q,
         COALESCE(SUM(r.quantity) FILTER (WHERE r."stockMovementId" IS NOT NULL), 0)::int AS moved_q,
         COALESCE(SUM(r.quantity) FILTER (WHERE r."qcStatus" IS NULL OR r."qcStatus" = 'PASS'), 0)::int AS pass_q
  FROM "InboundReceipt" r
  GROUP BY r."inboundShipmentItemId"
),
released AS (
  SELECT i.id, ABS(COALESCE(SUM(m.change), 0))::int AS units
  FROM "InboundShipmentItem" i
  JOIN "StockMovement" m
    ON m."referenceType" = 'InboundShipment' AND m."referenceId" = i."inboundShipmentId"
   AND m."productId" = i."productId" AND m.notes LIKE 'QC release:%'
  WHERE i."productId" IS NOT NULL
  GROUP BY i.id
),
twins AS (
  SELECT DISTINCT i.id
  FROM "InboundShipmentItem" i
  JOIN "InboundShipmentItem" j
    ON j."inboundShipmentId" = i."inboundShipmentId" AND j."productId" = i."productId" AND j.id <> i.id
  WHERE i."productId" IS NOT NULL
),
basis AS (
  SELECT i.id,
         i."quantityReceived" AS received,
         COALESCE(i."qcStatus", 'PASS') AS status,
         (t.id IS NOT NULL) AS twin,
         LEAST(i."quantityReceived", GREATEST(0,
           CASE WHEN i."productId" IS NULL THEN COALESCE(r.pass_q, 0)
                ELSE COALESCE(r.moved_q, 0) + CASE WHEN t.id IS NULL THEN COALESCE(rel.units, 0) ELSE 0 END END
           + CASE WHEN COALESCE(i."qcStatus", 'PASS') = 'PASS'
                  THEN GREATEST(0, i."quantityReceived" - COALESCE(r.all_q, 0)) ELSE 0 END
         )) AS stocked
  FROM "InboundShipmentItem" i
  LEFT JOIN receipts r ON r.id = i.id
  LEFT JOIN released rel ON rel.id = i.id
  LEFT JOIN twins t ON t.id = i.id
  WHERE i."quantityReceived" > 0
    AND i."quantityPassed" = 0 AND i."quantityHeld" = 0 AND i."quantityFailed" = 0 AND i."quantityScrapped" = 0
),
split AS (
  SELECT id, received,
         CASE WHEN twin AND status <> 'SCRAPPED' THEN received ELSE stocked END AS passed,
         CASE WHEN twin AND status <> 'SCRAPPED' THEN 0 ELSE received - stocked END AS rest,
         status
  FROM basis
)
UPDATE "InboundShipmentItem" i
SET "quantityPassed"   = s.passed,
    "quantityHeld"     = CASE WHEN s.status IN ('SCRAPPED', 'FAIL') THEN 0 ELSE s.rest END,
    "quantityFailed"   = CASE WHEN s.status = 'FAIL' THEN s.rest ELSE 0 END,
    "quantityScrapped" = CASE WHEN s.status = 'SCRAPPED' THEN s.rest ELSE 0 END,
    "qcStatus" = CASE
      WHEN s.status NOT IN ('SCRAPPED', 'FAIL') AND s.rest > 0 THEN 'HOLD'
      WHEN s.status = 'FAIL' AND s.rest > 0 THEN 'FAIL'
      WHEN s.passed > 0 THEN 'PASS'
      WHEN s.status = 'SCRAPPED' THEN 'SCRAPPED'
      ELSE i."qcStatus" END
FROM split s
WHERE s.id = i.id;
