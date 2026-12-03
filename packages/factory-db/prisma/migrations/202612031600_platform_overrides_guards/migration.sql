-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Lane owr-, BASE: owr-b-61 — THE OVERRIDE KIT, wave 0 of design/finish-audit-2026-12-03/plan-overrides.md. The Owner, 2026-12-04:
-- "in manufacturing, everything should be able to be overridden." A business check is a warning the person may pass with "Do it
-- anyway…" and a reason; a hard stop stays only for the walls, money / database integrity and rights (and the four eyes he kept).
-- apps/factory-api checks first (platform/overrides passChecks); a database trigger that refuses a BUSINESS case reads the same
-- override here, so the act passes both layers. A trigger that guards a wall or integrity never asks — it stays as it is.
--
-- NEW here:
--   factory_override_allow(codes, reason)   SECURITY DEFINER with a fixed search path (as factory_chat_person); EXECUTE for the
--                                           four runtime roles only. The command calls it ONLY after its checks passed with a
--                                           reason: it refuses a reason under 3 (or over 500) characters and a code that is not
--                                           UPPER_SNAKE (1 to 20 codes), then sets two TRANSACTION-LOCAL settings,
--                                           factory.override_codes (the codes, joined with commas, kept across calls in the
--                                           same transaction) and factory.override_reason. They end with the transaction.
--                                           set_config stays locked for the runtime roles (lockSetConfigSql; the boot check
--                                           `setConfigLocked`): this function is the one way to these two settings.
--   factory_override_allows(code)           STABLE: true only while a reason is set AND the code is listed. A business
--                                           trigger asks it before it refuses: `IF NOT "factory_override_allows"('CODE') THEN
--                                           RAISE … END IF`.

CREATE FUNCTION "factory_override_allow"(p_codes text[], p_reason text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reason text := btrim(coalesce(p_reason, ''));
  held text := NULLIF(current_setting('factory.override_codes', true), '');
  code text;
  codes text[];
BEGIN
  IF char_length(reason) < 3 OR char_length(reason) > 500 THEN
    RAISE EXCEPTION 'An override needs a reason of 3 to 500 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_codes IS NULL OR cardinality(p_codes) < 1 OR cardinality(p_codes) > 20 THEN
    RAISE EXCEPTION 'An override names 1 to 20 codes.' USING ERRCODE = '22023';
  END IF;
  FOREACH code IN ARRAY p_codes LOOP
    IF code IS NULL OR code !~ '^[A-Z][A-Z0-9_]{1,63}$' THEN
      RAISE EXCEPTION 'An override code is written UPPER_SNAKE.' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  codes := ARRAY(SELECT DISTINCT entry FROM unnest(coalesce(string_to_array(held, ','), '{}'::text[]) || p_codes) AS entry ORDER BY entry);
  PERFORM set_config('factory.override_codes', array_to_string(codes, ','), true);
  PERFORM set_config('factory.override_reason', reason, true);
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION "factory_override_allow"(text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_override_allow"(text[], text) TO "factory_runtime", "factory_floor_runtime", "factory_partner_runtime", "factory_platform";

CREATE FUNCTION "factory_override_allows"(p_code text)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT char_length(btrim(coalesce(current_setting('factory.override_reason', true), ''))) >= 3
    AND coalesce(p_code = ANY (string_to_array(NULLIF(current_setting('factory.override_codes', true), ''), ',')), false)
$$;
REVOKE ALL ON FUNCTION "factory_override_allows"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_override_allows"(text) TO "factory_runtime", "factory_floor_runtime", "factory_partner_runtime", "factory_platform";
