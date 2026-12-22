-- Written by hand (Prisma does not model checks, partial uniques or triggers), after the generated …_designer_packages_looks_help_schema and before the
-- policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).
--
-- A factory designer has no contact with a customer until the office opens one, and what goes between them goes through the office. ADDITIVE:
-- the two new tables' own rules; no earlier function is redefined.
--
--   DesignerContact  one contact of one office person with one customer: for all its orders (no record) or for ONE of its orders or sent
--                    orders. Born open at version 1, by an office person. ONE open contact per designer, customer and record (and one for
--                    all). It is only ended: once, with why; by whom, unless the approval of its design ended it. Then the row never changes
--                    again, so the rows are the history. "No contact" is a row only where it stands against an open one for all orders.
--   DesignerPass     one thing that goes through the office. It names an order or a sent order of the customer. Born waiting (what a designer
--                    hands over) or passed on (SHOWN: the customer's words, by an office person). What it holds never changes: only its
--                    state, who moved it and what came of it. Every move is a version.
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no customer; the checks are AFTER triggers (the
-- policies speak first). USED AS THEY ARE: "factory_brand_book_order_of_party" and "factory_brand_book_refuse_truncate"
-- (…_owr_book_prices_guards).

CREATE FUNCTION "factory_designer_contact_office_person"(p_tenant uuid, p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = p_tenant AND u."id" = p_user AND u."audience" = 'OFFICE')
$$;

-- ---- DesignerContact ----------------------------------------------------------------------------------------------------------------------
ALTER TABLE "DesignerContact" ADD CONSTRAINT "DesignerContact_record_check"
  CHECK (("recordType" IS NULL) = ("recordId" IS NULL) AND ("recordType" IS NULL OR "recordType" IN ('SalesOrder', 'PortalOrderRequest')));
ALTER TABLE "DesignerContact" ADD CONSTRAINT "DesignerContact_until_check"
  CHECK (("until" = 'DAY') = ("untilDay" IS NOT NULL) AND ("recordId" IS NOT NULL OR ("until" <> 'DESIGN_APPROVED' AND "step" <> 'NONE')));
ALTER TABLE "DesignerContact" ADD CONSTRAINT "DesignerContact_ended_check"
  CHECK (("endedAt" IS NULL) = ("endReason" IS NULL) AND ("endedAt" IS NOT NULL OR ("endedById" IS NULL AND "endActId" IS NULL))
     AND ("endReason" IS NULL OR ("endReason" = 'DESIGN_APPROVED') = ("endedById" IS NULL)));

CREATE UNIQUE INDEX "DesignerContact_one_open_all" ON "DesignerContact" ("tenantId", "partyId", "userId")
  WHERE "recordId" IS NULL AND "endedAt" IS NULL;
CREATE UNIQUE INDEX "DesignerContact_one_open_record" ON "DesignerContact" ("tenantId", "userId", "recordType", "recordId")
  WHERE "recordId" IS NOT NULL AND "endedAt" IS NULL;

CREATE FUNCTION "factory_designer_contact_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ended CONSTANT text[] := ARRAY['endedAt', 'endReason', 'endedById', 'endActId', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."endedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'designer contact: a new contact is at version 1 and open'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."userId")
       OR NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."createdById") THEN
      RAISE EXCEPTION 'designer contact: contact % is of an office person, opened by an office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recordId" IS NOT NULL AND NOT "factory_brand_book_order_of_party"(NEW."tenantId", NEW."partyId", NEW."recordType", NEW."recordId") THEN
      RAISE EXCEPTION 'designer contact: contact % is for an order or a sent order of its own customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF OLD."endedAt" IS NOT NULL OR NEW."endedAt" IS NULL OR (to_jsonb(NEW) - ended) IS DISTINCT FROM (to_jsonb(OLD) - ended)
     OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'designer contact: contact % is only ended, once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."endedById" IS NOT NULL AND NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."endedById") THEN
    RAISE EXCEPTION 'designer contact: contact % is ended by an office person', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "DesignerContact_guard" AFTER INSERT OR UPDATE ON "DesignerContact"
  FOR EACH ROW EXECUTE FUNCTION "factory_designer_contact_guard"();
CREATE TRIGGER "DesignerContact_no_truncate" BEFORE TRUNCATE ON "DesignerContact"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- ---- DesignerPass -------------------------------------------------------------------------------------------------------------------------
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_record_check" CHECK ("recordType" IN ('SalesOrder', 'PortalOrderRequest'));
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_kind_check"
  CHECK (("messageId" IS NULL) = ("threadId" IS NULL) AND CASE "kind"
    WHEN 'MESSAGE' THEN (btrim("bodyText") <> '' OR cardinality("attachmentFileIds") > 0) AND "messageId" IS NULL AND "approvalRequestId" IS NULL
    WHEN 'DESIGN' THEN "messageId" IS NOT NULL AND "sentMessageId" IS NULL
    WHEN 'ASK' THEN "messageId" IS NULL AND "approvalRequestId" IS NULL AND "sentMessageId" IS NULL AND cardinality("attachmentFileIds") = 0
    ELSE ("messageId" IS NOT NULL OR "approvalRequestId" IS NOT NULL) AND "sentMessageId" IS NULL AND "bodyText" = '' AND cardinality("attachmentFileIds") = 0
  END);
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_moved_check"
  CHECK (("movedAt" IS NULL) = ("movedById" IS NULL) AND ("state" = 'WAITS' OR "kind" = 'SHOWN' OR "movedAt" IS NOT NULL) AND ("movedWords" IS NULL OR "state" = 'DECLINED'));

-- ONE wish to write that waits per designer and conversation, and a customer's word passed on to one designer once.
CREATE UNIQUE INDEX "DesignerPass_one_ask_waits" ON "DesignerPass" ("tenantId", "userId", "recordType", "recordId")
  WHERE "kind" = 'ASK' AND "state" = 'WAITS';
CREATE UNIQUE INDEX "DesignerPass_shown_once" ON "DesignerPass" ("tenantId", "userId", (COALESCE("messageId", "approvalRequestId")))
  WHERE "kind" = 'SHOWN' AND "state" = 'SENT';

--   INSERT   a designer's own thing waits at version 1; a word passed on is there at once, by another office person than the designer.
--   UPDATE   only the state and what came of it: waiting → sent, declined or taken back; back to waiting (the undo of a press); a word passed
--            on → taken back. Never out of "taken back".
CREATE FUNCTION "factory_designer_pass_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moved CONSTANT text[] := ARRAY['state', 'approvalRequestId', 'sentMessageId', 'movedById', 'movedAt', 'movedWords', 'movedActId', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR (NEW."kind" = 'SHOWN') <> (NEW."state" = 'SENT') OR (NEW."kind" <> 'SHOWN' AND NEW."state" <> 'WAITS')
       OR NEW."movedAt" IS NOT NULL OR NEW."sentMessageId" IS NOT NULL OR (NEW."kind" = 'DESIGN' AND NEW."approvalRequestId" IS NOT NULL) THEN
      RAISE EXCEPTION 'designer contact: thing % starts at version 1, waiting, or passed on by the office', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."userId")
       OR NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."createdById")
       OR (NEW."kind" = 'SHOWN') = (NEW."createdById" = NEW."userId") THEN
      RAISE EXCEPTION 'designer contact: thing % is made by the designer, or passed on to them by another office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_brand_book_order_of_party"(NEW."tenantId", NEW."partyId", NEW."recordType", NEW."recordId") THEN
      RAISE EXCEPTION 'designer contact: thing % is about an order or a sent order of its own customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'SHOWN' AND NEW."messageId" IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM "Message" m JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t."id" = m."threadId"
          WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId" AND t."recordType" = NEW."recordType" AND t."recordId" = NEW."recordId") THEN
      RAISE EXCEPTION 'designer contact: thing % passes on a message of its own conversation', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (to_jsonb(NEW) - moved) IS DISTINCT FROM (to_jsonb(OLD) - moved) OR NEW."version" <> OLD."version" + 1
     OR NOT (CASE
       WHEN OLD."kind" = 'SHOWN' THEN OLD."state" = 'SENT' AND NEW."state" = 'TAKEN_BACK' AND NEW."approvalRequestId" IS NOT DISTINCT FROM OLD."approvalRequestId"
       WHEN OLD."state" = 'WAITS' THEN NEW."state" IN ('SENT', 'DECLINED', 'TAKEN_BACK')
       WHEN OLD."state" IN ('SENT', 'DECLINED') THEN NEW."state" = 'WAITS'
       ELSE false
     END) THEN
    RAISE EXCEPTION 'designer contact: thing % only moves: sent, declined, taken back, or back to waiting', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_designer_contact_office_person"(NEW."tenantId", NEW."movedById") THEN
    RAISE EXCEPTION 'designer contact: thing % is moved by an office person', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "DesignerPass_guard" AFTER INSERT OR UPDATE ON "DesignerPass"
  FOR EACH ROW EXECUTE FUNCTION "factory_designer_pass_guard"();
CREATE TRIGGER "DesignerPass_no_truncate" BEFORE TRUNCATE ON "DesignerPass"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();
