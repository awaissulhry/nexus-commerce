-- Inbound A2, LATER release (docs/fulfillment-redesign/inbound/plan.md §4): the QC counts always add up.
-- Not in the release that adds the counts: the old receive code still serves while that migration runs and moves
-- quantityReceived without the counts, so this CHECK would fail its writes. Land it once A2 has been live for a full
-- deploy and this query returns 0:
--   SELECT count(*) FROM "InboundShipmentItem"
--   WHERE "quantityReceived" <> "quantityPassed" + "quantityHeld" + "quantityFailed" + "quantityScrapped"
--      OR LEAST("quantityPassed", "quantityHeld", "quantityFailed", "quantityScrapped") < 0;
ALTER TABLE "InboundShipmentItem" ADD CONSTRAINT "InboundShipmentItem_qc_counts_add_up" CHECK (
  "quantityPassed" >= 0 AND "quantityHeld" >= 0 AND "quantityFailed" >= 0 AND "quantityScrapped" >= 0
  AND "quantityReceived" = "quantityPassed" + "quantityHeld" + "quantityFailed" + "quantityScrapped"
);
