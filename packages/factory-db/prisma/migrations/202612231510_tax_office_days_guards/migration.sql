-- The days an invoice may take to the tax office (hand-written): a company says 1 to 30; the usual is 12, and its adviser confirms it.
CREATE FUNCTION "factory_company_einvoice_days_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."sendWithinDays" NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'tax: an invoice goes to the tax office within 1 to 30 days (settings %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "CompanyEInvoiceSettings_days" AFTER INSERT OR UPDATE OF "sendWithinDays" ON "CompanyEInvoiceSettings"
  FOR EACH ROW EXECUTE FUNCTION "factory_company_einvoice_days_check"();
