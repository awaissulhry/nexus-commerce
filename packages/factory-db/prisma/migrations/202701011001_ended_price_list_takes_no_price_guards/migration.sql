-- No price goes into a price list version whose days are over.
--
-- A version in force takes the price of a product it has none for (202612311001). One that has ended was in force too: a
-- price written into it now would change what the days behind us say, and price nothing from today. It takes none, once
-- the day is over in Italy and where the list's company is. All else in this function is as 202612311001 left it. No row is changed by this folder.
CREATE OR REPLACE FUNCTION "factory_price_list_entry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
  last_day date;
  list_company uuid;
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
    SELECT v."status"::text, v."validTo", l."companyId" INTO state, last_day, list_company
      FROM "PriceListVersion" v JOIN "PriceList" l ON l."tenantId" = v."tenantId" AND l."id" = v."listId"
      WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."versionId" FOR SHARE OF v;
  ELSE
    part_of := OLD."versionId";
    SELECT v."status"::text INTO state FROM "PriceListVersion" v WHERE v."tenantId" = OLD."tenantId" AND v."id" = OLD."versionId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND state <> 'DRAFT' THEN
    IF TG_OP = 'INSERT' THEN
      IF last_day IS NOT NULL AND last_day < "factory_day_earliest"(NEW."tenantId", list_company, NULL, now()) THEN
        RAISE EXCEPTION 'pricing: price list version % ended on %; no price goes into it any more (make the next version)', part_of, last_day
          USING ERRCODE = 'check_violation';
      END IF;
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
