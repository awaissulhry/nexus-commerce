-- "It is ours": goods that came without a purchase order may be kept without one (a new factory's first truck has no order to name).
-- Who may decide on them (inventory.unplanned.decide, asked by the API) puts them in stock; the audit row says who did.
--
--   factory_goods_receipt_unplanned_check   as in 202611011003_warehouse_depth_w2b_guards, but for one rule: a receipt without an order is
--                                           refused as POSTED only for a floor or partner session, whatever its kind but a customer's own
--                                           goods (they have no order; the office's own ones are STANDARD receipts). No table, column, grant or policy
--                                           changes.
CREATE OR REPLACE FUNCTION "factory_goods_receipt_unplanned_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  place_status text;
  place_kind text;
  task_type text;
  task_record uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."kind" <> OLD."kind" THEN
    RAISE EXCEPTION 'inventory: goods receipt % is %; its kind never changes', OLD."id", OLD."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'UNPLANNED') <> (NEW."holdingLocationId" IS NOT NULL) THEN
    RAISE EXCEPTION 'inventory: goods receipt % names the place its goods wait in exactly when it is UNPLANNED (goods nobody ordered)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."buyerTaskId" IS NOT NULL AND NEW."kind" <> 'UNPLANNED' THEN
    RAISE EXCEPTION 'inventory: goods receipt % is %; only goods nobody ordered wait for a buyer''s task', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."kind" = 'UNPLANNED' AND NEW."purchaseOrderId" IS NOT NULL THEN
    RAISE EXCEPTION 'inventory: goods receipt % holds goods nobody ordered: it is made without a purchase order (a buyer names one later)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Kept without an order: the office's decision alone; for a floor or partner session the rule stands as it was.
  IF current_user IN ('factory_floor_runtime', 'factory_partner_runtime') AND NEW."kind" <> 'CUSTOMER_SUPPLIED' AND NEW."status" = 'POSTED' AND (TG_OP = 'INSERT' OR OLD."status" <> 'POSTED') AND NEW."purchaseOrderId" IS NULL THEN
    RAISE EXCEPTION 'inventory: goods receipt % has no purchase order; goods nobody ordered are posted once a purchase order names them or the office keeps them (nothing of it is used until then)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."buyerTaskId" IS NOT NULL AND NEW."buyerTaskId" IS DISTINCT FROM OLD."buyerTaskId" THEN
    RAISE EXCEPTION 'inventory: the buyer''s task of goods receipt % is named once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."holdingLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."holdingLocationId" IS DISTINCT FROM OLD."holdingLocationId") THEN
    SELECT l."status"::text, l."kind"::text INTO place_status, place_kind
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."holdingLocationId";
    IF FOUND AND (place_status = 'ARCHIVED' OR place_kind IN ('SUBCONTRACTOR', 'CUSTOMER', 'TRANSIT')) THEN
      RAISE EXCEPTION 'inventory: goods without a purchase order wait in a place of the site that is not archived and not a workshop''s, a customer''s or a transit place (receipt %)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."buyerTaskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."buyerTaskId" IS DISTINCT FROM OLD."buyerTaskId") THEN
    IF current_user = 'factory_floor_runtime' THEN
      RAISE EXCEPTION 'inventory: the buyer''s task of goods receipt % is named by the office', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT t."recordType", t."recordId" INTO task_type, task_record FROM "Task" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."buyerTaskId";
    IF FOUND AND (task_type IS DISTINCT FROM 'GoodsReceipt' OR task_record IS DISTINCT FROM NEW."id") THEN
      RAISE EXCEPTION 'inventory: the buyer''s task of goods receipt % is a task on that receipt', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
