-- Written by hand (Prisma does not model functions and triggers), after 202612231203_kind_route_schema. When the migrations are renumbered,
-- keep this file as it is under its new timestamp, after the schema step that adds "ProductTypeProfile"."routeTemplateId".
--
-- The usual way of a kind of product: its ready route is of the kind's company or of the whole factory (a kind of every company: a route of
-- the whole factory), as its other usual values are (factory-db styles_libraries_w2b_guards). Asked when it is set or changed.
CREATE FUNCTION "factory_product_type_route_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ref_company uuid;
BEGIN
  IF NEW."routeTemplateId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."routeTemplateId" IS DISTINCT FROM OLD."routeTemplateId") THEN
    SELECT t."companyId" INTO ref_company FROM "RouteTemplate" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."routeTemplateId";
    IF FOUND AND ref_company IS NOT NULL AND ref_company IS DISTINCT FROM NEW."companyId" THEN
      RAISE EXCEPTION 'product: the usual route of product type % is of its company or of the whole factory', NEW."code"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProductTypeProfile_route_guard" BEFORE INSERT OR UPDATE ON "ProductTypeProfile" FOR EACH ROW EXECUTE FUNCTION "factory_product_type_route_guard"();
