-- Written by hand (Prisma does not model functions, triggers and partial indexes), after 202612231201_one_first_schema. When the migrations are
-- renumbered, keep this file as it is under its new timestamp, after the schema step that makes "FirstPiece".
--
-- FirstPiece ("Make one first"): one piece of an order, made before the rest.
--   INSERT    MAKING, unanswered, at version 1; of a line of its order; its work order makes exactly ONE piece, of that line and size; one
--             open piece for each order (FirstPiece_one_open)
--   UPDATE    what it is of never changes. MAKING -> SAID_YES | CHANGE (the answer: when and by whom) | TAKEN_BACK; an answer may be written
--             again or taken back (-> MAKING, unanswered); TAKEN_BACK is final. CHANGE says what in words
--   DELETE, TRUNCATE   refused for every login
CREATE FUNCTION "factory_first_piece_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  answered boolean;
  pieces bigint;
  others bigint;
  line_order uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: a first piece (%) is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  answered := NEW."state"::text IN ('SAID_YES', 'CHANGE');
  IF (NEW."answeredAt" IS NOT NULL) <> answered OR (NEW."answeredById" IS NOT NULL) <> answered THEN
    RAISE EXCEPTION 'production: first piece % names when and by whom its answer was written exactly when it has one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 500 OR NOT answered))
     OR (NEW."state"::text = 'CHANGE' AND NEW."note" IS NULL) THEN
    RAISE EXCEPTION 'production: first piece % has the customer''s words (1 to 500 characters) with an answer only, and a change says what', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state"::text <> 'MAKING' OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new first piece is MAKING, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Only what this login sees is judged: a line or a work order that is not there is the foreign keys' to refuse, another tenant's the
    -- row-level security's.
    SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
    IF FOUND AND line_order <> NEW."salesOrderId" THEN
      RAISE EXCEPTION 'production: first piece % is of a line of its order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(s."quantity"), 0), count(*) FILTER (WHERE s."salesOrderLineId" IS DISTINCT FROM NEW."salesOrderLineId" OR s."size" <> NEW."size")
      INTO pieces, others
      FROM "WorkOrderSize" s WHERE s."tenantId" = NEW."tenantId" AND s."workOrderId" = NEW."workOrderId";
    IF (pieces <> 1 OR others <> 0) AND EXISTS (SELECT 1 FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId") THEN
      RAISE EXCEPTION 'production: the work order of first piece % makes exactly one piece, of its line and size', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- The tenant is not named here: the row-level security refuses a row that leaves its tenant.
  IF (NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."size", NEW."siteId", NEW."workOrderId", NEW."createdAt", NEW."createdById")
     IS DISTINCT FROM
     (OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."size", OLD."siteId", OLD."workOrderId", OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'production: what first piece % is of never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."state"::text = 'TAKEN_BACK' THEN
    RAISE EXCEPTION 'production: first piece % was taken back; it is final', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state"::text = 'TAKEN_BACK' AND OLD."state"::text <> 'MAKING' THEN
    RAISE EXCEPTION 'production: first piece % has an answer: take the answer back first', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "FirstPiece_guard" BEFORE INSERT OR UPDATE OR DELETE ON "FirstPiece"
  FOR EACH ROW EXECUTE FUNCTION "factory_first_piece_guard"();
CREATE TRIGGER "FirstPiece_no_truncate" BEFORE TRUNCATE ON "FirstPiece"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_order_workflow_refuse_truncate"();
CREATE UNIQUE INDEX "FirstPiece_one_open" ON "FirstPiece" ("tenantId", "salesOrderId") WHERE "state" <> 'TAKEN_BACK';
