-- What a yes to a shipment's credit covers ("Shipment"."creditCovers"; the rule: factory-domain shipping/holds/covers).
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_credit_covers_check" CHECK (
  "creditCovers" IS NULL OR (
    jsonb_typeof("creditCovers") = 'object'
    AND jsonb_typeof("creditCovers"->'pieces') IS NOT DISTINCT FROM 'object'
    AND jsonb_typeof("creditCovers"->'since') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof("creditCovers"->'before') IS NOT DISTINCT FROM 'array'
    AND octet_length("creditCovers"::text) <= 262144
  )
);

CREATE FUNCTION "factory_shipment_credit_covers_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  check_id uuid := (NEW."creditCovers"->'yes'->>'checkId')::uuid;
  old_check uuid := (OLD."creditCovers"->'yes'->>'checkId')::uuid;
  said_by text := NEW."creditCovers"->'yes'->>'by';
  said_here boolean;
BEGIN
  IF NEW."creditCovers" IS NULL THEN
    RAISE EXCEPTION 'shipping: what the yes to shipment % covers is never forgotten: without it a yes would cover everything on it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_id IS NULL OR check_id IS NOT DISTINCT FROM old_check THEN
    RETURN NEW;
  END IF;
  -- A yes is an override of the credit check of this customer's shipment: of this one, or of the one it was split from.
  SELECT c."recordId" = NEW."id" INTO said_here FROM "CreditCheck" c
   WHERE c."tenantId" = NEW."tenantId" AND c."id" = check_id AND c."partyId" = NEW."partyId" AND c."recordType" = 'Shipment' AND c."overridesCheckId" IS NOT NULL;
  IF said_here IS NULL THEN
    RAISE EXCEPTION 'shipping: the yes to shipment % names credit check %, which is no yes to a shipment of its customer', NEW."id", check_id
      USING ERRCODE = 'check_violation';
  END IF;
  -- Nobody says yes to goods they put there or asked for, whatever the path.
  IF said_here AND said_by IS NOT NULL AND (
       (OLD."creditCovers" IS NULL AND said_by = NEW."createdById"::text)
       OR coalesce(OLD."creditCovers"->'since', '[]'::jsonb) ? said_by) THEN
    RAISE EXCEPTION 'shipping: the yes to shipment % is said by another person than the ones who put its goods there or asked for them', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Shipment_credit_covers_guard" BEFORE UPDATE ON "Shipment"
  FOR EACH ROW WHEN (NEW."creditCovers" IS DISTINCT FROM OLD."creditCovers") EXECUTE FUNCTION "factory_shipment_credit_covers_guard"();
