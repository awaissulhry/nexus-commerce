-- Written by hand (Prisma does not model triggers), after the generated 202611301031_production_help_call_ask_to and before the
-- policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp.

-- Whom a floor ask goes to (lane owr-, session S5 the floor, PR owr-s5-15; lead 14's yes, look W-19 (2); design P help window: the
-- five needs under BOTH Designer and Team leader, the ask goes to the one PICKED). apps/factory-api sets HelpCall.askTo once, when the
-- call is sent (modules/production/calls/station.ts), and answers in words; this rule is the last word, for every login, the owner
-- included. The refusal is check_violation (SQLSTATE 23514); its words name no customer and no person. A BEFORE trigger, as its
-- neighbours HelpCall_spot, HelpCall_request and HelpCall_team.
--
-- NEW here:
--   factory_help_call_ask_to_check            + trigger HelpCall_ask_to (BEFORE UPDATE OF "askTo"): whom the worker asked is set when
--                                             the call is sent and never changed or cleared after.
--
-- VERIFIED, NOT REDEFINED: factory_help_call_guard (…_floor_work_w2b_guards; no later migration redefines it) freezes only its
-- listed columns on UPDATE; "askTo" is none of them, so its own trigger keeps it (as …_floor_team_day_guards keeps "teamId").
-- Every existing row passes: the column is new and null.

CREATE FUNCTION "factory_help_call_ask_to_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."askTo" IS DISTINCT FROM OLD."askTo" THEN
    RAISE EXCEPTION 'andon: help call % keeps whom it was asked of', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "HelpCall_ask_to" BEFORE UPDATE OF "askTo" ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_ask_to_check"();
