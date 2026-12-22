-- Erasing an old call for a hurt person takes everything that names them, and only after its term.
--
-- 1. "HelpCall": beside who called and the words also who made the row (the same person), the device it came from (a phone belongs to one
--    person) with its press, the work order and the basket in their hands, where they went, and who closed it where that was the caller. Only
--    once the term of a retention rule for these calls has passed, and never while an accident's report names the call. When it was, at which
--    station it hung, and who came, stay.
-- 2. "OffStandardEntry": the waiting booked for such a call stays as paid time, without the call: from then on it says "by the system".
-- No row changes here.

CREATE OR REPLACE FUNCTION "factory_help_call_erase_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  erased CONSTANT text[] := ARRAY['workerId', 'employeeId', 'note', 'resolutionNote', 'createdById', 'deviceId', 'clientEventId', 'workOrderId', 'bundleId', 'place',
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
  IF EXISTS (SELECT 1 FROM "Incident" i WHERE i."tenantId" = OLD."tenantId" AND i."helpCallId" = OLD."id") THEN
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
         OR num_nonnulls("workerId", "employeeId", "note", "resolutionNote", "createdById", "deviceId", "clientEventId", "workOrderId", "bundleId", "place") = 0);

-- The place of a closed call never changes; it goes with the rest when the call is erased.
DROP TRIGGER "HelpCall_place" ON "HelpCall";
CREATE TRIGGER "HelpCall_place" BEFORE INSERT ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_place_check"();
CREATE TRIGGER "HelpCall_place_change" BEFORE UPDATE OF "standsElsewhere", "place", "perPerson" ON "HelpCall"
  FOR EACH ROW WHEN (NEW."healthErasedAt" IS NOT DISTINCT FROM OLD."healthErasedAt") EXECUTE FUNCTION "factory_help_call_place_check"();

-- =====================================================================================================================
-- 2. The waiting of an erased call.
CREATE FUNCTION "factory_off_standard_call_erased_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  let_go CONSTANT text[] := ARRAY['source', 'helpCallId', 'version', 'updatedAt'];
BEGIN
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF current_user = 'factory_floor_runtime' OR NEW."source"::text <> 'SYSTEM' OR (to_jsonb(NEW) - let_go) IS DISTINCT FROM (to_jsonb(OLD) - let_go)
     OR NOT EXISTS (SELECT 1 FROM "HelpCall" c WHERE c."tenantId" = OLD."tenantId" AND c."siteId" = OLD."siteId" AND c."id" = OLD."helpCallId" AND c."healthErasedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'floor work: off-standard block % lets its help call go only when that call was erased, and changes nothing else', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "OffStandardEntry_guard" ON "OffStandardEntry";
CREATE TRIGGER "OffStandardEntry_guard" BEFORE UPDATE ON "OffStandardEntry"
  FOR EACH ROW WHEN (OLD."helpCallId" IS NULL OR NEW."helpCallId" IS NOT NULL) EXECUTE FUNCTION "factory_off_standard_entry_guard"();
CREATE TRIGGER "OffStandardEntry_guard_row" BEFORE INSERT OR DELETE ON "OffStandardEntry"
  FOR EACH ROW EXECUTE FUNCTION "factory_off_standard_entry_guard"();
CREATE TRIGGER "OffStandardEntry_call_erased" BEFORE UPDATE ON "OffStandardEntry"
  FOR EACH ROW WHEN (OLD."helpCallId" IS NOT NULL AND NEW."helpCallId" IS NULL) EXECUTE FUNCTION "factory_off_standard_call_erased_guard"();
