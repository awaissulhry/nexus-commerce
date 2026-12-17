-- Written by hand (Prisma does not model triggers), after the generated 202612181300_baskets_track_schema and before the policy
-- migration. When the migrations are renumbered, keep this file as it is under its new timestamp.

-- S5 N26 (owner round 2026-12-17, session 5 plan.md § 2 N26, § 3, § 4; research-parts/3-history.md § 5 option B; the lead's
-- conditions of 2026-12-17: append-only, no UPDATE or DELETE for any role, a guard trigger, a take back is a new row naming the row
-- it ends, the floor inserts only, no money, no backfill). apps/factory-api production/history/track.ts writes every row in the
-- act's own transaction and checks all of this first; these rules are the last word, for every login, the owner included. The
-- refusals are check_violation (SQLSTATE 23514); their words name no customer and no person. The insert check is an AFTER trigger
-- (the policies speak first). It reads only what the role that fires it may read: the floor fires it (insert only on BasketTrack,
-- its own site), so it reads the work order and its steps (the floor's own site), never the history itself, an order or a customer;
-- a team act (the office and the system only) reads its order's customer.
--
-- NEW here:
--   BasketTrack (append-only)    triggers BasketTrack_append_only (BEFORE UPDATE OR DELETE), BasketTrack_no_truncate (BEFORE
--                                TRUNCATE), both factory_refuse_production_ledger_change, as BasketMove's
--                                (scripts/factory/check-append-only.mjs).
--   factory_basket_track_check   + trigger BasketTrack_check (AFTER INSERT): the act's shape (a team act names its order and team,
--                                never a work order, basket, step or person to or from; every other act names its work order; a
--                                basket only beside its work order), an employee only beside their worker, done by ONE (an office
--                                user or a floor worker, or nobody: the system), an end only on an act that ends something and
--                                never the row itself, a known source, words of 1 to 500 or none, the work order's company and
--                                customer, steps of that work order, a team act's order's customer.
-- USED FROM EARLIER WAVES, as it is: "factory_refuse_production_ledger_change" (…_production_guards). No earlier function redefined.

-- =====================================================================================================================
-- BasketTrack (baskets.prisma; S5 N26): append-only. A mistake, a take back, an undo: a NEW row (endsId names the one it ends).
CREATE TRIGGER "BasketTrack_append_only" BEFORE UPDATE OR DELETE ON "BasketTrack"
  FOR EACH ROW EXECUTE FUNCTION "factory_refuse_production_ledger_change"();
CREATE TRIGGER "BasketTrack_no_truncate" BEFORE TRUNCATE ON "BasketTrack"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_refuse_production_ledger_change"();

-- Who had which basket: one row per hand act.
--   INSERT    a team act (TEAM_GIVEN, TEAM_TAKEN_OFF) names its order and its team, and no work order, basket, step or person to or
--             from; every other act names its work order, and a basket only beside it (the reference holds the pair); an employee
--             only beside their worker (to, from, by); done by an office user OR a floor worker (or nobody: the system, a rule);
--             an end (endsId) only on an act that ends something (TAKEN_BACK, PASSED_ON, REMOVED, TAKEN_OVER, MOVE_UNDONE,
--             TEAM_TAKEN_OFF) and never the row itself (the reference keeps it a row of the same site); the source one of
--             DispatchAssignment, BasketMove, OrderTeam, OperationScan; words of 1 to 500 characters, not blank, or none; the
--             work order of the row's company and customer (the brand wall: a row is filed under the customer it is about), its
--             steps (from, to) steps of that work order; a team act's order of the row's customer.
CREATE FUNCTION "factory_basket_track_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  team_act CONSTANT boolean := NEW."act"::text IN ('TEAM_GIVEN', 'TEAM_TAKEN_OFF');
  order_company uuid;
  order_party uuid;
  work record;
BEGIN
  IF team_act THEN
    IF NEW."salesOrderId" IS NULL OR NEW."teamId" IS NULL OR NEW."workOrderId" IS NOT NULL OR NEW."bundleId" IS NOT NULL
       OR NEW."operationId" IS NOT NULL OR NEW."toOperationId" IS NOT NULL OR NEW."workerId" IS NOT NULL OR NEW."fromWorkerId" IS NOT NULL THEN
      RAISE EXCEPTION 'production: history row % of an order given to a team or taken off it names its order and its team, never a work order, a basket, a step or a person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."workOrderId" IS NULL THEN
    RAISE EXCEPTION 'production: history row % of a basket names its work order', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."employeeId" IS NOT NULL AND NEW."workerId" IS NULL)
     OR (NEW."fromEmployeeId" IS NOT NULL AND NEW."fromWorkerId" IS NULL)
     OR (NEW."byEmployeeId" IS NOT NULL AND NEW."byWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'production: history row % names an employee only beside their worker', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."byUserId" IS NOT NULL AND NEW."byWorkerId" IS NOT NULL THEN
    RAISE EXCEPTION 'production: history row % is done by one: an office user or a floor worker', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endsId" IS NOT NULL
     AND (NEW."endsId" = NEW."id" OR NEW."act"::text NOT IN ('TAKEN_BACK', 'PASSED_ON', 'REMOVED', 'TAKEN_OVER', 'MOVE_UNDONE', 'TEAM_TAKEN_OFF')) THEN
    RAISE EXCEPTION 'production: history row % ends an earlier row only when its act ends something (taken back, passed on, removed, taken over, a move undone, a team taken off)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sourceType" NOT IN ('DispatchAssignment', 'BasketMove', 'OrderTeam', 'OperationScan') THEN
    RAISE EXCEPTION 'production: history row % names its source: a dispatch assignment, a basket move, an order team or a scan', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reason" IS NOT NULL AND (btrim(NEW."reason") = '' OR length(NEW."reason") > 500) THEN
    RAISE EXCEPTION 'production: history row % has words of 1 to 500 characters, not blank, or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."workOrderId" IS NOT NULL THEN
    SELECT w."companyId" AS company, w."partyId" AS party INTO work
      FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF FOUND AND (work.company <> NEW."companyId" OR work.party IS DISTINCT FROM NEW."partyId") THEN
      RAISE EXCEPTION 'production: history row % is filed under its work order''s company and customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."operationId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "WorkOrderOperation" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."operationId" AND o."siteId" = NEW."siteId" AND o."workOrderId" = NEW."workOrderId"))
       OR (NEW."toOperationId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "WorkOrderOperation" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."toOperationId" AND o."siteId" = NEW."siteId" AND o."workOrderId" = NEW."workOrderId")) THEN
      RAISE EXCEPTION 'production: history row % names steps of its work order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF team_act THEN
    SELECT o."companyId", o."partyId" INTO order_company, order_party
      FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId";
    IF NOT FOUND OR order_party IS DISTINCT FROM NEW."partyId" THEN
      RAISE EXCEPTION 'production: history row % is filed under its order''s customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "BasketTrack_check" AFTER INSERT ON "BasketTrack"
  FOR EACH ROW EXECUTE FUNCTION "factory_basket_track_check"();
