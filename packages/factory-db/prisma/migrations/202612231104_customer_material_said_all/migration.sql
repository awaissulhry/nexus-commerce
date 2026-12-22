-- ADDITIVE: two new columns, both empty in every row that exists. No right, wall or guard changes.
--
-- "That is all, go on": a customer sent 48 of 50 and sends nothing more. Until now the order waited for the last 2 for ever. A person says so,
-- with when and who; it can be taken back.

ALTER TABLE "CustomerMaterial" ADD COLUMN "saidAllAt" TIMESTAMPTZ(3), ADD COLUMN "saidAllById" UUID;

-- Who said it stands only beside when it was said.
ALTER TABLE "CustomerMaterial" ADD CONSTRAINT "CustomerMaterial_said_all_check" CHECK ("saidAllById" IS NULL OR "saidAllAt" IS NOT NULL);
