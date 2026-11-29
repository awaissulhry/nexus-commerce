-- Written by hand (Prisma does not model triggers), after the generated 202611290110_owr_wave1_schema and before the policy
-- migration (202611290113_owr_wave1_policies). When the migrations are renumbered, keep this file as it is under its new
-- timestamp.

-- Lane owr- "the order workflow, the rest", BASE schema wave 1, half A (owr-b-1 DB-A; LF2 plan.md (the Owner's yes of
-- 2026-11-29 ~23:00), D1 a, D2, D13; build/briefs/owr-b-1-dba.md a.5; S1's ask of 2026-11-29 23:08, S2's of 23:11 and S5's of
-- 23:14 in LF2/shared-asks.md). apps/factory-api checks all of this first and answers in words (S1 the chat, S2 the orders,
-- S3 the structures, S4 the products and the tech pack, S5 the floor); these rules are the last word, for every login, the
-- owner included. The refusals are check_violation (SQLSTATE 23514, a move of a frozen row a restrict_violation as its
-- neighbours'), plain sentences that reach the screen as 409s; they name no customer (the brand wall: "One brand must not be
-- able to see anything related to any other brand") and no person. The checks are AFTER triggers (the policies speak first);
-- the append-only triggers and the help call's customer ask are BEFORE, as their neighbours'. A rule that reads another row
-- reads only what the role that fires it may read; a person is asked of factory_chat_person (SECURITY DEFINER: a portal
-- session cannot read an office person's row) which answers only "an office person", "a portal person of THIS party" or
-- nothing, never which customer. Two keys are partial unique indexes (a duplicate is a unique_violation that names the index;
-- the API says it in words first): ChatGroupMember_one_open and OrderPortalPerson_one_open.
--
-- NEW here:
--   factory_chat_person                          (helper, SECURITY DEFINER with a fixed search path, the privacy erasure door's
--                                                pattern; EXECUTE for factory_runtime and factory_partner_runtime): is this
--                                                user an OFFICE person of the tenant, a PORTAL person of the given party, or
--                                                neither (another party's, unknown); active (ACTIVE) and usable (ACTIVE or
--                                                INVITED).
--   factory_chat_refuse_change                   the append-only refusal of the chat's ledgers (ChatMention, MessageErasure,
--                                                MessageHide) and of FloorSuggestionSeen: triggers <Table>_append_only (BEFORE
--                                                UPDATE OR DELETE) and <Table>_no_truncate (BEFORE TRUNCATE).
--   factory_owr_refuse_truncate                  TRUNCATE refused on the other new tables.
--   factory_chat_group_guard                     + triggers ChatGroup_guard, ChatGroup_no_truncate: a name of 1 to 60 trimmed; the
--                                                tone and the icon of the design's lists (a CHECK list here, not an enum: a
--                                                new tone is a widened list); born at version 1, not deleted; the company its
--                                                party's (a tenant-wide party: a company of the tenant or none); made by an
--                                                active office person or an active portal person of its party (a portal
--                                                session: one of its own people); the party, company, maker and creation never
--                                                change; the version goes up by one; deleted with when and who, both or
--                                                neither, once, then the group changes no more; the picture a PHOTO of this
--                                                group shared with its party, available; a portal session changes only the
--                                                name, tone, icon, picture, the deletion and the version; no DELETE.
--   factory_chat_group_member_guard              + triggers ChatGroupMember_guard, ChatGroupMember_no_truncate; index
--                                                ChatGroupMember_one_open: one open row per group and person; added to a
--                                                group that is not deleted; the person an office person or a portal person of
--                                                the group's party (active or invited); added by an active one (a portal
--                                                session: its own people); ended with when and who, both, once, not before it
--                                                was added, then never changed; the group, party, person and adding never
--                                                change; no DELETE. (The member's party = the group's: the reference
--                                                ChatGroupMember_tenantId_partyId_groupId_fkey.)
--   factory_chat_mention_check                   + triggers ChatMention_check, ChatMention_append_only, ChatMention_no_truncate:
--                                                the party the message's own (null on an internal note); the person named an
--                                                office person, or (on a shared message) a portal person of its party, active
--                                                or invited; a portal session names people only in its own party's posts
--                                                (INBOUND, author PARTY). (The message of its thread: the reference.)
--   factory_message_erasure_check                + triggers MessageErasure_check, MessageErasure_append_only,
--                                                MessageErasure_no_truncate: the party the message's own; erased by an active
--                                                office person (any message: the right is the API's, the owner role, D1 a) or
--                                                an active portal person of the message's party, and then only a message its
--                                                party posted or sent (INBOUND, author PARTY); a portal session only as one of
--                                                its own people.
--   factory_message_hide_check                   + triggers MessageHide_check, MessageHide_append_only, MessageHide_no_truncate:
--                                                hidden by an active office person (no party) or an active portal person of
--                                                the row's party (then the thread's: the reference), and a portal person only
--                                                a message shared with that party.
--   factory_order_portal_person_guard            + triggers OrderPortalPerson_guard, OrderPortalPerson_no_truncate; index
--                                                OrderPortalPerson_one_open: one open row per order and person; a SalesOrder or
--                                                a PortalOrderRequest of the row's party (one this session can read); the
--                                                person a portal person of that party (active or invited), added by an active
--                                                office person or portal person of the party (a portal session: its own
--                                                people); ended with when and who, both, once, not before it was added, then
--                                                never changed; nothing else changes; no DELETE.
--   factory_floor_room_guard                     + triggers FloorRoom_guard (BEFORE UPDATE OR DELETE), FloorRoom_no_truncate: a
--                                                room is never changed or deleted. (One per site: its unique key; the site
--                                                with its company: the reference.)
--   factory_thread_chat_record_check             + trigger Thread_chat_record (AFTER INSERT OR UPDATE OF "partyId" ON "Thread",
--                                                WHEN the record type is 'ChatGroup' or 'FloorRoom'): a group's conversation is
--                                                the thread of a group of the tenant, of its party and company, on no site; a
--                                                floor room's is the thread of a room of the tenant, on its site and company,
--                                                never a party's. Thread_guard (…_threads_guards) stays as it is.
--   factory_style_artwork_guard                  + triggers StyleArtwork_guard, StyleArtwork_no_truncate: born in (not taken
--                                                out) at version 1; the style, revision and creation never change; the version
--                                                goes up by one; its place 0 or more; what 1 to 60 trimmed; the place a key of
--                                                1 to 20 letters, a lower-case letter first; width and height 1 to 2000 mm;
--                                                the colour reference 1 to 40 trimmed; taken out with when and who (an active
--                                                office person), both or neither (put back: both cleared); at most 12 rows in
--                                                per style (under a lock per style); the file a picture or a drawing (PHOTO,
--                                                DOCUMENT or ATTACHMENT) of the style or of one of its revisions, not deleted
--                                                or quarantined; no DELETE.
--   factory_customer_file_ask_guard              + triggers CustomerFileAsk_guard, CustomerFileAsk_no_truncate: born open at
--                                                version 1; what 1 to 200 trimmed; an order (SalesOrder or PortalOrderRequest)
--                                                of the ask's party and company; asked by an active portal person of the
--                                                party; the order, party, company, words, day, asker and creation never change;
--                                                the version goes up by one; the answer (file, when, who) all three or none,
--                                                once, by an active office person, a file of the ask's order shared with its
--                                                party and available, not before the ask; withdrawn once, never answered after,
--                                                never withdrawn once answered; a portal session changes only withdrawnAt and
--                                                the version; no DELETE.
--   factory_order_structure_route_check          + trigger OrderStructure_route_check (AFTER INSERT OR UPDATE OF "routeKind",
--                                                "routeTemplateId"): a ready-made route exactly with TEMPLATE; when named or
--                                                changed, an OPEN ready-made route of the structure's company or of the whole
--                                                factory. OrderStructure_guard (…_order_structures_guards) stays as it is.
--   factory_order_structure_step_check           + triggers OrderStructureStep_check, OrderStructureStep_no_truncate: the
--                                                structure, company and creation never change; its place 1 or more; 0 to 10000
--                                                minutes or none; written only on a structure whose route is OWN; the
--                                                department of the structure's company or of the whole factory, open when
--                                                newly named. A step is removed with its route (the office's delete grant).
--   factory_floor_suggestion_seen_check          + triggers FloorSuggestionSeen_check, FloorSuggestionSeen_append_only,
--                                                FloorSuggestionSeen_no_truncate: seen by an active OFFICE person, not in the
--                                                future. (Once per suggestion: its unique key; of the suggestion's site: the
--                                                reference.)
--   factory_help_call_customer_ask_check         + trigger HelpCall_customer_ask (BEFORE INSERT OR UPDATE OF "customerAskedAt",
--                                                "customerAskedById" ON "HelpCall"): never on a new call; never by the floor
--                                                role; when and who both or neither, set once (a call is asked of the customer
--                                                once; a second question is a new message), only while the call is open, not
--                                                before it was sent nor in the future, by an active OFFICE person; never changed
--                                                or cleared after. HelpCall_guard (…_floor_work_w2b_guards) stays as it is.
--   ProductTypeProfile_roughStandardCost_min     CHECK constraint: the rough standard cost 0 or more, or none.
--
-- Earlier functions REDEFINED here, each from its current (only) body, word for word but for the lines marked owr-b-1:
--   factory_message_about_check   (…_order_apply_guards, 202611180101: its only body; S5's ask of 23:14, the base lead's
--                                 correction): + the kind 'Bundle' — a basket of the work order whose thread the message is in,
--                                 on an office message only (never shared with the customer): the floor chat of one basket lives
--                                 on its work order's thread. Every earlier kind and rule stays as it was (no rule stricter).
--   factory_style_image_guard     (…_styles_libraries_w2b_guards, 202611010003: its only body): + 'view' among the columns that
--                                 still change on a picture of a released revision (a mark like the main mark). Every earlier
--                                 rule stays as it was.
-- Their triggers stay as they are.
-- The thread guard: Thread.recordType is limited by no guard or check (factory_thread_guard, …_threads_guards, names no list;
-- no later folder redefines it), so 'ChatGroup' and 'FloorRoom' need no widening; Thread_chat_record above holds what the two
-- new record types must be.
-- USED FROM EARLIER WAVES, as they are: "factory_recall_not_future" (…_recall_claims_w2b_guards),
-- "factory_message_about_ok" (…_order_page_guards), "factory_styles_revision_state", "factory_styles_text_ok",
-- "factory_style_callouts_problem" (…_styles_libraries_w2b_guards).

-- =====================================================================================================================
-- Helpers.

-- Who is this user, for the chat's rules? An OFFICE person of the tenant, a PORTAL person of p_party (a partner user of that
-- party), or neither (null: unknown, another tenant's, or another party's portal person — never said which). A portal session
-- reads only its own party's people, so the question is asked here (SECURITY DEFINER, a fixed search path); it answers only
-- about the party it is given. Another tenant's person is never read (the scope's tenant, when set).
CREATE FUNCTION "factory_chat_person"(p_tenant uuid, p_user uuid, p_party uuid, OUT kind text, OUT active boolean, OUT usable boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  user_audience text;
  user_party uuid;
  user_status text;
BEGIN
  kind := NULL;
  active := false;
  usable := false;
  IF p_tenant IS NULL OR p_user IS NULL OR (scope_tenant IS NOT NULL AND scope_tenant <> p_tenant) THEN
    RETURN;
  END IF;
  SELECT u."audience"::text, u."partyId", u."status"::text INTO user_audience, user_party, user_status
    FROM public."User" u WHERE u."tenantId" = p_tenant AND u."id" = p_user;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF user_audience = 'OFFICE' THEN
    kind := 'OFFICE';
  ELSIF user_audience = 'PARTNER' AND p_party IS NOT NULL AND user_party = p_party THEN
    kind := 'PORTAL';
  ELSE
    RETURN;
  END IF;
  active := user_status = 'ACTIVE';
  usable := user_status IN ('ACTIVE', 'INVITED');
END
$$;
REVOKE ALL ON FUNCTION "factory_chat_person"(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_chat_person"(uuid, uuid, uuid) TO "factory_partner_runtime", "factory_runtime";

-- The chat's ledgers and the Seen mark: never changed or removed (scripts/factory/check-append-only.mjs).
CREATE FUNCTION "factory_chat_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only: % on "%" is refused; a mark is never changed or removed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END
$$;

CREATE FUNCTION "factory_owr_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'owr: TRUNCATE on "%" is refused', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END
$$;

-- =====================================================================================================================
-- ChatGroup (chat.prisma; owr-b-1 a.1, S1's ask (1)): a chat group of one customer.
--   INSERT     at version 1, not deleted; made by an active office person or an active portal person of its party (a portal
--              session: one of its own people).
--   UPDATE     an UPDATE that changes nothing passes; the party, company, maker and creation never change; the version goes up
--              by one; a deleted group changes no more (deleted once, never cleared); a portal session changes only the name,
--              tone, icon, picture, the deletion and the version (updatedAt follows).
--   every row  a name of 1 to 60, trimmed; a tone of blue, emerald, orange, pink, violet, cyan, yellow, red; an icon of users,
--              msg, layers, image, package, flag, tag, factory; the company its party's (a tenant-wide party: a company of the
--              tenant or none); deleted with when and who, both or neither, by an active office person or portal person of
--              the party (a portal session: its own people); the picture (when set or changed) a PHOTO of this group
--              (recordType 'ChatGroup', recordId its id) shared with its party, available, one this session can open.
--   DELETE     refused (deleting a group is a mark: its thread and messages stay). TRUNCATE refused.
CREATE FUNCTION "factory_chat_group_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  partner_columns CONSTANT text[] := ARRAY['name', 'tone', 'icon', 'photoFileId', 'deletedAt', 'deletedById', 'version', 'updatedAt'];
  party_seen boolean;
  party_company uuid;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chat: group % is deleted with a mark (its conversation stays), never removed', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."deletedAt" IS NOT NULL OR NEW."deletedById" IS NOT NULL THEN
      RAISE EXCEPTION 'chat: a new group is not deleted, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."createdById", NEW."partyId") p;
    IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
      RAISE EXCEPTION 'chat: group % is made by an active office person or an active person of its own customer', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."createdById", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."createdById", OLD."createdAt") THEN
      RAISE EXCEPTION 'chat: the customer, company and maker of group % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'chat: the version of group % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."deletedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'chat: group % is deleted; it changes no more', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF partner AND (to_jsonb(NEW) - partner_columns) IS DISTINCT FROM (to_jsonb(OLD) - partner_columns) THEN
      RAISE EXCEPTION 'chat: a portal session changes only the name, tone, icon and picture of group %, or deletes it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."name" IS NULL OR btrim(NEW."name") <> NEW."name" OR NEW."name" = '' OR length(NEW."name") > 60 THEN
    RAISE EXCEPTION 'chat: a group has a name of 1 to 60 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."tone" IS NULL OR NEW."tone" NOT IN ('blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red') THEN
    RAISE EXCEPTION 'chat: the tone of group "%" is one of blue, emerald, orange, pink, violet, cyan, yellow, red', NEW."name"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."icon" IS NULL OR NEW."icon" NOT IN ('users', 'msg', 'layers', 'image', 'package', 'flag', 'tag', 'factory') THEN
    RAISE EXCEPTION 'chat: the icon of group "%" is one of users, msg, layers, image, package, flag, tag, factory', NEW."name"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."deletedAt" IS NULL) <> (NEW."deletedById" IS NULL) THEN
    RAISE EXCEPTION 'chat: group "%" is deleted with when and who, both or neither', NEW."name"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT true, p."companyId" INTO party_seen, party_company FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
    IF party_seen AND party_company IS NOT NULL AND NEW."companyId" IS DISTINCT FROM party_company THEN
      RAISE EXCEPTION 'chat: group "%" belongs to its customer''s company', NEW."name"
        USING ERRCODE = 'check_violation';
    END IF;
    IF party_seen AND party_company IS NULL AND NEW."companyId" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "Company" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."companyId") THEN
      RAISE EXCEPTION 'chat: group "%" belongs to a company of the tenant, or to none', NEW."name"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."deletedById" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."deletedById" IS NULL) THEN
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."deletedById", NEW."partyId") p;
    IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
      RAISE EXCEPTION 'chat: group "%" is deleted by an active office person or an active person of its own customer', NEW."name"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."photoFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."photoFileId" IS DISTINCT FROM OLD."photoFileId") THEN
    IF NOT EXISTS (SELECT 1 FROM "StoredFile" f
                    WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."photoFileId" AND f."kind"::text = 'PHOTO'
                      AND f."recordType" = 'ChatGroup' AND f."recordId" = NEW."id" AND f."partyId" = NEW."partyId"
                      AND f."status"::text = 'AVAILABLE') THEN
      RAISE EXCEPTION 'chat: the picture of group "%" is an available photo of the group, shared with its customer', NEW."name"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatGroup_guard" AFTER INSERT OR UPDATE OR DELETE ON "ChatGroup"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_group_guard"();
CREATE TRIGGER "ChatGroup_no_truncate" BEFORE TRUNCATE ON "ChatGroup"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- ChatGroupMember (chat.prisma; owr-b-1 a.1, S1's ask (2)): a person in a group.
--   INSERT     not ended; the group not deleted; the person an office person or a portal person of the group's party (the
--              row's: the reference pins it), active or invited; added by an active office person or an active portal person of
--              the party (a portal session: its own people).
--   UPDATE     an UPDATE that changes nothing passes; the group, party, person and adding never change; ended once (when and
--              who, both, not before it was added; by an active office person or portal person of the party); an ended row
--              never changes.
--   DELETE     refused (taken out = ended). TRUNCATE refused.
--   One open row per group and person: the partial unique index ChatGroupMember_one_open.
CREATE FUNCTION "factory_chat_group_member_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  group_deleted timestamptz;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chat: a person is taken out of a group by ending the row, never by removing it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."endedAt" IS NOT NULL OR NEW."endedById" IS NOT NULL THEN
      RAISE EXCEPTION 'chat: a person added to a group is in it (not ended)'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT g."deletedAt" INTO group_deleted FROM "ChatGroup" g WHERE g."tenantId" = NEW."tenantId" AND g."id" = NEW."groupId";
    IF group_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'chat: the group is deleted; nobody is added to it'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.usable INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."userId", NEW."partyId") p;
    IF person.kind IS NULL OR NOT person.usable THEN
      RAISE EXCEPTION 'chat: a group''s people are office people or people of its own customer, active or invited'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."addedById", NEW."partyId") p;
    IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
      RAISE EXCEPTION 'chat: a person is added to a group by an active office person or an active person of its own customer'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."id", NEW."groupId", NEW."partyId", NEW."userId", NEW."addedById", NEW."addedAt")
     IS DISTINCT FROM (OLD."id", OLD."groupId", OLD."partyId", OLD."userId", OLD."addedById", OLD."addedAt") THEN
    RAISE EXCEPTION 'chat: the group, person and adding of member row % never change', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'chat: member row % is ended; it never changes', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."endedAt" IS NULL OR NEW."endedById" IS NULL OR NEW."endedAt" < NEW."addedAt" THEN
    RAISE EXCEPTION 'chat: member row % is ended with when and who, both, not before the person was added', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."endedById", NEW."partyId") p;
  IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
    RAISE EXCEPTION 'chat: a person is taken out of a group by an active office person or an active person of its own customer'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatGroupMember_guard" AFTER INSERT OR UPDATE OR DELETE ON "ChatGroupMember"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_group_member_guard"();
CREATE TRIGGER "ChatGroupMember_no_truncate" BEFORE TRUNCATE ON "ChatGroupMember"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();
CREATE UNIQUE INDEX "ChatGroupMember_one_open" ON "ChatGroupMember" ("tenantId", "groupId", "userId") WHERE "endedAt" IS NULL;

-- =====================================================================================================================
-- ChatMention (chat.prisma; owr-b-1 a.1, S1's ask (3); D4 a): a person named in a message. Append-only.
--   INSERT     the message one this session can read (of its thread: the reference ChatMention_tenantId_threadId_messageId_fkey);
--              the party the message's own (null on an internal note; a shared message's: the second reference holds it once
--              set); the person an office person, or on a shared message a portal person of its party, active or invited (an
--              internal note names office people only: no portal person reads it); a portal session names people only in a
--              message its own party posted or sent (INBOUND, author PARTY).
CREATE TRIGGER "ChatMention_append_only" BEFORE UPDATE OR DELETE ON "ChatMention"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_refuse_change"();
CREATE TRIGGER "ChatMention_no_truncate" BEFORE TRUNCATE ON "ChatMention"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_chat_refuse_change"();

CREATE FUNCTION "factory_chat_mention_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  msg record;
  person record;
BEGIN
  SELECT m."partyId" AS party, m."direction"::text AS direction, m."authorKind"::text AS author INTO msg
    FROM "Message" m WHERE m."tenantId" = NEW."tenantId" AND m."threadId" = NEW."threadId" AND m."id" = NEW."messageId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: mention % names a person in a message of its own conversation', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."partyId" IS DISTINCT FROM msg.party THEN
    RAISE EXCEPTION 'chat: mention % carries its message''s customer exactly when the message is shared with it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.usable INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."userId", msg.party) p;
  IF person.kind IS NULL OR NOT person.usable THEN
    RAISE EXCEPTION 'chat: mention % names an office person, or a person of the message''s own customer when it is shared, active or invited', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF partner AND NOT (msg.direction = 'INBOUND' AND msg.author = 'PARTY') THEN
    RAISE EXCEPTION 'chat: a portal session names people only in its own customer''s messages (mention %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "ChatMention_check" AFTER INSERT ON "ChatMention"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_mention_check"();

-- =====================================================================================================================
-- MessageErasure (chat.prisma; owr-b-1 a.1, S1's ask (4); D1 a "Delete for everyone": the text stays, only the owner reads it).
-- Append-only.
--   INSERT     the message one this session can read (of its thread: the reference); the party the message's own (null on an
--              internal note); erased by an active office person (any message: the right is the API's, the owner role), or by
--              an active portal person of the message's party, and then only a message its party posted or sent (INBOUND,
--              author PARTY: "a partner erases only its OWN shared message"); a portal session only as one of its own people.
--              (Once per message: the unique key.)
CREATE TRIGGER "MessageErasure_append_only" BEFORE UPDATE OR DELETE ON "MessageErasure"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_refuse_change"();
CREATE TRIGGER "MessageErasure_no_truncate" BEFORE TRUNCATE ON "MessageErasure"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_chat_refuse_change"();

CREATE FUNCTION "factory_message_erasure_check"() RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE TRIGGER "MessageErasure_check" AFTER INSERT ON "MessageErasure"
  FOR EACH ROW EXECUTE FUNCTION "factory_message_erasure_check"();

-- =====================================================================================================================
-- MessageHide (chat.prisma; owr-b-1 a.1, S1's ask (5) "Delete for me"): the hider's alone. Append-only.
--   INSERT     hidden by an active office person (no party on the row) or an active portal person of the row's party (the
--              thread's own: the reference MessageHide_tenantId_threadId_partyId_fkey); a portal person hides only a message
--              shared with their party; the message one this session can read, of its thread (the reference). (Once per message
--              and person: the unique key.)
CREATE TRIGGER "MessageHide_append_only" BEFORE UPDATE OR DELETE ON "MessageHide"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_refuse_change"();
CREATE TRIGGER "MessageHide_no_truncate" BEFORE TRUNCATE ON "MessageHide"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_chat_refuse_change"();

CREATE FUNCTION "factory_message_hide_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  message_party uuid;
  person record;
BEGIN
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."userId", NEW."partyId") p;
  IF person.kind IS NULL OR NOT person.active
     OR (person.kind = 'OFFICE' AND NEW."partyId" IS NOT NULL) OR (person.kind = 'PORTAL' AND NEW."partyId" IS NULL) THEN
    RAISE EXCEPTION 'chat: hide % is an active office person''s (no customer) or an active person''s of its own customer (that customer)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT m."partyId" INTO message_party FROM "Message" m WHERE m."tenantId" = NEW."tenantId" AND m."threadId" = NEW."threadId" AND m."id" = NEW."messageId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: hide % hides a message of its own conversation', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."partyId" IS NOT NULL AND message_party IS DISTINCT FROM NEW."partyId" THEN
    RAISE EXCEPTION 'chat: a customer''s person hides only a message shared with their customer (hide %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "MessageHide_check" AFTER INSERT ON "MessageHide"
  FOR EACH ROW EXECUTE FUNCTION "factory_message_hide_check"();

-- =====================================================================================================================
-- OrderPortalPerson (chat.prisma; owr-b-1 a.1, S1's ask (6)): the portal people of one order.
--   INSERT     not ended; the order a SalesOrder or a PortalOrderRequest of the row's party, one this session can read; the
--              person a portal person of that party, active or invited; added by an active office person or an active portal
--              person of the party (a portal session: its own people).
--   UPDATE     an UPDATE that changes nothing passes; only the end changes: once (when and who, both, not before the person was
--              added; by an active office person or portal person of the party; a portal session: its own people); an ended row
--              never changes.
--   DELETE     refused (taken out = ended). TRUNCATE refused.
--   One open row per order and person: the partial unique index OrderPortalPerson_one_open.
CREATE FUNCTION "factory_order_portal_person_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  order_party uuid;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chat: a person is taken out of an order by ending the row, never by removing it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."endedAt" IS NOT NULL OR NEW."endedById" IS NOT NULL THEN
      RAISE EXCEPTION 'chat: a person added to an order is on it (not ended)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recordType" = 'SalesOrder' THEN
      SELECT o."partyId" INTO order_party FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSIF NEW."recordType" = 'PortalOrderRequest' THEN
      SELECT o."partyId" INTO order_party FROM "PortalOrderRequest" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSE
      RAISE EXCEPTION 'chat: the people of an order are on a SalesOrder or a PortalOrderRequest, not a %', NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF order_party IS NULL OR order_party <> NEW."partyId" THEN
      RAISE EXCEPTION 'chat: the people of an order are on an order of their own customer'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.usable INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."userId", NEW."partyId") p;
    IF person.kind IS DISTINCT FROM 'PORTAL' OR NOT person.usable THEN
      RAISE EXCEPTION 'chat: the portal people of an order are people of its own customer, active or invited'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."addedById", NEW."partyId") p;
    IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
      RAISE EXCEPTION 'chat: a person is added to an order by an active office person or an active person of its own customer'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."id", NEW."recordType", NEW."recordId", NEW."partyId", NEW."userId", NEW."addedById", NEW."addedAt")
     IS DISTINCT FROM (OLD."id", OLD."recordType", OLD."recordId", OLD."partyId", OLD."userId", OLD."addedById", OLD."addedAt") THEN
    RAISE EXCEPTION 'chat: the order, person and adding of order person row % never change', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'chat: order person row % is ended; it never changes', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."endedAt" IS NULL OR NEW."endedById" IS NULL OR NEW."endedAt" < NEW."addedAt" THEN
    RAISE EXCEPTION 'chat: order person row % is ended with when and who, both, not before the person was added', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."endedById", NEW."partyId") p;
  IF person.kind IS NULL OR NOT person.active OR (partner AND person.kind <> 'PORTAL') THEN
    RAISE EXCEPTION 'chat: a person is taken out of an order by an active office person or an active person of its own customer'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderPortalPerson_guard" AFTER INSERT OR UPDATE OR DELETE ON "OrderPortalPerson"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_portal_person_guard"();
CREATE TRIGGER "OrderPortalPerson_no_truncate" BEFORE TRUNCATE ON "OrderPortalPerson"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();
CREATE UNIQUE INDEX "OrderPortalPerson_one_open" ON "OrderPortalPerson" ("tenantId", "recordType", "recordId", "userId") WHERE "endedAt" IS NULL;

-- =====================================================================================================================
-- FloorRoom (chat.prisma; owr-b-1 a.2, S5): "Floor · everybody" of one site. Made by the office (one per site: the unique key;
-- the site with its company: the reference); never changed or deleted, by any login. TRUNCATE refused.
CREATE FUNCTION "factory_floor_room_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'chat: the floor room of a site is never changed or removed (% refused)', TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER "FloorRoom_guard" BEFORE UPDATE OR DELETE ON "FloorRoom"
  FOR EACH ROW EXECUTE FUNCTION "factory_floor_room_guard"();
CREATE TRIGGER "FloorRoom_no_truncate" BEFORE TRUNCATE ON "FloorRoom"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- Thread (threads.prisma; owr-b-1 a.5 "the thread guard"): the two new record types of a conversation.
--   'ChatGroup'  the thread of a group of the tenant (recordId its id; one this session can read: the office makes threads), of
--                the group's party and company, on no site.
--   'FloorRoom'  the thread of a floor room of the tenant, on the room's site and company, never a party's (the customer never
--                reads the floor chat).
-- Checked when the thread is made and when its party is set (set once: Thread_guard). The record type and id never change
-- (Thread_guard).
CREATE FUNCTION "factory_thread_chat_record_check"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "Thread_chat_record" AFTER INSERT OR UPDATE OF "partyId" ON "Thread"
  FOR EACH ROW WHEN (NEW."recordType" IN ('ChatGroup', 'FloorRoom'))
  EXECUTE FUNCTION "factory_thread_chat_record_check"();

-- =====================================================================================================================
-- Message (threads.prisma): REDEFINES factory_message_about_check (…_order_apply_guards, 202611180101, its only body), word for
-- word but for the lines marked owr-b-1: what a message is about may also be a basket ('Bundle': S5's floor chat of one basket,
-- on its work order's thread — the base lead's correction of 2026-11-29): a basket of the work order whose thread the message
-- is in, on an office message only (never shared with the customer). Every earlier kind keeps its rule (a part of the order of a
-- sales order's thread).
CREATE OR REPLACE FUNCTION "factory_message_about_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  thread_type text;
  thread_record uuid;
BEGIN
  IF (NEW."aboutKind" IS NULL) <> (NEW."aboutId" IS NULL)
     OR NEW."aboutKind" NOT IN ('SalesOrderLine', 'Shipment', 'Invoice', 'DepositRequest', 'OrderGate', 'OrderChangeRequest', 'WorkOrder', 'Bundle') THEN -- owr-b-1: + 'Bundle'
    RAISE EXCEPTION 'threads: message % names what it is about by kind and id, both or neither: a line, shipment, invoice, deposit request, gate, change request or work order of its order, or a basket of its work order', NEW."id" -- owr-b-1: + a basket
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."audience" = 'PARTNER' AND NEW."aboutKind" = 'WorkOrder' THEN
    RAISE EXCEPTION 'threads: message % is shared with the customer, so it is never about a work order (office only)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT t."recordType", t."recordId" INTO thread_type, thread_record
    FROM "Thread" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."threadId";
  -- owr-b-1: a basket — on an office message of its work order's thread.
  IF NEW."aboutKind" = 'Bundle' THEN
    IF NEW."audience" <> 'OFFICE' THEN
      RAISE EXCEPTION 'threads: message % is shared with the customer, so it is never about a basket (office only)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT FOUND OR thread_type <> 'WorkOrder'
       OR NOT EXISTS (SELECT 1 FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."aboutId" AND b."workOrderId" = thread_record) THEN
      RAISE EXCEPTION 'threads: message % is about a basket of its own work order (not a part of this record)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  -- end owr-b-1
  IF NOT FOUND OR thread_type <> 'SalesOrder' OR NOT "factory_message_about_ok"(NEW."tenantId", thread_record, NEW."aboutKind", NEW."aboutId") THEN
    RAISE EXCEPTION 'threads: message % is about a part of its own order (not a part of this record)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- StyleImage (styles-depth.prisma): REDEFINES factory_style_image_guard (…_styles_libraries_w2b_guards, 202611010003, its only
-- body), word for word but for the line marked owr-b-1: the side a picture shows (view, owr-b-1 a.3) is a mark like the main
-- mark, so it still changes on a picture of a released revision. Every earlier rule stays as it was.
CREATE OR REPLACE FUNCTION "factory_style_image_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rev uuid;
  state text;
  problem text;
  f record;
  frozen_columns text[] := ARRAY['seq', 'isMain', 'view', 'version', 'updatedAt']; -- owr-b-1: + 'view'
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."revisionId" IS NOT NULL THEN
      state := "factory_styles_revision_state"(OLD."tenantId", OLD."revisionId");
      IF state IS NOT NULL AND state <> 'DRAFT' THEN
        RAISE EXCEPTION 'product: revision % is %; its pictures are kept with it', OLD."revisionId", state
          USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."styleId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'product: picture % never moves to another style', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  FOREACH rev IN ARRAY ARRAY[CASE WHEN TG_OP = 'UPDATE' THEN OLD."revisionId" END, NEW."revisionId"] LOOP
    CONTINUE WHEN rev IS NULL;
    state := "factory_styles_revision_state"(NEW."tenantId", rev);
    IF state IS NOT NULL AND state <> 'DRAFT'
       AND (TG_OP = 'INSERT' OR (to_jsonb(NEW) - frozen_columns) IS DISTINCT FROM (to_jsonb(OLD) - frozen_columns)) THEN
      RAISE EXCEPTION 'product: revision % is %; its pictures change no more (only their place and the main mark), a change is a new revision', rev, state
        USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;

  IF NEW."seq" < 0 OR NOT "factory_styles_text_ok"(NEW."caption", 200) THEN
    RAISE EXCEPTION 'product: picture % has a place from 0 and a caption of 1 to 200 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  problem := "factory_style_callouts_problem"(NEW."callouts");
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'product: the callouts of picture % %', NEW."id", problem
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId" THEN
    SELECT s."recordType", s."recordId", s."kind"::text AS kind INTO f FROM "StoredFile" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."fileId";
    IF FOUND THEN
      IF f.kind NOT IN ('PHOTO', 'DOCUMENT', 'ATTACHMENT') THEN
        RAISE EXCEPTION 'product: picture % is a picture or a drawing (PHOTO, DOCUMENT or ATTACHMENT), not a % file', NEW."id", f.kind
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT ((f."recordType" = 'Style' AND f."recordId" = NEW."styleId")
              OR (f."recordType" = 'Colourway' AND EXISTS (SELECT 1 FROM "Colourway" c WHERE c."tenantId" = NEW."tenantId" AND c."styleId" = NEW."styleId" AND c."id" = f."recordId"))
              OR (f."recordType" = 'StyleRevision' AND EXISTS (SELECT 1 FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."styleId" = NEW."styleId" AND r."id" = f."recordId"))) THEN
        RAISE EXCEPTION 'product: picture % shows a file of its style, of one of its colourways or of one of its revisions', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- StyleArtwork (techpack.prisma; owr-b-1 a.3, S4): a logo row of a style. Office only.
--   INSERT     in (not taken out), at version 1.
--   UPDATE     an UPDATE that changes nothing passes; the style, revision and creation never change; the version goes up by one.
--   every row  its place 0 or more; what 1 to 60, trimmed; the place a key of 1 to 20 letters, a lower-case letter first; width
--              and height 1 to 2000 mm; the colour reference 1 to 40, trimmed; taken out with when and who, both or neither (put
--              back: both cleared), who an active office person (when set or changed); at most 12 rows in per style, counted
--              under a lock per style when a row comes in (made, or put back); the file (when set or changed) a picture or a
--              drawing (PHOTO, DOCUMENT or ATTACHMENT) of the style or of one of its revisions, one this session can open, not
--              deleted or quarantined. A row with no place or no size is a gap the tab shows, not refused.
--   DELETE     refused (taken out instead, and kept). TRUNCATE refused.
CREATE FUNCTION "factory_style_artwork_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  coming_in boolean;
  rows_in integer;
  person record;
  f record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'product: a logo row is taken out and kept, never removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."takenOutAt" IS NOT NULL OR NEW."takenOutById" IS NOT NULL THEN
      RAISE EXCEPTION 'product: a new logo row is in (not taken out), at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    coming_in := true;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."styleId", NEW."revisionId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."styleId", OLD."revisionId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'product: a logo row never moves to another product or revision; its creation never changes'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'product: the version of a logo row goes up by one'
        USING ERRCODE = 'check_violation';
    END IF;
    coming_in := OLD."takenOutAt" IS NOT NULL AND NEW."takenOutAt" IS NULL;
  END IF;

  IF NEW."seq" < 0 THEN
    RAISE EXCEPTION 'product: a logo row has its place, 0 or more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."name" IS NOT NULL AND (btrim(NEW."name") <> NEW."name" OR NEW."name" = '' OR length(NEW."name") > 60) THEN
    RAISE EXCEPTION 'product: what a logo is, is said in 1 to 60 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."place" IS NOT NULL AND NEW."place" !~ '^[a-z][A-Za-z]{0,19}$' THEN
    RAISE EXCEPTION 'product: the place of a logo is a place key of the garment (1 to 20 letters, a lower-case letter first)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."widthMm" IS NOT NULL AND (NEW."widthMm" < 1 OR NEW."widthMm" > 2000))
     OR (NEW."heightMm" IS NOT NULL AND (NEW."heightMm" < 1 OR NEW."heightMm" > 2000)) THEN
    RAISE EXCEPTION 'product: the width and the height of a logo are 1 to 2000 millimetres each'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."colourReference" IS NOT NULL AND (btrim(NEW."colourReference") <> NEW."colourReference" OR NEW."colourReference" = '' OR length(NEW."colourReference") > 40) THEN
    RAISE EXCEPTION 'product: the colour reference of a logo is 1 to 40 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."takenOutAt" IS NULL) <> (NEW."takenOutById" IS NULL) THEN
    RAISE EXCEPTION 'product: a logo row is taken out with when and who, both or neither'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."takenOutById" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."takenOutById" IS DISTINCT FROM OLD."takenOutById") THEN
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."takenOutById", NULL) p;
    IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
      RAISE EXCEPTION 'product: a logo row is taken out by an active office person'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF coming_in THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.style-artwork', NEW."tenantId", NEW."styleId"), 0));
    SELECT count(*) INTO rows_in FROM "StyleArtwork" a
     WHERE a."tenantId" = NEW."tenantId" AND a."styleId" = NEW."styleId" AND a."takenOutAt" IS NULL;
    IF rows_in > 12 THEN
      RAISE EXCEPTION 'product: a product has 12 logo rows at most; take one out first'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."fileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId") THEN
    SELECT s."recordType", s."recordId", s."kind"::text AS kind, s."status"::text AS status INTO f
      FROM "StoredFile" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."fileId";
    IF NOT FOUND OR f.kind NOT IN ('PHOTO', 'DOCUMENT', 'ATTACHMENT') OR f.status IN ('DELETED', 'QUARANTINED')
       OR NOT ((f."recordType" = 'Style' AND f."recordId" = NEW."styleId")
               OR (f."recordType" = 'StyleRevision' AND EXISTS (SELECT 1 FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."styleId" = NEW."styleId" AND r."id" = f."recordId"))) THEN
      RAISE EXCEPTION 'product: the file of a logo is a picture or a drawing (PHOTO, DOCUMENT or ATTACHMENT) of its product or of one of its revisions, not deleted'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "StyleArtwork_guard" AFTER INSERT OR UPDATE OR DELETE ON "StyleArtwork"
  FOR EACH ROW EXECUTE FUNCTION "factory_style_artwork_guard"();
CREATE TRIGGER "StyleArtwork_no_truncate" BEFORE TRUNCATE ON "StyleArtwork"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- CustomerFileAsk (customer-file-asks.prisma; owr-b-1 a.3, S2): a customer's ask for a file on one of its orders.
--   INSERT     open (not answered, not withdrawn), at version 1; the order a SalesOrder or a PortalOrderRequest of the ask's
--              party (one this session can read), its company the order's; asked by an active portal person of the party.
--   UPDATE     an UPDATE that changes nothing passes; the order, party, company, words, day, asker and creation never change; the
--              version goes up by one; the answer once (an answered ask keeps its answer); withdrawn once (never cleared), never
--              answered after, never withdrawn once answered; a portal session changes only withdrawnAt and the version
--              (updatedAt follows).
--   every row  what 1 to 200 characters, trimmed; the answer — the file, when and who — all three or none: the file one of the
--              ask's order (its recordType and recordId), shared with the ask's party, available; when not before the ask;
--              who an active office person.
--   DELETE     refused. TRUNCATE refused.
CREATE FUNCTION "factory_customer_file_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  partner_columns CONSTANT text[] := ARRAY['withdrawnAt', 'version', 'updatedAt'];
  order_party uuid;
  order_company uuid;
  person record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'orders: a customer''s ask for a file is answered or withdrawn, never removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."answeredFileId" IS NOT NULL OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL THEN
      RAISE EXCEPTION 'orders: a new ask for a file is open (not answered, not withdrawn), at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recordType" = 'SalesOrder' THEN
      SELECT o."partyId", o."companyId" INTO order_party, order_company FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSIF NEW."recordType" = 'PortalOrderRequest' THEN
      SELECT o."partyId", o."companyId" INTO order_party, order_company FROM "PortalOrderRequest" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSE
      RAISE EXCEPTION 'orders: a customer asks for a file on a SalesOrder or a PortalOrderRequest, not a %', NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF order_party IS NULL OR order_party <> NEW."partyId" OR NEW."companyId" IS DISTINCT FROM order_company THEN
      RAISE EXCEPTION 'orders: a customer asks for a file on one of its own orders (its customer and company)'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."askedById", NEW."partyId") p;
    IF person.kind IS DISTINCT FROM 'PORTAL' OR NOT person.active THEN
      RAISE EXCEPTION 'orders: a file is asked for by an active person of the order''s own customer'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."recordType", NEW."recordId", NEW."what", NEW."dueOn", NEW."askedById", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."recordType", OLD."recordId", OLD."what", OLD."dueOn", OLD."askedById", OLD."createdAt") THEN
      RAISE EXCEPTION 'orders: the order, words, day and asker of ask % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'orders: the version of ask % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."answeredAt" IS NOT NULL AND (NEW."answeredFileId", NEW."answeredAt", NEW."answeredById") IS DISTINCT FROM (OLD."answeredFileId", OLD."answeredAt", OLD."answeredById") THEN
      RAISE EXCEPTION 'orders: ask % is answered; its answer never changes', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt" THEN
      RAISE EXCEPTION 'orders: ask % is withdrawn once; it stays withdrawn', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."withdrawnAt" IS NOT NULL AND OLD."answeredAt" IS NULL AND NEW."answeredAt" IS NOT NULL THEN
      RAISE EXCEPTION 'orders: ask % is withdrawn; it is not answered any more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF partner AND (to_jsonb(NEW) - partner_columns) IS DISTINCT FROM (to_jsonb(OLD) - partner_columns) THEN
      RAISE EXCEPTION 'orders: a portal session only withdraws its ask %', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."what" IS NULL OR btrim(NEW."what") <> NEW."what" OR NEW."what" = '' OR length(NEW."what") > 200 THEN
    RAISE EXCEPTION 'orders: which file is asked for is said in 1 to 200 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."answeredFileId" IS NULL) <> (NEW."answeredAt" IS NULL) OR (NEW."answeredAt" IS NULL) <> (NEW."answeredById" IS NULL) THEN
    RAISE EXCEPTION 'orders: an ask for a file is answered with the file, when and who, all three or none'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."answeredAt" IS NOT NULL AND NEW."withdrawnAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."withdrawnAt" IS NULL) THEN
    RAISE EXCEPTION 'orders: an answered ask for a file is not withdrawn'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."answeredAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."answeredAt" IS NULL) THEN
    IF NEW."answeredAt" < NEW."createdAt" THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered after it was asked'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."answeredById", NULL) p;
    IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered by an active office person'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "StoredFile" f
                    WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."answeredFileId" AND f."recordType" = NEW."recordType"
                      AND f."recordId" = NEW."recordId" AND f."partyId" = NEW."partyId" AND f."status"::text = 'AVAILABLE') THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered with an available file of its order, shared with its customer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "CustomerFileAsk_guard" AFTER INSERT OR UPDATE OR DELETE ON "CustomerFileAsk"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_file_ask_guard"();
CREATE TRIGGER "CustomerFileAsk_no_truncate" BEFORE TRUNCATE ON "CustomerFileAsk"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- OrderStructure (structures.prisma; owr-b-1 a.3, S3): where its orders' steps come from. Its own trigger beside
-- OrderStructure_guard (…_order_structures_guards, untouched).
--   every row  a ready-made route exactly when the route is TEMPLATE; when named or changed, an OPEN ready-made route of the
--              structure's company or of the whole factory (one closed later stays named: the API flags it).
-- Every existing row passes (routeKind PRODUCT by default, no ready-made route).
CREATE FUNCTION "factory_order_structure_route_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  template_seen boolean;
  template_company uuid;
  template_status text;
BEGIN
  IF (NEW."routeKind"::text = 'TEMPLATE') <> (NEW."routeTemplateId" IS NOT NULL) THEN
    RAISE EXCEPTION 'production: order structure "%" names a ready-made route exactly when its route is a ready-made one', NEW."name"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."routeTemplateId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."routeTemplateId" IS DISTINCT FROM OLD."routeTemplateId") THEN
    SELECT true, t."companyId", t."status"::text INTO template_seen, template_company, template_status
      FROM "RouteTemplate" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."routeTemplateId";
    IF NOT coalesce(template_seen, false) OR template_status <> 'OPEN' OR (template_company IS NOT NULL AND template_company <> NEW."companyId") THEN
      RAISE EXCEPTION 'production: order structure "%" takes an open ready-made route of its own company or of the whole factory', NEW."name"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderStructure_route_check" AFTER INSERT OR UPDATE OF "routeKind", "routeTemplateId" ON "OrderStructure"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_structure_route_check"();

-- =====================================================================================================================
-- OrderStructureStep (structures.prisma; owr-b-1 a.3, S3): a step of a structure's own route (as RouteTemplateStep_check).
--   UPDATE     an UPDATE that changes nothing passes; the structure, company and creation never change.
--   every row  its place 1 or more (unique per structure: the key); 0 to 10000 minutes a piece, or none typed.
--   INSERT     on a structure whose route is OWN (one this session can read).
--   department (named or changed) one of the structure's company or of the whole factory, open (not CLOSED).
--   A step is removed with its route (the office's delete grant; nothing to check). TRUNCATE refused.
CREATE FUNCTION "factory_order_structure_step_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  structure_kind text;
  department_seen boolean;
  department_company uuid;
  department_status text;
  department_number integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."structureId", NEW."companyId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."structureId", OLD."companyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'production: a step of a structure''s own route never moves to another structure; its creation never changes'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW."seq" < 1 THEN
    RAISE EXCEPTION 'production: a step of a structure''s own route has its place, 1 or more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."minutes" IS NOT NULL AND (NEW."minutes" < 0 OR NEW."minutes" > 10000) THEN
    RAISE EXCEPTION 'production: a step of a structure''s own route takes 0 to 10000 minutes a piece, or none typed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT s."routeKind"::text INTO structure_kind FROM "OrderStructure" s WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId" AND s."id" = NEW."structureId";
    IF structure_kind IS DISTINCT FROM 'OWN' THEN
      RAISE EXCEPTION 'production: a step is written only on a structure whose route is its own'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."departmentId" IS DISTINCT FROM OLD."departmentId" THEN
    SELECT true, d."companyId", d."status"::text, d."number" INTO department_seen, department_company, department_status, department_number
      FROM "Department" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."departmentId";
    IF department_seen AND ((department_company IS NOT NULL AND department_company <> NEW."companyId") OR department_status = 'CLOSED') THEN
      RAISE EXCEPTION 'production: a step of a structure''s own route names department %, which is closed or of another company; it names an open department of its own company or of the whole factory', department_number
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "OrderStructureStep_check" AFTER INSERT OR UPDATE ON "OrderStructureStep"
  FOR EACH ROW EXECUTE FUNCTION "factory_order_structure_step_check"();
CREATE TRIGGER "OrderStructureStep_no_truncate" BEFORE TRUNCATE ON "OrderStructureStep"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_owr_refuse_truncate"();

-- =====================================================================================================================
-- FloorSuggestionSeen (baskets.prisma; owr-b-1 a.3, S5): the office's "Seen" mark on a suggestion. Append-only.
--   INSERT     seen by an active OFFICE person, not in the future. (Once per suggestion: the unique key; of the suggestion's
--              site: the reference.)
CREATE TRIGGER "FloorSuggestionSeen_append_only" BEFORE UPDATE OR DELETE ON "FloorSuggestionSeen"
  FOR EACH ROW EXECUTE FUNCTION "factory_chat_refuse_change"();
CREATE TRIGGER "FloorSuggestionSeen_no_truncate" BEFORE TRUNCATE ON "FloorSuggestionSeen"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_chat_refuse_change"();

CREATE FUNCTION "factory_floor_suggestion_seen_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person record;
BEGIN
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."seenById", NULL) p;
  IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
    RAISE EXCEPTION 'production: a suggestion is marked seen by an active office person'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."seenAt" IS NULL OR NOT "factory_recall_not_future"(NEW."seenAt") THEN
    RAISE EXCEPTION 'production: a suggestion is marked seen at a time not in the future'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "FloorSuggestionSeen_check" AFTER INSERT ON "FloorSuggestionSeen"
  FOR EACH ROW EXECUTE FUNCTION "factory_floor_suggestion_seen_check"();

-- =====================================================================================================================
-- HelpCall (andon.prisma; owr-b-1 a.3b, S2's ask of 23:11; G1 walk 88 "Ask the customer"): the office passed the worker's
-- question to the customer. Its own trigger, as HelpCall_spot's: the call's guard stays as it is. BEFORE, as HelpCall_spot.
--   INSERT     a new call is not asked of the customer yet (both null).
--   UPDATE     never by the floor role; when and who both or neither, set once (a call is asked of the customer once: a second
--              question is a new message in the order chat), only while the call is open (SENT, SEEN, ON_THE_WAY), not before
--              it was sent nor in the future, by an active OFFICE person; never changed or cleared after.
-- Every existing row passes (both columns are new and null).
CREATE FUNCTION "factory_help_call_customer_ask_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."customerAskedAt" IS NOT NULL OR NEW."customerAskedById" IS NOT NULL THEN
      RAISE EXCEPTION 'andon: help call % is asked of the customer by the office after it was sent, not when it is sent', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."customerAskedAt", NEW."customerAskedById") IS NOT DISTINCT FROM (OLD."customerAskedAt", OLD."customerAskedById") THEN
    RETURN NEW;
  END IF;
  IF current_user = 'factory_floor_runtime' THEN
    RAISE EXCEPTION 'andon: only the office asks the customer about help call %', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."customerAskedAt" IS NOT NULL OR OLD."customerAskedById" IS NOT NULL THEN
    RAISE EXCEPTION 'andon: help call % was asked of the customer once; when and who never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."customerAskedAt" IS NULL OR NEW."customerAskedById" IS NULL THEN
    RAISE EXCEPTION 'andon: help call % is asked of the customer with when and who, both', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status"::text NOT IN ('SENT', 'SEEN', 'ON_THE_WAY') THEN
    RAISE EXCEPTION 'andon: help call % is %; only an open call is asked of the customer', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."customerAskedAt" < NEW."sentAt" OR NOT "factory_recall_not_future"(NEW."customerAskedAt") THEN
    RAISE EXCEPTION 'andon: help call % is asked of the customer after it was sent, and not in the future', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."customerAskedById", NULL) p;
  IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
    RAISE EXCEPTION 'andon: help call % is asked of the customer by an active office person', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "HelpCall_customer_ask" BEFORE INSERT OR UPDATE OF "customerAskedAt", "customerAskedById" ON "HelpCall"
  FOR EACH ROW EXECUTE FUNCTION "factory_help_call_customer_ask_check"();

-- =====================================================================================================================
-- ProductTypeProfile (styles-depth.prisma; owr-b-1 a.3, S4): the rough standard cost of a piece, 0 or more, or none. Every
-- existing row passes (the column is new and null).
ALTER TABLE "ProductTypeProfile" ADD CONSTRAINT "ProductTypeProfile_roughStandardCost_min"
  CHECK ("roughStandardCost" IS NULL OR "roughStandardCost" >= 0);
