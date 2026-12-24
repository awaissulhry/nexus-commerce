-- The day a rule counts in is its company's, not Italy's alone.
--
-- Until now every rule that says "not a day in the future", "not before the day it came" or "that month is closed" counted the day in
-- Europe/Rome, whichever company the row is of. A company in Lahore begins its day four hours earlier: for those hours its people could not
-- write today's date.
--
-- The server moves to the company's day module by module, so for a while one module says Italy's day and the next one the company's. These
-- rules therefore take BOTH days (the company's, its site's where the row names one, and Italy's):
--   "not after today"            asks the LATEST of them     factory_day_latest(tenant, company, site, at)
--   "not before the day of …"    asks the EARLIEST of them   factory_day_earliest(tenant, company, site, at)
--   "kept until"                 the EARLIEST: nothing kept by law goes while one of the days still asks for it
--   "that month is closed"       is asked for both           factory_period_refuse_locked_at(tenant, company, at, what)
-- For a company in Italy both are the same day: nothing changes, no row is read or written
-- again, and the refusals keep their words (the DVR signature's no longer names Europe/Rome).
-- A row that names neither a company nor a site takes the days of every company and site of its tenant.
--
-- A company's row is not everybody's to read (a partner reads none), so the question is asked by a function of the owner (SECURITY DEFINER, a
-- fixed search path) that answers one thing, a day; a session of another tenant gets Italy's day and nothing of the company.
--
-- Not here, on purpose: factory_style_revision_effectivity (it WRITES the first day of a version, and the server reads that day by its own
-- "today": it moves with the products), factory_retention_sweep_guard and the two *_swept_ok (the server and the database must count the same
-- cut-off), factory_quality_release_check and factory_time_site_day (they ask the company's and the site's clock already).
--
-- Every function below is its last version with the lines that ask for a day changed, and nothing else.

CREATE FUNCTION "factory_day_of"(p_tenant uuid, p_company uuid, p_site uuid, p_at timestamptz, p_latest boolean) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  answer date := (p_at AT TIME ZONE 'Europe/Rome')::date;
  zone text;
  there date;
BEGIN
  IF p_at IS NULL OR p_tenant IS NULL OR (scope_tenant IS NOT NULL AND scope_tenant <> p_tenant) THEN
    RETURN answer;
  END IF;
  FOR zone IN
    SELECT c."timezone" FROM public."Company" c
     WHERE c."tenantId" = p_tenant
       AND (c."id" = p_company OR (p_company IS NULL AND (p_site IS NULL
            OR c."id" = (SELECT s."companyId" FROM public."Site" s WHERE s."tenantId" = p_tenant AND s."id" = p_site))))
    UNION
    SELECT s."timezone" FROM public."Site" s
     WHERE s."tenantId" = p_tenant AND (s."id" = p_site OR (p_company IS NULL AND p_site IS NULL))
  LOOP
    CONTINUE WHEN zone IS NULL OR zone = 'Europe/Rome';
    -- A zone nobody can read never stops a write: it counts as Italy's.
    BEGIN
      there := (p_at AT TIME ZONE zone)::date;
    EXCEPTION WHEN invalid_parameter_value THEN
      CONTINUE;
    END;
    answer := CASE WHEN p_latest THEN greatest(answer, there) ELSE least(answer, there) END;
  END LOOP;
  RETURN answer;
END
$$;

CREATE FUNCTION "factory_day_latest"(tenant uuid, company uuid, site uuid, at timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT "factory_day_of"(tenant, company, site, at, true)
$$;

CREATE FUNCTION "factory_day_earliest"(tenant uuid, company uuid, site uuid, at timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT "factory_day_of"(tenant, company, site, at, false)
$$;

REVOKE ALL ON FUNCTION "factory_day_of"(uuid, uuid, uuid, timestamptz, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_day_of"(uuid, uuid, uuid, timestamptz, boolean)
  TO "factory_runtime", "factory_floor_runtime", "factory_partner_runtime", "factory_platform";

-- A write in a closed month, asked for the month on the company's clock and on Italy's: closed on one of them is closed.
CREATE FUNCTION "factory_period_refuse_locked_at"(tenant uuid, company uuid, at timestamptz, what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  first_day date := "factory_day_earliest"(tenant, company, NULL, at);
  last_day date := "factory_day_latest"(tenant, company, NULL, at);
BEGIN
  PERFORM "factory_period_refuse_locked"(tenant, company, first_day, what);
  IF last_day <> first_day THEN
    PERFORM "factory_period_refuse_locked"(tenant, company, last_day, what);
  END IF;
END
$$;

-- last written in 202611011703_service_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_accident_log_entry_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  latest integer;
  report_received timestamptz;
  notice_company uuid;
  notice_status text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.accident-log', NEW."tenantId", NEW."reportId"), 0));
  SELECT max(e."revision") INTO latest FROM "AccidentLogEntry" e
   WHERE e."tenantId" = NEW."tenantId" AND e."reportId" = NEW."reportId" AND e."id" <> NEW."id";
  IF NEW."revision" < 1 OR NEW."revision" <= coalesce(latest, 0) THEN
    RAISE EXCEPTION 'service: accident log entry % of report % is revision %, above every earlier one (%)', NEW."id", NEW."reportId", NEW."revision", coalesce(latest, 0)
      USING ERRCODE = 'check_violation';
  END IF;
  IF latest IS NOT NULL AND NEW."note" IS NULL THEN
    RAISE EXCEPTION 'service: accident log entry % corrects or completes an earlier one of its report: say why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."note", 2000, true) OR NEW."place" IS NULL OR NOT "factory_recall_words_ok"(NEW."place", 300, false)
     OR NOT ("factory_service_label_ok"(NEW."serial") AND "factory_service_label_ok"(NEW."batchNumber")) THEN
    RAISE EXCEPTION 'service: accident log entry % has its place (one line, 1 to 300 characters), a serial and a batch of one line (1 to 100) and its reason (1 to 2000)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."receivedAt" INTO report_received FROM "ProductSafetyReport" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."reportId";
  IF NEW."occurredOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) OR (FOUND AND NEW."occurredOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, report_received)) THEN
    RAISE EXCEPTION 'service: the accident of log entry % happened on a day not in the future and not after its report', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."authorityToldAt" IS NULL) <> (NEW."authorityToldById" IS NULL)
     OR ((NEW."authorityReference" IS NOT NULL OR NEW."authorityNoticeId" IS NOT NULL) AND NEW."authorityToldAt" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."authorityReference", 200, false)
     OR NOT "factory_recall_not_future"(NEW."authorityToldAt")
     OR "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."authorityToldAt") < NEW."occurredOn" THEN
    RAISE EXCEPTION 'service: accident log entry % tells the authority with when and by whom (not in the future, not before the accident), and only then its reference (1 to 200) and notice', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."authorityNoticeId" IS NOT NULL THEN
    SELECT n."companyId", n."status"::text INTO notice_company, notice_status FROM "AuthorityNotice" n WHERE n."tenantId" = NEW."tenantId" AND n."id" = NEW."authorityNoticeId";
    IF NOT FOUND OR notice_company IS DISTINCT FROM NEW."companyId" OR notice_status <> 'SENT' THEN
      RAISE EXCEPTION 'service: accident log entry % names authority notice %, which is not a SENT notice of its company', NEW."id", NEW."authorityNoticeId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_account_mapping_delete_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."validFrom" <= "factory_day_earliest"(OLD."tenantId", OLD."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'accounting: account mapping % applies since %; it is kept (a change is a new row from a later day)', OLD."id", OLD."validFrom"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_account_mapping_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."kind", NEW."key", NEW."validFrom", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."kind", OLD."key", OLD."validFrom", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'accounting: the company, kind, key, first day and creation of account mapping % never change (another is a new row)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."validFrom" <= "factory_day_earliest"(OLD."tenantId", OLD."companyId", NULL, now()) THEN
      RAISE EXCEPTION 'accounting: account mapping % applies since %; it is fixed (a change is a new row from a later day)', OLD."id", OLD."validFrom"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."key" IS NULL OR NEW."key" <> btrim(NEW."key") OR NOT "factory_recall_words_ok"(NEW."key", 80, false) THEN
    RAISE EXCEPTION 'accounting: the key of account mapping % is 1 to 80 characters on one line, no space at either end', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."accountCode" !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$' OR NOT "factory_recall_words_ok"(NEW."note", 500, true) THEN
    RAISE EXCEPTION 'accounting: account mapping % names an account of 1 to 40 letters, digits and . _ / - (starting with a letter or digit) and a note of 1 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_authority_notice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status text;
  entry_risk text;
  entry_reported timestamptz;
  file_type text;
  file_record uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."sentAt" IS NOT NULL OR NEW."sentById" IS NOT NULL OR NEW."reference" IS NOT NULL
       OR NEW."fileId" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'recall: authority notice % is drafted first (DRAFT, not sent, without a reference or a copy)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."registerEntryId", NEW."marketCode", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."registerEntryId", OLD."marketCode", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the register entry, the market and the creation of authority notice % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'CANCELLED')) THEN
      RAISE EXCEPTION 'recall: authority notice % moves DRAFT → SENT | CANCELLED only (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SENT'
       AND (to_jsonb(NEW) - ARRAY['reference', 'fileId', 'note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['reference', 'fileId', 'note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: authority notice % was sent and never changes (only the authority''s reference, its copy and the note are filled in)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CANCELLED'
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: authority notice % is CANCELLED and never changes (only the note)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."reference" IS NOT NULL AND NEW."reference" IS DISTINCT FROM OLD."reference")
       OR (OLD."fileId" IS NOT NULL AND NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
      RAISE EXCEPTION 'recall: the authority''s reference and the copy of authority notice % are filled in once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NOT "factory_market_code_ok"(NEW."marketCode") THEN
    RAISE EXCEPTION 'recall: authority notice % names its market by its code ("IT", "DE"), not %', NEW."id", NEW."marketCode"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."authorityName" IS NULL OR NOT "factory_recall_words_ok"(NEW."authorityName", 300, false)
     OR NOT "factory_recall_i18n_ok"(NEW."words", 20000, true) OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: authority notice % names the authority (1 to 300 characters) and says what it reports per language ({ "it": "…" }, 1 to 20000 characters each), with a note up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SENT') <> (NEW."sentAt" IS NOT NULL) OR (NEW."status" = 'SENT') <> (NEW."sentById" IS NOT NULL) THEN
    RAISE EXCEPTION 'recall: authority notice % is sent with when and by whom (a person: nothing goes to an authority by itself), exactly when SENT', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" <> 'SENT' AND (NEW."reference" IS NOT NULL OR NEW."fileId" IS NOT NULL))
     OR NOT "factory_recall_words_ok"(NEW."reference", 200, false) THEN
    RAISE EXCEPTION 'recall: authority notice % takes the authority''s reference (1 to 200 characters) and its copy only once it is SENT', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true) THEN
    RAISE EXCEPTION 'recall: authority notice % is CANCELLED exactly with when and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' AND NOT "factory_market_code_known"(NEW."tenantId", NEW."marketCode") THEN
    RAISE EXCEPTION 'recall: authority notice % is for market %, which is not a market of the tenant (Rules & markets)', NEW."id", NEW."marketCode"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR (NEW."status" = 'SENT' AND OLD."status" <> 'SENT') THEN
    SELECT e."status"::text, e."risk"::text, e."reportedAt" INTO entry_status, entry_risk, entry_reported
      FROM "PpeRegisterEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."registerEntryId" FOR SHARE;
    IF FOUND THEN
      IF entry_status <> 'OPEN' THEN
        RAISE EXCEPTION 'recall: authority notice % is drafted and sent while its register entry is OPEN (it is %)', NEW."id", entry_status
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status" = 'SENT' THEN
        IF NEW."decision" = 'RISK' AND entry_risk <> 'YES' THEN
          RAISE EXCEPTION 'recall: authority notice % reports a risk: its register entry''s risk is decided YES first (it is %)', NEW."id", entry_risk
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_recall_not_future"(NEW."sentAt") OR "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."sentAt") < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, entry_reported) THEN
          RAISE EXCEPTION 'recall: authority notice % is sent at a time not in the future and not before the day its register entry was reported', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT f."recordType", f."recordId" INTO file_type, file_record
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
    IF FOUND AND (file_type <> 'AuthorityNotice' OR file_record <> NEW."id") THEN
      RAISE EXCEPTION 'recall: the copy of authority notice % is a file of this notice (it is a file of % %)', NEW."id", file_type, file_record
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_authority_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  style_company uuid;
  entry_style uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."answerSummary" IS NOT NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'recall: authority request % is logged OPEN, not answered yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the company and creation of authority request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'OPEN' AND NEW."status" IN ('ANSWERED', 'CANCELLED')) THEN
      RAISE EXCEPTION 'recall: authority request % moves OPEN → ANSWERED | CANCELLED only (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN'
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: authority request % is % and never changes (only the note); a new request is logged as its own', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."registerEntryId" IS NOT NULL AND NEW."registerEntryId" IS DISTINCT FROM OLD."registerEntryId" THEN
      RAISE EXCEPTION 'recall: the register entry of authority request % is set once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NOT "factory_market_code_ok"(NEW."marketCode") THEN
    RAISE EXCEPTION 'recall: authority request % names the authority''s market by its code ("IT"), not %', NEW."id", NEW."marketCode"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."authorityName" IS NULL OR NOT "factory_recall_words_ok"(NEW."authorityName", 300, false)
     OR NOT "factory_recall_words_ok"(NEW."authorityReference", 200, false)
     OR NEW."request" IS NULL OR NOT "factory_recall_words_ok"(NEW."request", 4000, true)
     OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: authority request % names the authority (1 to 300 characters) and its reference (up to 200), says what it asks (1 to 4000) and has a note up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_codes_ok"(NEW."batchNumbers", 100, 500) OR (cardinality(NEW."batchNumbers") > 0 AND NEW."styleId" IS NULL) THEN
    RAISE EXCEPTION 'recall: authority request % names batches (1 to 100 characters, each once) only with their style', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt") AND NOT "factory_recall_not_future"(NEW."receivedAt") THEN
    RAISE EXCEPTION 'recall: authority request % came at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueOn" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."receivedAt") THEN
    RAISE EXCEPTION 'recall: authority request % is due on or after the day it came (%)', NEW."id", "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."receivedAt")
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ANSWERED') <> (NEW."answeredAt" IS NOT NULL) OR (NEW."answeredAt" IS NULL) <> (NEW."answeredById" IS NULL)
     OR (NEW."answeredAt" IS NULL) <> (NEW."answerSummary" IS NULL) OR NOT "factory_recall_words_ok"(NEW."answerSummary", 4000, true)
     OR NEW."answeredAt" < NEW."receivedAt" THEN
    RAISE EXCEPTION 'recall: authority request % is ANSWERED exactly with when (not before it came), by whom (a person) and what was sent (1 to 4000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."answeredAt" IS DISTINCT FROM OLD."answeredAt") AND NOT "factory_recall_not_future"(NEW."answeredAt") THEN
    RAISE EXCEPTION 'recall: authority request % was answered at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."evidenceType" IS NULL) <> (NEW."evidenceId" IS NULL)
     OR (NEW."evidenceType" IS NOT NULL AND NOT "factory_recall_model_name_ok"(NEW."evidenceType")) THEN
    RAISE EXCEPTION 'recall: authority request % names the evidence sent by its record type ("EvidencePack") and id, both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true) THEN
    RAISE EXCEPTION 'recall: authority request % is CANCELLED exactly with when and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF (TG_OP = 'INSERT' OR NEW."marketCode" IS DISTINCT FROM OLD."marketCode") AND NOT "factory_market_code_known"(NEW."tenantId", NEW."marketCode") THEN
    RAISE EXCEPTION 'recall: authority request % comes from market %, which is not a market of the tenant (Rules & markets)', NEW."id", NEW."marketCode"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."styleId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."styleId" IS DISTINCT FROM OLD."styleId") THEN
    SELECT s."companyId" INTO style_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND style_company IS NOT NULL AND style_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'recall: authority request % is about a style of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."registerEntryId" IS NOT NULL AND NEW."styleId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR (NEW."registerEntryId", NEW."styleId") IS DISTINCT FROM (OLD."registerEntryId", OLD."styleId")) THEN
    SELECT e."styleId" INTO entry_style FROM "PpeRegisterEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."registerEntryId";
    IF FOUND AND entry_style <> NEW."styleId" THEN
      RAISE EXCEPTION 'recall: the register entry of authority request % is of the style it is about', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_bank_statement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'bank: statement % is what the bank said; it never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."periodStart" > NEW."periodEnd" OR NEW."periodEnd" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'bank: statement % covers % to %; its first day is not after its last, and its last is not after today', NEW."id", NEW."periodStart", NEW."periodEnd"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT b."active" AS active INTO account FROM "BankAccount" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bankAccountId";
  IF FOUND AND NOT account.active THEN
    RAISE EXCEPTION 'bank: bank account % is switched off; no statement is imported into it', NEW."bankAccountId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_bank_file_ok"(NEW."tenantId", NEW."fileId", NEW."companyId", 'BankStatement') THEN
    RAISE EXCEPTION 'bank: the file of statement % is not a file of the company kept for a bank statement', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_not_future"(NEW."importedAt") THEN
    RAISE EXCEPTION 'bank: statement % is not imported in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611290112_owr_book_prices_guards
CREATE OR REPLACE FUNCTION "factory_brand_customer_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."takenOutAt" IS NOT NULL THEN
      RAISE EXCEPTION 'brand book: a new payment is at version 1 and not taken out'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."byId") THEN
      RAISE EXCEPTION 'brand book: payment % is recorded by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF NEW."customerId" IS DISTINCT FROM OLD."customerId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."byId" IS DISTINCT FROM OLD."byId"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'brand book: payment % keeps its customer, creation and the person who recorded it; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."takenOutAt" IS NOT NULL THEN
      RAISE EXCEPTION 'brand book: payment % was taken out; it never changes again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."paidOn" > "factory_day_latest"(NEW."tenantId", NULL, NULL, now()) THEN
    RAISE EXCEPTION 'brand book: payment % came in today or before, never on a later day', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."customerOrderId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "BrandCustomerOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."customerOrderId" AND o."customerId" = NEW."customerId") THEN
    RAISE EXCEPTION 'brand book: payment % pays an order of its own customer only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."note" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."customerId" AND c."erasedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'brand book: customer % is erased; its payments hold no note', NEW."customerId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202610312001_followups_quality_money_w2b_guards
CREATE OR REPLACE FUNCTION "factory_certificate_renewal_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'compliance: renewal % of certificate % is cancelled, never deleted', OLD."id", OLD."certificateId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'STARTED' OR NEW."appliedOn" IS NOT NULL OR NEW."appliedAt" IS NOT NULL OR NEW."newCertificateId" IS NOT NULL
       OR NEW."renewedAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'compliance: renewal % starts STARTED, with nothing applied, renewed or cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."certificateId", NEW."windowOpensOn", NEW."windowClosesOn", NEW."language", NEW."startedAt", NEW."startedById", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."certificateId", OLD."windowOpensOn", OLD."windowClosesOn", OLD."language", OLD."startedAt", OLD."startedById", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'compliance: the certificate, window, language, start and creation of renewal % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('RENEWED', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'compliance: renewal % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."taskId" IS NOT NULL AND NEW."taskId" IS DISTINCT FROM OLD."taskId" THEN
      RAISE EXCEPTION 'compliance: renewal % names its task once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."appliedAt" IS NOT NULL
       AND (NEW."appliedOn", NEW."applicationReference", NEW."applicationNote", NEW."appliedInWindow", NEW."appliedAt", NEW."appliedById")
           IS DISTINCT FROM (OLD."appliedOn", OLD."applicationReference", OLD."applicationNote", OLD."appliedInWindow", OLD."appliedAt", OLD."appliedById") THEN
      RAISE EXCEPTION 'compliance: renewal % recorded its application on %; it is recorded once', OLD."id", OLD."appliedOn"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'STARTED' AND NEW."status" IN ('APPLIED', 'RENEWED', 'CANCELLED'))
      OR (OLD."status" = 'APPLIED' AND NEW."status" IN ('RENEWED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'compliance: renewal % cannot move from % to % (STARTED → APPLIED → RENEWED; cancelled before it is renewed)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."windowOpensOn" > NEW."windowClosesOn" OR NEW."language" !~ '^[a-z]{2}$' THEN
    RAISE EXCEPTION 'compliance: renewal % has its window''s first day on or before its last, and a two-letter language', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."appliedOn" IS NULL) <> (NEW."appliedAt" IS NULL) OR (NEW."appliedOn" IS NULL) <> (NEW."appliedInWindow" IS NULL)
     OR (NEW."appliedOn" IS NULL AND (NEW."appliedById" IS NOT NULL OR NEW."applicationReference" IS NOT NULL OR NEW."applicationNote" IS NOT NULL))
     OR btrim(NEW."applicationReference") = '' OR btrim(NEW."applicationNote") = ''
     OR (NEW."status" = 'STARTED' AND NEW."appliedOn" IS NOT NULL) OR (NEW."status" = 'APPLIED' AND NEW."appliedOn" IS NULL) THEN
    RAISE EXCEPTION 'compliance: renewal % is % with the wrong application: its day, the time it was recorded and whether it was in the window together (who, reference and note only with them), never while STARTED, always once APPLIED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."appliedOn" > "factory_day_latest"(NEW."tenantId", NULL, NULL, NEW."appliedAt") THEN
    RAISE EXCEPTION 'compliance: renewal % records an application on %, after the day it was recorded', NEW."id", NEW."appliedOn"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'RENEWED') <> (NEW."newCertificateId" IS NOT NULL) OR (NEW."status" = 'RENEWED') <> (NEW."renewedAt" IS NOT NULL)
     OR (NEW."renewedById" IS NOT NULL AND NEW."renewedAt" IS NULL) OR NEW."newCertificateId" = NEW."certificateId" THEN
    RAISE EXCEPTION 'compliance: renewal % is % with the wrong renewal: renewed exactly with the new certificate (another one) and when', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '')
     OR (NEW."cancelledById" IS NOT NULL AND NEW."cancelledAt" IS NULL) THEN
    RAISE EXCEPTION 'compliance: renewal % is % with the wrong cancellation: cancelled exactly with when and why', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_claim_use_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  claim_status text;
  claim_valid date;
  claim_company uuid;
  style_company uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."claimId", NEW."kind", NEW."recordType", NEW."recordId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."claimId", OLD."kind", OLD."recordType", OLD."recordId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the claim, kind, record and creation of claim use % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."endedAt" IS NOT NULL
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: claim use % ended and never changes (only the note)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_recall_model_name_ok"(NEW."recordType") THEN
    RAISE EXCEPTION 'recall: claim use % names its record by its model name ("LabelTemplate", "Style")', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'STYLE' AND NEW."recordType" <> 'Style' THEN
    RAISE EXCEPTION 'recall: claim use % on a style names a Style', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."label", 200, false) OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: claim use % is named in one line up to 200 characters, with a note up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."endedAt" IS NULL AND NEW."endedById" IS NOT NULL) OR NEW."endedAt" < NEW."createdAt"
     OR ((TG_OP = 'INSERT' OR NEW."endedAt" IS DISTINCT FROM OLD."endedAt") AND NOT "factory_recall_not_future"(NEW."endedAt")) THEN
    RAISE EXCEPTION 'recall: claim use % ends at a time not before it was added and not in the future (who ended it only with when)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT c."status"::text, c."validUntil", c."companyId" INTO claim_status, claim_valid, claim_company
      FROM "SustainabilityClaim" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."claimId" FOR SHARE;
    IF FOUND THEN
      IF claim_status <> 'APPROVED' OR claim_valid < "factory_day_earliest"(NEW."tenantId", claim_company, NULL, now()) THEN
        RAISE EXCEPTION 'recall: claim use % is added only while its claim is APPROVED and its evidence holds (it is %, valid until %)', NEW."id", claim_status, claim_valid
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."kind" = 'STYLE' THEN
        SELECT s."companyId" INTO style_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."recordId";
        IF NOT FOUND OR (style_company IS NOT NULL AND style_company <> claim_company) THEN
          RAISE EXCEPTION 'recall: claim use % on a style names a Style of the claim''s company or a tenant-wide one', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010803_followups_product_w2b4_guards
CREATE OR REPLACE FUNCTION "factory_compliance_document_batch_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  found_company uuid;
  found_batch text;
  found_status text;
  -- W2b-5 (B-W2b-275): a superseded document's revision, the revision the work order made, and whether the batch was made
  -- while the document was in force.
  found_revision int;
  made_revision int;
  in_force boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."styleId", NEW."documentId", NEW."siteId", NEW."workOrderId", NEW."batchNumber", NEW."shipmentId",
        NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."companyId", OLD."styleId", OLD."documentId", OLD."siteId", OLD."workOrderId", OLD."batchNumber", OLD."shipmentId",
        OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'compliance: batch record % is written once; only its note and a later keep-until day change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."retainUntil" < OLD."retainUntil" THEN
      RAISE EXCEPTION 'compliance: batch record % is kept until %; that day never moves earlier', OLD."id", OLD."retainUntil"
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSE
    IF NEW."batchNumber" IS NULL OR NOT "factory_styles_text_ok"(NEW."batchNumber", 60) THEN
      RAISE EXCEPTION 'compliance: batch record % names its batch number (1 to 60 characters)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."siteId" IS NULL) <> (NEW."workOrderId" IS NULL) THEN
      RAISE EXCEPTION 'compliance: batch record % names a work order with its site, or neither (a batch number typed)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."workOrderId" IS NOT NULL THEN
      SELECT w."batchNumber" INTO found_batch FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
      IF FOUND AND found_batch IS DISTINCT FROM NEW."batchNumber" THEN
        RAISE EXCEPTION 'compliance: batch record % carries its work order''s batch number (given at release)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    SELECT d."status"::text, d."companyId", d."revision" INTO found_status, found_company, found_revision
      FROM "ComplianceDocument" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."documentId";
    -- W2b-5 (B-W2b-275; the B-W2b-257 note): a SUPERSEDED document goes with a batch made while it was in force, which ships
    -- late: a work order's batch made to the document's revision (the revision it froze), or a batch already recorded with
    -- this document (recorded while it was ISSUED; a batch number typed has no other trace of when it was made).
    IF FOUND AND found_status = 'SUPERSEDED' THEN
      in_force := EXISTS (SELECT 1 FROM "ComplianceDocumentBatch" b
                           WHERE b."tenantId" = NEW."tenantId" AND b."documentId" = NEW."documentId" AND b."batchNumber" = NEW."batchNumber" AND b."id" <> NEW."id");
      IF NOT in_force AND NEW."workOrderId" IS NOT NULL THEN
        SELECT r."revision" INTO made_revision
          FROM "WorkOrder" w JOIN "StyleRevision" r ON r."tenantId" = w."tenantId" AND r."id" = w."styleRevisionId"
         WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
        in_force := made_revision IS NOT DISTINCT FROM found_revision;
      END IF;
      IF NOT in_force THEN
        RAISE EXCEPTION 'compliance: batch record % names a SUPERSEDED document: only a batch made while it was in force ships with it (a work order made to its revision %, or a batch recorded with it before); a new batch goes with the declaration in force', NEW."id", found_revision
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF FOUND AND found_status <> 'ISSUED' THEN
      RAISE EXCEPTION 'compliance: batch record % names an ISSUED document (this one is %): a batch goes with a declaration in force', NEW."id", found_status
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND found_company IS NOT NULL AND found_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'compliance: batch record % names a document of its own company (or a tenant-wide one)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."companyId" INTO found_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND found_company IS NOT NULL AND found_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'compliance: batch record % is of its style''s company (or of a tenant-wide style)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."shipmentId" IS NOT NULL THEN
      SELECT sh."companyId" INTO found_company FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId";
      IF NOT FOUND OR found_company <> NEW."companyId" THEN
        RAISE EXCEPTION 'compliance: batch record % names a shipment of its company', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW."retainUntil" < "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."createdAt")) THEN
    RAISE EXCEPTION 'compliance: batch record % is kept at least ten years after it was recorded (until % or later; PPE Reg. art. 8(3))', NEW."id", "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."createdAt"))
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_bom_options_words_ok"(NEW."note", 2000) THEN
    RAISE EXCEPTION 'compliance: the note of batch record % is 1 to 2000 characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611141003_cost_actuals_w2b_guards
CREATE OR REPLACE FUNCTION "factory_cost_of_sales_entry_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  original record;
  shipment record;
  invoice record;
  move record;
BEGIN
  IF NEW."currency" !~ '^[A-Z]{3}$' OR btrim(NEW."idempotencyKey") = '' THEN
    RAISE EXCEPTION 'cost: cost of sales entry % has an ISO currency and a key', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF ((NEW."shipmentLineId" IS NOT NULL AND NEW."siteId" IS NOT NULL) = (NEW."invoiceLineId" IS NOT NULL))
     OR (NEW."shipmentLineId" IS NULL AND (NEW."siteId" IS NOT NULL OR NEW."stockMoveId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'cost: cost of sales entry % names exactly one source: a shipment line with its site (and its SHIPMENT move, when there is one), or an invoice line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount" <> NEW."materialAmount" + NEW."labourAmount" + NEW."subcontractAmount" + NEW."overheadAmount" THEN
    RAISE EXCEPTION 'cost: cost of sales entry % is the sum of its material, labour, subcontract and overhead (%), not %', NEW."id",
      NEW."materialAmount" + NEW."labourAmount" + NEW."subcontractAmount" + NEW."overheadAmount", NEW."amount"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."reason", 1000, true) THEN
    RAISE EXCEPTION 'cost: cost of sales entry % says why in 1 to 1,000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stockMoveId" IS NOT NULL THEN
    SELECT m."reason"::text AS reason, m."shipmentLineId" AS line INTO move FROM "StockMove" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."stockMoveId";
    IF FOUND AND (move.reason <> 'SHIPMENT' OR move.line IS DISTINCT FROM NEW."shipmentLineId") THEN
      RAISE EXCEPTION 'cost: cost of sales entry % names stock move %, a % move, not the SHIPMENT of its shipment line', NEW."id", NEW."stockMoveId", move.reason
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  PERFORM "factory_period_refuse_locked_at"(NEW."tenantId", NEW."companyId", NEW."postedAt", format('cost of sales entry %s', NEW."id"));

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT e.* INTO original FROM "CostOfSalesEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF original."reversalOfId" IS NOT NULL
         OR (original."companyId", original."partyId", original."siteId", original."shipmentLineId", original."invoiceLineId", original."stockMoveId", original."currency")
            IS DISTINCT FROM (NEW."companyId", NEW."partyId", NEW."siteId", NEW."shipmentLineId", NEW."invoiceLineId", NEW."stockMoveId", NEW."currency")
         OR (NEW."quantity", NEW."materialAmount", NEW."labourAmount", NEW."subcontractAmount", NEW."overheadAmount")
            IS DISTINCT FROM (-original."quantity", -original."materialAmount", -original."labourAmount", -original."subcontractAmount", -original."overheadAmount") THEN
        RAISE EXCEPTION 'cost: reversal % takes back cost of sales entry % exactly: the same source, the opposite quantity and amounts (%), never a reversal', NEW."id", NEW."reversalOfId", -original."amount"
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "CostOfSalesEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."reversalOfId" = NEW."reversalOfId" AND e."id" <> NEW."id") THEN
        RAISE EXCEPTION 'cost: cost of sales entry % is reversed already', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NOT "factory_cost_actuals_reason_ok"(NEW."reason") THEN
      RAISE EXCEPTION 'cost: reversal % says why (3 to 1,000 characters)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  PERFORM "factory_cost_actuals_require_postings"(NEW."tenantId", NEW."companyId", format('cost of goods sold %s', NEW."id"));
  IF NEW."quantity" <= 0 OR NEW."materialAmount" < 0 OR NEW."labourAmount" < 0 OR NEW."subcontractAmount" < 0 OR NEW."overheadAmount" < 0 THEN
    RAISE EXCEPTION 'cost: cost of sales entry % has a quantity above 0 and amounts of 0 or more (a reversal takes one back)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."shipmentLineId" IS NOT NULL THEN
    SELECT s."companyId" AS company, s."status"::text AS status, l."partyId" AS party, l."quantity" AS quantity INTO shipment
      FROM "ShipmentLine" l JOIN "Shipment" s ON s."tenantId" = l."tenantId" AND s."id" = l."shipmentId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."shipmentLineId";
    IF FOUND AND (shipment.company <> NEW."companyId" OR shipment.party <> NEW."partyId" OR shipment.status NOT IN ('SHIPPED', 'DELIVERED') OR NEW."quantity" <> shipment.quantity) THEN
      RAISE EXCEPTION 'cost: cost of sales entry % is of a line of a shipment of its company and customer that left (this one is %), for its % garment(s)', NEW."id", shipment.status, shipment.quantity
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT i."companyId" AS company, i."status"::text AS status, l."kind"::text AS kind, l."quantity" AS quantity INTO invoice
      FROM "InvoiceLine" l JOIN "Invoice" i ON i."tenantId" = l."tenantId" AND i."id" = l."invoiceId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."invoiceLineId";
    IF FOUND AND (invoice.company <> NEW."companyId" OR invoice.kind <> 'GOODS' OR invoice.status IN ('DRAFT', 'REJECTED') OR NEW."quantity" <> invoice.quantity) THEN
      RAISE EXCEPTION 'cost: cost of sales entry % is of a GOODS line (this one: %) of an issued invoice of its company (this one: %), for its quantity (%)', NEW."id", invoice.kind, invoice.status, invoice.quantity
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_customer_statement_figures_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'receivables: the company, customer and creation of the customer''s figures % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."asOf" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) OR NEW."currency" !~ '^[A-Z]{3}$' OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'receivables: the customer''s figures % are as of a day not after today, in an ISO currency, with a note of 1 to 2000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_bank_figures_ok"(NEW."figures") THEN
    RAISE EXCEPTION 'receivables: the customer''s figures % are { "orders": [{ "reference", "amount" }], "payments": [{ "reference", "date", "amount" }], "balance" } (references 1 to 100 characters, dates YYYY-MM-DD, whole amounts, at most 500 entries each)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_bank_file_ok"(NEW."tenantId", NEW."fileId", NEW."companyId", 'CustomerStatementFigures') THEN
    RAISE EXCEPTION 'receivables: the file of the customer''s figures % is not a file of the company kept for them', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611140503_tax_currency_w2b_guards
CREATE OR REPLACE FUNCTION "factory_declaration_of_intent_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."revokedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'tax: declaration of intent % was revoked on %; it changes no more', OLD."protocolNumber", OLD."revokedAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."companyId", NEW."partyId", NEW."protocolNumber", NEW."protocolDate", NEW."year", NEW."amount", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."partyId", OLD."protocolNumber", OLD."protocolDate", OLD."year", OLD."amount", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'tax: the company, customer, protocol, date, year and amount of declaration of intent % never change (a new declaration is a new row)', OLD."protocolNumber"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."checkedAt" IS NOT NULL AND (NEW."checkedAt", NEW."checkedById", NEW."receiptFileId") IS DISTINCT FROM (OLD."checkedAt", OLD."checkedById", OLD."receiptFileId") THEN
      RAISE EXCEPTION 'tax: the check of declaration of intent % on the tax agency''s site is recorded once', OLD."protocolNumber"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."protocolNumber" IS NULL OR NEW."protocolNumber" !~ '^[0-9]{17}-[0-9]{6}$' THEN
    RAISE EXCEPTION 'tax: a declaration of intent''s protocol is the tax agency''s: 17 digits, a hyphen and 6 digits, not "%"', NEW."protocolNumber"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."protocolDate" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'tax: declaration of intent % is dated % in the future', NEW."protocolNumber", NEW."protocolDate"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."year" < extract(year FROM NEW."protocolDate")::int OR NEW."year" > extract(year FROM NEW."protocolDate")::int + 1 THEN
    RAISE EXCEPTION 'tax: declaration of intent % (dated %) covers its year or the next, not %', NEW."protocolNumber", NEW."protocolDate", NEW."year"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount" <= 0 OR NEW."usedAmount" < 0 OR NEW."usedAmount" > NEW."amount" THEN
    RAISE EXCEPTION 'tax: declaration of intent % declares an amount above 0 and is used from 0 up to it (amount %, used %): a used-up declaration covers no more invoices', NEW."protocolNumber", NEW."amount", NEW."usedAmount"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((NEW."checkedAt" IS NULL AND NEW."checkedById" IS NULL AND NEW."receiptFileId" IS NULL)
          OR (NEW."checkedAt" IS NOT NULL AND NEW."checkedById" IS NOT NULL AND NEW."receiptFileId" IS NOT NULL))
     OR NOT "factory_recall_not_future"(NEW."checkedAt") THEN
    RAISE EXCEPTION 'tax: the check of declaration of intent % has its time (not in the future), its person and the receipt the tax agency''s site printed, all three', NEW."protocolNumber"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."receiptFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."receiptFileId" IS DISTINCT FROM OLD."receiptFileId") THEN
    SELECT f."recordType", f."recordId", f."companyId" INTO file FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."receiptFileId";
    IF FOUND AND (file."recordType" <> 'DeclarationOfIntent' OR file."recordId" <> NEW."id" OR file."companyId" IS DISTINCT FROM NEW."companyId") THEN
      RAISE EXCEPTION 'tax: the receipt of declaration of intent % is a file of the declaration and its company', NEW."protocolNumber"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."revokedAt" IS NULL) <> (NEW."revokeReason" IS NULL) OR NOT "factory_recall_not_future"(NEW."revokedAt")
     OR (NEW."revokeReason" IS NOT NULL AND (char_length(btrim(NEW."revokeReason")) < 3 OR NOT "factory_recall_words_ok"(NEW."revokeReason", 500, true))) THEN
    RAISE EXCEPTION 'tax: declaration of intent % is revoked with its time (not in the future) and why (3 to 500 characters), both', NEW."protocolNumber"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_distributor_notice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status text;
  entry_reported timestamptz;
  party_company uuid;
  action_status text;
  link_company uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."sentAt" IS NOT NULL OR NEW."sentById" IS NOT NULL OR NEW."answeredAt" IS NOT NULL
       OR NEW."answer" IS NOT NULL OR NEW."answeredByName" IS NOT NULL OR NEW."failedAt" IS NOT NULL OR NEW."failureReason" IS NOT NULL
       OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL THEN
      RAISE EXCEPTION 'recall: distributor notice % is written first (DRAFT, not sent, no answer)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."registerEntryId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."registerEntryId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the register entry, the party and the creation of distributor notice % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'CANCELLED'))
      OR (OLD."status" = 'SENT' AND NEW."status" IN ('ANSWERED', 'FAILED'))) THEN
      RAISE EXCEPTION 'recall: distributor notice % moves DRAFT → SENT | CANCELLED, SENT → ANSWERED | FAILED (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT'
       AND (NEW."recallActionId", NEW."channel", NEW."contactName", NEW."contact", NEW."language", NEW."subject", NEW."message", NEW."sentAt", NEW."sentById")
           IS DISTINCT FROM (OLD."recallActionId", OLD."channel", OLD."contactName", OLD."contact", OLD."language", OLD."subject", OLD."message", OLD."sentAt", OLD."sentById") THEN
      RAISE EXCEPTION 'recall: distributor notice % left: what was sent, to whom, how and when never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('ANSWERED', 'FAILED', 'CANCELLED')
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: distributor notice % is % and never changes (only the note); send a new one', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."linkId" IS NOT NULL AND NEW."linkId" IS DISTINCT FROM OLD."linkId" THEN
      RAISE EXCEPTION 'recall: the link of distributor notice % is set once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF (NEW."channel" = 'EMAIL' AND (NEW."contact" IS NULL OR char_length(NEW."contact") > 320 OR NEW."contact" !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'))
     OR (NEW."channel" = 'PHONE' AND (NEW."contact" IS NULL OR NEW."contact" !~ '^\+?[0-9][0-9 ()./-]{4,39}$'))
     OR NOT "factory_recall_words_ok"(NEW."contact", 320, false) OR NOT "factory_recall_words_ok"(NEW."contactName", 200, false) THEN
    RAISE EXCEPTION 'recall: distributor notice % reaches an e-mail address (EMAIL) or a phone number (PHONE), named in one line (up to 200 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."language" IS NULL OR NEW."language" !~ '^[a-z]{2,3}$'
     OR NOT "factory_recall_words_ok"(NEW."subject", 300, false)
     OR NEW."message" IS NULL OR NOT "factory_recall_words_ok"(NEW."message", 20000, true)
     OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: distributor notice % names its language (ISO 639: "it") and has its words (1 to 20000 characters), a subject of one line up to 300 and a note up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."linkId" IS NOT NULL AND NEW."channel" <> 'LINK' THEN
    RAISE EXCEPTION 'recall: distributor notice % names a link only when it goes by link', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('SENT', 'ANSWERED', 'FAILED')) <> (NEW."sentAt" IS NOT NULL) OR (NEW."sentAt" IS NULL) <> (NEW."sentById" IS NULL) THEN
    RAISE EXCEPTION 'recall: distributor notice % is sent with when and by whom (a person), exactly from SENT on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ANSWERED') <> (NEW."answeredAt" IS NOT NULL) OR (NEW."answeredAt" IS NULL) <> (NEW."answer" IS NULL)
     OR (NEW."answer" IS NULL AND NEW."answeredByName" IS NOT NULL)
     OR NOT "factory_recall_words_ok"(NEW."answer", 4000, true) OR NOT "factory_recall_words_ok"(NEW."answeredByName", 200, false)
     OR NEW."answeredAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'recall: distributor notice % is ANSWERED exactly with when (not before it was sent) and the answer (1 to 4000 characters), and who answered (up to 200)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'FAILED') <> (NEW."failedAt" IS NOT NULL) OR (NEW."failedAt" IS NULL) <> (NEW."failureReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."failureReason", 500, true) OR NEW."failedAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'recall: distributor notice % FAILED exactly with when (not before it was sent) and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true) THEN
    RAISE EXCEPTION 'recall: distributor notice % is CANCELLED exactly with when and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."sentAt" IS DISTINCT FROM OLD."sentAt" OR NEW."answeredAt" IS DISTINCT FROM OLD."answeredAt" OR NEW."failedAt" IS DISTINCT FROM OLD."failedAt")
     AND NOT ("factory_recall_not_future"(NEW."sentAt") AND "factory_recall_not_future"(NEW."answeredAt") AND "factory_recall_not_future"(NEW."failedAt")) THEN
    RAISE EXCEPTION 'recall: distributor notice % records when it was sent, answered or failed at times not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' OR (NEW."status" = 'SENT' AND OLD."status" <> 'SENT') THEN
    SELECT e."status"::text, e."reportedAt" INTO entry_status, entry_reported
      FROM "PpeRegisterEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."registerEntryId" FOR SHARE;
    IF FOUND THEN
      IF entry_status <> 'OPEN' THEN
        RAISE EXCEPTION 'recall: distributor notice % is written and sent while its register entry is OPEN (it is %)', NEW."id", entry_status
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."sentAt" IS NOT NULL AND "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."sentAt") < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, entry_reported) THEN
        RAISE EXCEPTION 'recall: distributor notice % is sent on or after the day its register entry was reported', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT p."companyId" INTO party_company FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
    IF FOUND AND party_company IS NOT NULL AND party_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'recall: distributor notice % tells a party of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."recallActionId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."recallActionId" IS DISTINCT FROM OLD."recallActionId") THEN
    SELECT a."status"::text INTO action_status FROM "RecallAction" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."recallActionId";
    IF FOUND AND action_status = 'CANCELLED' THEN
      RAISE EXCEPTION 'recall: distributor notice % tells of a recall that was cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."linkId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."linkId" IS DISTINCT FROM OLD."linkId") THEN
    SELECT l."companyId" INTO link_company FROM "OneOffLink" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."linkId";
    IF FOUND AND link_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'recall: the link of distributor notice % is one of its company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202610316001_people_w2b_guards
CREATE OR REPLACE FUNCTION "factory_employee_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  party_kind text;
  party_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'people: employee % is never deleted; a leaver is LEFT and keeps their name on the history', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'people: the company and creation of employee % never change (another company is a new employment: a new record)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW."firstName") = '' OR btrim(NEW."lastName") = '' OR btrim(NEW."displayName") = '' THEN
    RAISE EXCEPTION 'people: employee % has a first name, a last name and a name shown on the floor', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."employeeCode" IS NOT NULL AND btrim(NEW."employeeCode") = '' THEN
    RAISE EXCEPTION 'people: employee % has an employee code or none, never a blank one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."locale" !~ '^[a-z]{2,3}$' THEN
    RAISE EXCEPTION 'people: the language of employee % is an ISO 639 code (it, en …), not %', NEW."id", NEW."locale"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'AGENCY') <> (NEW."agencyPartyId" IS NOT NULL) OR (NEW."kind" = 'AGENCY' AND NEW."endDate" IS NULL) THEN
    RAISE EXCEPTION 'people: employee % names an agency exactly when they are an AGENCY worker, and an agency worker has the contract''s end date (MES-211)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endDate" IS NOT NULL AND NEW."endDate" < NEW."startDate" THEN
    RAISE EXCEPTION 'people: employee % ends (%) on or after they start (%)', NEW."id", NEW."endDate", NEW."startDate"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'LEFT' AND (NEW."endDate" IS NULL OR NEW."endDate" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now())) THEN
    RAISE EXCEPTION 'people: employee % is LEFT only once their end date has come (it is %)', NEW."id", coalesce(NEW."endDate"::text, 'not set')
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."weeklyMinutes" IS NOT NULL AND (NEW."weeklyMinutes" < 1 OR NEW."weeklyMinutes" > 4800) THEN
    RAISE EXCEPTION 'people: the weekly minutes of employee % are above 0 and at most 4800 (80 hours), not %', NEW."id", NEW."weeklyMinutes"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."agencyPartyId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."agencyPartyId" IS DISTINCT FROM OLD."agencyPartyId") THEN
    SELECT p."kind"::text, p."companyId" INTO party_kind, party_company FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."agencyPartyId";
    IF FOUND AND (party_kind <> 'ORGANISATION' OR (party_company IS NOT NULL AND party_company <> NEW."companyId")) THEN
      RAISE EXCEPTION 'people: the agency of employee % is an organisation of their company or of the whole group', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_evidence_pack_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  problem text;
  found_company uuid;
  file record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'BUILDING' THEN
      RAISE EXCEPTION 'compliance: an evidence pack is made BUILDING when its build starts, then BUILT or FAILED'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."purpose", NEW."technicalFileId", NEW."shipmentId", NEW."scope", NEW."language", NEW."recipient",
        NEW."recipientPartyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."companyId", OLD."purpose", OLD."technicalFileId", OLD."shipmentId", OLD."scope", OLD."language", OLD."recipient",
        OLD."recipientPartyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'compliance: what evidence pack % is built from and for, and its creation, never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'BUILDING' AND NEW."status" IN ('BUILT', 'FAILED')) THEN
      RAISE EXCEPTION 'compliance: evidence pack % cannot move from % to % (BUILDING → BUILT or FAILED)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'BUILDING'
       AND (NEW."contents", NEW."fingerprint", NEW."fileId", NEW."zipFileId", NEW."failureReason", NEW."builtAt")
           IS DISTINCT FROM (OLD."contents", OLD."fingerprint", OLD."fileId", OLD."zipFileId", OLD."failureReason", OLD."builtAt") THEN
      RAISE EXCEPTION 'compliance: evidence pack % is %; it changes no more but its note and a later keep-until day', OLD."id", OLD."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."retainUntil" < OLD."retainUntil" THEN
      RAISE EXCEPTION 'compliance: evidence pack % is kept until %; that day never moves earlier', OLD."id", OLD."retainUntil"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF (NEW."technicalFileId" IS NULL) = (NEW."shipmentId" IS NULL) THEN
    RAISE EXCEPTION 'compliance: evidence pack % is built from a technical file or from a shipment, exactly one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."purpose" = 'SHIPMENT' AND NEW."shipmentId" IS NULL THEN
    RAISE EXCEPTION 'compliance: evidence pack % goes with a shipment, so it is built from that shipment', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."technicalFileId" IS NOT NULL THEN
      SELECT f."companyId" INTO found_company FROM "TechnicalFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."technicalFileId";
      IF FOUND AND found_company <> NEW."companyId" THEN
        RAISE EXCEPTION 'compliance: evidence pack % is built from a technical file of its company', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      SELECT sh."companyId" INTO found_company FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId";
      IF NOT FOUND OR found_company <> NEW."companyId" THEN
        RAISE EXCEPTION 'compliance: evidence pack % is built from a shipment of its company', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF jsonb_typeof(NEW."scope") IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'compliance: evidence pack % keeps what was asked as a JSON object ({ "batchNumbers": […], "include": […] })', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."language" IS NULL OR NEW."language" !~ '^[a-z]{2,3}$' THEN
      RAISE EXCEPTION 'compliance: evidence pack % is in the recipient''s language (ISO 639: "de", "it")', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recipient" IS NULL OR NOT "factory_styles_text_ok"(NEW."recipient", 300) THEN
      RAISE EXCEPTION 'compliance: evidence pack % names its recipient in words (1 to 300 characters)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_bom_options_words_ok"(NEW."note", 2000) THEN
    RAISE EXCEPTION 'compliance: the note of evidence pack % is 1 to 2000 characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'BUILDING' THEN
    IF NEW."contents" IS NOT NULL OR NEW."fingerprint" IS NOT NULL OR NEW."fileId" IS NOT NULL OR NEW."zipFileId" IS NOT NULL
       OR NEW."failureReason" IS NOT NULL OR NEW."builtAt" IS NOT NULL OR NEW."retainUntil" IS NOT NULL THEN
      RAISE EXCEPTION 'compliance: evidence pack % is BUILDING: it has no contents, fingerprint, file, failure or keep-until day yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."status" = 'BUILT' THEN
    IF NEW."contents" IS NULL OR NEW."fingerprint" IS NULL OR NEW."fingerprint" !~ '^[0-9a-f]{64}$' OR NEW."fileId" IS NULL
       OR NEW."builtAt" IS NULL OR NEW."failureReason" IS NOT NULL THEN
      RAISE EXCEPTION 'compliance: evidence pack % is BUILT with its contents, its SHA-256 (lower-case hex), its PDF and when, and no failure', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' OR OLD."status" = 'BUILDING' THEN
      problem := "factory_evidence_pack_contents_problem"(NEW."contents");
      IF problem IS NOT NULL THEN
        RAISE EXCEPTION 'compliance: evidence pack %: %', NEW."id", problem
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."retainUntil" IS NULL OR NEW."retainUntil" < "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."builtAt")) THEN
      RAISE EXCEPTION 'compliance: evidence pack % is kept at least ten years after it was built (until % or later; PPE Reg. art. 8(3))', NEW."id", "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."builtAt"))
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."failureReason" IS NULL OR NOT "factory_bom_options_words_ok"(NEW."failureReason", 500) OR NEW."builtAt" IS NULL
       OR NEW."contents" IS NOT NULL OR NEW."fingerprint" IS NOT NULL OR NEW."fileId" IS NOT NULL OR NEW."zipFileId" IS NOT NULL
       OR NEW."retainUntil" IS NOT NULL THEN
      RAISE EXCEPTION 'compliance: evidence pack % FAILED with why (1 to 500 characters) and when, and nothing of a result', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  FOR file IN
    SELECT s."id", s."recordType", s."recordId", s."companyId"
      FROM "StoredFile" s
     WHERE s."tenantId" = NEW."tenantId" AND s."id" IN (NEW."fileId", NEW."zipFileId")
       AND (TG_OP = 'INSERT' OR s."id" IS DISTINCT FROM OLD."fileId" AND s."id" IS DISTINCT FROM OLD."zipFileId")
  LOOP
    IF (file."recordType", file."recordId", file."companyId") IS DISTINCT FROM ('EvidencePack'::text, NEW."id", NEW."companyId") THEN
      RAISE EXCEPTION 'compliance: the PDF and ZIP of evidence pack % are files of the pack itself (StoredFile recordType "EvidencePack", its id and company)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_evidence_pack_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'BUILT' AND OLD."retainUntil" >= "factory_day_earliest"(OLD."tenantId", OLD."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'compliance: evidence pack % was built and is kept until % (PPE Reg. art. 8(3)); it is not removed before', OLD."id", OLD."retainUntil"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202611140503_tax_currency_w2b_guards
CREATE OR REPLACE FUNCTION "factory_exchange_rate_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prefix text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."source" = 'ECB' THEN
      RAISE EXCEPTION 'currency: the ECB rate % is what the ECB''s file said; it never changes (type a manual rate for the day)', OLD."key"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."base", NEW."quote", NEW."rateDate", NEW."source", NEW."key", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."base", OLD."quote", OLD."rateDate", OLD."source", OLD."key", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'currency: the currencies, day and source of rate % never change (only a manual rate is corrected)', OLD."key"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_tax_currency_code_ok"(NEW."base") OR NOT "factory_tax_currency_code_ok"(NEW."quote") OR NEW."base" = NEW."quote" THEN
    RAISE EXCEPTION 'currency: a rate is between two different ISO 4217 currencies, not % and %', NEW."base", NEW."quote"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."source" = 'ECB' AND NEW."base" <> 'EUR' THEN
    RAISE EXCEPTION 'currency: the ECB''s reference rates are against the euro; an ECB rate''s base is EUR, not %', NEW."base"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."rate" <= 0 THEN
    RAISE EXCEPTION 'currency: the rate of % to % on % is above 0', NEW."base", NEW."quote", NEW."rateDate"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."rateDate" > "factory_day_latest"(NEW."tenantId", NULL, NULL, now()) THEN
    RAISE EXCEPTION 'currency: no rate is known for % yet (the day is in the future)', NEW."rateDate"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'MANUAL') <> (NEW."overriddenById" IS NOT NULL) THEN
    RAISE EXCEPTION 'currency: a manual rate names the person who typed it, an ECB rate nobody (% to % on %)', NEW."base", NEW."quote", NEW."rateDate"
      USING ERRCODE = 'check_violation';
  END IF;
  prefix := concat_ws(':', NEW."base", NEW."quote", to_char(NEW."rateDate", 'YYYY-MM-DD'), NEW."source"::text);
  IF NEW."key" IS NULL OR left(NEW."key", length(prefix)) <> prefix THEN
    RAISE EXCEPTION 'currency: the rate of % to % on % (%) is keyed "%", not "%"', NEW."base", NEW."quote", NEW."rateDate", NEW."source", prefix, NEW."key"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202610318801_protected_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_fitness_judgement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  movable CONSTANT text[] := ARRAY['voidedAt', 'voidedById', 'voidReason', 'taskLimits', 'version', 'updatedAt'];
  visit_status text;
  appointed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'health: judgement % is voided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NULL) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF (NEW."taskLimits" IS NOT NULL AND NEW."outcome" <> 'FIT_WITH_LIMITS')
     OR (NEW."outcome" = 'FIT_WITH_LIMITS' AND NEW."taskLimits" IS NULL AND NEW."voidedAt" IS NULL)
     OR NOT "factory_protected_words_ok"(NEW."taskLimits", 1000) THEN
    RAISE EXCEPTION 'health: judgement % carries task limits (at most 1000 characters: the limit for the task, never the medical reason) exactly when it is FIT_WITH_LIMITS', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."outcome" = 'TEMPORARILY_UNFIT') <> (NEW."unfitUntil" IS NOT NULL) OR coalesce(NEW."unfitUntil" <= NEW."judgedOn", false) THEN
    RAISE EXCEPTION 'health: judgement % says until when exactly when it is TEMPORARILY_UNFIT, a day after the judgement''s', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(NEW."expiresOn" <= NEW."judgedOn", false) OR (NEW."outcome" = 'UNFIT' AND NEW."expiresOn" IS NOT NULL) THEN
    RAISE EXCEPTION 'health: judgement % expires after its day, and an UNFIT judgement does not expire', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."voidedAt" IS NULL) <> (NEW."voidedById" IS NULL) OR (NEW."voidedAt" IS NULL) <> (NEW."voidReason" IS NULL) THEN
    RAISE EXCEPTION 'health: the void of judgement % has its time, who voided it and the reason, all together', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."judgedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) OR NEW."voidedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'health: judgement % is recorded dated today at the latest (not %), and not voided', NEW."id", NEW."judgedOn"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."visitId" IS NOT NULL THEN
      SELECT v."status"::text INTO visit_status FROM "HealthVisit" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."visitId";
      IF FOUND AND visit_status = 'CANCELLED' THEN
        RAISE EXCEPTION 'health: judgement % comes from a visit that took place, not from cancelled visit %', NEW."id", NEW."visitId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."doctorAppointmentId" IS NOT NULL THEN
      SELECT a."role"::text INTO appointed FROM "SafetyAppointment" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."doctorAppointmentId";
      IF FOUND AND appointed <> 'DOCTOR' THEN
        RAISE EXCEPTION 'health: judgement % names the occupational doctor''s appointment, not a % one', NEW."id", appointed
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) OR OLD."voidedAt" IS NOT NULL
     OR NEW."voidedAt" IS NULL
     OR (NEW."taskLimits" IS DISTINCT FROM OLD."taskLimits" AND NEW."taskLimits" IS NOT NULL) THEN
    RAISE EXCEPTION 'health: judgement % never changes; a wrong one is voided once (its task limits may be cleared then) and recorded again', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610318801_protected_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_health_plan_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['needed', 'frequencyMonths', 'endOfEmploymentVisit', 'setOn', 'doctorAppointmentId', 'status', 'version', 'updatedAt'];
  sheet_status text;
  appointed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'health: plan % is archived, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF position(('plan:' || NEW."roleSheetId"::text) IN NEW."key") <> 1 THEN
    RAISE EXCEPTION 'health: plan % has the key plan:<its role sheet> (one plan per role)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."needed" AND (NEW."frequencyMonths" IS NULL OR NEW."frequencyMonths" NOT BETWEEN 1 AND 60))
     OR (NOT NEW."needed" AND (NEW."frequencyMonths" IS NOT NULL OR NEW."endOfEmploymentVisit")) THEN
    RAISE EXCEPTION 'health: plan % asks a visit every 1 to 60 months when the role needs surveillance, and no visit when it does not', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."setOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()) THEN
    RAISE EXCEPTION 'health: plan % was set by the doctor today at the latest, not %', NEW."id", NEW."setOn"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."doctorAppointmentId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."doctorAppointmentId" IS DISTINCT FROM OLD."doctorAppointmentId") THEN
    SELECT a."role"::text INTO appointed FROM "SafetyAppointment" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."doctorAppointmentId";
    IF FOUND AND appointed <> 'DOCTOR' THEN
      RAISE EXCEPTION 'health: plan % names the occupational doctor''s appointment, not a % one', NEW."id", appointed
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'health: plan % starts ACTIVE', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT r."status"::text INTO sheet_status FROM "RoleSheet" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."roleSheetId";
    IF FOUND AND sheet_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'health: plan % is for an ACTIVE role sheet (% is %)', NEW."id", NEW."roleSheetId", sheet_status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) THEN
    RAISE EXCEPTION 'health: the company, role sheet, key and creation of plan % never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610318801_protected_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_health_visit_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  movable CONSTANT text[] := ARRAY['dueOn', 'status', 'bookedOn', 'bookedPlace', 'bookedAt', 'bookedById', 'doneOn', 'cancelledAt', 'cancelledById', 'cancelReason',
                                   'version', 'updatedAt'];
  plan_needed boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'health: visit % is done or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NULL) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF (NEW."type" = 'RETURN_AFTER_ABSENCE') <> (NEW."absenceDays" IS NOT NULL) OR coalesce(NEW."absenceDays" NOT BETWEEN 61 AND 3650, false) THEN
    RAISE EXCEPTION 'health: visit % carries an absence''s length in days exactly when it is a return after more than 60 days of absence (D.Lgs. 81/2008 art. 41 c.2 e-ter), above 60 and at most 3650; nothing else of the absence', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."type" = 'CHANGE_OF_TASK' AND NEW."roleSheetId" IS NULL THEN
    RAISE EXCEPTION 'health: change-of-task visit % names the new role sheet', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."bookedOn" IS NULL) <> (NEW."bookedAt" IS NULL) OR (NEW."bookedOn" IS NULL) <> (NEW."bookedById" IS NULL)
     OR (NEW."bookedPlace" IS NOT NULL AND NEW."bookedOn" IS NULL) OR NOT "factory_protected_words_ok"(NEW."bookedPlace", 200)
     OR (NEW."status" = 'BOOKED' AND NEW."bookedOn" IS NULL) OR (NEW."status" = 'DUE' AND NEW."bookedOn" IS NOT NULL) THEN
    RAISE EXCEPTION 'health: visit % is BOOKED with its day, when and by whom it was booked (the place, at most 200 characters, only with them), and DUE without a booking', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DONE') <> (NEW."doneOn" IS NOT NULL) OR coalesce(NEW."doneOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()), false) THEN
    RAISE EXCEPTION 'health: visit % is DONE exactly with the day it took place, today at the latest', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledById" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'health: visit % is CANCELLED exactly with when, by whom and the reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'CANCELLED' THEN
      RAISE EXCEPTION 'health: visit % starts DUE, BOOKED or DONE (a visit recorded after it took place)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."planId" IS NOT NULL THEN
      SELECT p."needed" INTO plan_needed FROM "HealthPlan" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."planId";
      IF FOUND AND NOT plan_needed THEN
        RAISE EXCEPTION 'health: visit % is planned from a plan that asks visits (plan % says the role needs none)', NEW."id", NEW."planId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) THEN
    RAISE EXCEPTION 'health: the company, person, type, plan, role sheet, absence and creation of visit % never change; a different visit is a new one', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('DONE', 'CANCELLED') THEN
    RAISE EXCEPTION 'health: visit % is %; it no longer changes', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610318701_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_instruction_record_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  signature CONSTANT text[] := ARRAY['signedAt', 'signMethod', 'signedByWorkerId', 'signatureSha256'];
  voiding CONSTANT text[] := ARRAY['voidedAt', 'voidedById', 'voidReason'];
  movable CONSTANT text[] := ARRAY['instructedOn', 'task', 'machineClassId', 'machineId', 'instructorEmployeeId', 'instructorName', 'minutes', 'language',
                                   'languageChecked', 'note', 'version', 'updatedAt'];
  on_floor CONSTANT boolean := current_user = 'factory_floor_runtime';
  machine_class uuid;
  person_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'safety: instruction entry % is voided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF btrim(NEW."task") = '' OR btrim(NEW."instructorName") = '' OR NEW."minutes" < 1 OR NEW."minutes" > 1440 OR NEW."language" !~ '^[a-z]{2}$'
     OR NEW."instructorEmployeeId" = NEW."employeeId" THEN
    RAISE EXCEPTION 'safety: instruction entry % has its task, the instructor''s name (never the person instructed), 1 to 1440 minutes and a two-letter language', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."signMethod" = 'OFFICE' OR (NEW."signedAt" IS NULL) <> (NEW."signMethod" IS NULL)
     OR (NEW."signMethod" = 'FLOOR_PIN') <> (NEW."signedByWorkerId" IS NOT NULL AND NEW."signatureSha256" IS NOT NULL)
     OR (NEW."signMethod" IS DISTINCT FROM 'FLOOR_PIN' AND (NEW."signedByWorkerId" IS NOT NULL OR NEW."signatureSha256" IS NOT NULL))
     OR NOT "factory_safety_sha_ok"(NEW."signatureSha256") THEN
    RAISE EXCEPTION 'safety: instruction entry % is signed by the person with badge and PIN (FLOOR_PIN: the worker and the SHA-256 signed) or on paper (PAPER), with its time', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."voidedAt" IS NULL) <> (NEW."voidedById" IS NULL) OR (NEW."voidedAt" IS NULL) <> (NEW."voidReason" IS NULL) OR NOT "factory_safety_text_ok"(NEW."voidReason") THEN
    RAISE EXCEPTION 'safety: instruction entry % is voided exactly with when, who and why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."machineId" IS NOT NULL AND NEW."machineClassId" IS NOT NULL THEN
    SELECT m."classId" INTO machine_class FROM "Machine" m WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = NEW."machineId";
    IF FOUND AND machine_class <> NEW."machineClassId" THEN
      RAISE EXCEPTION 'safety: the machine of instruction entry % is of the class it names', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."voidedAt" IS NOT NULL OR NEW."signMethod" = 'FLOOR_PIN' THEN
      RAISE EXCEPTION 'safety: instruction entry % starts unsigned (the person signs it on the floor) or with its signed paper, not voided', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."instructedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()) THEN
      RAISE EXCEPTION 'safety: instruction entry % records instruction given today at the latest, not on %', NEW."id", NEW."instructedOn"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT e."status"::text INTO person_status FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
    IF FOUND AND person_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'safety: instruction entry % is of a person who works for the company (ACTIVE)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || signature || voiding || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || signature || voiding || movable)) THEN
    RAISE EXCEPTION 'safety: the company, person and creation of instruction entry % never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'safety: instruction entry % is voided; it changes no more', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF on_floor AND ((to_jsonb(NEW) - (kept || signature || ARRAY['version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || signature || ARRAY['version', 'updatedAt']))) THEN
    RAISE EXCEPTION 'safety: on the floor an instruction entry is only signed by the person; the office writes and voids it (entry %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."signedAt" IS NOT NULL
     AND (to_jsonb(NEW) - (kept || voiding || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || voiding || ARRAY['note', 'version', 'updatedAt'])) THEN
    RAISE EXCEPTION 'safety: instruction entry % is signed; it is only voided now (its signature is written once)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."signedAt" IS NULL AND NEW."signedAt" IS NOT NULL THEN
    IF on_floor <> (NEW."signMethod" = 'FLOOR_PIN') THEN
      RAISE EXCEPTION 'safety: the person signs instruction entry % on the floor with the PIN; the office records only a signed paper', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signMethod" = 'FLOOR_PIN' AND NOT "factory_safety_worker_is"(NEW."tenantId", NEW."siteId", NEW."signedByWorkerId", NEW."employeeId") THEN
      RAISE EXCEPTION 'safety: instruction entry % is signed by the person instructed: worker % is not their floor sign-in', OLD."id", NEW."signedByWorkerId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611141003_cost_actuals_w2b_guards
CREATE OR REPLACE FUNCTION "factory_landed_cost_allocation_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  draft_moves CONSTANT text[] := ARRAY['basis', 'amount', 'note', 'status', 'postedAt', 'postedById', 'version', 'updatedAt'];
  posted_moves CONSTANT text[] := ARRAY['status', 'reversedAt', 'reversedById', 'reverseReason', 'note', 'version', 'updatedAt'];
  line record;
  shares integer;
  total bigint;
BEGIN
  IF TG_OP = 'INSERT' AND NEW."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'cost: landed cost % starts as a DRAFT, not %', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."partyId", NEW."supplierInvoiceLineId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."partyId", OLD."supplierInvoiceLineId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'cost: the company, supplier, charge line and creation of landed cost % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" = 'POSTED') OR (OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED')) THEN
      RAISE EXCEPTION 'cost: landed cost % cannot move from % to % (DRAFT → POSTED → REVERSED)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'REVERSED'
       OR (OLD."status" = 'DRAFT' AND (to_jsonb(NEW) - draft_moves) IS DISTINCT FROM (to_jsonb(OLD) - draft_moves))
       OR (OLD."status" = 'POSTED' AND ((to_jsonb(NEW) - posted_moves) IS DISTINCT FROM (to_jsonb(OLD) - posted_moves) OR NEW."status" <> 'REVERSED')) THEN
      RAISE EXCEPTION 'cost: landed cost % is %; % changes', OLD."id", OLD."status",
        CASE OLD."status" WHEN 'DRAFT' THEN 'only its basis, amount and note' WHEN 'POSTED' THEN 'nothing but its reversal (when, by whom, why)' ELSE 'nothing' END
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."amount" <= 0 OR NEW."currency" !~ '^[A-Z]{3}$' OR NOT "factory_recall_words_ok"(NEW."note", 1000, true) THEN
    RAISE EXCEPTION 'cost: landed cost % has an amount above 0, an ISO currency and a note of 1 to 1,000 characters when given', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."kind"::text AS kind, l."netAmount" AS net, i."companyId" AS company, i."status"::text AS status INTO line
    FROM "SupplierInvoiceLine" l JOIN "SupplierInvoice" i ON i."tenantId" = l."tenantId" AND i."id" = l."invoiceId"
   WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."supplierInvoiceLineId";
  IF FOUND AND (line.kind <> 'CHARGE' OR line.company <> NEW."companyId" OR line.status = 'VOIDED' OR line.net <> NEW."amount") THEN
    RAISE EXCEPTION 'cost: landed cost % lands a CHARGE line (this one: %) of a supplier invoice of its company, not voided (%), for its net amount (%)', NEW."id", line.kind, line.status, line.net
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('POSTED', 'REVERSED')) <> (NEW."postedAt" IS NOT NULL) OR (NEW."postedAt" IS NULL) <> (NEW."postedById" IS NULL)
     OR (NEW."status" = 'REVERSED') <> (NEW."reversedAt" IS NOT NULL) OR (NEW."reversedAt" IS NULL) <> (NEW."reversedById" IS NULL)
     OR (NEW."status" = 'REVERSED') <> (NEW."reverseReason" IS NOT NULL)
     OR (NEW."reverseReason" IS NOT NULL AND NOT "factory_cost_actuals_reason_ok"(NEW."reverseReason"))
     OR NEW."reversedAt" < NEW."postedAt" THEN
    RAISE EXCEPTION 'cost: landed cost % is % with when and by whom it was posted exactly from POSTED on, and when, by whom and why (3 to 1,000 characters) it was reversed exactly when REVERSED, not before its posting', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'POSTED' AND (TG_OP = 'INSERT' OR OLD."status" = 'DRAFT') THEN
    PERFORM "factory_cost_actuals_require_postings"(NEW."tenantId", NEW."companyId", format('landed cost %s', NEW."id"));
    SELECT count(*), coalesce(sum(s."amount"), 0) INTO shares, total FROM "LandedCostShare" s WHERE s."tenantId" = NEW."tenantId" AND s."allocationId" = NEW."id";
    IF shares = 0 OR total <> NEW."amount" THEN
      RAISE EXCEPTION 'cost: landed cost % is posted with its shares adding up to its amount (%): % share(s) add up to %', NEW."id", NEW."amount", shares, total
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM "factory_period_refuse_locked_at"(NEW."tenantId", NEW."companyId", NEW."postedAt", format('landed cost %s', NEW."id"));
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202610316001_people_w2b_guards
CREATE OR REPLACE FUNCTION "factory_leaver_case_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person_state text;
  person_start date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'people: leaver case % is never deleted (cancelled instead)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - ARRAY['tenantId']) <> (to_jsonb(OLD) - ARRAY['tenantId']) THEN
      RAISE EXCEPTION 'people: leaver case % is %; it never changes again', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."id", NEW."employeeId", NEW."startedAt", NEW."startedById", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."employeeId", OLD."startedAt", OLD."startedById", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'people: leaver case % keeps its person and its start', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'OPEN' AND NEW."status" <> 'OPEN' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.people.leaver', NEW."tenantId", NEW."id"), 0));
    END IF;
    IF OLD."status" = 'OPEN' AND NEW."status" = 'DONE'
       AND (NOT EXISTS (SELECT 1 FROM "LeaverStep" s WHERE s."tenantId" = NEW."tenantId" AND s."caseId" = NEW."id")
            OR EXISTS (SELECT 1 FROM "LeaverStep" s WHERE s."tenantId" = NEW."tenantId" AND s."caseId" = NEW."id" AND s."status" = 'OPEN')) THEN
      RAISE EXCEPTION 'people: leaver case % is done only when every one of its steps is done or skipped', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'OPEN' AND NEW."status" = 'CANCELLED' AND OLD."lastWorkingDay" < "factory_day_earliest"(NEW."tenantId", (SELECT e."companyId" FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId"), NULL, now()) THEN
      RAISE EXCEPTION 'people: leaver case % is cancelled only until the last working day (%)', NEW."id", OLD."lastWorkingDay"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" = 'OPEN' AND (NEW."closedAt" IS NOT NULL OR NEW."closedById" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL))
     OR (NEW."status" = 'DONE' AND (NEW."closedAt" IS NULL OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelledById" IS NOT NULL OR NEW."cancelReason" IS NOT NULL))
     OR (NEW."status" = 'CANCELLED' AND (NEW."cancelledAt" IS NULL OR NEW."cancelledById" IS NULL OR coalesce(btrim(NEW."cancelReason"), '') = ''
                                         OR NEW."closedAt" IS NOT NULL OR NEW."closedById" IS NOT NULL)) THEN
    RAISE EXCEPTION 'people: leaver case % is OPEN (neither closed nor cancelled), DONE (when it was closed) or CANCELLED (when, who and why)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT e."status"::text, e."startDate" INTO person_state, person_start FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
    IF NEW."status" = 'OPEN' AND person_state = 'LEFT' THEN
      RAISE EXCEPTION 'people: employee % has left; leaver steps start for an active person', NEW."employeeId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT e."startDate" INTO person_start FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
  END IF;
  IF person_start IS NOT NULL AND NEW."lastWorkingDay" < person_start THEN
    RAISE EXCEPTION 'people: the last working day of leaver case % is on or after the person''s first day (%)', NEW."id", person_start
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611011003_warehouse_depth_w2b_guards
CREATE OR REPLACE FUNCTION "factory_location_w2b_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF NEW."labelCode" IS NOT NULL AND NEW."labelCode" !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$' THEN
    RAISE EXCEPTION 'inventory: the label code of location % is 1 to 64 letters, digits and . _ : / - without spaces (the code its bin label carries), not "%"', NEW."id", NEW."labelCode"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."blockedAt" IS NULL) <> (NEW."blockReason" IS NULL)
     OR (NEW."blockedAt" IS NULL AND (NEW."blockedById" IS NOT NULL OR NEW."blockNote" IS NOT NULL OR NEW."blockedUntil" IS NOT NULL))
     OR (NEW."blockReason" = 'OTHER' AND NEW."blockNote" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."blockNote", 500, true)
     OR NEW."blockedUntil" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."blockedAt") THEN
    RAISE EXCEPTION 'inventory: location % is blocked with when and why (COUNT, DAMAGE, CLEAN_UP, or OTHER in words up to 500 characters), and optionally by whom and until a day not before it was blocked; or not at all', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."blockedAt" IS DISTINCT FROM OLD."blockedAt") AND NOT "factory_recall_not_future"(NEW."blockedAt") THEN
    RAISE EXCEPTION 'inventory: location % is blocked at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611180101_order_apply_guards
CREATE OR REPLACE FUNCTION "factory_order_change_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- B-PR-23: an acceptance may also name the sample round it made (a SAMPLE_ROUND).
  answer_columns CONSTANT text[] := ARRAY['status', 'answer', 'answeredAt', 'answeredById', 'amendmentId', 'sampleRoundId', 'version', 'updatedAt'];
  withdraw_columns CONSTANT text[] := ARRAY['status', 'withdrawnAt', 'version', 'updatedAt'];
  -- B-PR-23: what an accepted request may still name, each once: its amendment, the sample round it made.
  amendment_columns CONSTANT text[] := ARRAY['amendmentId', 'sampleRoundId', 'version', 'updatedAt'];
  -- B-PR-23: the counter-offer, written once (OPEN → COUNTERED).
  counter_columns CONSTANT text[] := ARRAY['status', 'counterApprovalId', 'counteredAt', 'counteredById', 'counterDate', 'counterFee', 'counterNote', 'version', 'updatedAt'];
  answered boolean;
  order_status text;
  address_kinds text[];
  address_status text;
  amendment_made timestamptz;
  -- B-PR-23
  countered boolean;
  counter record;
  round record;
  user_audience text;
  user_status text;
  -- B-SA-005: naming the ask's own message in the order's conversation (once, while the request waits).
  ask_columns CONSTANT text[] := ARRAY['askMessageId', 'version', 'updatedAt'];
  ask record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'portal: change request % is answered or withdrawn, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."answer" IS NOT NULL OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL
       OR NEW."amendmentId" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL OR NEW."version" <> 1
       -- B-PR-23: not countered, no sample round made yet.
       OR NEW."counterApprovalId" IS NOT NULL OR NEW."counteredAt" IS NOT NULL OR NEW."counteredById" IS NOT NULL OR NEW."sampleRoundId" IS NOT NULL THEN
      RAISE EXCEPTION 'portal: a new change request is OPEN, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId";
    -- B-PR-23: a PARTLY_SHIPPED order may still ask to cancel (its unshipped lines), rush, pause and resume (review fix R-35).
    IF FOUND AND order_status NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY')
       AND NOT (order_status = 'PARTLY_SHIPPED' AND NEW."kind" IN ('CANCEL', 'RUSH', 'HOLD', 'RESUME')) THEN
      RAISE EXCEPTION 'portal: order % is %; a change or a cancel is asked only while it is CONFIRMED, IN_PRODUCTION or READY (a PARTLY_SHIPPED order: a cancel, a rush, a pause or a resume)', NEW."orderId", order_status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."requestedDate" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."createdAt") THEN
      RAISE EXCEPTION 'portal: change request % asks for %, a day already past when it was asked', NEW."id", NEW."requestedDate"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: a RESUME only of an order whose pause was accepted (an ACCEPTED HOLD request; whether its holds are still on is
    -- the API's: the partner role reads no hold).
    IF NEW."kind" = 'RESUME'
       AND NOT EXISTS (SELECT 1 FROM "OrderChangeRequest" r
                        WHERE r."tenantId" = NEW."tenantId" AND r."orderId" = NEW."orderId" AND r."kind" = 'HOLD' AND r."status" = 'ACCEPTED') THEN
      RAISE EXCEPTION 'portal: change request % asks to resume order %, whose pause was never accepted', NEW."id", NEW."orderId"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: a batch holds the requests of one customer and one kind (the words name no other customer).
    IF NEW."batchId" IS NOT NULL
       AND NOT "factory_order_change_request_batch_ok"(NEW."tenantId", NEW."batchId", NEW."partyId", NEW."kind"::text, NEW."id") THEN
      RAISE EXCEPTION 'portal: change request % cannot join batch %: a batch holds the requests of one customer and one kind', NEW."id", NEW."batchId"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."orderId", NEW."kind", NEW."reasonCode", NEW."reason", NEW."requestedDate", NEW."shipToAddressId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."orderId", OLD."kind", OLD."reasonCode", OLD."reason", OLD."requestedDate", OLD."shipToAddressId", OLD."createdAt", OLD."createdById")
       -- B-PR-23: nor the impact shown, the kind of round asked and the batch.
       OR (NEW."impact", NEW."sampleKind", NEW."batchId") IS DISTINCT FROM (OLD."impact", OLD."sampleKind", OLD."batchId")
       -- B-SA-005: nor the files a design change sends.
       OR NEW."fileIds" IS DISTINCT FROM OLD."fileIds" THEN
      RAISE EXCEPTION 'portal: the order, kind, ask and creation of change request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-SA-005: the ask's own message, once named, never changes.
    IF OLD."askMessageId" IS NOT NULL AND NEW."askMessageId" IS DISTINCT FROM OLD."askMessageId" THEN
      RAISE EXCEPTION 'portal: change request % names its ask''s message once; it never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: the version of change request % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: a COUNTERED request waits, as an OPEN one does.
    IF OLD."status" NOT IN ('OPEN', 'COUNTERED') THEN
      IF partner OR OLD."status" <> 'ACCEPTED'
         -- B-PR-23: its amendment, or the sample round it made, each named once.
         OR NOT ((OLD."amendmentId" IS NULL AND NEW."amendmentId" IS NOT NULL) OR (OLD."sampleRoundId" IS NULL AND NEW."sampleRoundId" IS NOT NULL))
         OR (OLD."amendmentId" IS NOT NULL AND NEW."amendmentId" IS DISTINCT FROM OLD."amendmentId")
         OR (OLD."sampleRoundId" IS NOT NULL AND NEW."sampleRoundId" IS DISTINCT FROM OLD."sampleRoundId")
         OR (to_jsonb(NEW) - (kept || amendment_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || amendment_columns)) THEN
        RAISE EXCEPTION 'portal: change request % is %; it never changes again (an accepted one names its amendment, or the sample round it made, once)', OLD."id", OLD."status"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."status" IN ('ACCEPTED', 'REFUSED') THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: the office answers change request %, not the customer', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (to_jsonb(NEW) - (kept || answer_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer_columns)) THEN
        RAISE EXCEPTION 'portal: answering change request % changes only %', OLD."id", array_to_string(answer_columns, ', ')
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."status" = 'WITHDRAWN' THEN
      IF (to_jsonb(NEW) - (kept || withdraw_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || withdraw_columns)) THEN
        RAISE EXCEPTION 'portal: withdrawing change request % changes only %', OLD."id", array_to_string(withdraw_columns, ', ')
          USING ERRCODE = 'check_violation';
      END IF;
    -- B-PR-23: the office counters an OPEN request, once.
    ELSIF NEW."status" = 'COUNTERED' AND OLD."status" = 'OPEN' THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: the office counters change request %, not the customer', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (to_jsonb(NEW) - (kept || counter_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || counter_columns)) THEN
        RAISE EXCEPTION 'portal: countering change request % changes only %', OLD."id", array_to_string(counter_columns, ', ')
          USING ERRCODE = 'check_violation';
      END IF;
    -- B-SA-005: a waiting request (OPEN or COUNTERED) names its ask's own message, once, and nothing else with it.
    ELSIF NEW."status" = OLD."status" AND OLD."askMessageId" IS NULL AND NEW."askMessageId" IS NOT NULL THEN
      IF (to_jsonb(NEW) - (kept || ask_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ask_columns)) THEN
        RAISE EXCEPTION 'portal: naming the ask''s message of change request % changes only %', OLD."id", array_to_string(ask_columns, ', ')
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      -- B-PR-23: … or its counter-offer (a COUNTERED request: by its answer or its withdrawal).
      RAISE EXCEPTION 'portal: an OPEN change request (%) changes only by its answer or its withdrawal, or by our counter-offer (a COUNTERED one by its answer or its withdrawal)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: a COUNTERED request is ACCEPTED exactly when the customer said yes to the counter-offer: never refused or
    -- withdrawn after that yes.
    -- B-PR-40: … while that yes stands: once we put it back (the counter's answer reversed, B-PR-30b) it is no yes any more,
    -- and the request is refused (or withdrawn), never accepted.
    IF OLD."status" = 'COUNTERED' AND NEW."status" <> 'COUNTERED' THEN
      SELECT a."status"::text AS status, a."reversedAt" AS reversed_at INTO counter FROM "ApprovalRequest" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."counterApprovalId"; -- B-PR-40: + reversedAt
      IF FOUND AND (NEW."status" = 'ACCEPTED') <> (counter.status IN ('APPROVED', 'APPROVED_WITH_CHANGES') AND counter.reversed_at IS NULL) THEN -- B-PR-40: a yes put back is no yes
        RAISE EXCEPTION 'portal: change request % is ACCEPTED exactly when the customer said yes to its counter-offer, a yes we did not put back (it is now %, the counter-offer %)', OLD."id", NEW."status", counter.status || CASE WHEN counter.reversed_at IS NOT NULL THEN ', put back' ELSE '' END
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF (NEW."kind" = 'CANCEL' AND (NEW."reasonCode" IS NULL OR NEW."requestedDate" IS NOT NULL OR NEW."shipToAddressId" IS NOT NULL))
     OR (NEW."kind" = 'CHANGE' AND NEW."reasonCode" IS NOT NULL)
     OR NEW."reasonCode" !~ '^[A-Z][A-Z0-9_]{0,39}$'
     -- B-SA-005: a design change's words up to 4000.
     OR (NEW."reason" IS NOT NULL AND (btrim(NEW."reason") = '' OR length(NEW."reason") > CASE WHEN NEW."kind"::text = 'DESIGN' THEN 4000 ELSE 2000 END)) THEN
    RAISE EXCEPTION 'portal: change request % (%): a cancel gives a code of the CANCEL reason list and asks no date or address, a change has no reason code; their words up to 2000 (a design change up to 4000)', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-SA-005: a design change: their words (required), no reason code; the files it sends only on a design change: a list
  -- (never null) of 0 to 10, each once.
  IF (NEW."kind"::text = 'DESIGN' AND (NEW."reason" IS NULL OR NEW."reasonCode" IS NOT NULL))
     OR NEW."fileIds" IS NULL
     OR (cardinality(NEW."fileIds") > 0 AND NEW."kind"::text <> 'DESIGN')
     OR cardinality(NEW."fileIds") > 10
     OR (SELECT count(DISTINCT x) FROM unnest(NEW."fileIds") AS x) <> cardinality(NEW."fileIds") THEN
    RAISE EXCEPTION 'portal: change request % (%): a design change says in their words what should change (no reason code); only a design change sends files: up to 10, each once', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-SA-005: the files a design change sends (at Send): AVAILABLE files of its own order or of one of the order's lines,
  -- shared with its own customer. Read as the session: a portal session reads only its own customer's files, so another
  -- customer's file is refused in the same words as one that is not there.
  IF TG_OP = 'INSERT' AND cardinality(NEW."fileIds") > 0
     AND EXISTS (SELECT 1 FROM unnest(NEW."fileIds") AS x(file_id)
                  WHERE NOT EXISTS (SELECT 1 FROM "StoredFile" f
                                     WHERE f."tenantId" = NEW."tenantId" AND f."id" = x.file_id AND f."partyId" = NEW."partyId" AND f."status" = 'AVAILABLE'
                                       AND ((f."recordType" = 'SalesOrder' AND f."recordId" = NEW."orderId")
                                            OR (f."recordType" = 'SalesOrderLine'
                                                AND EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."tenantId" = f."tenantId" AND l."id" = f."recordId" AND l."orderId" = NEW."orderId"))))) THEN
    RAISE EXCEPTION 'portal: design change request % sends only available files of its own order or of its lines, shared with its own customer', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-SA-005 (P21): the ask's own message, when it is named: the customer's INBOUND message shared with it (the reference holds
  -- the party), not held, on its order's thread. Read as the session, as the files.
  IF NEW."askMessageId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."askMessageId" IS NULL) THEN
    SELECT m."direction"::text AS direction, m."held" AS held, t."recordType" AS record_type, t."recordId" AS record_id INTO ask
      FROM "Message" m JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t."id" = m."threadId"
     WHERE m."tenantId" = NEW."tenantId" AND m."partyId" = NEW."partyId" AND m."id" = NEW."askMessageId";
    IF NOT FOUND OR ask.direction <> 'INBOUND' OR ask.held OR ask.record_type <> 'SalesOrder' OR ask.record_id <> NEW."orderId" THEN
      RAISE EXCEPTION 'portal: change request % names as its ask the customer''s own message in its order''s conversation', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- B-PR-23: the production asks' own columns: a code only on a cancel (required, above) or a pause (optional); the date on a
  -- change, a rush (the need-by date) or a split shipment (its first part's); the address on a change only; the kind of round
  -- exactly on a sample round, one of the four a customer asks; the round it made only on an ACCEPTED sample round.
  IF (NEW."kind" IN ('RUSH', 'RESUME', 'SPLIT_SHIPMENT', 'SAMPLE_ROUND') AND NEW."reasonCode" IS NOT NULL)
     OR (NEW."kind" NOT IN ('CHANGE', 'RUSH', 'SPLIT_SHIPMENT') AND NEW."requestedDate" IS NOT NULL)
     OR (NEW."kind" <> 'CHANGE' AND NEW."shipToAddressId" IS NOT NULL)
     OR (NEW."kind" = 'SAMPLE_ROUND') <> (NEW."sampleKind" IS NOT NULL)
     OR NEW."sampleKind"::text NOT IN ('PRE_PRODUCTION', 'SIZE_SET', 'TOP_OF_PRODUCTION', 'BRAND')
     OR (NEW."sampleRoundId" IS NOT NULL AND (NEW."kind" <> 'SAMPLE_ROUND' OR NEW."status" <> 'ACCEPTED')) THEN
    RAISE EXCEPTION 'portal: change request % (%): a code only on a cancel or a pause, a date only on a change, a rush or a split shipment, an address only on a change, the kind of round (pre-production, size set, top of production or the brand''s) exactly on a sample round, the round it made only once accepted', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: the impact shown at Send holds no number (never an amount).
  IF NOT "factory_order_change_request_impact_ok"(NEW."impact") THEN
    RAISE EXCEPTION 'portal: change request % keeps the impact shown at Send as a JSON object of words, codes, dates and yes or no, up to 8000 characters: no number in it, so never an amount', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: the counter-offer: its approval, when and by whom, all or none; COUNTERED always with it, an OPEN request never;
  -- what it offers (a date, a fee, words: at least one) only with it; the fee 0 or more; its words 1 to 2000; its date not
  -- before the day it was countered (Rome); countered not before it was asked, answered or withdrawn not before it was
  -- countered.
  countered := NEW."counterApprovalId" IS NOT NULL;
  IF countered <> (NEW."counteredAt" IS NOT NULL) OR countered <> (NEW."counteredById" IS NOT NULL)
     OR (NEW."status" = 'COUNTERED' AND NOT countered) OR (NEW."status" = 'OPEN' AND countered)
     OR (NOT countered AND (NEW."counterDate" IS NOT NULL OR NEW."counterFee" IS NOT NULL OR NEW."counterNote" IS NOT NULL))
     OR (countered AND NEW."counterDate" IS NULL AND NEW."counterFee" IS NULL AND NEW."counterNote" IS NULL)
     OR NEW."counterFee" < 0
     OR (NEW."counterNote" IS NOT NULL AND (btrim(NEW."counterNote") = '' OR length(NEW."counterNote") > 2000))
     OR NEW."counterDate" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."counteredAt")
     OR NEW."counteredAt" < NEW."createdAt" OR NEW."answeredAt" < NEW."counteredAt" OR NEW."withdrawnAt" < NEW."counteredAt" THEN
    RAISE EXCEPTION 'portal: change request % is % with the wrong counter-offer: its approval request, when and by whom exactly when countered (always when COUNTERED), with a date, a fee of 0 or more or words up to 2000 (at least one), the date not before the day it was countered', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF countered AND (TG_OP = 'INSERT' OR OLD."counterApprovalId" IS NULL) THEN
    SELECT a."kind"::text AS kind, a."recordType" AS record_type, a."recordId" AS record_id, a."companyId" AS company_id, a."status"::text AS status
      INTO counter FROM "ApprovalRequest" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."counterApprovalId";
    IF FOUND AND (counter.kind <> 'COUNTER_OFFER' OR counter.record_type <> 'OrderChangeRequest' OR counter.record_id <> NEW."id"
                  OR counter.company_id <> NEW."companyId" OR counter.status <> 'OPEN') THEN
      RAISE EXCEPTION 'portal: change request % is countered by an OPEN COUNTER_OFFER approval request about it, of its own company and customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."counteredById";
    IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'portal: change request % is countered by an active office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- B-PR-23: the round an accepted sample round ask made: of the kind asked, for the request's customer, made after it was asked.
  IF NEW."sampleRoundId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."sampleRoundId" IS NULL) THEN
    SELECT r."kind"::text AS kind, r."partyId" AS party_id, r."createdAt" AS created_at INTO round
      FROM "SampleRound" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."sampleRoundId";
    IF FOUND AND (round.kind IS DISTINCT FROM NEW."sampleKind"::text OR round.party_id IS DISTINCT FROM NEW."partyId" OR round.created_at < NEW."createdAt") THEN
      RAISE EXCEPTION 'portal: change request % names the sample round it made: of the kind asked, for its own customer, made after it was asked', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  answered := NEW."status" IN ('ACCEPTED', 'REFUSED');
  IF answered <> (NEW."answeredAt" IS NOT NULL) OR answered <> (NEW."answeredById" IS NOT NULL) OR NEW."answeredAt" < NEW."createdAt"
     OR (NOT answered AND NEW."answer" IS NOT NULL)
     OR (NEW."status" = 'REFUSED' AND btrim(coalesce(NEW."answer", '')) = '')
     OR (NEW."answer" IS NOT NULL AND (btrim(NEW."answer") = '' OR length(NEW."answer") > 2000))
     OR (NEW."amendmentId" IS NOT NULL AND NEW."status" <> 'ACCEPTED') THEN
    RAISE EXCEPTION 'portal: change request % is %: the answer (when, who) exactly when ACCEPTED or REFUSED, words to refuse (up to 2000), an amendment only when ACCEPTED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR NEW."withdrawnAt" < NEW."createdAt" THEN
    RAISE EXCEPTION 'portal: change request % is %: withdrawn (when) exactly when WITHDRAWN', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."shipToAddressId" IS NOT NULL AND TG_OP = 'INSERT' THEN
    SELECT a."kinds"::text[], a."status"::text INTO address_kinds, address_status
      FROM "PartyAddress" a WHERE a."tenantId" = NEW."tenantId" AND a."partyId" = NEW."partyId" AND a."id" = NEW."shipToAddressId";
    IF FOUND AND (NOT ('SHIP_TO' = ANY (address_kinds)) OR address_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'portal: change request % asks for one of the customer''s SHIP_TO addresses, not archived', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."amendmentId" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."amendmentId" IS NULL) THEN
    SELECT m."createdAt" INTO amendment_made FROM "SalesOrderAmendment" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."amendmentId";
    IF FOUND AND amendment_made < NEW."createdAt" THEN
      RAISE EXCEPTION 'portal: change request % names an amendment made after it was asked', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_payment_reminder_stopped"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held record;
BEGIN
  SELECT s."invoiceId" AS invoice, s."reason"::text AS reason INTO held FROM "ReminderStop" s
   WHERE s."tenantId" = NEW."tenantId" AND s."invoiceId" = ANY (NEW."invoiceIds") AND s."liftedAt" IS NULL
     AND (s."until" IS NULL OR s."until" >= "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()))
   ORDER BY s."createdAt" LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'receivables: reminder % covers invoice %, whose reminders are stopped (%); it is not approved or sent while the stop holds', NEW."id", held.invoice, held.reason
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610316201_pay_w2b_guards
CREATE OR REPLACE FUNCTION "factory_piece_pay_switch_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  note_only CONSTANT text[] := ARRAY['tenantId', 'preconditionsNote', 'updatedAt', 'version'];
  window_columns CONSTANT text[] := ARRAY['onFrom', 'switchedOnAt', 'switchedOnById', 'offFrom', 'switchedOffAt', 'switchedOffById', 'offReason'];
  notice record;
  dpia record;
  scheme record;
  rules record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay: the legal switch % of piece pay is turned off, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."offFrom" IS NOT NULL OR NEW."switchedOffAt" IS NOT NULL OR NEW."earlierWindows" <> '[]'::jsonb
       OR (NEW."state" = 'OFF' AND (NEW."onFrom" IS NOT NULL OR NEW."switchedOnAt" IS NOT NULL)) THEN
      RAISE EXCEPTION 'pay: the legal switch % of piece pay starts OFF with no window (or ON, through the same gate as turning it on)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."siteId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."siteId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'pay: the company, site and creation of legal switch % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."state" = 'ON' AND NEW."state" = 'ON' AND (to_jsonb(NEW) - note_only) IS DISTINCT FROM (to_jsonb(OLD) - note_only) THEN
      RAISE EXCEPTION 'pay: piece pay is ON at site % (from %); its preconditions never change while it runs (turn it off first)', OLD."siteId", OLD."onFrom"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."state" = 'OFF' AND NEW."state" = 'OFF'
       AND (NEW."onFrom", NEW."switchedOnAt", NEW."switchedOnById", NEW."offFrom", NEW."switchedOffAt", NEW."switchedOffById", NEW."offReason", NEW."earlierWindows")
           IS DISTINCT FROM (OLD."onFrom", OLD."switchedOnAt", OLD."switchedOnById", OLD."offFrom", OLD."switchedOffAt", OLD."switchedOffById", OLD."offReason", OLD."earlierWindows") THEN
      RAISE EXCEPTION 'pay: legal switch % is OFF; the record of its last window never changes (turning it on starts a new one)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."state" = 'ON' AND NEW."state" = 'OFF' THEN
      IF (to_jsonb(NEW) - window_columns - note_only - 'state') IS DISTINCT FROM (to_jsonb(OLD) - window_columns - note_only - 'state')
         OR (NEW."onFrom", NEW."switchedOnAt", NEW."switchedOnById") IS DISTINCT FROM (OLD."onFrom", OLD."switchedOnAt", OLD."switchedOnById") THEN
        RAISE EXCEPTION 'pay: turning legal switch % off changes only the off columns (the window''s start and the preconditions stay on record)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."offFrom" IS NULL OR NEW."switchedOffAt" IS NULL
         OR NEW."offFrom" < greatest(OLD."onFrom", "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."switchedOffAt")) THEN
        RAISE EXCEPTION 'pay: piece pay at site % stops from a day not before its start (%) nor before the day it is turned off; never in the past', OLD."siteId", OLD."onFrom"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW."state" = 'ON' AND (TG_OP = 'INSERT' OR OLD."state" = 'OFF') THEN
      IF NEW."switchedOnAt" IS NULL OR NEW."onFrom" IS NULL
         OR (TG_OP = 'UPDATE' AND OLD."switchedOnAt" IS NOT NULL AND NEW."switchedOnAt" <= OLD."switchedOnAt")
         OR NEW."onFrom" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."switchedOnAt")
         OR (TG_OP = 'UPDATE' AND OLD."offFrom" IS NOT NULL AND NEW."onFrom" < OLD."offFrom") THEN
        RAISE EXCEPTION 'pay: piece pay at site % starts from a day not before the day it is turned on (never in the past) nor before its last window ended', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."earlierWindows" IS DISTINCT FROM (CASE
           WHEN TG_OP = 'UPDATE' AND OLD."onFrom" IS NOT NULL THEN OLD."earlierWindows" || jsonb_build_array(jsonb_build_object('from', OLD."onFrom", 'to', OLD."offFrom"))
           WHEN TG_OP = 'UPDATE' THEN OLD."earlierWindows"
           ELSE '[]'::jsonb END) THEN
        RAISE EXCEPTION 'pay: turning legal switch % on again keeps its earlier windows and appends the one just closed ({ from, to })', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF btrim(coalesce(NEW."ccnlName", '')) = '' OR btrim(coalesce(NEW."ccnlArticle", '')) = '' THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs the CCNL and its article that allow piece work on record (c.c. art. 2100)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT n."kind"::text AS kind, n."status"::text AS status INTO notice FROM "PrivacyNotice" n WHERE n."tenantId" = NEW."tenantId" AND n."id" = NEW."workerNoticeId";
      IF NEW."workerNoticeId" IS NULL OR (FOUND AND (notice.kind <> 'WORKER_FLOOR' OR notice.status <> 'PUBLISHED')) THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs the company''s PUBLISHED worker notice that covers it (Statuto art. 4 c.3; GDPR art. 13)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT d."companyId" AS company_id, d."status"::text AS status INTO dpia FROM "PrivacyDpia" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."dpiaId";
      IF NEW."dpiaId" IS NULL OR (FOUND AND (dpia.company_id <> NEW."companyId" OR dpia.status <> 'STORED')) THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs the company''s STORED DPIA that covers it (GDPR art. 35)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF btrim(coalesce(NEW."consultantName", '')) = '' OR NEW."consultantAgreedOn" IS NULL
         OR NEW."consultantAgreedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."switchedOnAt") THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs the labour consultant''s agreement on record (who, and a day not after today)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT s."status"::text AS status, s."siteId" AS site_id, s."validFrom" AS valid_from, s."validTo" AS valid_to INTO scheme FROM "IncentiveScheme" s
       WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."schemeId";
      IF NEW."schemeId" IS NULL
         OR (FOUND AND (scheme.status <> 'ACTIVE' OR (scheme.site_id IS NOT NULL AND scheme.site_id <> NEW."siteId")
                        OR scheme.valid_from > NEW."onFrom" OR (scheme.valid_to IS NOT NULL AND scheme.valid_to < NEW."onFrom"))) THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs an ACTIVE incentive scheme of the company (its own or a line''s of this site) in force from %', NEW."siteId", NEW."onFrom"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."scanSubject"::text AS subject, r."monitoringBasis"::text AS basis INTO rules FROM "ProductionSettings" r
       WHERE r."tenantId" = NEW."tenantId" AND r."siteId" = NEW."siteId"
       ORDER BY (r."id" = NEW."siteId") DESC
       LIMIT 1;
      IF NOT FOUND OR rules.subject <> 'WORKER' OR rules.basis IS NULL THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs its floor rules to name workers with a legal basis on record (Statuto art. 4 c.1: a union agreement or the Ispettorato''s authorisation; Production › Settings)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM "PeopleLegalGate" g WHERE g."tenantId" = NEW."tenantId" AND g."siteId" = NEW."siteId"
                       AND g."purpose" = 'PERFORMANCE' AND g."switchedOffAt" IS NULL) THEN
        RAISE EXCEPTION 'pay: piece pay at site % needs the site''s PERFORMANCE legal gate switched on (one person''s work figures: Statuto art. 4 c.1; People › Settings)', NEW."siteId"
          USING ERRCODE = 'check_violation';
      END IF;
  END IF;

  IF (NEW."onFrom" IS NULL) <> (NEW."switchedOnAt" IS NULL) OR (NEW."onFrom" IS NULL) <> (NEW."switchedOnById" IS NULL)
     OR (NEW."offFrom" IS NULL) <> (NEW."switchedOffAt" IS NULL) OR (NEW."offFrom" IS NULL) <> (NEW."switchedOffById" IS NULL)
     OR (NEW."offFrom" IS NULL) <> (NEW."offReason" IS NULL) OR btrim(NEW."offReason") = ''
     OR (NEW."state" = 'ON' AND (NEW."onFrom" IS NULL OR NEW."offFrom" IS NOT NULL))
     OR (NEW."state" = 'OFF' AND (NEW."onFrom" IS NULL) <> (NEW."offFrom" IS NULL))
     OR btrim(NEW."ccnlName") = '' OR btrim(NEW."ccnlArticle") = '' OR btrim(NEW."consultantName") = ''
     OR jsonb_typeof(NEW."earlierWindows") <> 'array' THEN
    RAISE EXCEPTION 'pay: legal switch % is % with the wrong columns (ON: a window start and no end; OFF: no window or a whole one with when, who and why; no blank text; the earlier windows a list)', NEW."id", NEW."state"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610316201_pay_w2b_guards
CREATE OR REPLACE FUNCTION "factory_piece_rate_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  late CONSTANT text[] := ARRAY['tenantId', 'status', 'effectiveTo', 'confirmedAt', 'confirmedById', 'supersededAt', 'updatedAt', 'version'];
  table_status text;
  clash record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT'
       OR EXISTS (SELECT 1 FROM "RatePublication" p WHERE p."tenantId" = OLD."tenantId" AND p."versionId" = OLD."id") THEN
      RAISE EXCEPTION 'pay: rate version % is %; only a DRAFT that was never published is deleted (cancel it instead)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'pay: rate version % starts as a DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."tableId", NEW."versionNo", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."tableId", OLD."versionNo", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'pay: the table, number and creation of rate version % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('SUPERSEDED', 'CANCELLED') THEN
      RAISE EXCEPTION 'pay: rate version % is %; it never changes again', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' THEN
      IF (to_jsonb(NEW) - late) IS DISTINCT FROM (to_jsonb(OLD) - late) THEN
        RAISE EXCEPTION 'pay: rate version % is %; its rates and days never change (a new rate is a new version with a reason)', OLD."id", OLD."status"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."effectiveTo" IS NOT NULL AND NEW."effectiveTo" IS DISTINCT FROM OLD."effectiveTo" THEN
        RAISE EXCEPTION 'pay: the last day of rate version % is set once (%)', OLD."id", OLD."effectiveTo"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."confirmedAt" IS NOT NULL AND (NEW."confirmedAt", NEW."confirmedById") IS DISTINCT FROM (OLD."confirmedAt", OLD."confirmedById") THEN
        RAISE EXCEPTION 'pay: rate version % was confirmed once; that never changes', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" IN ('PROVISIONAL', 'PUBLISHED', 'CANCELLED'))
      OR (OLD."status" = 'PROVISIONAL' AND NEW."status" IN ('PUBLISHED', 'SUPERSEDED'))
      OR (OLD."status" = 'PUBLISHED' AND NEW."status" = 'SUPERSEDED')) THEN
      RAISE EXCEPTION 'pay: rate version % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'PUBLISHED' AND NEW."provisional" THEN
      RAISE EXCEPTION 'pay: rate version % is provisional; it is published as PROVISIONAL and confirmed after its trial', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."versionNo" < 1
     OR (NEW."effectiveTo" IS NOT NULL AND NEW."effectiveTo" < NEW."effectiveFrom")
     OR NEW."provisional" <> (NEW."trialEndsOn" IS NOT NULL)
     OR (NEW."trialEndsOn" IS NOT NULL AND NEW."trialEndsOn" <= NEW."effectiveFrom") THEN
    RAISE EXCEPTION 'pay: rate version % has a number from 1, a last day not before its first, and a trial end (after its first day) exactly when provisional', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."confirmedAt" IS NULL) <> (NEW."confirmedById" IS NULL)
     OR (NEW."status" = 'PROVISIONAL' AND (NOT NEW."provisional" OR NEW."confirmedAt" IS NOT NULL))
     OR (NEW."status" = 'PUBLISHED' AND NEW."provisional" <> (NEW."confirmedAt" IS NOT NULL))
     OR (NEW."status" IN ('DRAFT', 'CANCELLED') AND NEW."confirmedAt" IS NOT NULL)
     OR (NEW."status" = 'SUPERSEDED') <> (NEW."supersededAt" IS NOT NULL)
     OR (NEW."status" = 'SUPERSEDED' AND NEW."effectiveTo" IS NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL) OR btrim(NEW."cancelReason") = '' THEN
    RAISE EXCEPTION 'pay: rate version % is % with the wrong columns (confirmed exactly when a provisional one is confirmed; superseded with its time and a last day; cancelled with its time and why)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'DRAFT' AND NEW."status" IN ('PROVISIONAL', 'PUBLISHED') THEN
    PERFORM "factory_pay_lock"('factory.pay.rate-table', NEW."tenantId", NEW."tableId");
    IF NOT EXISTS (SELECT 1 FROM "PieceRateEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."versionId" = NEW."id") THEN
      RAISE EXCEPTION 'pay: rate version % has no rate; it cannot be put in force', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "RatePublication" p WHERE p."tenantId" = NEW."tenantId" AND p."versionId" = NEW."id" AND p."status" = 'PUBLISHED'
                    AND "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", p."publishedAt") <= NEW."effectiveFrom") THEN
      RAISE EXCEPTION 'pay: rate version % was not published to the workers on or before its first day %; rates are told before they apply (c.c. art. 2101)', NEW."id", NEW."effectiveFrom"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT t."status"::text INTO table_status FROM "PieceRateTable" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."tableId";
    IF FOUND AND table_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'pay: the table of rate version % is %; an archived table puts no rate in force', NEW."id", table_status
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT v."id", v."versionNo", v."effectiveFrom", v."effectiveTo" INTO clash FROM "PieceRateVersion" v
     WHERE v."tenantId" = NEW."tenantId" AND v."tableId" = NEW."tableId" AND v."id" <> NEW."id"
       AND v."status" IN ('PROVISIONAL', 'PUBLISHED', 'SUPERSEDED')
       AND v."effectiveFrom" <= coalesce(NEW."effectiveTo", 'infinity'::date)
       AND NEW."effectiveFrom" <= coalesce(v."effectiveTo", 'infinity'::date)
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'pay: rate version % (from %) overlaps version % of the same table (% to %); set its last day first', NEW."id", NEW."effectiveFrom", clash."versionNo", clash."effectiveFrom", coalesce(clash."effectiveTo"::text, 'open')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202612232990_order_and_price_rules_together_guards
CREATE OR REPLACE FUNCTION "factory_portal_order_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  kept CONSTANT text[] := ARRAY['tenantId'];
  -- B-CP-005: the parts sent later and who saved it last are draft columns too. OD s.1 (5): and the subject (both doors).
  -- owb G1 (a): and the order's picture, its three columns (both doors).
  -- s2-grid: and the lines grid's layout (both doors).
  -- And when a draft its customer deleted goes for good (null: not deleted; Undo clears it).
  draft_columns CONSTANT text[] := ARRAY['source', 'customerRef', 'shipToAddressId', 'requestedDate', 'note', 'currency', 'laterParts', 'lastEditedById', 'lastEditedAt', 'subject', 'pictureFileId', 'pictureSetAt', 'pictureSetById', 'version', 'updatedAt', 'lineLayout', 'discardAt'];
  -- owr-s2-22: + the customer's own number, given by the database at the first Send (…_customer_seq below); every other move keeps it.
  send_columns CONSTANT text[] := ARRAY['status', 'number', 'sentAt', 'sentById', 'version', 'updatedAt', 'customerSeq'];
  decide_columns CONSTANT text[] := ARRAY['status', 'decidedAt', 'decidedById', 'refuseReason', 'salesOrderId', 'quoteId', 'version', 'updatedAt'];
  withdraw_columns CONSTANT text[] := ARRAY['status', 'withdrawnAt', 'version', 'updatedAt', 'discardAt'];
  -- owb G1 (b): the picture of a sent request (both doors). owb G1 (c): "Take it back", SENT → DRAFT (both doors).
  picture_columns CONSTANT text[] := ARRAY['pictureFileId', 'pictureSetAt', 'pictureSetById'];
  take_back_columns CONSTANT text[] := ARRAY['status', 'sentAt', 'sentById', 'version', 'updatedAt'];
  -- end owb G1 (b), (c)
  sent_head_columns CONSTANT text[] := ARRAY['subject', 'requestedDate']; -- owb-of-wf5: the office's two head cells of a sent order
  -- owr-s2-fl4: "Restrict on the floor" of a DRAFT or SENT order — the office's alone (hidden from the partner role, no grant either).
  restrict_columns CONSTANT text[] := ARRAY['floorRestricted', 'floorRestrictedAt', 'floorRestrictedById'];
  -- s2-grid: the lines grid's layout of a SENT request (both doors: how its lines are shown, never what they are).
  layout_columns CONSTANT text[] := ARRAY['lineLayout'];
  allowed text[];
  sent boolean;
  decided boolean;
  refused_back boolean;
  address_kinds text[];
  address_status text;
  quote_company uuid;
  -- OD s.1 (4), (6): line_count and empty_lines dropped with the rules that counted them (Send needs nothing).
  inquiry_company uuid; -- owr-s2-ov1c
  inquiry_party uuid; -- owr-s2-ov1c
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'portal: order request % is %; only a draft is discarded', coalesce(OLD."number", OLD."id"::text), OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owb G1 (e): a draft taken back keeps the number of its earlier Send: it is withdrawn, never discarded.
    IF OLD."number" IS NOT NULL THEN
      RAISE EXCEPTION 'portal: order request % was sent once and keeps its number; it is withdrawn, never discarded', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owb G1 (e)
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."number" IS NOT NULL OR NEW."sentAt" IS NOT NULL OR NEW."sentById" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'portal: a new order request is a DRAFT, unnumbered and unsent, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    -- OD s.1 (3): a new request starts with no style draft made for it (the style drafts check says the same: it also reads
    -- every later change of the list; this guard keeps the insert's whole shape in one place).
    IF coalesce(cardinality(NEW."styleIds"), -1) <> 0 THEN
      RAISE EXCEPTION 'portal: a new order request starts with no style draft made for it yet'
        USING ERRCODE = 'check_violation';
    END IF;
    -- end OD s.1 (3)
    -- owr-s2-ov1c (BLOCKS A3): the request (Inquiry) a draft is started from ("Make order") is the office's to name (the partner role
    -- holds no grant on it either), and it is a request of the draft's own company and customer (the brand wall: never another
    -- customer's, never a prospect's). A request this session cannot see is skipped (the foreign key holds that it exists).
    IF NEW."inquiryId" IS NOT NULL THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: only the office starts an order request from a request (inquiry)'
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT i."companyId", i."partyId" INTO inquiry_company, inquiry_party
        FROM "Inquiry" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."inquiryId";
      IF FOUND AND (inquiry_company <> NEW."companyId" OR inquiry_party IS DISTINCT FROM NEW."partyId") THEN
        RAISE EXCEPTION 'portal: order request % is started from a request (inquiry) of its own company and customer', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- end owr-s2-ov1c
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'portal: the company, customer and creation of order request % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s2-ov1c: the request (Inquiry) it was started from is named at its insert and never changes (no move below lists it).
    IF NEW."inquiryId" IS DISTINCT FROM OLD."inquiryId" THEN
      RAISE EXCEPTION 'portal: order request % keeps the request (inquiry) it was started from, for ever', coalesce(OLD."number", OLD."id"::text)
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owr-s2-ov1c
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: the version of order request % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Take back: the office's no taken back by its own command: the request is SENT again, as before the no.
    refused_back := OLD."status" = 'REFUSED' AND NEW."status" = 'SENT' AND NOT partner AND "factory_override_allows"('TAKE_BACK_REFUSE');
    IF OLD."status" IN ('ACCEPTED', 'REFUSED', 'WITHDRAWN') AND NOT refused_back THEN
      RAISE EXCEPTION 'portal: order request % is %; it never changes again', coalesce(OLD."number", OLD."id"::text), OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF refused_back THEN
      allowed := decide_columns;
    ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
      -- OD s.1 (1): the office edits a DRAFT too (the API checks orders.manage over the company and the customer, Owner's yes
      -- 1a); only the office names the style drafts it made for it.
      allowed := draft_columns;
      IF NOT partner THEN
        allowed := draft_columns || ARRAY['styleIds'] || restrict_columns; -- owr-s2-fl4: and Restrict on the floor
      END IF;
      -- end OD s.1 (1)
    -- OD s.1 (2): a SENT request, not decided yet, stays SENT while the office names the style drafts it made for it (design
    -- work goes on after the customer's Send); nothing else of it changes, and the customer changes nothing of it.
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'SENT' THEN
      -- owb G1 (b): the order's picture changes while SENT too (design § 5zj A, O96: "change the thumbnails of the orders
      -- already sent"): the customer changes it and nothing else (was: nothing at all); the office the style drafts and it.
      IF partner THEN
        allowed := picture_columns || ARRAY['version', 'updatedAt'] || layout_columns; -- s2-grid
        IF (to_jsonb(NEW) - (kept || allowed)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || allowed)) THEN
          RAISE EXCEPTION 'portal: order request % was sent; the customer changes only its picture (the office names the style drafts it made for it)', OLD."number"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        -- owb-of-wf5 (the design's canEditOrder, sheet.js `can`): and its subject and wanted day (the office's head cells of a sent
        -- order); nothing else of the head (named after the earlier ones, so the words keep their start).
        allowed := ARRAY['styleIds'] || picture_columns || ARRAY['version', 'updatedAt'] || sent_head_columns || restrict_columns || layout_columns; -- owr-s2-fl4, s2-grid
      END IF;
      -- end owb G1 (b)
    -- end OD s.1 (2)
    ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' THEN
      allowed := send_columns;
      IF partner THEN
        allowed := send_columns || draft_columns;
      END IF;
    ELSIF OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'REFUSED') THEN
      IF partner THEN
        RAISE EXCEPTION 'portal: the office decides order request %, not the customer', OLD."number"
          USING ERRCODE = 'check_violation';
      END IF;
      allowed := decide_columns;
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'WITHDRAWN' THEN
      allowed := withdraw_columns;
    -- owb G1 (c): NEW move SENT → DRAFT, "Take it back" (design § 5zi; the customer's portal or the office, before the factory
    -- decided): only the status, when and who sent it (both cleared, the state rule below), the version and updatedAt change;
    -- the number stays (it is not among them) and a later Send keeps it (the number rule below). A DRAFT again: its header,
    -- lines, sizes and people are edited as before (their guards read only the status).
    ELSIF OLD."status" = 'SENT' AND NEW."status" = 'DRAFT' THEN
      -- owb G1 (c2) (PL-review § 2.8): refused once the factory acted on it — the office named a style draft for it (taking it
      -- back would leave that work behind).
      IF coalesce(cardinality(OLD."styleIds"), 0) > 0 THEN
        RAISE EXCEPTION 'portal: the factory already started work on request %; ask the factory', OLD."number"
          USING ERRCODE = 'check_violation';
      END IF;
      -- end owb G1 (c2)
      allowed := take_back_columns;
    -- owb G1 (e): a draft taken back (it has the number of its earlier Send) is withdrawn as a sent one is, with when; a draft
    -- that was never sent is discarded instead (DELETE), never withdrawn.
    ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'WITHDRAWN' THEN
      IF OLD."number" IS NULL THEN
        RAISE EXCEPTION 'portal: order request % was never sent; a draft is discarded, not withdrawn', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      allowed := withdraw_columns;
    -- end owb G1 (c), (e)
    ELSE
      -- owb G1 (c), (e): the words name the two new moves.
      RAISE EXCEPTION 'portal: order request % moves DRAFT → SENT → ACCEPTED, REFUSED or WITHDRAWN (SENT → DRAFT when taken back; a draft taken back → WITHDRAWN), not % → %', coalesce(OLD."number", OLD."id"::text), OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - (kept || allowed)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || allowed)) THEN
      RAISE EXCEPTION 'portal: order request % (% → %) changes only %', coalesce(OLD."number", OLD."id"::text), OLD."status", NEW."status", array_to_string(allowed, ', ')
        USING ERRCODE = 'check_violation';
    END IF;
    -- owb G1 (c), (d): the number is given once, at the first Send, and never changes again: a Send after "Take it back" sends
    -- the request under the same number (only DRAFT → SENT may write the number at all).
    IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
      RAISE EXCEPTION 'portal: order request % keeps its number for ever; a Send after it was taken back sends it under the same number', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    -- end owb G1 (c), (d)
  END IF;

  IF NEW."currency" !~ '^[A-Z]{3}$'
     OR (NEW."customerRef" IS NOT NULL AND (btrim(NEW."customerRef") <> NEW."customerRef" OR NEW."customerRef" = '' OR length(NEW."customerRef") > 100))
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 4000))
     OR (NEW."number" IS NOT NULL AND (btrim(NEW."number") <> NEW."number" OR NEW."number" = '' OR length(NEW."number") > 40)) THEN
    RAISE EXCEPTION 'portal: order request % has an ISO currency, a reference of 1 to 100 trimmed characters, a note of up to 4000, a number of up to 40', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- OD s.1 (5): the subject, as a mail's: none (null) or 1 to 200 trimmed characters.
  IF NEW."subject" IS NOT NULL AND (btrim(NEW."subject") <> NEW."subject" OR NEW."subject" = '' OR length(NEW."subject") > 200) THEN
    RAISE EXCEPTION 'portal: order request % has a subject of 1 to 200 trimmed characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (5)
  -- B-CP-005: the parts sent later, each once (a list, maybe empty); who saved it last together with when.
  IF NEW."laterParts" IS NULL
     OR EXISTS (SELECT 1 FROM unnest(NEW."laterParts") p WHERE p IS NULL)
     OR cardinality(NEW."laterParts") <> (SELECT count(DISTINCT p) FROM unnest(NEW."laterParts") p)
     OR (NEW."lastEditedById" IS NULL) <> (NEW."lastEditedAt" IS NULL) THEN
    RAISE EXCEPTION 'portal: order request % names the parts it sends later each once, and who saved it last together with when (both or neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end B-CP-005
  sent := NEW."status" <> 'DRAFT';
  decided := NEW."status" IN ('ACCEPTED', 'REFUSED');
  -- owb G1 (d): every state after DRAFT has its number, and a DRAFT may keep the number of an earlier Send (taken back); a new
  -- request is still unnumbered (the INSERT rule above). When and who sent it: together; set while SENT and once decided;
  -- never on a DRAFT (taken back clears them); a request withdrawn keeps what it had (sent, or a draft taken back: none).
  -- Was: the number, when and who exactly from SENT on.
  IF (sent AND NEW."number" IS NULL)
     OR (NEW."sentAt" IS NULL) <> (NEW."sentById" IS NULL)
     OR (NEW."status" IN ('SENT', 'ACCEPTED', 'REFUSED') AND NEW."sentAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."sentAt" IS NOT NULL)
     OR NEW."sentAt" < NEW."createdAt" THEN
    RAISE EXCEPTION 'portal: order request % is %: its number, when and who sent it from SENT on, together (a draft taken back keeps its number only; a withdrawn one keeps what it had)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end owb G1 (d)
  IF decided <> (NEW."decidedAt" IS NOT NULL) OR decided <> (NEW."decidedById" IS NOT NULL) OR NEW."decidedAt" < NEW."sentAt"
     OR (NEW."status" = 'REFUSED') <> (btrim(coalesce(NEW."refuseReason", '')) <> '') OR length(NEW."refuseReason") > 2000
     OR (NEW."status" = 'ACCEPTED') <> ((NEW."salesOrderId" IS NULL) <> (NEW."quoteId" IS NULL))
     OR (NEW."status" <> 'ACCEPTED' AND (NEW."salesOrderId" IS NOT NULL OR NEW."quoteId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'portal: order request % is %: the decision (when, who) exactly when ACCEPTED or REFUSED, words exactly when REFUSED, the order or quote it became (one) exactly when ACCEPTED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR NEW."withdrawnAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'portal: order request % is %: withdrawn (when) exactly when WITHDRAWN', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."shipToAddressId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."shipToAddressId" IS DISTINCT FROM OLD."shipToAddressId") THEN
    SELECT a."kinds"::text[], a."status"::text INTO address_kinds, address_status
      FROM "PartyAddress" a WHERE a."tenantId" = NEW."tenantId" AND a."partyId" = NEW."partyId" AND a."id" = NEW."shipToAddressId";
    IF FOUND AND (NOT ('SHIP_TO' = ANY (address_kinds)) OR address_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'portal: order request % is delivered to one of the customer''s SHIP_TO addresses, not archived', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' THEN
    -- OD s.1 (4), (6) (addendum R1): Send needs NOTHING — no line, no pieces (what the order needs is asked at the office's
    -- Confirm). The B-CP-005 count of the lines and of the lines without pieces, and both its raises, are dropped.
    IF NEW."requestedDate" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."sentAt") THEN
      RAISE EXCEPTION 'portal: order request % asks for % , before the day it is sent', NEW."id", NEW."requestedDate"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."quoteId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."quoteId" IS DISTINCT FROM OLD."quoteId") THEN
    SELECT q."companyId" INTO quote_company FROM "Quote" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."quoteId";
    IF FOUND AND quote_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'portal: order request % became a quote of its own company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202610284901_privacy_guards
CREATE OR REPLACE FUNCTION "factory_privacy_dpia_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pdf record;
  check_pdf boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'privacy: DPIA % is %; only a DRAFT is deleted', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."fileId" IS NOT NULL OR NEW."fileSha256" IS NOT NULL OR NEW."storedAt" IS NOT NULL OR NEW."storedById" IS NOT NULL OR NEW."supersededAt" IS NOT NULL THEN
      RAISE EXCEPTION 'privacy: DPIA % starts as a DRAFT, without its signed PDF', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."versionNo", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."versionNo", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'privacy: the company, version number and creation of DPIA % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" = 'STORED') OR (OLD."status" = 'STORED' AND NEW."status" = 'SUPERSEDED')) THEN
      RAISE EXCEPTION 'privacy: DPIA % moves DRAFT → STORED → SUPERSEDED, not % → %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT'
       AND (to_jsonb(NEW) - 'tenantId' - 'status' - 'supersededAt' - 'version' - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'tenantId' - 'status' - 'supersededAt' - 'version' - 'updatedAt') THEN
      RAISE EXCEPTION 'privacy: DPIA % is %; it never changes (a later version replaces it)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SUPERSEDED' THEN
      RAISE EXCEPTION 'privacy: DPIA % is SUPERSEDED; it never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    check_pdf := NEW."fileId" IS DISTINCT FROM OLD."fileId" OR NEW."fileSha256" IS DISTINCT FROM OLD."fileSha256" OR (OLD."status" = 'DRAFT' AND NEW."status" = 'STORED');
    IF OLD."status" = 'STORED' AND NEW."status" = 'SUPERSEDED'
       AND NOT EXISTS (SELECT 1 FROM "PrivacyDpia" d WHERE d."tenantId" = NEW."tenantId" AND d."companyId" = NEW."companyId" AND d."versionNo" > NEW."versionNo" AND d."status" IN ('DRAFT', 'STORED')) THEN
      RAISE EXCEPTION 'privacy: DPIA % is superseded only by a later version of the same company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."versionNo" < 1 OR btrim(NEW."scope") = '' OR (NEW."fileSha256" IS NOT NULL AND NEW."fileSha256" !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'privacy: DPIA % has a version number from 1, a scope, and the SHA-256 (hex) of its PDF', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'DRAFT' AND (NEW."storedAt" IS NOT NULL OR NEW."storedById" IS NOT NULL) THEN
    RAISE EXCEPTION 'privacy: DPIA % is a DRAFT; it is not stored yet', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'DRAFT' THEN
    IF NEW."fileId" IS NULL OR NEW."fileSha256" IS NULL OR btrim(coalesce(NEW."signedByName", '')) = '' OR NEW."signedOn" IS NULL OR NEW."reviewDueOn" IS NULL
       OR NEW."storedAt" IS NULL OR NEW."storedById" IS NULL THEN
      RAISE EXCEPTION 'privacy: a stored DPIA (%) names its signed PDF, who signed it and on which day, its review day, and who stored it when', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."storedAt") OR NEW."reviewDueOn" <= NEW."signedOn" THEN
      RAISE EXCEPTION 'privacy: DPIA % was signed on or before the day it is stored, and is reviewed after it was signed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" = 'SUPERSEDED') <> (NEW."supersededAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'privacy: DPIA % names when it was superseded exactly when it was', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."fileId" IS NULL) <> (NEW."fileSha256" IS NULL) THEN
    RAISE EXCEPTION 'privacy: DPIA % names its PDF with the PDF''s SHA-256', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."fileId" IS NOT NULL AND check_pdf THEN
    SELECT f."recordType", f."recordId", f."status"::text AS status, f."sha256" INTO pdf FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
    IF FOUND AND (pdf."recordType" <> 'PrivacyDpia' OR pdf."recordId" <> NEW."id" OR pdf.status <> 'AVAILABLE' OR pdf."sha256" <> NEW."fileSha256") THEN
      RAISE EXCEPTION 'privacy: the signed PDF of DPIA % is an available file of that DPIA, with its SHA-256', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611011703_service_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_product_safety_report_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'version', 'updatedAt', 'reporterName', 'reporterEmail', 'reporterPhone'];
  problem text;
  case_kind text;
  entry_style uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'NEW' OR NEW."seenAt" IS NOT NULL OR NEW."closedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'service: safety report % starts NEW, not seen or closed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."number", NEW."source", NEW."receivedAt", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."number", OLD."source", OLD."receivedAt", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'service: the company, number, source, receive time and creation of safety report % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CLOSED'
       AND ((to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept)
            OR (NEW."reporterName" IS NOT NULL AND NEW."reporterName" IS DISTINCT FROM OLD."reporterName")
            OR (NEW."reporterEmail" IS NOT NULL AND NEW."reporterEmail" IS DISTINCT FROM OLD."reporterEmail")
            OR (NEW."reporterPhone" IS NOT NULL AND NEW."reporterPhone" IS DISTINCT FROM OLD."reporterPhone")) THEN
      RAISE EXCEPTION 'service: safety report % is CLOSED; it never changes but for the reporter''s data erased on request', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'NEW' AND NEW."status" IN ('ASSESSING', 'CLOSED')) OR (OLD."status" = 'ASSESSING' AND NEW."status" = 'CLOSED')) THEN
      RAISE EXCEPTION 'service: safety report % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."seenAt" IS NOT NULL AND (NEW."seenAt", NEW."seenById") IS DISTINCT FROM (OLD."seenAt", OLD."seenById"))
       OR (OLD."serviceCaseId" IS NOT NULL AND NEW."serviceCaseId" IS DISTINCT FROM OLD."serviceCaseId")
       OR (OLD."registerEntryId" IS NOT NULL AND NEW."registerEntryId" IS DISTINCT FROM OLD."registerEntryId") THEN
      RAISE EXCEPTION 'service: who saw safety report % first, its service case and its register entry are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."whatHappened" IS NULL OR NOT "factory_recall_words_ok"(NEW."whatHappened", 4000, true) THEN
    RAISE EXCEPTION 'service: safety report % says what happened in 1 to 4000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'PORTAL' AND NEW."partyId" IS NULL) OR (NEW."contactId" IS NOT NULL AND NEW."partyId" IS NULL)
     OR (NEW."colourwayId" IS NOT NULL AND NEW."styleId" IS NULL) THEN
    RAISE EXCEPTION 'service: safety report % names its customer when it came through the portal, a contact with their customer and a colourway with its style', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."reporterName", 200, false)
     OR (NEW."reporterEmail" IS NOT NULL AND (char_length(NEW."reporterEmail") > 254 OR NEW."reporterEmail" !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
     OR (NEW."reporterPhone" IS NOT NULL AND NEW."reporterPhone" !~ '^\+?[0-9][0-9 ()./-]{4,39}$') THEN
    RAISE EXCEPTION 'service: safety report % names its reporter (1 to 200 characters), an e-mail address and a phone number in their shapes', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ("factory_service_label_ok"(NEW."serial") AND "factory_service_label_ok"(NEW."batchNumber") AND "factory_recall_words_ok"(NEW."size", 20, false)) THEN
    RAISE EXCEPTION 'service: safety report % names a serial and a batch of one line (1 to 100 characters) and a size of 1 to 20', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."garmentSerial" IS NOT NULL AND NEW."garmentBatch" IS NOT NULL)
     AND (TG_OP = 'INSERT' OR (NEW."garmentSerial", NEW."garmentBatch") IS DISTINCT FROM (OLD."garmentSerial", OLD."garmentBatch")) THEN
    problem := "factory_service_garment_problem"(NEW."tenantId", NEW."garmentSerial", NEW."garmentBatch", false);
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'service: safety report %: %', NEW."id", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_recall_not_future"(NEW."receivedAt") OR NEW."occurredOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."receivedAt") THEN
    RAISE EXCEPTION 'service: safety report % reached us at a time not in the future, and what it tells happened by then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."seenAt" IS NULL) <> (NEW."seenById" IS NULL) OR NOT "factory_recall_not_future"(NEW."seenAt")
     OR (NEW."status" = 'ASSESSING' AND NEW."seenAt" IS NULL) THEN
    RAISE EXCEPTION 'service: safety report % is seen with when and by whom (not in the future), before quality assesses it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) OR (NEW."status" = 'CLOSED') <> (NEW."closedById" IS NOT NULL)
     OR (NEW."status" = 'CLOSED') <> (NEW."closeNote" IS NOT NULL)
     OR NOT "factory_recall_words_ok"(NEW."closeNote", 2000, true) OR NOT "factory_recall_not_future"(NEW."closedAt") THEN
    RAISE EXCEPTION 'service: safety report % is closed exactly with when, by whom and the words (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."serviceCaseId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."serviceCaseId" IS DISTINCT FROM OLD."serviceCaseId") THEN
    SELECT c."kind"::text INTO case_kind FROM "ServiceCase" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."serviceCaseId";
    IF FOUND AND case_kind <> 'SAFETY' THEN
      RAISE EXCEPTION 'service: safety report % opens a SAFETY service case, not a % one', NEW."id", case_kind
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."registerEntryId" IS NOT NULL AND NEW."styleId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR (NEW."registerEntryId", NEW."styleId") IS DISTINCT FROM (OLD."registerEntryId", OLD."styleId")) THEN
    SELECT r."styleId" INTO entry_style FROM "PpeRegisterEntry" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."registerEntryId";
    IF FOUND AND entry_style IS DISTINCT FROM NEW."styleId" THEN
      RAISE EXCEPTION 'service: safety report % is filed in a register entry of its own style', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_production_control_test_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  found_company uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."styleId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'compliance: the company, style and creation of production-control test % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."result" IS NOT NULL
       AND (NEW."siteId", NEW."workOrderId", NEW."batchNumber", NEW."test", NEW."testName", NEW."standardClause", NEW."frequency",
            NEW."dueOn", NEW."sample", NEW."result", NEW."testedOn", NEW."testedBy", NEW."labReportFileId", NEW."reportNumber",
            NEW."resultNote")
           IS DISTINCT FROM
           (OLD."siteId", OLD."workOrderId", OLD."batchNumber", OLD."test", OLD."testName", OLD."standardClause", OLD."frequency",
            OLD."dueOn", OLD."sample", OLD."result", OLD."testedOn", OLD."testedBy", OLD."labReportFileId", OLD."reportNumber",
            OLD."resultNote") THEN
      RAISE EXCEPTION 'compliance: production-control test % is recorded (%); it changes no more but its note and a later keep-until day', OLD."id", OLD."result"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."retainUntil" < OLD."retainUntil" THEN
      RAISE EXCEPTION 'compliance: production-control test % is kept until %; that day never moves earlier', OLD."id", OLD."retainUntil"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF (NEW."siteId" IS NULL) <> (NEW."workOrderId" IS NULL) THEN
    RAISE EXCEPTION 'compliance: production-control test % names a work order with its site, or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."workOrderId" IS NOT NULL AND NEW."batchNumber" IS NOT NULL THEN
    RAISE EXCEPTION 'compliance: production-control test % names a work order (its batch) or a batch number typed, not both', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_styles_text_ok"(NEW."batchNumber", 60) THEN
    RAISE EXCEPTION 'compliance: production-control test % names a batch number of 1 to 60 characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT s."companyId" INTO found_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND found_company IS NOT NULL AND found_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'compliance: production-control test % is of its style''s company (or of a tenant-wide style)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."test" = 'OTHER' AND NEW."testName" IS NULL) OR NOT "factory_styles_text_ok"(NEW."testName", 200) THEN
    RAISE EXCEPTION 'compliance: production-control test % names an OTHER test (1 to 200 characters); a detail is up to 200', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_styles_text_ok"(NEW."standardClause", 100) OR NOT "factory_styles_text_ok"(NEW."reportNumber", 100)
     OR NOT "factory_bom_options_words_ok"(NEW."sample", 500) OR NOT "factory_bom_options_words_ok"(NEW."resultNote", 2000)
     OR NOT "factory_bom_options_words_ok"(NEW."note", 2000) THEN
    RAISE EXCEPTION 'compliance: production-control test % has a standard clause and a report number of up to 100 characters, a sample up to 500, a result note and a note up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."result" IS NULL THEN
    IF NEW."testedOn" IS NOT NULL OR NEW."testedBy" IS NOT NULL OR NEW."labReportFileId" IS NOT NULL OR NEW."reportNumber" IS NOT NULL
       OR NEW."resultNote" IS NOT NULL OR NEW."retainUntil" IS NOT NULL THEN
      RAISE EXCEPTION 'compliance: production-control test % is due: it has no test day, tester, report, result note or keep-until day until its result is recorded', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."testedOn" IS NULL OR NEW."testedBy" IS NULL OR NOT "factory_styles_text_ok"(NEW."testedBy", 200) THEN
      RAISE EXCEPTION 'compliance: production-control test % is recorded with its test day and who tested it (the lab or the person, 1 to 200 characters)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (TG_OP = 'INSERT' OR OLD."result" IS NULL) AND NEW."testedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()) THEN
      RAISE EXCEPTION 'compliance: production-control test % was tested on a day that has come (not %)', NEW."id", NEW."testedOn"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."retainUntil" IS NULL OR NEW."retainUntil" < "factory_techfiles_ten_years"(NEW."testedOn") THEN
      RAISE EXCEPTION 'compliance: production-control test % is kept at least ten years after its test day (until % or later; QHS-110, PPE Reg. art. 8(3))', NEW."id", "factory_techfiles_ten_years"(NEW."testedOn")
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."result" = 'FAIL' AND (NEW."resultNote" IS NULL OR length(btrim(NEW."resultNote")) < 3) THEN
      RAISE EXCEPTION 'compliance: production-control test % failed: its result note says what failed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."labReportFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."labReportFileId" IS DISTINCT FROM OLD."labReportFileId") THEN
    SELECT s."companyId" INTO found_company FROM "StoredFile" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."labReportFileId";
    IF FOUND AND found_company IS NOT NULL AND found_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'compliance: production-control test % has a lab report of its company (or of none)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_production_control_test_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."result" IS NOT NULL AND OLD."retainUntil" >= "factory_day_earliest"(OLD."tenantId", OLD."companyId", OLD."siteId", now()) THEN
    RAISE EXCEPTION 'compliance: production-control test % is recorded and kept until % (QHS-110, PPE Reg. art. 8(3)); it is not removed before', OLD."id", OLD."retainUntil"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202611170701_brand_production_guards
CREATE OR REPLACE FUNCTION "factory_production_issue_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_company uuid;
  record_site uuid;
  record_party uuid;
  thread_type text;
  thread_record uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: issue % is answered or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."escalationStep" <> 0 OR NEW."escalatedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'production: a new issue (%) is OPEN, unanswered and not escalated', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."siteId", NEW."partyId", NEW."recordType", NEW."recordId", NEW."salesOrderId", NEW."taskId", NEW."messageId",
        NEW."source", NEW."batchId", NEW."raisedAt", NEW."dueDate", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."siteId", OLD."partyId", OLD."recordType", OLD."recordId", OLD."salesOrderId", OLD."taskId", OLD."messageId",
        OLD."source", OLD."batchId", OLD."raisedAt", OLD."dueDate", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'production: what issue % is about, its task, message, source, batch, due day and raising never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('ANSWERED', 'CANCELLED'))
                OR (OLD."status" = 'ANSWERED' AND NEW."status" = 'OPEN' AND NEW."source" = 'OFFICE')) THEN
      RAISE EXCEPTION 'production: issue % cannot move from % to % (OPEN → ANSWERED or CANCELLED; an office issue whose task reopens is OPEN again)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."status" = 'ANSWERED') <> (NEW."answeredAt" IS NOT NULL) OR NEW."answeredAt" < NEW."raisedAt" THEN
    RAISE EXCEPTION 'production: issue % is answered (when, not before it was raised) exactly while it is ANSWERED (%)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."escalationStep" NOT BETWEEN 0 AND 2 OR (NEW."escalationStep" > 0) <> (NEW."escalatedAt" IS NOT NULL) OR NEW."escalatedAt" < NEW."raisedAt" THEN
    RAISE EXCEPTION 'production: issue % is escalated by step 0 to 2, with when exactly from step 1 (not before it was raised)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueDate" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."raisedAt") THEN
    RAISE EXCEPTION 'production: issue % falls due on or after the day it was raised', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- The record: a sales order or a work order of the issue's own company and customer.
    IF NEW."recordType" = 'SalesOrder' THEN
      SELECT o."companyId", NULL::uuid, o."partyId" INTO record_company, record_site, record_party
        FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSIF NEW."recordType" = 'WorkOrder' THEN
      SELECT w."companyId", w."siteId", w."partyId" INTO record_company, record_site, record_party
        FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."recordId";
    ELSE
      RAISE EXCEPTION 'production: issue % is about a SalesOrder or a WorkOrder, not a %', NEW."id", NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'production: issue % names a % of this session''s', NEW."id", NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF record_party IS NULL THEN
      RAISE EXCEPTION 'production: issue % is about a work order of one customer (a work order of several customers or of none has no issue)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (record_company, record_site, record_party) IS DISTINCT FROM (NEW."companyId", NEW."siteId", NEW."partyId")
       OR (NEW."recordType" = 'SalesOrder' AND NEW."salesOrderId" IS DISTINCT FROM NEW."recordId") THEN
      RAISE EXCEPTION 'production: issue % carries its record''s company, site and customer (a sales order: itself as the order, no site)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its task (one per batch) and its message in the record's own thread: plain ids, checked once.
    PERFORM 1 FROM "Task" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."taskId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'production: issue % names a task of this session''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT th."recordType", th."recordId" INTO thread_type, thread_record
      FROM "Message" m JOIN "Thread" th ON th."tenantId" = m."tenantId" AND th."id" = m."threadId"
     WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId";
    IF NOT FOUND OR (thread_type, thread_record) IS DISTINCT FROM (NEW."recordType", NEW."recordId") THEN
      RAISE EXCEPTION 'production: issue % names a message of its own record''s thread', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611141003_cost_actuals_w2b_guards
CREATE OR REPLACE FUNCTION "factory_purchase_price_variance_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  original record;
  receipt record;
  line record;
  standard record;
  scale numeric;
BEGIN
  IF NEW."currency" !~ '^[A-Z]{3}$' OR btrim(NEW."idempotencyKey") = '' OR NEW."standardUnitCost" < 0 OR NEW."paidUnitCost" < 0 THEN
    RAISE EXCEPTION 'cost: purchase price variance % has an ISO currency, a key and unit costs of 0 or more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."at" = 'RECEIPT') <> (NEW."receiptLineId" IS NOT NULL AND NEW."siteId" IS NOT NULL)
     OR (NEW."at" = 'INVOICE') <> (NEW."supplierInvoiceLineId" IS NOT NULL)
     OR (NEW."at" = 'INVOICE' AND (NEW."receiptLineId" IS NOT NULL OR NEW."siteId" IS NOT NULL))
     OR (NEW."at" = 'RECEIPT' AND NEW."supplierInvoiceLineId" IS NOT NULL) THEN
    RAISE EXCEPTION 'cost: purchase price variance % names exactly its source: at RECEIPT the receipt line (and its site), at INVOICE the supplier invoice line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."reason", 1000, true) THEN
    RAISE EXCEPTION 'cost: purchase price variance % says why in 1 to 1,000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM "factory_period_refuse_locked_at"(NEW."tenantId", NEW."companyId", NEW."postedAt", format('purchase price variance %s', NEW."id"));

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT p.* INTO original FROM "PurchasePriceVariance" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF original."reversalOfId" IS NOT NULL
         OR (original."companyId", original."partyId", original."at", original."siteId", original."receiptLineId", original."supplierInvoiceLineId", original."itemId",
             original."standardUnitCost", original."paidUnitCost", original."standardCostId", original."currency")
            IS DISTINCT FROM
            (NEW."companyId", NEW."partyId", NEW."at", NEW."siteId", NEW."receiptLineId", NEW."supplierInvoiceLineId", NEW."itemId",
             NEW."standardUnitCost", NEW."paidUnitCost", NEW."standardCostId", NEW."currency")
         OR NEW."quantity" <> -original."quantity" OR NEW."differenceAmount" <> -original."differenceAmount" THEN
        RAISE EXCEPTION 'cost: reversal % takes back purchase price variance % exactly: the same source, material and unit costs, the opposite quantity and difference (%), never a reversal', NEW."id", NEW."reversalOfId", -original."differenceAmount"
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "PurchasePriceVariance" p WHERE p."tenantId" = NEW."tenantId" AND p."reversalOfId" = NEW."reversalOfId" AND p."id" <> NEW."id") THEN
        RAISE EXCEPTION 'cost: purchase price variance % is reversed already', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NOT "factory_cost_actuals_reason_ok"(NEW."reason") THEN
      RAISE EXCEPTION 'cost: reversal % says why (3 to 1,000 characters)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  PERFORM "factory_cost_actuals_require_postings"(NEW."tenantId", NEW."companyId", format('purchase price variance %s', NEW."id"));
  IF NEW."at"::text <> "factory_cost_actuals_ppv_at"(NEW."tenantId", NEW."companyId") THEN
    RAISE EXCEPTION 'cost: the company takes its purchase price variance at the %, not at the % (variance %)', lower("factory_cost_actuals_ppv_at"(NEW."tenantId", NEW."companyId")), lower(NEW."at"::text), NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  scale := power(10::numeric, "factory_cost_actuals_minor"(NEW."tenantId", NEW."companyId", NEW."currency"));
  IF NEW."quantity" <= 0 OR abs(NEW."differenceAmount" - (NEW."quantity" * (NEW."paidUnitCost" - NEW."standardUnitCost") * scale)) > 1 THEN
    RAISE EXCEPTION 'cost: purchase price variance % is the quantity (above 0) × (paid − standard): % × (% − %) = % minor units, not %', NEW."id", NEW."quantity", NEW."paidUnitCost", NEW."standardUnitCost",
      round(NEW."quantity" * (NEW."paidUnitCost" - NEW."standardUnitCost") * scale), NEW."differenceAmount"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."standardCostId" IS NOT NULL THEN
    SELECT s."status"::text AS status, s."itemId" AS item INTO standard FROM "StandardCost" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."standardCostId";
    IF FOUND AND (standard.status <> 'FROZEN' OR standard.item <> NEW."itemId") THEN
      RAISE EXCEPTION 'cost: purchase price variance % compares with a FROZEN standard of its material (standard % is %)', NEW."id", NEW."standardCostId", standard.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."at" = 'RECEIPT' THEN
    SELECT r."companyId" AS company, r."supplierId" AS supplier, r."status"::text AS status, r."kind"::text AS kind, l."itemId" AS item, l."baseQuantity" AS quantity INTO receipt
      FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" r ON r."tenantId" = l."tenantId" AND r."id" = l."receiptId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."receiptLineId";
    IF FOUND THEN
      IF receipt.kind = 'CUSTOMER_SUPPLIED' THEN
        RAISE EXCEPTION 'cost: receipt line % brought a customer''s own goods: they are never valued (purchase price variance %)', NEW."receiptLineId", NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF receipt.status <> 'POSTED' OR receipt.company <> NEW."companyId" OR receipt.supplier <> NEW."partyId" OR receipt.item <> NEW."itemId" OR receipt.quantity <> NEW."quantity" THEN
        RAISE EXCEPTION 'cost: purchase price variance % is of a POSTED receipt''s line (this one: %) of its company and supplier, for the line''s material and whole base quantity (%)', NEW."id", receipt.status, receipt.quantity
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    SELECT i."companyId" AS company, i."status"::text AS status, l."kind"::text AS kind INTO line
      FROM "SupplierInvoiceLine" l JOIN "SupplierInvoice" i ON i."tenantId" = l."tenantId" AND i."id" = l."invoiceId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."supplierInvoiceLineId";
    IF FOUND AND (line.kind <> 'GOODS' OR line.company <> NEW."companyId" OR line.status = 'VOIDED') THEN
      RAISE EXCEPTION 'cost: purchase price variance % is of a GOODS line (this one: %) of a supplier invoice of its company, not voided (%)', NEW."id", line.kind, line.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_recall_action_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status text;
  entry_style uuid;
  entry_reported timestamptz;
  wanted integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."startedAt" IS NOT NULL OR NEW."startedById" IS NOT NULL OR NEW."closedAt" IS NOT NULL
       OR NEW."closedById" IS NOT NULL OR NEW."closeNote" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL
       OR NEW."noticePublishedAt" IS NOT NULL OR NEW."noticePublishedById" IS NOT NULL OR NEW."noticeWithdrawnAt" IS NOT NULL THEN
      RAISE EXCEPTION 'recall: recall action % is drafted first (DRAFT, not started, its notice not published)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."registerEntryId", NEW."kind", NEW."styleId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."registerEntryId", OLD."kind", OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the register entry, kind, style and creation of recall action % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" IN ('ACTIVE', 'CANCELLED'))
      OR (OLD."status" = 'ACTIVE' AND NEW."status" = 'CLOSED')) THEN
      RAISE EXCEPTION 'recall: recall action % moves DRAFT → ACTIVE | CANCELLED, ACTIVE → CLOSED (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('CLOSED', 'CANCELLED')
       AND (to_jsonb(NEW) - ARRAY['note', 'noticeWithdrawnAt', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'noticeWithdrawnAt', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: recall action % is % and never changes (only the note, and its public notice taken down)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT'
       AND ((OLD."wholeStyle" AND NOT NEW."wholeStyle")
            OR NOT (NEW."batchNumbers" @> OLD."batchNumbers") OR NOT (NEW."serials" @> OLD."serials")
            OR NOT (NEW."workOrderIds" @> OLD."workOrderIds") OR NOT (NEW."shipmentIds" @> OLD."shipmentIds")) THEN
      RAISE EXCEPTION 'recall: recall action % started: its scope only widens (nothing it calls back is taken out)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."startedAt" IS NOT NULL AND (NEW."startedAt", NEW."startedById") IS DISTINCT FROM (OLD."startedAt", OLD."startedById"))
       OR (OLD."noticePublishedAt" IS NOT NULL AND (NEW."noticePublishedAt", NEW."noticePublishedById") IS DISTINCT FROM (OLD."noticePublishedAt", OLD."noticePublishedById"))
       OR (OLD."noticeWithdrawnAt" IS NOT NULL AND NEW."noticeWithdrawnAt" IS DISTINCT FROM OLD."noticeWithdrawnAt") THEN
      RAISE EXCEPTION 'recall: when recall action % started, when its notice was published and when it was taken down are set once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."noticePublishedAt" IS NOT NULL AND NOT (NEW."publicNotice" @> OLD."publicNotice") THEN
      RAISE EXCEPTION 'recall: the public notice of recall action % was published: its words never change (a language may be added)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."noticePublishedAt" IS NOT NULL AND OLD."noticePublishedAt" IS NULL AND NEW."status" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'recall: the public notice of recall action % is published while the action runs (ACTIVE)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NOT NEW."wholeStyle"
     AND cardinality(NEW."batchNumbers") + cardinality(NEW."serials") + cardinality(NEW."workOrderIds") + cardinality(NEW."shipmentIds") = 0 THEN
    RAISE EXCEPTION 'recall: recall action % calls back the whole style or names what it calls back (batches, serials, work orders or shipments)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_codes_ok"(NEW."batchNumbers", 100, 1000) OR NOT "factory_recall_codes_ok"(NEW."serials", 100, 10000)
     OR NOT "factory_styles_distinct"(NEW."workOrderIds") OR NOT "factory_styles_distinct"(NEW."shipmentIds")
     OR cardinality(NEW."workOrderIds") > 1000 OR cardinality(NEW."shipmentIds") > 1000 THEN
    RAISE EXCEPTION 'recall: recall action % names each batch, serial (1 to 100 characters), work order and shipment once', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."publicNotice" IS NOT NULL AND NOT "factory_recall_notice_ok"(NEW."publicNotice") THEN
    RAISE EXCEPTION 'recall: the public notice of recall action % says per language { "title", "problem", "action", "contact" } (a title of 1 to 200 characters, the others 1 to 2000, the contact up to 1000)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."noticePublishedAt" IS NULL) <> (NEW."noticePublishedById" IS NULL)
     OR (NEW."noticePublishedAt" IS NOT NULL AND NEW."publicNotice" IS NULL)
     OR (NEW."noticeWithdrawnAt" IS NOT NULL AND (NEW."noticePublishedAt" IS NULL OR NEW."noticeWithdrawnAt" < NEW."noticePublishedAt")) THEN
    RAISE EXCEPTION 'recall: the public notice of recall action % is published with its words, when and by whom (a person), and taken down only after it was published', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('ACTIVE', 'CLOSED')) <> (NEW."startedAt" IS NOT NULL) OR (NEW."startedAt" IS NULL) <> (NEW."startedById" IS NULL) THEN
    RAISE EXCEPTION 'recall: recall action % is started with when and by whom (a person), exactly from ACTIVE on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL) OR (NEW."closedAt" IS NULL) <> (NEW."closedById" IS NULL)
     OR (NEW."closedAt" IS NULL) <> (NEW."closeNote" IS NULL) OR NOT "factory_recall_words_ok"(NEW."closeNote", 2000, true)
     OR NEW."closedAt" < NEW."startedAt" THEN
    RAISE EXCEPTION 'recall: recall action % is CLOSED exactly with when (not before it started), by whom and how it ended (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true) OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: recall action % is CANCELLED exactly with when and why (1 to 500 characters); its note is up to 2000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt" OR NEW."closedAt" IS DISTINCT FROM OLD."closedAt"
      OR NEW."noticePublishedAt" IS DISTINCT FROM OLD."noticePublishedAt" OR NEW."noticeWithdrawnAt" IS DISTINCT FROM OLD."noticeWithdrawnAt")
     AND NOT ("factory_recall_not_future"(NEW."startedAt") AND "factory_recall_not_future"(NEW."closedAt")
              AND "factory_recall_not_future"(NEW."noticePublishedAt") AND "factory_recall_not_future"(NEW."noticeWithdrawnAt")) THEN
    RAISE EXCEPTION 'recall: recall action % records its start, its end and its notice at times not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' OR (NEW."status" = 'ACTIVE' AND OLD."status" <> 'ACTIVE') THEN
    SELECT e."status"::text, e."styleId", e."reportedAt" INTO entry_status, entry_style, entry_reported
      FROM "PpeRegisterEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."registerEntryId" FOR SHARE;
    IF FOUND THEN
      IF entry_status <> 'OPEN' THEN
        RAISE EXCEPTION 'recall: recall action % is drafted and started while its register entry is OPEN (it is %)', NEW."id", entry_status
          USING ERRCODE = 'check_violation';
      END IF;
      IF entry_style <> NEW."styleId" THEN
        RAISE EXCEPTION 'recall: recall action % is of its register entry''s style', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."startedAt" IS NOT NULL AND "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."startedAt") < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, entry_reported) THEN
        RAISE EXCEPTION 'recall: recall action % starts on or after the day its register entry was reported', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."workOrderIds" IS DISTINCT FROM OLD."workOrderIds" THEN
    wanted := cardinality(NEW."workOrderIds");
    IF wanted > 0 AND (SELECT count(*) FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."companyId" = NEW."companyId"
                         AND w."styleId" = NEW."styleId" AND w."id" = ANY (NEW."workOrderIds")) <> wanted THEN
      RAISE EXCEPTION 'recall: recall action % names a work order that is not of its company and style', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."shipmentIds" IS DISTINCT FROM OLD."shipmentIds" THEN
    wanted := cardinality(NEW."shipmentIds");
    IF wanted > 0 AND (SELECT count(*) FROM "Shipment" s WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId"
                         AND s."id" = ANY (NEW."shipmentIds")) <> wanted THEN
      RAISE EXCEPTION 'recall: recall action % names a shipment that is not of its company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611160051_money_gb02_guards
CREATE OR REPLACE FUNCTION "factory_reminder_stop_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  invoice record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."liftedAt" IS NOT NULL OR NEW."liftedById" IS NOT NULL OR NEW."liftReason" IS NOT NULL THEN
      RAISE EXCEPTION 'receivables: reminder stop % starts in force, not lifted', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT i."status"::text AS status, i."docType"::text AS doc_type INTO invoice FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId";
    -- B-W2b-GB02 (G150): + a debit note (TD05), which reminders cover too.
    IF FOUND AND (invoice.status = 'DRAFT' OR invoice.doc_type NOT IN ('TD01', 'TD24', 'TD05')) THEN
      RAISE EXCEPTION 'receivables: reminder stop % names invoice %, a % %; reminders cover issued TD01, TD24 and TD05 invoices', NEW."id", NEW."invoiceId", invoice.status, invoice.doc_type
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."invoiceId", NEW."reason", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."invoiceId", OLD."reason", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'receivables: the invoice, reason and creation of reminder stop % never change (another reason is another stop)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."liftedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'receivables: reminder stop % is lifted; it never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."reason" = 'PROMISE_TO_PAY' AND NEW."until" IS NULL) OR NEW."until" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."createdAt")
     OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'receivables: reminder stop % holds until a day not before it was made (a promise to pay names the day promised), with a note of 1 to 2000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."liftedAt" IS NULL) <> (NEW."liftedById" IS NULL) OR (NEW."liftedAt" IS NULL AND NEW."liftReason" IS NOT NULL)
     OR NOT "factory_recall_words_ok"(NEW."liftReason", 500, true)
     OR NEW."liftedAt" < NEW."createdAt" OR NOT "factory_recall_not_future"(NEW."liftedAt") THEN
    RAISE EXCEPTION 'receivables: reminder stop % is lifted with who and when (not before it was made, not in the future), why 1 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611011703_service_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_repair_estimate_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'internalNote', 'version', 'updatedAt'];
  repair_company uuid;
  repair_party uuid;
  repair_stage text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."sentAt" IS NOT NULL OR NEW."answeredAt" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL THEN
      RAISE EXCEPTION 'returns: repair estimate % starts as a DRAFT, not sent, answered or withdrawn', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."companyId", o."partyId", o."stage"::text INTO repair_company, repair_party, repair_stage
      FROM "RepairOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."repairId" FOR SHARE;
    IF FOUND AND (repair_company IS DISTINCT FROM NEW."companyId" OR repair_party IS DISTINCT FROM NEW."partyId") THEN
      RAISE EXCEPTION 'returns: repair estimate % is of its repair''s company and customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND repair_stage IN ('SHIPPED', 'CANCELLED') THEN
      RAISE EXCEPTION 'returns: repair order % is %: it takes no new estimate', NEW."repairId", repair_stage
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."siteId", NEW."partyId", NEW."repairId", NEW."revision", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."siteId", OLD."partyId", OLD."repairId", OLD."revision", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'returns: the repair, company, customer, revision and creation of repair estimate % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('ACCEPTED', 'DECLINED', 'WITHDRAWN') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'returns: repair estimate % is %; it never changes (a changed estimate is a new revision)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'WITHDRAWN'))
                OR (OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'DECLINED', 'WITHDRAWN'))) THEN
      RAISE EXCEPTION 'returns: repair estimate % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT'
       AND ((NEW."currency", NEW."validUntil", NEW."customerNote", NEW."sentAt", NEW."sentById")
            IS DISTINCT FROM (OLD."currency", OLD."validUntil", OLD."customerNote", OLD."sentAt", OLD."sentById")) THEN
      RAISE EXCEPTION 'returns: repair estimate % was sent: what the customer saw never changes (a changed estimate is a new revision)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'SENT' AND OLD."status" = 'DRAFT'
       AND NOT EXISTS (SELECT 1 FROM "RepairEstimateLine" l WHERE l."tenantId" = NEW."tenantId" AND l."estimateId" = NEW."id") THEN
      RAISE EXCEPTION 'returns: repair estimate % is sent with one line or more', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."revision" < 1 OR NEW."currency" !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'returns: repair estimate % has a revision from 1 and an ISO 4217 currency', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."customerNote", 2000, true) OR NOT "factory_recall_words_ok"(NEW."internalNote", 4000, true) THEN
    RAISE EXCEPTION 'returns: the words of repair estimate % are 1 to 2000 characters to the customer, 1 to 4000 for the office', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."sentAt" IS NULL) <> (NEW."sentById" IS NULL)
     OR (NEW."status" IN ('SENT', 'ACCEPTED', 'DECLINED') AND NEW."sentAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."sentAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'returns: repair estimate % is % with the wrong sending: sent with when and by whom, from SENT on', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('ACCEPTED', 'DECLINED')) <> (NEW."answeredAt" IS NOT NULL)
     OR (NEW."answeredAt" IS NULL) <> (NEW."answeredVia" IS NULL)
     OR coalesce(NEW."answeredVia"::text = 'OFFICE', false) <> (NEW."recordedById" IS NOT NULL)
     OR (NEW."answeredByName" IS NOT NULL AND (NEW."answeredAt" IS NULL OR NOT "factory_recall_words_ok"(NEW."answeredByName", 200, false)))
     OR (NEW."declineReason" IS NOT NULL AND (NEW."status" <> 'DECLINED' OR NOT "factory_recall_words_ok"(NEW."declineReason", 2000, true))) THEN
    RAISE EXCEPTION 'returns: repair estimate % has the customer''s answer exactly when ACCEPTED or DECLINED: when and how (an OFFICE answer with who recorded it), the name they gave (1 to 200), why they declined (1 to 2000)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."withdrawnById" IS NOT NULL AND NEW."withdrawnAt" IS NULL) THEN
    RAISE EXCEPTION 'returns: repair estimate % has its withdrawal time exactly when it is WITHDRAWN', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ("factory_recall_not_future"(NEW."sentAt") AND "factory_recall_not_future"(NEW."answeredAt") AND "factory_recall_not_future"(NEW."withdrawnAt"))
     OR NEW."answeredAt" < NEW."sentAt" THEN
    RAISE EXCEPTION 'returns: repair estimate % is sent, answered and withdrawn at times not in the future, the answer not before the sending', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'ACCEPTED' AND NEW."validUntil" IS NOT NULL AND "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."answeredAt") > NEW."validUntil" THEN
    RAISE EXCEPTION 'returns: repair estimate % stood until %: it is accepted by then (send a new revision)', NEW."id", NEW."validUntil"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140603_bank_bridge_w2b_guards
CREATE OR REPLACE FUNCTION "factory_riba_item_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  batch record;
  invoice record;
  entry jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ISSUED' OR NEW."settledOn" IS NOT NULL OR NEW."unpaidFee" IS NOT NULL THEN
      RAISE EXCEPTION 'receivables: Ri.Ba. item % starts ISSUED, not settled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."amount" <= 0 OR NEW."instalment" < 1 THEN
      RAISE EXCEPTION 'receivables: Ri.Ba. item % collects an amount above 0 of instalment 1 or later', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT b."status"::text AS status, b."dueFrom" AS due_from, b."dueTo" AS due_to INTO batch
      FROM "RibaBatch" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."batchId" FOR SHARE;
    IF FOUND THEN
      IF batch.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'receivables: Ri.Ba. batch % is %; instalments are added only while it is a DRAFT', NEW."batchId", batch.status
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."dueDate" NOT BETWEEN batch.due_from AND batch.due_to THEN
        RAISE EXCEPTION 'receivables: Ri.Ba. item % is due on %, outside its batch''s window (% to %)', NEW."id", NEW."dueDate", batch.due_from, batch.due_to
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    SELECT i."status"::text AS status, i."docType"::text AS doc_type, i."paymentTerms" AS terms INTO invoice
      FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."invoiceId";
    IF FOUND THEN
      IF invoice.status = 'DRAFT' OR invoice.doc_type NOT IN ('TD01', 'TD24') THEN
        RAISE EXCEPTION 'receivables: Ri.Ba. item % collects invoice %, a % %; Ri.Ba. collects issued TD01 and TD24 invoices', NEW."id", NEW."invoiceId", invoice.status, invoice.doc_type
          USING ERRCODE = 'check_violation';
      END IF;
      entry := CASE WHEN jsonb_typeof(invoice.terms -> 'installments') = 'array' THEN (invoice.terms -> 'installments') -> (NEW."instalment" - 1) END;
      IF entry IS NULL OR jsonb_typeof(entry) <> 'object' OR NOT "factory_bank_json_int_ok"(entry -> 'amount')
         OR (entry ->> 'dueDate') IS DISTINCT FROM to_char(NEW."dueDate", 'YYYY-MM-DD') OR NEW."amount" > (entry ->> 'amount')::bigint THEN
        RAISE EXCEPTION 'receivables: Ri.Ba. item % names instalment % of invoice %: an instalment of its payment terms, due on that day, for at least the amount collected', NEW."id", NEW."instalment", NEW."invoiceId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."batchId", NEW."partyId", NEW."invoiceId", NEW."instalment", NEW."dueDate", NEW."amount", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."batchId", OLD."partyId", OLD."invoiceId", OLD."instalment", OLD."dueDate", OLD."amount", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'receivables: what Ri.Ba. item % collects never changes (remove it from the draft and add another)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'ISSUED' THEN
      RAISE EXCEPTION 'receivables: Ri.Ba. item % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT b."status"::text AS status INTO batch FROM "RibaBatch" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."batchId" FOR SHARE;
    IF FOUND AND NEW."status" <> OLD."status" AND batch.status <> 'ISSUED' THEN
      RAISE EXCEPTION 'receivables: Ri.Ba. item % is settled only once its batch is issued (it is %)', OLD."id", batch.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" IN ('PAID', 'UNPAID')) <> (NEW."settledOn" IS NOT NULL)
     OR NEW."settledOn" < NEW."dueDate" OR NEW."settledOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'receivables: Ri.Ba. item % is settled exactly when PAID or UNPAID, on a day not before its due day and not after today', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'UNPAID') <> (NEW."unpaidFee" IS NOT NULL) OR NEW."unpaidFee" < 0 THEN
    RAISE EXCEPTION 'receivables: Ri.Ba. item % has the bank''s fee (0 or more) exactly when it came back UNPAID', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610319703_portal_followups_w2b_guards
CREATE OR REPLACE FUNCTION "factory_risk_assessment_signature_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  dvr record;
  appointed text;
  asked record;
  appointee uuid;
BEGIN
  IF position(('signature:' || NEW."versionId"::text || ':' || NEW."role"::text) IN NEW."key") <> 1 THEN
    RAISE EXCEPTION 'safety: DVR signature % has the key signature:<its version>:<its role> (one per role per version)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."signerName") = '' OR NEW."signatureSha256" !~ '^[0-9a-f]{64}$'
     OR (NEW."method" = 'FLOOR_PIN') <> (NEW."signedByWorkerId" IS NOT NULL)
     OR (NEW."method" IN ('OFFICE', 'PAPER')) <> (NEW."signedById" IS NOT NULL)
     OR (NEW."method" = 'LINK') <> (NEW."approvalRequestId" IS NOT NULL) THEN
    RAISE EXCEPTION 'safety: DVR signature % has the signer''s name, the SHA-256 signed and who signed: the office user (OFFICE, PAPER), the worker (FLOOR_PIN) or the approval request the outside signer approved (LINK), exactly one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."signedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()) THEN
    RAISE EXCEPTION 'safety: DVR signature % is dated today at the latest, not %', NEW."id", NEW."signedOn"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT v."status"::text AS status, v."signersRequired"::text[] AS signers, v."sha256", "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", v."frozenAt") AS frozen_on INTO dvr
    FROM "RiskAssessmentVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."versionId";
  IF FOUND THEN
    IF dvr.status <> 'AWAITING_SIGNATURES' THEN
      RAISE EXCEPTION 'safety: DVR version % is %; it takes no more signatures', NEW."versionId", dvr.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (NEW."role"::text = ANY (dvr.signers)) THEN
      RAISE EXCEPTION 'safety: DVR version % is not signed by the % (its signers: %)', NEW."versionId", NEW."role", array_to_string(dvr.signers, ', ')
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signatureSha256" <> dvr."sha256" THEN
      RAISE EXCEPTION 'safety: DVR signature % signs the version''s SHA-256 (the frozen PDF), not another', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signedOn" < dvr.frozen_on THEN
      RAISE EXCEPTION 'safety: DVR signature % is dated on or after the version was frozen (%)', NEW."id", dvr.frozen_on
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."appointmentId" IS NOT NULL THEN
    SELECT a."role"::text, a."outsidePartyId" INTO appointed, appointee FROM "SafetyAppointment" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."appointmentId";
    IF FOUND AND appointed <> NEW."role"::text THEN
      RAISE EXCEPTION 'safety: DVR signature % for the % names an appointment to that role, not a % one', NEW."id", NEW."role", appointed
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b schema wave 23 (B-W2b-184's need): a LINK signature is an outside signer's approval of our approval request on this
  -- very version (its company: the reference), answered APPROVED (by its APPROVAL link or in the portal: the request holds
  -- the evidence); the appointment it signs for is that party's; the name is the one typed and the day the day of the answer
  -- (Europe/Rome), signed no earlier than the answer.
  IF NEW."method" = 'LINK' THEN
    SELECT r."recordType" AS record_type, r."recordId" AS record_id, r."status"::text AS status, r."partyId" AS party_id, r."typedName" AS typed_name,
           r."answeredAt" AS answered_at
      INTO asked
      FROM "ApprovalRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."approvalRequestId";
    IF FOUND THEN
      IF asked.record_type <> 'RiskAssessmentVersion' OR asked.record_id <> NEW."versionId" OR asked.status <> 'APPROVED' THEN
        RAISE EXCEPTION 'safety: DVR signature % by link names an approval request of its own version %, answered APPROVED (request % is % on % %)', NEW."id", NEW."versionId", NEW."approvalRequestId", asked.status, asked.record_type, asked.record_id
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."appointmentId" IS NULL OR appointee IS DISTINCT FROM asked.party_id THEN
        RAISE EXCEPTION 'safety: DVR signature % by link names the outside appointment of the party that approved it', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF btrim(NEW."signerName") <> btrim(coalesce(asked.typed_name, '')) OR asked.answered_at IS NULL
         OR NEW."signedOn" NOT BETWEEN "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", asked.answered_at) AND "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", asked.answered_at) OR NEW."signedAt" < asked.answered_at THEN
        RAISE EXCEPTION 'safety: DVR signature % by link carries the name the signer typed and the day it approved, signed no earlier than the answer', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610318801_protected_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_safety_data_sheet_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['status', 'supersededAt', 'supersededById', 'version', 'updatedAt'];
  chemical_status text;
  file record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chemicals: data sheet % is superseded and kept, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF NEW."versionLabel" IS NULL OR NOT "factory_protected_words_ok"(NEW."versionLabel", 50) OR NEW."language" !~ '^[a-z]{2}$' OR NEW."revisedOn" > "factory_day_latest"(NEW."tenantId", NULL, NEW."siteId", now()) THEN
    RAISE EXCEPTION 'chemicals: data sheet % has its version (at most 50 characters), its revision day (today at the latest) and its language (ISO 639-1)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SUPERSEDED') <> (NEW."supersededAt" IS NOT NULL) OR (NEW."status" = 'SUPERSEDED') <> (NEW."supersededById" IS NOT NULL) THEN
    RAISE EXCEPTION 'chemicals: data sheet % is SUPERSEDED exactly with when and by whom', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT c."status"::text INTO chemical_status FROM "Chemical" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."chemicalId";
    IF FOUND AND chemical_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'chemicals: data sheet % is added to an ACTIVE chemical (% is %)', NEW."id", NEW."chemicalId", chemical_status
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT f."recordType" AS record_type, f."recordId" AS record_id, f."status"::text AS status INTO file
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."fileId";
    IF FOUND AND (file.record_type <> 'Chemical' OR file.record_id <> NEW."chemicalId" OR file.status = 'DELETED') THEN
      RAISE EXCEPTION 'chemicals: data sheet % is a file of its chemical that is not deleted', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) OR OLD."status" = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'chemicals: data sheet % never changes; a CURRENT one is only SUPERSEDED by a newer one', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202612032060_owr_ov_dundo_guards
CREATE OR REPLACE FUNCTION "factory_shipment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId', 'partyId'];
  -- W2a: what still changes once the goods left.
  after_leaving CONSTANT text[] := ARRAY['freightCharge', 'transportEvidence', 'transportEvidenceAt', 'transportEvidenceById', 'transportEvidenceNote',
    -- W2b: how the charge was decided, what the carrier charged us (its invoice comes later) and the mode of transport.
    'freightBasis', 'freightCost', 'freightCostCurrency', 'transportMode',
    -- W2b schema wave 23: the carrier's ETA (it moves while the goods travel).
    'expectedDeliveryAt',
    -- W2b-6 schema wave 48/57: the tracking number of a carrier booked by hand (it may come after the goods left) and the
    -- day's sheet it was handed over on (closed once the goods left).
    'manualTrackingNumber', 'manifestId',
    -- W2b-6 schema wave 51/57: the carrier's proof of delivery (it comes with the delivery, or after it).
    'podSignedBy', 'podAt', 'podFileId',
    -- B-OP-005 (N5): the tracking link typed for a carrier booked by hand (it may come after the goods left, with its number).
    'manualTrackingUrl'];
  order_state text;
  lines bigint;
  unpacked bigint;
  parcels bigint;
  unweighed bigint;
  unserialled bigint;
  -- owr-ov-d (BLOCKS D43, second half): the collection's parts still missing when the goods left.
  fills text[] := ARRAY[]::text[];
  -- owr-ov-d (BLOCKS D44, D47): what an undo puts back (its times), checked with the move below.
  undoing text[] := ARRAY[]::text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipping: shipment % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'shipping: shipment % starts as a DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."status"::text INTO order_state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId";
    IF FOUND AND order_state IN ('CANCELLED', 'CLOSED') THEN
      RAISE EXCEPTION 'shipping: sales order % is %; nothing more ships for it', NEW."salesOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): a shipment made elsewhere is recorded whole, never split from another shipment.
    IF NEW."origin" = 'ELSEWHERE' AND NEW."splitFromId" IS NOT NULL THEN
      RAISE EXCEPTION 'shipping: shipment % was made elsewhere; it is recorded whole, never split from another shipment', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."salesOrderId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."salesOrderId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'shipping: the company, order, number and creation of shipment % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): where it was made is set when it is made, never changed.
    IF NEW."origin" <> OLD."origin" THEN
      RAISE EXCEPTION 'shipping: where shipment % was made (%) never changes', OLD."id", OLD."origin"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): a shipment made elsewhere is recorded as it left (DRAFT → SHIPPED in one step), never packed in Nexus.
    IF NEW."origin" = 'ELSEWHERE' AND NEW."status" <> OLD."status" AND NEW."status" = 'PACKED' THEN
      RAISE EXCEPTION 'shipping: shipment % was made elsewhere; it is recorded as it left (DRAFT → SHIPPED), never packed in Nexus', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('PACKED', 'CANCELLED'))
                -- B-OP-005 (N5): a shipment made elsewhere leaves from DRAFT, in one step.
                OR (OLD."status" = 'DRAFT' AND NEW."status" = 'SHIPPED' AND NEW."origin" = 'ELSEWHERE')
                OR (OLD."status" = 'PACKED' AND NEW."status" IN ('DRAFT', 'SHIPPED', 'CANCELLED'))
                OR (OLD."status" = 'SHIPPED' AND NEW."status" IN ('DELIVERED', 'RETURNED'))) THEN
      -- owr-ov-d (BLOCKS D44): "Undo shipped" — SHIPPED back to PACKED with a reason (SHIP_UNDO): made in Nexus, and no invoice line
      -- (draft or issued) names its DDT (the API asks the rest: the same day, no carrier scan, the day's sheet open). (BLOCKS D47)
      -- "Undo delivered / returned" — back to SHIPPED with a reason (DELIVERY_UNDO), never once a carrier return was received.
      IF OLD."status" = 'SHIPPED' AND NEW."status" = 'PACKED' AND NEW."origin" <> 'ELSEWHERE'
         AND NOT "factory_shipment_invoiced"(NEW."tenantId", NEW."id") THEN
        IF NOT "factory_override_allows"('SHIP_UNDO') THEN
        RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation';
        END IF;
        undoing := ARRAY['shippedAt'];
      ELSIF OLD."status" IN ('DELIVERED', 'RETURNED') AND NEW."status" = 'SHIPPED' AND OLD."carrierReturnReceivedAt" IS NULL THEN
        IF NOT "factory_override_allows"('DELIVERY_UNDO') THEN
        RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation';
        END IF;
        undoing := ARRAY['status', 'deliveredAt', 'returnedAt'];
      ELSE
      RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- B-W2b-F1: the garments of a shipment the carrier brought back are received once, while it is RETURNED; that time
    -- never changes and never goes back to null.
    IF NEW."carrierReturnReceivedAt" IS DISTINCT FROM OLD."carrierReturnReceivedAt"
       AND NOT (OLD."status" = 'RETURNED' AND NEW."status" = 'RETURNED' AND OLD."carrierReturnReceivedAt" IS NULL) THEN
      RAISE EXCEPTION 'shipping: shipment %''s garments are received back once, after the carrier returned it (RETURNED); that time never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): the paper DDT a shipment made elsewhere left with is written while it is a DRAFT (with the move to
    -- SHIPPED at the latest), then fixed.
    IF OLD."status" <> 'DRAFT'
       AND (NEW."externalDdtNumber", NEW."externalDdtDate") IS DISTINCT FROM (OLD."externalDdtNumber", OLD."externalDdtDate") THEN
      RAISE EXCEPTION 'shipping: the paper DDT of shipment % is fixed once it left (or was cancelled)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CANCELLED'
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; only its internal note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-ov-d (BLOCKS D43, second half): "the signature follows" — a part of the customer's collection missing when the goods
    -- left (who collected, the plate, the signature) is filled once after they left; a part already set never changes.
    IF OLD."collectedByName" IS NULL THEN fills := fills || 'collectedByName'::text; END IF;
    IF OLD."vehiclePlate" IS NULL THEN fills := fills || 'vehiclePlate'::text; END IF;
    IF OLD."collectionSignatureFileId" IS NULL THEN fills := fills || 'collectionSignatureFileId'::text; END IF;
    -- W2a: after delivery (or the return) the freight charged and the transport evidence still change (LOG-105, LOG-090).
    IF OLD."status" IN ('DELIVERED', 'RETURNED')
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || undoing || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || undoing || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; only its internal note changes (and, W2a, the freight charged and its transport evidence)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SHIPPED'
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || undoing || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || undoing || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % left; only its delivery or return and its internal note change (and, W2a, the freight charged and its transport evidence)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - (kept || ARRAY['status', 'packedAt', 'version', 'updatedAt']))
            IS DISTINCT FROM
            (to_jsonb(OLD) - (kept || ARRAY['status', 'packedAt', 'version', 'updatedAt']))
            OR (NEW."status" <> OLD."status"
                AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" = 'PACKED') OR (OLD."status" = 'PACKED' AND NEW."status" = 'DRAFT')))) THEN
      RAISE EXCEPTION 'shipping: the floor packs and unpacks shipment % (DRAFT ⇄ PACKED), nothing else', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'DRAFT' AND NEW."status" = 'PACKED' THEN
      SELECT count(*), count(*) FILTER (WHERE l."parcelId" IS NULL) INTO lines, unpacked
        FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id";
      SELECT count(*), count(*) FILTER (WHERE p."grossWeightKg" IS NULL) INTO parcels, unweighed
        FROM "Parcel" p WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."id";
      IF lines = 0 OR unpacked > 0 OR parcels = 0 THEN
        RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
          USING ERRCODE = 'check_violation';
      END IF;
      -- owr-ov-d (BLOCKS D26): our van or the customer's collection is packed without every parcel weighed, with a reason
      -- (PACK_WITHOUT_WEIGHTS); a carrier's parcels are always weighed (its label needs them), and a DDT still needs them (D35).
      IF unweighed > 0 THEN
        IF coalesce(NEW."transportBy"::text, '') NOT IN ('SENDER', 'RECIPIENT') THEN
          RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('PACK_WITHOUT_WEIGHTS') THEN
          RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      SELECT count(*) INTO unserialled
        FROM "ShipmentLine" l
        JOIN "WorkOrder" w ON w."tenantId" = l."tenantId" AND w."id" = l."workOrderId"
        JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
       WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND s."garmentTracking" = 'SERIAL'
         AND l."quantity" <> (SELECT count(*) FROM "GarmentSerial" g WHERE g."tenantId" = l."tenantId" AND g."shipmentLineId" = l."id");
      IF unserialled > 0 THEN
        RAISE EXCEPTION 'shipping: shipment % has % line(s) of a serial-tracked style without a serial for each garment (Q31)', NEW."id", unserialled
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    -- B-OP-005 (N5): a shipment made elsewhere leaves as it is recorded: with the garments that left (at least one line; a
    -- serial-tracked line with a serial for each garment, Q31), packed when it left (packedAt = shippedAt), at most 60 days
    -- back and not in the future. No parcel or weight is asked: they travelled with the paper DDT.
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'SHIPPED' AND NEW."origin" = 'ELSEWHERE' THEN
      SELECT count(*) INTO lines FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id";
      IF lines = 0 THEN
        RAISE EXCEPTION 'shipping: shipment % made elsewhere is recorded with the garments that left (it has no line)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT count(*) INTO unserialled
        FROM "ShipmentLine" l
        JOIN "WorkOrder" w ON w."tenantId" = l."tenantId" AND w."id" = l."workOrderId"
        JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
       WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND s."garmentTracking" = 'SERIAL'
         AND l."quantity" <> (SELECT count(*) FROM "GarmentSerial" g WHERE g."tenantId" = l."tenantId" AND g."shipmentLineId" = l."id");
      IF unserialled > 0 THEN
        RAISE EXCEPTION 'shipping: shipment % has % line(s) of a serial-tracked style without a serial for each garment (Q31)', NEW."id", unserialled
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."shippedAt" IS NULL OR NEW."packedAt" IS DISTINCT FROM NEW."shippedAt"
         OR NOT "factory_recall_not_future"(NEW."shippedAt") OR NEW."shippedAt" < now() - interval '60 days' THEN
        RAISE EXCEPTION 'shipping: shipment % made elsewhere is recorded packed and shipped at the time it left (the same time), not in the future and at most 60 days back', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF btrim(NEW."number") = '' THEN
    RAISE EXCEPTION 'shipping: shipment % has a number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED') AND NEW."packedAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."packedAt" IS NOT NULL)
     OR (NEW."status" IN ('SHIPPED', 'DELIVERED', 'RETURNED')) <> (NEW."shippedAt" IS NOT NULL)
     OR (NEW."status" = 'DELIVERED') <> (NEW."deliveredAt" IS NOT NULL)
     OR (NEW."status" = 'RETURNED') <> (NEW."returnedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'shipping: shipment % is % with the wrong packing, shipping, delivery or return time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-OP-005 (N5; R-10, R-23): the paper DDT of a shipment made elsewhere, as printed: number and date, both or neither, only
  -- on an ELSEWHERE shipment; the number 1 to 40 characters on one line with no space at either end; dated on or before
  -- the day the goods left (Europe/Rome). One paper DDT per customer: the unique Shipment_external_ddt_key.
  IF (NEW."externalDdtNumber" IS NULL) <> (NEW."externalDdtDate" IS NULL)
     OR (NEW."externalDdtNumber" IS NOT NULL AND NEW."origin" <> 'ELSEWHERE') THEN
    RAISE EXCEPTION 'shipping: shipment % names the paper DDT it left with, number and date (both or neither), only when it was made elsewhere', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."externalDdtNumber", 40, false) OR NEW."externalDdtNumber" <> btrim(NEW."externalDdtNumber") THEN
    RAISE EXCEPTION 'shipping: the paper DDT number of shipment % is 1 to 40 characters on one line, as printed (no space at either end)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."externalDdtDate" IS NOT NULL AND NEW."shippedAt" IS NOT NULL AND NEW."externalDdtDate" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", NEW."shippedAt") THEN
    RAISE EXCEPTION 'shipping: the paper DDT of shipment % is dated on or before the day the goods left', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."carrierReturnReceivedAt" IS NOT NULL AND NEW."status" <> 'RETURNED' THEN
    RAISE EXCEPTION 'shipping: shipment % is %; its garments are received back only once the carrier returned it (RETURNED)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'shipping: shipment % is % with the wrong cancellation (a cancelled shipment has its time and reason)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2a: the freight charged from 0 (LOG-105); transport evidence only once the goods left, COMPLETE exactly with when and
  -- who checked it (LOG-090; art. 41 DL 331/93).
  IF coalesce(NEW."freightCharge", 0) < 0 THEN
    RAISE EXCEPTION 'shipping: the freight charged for shipment % is 0 or more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b (B-W2a-48): the freight basis only with a freight charge; the freight cost from 0 with its ISO 4217 currency
  -- (both or neither).
  IF NEW."freightBasis" IS NOT NULL AND NEW."freightCharge" IS NULL THEN
    RAISE EXCEPTION 'shipping: shipment % says how its freight charge was decided only when it has one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(NEW."freightCost", 0) < 0 OR (NEW."freightCost" IS NULL) <> (NEW."freightCostCurrency" IS NULL)
     OR coalesce(NEW."freightCostCurrency", 'EUR') !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'shipping: the freight cost of shipment % is 0 or more, with its ISO 4217 currency (both or neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."transportEvidence" <> 'NOT_NEEDED' AND NEW."status" NOT IN ('SHIPPED', 'DELIVERED', 'RETURNED'))
     OR (NEW."transportEvidence" = 'COMPLETE') <> (NEW."transportEvidenceAt" IS NOT NULL)
     OR (NEW."transportEvidence" = 'COMPLETE') <> (NEW."transportEvidenceById" IS NOT NULL) THEN
    RAISE EXCEPTION 'shipping: shipment % is % with transport evidence %: evidence is kept once the goods left, and COMPLETE exactly with when and who checked it', NEW."id", NEW."status", NEW."transportEvidence"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611140503_tax_currency_w2b_guards
CREATE OR REPLACE FUNCTION "factory_stamp_duty_quarter_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."paidAt" IS NOT NULL THEN
      RAISE EXCEPTION 'tax: the stamp duty of the quarter from % was paid on %; it changes no more', OLD."quarterStart", OLD."paidAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."companyId", NEW."quarterStart", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."quarterStart", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'tax: the company, quarter and creation of a stamp duty quarter never change'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF extract(day FROM NEW."quarterStart") <> 1 OR extract(month FROM NEW."quarterStart") NOT IN (1, 4, 7, 10) THEN
    RAISE EXCEPTION 'tax: a stamp duty quarter starts on 1 January, April, July or October, not on %', NEW."quarterStart"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."invoiceCount" < 0 OR NEW."total" < 0 THEN
    RAISE EXCEPTION 'tax: the stamp duty quarter from % counts 0 or more invoices and a total of 0 or more', NEW."quarterStart"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."paidAt" IS NULL) <> (NEW."paidById" IS NULL) OR NOT "factory_recall_not_future"(NEW."paidAt")
     OR (NEW."paidAt" IS NOT NULL AND "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, NEW."paidAt") < (NEW."quarterStart" + interval '3 months')::date) THEN
    RAISE EXCEPTION 'tax: the stamp duty quarter from % is paid after it ended, with the time (not in the future) and the person, both', NEW."quarterStart"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611011003_warehouse_depth_w2b_guards
CREATE OR REPLACE FUNCTION "factory_stock_move_period_lock"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'factory_floor_runtime' THEN
    RETURN NEW;
  END IF;
  -- W2b-5 (wave 36/44, SCM-196): the day it counts on in the books: its posting date, else the day it happened.
  IF NEW."postingDate" IS NOT NULL THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."postingDate", format('stock move %s (%s)', NEW."id", NEW."reason"));
  ELSE
    PERFORM "factory_period_refuse_locked_at"(NEW."tenantId", NEW."companyId", NEW."occurredAt", format('stock move %s (%s)', NEW."id", NEW."reason"));
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202612032000_owr_ov_f_overrides_guards
CREATE OR REPLACE FUNCTION "factory_stock_move_warehouse_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  floor_session boolean := current_user = 'factory_floor_runtime';
  line record;
  original_line uuid;
  blocked record;
  frozen record;
  limit_days integer;
  entered date;
  earliest date;
BEGIN
  -- 1. The transfer line.
  IF NEW."reason" IN ('TRANSFER_OUT', 'TRANSFER_IN') AND NEW."transferLineId" IS NULL THEN
    RAISE EXCEPTION 'inventory: stock move % is a % and names its transfer line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."transferLineId" IS NOT NULL AND NEW."reason" NOT IN ('TRANSFER', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT') THEN
    RAISE EXCEPTION 'inventory: stock move % is a %; only a TRANSFER, TRANSFER_OUT, TRANSFER_IN or ADJUSTMENT names a transfer line', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversalOfId" IS NULL
     AND ((NEW."reason" = 'TRANSFER_OUT' AND NOT (NEW."fromLocationId" IS NOT NULL AND NEW."toLocationId" IS NULL))
          OR (NEW."reason" = 'TRANSFER_IN' AND NOT (NEW."toLocationId" IS NOT NULL AND NEW."fromLocationId" IS NULL))) THEN
    RAISE EXCEPTION 'inventory: stock move % is a % with the wrong locations (a TRANSFER_OUT only leaves one, a TRANSFER_IN only enters one)', NEW."id", NEW."reason"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT m."transferLineId" INTO original_line FROM "StockMove" m
     WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = NEW."reversalOfId";
    IF FOUND AND original_line IS DISTINCT FROM NEW."transferLineId" THEN
      RAISE EXCEPTION 'inventory: stock move % reverses move % and names its transfer line', NEW."id", NEW."reversalOfId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."transferLineId" IS NOT NULL THEN
    IF floor_session THEN
      RAISE EXCEPTION 'inventory: transfers between sites are posted by the office (stock move %)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."fromSiteId", l."toSiteId", l."itemId", l."itemColourId", l."lotId", l."hideId", l."toLotId", l."toHideId",
           t."status"::text AS status, t."transitLocationId", t."number"
      INTO line
      FROM "TransferLine" l JOIN "TransferOrder" t ON t."tenantId" = l."tenantId" AND t."id" = l."transferId"
     WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."transferLineId";
    IF FOUND THEN
      IF NEW."itemId" <> line."itemId" OR NEW."itemColourId" IS DISTINCT FROM line."itemColourId" THEN
        RAISE EXCEPTION 'inventory: stock move % carries a line of transfer %: its item in its colour', NEW."id", line."number"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."reason" = 'TRANSFER_IN' THEN
        IF NEW."siteId" <> line."toSiteId" OR NEW."lotId" IS DISTINCT FROM line."toLotId" OR NEW."hideId" IS DISTINCT FROM line."toHideId" THEN
          RAISE EXCEPTION 'inventory: stock move % receives a line of transfer % at the receiving site, as the lot and hide the line names there (name them on the line first)', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM "Location" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId"
                    AND x."id" = coalesce(NEW."toLocationId", NEW."fromLocationId") AND x."kind" = 'TRANSIT') THEN
          RAISE EXCEPTION 'inventory: stock move % receives a line of transfer % into a place of the site, not a transit one', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        IF NEW."siteId" <> line."fromSiteId" OR NEW."lotId" IS DISTINCT FROM line."lotId" OR NEW."hideId" IS DISTINCT FROM line."hideId" THEN
          RAISE EXCEPTION 'inventory: stock move % moves a line of transfer % at the sending site, of the lot and hide the line sends', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."reversalOfId" IS NULL
           AND ((NEW."reason" = 'TRANSFER' AND NEW."toLocationId" IS DISTINCT FROM line."transitLocationId")
                OR (NEW."reason" IN ('TRANSFER_OUT', 'ADJUSTMENT')
                    AND (NEW."fromLocationId" IS DISTINCT FROM line."transitLocationId" OR NEW."toLocationId" IS NOT NULL))) THEN
          RAISE EXCEPTION 'inventory: stock move % of transfer %: the ship moves its goods onto the transfer''s transit location (a TRANSFER), the receipt (TRANSFER_OUT) and a difference written off (an ADJUSTMENT) take them off it', NEW."id", line."number"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW."reversalOfId" IS NULL
         AND ((NEW."reason" = 'TRANSFER' AND line.status NOT IN ('DRAFT', 'SHIPPED'))
              OR (NEW."reason" IN ('TRANSFER_OUT', 'TRANSFER_IN') AND line.status NOT IN ('SHIPPED', 'PARTLY_RECEIVED'))
              OR (NEW."reason" = 'ADJUSTMENT' AND line.status NOT IN ('SHIPPED', 'PARTLY_RECEIVED', 'RECEIVED'))) THEN
        RAISE EXCEPTION 'inventory: transfer % is %: its goods leave with the ship (while it is DRAFT, in the ship''s command), are received while it is SHIPPED or PARTLY_RECEIVED, and a difference is written off from SHIPPED on (stock move %, a %)', line."number", line.status, NEW."id", NEW."reason"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- 2. A TRANSIT location moves only with a transfer.
  IF NEW."transferLineId" IS NULL
     AND EXISTS (SELECT 1 FROM "Location" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId"
                  AND x."id" IN (NEW."fromLocationId", NEW."toLocationId") AND x."kind" = 'TRANSIT') THEN
    RAISE EXCEPTION 'inventory: stock move % enters or leaves a transit location without its transfer; goods in transit move only with their transfer (the ship, the receipt, a difference written off)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- 3. A blocked location (SCM-181).
  IF NEW."reason" <> 'COUNT' THEN
    SELECT x."code", x."blockReason"::text AS why INTO blocked FROM "Location" x
     WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" IN (NEW."fromLocationId", NEW."toLocationId")
       AND x."blockedAt" IS NOT NULL AND (x."blockedUntil" IS NULL OR x."blockedUntil" >= "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()))
     LIMIT 1;
    -- owr-ov-f (BLOCKS F33, the override kit): a move in or out of a blocked place passes with a reason
    -- (LOCATION_BLOCKED); a place blocked by a count (COUNT), and a frozen count line (4.), never.
    IF FOUND THEN
      IF blocked.why IS NOT DISTINCT FROM 'COUNT' OR NOT "factory_override_allows"('LOCATION_BLOCKED') THEN
        RAISE EXCEPTION 'inventory: location % is blocked (%); it takes no move in or out until it is unblocked (stock move %)', blocked."code", blocked.why, NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- 4. A frozen count line (SCM-226).
  IF NEW."reason" <> 'COUNT' THEN
    SELECT c."number", x."code" INTO frozen
      FROM "StockCountLine" l
      JOIN "StockCount" c ON c."tenantId" = l."tenantId" AND c."id" = l."countId"
      JOIN "Location" x ON x."tenantId" = l."tenantId" AND x."id" = l."locationId"
     WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."itemId" = NEW."itemId"
       AND l."locationId" IN (NEW."fromLocationId", NEW."toLocationId") AND l."frozenAt" IS NOT NULL
       AND c."status" = 'COUNTING'
       AND (l."countedAt" IS NULL OR (l."recountRequestedAt" IS NOT NULL AND l."recountedAt" IS NULL))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'inventory: count % is counting this material at location % (a frozen line); its moves wait until the line is counted (stock move %)', frozen."number", frozen."code", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- 5. The posting date (SCM-196).
  IF NEW."postingDate" IS NOT NULL THEN
    entered := "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now());
    earliest := "factory_day_earliest"(NEW."tenantId", NEW."companyId", NEW."siteId", now());
    IF floor_session AND NEW."postingDate" NOT BETWEEN earliest AND entered THEN
      RAISE EXCEPTION 'inventory: a move posted from the floor counts on the day it is entered (%), not % (stock move %)', entered, NEW."postingDate", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."postingDate" > entered THEN
      RAISE EXCEPTION 'inventory: the posting date % of stock move % is not after the day it is entered (%)', NEW."postingDate", NEW."id", entered
        USING ERRCODE = 'check_violation';
    END IF;
    limit_days := "factory_wh_back_dating_days"(NEW."tenantId", NEW."companyId");
    IF limit_days IS NOT NULL AND NEW."postingDate" < earliest - limit_days THEN
      RAISE EXCEPTION 'inventory: the posting date % of stock move % goes back further than its company allows (% days: from %)', NEW."postingDate", NEW."id", limit_days, earliest - limit_days
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611010503_substances_w2b_guards
CREATE OR REPLACE FUNCTION "factory_supplier_declaration_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  latest_today date := "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now());
  party_company uuid;
  task_kind text;
  task_type text;
  task_record uuid;
  task_company uuid;
  link_company uuid;
  upload_company uuid;
  upload_category text;
  upload_status text;
  file_type text;
  file_record uuid;
  earlier_kind text;
  earlier_status text;
  all_lines integer;
  open_lines integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'substances: declaration request % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND (NEW."status" <> 'SENT' OR NEW."remindersSent" <> 0 OR NEW."lastRemindedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'substances: declaration request % starts SENT, with no reminder yet', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD."status" IN ('ACCEPTED', 'REFUSED', 'CANCELLED')
       AND (to_jsonb(NEW) - ARRAY['internalNote', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['internalNote', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'substances: declaration request % is % and never changes again (only the office''s note); ask again with a new request', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."companyId", NEW."partyId", NEW."kind", NEW."svhcListVersionId", NEW."channel", NEW."message", NEW."sentAt", NEW."dueOn",
        NEW."supersedesId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."partyId", OLD."kind", OLD."svhcListVersionId", OLD."channel", OLD."message", OLD."sentAt", OLD."dueOn",
        OLD."supersedesId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'substances: what declaration request % asks, of whom, how, when and by when never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."partnerTaskId" IS NOT NULL AND NEW."partnerTaskId" IS DISTINCT FROM OLD."partnerTaskId")
       OR (OLD."linkId" IS NOT NULL AND NEW."linkId" IS DISTINCT FROM OLD."linkId") THEN
      RAISE EXCEPTION 'substances: the portal task and the link of declaration request % are set once, never changed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'SENT' AND NEW."status" IN ('ANSWERED', 'OVERDUE', 'CANCELLED'))
      OR (OLD."status" = 'OVERDUE' AND NEW."status" IN ('ANSWERED', 'CANCELLED'))
      OR (OLD."status" = 'ANSWERED' AND NEW."status" IN ('ACCEPTED', 'REFUSED'))) THEN
      RAISE EXCEPTION 'substances: declaration request % moves SENT → ANSWERED | OVERDUE | CANCELLED, OVERDUE → ANSWERED | CANCELLED, ANSWERED → ACCEPTED | REFUSED (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'OVERDUE' AND OLD."status" <> 'OVERDUE' AND NEW."dueOn" >= latest_today THEN
      RAISE EXCEPTION 'substances: declaration request % is OVERDUE only after its due day (%)', OLD."id", NEW."dueOn"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."answeredAt" IS NOT NULL AND (NEW."answeredAt", NEW."uploadId", NEW."answerFileId") IS DISTINCT FROM (OLD."answeredAt", OLD."uploadId", OLD."answerFileId") THEN
      RAISE EXCEPTION 'substances: the answer of declaration request % never changes once it came; refuse it and ask again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."remindersSent" <> OLD."remindersSent" OR NEW."lastRemindedAt" IS DISTINCT FROM OLD."lastRemindedAt" THEN
      IF OLD."status" NOT IN ('SENT', 'OVERDUE') OR NEW."remindersSent" <> OLD."remindersSent" + 1
         OR NEW."lastRemindedAt" IS NULL OR NEW."lastRemindedAt" <= coalesce(OLD."lastRemindedAt", OLD."sentAt") THEN
        RAISE EXCEPTION 'substances: declaration request % counts its reminders one at a time, each later than the last, while it waits for the answer', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" = 'ACCEPTED' AND OLD."status" <> 'ACCEPTED' THEN
      SELECT count(*)::integer, (count(*) FILTER (WHERE l."contains" IS NULL))::integer INTO all_lines, open_lines
        FROM "SupplierDeclarationLine" l WHERE l."tenantId" = NEW."tenantId" AND l."requestId" = NEW."id";
      IF all_lines = 0 OR open_lines > 0 THEN
        RAISE EXCEPTION 'substances: declaration request % is accepted with at least one material and an answer for each (% of % not answered)', OLD."id", open_lines, all_lines
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- Every row.
  IF (NEW."kind" = 'REACH_SVHC') <> (NEW."svhcListVersionId" IS NOT NULL)
     OR (NEW."answeredListVersionId" IS NOT NULL AND NEW."kind" <> 'REACH_SVHC') THEN
    RAISE EXCEPTION 'substances: declaration request % names the Candidate List version it asks about (and the one its answer states) exactly for a REACH_SVHC declaration', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."partnerTaskId" IS NOT NULL AND NEW."channel" <> 'PORTAL') OR (NEW."linkId" IS NOT NULL AND NEW."channel" <> 'LINK') THEN
    RAISE EXCEPTION 'substances: declaration request % names a portal task only when asked in the portal, a link only when asked by link', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueOn" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."sentAt")
     OR NOT "factory_substances_words_ok"(NEW."message", 2000, true) OR NOT "factory_substances_words_ok"(NEW."internalNote", 2000, true) THEN
    RAISE EXCEPTION 'substances: declaration request % is due on or after the day it went out, with words up to 2000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."reminderEveryDays" IS NOT NULL AND (NEW."reminderEveryDays" < 1 OR NEW."reminderEveryDays" > 90))
     OR NEW."remindersSent" < 0 OR (NEW."remindersSent" = 0) <> (NEW."lastRemindedAt" IS NULL) THEN
    RAISE EXCEPTION 'substances: declaration request % reminds every 1 to 90 days or never, and counts the reminders sent with the last one''s time', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('ANSWERED', 'ACCEPTED', 'REFUSED')) <> (NEW."answeredAt" IS NOT NULL)
     OR (NEW."answeredAt" IS NULL AND (NEW."uploadId" IS NOT NULL OR NEW."answerFileId" IS NOT NULL OR NEW."answeredListVersionId" IS NOT NULL OR NEW."validTo" IS NOT NULL))
     OR (NEW."answeredAt" IS NOT NULL
         AND ((NEW."channel" = 'PORTAL' AND (NEW."uploadId" IS NULL OR NEW."answerFileId" IS NOT NULL))
           OR (NEW."channel" <> 'PORTAL' AND (NEW."answerFileId" IS NULL OR NEW."uploadId" IS NOT NULL))
           OR NEW."answeredAt" < NEW."sentAt"
           OR NEW."validTo" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."answeredAt"))) THEN
    RAISE EXCEPTION 'substances: declaration request % has its answer exactly when ANSWERED, ACCEPTED or REFUSED: when it came (not before it went out), the party''s portal upload (PORTAL) or a file of the request (LINK, OFFICE), valid to a day not before it came or without end', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('ACCEPTED', 'REFUSED')) <> (NEW."decidedAt" IS NOT NULL)
     OR (NEW."decidedAt" IS NULL AND (NEW."decidedById" IS NOT NULL OR NEW."decidedByName" IS NOT NULL))
     OR (NEW."decidedAt" IS NOT NULL AND (NEW."decidedByName" IS NULL OR NOT "factory_substances_words_ok"(NEW."decidedByName", 200, false) OR NEW."decidedAt" < NEW."answeredAt"))
     OR (NEW."status" = 'REFUSED') <> (NEW."refuseReason" IS NOT NULL)
     OR (NEW."refuseReason" IS NOT NULL AND (char_length(btrim(NEW."refuseReason")) < 3 OR NOT "factory_substances_words_ok"(NEW."refuseReason", 500, true))) THEN
    RAISE EXCEPTION 'substances: declaration request % is decided (ACCEPTED or REFUSED) with when (not before its answer) and the name of who decided as the supplier reads it, and, refused, why in 3 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_substances_words_ok"(NEW."cancelReason", 500, true) THEN
    RAISE EXCEPTION 'substances: declaration request % is CANCELLED exactly with when and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' THEN
    SELECT p."companyId" INTO party_company FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
    IF FOUND AND party_company IS NOT NULL AND party_company IS DISTINCT FROM NEW."companyId" THEN
      RAISE EXCEPTION 'substances: declaration request % asks a party of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."partnerTaskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."partnerTaskId" IS DISTINCT FROM OLD."partnerTaskId") THEN
    SELECT t."kind"::text, t."recordType", t."recordId", t."companyId" INTO task_kind, task_type, task_record, task_company
      FROM "PartnerTask" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."partnerTaskId";
    IF FOUND AND (task_kind <> 'UPLOAD_DOCUMENT' OR task_type <> 'SupplierDeclarationRequest' OR task_record <> NEW."id" OR task_company <> NEW."companyId") THEN
      RAISE EXCEPTION 'substances: the portal task of declaration request % is an UPLOAD_DOCUMENT task of its company about this request (it is % about % %)', NEW."id", task_kind, task_type, task_record
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."linkId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."linkId" IS DISTINCT FROM OLD."linkId") THEN
    SELECT l."companyId" INTO link_company FROM "OneOffLink" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."linkId";
    IF FOUND AND link_company IS DISTINCT FROM NEW."companyId" THEN
      RAISE EXCEPTION 'substances: the link of declaration request % is one of its company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."uploadId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."uploadId" IS DISTINCT FROM OLD."uploadId" OR NEW."status" <> OLD."status") THEN
    SELECT u."companyId", u."category"::text, u."status"::text INTO upload_company, upload_category, upload_status
      FROM "SupplierDocumentUpload" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."uploadId";
    IF FOUND AND (upload_company IS DISTINCT FROM NEW."companyId" OR upload_category <> 'DECLARATION') THEN
      RAISE EXCEPTION 'substances: the answer of declaration request % is a DECLARATION its party uploaded in its company''s portal (it is %)', NEW."id", upload_category
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND NEW."status" = 'ACCEPTED' AND upload_status <> 'ACCEPTED' THEN
      RAISE EXCEPTION 'substances: declaration request % is accepted with its portal upload accepted (the document in force; it is %)', NEW."id", upload_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."answerFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."answerFileId" IS DISTINCT FROM OLD."answerFileId") THEN
    SELECT f."recordType", f."recordId" INTO file_type, file_record FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."answerFileId";
    IF FOUND AND (file_type <> 'SupplierDeclarationRequest' OR file_record <> NEW."id") THEN
      RAISE EXCEPTION 'substances: the answer of declaration request % is a file of this request (it is a file of % %)', NEW."id", file_type, file_record
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."supersedesId" IS NOT NULL AND TG_OP = 'INSERT' THEN
    SELECT r."kind"::text, r."status"::text INTO earlier_kind, earlier_status
      FROM "SupplierDeclarationRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."supersedesId";
    IF NEW."supersedesId" = NEW."id" OR (FOUND AND (earlier_kind <> NEW."kind"::text OR earlier_status NOT IN ('ACCEPTED', 'REFUSED', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'substances: declaration request % asks again a request of the same party and kind that was accepted, refused or cancelled (it is % %)', NEW."id", earlier_kind, earlier_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010703_recall_claims_w2b_guards
CREATE OR REPLACE FUNCTION "factory_sustainability_claim_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner_company uuid;
  item_kind text;
  wanted integer;
  usable integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."approvedAt" IS NOT NULL OR NEW."approvedById" IS NOT NULL
       OR NEW."withdrawnAt" IS NOT NULL OR NEW."withdrawnById" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL THEN
      RAISE EXCEPTION 'recall: sustainability claim % is drafted first (DRAFT, not approved, not withdrawn)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."code", NEW."supersedesId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."code", OLD."supersedesId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'recall: the company, code, the claim it replaces and the creation of sustainability claim % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" IN ('APPROVED', 'WITHDRAWN'))
      OR (OLD."status" = 'APPROVED' AND NEW."status" = 'WITHDRAWN')) THEN
      RAISE EXCEPTION 'recall: sustainability claim % moves DRAFT → APPROVED | WITHDRAWN, APPROVED → WITHDRAWN (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED'
       AND (to_jsonb(NEW) - ARRAY['status', 'withdrawnAt', 'withdrawnById', 'withdrawReason', 'note', 'version', 'updatedAt'])
           IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'withdrawnAt', 'withdrawnById', 'withdrawReason', 'note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: sustainability claim % is approved and never changes but its withdrawal (a changed claim is a new one that replaces it)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'WITHDRAWN'
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'recall: sustainability claim % is WITHDRAWN and never changes (only the note)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."code" IS NULL OR NEW."code" !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$' THEN
    RAISE EXCEPTION 'recall: sustainability claim % has a code of a letter or digit, then letters, digits, ".", "_" or "-" (up to 60)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_i18n_ok"(NEW."wording", 1000, false)
     OR (NEW."phraseKey" IS NOT NULL AND NEW."phraseKey" !~ '^[^[:space:][:cntrl:]]{1,100}$')
     OR NOT "factory_recall_words_ok"(NEW."scopeNote", 1000, true) OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'recall: sustainability claim % says its words per language ({ "it": "…" }, one line of 1 to 1000 characters each), names its phrase by its key, and keeps its scope note to 1000 and its note to 2000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."scope" = 'STYLE') <> (NEW."styleId" IS NOT NULL) OR (NEW."scope" = 'MATERIAL') <> (NEW."itemId" IS NOT NULL) THEN
    RAISE EXCEPTION 'recall: sustainability claim % names one style exactly when it covers a STYLE, one material exactly when it covers a MATERIAL, and neither for the COMPANY', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_styles_distinct"(NEW."evidenceFileIds") OR cardinality(NEW."evidenceFileIds") > 50 THEN
    RAISE EXCEPTION 'recall: sustainability claim % names each evidence file once, at most 50', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."approvedAt" IS NOT NULL) OR (NEW."status" = 'APPROVED' AND NEW."approvedAt" IS NULL) THEN
    RAISE EXCEPTION 'recall: sustainability claim % is approved with when and by whom, from APPROVED on (a draft has neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."withdrawnAt" IS NULL) <> (NEW."withdrawReason" IS NULL)
     OR (NEW."withdrawnAt" IS NULL AND NEW."withdrawnById" IS NOT NULL) OR NOT "factory_recall_words_ok"(NEW."withdrawReason", 500, true)
     OR NEW."withdrawnAt" < NEW."approvedAt" THEN
    RAISE EXCEPTION 'recall: sustainability claim % is WITHDRAWN exactly with when (not before it was approved) and why (1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."supersedesId" = NEW."id" THEN
    RAISE EXCEPTION 'recall: sustainability claim % replaces another claim, not itself', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt" OR NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt")
     AND NOT ("factory_recall_not_future"(NEW."approvedAt") AND "factory_recall_not_future"(NEW."withdrawnAt")) THEN
    RAISE EXCEPTION 'recall: sustainability claim % is approved and withdrawn at times not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (checked when it is set or changes; a row this session cannot see is skipped).
  IF NEW."styleId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."styleId" IS DISTINCT FROM OLD."styleId") THEN
    SELECT s."companyId" INTO owner_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND owner_company IS NOT NULL AND owner_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'recall: sustainability claim % covers a style of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."itemId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."itemId" IS DISTINCT FROM OLD."itemId") THEN
    SELECT i."companyId", i."kind"::text INTO owner_company, item_kind FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND ((owner_company IS NOT NULL AND owner_company <> NEW."companyId") OR item_kind = 'FINISHED') THEN
      RAISE EXCEPTION 'recall: sustainability claim % covers a material of its company or a tenant-wide one, never a FINISHED garment', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."phraseKey" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."phraseKey" IS DISTINCT FROM OLD."phraseKey")
     AND NOT EXISTS (SELECT 1 FROM "Phrase" p WHERE p."tenantId" = NEW."tenantId" AND p."key" = NEW."phraseKey") THEN
    RAISE EXCEPTION 'recall: sustainability claim % is printed from phrase %, which is not a phrase of the tenant (the phrase library)', NEW."id", NEW."phraseKey"
      USING ERRCODE = 'check_violation';
  END IF;
  wanted := cardinality(NEW."evidenceFileIds");
  IF wanted > 0 AND (TG_OP = 'INSERT' OR NEW."evidenceFileIds" IS DISTINCT FROM OLD."evidenceFileIds") THEN
    IF (SELECT count(*) FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."evidenceFileIds")
          AND (f."companyId" IS NULL OR f."companyId" = NEW."companyId") AND f."status" <> 'DELETED') <> wanted THEN
      RAISE EXCEPTION 'recall: sustainability claim % names as evidence only files of its company (or tenant-wide) that are not deleted', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'APPROVED' AND (TG_OP = 'INSERT' OR OLD."status" <> 'APPROVED') THEN
    SELECT count(*) INTO usable FROM "StoredFile" f
     WHERE f."tenantId" = NEW."tenantId" AND f."id" = ANY (NEW."evidenceFileIds") AND f."status" = 'AVAILABLE';
    IF wanted = 0 OR usable <> wanted THEN
      RAISE EXCEPTION 'recall: sustainability claim % is approved with its evidence: at least one file, every one available (% of % are; Dir. (EU) 2024/825)', NEW."id", usable, wanted
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."validUntil" < "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."approvedAt") THEN
      RAISE EXCEPTION 'recall: sustainability claim % is not approved after its evidence expired (valid until %)', NEW."id", NEW."validUntil"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140503_tax_currency_w2b_guards
CREATE OR REPLACE FUNCTION "factory_tax_code_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  today date := "factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, now());
  clash record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'tax: the company and creation of tax code % never change', OLD."code"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."validFrom" <= today THEN
      IF (NEW."country", NEW."code", NEW."ratePct", NEW."natura", NEW."legalRef", NEW."accountCodeKey", NEW."ruleId", NEW."validFrom")
         IS DISTINCT FROM (OLD."country", OLD."code", OLD."ratePct", OLD."natura", OLD."legalRef", OLD."accountCodeKey", OLD."ruleId", OLD."validFrom") THEN
        RAISE EXCEPTION 'tax: tax code % (%) is in force since %; a code in use is never edited: end this version and make a new one', OLD."code", OLD."country", OLD."validFrom"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."validTo" IS DISTINCT FROM OLD."validTo" THEN
        IF OLD."validTo" IS NOT NULL AND OLD."validTo" < today THEN
          RAISE EXCEPTION 'tax: tax code % ended on %; its end never moves', OLD."code", OLD."validTo"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."validTo" IS NOT NULL AND NEW."validTo" < today - 1 THEN
          RAISE EXCEPTION 'tax: tax code % is in force; it ends yesterday at the earliest, not on % (what applied to past documents stays)', OLD."code", NEW."validTo"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    IF OLD."verification" = 'VERIFIED' AND NEW."verification" <> 'VERIFIED' THEN
      RAISE EXCEPTION 'tax: tax code % is VERIFIED; it never goes back to UNVERIFIED (make a new version)', OLD."code"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."confirmedAt" IS NOT NULL AND (NEW."confirmedAt", NEW."confirmedById") IS DISTINCT FROM (OLD."confirmedAt", OLD."confirmedById") THEN
      RAISE EXCEPTION 'tax: the accountant''s confirmation of tax code % is recorded once', OLD."code"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."country" IS NULL OR NEW."country" !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'tax: tax code % names its country as two capitals (ISO 3166-1: "IT"), not "%"', NEW."code", NEW."country"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" IS NULL OR NEW."code" !~ '^[A-Z0-9][A-Z0-9._-]{0,19}$' THEN
    RAISE EXCEPTION 'tax: a tax code is 1-20 capitals, digits, dot, underscore or hyphen ("22", "N3.2"), not "%"', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."label" IS NULL OR NOT "factory_recall_words_ok"(NEW."label", 200, false) THEN
    RAISE EXCEPTION 'tax: tax code % has a label of one line, 1 to 200 characters', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ratePct" < 0 OR NEW."ratePct" > 100 THEN
    RAISE EXCEPTION 'tax: the rate of tax code % is 0.00 to 100.00 percent, not %', NEW."code", NEW."ratePct"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."natura" IS NOT NULL) <> (NEW."ratePct" = 0) OR (NEW."natura" IS NOT NULL AND NOT "factory_tax_natura_ok"(NEW."natura")) THEN
    RAISE EXCEPTION 'tax: tax code % carries a Natura (a detailed code SDI accepts: N1, N2.1 … N7) exactly when its rate is 0, not % at %', NEW."code", coalesce(NEW."natura", 'none'), NEW."ratePct"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."legalRef" IS NOT NULL) <> (NEW."natura" IS NOT NULL) OR NOT "factory_recall_words_ok"(NEW."legalRef", 100, false) THEN
    RAISE EXCEPTION 'tax: tax code % with a Natura cites its law (RiferimentoNormativo, one line, 1 to 100 characters), and only then', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."accountCodeKey" IS NOT NULL AND NEW."accountCodeKey" !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,59}$' THEN
    RAISE EXCEPTION 'tax: the account key of tax code % is 1 to 60 letters, digits, dot, underscore, colon, slash or hyphen', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ruleId" IS NOT NULL AND NEW."ruleId" !~ '^[A-Z][A-Z0-9_]{1,59}$' THEN
    RAISE EXCEPTION 'tax: tax code % names a rule by its id (capitals, digits, underscores: "INTRA_EU_SUPPLY_OF_GOODS")', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."confirmedAt" IS NULL) <> (NEW."confirmedById" IS NULL)
     OR (NEW."confirmedAt" IS NOT NULL AND NEW."verification" <> 'VERIFIED')
     OR NOT "factory_recall_not_future"(NEW."confirmedAt") THEN
    RAISE EXCEPTION 'tax: the accountant''s confirmation of tax code % has its time (not in the future) and the person who recorded it, both, on a VERIFIED code', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."verification" = 'UNVERIFIED' AND NEW."verification" = 'VERIFIED' AND NEW."confirmedAt" IS NULL THEN
    RAISE EXCEPTION 'tax: tax code % becomes VERIFIED with the accountant''s confirmation (when, and who recorded it)', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."validTo" IS NOT NULL AND NEW."validTo" < NEW."validFrom" THEN
    RAISE EXCEPTION 'tax: tax code % ends (%) before it starts (%)', NEW."code", NEW."validTo", NEW."validFrom"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'ACTIVE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.tax.code', NEW."tenantId", NEW."companyId", NEW."country", NEW."code"), 0));
    SELECT t."validFrom", t."validTo" INTO clash FROM "TaxCode" t
     WHERE t."tenantId" = NEW."tenantId" AND t."companyId" = NEW."companyId" AND t."country" = NEW."country" AND t."code" = NEW."code"
       AND t."status" = 'ACTIVE' AND t."id" <> NEW."id"
       AND daterange(t."validFrom", t."validTo", '[]') && daterange(NEW."validFrom", NEW."validTo", '[]')
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'tax: tax code % (%) has an ACTIVE version from % to %; its versions never overlap (end it first)', NEW."code", NEW."country", clash."validFrom", coalesce(clash."validTo"::text, 'open')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611140503_tax_currency_w2b_guards
CREATE OR REPLACE FUNCTION "factory_tax_code_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."validFrom" <= "factory_day_earliest"(OLD."tenantId", OLD."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'tax: tax code % (%) is in force since %; archive it (only a version not yet in force is deleted)', OLD."code", OLD."country", OLD."validFrom"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202610316001_people_w2b_guards
CREATE OR REPLACE FUNCTION "factory_team_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'people: team % is archived, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'people: the company and creation of team % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW."code") = '' OR btrim(NEW."name") = '' THEN
    RAISE EXCEPTION 'people: team % has a code and a name', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lineId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."lineId" IS DISTINCT FROM OLD."lineId") THEN
    SELECT l."status"::text INTO state FROM "Line" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."lineId";
    IF FOUND AND state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'people: line % is archived; team % works on an active line', NEW."lineId", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'ARCHIVED' AND (TG_OP = 'INSERT' OR OLD."status" <> 'ARCHIVED')
     AND EXISTS (SELECT 1 FROM "TeamMember" m WHERE m."tenantId" = NEW."tenantId" AND m."teamId" = NEW."id" AND (m."until" IS NULL OR m."until" >= "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()))) THEN
    RAISE EXCEPTION 'people: team % still has people in it; move them to another team first', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610316001_people_w2b_guards
CREATE OR REPLACE FUNCTION "factory_team_member_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person_company uuid;
  person_state text;
  team_company uuid;
  team_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."since" < "factory_day_earliest"(OLD."tenantId", NULL, OLD."siteId", now()) THEN
      RAISE EXCEPTION 'people: team membership % began on %; it is ended (its last day), never deleted', OLD."id", OLD."since"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."teamId", NEW."employeeId", NEW."since", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."teamId", OLD."employeeId", OLD."since", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'people: team membership % keeps its team, person and start; a move ends it and starts another', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."isLead" <> OLD."isLead" AND NEW."until" IS NOT NULL THEN
      RAISE EXCEPTION 'people: the lead of a team is set on a membership without an end (membership %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."until" IS NOT NULL AND NEW."until" < NEW."since" THEN
    RAISE EXCEPTION 'people: team membership % ends (%) on or after it starts (%)', NEW."id", NEW."until", NEW."since"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT e."companyId", e."status"::text INTO person_company, person_state FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."employeeId";
    SELECT t."companyId", t."status"::text INTO team_company, team_state FROM "Team" t WHERE t."tenantId" = NEW."tenantId" AND t."siteId" = NEW."siteId" AND t."id" = NEW."teamId";
    IF person_company IS NOT NULL AND team_company IS NOT NULL AND person_company <> team_company THEN
      RAISE EXCEPTION 'people: employee % works for another company than team %', NEW."employeeId", NEW."teamId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."until" IS NULL AND (person_state = 'LEFT' OR team_state = 'ARCHIVED') THEN
      RAISE EXCEPTION 'people: employee % joins team % only while both are active', NEW."employeeId", NEW."teamId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_techfiles_kept_until"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."retainUntil" >= "factory_day_earliest"(OLD."tenantId", OLD."companyId", OLD."siteId", now()) THEN
    RAISE EXCEPTION 'compliance: % % is kept until % (PPE Reg. art. 8(3): ten years); it is not removed before', TG_TABLE_NAME, OLD."id", OLD."retainUntil"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_technical_file_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  found_company uuid;
  category text;
  points_done int;
  open_item record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."styleId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."companyId", OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'compliance: the company, style and creation of technical file % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" = 'ARCHIVED'
       AND (NEW."status", NEW."certificateId", NEW."keeperId", NEW."completedAt", NEW."completedById", NEW."archivedAt",
            NEW."archivedById", NEW."archiveReason")
           IS DISTINCT FROM
           (OLD."status", OLD."certificateId", OLD."keeperId", OLD."completedAt", OLD."completedById", OLD."archivedAt",
            OLD."archivedById", OLD."archiveReason") THEN
      RAISE EXCEPTION 'compliance: technical file % is ARCHIVED; it changes no more but its note and a later keep-until day', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('COMPLETE', 'ARCHIVED'))
                OR (OLD."status" = 'COMPLETE' AND NEW."status" IN ('OPEN', 'ARCHIVED'))) THEN
      RAISE EXCEPTION 'compliance: technical file % cannot move from % to % (OPEN ⇄ COMPLETE, then ARCHIVED)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."retainUntil" < OLD."retainUntil" THEN
      RAISE EXCEPTION 'compliance: technical file % is kept until %; that day never moves earlier', OLD."id", OLD."retainUntil"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  SELECT s."companyId", s."ppeCategory"::text INTO found_company, category FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
  IF FOUND AND found_company IS NOT NULL AND found_company <> NEW."companyId" THEN
    RAISE EXCEPTION 'compliance: technical file % is of its style''s company (or of a tenant-wide style)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."certificateId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."certificateId" IS DISTINCT FROM OLD."certificateId")
     AND NOT EXISTS (SELECT 1 FROM "CertificateCoverage" c
                      WHERE c."tenantId" = NEW."tenantId" AND c."certificateId" = NEW."certificateId" AND c."styleId" = NEW."styleId") THEN
    RAISE EXCEPTION 'compliance: technical file % names a certificate that covers its style', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'OPEN' AND (NEW."completedAt" IS NOT NULL OR NEW."completedById" IS NOT NULL))
     OR (NEW."status" = 'COMPLETE' AND (NEW."completedAt" IS NULL OR NEW."completedById" IS NULL))
     OR ((NEW."completedAt" IS NULL) <> (NEW."completedById" IS NULL)) THEN
    RAISE EXCEPTION 'compliance: technical file % is COMPLETE with when and by whom it was completed, OPEN without', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'ARCHIVED') <> (NEW."archivedAt" IS NOT NULL)
     OR (NEW."status" = 'ARCHIVED') <> (NEW."retainUntil" IS NOT NULL)
     OR (NEW."status" <> 'ARCHIVED' AND (NEW."archivedById" IS NOT NULL OR NEW."archiveReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'compliance: technical file % is ARCHIVED exactly with when, why and how long it is kept', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'ARCHIVED' THEN
    IF NEW."archiveReason" IS NULL OR length(btrim(NEW."archiveReason")) < 3 OR NOT "factory_bom_options_words_ok"(NEW."archiveReason", 500) THEN
      RAISE EXCEPTION 'compliance: technical file % says why it was archived in words (3 to 500 characters: the style left the market)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."retainUntil" < "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."archivedAt")) THEN
      RAISE EXCEPTION 'compliance: technical file % is kept at least ten years after it was archived (until % or later; PPE Reg. art. 8(3))', NEW."id", "factory_techfiles_ten_years"("factory_day_earliest"(NEW."tenantId", NEW."companyId", NULL, NEW."archivedAt"))
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_bom_options_words_ok"(NEW."note", 2000) THEN
    RAISE EXCEPTION 'compliance: the note of technical file % is 1 to 2000 characters, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Complete: every point reviewed or not applicable.
  IF NEW."status" = 'COMPLETE' AND (TG_OP = 'INSERT' OR OLD."status" <> 'COMPLETE') THEN
    SELECT i."point"::text AS point, i."state"::text AS state INTO open_item
      FROM "TechnicalFileItem" i
     WHERE i."tenantId" = NEW."tenantId" AND i."technicalFileId" = NEW."id" AND i."state" IN ('MISSING', 'LINKED')
     ORDER BY i."point", i."seq" LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'compliance: technical file % is complete only when every item is reviewed or not applicable (point % has one %)', NEW."id", open_item.point, open_item.state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(DISTINCT i."point") INTO points_done FROM "TechnicalFileItem" i WHERE i."tenantId" = NEW."tenantId" AND i."technicalFileId" = NEW."id";
    IF points_done < 13 THEN
      RAISE EXCEPTION 'compliance: technical file % is complete only when each Annex III point (a) to (m) has its evidence reviewed or is marked not applicable (% of 13)', NEW."id", points_done
        USING ERRCODE = 'check_violation';
    END IF;
    IF category IN ('CATEGORY_II', 'CATEGORY_III') AND NEW."certificateId" IS NULL THEN
      RAISE EXCEPTION 'compliance: technical file % of a category II or III style is complete only with the EU type-examination certificate it supports', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- last written in 202611010603_techfiles_labels_w2b_guards
CREATE OR REPLACE FUNCTION "factory_technical_file_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'ARCHIVED' OR OLD."retainUntil" >= "factory_day_earliest"(OLD."tenantId", OLD."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'compliance: technical file % is % (kept until %); it is removed only once archived and kept ten years (PPE Reg. art. 8(3))', OLD."id", OLD."status", coalesce(OLD."retainUntil"::text, 'archived and ten years')
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END
$$;

-- last written in 202610318701_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_training_record_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  course record;
  session record;
  attended record;
  corrected record;
  expected date;
BEGIN
  IF btrim(NEW."trainerName") = '' OR NEW."language" !~ '^[a-z]{2}$' OR NEW."completedOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NULL, now()) THEN
    RAISE EXCEPTION 'safety: training record % has the trainer''s name, a two-letter language, and was completed today at the latest', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."hours" < 0 OR NEW."hours" > 200 OR (NEW."hours" = 0 AND NEW."result" <> 'VOID') THEN
    RAISE EXCEPTION 'safety: training record % lasts above 0 and at most 200 hours (0 only on a VOID correction)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."correctsId" IS NULL) <> (NEW."correctionReason" IS NULL) OR NOT "factory_safety_text_ok"(NEW."correctionReason")
     OR (NEW."result" = 'VOID' AND NEW."correctsId" IS NULL) THEN
    RAISE EXCEPTION 'safety: training record % corrects another exactly with the reason, and VOID is only a correction (the record it corrects never happened)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."attendanceId" IS NOT NULL AND NEW."sessionId" IS NULL THEN
    RAISE EXCEPTION 'safety: training record % names an attendance with its session', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."result" <> 'PASSED' AND (NEW."validUntil" IS NOT NULL OR NEW."validUntilReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'safety: training record % is %; it is valid for nothing', NEW."id", NEW."result"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."validUntil" IS NOT NULL AND NEW."validUntil" <= NEW."completedOn" THEN
    RAISE EXCEPTION 'safety: training record % is valid until a day after it was completed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT c."code", c."companyId", c."refresherMonths" INTO course FROM "SafetyCourse" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."courseId";
  IF FOUND THEN
    IF course."companyId" IS NOT NULL AND course."companyId" <> NEW."companyId" THEN
      RAISE EXCEPTION 'safety: training record % is of a course of the whole group or of the person''s company (course % is another company''s)', NEW."id", course."code"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."result" = 'PASSED' THEN
      expected := CASE WHEN course."refresherMonths" IS NULL THEN NULL ELSE (NEW."completedOn" + make_interval(months => course."refresherMonths"))::date END;
      IF (NEW."validUntil" IS DISTINCT FROM expected) <> (NEW."validUntilReason" IS NOT NULL AND btrim(NEW."validUntilReason") <> '')
         OR (NEW."validUntilReason" IS NOT NULL AND btrim(NEW."validUntilReason") = '') THEN
        RAISE EXCEPTION 'safety: training record % is valid until the day plus the course''s refresher period (%); another day only with its reason, and the reason only then', NEW."id", coalesce(expected::text, 'no expiry')
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW."sessionId" IS NOT NULL THEN
    SELECT s."courseId", s."companyId", s."status"::text AS status INTO session FROM "TrainingSession" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."sessionId";
    IF FOUND AND (session."courseId" <> NEW."courseId" OR session."companyId" <> NEW."companyId" OR session.status = 'CANCELLED') THEN
      RAISE EXCEPTION 'safety: training record % comes from a session of its course and company that was not cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."attendanceId" IS NOT NULL THEN
    SELECT a."sessionId", a."employeeId", a."countersignedAt", a."voidedAt" INTO attended FROM "TrainingAttendance" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."attendanceId";
    IF FOUND AND (attended."sessionId" <> NEW."sessionId" OR attended."employeeId" <> NEW."employeeId" OR attended."countersignedAt" IS NULL OR attended."voidedAt" IS NOT NULL) THEN
      RAISE EXCEPTION 'safety: training record % comes from the person''s own attendance at its session, countersigned by the trainer and not voided', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."correctsId" IS NOT NULL THEN
    SELECT r."employeeId", r."courseId" INTO corrected FROM "TrainingRecord" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."correctsId";
    IF FOUND AND (corrected."employeeId" <> NEW."employeeId" OR corrected."courseId" <> NEW."courseId") THEN
      RAISE EXCEPTION 'safety: training record % corrects a record of the same person and course (VOID it and record the right one)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610318701_safety_w2b_guards
CREATE OR REPLACE FUNCTION "factory_training_session_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  movable CONSTANT text[] := ARRAY['heldOn', 'hours', 'language', 'trainerEmployeeId', 'trainerName', 'providerPartyId', 'location', 'status', 'closedAt',
                                   'closedById', 'cancelledAt', 'cancelReason', 'note', 'version', 'updatedAt'];
  course record;
  trainer_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'safety: training session % is closed or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NEW."hours" <= 0 OR NEW."hours" > 24 OR NEW."language" !~ '^[a-z]{2}$' OR btrim(NEW."trainerName") = '' OR NOT "factory_safety_text_ok"(NEW."location") THEN
    RAISE EXCEPTION 'safety: training session % lasts above 0 and at most 24 hours, in a two-letter language, with its trainer''s name', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL AND NEW."closedById" IS NOT NULL)
     OR (NEW."status" <> 'CLOSED' AND (NEW."closedAt" IS NOT NULL OR NEW."closedById" IS NOT NULL))
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL AND NEW."cancelReason" IS NOT NULL AND btrim(NEW."cancelReason") <> '')
     OR (NEW."status" <> 'CANCELLED' AND (NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'safety: training session % is CLOSED exactly with when and who, CANCELLED exactly with its time and reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."trainerEmployeeId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."trainerEmployeeId" IS DISTINCT FROM OLD."trainerEmployeeId") THEN
    SELECT e."status"::text INTO trainer_status FROM "Employee" e WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."trainerEmployeeId";
    IF FOUND AND trainer_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'safety: the trainer of session % works for the company (ACTIVE)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'safety: training session % starts OPEN', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT c."code", c."companyId", c."status"::text AS status INTO course FROM "SafetyCourse" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."courseId";
    IF FOUND AND (course.status <> 'ACTIVE' OR (course."companyId" IS NOT NULL AND course."companyId" <> NEW."companyId")) THEN
      RAISE EXCEPTION 'safety: training session % gives an ACTIVE course of the whole group or of its company (course % is not)', NEW."id", course."code"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - (kept || movable)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || movable)) THEN
    RAISE EXCEPTION 'safety: the company, course, opener and creation of training session % never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'OPEN'
     AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
    RAISE EXCEPTION 'safety: training session % is %; only its note changes', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'CLOSED' AND OLD."status" = 'OPEN' AND NEW."heldOn" > "factory_day_latest"(NEW."tenantId", NEW."companyId", NEW."siteId", now()) THEN
    RAISE EXCEPTION 'safety: training session % is held on %; it is closed once it was held', NEW."id", NEW."heldOn"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'CANCELLED' AND OLD."status" = 'OPEN'
     AND EXISTS (SELECT 1 FROM "TrainingRecord" r WHERE r."tenantId" = NEW."tenantId" AND r."sessionId" = NEW."id") THEN
    RAISE EXCEPTION 'safety: training session % has training records; it is closed, not cancelled', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- last written in 202610317101_leather_stock_w2b_guards
CREATE OR REPLACE FUNCTION "factory_work_order_cost_entry_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_company uuid;
  method text;
  locked_at timestamptz;
  original record;
  move record;
  scan_order uuid;
  billed_order uuid;
  rework_order uuid;
BEGIN
  SELECT w."companyId" INTO order_company FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
  IF FOUND AND order_company <> NEW."companyId" THEN
    RAISE EXCEPTION 'costing: cost entry % is of work order %''s company', NEW."id", NEW."workOrderId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."currency" !~ '^[A-Z]{3}$' OR btrim(NEW."idempotencyKey") = '' OR NEW."unitCost" < 0 OR NEW."standardUnitCost" < 0
     OR (NEW."sourceType" IS NULL) <> (NEW."sourceId" IS NULL) OR btrim(NEW."sourceType") = '' THEN
    RAISE EXCEPTION 'costing: cost entry % has an ISO currency, a key, unit costs of 0 or more, and a source type and id together', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s."costingMethod"::text, s."methodLockedAt" INTO method, locked_at FROM "CostingSettings" s
   WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId";
  IF NOT FOUND THEN
    SELECT s."costingMethod"::text, s."methodLockedAt" INTO method, locked_at FROM "CostingSettings" s
     WHERE s."tenantId" = NEW."tenantId" AND s."companyId" IS NULL;
  END IF;
  IF coalesce(method, 'UNDECIDED') <> NEW."costingMethod"::text THEN
    RAISE EXCEPTION 'costing: cost entry % is valued by %, but the company''s costing method is %', NEW."id", NEW."costingMethod", coalesce(method, 'UNDECIDED')
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."costingMethod" <> 'UNDECIDED' AND locked_at IS NULL THEN
    RAISE EXCEPTION 'costing: cost entry % relies on the costing method %; lock the method first (it is locked once used)', NEW."id", NEW."costingMethod"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT e."kind"::text AS kind, e."amount" AS amount, e."reversalOfId" AS reversal_of INTO original FROM "WorkOrderCostEntry" e
     WHERE e."tenantId" = NEW."tenantId" AND e."id" = NEW."reversalOfId";
    IF FOUND THEN
      IF original.reversal_of IS NOT NULL OR original.kind <> NEW."kind"::text OR NEW."amount" <> -original.amount THEN
        RAISE EXCEPTION 'costing: reversal % takes back entry % exactly: the same kind and the opposite amount (%), never a reversal', NEW."id", NEW."reversalOfId", -original.amount
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "WorkOrderCostEntry" e WHERE e."tenantId" = NEW."tenantId" AND e."reversalOfId" = NEW."reversalOfId") THEN
        RAISE EXCEPTION 'costing: cost entry % is reversed already', NEW."reversalOfId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF btrim(coalesce(NEW."reason", '')) = '' THEN
      RAISE EXCEPTION 'costing: reversal % says why', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'MATERIAL' THEN
    IF NEW."itemId" IS NULL OR NEW."quantity" IS NULL OR NEW."stockMoveId" IS NULL OR NEW."minutes" IS NOT NULL THEN
      RAISE EXCEPTION 'costing: material entry % names its item, quantity and stock move (no minutes)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT m."reason"::text AS reason, m."workOrderId" AS work_order, m."itemId" AS item, m."baseQuantity" AS quantity INTO move
      FROM "StockMove" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."stockMoveId";
    IF FOUND AND (move.work_order IS DISTINCT FROM NEW."workOrderId" OR move.item <> NEW."itemId" OR abs(NEW."quantity") <> move.quantity
                  OR NOT ((move.reason = 'ISSUE' AND NEW."quantity" > 0 AND NEW."amount" >= 0)
                       OR (move.reason IN ('RETURN', 'REMNANT') AND NEW."quantity" < 0 AND NEW."amount" <= 0))) THEN
      RAISE EXCEPTION 'costing: material entry % posts stock move % (% of %): an ISSUE to the work order adds its base quantity and cost, a RETURN or REMNANT from it takes them off', NEW."id", NEW."stockMoveId", move.reason, move.quantity
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'SCRAP' THEN
    IF NEW."stockMoveId" IS NOT NULL AND NEW."operationScanId" IS NOT NULL THEN
      RAISE EXCEPTION 'costing: scrap entry % names its SCRAP move or the scan that scrapped (one of them)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b: neither: the scrap of a rework order of this work order opened by hand, with no scan (sourceType
    -- ReworkOrder, sourceId the rework order).
    IF NEW."stockMoveId" IS NULL AND NEW."operationScanId" IS NULL THEN
      IF NEW."sourceType" IS DISTINCT FROM 'ReworkOrder' THEN
        RAISE EXCEPTION 'costing: scrap entry % names its SCRAP move, the scan that scrapped, or the rework order of the work order that scrapped (sourceType ReworkOrder)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."workOrderId" INTO rework_order FROM "ReworkOrder" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."sourceId";
      IF NOT FOUND OR rework_order <> NEW."workOrderId" THEN
        RAISE EXCEPTION 'costing: scrap entry % names rework order %, which is not a rework order of work order %', NEW."id", NEW."sourceId", NEW."workOrderId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."stockMoveId" IS NOT NULL THEN
      SELECT m."reason"::text AS reason, m."workOrderId" AS work_order INTO move FROM "StockMove" m
       WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."stockMoveId";
      IF FOUND AND (move.reason <> 'SCRAP' OR move.work_order IS DISTINCT FROM NEW."workOrderId") THEN
        RAISE EXCEPTION 'costing: scrap entry % names stock move %, a % move not of this work order', NEW."id", NEW."stockMoveId", move.reason
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF NEW."kind" = 'LABOUR' THEN
    IF NEW."operationScanId" IS NULL OR NEW."minutes" IS NULL OR NEW."minutes" <= 0 OR NEW."amount" < 0 OR NEW."quantity" IS NOT NULL THEN
      RAISE EXCEPTION 'costing: labour entry % names its scan and the minutes earned (above 0), with an amount of 0 or more (never a person''s total)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."kind" = 'SUBCONTRACT' THEN
    IF NEW."subcontractOrderId" IS NULL AND NEW."supplierInvoiceLineId" IS NULL THEN
      RAISE EXCEPTION 'costing: subcontract entry % names its subcontract order or the subcontractor''s invoice line', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."supplierInvoiceLineId" IS NOT NULL THEN
      SELECT o."workOrderId" INTO billed_order FROM "SupplierInvoiceLine" l
        JOIN "SubcontractOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."subcontractOrderId"
       WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."supplierInvoiceLineId";
      IF NOT FOUND OR billed_order <> NEW."workOrderId" THEN
        RAISE EXCEPTION 'costing: subcontract entry % names invoice line %, which bills no subcontract order of this work order', NEW."id", NEW."supplierInvoiceLineId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF NEW."kind" = 'COMPLETION' AND NEW."amount" > 0 THEN
    RAISE EXCEPTION 'costing: completion entry % moves value out of the work order (an amount of 0 or less)', NEW."id"
      USING ERRCODE = 'check_violation';
  ELSIF NEW."kind" = 'ADJUSTMENT' AND btrim(coalesce(NEW."reason", '')) = '' THEN
    RAISE EXCEPTION 'costing: adjustment % says why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."operationScanId" IS NOT NULL THEN
    SELECT s."workOrderId" INTO scan_order FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."operationScanId";
    IF FOUND AND scan_order <> NEW."workOrderId" THEN
      RAISE EXCEPTION 'costing: cost entry % names scan %, which is of another work order', NEW."id", NEW."operationScanId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  PERFORM "factory_period_refuse_locked_at"(NEW."tenantId", NEW."companyId", NEW."occurredAt", format('cost entry %s of work order %s', NEW."id", NEW."workOrderId"));
  RETURN NEW;
END
$$;
