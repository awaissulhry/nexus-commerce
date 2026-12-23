-- Written by hand (Prisma does not model functions and triggers). NEW, no earlier function is redefined.
--
--   factory_quality_release_once   what is released of one colour and size of a work order (less what was taken back) is never more than the garments of
--                                  the DIFFERENT baskets that somebody looked at there, over all its inspections: a garment is released once, also when
--                                  two inspections name its basket. A passed inspection counts the baskets it names ("lotBaskets"), the check of one
--                                  basket that basket; one that did not pass counts too while garments released from it with a reason still stand
--                                  (they are among the released ones). One opened before inspections named their baskets ("lotBaskets" is empty) counts with its whole number, as
--                                  before. The app asks it stricter, by the garments as they stand now (API quality/final/lot-baskets.ts looksOfCell).
-- ADDITIVE: it is asked of a new release only; no row of today is read again.

CREATE FUNCTION "factory_quality_release_once"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  from_it uuid[];
  looked bigint;
  by_number bigint;
  released bigint;
BEGIN
  -- The same lock as the release's own check: two releases of a work order never read the same number.
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', NEW."tenantId", NEW."workOrderId"), 0));
  -- The inspections a release of this cell stands from, the new one's among them: also one that did not pass (released with a reason).
  SELECT array_agg(DISTINCT r."inspectionId") INTO from_it
    FROM "QualityRelease" r
    WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId"
      AND (r."id" = NEW."id" OR r."quantity" > (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = r."tenantId" AND v."releaseId" = r."id"));
  SELECT coalesce(sum(b."garments"), 0) INTO looked
    FROM (
      SELECT l."bundleId", max(l."garments") AS "garments"
        FROM (
          SELECT (e ->> 'bundleId')::uuid AS "bundleId", (e ->> 'garments')::bigint AS "garments"
            FROM "Inspection" i CROSS JOIN LATERAL jsonb_array_elements(i."lotBaskets") e
            WHERE i."tenantId" = NEW."tenantId" AND i."workOrderId" = NEW."workOrderId" AND i."bundleId" IS NULL AND i."lotBaskets" IS NOT NULL
              AND (i."status" = 'PASSED' OR i."id" = ANY (from_it))
          UNION ALL
          SELECT i."bundleId", i."lotSize"::bigint
            FROM "Inspection" i
            WHERE i."tenantId" = NEW."tenantId" AND i."workOrderId" = NEW."workOrderId" AND i."bundleId" IS NOT NULL
              AND (i."status" = 'PASSED' OR i."id" = ANY (from_it))
        ) l
        JOIN "Bundle" u ON u."tenantId" = NEW."tenantId" AND u."id" = l."bundleId" AND u."workOrderSizeId" = NEW."workOrderSizeId"
        GROUP BY l."bundleId"
    ) b;
  SELECT coalesce(sum(i."lotSize"), 0) INTO by_number
    FROM "Inspection" i
    WHERE i."tenantId" = NEW."tenantId" AND i."workOrderId" = NEW."workOrderId" AND i."bundleId" IS NULL AND i."lotBaskets" IS NULL
      AND (i."status" = 'PASSED' OR i."id" = ANY (from_it));
  -- The new release is among them: the trigger runs after its row was written.
  SELECT (SELECT coalesce(sum(r."quantity"), 0) FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")
       - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."workOrderSizeId" = NEW."workOrderSizeId")
    INTO released;
  IF released > looked + by_number THEN
    RAISE EXCEPTION 'quality: % garment(s) of cell % were looked at and % are released (less reversals); release % of % more is refused: a garment is released once', looked + by_number, NEW."workOrderSizeId", released - NEW."quantity", NEW."id", NEW."quantity"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- AFTER the row: the wall between brands and sites answers first, and nobody hears how many garments of another one's basket were looked at.
CREATE TRIGGER "QualityRelease_once" AFTER INSERT ON "QualityRelease"
  FOR EACH ROW EXECUTE FUNCTION "factory_quality_release_once"();
