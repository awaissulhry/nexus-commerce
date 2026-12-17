-- Session 5 of the Owner round 2026-12-17 (wish N23: the team leader talks with the brand, always through the office; Owner pick
-- Q1 = A: ONE chat the office opens, is always in, reads all and can close; and N24's two pieces of schema: the team's room and
-- what a floor post is). ADDITIVE: the guards of the new tables of …_chat_floor_bridge_schema (202612181303), and the thread
-- record check widened to the team's room.
--
-- factory_chat_is_floor_bridge     NEW helper (SECURITY DEFINER): is this chat group a floor bridge? The partner role has no
--                                  grant on ChatFloorBridge, so the question is asked here; it answers yes or no only.
-- ChatFloorBridge                  NEW guard: made of a group that is not deleted, the company the group's own (a tenant-wide
--                                  group: a company of the tenant), the order (when set) of the same customer and company (the
--                                  reference), by an active office person. Never changed or removed; TRUNCATE refused.
-- ChatFloorMember                  NEW guard: added in a bridge whose group is not deleted, not ended; the worker ACTIVE (the
--                                  references pin their site to the bridge's company); the shown name 1 to 40 characters, no
--                                  space at either end; added by an active office person. Only the end changes (once, with
--                                  when and who, an active office person); never removed; TRUNCATE refused. One open row per
--                                  bridge and worker (ChatFloorMember_one_open).
-- TeamRoom                         NEW guard: never changed or removed; TRUNCATE refused (the references pin the team to the
--                                  room's site and the site to its company).
-- ChatGroup, ChatGroupMember       NEW triggers (nothing earlier is redefined): a portal session never changes a bridge's group
--                                  (name, tone, icon, picture, deletion) and never adds or takes out a person of a bridge (the
--                                  office keeps who is in it: Q1 = A). The office login is not limited here.
-- Thread                           REDEFINES factory_thread_chat_record_check (…_owr_chat_rest_guards, 202611290111, its only
--                                  body), WORD FOR WORD, plus a branch: 'TeamRoom', the thread of a team room of the tenant, on
--                                  the room's site and company, never a party's. Thread_chat_record is made again with the
--                                  record type in its WHEN list (dropped and made in this one migration).
-- Message                          NEW guard Message_floor_kind (AFTER INSERT, WHEN floorKind is set): only on a message of a
--                                  floor room's, a team room's or a floor bridge's thread, or of a work order's thread for the
--                                  floor (forFloor). Never changed after the insert: a message is append-only already
--                                  (Message_append_only; the erasure and the release keep every other column, floorKind with
--                                  them).
-- Every existing row passes (the tables and the column are new; no thread has the record type 'TeamRoom').

-- =====================================================================================================================
-- Helpers.

-- Is this chat group a floor bridge (a ChatFloorBridge row of the group)? Asked by the guards below for any login (the partner
-- role reads no bridge row). Answers about the scope's tenant only (another tenant's group: false).
CREATE FUNCTION "factory_chat_is_floor_bridge"(p_tenant uuid, p_group uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
BEGIN
  IF p_tenant IS NULL OR p_group IS NULL OR (scope_tenant IS NOT NULL AND scope_tenant <> p_tenant) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public."ChatFloorBridge" b WHERE b."tenantId" = p_tenant AND b."groupId" = p_group);
END
$$;
REVOKE ALL ON FUNCTION "factory_chat_is_floor_bridge"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_chat_is_floor_bridge"(uuid, uuid) TO "factory_partner_runtime", "factory_runtime";

-- =====================================================================================================================
-- ChatFloorBridge (chat.prisma; session 5 N23): a chat group the office opened with the floor.
--   INSERT     the group (the reference: of the row's party) not deleted; the company the group's own, or — a group with no
--              company (a tenant-wide customer) — a company of the tenant; opened by an active office person.
--   UPDATE, DELETE  refused (closing is the thread's status; "delete" is the group's mark). TRUNCATE refused.
CREATE FUNCTION "factory_chat_floor_bridge_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  group_company uuid;
  group_deleted timestamptz;
  person record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'chat: a chat with the floor is never changed or removed (% refused); close its conversation instead', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT g."companyId", g."deletedAt" INTO group_company, group_deleted
    FROM "ChatGroup" g WHERE g."tenantId" = NEW."tenantId" AND g."id" = NEW."groupId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: a chat with the floor is a chat group of the tenant'
      USING ERRCODE = 'check_violation';
  END IF;
  IF group_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'chat: the group is deleted; it is not opened with the floor'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (group_company IS NOT NULL AND NEW."companyId" <> group_company)
     OR (group_company IS NULL AND NOT "factory_chat_company_in_tenant"(NEW."tenantId", NEW."companyId")) THEN
    RAISE EXCEPTION 'chat: a chat with the floor is of the group''s own company'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."openedById", NEW."partyId") p;
  IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
    RAISE EXCEPTION 'chat: a chat with the floor is opened by an active office person'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatFloorBridge_guard" AFTER INSERT OR UPDATE OR DELETE ON "ChatFloorBridge"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_floor_bridge_guard"();
CREATE TRIGGER "ChatFloorBridge_no_truncate" BEFORE TRUNCATE ON "ChatFloorBridge"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- ChatFloorMember (chat.prisma; session 5 N23): one floor person in a bridge, under the name the brand reads.
--   INSERT     not ended; the bridge's group not deleted; the worker ACTIVE (the references: the worker on the row's site, the
--              site of the bridge's company); the shown name 1 to 40 characters with no space at either end; added by an active
--              office person.
--   UPDATE     an UPDATE that changes nothing passes; the bridge, party, company, site, worker, shown name and adding never
--              change; ended once (when and who, both, not before the person was added; by an active office person); an ended
--              row never changes.
--   DELETE     refused (taken out = ended). TRUNCATE refused.
--   One open row per bridge and worker: the partial unique index ChatFloorMember_one_open.
CREATE FUNCTION "factory_chat_floor_member_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  group_deleted timestamptz;
  worker_status text;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chat: a floor person is taken out of a chat by ending the row, never by removing it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."endedAt" IS NOT NULL OR NEW."endedById" IS NOT NULL THEN
      RAISE EXCEPTION 'chat: a floor person added to a chat is in it (not ended)'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT g."deletedAt" INTO group_deleted FROM "ChatGroup" g WHERE g."tenantId" = NEW."tenantId" AND g."id" = NEW."groupId";
    IF group_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'chat: the group is deleted; nobody is added to it'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text INTO worker_status FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workerId";
    IF worker_status IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'chat: a floor person added to a chat is an active worker'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."shownName" <> btrim(NEW."shownName") OR char_length(NEW."shownName") NOT BETWEEN 1 AND 40 THEN
      RAISE EXCEPTION 'chat: the name a customer reads for a floor person is 1 to 40 characters, with no space at either end'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."addedById", NEW."partyId") p;
    IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
      RAISE EXCEPTION 'chat: a floor person is added to a chat by an active office person'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."id", NEW."groupId", NEW."partyId", NEW."companyId", NEW."siteId", NEW."workerId", NEW."shownName", NEW."addedById", NEW."addedAt")
     IS DISTINCT FROM (OLD."id", OLD."groupId", OLD."partyId", OLD."companyId", OLD."siteId", OLD."workerId", OLD."shownName", OLD."addedById", OLD."addedAt") THEN
    RAISE EXCEPTION 'chat: the chat, person, shown name and adding of floor member row % never change', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'chat: floor member row % is ended; it never changes', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."endedAt" IS NULL OR NEW."endedById" IS NULL OR NEW."endedAt" < NEW."addedAt" THEN
    RAISE EXCEPTION 'chat: floor member row % is ended with when and who, both, not before the person was added', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."endedById", NEW."partyId") p;
  IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
    RAISE EXCEPTION 'chat: a floor person is taken out of a chat by an active office person'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatFloorMember_guard" AFTER INSERT OR UPDATE OR DELETE ON "ChatFloorMember"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_floor_member_guard"();
CREATE TRIGGER "ChatFloorMember_no_truncate" BEFORE TRUNCATE ON "ChatFloorMember"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();
CREATE UNIQUE INDEX "ChatFloorMember_one_open" ON "ChatFloorMember" ("tenantId", "groupId", "workerId") WHERE "endedAt" IS NULL;

-- =====================================================================================================================
-- TeamRoom (chat.prisma; session 5 N24): the room of one team. Made by the office or the API as the tenant's system (one per
-- team: the unique key; the team on the room's site, the site of its company: the references); never changed or removed, by any
-- login. TRUNCATE refused.
CREATE FUNCTION "factory_team_room_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'chat: the room of a team is never changed or removed (% refused)', TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER "TeamRoom_guard" BEFORE UPDATE OR DELETE ON "TeamRoom"
  FOR EACH ROW EXECUTE FUNCTION "factory_team_room_guard"();
CREATE TRIGGER "TeamRoom_no_truncate" BEFORE TRUNCATE ON "TeamRoom"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- ChatGroup and ChatGroupMember (chat.prisma): the office keeps a bridge (Q1 = A). NEW triggers; the groups' and members' own
-- guards (…_owr_chat_rest_guards, …_owr_chat_group_company_guards) stay as they are.
--   ChatGroup        a portal session (factory_partner_runtime) never changes a group that is a floor bridge.
--   ChatGroupMember  a portal session never adds a person to a floor bridge's group, nor takes one out.
CREATE FUNCTION "factory_chat_bridge_office_keeps"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  group_id uuid;
BEGIN
  IF current_user <> 'factory_partner_runtime' THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'ChatGroup' THEN
    group_id := NEW."id";
  ELSE
    group_id := NEW."groupId";
  END IF;
  IF "factory_chat_is_floor_bridge"(NEW."tenantId", group_id) THEN
    RAISE EXCEPTION 'chat: the factory keeps who is in a chat with its floor, its name and its picture'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatGroup_bridge_office_keeps" AFTER UPDATE ON "ChatGroup"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_bridge_office_keeps"();
CREATE TRIGGER "ChatGroupMember_bridge_office_keeps" AFTER INSERT OR UPDATE ON "ChatGroupMember"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_bridge_office_keeps"();

-- =====================================================================================================================
-- Thread (threads.prisma): REDEFINES factory_thread_chat_record_check (…_owr_chat_rest_guards, 202611290111, its only body),
-- word for word, plus the team room.
--   'ChatGroup'  the thread of a group of the tenant (recordId its id; one this session can read: the office makes threads), of
--                the group's party and company, on no site.
--   'FloorRoom'  the thread of a floor room of the tenant, on the room's site and company, never a party's (the customer never
--                reads the floor chat).
--   'TeamRoom'   NEW: the thread of a team room of the tenant, on the room's site and company, never a party's (the customer
--                never reads the team's room).
-- Checked when the thread is made and when its party is set (set once: Thread_guard). The record type and id never change
-- (Thread_guard).
CREATE OR REPLACE FUNCTION "factory_thread_chat_record_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  group_party uuid;
  group_company uuid;
  room_site uuid;
  room_company uuid;
BEGIN
  IF NEW."recordType" = 'ChatGroup' THEN
    SELECT g."partyId", g."companyId" INTO group_party, group_company FROM "ChatGroup" g WHERE g."tenantId" = NEW."tenantId" AND g."id" = NEW."recordId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'threads: thread % is the conversation of a chat group of the tenant', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."partyId" IS DISTINCT FROM group_party OR NEW."companyId" IS DISTINCT FROM group_company OR NEW."siteId" IS NOT NULL THEN
      RAISE EXCEPTION 'threads: the conversation of a chat group (thread %) is of the group''s customer and company, on no site', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."recordType" = 'FloorRoom' THEN
    SELECT r."siteId", r."companyId" INTO room_site, room_company FROM "FloorRoom" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'threads: thread % is the conversation of a floor room of the tenant', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."siteId" IS DISTINCT FROM room_site OR NEW."companyId" IS DISTINCT FROM room_company OR NEW."partyId" IS NOT NULL THEN
      RAISE EXCEPTION 'threads: the conversation of a floor room (thread %) is on the room''s site and company, never a customer''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  -- Session 5 N24: the team's room.
  ELSIF NEW."recordType" = 'TeamRoom' THEN
    SELECT r."siteId", r."companyId" INTO room_site, room_company FROM "TeamRoom" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'threads: thread % is the conversation of a team room of the tenant', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."siteId" IS DISTINCT FROM room_site OR NEW."companyId" IS DISTINCT FROM room_company OR NEW."partyId" IS NOT NULL THEN
      RAISE EXCEPTION 'threads: the conversation of a team room (thread %) is on the room''s site and company, never a customer''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER "Thread_chat_record" ON "Thread";
CREATE TRIGGER "Thread_chat_record" AFTER INSERT OR UPDATE OF "partyId" ON "Thread"
  FOR EACH ROW WHEN (NEW."recordType" IN ('ChatGroup', 'FloorRoom', 'TeamRoom'))
  EXECUTE FUNCTION "factory_thread_chat_record_check"();

-- =====================================================================================================================
-- Message (threads.prisma; session 5 N24): what a floor post is, only in the floor's conversations.
--   INSERT    with floorKind: its thread a floor room's ('FloorRoom'), a team room's ('TeamRoom'), a floor bridge's (a
--             'ChatGroup' thread whose group is a ChatFloorBridge), or a work order's ('WorkOrder') with the message for the
--             floor (forFloor). Never changed afterwards (Message_append_only).
CREATE FUNCTION "factory_message_floor_kind_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  thread_type text;
  thread_record uuid;
BEGIN
  SELECT t."recordType", t."recordId" INTO thread_type, thread_record FROM "Thread" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."threadId";
  IF thread_type IN ('FloorRoom', 'TeamRoom')
     OR (thread_type = 'WorkOrder' AND NEW."forFloor")
     OR (thread_type = 'ChatGroup' AND "factory_chat_is_floor_bridge"(NEW."tenantId", thread_record)) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'threads: message % says what a floor post is only in a conversation of the floor', NEW."id"
    USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "Message_floor_kind" AFTER INSERT ON "Message"
  FOR EACH ROW WHEN (NEW."floorKind" IS NOT NULL)
  EXECUTE FUNCTION "factory_message_floor_kind_check"();
