-- A small difference has a most: 50.00 on one invoice or payment, whatever the settings say (hand-written). A difference is always
-- written off whole, so the most of one write-off is the most of one invoice.
--
--   factory_bank_write_off_tolerance   the tolerance in force, never above the most: a row from before that says more counts as the most
--   factory_write_off_most_check       new: the settings are not set above the most (an old row that says more may still change elsewhere)

CREATE FUNCTION "factory_write_off_most"() RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT 5000 $$;

CREATE OR REPLACE FUNCTION "factory_bank_write_off_tolerance"(tenant uuid, company uuid) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN t.amount > "factory_write_off_most"() THEN "factory_write_off_most"() ELSE t.amount END
    FROM (SELECT coalesce(
      (SELECT s."writeOffToleranceAmount" FROM "ReceivablesSettings" s WHERE s."tenantId" = tenant AND s."companyId" = company LIMIT 1),
      (SELECT s."writeOffToleranceAmount" FROM "ReceivablesSettings" s WHERE s."tenantId" = tenant AND s."companyId" IS NULL LIMIT 1)) AS amount) t
$$;

CREATE FUNCTION "factory_write_off_most_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."writeOffToleranceAmount" > "factory_write_off_most"() AND (TG_OP = 'INSERT' OR NEW."writeOffToleranceAmount" IS DISTINCT FROM OLD."writeOffToleranceAmount") THEN
    RAISE EXCEPTION 'receivables: a small difference is at most 50.00 on one invoice; the settings % ask for more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "ReceivablesSettings_write_off_most" AFTER INSERT OR UPDATE OF "writeOffToleranceAmount" ON "ReceivablesSettings"
  FOR EACH ROW EXECUTE FUNCTION "factory_write_off_most_check"();
