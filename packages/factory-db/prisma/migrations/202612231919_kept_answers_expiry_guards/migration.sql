-- Written by hand. When the migrations are renumbered, keep this file as it is under its new timestamp.
--
-- What a command answered is kept thirty days, so that a press that comes twice is done once ("IdempotencyReceipt"."expiresAt"). The answer
-- holds what the screen showed: names, addresses, phones. After its day nothing needs it, and nothing took it away.
--
-- "factory_kept_answers_away": the one door to delete them. The runtime roles still have no DELETE grant on the ledger: this function takes
-- only answers whose day has passed (its trigger asks it too), only of the tenant that calls, only answers to PEOPLE. The system's own stay:
-- they say that something was done once for good (a mail that was sent), whenever the same event comes again.

CREATE FUNCTION "factory_kept_answers_away"(at_most integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  tenant CONSTANT uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  -- core/context.ts SYSTEM_ACTOR_ID: the system's own commands.
  the_system CONSTANT uuid := '00000000-0000-7000-8000-000000000000';
  gone integer;
BEGIN
  IF tenant IS NULL OR NULLIF(current_setting('factory.party_id', true), '') IS NOT NULL OR NULLIF(current_setting('factory.site_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'kept answers: only the tenant''s own system takes them away'
      USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public."IdempotencyReceipt" r
   WHERE r."id" IN (
     SELECT x."id" FROM public."IdempotencyReceipt" x
      WHERE x."tenantId" = tenant AND x."expiresAt" <= now() AND x."actorId" <> the_system
      ORDER BY x."expiresAt" LIMIT greatest(0, least(at_most, 10000)));
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END
$$;
REVOKE ALL ON FUNCTION "factory_kept_answers_away"(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_kept_answers_away"(integer) TO "factory_runtime";
