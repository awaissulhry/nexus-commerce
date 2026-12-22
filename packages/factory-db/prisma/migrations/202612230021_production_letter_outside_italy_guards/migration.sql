-- Written by hand (Prisma does not model triggers), after the generated 202612230020_production_letter_outside_italy_schema and before the
-- policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp.
--
-- The basis for naming workers says something true. Three answers belong to an Italian article (a union agreement, the inspectorate's
-- authorisation, counsel's opinion that neither is needed); outside Italy the basis is one plain fact, the workers got the letter
-- (WORKERS_INFORMED). apps/factory-api checks this first (packages/factory-domain production/settings/monitoring.ts basisFits and
-- people/privacy/gate.ts); these rules are the last word, for every login, the owner included. The refusals are check_violation (23514).
--
-- NEW here:
--   factory_site_in_italy          whether a site stands in Italy: its own address's country, else its company's address, else the company's
--                                  country, else Italy (factory-domain documents/legal.ts siteCountry). Null: the site is not to be seen.
--   factory_basis_place_check      + triggers ProductionSettings_basis_place_insert and _update, PeopleLegalGate_basis_place: a basis that is
--                                  recorded fits where the site stands: WORKERS_INFORMED only outside Italy, the other three only in Italy.
--
-- Asked when a basis is recorded, not later: a site whose address changes country keeps the basis on record, and its other floor rules can
-- still change. So every row of today passes. ADDITIVE: no earlier function is redefined.

CREATE FUNCTION "factory_site_in_italy"(tenant uuid, site uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
           NULLIF(upper(btrim(s."address"::jsonb ->> 'country')), ''),
           NULLIF(upper(btrim(c."address"::jsonb ->> 'country')), ''),
           NULLIF(upper(btrim(c."country")), ''),
           'IT') = 'IT'
    FROM "Site" s
    JOIN "Company" c ON c."tenantId" = s."tenantId" AND c."id" = s."companyId"
   WHERE s."tenantId" = tenant AND s."id" = site
$$;

-- The column that holds the kind comes with the trigger (TG_ARGV[0]).
CREATE FUNCTION "factory_basis_place_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind CONSTANT text := to_jsonb(NEW) ->> TG_ARGV[0];
  italy CONSTANT boolean := "factory_site_in_italy"(NEW."tenantId", NEW."siteId");
BEGIN
  IF italy AND kind = 'WORKERS_INFORMED' THEN
    RAISE EXCEPTION 'production: site % stands in Italy: naming workers rests on a union agreement, the inspectorate''s authorisation or counsel''s opinion, not on the letter alone', NEW."siteId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT italy AND kind <> 'WORKERS_INFORMED' THEN
    RAISE EXCEPTION 'production: site % stands outside Italy: its basis is the letter the workers got (WORKERS_INFORMED), not %', NEW."siteId", kind
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ProductionSettings_basis_place_insert" BEFORE INSERT ON "ProductionSettings"
  FOR EACH ROW WHEN (NEW."monitoringBasis" IS NOT NULL) EXECUTE FUNCTION "factory_basis_place_check"('monitoringBasis');
CREATE TRIGGER "ProductionSettings_basis_place_update" BEFORE UPDATE ON "ProductionSettings"
  FOR EACH ROW WHEN (
    NEW."monitoringBasis" IS NOT NULL
    AND (NEW."monitoringBasis", NEW."monitoringReference", NEW."monitoringRecordedAt") IS DISTINCT FROM (OLD."monitoringBasis", OLD."monitoringReference", OLD."monitoringRecordedAt")
  ) EXECUTE FUNCTION "factory_basis_place_check"('monitoringBasis');
-- A gate's basis never changes after its insert (factory_people_legal_gate_guard).
CREATE TRIGGER "PeopleLegalGate_basis_place" BEFORE INSERT ON "PeopleLegalGate"
  FOR EACH ROW EXECUTE FUNCTION "factory_basis_place_check"('basis');
