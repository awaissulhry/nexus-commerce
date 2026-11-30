-- Written by hand (Prisma does not model checks, partial unique indexes or triggers), after the generated
-- 202611290110_owr_wave1_schema and before the policy migration 202611290113_owr_wave1_policies. When the migrations are
-- renumbered, keep this file as it is under its new timestamp (between the schema and the policy folder), and keep it out of
-- prisma/migrations while `npm run migration` runs (its triggers need the new tables).

-- The brand's own customer book, "Deliver directly", the art. 28 acceptance and the agreed prices (lane owr- "the order workflow,
-- the rest", BASE PR owr-b-1, builder DB-B; the Owner's yes on LF2/plan.md D10 of 2026-11-29; R3 decisions 1 a, 2 a, 4 a; design
-- order-workflow-2026-11-25 § 5h, § 5d, § 5e; prototype crm.js, core.js agreed grid). apps/factory-api checks all of this first and
-- answers in words (S3's book routes, S4's agreed prices); these rules are the last word, for every login, the owner included. The
-- refusals are check_violation (SQLSTATE 23514); their words name no customer and no person. Every row check is an AFTER trigger
-- (the policies speak first: a row outside the session's wall is refused by row-level security before any of these). The book's
-- tables have no office grant (ownership/brand-book.json, D10): their triggers run as a portal session of the brand
-- (factory_partner_runtime), which reads only its own party's rows of User, SalesOrder, PortalOrderRequest and the book itself.
--
-- NEW here:
--   constraint BrandCustomer_text_check            name 1 to 120 (not blank), note none or 1 to 2000 (not blank).
--   constraint BrandCustomerContact_text_check     name up to 120, role up to 60, phone up to 40, e-mail up to 254; seq 0 or more.
--   constraint BrandCustomerAddress_text_check     label up to 60, lines up to 300, postcode up to 20, city up to 100, country up to
--                                                  60; seq 0 or more.
--   constraint BrandCustomerLink_text_check        label up to 60, url up to 500; seq 0 or more.
--   constraint BrandCustomerOrder_record_check     recordType 'SalesOrder' or 'PortalOrderRequest'; saleAmount none or 0 to
--                                                  999 999 900 (minor units: € 9 999 999, the prototype's CC_AMT_MAX); currency
--                                                  three capitals.
--   constraint BrandCustomerPayment_amount_check   amount 1 to 999 999 900; currency three capitals; paid on 2000-01-01 or later;
--                                                  note none or 1 to 200 (not blank).
--   constraint BrandCustomerChange_what_check      what 1 to 200 (not blank).
--   constraint BrandBookAgreement_text_version_check  1 to 40 characters, no space.
--   constraint OrderDeliverTo_text_check           recordType as above; name 1 to 120, lines 1 to 300, city 1 to 100 (not blank);
--                                                  postcode up to 20, country up to 60, phone up to 40.
--   constraint AgreedPriceStep_range_check         year 2000 to 2999; from 1 piece or more; seq 0 or more.
--   constraint AgreedPrice_value_check             year 2000 to 2999; unit price above 0; currency three capitals; agreedAt and
--                                                  agreedById exactly when AGREED.
--   constraint AgreedPriceAsk_value_check          year 2000 to 2999; wish none or above 0; note none or 1 to 1000 (not blank); a
--                                                  leather only with its product; answeredAt and answeredById exactly when DONE.
--   constraint SalesOrderLine_price_source_check   agreedUnitPrice none or above 0; with AGREED it is set, without a source it is
--                                                  none (HAND: either). Every existing line passes (both columns are new, null).
--   index BrandCustomerAddress_one_delivery        ONE delivery address per customer (partial unique).
--   index OrderDeliverTo_one_open                  ONE open "Deliver directly" per order (partial unique).
--   factory_brand_book_portal_person(tenant, party, person)   a PARTNER user of the party (the session sees only its own party's).
--   factory_brand_book_order_of_party(tenant, party, type, id) the SalesOrder or PortalOrderRequest is the party's.
--   factory_style_offers_material(tenant, style, value, party) SECURITY DEFINER, a fixed search path (the privacy erasure door's
--                                                  pattern; EXECUTE for factory_runtime and factory_partner_runtime): yes or no only,
--                                                  whether the style (not another party's private label) offers an ACTIVE MATERIAL
--                                                  option group with this ACTIVE value; the portal reads no style or option table.
--   factory_brand_book_refuse_truncate             + triggers <table>_no_truncate on every table of this file: TRUNCATE refused.
--   factory_brand_customer_guard                   + trigger BrandCustomer_guard: born at version 1, not erased, added by a portal
--                                                  person of the brand; its brand, creation and adder never change; the version up
--                                                  by one (or kept); erased once (name "—", no note, archived; no contact, address or
--                                                  link left, no payment note), then frozen; deleted only without orders and
--                                                  payments (else archived: R30 a).
--   factory_brand_customer_part_guard              + triggers BrandCustomerContact_guard, BrandCustomerAddress_guard,
--                                                  BrandCustomerLink_guard: born at version 1, never for an erased customer; its
--                                                  customer, brand and creation never change; the version up by one (or kept).
--   factory_brand_customer_order_guard             + trigger BrandCustomerOrder_guard: an order of the SAME party; linked by a portal
--                                                  person of the brand; never to an erased customer; the order, brand, creation and
--                                                  linker never change; moved to another customer only while no payment names it.
--   factory_brand_customer_payment_guard           + trigger BrandCustomerPayment_guard: recorded by a portal person of the brand;
--                                                  paid on a day not after today (Europe/Rome); an order link of the same customer;
--                                                  no note for an erased customer; its customer, brand, recorder and creation never
--                                                  change; taken out once, then frozen; never deleted (no grant).
--   factory_brand_customer_change_guard            + trigger BrandCustomerChange_guard: written by a portal person of the brand,
--                                                  about a customer of the brand (or none), no before or after for an erased
--                                                  customer; the only change is the erase blank (before and after to none, nothing
--                                                  else) once the customer is erased or deleted; never deleted.
--   factory_brand_book_refuse_change               + trigger BrandBookAgreement_append_only (BEFORE UPDATE OR DELETE): append-only.
--   factory_brand_book_agreement_check             + trigger BrandBookAgreement_check: accepted by a portal person of the brand, not
--                                                  in the future.
--   factory_order_deliver_to_guard                 + trigger OrderDeliverTo_guard: an order of the SAME party still before shipping
--                                                  (a SalesOrder PENDING_APPROVAL, CONFIRMED, IN_PRODUCTION or READY; a request DRAFT
--                                                  or SENT); the book's customer of the brand when named; pressed by a portal person
--                                                  of the brand, born open at version 1; the copy never changes; switched off once
--                                                  (endedAt), while the order is still before shipping, then frozen.
--   factory_agreed_price_step_guard                + trigger AgreedPriceStep_guard: born at version 1; its customer, year, creation
--                                                  and author never change; the version up by one (or kept).
--   factory_agreed_price_guard                     + trigger AgreedPrice_guard: offered by an office person; a product of the
--                                                  company or the whole factory, offering the leather (factory_style_offers_material);
--                                                  agreed by a portal person of the customer or an office person; the company,
--                                                  customer, year, product, leather, step, currency and creation never change; a
--                                                  portal session only says Yes (OFFER → AGREED with its person and time, nothing
--                                                  else); a new price is a new offer (offeredAt moves; AGREED again only with a new
--                                                  agreedAt).
--   factory_agreed_price_ask_guard                 + trigger AgreedPriceAsk_guard: born OPEN at version 1, asked by a portal person of
--                                                  the customer; a named leather is one its product offers (a product the customer
--                                                  may see: factory_style_offers_material); what was asked
--                                                  never changes; OPEN → DONE by the office (an office person answers) or OPEN →
--                                                  WITHDRAWN by the customer, then frozen.
--   factory_portal_request_line_material_check     + trigger PortalOrderRequestLine_material (AFTER INSERT OR UPDATE OF
--                                                  "materialValueId", "styleId"): a picked leather is a value of a MATERIAL group the
--                                                  line's style offers. The line guard (factory_portal_order_request_line_guard, its
--                                                  newest body in …_order_start_guards) is NOT redefined: it already writes every
--                                                  column, the new one too, only while the request is a DRAFT.
--
-- VERIFIED, NOT REDEFINED: factory_sales_order_line_guard (newest in …_followups_sales_w2b5_guards) freezes a line's WHOLE row
-- once its order is past READY (but the closed-short and fee-credit columns), so priceSource and agreedUnitPrice change only while
-- the line may change; factory_portal_order_request_line_guard (…_order_start_guards) as above. No earlier function is redefined
-- and no earlier check is made stricter.
-- USED FROM EARLIER WAVES, as it is: "factory_money_rome_day" (…_money_w2a_guards).
-- The book writes no AuditLog row, outbox event, search entry or notification (owr- base settle 5): nothing here writes one.

-- =====================================================================================================================
-- Helpers.

-- A PARTNER user (a portal person) of the party, in the tenant. A portal session reads only its own party's users, so a person of
-- another party is not found and refused.
CREATE FUNCTION "factory_brand_book_portal_person"(p_tenant uuid, p_party uuid, p_person uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_person IS NOT NULL AND EXISTS (
    SELECT 1 FROM "User" u
     WHERE u."tenantId" = p_tenant AND u."id" = p_person AND u."partyId" = p_party AND u."audience"::text = 'PARTNER')
$$;

-- The SalesOrder or PortalOrderRequest is the party's (a portal session sees only its own party's orders and requests).
CREATE FUNCTION "factory_brand_book_order_of_party"(p_tenant uuid, p_party uuid, p_type text, p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE p_type
    WHEN 'SalesOrder' THEN EXISTS (SELECT 1 FROM "SalesOrder" o WHERE o."tenantId" = p_tenant AND o."id" = p_id AND o."partyId" = p_party)
    WHEN 'PortalOrderRequest' THEN EXISTS (SELECT 1 FROM "PortalOrderRequest" r WHERE r."tenantId" = p_tenant AND r."id" = p_id AND r."partyId" = p_party)
    ELSE false
  END
$$;

-- May this leather be priced or picked for this product? Yes when the style is of the tenant, is not another party's private label
-- (its brand none or the party), and offers (an ACTIVE StyleOptionGroup) an ACTIVE option group that takes MATERIAL, of which the
-- value is an ACTIVE value. The portal role reads no style or option table, so the question is asked here (SECURITY DEFINER, a
-- fixed search path); it answers yes or no, never what the catalogue holds. Another tenant is never read (the scope's tenant, when
-- set).
CREATE FUNCTION "factory_style_offers_material"(p_tenant uuid, p_style uuid, p_value uuid, p_party uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
BEGIN
  IF p_tenant IS NULL OR p_style IS NULL OR p_value IS NULL OR p_party IS NULL OR (scope_tenant IS NOT NULL AND scope_tenant <> p_tenant) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1
      FROM public."Style" s
      JOIN public."StyleOptionGroup" o ON o."tenantId" = s."tenantId" AND o."styleId" = s."id" AND o."status"::text = 'ACTIVE'
      JOIN public."OptionGroup" g ON g."tenantId" = o."tenantId" AND g."id" = o."groupId" AND g."status"::text = 'ACTIVE' AND g."takes"::text = 'MATERIAL'
      JOIN public."OptionValue" v ON v."tenantId" = g."tenantId" AND v."groupId" = g."id" AND v."id" = p_value AND v."status"::text = 'ACTIVE'
     WHERE s."tenantId" = p_tenant AND s."id" = p_style AND (s."brandPartyId" IS NULL OR s."brandPartyId" = p_party));
END
$$;
REVOKE ALL ON FUNCTION "factory_style_offers_material"(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_style_offers_material"(uuid, uuid, uuid, uuid) TO "factory_partner_runtime", "factory_runtime";

CREATE FUNCTION "factory_brand_book_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'brand book: TRUNCATE on "%" is refused', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END
$$;

-- =====================================================================================================================
-- BrandCustomer (brand-book.prisma; D10): one customer of the brand.
ALTER TABLE "BrandCustomer" ADD CONSTRAINT "BrandCustomer_text_check"
  CHECK (btrim("name") <> '' AND length("name") <= 120
         AND ("note" IS NULL OR (btrim("note") <> '' AND length("note") <= 2000)));

--   INSERT    at version 1, not erased, added by a portal person of the brand.
--   UPDATE    an update that changes nothing passes; the brand, creation and adder never change; the version up by one (or kept);
--             an erased customer never changes again; the erase (erasedAt set once, never cleared) leaves the name "—", no note, the
--             customer archived, and finds no contact, address or link of it and no payment note left (S3's erase removes and
--             blanks them first, in the same command; its history's before and after are blanked right after, which
--             factory_brand_customer_change_guard allows once the customer is erased).
--   DELETE    only without orders and payments (R30 a: else it goes to the archive); its contacts, addresses and links go with it
--             (ON DELETE CASCADE); its history stays (no foreign key).
CREATE FUNCTION "factory_brand_customer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "BrandCustomerOrder" o WHERE o."tenantId" = OLD."tenantId" AND o."customerId" = OLD."id")
       OR EXISTS (SELECT 1 FROM "BrandCustomerPayment" p WHERE p."tenantId" = OLD."tenantId" AND p."customerId" = OLD."id") THEN
      RAISE EXCEPTION 'brand book: customer % has orders or payments; it goes to the archive, never deleted', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."erasedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'brand book: a new customer is at version 1 and not erased'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."createdById") THEN
      RAISE EXCEPTION 'brand book: customer % is added by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
    RAISE EXCEPTION 'brand book: customer % keeps its brand, creation and the person who added it; its version goes up by one', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."erasedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'brand book: customer % is erased; it never changes again', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."erasedAt" IS NOT NULL THEN
    IF NEW."name" <> '—' OR NEW."note" IS NOT NULL OR NEW."archivedAt" IS NULL THEN
      RAISE EXCEPTION 'brand book: an erased customer % keeps the name "—", no note, and goes to the archive', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "BrandCustomerContact" c WHERE c."tenantId" = NEW."tenantId" AND c."customerId" = NEW."id")
       OR EXISTS (SELECT 1 FROM "BrandCustomerAddress" a WHERE a."tenantId" = NEW."tenantId" AND a."customerId" = NEW."id")
       OR EXISTS (SELECT 1 FROM "BrandCustomerLink" l WHERE l."tenantId" = NEW."tenantId" AND l."customerId" = NEW."id")
       OR EXISTS (SELECT 1 FROM "BrandCustomerPayment" p WHERE p."tenantId" = NEW."tenantId" AND p."customerId" = NEW."id" AND p."note" IS NOT NULL) THEN
      RAISE EXCEPTION 'brand book: customer % is erased only once its contacts, addresses and links are removed and its payment notes blanked', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BrandCustomer_guard" AFTER INSERT OR UPDATE OR DELETE ON "BrandCustomer"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_guard"();
CREATE TRIGGER "BrandCustomer_no_truncate" BEFORE TRUNCATE ON "BrandCustomer"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- BrandCustomerContact, BrandCustomerAddress, BrandCustomerLink (brand-book.prisma; D10): the parts of a customer. That a part's
-- brand is its customer's is the composite foreign key (tenantId, partyId, customerId).
ALTER TABLE "BrandCustomerContact" ADD CONSTRAINT "BrandCustomerContact_text_check"
  CHECK ((("name" IS NULL OR length("name") <= 120) AND ("role" IS NULL OR length("role") <= 60)
          AND ("phone" IS NULL OR length("phone") <= 40) AND ("email" IS NULL OR length("email") <= 254) AND "seq" >= 0));
ALTER TABLE "BrandCustomerAddress" ADD CONSTRAINT "BrandCustomerAddress_text_check"
  CHECK ((("label" IS NULL OR length("label") <= 60) AND ("lines" IS NULL OR length("lines") <= 300)
          AND ("postcode" IS NULL OR length("postcode") <= 20) AND ("city" IS NULL OR length("city") <= 100)
          AND ("country" IS NULL OR length("country") <= 60) AND "seq" >= 0));
ALTER TABLE "BrandCustomerLink" ADD CONSTRAINT "BrandCustomerLink_text_check"
  CHECK ((("label" IS NULL OR length("label") <= 60) AND ("url" IS NULL OR length("url") <= 500) AND "seq" >= 0));

-- ONE delivery address per customer.
CREATE UNIQUE INDEX "BrandCustomerAddress_one_delivery" ON "BrandCustomerAddress" ("tenantId", "customerId") WHERE "isDelivery";

--   INSERT    at version 1; never for an erased customer.
--   UPDATE    an update that changes nothing passes; its customer, brand and creation never change; the version up by one (or kept);
--             never for an erased customer.
--   DELETE    free (the brand's own book): the erase removes them.
CREATE FUNCTION "factory_brand_customer_part_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'brand book: a new % row is at version 1', TG_TABLE_NAME
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF NEW."customerId" IS DISTINCT FROM OLD."customerId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'brand book: % row % keeps its customer and creation; its version goes up by one', TG_TABLE_NAME, OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."customerId" AND c."erasedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'brand book: customer % is erased; nothing is added to it or changed', NEW."customerId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BrandCustomerContact_guard" AFTER INSERT OR UPDATE OR DELETE ON "BrandCustomerContact"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_part_guard"();
CREATE TRIGGER "BrandCustomerContact_no_truncate" BEFORE TRUNCATE ON "BrandCustomerContact"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();
CREATE TRIGGER "BrandCustomerAddress_guard" AFTER INSERT OR UPDATE OR DELETE ON "BrandCustomerAddress"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_part_guard"();
CREATE TRIGGER "BrandCustomerAddress_no_truncate" BEFORE TRUNCATE ON "BrandCustomerAddress"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();
CREATE TRIGGER "BrandCustomerLink_guard" AFTER INSERT OR UPDATE OR DELETE ON "BrandCustomerLink"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_part_guard"();
CREATE TRIGGER "BrandCustomerLink_no_truncate" BEFORE TRUNCATE ON "BrandCustomerLink"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- BrandCustomerOrder (brand-book.prisma; D10): one of the brand's orders linked to one of its customers ("Its orders").
ALTER TABLE "BrandCustomerOrder" ADD CONSTRAINT "BrandCustomerOrder_record_check"
  CHECK ("recordType" IN ('SalesOrder', 'PortalOrderRequest')
         AND ("saleAmount" IS NULL OR ("saleAmount" >= 0 AND "saleAmount" <= 999999900))
         AND "currency" ~ '^[A-Z]{3}$');

--   INSERT    at version 1; the order is the brand's own (another party's order is not found); linked by a portal person of the
--             brand; never to an erased customer.
--   UPDATE    an update that changes nothing passes; the order, brand, creation and linker never change; the version up by one (or
--             kept); moved to another customer (not an erased one) only while no payment names this link.
--   DELETE    no grant (a link only moves).
CREATE FUNCTION "factory_brand_customer_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'brand book: a new order link is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_order_of_party"(NEW."tenantId", NEW."partyId", NEW."recordType", NEW."recordId") THEN
      RAISE EXCEPTION 'brand book: order link % names an order of its own brand only', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."createdById") THEN
      RAISE EXCEPTION 'brand book: order link % is made by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF NEW."recordType" IS DISTINCT FROM OLD."recordType" OR NEW."recordId" IS DISTINCT FROM OLD."recordId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'brand book: order link % keeps its order, creation and the person who made it; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."customerId" IS DISTINCT FROM OLD."customerId"
       AND EXISTS (SELECT 1 FROM "BrandCustomerPayment" p WHERE p."tenantId" = OLD."tenantId" AND p."customerOrderId" = OLD."id") THEN
      RAISE EXCEPTION 'brand book: order link % moves to another customer only while no payment names it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."customerId" IS DISTINCT FROM OLD."customerId")
     AND EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."customerId" AND c."erasedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'brand book: customer % is erased; no order is linked to it', NEW."customerId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BrandCustomerOrder_guard" AFTER INSERT OR UPDATE ON "BrandCustomerOrder"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_order_guard"();
CREATE TRIGGER "BrandCustomerOrder_no_truncate" BEFORE TRUNCATE ON "BrandCustomerOrder"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- BrandCustomerPayment (brand-book.prisma; D10): money a customer paid the brand.
ALTER TABLE "BrandCustomerPayment" ADD CONSTRAINT "BrandCustomerPayment_amount_check"
  CHECK ("amount" >= 1 AND "amount" <= 999999900 AND "currency" ~ '^[A-Z]{3}$' AND "paidOn" >= DATE '2000-01-01'
         AND ("note" IS NULL OR (btrim("note") <> '' AND length("note") <= 200)));

--   INSERT    at version 1, not taken out; recorded by a portal person of the brand.
--   UPDATE    an update that changes nothing passes; its customer, brand, recorder and creation never change; the version up by one
--             (or kept); a payment taken out never changes again, and takenOutAt is never cleared.
--   both      paid on a day not after today (Europe/Rome); an order link of the same customer; no note for an erased customer.
--   DELETE    no grant (taken out instead).
CREATE FUNCTION "factory_brand_customer_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF NEW."paidOn" > "factory_money_rome_day"(now()) THEN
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

CREATE TRIGGER "BrandCustomerPayment_guard" AFTER INSERT OR UPDATE ON "BrandCustomerPayment"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_payment_guard"();
CREATE TRIGGER "BrandCustomerPayment_no_truncate" BEFORE TRUNCATE ON "BrandCustomerPayment"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- BrandCustomerChange (brand-book.prisma; D10): the brand's own history of its book. Not marked `@append-only` (the erase blanks
-- it, so the brand holds an update grant), but append-only in every other way.
ALTER TABLE "BrandCustomerChange" ADD CONSTRAINT "BrandCustomerChange_what_check"
  CHECK (btrim("what") <> '' AND length("what") <= 200);

--   INSERT    written by a portal person of the brand; about a customer of the brand (or none); no before or after for an erased
--             customer.
--   UPDATE    an update that changes nothing passes; otherwise only the erase blank: before and after become none and nothing else
--             changes, once the customer is erased or deleted.
--   DELETE    refused.
CREATE FUNCTION "factory_brand_customer_change_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  blanked CONSTANT text[] := ARRAY['before', 'after'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'brand book: the history line % is kept, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."byId") THEN
      RAISE EXCEPTION 'brand book: the history line % is written by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."customerId" IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."customerId" AND c."partyId" = NEW."partyId") THEN
        RAISE EXCEPTION 'brand book: the history line % is about a customer of its own brand', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (NEW."before" IS NOT NULL OR NEW."after" IS NOT NULL)
         AND EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."customerId" AND c."erasedAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'brand book: customer % is erased; its history holds no value before or after', NEW."customerId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (to_jsonb(NEW) - blanked) IS DISTINCT FROM (to_jsonb(OLD) - blanked) OR NEW."before" IS NOT NULL OR NEW."after" IS NOT NULL
     OR OLD."customerId" IS NULL
     OR EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = OLD."tenantId" AND c."id" = OLD."customerId" AND c."erasedAt" IS NULL) THEN
    RAISE EXCEPTION 'brand book: the history line % is kept as written; only an erased or deleted customer''s values before and after are blanked', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BrandCustomerChange_guard" AFTER INSERT OR UPDATE OR DELETE ON "BrandCustomerChange"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_customer_change_guard"();
CREATE TRIGGER "BrandCustomerChange_no_truncate" BEFORE TRUNCATE ON "BrandCustomerChange"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- BrandBookAgreement (brand-book.prisma): the brand's logged art. 28 acceptance. `@append-only` (check-append-only: a BEFORE
-- UPDATE OR DELETE row trigger and a BEFORE TRUNCATE statement trigger whose functions always raise).
ALTER TABLE "BrandBookAgreement" ADD CONSTRAINT "BrandBookAgreement_text_version_check"
  CHECK ("textVersion" ~ '^[^[:space:]]{1,40}$');

CREATE FUNCTION "factory_brand_book_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'brand book: "%" is append-only; % is refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'check_violation';
END
$$;

--   INSERT    accepted by a portal person of the brand, not in the future (a minute's leeway for the clocks).
CREATE FUNCTION "factory_brand_book_agreement_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."acceptedById") THEN
    RAISE EXCEPTION 'brand book: the agreement % is accepted by a portal person of its brand', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."acceptedAt" > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'brand book: the agreement % is accepted now or before, never later', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BrandBookAgreement_append_only" BEFORE UPDATE OR DELETE ON "BrandBookAgreement"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_book_refuse_change"();
CREATE TRIGGER "BrandBookAgreement_no_truncate" BEFORE TRUNCATE ON "BrandBookAgreement"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();
CREATE TRIGGER "BrandBookAgreement_check" AFTER INSERT ON "BrandBookAgreement"
  FOR EACH ROW EXECUTE FUNCTION "factory_brand_book_agreement_check"();

-- =====================================================================================================================
-- OrderDeliverTo (brand-book.prisma): "Deliver directly", one order's delivery copy; the office reads it to ship.
ALTER TABLE "OrderDeliverTo" ADD CONSTRAINT "OrderDeliverTo_text_check"
  CHECK ("recordType" IN ('SalesOrder', 'PortalOrderRequest')
         AND btrim("name") <> '' AND length("name") <= 120 AND btrim("lines") <> '' AND length("lines") <= 300
         AND btrim("city") <> '' AND length("city") <= 100
         AND ("postcode" IS NULL OR length("postcode") <= 20) AND ("country" IS NULL OR length("country") <= 60)
         AND ("phone" IS NULL OR length("phone") <= 40));

-- ONE open "Deliver directly" per order.
CREATE UNIQUE INDEX "OrderDeliverTo_one_open" ON "OrderDeliverTo" ("tenantId", "recordType", "recordId") WHERE "endedAt" IS NULL;

--   INSERT    born open at version 1; pressed by a portal person of the brand; the book's customer, when named, of the brand.
--   UPDATE    an update that changes nothing passes; otherwise only the switch-off: endedAt set once (and the version up by one, or
--             kept); an ended row never changes again.
--   both      the order is the brand's own and still before shipping: a SalesOrder PENDING_APPROVAL, CONFIRMED, IN_PRODUCTION or
--             READY, a PortalOrderRequest DRAFT or SENT.
--   DELETE    no grant (switched off instead).
CREATE FUNCTION "factory_order_deliver_to_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  switched CONSTANT text[] := ARRAY['endedAt', 'version', 'updatedAt'];
  state text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."endedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'brand book: a new delivery to the customer is at version 1 and open'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."createdById") THEN
      RAISE EXCEPTION 'brand book: delivery % is set by a portal person of its brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."brandCustomerId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "BrandCustomer" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."brandCustomerId" AND c."partyId" = NEW."partyId") THEN
      RAISE EXCEPTION 'brand book: delivery % is copied from a customer of its own brand', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (to_jsonb(NEW) - switched) IS DISTINCT FROM (to_jsonb(OLD) - switched) OR OLD."endedAt" IS NOT NULL OR NEW."endedAt" IS NULL
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'brand book: delivery % keeps its copy; it is only switched off, once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."recordType" = 'SalesOrder' THEN
    SELECT o."status"::text INTO state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId" AND o."partyId" = NEW."partyId";
    IF state IS NULL OR state NOT IN ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY') THEN
      RAISE EXCEPTION 'brand book: delivery % is for an order of its own brand that is not shipping yet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT r."status"::text INTO state FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId" AND r."partyId" = NEW."partyId";
    IF state IS NULL OR state NOT IN ('DRAFT', 'SENT') THEN
      RAISE EXCEPTION 'brand book: delivery % is for an order request of its own brand that is a draft or sent', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderDeliverTo_guard" AFTER INSERT OR UPDATE ON "OrderDeliverTo"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_deliver_to_guard"();
CREATE TRIGGER "OrderDeliverTo_no_truncate" BEFORE TRUNCATE ON "OrderDeliverTo"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- AgreedPriceStep (agreed-prices.prisma): a quantity step of one customer's year. One per customer, year and quantity: the
-- generated unique key.
ALTER TABLE "AgreedPriceStep" ADD CONSTRAINT "AgreedPriceStep_range_check"
  CHECK ("year" >= 2000 AND "year" <= 2999 AND "fromQty" >= 1 AND "seq" >= 0);

--   INSERT    at version 1.
--   UPDATE    an update that changes nothing passes; its customer, year, creation and author never change; the version up by one
--             (or kept). Its quantity and place may change.
--   DELETE    while no price or ask names it (the foreign keys, Restrict).
CREATE FUNCTION "factory_agreed_price_step_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'agreed prices: a new quantity step is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."year" IS DISTINCT FROM OLD."year" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
    RAISE EXCEPTION 'agreed prices: quantity step % keeps its customer, year and creation; its version goes up by one', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "AgreedPriceStep_guard" AFTER INSERT OR UPDATE ON "AgreedPriceStep"
  FOR EACH ROW EXECUTE FUNCTION "factory_agreed_price_step_guard"();
CREATE TRIGGER "AgreedPriceStep_no_truncate" BEFORE TRUNCATE ON "AgreedPriceStep"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- AgreedPrice (agreed-prices.prisma): one price of one product in one leather at one step of one customer's year.
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_value_check"
  CHECK ("year" >= 2000 AND "year" <= 2999 AND "unitPrice" > 0 AND "currency" ~ '^[A-Z]{3}$'
         AND ("state"::text = 'AGREED') = ("agreedAt" IS NOT NULL)
         AND ("agreedAt" IS NULL) = ("agreedById" IS NULL));

--   INSERT    at version 1 (only the office inserts); offered by an office person; a product of the company or the whole factory
--             that offers the leather and is not another customer's private label (factory_style_offers_material); agreed (when
--             AGREED) by a portal person of the customer or an office person.
--   UPDATE    an update that changes nothing passes; the company, customer, year, product, leather, step, currency and creation
--             never change; the version up by one (or kept).
--             A portal session (factory_partner_runtime) only says Yes: OFFER → AGREED, its own person (a portal person of the
--             customer) and the time, nothing else.
--             The office: a new unit price is a new offer (offeredAt moves on), and it is AGREED again only with a new agreedAt;
--             the person who agreed is a portal person of the customer or an office person.
--   DELETE    no grant.
CREATE FUNCTION "factory_agreed_price_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  said_yes CONSTANT text[] := ARRAY['state', 'agreedAt', 'agreedById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'agreed prices: a new agreed price is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."offeredById" AND u."audience"::text = 'OFFICE') THEN
      RAISE EXCEPTION 'agreed prices: price % is offered by an office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId" AND (s."companyId" IS NULL OR s."companyId" = NEW."companyId"))
       OR NOT "factory_style_offers_material"(NEW."tenantId", NEW."styleId", NEW."materialValueId", NEW."partyId") THEN
      RAISE EXCEPTION 'agreed prices: price % is for a product of its company that the customer may see, in a leather the product offers', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF NEW."companyId" IS DISTINCT FROM OLD."companyId" OR NEW."partyId" IS DISTINCT FROM OLD."partyId" OR NEW."year" IS DISTINCT FROM OLD."year"
       OR NEW."styleId" IS DISTINCT FROM OLD."styleId" OR NEW."materialValueId" IS DISTINCT FROM OLD."materialValueId" OR NEW."stepId" IS DISTINCT FROM OLD."stepId"
       OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") THEN
      RAISE EXCEPTION 'agreed prices: price % keeps its customer, year, product, leather, step and currency; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF partner THEN
      IF (to_jsonb(NEW) - said_yes) IS DISTINCT FROM (to_jsonb(OLD) - said_yes) OR OLD."state"::text <> 'OFFER' OR NEW."state"::text <> 'AGREED'
         OR NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."agreedById") THEN
        RAISE EXCEPTION 'agreed prices: the customer only says yes to an offer (price %), with its own person and time', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END IF;
    IF NEW."unitPrice" <> OLD."unitPrice"
       AND (NEW."offeredAt" <= OLD."offeredAt" OR (NEW."state"::text = 'AGREED' AND NEW."agreedAt" IS NOT DISTINCT FROM OLD."agreedAt")) THEN
      RAISE EXCEPTION 'agreed prices: a new price % is a new offer (a later offer time), agreed again only with a new time', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."agreedById" IS NOT NULL AND NEW."agreedById" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."agreedById" END)
     AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."agreedById"
                       AND (u."audience"::text = 'OFFICE' OR (u."audience"::text = 'PARTNER' AND u."partyId" = NEW."partyId"))) THEN
    RAISE EXCEPTION 'agreed prices: price % is agreed by a portal person of its customer or an office person', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "AgreedPrice_guard" AFTER INSERT OR UPDATE ON "AgreedPrice"
  FOR EACH ROW EXECUTE FUNCTION "factory_agreed_price_guard"();
CREATE TRIGGER "AgreedPrice_no_truncate" BEFORE TRUNCATE ON "AgreedPrice"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- AgreedPriceAsk (agreed-prices.prisma): the customer's ask for a price.
ALTER TABLE "AgreedPriceAsk" ADD CONSTRAINT "AgreedPriceAsk_value_check"
  CHECK ("year" >= 2000 AND "year" <= 2999 AND ("wish" IS NULL OR "wish" > 0)
         AND ("note" IS NULL OR (btrim("note") <> '' AND length("note") <= 1000))
         AND ("materialValueId" IS NULL OR "styleId" IS NOT NULL)
         AND ("state"::text = 'DONE') = ("answeredAt" IS NOT NULL)
         AND ("answeredAt" IS NULL) = ("answeredById" IS NULL));

--   INSERT    OPEN at version 1; asked by a portal person of the customer; when a leather is named, a product the customer may see
--             (not another customer's private label) that offers it (factory_style_offers_material). A product alone (or none,
--             with words) is the API's to check against the customer's catalogue.
--   UPDATE    an update that changes nothing passes; what was asked (customer, year, product, leather, step, wish, note, who, when)
--             and the creation never change; the version up by one (or kept); OPEN → DONE by the office, answered by an office
--             person (nothing else changes), or OPEN → WITHDRAWN by the customer (nothing else changes); then frozen.
--   DELETE    no grant.
CREATE FUNCTION "factory_agreed_price_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  answered CONSTANT text[] := ARRAY['state', 'answeredAt', 'answeredById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."state"::text <> 'OPEN' THEN
      RAISE EXCEPTION 'agreed prices: a new price ask is OPEN at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."askedById") THEN
      RAISE EXCEPTION 'agreed prices: price ask % is asked by a portal person of its customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."materialValueId" IS NOT NULL AND NOT "factory_style_offers_material"(NEW."tenantId", NEW."styleId", NEW."materialValueId", NEW."partyId") THEN
      RAISE EXCEPTION 'agreed prices: price ask % names a leather its product offers', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (to_jsonb(NEW) - answered) IS DISTINCT FROM (to_jsonb(OLD) - answered)
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version") OR OLD."state"::text <> 'OPEN' THEN
    RAISE EXCEPTION 'agreed prices: price ask % keeps what was asked; only an OPEN ask is answered or withdrawn, once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF partner THEN
    IF NEW."state"::text <> 'WITHDRAWN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL THEN
      RAISE EXCEPTION 'agreed prices: the customer only withdraws its price ask %', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."state"::text <> 'DONE'
     OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."answeredById" AND u."audience"::text = 'OFFICE') THEN
    RAISE EXCEPTION 'agreed prices: the factory answers price ask % (DONE, by an office person); only the customer withdraws it', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "AgreedPriceAsk_guard" AFTER INSERT OR UPDATE ON "AgreedPriceAsk"
  FOR EACH ROW EXECUTE FUNCTION "factory_agreed_price_ask_guard"();
CREATE TRIGGER "AgreedPriceAsk_no_truncate" BEFORE TRUNCATE ON "AgreedPriceAsk"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- =====================================================================================================================
-- SalesOrderLine.priceSource + agreedUnitPrice (sales.prisma): which price the line took, and the agreed one. Every existing
-- line passes (both new columns are null).
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_price_source_check"
  CHECK (("agreedUnitPrice" IS NULL OR "agreedUnitPrice" > 0)
         AND CASE "priceSource"::text
               WHEN 'AGREED' THEN "agreedUnitPrice" IS NOT NULL
               WHEN 'HAND' THEN true
               ELSE "agreedUnitPrice" IS NULL
             END);

-- =====================================================================================================================
-- PortalOrderRequestLine.materialValueId (portal-sales.prisma): the leather picked on a draft line. Every existing line passes
-- (the column is new and null). The line guard keeps it to a DRAFT request, as every other column.
CREATE FUNCTION "factory_portal_request_line_material_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."materialValueId" IS NULL
     OR (TG_OP = 'UPDATE' AND NEW."materialValueId" IS NOT DISTINCT FROM OLD."materialValueId" AND NEW."styleId" IS NOT DISTINCT FROM OLD."styleId") THEN
    RETURN NULL;
  END IF;
  IF NEW."styleId" IS NULL OR NOT "factory_style_offers_material"(NEW."tenantId", NEW."styleId", NEW."materialValueId", NEW."partyId") THEN
    RAISE EXCEPTION 'portal: request line % picks a leather its style offers (and names its style)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PortalOrderRequestLine_material" AFTER INSERT OR UPDATE OF "materialValueId", "styleId" ON "PortalOrderRequestLine"
  FOR EACH ROW EXECUTE FUNCTION "factory_portal_request_line_material_check"();
