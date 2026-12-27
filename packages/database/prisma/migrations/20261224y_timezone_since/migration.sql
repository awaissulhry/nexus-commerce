-- Settings › Company › "Time zone": when a person chose it. The column "timezone" was born with New York and no page used it, so
-- what stands there today is nobody's choice. Null = not chosen: the time of the country counts
-- (packages/shared/business-profile.ts, businessClock). No row changes.
--
-- Additive and empty. AccountSettings has one row for a business.
ALTER TABLE "AccountSettings" ADD COLUMN IF NOT EXISTS "timezoneSince" TIMESTAMP(3);
