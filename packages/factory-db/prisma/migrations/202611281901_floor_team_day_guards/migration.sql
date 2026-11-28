-- Written by hand (Prisma does not model checks or triggers), after the generated 202611281900_floor_team_day_schema and
-- before the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp.

-- The team leader's Team card writes (lane owb-, session S5 floor, PR owb-fl-lm4, the LM round; lead 88's yes of 2026-11-28 18:30,
-- LF/shared-asks.md; design prototype teams.js leaderTeamCard, teamShort, teamAsk). apps/factory-api checks all of this first and
-- answers in words (modules/production/baskets/team-day.ts); these rules are the last word, for every login, the owner included.
-- The refusals are check_violation (SQLSTATE 23514); their words name no customer and no person. The new row check is an AFTER
-- trigger (the policies speak first); the help call's is a BEFORE trigger, as its neighbours HelpCall_spot and HelpCall_request.
--
-- NEW here:
--   constraint TeamDayMissing_missing_range   how many of the team are missing: 0 to 9.
--   factory_team_day_missing_guard            + triggers TeamDayMissing_guard, TeamDayMissing_no_truncate (the base's
--                                             factory_order_workflow_refuse_truncate): a new row at version 1, a client event
--                                             id not blank (or none); a change keeps its team, site, company, day and creation,
--                                             the version up by one (or kept); never deleted.
--   factory_help_call_team_check              + trigger HelpCall_team (BEFORE UPDATE OF "teamId"): the team of a team leader's
--                                             ask is set when the call is sent and never changed.
--
-- VERIFIED, NOT REDEFINED: factory_help_call_guard (…_floor_work_w2b_guards; no later migration redefines it) freezes only its
-- listed columns on UPDATE; "teamId" is none of them, so its own trigger keeps it. HelpCall_one_open_per_station_type (one open call
-- per station and type) stays as it is: the API keeps ONE open ask per team (any of the three types) and answers in words.
-- USED FROM EARLIER WAVES, as it is: "factory_order_workflow_refuse_truncate" (…_order_workflow_guards).

-- =====================================================================================================================
-- TeamDayMissing (baskets.prisma; owb-fl-lm4): "People missing today", a number of the team for one business day.
ALTER TABLE "TeamDayMissing" ADD CONSTRAINT "TeamDayMissing_missing_range"
  CHECK ("missing" >= 0 AND "missing" <= 9);

--   INSERT    at version 1; a client event id, when given, not blank.
--   UPDATE    the number and who set it change (each − / +); the team, site, company, day and creation never; the version up by
--             one (or kept). An update that changes nothing passes.
--   DELETE    refused. TRUNCATE refused.
CREATE FUNCTION "factory_team_day_missing_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'floor: the number of missing people % is changed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."clientEventId" IS NOT NULL AND btrim(NEW."clientEventId") = '' THEN
    RAISE EXCEPTION 'floor: the number of missing people % names a client event id that is not blank, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'floor: a new number of missing people is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId" OR NEW."companyId" IS DISTINCT FROM OLD."companyId" OR NEW."siteId" IS DISTINCT FROM OLD."siteId"
     OR NEW."teamId" IS DISTINCT FROM OLD."teamId" OR NEW."day" IS DISTINCT FROM OLD."day" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
    RAISE EXCEPTION 'floor: the number of missing people % keeps its team, site and day; only the number and who set it change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "TeamDayMissing_guard" AFTER INSERT OR UPDATE OR DELETE ON "TeamDayMissing"
  FOR EACH ROW EXECUTE FUNCTION "factory_team_day_missing_guard"();
CREATE TRIGGER "TeamDayMissing_no_truncate" BEFORE TRUNCATE ON "TeamDayMissing"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_order_workflow_refuse_truncate"();

-- =====================================================================================================================
-- HelpCall.teamId (andon.prisma; owb-fl-lm4): the team of a team leader's "Ask the office for help". Every existing row passes
-- (the column is new and null).
CREATE FUNCTION "factory_help_call_team_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."teamId" IS DISTINCT FROM OLD."teamId" THEN
    RAISE EXCEPTION 'andon: help call % keeps the team it was sent for', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "HelpCall_team" BEFORE UPDATE OF "teamId" ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_team_check"();
