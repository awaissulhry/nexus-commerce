-- Who packs a RESTRICTED order is named by the leader of its team, for the day (apps/factory-api production/dispatch/assignments.ts packingStepOf). Its work
-- order is often COMPLETED by then, and a give was refused on one that is not released. The guard of DispatchAssignment lets such a give through when it names
-- baskets and a person, at no station; every other rule of it is as it was (202610316301_floor_work_w2b_guards). No table, no column, no right changes.
CREATE OR REPLACE FUNCTION "factory_dispatch_assignment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  station record;
  worker_state text;
  order_state text;
  found_bundles integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'floor work: the creation of dispatch line % never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stationId" IS NULL AND NEW."workOrderOperationId" IS NULL)
     OR (NEW."workerId" IS NULL AND (NEW."stationId" IS NULL OR NEW."workOrderOperationId" IS NULL))
     OR (NEW."workOrderId" IS NULL) <> (NEW."workOrderOperationId" IS NULL)
     OR (cardinality(NEW."bundleIds") > 0 AND NEW."workOrderOperationId" IS NULL)
     OR NEW."sequence" < 1
     OR (NEW."overrideById" IS NULL) <> (btrim(coalesce(NEW."overrideReason", '')) = '') THEN
    RAISE EXCEPTION 'floor work: dispatch line % names a station or an operation (with its work order), an operator or an operation queued at a station, bundles only with an operation, a lane order from 1, and an override with its reason and who', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."stationId" IS DISTINCT FROM OLD."stationId" OR NEW."lineId" IS DISTINCT FROM OLD."lineId") THEN
    SELECT s."status"::text AS status, s."lineId" INTO station FROM "Station" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."stationId";
    IF FOUND AND (station.status <> 'ACTIVE' OR (NEW."lineId" IS NOT NULL AND station."lineId" IS DISTINCT FROM NEW."lineId")) THEN
      RAISE EXCEPTION 'floor work: dispatch line % names an ACTIVE station, of its line when both are named', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."workerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."workerId" IS DISTINCT FROM OLD."workerId") THEN
    SELECT w."status"::text INTO worker_state FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workerId";
    IF FOUND AND worker_state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'floor work: worker % is %; no work is dispatched to them', NEW."workerId", worker_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR (NEW."workerId", NEW."employeeId") IS DISTINCT FROM (OLD."workerId", OLD."employeeId") THEN
    PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'dispatch line', NEW."id");
  END IF;
  IF NEW."workOrderId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."workOrderOperationId" IS DISTINCT FROM OLD."workOrderOperationId") THEN
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    -- A finished work order: only its baskets by name, to a person, at no station (who packs a restricted order is named by its leader).
    IF FOUND AND order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'ON_HOLD')
       AND NOT (order_state = 'COMPLETED' AND cardinality(NEW."bundleIds") > 0 AND NEW."workerId" IS NOT NULL AND NEW."stationId" IS NULL) THEN
      RAISE EXCEPTION 'floor work: work order % is %; only a released work order is dispatched', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF cardinality(NEW."bundleIds") > 0 AND (TG_OP = 'INSERT' OR NEW."bundleIds" IS DISTINCT FROM OLD."bundleIds" OR NEW."workOrderId" IS DISTINCT FROM OLD."workOrderId") THEN
    IF (SELECT count(DISTINCT b) FROM unnest(NEW."bundleIds") b) <> cardinality(NEW."bundleIds") OR array_position(NEW."bundleIds", NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'floor work: dispatch line % lists each bundle once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO found_bundles FROM "Bundle" b
     WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."workOrderId" = NEW."workOrderId" AND b."status" = 'ACTIVE' AND b."id" = ANY (NEW."bundleIds");
    IF found_bundles <> cardinality(NEW."bundleIds") THEN
      RAISE EXCEPTION 'floor work: dispatch line % lists ACTIVE bundles of work order % only', NEW."id", NEW."workOrderId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
