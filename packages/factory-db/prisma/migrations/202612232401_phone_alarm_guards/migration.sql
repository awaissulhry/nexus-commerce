-- Written by hand (Prisma does not model checks, partial unique indexes or triggers), after the generated
-- 202612232400_phone_alarm_schema and before the policy migration. When the migrations are renumbered, keep this file as it is under its
-- new timestamp.
--
-- The alarm on a phone that sleeps. apps/factory-api checks all of this first (platform/auth/floor/alarm, modules/production/calls/ring);
-- these rules are the last word, for every login, the owner included. Every refusal is a check_violation (SQLSTATE 23514); its words name
-- no person.
--
--   PhoneAlarm   the phone it is for never changes; its push address and its sealed keys (a secret of purpose `notifications.push`) stand
--                there exactly while it is ON; it is turned on only for the one person of a phone of their own (Device.mode PHONE); one
--                address rings for one phone.
--   CallAlarm    the call it is for never changes; its rounds never go back; it is quiet with a reason, and the alarm of a call that is over has no
--                next round (one that is quiet because somebody comes may wake again).
--   CallRing     one phone: of the floor, or of an office person, exactly one of them, never changed; what a phone said it showed stays.
--   None of the three is ever deleted or truncated.
--
-- USED FROM AN EARLIER WAVE, as they are: "factory_notify_refuse_truncate", "factory_notify_never_deleted" (…_notify_depth_w2b_guards) and
-- "factory_recall_not_future" (…_recall_claims_w2b_guards). No earlier function is made again.

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['PhoneAlarm', 'CallAlarm', 'CallRing'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "factory_notify_refuse_truncate"()', name || '_no_truncate', name);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "factory_notify_never_deleted"()', name || '_never_deleted', name);
  END LOOP;
END
$$;

-- =====================================================================================================================
-- PhoneAlarm
CREATE FUNCTION "factory_phone_alarm_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  secret_purpose text;
  phone record;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."deviceId", NEW."siteId", NEW."createdAt") IS DISTINCT FROM (OLD."deviceId", OLD."siteId", OLD."createdAt") THEN
    RAISE EXCEPTION 'alarm: the phone of alarm % never changes', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state" = 'ON' THEN
    IF NEW."endpoint" IS NULL OR NEW."keysSecretId" IS NULL OR NEW."turnedOnAt" IS NULL THEN
      RAISE EXCEPTION 'alarm: alarm % is on, so it has its push address, its sealed keys and when it was turned on', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."endpoint" !~ '^https://[^[:space:][:cntrl:]]+$' OR char_length(NEW."endpoint") > 2048 THEN
      RAISE EXCEPTION 'alarm: the push address of alarm % is an https address, at most 2048 characters', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."endpoint" IS NOT NULL OR NEW."keysSecretId" IS NOT NULL THEN
    RAISE EXCEPTION 'alarm: alarm % is not on, so it keeps no push address and no keys', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_not_future"(NEW."turnedOnAt") OR NOT "factory_recall_not_future"(NEW."lastSentAt") OR NOT "factory_recall_not_future"(NEW."lastFailedAt")
     OR NOT "factory_recall_not_future"(NEW."lastShownAt") OR NOT "factory_recall_not_future"(NEW."reportedAt") THEN
    RAISE EXCEPTION 'alarm: what happened to alarm % is not in the future', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  -- Turned on (or on for another person, or with other keys): only on a phone of their own, with keys of the right purpose.
  IF NEW."state" = 'ON' AND (TG_OP = 'INSERT' OR OLD."state" <> 'ON' OR NEW."workerId" <> OLD."workerId" OR NEW."keysSecretId" IS DISTINCT FROM OLD."keysSecretId") THEN
    SELECT d."mode", d."personalWorkerId" INTO phone FROM "Device" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."deviceId";
    IF FOUND AND (phone."mode" <> 'PHONE' OR phone."personalWorkerId" IS DISTINCT FROM NEW."workerId") THEN
      RAISE EXCEPTION 'alarm: alarm % is turned on only by the one person whose own phone it is', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."purpose" INTO secret_purpose FROM "SecretValue" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."keysSecretId";
    IF FOUND AND secret_purpose <> 'notifications.push' THEN
      RAISE EXCEPTION 'alarm: the keys of alarm % are a secret of purpose notifications.push (not %)', NEW."id", secret_purpose USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "PhoneAlarm_guard" AFTER INSERT OR UPDATE ON "PhoneAlarm"
  FOR EACH ROW EXECUTE FUNCTION "factory_phone_alarm_guard"();

-- One address rings for one phone: a browser that is enrolled as another phone turns the first one off.
CREATE UNIQUE INDEX "PhoneAlarm_one_live_endpoint" ON "PhoneAlarm" ("tenantId", "endpoint") WHERE "state" = 'ON';

-- =====================================================================================================================
-- CallAlarm
CREATE FUNCTION "factory_call_alarm_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."callId", NEW."siteId", NEW."createdAt") IS DISTINCT FROM (OLD."callId", OLD."siteId", OLD."createdAt") THEN
      RAISE EXCEPTION 'alarm: the call of alarm % never changes', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."rounds" < OLD."rounds" THEN
      RAISE EXCEPTION 'alarm: the rounds of alarm % never go back', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."rounds" < 0 OR (NEW."rounds" = 0) <> (NEW."lastRoundAt" IS NULL) THEN
    RAISE EXCEPTION 'alarm: alarm % says when it rang exactly when it rang', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."endedAt" IS NULL) <> (NEW."endReason" IS NULL) THEN
    RAISE EXCEPTION 'alarm: alarm % ended with its reason, or it did not end', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."nextRoundAt" IS NOT NULL AND NEW."endReason" IN ('SOLVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'alarm: the call of alarm % is over, so it does not ring again', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "CallAlarm_guard" AFTER INSERT OR UPDATE ON "CallAlarm"
  FOR EACH ROW EXECUTE FUNCTION "factory_call_alarm_guard"();

-- =====================================================================================================================
-- CallRing
ALTER TABLE "CallRing" ADD CONSTRAINT "CallRing_one_phone" CHECK (("phoneAlarmId" IS NULL) <> ("pushSubscriptionId" IS NULL));
ALTER TABLE "CallRing" ADD CONSTRAINT "CallRing_rounds" CHECK ("rounds" >= 1);

CREATE FUNCTION "factory_call_ring_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."alarmId", NEW."siteId", NEW."phoneAlarmId", NEW."pushSubscriptionId", NEW."createdAt") IS DISTINCT FROM (OLD."alarmId", OLD."siteId", OLD."phoneAlarmId", OLD."pushSubscriptionId", OLD."createdAt") THEN
    RAISE EXCEPTION 'alarm: the alarm and the phone of ring % never change', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."rounds" < OLD."rounds" THEN
    RAISE EXCEPTION 'alarm: the rounds of ring % never go back', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."shownAt" IS NOT NULL AND NEW."shownAt" IS DISTINCT FROM OLD."shownAt" THEN
    RAISE EXCEPTION 'alarm: when the phone of ring % first showed it stays', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "CallRing_guard" AFTER UPDATE ON "CallRing"
  FOR EACH ROW EXECUTE FUNCTION "factory_call_ring_guard"();
