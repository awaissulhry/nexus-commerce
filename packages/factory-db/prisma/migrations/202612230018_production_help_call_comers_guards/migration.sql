-- Written by hand (Prisma does not model checks, partial unique indexes or triggers), after the generated
-- 202612230017_production_help_call_comers_schema and before the policy migration. When the migrations are renumbered, keep this file as it
-- is under its new timestamp.
--
-- A call for a person hurt (SAFETY, "perPerson") is never silenced by one press: several people may come, each may take it back, and it
-- is rung again while nobody is there. apps/factory-api checks all of this first (modules/production/calls/{comers,ring}.ts); these rules
-- are the last word, for every login. The refusals keep their code (check_violation, SQLSTATE 23514; a second row of one person a
-- unique_violation); their words name no person.
--
-- NEW here:
--   factory_help_call_comer_guard  + trigger HelpCallComer_guard: who comes only to a SAFETY call that is open; the call, the person and
--                                    "I am coming" never change; "I am here" and the end are set once, each after the one before it; a
--                                    row that ended never changes again; never deleted, never truncated.
--   HelpCallComer_one_for_each       one row in force for each call and person.
--   factory_help_call_ring_check   + trigger HelpCall_ring: pressing again and ringing again only on a SAFETY call that is open; the count
--                                    goes up by one with each ring and a ring is never before the last one; "lapsedAt" only with the
--                                    step to CANCELLED, by nobody, and set once. A new call has none of them.
--
-- NOT REDEFINED: factory_help_call_guard (its newest body stays). It freezes only the columns it lists; the new ones have the trigger above,
-- as "place", "teamId" and "askTo" have theirs. The status of a SAFETY call stays SENT or SEEN while it is open: who comes is in
-- "HelpCallComer", so nothing has to go back when a person takes it back; when the call is solved or cancelled the first who came is
-- written to "onTheWayAt" and "onTheWayById" in the same step, as that guard allows.
--
-- THE ROWS OF BEFORE: an open SAFETY call that somebody is on the way to gets that person's row, so nobody who said it is forgotten.

INSERT INTO "HelpCallComer" ("id", "tenantId", "siteId", "callId", "personId", "comingAt", "createdAt", "updatedAt")
SELECT gen_random_uuid(), h."tenantId", h."siteId", h."id", h."onTheWayById", h."onTheWayAt", h."onTheWayAt", h."onTheWayAt"
  FROM "HelpCall" h
 WHERE h."perPerson" AND h."status" = 'ON_THE_WAY' AND h."onTheWayById" IS NOT NULL AND h."onTheWayAt" IS NOT NULL;

ALTER TABLE "HelpCallComer" ADD CONSTRAINT "HelpCallComer_times"
  CHECK (("hereAt" IS NULL OR "hereAt" >= "comingAt") AND ("endedAt" IS NULL) = ("ended" IS NULL) AND ("endedAt" IS NULL OR "endedAt" >= coalesce("hereAt", "comingAt")));
CREATE UNIQUE INDEX "HelpCallComer_one_for_each" ON "HelpCallComer" ("tenantId", "callId", "personId") WHERE "endedAt" IS NULL;

CREATE FUNCTION "factory_help_call_comer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  call record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'andon: who came to help call % is never deleted', OLD."callId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT h."perPerson", h."status"::text AS "status", h."sentAt" INTO call FROM "HelpCall" h
     WHERE h."tenantId" = NEW."tenantId" AND h."siteId" = NEW."siteId" AND h."id" = NEW."callId";
    IF FOUND AND (NOT call."perPerson" OR call."status" NOT IN ('SENT', 'SEEN', 'ON_THE_WAY') OR NEW."comingAt" < call."sentAt" OR NEW."endedAt" IS NOT NULL) THEN
      RAISE EXCEPTION 'andon: somebody comes to help call % only while it is open, after it was sent, and only to a person hurt', NEW."callId"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'andon: who came to help call % and took it back, or came until it was closed, stays as it is', OLD."callId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."tenantId", NEW."siteId", NEW."callId", NEW."personId", NEW."comingAt", NEW."createdAt") IS DISTINCT FROM (OLD."tenantId", OLD."siteId", OLD."callId", OLD."personId", OLD."comingAt", OLD."createdAt")
     OR (OLD."hereAt" IS NOT NULL AND NEW."hereAt" IS DISTINCT FROM OLD."hereAt") THEN
    RAISE EXCEPTION 'andon: the call, the person and the times of who comes to help call % are written once', OLD."callId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "HelpCallComer_guard" BEFORE INSERT OR UPDATE OR DELETE ON "HelpCallComer"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_comer_guard"();
CREATE TRIGGER "HelpCallComer_no_truncate" BEFORE TRUNCATE ON "HelpCallComer"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_floor_work_refuse_truncate"();

CREATE FUNCTION "factory_help_call_ring_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW."pressedAgainAt", NEW."rungAt", NEW."lapsedAt") IS DISTINCT FROM (NULL::timestamptz, NULL::timestamptz, NULL::timestamptz) OR NEW."rungCount" <> 0 THEN
      RAISE EXCEPTION 'andon: a new help call was not rung again yet'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."pressedAgainAt", NEW."rungAt", NEW."rungCount") IS DISTINCT FROM (OLD."pressedAgainAt", OLD."rungAt", OLD."rungCount")
     AND (NOT OLD."perPerson"
          OR OLD."status"::text IN ('SOLVED', 'CANCELLED')
          OR NEW."rungCount" <> OLD."rungCount" + 1
          OR NEW."rungAt" IS NULL
          OR NEW."rungAt" < greatest(OLD."sentAt", OLD."rungAt")
          OR NEW."pressedAgainAt" < greatest(OLD."sentAt", OLD."pressedAgainAt")
          OR (OLD."pressedAgainAt" IS NOT NULL AND NEW."pressedAgainAt" IS NULL)) THEN
    RAISE EXCEPTION 'andon: help call % is rung again one by one, later each time, while it is open, and only for a person hurt', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lapsedAt" IS DISTINCT FROM OLD."lapsedAt"
     AND (NOT OLD."perPerson" OR OLD."lapsedAt" IS NOT NULL OR OLD."status"::text IN ('SOLVED', 'CANCELLED')
          OR NEW."status"::text <> 'CANCELLED' OR NEW."cancelledById" IS NOT NULL OR NEW."lapsedAt" IS DISTINCT FROM NEW."cancelledAt") THEN
    RAISE EXCEPTION 'andon: help call % lapses only while it is open, for a person hurt, when nobody closed it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "HelpCall_ring" BEFORE INSERT OR UPDATE OF "pressedAgainAt", "rungAt", "rungCount", "lapsedAt" ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_ring_check"();
