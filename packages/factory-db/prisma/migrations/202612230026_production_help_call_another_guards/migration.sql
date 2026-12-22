-- Written by hand (Prisma does not model triggers). When the migrations are renumbered, keep this file as it is under its new timestamp; it
-- stays after ..._production_help_call_place_guards, whose function it replaces.
--
-- Two people hurt in one accident are two calls, also within the same minute at one tablet where nobody is signed in. The database cannot know
-- whether the second press is another person's or the first one's again, so it keeps only what is sure: two taps in one moment (ten seconds)
-- are one call. The app keeps the minute for a press that does not say it is for somebody else (production/calls/own ownOpenCall).
--
-- REPLACED: factory_help_call_place_check: that window (it was a minute). Everything else of it is as it was.

CREATE OR REPLACE FUNCTION "factory_help_call_place_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."perPerson" := EXISTS (SELECT 1 FROM "HelpCallType" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."typeId" AND t."code" = 'SAFETY');
    IF NEW."perPerson" AND NEW."workerId" IS NULL AND NEW."deviceId" IS NOT NULL AND NEW."status" IN ('SENT', 'SEEN', 'ON_THE_WAY') THEN
      -- One after the other, so two taps in one moment see each other.
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.help-call', NEW."tenantId", NEW."deviceId", NEW."typeId"), 0));
      IF EXISTS (
           SELECT 1 FROM "HelpCall" h
            WHERE h."tenantId" = NEW."tenantId" AND h."deviceId" = NEW."deviceId" AND h."typeId" = NEW."typeId" AND h."workerId" IS NULL
              AND h."status" IN ('SENT', 'SEEN', 'ON_THE_WAY')
              AND h."sentAt" BETWEEN NEW."sentAt" - interval '10 seconds' AND NEW."sentAt" + interval '10 seconds') THEN
        RAISE EXCEPTION 'andon: this device sent a call of this type a moment ago (HelpCall_one_open_per_moment)'
          USING ERRCODE = 'unique_violation', CONSTRAINT = 'HelpCall_one_open_per_moment', TABLE = 'HelpCall';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."standsElsewhere", NEW."perPerson") IS DISTINCT FROM (OLD."standsElsewhere", OLD."perPerson") THEN
    RAISE EXCEPTION 'andon: whether the sender of help call % stands at its station never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."place" IS DISTINCT FROM OLD."place" AND OLD."status"::text IN ('SOLVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'andon: the place of help call % is told while it is open', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
