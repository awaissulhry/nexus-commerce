-- Written by hand (Prisma does not model checks), after the generated 202612231304_floor_help_team_schema and before the policy migration.
-- When the migrations are renumbered, keep this file as it is under its new timestamp.
--
--   FloorSession_help_team   a team is helped on a day, never for ever: no team without its day.
-- ADDITIVE: every row of today passes (both columns are empty).

ALTER TABLE "FloorSession" ADD CONSTRAINT "FloorSession_help_team" CHECK ("helpTeamId" IS NULL OR "helpDay" IS NOT NULL);
