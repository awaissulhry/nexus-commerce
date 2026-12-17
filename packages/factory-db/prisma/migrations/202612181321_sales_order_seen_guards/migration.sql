-- Written by hand (Prisma does not model checks, triggers or data), after the generated 202612181320_sales_order_seen_schema and
-- before the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- N15 "Not read" (owner round 2026-12-17, Session 3 PR 2; the Owner's words: "what I have not read is bold, for me"). ADDITIVE: the
-- new table's own rules, the erasure's trigger and ONE fill of a new column; no earlier function is redefined.
--
--   OrderSeen      one person's mark on one record: an order or a request, exactly one (the CHECK OrderSeen_one_record); one mark per
--                  person and record (the two unique keys). Its record, company, customer, person and door never change. The person is
--                  an office user (portal false) or a portal user of the record's OWN customer (portal true; the reference holds the
--                  customer to the record), never a floor worker (they are no user, and the floor has no grant: Statuto dei Lavoratori
--                  art. 4). The company is the record's. Opened, and marked not read, at a time not in the future. A session that
--                  cannot see the person is refused, not skipped: a portal session naming someone else's person gets a refusal.
--                  No audit row and no order-log line: a personal mark, as ThreadRead.
--   ErasureRecord  the erasure of a person (a User, anonymised or deleted) removes their marks in the same transaction, as their read
--                  marks of conversations (…_threads_reads_th_guards).
--   SalesSettings  ordersUnreadSince = the moment this migration runs, on every row there is, so no old order turns bold. A tenant with
--                  no settings yet gets its tenant-wide row with the rules it already works with (factory-domain sales/quotes/rules
--                  QUOTE_RULE_DEFAULTS: floor 20 %, discount 15 %, 30 days, deposit 30 %): nothing else changes for it.
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no customer; the checks are AFTER triggers (the
-- policies speak first). USED AS IT IS: "factory_recall_not_future" (…_recall_claims_w2b_guards).

ALTER TABLE "OrderSeen" ADD CONSTRAINT "OrderSeen_one_record" CHECK (num_nonnulls("salesOrderId", "requestId") = 1);

CREATE FUNCTION "factory_order_seen_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  user_audience text;
  user_party uuid;
  record_company uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."tenantId", NEW."companyId", NEW."partyId", NEW."personId", NEW."portal", NEW."salesOrderId", NEW."requestId", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."tenantId", OLD."companyId", OLD."partyId", OLD."personId", OLD."portal", OLD."salesOrderId", OLD."requestId", OLD."createdAt") THEN
      RAISE EXCEPTION 'sales: the record and person of the seen mark % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT u."audience"::text, u."partyId" INTO user_audience, user_party FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."personId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'sales: the seen mark % names a person who is not one of this session''s people', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT ((user_audience = 'OFFICE' AND NOT NEW."portal") OR (user_audience = 'PARTNER' AND NEW."portal" AND user_party IS NOT DISTINCT FROM NEW."partyId")) THEN
      RAISE EXCEPTION 'sales: the seen mark % is an office person''s, or a portal person''s on a record of their own company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."requestId" IS NOT NULL THEN
      SELECT r."companyId" INTO record_company FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."requestId";
      IF record_company IS DISTINCT FROM NEW."companyId" THEN
        RAISE EXCEPTION 'sales: the seen mark % carries the company of its record', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NOT "factory_recall_not_future"(NEW."seenAt") OR NOT "factory_recall_not_future"(NEW."markedUnreadAt") THEN
    RAISE EXCEPTION 'sales: the seen mark % is of a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderSeen_guard" AFTER INSERT OR UPDATE ON "OrderSeen"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_seen_guard"();

-- ErasureRecord: a person erased takes their marks with them.
CREATE FUNCTION "factory_order_seen_erased"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "OrderSeen" s WHERE s."tenantId" = NEW."tenantId" AND s."personId" = NEW."recordId";
  RETURN NULL;
END
$$;

CREATE TRIGGER "ErasureRecord_order_seen" AFTER INSERT ON "ErasureRecord"
  FOR EACH ROW WHEN (NEW."recordType" = 'User' AND NEW."method" <> 'KEPT')
  EXECUTE FUNCTION "factory_order_seen_erased"();

-- "Not read" counts from now on (one fill; running it again changes nothing).
UPDATE "SalesSettings" SET "ordersUnreadSince" = now() WHERE "ordersUnreadSince" IS NULL;

INSERT INTO "SalesSettings" ("id", "tenantId", "companyId", "marginFloorPct", "discountLimitPct", "defaultValidityDays", "defaultDepositPct", "ordersUnreadSince", "version", "createdAt", "updatedAt")
SELECT t."id", t."id", NULL, 20, 15, 30, 30, now(), 1, now(), now()
  FROM "Tenant" t
 WHERE NOT EXISTS (SELECT 1 FROM "SalesSettings" s WHERE s."tenantId" = t."id")
ON CONFLICT ("id") DO NOTHING;
