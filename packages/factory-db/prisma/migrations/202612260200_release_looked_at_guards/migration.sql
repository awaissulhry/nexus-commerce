-- Written by hand (Prisma does not model functions and triggers). NEW, no earlier function is redefined.
--
--   factory_garment_serial_looked_at   a garment with a number of its own is released only from an inspection that looked at its basket: the baskets the
--                                      inspection names ("lotBaskets"), or the ONE basket it is the check of. Garments split off later take numbers
--                                      along, and nobody writes which: a basket that came out of a looked-at one after the look counts, and so does one
--                                      that a looked-at basket came out of after the number was given. A number of no basket, and an inspection opened
--                                      before inspections named their baskets, are as before. The app asks it stricter, by the garments as they stand
--                                      now, and asks a person where nobody wrote it (API quality/final/lot-baskets.ts looksOfCell).
-- ADDITIVE: it is asked when a number is released (MADE to RELEASED) only; no row of today is read again.
SET lock_timeout = '5s';

CREATE FUNCTION "factory_garment_serial_looked_at"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  look record;
BEGIN
  IF NEW."bundleId" IS NULL OR NEW."releaseId" IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT i."id", i."bundleId", i."lotBaskets", i."createdAt" INTO look
    FROM "QualityRelease" r JOIN "Inspection" i ON i."tenantId" = r."tenantId" AND i."id" = r."inspectionId"
    WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."releaseId";
  IF FOUND AND look."bundleId" IS NULL AND look."lotBaskets" IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    WITH RECURSIVE looked AS (
      SELECT look."bundleId" AS "id", look."createdAt" AS "at" WHERE look."bundleId" IS NOT NULL
      UNION ALL
      SELECT (e ->> 'bundleId')::uuid, (e ->> 'at')::timestamptz
        FROM jsonb_array_elements(CASE WHEN look."bundleId" IS NULL THEN look."lotBaskets" END) e
    ),
    -- The number's basket and the ones it came out of, each with when that was (the split just under it).
    up AS (
      SELECT b."id", b."parentBundleId", b."createdAt", NULL::timestamptz AS "split", 0 AS "steps"
        FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId"
      UNION ALL
      SELECT p."id", p."parentBundleId", p."createdAt", u."createdAt", u."steps" + 1
        FROM up u JOIN "Bundle" p ON p."tenantId" = NEW."tenantId" AND p."id" = u."parentBundleId" WHERE u."steps" < 8
    ),
    -- The baskets that came out of it since the number was given: its garment can lie in one of them.
    down AS (
      SELECT c."id", 1 AS "steps"
        FROM "Bundle" c WHERE c."tenantId" = NEW."tenantId" AND c."parentBundleId" = NEW."bundleId" AND c."createdAt" >= NEW."createdAt"
      UNION ALL
      SELECT c."id", d."steps" + 1
        FROM down d JOIN "Bundle" c ON c."tenantId" = NEW."tenantId" AND c."parentBundleId" = d."id" WHERE d."steps" < 8
    )
    SELECT 1 FROM looked l JOIN up u ON u."id" = l."id" AND (u."split" IS NULL OR u."split" > l."at")
    UNION ALL
    SELECT 1 FROM looked l JOIN down d ON d."id" = l."id"
  ) THEN
    RAISE EXCEPTION 'quality: serial % is of a basket that inspection % did not look at; a garment is released from an inspection that looked at it', NEW."serial", look."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- AFTER the row: the wall between brands and sites, and the number's own rules, answer first.
CREATE TRIGGER "GarmentSerial_looked_at" AFTER UPDATE ON "GarmentSerial"
  FOR EACH ROW WHEN (OLD."status" = 'MADE' AND NEW."status" = 'RELEASED') EXECUTE FUNCTION "factory_garment_serial_looked_at"();
