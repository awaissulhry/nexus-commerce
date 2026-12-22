-- Written by hand (Prisma does not model checks, partial indexes or triggers), after the generated …_designer_packages_looks_help_schema and before the policy
-- migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- Packages: what a customer asks for and the factory's answer (packages.prisma). ADDITIVE: no earlier function is redefined, no earlier row
-- changes (a shipment made before names no package). apps/factory-api checks everything first and answers in words; these rules are the
-- last word, for every login, the owner included. Every refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.
--
--   THE BRAND WALL   stands in the references of the generated migration: a line's asked piece, the piece that goes instead and the
--                    shipment in our warehouse, a step, and a shipment's package each carry (tenantId, partyId, …). Here only what a
--                    reference can not say: the piece's order is of the package's company.
--   Package          never deleted; its company, customer and maker never change; the moves of its state; an address unless the customer
--                    collects; a courier's name exactly when one was picked (or the factory's own pick); the label a file of this
--                    package and this customer; a transport price from 0 with its currency, only when the customer pays it; a no has its
--                    reason. Its own number (1, 2, 3 … per customer): factory_customer_seq_give, unchanged.
--   PackageLine      never deleted; what was asked never changes; the answer whole or none; "the same piece" is the same product, colour
--                    and size, never made to measure (it is the only one that goes without the customer's yes).
--   PackageLineOffer never deleted; written once and closed once; another way for the missing pieces of a line (wait, another piece, without
--                    them), never "the same piece" (nobody is asked for that one); its piece is of the package's company.
--   PackageStep      append-only, one row for each act.
--   PackageRule      one row for a company and one for each customer; the switch of the portal on the company's row only.
--   Shipment         names its package from the start and for ever; one person at most has it open to pack it.

-- ---- Package ---------------------------------------------------------------------------------------------------------------------
CREATE TRIGGER "Package_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "Package"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_seq_give"();

ALTER TABLE "Package" ADD CONSTRAINT "Package_words_check" CHECK (
  char_length("toName") <= 120 AND char_length("toLines") <= 300 AND char_length("toCity") <= 100
  AND char_length(coalesce("toPostcode", '')) <= 20 AND char_length(coalesce("toCountry", '')) <= 60 AND char_length(coalesce("toPhone", '')) <= 40
  AND char_length(coalesce("word", '')) <= 500 AND char_length(coalesce("answerWord", '')) <= 500 AND char_length(coalesce("refusalWords", '')) <= 500
);
ALTER TABLE "Package" ADD CONSTRAINT "Package_address_check" CHECK (
  "courier" = 'COLLECTS' OR (btrim("toName") <> '' AND btrim("toLines") <> '' AND btrim("toCity") <> '')
);
ALTER TABLE "Package" ADD CONSTRAINT "Package_courier_check" CHECK (
  ("courier" <> 'COURIER' OR "courierName" IS NOT NULL)
  AND ("courierName" IS NULL OR ("courier" IN ('COURIER', 'FACTORY_PICKS') AND btrim("courierName") <> '' AND char_length("courierName") <= 40))
  AND ("labelFileId" IS NULL OR "courier" = 'OWN_LABEL')
);
ALTER TABLE "Package" ADD CONSTRAINT "Package_transport_check" CHECK (
  ("transportPrice" IS NULL) = ("transportCurrency" IS NULL)
  AND ("transportPrice" IS NULL OR ("payer" = 'CUSTOMER' AND "transportPrice" >= 0 AND "transportCurrency" ~ '^[A-Z]{3}$'))
);
ALTER TABLE "Package" ADD CONSTRAINT "Package_refusal_check" CHECK (
  ("state" = 'REFUSED') = ("refusalCode" IS NOT NULL)
  AND ("refusalCode" IS NULL OR "refusalCode" IN ('NOT_READY', 'ADDRESS_NOT_CLEAR', 'NOT_PAID', 'OTHER'))
  AND ("refusalWords" IS NULL OR "refusalCode" IS NOT NULL)
  AND ("refusalCode" IS DISTINCT FROM 'OTHER' OR btrim(coalesce("refusalWords", '')) <> '')
);

CREATE FUNCTION "factory_package_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  label record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'packages: package % is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- A customer's ask starts as one; the office's own (the customer called) is confirmed at once.
    IF NOT (NEW."state" = 'ASKED' OR (NEW."state" = 'CONFIRMED' AND NEW."madeBy" = 'OFFICE')) THEN
      RAISE EXCEPTION 'packages: package % starts as ASKED (or, made by the office, CONFIRMED), not %', NEW."id", NEW."state"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."madeBy", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."madeBy", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'packages: the company, customer and making of package % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."state" <> OLD."state"
       AND NOT ((OLD."state" = 'ASKED' AND NEW."state" IN ('CHANGED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK'))
                OR (OLD."state" = 'CHANGED' AND NEW."state" IN ('ASKED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK'))
                OR (OLD."state" = 'CONFIRMED' AND NEW."state" IN ('ASKED', 'CHANGED', 'TAKEN_BACK'))
                OR (OLD."state" = 'REFUSED' AND NEW."state" IN ('ASKED', 'CHANGED'))
                OR (OLD."state" = 'TAKEN_BACK' AND NEW."state" IN ('ASKED', 'CHANGED', 'CONFIRMED'))) THEN
      RAISE EXCEPTION 'packages: package % cannot move from % to %', OLD."id", OLD."state", NEW."state"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- The customer's own label: a file of this package, shared with this customer and with nobody else.
  IF NEW."labelFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."labelFileId" IS DISTINCT FROM OLD."labelFileId") THEN
    SELECT f."recordType", f."recordId", f."partyId", f."status"::text AS status INTO label
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."labelFileId";
    IF FOUND AND (label."recordType", label."recordId", label."partyId") IS DISTINCT FROM ('Package', NEW."id", NEW."partyId") THEN
      RAISE EXCEPTION 'packages: the label of package % is a file of this package, of its own customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND label.status <> 'AVAILABLE' THEN
      RAISE EXCEPTION 'packages: the label of package % is stored first', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "Package_guard" BEFORE INSERT OR UPDATE OR DELETE ON "Package"
  FOR EACH ROW EXECUTE FUNCTION "factory_package_guard"();

-- ---- PackageLine -----------------------------------------------------------------------------------------------------------------
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_asked_check" CHECK ("quantity" BETWEEN 1 AND 9999 AND "seq" >= 1);
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_place_check" CHECK (("place" = 'OUR_WAREHOUSE') = ("warehouseShipmentId" IS NOT NULL));
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_instead_check" CHECK (
  ("insteadSalesOrderLineId" IS NULL) = ("insteadSize" IS NULL) AND ("insteadSalesOrderLineId" IS NULL) = ("insteadQuantity" IS NULL)
  AND ("insteadSalesOrderLineId" IS NOT NULL) = coalesce("answer" IN ('SAME_PIECE', 'REPLACED'), false)
);
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_answer_check" CHECK (
  CASE
    WHEN "answer" IS NULL THEN "keeps" IS NULL AND "waitUntil" IS NULL AND "answeredBy" IS NULL
    WHEN "answer" = 'KEEP' THEN "keeps" IS NOT NULL AND "keeps" = "quantity" AND "waitUntil" IS NULL AND "answeredBy" IS NOT NULL
    ELSE "keeps" IS NOT NULL AND "keeps" >= 0 AND "keeps" < "quantity" AND "answeredBy" IS NOT NULL
         AND ("waitUntil" IS NULL OR "answer" = 'WAIT_UNTIL')
         AND ("insteadQuantity" IS NULL OR "insteadQuantity" BETWEEN 1 AND "quantity" - "keeps")
         -- Goods in our warehouse go on as they are, the whole shipment, or stay.
         AND ("place" = 'FACTORY' OR ("answer" = 'LEFT_OUT' AND "keeps" = 0))
  END
);

CREATE FUNCTION "factory_package_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  package_company uuid;
  asked record;
  other record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'packages: line % of a package is taken out, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."packageId", NEW."seq", NEW."place", NEW."warehouseShipmentId", NEW."salesOrderLineId", NEW."size", NEW."quantity", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."partyId", OLD."packageId", OLD."seq", OLD."place", OLD."warehouseShipmentId", OLD."salesOrderLineId", OLD."size", OLD."quantity", OLD."createdAt") THEN
      RAISE EXCEPTION 'packages: what was asked on line % never changes: the line is taken out and another one asked', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT p."companyId" INTO package_company FROM "Package" p WHERE p."tenantId" = NEW."tenantId" AND p."partyId" = NEW."partyId" AND p."id" = NEW."packageId";
  SELECT l."companyId", l."styleId", l."colourwayId", l."measurementProfileId", l."kind"::text AS kind INTO asked
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."salesOrderLineId";
  IF asked."companyId" IS NOT NULL AND package_company IS NOT NULL AND asked."companyId" <> package_company THEN
    RAISE EXCEPTION 'packages: line % asks for a piece another company sold: a package holds the pieces of one company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."insteadSalesOrderLineId" IS NOT NULL THEN
    SELECT l."companyId", l."styleId", l."colourwayId", l."measurementProfileId", l."kind"::text AS kind INTO other
      FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."insteadSalesOrderLineId";
    IF other."companyId" IS NOT NULL AND package_company IS NOT NULL AND other."companyId" <> package_company THEN
      RAISE EXCEPTION 'packages: line % is answered with a piece another company sold: a package holds the pieces of one company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- "The same piece" goes without the customer's yes, so it is one: the same product, colour and size, never made to measure.
    IF NEW."answer" = 'SAME_PIECE' AND other."styleId" IS NOT NULL AND asked."styleId" IS NOT NULL
       AND ((other."styleId", other."colourwayId", NEW."insteadSize") IS DISTINCT FROM (asked."styleId", asked."colourwayId", NEW."size")
            OR other.kind = 'MADE_TO_MEASURE' OR asked.kind = 'MADE_TO_MEASURE') THEN
      RAISE EXCEPTION 'packages: line % calls another piece the same: the same product, colour and size (never made to measure), else the customer says yes to it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "PackageLine_guard" BEFORE INSERT OR UPDATE OR DELETE ON "PackageLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_package_line_guard"();

-- ---- PackageLineOffer --------------------------------------------------------------------------------------------------------------
ALTER TABLE "PackageLineOffer" ADD CONSTRAINT "PackageLineOffer_check" CHECK (
  "seq" >= 1 AND "answer" IN ('WAIT_UNTIL', 'REPLACED', 'LEFT_OUT')
  AND ("insteadSalesOrderLineId" IS NULL) = ("insteadSize" IS NULL) AND ("insteadSalesOrderLineId" IS NULL) = ("insteadQuantity" IS NULL)
  AND ("insteadSalesOrderLineId" IS NOT NULL) = ("answer" = 'REPLACED')
  AND ("insteadQuantity" IS NULL OR "insteadQuantity" BETWEEN 1 AND 9999)
  AND ("waitUntil" IS NULL OR "answer" = 'WAIT_UNTIL')
);
CREATE UNIQUE INDEX "PackageLineOffer_open_key" ON "PackageLineOffer" ("tenantId", "lineId", "seq") WHERE "closedAt" IS NULL;

CREATE FUNCTION "factory_package_line_offer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line record;
  package_company uuid;
  piece_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'packages: offer % of a package is closed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."packageId", NEW."lineId", NEW."seq", NEW."answer", NEW."insteadSalesOrderLineId", NEW."insteadSize", NEW."insteadQuantity", NEW."waitUntil", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."partyId", OLD."packageId", OLD."lineId", OLD."seq", OLD."answer", OLD."insteadSalesOrderLineId", OLD."insteadSize", OLD."insteadQuantity", OLD."waitUntil", OLD."createdAt")
       OR (OLD."closedAt" IS NOT NULL AND NEW."closedAt" IS DISTINCT FROM OLD."closedAt") THEN
      RAISE EXCEPTION 'packages: offer % never changes: it is closed, and another one is made', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT l."place"::text AS place, l."quantity" AS quantity INTO line
    FROM "PackageLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."packageId" = NEW."packageId" AND l."id" = NEW."lineId";
  IF line.place IS NOT NULL AND (line.place <> 'FACTORY' OR coalesce(NEW."insteadQuantity", 1) > line.quantity) THEN
    RAISE EXCEPTION 'packages: offer % is for missing pieces of a line at the factory, never for more than were asked', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."insteadSalesOrderLineId" IS NOT NULL THEN
    SELECT p."companyId" INTO package_company FROM "Package" p WHERE p."tenantId" = NEW."tenantId" AND p."partyId" = NEW."partyId" AND p."id" = NEW."packageId";
    SELECT l."companyId" INTO piece_company FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."insteadSalesOrderLineId";
    IF package_company IS NOT NULL AND piece_company IS NOT NULL AND piece_company <> package_company THEN
      RAISE EXCEPTION 'packages: offer % names a piece another company sold: a package holds the pieces of one company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "PackageLineOffer_guard" BEFORE INSERT OR UPDATE OR DELETE ON "PackageLineOffer"
  FOR EACH ROW EXECUTE FUNCTION "factory_package_line_offer_guard"();

-- ---- PackageStep: append-only -----------------------------------------------------------------------------------------------------
CREATE TRIGGER "PackageStep_append_only" BEFORE UPDATE OR DELETE ON "PackageStep"
  FOR EACH ROW EXECUTE FUNCTION "factory_refuse_production_ledger_change"();
CREATE TRIGGER "PackageStep_no_truncate" BEFORE TRUNCATE ON "PackageStep"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_refuse_production_ledger_change"();
ALTER TABLE "PackageStep" ADD CONSTRAINT "PackageStep_check" CHECK (
  "seq" >= 1 AND ("seq" = 1) = ("fromState" IS NULL)
  AND ("byUserId" IS NULL OR "byWorkerId" IS NULL)
  AND ("undoesId" IS NOT NULL) = ("kind" = 'UNDONE')
  AND char_length(coalesce("words", '')) <= 500
  AND jsonb_typeof("picture") = 'object'
  AND coalesce("transportPrice", 0) >= 0
);

-- ---- PackageRule ------------------------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX "PackageRule_company_key" ON "PackageRule" ("tenantId", "companyId") WHERE "partyId" IS NULL;
CREATE UNIQUE INDEX "PackageRule_party_key" ON "PackageRule" ("tenantId", "companyId", "partyId") WHERE "partyId" IS NOT NULL;
ALTER TABLE "PackageRule" ADD CONSTRAINT "PackageRule_check" CHECK (
  ("partyId" IS NULL OR NOT "portalOn")
  AND ("couriers" IS NULL OR (CASE WHEN jsonb_typeof("couriers") = 'array' THEN jsonb_array_length("couriers") <= 12 ELSE false END))
  AND coalesce("transportPrice", 0) >= 0
);
CREATE FUNCTION "factory_package_rule_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'packages: the company, customer and making of a package rule never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "PackageRule_guard" BEFORE UPDATE ON "PackageRule"
  FOR EACH ROW EXECUTE FUNCTION "factory_package_rule_guard"();

-- ---- Shipment.packageId ------------------------------------------------------------------------------------------------------------
-- A shipment names its package when it is made and keeps it, also cancelled (the package's history). The shipment guard is untouched.
CREATE FUNCTION "factory_shipment_package_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."packageId" IS DISTINCT FROM OLD."packageId" THEN
    RAISE EXCEPTION 'packages: shipment % keeps the package it was made for', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "Shipment_package_guard" BEFORE UPDATE OF "packageId" ON "Shipment"
  FOR EACH ROW EXECUTE FUNCTION "factory_shipment_package_guard"();

-- One person packs one shipment: a user of the office or a worker, with the time it was opened; or nobody.
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_packer_check" CHECK (
  ("packerSince" IS NOT NULL) = ("packerUserId" IS NOT NULL OR "packerWorkerId" IS NOT NULL)
  AND ("packerUserId" IS NULL OR "packerWorkerId" IS NULL)
);
