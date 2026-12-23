-- Written by hand (Prisma does not model checks or triggers), after 202612232402_phone_alarm_no_and_keys_schema and before the policy
-- migration. When the migrations are renumbered, keep this file as it is under its new timestamp.
--
-- The alarm on a phone that sleeps: how long it is kept, and two small rules.
--
--   A TERM. Which person's phone showed which call, and when, is needed to look at an accident and to find a phone that does not ring; after 90
--   days it is nobody's business. So these rows may be deleted from then on, and never before: a ring and an alarm 90 days after they were made,
--   a phone's own row 90 days after it last changed and only while its alarm is not on. TRUNCATE stays refused.
--   (apps/factory-api production/calls/phone-ring/forget deletes them every night.)
--
--   The fingerprint of the server's key is a fingerprint: 22 letters of base64url, never a key. What somebody said is not in the future.
--
-- USED FROM AN EARLIER WAVE, as it is: "factory_recall_not_future" (…_recall_claims_w2b_guards). REPLACES the three triggers
-- "…_never_deleted" of 202612232401_phone_alarm_guards; no earlier function is changed.

DROP TRIGGER "PhoneAlarm_never_deleted" ON "PhoneAlarm";
DROP TRIGGER "CallAlarm_never_deleted" ON "CallAlarm";
DROP TRIGGER "CallRing_never_deleted" ON "CallRing";

CREATE FUNCTION "factory_call_alarm_kept_for_its_term"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."createdAt" > now() - interval '90 days' THEN
    RAISE EXCEPTION 'alarm: % % is kept for 90 days', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END
$$;

CREATE FUNCTION "factory_phone_alarm_kept_for_its_term"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."state" = 'ON' THEN
    RAISE EXCEPTION 'alarm: the alarm of phone % is on, so its row stays (turn it off)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."updatedAt" > now() - interval '90 days' THEN
    RAISE EXCEPTION 'alarm: the alarm of phone % is kept for 90 days', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER "CallAlarm_term" BEFORE DELETE ON "CallAlarm"
  FOR EACH ROW EXECUTE FUNCTION "factory_call_alarm_kept_for_its_term"();
CREATE TRIGGER "CallRing_term" BEFORE DELETE ON "CallRing"
  FOR EACH ROW EXECUTE FUNCTION "factory_call_alarm_kept_for_its_term"();
CREATE TRIGGER "PhoneAlarm_term" BEFORE DELETE ON "PhoneAlarm"
  FOR EACH ROW EXECUTE FUNCTION "factory_phone_alarm_kept_for_its_term"();

ALTER TABLE "PhoneAlarm" ADD CONSTRAINT "PhoneAlarm_keyPrint" CHECK ("keyPrint" IS NULL OR "keyPrint" ~ '^[A-Za-z0-9_-]{22}$');

CREATE FUNCTION "factory_phone_alarm_said_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT "factory_recall_not_future"(NEW."declinedAt") THEN
    RAISE EXCEPTION 'alarm: what was said of alarm % is not in the future', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state" = 'ON' AND NEW."declinedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'alarm: alarm % is on, so its person did not say no', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PhoneAlarm_said_guard" AFTER INSERT OR UPDATE ON "PhoneAlarm"
  FOR EACH ROW EXECUTE FUNCTION "factory_phone_alarm_said_guard"();
