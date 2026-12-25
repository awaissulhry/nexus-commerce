-- A price list in force takes the price of a product it has no price for, and gives it back while it is new.
--
-- Until now every price of an ACTIVE version was fixed, and a version starts on a day of its own: a second product of the
-- same day had to wait for tomorrow. What was fixed for a reason stays fixed: a price that is in force never changes and
-- is never taken away; the next version changes it. So, in a version that is not a DRAFT:
--   INSERT   only for a product the version names nowhere: its price for every colour, for the whole version
--   DELETE   only a price younger than a quarter of an hour (the way back of the press that wrote it), never changed since
--   UPDATE   never
-- In a DRAFT everything is as it was. No row is changed by this folder.
CREATE OR REPLACE FUNCTION "factory_price_list_entry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."versionId" IS DISTINCT FROM OLD."versionId" THEN
      RAISE EXCEPTION 'pricing: price list entry % never moves to another version', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    part_of := NEW."versionId";
    SELECT v."status"::text INTO state FROM "PriceListVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."versionId" FOR SHARE;
  ELSE
    part_of := OLD."versionId";
    SELECT v."status"::text INTO state FROM "PriceListVersion" v WHERE v."tenantId" = OLD."tenantId" AND v."id" = OLD."versionId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND state <> 'DRAFT' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW."colourwayId" IS NOT NULL OR NEW."validFrom" IS NOT NULL OR NEW."validTo" IS NOT NULL
         OR EXISTS (SELECT 1 FROM "PriceListEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."versionId" = NEW."versionId" AND e."styleId" = NEW."styleId") THEN
        RAISE EXCEPTION 'pricing: price list version % is %; it takes the price of a product it has none for, its other prices are fixed (make the next version)', part_of, state
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF OLD."version" <> 1 OR OLD."createdAt" < now() - interval '15 minutes' THEN
        RAISE EXCEPTION 'pricing: price list version % is %; its prices are fixed (make the next version)', part_of, state
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      RAISE EXCEPTION 'pricing: price list version % is %; its prices are fixed (make the next version)', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW."unitPrice" <= 0 THEN
    RAISE EXCEPTION 'pricing: price list entry % has a price above 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
