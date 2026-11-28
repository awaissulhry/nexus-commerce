-- Written by hand (Prisma does not model triggers or partial unique indexes), after the generated
-- 202611281600_product_other_costs_schema and before the policy migration. When the migrations are renumbered, keep this file as
-- it is under its new timestamp.

-- The S4 look-match wave "other costs" (order workflow build, lane owb-, S4 PR owb-pd-lm7s; design order-workflow-2026-11-25
-- cost.js otherOf: "Other costs" and "Add a cost" on the Cost tab, walk 101). apps/factory-api's modules/costing/other-costs checks
-- all of this first and answers in words; these rules are the last word, for every login, the owner included. The refusals are
-- check_violation (SQLSTATE 23514), plain sentences that name no customer; a name taken is the partial unique below (a
-- unique_violation the API says in words first). The check is an AFTER trigger (the policies speak first), as the cost sheets'.
--
-- NEW here:
--   factory_style_other_cost_guard   + triggers StyleOtherCost_guard (AFTER INSERT OR UPDATE), StyleOtherCost_no_truncate
--                                    (the cost sheets' factory_cost_sheets_refuse_truncate): born at version 1; the company,
--                                    style and creation never change; the version goes up by one; a name of 1 to 80 characters
--                                    on one line with no space at either end; an amount above 0 and at most 99999; the style of
--                                    the row's company or of the whole factory (as a cost sheet's: the brand wall itself is the
--                                    API's, through the style it reads). A row is deleted freely (taken out of the list).
--   index StyleOtherCost_one_name    a name once per style and company, whatever its letter case.
-- No earlier function is redefined. USED FROM EARLIER WAVES, as they are: "factory_recall_words_ok" (…_recall_claims_w2b_guards),
-- "factory_cost_sheets_refuse_truncate" (…_cost_sheets_w2b_guards).

CREATE FUNCTION "factory_style_other_cost_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  style_seen boolean;
  style_company uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'costing: a new other cost of one piece is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT true, s."companyId" INTO style_seen, style_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF style_seen AND style_company IS NOT NULL AND style_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'costing: an other cost of one piece is of its style''s own company (a style of the whole factory: any company)'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."styleId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'costing: the company, style and creation of an other cost of one piece never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'costing: the version of an other cost of one piece goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."name" IS NULL OR NEW."name" = '' OR btrim(NEW."name") <> NEW."name" OR NOT "factory_recall_words_ok"(NEW."name", 80, false) THEN
    RAISE EXCEPTION 'costing: an other cost of one piece has a name of 1 to 80 characters on one line, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount" <= 0 OR NEW."amount" > 99999 THEN
    RAISE EXCEPTION 'costing: an other cost of one piece is above 0 and at most 99999'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "StyleOtherCost_guard" AFTER INSERT OR UPDATE ON "StyleOtherCost"
  FOR EACH ROW EXECUTE FUNCTION "factory_style_other_cost_guard"();
CREATE TRIGGER "StyleOtherCost_no_truncate" BEFORE TRUNCATE ON "StyleOtherCost"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_cost_sheets_refuse_truncate"();

CREATE UNIQUE INDEX "StyleOtherCost_one_name" ON "StyleOtherCost" ("tenantId", "styleId", "companyId", lower(btrim("name")));
