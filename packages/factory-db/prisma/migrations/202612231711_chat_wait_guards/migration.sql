-- Written by hand (Prisma does not model checks or triggers), after the generated …_chat_wait_schema and before the policy migration. When the
-- migrations are renumbered, keep this file as it is under its new timestamp (between the two). ADDITIVE: the two new tables' own rules, and ONE
-- earlier function redefined: "factory_message_erasure_check" (…_owr_chat_rest_guards), whole and unchanged but for one more person who may delete.
--
--   ChatWait    one message of one office person for the customer of a chat, or of one of the customer's people for the factory, in its ten
--               seconds. Born waiting at version 1, by such a person, with words or files, for at most a minute. What it says never changes: only its state, and what came of it. WAITS → GOING or
--               UNDONE; GOING → GOING (taken up again when nobody finished), SENT with the message it became (of the same customer, shared, by
--               the same writer) or FAILED with why; FAILED → UNDONE (its writer took the words back). Every move is a version. SENT and UNDONE
--               are the end. Or it answers questions of the factory (`answers`, of its own customer): it is sent when they are answered.
--   MessageOk   one person's OK under one message. By a customer's person: under a message shared with their own customer, and it names the
--               customer. By the office or the floor: it names none. Never under a system line. Never changed: taken back is deleted.
--   MessageErasure   everybody deletes their OWN message for everyone: a worker too (one they wrote; byWorkerId). As before for
--               an office person and for the customer's own posts.
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no customer; the checks are AFTER triggers (the policies speak
-- first). USED AS IT IS: "factory_brand_book_refuse_truncate" (…_owr_book_prices_guards).

-- ---- ChatWait -----------------------------------------------------------------------------------------------------------------------------
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_content_check"
  CHECK (btrim("bodyText") <> '' OR cardinality("attachmentFileIds") > 0 OR cardinality("answers") > 0);
-- An answer is the customer's: "yes" to questions the factory asked it. It becomes those answers, not a message of its own.
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_answers_check"
  CHECK (cardinality("answers") = 0 OR ("fromPortal" AND "messageId" IS NULL AND cardinality("answers") <= 20));
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_door_check"
  CHECK ("fromPortal" = ("portalCompanyId" IS NOT NULL));
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_time_check"
  CHECK ("goesAt" >= "createdAt" AND "goesAt" <= "createdAt" + interval '1 minute');
ALTER TABLE "ChatWait" ADD CONSTRAINT "ChatWait_ended_check"
  CHECK (("state" = 'SENT') = ("messageId" IS NOT NULL OR (cardinality("answers") > 0 AND "state" = 'SENT')) AND ("problem" IS NULL OR "state" IN ('FAILED', 'UNDONE')) AND ("state" <> 'FAILED' OR "problem" IS NOT NULL));

CREATE FUNCTION "factory_chat_wait_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moved CONSTANT text[] := ARRAY['state', 'messageId', 'problem', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."state" <> 'WAITS' THEN
      RAISE EXCEPTION 'chat wait: a message for a customer starts waiting, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."authorId"
                      AND CASE WHEN NEW."fromPortal" THEN u."audience" = 'PARTNER' AND u."partyId" = NEW."partyId" ELSE u."audience" = 'OFFICE' END) THEN
      RAISE EXCEPTION 'chat wait: message % is written by an office person, or by one of its own customer''s people', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF cardinality(NEW."answers") > 0 AND (SELECT count(*) FROM "ApprovalRequest" a WHERE a."tenantId" = NEW."tenantId" AND a."partyId" = NEW."partyId" AND a."id" = ANY (NEW."answers")) <> cardinality(NEW."answers") THEN
      RAISE EXCEPTION 'chat wait: answer % answers questions asked of its own customer, each once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (to_jsonb(NEW) - moved) IS DISTINCT FROM (to_jsonb(OLD) - moved) OR NEW."version" <> OLD."version" + 1
     OR NOT (CASE OLD."state"
       WHEN 'WAITS' THEN NEW."state" IN ('GOING', 'UNDONE')
       WHEN 'GOING' THEN NEW."state" IN ('GOING', 'SENT', 'FAILED')
       WHEN 'FAILED' THEN NEW."state" = 'UNDONE'
       ELSE false
     END) THEN
    RAISE EXCEPTION 'chat wait: message % only moves on: going, sent, taken back, or not sent', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state" = 'SENT' AND cardinality(NEW."answers") = 0 AND NOT EXISTS (
       SELECT 1 FROM "Message" m JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t."id" = m."threadId"
        WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId" AND m."audience" = 'PARTNER' AND m."partyId" = NEW."partyId"
          AND CASE WHEN NEW."fromPortal" THEN m."direction" = 'INBOUND' ELSE m."direction" = 'OUTBOUND' AND m."authorId" = NEW."authorId" END
          AND t."recordType" = NEW."recordType" AND t."recordId" = NEW."recordId") THEN
    RAISE EXCEPTION 'chat wait: message % became a message between its writer and the other side, in its own chat', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatWait_guard" AFTER INSERT OR UPDATE ON "ChatWait"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_wait_guard"();
CREATE TRIGGER "ChatWait_no_truncate" BEFORE TRUNCATE ON "ChatWait"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- ---- MessageOk ----------------------------------------------------------------------------------------------------------------------------
ALTER TABLE "MessageOk" ADD CONSTRAINT "MessageOk_by_check"
  CHECK ("byKind" <> 'SYSTEM' AND ("byKind" = 'PARTY') = ("partyId" IS NOT NULL));

CREATE FUNCTION "factory_message_ok_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'message ok: an OK is said or taken back, never changed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "Message" m
        WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId" AND m."authorKind" <> 'SYSTEM' AND m."eventKey" IS NULL
          AND (NEW."byKind" <> 'PARTY' OR (m."audience" = 'PARTNER' AND m."partyId" = NEW."partyId"))) THEN
    RAISE EXCEPTION 'message ok: an OK stands under a message its person may read'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."byKind" = 'PARTY' AND NOT EXISTS (
       SELECT 1 FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."byId" AND u."audience" = 'PARTNER' AND u."partyId" = NEW."partyId") THEN
    RAISE EXCEPTION 'message ok: a customer''s OK is of one of its own people'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "MessageOk_guard" AFTER INSERT OR UPDATE ON "MessageOk"
  FOR EACH ROW EXECUTE FUNCTION "factory_message_ok_guard"();
CREATE TRIGGER "MessageOk_no_truncate" BEFORE TRUNCATE ON "MessageOk"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_brand_book_refuse_truncate"();

-- ---- MessageErasure: a worker's own message --------------------------------------------------------------------------------------------------
ALTER TABLE "MessageErasure" ADD CONSTRAINT "MessageErasure_by_check" CHECK (num_nonnulls("byId", "byWorkerId") = 1);

CREATE OR REPLACE FUNCTION "factory_message_erasure_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  msg record;
  person record;
BEGIN
  SELECT m."partyId" AS party, m."direction"::text AS direction, m."authorKind"::text AS author INTO msg
    FROM "Message" m WHERE m."tenantId" = NEW."tenantId" AND m."threadId" = NEW."threadId" AND m."id" = NEW."messageId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: erasure % deletes a message of its own conversation', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."partyId" IS DISTINCT FROM msg.party THEN
    RAISE EXCEPTION 'chat: erasure % carries its message''s customer exactly when the message is shared with it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- A worker: their own message alone, written under their own name (where a site keeps its workers' names back, a message has no writer to ask).
  -- (Who wrote it is asked here alone: the customer's own role reads no writer.)
  IF NEW."byWorkerId" IS NOT NULL THEN
    IF partner OR msg.author <> 'WORKER' OR NOT EXISTS (SELECT 1 FROM "Message" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId" AND m."authorId" = NEW."byWorkerId") THEN
      RAISE EXCEPTION 'chat: a worker deletes for everyone only a message they wrote (erasure %)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."byId", msg.party) p;
  IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
    RAISE EXCEPTION 'chat: a message is deleted for everyone by an active office person or an active person of its own customer (erasure %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF person.kind = 'PORTAL' AND NOT (msg.direction = 'INBOUND' AND msg.author = 'PARTY') THEN
    RAISE EXCEPTION 'chat: a customer deletes for everyone only its own messages (erasure %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
