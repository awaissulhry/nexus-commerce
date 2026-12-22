-- Written by hand (Prisma does not model triggers). When the migrations are renumbered, keep this file as it is under its new timestamp; it
-- stays after ..._production_help_call_comers_guards, whose function it replaces.
--
-- A person hurt who calls again after somebody said "I am here" says that nobody is there after all, so that "here" counts no more and the
-- call rings on (factory-domain production/calls/ring hereSince). Whoever is with them says it anew.
--
-- REPLACED: factory_help_call_comer_guard: "hereAt" was written once; now it may be written again, only later and never taken away, while the
-- row is in force. The history keeps every time it was said. Everything else of the guard is as it was.

CREATE OR REPLACE FUNCTION "factory_help_call_comer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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
     OR (OLD."hereAt" IS NOT NULL AND (NEW."hereAt" IS NULL OR NEW."hereAt" < OLD."hereAt")) THEN
    RAISE EXCEPTION 'andon: the call, the person and "I am coming" of help call % are written once; "I am here" is only said anew, later', OLD."callId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
