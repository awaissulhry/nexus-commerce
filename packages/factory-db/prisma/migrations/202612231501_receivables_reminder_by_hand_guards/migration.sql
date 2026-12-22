-- Payment reminders written by hand (hand-written).
-- The function of 202610307001_money_w2a_guards again, whole, with one change:
--   the switch   the Owner's switch holds back the reminders the ladder prepared ("createdById" null). A reminder a person
--                wrote by hand ("createdById" that person; it never changes after the INSERT) is that person's own act and
--                goes also while the switch is off. Everything else stays: a person approves it first, with its text.

CREATE OR REPLACE FUNCTION "factory_payment_reminder_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  text_columns CONSTANT text[] := ARRAY['language', 'subject', 'body'];
  moving CONSTANT text[] := ARRAY['status', 'approvedAt', 'approvedById', 'sentAt', 'callNote', 'skippedAt', 'skippedById', 'skipReason',
    'cancelledAt', 'cancelReason', 'version', 'updatedAt'];
  bad uuid;
  switched_on boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reminders: reminder % is skipped or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PREPARED' OR NEW."approvedAt" IS NOT NULL OR NEW."sentAt" IS NOT NULL OR NEW."skippedAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'reminders: reminder % starts PREPARED, not approved, sent, skipped or cancelled', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.id INTO bad FROM unnest(NEW."invoiceIds") AS x(id)
      LEFT JOIN "Invoice" i ON i."tenantId" = NEW."tenantId" AND i."id" = x.id
     WHERE x.id IS NULL
        OR (i."id" IS NOT NULL AND (i."status" = 'DRAFT' OR i."docType" NOT IN ('TD01', 'TD24') OR i."companyId" <> NEW."companyId"
                                    OR i."buyerPartyId" <> NEW."partyId" OR i."currency" <> NEW."currency"))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'reminders: reminder % names invoice %, which is not an issued TD01 or TD24 of the company to the customer in %', NEW."id", bad, NEW."currency"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."status" IN ('SENT', 'SKIPPED', 'CANCELLED') THEN
      RAISE EXCEPTION 'reminders: reminder % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - (kept || text_columns || moving)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || text_columns || moving)) THEN
      RAISE EXCEPTION 'reminders: what reminder % covers (customer, level, action, invoices, amounts) and its creation never change; the ladder prepares a new one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'PREPARED' AND (to_jsonb(NEW) - (kept || moving)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || moving)) THEN
      RAISE EXCEPTION 'reminders: reminder % is %; its text is edited only while PREPARED (before a person approves it)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."approvedAt", NEW."approvedById") IS DISTINCT FROM (OLD."approvedAt", OLD."approvedById") AND OLD."approvedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'reminders: reminder % was approved by % at %; that never changes', OLD."id", OLD."approvedById", OLD."approvedAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'PREPARED' AND NEW."status" IN ('APPROVED', 'SKIPPED', 'CANCELLED'))
      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('SENT', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'reminders: reminder % cannot move from % to % (a person approves it before it is sent)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."level" < 1 OR cardinality(NEW."invoiceIds") IS NULL OR cardinality(NEW."invoiceIds") < 1
     OR cardinality(NEW."invoiceIds") <> (SELECT count(DISTINCT x) FROM unnest(NEW."invoiceIds") AS t(x)) THEN
    RAISE EXCEPTION 'reminders: reminder % has a level from 1 and at least one invoice, each once', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amountDue" <= 0 OR NEW."interestAmount" < 0 OR NEW."currency" !~ '^[A-Z]{3}$' OR NEW."language" !~ '^[a-z]{2}$' THEN
    RAISE EXCEPTION 'reminders: reminder % has an amount due above 0, interest of 0 or more, an ISO currency and a two-letter language', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" IN ('APPROVED', 'SENT') AND NEW."approvedAt" IS NULL)
     OR (NEW."status" IN ('PREPARED', 'SKIPPED') AND NEW."approvedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'reminders: reminder % is % with the wrong approval: a person approves it (who and when) before it is sent', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IN ('APPROVED', 'SENT') AND NEW."action" IN ('EMAIL', 'LETTER')
     AND (btrim(coalesce(NEW."subject", '')) = '' OR btrim(coalesce(NEW."body", '')) = '') THEN
    RAISE EXCEPTION 'reminders: an % reminder (%) is approved with its subject and text', NEW."action", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SENT') <> (NEW."sentAt" IS NOT NULL)
     OR (NEW."callNote" IS NOT NULL AND (NEW."action" <> 'CALL' OR NEW."status" <> 'SENT'))
     OR (NEW."status" = 'SENT' AND NEW."action" = 'CALL' AND btrim(coalesce(NEW."callNote", '')) = '') THEN
    RAISE EXCEPTION 'reminders: reminder % is sent exactly when SENT (a call with what was said)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SKIPPED') <> (NEW."skippedAt" IS NOT NULL)
     OR (NEW."skippedAt" IS NULL) <> (NEW."skippedById" IS NULL)
     OR (NEW."skippedAt" IS NULL) <> (NEW."skipReason" IS NULL) OR btrim(NEW."skipReason") = ''
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL) OR btrim(NEW."cancelReason") = '' THEN
    RAISE EXCEPTION 'reminders: reminder % is skipped (who, when, why) exactly when SKIPPED and cancelled (when, why) exactly when CANCELLED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'SENT' AND NEW."createdById" IS NULL AND (TG_OP = 'INSERT' OR OLD."status" <> 'SENT') THEN
    SELECT s."remindersEnabled" INTO switched_on FROM "ReceivablesSettings" s
     WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId";
    IF NOT FOUND THEN
      SELECT s."remindersEnabled" INTO switched_on FROM "ReceivablesSettings" s
       WHERE s."tenantId" = NEW."tenantId" AND s."companyId" IS NULL;
    END IF;
    IF NOT coalesce(switched_on, false) THEN
      RAISE EXCEPTION 'reminders: reminders are switched off for the company of reminder % (the Owner''s switch in the receivables settings); nothing is sent to a customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
