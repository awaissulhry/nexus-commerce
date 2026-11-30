-- owr-s1-15 (hand-written; S1's chat tables of owr- wave 1): a portal session's new group no longer reads "Company".
-- isolation.pg ('ChatGroup', as factory_partner_runtime, "the same insert inside it works") failed with 42501 "permission
-- denied for table Company": factory_chat_group_guard (…_owr_chat_rest_guards) runs as the role that inserts, and when the
-- group's customer has no company it checked the group's company against "Company", which factory_partner_runtime may not
-- read. The question is now asked of a helper, as factory_chat_person already is (SECURITY DEFINER, a fixed search path):
-- it answers only whether that company is one of that tenant's, never more. The rule itself is unchanged.
-- Redefines: "factory_chat_group_guard" (…_owr_chat_rest_guards; no later folder redefines it). New: the helper below.

-- Is p_company a company of p_tenant? Only yes or no; another tenant's company is never read (the scope's tenant, when set).
CREATE FUNCTION "factory_chat_company_in_tenant"(p_tenant uuid, p_company uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  scope_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
BEGIN
  IF p_tenant IS NULL OR p_company IS NULL OR (scope_tenant IS NOT NULL AND scope_tenant <> p_tenant) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public."Company" c WHERE c."tenantId" = p_tenant AND c."id" = p_company);
END
$$;
REVOKE ALL ON FUNCTION "factory_chat_company_in_tenant"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_chat_company_in_tenant"(uuid, uuid) TO "factory_partner_runtime", "factory_runtime";

CREATE OR REPLACE FUNCTION "factory_chat_group_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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
       AND NOT "factory_chat_company_in_tenant"(NEW."tenantId", NEW."companyId") THEN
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

