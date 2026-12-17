-- Written by hand (Prisma does not model triggers or partial indexes), after the generated
-- 202612181120_sales_order_step_set_schema and before the policy migration. When the migrations are renumbered, keep this file as
-- it is under its new timestamp (between the two).
--
-- N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; decisions D1, D4; the Owner's words: "the office moves an order from
-- any step to any step, one or many orders, with a reason, Undo and full history"). ADDITIVE: the new table's own rules and ONE new
-- trigger on SalesOrder; no earlier function is redefined and no row is moved (the table is new and empty).
--
--   SalesOrderStepSet   the step SHOWN on an order, set by an office person beside the facts. SalesOrder.status stays the facts'
--                       step and is never written by it (so no stock, work order, basket, shipment, DDT, invoice, payment, mail or
--                       milestone moves). One row per move, NEVER deleted, never truncated.
--                       At the insert: the step is CONFIRMED, IN_PRODUCTION, READY, SHIPPED or DELIVERED and is not the order's
--                       real step; the order is not Closed, Cancelled or waiting for a yes (their own acts decide those); the
--                       facts' step at the set (factStatusAtSet) is the order's status of that moment; a reason of 3 to 500
--                       characters; nothing ended yet; the setter an active office person of the tenant.
--                       After it: append-only — only the three end fields change, ONCE (endedAt, endedHow, endedById: all set
--                       together); FACTS has no person, UNDONE and REPLACED name an office person; FACTS only once the order's
--                       real step is no longer the one of the set.
--                       At most ONE standing row (endedAt null) per order: the partial unique SalesOrderStepSet_one_standing.
--   SalesOrder          SalesOrder_step_set_ends (AFTER UPDATE OF "status", only when it really changed): the facts moved, so the
--                       standing hand step ends (endedHow FACTS), in the status writer's own transaction and office scope. None of
--                       the writers of the status changes (the accept, the yes, the work order, quality, shipments, close lines,
--                       close, cancel, credit).
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.

CREATE UNIQUE INDEX "SalesOrderStepSet_one_standing" ON "SalesOrderStepSet" ("tenantId", "orderId") WHERE "endedAt" IS NULL;

CREATE FUNCTION "factory_sales_order_step_set_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_status text;
  user_audience text;
  user_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sales: the step set by hand % is part of the order''s history and is never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."step"::text NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED') THEN
      RAISE EXCEPTION 'sales: a step set by hand is Confirmed, In production, Ready, Shipped or Delivered, not %', NEW."step"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."endedAt" IS NOT NULL OR NEW."endedHow" IS NOT NULL OR NEW."endedById" IS NOT NULL THEN
      RAISE EXCEPTION 'sales: the step set by hand % starts standing (no end yet)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF btrim(NEW."reason") = '' OR char_length(btrim(NEW."reason")) < 3 OR char_length(NEW."reason") > 500 THEN
      RAISE EXCEPTION 'sales: the reason of the step set by hand % is 3 to 500 characters', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId";
    IF order_status IN ('CLOSED', 'CANCELLED', 'PENDING_APPROVAL') THEN
      RAISE EXCEPTION 'sales: a closed or cancelled order, or one waiting for a yes, takes no step by hand (%)', order_status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."factStatusAtSet"::text IS DISTINCT FROM order_status THEN
      RAISE EXCEPTION 'sales: the step set by hand % keeps the order''s real step of the moment (%), not %', NEW."id", order_status, NEW."factStatusAtSet"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."step"::text = order_status THEN
      RAISE EXCEPTION 'sales: the order already is % by its facts: no step by hand is needed', order_status
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."setById";
    IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'sales: a step is set by hand by an active office person'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE: append-only, but for the end, set once.
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."id", NEW."tenantId", NEW."companyId", NEW."partyId", NEW."orderId", NEW."step", NEW."factStatusAtSet", NEW."reason", NEW."showCustomer", NEW."groupId", NEW."setById", NEW."setAt")
     IS DISTINCT FROM (OLD."id", OLD."tenantId", OLD."companyId", OLD."partyId", OLD."orderId", OLD."step", OLD."factStatusAtSet", OLD."reason", OLD."showCustomer", OLD."groupId", OLD."setById", OLD."setAt") THEN
    RAISE EXCEPTION 'sales: the step set by hand % never changes; a new move is a new row', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'sales: the step set by hand % has ended already; its end never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endedAt" IS NULL OR NEW."endedHow" IS NULL THEN
    RAISE EXCEPTION 'sales: the step set by hand % ends with when and how, together', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endedAt" < OLD."setAt" THEN
    RAISE EXCEPTION 'sales: the step set by hand % cannot end before it was set', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."endedHow" = 'FACTS') <> (NEW."endedById" IS NULL) THEN
    RAISE EXCEPTION 'sales: the facts end a step set by hand with no person; an Undo or a new move names the office person (%)', NEW."endedHow"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endedHow" = 'FACTS' THEN
    SELECT o."status"::text INTO order_status FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."orderId";
    IF order_status IS NOT DISTINCT FROM NEW."factStatusAtSet"::text THEN
      RAISE EXCEPTION 'sales: the facts end the step set by hand % only once the order''s real step moved (still %)', OLD."id", order_status
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT u."audience"::text INTO user_audience FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."endedById";
    IF FOUND AND user_audience <> 'OFFICE' THEN
      RAISE EXCEPTION 'sales: a step set by hand is undone or replaced by an office person'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "SalesOrderStepSet_guard" AFTER INSERT OR UPDATE OR DELETE ON "SalesOrderStepSet"
  FOR EACH ROW EXECUTE FUNCTION "factory_sales_order_step_set_guard"();

CREATE FUNCTION "factory_sales_order_step_set_no_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'sales: the steps set by hand are the orders'' history and are never truncated'
    USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "SalesOrderStepSet_no_truncate" BEFORE TRUNCATE ON "SalesOrderStepSet"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_sales_order_step_set_no_truncate"();

-- The facts moved: the standing hand step of the order ends by itself (FACTS), so no writer of the status changes.
CREATE FUNCTION "factory_sales_order_step_set_ends"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "SalesOrderStepSet"
     SET "endedAt" = greatest(now(), "setAt"), "endedHow" = 'FACTS', "endedById" = NULL
   WHERE "tenantId" = NEW."tenantId" AND "orderId" = NEW."id" AND "endedAt" IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER "SalesOrder_step_set_ends" AFTER UPDATE OF "status" ON "SalesOrder"
  FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status") EXECUTE FUNCTION "factory_sales_order_step_set_ends"();
