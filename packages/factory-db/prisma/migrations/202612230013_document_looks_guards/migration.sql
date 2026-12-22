-- Written by hand (Prisma does not model triggers), after the generated …_designer_packages_looks_help_schema and before the policy
-- migration. When the migrations are renumbered, keep this file as it is under its new timestamp.

-- How a company's papers look (config.prisma DocumentLook; money.prisma Invoice.documentLookId, paperWords). These rules hold
-- for every login, the owner included; apps/factory-api's commands (platform/documents/looks) check them first in words. Every
-- refusal is a check_violation (SQLSTATE 23514) in words. An UPDATE that changes nothing passes. A rule that reads another row
-- skips a row the session cannot see. Reused as they are: the privacy step's `factory_privacy_ops_key_ok` and the
-- configuration's `factory_config_refuse_truncate`. No earlier function is redefined.
--
--   DocumentLook   every row  the design an object; the papers among the nine, each once, none while it is a draft and at least one
--                             once it is used; a customer exactly when it is not for everybody; the key of its people and number;
--                             used by somebody; stopped only when used, by somebody, not before it was used.
--                  UPDATE     the company and creation never change; once used, the design, the papers, whose they are, the
--                             number, when and by whom never change. It may be stopped and the stop taken back. It becomes a
--                             draft again only while no invoice names it.
--                  DELETE     only a draft (an invoice that names it holds it: the reference is RESTRICT). TRUNCATE refused.
--   Invoice        a look it names is of its company, and of everybody or its buyer; once it is issued, a look in use (a draft is
--                  no invoice's look); its paper words an object; what its paper said on its day (paperKept) an object, never on a
--                  draft. From the issue on all three are frozen with every other column (factory_invoice_guard).
--   StoredFile     a picture of the papers (a company's logo, a picture of a look) is not removed while a look that was put into
--                  use shows it (it may be used again) or an issued invoice was made with it.

CREATE FUNCTION "factory_document_look_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  known CONSTANT text[] := ARRAY['INVOICE', 'CREDIT_NOTE', 'PROFORMA', 'QUOTE', 'ORDER_CONFIRMATION', 'DDT', 'PACKING_LIST', 'COMMERCIAL_INVOICE', 'PURCHASE_ORDER'];
  people text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."usedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'looks: version % was in use: it is kept, never removed (papers were made with it)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'looks: the company and creation of version % never change (another look is another version)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."usedAt" IS NOT NULL THEN
      IF NEW."usedAt" IS NULL THEN
        IF EXISTS (SELECT 1 FROM "Invoice" i WHERE i."tenantId" = OLD."tenantId" AND i."documentLookId" = OLD."id") THEN
          RAISE EXCEPTION 'looks: an invoice was made with version %: it is stopped, never a draft again', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."design" IS DISTINCT FROM OLD."design" THEN
          RAISE EXCEPTION 'looks: version % goes back to a draft as it was used; it is changed after that', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSIF (NEW."design", NEW."papers", NEW."scope", NEW."partyId", NEW."revision", NEW."key", NEW."usedAt", NEW."usedById")
            IS DISTINCT FROM (OLD."design", OLD."papers", OLD."scope", OLD."partyId", OLD."revision", OLD."key", OLD."usedAt", OLD."usedById") THEN
        RAISE EXCEPTION 'looks: version % was put into use: its design and whose papers it dresses never change (a new version is another row)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF jsonb_typeof(NEW."design") <> 'object' OR (NEW."design" ->> 'v') IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'looks: the design of version % is an object of the first kind ("v": 1)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (NEW."papers" <@ known) OR (SELECT count(DISTINCT p) FROM unnest(NEW."papers") p) <> cardinality(NEW."papers") THEN
    RAISE EXCEPTION 'looks: version % names papers there are, each once (not %)', NEW."id", NEW."papers"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."usedAt" IS NULL) <> (cardinality(NEW."papers") = 0) OR (NEW."usedAt" IS NULL) <> (NEW."usedById" IS NULL) THEN
    RAISE EXCEPTION 'looks: version % names its papers, when it was put into use and by whom, all three or none (a draft)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stoppedAt" IS NULL) <> (NEW."stoppedById" IS NULL) OR (NEW."stoppedAt" IS NOT NULL AND (NEW."usedAt" IS NULL OR NEW."stoppedAt" < NEW."usedAt")) THEN
    RAISE EXCEPTION 'looks: version % is stopped after it was put into use, by somebody', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."scope" = 'EVERYBODY') <> (NEW."partyId" IS NULL) THEN
    RAISE EXCEPTION 'looks: version % names its customer exactly when it is not for everybody', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  people := CASE NEW."scope" WHEN 'EVERYBODY' THEN 'everybody' WHEN 'CUSTOMER' THEN NEW."partyId"::text ELSE concat('paper-', NEW."id") END;
  IF NEW."revision" < 1 OR NOT "factory_privacy_ops_key_ok"(NEW."key", concat('look:', NEW."companyId", ':', people, ':', NEW."revision")) THEN
    RAISE EXCEPTION 'looks: the key of version % is look:<company>:<whose papers>:<number> (each version once)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- The row guard is an AFTER trigger (the policies speak first); the refused delete a BEFORE one.
CREATE TRIGGER "DocumentLook_guard" AFTER INSERT OR UPDATE ON "DocumentLook"
  FOR EACH ROW EXECUTE FUNCTION "factory_document_look_guard"();
CREATE TRIGGER "DocumentLook_used_is_kept" BEFORE DELETE ON "DocumentLook"
  FOR EACH ROW EXECUTE FUNCTION "factory_document_look_guard"();
CREATE TRIGGER "DocumentLook_no_truncate" BEFORE TRUNCATE ON "DocumentLook"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_config_refuse_truncate"();

CREATE FUNCTION "factory_invoice_document_look_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  look record;
BEGIN
  IF NEW."paperWords" IS NOT NULL AND jsonb_typeof(NEW."paperWords") <> 'object' THEN
    RAISE EXCEPTION 'invoicing: the paper words of invoice % are an object: a column of the look, then a line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."paperKept" IS NOT NULL AND (jsonb_typeof(NEW."paperKept") <> 'object' OR NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'invoicing: what the paper of invoice % said is kept as an object, from its issue on (a draft says what it says today)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."documentLookId" IS NULL OR (TG_OP = 'UPDATE' AND NEW."documentLookId" IS NOT DISTINCT FROM OLD."documentLookId" AND NEW."status" = OLD."status") THEN
    RETURN NULL;
  END IF;
  SELECT l."companyId" AS company, l."partyId" AS party, l."usedAt" AS used_at INTO look
    FROM "DocumentLook" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."documentLookId" FOR SHARE;
  IF FOUND AND (look.company <> NEW."companyId" OR (look.party IS NOT NULL AND look.party <> NEW."buyerPartyId")) THEN
    RAISE EXCEPTION 'invoicing: invoice % is dressed in a look of its own company, for everybody or for its buyer (not look %)', NEW."id", NEW."documentLookId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF FOUND AND look.used_at IS NULL THEN
    RAISE EXCEPTION 'invoicing: invoice % names look %, which is a draft: only a look in use dresses an invoice', NEW."id", NEW."documentLookId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "Invoice_document_look_check" AFTER INSERT OR UPDATE OF "documentLookId", "paperWords", "paperKept", "status" ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION "factory_invoice_document_look_check"();

CREATE FUNCTION "factory_paper_picture_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "DocumentLook" l WHERE l."tenantId" = OLD."tenantId" AND l."companyId" = OLD."companyId" AND l."usedAt" IS NOT NULL
             AND strpos(l."design"::text, OLD."id"::text) > 0) THEN
    RAISE EXCEPTION 'looks: picture % stands in a look papers were made with: it is kept', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "Invoice" i WHERE i."tenantId" = OLD."tenantId" AND i."companyId" = OLD."companyId" AND i."paperKept" IS NOT NULL
             AND OLD."id"::text IN (i."paperKept" ->> 'logoFileId', i."paperKept" ->> 'logoDarkFileId')) THEN
    RAISE EXCEPTION 'looks: picture % is the logo of an issued invoice: it is kept', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "StoredFile_paper_picture_check" AFTER UPDATE OF "status" ON "StoredFile"
  FOR EACH ROW WHEN (NEW."status" = 'DELETED' AND OLD."status" <> 'DELETED' AND OLD."recordType" IN ('CompanyBranding', 'DocumentLook'))
  EXECUTE FUNCTION "factory_paper_picture_check"();
