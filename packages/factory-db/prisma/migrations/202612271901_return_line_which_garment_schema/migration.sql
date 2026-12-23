-- Which garment comes back, and why it went into stock all the same.
--   protective     a free row (the customer's own words) names no product, so nobody knows if it is a protective garment: the office says
--                  it once. Null: nobody said yet (it is treated as one until somebody does), also every row there is.
--   outcomeReason  why goods with a named fault went back into stock all the same; only with that outcome.
ALTER TABLE "ReturnLine" ADD COLUMN "outcomeReason" TEXT, ADD COLUMN "protective" BOOLEAN;
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_outcomeReason_check"
  CHECK ("outcomeReason" IS NULL OR ("goodsOutcome" IS NOT DISTINCT FROM 'RESTOCK' AND char_length(btrim("outcomeReason")) BETWEEN 1 AND 500));
