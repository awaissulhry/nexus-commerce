-- Written by hand (Prisma does not model checks and triggers). When the migrations are renumbered, keep this file as it is under its new timestamp;
-- it stays after ..._production_help_call_another_guards and ..._hurt_call_people_guards, whose functions it replaces.
--
-- Who calls for a person hurt is often not the one who is hurt. So a new press, or another place of who called, never closes or moves a call:
--
--   NEW COLUMN   HelpCall.callerPlace: where who called is since, when that is another place than the one of the call. Only for a person hurt, only
--                while the call is open. "place" is the place of the hurt person again and nothing else, so a call at its station has none.
--   DROPPED      HelpCall_one_open_per_person_type (one open call for a person hurt per person who calls): they may call for two people.
--   REPLACED     factory_help_call_place_check: two taps within ten seconds are one call, of a person as of a device that names nobody.
--   REPLACED     factory_help_call_erase_guard, HelpCall_health_erased: the new column goes with the health of the call.

ALTER TABLE "HelpCall" ADD COLUMN "callerPlace" TEXT;

-- Where they may be since stood in "place" of a call at a station.
ALTER TABLE "HelpCall" DISABLE TRIGGER "HelpCall_place_change";
UPDATE "HelpCall" SET "callerPlace" = "place", "place" = NULL WHERE NOT "standsElsewhere" AND "place" IS NOT NULL;
ALTER TABLE "HelpCall" ENABLE TRIGGER "HelpCall_place_change";

ALTER TABLE "HelpCall" DROP CONSTRAINT "HelpCall_place_elsewhere";
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_place_elsewhere" CHECK ("place" IS NULL OR "standsElsewhere");
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_caller_place" CHECK ("callerPlace" IS NULL OR "perPerson");
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_caller_place_text"
  CHECK ("callerPlace" = btrim("callerPlace") AND "callerPlace" <> '' AND char_length("callerPlace") <= 200 AND "callerPlace" !~ E'[\n\r]');

DROP INDEX "HelpCall_one_open_per_person_type";

CREATE OR REPLACE FUNCTION "factory_help_call_place_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."perPerson" := EXISTS (SELECT 1 FROM "HelpCallType" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."typeId" AND t."code" = 'SAFETY');
    -- Two taps of one press are one call: of the same person, or (a call that names nobody) of the same device. Anything later may be for somebody else.
    IF NEW."perPerson" AND (NEW."workerId" IS NOT NULL OR NEW."deviceId" IS NOT NULL) AND NEW."status" IN ('SENT', 'SEEN', 'ON_THE_WAY') THEN
      -- One after the other, so two taps in one moment see each other.
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.help-call', NEW."tenantId", coalesce(NEW."workerId", NEW."deviceId"), NEW."typeId"), 0));
      IF EXISTS (
           SELECT 1 FROM "HelpCall" h
            WHERE h."tenantId" = NEW."tenantId" AND h."typeId" = NEW."typeId" AND h."workerId" IS NOT DISTINCT FROM NEW."workerId"
              AND (NEW."workerId" IS NOT NULL OR h."deviceId" = NEW."deviceId")
              AND h."status" IN ('SENT', 'SEEN', 'ON_THE_WAY')
              AND h."sentAt" BETWEEN NEW."sentAt" - interval '10 seconds' AND NEW."sentAt" + interval '10 seconds') THEN
        RAISE EXCEPTION 'andon: a call of this type was sent a moment ago (HelpCall_one_open_per_moment)'
          USING ERRCODE = 'unique_violation', CONSTRAINT = 'HelpCall_one_open_per_moment', TABLE = 'HelpCall';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."standsElsewhere", NEW."perPerson") IS DISTINCT FROM (OLD."standsElsewhere", OLD."perPerson") THEN
    RAISE EXCEPTION 'andon: whether the sender of help call % stands at its station never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."place", NEW."callerPlace") IS DISTINCT FROM (OLD."place", OLD."callerPlace") AND OLD."status"::text IN ('SOLVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'andon: the place of help call % is told while it is open', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "HelpCall_place_change" ON "HelpCall";
CREATE TRIGGER "HelpCall_place_change" BEFORE UPDATE OF "standsElsewhere", "place", "callerPlace", "perPerson" ON "HelpCall"
  FOR EACH ROW WHEN (NEW."healthErasedAt" IS NOT DISTINCT FROM OLD."healthErasedAt") EXECUTE FUNCTION "factory_help_call_place_check"();

CREATE OR REPLACE FUNCTION "factory_help_call_erase_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  erased CONSTANT text[] := ARRAY['workerId', 'employeeId', 'note', 'resolutionNote', 'createdById', 'deviceId', 'clientEventId', 'workOrderId', 'bundleId', 'place', 'callerPlace',
                                  'seenById', 'onTheWayById', 'solvedById', 'cancelledById', 'healthErasedAt', 'version', 'updatedAt'];
  closers CONSTANT text[] := ARRAY['seenById', 'onTheWayById', 'solvedById', 'cancelledById'];
  closer text;
  caller uuid;
BEGIN
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR current_user = 'factory_floor_runtime' THEN
    RAISE EXCEPTION 'andon: the health of help call % is erased after its term, never when it is sent and never from the floor', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."healthErasedAt" IS NOT NULL OR OLD."status"::text NOT IN ('SOLVED', 'CANCELLED')
     OR NOT EXISTS (SELECT 1 FROM "HelpCallType" t WHERE t."tenantId" = OLD."tenantId" AND t."siteId" = OLD."siteId" AND t."id" = OLD."typeId" AND t."code" = 'SAFETY') THEN
    RAISE EXCEPTION 'andon: only a closed call for a hurt person has its health erased, once (help call %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Of one accident there may be more calls (the person called again from another place): all of them are kept with the report of the last.
  IF EXISTS (
    WITH RECURSIVE goes_on("id") AS (
      SELECT OLD."id"
      UNION
      SELECT c."outcomeRecordId" FROM "HelpCall" c JOIN goes_on g ON c."id" = g."id" WHERE c."tenantId" = OLD."tenantId" AND c."outcomeRecordType" = 'HelpCall' AND c."outcomeRecordId" IS NOT NULL)
    SELECT 1 FROM "Incident" i JOIN goes_on g ON i."helpCallId" = g."id" WHERE i."tenantId" = OLD."tenantId") THEN
    RAISE EXCEPTION 'andon: help call % is kept with the accident report made of it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The sweep counts whole days of the factory; a day and a half covers every time zone.
  IF NOT EXISTS (
    SELECT 1 FROM "RetentionRule" r JOIN "Station" s ON s."tenantId" = OLD."tenantId" AND s."siteId" = OLD."siteId" AND s."id" = OLD."stationId"
     WHERE r."tenantId" = OLD."tenantId" AND r."recordType" = 'HelpCall' AND r."active" AND r."thenAction"::text = 'ANONYMISE'
       AND (r."companyId" IS NULL OR r."companyId" = s."companyId")
       AND coalesce(OLD."solvedAt", OLD."cancelledAt") + make_interval(months => r."keepMonths") < now() + interval '36 hours') THEN
    RAISE EXCEPTION 'andon: the health of help call % is kept until the term of a retention rule has passed', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - erased) IS DISTINCT FROM (to_jsonb(OLD) - erased) THEN
    RAISE EXCEPTION 'andon: erasing the health of help call % changes nothing else', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  caller := coalesce(OLD."workerId", OLD."createdById");
  FOREACH closer IN ARRAY closers LOOP
    IF (to_jsonb(NEW) ->> closer) IS DISTINCT FROM nullif(to_jsonb(OLD) ->> closer, caller::text) THEN
      RAISE EXCEPTION 'andon: erasing help call % clears "%" only where it is the person who called', OLD."id", closer
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

ALTER TABLE "HelpCall" DROP CONSTRAINT "HelpCall_health_erased";
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_health_erased"
  CHECK ("healthErasedAt" IS NULL
         OR num_nonnulls("workerId", "employeeId", "note", "resolutionNote", "createdById", "deviceId", "clientEventId", "workOrderId", "bundleId", "place", "callerPlace") = 0);
