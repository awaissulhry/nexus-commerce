-- Outbound, shipping rules: what a rule asks for beside the carrier and the service (28 December 2026).
--
-- A rule could already save a signature, an insured sum, a box and words for the parcel, but nothing carried them to the label. "labelExtras"
-- keeps them on the shipment that the rule made, and only when a person switched them on in that rule. Rules that exist change nothing.
--
-- One empty column, no default: no row is rewritten and no row reads differently. The code before this change does not know the
-- column and never reads it. It can run twice.

ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "labelExtras" JSONB;
