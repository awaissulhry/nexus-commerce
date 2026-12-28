-- Alerts of saved views: since 25 December 2026 they count with the filters of the products grid. The number of an old alert was counted
-- by other rules, so the first run after the release must not ring because the rule changed: it counts again, notes the number in
-- "quietCount", and the alert speaks again as soon as its number is another one.
--
--   countRule   by which rule the numbers of the alert were counted (1 = the old one, which every row here has)
--   quietCount  the number at the change of the rule; null = the alert speaks as usual
--
-- Additive. SavedViewAlert is a small table; no row is rewritten and no index is made.
ALTER TABLE "SavedViewAlert" ADD COLUMN IF NOT EXISTS "countRule" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "SavedViewAlert" ADD COLUMN IF NOT EXISTS "quietCount" INTEGER;
