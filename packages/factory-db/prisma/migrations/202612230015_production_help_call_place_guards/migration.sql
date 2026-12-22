-- Written by hand (Prisma does not model checks, partial unique indexes or triggers), after the generated
-- 202612230010_designer_packages_looks_help_schema and before the policy migration. When the migrations are renumbered, keep this file
-- as it is under its new timestamp.
--
-- A call for help is never refused and never waits behind the call of another person. apps/factory-api checks all of this first
-- (modules/production/calls/{station,own}.ts); these rules are the last word, for every login, the owner included. The refusals keep
-- their codes (check_violation, SQLSTATE 23514; a second open call a unique_violation that names its index); their words name no person.
--
-- NEW here:
--   HelpCall_place_elsewhere, HelpCall_place_text   a place in words only on a call that hangs elsewhere: one line, 1 to 200 characters.
--   factory_help_call_place_check                   + trigger HelpCall_place: a new call is `perPerson` exactly when its type is SAFETY
--                                                   (the database sets it, so a call written by an older app is right too); whether the
--                                                   sender stands at the station, and `perPerson`, never change after; the place is
--                                                   told while the call is open. A new SAFETY call that names nobody is refused only
--                                                   within a minute of another one of its device (a second tap); later it may be
--                                                   somebody else's, so it is a call of its own. Refused as a second open call is: a
--                                                   unique_violation, constraint HelpCall_one_open_per_moment. The minute is
--                                                   packages/factory-domain production/calls/rules CALL_LIMITS.samePressMs.
--   HelpCall_one_open_per_device_type               one open call per device, type and person among the calls that hang elsewhere (about
--                                                   no basket; no SAFETY call). No person named: one per device and type.
--   HelpCall_one_open_per_person_type               one open SAFETY call per person, whatever device they press.
--
-- NOT ADDITIVE, both dropped and made again NARROWER (same names, same columns), so every row of today passes:
--   HelpCall_one_open_per_station_type              only the calls really sent from the station: none that hangs there, no SAFETY call
--   (…_owr_wave2_guards)                            and no team leader's ask (two teams that ask the same are two asks).
--   HelpCall_one_open_per_station_type_basket       no SAFETY call.
--   (…_owr_wave2_guards)
--
-- THE ROWS OF BEFORE: a call that hung on a station of others said so in the first line of its note, "Where: …" ("Dove: …"), or
-- "Station: …" ("Postazione: …"). The line moves to `place` only where it is surely the app's own line and not a person's words:
--   · it is exactly the app's "not said yet";
--   · or the audit trail of the call has that exact line before (the place was told later), or the sender's own station;
--   · or the device stands at no station and the line names a department or a line of the business.
-- Every other note stays as it is, on a call that stands at its station as before. Of the open calls that a new rule counts, one changes,
-- the first sent (per person for SAFETY, else per device, type and person); another one stays as it is (its station's old rule holds it).
--
-- VERIFIED, NOT REDEFINED: factory_help_call_guard (…_floor_work_w2b_guards) freezes only its listed columns; the new ones have their own
-- trigger, as "teamId" and "askTo" have.

-- =====================================================================================================================
-- 1. The rows of before (before the trigger that freezes the new columns).
WITH lined AS (
  SELECT h."id", h."tenantId", h."deviceId", h."typeId", h."workerId", h."bundleId", h."teamId", h."sentAt",
         h."status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AS "open",
         t."code" = 'SAFETY' AS "safety",
         h."note",
         split_part(h."note", E'\n', 1) AS "line"
    FROM "HelpCall" h
    JOIN "HelpCallType" t ON t."tenantId" = h."tenantId" AND t."id" = h."typeId"
   WHERE t."code" = 'SAFETY' OR h."note" ~ '^(Where|Dove|Station|Postazione): '
), told AS (
  SELECT l.*,
         btrim(regexp_replace(l."line", '^(Where|Dove|Station|Postazione): ', '')) AS "name",
         CASE
           WHEN l."line" IN ('Where: not said yet', 'Dove: non ancora detto') THEN true
           WHEN l."line" ~ '^(Station|Postazione): ' THEN EXISTS (
             SELECT 1 FROM "AuditLog" a WHERE a."tenantId" = l."tenantId" AND a."recordType" = 'HelpCall' AND a."recordId" = l."id" AND jsonb_exists(a."after"::jsonb, 'standsAtStationId'))
           WHEN l."line" ~ '^(Where|Dove): ' THEN EXISTS (
             SELECT 1 FROM "AuditLog" a WHERE a."tenantId" = l."tenantId" AND a."recordType" = 'HelpCall' AND a."recordId" = l."id"
                AND split_part(a."after"::jsonb ->> 'note', E'\n', 1) IN ('Where: not said yet', 'Dove: non ancora detto'))
             OR (EXISTS (SELECT 1 FROM "Device" d WHERE d."tenantId" = l."tenantId" AND d."id" = l."deviceId" AND d."stationId" IS NULL)
                 AND (EXISTS (SELECT 1 FROM "Department" p WHERE p."tenantId" = l."tenantId"
                                 AND btrim(regexp_replace(l."line", '^(Where|Dove): ', '')) IN (p."name", p."nameI18n"::jsonb ->> 'it', p."nameI18n"::jsonb ->> 'en'))
                   OR EXISTS (SELECT 1 FROM "Line" n WHERE n."tenantId" = l."tenantId" AND n."name" = btrim(regexp_replace(l."line", '^(Where|Dove): ', '')))))
           ELSE false
         END AS "sure"
    FROM lined l
), counted AS (
  -- What the two new indexes count: the open SAFETY calls that name a person, and the other open calls about no basket that hang elsewhere.
  SELECT o.*, o."open" AND CASE WHEN o."safety" THEN o."workerId" IS NOT NULL ELSE o."teamId" IS NULL AND coalesce(o."sure", false) AND o."bundleId" IS NULL AND o."deviceId" IS NOT NULL END AS "counts"
    FROM told o
), ranked AS (
  SELECT c.*,
         row_number() OVER (PARTITION BY c."counts", c."tenantId", c."deviceId", c."typeId", c."workerId" ORDER BY c."sentAt", c."id") AS "ofDevice",
         row_number() OVER (PARTITION BY c."counts", c."tenantId", c."workerId", c."typeId" ORDER BY c."sentAt", c."id") AS "ofPerson"
    FROM counted c
), changed AS (
  SELECT r."id",
         r."safety",
         coalesce(r."sure", false) AS "elsewhere",
         CASE WHEN coalesce(r."sure", false) AND r."line" NOT IN ('Where: not said yet', 'Dove: non ancora detto') AND r."name" <> '' THEN btrim(left(r."name", 200)) END AS "place",
         CASE WHEN coalesce(r."sure", false) THEN nullif(btrim(substr(r."note", length(r."line") + 1), E' \n\r\t'), '') ELSE r."note" END AS "note"
    FROM ranked r
   WHERE NOT r."counts" OR CASE WHEN r."safety" THEN r."ofPerson" = 1 ELSE r."ofDevice" = 1 END
)
UPDATE "HelpCall" h
   SET "standsElsewhere" = c."elsewhere", "place" = c."place", "perPerson" = c."safety", "note" = c."note"
  FROM changed c
 WHERE h."id" = c."id" AND (c."elsewhere" OR c."safety");

-- =====================================================================================================================
-- 2. The place, and what never changes.
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_place_elsewhere" CHECK ("place" IS NULL OR "standsElsewhere");
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_place_text"
  CHECK ("place" = btrim("place") AND "place" <> '' AND char_length("place") <= 200 AND "place" !~ E'[\n\r]');

CREATE FUNCTION "factory_help_call_place_check"() RETURNS trigger LANGUAGE plpgsql AS $$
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
              AND h."sentAt" BETWEEN NEW."sentAt" - interval '1 minute' AND NEW."sentAt" + interval '1 minute') THEN
        RAISE EXCEPTION 'andon: this device sent a call of this type within the minute (HelpCall_one_open_per_moment)'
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

CREATE TRIGGER "HelpCall_place" BEFORE INSERT OR UPDATE OF "standsElsewhere", "place", "perPerson" ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_place_check"();

-- =====================================================================================================================
-- 3. One open call: of whom. The narrower rules first, so no moment has none.
CREATE UNIQUE INDEX "HelpCall_one_open_per_device_type" ON "HelpCall" ("tenantId", "deviceId", "typeId", "workerId") NULLS NOT DISTINCT
  WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "deviceId" IS NOT NULL AND "teamId" IS NULL AND "standsElsewhere" AND "bundleId" IS NULL AND NOT "perPerson";
CREATE UNIQUE INDEX "HelpCall_one_open_per_person_type" ON "HelpCall" ("tenantId", "workerId", "typeId")
  WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "perPerson" AND "workerId" IS NOT NULL;

DROP INDEX "HelpCall_one_open_per_station_type";
CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type" ON "HelpCall" ("tenantId", "stationId", "typeId")
  WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NULL AND "teamId" IS NULL AND NOT "standsElsewhere" AND NOT "perPerson";
DROP INDEX "HelpCall_one_open_per_station_type_basket";
CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type_basket" ON "HelpCall" ("tenantId", "stationId", "typeId", "bundleId")
  WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NOT NULL AND NOT "perPerson";
