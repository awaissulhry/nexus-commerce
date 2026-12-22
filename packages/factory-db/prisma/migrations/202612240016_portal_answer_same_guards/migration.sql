-- Written by hand. ADDITIVE: no table, column, index, grant or policy changes.
--
-- factory_approval_answer_hold_guard is REDEFINED whole, every other rule word for word as in …_portal_answer_ends_guards. New:
--
--   no change      an update that changes nothing of an answer that waited is no change, as with every other record
--   its trigger    comes AFTER the row, as the agreed prices' does: the wall between two companies speaks first

CREATE OR REPLACE FUNCTION "factory_approval_answer_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ending CONSTANT text[] := ARRAY['state', 'endedAt', 'endedById', 'answer', 'signedAs', 'ipHash', 'userAgent', 'version', 'updatedAt'];
  request record;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals: the kept answer % is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."state" <> 'WAITING' THEN
      RAISE EXCEPTION 'approvals: the kept answer % is %; it never changes again', OLD."id", OLD."state"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."state" = 'WAITING' OR (to_jsonb(NEW) - ending) IS DISTINCT FROM (to_jsonb(OLD) - ending) OR NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'approvals: the kept answer % only ends (given, taken back or refused); nothing else of it changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its words and its evidence: the request keeps them when it was given; nobody keeps them when it was not.
    IF NEW."answer" IS NOT NULL OR NEW."ipHash" IS NOT NULL OR NEW."userAgent" IS NOT NULL OR NEW."signedAs" <> '—' THEN
      RAISE EXCEPTION 'approvals: the kept answer % ends without its words, its name and its evidence', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."state" = 'TAKEN_BACK') <> (NEW."endedById" IS NOT NULL)
       OR (NEW."endedById" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."endedById" AND u."audience"::text = 'PARTNER' AND u."partyId" = NEW."partyId")) THEN
      RAISE EXCEPTION 'approvals: the kept answer % is taken back by a person of its own customer, and only then it names who', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."endedById" IS NOT NULL OR NEW."state" <> 'WAITING' OR NEW."version" <> 1 THEN
    RAISE EXCEPTION 'approvals: a kept answer starts WAITING at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."companyId", r."status"::text AS status INTO request
    FROM "ApprovalRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."partyId" = NEW."partyId" AND r."id" = NEW."requestId";
  IF FOUND AND (request."companyId" <> NEW."companyId" OR request.status <> 'OPEN') THEN
    RAISE EXCEPTION 'approvals: the kept answer % is of an OPEN request, at its own company', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT u."audience"::text AS audience, u."partyId" INTO person FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."heldById";
  IF FOUND AND (person.audience <> 'PARTNER' OR person."partyId" IS DISTINCT FROM NEW."partyId") THEN
    RAISE EXCEPTION 'approvals: the kept answer % is given by a person of the request''s own customer', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER "ApprovalAnswerHold_guard" ON "ApprovalAnswerHold";
CREATE TRIGGER "ApprovalAnswerHold_guard" AFTER INSERT OR UPDATE OR DELETE ON "ApprovalAnswerHold"
  FOR EACH ROW EXECUTE FUNCTION "factory_approval_answer_hold_guard"();
