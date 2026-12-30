-- Written by hand (Prisma does not model functions), after 202701060401_work_done_before_a_check_schema. When the migrations are renumbered, keep
-- this file as it is under its new timestamp, after that step.
--
-- A tablet that worked without a network sends its reports when the network is back. A first piece that was asked meanwhile, often by the first of
-- those very reports, refused the others, though the garments were sewn before anybody asked it. A report that says when its work was done
-- ("workedAt", by the server's clock: apps/factory-api production/scans/worked-at believes only a tablet whose clock is right) is held by the first
-- pieces asked until then, and by no later one. The first piece itself stays, and holds everything that is done after it.
--
-- A first piece is asked also when other bundles are at the operation already (a rule asks it a moment after the first scan, and several can
-- come at once). Such a first piece, opened by nobody ("createdById" is null), lets a bundle that was begun there before (a start, a stop or a
-- count stands there that nobody undid) be finished while nobody has decided it; once it is REJECTED, that waits too. One that a person asked
-- for by hand holds every other bundle, as before.
--
--   factory_operation_scan_first_piece_check   REDEFINED (202612032031_production_floor_overrides_guards, word for word) with these two rules, and
--                                              one more: work is done before it is recorded, never later
CREATE OR REPLACE FUNCTION "factory_operation_scan_first_piece_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
  begun boolean;
BEGIN
  IF NEW."workedAt" > NEW."serverTime" THEN
    RAISE EXCEPTION 'production: work is done before it is recorded: scan % says a later time', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  begun := EXISTS (
    SELECT 1 FROM "OperationScan" s
     WHERE s."tenantId" = NEW."tenantId" AND s."bundleId" = NEW."bundleId" AND s."workOrderOperationId" = NEW."workOrderOperationId" AND s."kind"::text NOT IN ('UNDO', 'CORRECTION')
       AND NOT EXISTS (SELECT 1 FROM "OperationScan" u WHERE u."tenantId" = s."tenantId" AND u."correctsId" = s."id" AND u."kind" = 'UNDO'));
  SELECT count(*) FILTER (WHERE (NEW."workedAt" IS NULL OR c."createdAt" <= NEW."workedAt") AND NOT (begun AND c."status" = 'OPEN' AND c."createdById" IS NULL)) AS "asked", count(*) FILTER (WHERE c."outcome" = 'APPROVED') AS "approved", coalesce(bool_or(c."bundleId" = NEW."bundleId"), false) AS "firstBundle"
    INTO run
    FROM "InProcessCheck" c
   WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE' AND c."status" <> 'CANCELLED'
     AND (c."workOrderOperationId" IS NULL OR c."workOrderOperationId" = NEW."workOrderOperationId");
  IF run."asked" > 0 AND run."approved" = 0 AND NOT run."firstBundle"
     -- "Run on, first piece pending": every first piece holding the run has a pass, and the act declared it.
     AND NOT ("factory_override_allows"('FIRST_PIECE_PENDING') AND NOT EXISTS (
       SELECT 1 FROM "InProcessCheck" c
        WHERE c."tenantId" = NEW."tenantId" AND c."workOrderId" = NEW."workOrderId" AND c."kind" = 'FIRST_PIECE' AND c."status" <> 'CANCELLED'
          AND (c."workOrderOperationId" IS NULL OR c."workOrderOperationId" = NEW."workOrderOperationId")
          AND (NEW."workedAt" IS NULL OR c."createdAt" <= NEW."workedAt")
          AND NOT (begun AND c."status" = 'OPEN' AND c."createdById" IS NULL)
          AND NOT "factory_hold_pass_of"(NEW."tenantId", 'FIRST_PIECE', c."id", NULL))) THEN
    RAISE EXCEPTION 'quality: work order % waits for its first piece: this operation runs once a first piece is approved (QHS-039)', NEW."workOrderId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
