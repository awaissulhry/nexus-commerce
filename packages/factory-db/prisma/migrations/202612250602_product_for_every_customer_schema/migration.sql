-- Written by hand. ADDITIVE: one column, off for every product that is there; no policy changes here.
--
-- One tick on a product: every customer finds it and may ask for it. Never on a product made for one brand, never on a draft.

ALTER TABLE "Style" ADD COLUMN "forEveryCustomer" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Style" ADD CONSTRAINT "Style_for_every_customer_check"
  CHECK (NOT "forEveryCustomer" OR ("brandPartyId" IS NULL AND "status" <> 'DRAFT'));
