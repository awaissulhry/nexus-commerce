-- "While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can."
-- (factory-domain approvals/alone; API platform/approvals/alone.) Off for every company until its Owner switches it on:
-- then, and before, the rule of the house stands as it was, and nobody approves their own ask.
ALTER TABLE "Company" ADD CONSTRAINT "Company_alone_yes_check" CHECK (
  ("aloneYesAt" IS NULL) = ("aloneYesById" IS NULL)
  AND ("aloneYesAt" IS NULL OR "aloneYesOffAt" IS NULL)
  AND ("aloneSaidAt" IS NULL) = ("aloneSaidById" IS NULL)
  AND jsonb_typeof("aloneUntold") = 'object'
);

-- Another active person who holds this right now for this company, whatever their site or their customers: in the office by a live role, or on
-- the floor of one of its plants by a floor role. `person`: an office user or a worker of the floor; their own account on the other side is
-- the same person. SECURITY DEFINER with a fixed search path: it answers yes or no, and names nobody, so the floor may ask it too, whose
-- session does not read who holds what. Of the session's own tenant only: of another one the answer is yes, somebody could.
-- `also`: entries that would be the same person if they were joined; only what a page may offer is asked with them, never a yes.
CREATE FUNCTION "factory_others_but"(tenant uuid, company uuid, asked_right text, person uuid, also uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH same_person AS (
    SELECT person AS "id"
    UNION SELECT unnest(also)
    UNION SELECT w."userId" FROM public."Worker" w WHERE w."tenantId" = tenant AND w."id" = person AND w."userId" IS NOT NULL
    UNION SELECT w."id" FROM public."Worker" w WHERE w."tenantId" = tenant AND w."userId" = person
  )
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR person IS NULL OR EXISTS (
    SELECT 1 FROM public."RoleAssignment" a
      JOIN public."Role" r ON r."tenantId" = a."tenantId" AND r."id" = a."roleId"
      JOIN public."User" u ON u."tenantId" = a."tenantId" AND u."id" = a."userId"
     WHERE a."tenantId" = tenant AND NOT EXISTS (SELECT 1 FROM same_person p WHERE p."id" = a."userId")
       AND a."endedAt" IS NULL AND a."validFrom" <= now() AND (a."validTo" IS NULL OR a."validTo" > now())
       AND u."status" = 'ACTIVE' AND u."audience" = 'OFFICE' AND r."audience" = 'OFFICE'
       AND asked_right = ANY (r."permissions") AND (a."allCompanies" OR company = ANY (a."companyIds"))
  ) OR EXISTS (
    SELECT 1 FROM public."WorkerRole" wr
      JOIN public."Role" r ON r."tenantId" = wr."tenantId" AND r."id" = wr."roleId"
      JOIN public."Worker" w ON w."tenantId" = wr."tenantId" AND w."id" = wr."workerId"
     WHERE wr."tenantId" = tenant AND w."companyId" = company AND wr."endedAt" IS NULL
       AND w."status" = 'ACTIVE' AND r."audience" = 'FLOOR' AND asked_right = ANY (r."permissions")
       AND NOT EXISTS (SELECT 1 FROM same_person p WHERE p."id" = w."id")
  )
$$;

CREATE FUNCTION "factory_others_may"(tenant uuid, company uuid, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public."factory_others_but"(tenant, company, asked_right, person, ARRAY[]::uuid[])
$$;

-- A person of the office who also works on the floor has two entries, and counts as two people until they are joined (Worker.userId). The other
-- entry with the same name, joined to nobody: of an office user, an active worker of this company; of a worker, an active office user. Only
-- when there is exactly one: with two of a name nobody can tell. Null: none.
CREATE FUNCTION "factory_same_name"(tenant uuid, company uuid, person uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(x."id"::text)::uuid END FROM (
    SELECT w."id" FROM public."Worker" w JOIN public."User" u ON u."tenantId" = w."tenantId" AND u."id" = person
     WHERE w."tenantId" = tenant AND w."companyId" = company AND w."status" = 'ACTIVE' AND w."userId" IS NULL
       AND lower(regexp_replace(btrim(w."displayName"), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(u."displayName"), '\s+', ' ', 'g'))
    UNION
    SELECT u."id" FROM public."User" u JOIN public."Worker" w ON w."tenantId" = u."tenantId" AND w."id" = person AND w."userId" IS NULL
     WHERE u."tenantId" = tenant AND w."companyId" = company AND u."status" = 'ACTIVE' AND u."audience" = 'OFFICE'
       AND lower(regexp_replace(btrim(w."displayName"), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(u."displayName"), '\s+', ' ', 'g'))
  ) x
  WHERE coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid = tenant, true)
$$;

-- Would this person be alone if they said that the entry of their own name is theirs? What a page offers the switch by, never a yes.
CREATE FUNCTION "factory_others_if_joined"(tenant uuid, company uuid, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public."factory_others_but"(tenant, company, asked_right, person, array_remove(ARRAY[public."factory_same_name"(tenant, company, person)], NULL))
$$;

-- This person may say yes to their own ask: it is switched on for the company, and nobody else could say it.
CREATE FUNCTION "factory_alone_may"(tenant uuid, company uuid, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public."Company" c WHERE c."tenantId" = tenant AND c."id" = company AND c."aloneYesAt" IS NOT NULL)
     AND NOT public."factory_others_may"(tenant, company, asked_right, person)
$$;

-- A yes was said alone, now: when and by whom, and that nobody else has looked at it yet. The moment of the yes itself, not the start of its command.
CREATE FUNCTION "factory_alone_said"(tenant uuid, company uuid, person uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public."Company" c SET "aloneSaidAt" = clock_timestamp(), "aloneSaidById" = who."id",
         "aloneUntold" = c."aloneUntold" || jsonb_build_object(who."id"::text, clock_timestamp())
    FROM (SELECT coalesce((SELECT w."userId" FROM public."Worker" w WHERE w."tenantId" = tenant AND w."id" = person), person) AS "id") who
   WHERE c."tenantId" = tenant AND c."id" = company AND coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid = tenant, true)
$$;

-- The yeses said alone in this company that this person has not said themselves, neither by their login nor by the worker of their own name: what their
-- Today tells them. Null: none. Looking at them takes these away and leaves their own, for somebody else to look at.
CREATE FUNCTION "factory_alone_untold"(tenant uuid, company uuid, viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_object_agg(e.key, e.value) FROM public."Company" c, jsonb_each(c."aloneUntold") e
   WHERE c."tenantId" = tenant AND c."id" = company AND coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid = tenant, true)
     AND e.key <> viewer::text AND e.key IS DISTINCT FROM public."factory_same_name"(tenant, company, viewer)::text
     AND NOT EXISTS (SELECT 1 FROM public."Worker" w WHERE w."tenantId" = tenant AND w."userId" = viewer AND w."id"::text = e.key)
$$;

REVOKE ALL ON FUNCTION "factory_others_but"(uuid, uuid, text, uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_same_name"(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_others_if_joined"(uuid, uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_said"(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_untold"(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_alone_untold"(uuid, uuid, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_others_but"(uuid, uuid, text, uuid, uuid[]) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_same_name"(uuid, uuid, uuid) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_others_if_joined"(uuid, uuid, text, uuid) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_said"(uuid, uuid, uuid) TO "factory_runtime", "factory_floor_runtime";
REVOKE ALL ON FUNCTION "factory_others_may"(uuid, uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_may"(uuid, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_others_may"(uuid, uuid, text, uuid) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_may"(uuid, uuid, text, uuid) TO "factory_runtime", "factory_floor_runtime";

-- The guards below are the newest bodies, word for word, but for the lines about "alone".
CREATE OR REPLACE FUNCTION "factory_approval_task_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  asked constant text[] := ARRAY['id', 'kind', 'recordType', 'recordId', 'companyId', 'siteId', 'ruleIds', 'summary', 'preview',
                                 'fingerprint', 'requestedById', 'requestedByWorkerId', 'requestedAt', 'approverRoleId',
                                 'approverUserId', 'signatureMeaning', 'requireStepUp', 'dueAt', 'createdAt', 'createdById'];
  worker_user uuid;
  decider_audience text;
  rules_found integer;
  rule_row record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) = to_jsonb(OLD) THEN
      RETURN NULL;
    END IF;
    IF OLD."status" <> 'PENDING' THEN
      RAISE EXCEPTION 'approvals: request % is % already: it never changes again (ask a new request)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (SELECT jsonb_object_agg(k.name, to_jsonb(NEW) -> k.name) FROM unnest(asked) AS k(name))
       IS DISTINCT FROM (SELECT jsonb_object_agg(k.name, to_jsonb(OLD) -> k.name) FROM unnest(asked) AS k(name)) THEN
      RAISE EXCEPTION 'approvals: request % keeps what was asked (its subject, rules, words, preview and fingerprint, who asked and when, the approver, the meaning, the step-up and the due time): ask a new request', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" NOT IN (OLD."version", OLD."version" + 1) THEN
      RAISE EXCEPTION 'approvals: request % moves its version by one at most (% → %)', OLD."id", OLD."version", NEW."version"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."status" <> 'PENDING' OR NEW."version" <> 1
        OR num_nonnulls(NEW."decidedAt", NEW."decidedById", NEW."comment", NEW."rejectReasonCode", NEW."rejectReason", NEW."stepUpAt",
                        NEW."withdrawnAt", NEW."withdrawnById", NEW."staleAt") > 0 THEN
    RAISE EXCEPTION 'approvals: request % is asked PENDING at version 1, with no decision, withdrawal or staleness yet', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What was asked (every row; it never changes after the insert).
  IF NOT "factory_recall_model_name_ok"(NEW."recordType") THEN
    RAISE EXCEPTION 'approvals: request % names its subject by its model name ("PurchaseOrder", "SalesOrder") and id', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."summary" IS NULL OR NOT "factory_recall_words_ok"(NEW."summary", 500, false) THEN
    RAISE EXCEPTION 'approvals: request % says what it asks in one line of 1 to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_approval_preview_ok"(NEW."preview") THEN
    RAISE EXCEPTION 'approvals: request % shows its change as { "changes": [{ "field", "from", "to", "grain"? }], "facts"?: [...] }: an object of at most 256 KiB, each entry with a field and the grain of its money (price, cost, margin, wages, pay) or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."fingerprint" IS NULL OR NEW."fingerprint" !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'approvals: request % carries the SHA-256 fingerprint of its change (64 lower-case hex digits)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."requestedById" IS NULL) = (NEW."requestedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'approvals: request % names exactly one person who asked: an office user, or a floor worker', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."requestedByWorkerId" IS NOT NULL AND NEW."siteId" IS NULL THEN
    RAISE EXCEPTION 'approvals: request % asked on the floor names the site of the worker who asked', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."approverRoleId" IS NULL) = (NEW."approverUserId" IS NULL) THEN
    RAISE EXCEPTION 'approvals: request % names exactly one approver: an office role, or one person', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ruleIds" IS NULL OR cardinality(NEW."ruleIds") > 20 OR array_position(NEW."ruleIds", NULL) IS NOT NULL
     OR (SELECT count(DISTINCT r.id) FROM unnest(NEW."ruleIds") AS r(id)) <> cardinality(NEW."ruleIds") THEN
    RAISE EXCEPTION 'approvals: request % names the rules that asked each once, at most 20 (none: a domain switch asked)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_not_future"(NEW."requestedAt") THEN
    RAISE EXCEPTION 'approvals: request % is not asked in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueAt" IS NOT NULL AND NEW."dueAt" <= NEW."requestedAt" THEN
    RAISE EXCEPTION 'approvals: request % is due after it was asked', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Its one decision, withdrawal or staleness.
  IF (NEW."status" IN ('APPROVED', 'REJECTED')) <> (NEW."decidedAt" IS NOT NULL) OR (NEW."decidedAt" IS NULL) <> (NEW."decidedById" IS NULL) THEN
    RAISE EXCEPTION 'approvals: request % is APPROVED or REJECTED exactly with when and by whom it was decided', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."comment" IS NOT NULL AND (NEW."status" <> 'APPROVED' OR NOT "factory_recall_words_ok"(NEW."comment", 2000, true)) THEN
    RAISE EXCEPTION 'approvals: request % carries a comment only with a yes (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'REJECTED') <> (NEW."rejectReasonCode" IS NOT NULL) OR (NEW."rejectReasonCode" IS NULL) <> (NEW."rejectReason" IS NULL)
     OR (NEW."rejectReasonCode" IS NOT NULL AND NOT "factory_approval_code_ok"(NEW."rejectReasonCode"))
     OR NOT "factory_recall_words_ok"(NEW."rejectReason", 2000, true) THEN
    RAISE EXCEPTION 'approvals: request % is REJECTED exactly with a reason code of the APPROVAL_REJECT list (2 to 40 upper-case letters, digits and underscores) and the words why (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stepUpAt" IS NOT NULL AND NEW."status" <> 'APPROVED' THEN
    RAISE EXCEPTION 'approvals: request % records a step-up only with its yes', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'APPROVED' AND NEW."requireStepUp" AND NEW."stepUpAt" IS NULL THEN
    RAISE EXCEPTION 'approvals: request % asks a fresh step-up with its yes (an authenticator code within the 15 minutes before it)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."stepUpAt" IS NOT NULL AND (NEW."stepUpAt" < NEW."decidedAt" - interval '15 minutes' OR NEW."stepUpAt" > NEW."decidedAt" + interval '1 minute') THEN
    RAISE EXCEPTION 'approvals: request % was approved with a step-up of at most 15 minutes before the yes (step-up %, yes %)', NEW."id", NEW."stepUpAt", NEW."decidedAt"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."withdrawnById" IS NOT NULL AND NEW."withdrawnAt" IS NULL) THEN
    RAISE EXCEPTION 'approvals: request % is WITHDRAWN exactly with when (and by whom, when a person took it back)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'STALE') <> (NEW."staleAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'approvals: request % is STALE exactly with when its subject was found changed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(NEW."decidedAt", NEW."withdrawnAt", NEW."staleAt") < NEW."requestedAt"
     OR NOT "factory_recall_not_future"(coalesce(NEW."decidedAt", NEW."withdrawnAt", NEW."staleAt")) THEN
    RAISE EXCEPTION 'approvals: request % is decided, withdrawn or found stale not before it was asked and not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- Nobody decides their own request, the Owner included (Owner answer 11-10, Q3 = A; PLT-042), whatever the path.
  IF NEW."requestedByWorkerId" IS NOT NULL THEN
    SELECT w."userId" INTO worker_user FROM "Worker" w
     WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."requestedByWorkerId";
  END IF;
  IF NEW."approverUserId" IS NOT NULL AND NEW."approverUserId" IN (NEW."requestedById", NEW."createdById", worker_user) THEN
    RAISE EXCEPTION 'approvals: request % is addressed to the person who asked for it: nobody approves their own request, the Owner included (Owner answer Q3); name another approver', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."decidedById" IS NOT NULL THEN
    -- Alone, and only a yes: a no to one's own ask is a withdrawal.
    IF NEW."decidedById" IN (NEW."requestedById", NEW."createdById", worker_user)
       AND NOT (NEW."decidedAlone" AND NEW."status" = 'APPROVED'
                AND NEW."kind"::text IN ('PURCHASE_ORDER', 'PURCHASE_ORDER_CHANGE', 'PURCHASE_REQUEST', 'SALES_ORDER', 'SALES_ORDER_CHANGE', 'PRICE_CHANGE', 'COST_SHEET')
                AND "factory_alone_may"(NEW."tenantId", NEW."companyId", 'approvals.decide', NEW."decidedById")) THEN
      RAISE EXCEPTION 'approvals: request % is decided by another person than the one who asked for it: nobody approves their own request, the Owner included (Owner answer Q3)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."decidedAlone" AND NOT coalesce(NEW."decidedById" IN (NEW."requestedById", NEW."createdById", worker_user), false) THEN
      RAISE EXCEPTION 'approvals: request % is said to be decided alone only when the person who asked said the yes', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."approverUserId" IS NOT NULL AND NEW."decidedById" <> NEW."approverUserId" THEN
      RAISE EXCEPTION 'approvals: request % is addressed to one person (%): only they decide it', NEW."id", NEW."approverUserId"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT u."audience"::text INTO decider_audience FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."decidedById";
    IF FOUND AND decider_audience <> 'OFFICE' THEN
      RAISE EXCEPTION 'approvals: request % is decided by an office user, never a partner user', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."decidedById" IS NULL AND NEW."decidedAlone" THEN
    RAISE EXCEPTION 'approvals: request % is not decided, so nobody decided it alone', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- At the insert: the approver, and the rules that asked (the tenant's rules of the task's kind, of its company or
  -- tenant-wide).
  IF TG_OP = 'INSERT' THEN
    PERFORM "factory_approval_approver_check"(NEW."tenantId", NEW."approverRoleId", NEW."approverUserId", format('request %s', NEW."id"));
    rules_found := 0;
    FOR rule_row IN SELECT r."id", r."kind"::text AS kind, r."companyId" FROM "ApprovalRule" r
                     WHERE r."tenantId" = NEW."tenantId" AND r."id" = ANY (NEW."ruleIds") LOOP
      rules_found := rules_found + 1;
      IF rule_row.kind <> NEW."kind"::text OR (rule_row."companyId" IS NOT NULL AND rule_row."companyId" <> NEW."companyId") THEN
        RAISE EXCEPTION 'approvals: request % (%) names rule %, which is not a % rule of its company or of every company', NEW."id", NEW."kind", rule_row."id", NEW."kind"
          USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    IF rules_found <> cardinality(NEW."ruleIds") THEN
      RAISE EXCEPTION 'approvals: request % names a rule that is not an approval rule of the tenant', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_supplier_invoice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  said CONSTANT text[] := ARRAY['partyId', 'kind', 'docType', 'number', 'issueDate', 'receivedOn', 'sdiIdentifier', 'sdiFileName', 'currency',
    'netTotal', 'vatTotal', 'grossTotal', 'withholdingAmount', 'stampDutyAmount', 'vatSummary', 'paymentTerms', 'dueDate', 'creditOfId',
    'sdiFileId', 'sdiBodyIndex'];
  journal CONSTANT text[] := ARRAY['partyId', 'kind', 'docType', 'number', 'issueDate', 'receivedOn', 'currency', 'netTotal', 'vatTotal', 'grossTotal',
    'withholdingAmount', 'stampDutyAmount', 'vatSummary'];
  approved_moves CONSTANT text[] := ARRAY['status', 'approvedAt', 'approvedById', 'approvalNote', 'paidOn', 'paymentRef', 'internalNote', 'version', 'updatedAt',
    'claimId', 'claimSiteId'];
  -- W2b: the claim a credit note settles is named in any status but VOIDED (a PAID credit note too), and taken off again when it was wrong.
  claim_columns CONSTANT text[] := ARRAY['claimId', 'claimSiteId'];
  -- A "paid" that was wrong is taken back: only what the payment wrote goes, the approval stays.
  paid_columns CONSTANT text[] := ARRAY['status', 'paidOn', 'paymentRef'];
  taken_back boolean := false;
  -- Which invoice an open credit note is for: a person says it (also of one the tax office's channel brought without it), and may change it.
  names boolean := false;
  credited_kind text;
  credited_currency text;
  bad uuid;
  claim_company uuid;
  delivery record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payables: supplier invoice % (number %) is kept, never deleted (a typed one is voided; an SDI one is answered by a credit note)', OLD."id", OLD."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'RECEIVED' THEN
      RAISE EXCEPTION 'payables: supplier invoice % starts RECEIVED, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."source", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."source", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'payables: the company, source and creation of supplier invoice % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    taken_back := OLD."status" = 'PAID' AND NEW."status" = 'APPROVED';
    names := OLD."kind" = 'CREDIT_NOTE' AND OLD."status" IN ('RECEIVED', 'APPROVED', 'DISPUTED');
    IF OLD."status" IN ('PAID', 'VOIDED')
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN OLD."status" = 'PAID' THEN claim_columns ELSE '{}'::text[] END || CASE WHEN taken_back THEN paid_columns ELSE '{}'::text[] END))
           IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'] || CASE WHEN OLD."status" = 'PAID' THEN claim_columns ELSE '{}'::text[] END || CASE WHEN taken_back THEN paid_columns ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'payables: supplier invoice % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- alone: its approval taken back takes the mark with it; while it stays approved the mark stays.
    IF OLD."status" = 'APPROVED' AND (to_jsonb(NEW) - (kept || approved_moves || CASE WHEN names THEN ARRAY['creditOfId'] ELSE '{}'::text[] END
               || CASE WHEN NEW."status" = 'RECEIVED' THEN ARRAY['approvedAlone'] ELSE '{}'::text[] END))
         IS DISTINCT FROM (to_jsonb(OLD) - (kept || approved_moves || CASE WHEN names THEN ARRAY['creditOfId'] ELSE '{}'::text[] END
               || CASE WHEN NEW."status" = 'RECEIVED' THEN ARRAY['approvedAlone'] ELSE '{}'::text[] END)) THEN
      RAISE EXCEPTION 'payables: supplier invoice % is APPROVED; it is paid, or its approval is withdrawn before anything else changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."source" = 'SDI' THEN
      IF (SELECT jsonb_object_agg(k, to_jsonb(NEW) -> k) FROM unnest(said) AS k WHERE NOT (names AND k = 'creditOfId'))
         IS DISTINCT FROM (SELECT jsonb_object_agg(k, to_jsonb(OLD) -> k) FROM unnest(said) AS k WHERE NOT (names AND k = 'creditOfId'))
         OR (OLD."xmlFileId" IS NOT NULL AND NEW."xmlFileId" IS DISTINCT FROM OLD."xmlFileId")
         OR (OLD."pdfFileId" IS NOT NULL AND NEW."pdfFileId" IS DISTINCT FROM OLD."pdfFileId") THEN
        RAISE EXCEPTION 'payables: supplier invoice % came through SDI (%); what it says never changes and its XML and PDF are named once (the supplier''s credit note corrects it)', OLD."id", OLD."sdiIdentifier"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- Never changed for another one in one step: what the first tie closed is opened again before the next.
    IF OLD."claimId" IS NOT NULL AND NEW."claimId" IS NOT NULL AND (NEW."claimId", NEW."claimSiteId") IS DISTINCT FROM (OLD."claimId", OLD."claimSiteId") THEN
      RAISE EXCEPTION 'payables: credit note % settles claim %; the claim it settles is taken off before another is named', OLD."id", OLD."claimId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'RECEIVED' AND NEW."status" IN ('APPROVED', 'DISPUTED', 'VOIDED'))
      OR (OLD."status" = 'DISPUTED' AND NEW."status" IN ('RECEIVED', 'VOIDED'))
      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('PAID', 'RECEIVED'))
      OR taken_back) THEN
      RAISE EXCEPTION 'payables: supplier invoice % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' OR NEW."currency" !~ '^[A-Z]{3}$'
     OR NEW."netTotal" < 0 OR NEW."vatTotal" < 0 OR NEW."grossTotal" < 0 OR NEW."withholdingAmount" < 0 OR NEW."stampDutyAmount" < 0
     OR jsonb_typeof(NEW."vatSummary") <> 'array' OR (NEW."paymentTerms" IS NOT NULL AND jsonb_typeof(NEW."paymentTerms") <> 'object')
     OR NEW."docType" !~ '^TD[0-9]{2}$' THEN
    RAISE EXCEPTION 'payables: supplier invoice % has a number, an ISO currency, amounts of 0 or more, its VAT summary as a list, its payment terms as an object and a TipoDocumento TDnn when given', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'SDI') <> (NEW."sdiIdentifier" IS NOT NULL) OR btrim(NEW."sdiIdentifier") = '' OR (NEW."source" = 'SDI' AND NEW."docType" IS NULL) THEN
    RAISE EXCEPTION 'payables: supplier invoice % has its IdentificativoSdI and TipoDocumento exactly when it came through SDI', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b: the claim a credit note settles (claims' credit.matched).
  IF (NEW."claimId" IS NULL) <> (NEW."claimSiteId" IS NULL) OR (NEW."claimId" IS NOT NULL AND NEW."kind" <> 'CREDIT_NOTE') THEN
    RAISE EXCEPTION 'payables: only a supplier''s credit note names the claim it settles, with the claim''s site (%)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."claimId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."claimId" IS DISTINCT FROM OLD."claimId") THEN
    SELECT c."companyId" INTO claim_company FROM "SupplierClaim" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."claimId";
    IF FOUND AND claim_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'payables: credit note % settles claim %, a claim of another company', NEW."id", NEW."claimId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b: an invoice of a file of several (a lotto): the file and its body, both or neither; SDI only; the file's
  -- IdentificativoSdI and day, a body of the file.
  IF (NEW."sdiFileId" IS NULL) <> (NEW."sdiBodyIndex" IS NULL) OR (NEW."sdiFileId" IS NOT NULL AND NEW."source" <> 'SDI') OR NEW."sdiBodyIndex" < 1 THEN
    RAISE EXCEPTION 'payables: supplier invoice % names the SDI file of several invoices it came in and its body (from 1), both or neither, only when it came through SDI', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."source" = 'SDI' AND (TG_OP = 'INSERT' OR (NEW."sdiIdentifier", NEW."sdiFileId") IS DISTINCT FROM (OLD."sdiIdentifier", OLD."sdiFileId")) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.payables.sdi', NEW."tenantId", NEW."sdiIdentifier"), 0));
    IF NEW."sdiFileId" IS NOT NULL THEN
      SELECT f."sdiIdentifier" AS sdi, f."invoiceCount" AS bodies, f."receivedOn" AS received INTO delivery
        FROM "SupplierInvoiceFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."sdiFileId";
      IF FOUND AND (delivery.sdi <> NEW."sdiIdentifier" OR NEW."sdiBodyIndex" > delivery.bodies OR delivery.received <> NEW."receivedOn") THEN
        RAISE EXCEPTION 'payables: supplier invoice % is body % of SDI file % (%, % invoices, received %): it carries the file''s IdentificativoSdI and day, as one of its bodies', NEW."id", NEW."sdiBodyIndex", NEW."sdiFileId", delivery.sdi, delivery.bodies, delivery.received
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM "SupplierInvoiceFile" f WHERE f."tenantId" = NEW."tenantId" AND f."sdiIdentifier" = NEW."sdiIdentifier") THEN
      RAISE EXCEPTION 'payables: SDI delivery % is a file of several invoices; each of them names the file and its body', NEW."sdiIdentifier"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."creditOfId" IS NOT NULL THEN
    IF NEW."kind" <> 'CREDIT_NOTE' OR NEW."creditOfId" = NEW."id" THEN
      RAISE EXCEPTION 'payables: only a supplier''s credit note names the invoice it credits (%)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' OR NEW."creditOfId" IS DISTINCT FROM OLD."creditOfId" THEN
      SELECT c."kind"::text, c."currency" INTO credited_kind, credited_currency FROM "SupplierInvoice" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."creditOfId";
      IF FOUND AND credited_kind <> 'INVOICE' THEN
        RAISE EXCEPTION 'payables: credit note % credits %, which is a credit note itself', NEW."id", NEW."creditOfId"
          USING ERRCODE = 'check_violation';
      END IF;
      IF FOUND AND credited_currency <> NEW."currency" THEN
        RAISE EXCEPTION 'payables: credit note % in % credits invoice % in %; a credit note comes off an invoice of its own currency', NEW."id", NEW."currency", NEW."creditOfId", credited_currency
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" IN ('APPROVED', 'PAID')) <> (NEW."approvedAt" IS NOT NULL)
     OR (NEW."approvalNote" IS NOT NULL AND NEW."approvedAt" IS NULL) THEN
    RAISE EXCEPTION 'payables: supplier invoice % is approved (who, when) exactly from APPROVED on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedAlone" AND NEW."approvedById" IS NULL THEN
    RAISE EXCEPTION 'payables: supplier invoice % is not approved, so nobody approved it alone', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Said alone: looked at when the yes is given. It stands when a second person comes later.
  IF NEW."approvedAlone" AND (TG_OP = 'INSERT' OR (NEW."approvedById", NEW."approvedAt", NEW."approvedAlone") IS DISTINCT FROM (OLD."approvedById", OLD."approvedAt", OLD."approvedAlone"))
     AND NOT "factory_alone_may"(NEW."tenantId", NEW."companyId", 'payables.approve', NEW."approvedById") THEN
    RAISE EXCEPTION 'payables: supplier invoice % is approved alone only while it is switched on for the company and nobody else could approve it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedById" IS NOT NULL AND NEW."approvedById" = NEW."createdById" AND NOT NEW."approvedAlone" THEN
    RAISE EXCEPTION 'payables: supplier invoice % is approved by another person than the one who registered it (separation of duties)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."source" = 'SDI' AND NEW."status" IN ('APPROVED', 'PAID') AND NEW."xmlFileId" IS NULL THEN
    RAISE EXCEPTION 'payables: supplier invoice % came through SDI; it is approved with its XML (the legal document) named', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DISPUTED') <> (NEW."disputedAt" IS NOT NULL)
     OR (NEW."disputedAt" IS NULL) <> (NEW."disputedById" IS NULL)
     OR (NEW."disputedAt" IS NULL) <> (NEW."disputeReason" IS NULL) OR btrim(NEW."disputeReason") = ''
     OR (NEW."status" = 'PAID') <> (NEW."paidOn" IS NOT NULL)
     OR (NEW."paidOn" IS NULL) <> (NEW."paymentRef" IS NULL) OR btrim(NEW."paymentRef") = ''
     OR (NEW."status" = 'VOIDED') <> (NEW."voidedAt" IS NOT NULL)
     OR (NEW."voidedAt" IS NULL) <> (NEW."voidReason" IS NULL) OR btrim(NEW."voidReason") = '' THEN
    RAISE EXCEPTION 'payables: supplier invoice % is disputed (who, when, why) exactly while DISPUTED, paid (the bank''s date and reference) exactly when PAID, voided (when, why) exactly when VOIDED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'VOIDED' AND NEW."source" = 'SDI' THEN
    RAISE EXCEPTION 'payables: supplier invoice % came through SDI (%): it is a fiscal document, never voided; the supplier''s credit note answers it', NEW."id", NEW."sdiIdentifier"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = 'APPROVED' AND (TG_OP = 'INSERT' OR OLD."status" <> 'APPROVED') THEN
    IF NEW."matchStatus" NOT IN ('MATCHED', 'DIFFERENCES', 'NO_PO') THEN
      RAISE EXCEPTION 'payables: supplier invoice % is %; it is approved once it is matched (not while PENDING or WAITING_GOODS)', NEW."id", NEW."matchStatus"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT m."id" INTO bad FROM "SupplierInvoiceMatch" m
     WHERE m."tenantId" = NEW."tenantId" AND m."invoiceId" = NEW."id" AND NOT m."withinTolerance" AND m."acceptedAt" IS NULL
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: supplier invoice % has a difference outside the tolerance (match %) that nobody accepted; accept it in words, or dispute the invoice', NEW."id", bad
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."receivedOn", format('supplier invoice %s (number %s)', NEW."id", NEW."number"));
  ELSIF (SELECT jsonb_object_agg(k, to_jsonb(NEW) -> k) FROM unnest(journal) AS k) IS DISTINCT FROM (SELECT jsonb_object_agg(k, to_jsonb(OLD) -> k) FROM unnest(journal) AS k) THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", OLD."receivedOn", format('supplier invoice %s (number %s)', OLD."id", OLD."number"));
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."receivedOn", format('supplier invoice %s (number %s)', NEW."id", NEW."number"));
  END IF;
  IF NEW."paidOn" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."paidOn" IS NULL) THEN
    PERFORM "factory_period_refuse_locked"(NEW."tenantId", NEW."companyId", NEW."paidOn", format('the payment of supplier invoice %s (number %s)', NEW."id", NEW."number"));
  END IF;
  IF taken_back THEN
    PERFORM "factory_period_refuse_locked"(OLD."tenantId", OLD."companyId", OLD."paidOn", format('taking back the payment of supplier invoice %s (number %s)', OLD."id", OLD."number"));
    IF EXISTS (SELECT 1 FROM "BankMatch" b WHERE b."tenantId" = OLD."tenantId" AND b."supplierInvoiceId" = OLD."id" AND b."acceptedAt" IS NOT NULL AND b."reversedAt" IS NULL) THEN
      RAISE EXCEPTION 'payables: the bank says supplier invoice % (number %) is paid; the bank line is taken back first', OLD."id", OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_payment_proposal_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'note', 'version', 'updatedAt'];
  bad record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'payables: payment proposal % starts as a DRAFT', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."weekStart", NEW."currency", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."weekStart", OLD."currency", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'payables: the company, week, currency and maker of payment proposal % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('PAID', 'CANCELLED') THEN
      RAISE EXCEPTION 'payables: payment proposal % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = OLD."status" AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'payables: payment proposal % stays %; only its note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
         (OLD."status" = 'DRAFT' AND NEW."status" IN ('APPROVED', 'CANCELLED'))
      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('DRAFT', 'PAID', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'payables: payment proposal % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND NEW."status" = 'PAID'
       AND (NEW."approvedAt", NEW."approvedById") IS DISTINCT FROM (OLD."approvedAt", OLD."approvedById") THEN
      RAISE EXCEPTION 'payables: who approved payment proposal % and when never change once it is paid', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF extract(isodow FROM NEW."weekStart") <> 1 OR NEW."currency" !~ '^[A-Z]{3}$' OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'payables: payment proposal % is for a week starting on a Monday, in an ISO currency, with a note of 1 to 2000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('APPROVED', 'PAID')) <> (NEW."approvedAt" IS NOT NULL) OR (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" = 'PAID') <> (NEW."paidAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true)
     OR NOT "factory_recall_not_future"(NEW."approvedAt") OR NOT "factory_recall_not_future"(NEW."paidAt") OR NOT "factory_recall_not_future"(NEW."cancelledAt") THEN
    RAISE EXCEPTION 'payables: payment proposal % is approved (who, when) exactly while APPROVED or PAID, paid exactly when PAID and cancelled (when, why) exactly when CANCELLED, none in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedAlone" AND NEW."approvedById" IS NULL THEN
    RAISE EXCEPTION 'payables: payment proposal % is not approved, so nobody approved it alone', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedById" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."approvedById", NEW."approvedAlone") IS DISTINCT FROM (OLD."approvedById", OLD."approvedAlone")) THEN
    IF NEW."approvedAlone" AND NOT "factory_alone_may"(NEW."tenantId", NEW."companyId", 'payables.proposals.approve', NEW."approvedById") THEN
      RAISE EXCEPTION 'payables: payment proposal % is approved alone only while it is switched on for the company and nobody else could approve it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."approvedById" = NEW."createdById" AND NOT NEW."approvedAlone" THEN
      RAISE EXCEPTION 'payables: payment proposal % is never approved by the person who made it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."approvedById") THEN
      RAISE EXCEPTION 'payables: payment proposal % is approved by an active office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW."status" = 'APPROVED' AND OLD."status" = 'DRAFT' THEN
    PERFORM "factory_money_lock"('payment-proposal', NEW."tenantId", NEW."companyId");
    IF NOT EXISTS (SELECT 1 FROM "PaymentProposalLine" l WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id") THEN
      RAISE EXCEPTION 'payables: payment proposal % is approved with at least one supplier invoice', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."supplierInvoiceId" AS invoice INTO bad FROM "PaymentProposalLine" l
     WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id" GROUP BY l."supplierInvoiceId" HAVING count(*) > 1 LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: payment proposal % pays supplier invoice % twice', NEW."id", bad.invoice
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."supplierInvoiceId" AS invoice, s."status"::text AS status INTO bad FROM "PaymentProposalLine" l
      JOIN "SupplierInvoice" s ON s."tenantId" = l."tenantId" AND s."id" = l."supplierInvoiceId"
     WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id" AND s."status" <> 'APPROVED' LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: payment proposal % pays supplier invoice %, which is %; only an invoice approved for payment is paid', NEW."id", bad.invoice, bad.status
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."supplierInvoiceId" AS invoice, o."proposalId" AS other INTO bad FROM "PaymentProposalLine" l
      JOIN "PaymentProposalLine" o ON o."tenantId" = l."tenantId" AND o."supplierInvoiceId" = l."supplierInvoiceId" AND o."proposalId" <> l."proposalId"
      JOIN "PaymentProposal" p ON p."tenantId" = o."tenantId" AND p."id" = o."proposalId"
     WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id" AND p."status" IN ('DRAFT', 'APPROVED') LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: supplier invoice % is in payment proposal % too; it is paid by one proposal', bad.invoice, bad.other
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT l."supplierInvoiceId" AS invoice INTO bad FROM "PaymentProposalLine" l
      LEFT JOIN "SupplierBankAccount" b ON b."tenantId" = l."tenantId" AND b."id" = l."supplierBankAccountId"
     WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id"
       AND (b."id" IS NULL OR b."status" <> 'ACTIVE' OR b."currency" <> NEW."currency") LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: payment proposal % holds supplier invoice %: it has no ACTIVE (verified) bank account of its supplier in %; a payment goes only to the verified account', NEW."id", bad.invoice, NEW."currency"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."status" = 'PAID' AND OLD."status" <> 'PAID' THEN
    SELECT l."supplierInvoiceId" AS invoice, s."status"::text AS status INTO bad FROM "PaymentProposalLine" l
      JOIN "SupplierInvoice" s ON s."tenantId" = l."tenantId" AND s."id" = l."supplierInvoiceId"
     WHERE l."tenantId" = NEW."tenantId" AND l."proposalId" = NEW."id" AND s."status" <> 'PAID' LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'payables: payment proposal % is paid once every supplier invoice in it is PAID (% is %)', NEW."id", bad.invoice, bad.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the mark: every row that says that one person did both ----
-- The trigger names the columns of who said it: an office user's, then a worker's.
CREATE FUNCTION "factory_alone_said_mark"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "factory_alone_said"(NEW."tenantId", NEW."companyId", coalesce((to_jsonb(NEW) ->> TG_ARGV[0])::uuid, (to_jsonb(NEW) ->> TG_ARGV[1])::uuid));
  RETURN NULL;
END
$$;
CREATE TRIGGER "ApprovalTask_said_alone_insert" AFTER INSERT ON "ApprovalTask" FOR EACH ROW WHEN (NEW."decidedAlone") EXECUTE FUNCTION "factory_alone_said_mark"('decidedById');
CREATE TRIGGER "ApprovalTask_said_alone_update" AFTER UPDATE ON "ApprovalTask" FOR EACH ROW WHEN (NEW."decidedAlone" AND NOT (OLD."decidedAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('decidedById');
CREATE TRIGGER "SupplierInvoice_said_alone_insert" AFTER INSERT ON "SupplierInvoice" FOR EACH ROW WHEN (NEW."approvedAlone") EXECUTE FUNCTION "factory_alone_said_mark"('approvedById');
CREATE TRIGGER "SupplierInvoice_said_alone_update" AFTER UPDATE ON "SupplierInvoice" FOR EACH ROW WHEN (NEW."approvedAlone" AND NOT (OLD."approvedAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('approvedById');
CREATE TRIGGER "PaymentProposal_said_alone_insert" AFTER INSERT ON "PaymentProposal" FOR EACH ROW WHEN (NEW."approvedAlone") EXECUTE FUNCTION "factory_alone_said_mark"('approvedById');
CREATE TRIGGER "PaymentProposal_said_alone_update" AFTER UPDATE ON "PaymentProposal" FOR EACH ROW WHEN (NEW."approvedAlone" AND NOT (OLD."approvedAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('approvedById');

-- ---- factory_cost_sheet_guard (from 202611281101_product_routes_guards) ----
CREATE OR REPLACE FUNCTION "factory_cost_sheet_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  style_company uuid;
  style_sizes text[];
  style_scale uuid;
  company_currency text;
  season_status text;
  base_key text;
  base_version integer;
  curve_scale uuid;
  curve_company uuid;
  found boolean;
  task record;
  one_keeper boolean; -- owb-pd2w (a)
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."companyId", NEW."styleId", NEW."revisionId", NEW."seasonId", NEW."key", NEW."sheetVersion", NEW."basedOnId", NEW."currency", NEW."baseSize", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."styleId", OLD."revisionId", OLD."seasonId", OLD."key", OLD."sheetVersion", OLD."basedOnId", OLD."currency", OLD."baseSize", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'costing: the company, style, revision, season, version, currency and base size of cost sheet % never change (a change is a new version)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."state" = 'FROZEN' THEN
      RAISE EXCEPTION 'costing: cost sheet % is frozen: it changes no more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."state" = 'APPROVED' THEN
      -- owb-pd2w (c): keptAloneReason joins the columns an approved sheet never changes.
      IF NEW."state" <> 'FROZEN'
         OR (NEW."targetPrice", NEW."targetMarginPct", NEW."sizeCurveId", NEW."sizeWeights", NEW."inputs", NEW."note", NEW."approvalTaskId", NEW."approvedAt", NEW."approvedById", NEW."keptAloneReason")
            IS DISTINCT FROM (OLD."targetPrice", OLD."targetMarginPct", OLD."sizeCurveId", OLD."sizeWeights", OLD."inputs", OLD."note", OLD."approvalTaskId", OLD."approvedAt", OLD."approvedById", OLD."keptAloneReason") THEN
        RAISE EXCEPTION 'costing: cost sheet % is approved and locked: it is never edited, only frozen; a change is a new version', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF OLD."state" = 'DRAFT' AND NEW."state" NOT IN ('DRAFT', 'APPROVED') THEN
      RAISE EXCEPTION 'costing: cost sheet % moves DRAFT → APPROVED → FROZEN (not % → %); a draft nobody needs is deleted', OLD."id", OLD."state", NEW."state"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."state" <> 'DRAFT' THEN
      RAISE EXCEPTION 'costing: cost sheet % is made as a DRAFT, then approved', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT true, s."companyId", s."sizes" INTO found, style_company, style_sizes FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF found AND style_company IS NOT NULL AND style_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'costing: cost sheet % costs a style of another company (a tenant-wide style is costed for any company)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF found AND NOT (NEW."baseSize" = ANY (COALESCE(style_sizes, ARRAY[]::text[]))) THEN
      RAISE EXCEPTION 'costing: the base size % of cost sheet % is not in the style''s size range', NEW."baseSize", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."seasonId" IS NOT NULL THEN
      SELECT z."status"::text INTO season_status FROM "Season" z WHERE z."tenantId" = NEW."tenantId" AND z."id" = NEW."seasonId";
      IF season_status IS DISTINCT FROM 'OPEN' THEN
        RAISE EXCEPTION 'costing: cost sheet % is for a season that is closed: a new sheet is for an open season (or none)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    SELECT c."currency" INTO company_currency FROM "Company" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."companyId";
    IF company_currency IS NOT NULL AND company_currency <> NEW."currency" THEN
      RAISE EXCEPTION 'costing: cost sheet % is in %, its company''s currency is %', NEW."id", NEW."currency", company_currency
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."basedOnId" IS NOT NULL THEN
      SELECT b."key", b."sheetVersion" INTO base_key, base_version FROM "CostSheet" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."basedOnId";
      IF base_key IS DISTINCT FROM NEW."key" OR base_version >= NEW."sheetVersion" THEN
        RAISE EXCEPTION 'costing: cost sheet % is copied from a lower version of the same style, company and season', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF NOT "factory_cost_sheets_key_ok"(NEW."key", 'costsheet:' || NEW."styleId" || ':' || NEW."companyId" || ':' || COALESCE(NEW."seasonId"::text, 'none')) THEN
    RAISE EXCEPTION 'costing: cost sheet %''s series is costsheet:<style>:<company>:<season | none>, not %', NEW."id", NEW."key"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sheetVersion" < 1 OR NOT "factory_cost_sheets_currency_ok"(NEW."currency") THEN
    RAISE EXCEPTION 'costing: cost sheet % has a version from 1 and an ISO 4217 currency', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."targetPrice" IS NOT NULL AND NEW."targetPrice" <= 0) OR (NEW."targetMarginPct" IS NOT NULL AND (NEW."targetMarginPct" >= 100 OR NEW."targetMarginPct" <= -1000)) THEN
    RAISE EXCEPTION 'costing: cost sheet % has a target price above 0 and a target margin below 100 %%', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."note", 2000, true) OR NOT "factory_cost_sheets_object_ok"(NEW."inputs", 262144) THEN
    RAISE EXCEPTION 'costing: cost sheet % has a note of up to 2000 characters and its inputs as an object of at most 256 KiB', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owb-pd2w (b): why its maker kept it alone, when given, is 1 to 500 characters, not blank.
  IF NOT "factory_recall_words_ok"(NEW."keptAloneReason", 500, true) THEN
    RAISE EXCEPTION 'costing: why one person kept cost sheet % is said in 1 to 500 characters, not blank', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."sizeWeights" IS DISTINCT FROM OLD."sizeWeights" OR NEW."sizeCurveId" IS DISTINCT FROM OLD."sizeCurveId" THEN
    SELECT s."sizes", s."sizeScaleId" INTO style_sizes, style_scale FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF NOT "factory_cost_sheets_weights_ok"(NEW."sizeWeights", style_sizes) THEN
      RAISE EXCEPTION 'costing: the size weights of cost sheet % are sizes of the style''s range, each a decimal above 0', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."sizeCurveId" IS NOT NULL THEN
      SELECT true, k."sizeScaleId", k."companyId" INTO found, curve_scale, curve_company FROM "SizeCurve" k WHERE k."tenantId" = NEW."tenantId" AND k."id" = NEW."sizeCurveId";
      IF found IS NOT TRUE OR curve_scale IS DISTINCT FROM style_scale OR (curve_company IS NOT NULL AND curve_company <> NEW."companyId") THEN
        RAISE EXCEPTION 'costing: cost sheet % weights by a size curve of the style''s scale, of its company or every company', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW."approvalTaskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."approvalTaskId" IS DISTINCT FROM OLD."approvalTaskId" OR NEW."state" IS DISTINCT FROM OLD."state") THEN
    SELECT t."kind"::text AS kind, t."recordType", t."recordId", t."companyId", t."status"::text AS status, t."decidedById" INTO task
      FROM "ApprovalTask" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."approvalTaskId" FOR SHARE;
    IF task IS NULL OR task.kind <> 'COST_SHEET' OR task."recordType" <> 'CostSheet' OR task."recordId" <> NEW."id" OR task."companyId" <> NEW."companyId" THEN
      RAISE EXCEPTION 'costing: cost sheet % names a request for a yes that is not a COST_SHEET request of this sheet', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."state" IN ('APPROVED', 'FROZEN')) <> (NEW."approvedAt" IS NOT NULL AND NEW."approvedById" IS NOT NULL)
     OR (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL) THEN
    RAISE EXCEPTION 'costing: cost sheet % carries when and by whom it was approved exactly once it is approved', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."state" = 'FROZEN') <> (NEW."frozenAt" IS NOT NULL AND NEW."frozenReason" IS NOT NULL)
     OR (NEW."state" <> 'FROZEN' AND (NEW."frozenAt" IS NOT NULL OR NEW."frozenById" IS NOT NULL OR NEW."frozenReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'costing: cost sheet % carries when and why it was frozen exactly once it is frozen', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."state" = 'DRAFT' AND NEW."state" = 'APPROVED' THEN
    IF NOT "factory_recall_not_future"(NEW."approvedAt") THEN
      RAISE EXCEPTION 'costing: cost sheet % is approved now or before, not in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."createdById" IS NOT NULL AND NEW."approvedById" = NEW."createdById" THEN
      -- owb-pd2w (a): its maker keeps it alone only with the company's own "one person may keep a cost" ON (its row FOR SHARE: a
      -- switch turned off waits for this approval, and an approval after it sees it off) and a reason that is not blank.
      SELECT s."oneKeeperAllowed" INTO one_keeper FROM "CostingSettings" s
        WHERE s."tenantId" = NEW."tenantId" AND s."companyId" = NEW."companyId" FOR SHARE;
      -- alone: or a yes to its request, while they are alone in a company that switched that on.
      IF (one_keeper IS NOT TRUE OR NEW."keptAloneReason" IS NULL OR btrim(NEW."keptAloneReason") = '')
         AND NOT (NEW."approvalTaskId" IS NOT NULL AND coalesce("factory_alone_may"(NEW."tenantId", NEW."companyId", 'approvals.decide', NEW."approvedById"), false)) THEN
        RAISE EXCEPTION 'costing: cost sheet % is approved by someone other than the person who made it (nobody approves their own), unless the company lets one person keep a cost and the reason is given', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "CostSheetLine" l WHERE l."tenantId" = NEW."tenantId" AND l."costSheetId" = NEW."id") THEN
      RAISE EXCEPTION 'costing: cost sheet % has no line: there is nothing to approve', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."approvalTaskId" IS NOT NULL THEN
      IF task.status <> 'APPROVED' OR task."decidedById" IS DISTINCT FROM NEW."approvedById" THEN
        RAISE EXCEPTION 'costing: cost sheet % is approved on its request''s yes, by the person who decided it', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."state" = 'APPROVED' AND NEW."state" = 'FROZEN'
     AND (NEW."frozenAt" < NEW."approvedAt" OR NOT "factory_recall_not_future"(NEW."frozenAt")) THEN
    RAISE EXCEPTION 'costing: cost sheet % is frozen after its approval, now or before', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
