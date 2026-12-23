-- Written by hand (Prisma models neither triggers nor partial indexes), after the generated 202612232200_mailbox_schema and before
-- the policy migration.
--
-- The factory's own mailbox as its mail service. apps/factory-api's platform/email-out/mailbox checks all of this first; these rules
-- hold for every login.
--
--   IntegrationAccount   provider MAILBOX: one per tenant (a partial unique index), for all its companies (no companyId), and once
--                        it is DISABLED (disconnected) it keeps no key. No other provider's account is looked at.
--   EmailOutbound        waitingFor and waitingSince: both or neither, only while the mail is QUEUED; a failure code only on a mail
--                        that failed. REDEFINED (word for word but for the lines marked Mailbox): `factory_email_outbound_guard`
--                        (its latest body, 202611170401_threads_composer_th_guards): FAILED -> QUEUED for a mail that never left
--                        and whose whole text is kept (textKept): never one that carried a link kept nowhere. REDEFINED the
--                        same way: `factory_email_outbound_undo_check` (202611170401): a mail that waits may be taken back at any time.
--   SalesOrder           REDEFINED the same way: `factory_sales_order_depth_check` (202611011303): when the confirmation was sent goes back
--                        exactly when the mail that carried it did not go.

CREATE UNIQUE INDEX "IntegrationAccount_one_mailbox" ON "IntegrationAccount" ("tenantId") WHERE "provider" = 'MAILBOX';

CREATE FUNCTION "factory_mailbox_account_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."companyId" IS NOT NULL THEN
    RAISE EXCEPTION 'mailbox: the mailbox sends for every company of the factory; it names none'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'DISABLED' AND NEW."credentialsSecretId" IS NOT NULL THEN
    RAISE EXCEPTION 'mailbox: a disconnected mailbox keeps no key'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "IntegrationAccount_mailbox_check" AFTER INSERT OR UPDATE ON "IntegrationAccount"
  FOR EACH ROW WHEN (NEW."provider" = 'MAILBOX') EXECUTE FUNCTION "factory_mailbox_account_check"();

CREATE FUNCTION "factory_email_outbound_wait_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Since when it waits is kept from the first time until it went or did not go, so what waits again and again still ends after three days.
  IF NEW."waitingFor" IS NOT NULL AND NEW."waitingSince" IS NULL THEN
    RAISE EXCEPTION 'email: mail % says why it waits and since when, or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."waitingSince" IS NOT NULL AND NEW."status" NOT IN ('QUEUED', 'SENDING') THEN
    RAISE EXCEPTION 'email: only a mail that still can go has waited (mail % is %)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."waitingFor" IS NOT NULL AND NEW."status" <> 'QUEUED' THEN
    RAISE EXCEPTION 'email: only a mail in the queue waits (mail % is %)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."failureCode" IS NOT NULL AND NEW."status" <> 'FAILED' THEN
    RAISE EXCEPTION 'email: only a mail that did not go says why (mail % is %)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "EmailOutbound_wait_check" AFTER INSERT OR UPDATE ON "EmailOutbound"
  FOR EACH ROW WHEN (NEW."waitingFor" IS NOT NULL OR NEW."waitingSince" IS NOT NULL OR NEW."failureCode" IS NOT NULL)
  EXECUTE FUNCTION "factory_email_outbound_wait_check"();

CREATE OR REPLACE FUNCTION "factory_email_outbound_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sent_again boolean := false; -- Mailbox
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'email: TRUNCATE on "%" is refused', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'email: mail % is never deleted; it records what went to whom', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- B-W2b-F54: an erasure (GDPR art. 17) blanks the person's addresses among the recipients and the subject of a mail no
  -- longer on its way; nothing else of the row moves.
  IF TG_OP = 'UPDATE' AND OLD."status" NOT IN ('QUEUED', 'SENDING')
     AND (NEW."to", NEW."cc", NEW."subject") IS DISTINCT FROM (OLD."to", OLD."cc", OLD."subject")
     AND "factory_privacy_ops_erasure_ok"('EmailOutbound', to_jsonb(OLD), to_jsonb(NEW), '{"subject": ""}'::jsonb, ARRAY['to', 'cc'], '{}'::text[]) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."to" IS NULL OR NEW."cc" IS NULL OR NEW."bcc" IS NULL OR NEW."referenceIds" IS NULL THEN
      RAISE EXCEPTION 'email: mail % lists its recipients and references (empty lists, not null)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF cardinality(NEW."to") = 0 THEN
      RAISE EXCEPTION 'email: mail % has no recipient', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."attempts" < 0 THEN
      RAISE EXCEPTION 'email: mail % cannot have negative attempts', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."threadId" IS NULL) <> (NEW."messageId" IS NULL) THEN
      RAISE EXCEPTION 'email: mail % names its thread and its message, or neither', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."messageId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Message" m
       WHERE m."id" = NEW."messageId" AND m."tenantId" = NEW."tenantId" AND m."threadId" = NEW."threadId"
         AND m."direction" = 'OUTBOUND' AND m."channel" = 'EMAIL' AND m."emailMessageId" = NEW."emailMessageId"
    ) THEN
      RAISE EXCEPTION 'email: mail % must name its thread''s OUTBOUND email message with the same Message-ID', NEW."id"
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Mailbox: a mail that never left (failed, no time it was sent, no id of the mail service) goes back into the queue when a person
  -- sends it again. It may then leave from the company's present address (the old mailbox may be gone): who it names as its
  -- sender moves with it, and the address of a person who has another one now, and nothing else of what it says.
  IF OLD."status" = 'FAILED' AND NEW."status" = 'QUEUED' THEN
    IF OLD."sentAt" IS NOT NULL OR OLD."sesMessageId" IS NOT NULL THEN
      RAISE EXCEPTION 'email: mail % left before; it is not sent again as the same mail', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT OLD."textKept" THEN
      RAISE EXCEPTION 'email: mail % carried what is kept nowhere (a link); it is not sent again as it was', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    -- It may go to the address a person has now, never to more or fewer people.
    IF (cardinality(NEW."to"), cardinality(NEW."cc"), cardinality(NEW."bcc")) IS DISTINCT FROM (cardinality(OLD."to"), cardinality(OLD."cc"), cardinality(OLD."bcc")) THEN
      RAISE EXCEPTION 'email: mail % goes again to the same people, no more and no fewer', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    sent_again := true;
  END IF;

  IF (NEW."id", NEW."companyId", CASE WHEN sent_again THEN OLD."identityId" ELSE NEW."identityId" END, NEW."threadId", NEW."messageId", NEW."recordType", NEW."recordId",
      NEW."templateKey", NEW."locale", CASE WHEN sent_again THEN OLD."fromAddress" ELSE NEW."fromAddress" END,
      CASE WHEN sent_again THEN OLD."fromName" ELSE NEW."fromName" END, CASE WHEN sent_again THEN OLD."to" ELSE NEW."to" END,
      CASE WHEN sent_again THEN OLD."cc" ELSE NEW."cc" END, CASE WHEN sent_again THEN OLD."bcc" ELSE NEW."bcc" END, NEW."subject",
      NEW."emailMessageId", NEW."inReplyTo", NEW."referenceIds", NEW."queuedAt", NEW."createdAt", NEW."createdById",
      NEW."sendAfter") -- B-TH-038
     IS DISTINCT FROM
     (OLD."id", OLD."companyId", OLD."identityId", OLD."threadId", OLD."messageId", OLD."recordType", OLD."recordId",
      OLD."templateKey", OLD."locale", OLD."fromAddress", OLD."fromName", OLD."to", OLD."cc", OLD."bcc", OLD."subject",
      OLD."emailMessageId", OLD."inReplyTo", OLD."referenceIds", OLD."queuedAt", OLD."createdAt", OLD."createdById",
      OLD."sendAfter") THEN -- B-TH-038
    RAISE EXCEPTION 'email: what mail % sends never changes; only its delivery state moves', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."sesMessageId" IS NOT NULL AND NEW."sesMessageId" IS DISTINCT FROM OLD."sesMessageId" THEN
    RAISE EXCEPTION 'email: the SES message id of mail % is set once', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."attempts" < OLD."attempts" THEN
    RAISE EXCEPTION 'email: the attempts of mail % cannot go down', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'QUEUED' AND NEW."status" IN ('SENDING', 'FAILED', 'WITHDRAWN')) -- B-TH-038: WITHDRAWN
    OR (OLD."status" = 'SENDING' AND NEW."status" IN ('QUEUED', 'SENT', 'FAILED'))
    OR (OLD."status" = 'SENT' AND NEW."status" IN ('DELIVERED', 'BOUNCED', 'COMPLAINED'))
    OR (OLD."status" = 'DELIVERED' AND NEW."status" IN ('BOUNCED', 'COMPLAINED'))
    OR (OLD."status" = 'BOUNCED' AND NEW."status" = 'COMPLAINED')
    OR sent_again -- Mailbox
  ) THEN
    RAISE EXCEPTION 'email: mail % cannot move from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_email_outbound_undo_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  message_held boolean;
  person_audience text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."sendAfter" IS NOT NULL THEN
      IF NEW."messageId" IS NULL THEN
        RAISE EXCEPTION 'email: only a mail on a thread waits in an undo window (mail % names no thread message)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."sendAfter" < NEW."queuedAt" OR NEW."sendAfter" > NEW."queuedAt" + interval '1 minute' THEN
        RAISE EXCEPTION 'email: mail % waits from when it was queued for at most a minute (undo send), not until %', NEW."id", NEW."sendAfter"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" = 'WITHDRAWN' THEN
      RAISE EXCEPTION 'email: mail % is not born taken back: a person takes back a mail that waits', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."messageId" IS NOT NULL THEN
      SELECT m."held" INTO message_held FROM "Message" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."messageId";
      IF FOUND AND message_held <> (NEW."sendAfter" IS NOT NULL) THEN
        RAISE EXCEPTION 'email: mail % waits in an undo window exactly when its message is held (the message waits with it)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnById" IS NOT NULL) THEN
    RAISE EXCEPTION 'email: mail % names when and by whom it was taken back exactly when it was (WITHDRAWN)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."withdrawnAt" IS NOT NULL AND (NEW."withdrawnAt", NEW."withdrawnById") IS DISTINCT FROM (OLD."withdrawnAt", OLD."withdrawnById") THEN
      RAISE EXCEPTION 'email: when and by whom mail % was taken back are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'WITHDRAWN' AND OLD."status" <> 'WITHDRAWN' THEN
      -- Mailbox: a mail that waits for the mailbox never reached the mail service, whatever was tried: a person may still stop it.
      IF OLD."sendAfter" IS NULL AND OLD."waitingFor" IS NULL THEN -- Mailbox: AND …
        RAISE EXCEPTION 'email: mail % had no undo window; it cannot be taken back', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."attempts" > 0 AND OLD."waitingFor" IS NULL THEN -- Mailbox: AND …
        RAISE EXCEPTION 'email: mail % was already claimed for sending and may have left; it cannot be taken back', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."withdrawnAt" < NEW."queuedAt" THEN
        RAISE EXCEPTION 'email: mail % is taken back after it was queued, not at %', OLD."id", NEW."withdrawnAt"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT u."audience"::text INTO person_audience FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."withdrawnById";
      IF person_audience IS DISTINCT FROM 'OFFICE' THEN
        RAISE EXCEPTION 'email: mail % is taken back by an office person of the tenant', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_sales_order_depth_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."priorityLevel" = 'URGENT') <> (NEW."urgentReason" IS NOT NULL) OR NOT "factory_recall_words_ok"(NEW."urgentReason", 500, false) THEN
    RAISE EXCEPTION 'sales: sales order % is URGENT exactly with its reason in words (one line, at most 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."confirmationSentAt" IS NULL) <> (NEW."confirmationVersion" IS NULL) OR NEW."confirmationVersion" < 1 THEN
    RAISE EXCEPTION 'sales: sales order % names the confirmation it sent with when and its version (from 1), or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Mailbox: "sent" is taken back when the mail that carried it (queued at that very moment) did not go.
  IF TG_OP = 'UPDATE' AND OLD."confirmationSentAt" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "EmailOutbound" m WHERE m."tenantId" = NEW."tenantId" AND m."recordType" = 'SalesOrder' AND m."recordId" = NEW."id"
                        AND m."queuedAt" = OLD."confirmationSentAt" AND m."status" IN ('FAILED', 'WITHDRAWN', 'BOUNCED')) -- Mailbox: AND NOT EXISTS …
     AND (NEW."confirmationSentAt" IS NULL OR NEW."confirmationSentAt" < OLD."confirmationSentAt" OR NEW."confirmationVersion" < OLD."confirmationVersion") THEN
    RAISE EXCEPTION 'sales: sales order % sent its confirmation (version % at %); a later sending never goes back', OLD."id", OLD."confirmationVersion", OLD."confirmationSentAt"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."confirmationSentAt" IS NOT NULL
     AND (TG_OP = 'INSERT' OR (NEW."confirmationSentAt", NEW."confirmationVersion") IS DISTINCT FROM (OLD."confirmationSentAt", OLD."confirmationVersion")) THEN
    IF NEW."status" = 'PENDING_APPROVAL' THEN
      RAISE EXCEPTION 'sales: sales order % waits for a yes (PENDING_APPROVAL); its confirmation is sent once it is CONFIRMED', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_recall_not_future"(NEW."confirmationSentAt") THEN
      RAISE EXCEPTION 'sales: sales order % sent its confirmation in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "GeneratedDocument" d
                    WHERE d."tenantId" = NEW."tenantId" AND d."recordType" = 'SalesOrder' AND d."recordId" = NEW."id"
                      AND d."kind" = 'ORDER_CONFIRMATION' AND d."version" = NEW."confirmationVersion") THEN
      RAISE EXCEPTION 'sales: sales order % sent confirmation version %, which is no ORDER_CONFIRMATION document of it', NEW."id", NEW."confirmationVersion"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
