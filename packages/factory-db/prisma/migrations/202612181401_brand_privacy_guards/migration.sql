-- Written by hand (Prisma does not model checks, partial uniques or triggers), after the generated 202612181400_brand_privacy_schema
-- and before the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the
-- two).
--
-- N22 "designers do not see private things" (owner round 2026-12-17, session 6): what a brand shares with the designers of its
-- orders. ADDITIVE: the new table's own rules; no earlier function is redefined.
--
--   DesignerShare  one share of the brand: prices, addresses or its customers' contact details, always (no record) or on ONE of its
--                  own orders or order requests. Born open at version 1, by a portal person of the brand. ONE open share per thing and
--                  record. It is only ended: once, with the portal person who pressed it; then the row never changes again, so the
--                  rows are the history. No role may delete one, and the factory holds no right to write one (ownership).
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no customer; the checks are AFTER triggers (the
-- policies speak first). USED AS THEY ARE: "factory_brand_book_portal_person", "factory_brand_book_order_of_party" and
-- "factory_brand_book_refuse_truncate" (…_owr_book_prices_guards).

ALTER TABLE "DesignerShare" ADD CONSTRAINT "DesignerShare_record_check"
  CHECK (("recordType" IS NULL) = ("recordId" IS NULL) AND ("recordType" IS NULL OR "recordType" IN ('SalesOrder', 'PortalOrderRequest')));
ALTER TABLE "DesignerShare" ADD CONSTRAINT "DesignerShare_ended_check"
  CHECK (("endedAt" IS NULL) = ("endedById" IS NULL));

-- ONE open share per thing: always, and per record.
CREATE UNIQUE INDEX "DesignerShare_one_open_always" ON "DesignerShare" ("tenantId", "partyId", "what")
  WHERE "recordId" IS NULL AND "endedAt" IS NULL;
CREATE UNIQUE INDEX "DesignerShare_one_open_record" ON "DesignerShare" ("tenantId", "partyId", "what", "recordType", "recordId")
  WHERE "recordId" IS NOT NULL AND "endedAt" IS NULL;

--   INSERT    born open at version 1, by a portal person of the brand; the record, when named, is the brand's own.
--   UPDATE    an update that changes nothing passes; otherwise only the end: endedAt and endedById set once, by a portal person of the
--             brand (and the version up by one); an ended row never changes again.
--   DELETE    no grant (ended instead).
CREATE FUNCTION "factory_designer_share_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ended CONSTANT text[] := ARRAY['endedAt', 'endedById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."endedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'brand privacy: a new share is at version 1 and open'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."createdById") THEN
      RAISE EXCEPTION 'brand privacy: share % is made by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recordId" IS NOT NULL AND NOT "factory_brand_book_order_of_party"(NEW."tenantId", NEW."partyId", NEW."recordType", NEW."recordId") THEN
      RAISE EXCEPTION 'brand privacy: share % is for an order or an order request of its own brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF OLD."endedAt" IS NOT NULL OR NEW."endedAt" IS NULL OR (to_jsonb(NEW) - ended) IS DISTINCT FROM (to_jsonb(OLD) - ended)
     OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'brand privacy: share % is only ended, once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."endedById") THEN
    RAISE EXCEPTION 'brand privacy: share % is ended by a portal person of its brand', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "DesignerShare_guard" AFTER INSERT OR UPDATE ON "DesignerShare"
  FOR EACH ROW EXECUTE FUNCTION "factory_designer_share_guard"();
CREATE TRIGGER "DesignerShare_no_truncate" BEFORE TRUNCATE ON "DesignerShare"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();
