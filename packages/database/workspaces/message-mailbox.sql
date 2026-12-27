-- Messages — which business and which source a reading address belongs to, for a mail that has just arrived.
--
-- A mail names only an address, and the receiver has no business yet, so row-level security hides every MessageSource row
-- from it. An address belongs to one business (unique over all of them), so this answers one row or none:
--
--   * only for verified ingress: a call with a signed-in person (nexus.actor_id) is refused, so nobody can ask from the
--     app who owns an address;
--   * only the business id and the source id: never a name, a label or another address;
--   * a source that is switched off, or a business that is not active, answers nothing.
--
-- SECURITY DEFINER so it can read before a business is known; EXECUTE to the runtime role only.
CREATE OR REPLACE FUNCTION nexus_message_mailbox(mail_address text)
RETURNS TABLE ("workspaceId" text, "sourceId" text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('nexus.actor_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Mailbox lookup is only available to verified ingress' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT s."workspaceId", s.id FROM "MessageSource" s JOIN "Workspace" w ON w.id = s."workspaceId"
    WHERE s.address = lower(btrim(mail_address)) AND s."isOn" AND w.status = 'active';
END $$;
REVOKE ALL ON FUNCTION nexus_message_mailbox(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nexus_message_mailbox(text) TO nexus_workspace_runtime;
