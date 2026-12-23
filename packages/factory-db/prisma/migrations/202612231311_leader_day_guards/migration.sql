-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- REDEFINED here, each whole from its newest body, word for word but for the part named; their triggers stay as they are:
--   factory_floor_late_warning_guard   (202612231200_production_now_guards)     + the floor takes back what it told, while it is OPEN
--   factory_handover_note_guard        (202610316301_floor_work_w2b_guards)     + a note of a team that has no line; read, and taken back
--
-- Of the late warnings the state is compared as text: a new value of an enum is not usable in the transaction that adds it.

CREATE OR REPLACE FUNCTION "factory_floor_late_warning_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  answer CONSTANT text[] := ARRAY['state', 'answeredAt', 'answeredById', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: late warning % is answered, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state"::text <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new late warning is OPEN, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."days" NOT IN (1, 2, 3, 5) THEN
      RAISE EXCEPTION 'production: late warning % says late by 1, 2, 3 or 5 days', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."bundleId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."bundleId" AND b."siteId" = NEW."siteId" AND b."workOrderId" = NEW."workOrderId") THEN
      RAISE EXCEPTION 'production: late warning % names a basket of its own work order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  -- The floor takes back what it told: only while nobody has answered, and for good (told again, it is another warning).
  IF OLD."state"::text = 'TAKEN_BACK' OR (NEW."state"::text = 'TAKEN_BACK' AND OLD."state"::text <> 'OPEN') THEN
    RAISE EXCEPTION 'production: late warning % is taken back by the floor while it is OPEN, once; an answered one is not', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Answered (KEPT, CHANGED), answered again with the other one, or the answer taken back (OPEN): each with its own when and who.
  IF NEW."state" = OLD."state"
     OR (NEW."state"::text IN ('OPEN', 'TAKEN_BACK')) <> (NEW."answeredAt" IS NULL) OR (NEW."state"::text IN ('OPEN', 'TAKEN_BACK')) <> (NEW."answeredById" IS NULL)
     OR (NEW."version" <> OLD."version" + 1 AND NEW."version" <> OLD."version")
     OR (to_jsonb(NEW) - answer - 'tenantId') IS DISTINCT FROM (to_jsonb(OLD) - answer - 'tenantId') THEN
    RAISE EXCEPTION 'production: late warning % is answered KEPT or CHANGED with when and who, answered again, or its answer taken back (OPEN, neither); nothing else of it changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_handover_note_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'andon: handover note % is edited, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."lineId", NEW."teamId", NEW."shiftDate", NEW."shiftLabel", NEW."deviceId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."lineId", OLD."teamId", OLD."shiftDate", OLD."shiftLabel", OLD."deviceId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'andon: the line or the team, the shift and the creation of handover note % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."lineId" IS NULL) = (NEW."teamId" IS NULL) THEN
    RAISE EXCEPTION 'andon: handover note % is of one line, or of one team that has no line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."seenAt" < NEW."createdAt" OR (NEW."seenAt" IS NOT NULL AND NEW."takenBackAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'andon: handover note % is read after it was written, and a note that somebody read is not taken back', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."shiftLabel") = ''
     OR (cardinality(NEW."topics") = 0 AND btrim(coalesce(NEW."text", '')) = '')
     OR (SELECT count(DISTINCT t) FROM unnest(NEW."topics") t) <> cardinality(NEW."topics")
     OR char_length(NEW."text") > 1000 THEN
    RAISE EXCEPTION 'andon: handover note % names its shift and gives a topic or a short text (each topic once, at most 1000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
