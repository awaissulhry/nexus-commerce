-- One person alone, at the work itself (202701050602_alone_yes_guards says when a person is alone): who made garments that do NOT protect may
-- also judge them, release them, let their hold go and sign for their cut, while it is switched on for the company and nobody else could.
--
--   protective clothing   stays walled, switch or not: a garment that protects its rider, and one about which nobody said it yet, is judged and
--                         released by somebody who made none of it (Reg. (EU) 2016/425). A garment said to protect later is no more released from
--                         a check that one person made alone.
--   a customer's rule     "two people release our garments" is a promise to them, and stays.
--   said                  the row says it was one person ("saidAlone"), looked at when it is signed; it stays true afterwards.
--
-- factory_order_protects           does the order's garment protect, or did nobody say?
-- factory_alone_made               may this person, who made them, act alone on the garments of this order?
-- REDEFINED, each from its newest body, word for word but for the lines marked "alone":
--   factory_inspection_guard, factory_quality_release_check, factory_quality_hold_guard, factory_in_process_check_guard, factory_cut_log_cutting_rules

-- A version of a product has a part that protects among its materials, or in a part made separately that goes into it (a removable insert with its
-- own materials), however deep; or such a part is itself said to protect, or nobody said yet that it does not (as for the garment).
CREATE FUNCTION "factory_version_protects"(tenant uuid, revision uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE made("id") AS (
    SELECT revision
    UNION
    SELECT b."subAssemblyRevisionId" FROM made m JOIN public."BomLine" b ON b."tenantId" = tenant AND b."revisionId" = m."id" AND b."subAssemblyRevisionId" IS NOT NULL
  )
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR EXISTS (
    SELECT 1 FROM made m JOIN public."BomLine" b ON b."tenantId" = tenant AND b."revisionId" = m."id"
      LEFT JOIN public."Item" i ON i."tenantId" = tenant AND i."id" = b."itemId"
      LEFT JOIN public."Style" part ON part."tenantId" = tenant AND part."id" = b."subAssemblyStyleId"
     WHERE i."isPpeComponent" OR i."kind" = 'PROTECTOR' OR part."ppeCategory" <> 'NOT_PPE' OR NOT part."protectionSaid")
$$;

-- Unseen in this session's tenant: it protects (the strict side).
CREATE FUNCTION "factory_order_protects"(tenant uuid, work_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR coalesce((
    SELECT NOT s."protectionSaid" OR s."ppeCategory" <> 'NOT_PPE'
           -- An order that names no version yet: every version of its product counts.
           OR EXISTS (SELECT 1 FROM public."StyleRevision" r WHERE r."tenantId" = tenant AND r."styleId" = w."styleId" AND r."id" = coalesce(w."styleRevisionId", r."id")
                                                               AND public."factory_version_protects"(tenant, r."id"))
           -- What stands on these garments though their version does not name it: a protector recorded by its lot, one used instead of a material, or one
           -- given out to them and not brought back (by where it went: a move that is undone keeps its reason and goes the other way).
           OR EXISTS (SELECT 1 FROM public."GarmentProtectorLot" g JOIN public."Item" i ON i."tenantId" = tenant AND i."id" = g."itemId"
                       WHERE g."tenantId" = tenant AND g."workOrderId" = w."id" AND g."voidedAt" IS NULL AND (i."isPpeComponent" OR i."kind" = 'PROTECTOR'))
           OR EXISTS (SELECT 1 FROM public."MaterialSubstitution" m JOIN public."Item" i ON i."tenantId" = tenant AND i."id" = m."toItemId"
                       WHERE m."tenantId" = tenant AND m."workOrderId" = w."id" AND m."status" NOT IN ('REFUSED', 'WITHDRAWN') AND (i."isPpeComponent" OR i."kind" = 'PROTECTOR'))
           OR EXISTS (SELECT 1 FROM public."Item" i JOIN public."StockMove" m ON m."tenantId" = tenant AND m."siteId" = w."siteId" AND m."itemId" = i."id" AND m."workOrderId" = w."id"
                       WHERE i."tenantId" = tenant AND (i."isPpeComponent" OR i."kind" = 'PROTECTOR') AND m."reason" IN ('ISSUE', 'RETURN', 'REMNANT')
                       GROUP BY i."id" HAVING sum(CASE WHEN m."toLocationId" IS NULL THEN m."baseQuantity" ELSE -m."baseQuantity" END) > 0)
      FROM public."WorkOrder" w JOIN public."Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
     WHERE w."tenantId" = tenant AND w."id" = work_order), true)
$$;

CREATE FUNCTION "factory_alone_made"(tenant uuid, work_order uuid, asked_right text, person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT public."factory_order_protects"(tenant, work_order)
     AND coalesce((SELECT public."factory_alone_may"(tenant, w."companyId", asked_right, person) FROM public."WorkOrder" w WHERE w."tenantId" = tenant AND w."id" = work_order), false)
$$;

-- What a hold on no garment holds protects its rider: a lot, or a hide of it, that is a part that protects. Anything else, or one of them not found:
-- yes, the strict side.
CREATE FUNCTION "factory_held_protects"(tenant uuid, subject_type text, subjects uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR subject_type NOT IN ('Lot', 'Hide')
      OR (SELECT count(DISTINCT asked) FROM unnest(subjects) asked) > (SELECT count(*) FROM (
            SELECT l."id" FROM public."Lot" l WHERE subject_type = 'Lot' AND l."tenantId" = tenant AND l."id" = ANY (subjects)
            UNION ALL SELECT h."id" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects)) found)
      OR coalesce((
    SELECT bool_or(i."isPpeComponent" OR i."kind" = 'PROTECTOR')
      FROM public."Lot" l JOIN public."Item" i ON i."tenantId" = l."tenantId" AND i."id" = l."itemId"
     WHERE l."tenantId" = tenant AND l."id" IN (
       SELECT unnest(subjects) WHERE subject_type = 'Lot'
       UNION SELECT h."lotId" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects))), true)
$$;
REVOKE ALL ON FUNCTION "factory_held_protects"(uuid, text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_held_protects"(uuid, text, uuid[]) TO "factory_runtime", "factory_floor_runtime";

REVOKE ALL ON FUNCTION "factory_version_protects"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_order_protects"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "factory_alone_made"(uuid, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_order_protects"(uuid, uuid) TO "factory_runtime", "factory_floor_runtime";
GRANT EXECUTE ON FUNCTION "factory_alone_made"(uuid, uuid, text, uuid) TO "factory_runtime", "factory_floor_runtime";

-- ---- factory_inspection_guard (from 202612032040_owr_ov_d_overrides_guards) ----
CREATE OR REPLACE FUNCTION "factory_inspection_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  order_state text;
  pieces bigint;
  critical bigint;
  major bigint;
  minor bigint;
  checklist_fails boolean;
  -- owr-ov-d (BLOCKS D8): a failed item that is no size or care label, zips, hangtags or packaging (the law's labels, the armour,
  -- the reflectives, the user information), or any check of a plan, never passes.
  checklist_hard boolean;
  computed "InspectionResult";
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: inspection % is kept (cancelled when abandoned), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'quality: inspection % starts OPEN, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."workOrderId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."workOrderId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the company, work order and creation of inspection % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: inspection % is %; a decided or cancelled inspection never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."lotSize" < 1 OR NEW."sampleSize" < 1 OR NEW."sampleSize" > NEW."lotSize"
     OR NEW."acceptMajor" < 0 OR NEW."acceptMinor" < 0 OR NEW."acceptMajor" > NEW."sampleSize" OR NEW."acceptMinor" > NEW."sampleSize"
     OR NEW."aqlMajor" < 0 OR NEW."aqlMinor" < 0 OR btrim(NEW."inspectionLevel") = '' THEN
    RAISE EXCEPTION 'quality: inspection % has a lot from 1, a sample from 1 up to the lot, acceptance numbers from 0 up to the sample, AQLs from 0 and an inspection level (ISO 2859-1)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b-4 (wave 24/33): exactly one inspector, but none while OPEN or CANCELLED on an inspection a rule opened (the first
  -- inspector who takes it is written then). A decided inspection always has one.
  IF (NEW."inspectorWorkerId" IS NOT NULL AND NEW."inspectorUserId" IS NOT NULL)
     OR (NEW."inspectorWorkerId" IS NULL AND NEW."inspectorUserId" IS NULL
         AND (NEW."openedByTriggerId" IS NULL OR NEW."status" NOT IN ('OPEN', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'quality: inspection % names exactly one inspector: a worker of the site or an office user (only an inspection a rule opened waits for one while OPEN)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the inspection of a worker (the signed-in floor inspector), not of an office user (inspection %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('PASSED', 'FAILED')) <> (NEW."decidedAt" IS NOT NULL)
     OR (NEW."status" IN ('PASSED', 'FAILED')) <> (btrim(coalesce(NEW."signatureSha256", '')) <> '') THEN
    RAISE EXCEPTION 'quality: inspection % is % with the wrong decision: its time and signature are set exactly when PASSED or FAILED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The computed result and an override's reason belong to the decision (an OPEN or CANCELLED inspection has neither;
  -- the decision below writes the computed result).
  IF NEW."status" NOT IN ('PASSED', 'FAILED') AND NEW."saidAlone" THEN -- alone
    RAISE EXCEPTION 'quality: inspection % is %; only a signed one was signed alone', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" NOT IN ('PASSED', 'FAILED') AND (NEW."computedResult" IS NOT NULL OR NEW."overrideReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: inspection % is %; only a decided inspection has a computed result or an override reason', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT w."status"::text, (SELECT sum(c."quantity") FROM "WorkOrderSize" c WHERE c."tenantId" = w."tenantId" AND c."workOrderId" = w."id")
    INTO order_state, pieces
    FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') THEN
    RAISE EXCEPTION 'quality: work order % is %; its garments are inspected while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lotSize" > coalesce(pieces, 0) THEN
    RAISE EXCEPTION 'quality: inspection % judges a lot of % garment(s); work order % has %', NEW."id", NEW."lotSize", NEW."workOrderId", coalesce(pieces, 0)
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" = 'OPEN' AND NEW."status" IN ('PASSED', 'FAILED') THEN
    IF NEW."checklist" IS NULL OR jsonb_typeof(NEW."checklist") <> 'array' OR jsonb_array_length(NEW."checklist") = 0 THEN
      RAISE EXCEPTION 'quality: inspection % is decided with its garment and label checklist (QHS-050): a list of checked items', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- alone: who made them judges them only while they are alone in the company, and only what does not protect.
    IF NEW."saidAlone" THEN
      IF NOT "factory_alone_made"(NEW."tenantId", NEW."workOrderId", 'quality.inspections.record', coalesce(NEW."inspectorWorkerId", NEW."inspectorUserId")) THEN
        RAISE EXCEPTION 'quality: inspection % is signed alone only for garments that do not protect, while it is switched on for the company and nobody else could sign it', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", NEW."inspectorWorkerId", NEW."inspectorUserId", NEW."notMakerStatement", 'inspection', NEW."id");
    END IF;
    SELECT coalesce(sum(d."quantity") FILTER (WHERE d."defectClass" = 'CRITICAL'), 0),
           coalesce(sum(d."quantity") FILTER (WHERE d."defectClass" = 'MAJOR'), 0),
           coalesce(sum(d."quantity") FILTER (WHERE d."defectClass" = 'MINOR'), 0)
      INTO critical, major, minor
      FROM "InspectionDefect" d WHERE d."tenantId" = NEW."tenantId" AND d."inspectionId" = NEW."id";
    IF critical > NEW."sampleSize" OR major > NEW."sampleSize" OR minor > NEW."sampleSize" THEN
      RAISE EXCEPTION 'quality: inspection % counts more defective garments in a class than its sample of %', NEW."id", NEW."sampleSize"
        USING ERRCODE = 'check_violation';
    END IF;
    -- The computed result (QHS-013): any critical defect, more major or minor defective garments than the acceptance
    -- numbers, or a checklist item not ok FAILS; written here, never by the API.
    checklist_fails := jsonb_path_exists(NEW."checklist", '$[*] ? (@.ok == false)');
    checklist_hard := NEW."planVersionId" IS NOT NULL
      OR jsonb_path_exists(NEW."checklist", '$[*] ? (@.ok == false && !(@.code == "SIZE_LABEL" || @.code == "CARE_LABEL" || @.code == "ZIPS" || @.code == "HANGTAGS" || @.code == "PACKAGING"))');
    computed := CASE WHEN critical > 0 OR major > NEW."acceptMajor" OR minor > NEW."acceptMinor" OR checklist_fails THEN 'FAIL'::"InspectionResult" ELSE 'PASS'::"InspectionResult" END;
    NEW."computedResult" := computed;
    IF NEW."status" = 'PASSED' THEN
      IF critical > 0 THEN
        RAISE EXCEPTION 'quality: inspection % found % critical defect(s); a critical defect is never accepted, it FAILS', NEW."id", critical
          USING ERRCODE = 'check_violation';
      END IF;
      -- owr-ov-d (BLOCKS D8): a PASS over failed soft items is an override with the inspector's written reason (the sign's own,
      -- QHS-013), passed as INSPECTION_CHECKLIST_NOT_OK; its release asks a second person where the company's four eyes name
      -- OVERRIDE (factory_quality_release_check, unchanged there).
      IF checklist_fails THEN
        IF checklist_hard OR btrim(coalesce(NEW."overrideReason", '')) = '' THEN
          RAISE EXCEPTION 'quality: inspection % has a checklist item that is not ok; it does not PASS', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('INSPECTION_CHECKLIST_NOT_OK') THEN
          RAISE EXCEPTION 'quality: inspection % has a checklist item that is not ok; it does not PASS', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF (major > NEW."acceptMajor" OR minor > NEW."acceptMinor") AND btrim(coalesce(NEW."overrideReason", '')) = '' THEN
        RAISE EXCEPTION 'quality: inspection % found % major and % minor defective garment(s); its plan accepts % and %, so it FAILS (a PASS over it is an override with the inspector''s written reason, QHS-013)', NEW."id", major, minor, NEW."acceptMajor", NEW."acceptMinor"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- An override (QHS-013): the decision differs from the computed result exactly when the inspector wrote why.
    IF (NEW."status" = 'PASSED') <> (computed = 'PASS') AND btrim(coalesce(NEW."overrideReason", '')) = '' THEN
      RAISE EXCEPTION 'quality: inspection % is decided % against its computed result %; an override carries the inspector''s written reason (QHS-013)', NEW."id", NEW."status", computed
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."status" = 'PASSED') = (computed = 'PASS') AND NEW."overrideReason" IS NOT NULL THEN
      RAISE EXCEPTION 'quality: inspection % is decided % as computed; it has no override reason', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_quality_release_check (from 202612231208_release_made_to_measure_guards) ----
CREATE OR REPLACE FUNCTION "factory_quality_release_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  order_state text;
  style_id uuid;
  inspection record;
  cell record;
  released bigint;
  from_inspection bigint;
  category text;
  zone text;
  release_day date;
  stale uuid;
  reasons "ReleaseSecondPersonReason"[] := ARRAY[]::"ReleaseSecondPersonReason"[];
  company_rule text;
  tenant_rule text;
  company_parties uuid[];
  tenant_parties uuid[];
  company_conditions "ReleaseSecondPersonReason"[];
  tenant_conditions "ReleaseSecondPersonReason"[];
  conditions "ReleaseSecondPersonReason"[];
  same_person boolean;
  -- owr-ov-d (BLOCKS D9): released from an OPEN or FAILED inspection with a reason (RELEASE_WITHOUT_PASSED_INSPECTION).
  unpassed boolean := false;
  -- Made to one person's measures: the certificate is asked for that, never for the size its pattern starts from.
  to_measure boolean;
BEGIN
  IF NEW."quantity" < 1 OR btrim(NEW."signatureSha256") = '' THEN
    RAISE EXCEPTION 'quality: release % is of at least one garment, signed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."releasedById" IS NULL) = (NEW."releasedByWorkerId" IS NULL) THEN
    RAISE EXCEPTION 'quality: release % names exactly one releaser: an office user or a floor inspector of the site', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."releasedById" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the release of a worker (the signed-in floor inspector), not of an office user (release %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Why a second person is needed (Owner answer Q1 (a)): written here from the inspection and the company's rules.
  NEW."secondPersonReasons" := ARRAY[]::"ReleaseSecondPersonReason"[];
  SELECT w."status"::text, w."styleId", w."kind"::text = 'MADE_TO_MEASURE' INTO order_state, style_id, to_measure
    FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') THEN
    RAISE EXCEPTION 'quality: work order % is %; its garments are released while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT i."status"::text AS status, i."lotSize", i."inspectorWorkerId", i."inspectorUserId", i."notMakerStatement", i."overrideReason", i."saidAlone" INTO inspection
    FROM "Inspection" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."inspectionId";
  -- owr-ov-d (BLOCKS D9): an OPEN or FAILED inspection releases with a reason (RELEASE_WITHOUT_PASSED_INSPECTION), and a second
  -- person always releases it (OVERRIDE, below); a CANCELLED one never. The lot cap, the makers and four eyes hold as before.
  IF FOUND AND inspection.status <> 'PASSED' THEN
    IF inspection.status NOT IN ('OPEN', 'FAILED') THEN
      RAISE EXCEPTION 'quality: inspection % is %; garments are released only from a PASSED inspection (QHS-058)', NEW."inspectionId", inspection.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('RELEASE_WITHOUT_PASSED_INSPECTION') THEN
      RAISE EXCEPTION 'quality: inspection % is %; garments are released only from a PASSED inspection (QHS-058)', NEW."inspectionId", inspection.status
        USING ERRCODE = 'check_violation';
    END IF;
    unpassed := true;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.release', NEW."tenantId", NEW."workOrderId"), 0));
  SELECT c."quantity", c."colourwayId", c."size", c."measurementProfileId", c."partyId" INTO cell
    FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."workOrderSizeId";
  IF FOUND THEN
    SELECT (SELECT coalesce(sum(r."quantity"), 0) FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")
         - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."workOrderSizeId" = NEW."workOrderSizeId")
      INTO released;
    -- owr-ov-d (BLOCKS D11): overproduction released above the cell's pieces with a reason (RELEASE_OVER_CELL); the inspection's
    -- lot cap below stays (overs are released only from a lot that judged them).
    IF released + NEW."quantity" > cell."quantity" THEN
      IF NOT "factory_override_allows"('RELEASE_OVER_CELL') THEN
        RAISE EXCEPTION 'quality: cell % has % piece(s) and % released (less reversals); release % of % more is refused', NEW."workOrderSizeId", cell."quantity", released, NEW."id", NEW."quantity"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF inspection.status IS NOT NULL THEN
    SELECT coalesce(sum(r."quantity"), 0) INTO from_inspection
      FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."inspectionId" = NEW."inspectionId";
    IF from_inspection + NEW."quantity" > inspection."lotSize" THEN
      RAISE EXCEPTION 'quality: inspection % judged a lot of % garment(s), % released already; release % of % more is refused', NEW."inspectionId", inspection."lotSize", from_inspection, NEW."id", NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
    -- check once: a signed check was asked the sentence at its signature, and is not asked again.
    -- alone: signed by one person who was alone then; it counts while the garment is still said not to protect.
    IF NOT inspection."saidAlone" OR "factory_order_protects"(NEW."tenantId", NEW."workOrderId") THEN
      PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", inspection."inspectorWorkerId", inspection."inspectorUserId",
        inspection."notMakerStatement" OR inspection.status <> 'OPEN', 'inspection', NEW."inspectionId");
    END IF;
  END IF;
  -- alone: who made them, or signed the result, releases them only while they are alone in the company, and only what does not protect.
  IF NEW."saidAlone" THEN
    IF NOT "factory_alone_made"(NEW."tenantId", NEW."workOrderId", 'quality.garments.release', coalesce(NEW."releasedByWorkerId", NEW."releasedById")) THEN
      RAISE EXCEPTION 'quality: release % is said alone only for garments that do not protect, while it is switched on for the company and nobody else could release them', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", NEW."releasedByWorkerId", NEW."releasedById", true, 'release', NEW."id");
  END IF;

  -- Four eyes as a setting (Owner answer Q1 (a); QualitySettings: the company's row, else the tenant-wide one, else
  -- WHEN_REQUIRED; the customers listed on either row): OVERRIDE when the inspection overrode its computed result,
  -- CUSTOMER when the cell's customer is listed, ALWAYS when the rule asks it for every release. W2b (B-W2b-79; design
  -- qs-sod "Four-eyes release for"): OVERRIDE and CUSTOMER apply while fourEyesConditions names them: a company's list
  -- adds to the tenant-wide one; no row at all: both.
  SELECT q."releaseFourEyes"::text, q."secondPersonPartyIds", q."fourEyesConditions" INTO company_rule, company_parties, company_conditions
    FROM "QualitySettings" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."companyId";
  SELECT q."releaseFourEyes"::text, q."secondPersonPartyIds", q."fourEyesConditions" INTO tenant_rule, tenant_parties, tenant_conditions
    FROM "QualitySettings" q WHERE q."tenantId" = NEW."tenantId" AND q."id" = NEW."tenantId";
  conditions := CASE WHEN company_conditions IS NULL AND tenant_conditions IS NULL THEN ARRAY['OVERRIDE', 'CUSTOMER']::"ReleaseSecondPersonReason"[]
                     ELSE coalesce(company_conditions, ARRAY[]::"ReleaseSecondPersonReason"[]) || coalesce(tenant_conditions, ARRAY[]::"ReleaseSecondPersonReason"[]) END;
  -- owr-ov-d (BLOCKS D9): a release from an inspection that did not pass always needs a second person.
  IF unpassed OR ('OVERRIDE' = ANY (conditions) AND inspection.status IS NOT NULL AND inspection."overrideReason" IS NOT NULL) THEN
    reasons := reasons || 'OVERRIDE'::"ReleaseSecondPersonReason";
  END IF;
  IF 'CUSTOMER' = ANY (conditions) AND cell."partyId" IS NOT NULL
     AND cell."partyId" = ANY (coalesce(company_parties, ARRAY[]::uuid[]) || coalesce(tenant_parties, ARRAY[]::uuid[])) THEN
    reasons := reasons || 'CUSTOMER'::"ReleaseSecondPersonReason";
  END IF;
  IF coalesce(company_rule, tenant_rule, 'WHEN_REQUIRED') = 'ALWAYS' THEN
    reasons := reasons || 'ALWAYS'::"ReleaseSecondPersonReason";
  END IF;
  NEW."secondPersonReasons" := reasons;
  -- Then the release is the second signature: the releaser is not the inspector who signed the result (the same worker,
  -- the same user, or, read only by the office, a worker linked to the other's user).
  IF cardinality(reasons) > 0 AND inspection.status IS NOT NULL THEN
    same_person := (NEW."releasedByWorkerId" IS NOT NULL AND NEW."releasedByWorkerId" = inspection."inspectorWorkerId")
                OR (NEW."releasedById" IS NOT NULL AND NEW."releasedById" = inspection."inspectorUserId");
    IF NOT same_person AND current_user <> 'factory_floor_runtime' THEN
      same_person := EXISTS (SELECT 1 FROM "Worker" w
                              WHERE w."tenantId" = NEW."tenantId"
                                AND ((w."id" = inspection."inspectorWorkerId" AND w."userId" = NEW."releasedById")
                                     OR (w."id" = NEW."releasedByWorkerId" AND w."userId" = inspection."inspectorUserId")));
    END IF;
    IF same_person AND (NOT NEW."saidAlone" OR 'CUSTOMER' = ANY (reasons)) THEN -- alone: never over what a customer was promised
      RAISE EXCEPTION 'quality: release % needs a second person (%): the inspector who signed inspection % does not release it alone (four eyes, Owner answer Q1)', NEW."id", array_to_string(reasons, ', '), NEW."inspectionId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT s."ppeCategory"::text INTO category FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = style_id;
  IF FOUND AND category <> 'NOT_PPE' THEN
    SELECT coalesce(co."timezone", 'Europe/Rome') INTO zone FROM "Company" co WHERE co."tenantId" = NEW."tenantId" AND co."id" = NEW."companyId";
    release_day := (NEW."releasedAt" AT TIME ZONE coalesce(zone, 'Europe/Rome'))::date;
    IF cardinality(NEW."certificateIds") = 0 THEN
      RAISE EXCEPTION 'quality: style % is PPE (%); release % names the certificates that cover it (the certificate gate, Reg. 2016/425)', style_id, category, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT x."id" INTO stale FROM unnest(NEW."certificateIds") AS x("id")
     WHERE NOT EXISTS (SELECT 1 FROM "Certificate" ce
                        WHERE ce."tenantId" = NEW."tenantId" AND ce."id" = x."id" AND ce."status" = 'VALID'
                          AND release_day BETWEEN ce."validFrom" AND ce."validTo")
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'quality: certificate % is not VALID on %; release % names only certificates valid that day', stale, release_day, NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF cell."quantity" IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "CertificateCoverage" v
                        WHERE v."tenantId" = NEW."tenantId" AND v."certificateId" = ANY (NEW."certificateIds") AND v."styleId" = style_id
                          AND v."status" = 'ACTIVE'
                          AND (cardinality(v."colourwayIds") = 0 OR cell."colourwayId" = ANY (v."colourwayIds"))
                          AND CASE WHEN to_measure OR cell."measurementProfileId" IS NOT NULL OR cell."size" = 'MTM' THEN v."allowsMadeToMeasure"
                                   ELSE cardinality(v."sizes") = 0 OR cell."size" = ANY (v."sizes") END) THEN
      RAISE EXCEPTION 'quality: no certificate named by release % covers style % in colourway % and % (the certificate gate, A1 §2.5)', NEW."id", style_id, cell."colourwayId", CASE WHEN to_measure THEN 'made to measure' ELSE 'size ' || cell."size" END
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_quality_hold_guard (from 202610306001_quality_plant_w2a_guards) ----
CREATE OR REPLACE FUNCTION "factory_quality_hold_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  floor_allowed CONSTANT text[] := ARRAY['tenantId', 'siteId', 'quarantine', 'quarantineLocationId', 'quarantineMovedAt', 'status', 'releasedAt',
                                         'releasedByWorkerId', 'releaseNote', 'releaseSignatureSha256', 'notMakerStatement', 'version', 'updatedAt'];
  wanted integer;
  found_count integer;
  subject uuid;
  location_kind text;
  work_order uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: hold % is released or closed, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACTIVE'
       OR NEW."releasedAt" IS NOT NULL OR NEW."releasedById" IS NOT NULL OR NEW."releasedByWorkerId" IS NOT NULL OR NEW."releaseNote" IS NOT NULL
       OR NEW."releaseSignatureSha256" IS NOT NULL OR NEW."closedAt" IS NOT NULL OR NEW."closedById" IS NOT NULL OR NEW."closeNote" IS NOT NULL THEN
      RAISE EXCEPTION 'quality: hold % starts ACTIVE, with nothing released or closed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' AND (NEW."placedById" IS NOT NULL OR NEW."placedByWorkerId" IS NULL) THEN
      RAISE EXCEPTION 'quality: the floor places the hold of the signed-in worker (hold %), never an office user''s', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    FOR subject IN SELECT DISTINCT u FROM unnest(NEW."subjectIds") u WHERE u IS NOT NULL ORDER BY u LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.quality-hold', NEW."tenantId", subject), 0));
    END LOOP;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."subjectType", NEW."subjectIds", NEW."reasonCode", NEW."placedAt", NEW."placedById", NEW."placedByWorkerId",
        NEW."sourceType", NEW."sourceId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."subjectType", OLD."subjectIds", OLD."reasonCode", OLD."placedAt", OLD."placedById", OLD."placedByWorkerId",
        OLD."sourceType", OLD."sourceId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: what hold % holds, why, who placed it and when, its source and its creation never change (a hold of more goods is a new hold)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'ACTIVE' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: hold % is %; a released or closed hold never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."ncrId" IS NOT NULL AND NEW."ncrId" IS DISTINCT FROM OLD."ncrId" THEN
      RAISE EXCEPTION 'quality: hold % is decided in NCR %; its NCR is set once', OLD."id", OLD."ncrId"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - floor_allowed) IS DISTINCT FROM (to_jsonb(OLD) - floor_allowed)
            OR (NEW."status" <> OLD."status" AND NEW."status" <> 'RELEASED')
            OR NEW."releasedById" IS NOT NULL) THEN
      RAISE EXCEPTION 'quality: the floor confirms the quarantine move of hold % and releases it with the inspector''s PIN; nothing else', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."subjectType" NOT IN ('Lot', 'Hide', 'WorkOrder', 'Bundle', 'GarmentSerial', 'Shipment', 'Parcel') THEN
    RAISE EXCEPTION 'quality: hold % holds %; a hold holds lots, hides, work orders, bundles, garment serials, shipments or parcels (one kind per hold)', NEW."id", NEW."subjectType"
      USING ERRCODE = 'check_violation';
  END IF;
  wanted := cardinality(ARRAY(SELECT DISTINCT u FROM unnest(NEW."subjectIds") u WHERE u IS NOT NULL));
  IF wanted = 0 OR wanted <> cardinality(NEW."subjectIds") THEN
    RAISE EXCEPTION 'quality: hold % holds one or more records, each named once', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW."reasonCode") = '' OR NEW."reasonCode" ~ '\s'
     OR (NEW."sourceType" IS NULL) <> (NEW."sourceId" IS NULL) OR btrim(coalesce(NEW."sourceType", '-')) = ''
     OR (NEW."placedById" IS NOT NULL AND NEW."placedByWorkerId" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: hold % has a reason code without spaces, its source as a type and an id or neither, and at most one person who placed it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."quarantine" = 'MOVED') <> (NEW."quarantineMovedAt" IS NOT NULL)
     OR (NEW."quarantine" = 'MOVED' AND NEW."quarantineLocationId" IS NULL)
     OR (NEW."quarantine" = 'NOT_NEEDED' AND NEW."quarantineLocationId" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: hold % is % with the wrong quarantine move: moved exactly with its time and place, a place only when the move is asked or done', NEW."id", NEW."quarantine"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."quarantineLocationId" IS NOT NULL THEN
    SELECT l."kind"::text INTO location_kind FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."quarantineLocationId";
    IF FOUND AND location_kind <> 'QUARANTINE' THEN
      RAISE EXCEPTION 'quality: hold % moves its goods to a % location; quarantine is a QUARANTINE location of the site', NEW."id", location_kind
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" = 'RELEASED') <> (NEW."releasedAt" IS NOT NULL)
     OR (NEW."status" = 'RELEASED') <> ((NEW."releasedById" IS NULL) <> (NEW."releasedByWorkerId" IS NULL))
     OR (NEW."status" <> 'RELEASED' AND (NEW."releasedById" IS NOT NULL OR NEW."releasedByWorkerId" IS NOT NULL OR NEW."releaseNote" IS NOT NULL))
     OR (NEW."status" = 'RELEASED') <> (btrim(coalesce(NEW."releaseSignatureSha256", '')) <> '') THEN
    RAISE EXCEPTION 'quality: hold % is % with the wrong release: released exactly with its time, one releaser (an office user or a floor worker) and the signature', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- alone: what it holds is no garment (a lot, a hide; never a shipment or a parcel): looked at when it is released.
  IF NEW."saidAlone" AND NEW."subjectType" NOT IN ('WorkOrder', 'Bundle', 'GarmentSerial') AND (TG_OP = 'INSERT' OR OLD."status" <> 'RELEASED')
     AND ("factory_held_protects"(NEW."tenantId", NEW."subjectType"::text, NEW."subjectIds")
          OR NOT "factory_alone_may"(NEW."tenantId", NEW."companyId", 'quality.holds.release', coalesce(NEW."releasedByWorkerId", NEW."releasedById"))) THEN
    RAISE EXCEPTION 'quality: hold % is released alone only for a lot or a hide that is no part that protects, while it is switched on for the company and nobody else could release it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."saidAlone" AND NEW."status" <> 'RELEASED' THEN -- alone
    RAISE EXCEPTION 'quality: hold % is %; only a released one was released alone', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CLOSED') <> (NEW."closedAt" IS NOT NULL)
     OR (NEW."status" = 'CLOSED' AND (NEW."ncrId" IS NULL OR btrim(coalesce(NEW."closeNote", '')) = ''))
     OR (NEW."status" <> 'CLOSED' AND (NEW."closedById" IS NOT NULL OR NEW."closeNote" IS NOT NULL)) THEN
    RAISE EXCEPTION 'quality: hold % is % with the wrong closing: closed exactly with its time, the NCR that decided it and why', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it holds: rows of its site, in a state a hold can hold (checked when it is placed; they never change after).
  IF TG_OP = 'INSERT' THEN
    found_count := CASE NEW."subjectType"
      WHEN 'Lot' THEN (SELECT count(*) FROM "Lot" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."qualityStatus" <> 'REJECTED')
      WHEN 'Hide' THEN (SELECT count(*) FROM "Hide" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."state" NOT IN ('CONSUMED', 'SCRAPPED'))
      WHEN 'WorkOrder' THEN (SELECT count(*) FROM "WorkOrder" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."status"::text NOT IN ('CLOSED', 'CANCELLED'))
      WHEN 'Bundle' THEN (SELECT count(*) FROM "Bundle" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."status" = 'ACTIVE')
      WHEN 'GarmentSerial' THEN (SELECT count(*) FROM "GarmentSerial" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."status" IN ('MADE', 'RELEASED'))
      WHEN 'Shipment' THEN (SELECT count(*) FROM "Shipment" x WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND x."status" IN ('DRAFT', 'PACKED'))
      ELSE (SELECT count(*) FROM "Parcel" x JOIN "Shipment" s ON s."tenantId" = x."tenantId" AND s."id" = x."shipmentId"
             WHERE x."tenantId" = NEW."tenantId" AND x."siteId" = NEW."siteId" AND x."id" = ANY(NEW."subjectIds") AND s."status" IN ('DRAFT', 'PACKED'))
    END;
    IF found_count <> wanted AND "factory_quality_plant_in_scope"(NEW."tenantId", NEW."siteId") THEN
      RAISE EXCEPTION 'quality: hold % names % record(s) of %; % of them are of its site in a state a hold holds (a lot not REJECTED, a hide not used up or scrapped, a work order neither CLOSED nor CANCELLED, an ACTIVE bundle, a MADE or RELEASED serial, a DRAFT or PACKED shipment or one of its parcels: what left is the PPE register''s)', NEW."id", wanted, NEW."subjectType", found_count
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- The release of held garments: by someone who made none of them (four eyes, Reg. 2016/425).
  IF TG_OP = 'UPDATE' AND OLD."status" = 'ACTIVE' AND NEW."status" = 'RELEASED' AND NEW."subjectType" IN ('WorkOrder', 'Bundle', 'GarmentSerial') THEN
    FOR work_order IN
      SELECT DISTINCT w FROM (
        SELECT unnest(NEW."subjectIds") AS w WHERE NEW."subjectType" = 'WorkOrder'
        UNION SELECT b."workOrderId" FROM "Bundle" b WHERE NEW."subjectType" = 'Bundle' AND b."tenantId" = NEW."tenantId" AND b."id" = ANY(NEW."subjectIds")
        UNION SELECT g."workOrderId" FROM "GarmentSerial" g WHERE NEW."subjectType" = 'GarmentSerial' AND g."tenantId" = NEW."tenantId" AND g."id" = ANY(NEW."subjectIds")
      ) held ORDER BY w
    LOOP
      -- alone: who made them lets them go only while they are alone in the company, and only what does not protect.
      IF NEW."saidAlone" THEN
        IF NOT "factory_alone_made"(NEW."tenantId", work_order, 'quality.holds.release', coalesce(NEW."releasedByWorkerId", NEW."releasedById")) THEN
          RAISE EXCEPTION 'quality: hold % is released alone only for garments that do not protect, while it is switched on for the company and nobody else could release it', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
      ELSE
        PERFORM "factory_quality_check_not_maker"(NEW."tenantId", work_order, NEW."releasedByWorkerId", NEW."releasedById", NEW."notMakerStatement", 'release of hold', NEW."id");
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_in_process_check_guard (from 202612032074_owr_ov_c5b_overrides_guards) ----
CREATE OR REPLACE FUNCTION "factory_in_process_check_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  problem text;
  worker_employee uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: in-process check % is kept (cancelled when abandoned), never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'CANCELLED' THEN
      RAISE EXCEPTION 'quality: in-process check % starts OPEN, or DECIDED at once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."planVersionId" IS NOT NULL THEN
      PERFORM "factory_inspection_version_usable"(NEW."tenantId", NEW."planVersionId",
        ARRAY[CASE NEW."kind" WHEN 'CUTTING' THEN 'CUTTING' WHEN 'END_OF_LINE' THEN 'END_OF_LINE' ELSE 'IN_LINE' END], 'in-process check', NEW."id");
    END IF;
    IF NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'in-process check', NEW."id");
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."kind", NEW."lineId", NEW."workOrderId", NEW."bundleId", NEW."workOrderOperationId", NEW."planVersionId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."kind", OLD."lineId", OLD."workOrderId", OLD."bundleId", OLD."workOrderOperationId", OLD."planVersionId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the company, kind, place, plan version and creation of in-process check % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'OPEN' AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: in-process check % is %; a decided or cancelled check never changes (a correction is an amendment)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."aqlProfileId" IS DISTINCT FROM OLD."aqlProfileId" AND NEW."aqlProfileId" IS NOT NULL THEN
      PERFORM "factory_inspection_profile_usable"(NEW."tenantId", NEW."aqlProfileId", 'in-process check', NEW."id");
    END IF;
    IF (NEW."aqlProfileId", NEW."codeLetter") IS DISTINCT FROM (OLD."aqlProfileId", OLD."codeLetter")
       AND "factory_inspection_counting_started"(NEW."tenantId", NULL, NULL, NEW."id") THEN
      RAISE EXCEPTION 'quality: the AQL profile of in-process check % is frozen once counting starts', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."bundleId" IS NOT NULL OR NEW."workOrderOperationId" IS NOT NULL) AND NEW."workOrderId" IS NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names the work order of its bundle or operation', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."kind" = 'FIRST_PIECE' AND (NEW."workOrderId" IS NULL OR NEW."bundleId" IS NULL))
     OR (NEW."kind" = 'CUTTING' AND NEW."workOrderId" IS NULL)
     OR (NEW."kind" IN ('ROVING', 'END_OF_LINE') AND NEW."lineId" IS NULL AND NEW."workOrderId" IS NULL) THEN
    RAISE EXCEPTION 'quality: in-process check % is % without its place: a first piece names its work order and first bundle, a cutting check its work order, a roving or end-of-line check a line or a work order', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."pieces" < 0 OR NEW."defectivePieces" NOT BETWEEN 0 AND NEW."pieces" OR NEW."defects" < 0 THEN
    RAISE EXCEPTION 'quality: in-process check % counts pieces from 0, those with a defect up to them, and defects from 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."codeLetter" IS NOT NULL AND NOT "factory_inspection_letter_ok"(NEW."codeLetter") THEN
    RAISE EXCEPTION 'quality: in-process check % has an ISO 2859-1 code letter (A to R, no I or O), not %', NEW."id", NEW."codeLetter"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."inspectorWorkerId" IS NOT NULL AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names one inspector: a worker of the site or an office user', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."inspectorUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: the floor records the check of a worker (the signed-in floor inspector), not of an office user (in-process check %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'DECIDED') <> (NEW."outcome" IS NOT NULL) OR (NEW."status" = 'DECIDED') <> (NEW."decidedAt" IS NOT NULL)
     OR (NEW."status" = 'DECIDED' AND (NEW."pieces" < 1 OR (NEW."inspectorWorkerId" IS NULL AND NEW."inspectorUserId" IS NULL))) THEN
    RAISE EXCEPTION 'quality: in-process check % is %; its outcome, time, inspector and pieces from 1 are set exactly when DECIDED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> 'DECIDED' AND NEW."signatureSha256" IS NOT NULL
     OR (NEW."kind" = 'FIRST_PIECE' AND NEW."status" = 'DECIDED' AND btrim(coalesce(NEW."signatureSha256", '')) = '') THEN
    RAISE EXCEPTION 'quality: in-process check % has a signature only when decided, and a first piece always then', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."outcome" IS NOT NULL AND NOT (
    CASE NEW."kind"
      WHEN 'FIRST_PIECE' THEN NEW."outcome" IN ('APPROVED', 'REJECTED')
      WHEN 'ROVING' THEN NEW."outcome" IN ('GREEN', 'AMBER', 'RED')
      ELSE NEW."outcome" IN ('PASS', 'FAIL')
    END
  ) THEN
    RAISE EXCEPTION 'quality: a % check is not %', NEW."kind", NEW."outcome"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'quality: in-process check % is %; when and why it was cancelled are set exactly when CANCELLED', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  -- alone: a first piece decided by who worked on its order, while they are alone in the company, and only of what does not protect.
  IF NEW."saidAlone" AND (NEW."kind" <> 'FIRST_PIECE' OR NEW."status" <> 'DECIDED') THEN
    RAISE EXCEPTION 'quality: in-process check % is said alone only when a first piece is decided', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."saidAlone" AND (TG_OP = 'INSERT' OR OLD."status" = 'OPEN')
     AND NOT "factory_alone_made"(NEW."tenantId", NEW."workOrderId", 'quality.inprocess.record', coalesce(NEW."inspectorWorkerId", NEW."inspectorUserId")) THEN
    RAISE EXCEPTION 'quality: in-process check % is said alone only for a garment that does not protect, while it is switched on for the company and nobody else could decide it', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."workerId" IS NULL AND NEW."employeeId" IS NOT NULL THEN
    RAISE EXCEPTION 'quality: in-process check % names an employee only with their worker', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."workerId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."workerId", NEW."employeeId") IS DISTINCT FROM (OLD."workerId", OLD."employeeId")) THEN
    IF current_user = 'factory_floor_runtime' THEN
      RAISE EXCEPTION 'quality: a floor session never names the operator of a check (in-process check %): results are per operation by default (Statuto art. 4)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "PeopleLegalGate" g WHERE g."tenantId" = NEW."tenantId" AND g."siteId" = NEW."siteId"
                     AND g."purpose" = 'PERFORMANCE' AND g."switchedOffAt" IS NULL) THEN
      RAISE EXCEPTION 'quality: in-process check % names an operator only while the site''s PERFORMANCE legal gate is switched on (Statuto art. 4 c.1; People › Settings)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."employeeId" INTO worker_employee FROM "Worker" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workerId";
    IF FOUND AND worker_employee IS DISTINCT FROM NEW."employeeId" THEN
      RAISE EXCEPTION 'quality: in-process check % keeps the operator''s own employee', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."status" = 'DECIDED' AND NEW."planVersionId" IS NOT NULL AND NEW."outcome" IN ('APPROVED', 'PASS', 'GREEN')
     AND (TG_OP = 'INSERT' OR OLD."status" = 'OPEN') THEN
    problem := "factory_inspection_results_problem"(NEW."tenantId", NEW."planVersionId", NULL, NULL, NEW."id");
    -- owr-ov-c5b (C54): a failed CRITICAL check (and only that: no mandatory check left without a result) passes "with concession"
    -- with the override kit's CRITICAL_FAILED and a reason.
    IF problem IS NOT NULL AND NOT (problem LIKE 'critical check %' AND "factory_override_allows"('CRITICAL_FAILED')) THEN
      RAISE EXCEPTION 'quality: in-process check % is not % on its plan: %', NEW."id", NEW."outcome", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_cut_log_cutting_rules (from 202610318501_cutting_room_w2b_guards) ----
CREATE OR REPLACE FUNCTION "factory_cut_log_cutting_rules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."reversalOfId" IS NOT NULL THEN
    IF NEW."photoFileId" IS NOT NULL OR NEW."measuredThicknessMm" IS NOT NULL OR cardinality(NEW."overrides") > 0
       OR num_nonnulls(NEW."overrideLeadWorkerId", NEW."overrideLeadUserId", NEW."overrideReason") > 0 THEN
      RAISE EXCEPTION 'production: cut log entry % reverses an entry; it carries no photo, thickness or override', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."measuredThicknessMm" <= 0 OR NEW."measuredThicknessMm" >= 100 THEN
    RAISE EXCEPTION 'production: cut log entry % measured a thickness of % mm; above 0 and below 100', NEW."id", NEW."measuredThicknessMm"
      USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(NEW."overrides") <> (SELECT count(DISTINCT o) FROM unnest(NEW."overrides") o) THEN
    RAISE EXCEPTION 'production: cut log entry % names an overridden warning twice', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(NEW."overrides") = 0 THEN
    IF num_nonnulls(NEW."overrideLeadWorkerId", NEW."overrideLeadUserId", NEW."overrideReason") > 0 THEN
      RAISE EXCEPTION 'production: cut log entry % overrode no warning; it names no lead and no reason', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF num_nonnulls(NEW."overrideLeadWorkerId", NEW."overrideLeadUserId") <> 1 OR btrim(coalesce(NEW."overrideReason", '')) = '' THEN
    RAISE EXCEPTION 'production: cut log entry % overrode % ("Cut anyway"): exactly one lead allowed it, with the reason in words', NEW."id", array_to_string(NEW."overrides", ', ')
      USING ERRCODE = 'check_violation';
  END IF;
  -- alone: one person is both only while they are alone in the company, and only for what does not protect.
  IF NEW."overrideLeadWorkerId" IS NOT NULL AND NEW."overrideLeadWorkerId" = NEW."workerId"
     AND NOT "factory_alone_made"(NEW."tenantId", NEW."workOrderId", 'production.cut.override', NEW."workerId") THEN
    RAISE EXCEPTION 'production: cut log entry %: the lead who allows "Cut anyway" is another person than the cutter', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'factory_floor_runtime' AND NEW."overrideLeadUserId" IS NOT NULL THEN
    RAISE EXCEPTION 'production: cut log entry %: at the table "Cut anyway" takes a lead''s PIN (a worker of the site), not an office user', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF 'THICKNESS' = ANY (NEW."overrides") AND NEW."measuredThicknessMm" IS NULL THEN
    RAISE EXCEPTION 'production: cut log entry % overrode the thickness check; it says the thickness measured', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- the mark (202701050602_alone_yes_guards factory_alone_said_mark) ----
CREATE TRIGGER "Inspection_said_alone_insert" AFTER INSERT ON "Inspection" FOR EACH ROW WHEN (NEW."saidAlone") EXECUTE FUNCTION "factory_alone_said_mark"('inspectorUserId', 'inspectorWorkerId');
CREATE TRIGGER "Inspection_said_alone_update" AFTER UPDATE ON "Inspection" FOR EACH ROW WHEN (NEW."saidAlone" AND NOT (OLD."saidAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('inspectorUserId', 'inspectorWorkerId');
CREATE TRIGGER "QualityRelease_said_alone_insert" AFTER INSERT ON "QualityRelease" FOR EACH ROW WHEN (NEW."saidAlone") EXECUTE FUNCTION "factory_alone_said_mark"('releasedById', 'releasedByWorkerId');
CREATE TRIGGER "QualityRelease_said_alone_update" AFTER UPDATE ON "QualityRelease" FOR EACH ROW WHEN (NEW."saidAlone" AND NOT (OLD."saidAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('releasedById', 'releasedByWorkerId');
CREATE TRIGGER "QualityHold_said_alone_insert" AFTER INSERT ON "QualityHold" FOR EACH ROW WHEN (NEW."saidAlone") EXECUTE FUNCTION "factory_alone_said_mark"('releasedById', 'releasedByWorkerId');
CREATE TRIGGER "QualityHold_said_alone_update" AFTER UPDATE ON "QualityHold" FOR EACH ROW WHEN (NEW."saidAlone" AND NOT (OLD."saidAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('releasedById', 'releasedByWorkerId');
CREATE TRIGGER "InProcessCheck_said_alone_insert" AFTER INSERT ON "InProcessCheck" FOR EACH ROW WHEN (NEW."saidAlone") EXECUTE FUNCTION "factory_alone_said_mark"('inspectorUserId', 'inspectorWorkerId');
CREATE TRIGGER "InProcessCheck_said_alone_update" AFTER UPDATE ON "InProcessCheck" FOR EACH ROW WHEN (NEW."saidAlone" AND NOT (OLD."saidAlone")) EXECUTE FUNCTION "factory_alone_said_mark"('inspectorUserId', 'inspectorWorkerId');

-- ---- one person is one person: a login and a worker joined on the staff record are joined on the worker too ----
-- From now on whoever joins them there writes both (platform/auth/floor/workers joinRecordInCommand). The rows of before: the record names the login
-- and the worker names none. Nobody is taken apart, and no worker is joined whose record does not say it.
UPDATE "Worker" w SET "userId" = e."userId", "version" = w."version" + 1, "updatedAt" = now()
  FROM "Employee" e
 WHERE e."tenantId" = w."tenantId" AND e."id" = w."employeeId" AND w."userId" IS NULL AND e."userId" IS NOT NULL;
