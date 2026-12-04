-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-s4-eb — flow E's change order stops (and E23 for owr-s4-ec) become warnings passed with a reason (BLOCKS.md E10, E13, E23;
-- plan-S4-overrides.md E-b, the lead's pick A 2026-12-04; the Owner: "in manufacturing, everything should be able to be overridden";
-- four eyes stay). Built on the override kit (202612031600_platform_overrides_guards): a business check asks
-- "factory_override_allows"('<CODE>'), true only inside a transaction whose command passed that code with a reason (apps/factory-api
-- platform/overrides passChecks); always nested, so it is asked only when the stop applies. Three trigger functions redefined whole
-- from their latest body (their triggers unchanged):
--
--   factory_change_order_guard     E10 CHANGE_ORDER_NOT_APPROVED: DRAFT / SUBMITTED → RELEASED (submitted / decided times stay
--                                  null); E13 DRAFT_UNDER_CHANGE_ORDER: SUBMITTED / APPROVED → DRAFT, its submitted and decided
--                                  times cleared. Every other move, the author, the lines and the times stay as they were.
--   factory_change_approval_guard  E13 DRAFT_UNDER_CHANGE_ORDER: a decision cleared back to undecided while its order is DRAFT
--                                  (nothing else of it changes); the approver is never the author, no decided approval is deleted.
--   factory_sales_order_line_route_guard  (from 202611281101_product_routes_guards; for owr-s4-ec, the same token turn) E23
--                                  ROUTE_AFTER_PRINT: an order line's route added, changed or taken out after the order's first
--                                  print (production.print.start; then "Print again"). Everything else of it stays.

CREATE OR REPLACE FUNCTION "factory_change_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'version', 'updatedAt'];
  moves CONSTANT text[] := ARRAY['tenantId', 'status', 'priority', 'submittedAt', 'decidedAt', 'releasedAt', 'releasedById', 'cancelledAt',
    'cancelReason', 'version', 'updatedAt'];
  style_company uuid;
  from_state text;
  from_number integer;
  to_state text;
  to_number integer;
  named integer;
  approved integer;
  waiting integer;
  rejected integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'changes: change order % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."styleId", NEW."authorId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."styleId", OLD."authorId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'changes: the company, style, author and creation of change order % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('SUBMITTED', 'CANCELLED'))
                OR (OLD."status" = 'SUBMITTED' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED'))
                OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('RELEASED', 'CANCELLED'))) THEN
      -- owr-s4-eb E10 "Release now" (not approved) and E13 "Send back to draft", each only with its override.
      IF NOT ((OLD."status" IN ('DRAFT', 'SUBMITTED') AND NEW."status" = 'RELEASED' AND "factory_override_allows"('CHANGE_ORDER_NOT_APPROVED'))
              OR (OLD."status" IN ('SUBMITTED', 'APPROVED') AND NEW."status" = 'DRAFT' AND "factory_override_allows"('DRAFT_UNDER_CHANGE_ORDER'))) THEN
        RAISE EXCEPTION 'changes: change order % cannot move from % to %', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF OLD."status" IN ('REJECTED', 'RELEASED', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'changes: change order % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' AND (to_jsonb(NEW) - moves) IS DISTINCT FROM (to_jsonb(OLD) - moves) THEN
      RAISE EXCEPTION 'changes: change order % is %; only its status, the times of its moves and its priority change (what it changes was fixed when it was submitted)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."submittedAt" IS NOT NULL AND NEW."submittedAt" IS DISTINCT FROM OLD."submittedAt")
       OR (OLD."decidedAt" IS NOT NULL AND NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt")
       OR (OLD."releasedAt" IS NOT NULL AND (NEW."releasedAt", NEW."releasedById") IS DISTINCT FROM (OLD."releasedAt", OLD."releasedById")) THEN
      -- owr-s4-eb E13: sent back to draft, its submitted and decided times are cleared (the act's audit row keeps them).
      IF NOT (OLD."status" IN ('SUBMITTED', 'APPROVED') AND NEW."status" = 'DRAFT' AND NEW."submittedAt" IS NULL AND NEW."decidedAt" IS NULL
              AND (NEW."releasedAt", NEW."releasedById") IS NOT DISTINCT FROM (OLD."releasedAt", OLD."releasedById")
              AND "factory_override_allows"('DRAFT_UNDER_CHANGE_ORDER')) THEN
        RAISE EXCEPTION 'changes: the times of change order % are written once', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF NEW."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'changes: a new change order is DRAFT, not % (order %)', NEW."status", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT "factory_changes_words_ok"(NEW."title", 200, false) OR NOT "factory_changes_words_ok"(NEW."reason", 4000, true)
     OR NOT "factory_changes_words_ok"(NEW."description", 10000, true) OR NOT "factory_changes_words_ok"(NEW."cancelReason", 1000, true) THEN
    RAISE EXCEPTION 'changes: change order % says what changes (up to 200 characters) and why (up to 4000), a description up to 10 000 and a cancel reason up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-s4-eb E10: RELEASED without a submit or a decision is a release "now" with a reason (or such a row kept as it is).
  IF NEW."status" = 'RELEASED' AND (NEW."submittedAt" IS NULL OR NEW."decidedAt" IS NULL) THEN
    IF NOT ((TG_OP = 'UPDATE' AND OLD."status" = 'RELEASED') OR "factory_override_allows"('CHANGE_ORDER_NOT_APPROVED')) THEN
      RAISE EXCEPTION 'changes: change order % is RELEASED once submitted and decided (or released now with a reason)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."effect" = 'DATE') <> (NEW."effectiveDate" IS NOT NULL) THEN
    RAISE EXCEPTION 'changes: change order % takes effect on a day exactly when its effect is DATE', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DRAFT' AND NEW."submittedAt" IS NOT NULL)
     OR (NEW."status" IN ('SUBMITTED', 'APPROVED', 'REJECTED') AND NEW."submittedAt" IS NULL)
     OR (NEW."status" IN ('DRAFT', 'SUBMITTED') AND NEW."decidedAt" IS NOT NULL)
     OR (NEW."status" IN ('APPROVED', 'REJECTED') AND NEW."decidedAt" IS NULL)
     OR (NEW."status" = 'RELEASED') <> (NEW."releasedAt" IS NOT NULL)
     OR (NEW."releasedAt" IS NULL) <> (NEW."releasedById" IS NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelReason" IS NOT NULL)
     OR NEW."decidedAt" < NEW."submittedAt" OR NEW."releasedAt" < NEW."decidedAt" THEN
    RAISE EXCEPTION 'changes: change order % is % with the wrong times: submitted from SUBMITTED on, decided when APPROVED or REJECTED (kept when RELEASED), released with who released it exactly when RELEASED, cancelled with why exactly when CANCELLED, in that order', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT s."companyId" INTO style_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND style_company IS NOT NULL AND style_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'changes: change order % changes a style of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."fromRevisionId" IS DISTINCT FROM OLD."fromRevisionId" OR NEW."toRevisionId" IS DISTINCT FROM OLD."toRevisionId" THEN
    SELECT r."status"::text, r."revision" INTO from_state, from_number
      FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."fromRevisionId";
    IF FOUND AND from_state <> 'RELEASED' THEN
      RAISE EXCEPTION 'changes: change order % changes the style''s RELEASED revision (revision % is %)', NEW."id", from_number, from_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."toRevisionId" IS NOT NULL THEN
      SELECT r."status"::text, r."revision" INTO to_state, to_number
        FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."toRevisionId";
      IF FOUND AND (to_state <> 'DRAFT' OR to_number <= from_number) THEN
        RAISE EXCEPTION 'changes: change order % proposes a DRAFT revision of the style after the one it changes (revision % is %)', NEW."id", to_number, to_state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW."status" <> OLD."status" THEN
    IF NEW."status" IN ('SUBMITTED', 'RELEASED') THEN
      IF NEW."toRevisionId" IS NULL THEN
        RAISE EXCEPTION 'changes: change order % is submitted with the DRAFT revision that holds the change', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."status"::text INTO to_state FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."toRevisionId" FOR SHARE;
      IF FOUND AND to_state <> (CASE NEW."status" WHEN 'SUBMITTED' THEN 'DRAFT' ELSE 'RELEASED' END) THEN
        RAISE EXCEPTION 'changes: change order % is % with its new revision %, not %', NEW."id", NEW."status",
          (CASE NEW."status" WHEN 'SUBMITTED' THEN 'still DRAFT' ELSE 'RELEASED' END), to_state
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."status" IN ('APPROVED', 'REJECTED') THEN
      SELECT count(*),
             count(*) FILTER (WHERE a."required" AND a."decision" = 'APPROVED'),
             count(*) FILTER (WHERE a."required" AND a."decision" IS NULL),
             count(*) FILTER (WHERE a."decision" = 'REJECTED')
        INTO named, approved, waiting, rejected
        FROM "ChangeApproval" a WHERE a."tenantId" = NEW."tenantId" AND a."changeOrderId" = NEW."id";
      IF NEW."status" = 'APPROVED' AND (approved = 0 OR waiting > 0 OR rejected > 0) THEN
        RAISE EXCEPTION 'changes: change order % is approved once a required approval is APPROVED, none required waits and none is REJECTED (% named, % approved, % waiting, % rejected)', NEW."id", named, approved, waiting, rejected
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status" = 'REJECTED' AND rejected = 0 THEN
        RAISE EXCEPTION 'changes: change order % is rejected only by an approver''s rejection', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_change_approval_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'version', 'updatedAt'];
  change_order record;
  seen boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  SELECT o."status"::text AS status, o."authorId" INTO change_order
    FROM "ChangeOrder" o
   WHERE o."tenantId" = coalesce(NEW."tenantId", OLD."tenantId") AND o."id" = coalesce(NEW."changeOrderId", OLD."changeOrderId") FOR SHARE;
  seen := FOUND;
  IF TG_OP = 'DELETE' THEN
    IF OLD."decision" IS NOT NULL OR (seen AND change_order.status NOT IN ('DRAFT', 'SUBMITTED')) THEN
      RAISE EXCEPTION 'changes: approval % is removed only undecided, while its change order is DRAFT or SUBMITTED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."decision" IS NOT NULL OR (seen AND change_order.status NOT IN ('DRAFT', 'SUBMITTED')) THEN
      RAISE EXCEPTION 'changes: an approver is named undecided, while the change order is DRAFT or SUBMITTED (approval %)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."id", NEW."changeOrderId", NEW."stage", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."changeOrderId", OLD."stage", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'changes: the change order, stage and creation of approval % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."decision" IS NOT NULL AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      -- owr-s4-eb E13: "Send back to draft" clears a decision (its order DRAFT again; the act's audit row keeps who, what, when, why).
      IF NOT (NEW."decision" IS NULL AND NEW."decidedAt" IS NULL AND NEW."reason" IS NULL AND seen AND change_order.status = 'DRAFT'
              AND (to_jsonb(NEW) - kept - ARRAY['decision', 'decidedAt', 'reason']) IS NOT DISTINCT FROM (to_jsonb(OLD) - kept - ARRAY['decision', 'decidedAt', 'reason'])
              AND "factory_override_allows"('DRAFT_UNDER_CHANGE_ORDER')) THEN
        RAISE EXCEPTION 'changes: approval % is decided; the decision is written once', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF seen AND OLD."decision" IS NULL AND NEW."decision" IS NOT NULL AND change_order.status <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'changes: approval % is decided while its change order is SUBMITTED (it is %)', OLD."id", change_order.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF seen AND NEW."decision" IS NULL AND change_order.status NOT IN ('DRAFT', 'SUBMITTED') THEN
      RAISE EXCEPTION 'changes: approval % changes only while its change order is DRAFT or SUBMITTED (it is %)', OLD."id", change_order.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."stage" < 1 THEN
    RAISE EXCEPTION 'changes: approval % is of stage 1 or later', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."decision" IS NULL) <> (NEW."decidedAt" IS NULL)
     OR (NEW."decision" IS NULL AND NEW."reason" IS NOT NULL)
     OR (NEW."decision" = 'REJECTED' AND NEW."reason" IS NULL)
     OR NOT "factory_changes_words_ok"(NEW."reason", 2000, true) THEN
    RAISE EXCEPTION 'changes: approval % is decided with its time, and a rejection says why (up to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF seen AND NEW."approverId" = change_order."authorId" THEN
    RAISE EXCEPTION 'changes: the approver of change order % is never its author (approval %)', NEW."changeOrderId", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_line_route_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  set_route boolean := true;
  set_steps boolean := true;
  line_seen boolean;
  line_order uuid;
  line_style uuid;
  line_revision uuid;
  route_seen boolean;
  route_style uuid;
  route_revision uuid;
  route_party uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."salesOrderLineId") THEN
      RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = OLD."tenantId" AND p."salesOrderId" = OLD."salesOrderId" AND p."kind" = 'FIRST') THEN
      -- owr-s4-ec E23: changed after the print with a reason (then "Print again").
      IF NOT "factory_override_allows"('ROUTE_AFTER_PRINT') THEN
        RAISE EXCEPTION 'sales: the route of an order line is fixed once the order''s work papers are printed (Print and start the work)'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
  END IF;
  PERFORM 1 FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId" FOR SHARE;
  IF EXISTS (SELECT 1 FROM "OrderPrint" p WHERE p."tenantId" = NEW."tenantId" AND p."salesOrderId" = NEW."salesOrderId" AND p."kind" = 'FIRST') THEN
    -- owr-s4-ec E23: changed after the print with a reason (then "Print again").
    IF NOT "factory_override_allows"('ROUTE_AFTER_PRINT') THEN
      RAISE EXCEPTION 'sales: the route of an order line is fixed once the order''s work papers are printed (Print and start the work)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 THEN
      RAISE EXCEPTION 'sales: a new route of an order line is at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'sales: the order, line and creation of an order line''s route never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'sales: the version of an order line''s route goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
    set_route := NEW."styleRouteId" IS DISTINCT FROM OLD."styleRouteId";
    set_steps := NEW."exceptionSteps"::jsonb IS DISTINCT FROM OLD."exceptionSteps"::jsonb;
  END IF;

  SELECT true, l."orderId", l."styleId", l."styleRevisionId" INTO line_seen, line_order, line_style, line_revision
    FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
  IF TG_OP = 'INSERT' AND line_seen AND line_order <> NEW."salesOrderId" THEN
    RAISE EXCEPTION 'sales: a route is kept for a line of its own order'
      USING ERRCODE = 'check_violation';
  END IF;

  IF (NEW."styleRouteId" IS NULL) <> (NEW."pickedAt" IS NULL) OR (NEW."pickedById" IS NOT NULL AND NEW."pickedAt" IS NULL) THEN
    RAISE EXCEPTION 'sales: a route picked on an order line carries when it was picked (and by whom), and only a picked one'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."exceptionSteps" IS NULL) <> (NEW."exceptionReason" IS NULL) OR (NEW."exceptionSteps" IS NULL) <> (NEW."exceptionAt" IS NULL)
     OR (NEW."exceptionById" IS NOT NULL AND NEW."exceptionSteps" IS NULL) THEN
    RAISE EXCEPTION 'sales: "Only this order" comes with its steps, why and when (and by whom), all together or none'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."exceptionReason", 500, true) THEN
    RAISE EXCEPTION 'sales: why an order line takes its own route is said in 1 to 500 characters, not blank'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."exceptionSteps" IS NOT NULL AND set_steps THEN
    -- One test after the other (a list first, then each step by the helper): SQL does not promise the order of an OR, and a
    -- list function on a scalar raises.
    IF jsonb_typeof(NEW."exceptionSteps"::jsonb) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are a list of 1 to 50 steps, each { departmentId, minutes } with 0 to 10000 minutes or none'
        USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(NEW."exceptionSteps"::jsonb) NOT BETWEEN 1 AND 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."exceptionSteps"::jsonb) AS e(step) WHERE NOT "factory_product_routes_step_ok"(e.step)) THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are a list of 1 to 50 steps, each { departmentId, minutes } with 0 to 10000 minutes or none'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."exceptionSteps"::jsonb) AS e(step)
                 LEFT JOIN "Department" d ON d."tenantId" = NEW."tenantId" AND d."id" = (e.step ->> 'departmentId')::uuid
                WHERE d."id" IS NULL OR (d."companyId" IS NOT NULL AND d."companyId" <> NEW."companyId")) THEN
      RAISE EXCEPTION 'sales: the steps of "Only this order" are departments of the order''s company or of the whole factory'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."styleRouteId" IS NOT NULL AND set_route THEN
    SELECT true, r."styleId", r."revisionId", r."partyId" INTO route_seen, route_style, route_revision, route_party
      FROM "StyleRoute" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."styleRouteId";
    IF route_seen AND line_seen THEN
      IF route_style <> line_style
         OR (line_revision IS NOT NULL AND route_revision <> line_revision)
         OR (line_revision IS NULL AND NOT EXISTS (SELECT 1 FROM "StyleRevision" v
                                                    WHERE v."tenantId" = NEW."tenantId" AND v."id" = route_revision AND v."status" = 'RELEASED')) THEN
        RAISE EXCEPTION 'sales: an order line picks a route of its own product and revision (the released revision when the line names none)'
          USING ERRCODE = 'check_violation';
      END IF;
      IF route_party IS NOT NULL AND route_party <> NEW."partyId" THEN
        RAISE EXCEPTION 'sales: an order line picks a model route or a route of its own customer, never another customer''s'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;
