-- One person alone, more doors (after …_alone_yes_guards and …_alone_made_guards; factory-domain approvals/alone ALONE_DOORS). Each guard below
-- is its newest body, word for word, but for the lines about "alone": the rule of four eyes stands as it was, and only a person who is alone in
-- a company that said yes to a list with this door decides their own. No row says it by a column of its own: the same person on both sides is
-- possible in no other way, the history says "alone", and Company.aloneSaidAt tells a second person who comes.
ALTER TABLE "Company" ADD CONSTRAINT "Company_alone_list_check" CHECK ("aloneYesList" IS NULL OR ("aloneYesAt" IS NOT NULL AND "aloneYesList" >= 1));

-- May this person decide their own at this door: the company switched it on, with a list that has the door, and nobody else holds the right.
CREATE FUNCTION "factory_alone_door"(tenant uuid, company uuid, door integer, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public."Company" c
                  WHERE c."tenantId" = tenant AND c."id" = company AND c."aloneYesAt" IS NOT NULL AND coalesce(c."aloneYesList", 1) >= door)
     AND NOT public."factory_others_may"(tenant, company, asked_right, person)
$$;

-- The same, asked by a guard while the yes is written: when they may, it is marked for the second person who comes.
CREATE FUNCTION "factory_alone_says"(tenant uuid, company uuid, door integer, asked_right text, person uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public."factory_alone_door"(tenant, company, door, asked_right, person) THEN
    RETURN false;
  END IF;
  PERFORM public."factory_alone_said"(tenant, company, person);
  RETURN true;
END
$$;

-- A record of every company (a supplier of the whole group): alone in each of them; and where it is one company's, in that one. Marked in each.
CREATE FUNCTION "factory_alone_door_all"(tenant uuid, company uuid, door integer, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) > 0 AND bool_and(public."factory_alone_door"(tenant, c."id", door, asked_right, person))
    FROM public."Company" c WHERE c."tenantId" = tenant AND (c."id" = company OR (company IS NULL AND c."status" = 'ACTIVE'))
$$;
CREATE FUNCTION "factory_alone_says_all"(tenant uuid, company uuid, door integer, asked_right text, person uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public."factory_alone_door_all"(tenant, company, door, asked_right, person) THEN
    RETURN false;
  END IF;
  PERFORM public."factory_alone_said"(tenant, c."id", person) FROM public."Company" c WHERE c."tenantId" = tenant AND (c."id" = company OR (company IS NULL AND c."status" = 'ACTIVE'));
  RETURN true;
END
$$;

-- What a check, or a non-conformity, is about protects its rider: a garment by its product, a material by its own word (a part that protects) and by
-- what it goes into, as ..._alone_hold_on_material_guards has it: it stands among the materials of a product, or may be used there instead of one, and
-- that product protects, nobody said yet that it does not, or a part that protects stands in that version. A material that is a part made here (an
-- insert) also by what stands in it. What names nothing, or is not there: yes, the strict side.
CREATE FUNCTION "factory_material_protects"(tenant uuid, item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR coalesce((
    SELECT i."isPpeComponent" OR i."kind" = 'PROTECTOR' OR EXISTS (
             SELECT 1 FROM (SELECT b."styleId", b."revisionId" FROM public."BomLine" b WHERE b."tenantId" = tenant AND b."itemId" = i."id"
                            UNION SELECT b."styleId", b."revisionId" FROM public."BomLineAlternate" a
                                    JOIN public."BomLine" b ON b."tenantId" = a."tenantId" AND b."revisionId" = a."revisionId" AND b."id" = a."bomLineId"
                                   WHERE a."tenantId" = tenant AND a."itemId" = i."id") used
               JOIN public."Style" s ON s."tenantId" = tenant AND s."id" = used."styleId"
              WHERE NOT s."protectionSaid" OR s."ppeCategory" <> 'NOT_PPE' OR public."factory_version_protects"(tenant, used."revisionId"))
           OR EXISTS (SELECT 1 FROM public."BomLine" b LEFT JOIN public."Style" part ON part."tenantId" = tenant AND part."id" = b."subAssemblyStyleId"
                       WHERE b."tenantId" = tenant AND b."itemId" = item AND b."subAssemblyRevisionId" IS NOT NULL
                         AND (part."ppeCategory" <> 'NOT_PPE' OR NOT part."protectionSaid" OR public."factory_version_protects"(tenant, b."subAssemblyRevisionId")))
      FROM public."Item" i WHERE i."tenantId" = tenant AND i."id" = item), true)
$$;

-- A hold on a lot or a hide asks it too (as in ..._alone_hold_on_material_guards, but for the last lines).
CREATE OR REPLACE FUNCTION "factory_held_protects"(tenant uuid, subject_type text, subjects uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR subject_type NOT IN ('Lot', 'Hide')
      OR (SELECT count(DISTINCT asked) FROM unnest(subjects) asked) > (SELECT count(*) FROM (
            SELECT l."id" FROM public."Lot" l WHERE subject_type = 'Lot' AND l."tenantId" = tenant AND l."id" = ANY (subjects)
            UNION ALL SELECT h."id" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects)) found)
      OR coalesce((
    SELECT bool_or(public."factory_material_protects"(tenant, l."itemId")) FROM public."Lot" l
     WHERE l."tenantId" = tenant AND l."id" IN (
       SELECT unnest(subjects) WHERE subject_type = 'Lot'
       UNION SELECT h."lotId" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects))), true)
$$;
-- A product protects its rider: it is a class of protective clothing, nobody said yet that it is not, or a part that protects stands in one of its
-- versions. None, or not there: yes, the strict side.
CREATE FUNCTION "factory_style_protects"(tenant uuid, style uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR coalesce((
    SELECT NOT s."protectionSaid" OR s."ppeCategory" <> 'NOT_PPE'
           OR EXISTS (SELECT 1 FROM public."StyleRevision" v WHERE v."tenantId" = tenant AND v."styleId" = s."id" AND public."factory_version_protects"(tenant, v."id"))
      FROM public."Style" s WHERE s."tenantId" = tenant AND s."id" = style), true)
$$;
-- What an inspection plan applies to ("applies to": rule chips) protects its rider: it names no product, or one that protects. The chips of one kind
-- widen and the kinds narrow (factory-domain quality/plans chipsMatch), so a plan that names products is for these alone.
CREATE FUNCTION "factory_chips_protect"(tenant uuid, chips jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) = 0 OR bool_or(s."id" IS NULL OR public."factory_style_protects"(tenant, s."id"))
    FROM jsonb_array_elements(chips) chip LEFT JOIN public."Style" s ON s."tenantId" = tenant AND s."id"::text = lower(chip ->> 'value')
   WHERE chip ->> 'kind' = 'STYLE'
$$;
CREATE FUNCTION "factory_checked_protects"(tenant uuid, record_type text, record uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(CASE record_type
    WHEN 'Inspection' THEN (SELECT public."factory_order_protects"(tenant, r."workOrderId") FROM public."Inspection" r WHERE r."tenantId" = tenant AND r."id" = record)
    WHEN 'InProcessCheck' THEN (SELECT public."factory_order_protects"(tenant, r."workOrderId") FROM public."InProcessCheck" r WHERE r."tenantId" = tenant AND r."id" = record)
    WHEN 'IncomingInspection' THEN (SELECT CASE WHEN r."workOrderId" IS NOT NULL THEN public."factory_order_protects"(tenant, r."workOrderId")
                                                ELSE public."factory_material_protects"(tenant, coalesce(r."itemId", (SELECT l."itemId" FROM public."Lot" l WHERE l."tenantId" = tenant AND l."id" = r."lotId"))) END
                                      FROM public."IncomingInspection" r WHERE r."tenantId" = tenant AND r."id" = record)
    -- Any one of the things it names is enough; one that names none of them protects.
    WHEN 'Nonconformance' THEN (SELECT coalesce(r."workOrderId", r."styleId", r."itemId", r."lotId") IS NULL
                                       OR (r."workOrderId" IS NOT NULL AND public."factory_order_protects"(tenant, r."workOrderId"))
                                       OR (r."styleId" IS NOT NULL AND public."factory_style_protects"(tenant, r."styleId"))
                                       OR (r."itemId" IS NOT NULL AND public."factory_material_protects"(tenant, r."itemId"))
                                       OR (r."lotId" IS NOT NULL AND public."factory_material_protects"(tenant, (SELECT l."itemId" FROM public."Lot" l WHERE l."tenantId" = tenant AND l."id" = r."lotId")))
                                  FROM public."Nonconformance" r WHERE r."tenantId" = tenant AND r."id" = record)
    END, true)
$$;

REVOKE ALL ON FUNCTION "factory_alone_door"(uuid, uuid, integer, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_says"(uuid, uuid, integer, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_door_all"(uuid, uuid, integer, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_says_all"(uuid, uuid, integer, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_material_protects"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_style_protects"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_chips_protect"(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_checked_protects"(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_material_protects"(uuid, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_style_protects"(uuid, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_chips_protect"(uuid, jsonb) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_checked_protects"(uuid, text, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_door_all"(uuid, uuid, integer, text, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_says_all"(uuid, uuid, integer, text, uuid) TO "factory_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_door"(uuid, uuid, integer, text, uuid) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_says"(uuid, uuid, integer, text, uuid) TO "factory_runtime", "factory_floor_runtime";

-- ---- an offer that needs a yes (door QUOTES) ----
CREATE OR REPLACE FUNCTION "factory_quote_approval_not_own"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."decidedById" = NEW."createdById" THEN
    -- alone: decided now by who is alone; or decided so before, and another field of the row changes.
    IF NOT (TG_OP = 'UPDATE' AND OLD."decidedById" IS NOT DISTINCT FROM NEW."decidedById")
       AND NOT "factory_alone_says"(NEW."tenantId", (SELECT q."companyId" FROM "QuoteVersion" v JOIN "Quote" q ON q."tenantId" = v."tenantId" AND q."id" = v."quoteId"
                                                      WHERE v."tenantId" = NEW."tenantId" AND v."id" = NEW."versionId"), 2, 'quotes.approve', NEW."decidedById") THEN
      RAISE EXCEPTION 'sales: quote approval % is decided by another person than the one who asked for it: nobody approves their own request, the Owner included (Owner answer Q3)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- a stock count that differs (door COUNTS): the yes to its differences ----
CREATE OR REPLACE FUNCTION "factory_stock_count_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  submit_cols CONSTANT text[] := ARRAY['submittedAt', 'submittedById', 'differenceAmount', 'approvalRequired'];
  approve_cols CONSTANT text[] := ARRAY['approvedAt', 'approvedById', 'approvalNote'];
  reject_cols CONSTANT text[] := ARRAY['rejectedAt', 'rejectedById', 'rejectReason'];
  apply_cols CONSTANT text[] := ARRAY['appliedAt', 'appliedById'];
  sign_cols CONSTANT text[] := ARRAY['signedOffAt', 'signedOffById', 'valuedListFileId'];
  cancel_cols CONSTANT text[] := ARRAY['cancelledAt', 'cancelReason'];
  moved boolean;
  file_type text;
  file_record uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'counts: stock count % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'COUNTING') OR NEW."submittedAt" IS NOT NULL OR NEW."approvedAt" IS NOT NULL
       OR NEW."rejectedAt" IS NOT NULL OR NEW."appliedAt" IS NOT NULL OR NEW."signedOffAt" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'counts: stock count % starts DRAFT or COUNTING, with nothing submitted, decided, applied or signed off', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."kind", NEW."locationId", NEW."itemId", NEW."lotId", NEW."itemKind",
        NEW."inventoryDate", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."number", OLD."kind", OLD."locationId", OLD."itemId", OLD."lotId", OLD."itemKind",
        OLD."inventoryDate", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'counts: the company, number, kind, scope, inventory date and creation of stock count % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    moved := NEW."status" <> OLD."status";
    -- W2b-5 (wave 36/44): the floor writes lines and scans of a COUNTING count under the count's lock, shared; a count leaves
    -- COUNTING under it exclusively, so the writes in flight finish first and none follows (the floor cannot lock the row).
    IF moved AND OLD."status" = 'COUNTING' THEN
      PERFORM pg_advisory_xact_lock("factory_wh_count_key"(OLD."tenantId", OLD."id"));
    END IF;
    -- W2b-5 (SCM-226): whether it freezes what it counts is chosen while DRAFT.
    IF OLD."status" <> 'DRAFT' AND NEW."freezeMoves" IS DISTINCT FROM OLD."freezeMoves" THEN
      RAISE EXCEPTION 'counts: stock count % counts already; whether it freezes moves was chosen while it was DRAFT', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('SIGNED_OFF', 'CANCELLED') AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'counts: stock count % is %; it changes no more', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPLIED'
       AND (NEW."status" <> 'SIGNED_OFF'
            OR (to_jsonb(NEW) - (kept || sign_cols || ARRAY['status', 'version', 'updatedAt']))
               IS DISTINCT FROM (to_jsonb(OLD) - (kept || sign_cols || ARRAY['status', 'version', 'updatedAt']))) THEN
      RAISE EXCEPTION 'counts: stock count % is APPLIED: its history changes no more, but the year-end sign-off', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF moved AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('COUNTING', 'CANCELLED'))
                      OR (OLD."status" = 'COUNTING' AND NEW."status" IN ('SUBMITTED', 'CANCELLED'))
                      OR (OLD."status" = 'SUBMITTED' AND NEW."status" IN ('APPROVED', 'COUNTING', 'CANCELLED'))
                      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('APPLIED', 'CANCELLED'))
                      OR (OLD."status" = 'APPLIED' AND NEW."status" = 'SIGNED_OFF')) THEN
      RAISE EXCEPTION 'counts: stock count % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt")
       OR (OLD."snapshotAt" IS NOT NULL AND NEW."snapshotAt" IS DISTINCT FROM OLD."snapshotAt") THEN
      RAISE EXCEPTION 'counts: the start and snapshot of stock count % are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (moved AND ((OLD."status" = 'COUNTING' AND NEW."status" = 'SUBMITTED') OR (OLD."status" = 'SUBMITTED' AND NEW."status" = 'COUNTING')))
       AND (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (submit_cols))
           IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (submit_cols)) THEN
      RAISE EXCEPTION 'counts: stock count % is submitted (and its differences valued) only in the move COUNTING → SUBMITTED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (moved AND OLD."status" = 'SUBMITTED' AND NEW."status" = 'APPROVED')
       AND (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (approve_cols))
           IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (approve_cols)) THEN
      RAISE EXCEPTION 'counts: stock count % is approved only in the move SUBMITTED → APPROVED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF moved AND OLD."status" = 'SUBMITTED' AND NEW."status" = 'COUNTING' THEN
      IF NEW."rejectedAt" IS NULL OR NEW."rejectedAt" IS NOT DISTINCT FROM OLD."rejectedAt" THEN
        RAISE EXCEPTION 'counts: stock count % goes back to COUNTING with a new rejection (when, by whom, why)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (reject_cols))
          IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (reject_cols)) THEN
      RAISE EXCEPTION 'counts: the rejection of stock count % is written only in the move SUBMITTED → COUNTING', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (moved AND NEW."status" = 'APPLIED')
       AND (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (apply_cols))
           IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (apply_cols)) THEN
      RAISE EXCEPTION 'counts: stock count % is applied only in the move APPROVED → APPLIED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (moved AND NEW."status" = 'SIGNED_OFF')
       AND (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (sign_cols))
           IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (sign_cols)) THEN
      RAISE EXCEPTION 'counts: stock count % is signed off only in the move APPLIED → SIGNED_OFF', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (moved AND NEW."status" = 'CANCELLED')
       AND (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(NEW)) WHERE key = ANY (cancel_cols))
           IS DISTINCT FROM (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(OLD)) WHERE key = ANY (cancel_cols)) THEN
      RAISE EXCEPTION 'counts: stock count % is cancelled only in its move to CANCELLED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF moved AND NEW."status" = 'SUBMITTED'
       AND EXISTS (SELECT 1 FROM "StockCountLine" l
                   WHERE l."tenantId" = NEW."tenantId" AND l."countId" = NEW."id"
                     AND (l."countedQuantity" IS NULL OR (l."recountRequestedAt" IS NOT NULL AND l."recountQuantity" IS NULL))) THEN
      RAISE EXCEPTION 'counts: stock count % is submitted once every line is counted and every recount asked for is done', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-5 (wave 36/44, SCM-293): while the company's switch is on (InventorySettings.counterNotApprover; on without a
    -- row); and who counted is also who scanned a unit of the line (an office user, or the office user a worker is).
    IF moved AND NEW."status" = 'APPROVED' AND NEW."approvalRequired"
       AND "factory_wh_counter_not_approver"(NEW."tenantId", NEW."companyId")
       AND EXISTS (SELECT 1 FROM "StockCountLine" l
                   WHERE l."tenantId" = NEW."tenantId" AND l."countId" = NEW."id"
                     AND coalesce(l."recountQuantity", l."countedQuantity") <> l."expectedQuantity"
                     AND (l."countedById" = NEW."approvedById" OR l."recountedById" = NEW."approvedById"
                          OR EXISTS (SELECT 1 FROM "StockCountScan" s
                                       LEFT JOIN "Worker" w ON w."tenantId" = s."tenantId" AND w."id" = s."scannedByWorkerId"
                                      WHERE s."tenantId" = l."tenantId" AND s."lineId" = l."id"
                                        AND (s."scannedById" = NEW."approvedById" OR w."userId" = NEW."approvedById")))) THEN
      -- alone: approved now by who is alone.
      IF NOT "factory_alone_says"(NEW."tenantId", NEW."companyId", 2, 'inventory.counts.approve', NEW."approvedById") THEN
        RAISE EXCEPTION 'counts: % counted a line of stock count % that differs; the counter never approves their own variance (SCM-229)', NEW."approvedById", NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF moved AND NEW."status" = 'APPLIED'
       AND EXISTS (SELECT 1 FROM "StockCountLine" l
                   WHERE l."tenantId" = NEW."tenantId" AND l."countId" = NEW."id"
                     AND coalesce(l."recountQuantity", l."countedQuantity") <> l."expectedQuantity" AND l."moveId" IS NULL) THEN
      RAISE EXCEPTION 'counts: stock count % is applied once every line that differs names its COUNT move (write the lines first)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' OR (NEW."kind" = 'YEAR_END') <> (NEW."inventoryDate" IS NOT NULL)
     OR (NEW."lotId" IS NOT NULL AND NEW."itemId" IS NULL) THEN
    RAISE EXCEPTION 'counts: stock count % has a number, an inventory date exactly when it is YEAR_END, and the item of a lot in its scope', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."startedAt" IS NULL) <> (NEW."snapshotAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."startedAt" IS NOT NULL)
     OR (NEW."status" NOT IN ('DRAFT', 'CANCELLED') AND NEW."startedAt" IS NULL) THEN
    RAISE EXCEPTION 'counts: stock count % has its start and snapshot exactly from COUNTING on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."submittedAt" IS NULL) <> (NEW."submittedById" IS NULL) OR (NEW."submittedAt" IS NULL) <> (NEW."differenceAmount" IS NULL)
     OR NEW."differenceAmount" < 0
     OR (NEW."status" IN ('DRAFT', 'COUNTING') AND NEW."submittedAt" IS NOT NULL)
     OR (NEW."status" IN ('SUBMITTED', 'APPROVED', 'APPLIED', 'SIGNED_OFF') AND NEW."submittedAt" IS NULL) THEN
    RAISE EXCEPTION 'counts: stock count % is submitted (when, by whom, the value of its differences, 0 or more) exactly from SUBMITTED on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL)
     OR (NEW."status" IN ('DRAFT', 'COUNTING', 'SUBMITTED') AND NEW."approvedAt" IS NOT NULL)
     OR (NEW."status" IN ('APPROVED', 'APPLIED', 'SIGNED_OFF') AND NEW."approvedAt" IS NULL) THEN
    RAISE EXCEPTION 'counts: stock count % is approved (when, by whom) exactly from APPROVED on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."appliedAt" IS NULL) <> (NEW."appliedById" IS NULL)
     OR (NEW."appliedAt" IS NOT NULL) <> (NEW."status" IN ('APPLIED', 'SIGNED_OFF')) THEN
    RAISE EXCEPTION 'counts: stock count % is applied (when, by whom) exactly from APPLIED on', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."signedOffAt" IS NULL) <> (NEW."signedOffById" IS NULL) OR (NEW."signedOffAt" IS NULL) <> (NEW."valuedListFileId" IS NULL)
     OR (NEW."signedOffAt" IS NOT NULL) <> (NEW."status" = 'SIGNED_OFF')
     OR (NEW."status" = 'SIGNED_OFF' AND NEW."kind" <> 'YEAR_END') THEN
    RAISE EXCEPTION 'counts: stock count % is signed off (when, by whom, its valued list) exactly when SIGNED_OFF, a year-end count', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."cancelledAt" IS NOT NULL) <> (NEW."status" = 'CANCELLED')
     OR (NEW."cancelledAt" IS NULL) <> (btrim(coalesce(NEW."cancelReason", '')) = '') THEN
    RAISE EXCEPTION 'counts: stock count % is cancelled with its reason exactly when CANCELLED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."rejectedAt" IS NULL) <> (NEW."rejectedById" IS NULL)
     OR (NEW."rejectedAt" IS NULL) <> (btrim(coalesce(NEW."rejectReason", '')) = '') THEN
    RAISE EXCEPTION 'counts: the rejection of stock count % says when, by whom and why, or nothing', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."valuedListFileId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."valuedListFileId" IS DISTINCT FROM OLD."valuedListFileId") THEN
    SELECT f."recordType", f."recordId" INTO file_type, file_record
      FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."valuedListFileId";
    IF FOUND AND (file_type <> 'StockCount' OR file_record <> NEW."id") THEN
      RAISE EXCEPTION 'counts: the valued list of stock count % is a file of that count', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the same: its recount by who counted ----
CREATE OR REPLACE FUNCTION "factory_stock_count_scan_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  count_state text;
  count_company uuid;
  line_counter uuid;
  line_recount_asked timestamptz;
BEGIN
  IF NEW."quantity" <= 0 THEN
    RAISE EXCEPTION 'counts: scan % adds above 0 to its line (a hide''s area, a roll''s length, a box''s pieces)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."scannedById" IS NULL) = (NEW."scannedByWorkerId" IS NULL)
     OR (current_user = 'factory_floor_runtime' AND NEW."scannedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'counts: scan % is made by an office user or a worker of the site, exactly one (a floor session as its worker)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" IS NOT NULL AND NEW."code" !~ '^\S{1,120}$' THEN
    RAISE EXCEPTION 'counts: scan % names what was scanned by its code (1 to 120 characters, no spaces), or nothing when it was typed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_not_future"(NEW."scannedAt") THEN
    RAISE EXCEPTION 'counts: scan % was made at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock_shared("factory_wh_count_key"(NEW."tenantId", NEW."countId"));
  SELECT c."status"::text, c."companyId" INTO count_state, count_company
    FROM "StockCount" c WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."id" = NEW."countId";
  IF FOUND AND count_state <> 'COUNTING' THEN
    RAISE EXCEPTION 'counts: units are scanned into a COUNTING count, not a % one (scan %)', count_state, NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT l."countedById", l."recountRequestedAt" INTO line_counter, line_recount_asked
    FROM "StockCountLine" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."siteId" AND l."id" = NEW."lineId";
  IF FOUND AND NEW."pass" = 'RECOUNT' THEN
    IF line_recount_asked IS NULL THEN
      RAISE EXCEPTION 'counts: scan % recounts line %, whose recount was not asked', NEW."id", NEW."lineId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF "factory_wh_counter_not_approver"(NEW."tenantId", count_company)
       AND ((NEW."scannedById" IS NOT NULL AND NEW."scannedById" = line_counter)
            OR EXISTS (SELECT 1 FROM "StockCountScan" s
                        WHERE s."tenantId" = NEW."tenantId" AND s."lineId" = NEW."lineId" AND s."pass" = 'COUNT'
                          AND (s."scannedById" = NEW."scannedById" OR s."scannedByWorkerId" = NEW."scannedByWorkerId"))) THEN
      -- alone: nobody else may count here.
      IF NOT "factory_alone_says"(NEW."tenantId", count_company, 2, 'inventory.counts.scan', coalesce(NEW."scannedById", NEW."scannedByWorkerId")) THEN
        RAISE EXCEPTION 'counts: line % was counted by the same person; its recount is another person''s (separation of duties, SCM-229)', NEW."lineId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- a count that is put right (door CORRECTIONS): the scan's correction ----
CREATE OR REPLACE FUNCTION "factory_scan_correction_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  deciding CONSTANT text[] := ARRAY['status', 'decidedById', 'decidedAt', 'decisionNote', 'correctionScanId', 'version', 'updatedAt'];
  order_state text;
  garments integer;
  target record;
  answer record;
  scan_worker uuid;
  scan_creator uuid;
  alone boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: correction request % is decided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PENDING' OR NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."decisionNote" IS NOT NULL OR NEW."correctionScanId" IS NOT NULL THEN
      RAISE EXCEPTION 'production: correction request % is asked PENDING, undecided', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF btrim(NEW."reason") = '' OR btrim(NEW."clientRequestId") = '' THEN
      RAISE EXCEPTION 'production: correction request % says why and carries the device''s id for it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF NOT FOUND THEN
      -- Outside this session's scope: the policies refuse the row.
      RETURN NEW;
    END IF;
    IF order_state NOT IN ('RELEASED', 'IN_PROGRESS') THEN
      RAISE EXCEPTION 'production: work order % is %; its scans are corrected only while it is RELEASED or IN_PROGRESS', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT b."quantity" INTO garments FROM "Bundle" b WHERE b."tenantId" = NEW."tenantId" AND b."siteId" = NEW."siteId" AND b."id" = NEW."bundleId";
    IF NEW."goodQuantity" < 0 OR NEW."scrapQuantity" < 0 OR NEW."reworkQuantity" < 0
       OR NEW."goodQuantity" + NEW."scrapQuantity" + NEW."reworkQuantity" NOT BETWEEN 1 AND coalesce(garments, 0) THEN
      RAISE EXCEPTION 'production: correction request % asks from 1 to the % garment(s) of bundle % (good, scrap and rework together)', NEW."id", garments, NEW."bundleId"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT s."kind"::text AS kind, s."bundleId", s."workOrderOperationId" INTO target
      FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."scanId";
    IF target.kind NOT IN ('REPORT', 'CORRECTION')
       OR (target."bundleId", target."workOrderOperationId") IS DISTINCT FROM (NEW."bundleId", NEW."workOrderOperationId") THEN
      RAISE EXCEPTION 'production: correction request % names a report or correction of its own bundle and operation', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = NEW."tenantId" AND v."siteId" = NEW."siteId" AND v."correctsId" = NEW."scanId") THEN
      RAISE EXCEPTION 'production: scan % is undone or corrected already; ask a correction of the scan that stands', NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s5-ov-c3b (C37): an OFFICE ask (the office role, no device) is asked for the person who took the report: it names no worker and
    -- no station (no floor record's subject: factory_production_check_subject is the floor's) and keeps who asked (createdById, the
    -- office user: four eyes below), and it goes in only with the reason the act declared (the override kit, NOT_YOURS).
    IF current_user = 'factory_runtime' AND NEW."deviceId" IS NULL THEN -- owr-s5-ov-c3b (C37)
      IF NEW."askedById" IS NOT NULL OR NEW."stationId" IS NOT NULL OR NEW."createdById" IS NULL THEN -- owr-s5-ov-c3b (C37)
        RAISE EXCEPTION 'production: correction request % asked in the office names no worker and no station, and the office user who asked', NEW."id" -- owr-s5-ov-c3b (C37)
          USING ERRCODE = 'check_violation'; -- owr-s5-ov-c3b (C37)
      END IF; -- owr-s5-ov-c3b (C37)
      IF NOT "factory_override_allows"('NOT_YOURS') THEN -- owr-s5-ov-c3b (C37)
        RAISE EXCEPTION 'production: correction request % is asked in the office for the person who took the report, with a reason (NOT_YOURS)', NEW."id" -- owr-s5-ov-c3b (C37)
          USING ERRCODE = 'check_violation'; -- owr-s5-ov-c3b (C37)
      END IF; -- owr-s5-ov-c3b (C37)
      RETURN NEW; -- owr-s5-ov-c3b (C37)
    END IF; -- owr-s5-ov-c3b (C37)
    PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."askedById", NEW."stationId", 'correction request', NEW."id");
    RETURN NEW;
  END IF;

  -- UPDATE: a write that changes nothing (beyond the policy keys) passes; otherwise only the decision, once.
  IF (to_jsonb(NEW) - kept) IS NOT DISTINCT FROM (to_jsonb(OLD) - kept) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - (kept || deciding)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || deciding)) THEN
    RAISE EXCEPTION 'production: correction request % changes only by its decision', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'production: correction request % is % already; a decision is final', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'PENDING' OR NEW."decidedById" IS NULL OR NEW."decidedAt" IS NULL THEN
    RAISE EXCEPTION 'production: correction request % is decided APPROVED or REFUSED, with who decided it and when', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'REFUSED' AND (btrim(coalesce(NEW."decisionNote", '')) = '' OR NEW."correctionScanId" IS NOT NULL) THEN
    RAISE EXCEPTION 'production: a refusal of correction request % says why and writes no correction', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    SELECT s."kind"::text AS kind, s."correctsId" INTO answer
      FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."correctionScanId";
    IF NEW."correctionScanId" IS NULL OR answer.kind IS DISTINCT FROM 'CORRECTION' OR answer."correctsId" IS DISTINCT FROM NEW."scanId" THEN
      RAISE EXCEPTION 'production: correction request % is approved with the CORRECTION scan that voids scan %', OLD."id", NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Four eyes (MES-096): not the scan's worker or creator, not the asker, not the office account of either worker.
  SELECT s."workerId", s."createdById" INTO scan_worker, scan_creator
    FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."scanId";
  -- alone: who is alone for the office's right and for a team leader's decides their own (a decision is final: it is asked once).
  alone := coalesce(NEW."decidedById" IN (scan_worker, scan_creator, NEW."askedById", NEW."createdById"), false);
  -- Its own statement: a floor session may not name Worker.userId at all, whatever the row.
  IF NOT alone AND current_user <> 'factory_floor_runtime' THEN
    alone := EXISTS (SELECT 1 FROM "Worker" k WHERE k."tenantId" = NEW."tenantId" AND k."id" IN (scan_worker, NEW."askedById") AND k."userId" = NEW."decidedById");
  END IF;
  IF alone THEN
    alone := "factory_alone_door"(NEW."tenantId", (SELECT p."companyId" FROM "Site" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."siteId"), 2, 'floor.lead', NEW."decidedById") AND "factory_alone_says"(NEW."tenantId", (SELECT p."companyId" FROM "Site" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."siteId"), 2, 'production.scan.correct', NEW."decidedById");
  END IF;
  IF NOT alone AND NEW."decidedById" IN (scan_worker, scan_creator, NEW."askedById", NEW."createdById") THEN
    RAISE EXCEPTION 'production: correction request % is decided by another person than the one who took the scan or asked (four eyes)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-2: a team leader on the floor decides too (decidedById: the worker). A floor session reads no Worker.userId (the
  -- column is hidden from it, and a statement naming it is refused whatever it finds): the office answers for that link
  -- here, B-W2b-83's route for the floor (it reads the link in the tenant's system scope, as involvedOf does).
  IF current_user <> 'factory_floor_runtime' AND NOT alone THEN
    IF EXISTS (SELECT 1 FROM "Worker" k WHERE k."tenantId" = NEW."tenantId" AND k."id" IN (scan_worker, NEW."askedById") AND k."userId" = NEW."decidedById") THEN
      RAISE EXCEPTION 'production: correction request % is decided by another person than the one who took the scan or asked (four eyes)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the same: scrap over the limit ----
CREATE OR REPLACE FUNCTION "factory_scrap_approval_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  deciding CONSTANT text[] := ARRAY['status', 'decidedOn', 'decidedAt', 'decidedById', 'reasonCode', 'note', 'version', 'updatedAt'];
  scan record;
  alone boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: scrap approval % is decided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - kept) IS NOT DISTINCT FROM (to_jsonb(OLD) - kept) THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;
  SELECT s."kind"::text AS kind, s."deviceId", s."subcontractReceiptLineId", s."scrapQuantity", s."workerId", s."createdById" INTO scan
    FROM "OperationScan" s WHERE s."tenantId" = NEW."tenantId" AND s."siteId" = NEW."siteId" AND s."id" = NEW."scanId";

  IF TG_OP = 'INSERT' THEN
    IF NEW."limitPieces" < 1 OR position(('scrap:' || NEW."scanId"::text) IN NEW."key") <> 1 THEN
      RAISE EXCEPTION 'production: scrap approval % keeps the limit in force, from 1 piece, and the key scrap:<scan> (one per scan)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND (scan.kind <> 'REPORT' OR scan."deviceId" IS NULL OR scan."subcontractReceiptLineId" IS NOT NULL OR scan."scrapQuantity" <= NEW."limitPieces") THEN
      RAISE EXCEPTION 'production: scrap approval % is of a floor report whose scrap (% piece(s)) is above the limit of %', NEW."id", scan."scrapQuantity", NEW."limitPieces"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (to_jsonb(NEW) - (kept || deciding)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || deciding)) THEN
      RAISE EXCEPTION 'production: scrap approval % changes only by its decision', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'WAITING' THEN
      RAISE EXCEPTION 'production: scrap approval % is % already; a decision is final', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."tenantId" = NEW."tenantId" AND v."siteId" = NEW."siteId" AND v."correctsId" = NEW."scanId") THEN
      RAISE EXCEPTION 'production: scan % was undone or corrected since; its scrap waits for nothing', NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."status" = 'WAITING' AND (NEW."decidedOn" IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL OR NEW."note" IS NOT NULL))
     OR (NEW."status" <> 'WAITING' AND (NEW."decidedOn" IS NULL OR NEW."decidedAt" IS NULL OR NEW."decidedById" IS NULL))
     OR (NEW."status" = 'REFUSED') <> (NEW."reasonCode" IS NOT NULL) OR NEW."reasonCode" !~ '^\S+$' OR btrim(NEW."note") = '' THEN
    RAISE EXCEPTION 'production: scrap approval % is % with the wrong columns: decided exactly when APPROVED or REFUSED (where, when, who), a refusal with its reason (a code, no spaces)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'WAITING' THEN
    IF current_user = 'factory_floor_runtime' AND NEW."decidedOn" <> 'FLOOR' THEN
      RAISE EXCEPTION 'production: scrap approval % is decided on the floor; a floor session writes no office decision', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- alone: who is alone for the office's right and for a team leader's decides their own (a decision is final: it is asked once).
    alone := coalesce(NEW."decidedById" IN (scan."workerId", scan."createdById"), false);
    IF NOT alone AND current_user <> 'factory_floor_runtime' THEN
      alone := EXISTS (SELECT 1 FROM "Worker" k WHERE k."tenantId" = NEW."tenantId" AND k."id" = scan."workerId" AND k."userId" = NEW."decidedById");
    END IF;
    IF alone THEN
      alone := "factory_alone_door"(NEW."tenantId", (SELECT p."companyId" FROM "Site" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."siteId"), 2, 'floor.lead', NEW."decidedById") AND "factory_alone_says"(NEW."tenantId", (SELECT p."companyId" FROM "Site" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."siteId"), 2, 'production.scrap.overLimit', NEW."decidedById");
    END IF;
    IF NOT alone AND NEW."decidedById" IN (scan."workerId", scan."createdById") THEN
      RAISE EXCEPTION 'production: the scrap of scan % is decided by another person than the one who took it (four eyes)', NEW."scanId"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Its own statement: a floor session may not name Worker.userId at all (hidden from it), whatever the row.
    IF current_user <> 'factory_floor_runtime' AND NOT alone THEN
      IF EXISTS (SELECT 1 FROM "Worker" k WHERE k."tenantId" = NEW."tenantId" AND k."id" = scan."workerId" AND k."userId" = NEW."decidedById") THEN
        RAISE EXCEPTION 'production: the scrap of scan % is decided by another person than the one who took it (four eyes)', NEW."scanId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the same: fewer garments, or a new piece for a scrapped one ----
CREATE OR REPLACE FUNCTION "factory_replacement_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  content CONSTANT text[] := ARRAY['quantity', 'part', 'reason'];
  progress CONSTANT text[] := ARRAY['status', 'decidedAt', 'decidedById', 'decisionNote', 'cutLogId', 'recutTicketId', 'doneAt', 'cancelledAt', 'cancelReason', 'note',
                                    'version', 'updatedAt'];
  order_state text;
  cell_quantity integer;
  decided boolean;
  ticket record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: replacement % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL OR NEW."cutLogId" IS NOT NULL THEN
      RAISE EXCEPTION 'production: replacement % starts OPEN, undecided and not cut', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - (kept || content || progress)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || content || progress)) THEN
      RAISE EXCEPTION 'production: the work order, cell, kind, sources and creation of replacement % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (NEW."quantity", NEW."part", NEW."reason") IS DISTINCT FROM (OLD."quantity", OLD."part", OLD."reason") THEN
      RAISE EXCEPTION 'production: replacement % is %; its garments, part and reason change only while OPEN', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('DONE', 'REFUSED', 'CANCELLED')
       AND (to_jsonb(NEW) - (kept || ARRAY['note', 'version', 'updatedAt'])) IS DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'production: replacement % is %; only its note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."kind" = 'REDUCE' AND NEW."status" IN ('APPROVED', 'REFUSED'))
                OR (OLD."status" = 'OPEN' AND NEW."kind" = 'RECUT' AND NEW."status" = 'DONE')
                OR (OLD."status" = 'OPEN' AND NEW."status" = 'CANCELLED')
                OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('DONE', 'CANCELLED'))) THEN
      RAISE EXCEPTION 'production: replacement % (%) cannot move from % to % (a REDUCE is approved or refused first, a RECUT is done by its cut)', OLD."id", OLD."kind", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."decidedAt" IS NOT NULL AND (NEW."decidedAt", NEW."decidedById", NEW."decisionNote") IS DISTINCT FROM (OLD."decidedAt", OLD."decidedById", OLD."decisionNote") THEN
      RAISE EXCEPTION 'production: replacement % was decided once; the decision stays', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- W2b-2 (wave 13/16): the recut ticket is given while OPEN. W2b-4 (wave 24/33): it is never cleared, and while OPEN
    -- another ticket takes its place once the named one is VOID (B-W2b-117).
    IF NEW."recutTicketId" IS DISTINCT FROM OLD."recutTicketId" THEN
      IF OLD."status" <> 'OPEN' OR NEW."recutTicketId" IS NULL THEN
        RAISE EXCEPTION 'production: replacement %: its recut ticket is given while it is OPEN and never changes (never cleared; a VOID one is replaced)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."recutTicketId" IS NOT NULL THEN
        SELECT t."number", t."status"::text AS status INTO ticket
          FROM "CutTicket" t WHERE t."tenantId" = OLD."tenantId" AND t."id" = OLD."recutTicketId";
        IF FOUND AND ticket.status <> 'VOID' THEN
          RAISE EXCEPTION 'production: replacement % is recut by ticket %, which is %; its recut ticket never changes until that one is VOID', OLD."id", ticket."number", ticket.status
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;

  IF NEW."quantity" < 1 OR btrim(NEW."reason") = '' OR (NEW."part" IS NOT NULL AND (NEW."kind" <> 'RECUT' OR btrim(NEW."part") = ''))
     OR (NEW."recordType" IS NULL) <> (NEW."recordId" IS NULL) OR btrim(coalesce(NEW."recordType", '-')) = '' THEN
    RAISE EXCEPTION 'production: replacement % has at least one garment, a reason, a part only for a RECUT, and the record behind it as type and id or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."recutTicketId" IS NOT NULL AND NEW."kind" <> 'RECUT' THEN
    RAISE EXCEPTION 'production: replacement % is a %; only a RECUT has a recut ticket', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  decided := NEW."status" IN ('APPROVED', 'REFUSED') OR (NEW."kind" = 'REDUCE' AND NEW."status" = 'DONE');
  IF (decided AND NEW."decidedAt" IS NULL)
     OR (NEW."status" = 'OPEN' AND NEW."decidedAt" IS NOT NULL)
     OR (NEW."kind" = 'RECUT' AND NEW."decidedAt" IS NOT NULL)
     OR (NEW."decidedAt" IS NULL) <> (NEW."decidedById" IS NULL)
     OR (NEW."decidedAt" IS NULL AND NEW."decisionNote" IS NOT NULL)
     OR (NEW."status" = 'REFUSED' AND btrim(coalesce(NEW."decisionNote", '')) = '') THEN
    RAISE EXCEPTION 'production: replacement % is % with the wrong decision: a REDUCE is approved or refused by someone, when, and a refusal says why; a RECUT has no decision', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."decidedById" IS NOT NULL AND NEW."decidedById" = NEW."createdById"
     -- alone: decided now by who is alone; or decided so before, and the request goes on.
     AND NOT (TG_OP = 'UPDATE' AND OLD."decidedById" IS NOT DISTINCT FROM NEW."decidedById")
     AND NOT "factory_alone_says"(NEW."tenantId", NEW."companyId", 2, 'production.scrap.approve', NEW."decidedById") THEN
    RAISE EXCEPTION 'production: replacement % is decided by another person than the one who asked for it (four eyes)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-4 (wave 24/33): a RECUT is DONE by its cut log entry or by its recut ticket (DONE, below); a cut log entry only
  -- on a DONE RECUT.
  IF (NEW."cutLogId" IS NOT NULL AND NOT (NEW."kind" = 'RECUT' AND NEW."status" = 'DONE'))
     OR (NEW."kind" = 'RECUT' AND NEW."status" = 'DONE' AND NEW."cutLogId" IS NULL AND NEW."recutTicketId" IS NULL)
     OR (NEW."status" = 'DONE') <> (NEW."doneAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'production: replacement % is % with the wrong times: a RECUT is DONE exactly with its cut log entry or its DONE recut ticket (a cut log entry only then), done exactly when DONE, cancelled exactly with its time and reason', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
    IF order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED') THEN
      RAISE EXCEPTION 'production: work order % is %; its scrap is replaced while it is RELEASED, IN_PROGRESS, ON_HOLD or COMPLETED', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."sourceScanId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "OperationScan" s
                    WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."sourceScanId" AND (s."workOrderId" <> NEW."workOrderId" OR s."scrapQuantity" < 1)) THEN
      RAISE EXCEPTION 'production: replacement % replaces the scrap of scan %, a scan of its work order with scrap', NEW."id", NEW."sourceScanId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."reworkOrderId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "ReworkOrder" r
                    WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."reworkOrderId" AND (r."status" <> 'DONE' OR r."scrapQuantity" < 1)) THEN
      RAISE EXCEPTION 'production: replacement % replaces the scrap of rework %, which is DONE with scrap', NEW."id", NEW."reworkOrderId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."quantity" IS DISTINCT FROM OLD."quantity" THEN
    SELECT c."quantity" INTO cell_quantity FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."workOrderSizeId";
    IF FOUND AND NEW."quantity" > cell_quantity THEN
      RAISE EXCEPTION 'production: replacement % asks for % garment(s); its cell makes %', NEW."id", NEW."quantity", cell_quantity
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."cutLogId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."cutLogId" IS DISTINCT FROM OLD."cutLogId") THEN
    IF EXISTS (SELECT 1 FROM "CutLog" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."cutLogId")
       AND NOT EXISTS (SELECT 1 FROM "CutLog" c JOIN "CutLogPiece" p ON p."tenantId" = c."tenantId" AND p."cutLogId" = c."id"
                        WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."cutLogId" AND c."reversalOfId" IS NULL
                          AND p."workOrderSizeId" = NEW."workOrderSizeId" AND (NEW."part" IS NULL OR p."part" = NEW."part")) THEN
      RAISE EXCEPTION 'production: replacement % is cut by cut log entry %, an entry (not a reversal) with pieces of its cell%', NEW."id", NEW."cutLogId",
        CASE WHEN NEW."part" IS NULL THEN '' ELSE format(' and part %s', NEW."part") END
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b-4 (wave 24/33): a RECUT DONE without a cut log entry is done by its recut ticket, which is DONE (a fabric recut is cut
  -- on its ticket; B-W2b-117).
  IF NEW."kind" = 'RECUT' AND NEW."status" = 'DONE' AND NEW."cutLogId" IS NULL
     AND (TG_OP = 'INSERT' OR OLD."status" <> 'DONE' OR NEW."recutTicketId" IS DISTINCT FROM OLD."recutTicketId") THEN
    SELECT t."number", t."status"::text AS status INTO ticket
      FROM "CutTicket" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."recutTicketId";
    IF FOUND AND ticket.status <> 'DONE' THEN
      RAISE EXCEPTION 'production: replacement % is done by its recut ticket %, which is % (a RECUT is DONE once its ticket is DONE, or by its cut log entry)', NEW."id", ticket."number", ticket.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- W2b-2 (wave 13/16): the recut ticket is a RECUT ticket of its work order, cell and part, not VOID.
  IF NEW."recutTicketId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."recutTicketId" IS DISTINCT FROM OLD."recutTicketId") THEN
    SELECT t."number", t."kind"::text AS kind, t."status"::text AS status, t."workOrderId", t."workOrderSizeId", t."part" INTO ticket
      FROM "CutTicket" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."recutTicketId";
    IF FOUND AND (ticket.kind <> 'RECUT' OR ticket.status = 'VOID' OR ticket."workOrderId" IS DISTINCT FROM NEW."workOrderId"
                  OR ticket."workOrderSizeId" IS DISTINCT FROM NEW."workOrderSizeId" OR ticket."part" IS DISTINCT FROM NEW."part") THEN
      RAISE EXCEPTION 'production: replacement % is recut by ticket %: a RECUT ticket of its work order, cell and part that is not VOID', NEW."id", ticket."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- requests behind the later doors: a count, another material, a supplier's bank account ----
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
                AND ((NEW."kind"::text IN ('PURCHASE_ORDER', 'PURCHASE_ORDER_CHANGE', 'PURCHASE_REQUEST', 'SALES_ORDER', 'SALES_ORDER_CHANGE', 'PRICE_CHANGE', 'COST_SHEET')
                      AND "factory_alone_door"(NEW."tenantId", NEW."companyId", 1, 'approvals.decide', NEW."decidedById"))
                  OR (NEW."kind"::text IN ('COUNT_VARIANCE', 'STOCK_ADJUSTMENT', 'RECEIPT_OVER_TOLERANCE', 'MATERIAL_SUBSTITUTION', 'SUPPLIER_BANK_CHANGE')
                      AND "factory_alone_door"(NEW."tenantId", NEW."companyId", 2, 'approvals.decide', NEW."decidedById")))) THEN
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

-- ---- a supplier's new bank account (door BANK_ACCOUNTS): the call to a number that stood before, and the check after it ----
CREATE OR REPLACE FUNCTION "factory_supplier_bank_account_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fixed constant text[] := ARRAY['id', 'partyId', 'iban', 'ibanCountry', 'ibanLast4', 'bic', 'bankName', 'holder', 'currency', 'replacesId',
                                 'proposedById', 'proposedAt', 'createdAt', 'createdById'];
  call_back constant text[] := ARRAY['callBackAt', 'callBackById', 'callBackContactId', 'callBackAddressId', 'callBackPhone'];
  by_partner constant boolean := current_user = 'factory_partner_runtime';
  person_audience text;
  person_party uuid;
  person_status text;
  replaced_status text;
  on_file_phone text;
  on_file_created timestamptz;
  on_file_changed timestamptz;
  new_call_back boolean := false;
  new_check boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) = to_jsonb(OLD) THEN
      RETURN NULL;
    END IF;
    IF OLD."status" IN ('REFUSED', 'RETIRED') THEN
      RAISE EXCEPTION 'suppliers: bank account % is % already: it never changes again (propose a new account)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (SELECT jsonb_object_agg(k.name, to_jsonb(NEW) -> k.name) FROM unnest(fixed) AS k(name))
       IS DISTINCT FROM (SELECT jsonb_object_agg(k.name, to_jsonb(OLD) -> k.name) FROM unnest(fixed) AS k(name)) THEN
      RAISE EXCEPTION 'suppliers: bank account % is never changed in place (its IBAN, BIC, bank, holder, currency, the account it replaces, who proposed it and when): propose a new account', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" NOT IN (OLD."version", OLD."version" + 1) THEN
      RAISE EXCEPTION 'suppliers: bank account % moves its version by one at most (% → %)', OLD."id", OLD."version", NEW."version"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'PROPOSED' AND NEW."status" IN ('VERIFIED', 'ACTIVE', 'REFUSED'))
                OR (OLD."status" = 'VERIFIED' AND NEW."status" IN ('ACTIVE', 'REFUSED'))
                OR (OLD."status" = 'ACTIVE' AND NEW."status" = 'RETIRED')) THEN
      RAISE EXCEPTION 'suppliers: bank account % goes PROPOSED → VERIFIED → ACTIVE → RETIRED (or PROPOSED, VERIFIED → REFUSED), not % → %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."callBackAt" IS NOT NULL
       AND (SELECT jsonb_object_agg(k.name, to_jsonb(NEW) -> k.name) FROM unnest(call_back) AS k(name))
           IS DISTINCT FROM (SELECT jsonb_object_agg(k.name, to_jsonb(OLD) -> k.name) FROM unnest(call_back) AS k(name)) THEN
      RAISE EXCEPTION 'suppliers: the call-back of bank account % is recorded once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."verifiedAt" IS NOT NULL AND (NEW."verifiedAt", NEW."verifiedById") IS DISTINCT FROM (OLD."verifiedAt", OLD."verifiedById"))
       OR (OLD."activatedAt" IS NOT NULL AND NEW."activatedAt" IS DISTINCT FROM OLD."activatedAt") THEN
      RAISE EXCEPTION 'suppliers: the check and the activation of bank account % are recorded once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    new_call_back := OLD."callBackAt" IS NULL AND NEW."callBackAt" IS NOT NULL;
    new_check := OLD."verifiedAt" IS NULL AND NEW."verifiedAt" IS NOT NULL;
    IF new_call_back AND OLD."status" <> 'PROPOSED' THEN
      RAISE EXCEPTION 'suppliers: the call-back of bank account % is recorded while it is PROPOSED', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."status" <> 'PROPOSED' OR NEW."version" <> 1
       OR num_nonnulls(NEW."callBackAt", NEW."callBackById", NEW."callBackContactId", NEW."callBackAddressId", NEW."callBackPhone",
                       NEW."verifiedAt", NEW."verifiedById", NEW."activatedAt", NEW."refusedAt", NEW."refusedById", NEW."refuseReason",
                       NEW."retiredAt", NEW."retireReason") > 0 THEN
      RAISE EXCEPTION 'suppliers: bank account % is proposed PROPOSED at version 1, with no call-back, check or decision yet (a change is a new account)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_supplier_iban_ok"(NEW."iban") THEN
      RAISE EXCEPTION 'suppliers: bank account % has an IBAN: a country, two check digits that hold (ISO 7064 mod 97-10) and 11 to 30 letters or digits, upper case, no spaces', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."bic" IS NOT NULL AND NEW."bic" !~ '^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$' THEN
      RAISE EXCEPTION 'suppliers: the BIC of bank account % is 8 or 11 upper-case letters and digits (bank, country, location, branch)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."holder" IS NULL OR NOT "factory_recall_words_ok"(NEW."holder", 140, false) OR NOT "factory_recall_words_ok"(NEW."bankName", 140, false) THEN
      RAISE EXCEPTION 'suppliers: bank account % names its holder (one line, 1 to 140 characters) and, when given, its bank (1 to 140)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."currency" IS NULL OR NEW."currency" !~ '^[A-Z]{3}$' THEN
      RAISE EXCEPTION 'suppliers: the currency of bank account % is three capitals (ISO 4217)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_recall_not_future"(NEW."proposedAt") THEN
      RAISE EXCEPTION 'suppliers: bank account % is not proposed in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Who proposed it: an active office user, or an active person of the account's own party; a partner session only one of
    -- its own people (it reads only them).
    SELECT u."audience"::text, u."partyId", u."status"::text INTO person_audience, person_party, person_status
      FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."proposedById";
    IF NOT FOUND OR person_status <> 'ACTIVE'
       OR (person_audience = 'PARTNER' AND person_party IS DISTINCT FROM NEW."partyId")
       OR (by_partner AND person_audience <> 'PARTNER') THEN
      RAISE EXCEPTION 'suppliers: bank account % is proposed by an active office user, or by an active person of its own supplier in the portal', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."replacesId" IS NOT NULL THEN
      -- The reference keeps it an account of the same party, which a partner session reads too.
      SELECT b."status"::text INTO replaced_status FROM "SupplierBankAccount" b WHERE b."tenantId" = NEW."tenantId" AND b."id" = NEW."replacesId";
      IF NEW."replacesId" = NEW."id" OR (FOUND AND replaced_status <> 'ACTIVE') THEN
        RAISE EXCEPTION 'suppliers: bank account % replaces the ACTIVE account of its party (not %)', NEW."id", coalesce(replaced_status, 'itself')
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  -- Every row: its status and the columns of each step agree.
  IF num_nonnulls(NEW."callBackAt", NEW."callBackById", NEW."callBackPhone") NOT IN (0, 3)
     OR (NEW."callBackAt" IS NULL AND num_nonnulls(NEW."callBackContactId", NEW."callBackAddressId") > 0)
     OR (NEW."callBackAt" IS NOT NULL AND num_nonnulls(NEW."callBackContactId", NEW."callBackAddressId") <> 1) THEN
    RAISE EXCEPTION 'suppliers: the call-back of bank account % has when, who called, the number and exactly one contact or address it is the phone of: all or none', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."verifiedAt" IS NULL) <> (NEW."verifiedById" IS NULL)
     OR (NEW."verifiedAt" IS NOT NULL AND NEW."callBackAt" IS NULL)
     OR ((NEW."status" IN ('VERIFIED', 'ACTIVE', 'RETIRED')) AND NEW."verifiedAt" IS NULL)
     OR (NEW."status" = 'PROPOSED' AND NEW."verifiedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'suppliers: bank account % is VERIFIED, ACTIVE or RETIRED exactly once a second person checked it after the call-back (when and who)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('ACTIVE', 'RETIRED')) <> (NEW."activatedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'suppliers: bank account % is ACTIVE (or RETIRED) exactly with when it became active', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'REFUSED') <> (NEW."refusedAt" IS NOT NULL)
     OR num_nonnulls(NEW."refusedAt", NEW."refusedById", NEW."refuseReason") NOT IN (0, 3)
     OR NOT "factory_recall_words_ok"(NEW."refuseReason", 2000, true) THEN
    RAISE EXCEPTION 'suppliers: bank account % is REFUSED exactly with when, by whom and why (1 to 2000 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'RETIRED') <> (NEW."retiredAt" IS NOT NULL)
     OR (NEW."retireReason" IS NOT NULL AND NEW."retiredAt" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."retireReason", 500, false) THEN
    RAISE EXCEPTION 'suppliers: bank account % is RETIRED exactly with when, and why only then (one line, 1 to 500 characters)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- The call-back (SCM-007): to a number on file before the proposal, by someone who did not propose or write it.
    IF new_call_back THEN
      IF NEW."callBackAt" < NEW."proposedAt" OR NOT "factory_recall_not_future"(NEW."callBackAt") THEN
        RAISE EXCEPTION 'suppliers: the call-back of bank account % is after its proposal and not in the future', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      -- alone: who is alone calls and checks too. The call itself is asked of everybody, always to a number on file before the change; of who calls on
      -- their own proposal, to one that stood there for days before it (below).
      IF NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."callBackById")
         OR ((NEW."callBackById" = NEW."proposedById" OR NEW."callBackById" IS NOT DISTINCT FROM NEW."createdById")
             AND NOT "factory_alone_says_all"(NEW."tenantId", (SELECT p."companyId" FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId"), 2, 'purchasing.bank.callBack', NEW."callBackById")) THEN
        RAISE EXCEPTION 'suppliers: the call-back of bank account % is made by an active office user who neither proposed nor wrote the account', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."callBackContactId" IS NOT NULL THEN
        SELECT c."phone", c."createdAt", c."updatedAt" INTO on_file_phone, on_file_created, on_file_changed
          FROM "PartyContact" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."callBackContactId";
      ELSE
        SELECT a."phone", a."createdAt", a."updatedAt" INTO on_file_phone, on_file_created, on_file_changed
          FROM "PartyAddress" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."callBackAddressId";
      END IF;
      IF NOT FOUND OR on_file_created >= NEW."proposedAt" OR on_file_changed >= NEW."proposedAt" THEN
        RAISE EXCEPTION 'suppliers: the call-back of bank account % goes to a number we had on file before the proposal: a contact or address of the supplier made and last changed before it', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      -- alone: 7 days of 24 hours (factory-domain purchasing/bank ALONE_NUMBER_DAYS) from the number's last change to this proposal.
      IF (NEW."callBackById" = NEW."proposedById" OR NEW."callBackById" IS NOT DISTINCT FROM NEW."createdById")
         AND greatest(on_file_created, on_file_changed) > NEW."proposedAt" - interval '168 hours' THEN
        RAISE EXCEPTION 'suppliers: the call-back of bank account % by who proposed it goes to a number that stood on the supplier unchanged for 7 days before the proposal', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT "factory_recall_words_ok"(NEW."callBackPhone", 40, false) OR length("factory_supplier_phone_digits"(NEW."callBackPhone")) < 6
         OR "factory_supplier_phone_digits"(NEW."callBackPhone") <> "factory_supplier_phone_digits"(on_file_phone) THEN
        RAISE EXCEPTION 'suppliers: the call-back of bank account % dials the phone on file (its digits), as dialled in one line of up to 40 characters', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- The second person's check: NOBODY VERIFIES THEIR OWN CHANGE (Owner answer Q3 = A), the Owner included.
    IF new_check THEN
      IF NEW."verifiedAt" < NEW."callBackAt" OR NOT "factory_recall_not_future"(NEW."verifiedAt") THEN
        RAISE EXCEPTION 'suppliers: bank account % is checked after its call-back and not in the future', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (NEW."verifiedById" = NEW."proposedById" OR NEW."verifiedById" IS NOT DISTINCT FROM NEW."createdById")
         AND NOT "factory_alone_says_all"(NEW."tenantId", (SELECT p."companyId" FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId"), 2, 'purchasing.bank.verify', NEW."verifiedById") THEN
        RAISE EXCEPTION 'suppliers: bank account % is checked by a second person: never the one who proposed or wrote it (nobody verifies their own change)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."verifiedById") THEN
        RAISE EXCEPTION 'suppliers: bank account % is checked by an active office user', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF OLD."activatedAt" IS NULL AND NEW."activatedAt" IS NOT NULL
       AND (NEW."activatedAt" < NEW."verifiedAt" OR NOT "factory_recall_not_future"(NEW."activatedAt")) THEN
      RAISE EXCEPTION 'suppliers: bank account % becomes active after its check and not in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."refusedAt" IS NULL AND NEW."refusedAt" IS NOT NULL
       AND (NEW."refusedAt" < NEW."proposedAt" OR NOT "factory_recall_not_future"(NEW."refusedAt")
            OR NOT "factory_supplier_office_person_ok"(NEW."tenantId", NEW."refusedById")) THEN
      RAISE EXCEPTION 'suppliers: bank account % is refused by an active office user, after its proposal and not in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."retiredAt" IS NULL AND NEW."retiredAt" IS NOT NULL
       AND (NEW."retiredAt" < NEW."activatedAt" OR NOT "factory_recall_not_future"(NEW."retiredAt")) THEN
      RAISE EXCEPTION 'suppliers: bank account % is retired after it became active and not in the future', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- another material instead (door SUBSTITUTIONS), never for what protects its rider ----
CREATE OR REPLACE FUNCTION "factory_material_substitution_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  floor_session boolean := current_user = 'factory_floor_runtime';
  floor_issue CONSTANT text[] := ARRAY['status', 'issuedAt', 'moveIds', 'toLotId', 'version', 'updatedAt'];
  moved boolean := false;
  taken_back boolean := false;
  order_state text;
  alternate record;
  lot record;
  asker_user uuid;
  wanted integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'WAITING' OR NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL OR NEW."refuseReason" IS NOT NULL
       OR NEW."issuedAt" IS NOT NULL OR cardinality(NEW."moveIds") > 0 OR NEW."withdrawnAt" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL THEN
      RAISE EXCEPTION 'warehouse: substitution % is asked first (WAITING, nothing decided, issued or withdrawn)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text INTO order_state FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
    IF FOUND AND order_state NOT IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD') THEN
      RAISE EXCEPTION 'warehouse: work order % is %; a substitute is asked for a work order that is not done', NEW."workOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    moved := NEW."status" <> OLD."status";
    -- A move leaves the row only once it is reversed.
    IF EXISTS (SELECT 1 FROM unnest(OLD."moveIds") AS given("id")
                WHERE NOT given."id" = ANY (NEW."moveIds")
                  AND NOT EXISTS (SELECT 1 FROM "StockMove" r WHERE r."tenantId" = OLD."tenantId" AND r."reversalOfId" = given."id")) THEN
      RAISE EXCEPTION 'warehouse: a move that gave substitution % leaves it only once it is reversed', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    taken_back := OLD."status" = 'ISSUED' AND NEW."status" = 'APPROVED' AND (cardinality(NEW."moveIds") < cardinality(OLD."moveIds")
      -- Or the work order holds nothing of what these moves gave: it all came back unused.
      OR NEW."moveIds" = OLD."moveIds" AND NOT EXISTS (
        SELECT 1 FROM "StockMove" g
         WHERE g."tenantId" = OLD."tenantId" AND g."id" = ANY (OLD."moveIds")
           AND (SELECT COALESCE(sum(CASE WHEN x."toLocationId" IS NULL THEN x."baseQuantity" ELSE -x."baseQuantity" END), 0) FROM "StockMove" x
                 WHERE x."tenantId" = g."tenantId" AND x."workOrderId" = g."workOrderId" AND x."itemId" = g."itemId"
                   AND x."itemColourId" IS NOT DISTINCT FROM g."itemColourId" AND x."lotId" IS NOT DISTINCT FROM g."lotId" AND x."hideId" IS NOT DISTINCT FROM g."hideId"
                   AND (x."fromLocationId" IS NULL) <> (x."toLocationId" IS NULL)) > 0));
    IF (NEW."siteId", NEW."workOrderId", NEW."styleRevisionId", NEW."bomLineId", NEW."fromItemId", NEW."toItemId", NEW."toItemColourId",
        NEW."alternateId", NEW."quantity", NEW."uom", NEW."baseQuantity", NEW."reasonCode", NEW."reason", NEW."ruleAnswer",
        NEW."requestedById", NEW."requestedByWorkerId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."siteId", OLD."workOrderId", OLD."styleRevisionId", OLD."bomLineId", OLD."fromItemId", OLD."toItemId", OLD."toItemColourId",
        OLD."alternateId", OLD."quantity", OLD."uom", OLD."baseQuantity", OLD."reasonCode", OLD."reason", OLD."ruleAnswer",
        OLD."requestedById", OLD."requestedByWorkerId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'warehouse: what substitution % replaces and by what, how much, why, the rule''s answer, who asked and its creation never change (ask again)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF moved AND NOT ((OLD."status" = 'WAITING' AND NEW."status" IN ('APPROVED', 'REFUSED', 'WITHDRAWN'))
                      OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('ISSUED', 'WITHDRAWN')) OR taken_back) THEN
      RAISE EXCEPTION 'warehouse: substitution % moves WAITING → APPROVED | REFUSED | WITHDRAWN, APPROVED → ISSUED | WITHDRAWN, ISSUED → APPROVED once a move of it is reversed or all of it is back (not % → %)', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF taken_back AND (to_jsonb(NEW) - floor_issue) IS DISTINCT FROM (to_jsonb(OLD) - floor_issue) THEN
      RAISE EXCEPTION 'warehouse: substitution % was taken back: its yes and what it asks stay as they were', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('ISSUED', 'REFUSED', 'WITHDRAWN') AND NOT taken_back
       AND (to_jsonb(NEW) - ARRAY['note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'warehouse: substitution % is % and never changes (only the note)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."approvalTaskId" IS NOT NULL OR OLD."status" <> 'WAITING') AND NEW."approvalTaskId" IS DISTINCT FROM OLD."approvalTaskId" THEN
      RAISE EXCEPTION 'warehouse: the approval task of substitution % is named once, while it waits', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND NEW."status" IN ('APPROVED', 'ISSUED', 'WITHDRAWN')
       AND (NEW."decidedAt", NEW."decidedById") IS DISTINCT FROM (OLD."decidedAt", OLD."decidedById") THEN
      RAISE EXCEPTION 'warehouse: the yes of substitution % is given once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF floor_session
       AND (NOT (moved AND OLD."status" = 'APPROVED' AND NEW."status" = 'ISSUED' OR taken_back
                 OR OLD."status" = 'APPROVED' AND NEW."status" = 'APPROVED' AND NEW."moveIds" IS DISTINCT FROM OLD."moveIds")
            OR (to_jsonb(NEW) - floor_issue) IS DISTINCT FROM (to_jsonb(OLD) - floor_issue)) THEN
      RAISE EXCEPTION 'warehouse: on the floor substitution % is asked for and, once approved, issued; the office decides and withdraws it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."reason" IS NULL OR NOT "factory_recall_words_ok"(NEW."reason", 1000, true)
     OR NOT "factory_wh_code_ok"(NEW."reasonCode") OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'warehouse: substitution % says how much (above 0) and why (1 to 1000 characters; a reason code without spaces)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(NEW."ruleAnswer") IS DISTINCT FROM 'object' OR jsonb_typeof(NEW."ruleAnswer" -> 'may') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'warehouse: substitution % keeps the alternate rule''s answer as it was given ({ "may": true | false, … })', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."requestedById" IS NULL) = (NEW."requestedByWorkerId" IS NULL) OR (floor_session AND TG_OP = 'INSERT' AND NEW."requestedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % is asked by an office user or a worker of the site, exactly one (a floor session as its worker)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-f (BLOCKS F27, the override kit): another material that is no alternate of the line (NOT_ON_THE_LINE), or the
  -- line's own material without a lot (OTHER_COLOUR: an untracked item in another colour), asked with a reason; checked when
  -- the row is written (what it uses never changes after), and the own material again when its lot changes; its later yes,
  -- issue (the floor names the lot it took) or withdrawal passes as it is. The own material naming an alternate never;
  -- every substitution still names its BOM line, and nobody decides their own request (below).
  IF (NEW."toItemId" = NEW."fromItemId" AND NEW."alternateId" IS NOT NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % uses another material as an alternate of its BOM line, or another lot of the line''s own material', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF ((NEW."toItemId" <> NEW."fromItemId" AND NEW."alternateId" IS NULL) OR (NEW."toItemId" = NEW."fromItemId" AND NEW."toLotId" IS NULL))
     AND (TG_OP = 'INSERT' OR (NEW."toItemId" = NEW."fromItemId" AND NEW."toLotId" IS DISTINCT FROM OLD."toLotId")) THEN
    IF NOT "factory_override_allows"(CASE WHEN NEW."toItemId" <> NEW."fromItemId" THEN 'NOT_ON_THE_LINE' ELSE 'OTHER_COLOUR' END) THEN
      RAISE EXCEPTION 'warehouse: substitution % uses another material as an alternate of its BOM line, or another lot of the line''s own material', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" IN ('APPROVED', 'ISSUED', 'REFUSED')) AND NEW."decidedAt" IS NULL
     OR (NEW."status" = 'WAITING' AND (NEW."decidedAt" IS NOT NULL OR NEW."decidedById" IS NOT NULL))
     OR (NEW."decidedById" IS NOT NULL AND NEW."decidedAt" IS NULL)
     OR (NEW."status" = 'REFUSED') <> (NEW."refuseReason" IS NOT NULL)
     OR (NEW."status" = 'REFUSED' AND NEW."decidedById" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."refuseReason", 1000, true)
     OR (NEW."status" IN ('APPROVED', 'ISSUED') AND NEW."approvalTaskId" IS NOT NULL AND NEW."decidedById" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: substitution % is decided (when) from APPROVED or REFUSED on; by whom when a yes was asked, and a no with who and why', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."decidedById" IS NOT NULL AND (NEW."decidedById" = NEW."requestedById" OR NEW."decidedById" = NEW."createdById")
     -- alone: decided now by who is alone; or decided so before, and the substitution goes on.
     AND NOT (TG_OP = 'UPDATE' AND OLD."decidedById" IS NOT DISTINCT FROM NEW."decidedById") THEN
    IF NOT (NOT "factory_order_protects"(NEW."tenantId", NEW."workOrderId") AND "factory_alone_says"(NEW."tenantId", (SELECT o."companyId" FROM "WorkOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."workOrderId"), 2, 'approvals.decide', NEW."decidedById")) THEN
      RAISE EXCEPTION 'warehouse: % asked for substitution %; nobody decides their own request', NEW."decidedById", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."moveIds" IS NULL OR NOT "factory_styles_distinct"(NEW."moveIds") OR (NEW."status" = 'ISSUED') <> (NEW."issuedAt" IS NOT NULL)
     OR (NEW."status" = 'ISSUED' AND cardinality(NEW."moveIds") = 0)
     OR (NEW."status" NOT IN ('APPROVED', 'ISSUED') AND cardinality(NEW."moveIds") > 0) THEN
    RAISE EXCEPTION 'warehouse: substitution % names what was given of it (each move once) while APPROVED or ISSUED; ISSUED says when, with one move at least', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL) OR (NEW."withdrawnAt" IS NULL) <> (NEW."withdrawReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."withdrawReason", 500, true) THEN
    RAISE EXCEPTION 'warehouse: substitution % is withdrawn with when and why (1 to 500 characters) exactly when WITHDRAWN', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt" OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt" OR NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt")
     AND NOT ("factory_recall_not_future"(NEW."decidedAt") AND "factory_recall_not_future"(NEW."issuedAt") AND "factory_recall_not_future"(NEW."withdrawnAt")) THEN
    RAISE EXCEPTION 'warehouse: substitution % is decided, issued or withdrawn at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (when set or changed; a row this session cannot see is skipped).
  IF NEW."decidedById" IS NOT NULL AND NEW."requestedByWorkerId" IS NOT NULL AND NOT floor_session
     AND (TG_OP = 'INSERT' OR NEW."decidedById" IS DISTINCT FROM OLD."decidedById") THEN
    SELECT w."userId" INTO asker_user FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."requestedByWorkerId";
    IF FOUND AND asker_user = NEW."decidedById"
       AND NOT (NOT "factory_order_protects"(NEW."tenantId", NEW."workOrderId") AND "factory_alone_says"(NEW."tenantId", (SELECT o."companyId" FROM "WorkOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."workOrderId"), 2, 'approvals.decide', NEW."decidedById")) THEN
      RAISE EXCEPTION 'warehouse: % asked for substitution % on the floor; nobody decides their own request', NEW."decidedById", NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."alternateId" IS NOT NULL AND TG_OP = 'INSERT' THEN
    SELECT a."bomLineId", a."itemId" INTO alternate FROM "BomLineAlternate" a WHERE a."tenantId" = NEW."tenantId" AND a."id" = NEW."alternateId";
    IF FOUND AND (alternate."bomLineId" <> NEW."bomLineId" OR alternate."itemId" <> NEW."toItemId") THEN
      RAISE EXCEPTION 'warehouse: substitution % uses an alternate of its own BOM line, of the substitute''s material', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLotId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLotId" IS DISTINCT FROM OLD."toLotId") THEN
    SELECT l."qualityStatus"::text AS quality, l."itemColourId" INTO lot FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."toLotId";
    IF FOUND AND (lot.quality = 'REJECTED' OR lot."itemColourId" IS DISTINCT FROM NEW."toItemColourId") THEN
      RAISE EXCEPTION 'warehouse: substitution % uses a lot that is not rejected, in the substitute''s colour', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF cardinality(NEW."moveIds") > 0 AND (TG_OP = 'INSERT' OR NEW."moveIds" IS DISTINCT FROM OLD."moveIds") THEN
    wanted := cardinality(NEW."moveIds");
    IF (SELECT count(*) FROM "StockMove" m
         WHERE m."tenantId" = NEW."tenantId" AND m."siteId" = NEW."siteId" AND m."id" = ANY (NEW."moveIds")
           AND m."reason" = 'ISSUE' AND m."reversalOfId" IS NULL AND m."workOrderId" = NEW."workOrderId"
           AND m."itemId" = NEW."toItemId" AND (NEW."toLotId" IS NULL OR m."lotId" = NEW."toLotId")
           AND NOT EXISTS (SELECT 1 FROM "StockMove" r WHERE r."tenantId" = m."tenantId" AND r."reversalOfId" = m."id")) <> wanted THEN
      RAISE EXCEPTION 'warehouse: substitution % is given by ISSUE moves of its work order and of the substitute (its lot, when named), none of them reversed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- what an inspection plan applies to, once one person alone approved its version ----
CREATE OR REPLACE FUNCTION "factory_inspection_plan_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: inspection plan % is kept (its versions are retired), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."code", NEW."stage", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."code", OLD."stage", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the company, code, stage and creation of inspection plan % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- alone: the version in force was approved by who wrote it, for products that do not protect their rider: the plan is not turned to others with it.
    IF NEW."appliesTo" IS DISTINCT FROM OLD."appliesTo" AND "factory_chips_protect"(NEW."tenantId", NEW."appliesTo")
       AND EXISTS (SELECT 1 FROM "InspectionPlanVersion" v WHERE v."tenantId" = NEW."tenantId" AND v."planId" = NEW."id" AND v."status" = 'APPROVED' AND v."approvedById" = v."authorId") THEN
      RAISE EXCEPTION 'quality: the version of inspection plan % in force was approved by who wrote it, for products that do not protect their rider; a second person approves one before the plan applies to others', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_inspection_code_ok"(NEW."code") OR btrim(NEW."name") = '' THEN
    RAISE EXCEPTION 'quality: inspection plan % has a code without spaces and a name', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_inspection_chips_ok"(NEW."appliesTo") THEN
    RAISE EXCEPTION 'quality: inspection plan % says where it applies as a list of { kind, value } chips (style, category, material, supplier, operation, customer)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- a new version of an inspection plan (door VERSIONS), never for what protects its rider ----
CREATE OR REPLACE FUNCTION "factory_inspection_plan_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving CONSTANT text[] := ARRAY['tenantId', 'status', 'retiredById', 'retiredAt', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: plan version % is kept (retired when nobody wants it), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'quality: plan version % starts DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."planId", NEW."number", NEW."authorId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."planId", OLD."number", OLD."authorId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the plan, number, author and creation of plan version % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'RETIRED' THEN
      RAISE EXCEPTION 'quality: plan version % is RETIRED; a retired version never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND (NEW."status" = 'DRAFT' OR (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving)) THEN
      RAISE EXCEPTION 'quality: plan version % is APPROVED; an approved version is frozen with its checks (a change is a new version)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."number" < 1 THEN
    RAISE EXCEPTION 'quality: plan version % has a number from 1', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."samplingMethod" = 'FIXED' AND (coalesce(NEW."fixedSampleSize", 0) < 1 OR NEW."aqlProfileId" IS NOT NULL))
     OR (NEW."samplingMethod" = 'AQL_PROFILE' AND NEW."fixedSampleSize" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: plan version % samples by an AQL profile or a fixed number of units from 1, not both', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."frequency" IS NULL AND NEW."frequencyValue" IS NOT NULL)
     OR (NEW."frequency" IS NOT NULL AND NOT "factory_inspection_frequency_ok"(NEW."frequency"::text, NEW."frequencyValue")) THEN
    RAISE EXCEPTION 'quality: plan version % has a percent from 1 to 100, an N from 1, or no number, as its frequency asks', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF num_nonnulls(NEW."approvedById", NEW."approvedAt", NEW."approvalSha256") NOT IN (0, 3) OR btrim(NEW."approvalSha256") = ''
     OR (NEW."status" = 'APPROVED' AND NEW."approvedById" IS NULL) OR (NEW."status" = 'DRAFT' AND NEW."approvedById" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: plan version % is % with the wrong approval: who approved it, when and the signature are set together, by the approval', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedById" = NEW."authorId"
     -- alone: approved now by who is alone, for products that do not protect their rider; or approved so before, and the version goes on.
     AND NOT (TG_OP = 'UPDATE' AND OLD."approvedById" IS NOT DISTINCT FROM NEW."approvedById")
     AND NOT (NOT coalesce("factory_chips_protect"(NEW."tenantId", (SELECT p."appliesTo" FROM "InspectionPlan" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."planId")), true)
              AND "factory_alone_says_all"(NEW."tenantId", NEW."companyId", 2, 'quality.plans.approve', NEW."approvedById")) THEN
    RAISE EXCEPTION 'quality: the author of plan version % does not approve it (QHS-016: a second person does)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'RETIRED') <> (NEW."retiredById" IS NOT NULL) OR (NEW."status" = 'RETIRED') <> (NEW."retiredAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: plan version % is %; who retired it and when are set exactly when RETIRED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'DRAFT' AND NEW."status" = 'APPROVED' THEN
    IF NOT EXISTS (SELECT 1 FROM "InspectionPlanCheck" c
                    WHERE c."tenantId" = NEW."tenantId" AND c."planVersionId" = NEW."id" AND c."type" <> 'INSTRUCTION') THEN
      RAISE EXCEPTION 'quality: plan version % has nothing to check; a version is approved with at least one check that takes a result', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'plan version', NEW."id");
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the same of a work instruction: its product, all of its versions; one of no product is for any garment ----
CREATE OR REPLACE FUNCTION "factory_work_instruction_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- Out of DRAFT only the status and its time move; the tenant is the policies'.
  moves CONSTANT text[] := ARRAY['tenantId', 'status', 'supersededAt', 'version', 'updatedAt'];
  -- In DRAFT the words, the acknowledgement flag and the publication move too.
  drafting CONSTANT text[] := ARRAY['tenantId', 'status', 'changeNote', 'acknowledgementRequired', 'approvedById', 'publishedAt', 'supersededAt', 'version', 'updatedAt'];
  instruction_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'product: instruction version % is kept, never deleted (a draft nobody wants is DISCARDED)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."approvedById" IS NOT NULL OR NEW."publishedAt" IS NOT NULL OR NEW."supersededAt" IS NOT NULL OR NEW."number" < 1 THEN
      RAISE EXCEPTION 'product: instruction version % starts DRAFT, unpublished, with a number from 1', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - (CASE WHEN OLD."status" = 'DRAFT' THEN drafting ELSE moves END))
     IS DISTINCT FROM (to_jsonb(OLD) - (CASE WHEN OLD."status" = 'DRAFT' THEN drafting ELSE moves END)) THEN
    RAISE EXCEPTION 'product: instruction version % is %; % (a change is a new version)', OLD."id", OLD."status",
      CASE WHEN OLD."status" = 'DRAFT' THEN 'its instruction, number and author never change' ELSE 'nothing but its status changes' END
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> OLD."status"
     AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('PUBLISHED', 'DISCARDED'))
              OR (OLD."status" = 'PUBLISHED' AND NEW."status" = 'SUPERSEDED')) THEN
    RAISE EXCEPTION 'product: instruction version % cannot move from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('PUBLISHED', 'SUPERSEDED')) <> (NEW."approvedById" IS NOT NULL AND NEW."publishedAt" IS NOT NULL)
     OR (NEW."status" IN ('DRAFT', 'DISCARDED') AND (NEW."approvedById" IS NOT NULL OR NEW."publishedAt" IS NOT NULL)) THEN
    RAISE EXCEPTION 'product: instruction version % is published exactly with who approved it and from when', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvedById" = NEW."authorId"
     -- alone: as an inspection plan's.
     AND NOT (TG_OP = 'UPDATE' AND OLD."approvedById" IS NOT DISTINCT FROM NEW."approvedById")
     AND NOT (NOT "factory_style_protects"(NEW."tenantId", (SELECT i."styleId" FROM "WorkInstruction" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."instructionId"))
              AND "factory_alone_says_all"(NEW."tenantId", (SELECT i."companyId" FROM "WorkInstruction" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."instructionId"), 2, 'production.instructions.approve', NEW."approvedById")) THEN
    RAISE EXCEPTION 'product: instruction version % is approved by someone who did not write it (four eyes)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'SUPERSEDED') <> (NEW."supersededAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'product: instruction version % is superseded exactly with when', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'PUBLISHED' THEN
    SELECT i."status"::text INTO instruction_state FROM "WorkInstruction" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."instructionId";
    IF FOUND AND instruction_state <> 'ACTIVE' THEN
      RAISE EXCEPTION 'product: instruction version % is published only on an ACTIVE instruction', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" > 1 AND (NEW."changeNote" IS NULL OR btrim(NEW."changeNote") = '') THEN
      RAISE EXCEPTION 'product: instruction version % says what changed before it is published', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "WorkInstructionStep" s WHERE s."tenantId" = NEW."tenantId" AND s."versionId" = NEW."id") THEN
      RAISE EXCEPTION 'product: instruction version % has at least one step before it is published', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "WorkInstructionMedia" m JOIN "StoredFile" f ON f."tenantId" = m."tenantId" AND f."id" = m."fileId"
                WHERE m."tenantId" = NEW."tenantId" AND m."versionId" = NEW."id" AND f."status"::text <> 'AVAILABLE') THEN
      RAISE EXCEPTION 'product: instruction version % is published once every photo and video of it is available (uploaded and checked)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the same of the minutes of an operation ----
CREATE OR REPLACE FUNCTION "factory_operation_time_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- What may change: the decision (once) and the status; the tenant is the policies'.
  moves CONSTANT text[] := ARRAY['tenantId', 'status', 'decidedById', 'decidedAt', 'decisionNote', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'product: SMV version % is kept, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PROPOSED' OR NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."decisionNote" IS NOT NULL THEN
      RAISE EXCEPTION 'product: SMV version % starts PROPOSED, with no decision', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" < 1 OR btrim(NEW."reason") = '' THEN
      RAISE EXCEPTION 'product: SMV version % has a number from 1 and says why it is proposed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM "factory_minutes_check"('SMV version', NEW."id", NEW."standardMinutes", NEW."basicMinutes", NEW."personalPct", NEW."fatiguePct", NEW."delayPct");
    RETURN NEW;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - moves) IS DISTINCT FROM (to_jsonb(OLD) - moves) THEN
    RAISE EXCEPTION 'product: SMV version % never changes its operation, number, minutes, source, day, reason or proposer; a change is a new version', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> OLD."status"
     AND NOT ((OLD."status" = 'PROPOSED' AND NEW."status" IN ('APPROVED', 'REJECTED', 'SUPERSEDED'))
              OR (OLD."status" = 'APPROVED' AND NEW."status" = 'SUPERSEDED')) THEN
    RAISE EXCEPTION 'product: SMV version % cannot move from % to %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."decidedAt" IS NOT NULL
     AND (NEW."decidedById", NEW."decidedAt", NEW."decisionNote") IS DISTINCT FROM (OLD."decidedById", OLD."decidedAt", OLD."decisionNote") THEN
    RAISE EXCEPTION 'product: the decision on SMV version % is written once', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'PROPOSED' OR (OLD."status" = 'PROPOSED' AND NEW."status" = 'SUPERSEDED'))
     AND (NEW."decidedById", NEW."decidedAt", NEW."decisionNote") IS DISTINCT FROM (NULL::uuid, NULL::timestamptz, NULL::text) THEN
    RAISE EXCEPTION 'product: SMV version % carries a decision only when APPROVED or REJECTED (a proposal replaced before any decision has none)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IN ('APPROVED', 'REJECTED') OR (NEW."status" = 'SUPERSEDED' AND (NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL)) THEN
    IF NEW."decidedById" IS NULL OR NEW."decidedAt" IS NULL THEN
      RAISE EXCEPTION 'product: SMV version % is % with who decided it and when', OLD."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."decidedById" = NEW."proposedById"
       -- alone: as an inspection plan's.
       AND NOT (TG_OP = 'UPDATE' AND OLD."decidedById" IS NOT DISTINCT FROM NEW."decidedById")
       AND NOT "factory_alone_says_all"(NEW."tenantId", (SELECT o."companyId" FROM "Operation" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."operationId"), 2, 'product.smv.approve', NEW."decidedById") THEN
      RAISE EXCEPTION 'product: SMV version % is decided by someone who did not propose it (four eyes)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'REJECTED' AND (NEW."decisionNote" IS NULL OR btrim(NEW."decisionNote") = '') THEN
    RAISE EXCEPTION 'product: SMV version % is rejected with why', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- a customer's measures confirmed by who took them (door MEASURES) ----
CREATE OR REPLACE FUNCTION "factory_measurement_profile_review_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  measurer_audience text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."reviewStatus" <> 'WAITING' OR NEW."reviewedAt" IS NOT NULL OR NEW."reviewedById" IS NOT NULL OR NEW."reviewNote" IS NOT NULL THEN
      RAISE EXCEPTION 'parties: measurement profile % starts WAITING for the factory review, not reviewed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."measuredByUserId" IS NOT NULL THEN
      IF NEW."submittedViaLinkId" IS NOT NULL THEN
        RAISE EXCEPTION 'parties: measurement profile % was sent by link: no office person of ours measured it (the rider''s helper is in takenBy)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT u."audience"::text INTO measurer_audience FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."measuredByUserId";
      IF FOUND AND measurer_audience <> 'OFFICE' THEN
        RAISE EXCEPTION 'parties: who measured profile % is an office person of ours (a partner''s fitter is named in takenBy)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."reviewStatus", NEW."reviewedById", NEW."reviewedAt", NEW."reviewNote")
       IS DISTINCT FROM (OLD."reviewStatus", OLD."reviewedById", OLD."reviewedAt", OLD."reviewNote") THEN
      IF OLD."reviewStatus" = 'CONFIRMED' THEN
        RAISE EXCEPTION 'parties: measurement profile % is CONFIRMED: its review never changes (a change is a new revision)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."reviewStatus" = 'WAITING' AND OLD."reviewStatus" <> 'WAITING' THEN
        RAISE EXCEPTION 'parties: the review of measurement profile % never goes back to WAITING (the rider''s answer is a new revision)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."reviewedAt" IS NOT NULL AND NEW."reviewedAt" < OLD."reviewedAt" THEN
        RAISE EXCEPTION 'parties: measurement profile % is reviewed again no earlier than its last review', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF (NEW."reviewStatus" = 'WAITING') <> (NEW."reviewedAt" IS NULL) OR (NEW."reviewedAt" IS NULL) <> (NEW."reviewedById" IS NULL) THEN
    RAISE EXCEPTION 'parties: measurement profile % is reviewed (CONFIRMED or NEED_MORE) exactly with who reviewed it and when', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."reviewNote", 2000, true)
     OR (NEW."reviewStatus" = 'WAITING' AND NEW."reviewNote" IS NOT NULL)
     OR (NEW."reviewStatus" = 'NEED_MORE' AND NEW."reviewNote" IS NULL) THEN
    RAISE EXCEPTION 'parties: the review words of measurement profile % (1 to 2000 characters) come with the review, and say what more is needed to ask for more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_not_future"(NEW."reviewedAt") OR NEW."reviewedAt" < NEW."takenAt" OR NEW."reviewedAt" < NEW."submittedAt" THEN
    RAISE EXCEPTION 'parties: measurement profile % is reviewed at a time not in the future, after the rider was measured and the revision sent', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reviewStatus" = 'CONFIRMED' AND NEW."reviewedById" = NEW."measuredByUserId"
     -- alone: confirmed now by who is alone; or confirmed so before, and another field changes.
     AND NOT (TG_OP = 'UPDATE' AND OLD."reviewStatus" = 'CONFIRMED' AND OLD."reviewedById" IS NOT DISTINCT FROM NEW."reviewedById") THEN
    -- In a statement of its own: a customer sends measures from the portal too, and may not ask who is alone.
    IF NOT "factory_alone_says_all"(NEW."tenantId", (SELECT p."companyId" FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId"), 2, 'sales.mtm.review', NEW."reviewedById") THEN
      RAISE EXCEPTION 'parties: measurement profile % was measured by the person confirming it: someone else confirms it (nobody confirms their own measures)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."measuredPlace", 200, false) THEN
    RAISE EXCEPTION 'parties: where measurement profile % was measured is 1 to 200 characters of one line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- ---- time lost that its own worker decides (door LOST_TIME) ----
CREATE OR REPLACE FUNCTION "factory_off_standard_entry_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code record;
  zone text;
  running uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'floor work: off-standard block % is rejected, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF NOT "factory_floor_work_visible"(NEW."tenantId", NEW."siteId") THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('OPEN', 'PENDING', 'APPROVED') THEN
      RAISE EXCEPTION 'floor work: off-standard block % starts OPEN (running), PENDING or APPROVED (ended), not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."companyId", NEW."source", NEW."helpCallId", NEW."deviceId", NEW."clientEventId", NEW."deviceTime", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."source", OLD."helpCallId", OLD."deviceId", OLD."clientEventId", OLD."deviceTime", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'floor work: the company, source, help call, device and creation of off-standard block % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'OPEN' AND NEW."status" IN ('PENDING', 'APPROVED', 'REJECTED'))
                OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED'))
                OR (OLD."status" IN ('APPROVED', 'REJECTED') AND NEW."status" = 'PENDING')) THEN
      RAISE EXCEPTION 'floor work: off-standard block % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT c."active", c."needsApproval" INTO code FROM "OffStandardCode" c WHERE c."tenantId" = NEW."tenantId" AND c."companyId" = NEW."companyId" AND c."id" = NEW."codeId";
  IF FOUND THEN
    IF NOT code."active" AND (TG_OP = 'INSERT' OR NEW."codeId" IS DISTINCT FROM OLD."codeId") THEN
      RAISE EXCEPTION 'floor work: off-standard code % is inactive; no block takes it', NEW."codeId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'APPROVED' AND code."needsApproval"
       AND (NEW."approvedById" IS NULL
            OR (TG_OP = 'INSERT') OR (OLD."status" = 'OPEN')
            -- alone: decided now by who is alone for the office's right and for a team leader's; or decided so before, and another field changes.
            OR (NEW."approvedById" IS NOT DISTINCT FROM NEW."workerId"
                AND NOT (OLD."status" = 'APPROVED' AND OLD."approvedById" IS NOT DISTINCT FROM NEW."approvedById")
                AND NOT ("factory_alone_door"(NEW."tenantId", NEW."companyId", 2, 'floor.lead', NEW."approvedById")
                         AND "factory_alone_says"(NEW."tenantId", NEW."companyId", 2, 'production.offstandard.approve', NEW."approvedById")))) THEN
      RAISE EXCEPTION 'floor work: off-standard block % is of a code the team leader approves (MES-157): it waits PENDING, and someone else than the worker approves it', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."status" = 'OPEN') <> (NEW."endedAt" IS NULL) OR NEW."endedAt" < NEW."startedAt" THEN
    RAISE EXCEPTION 'floor work: off-standard block % is % with the wrong end: running (OPEN) exactly without one, never ending before it started', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."source" = 'HELP_CALL') <> (NEW."helpCallId" IS NOT NULL) THEN
    RAISE EXCEPTION 'floor work: off-standard block % names a help call exactly when it is the waiting on one (MES-148)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'APPROVED') <> (NEW."approvedAt" IS NOT NULL) OR (NEW."status" <> 'APPROVED' AND NEW."approvedById" IS NOT NULL)
     OR (NEW."status" = 'REJECTED') <> (NEW."rejectedAt" IS NOT NULL)
     OR (NEW."status" = 'REJECTED') <> (NEW."rejectedById" IS NOT NULL)
     OR (NEW."status" = 'REJECTED') <> (btrim(coalesce(NEW."rejectReason", '')) <> '') THEN
    RAISE EXCEPTION 'floor work: off-standard block % is % with the wrong decision: APPROVED exactly with when (and who), REJECTED exactly with when, who and why', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."timezone" INTO zone FROM "Site" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."siteId";
  IF NEW."workDate" <> (NEW."startedAt" AT TIME ZONE zone)::date THEN
    RAISE EXCEPTION 'floor work: off-standard block % belongs to the site''s day it started in (%), not %', NEW."id", (NEW."startedAt" AT TIME ZONE zone)::date, NEW."workDate"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR (NEW."workerId", NEW."stationId") IS DISTINCT FROM (OLD."workerId", OLD."stationId") THEN
    PERFORM "factory_production_check_subject"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId", 'off-standard block', NEW."id");
  END IF;
  IF TG_OP = 'INSERT' OR (NEW."workerId", NEW."employeeId") IS DISTINCT FROM (OLD."workerId", OLD."employeeId") THEN
    PERFORM "factory_floor_work_employee_check"(NEW."tenantId", NEW."workerId", NEW."employeeId", 'off-standard block', NEW."id");
  END IF;
  IF TG_OP = 'INSERT' AND NEW."status" = 'OPEN' THEN
    running := "factory_floor_running_stretch"(NEW."tenantId", NEW."siteId", NEW."workerId", NEW."stationId");
    IF running IS NOT NULL THEN
      RAISE EXCEPTION 'floor work: off-standard block % starts only when no bundle runs (MES-156); work started by scan % runs: pause or hand it back first', NEW."id", running
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    PERFORM "factory_labour_day_refuse_closed"(OLD."tenantId", OLD."lineId", OLD."workDate", 'off-standard block', OLD."id");
  END IF;
  PERFORM "factory_labour_day_refuse_closed"(NEW."tenantId", NEW."lineId", NEW."workDate", 'off-standard block', NEW."id");
  RETURN NEW;
END
$$;

-- ---- a signed check put right by who asked for it (door AMENDMENTS), never of what protects its rider ----
CREATE OR REPLACE FUNCTION "factory_inspection_amendment_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent record;
  asked record;
BEGIN
  IF num_nonnulls(NEW."inspectionId", NEW."incomingInspectionId", NEW."inProcessCheckId") <> 1 THEN
    RAISE EXCEPTION 'quality: amendment % is of exactly one record: a final inspection, an incoming inspection or an in-process check', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO parent FROM "factory_inspection_record"(NEW."tenantId", NEW."inspectionId", NEW."incomingInspectionId", NEW."inProcessCheckId");
  IF parent.state IS NOT NULL AND parent.state NOT IN ('PASSED', 'FAILED', 'DECIDED') THEN
    RAISE EXCEPTION 'quality: amendment %: a record is amended once it is signed; this one is %', NEW."id", parent.state
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."signatureSha256") = '' THEN
    RAISE EXCEPTION 'quality: amendment % carries its signature', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'REQUEST' THEN
    IF NEW."requestId" IS NOT NULL OR btrim(coalesce(NEW."field", '')) = '' OR NEW."after" IS NULL OR btrim(coalesce(NEW."reason", '')) = ''
       OR (NEW."recordType" IS NULL) <> (NEW."recordId" IS NULL) OR btrim(NEW."recordType") = '' THEN
      RAISE EXCEPTION 'quality: amendment % asks for the field, the value after and the reason; the row it is on by type and id, both or neither (QHS-145)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."requestId" IS NULL OR num_nonnulls(NEW."field", NEW."recordType", NEW."recordId", NEW."before", NEW."after") > 0 THEN
    RAISE EXCEPTION 'quality: amendment % answers its request and says nothing of its own', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'REFUSED' AND btrim(coalesce(NEW."reason", '')) = '' THEN
    RAISE EXCEPTION 'quality: amendment % refuses a correction with the reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r."kind"::text AS "kind", r."signedById", r."inspectionId", r."incomingInspectionId", r."inProcessCheckId" INTO asked
    FROM "InspectionAmendment" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."requestId";
  IF FOUND THEN
    IF asked."kind" <> 'REQUEST' OR (asked."inspectionId", asked."incomingInspectionId", asked."inProcessCheckId")
       IS DISTINCT FROM (NEW."inspectionId", NEW."incomingInspectionId", NEW."inProcessCheckId") THEN
      RAISE EXCEPTION 'quality: amendment % answers a request of its own record', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF asked."signedById" = NEW."signedById"
       -- alone: signed by who is alone.
       AND NOT (NOT "factory_checked_protects"(NEW."tenantId", CASE WHEN NEW."inspectionId" IS NOT NULL THEN 'Inspection' WHEN NEW."inProcessCheckId" IS NOT NULL THEN 'InProcessCheck' ELSE 'IncomingInspection' END, coalesce(NEW."inspectionId", NEW."inProcessCheckId", NEW."incomingInspectionId"))
                AND "factory_alone_says"(NEW."tenantId", (SELECT p."companyId" FROM "Site" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."siteId"), 2, 'quality.amendments.sign', NEW."signedById")) THEN
      RAISE EXCEPTION 'quality: amendment %: the person who asked for a correction does not sign it (QHS-145: a second person does)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- a decision about what is not right (door NONCONFORMITIES), never about what protects its rider ----
CREATE OR REPLACE FUNCTION "factory_ncr_disposition_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  part_of uuid;
  ncr_stage text;
  ncr_severity text;
  affected numeric;
  code record;
  move_reason text;
  others numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."ncrId", NEW."decidedAt", NEW."decidedById", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."ncrId", OLD."decidedAt", OLD."decidedById", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: decision % never moves to another NCR; who decided it, when, and its creation never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  part_of := CASE WHEN TG_OP = 'DELETE' THEN OLD."ncrId" ELSE NEW."ncrId" END;
  SELECT n."stage"::text, n."severity"::text, n."quantityAffected" INTO ncr_stage, ncr_severity, affected
    FROM "Nonconformance" n
   WHERE n."tenantId" = CASE WHEN TG_OP = 'DELETE' THEN OLD."tenantId" ELSE NEW."tenantId" END AND n."id" = part_of FOR UPDATE;
  IF FOUND THEN
    IF TG_OP IN ('INSERT', 'DELETE') AND ncr_stage NOT IN ('OPEN', 'CONTAINED') THEN
      RAISE EXCEPTION 'quality: NCR % is %; decisions are added and removed while it is OPEN or CONTAINED', part_of, ncr_stage
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      IF ncr_stage IN ('CLOSED', 'CANCELLED') THEN
        RAISE EXCEPTION 'quality: NCR % is %; its decisions never change', part_of, ncr_stage
          USING ERRCODE = 'check_violation';
      END IF;
      IF (NEW."dispositionCodeId", NEW."quantity", NEW."note", NEW."approvalRequired", NEW."seq")
         IS DISTINCT FROM (OLD."dispositionCodeId", OLD."quantity", OLD."note", OLD."approvalRequired", OLD."seq")
         AND (ncr_stage NOT IN ('OPEN', 'CONTAINED') OR OLD."approvedAt" IS NOT NULL OR OLD."doneAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'quality: decision % is approved, carried out or its NCR decided; what it decides no longer changes (remove it while the NCR is open instead)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF (OLD."approvedAt" IS NOT NULL AND (NEW."approvedAt", NEW."approvedById") IS DISTINCT FROM (OLD."approvedAt", OLD."approvedById"))
         OR (OLD."approvedAt" IS NULL AND NEW."approvedAt" IS NOT NULL AND ncr_stage NOT IN ('OPEN', 'CONTAINED')) THEN
        RAISE EXCEPTION 'quality: decision % is approved once, while its NCR is OPEN or CONTAINED', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."doneAt" IS NOT NULL AND (NEW."doneAt", NEW."stockMoveId", NEW."followUpType", NEW."followUpId") IS DISTINCT FROM (OLD."doneAt", OLD."stockMoveId", OLD."followUpType", OLD."followUpId") THEN
        RAISE EXCEPTION 'quality: decision % is carried out; its stock move and follow-up are set once', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."doneAt" IS NOT NULL THEN
      RAISE EXCEPTION 'quality: decision % is carried out; it is kept', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' AND (NEW."approvedAt" IS NOT NULL OR NEW."doneAt" IS NOT NULL OR NEW."stockMoveId" IS NOT NULL OR NEW."followUpType" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: decision % starts neither approved nor carried out', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quantity" <= 0 THEN
    RAISE EXCEPTION 'quality: decision % decides a quantity above 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."approvedAt" IS NULL) <> (NEW."approvedById" IS NULL) OR (NEW."approvedAt" IS NOT NULL AND NOT NEW."approvalRequired")
     OR (NEW."approvedById" IS NOT NULL AND NEW."approvedById" = NEW."decidedById"
         -- alone: approved now by who is alone; or approved so before, and the decision is carried out.
         AND NOT (TG_OP = 'UPDATE' AND OLD."approvedById" IS NOT DISTINCT FROM NEW."approvedById")
         AND NOT (NOT "factory_checked_protects"(NEW."tenantId", 'Nonconformance', NEW."ncrId")
                  AND "factory_alone_says"(NEW."tenantId", (SELECT n."companyId" FROM "Nonconformance" n WHERE n."tenantId" = NEW."tenantId" AND n."id" = NEW."ncrId"), 2, 'quality.ncr.approve', NEW."approvedById"))) THEN
    RAISE EXCEPTION 'quality: decision % is approved only when it needs approval, with when and by whom, and never by who decided it (four eyes)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."followUpType" IS NULL) <> (NEW."followUpId" IS NULL) OR btrim(coalesce(NEW."followUpType", '-')) = ''
     OR (NEW."doneAt" IS NULL AND (NEW."stockMoveId" IS NOT NULL OR NEW."followUpType" IS NOT NULL))
     OR (NEW."doneAt" IS NOT NULL AND NEW."approvalRequired" AND NEW."approvedAt" IS NULL) THEN
    RAISE EXCEPTION 'quality: decision % is carried out (with its stock move and follow-up record, as a type and an id) only once approved when it needs approval', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT c."code", c."outcome"::text AS outcome, c."stockMoveReason"::text AS reason, c."followUp"::text AS follow_up, c."active" INTO code
    FROM "DispositionCode" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."dispositionCodeId";
  IF FOUND THEN
    IF NOT code.active AND (TG_OP = 'INSERT' OR NEW."dispositionCodeId" IS DISTINCT FROM OLD."dispositionCodeId") THEN
      RAISE EXCEPTION 'quality: disposition code % is inactive; it is no longer chosen', code.code
        USING ERRCODE = 'check_violation';
    END IF;
    IF code.outcome = 'USE_AS_IS' AND ncr_severity IS NOT NULL AND ncr_severity <> 'MINOR' THEN
      RAISE EXCEPTION 'quality: NCR % is %; its goods are never used as they are (QHS-002: a critical defect is never accepted, a major one is not used as is)', part_of, ncr_severity
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."doneAt" IS NOT NULL THEN
      IF (code.reason IS NULL) <> (NEW."stockMoveId" IS NULL) THEN
        RAISE EXCEPTION 'quality: decision % with % is carried out % a stock move', NEW."id", code.code,
          CASE WHEN code.reason IS NULL THEN 'without' ELSE 'with its ' || code.reason END
          USING ERRCODE = 'check_violation';
      END IF;
      IF code.follow_up IS NOT NULL AND NEW."followUpType" IS NULL THEN
        RAISE EXCEPTION 'quality: decision % with % is carried out with its follow-up record (%)', NEW."id", code.code, code.follow_up
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."stockMoveId" IS NOT NULL THEN
        SELECT m."reason"::text INTO move_reason FROM "StockMove" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."stockMoveId";
        IF FOUND AND move_reason <> code.reason THEN
          RAISE EXCEPTION 'quality: decision % with % posts a % move, not %', NEW."id", code.code, code.reason, move_reason
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;

  IF affected IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."quantity" <> OLD."quantity") THEN
    SELECT coalesce(sum(l."quantity"), 0) INTO others
      FROM "NcrDispositionLine" l WHERE l."tenantId" = NEW."tenantId" AND l."ncrId" = NEW."ncrId" AND l."id" <> NEW."id";
    IF others + NEW."quantity" > affected THEN
      RAISE EXCEPTION 'quality: NCR % has % affected; its decisions would decide % (QHS-083)', NEW."ncrId", affected, others + NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- the answer of a customer (door CUSTOMERS_YES): written down by who asked it, alone, with who gave it, when and how ----
CREATE OR REPLACE FUNCTION "factory_approval_request_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId'];
  answer_columns CONSTANT text[] := ARRAY['status', 'answer', 'typedName', 'markupFileId', 'answeredAt', 'answeredByUserId',
                                          'answeredViaLinkId', 'answerRequestId', 'answerIpHash', 'answerUserAgent', 'version', 'updatedAt'];
  -- B-PR-23: an answered request's reversal, written once; the kinds nobody decides for the party or reverses (the law, or
  -- the consumer's own sign-off).
  reversal_columns CONSTANT text[] := ARRAY['reversedAt', 'reversedById', 'reverseReason', 'version', 'updatedAt'];
  own_word_kinds CONSTANT text[] := ARRAY['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF', 'ORDER_PRICE'];
  -- owr-ov-a39a48 (BLOCKS A48): of those, the ones nobody ever decides for the party (the law; QHS-085). A revised order or a
  -- proof is decided for it only past the OWN_WORD warning, with a reason (the override kit).
  never_decided_kinds CONSTANT text[] := ARRAY['CONCESSION', 'SIGNATURE'];
  answered boolean;
  concession_party uuid;
  concession_status text;
  link_purpose text;
  link_type text;
  link_record uuid;
  link_revoked timestamptz;
  -- B-PR-23
  record_party uuid;
  record_company uuid;
  record_status text;
  user_audience text;
  user_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'links: approval request % is withdrawn, never deleted', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' OR NEW."answeredAt" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'links: a new approval request is OPEN, unanswered, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    IF "factory_link_pay_record"(NEW."recordType") THEN
      RAISE EXCEPTION 'links: no approval is asked outside on a % (it holds pay figures)', NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."kind" = 'CONCESSION' THEN
      IF NEW."recordType" <> 'NcrConcession' THEN
        RAISE EXCEPTION 'links: a CONCESSION request names an NCR''s concession (record type NcrConcession), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT c."partyId", c."status"::text INTO concession_party, concession_status
        FROM "NcrConcession" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."recordId";
      IF FOUND AND (concession_party <> NEW."partyId" OR concession_status <> 'ASKED') THEN
        RAISE EXCEPTION 'links: request % asks concession % of its own customer, while the concession is ASKED', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- B-PR-23: a COUNTER_OFFER counters an OPEN change request of its own company and customer.
    IF NEW."kind" = 'COUNTER_OFFER' THEN
      IF NEW."recordType" <> 'OrderChangeRequest' THEN
        RAISE EXCEPTION 'links: a COUNTER_OFFER request names a change request (record type OrderChangeRequest), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."partyId", r."companyId", r."status"::text INTO record_party, record_company, record_status
        FROM "OrderChangeRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
      IF FOUND AND (record_party <> NEW."partyId" OR record_company <> NEW."companyId" OR record_status <> 'OPEN') THEN
        RAISE EXCEPTION 'links: request % counters change request % of its own company and customer, while it is OPEN', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- B-PR-23: a REPROMISE asks about a sales order of its own company and customer (the date stands either way).
    IF NEW."kind" = 'REPROMISE' THEN
      IF NEW."recordType" <> 'SalesOrder' THEN
        RAISE EXCEPTION 'links: a REPROMISE request names a sales order (record type SalesOrder), not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT o."partyId", o."companyId" INTO record_party, record_company
        FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
      IF FOUND AND (record_party <> NEW."partyId" OR record_company <> NEW."companyId") THEN
        RAISE EXCEPTION 'links: request % asks about sales order % of its own company and customer', NEW."id", NEW."recordId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- A price for one order: asked on the customer's request or on the order it became, of its own company and customer.
    IF NEW."kind"::text = 'ORDER_PRICE' THEN
      IF NEW."recordType" NOT IN ('PortalOrderRequest', 'SalesOrder') THEN
        RAISE EXCEPTION 'links: an ORDER_PRICE request names an order request or a sales order, not a %', NEW."recordType"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."recordType" = 'SalesOrder' THEN
        SELECT o."partyId", o."companyId" INTO record_party, record_company
          FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
      ELSE
        SELECT r."partyId", r."companyId" INTO record_party, record_company
          FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."recordId";
      END IF;
      IF NOT FOUND OR record_party <> NEW."partyId" OR record_company <> NEW."companyId" THEN
        RAISE EXCEPTION 'links: request % asks the price of an order of its own company and customer', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."recordType", NEW."recordId", NEW."partyId", NEW."kind", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."recordType", OLD."recordId", OLD."partyId", OLD."kind", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'links: the record, party, kind and asking of approval request % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept)
       -- B-PR-23: but an answered one may be reversed, once (its reversal columns only).
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED') AND OLD."reversedAt" IS NULL AND NEW."reversedAt" IS NOT NULL
                AND (to_jsonb(NEW) - (kept || reversal_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || reversal_columns)))
       -- And of the design of an order the reversal may be undone: the answer counts again, exactly as it was. Everything else that a reversal changed (a sample
       -- round, a swatch, a gate, a new date) was changed with it and does not come back, so nothing else is ever undone.
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED') AND OLD."reversedAt" IS NOT NULL AND NEW."reversedAt" IS NULL
                AND NEW."kind"::text = 'ARTWORK' AND NEW."recordType" IN ('SalesOrder', 'PortalOrderRequest', 'SalesOrderLine')
                AND (to_jsonb(NEW) - (kept || reversal_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || reversal_columns)))
       -- And the address and the browser of an answer go when their time is over, inside the sweep of a switched-on rule; nothing else of it.
       AND NOT (OLD."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
                AND "factory_privacy_ops_proof_swept_ok"('ApprovalRequest', to_jsonb(OLD), to_jsonb(NEW), ARRAY['answerIpHash', 'answerUserAgent'], OLD."answeredAt", OLD."companyId")) THEN
      RAISE EXCEPTION 'links: approval request % is %; it never changes again (an answered one may be reversed, once; of the design of an order that may be undone)', OLD."id", OLD."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'links: the version of approval request % goes up by one', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" = 'EXPIRED' AND OLD."status" = 'OPEN' AND now() < NEW."dueAt" THEN
      RAISE EXCEPTION 'links: approval request % is due at %; it expires only after that', OLD."id", NEW."dueAt"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_partner_runtime'
       AND (NEW."status" NOT IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED')
            OR (to_jsonb(NEW) - (kept || answer_columns)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || answer_columns))) THEN
      RAISE EXCEPTION 'links: a partner session only answers its OPEN approval request (request %)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW."question") = '' OR length(NEW."question") > 4000 THEN
    RAISE EXCEPTION 'links: approval request % asks its question in words, up to 4000 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."dueAt" <= NEW."createdAt" THEN
    RAISE EXCEPTION 'links: approval request % is due after it was made', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  answered := NEW."status" IN ('APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED');
  IF answered <> (NEW."answeredAt" IS NOT NULL)
     OR answered <> (btrim(coalesce(NEW."typedName", '')) <> '')
     OR answered <> (btrim(coalesce(NEW."answerRequestId", '')) <> '')
     -- B-PR-23: exactly one answerer of three when answered (the portal user, the link, the office person who decided for
     -- the party), none otherwise.
     OR num_nonnulls(NEW."answeredByUserId", NEW."answeredViaLinkId", NEW."decidedForPartyById") <> answered::integer
     OR (NOT answered AND (NEW."answer" IS NOT NULL OR NEW."markupFileId" IS NOT NULL OR NEW."answerIpHash" IS NOT NULL OR NEW."answerUserAgent" IS NOT NULL))
     OR (NEW."status" IN ('APPROVED_WITH_CHANGES', 'REFUSED') AND btrim(coalesce(NEW."answer", '')) = '')
     OR (answered AND NEW."answeredAt" < NEW."createdAt")
     OR length(NEW."typedName") > 200 OR length(NEW."answer") > 4000 OR length(NEW."answerRequestId") > 200 OR length(NEW."answerUserAgent") > 512 THEN
    RAISE EXCEPTION 'links: approval request % is % with the wrong answer: time, typed name, request and one answerer exactly when answered, words for a change or a refusal, nothing of an answer otherwise', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: decided for the party with why (1 to 1000), never by the person who asked it (four eyes), never on a concession or
  -- a signature (the law, QHS-085).
  IF (NEW."decidedForPartyById" IS NULL) <> (NEW."decidedForPartyReason" IS NULL)
     OR (NEW."decidedForPartyReason" IS NOT NULL AND (btrim(NEW."decidedForPartyReason") = '' OR length(NEW."decidedForPartyReason") > 1000))
     -- alone: written down so before, and another field of the row changes; or now by who is alone (below).
     OR (NEW."decidedForPartyById" = NEW."createdById" AND NEW."heardFrom" IS NULL AND NOT (TG_OP = 'UPDATE' AND OLD."decidedForPartyById" IS NOT DISTINCT FROM NEW."decidedForPartyById"))
     OR (NEW."decidedForPartyById" IS NOT NULL AND NEW."kind"::text = ANY (never_decided_kinds)) THEN
    RAISE EXCEPTION 'links: approval request % is decided for its party only by someone who did not ask it, with why (up to 1000 characters), and never on a concession or a signature', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- alone: who asked the party writes its answer down now, with who gave it, when and how: only while nobody else in the company could, and never for a
  -- customer who wants two people. In a statement of its own: the party answers itself here too, and may read neither its settings nor ask who is alone.
  IF NEW."decidedForPartyById" = NEW."createdById" AND NOT (TG_OP = 'UPDATE' AND OLD."decidedForPartyById" IS NOT DISTINCT FROM NEW."decidedForPartyById") THEN
    IF EXISTS (SELECT 1 FROM "PortalSettings" p WHERE p."tenantId" = NEW."tenantId" AND p."partyId" = NEW."partyId" AND p."overrideFourEyes")
       OR NOT "factory_alone_says"(NEW."tenantId", NEW."companyId", 2, 'production.brand.override', NEW."decidedForPartyById") THEN
      RAISE EXCEPTION 'links: approval request % is decided for its party only by someone who did not ask it, with why (up to 1000 characters), and never on a concession or a signature', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF num_nonnulls(NEW."heardFrom", NEW."heardOn", NEW."heardHow") NOT IN (0, 3)
     OR (NEW."heardFrom" IS NOT NULL AND (NEW."decidedForPartyById" IS NULL OR btrim(NEW."heardFrom") = '' OR length(NEW."heardFrom") > 200
                                         OR NEW."heardHow" NOT IN ('PHONE', 'MAIL', 'IN_PERSON') OR NEW."heardOn" > (now() + interval '14 hours')::date)) THEN
    RAISE EXCEPTION 'links: approval request % says who at the party answered, on which day and how all together, only with an answer the office wrote down for it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-buildc-ns9f (no-stops § 3): the customer's own mail or PDF an answer was recorded from goes only with an answer the office
  -- recorded for the party (decidedForPartyById), never on an open request (an answered one never changes again: above).
  IF NEW."evidenceFileId" IS NOT NULL AND (NEW."decidedForPartyById" IS NULL OR NOT answered) THEN
    RAISE EXCEPTION 'links: approval request % keeps the customer''s mail or PDF only with an answer the office recorded for its party', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-a39a48 (BLOCKS A48): a revised order or a design proof is the customer's own word: the office records the answer the
  -- customer gave it (by mail, on a PDF) only when the command passed OWN_WORD with a reason (the override kit).
  IF NEW."decidedForPartyById" IS NOT NULL AND NEW."kind"::text = ANY (own_word_kinds) AND NOT (NEW."kind"::text = ANY (never_decided_kinds))
     -- Asked when it is written down, not each time the row is touched later: the sweep that empties its proof passes no warning.
     AND (TG_OP = 'INSERT' OR OLD."status"::text = 'OPEN')
     AND NOT "factory_override_allows"('OWN_WORD') THEN
    RAISE EXCEPTION 'links: approval request % is the customer''s own word (a revised order or a proof): it is decided for its party only past the OWN_WORD warning, with a reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: reversed with when, by whom and why (1 to 1000), all or none, only once answered (not before the answer), never
  -- on a concession, a revised order, a signature or a proof.
  IF (NEW."reversedAt" IS NULL) <> (NEW."reversedById" IS NULL) OR (NEW."reversedAt" IS NULL) <> (NEW."reverseReason" IS NULL)
     OR (NEW."reverseReason" IS NOT NULL AND (btrim(NEW."reverseReason") = '' OR length(NEW."reverseReason") > 1000))
     OR (NEW."reversedAt" IS NOT NULL AND (NOT answered OR NEW."reversedAt" < NEW."answeredAt" OR NEW."kind"::text = ANY (own_word_kinds))) THEN
    RAISE EXCEPTION 'links: approval request % is reversed with when, by whom and why (up to 1000 characters), only once answered, and never on a concession, a revised order, a signature or a proof', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'WITHDRAWN') <> (NEW."withdrawnAt" IS NOT NULL)
     OR (NEW."withdrawnAt" IS NULL AND (NEW."withdrawnById" IS NOT NULL OR NEW."withdrawReason" IS NOT NULL)) THEN
    RAISE EXCEPTION 'links: approval request % is % with the wrong withdrawal: its time exactly when WITHDRAWN', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF answered AND (TG_OP = 'INSERT' OR OLD."status" = 'OPEN') THEN
    IF NEW."answeredViaLinkId" IS NOT NULL THEN
      SELECT l."purpose"::text, l."recordType", l."recordId", l."revokedAt" INTO link_purpose, link_type, link_record, link_revoked
        FROM "OneOffLink" l WHERE l."tenantId" = NEW."tenantId" AND l."partyId" = NEW."partyId" AND l."id" = NEW."answeredViaLinkId";
      IF FOUND AND (link_purpose <> 'APPROVAL' OR link_revoked IS NOT NULL
                    OR NOT ((link_type = 'ApprovalRequest' AND link_record = NEW."id") OR (link_type = NEW."recordType" AND link_record = NEW."recordId"))) THEN
        RAISE EXCEPTION 'links: approval request % is answered through an APPROVAL link of it or of its record, not revoked', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."markupFileId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."markupFileId"
                    AND (f."recordType" <> 'ApprovalRequest' OR f."recordId" <> NEW."id")) THEN
      RAISE EXCEPTION 'links: the markup of approval request % is a file of the request (record type ApprovalRequest)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-buildc-ns9f: the customer's mail or PDF is a stored file of this request (record type ApprovalRequest), for the office
    -- only (never shared with a floor, a portal or a link when it is kept).
    IF NEW."evidenceFileId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."evidenceFileId"
                    AND (f."recordType" <> 'ApprovalRequest' OR f."recordId" <> NEW."id" OR f."status"::text <> 'AVAILABLE'
                         OR f."visibility" <> ARRAY['OFFICE']::"FileAudience"[])) THEN
      RAISE EXCEPTION 'links: the customer''s mail or PDF of approval request % is a stored file of the request, for the office only', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: the person who decides for the party is an active office person.
    IF NEW."decidedForPartyById" IS NOT NULL THEN
      SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."decidedForPartyById";
      IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
        RAISE EXCEPTION 'links: approval request % is decided for its party by an active office person', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  -- B-PR-23: the person who reverses an answer is an active office person.
  IF NEW."reversedById" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."reversedById" IS NULL) THEN
    SELECT u."audience"::text, u."status"::text INTO user_audience, user_status FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."reversedById";
    IF FOUND AND (user_audience <> 'OFFICE' OR user_status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'links: the answer of approval request % is reversed by an active office person', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- a cost sheet that its maker says yes to, alone: they are alone for the right to approve cost sheets too ----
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
         AND NOT (NEW."approvalTaskId" IS NOT NULL AND coalesce("factory_alone_may"(NEW."tenantId", NEW."companyId", 'approvals.decide', NEW."approvedById")
                                                                  AND "factory_alone_may"(NEW."tenantId", NEW."companyId", 'costing.sheets.approve', NEW."approvedById"), false)) THEN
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
