-- Written by hand (Prisma does not model checks or triggers), after the generated 202612221000_packing_box_labels_schema and before
-- the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- Box labels (2026-12-22): what prints a box label, beyond the mark fields. ADDITIVE: every template and shipment there is keeps
-- working (its new columns are null, the QR code on). apps/factory-api checks each row, name and text first and answers in words;
-- these rules are the last word, for every login, the owner included.
--
--   ShippingMarkTemplate  its rows a list of at most 36 (16 mark fields and 20 own rows). With rows its fields may be none (every
--                         field switched off); without them they stay 1 to 16, each once, as before. A right logo only beside a
--                         left one. A logo, when named or changed: an AVAILABLE PNG or JPEG of at most 1 MiB, of the template's
--                         company (a file of the Company or its branding's) or, on a customer's template, of that customer (a file
--                         of the Party), and never one shared with another party: a brand's logo never prints on another brand's
--                         boxes.
--   Shipment              its typed values an object. The shipment guard, untouched, already fixes them once the goods left and
--                         refuses them to the floor.
--
-- It redefines …_packing_w2b_guards' "factory_shipping_mark_template_guard" word for word but for the number of fields; the logos
-- have a trigger of their own.

ALTER TABLE "ShippingMarkTemplate" ADD CONSTRAINT "ShippingMarkTemplate_rows_check"
  CHECK ("rows" IS NULL OR (CASE WHEN jsonb_typeof("rows") = 'array' THEN jsonb_array_length("rows") <= 36 ELSE false END));
ALTER TABLE "ShippingMarkTemplate" ADD CONSTRAINT "ShippingMarkTemplate_logos_check"
  CHECK ("secondLogoFileId" IS NULL OR "logoFileId" IS NOT NULL);
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_mark_values_check"
  CHECK ("markValues" IS NULL OR jsonb_typeof("markValues") = 'object');

CREATE OR REPLACE FUNCTION "factory_shipping_mark_template_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  party_roles text[];
  party_company uuid;
  party_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'packing: the company, customer and creation of mark template % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Box labels: with rows of its own every field may be switched off.
  IF NEW."fields" IS NULL OR cardinality(NEW."fields") NOT BETWEEN (CASE WHEN NEW."rows" IS NULL THEN 1 ELSE 0 END) AND 16
     OR (SELECT count(DISTINCT f) FROM unnest(NEW."fields") f) <> cardinality(NEW."fields") THEN
    RAISE EXCEPTION 'packing: mark template % shows 1 to 16 fields, each once', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."language" !~ '^[a-z]{2}$' THEN
    RAISE EXCEPTION 'packing: mark template % is printed in a language of two lower-case letters (ISO 639-1), not %', NEW."id", NEW."language"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."partyId" IS NOT NULL THEN
    SELECT p."roles"::text[], p."companyId", p."status"::text INTO party_roles, party_company, party_status
      FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
    IF FOUND THEN
      IF NOT (coalesce(party_roles, ARRAY[]::text[]) && ARRAY['CUSTOMER', 'BRAND']) OR party_status = 'ARCHIVED'
         OR (party_company IS NOT NULL AND party_company <> NEW."companyId") THEN
        RAISE EXCEPTION 'packing: mark template % is for party %: a customer or brand of its company or of every company, not archived', NEW."id", NEW."partyId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION "factory_shipping_mark_logo_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  logo uuid;
  file record;
BEGIN
  FOREACH logo IN ARRAY ARRAY[NEW."logoFileId", NEW."secondLogoFileId"] LOOP
    CONTINUE WHEN logo IS NULL;
    -- A logo already on the template stays, whatever became of its file (the label leaves it out).
    IF TG_OP = 'UPDATE' AND (logo IS NOT DISTINCT FROM OLD."logoFileId" OR logo IS NOT DISTINCT FROM OLD."secondLogoFileId") THEN
      CONTINUE;
    END IF;
    SELECT f."status"::text AS status, f."contentType", f."sizeBytes", f."companyId", f."recordType", f."recordId", f."partyId" INTO file
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = logo;
    CONTINUE WHEN NOT FOUND;
    IF file.status <> 'AVAILABLE' OR file."contentType" NOT IN ('image/png', 'image/jpeg') OR file."sizeBytes" > 1048576
       OR (file."companyId" IS NOT NULL AND file."companyId" <> NEW."companyId")
       OR (file."partyId" IS NOT NULL AND file."partyId" IS DISTINCT FROM NEW."partyId")
       OR NOT ((file."recordType" IN ('Company', 'CompanyBranding') AND file."recordId" = NEW."companyId")
               OR (file."recordType" = 'Party' AND NEW."partyId" IS NOT NULL AND file."recordId" = NEW."partyId")) THEN
      RAISE EXCEPTION 'packing: a logo of mark template % is a stored PNG or JPEG of at most 1 MiB, its company''s own or its own customer''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
CREATE TRIGGER "ShippingMarkTemplate_logo_guard" AFTER INSERT OR UPDATE OF "logoFileId", "secondLogoFileId" ON "ShippingMarkTemplate"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipping_mark_logo_guard"();
