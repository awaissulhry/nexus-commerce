-- A company outside Italy names no Italian VAT number, also when it is typed without its IT, in either number field (hand-written).
--
--   factory_is_italian_vat                IT and eleven digits, or eleven digits whose check digit is right (factory-domain tax/tax-ids
--                                         isValidPartitaIva). Another country's number of eleven digits is typed with its letters before it.
--   factory_invoice_outside_italy_check   made again from 202612231522: it asks that function for both numbers of the seller. Everything
--                                         else in it is word for word the same.
CREATE FUNCTION "factory_is_italian_vat"(value text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  WITH number AS (SELECT upper(regexp_replace(coalesce(value, ''), '\s', '', 'g')) AS typed)
  SELECT CASE
           WHEN typed ~ '^IT[0-9]{11}$' THEN true
           WHEN typed ~ '^[0-9]{11}$' THEN (
             SELECT sum(CASE WHEN place % 2 = 1 THEN digit WHEN digit * 2 > 9 THEN digit * 2 - 9 ELSE digit * 2 END) % 10 = 0
               FROM (SELECT place, substr(typed, place, 1)::int AS digit FROM generate_series(1, 11) AS place) AS digits)
           ELSE false
         END
    FROM number
$$;

CREATE OR REPLACE FUNCTION "factory_invoice_outside_italy_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  outside boolean;
  own_seller boolean := coalesce(NEW."seller" ->> 'kind' = 'ABROAD', false);
BEGIN
  IF OLD."status" = 'DRAFT' AND NEW."status" <> 'DRAFT' THEN
    outside := "factory_company_outside_italy"(NEW."tenantId", NEW."companyId");
    IF outside <> own_seller THEN
      RAISE EXCEPTION 'invoicing: invoice % names its seller as a company % Italy, and the company is not', NEW."id", CASE WHEN own_seller THEN 'outside' ELSE 'in' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF outside AND (btrim(coalesce(NEW."seller" ->> 'vatNumber', NEW."seller" ->> 'fiscalCode', '')) = ''
                    OR jsonb_typeof(NEW."seller" -> 'address') IS DISTINCT FROM 'object') THEN
      RAISE EXCEPTION 'invoicing: invoice % of a company outside Italy names the company''s tax number and address', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF outside AND ("factory_is_italian_vat"(NEW."seller" ->> 'vatNumber') OR "factory_is_italian_vat"(NEW."seller" ->> 'fiscalCode')
                    OR EXISTS (SELECT 1 FROM "Company" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."companyId" AND btrim(coalesce(c."regimeFiscale", '')) <> '')) THEN
      RAISE EXCEPTION 'invoicing: the company of invoice % still has an Italian tax regime or an Italian VAT number: it is no company outside Italy', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF outside AND (NEW."docType" NOT IN ('TD01', 'TD02', 'TD04', 'TD05') OR NEW."stampDutyAmount" IS NOT NULL OR NEW."declarationOfIntentId" IS NOT NULL
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."vatSummary") AS e WHERE e ->> 'nature' IS NOT NULL)) THEN
      RAISE EXCEPTION 'invoicing: invoice % of a company outside Italy is no Italian document: no deferred or self-invoice, no Natura, no stamp duty, no declaration of intent', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF own_seller AND (NEW."status" NOT IN ('DRAFT', 'ISSUED') OR NEW."xmlFileId" IS NOT NULL) THEN
    RAISE EXCEPTION 'invoicing: invoice % is of a company outside Italy: it is never sent to the Italian tax office and has no e-invoice file', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
