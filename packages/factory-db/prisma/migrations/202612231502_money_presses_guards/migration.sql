-- Presses about money that wait on the server (hand-written, after the generated …_money_presses_ways_standing_schema).
--
-- MoneyPress
--   insert     WAITING, version 1, nothing taken back, acted on, done, refused; it goes after it was pressed and at most five minutes
--              later; its record is there and may still be acted on: a DRAFT invoice of the company to the customer, or a reminder of
--              theirs that waits for a person
--   one        one WAITING press for each record: two people who press at the same moment make one act (partial unique index)
--   update     what was pressed (whose, what, when, by whom) never changes; WAITING moves to TAKEN_BACK, REFUSED or ACTED, ACTED to
--              DONE, and the rest is final; its times and words stand exactly with their state
--   delete     never: a press is taken back, refused or done

CREATE UNIQUE INDEX "MoneyPress_one_waiting" ON "MoneyPress" ("tenantId", "recordId") WHERE "status" = 'WAITING';

CREATE FUNCTION "factory_money_press_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving CONSTANT text[] := ARRAY['status', 'takenBackAt', 'takenBackById', 'actedAt', 'doneAt', 'problem', 'outcome', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'presses: press % is taken back, refused or done, never deleted', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'WAITING' OR NEW."version" <> 1 OR NEW."takenBackAt" IS NOT NULL OR NEW."actedAt" IS NOT NULL OR NEW."doneAt" IS NOT NULL
       OR NEW."problem" IS NOT NULL OR NEW."outcome" IS NOT NULL THEN
      RAISE EXCEPTION 'presses: press % starts WAITING, with nothing done', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."goesAt" < NEW."createdAt" OR NEW."goesAt" > NEW."createdAt" + interval '5 minutes' THEN
      RAISE EXCEPTION 'presses: press % goes after it was pressed, within five minutes', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'INVOICE_SEND' THEN
      IF NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."recordId" AND i."companyId" = NEW."companyId"
                       AND i."buyerPartyId" = NEW."partyId" AND i."status" = 'DRAFT') THEN
        RAISE EXCEPTION 'presses: press % names no draft invoice of its company and customer', NEW."id" USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."madeRecord" OR NOT EXISTS (SELECT 1 FROM "PaymentReminder" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId"
                       AND r."companyId" = NEW."companyId" AND r."partyId" = NEW."partyId" AND r."status" IN ('PREPARED', 'APPROVED')) THEN
      RAISE EXCEPTION 'presses: press % names no waiting reminder of its company and customer', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) THEN
      RAISE EXCEPTION 'presses: what press % asks, of whom and when it goes never changes', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NOT ((OLD."status" = 'WAITING' AND NEW."status" IN ('TAKEN_BACK', 'REFUSED', 'ACTED'))
         OR (OLD."status" = 'ACTED' AND NEW."status" IN ('ACTED', 'DONE'))) THEN
      RAISE EXCEPTION 'presses: press % cannot move from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."actedAt" IS NOT NULL AND NEW."actedAt" IS DISTINCT FROM OLD."actedAt" THEN
      RAISE EXCEPTION 'presses: press % was acted on at %; that never changes', OLD."id", OLD."actedAt" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF jsonb_typeof(NEW."asked") <> 'object'
     OR (NEW."status" = 'TAKEN_BACK') <> (NEW."takenBackAt" IS NOT NULL) OR (NEW."takenBackAt" IS NULL) <> (NEW."takenBackById" IS NULL)
     OR (NEW."status" IN ('ACTED', 'DONE')) <> (NEW."actedAt" IS NOT NULL)
     OR (NEW."status" = 'DONE') <> (NEW."doneAt" IS NOT NULL)
     OR (NEW."status" = 'REFUSED') <> (NEW."problem" IS NOT NULL)
     OR (NEW."outcome" IS NOT NULL AND NEW."status" NOT IN ('ACTED', 'DONE')) THEN
    RAISE EXCEPTION 'presses: press % is % without exactly what that state says (who took it back, when it was acted on, when it was done, why it was refused)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "MoneyPress_guard" BEFORE INSERT OR UPDATE OR DELETE ON "MoneyPress" FOR EACH ROW EXECUTE FUNCTION "factory_money_press_guard"();
