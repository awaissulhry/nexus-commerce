-- Written by hand. "Nobody said yet if this product protects its rider" is a state of its own ("Style"."protectionSaid" = false). Silence never
-- counts as "not protective": it is kept as Category II, without a standard, so the certificate and every safety check ask for it.
--
-- 1. The rows of before. "Not protective" was also written by silence: by the import from the shop, by a draft from a customer's request, by an
--    order's new article. So every product that says it becomes "not said", unless somebody chose it: its history shows the change to it, or the
--    factory's own product type says it. A type of jackets, trousers, suits, gloves or vests began with "not protective" chosen too, so its
--    word counts only when its history shows that somebody changed it to that; else it says nothing from now on.
--      nothing ordered or made of it yet   Category II, not said: closed until somebody says it;
--      ordered, in work, in stock or sold  NOT_PPE stays, not said: its running work goes on as it began; a new print, a new version and the
--                                          safety walls ask (factory-domain product/styles/rules `protects`).
--    What says a category was said: silence never wrote one. No history row for this step: a migration has no person behind it.

UPDATE "ProductTypeProfile" AS type
   SET "defaultPpeCategory" = NULL, "version" = type."version" + 1, "updatedAt" = now()
 WHERE type."defaultPpeCategory" = 'NOT_PPE' AND type."productType" <> 'OTHER'
   AND NOT EXISTS (SELECT 1 FROM "AuditLog" a
                    WHERE a."tenantId" = type."tenantId" AND a."recordType" = 'ProductTypeProfile' AND a."recordId" = type."id"
                      AND a."before" ? 'defaultPpeCategory' AND a."after" ->> 'defaultPpeCategory' = 'NOT_PPE');

UPDATE "Style" AS style
   SET "protectionSaid" = false,
       "ppeCategory" = CASE WHEN silent.begun THEN style."ppeCategory" ELSE 'CATEGORY_II'::"PpeCategory" END,
       "ppeStandard" = NULL,
       "ppeClass" = NULL,
       "version" = style."version" + 1,
       "updatedAt" = now()
  FROM (
    SELECT s."tenantId", s."id",
           EXISTS (SELECT 1 FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."tenantId" = l."tenantId" AND o."id" = l."orderId"
                    WHERE l."tenantId" = s."tenantId" AND l."styleId" = s."id" AND o."status" NOT IN ('PENDING_APPROVAL', 'CANCELLED'))
           OR EXISTS (SELECT 1 FROM "WorkOrder" w WHERE w."tenantId" = s."tenantId" AND w."styleId" = s."id" AND w."status" NOT IN ('DRAFT', 'CANCELLED'))
           OR EXISTS (SELECT 1 FROM "StockMove" m JOIN "Item" i ON i."tenantId" = m."tenantId" AND i."id" = m."itemId"
                       JOIN "Variant" v ON v."tenantId" = i."tenantId" AND v."id" = i."variantId"
                       WHERE m."tenantId" = s."tenantId" AND v."styleId" = s."id") AS begun
      FROM "Style" s
     WHERE s."ppeCategory" = 'NOT_PPE'
       AND NOT EXISTS (SELECT 1 FROM "AuditLog" a
                        WHERE a."tenantId" = s."tenantId" AND a."recordType" = 'Style' AND a."recordId" = s."id"
                          AND a."before" ? 'ppeCategory' AND a."after" ->> 'ppeCategory' = 'NOT_PPE')
       AND NOT EXISTS (SELECT 1 FROM "ProductTypeProfile" t
                        WHERE t."tenantId" = s."tenantId" AND t."id" = s."productTypeProfileId" AND t."defaultPpeCategory" = 'NOT_PPE')
  ) AS silent
 WHERE silent."tenantId" = style."tenantId" AND silent."id" = style."id";

-- 2. Not said: no standard and no class, and one of the two categories above.
ALTER TABLE "Style" ADD CONSTRAINT "Style_protection_said_check"
  CHECK ("protectionSaid" OR ("ppeCategory" IN ('CATEGORY_II', 'NOT_PPE') AND "ppeStandard" IS NULL AND "ppeClass" IS NULL));

-- 3. Silence is never written as "not protective". An answer is taken back (the "Undo" of its press) only to the closed side: Category II, or
--    "not protective" as its running work began. One that names a standard, a class or another category is never unsaid.
CREATE FUNCTION "factory_style_protection_said_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."protectionSaid" THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."ppeCategory" = 'NOT_PPE' THEN
      RAISE EXCEPTION 'product: nobody said if style % protects its rider, so it is not written as not protective', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."protectionSaid" THEN
    IF OLD."ppeStandard" IS NOT NULL OR OLD."ppeClass" IS NOT NULL OR OLD."ppeCategory" NOT IN ('NOT_PPE', 'CATEGORY_II')
       OR (OLD."ppeCategory" = 'CATEGORY_II' AND NEW."ppeCategory" <> 'CATEGORY_II') THEN
      RAISE EXCEPTION 'product: if style % protects its rider was said; it is not unsaid again', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."ppeCategory" IS DISTINCT FROM OLD."ppeCategory" THEN
    RAISE EXCEPTION 'product: the protection of style % changes only when somebody says it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Style_protection_said_guard"
  BEFORE INSERT OR UPDATE OF "protectionSaid", "ppeCategory" ON "Style"
  FOR EACH ROW EXECUTE FUNCTION "factory_style_protection_said_guard"();
