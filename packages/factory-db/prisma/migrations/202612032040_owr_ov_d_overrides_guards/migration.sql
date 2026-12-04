-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-ov-d — flow D's business stops in the database become warnings passed with a reason (design/finish-audit-2026-12-03 BLOCKS D,
-- the plan build/notes/owr-ov-dmig-plan.md with the lead's decisions of 2026-12-04; the Owner 2026-12-04: "in manufacturing,
-- everything should be able to be overridden"). Built on the override kit (202612031600_platform_overrides_guards): a business check
-- asks "factory_override_allows"('<CODE>'), true only inside a transaction whose command passed that code with a reason
-- (apps/factory-api platform/overrides passChecks); always nested (IF <stop> THEN IF NOT … THEN RAISE), so it is asked only when the
-- stop applies, and every refusal keeps its words. Ten trigger functions redefined whole from their latest body (their triggers
-- unchanged):
--
--   factory_inspection_guard                         D8  INSPECTION_CHECKLIST_NOT_OK: a PASS over failed size or care labels,
--                                                        zips, hangtags or packaging, with the sign's own reason (QHS-013)
--   factory_quality_release_check                    D9  RELEASE_WITHOUT_PASSED_INSPECTION (OPEN or FAILED, never CANCELLED;
--                                                        always a second person: OVERRIDE); D11 RELEASE_OVER_CELL (overs)
--   factory_shipment_line_guard                      D22, D45 SHIP_UNRELEASED: a BATCH style's garments before their release
--   factory_shipment_line_quality_hold_check         D45 ELSEWHERE_HELD_GOODS: goods made elsewhere left over a hold
--   factory_shipment_quality_hold_check              D45 ELSEWHERE_HELD_GOODS
--   factory_shipment_guard                           D26 PACK_WITHOUT_WEIGHTS (our van, the customer's collection); D43 (second
--                                                        half) a collection part missing when the goods left is filled after,
--                                                        no code (a set part never changes)
--   factory_shipment_packing_check                   D27 PACK_MARKS_NOT_CURRENT
--   factory_parcel_guard                             D42 LABEL_VOID_AFTER_LEAVING (SHIPPED only, the four label columns to NULL)
--   factory_shipment_pod_check                       D49 POD_REPLACE
--   factory_shipment_warehouse_leg_delivered_check   D48 DELIVERED_AT_OUR_WAREHOUSE
--
-- Stays hard: a critical defect and the law's checklist items (Reg. 2016/425, Reg. 1007/2011), a CANCELLED inspection, the lot cap,
-- the makers and the four eyes (D4, D19), the certificate gate (D14), serial traceability (D12, Q31: a serial-tracked style ships
-- only RELEASED serials), what the cartons hold, a carrier shipment's weights, a parcel the carrier scanned, a Nexus shipment's
-- holds (D18), the DDT guards (D33-D38) and every money rule. D28 is kept hard (the lead, decision 5); D44 and D47 follow in their
-- own PR.

-- ---- factory_inspection_guard (from 202610319803_followups_quality_cutting_w2b2_guards) --------------------------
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
    PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", NEW."inspectorWorkerId", NEW."inspectorUserId", NEW."notMakerStatement", 'inspection', NEW."id");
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

-- ---- factory_quality_release_check (from 202610317901_quality_problems_w2b_guards) -------------------------------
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
  SELECT w."status"::text, w."styleId" INTO order_state, style_id
    FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') THEN
    RAISE EXCEPTION 'quality: work order % is %; its garments are released while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT i."status"::text AS status, i."lotSize", i."inspectorWorkerId", i."inspectorUserId", i."notMakerStatement", i."overrideReason" INTO inspection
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
    PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", inspection."inspectorWorkerId", inspection."inspectorUserId", inspection."notMakerStatement", 'inspection', NEW."inspectionId");
  END IF;
  PERFORM "factory_quality_check_not_maker"(NEW."tenantId", NEW."workOrderId", NEW."releasedByWorkerId", NEW."releasedById", true, 'release', NEW."id");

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
    IF same_person THEN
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
                          AND (cardinality(v."sizes") = 0 OR cell."size" = ANY (v."sizes"))
                          AND (cell."measurementProfileId" IS NULL OR v."allowsMadeToMeasure")) THEN
      RAISE EXCEPTION 'quality: no certificate named by release % covers style % in colourway % and size % (the certificate gate, A1 §2.5)', NEW."id", style_id, cell."colourwayId", cell."size"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_line_guard (from 202611190101_order_page_guards) -------------------------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shipment record;
  part_of uuid;
  cell record;
  line_order uuid;
  -- B-OP-005: the order a line of another order is of, and the shipment's first order (the shipment's company and party are
  -- read with its status).
  joining record;
  first_order record;
  released bigint;
  shipped bigint;
  serials bigint;
  -- owr-ov-d (BLOCKS D22, D45): the style's garment tracking (only a BATCH style's garments ship unreleased).
  tracking text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."shipmentId" <> OLD."shipmentId" THEN
      RAISE EXCEPTION 'shipping: shipment line % never moves to another shipment', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    part_of := NEW."shipmentId";
    SELECT sh."status"::text AS status, sh."salesOrderId", sh."companyId", sh."partyId" INTO shipment
      FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId" FOR SHARE;
  ELSE
    part_of := OLD."shipmentId";
    SELECT sh."status"::text AS status, sh."salesOrderId", sh."companyId", sh."partyId" INTO shipment
      FROM "Shipment" sh WHERE sh."tenantId" = OLD."tenantId" AND sh."id" = OLD."shipmentId" FOR SHARE;
  END IF;
  IF shipment.status IS NOT NULL AND shipment.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'shipping: shipment % is %; its lines change only while it is a DRAFT', part_of, shipment.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "GarmentSerial" g WHERE g."tenantId" = OLD."tenantId" AND g."shipmentLineId" = OLD."id") THEN
      RAISE EXCEPTION 'shipping: shipment line % holds serials; unpack them first', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW."quantity" < 1 THEN
    RAISE EXCEPTION 'shipping: shipment line % ships at least one garment', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT c."partyId", c."salesOrderLineId", c."size" INTO cell
    FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."siteId" = NEW."siteId" AND c."id" = NEW."workOrderSizeId";
  IF NOT FOUND THEN
    -- Outside this session's scope: the policies refuse the row.
    RETURN NEW;
  END IF;
  IF (cell."partyId", cell."salesOrderLineId", cell."size") IS DISTINCT FROM (NEW."partyId", NEW."salesOrderLineId", NEW."size") THEN
    RAISE EXCEPTION 'shipping: shipment line % ships its work order cell %: that cell''s party, sales order line and size', NEW."id", NEW."workOrderSizeId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user <> 'factory_floor_runtime' AND shipment.status IS NOT NULL THEN
    SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
    -- B-OP-005 (N6, lines-derived): a line of another order travels with the shipment's first order only while that order is
    -- open (CONFIRMED, IN_PRODUCTION, READY, PARTLY_SHIPPED), of the shipment's company, in the first order's currency and tax
    -- mode (the shipment is a DRAFT: checked above). Its customer is the shipment's: checked here too, beside the line's
    -- references, which carry the party.
    IF FOUND AND line_order <> shipment."salesOrderId" THEN
      SELECT o."companyId", o."partyId", o."status"::text AS status, o."currency", o."taxMode"::text AS tax_mode INTO joining
        FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = line_order;
      SELECT o."currency", o."taxMode"::text AS tax_mode INTO first_order
        FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = shipment."salesOrderId";
      IF (joining."companyId", joining."partyId") IS DISTINCT FROM (shipment."companyId", shipment."partyId")
         OR coalesce(joining.status, 'NONE') NOT IN ('CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED')
         OR (joining."currency", joining.tax_mode) IS DISTINCT FROM (first_order."currency", first_order.tax_mode) THEN
        RAISE EXCEPTION 'shipping: shipment line % ships sales order line %, of an order that cannot travel in shipment %: another order joins a DRAFT shipment only while it is open (CONFIRMED, IN_PRODUCTION, READY or PARTLY_SHIPPED), of the same customer and company, in the first order''s currency and tax mode', NEW."id", NEW."salesOrderLineId", NEW."shipmentId"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT count(*) INTO serials FROM "GarmentSerial" g WHERE g."tenantId" = NEW."tenantId" AND g."shipmentLineId" = NEW."id";
    IF serials > NEW."quantity" THEN
      RAISE EXCEPTION 'shipping: shipment line % holds % serial(s); it ships at least as many garments', NEW."id", serials
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- owr-ov-d (BLOCKS D22): only a write that puts MORE of the cell on shipments is capped (a line lowered, or put into a parcel,
  -- never grows the cell's garments on shipments: a line of unreleased garments is still lowered and packed).
  IF TG_OP = 'UPDATE' AND NEW."quantity" <= OLD."quantity" AND NEW."workOrderSizeId" = OLD."workOrderSizeId" THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ship-cell', NEW."tenantId", NEW."workOrderSizeId"), 0));
  SELECT (SELECT coalesce(sum(r."quantity"), 0) FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."workOrderSizeId" = NEW."workOrderSizeId")
       - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."workOrderSizeId" = NEW."workOrderSizeId")
    INTO released;
  SELECT coalesce(sum(l."quantity"), 0) INTO shipped
    FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
   WHERE l."tenantId" = NEW."tenantId" AND l."workOrderSizeId" = NEW."workOrderSizeId" AND l."id" <> NEW."id" AND sh."status" <> 'CANCELLED'
     AND NOT (sh."status" = 'RETURNED' AND sh."carrierReturnReceivedAt" IS NOT NULL);
  -- owr-ov-d (BLOCKS D22, D45): a BATCH style's garments ship before quality released them with a reason (SHIP_UNRELEASED;
  -- quality is told). A serial-tracked style ships only RELEASED serials (factory_garment_serial_carton_check, unchanged).
  IF shipped + NEW."quantity" > released THEN
    SELECT s."garmentTracking"::text INTO tracking
      FROM "WorkOrder" w JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
     WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId";
    IF coalesce(tracking, '') <> 'BATCH' THEN
      RAISE EXCEPTION 'shipping: only released garments ship (QHS-058): cell % has % released (less reversals) and % on other shipments; shipment line % of % is refused', NEW."workOrderSizeId", released, shipped, NEW."id", NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('SHIP_UNRELEASED') THEN
      RAISE EXCEPTION 'shipping: only released garments ship (QHS-058): cell % has % released (less reversals) and % on other shipments; shipment line % of % is refused', NEW."workOrderSizeId", released, shipped, NEW."id", NEW."quantity"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_line_quality_hold_check (from 202610306001_quality_plant_w2a_guards) -----------------------
CREATE OR REPLACE FUNCTION "factory_shipment_line_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  held uuid;
  -- owr-ov-d (BLOCKS D45): where the shipment was made.
  origin text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."quantity" <= OLD."quantity" AND (NEW."parcelId" IS NULL OR NEW."parcelId" IS NOT DISTINCT FROM OLD."parcelId") THEN
    -- Less, unpacked or unchanged: nothing more goes out.
    RETURN NEW;
  END IF;
  PERFORM "factory_quality_hold_wait"(NEW."tenantId", ARRAY[NEW."workOrderId", NEW."shipmentId", NEW."parcelId"]);
  held := coalesce("factory_quality_hold_of"(NEW."tenantId", 'WorkOrder', ARRAY[NEW."workOrderId"]),
                   "factory_quality_hold_of"(NEW."tenantId", 'Shipment', ARRAY[NEW."shipmentId"]),
                   "factory_quality_hold_of"(NEW."tenantId", 'Parcel', ARRAY[NEW."parcelId"]));
  -- owr-ov-d (BLOCKS D45): goods made elsewhere left already (a past fact): recorded over the hold with a reason
  -- (ELSEWHERE_HELD_GOODS), after the hold's wait above; the hold stays open. A Nexus shipment waits for the hold as before.
  IF held IS NOT NULL THEN
    SELECT sh."origin"::text INTO origin FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId";
    IF coalesce(origin, '') <> 'ELSEWHERE' THEN
      RAISE EXCEPTION 'quality: shipment line % packs goods on hold (hold %: its work order, shipment or parcel); packing waits until the hold is released (QHS-074)', NEW."id", held
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('ELSEWHERE_HELD_GOODS') THEN
      RAISE EXCEPTION 'quality: shipment line % packs goods on hold (hold %: its work order, shipment or parcel); packing waits until the hold is released (QHS-074)', NEW."id", held
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_quality_hold_check (from 202610306001_quality_plant_w2a_guards) ----------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parcels uuid[];
  orders uuid[];
  serials uuid[];
  held uuid;
BEGIN
  parcels := ARRAY(SELECT p."id" FROM "Parcel" p WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."id");
  orders := ARRAY(SELECT DISTINCT l."workOrderId" FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id");
  serials := ARRAY(SELECT g."id" FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l."tenantId" = g."tenantId" AND l."id" = g."shipmentLineId"
                    WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id");
  PERFORM "factory_quality_hold_wait"(NEW."tenantId", ARRAY[NEW."id"] || parcels || orders || serials);
  held := coalesce("factory_quality_hold_of"(NEW."tenantId", 'Shipment', ARRAY[NEW."id"]),
                   "factory_quality_hold_of"(NEW."tenantId", 'Parcel', parcels),
                   "factory_quality_hold_of"(NEW."tenantId", 'WorkOrder', orders),
                   "factory_quality_hold_of"(NEW."tenantId", 'GarmentSerial', serials));
  -- owr-ov-d (BLOCKS D45): a shipment made elsewhere left already: recorded SHIPPED over the hold with a reason
  -- (ELSEWHERE_HELD_GOODS), after the hold's wait above; the hold stays open.
  IF held IS NOT NULL THEN
    IF NEW."origin"::text <> 'ELSEWHERE' THEN
      RAISE EXCEPTION 'quality: shipment % holds goods on hold (hold %); it is neither % nor sent until the hold is released (QHS-074)', NEW."id", held,
        CASE WHEN NEW."status" = 'PACKED' THEN 'packed' ELSE 'shipped' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('ELSEWHERE_HELD_GOODS') THEN
      RAISE EXCEPTION 'quality: shipment % holds goods on hold (hold %); it is neither % nor sent until the hold is released (QHS-074)', NEW."id", held,
        CASE WHEN NEW."status" = 'PACKED' THEN 'packed' ELSE 'shipped' END
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_guard (from 202611190101_order_page_guards) ------------------------------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId', 'partyId'];
  -- W2a: what still changes once the goods left.
  after_leaving CONSTANT text[] := ARRAY['freightCharge', 'transportEvidence', 'transportEvidenceAt', 'transportEvidenceById', 'transportEvidenceNote',
    -- W2b: how the charge was decided, what the carrier charged us (its invoice comes later) and the mode of transport.
    'freightBasis', 'freightCost', 'freightCostCurrency', 'transportMode',
    -- W2b schema wave 23: the carrier's ETA (it moves while the goods travel).
    'expectedDeliveryAt',
    -- W2b-6 schema wave 48/57: the tracking number of a carrier booked by hand (it may come after the goods left) and the
    -- day's sheet it was handed over on (closed once the goods left).
    'manualTrackingNumber', 'manifestId',
    -- W2b-6 schema wave 51/57: the carrier's proof of delivery (it comes with the delivery, or after it).
    'podSignedBy', 'podAt', 'podFileId',
    -- B-OP-005 (N5): the tracking link typed for a carrier booked by hand (it may come after the goods left, with its number).
    'manualTrackingUrl'];
  order_state text;
  lines bigint;
  unpacked bigint;
  parcels bigint;
  unweighed bigint;
  unserialled bigint;
  -- owr-ov-d (BLOCKS D43, second half): the collection's parts still missing when the goods left.
  fills text[] := ARRAY[]::text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipping: shipment % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'shipping: shipment % starts as a DRAFT, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT o."status"::text INTO order_state FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."salesOrderId";
    IF FOUND AND order_state IN ('CANCELLED', 'CLOSED') THEN
      RAISE EXCEPTION 'shipping: sales order % is %; nothing more ships for it', NEW."salesOrderId", order_state
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): a shipment made elsewhere is recorded whole, never split from another shipment.
    IF NEW."origin" = 'ELSEWHERE' AND NEW."splitFromId" IS NOT NULL THEN
      RAISE EXCEPTION 'shipping: shipment % was made elsewhere; it is recorded whole, never split from another shipment', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."salesOrderId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."salesOrderId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'shipping: the company, order, number and creation of shipment % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): where it was made is set when it is made, never changed.
    IF NEW."origin" <> OLD."origin" THEN
      RAISE EXCEPTION 'shipping: where shipment % was made (%) never changes', OLD."id", OLD."origin"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): a shipment made elsewhere is recorded as it left (DRAFT → SHIPPED in one step), never packed in Nexus.
    IF NEW."origin" = 'ELSEWHERE' AND NEW."status" <> OLD."status" AND NEW."status" = 'PACKED' THEN
      RAISE EXCEPTION 'shipping: shipment % was made elsewhere; it is recorded as it left (DRAFT → SHIPPED), never packed in Nexus', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('PACKED', 'CANCELLED'))
                -- B-OP-005 (N5): a shipment made elsewhere leaves from DRAFT, in one step.
                OR (OLD."status" = 'DRAFT' AND NEW."status" = 'SHIPPED' AND NEW."origin" = 'ELSEWHERE')
                OR (OLD."status" = 'PACKED' AND NEW."status" IN ('DRAFT', 'SHIPPED', 'CANCELLED'))
                OR (OLD."status" = 'SHIPPED' AND NEW."status" IN ('DELIVERED', 'RETURNED'))) THEN
      RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-W2b-F1: the garments of a shipment the carrier brought back are received once, while it is RETURNED; that time
    -- never changes and never goes back to null.
    IF NEW."carrierReturnReceivedAt" IS DISTINCT FROM OLD."carrierReturnReceivedAt"
       AND NOT (OLD."status" = 'RETURNED' AND NEW."status" = 'RETURNED' AND OLD."carrierReturnReceivedAt" IS NULL) THEN
      RAISE EXCEPTION 'shipping: shipment %''s garments are received back once, after the carrier returned it (RETURNED); that time never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OP-005 (N5): the paper DDT a shipment made elsewhere left with is written while it is a DRAFT (with the move to
    -- SHIPPED at the latest), then fixed.
    IF OLD."status" <> 'DRAFT'
       AND (NEW."externalDdtNumber", NEW."externalDdtDate") IS DISTINCT FROM (OLD."externalDdtNumber", OLD."externalDdtDate") THEN
      RAISE EXCEPTION 'shipping: the paper DDT of shipment % is fixed once it left (or was cancelled)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'CANCELLED'
       AND (to_jsonb(NEW) - (kept || ARRAY['internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || ARRAY['internalNote', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; only its internal note changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-ov-d (BLOCKS D43, second half): "the signature follows" — a part of the customer's collection missing when the goods
    -- left (who collected, the plate, the signature) is filled once after they left; a part already set never changes.
    IF OLD."collectedByName" IS NULL THEN fills := fills || 'collectedByName'::text; END IF;
    IF OLD."vehiclePlate" IS NULL THEN fills := fills || 'vehiclePlate'::text; END IF;
    IF OLD."collectionSignatureFileId" IS NULL THEN fills := fills || 'collectionSignatureFileId'::text; END IF;
    -- W2a: after delivery (or the return) the freight charged and the transport evidence still change (LOG-105, LOG-090).
    IF OLD."status" IN ('DELIVERED', 'RETURNED')
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; only its internal note changes (and, W2a, the freight charged and its transport evidence)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SHIPPED'
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % left; only its delivery or return and its internal note change (and, W2a, the freight charged and its transport evidence)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - (kept || ARRAY['status', 'packedAt', 'version', 'updatedAt']))
            IS DISTINCT FROM
            (to_jsonb(OLD) - (kept || ARRAY['status', 'packedAt', 'version', 'updatedAt']))
            OR (NEW."status" <> OLD."status"
                AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" = 'PACKED') OR (OLD."status" = 'PACKED' AND NEW."status" = 'DRAFT')))) THEN
      RAISE EXCEPTION 'shipping: the floor packs and unpacks shipment % (DRAFT ⇄ PACKED), nothing else', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'DRAFT' AND NEW."status" = 'PACKED' THEN
      SELECT count(*), count(*) FILTER (WHERE l."parcelId" IS NULL) INTO lines, unpacked
        FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id";
      SELECT count(*), count(*) FILTER (WHERE p."grossWeightKg" IS NULL) INTO parcels, unweighed
        FROM "Parcel" p WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."id";
      IF lines = 0 OR unpacked > 0 OR parcels = 0 THEN
        RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
          USING ERRCODE = 'check_violation';
      END IF;
      -- owr-ov-d (BLOCKS D26): our van or the customer's collection is packed without every parcel weighed, with a reason
      -- (PACK_WITHOUT_WEIGHTS); a carrier's parcels are always weighed (its label needs them), and a DDT still needs them (D35).
      IF unweighed > 0 THEN
        IF coalesce(NEW."transportBy"::text, '') NOT IN ('SENDER', 'RECIPIENT') THEN
          RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
            USING ERRCODE = 'check_violation';
        END IF;
        IF NOT "factory_override_allows"('PACK_WITHOUT_WEIGHTS') THEN
          RAISE EXCEPTION 'shipping: shipment % is PACKED with its lines, each in a parcel, and its parcels, each weighed (% line(s), % not in a parcel; % parcel(s), % not weighed)', NEW."id", lines, unpacked, parcels, unweighed
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      SELECT count(*) INTO unserialled
        FROM "ShipmentLine" l
        JOIN "WorkOrder" w ON w."tenantId" = l."tenantId" AND w."id" = l."workOrderId"
        JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
       WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND s."garmentTracking" = 'SERIAL'
         AND l."quantity" <> (SELECT count(*) FROM "GarmentSerial" g WHERE g."tenantId" = l."tenantId" AND g."shipmentLineId" = l."id");
      IF unserialled > 0 THEN
        RAISE EXCEPTION 'shipping: shipment % has % line(s) of a serial-tracked style without a serial for each garment (Q31)', NEW."id", unserialled
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    -- B-OP-005 (N5): a shipment made elsewhere leaves as it is recorded: with the garments that left (at least one line; a
    -- serial-tracked line with a serial for each garment, Q31), packed when it left (packedAt = shippedAt), at most 60 days
    -- back and not in the future. No parcel or weight is asked: they travelled with the paper DDT.
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'SHIPPED' AND NEW."origin" = 'ELSEWHERE' THEN
      SELECT count(*) INTO lines FROM "ShipmentLine" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id";
      IF lines = 0 THEN
        RAISE EXCEPTION 'shipping: shipment % made elsewhere is recorded with the garments that left (it has no line)', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT count(*) INTO unserialled
        FROM "ShipmentLine" l
        JOIN "WorkOrder" w ON w."tenantId" = l."tenantId" AND w."id" = l."workOrderId"
        JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
       WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND s."garmentTracking" = 'SERIAL'
         AND l."quantity" <> (SELECT count(*) FROM "GarmentSerial" g WHERE g."tenantId" = l."tenantId" AND g."shipmentLineId" = l."id");
      IF unserialled > 0 THEN
        RAISE EXCEPTION 'shipping: shipment % has % line(s) of a serial-tracked style without a serial for each garment (Q31)', NEW."id", unserialled
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."shippedAt" IS NULL OR NEW."packedAt" IS DISTINCT FROM NEW."shippedAt"
         OR NOT "factory_recall_not_future"(NEW."shippedAt") OR NEW."shippedAt" < now() - interval '60 days' THEN
        RAISE EXCEPTION 'shipping: shipment % made elsewhere is recorded packed and shipped at the time it left (the same time), not in the future and at most 60 days back', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF btrim(NEW."number") = '' THEN
    RAISE EXCEPTION 'shipping: shipment % has a number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED') AND NEW."packedAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND NEW."packedAt" IS NOT NULL)
     OR (NEW."status" IN ('SHIPPED', 'DELIVERED', 'RETURNED')) <> (NEW."shippedAt" IS NOT NULL)
     OR (NEW."status" = 'DELIVERED') <> (NEW."deliveredAt" IS NOT NULL)
     OR (NEW."status" = 'RETURNED') <> (NEW."returnedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'shipping: shipment % is % with the wrong packing, shipping, delivery or return time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-OP-005 (N5; R-10, R-23): the paper DDT of a shipment made elsewhere, as printed: number and date, both or neither, only
  -- on an ELSEWHERE shipment; the number 1 to 40 characters on one line with no space at either end; dated on or before
  -- the day the goods left (Europe/Rome). One paper DDT per customer: the unique Shipment_external_ddt_key.
  IF (NEW."externalDdtNumber" IS NULL) <> (NEW."externalDdtDate" IS NULL)
     OR (NEW."externalDdtNumber" IS NOT NULL AND NEW."origin" <> 'ELSEWHERE') THEN
    RAISE EXCEPTION 'shipping: shipment % names the paper DDT it left with, number and date (both or neither), only when it was made elsewhere', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."externalDdtNumber", 40, false) OR NEW."externalDdtNumber" <> btrim(NEW."externalDdtNumber") THEN
    RAISE EXCEPTION 'shipping: the paper DDT number of shipment % is 1 to 40 characters on one line, as printed (no space at either end)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."externalDdtDate" IS NOT NULL AND NEW."shippedAt" IS NOT NULL AND NEW."externalDdtDate" > "factory_money_rome_day"(NEW."shippedAt") THEN
    RAISE EXCEPTION 'shipping: the paper DDT of shipment % is dated on or before the day the goods left', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."carrierReturnReceivedAt" IS NOT NULL AND NEW."status" <> 'RETURNED' THEN
    RAISE EXCEPTION 'shipping: shipment % is %; its garments are received back only once the carrier returned it (RETURNED)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL)
     OR (NEW."status" = 'CANCELLED') <> (btrim(coalesce(NEW."cancelReason", '')) <> '') THEN
    RAISE EXCEPTION 'shipping: shipment % is % with the wrong cancellation (a cancelled shipment has its time and reason)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2a: the freight charged from 0 (LOG-105); transport evidence only once the goods left, COMPLETE exactly with when and
  -- who checked it (LOG-090; art. 41 DL 331/93).
  IF coalesce(NEW."freightCharge", 0) < 0 THEN
    RAISE EXCEPTION 'shipping: the freight charged for shipment % is 0 or more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- W2b (B-W2a-48): the freight basis only with a freight charge; the freight cost from 0 with its ISO 4217 currency
  -- (both or neither).
  IF NEW."freightBasis" IS NOT NULL AND NEW."freightCharge" IS NULL THEN
    RAISE EXCEPTION 'shipping: shipment % says how its freight charge was decided only when it has one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(NEW."freightCost", 0) < 0 OR (NEW."freightCost" IS NULL) <> (NEW."freightCostCurrency" IS NULL)
     OR coalesce(NEW."freightCostCurrency", 'EUR') !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'shipping: the freight cost of shipment % is 0 or more, with its ISO 4217 currency (both or neither)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."transportEvidence" <> 'NOT_NEEDED' AND NEW."status" NOT IN ('SHIPPED', 'DELIVERED', 'RETURNED'))
     OR (NEW."transportEvidence" = 'COMPLETE') <> (NEW."transportEvidenceAt" IS NOT NULL)
     OR (NEW."transportEvidence" = 'COMPLETE') <> (NEW."transportEvidenceById" IS NOT NULL) THEN
    RAISE EXCEPTION 'shipping: shipment % is % with transport evidence %: evidence is kept once the goods left, and COMPLETE exactly with when and who checked it', NEW."id", NEW."status", NEW."transportEvidence"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_packing_check (from 202611220201_order_shipments_guards) -----------------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_packing_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent record;
  short_lines bigint;
  loose_serials bigint;
  crowded bigint;
  stray bigint;
  cartons bigint;
  numbered bigint;
  numbers bigint;
  miscounted bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW."splitFromId" IS NULL) <> (NEW."splitReason" IS NULL) OR coalesce(NEW."splitReason", 'X') !~ '^[^[:space:][:cntrl:]]{1,40}$' THEN
      RAISE EXCEPTION 'packing: shipment % names the shipment it was split from and why (a code of 1 to 40 characters without spaces), both or neither', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."splitFromId" IS NOT NULL THEN
      IF NEW."splitFromId" = NEW."id" THEN
        RAISE EXCEPTION 'packing: shipment % is not split from itself', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT sh."salesOrderId", sh."status"::text AS status INTO parent
        FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."splitFromId" FOR SHARE;
      IF FOUND THEN
        -- B-OS-021 (X1-B1): the child ships the parent's first order, or the order of a line the parent carries at that moment
        -- (the child is made before the parent's lines shrink); the deferred Shipment_split_first_order checks it carries one.
        IF parent."salesOrderId" <> NEW."salesOrderId"
           AND NOT EXISTS (SELECT 1 FROM "ShipmentLine" l
                             JOIN "SalesOrderLine" o ON o."tenantId" = l."tenantId" AND o."id" = l."salesOrderLineId"
                            WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."splitFromId" AND o."orderId" = NEW."salesOrderId") THEN
        -- end B-OS-021
          RAISE EXCEPTION 'packing: shipment % is split from shipment %, which ships another sales order', NEW."id", NEW."splitFromId"
            USING ERRCODE = 'check_violation';
        END IF;
        IF parent.status NOT IN ('DRAFT', 'PACKED') THEN
          RAISE EXCEPTION 'packing: shipment % is split from shipment %, which is %; only a shipment that has not left is split', NEW."id", NEW."splitFromId", parent.status
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    RETURN NULL;
  END IF;

  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF (NEW."splitFromId", NEW."splitReason") IS DISTINCT FROM (OLD."splitFromId", OLD."splitReason") THEN
    RAISE EXCEPTION 'packing: the shipment % was split from, and why, never change', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> OLD."status" AND NEW."status" IN ('PACKED', 'SHIPPED') THEN
    PERFORM "factory_packing_refuse_held"(NEW."tenantId", NEW."id",
      CASE WHEN NEW."status" = 'PACKED' THEN 'it is not packed until the hold is released' ELSE 'it is not sent until the hold is released' END);
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'PACKED' THEN
    -- Every line with carton contents is counted exactly.
    SELECT count(*) INTO short_lines
      FROM "ShipmentLine" l
      JOIN (SELECT c."shipmentLineId", sum(c."quantity") AS packed FROM "ParcelLine" c
             WHERE c."tenantId" = NEW."tenantId" AND c."shipmentId" = NEW."id" GROUP BY c."shipmentLineId") c ON c."shipmentLineId" = l."id"
     WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND c.packed <> l."quantity";
    IF short_lines > 0 THEN
      RAISE EXCEPTION 'packing: shipment % is PACKED with the contents of its cartons adding up to each line they hold (% line(s) do not)', NEW."id", short_lines
        USING ERRCODE = 'check_violation';
    END IF;
    -- Each serial of a line with contents lies in a carton that holds that line, no more of them than the contents say; a
    -- packed serial of a line without contents lies in the line's own parcel.
    SELECT count(*) FILTER (WHERE g."parcelId" IS NULL AND EXISTS (SELECT 1 FROM "ParcelLine" c WHERE c."tenantId" = l."tenantId" AND c."shipmentLineId" = l."id")),
           count(*) FILTER (WHERE g."parcelId" IS NOT NULL AND g."parcelId" IS DISTINCT FROM l."parcelId"
                                  AND NOT EXISTS (SELECT 1 FROM "ParcelLine" c WHERE c."tenantId" = l."tenantId" AND c."shipmentLineId" = l."id"))
      INTO loose_serials, stray
      FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l."tenantId" = g."tenantId" AND l."id" = g."shipmentLineId"
     WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id";
    SELECT count(*) INTO crowded
      FROM (SELECT g."shipmentLineId", g."parcelId", count(*) AS n
              FROM "GarmentSerial" g JOIN "ShipmentLine" l ON l."tenantId" = g."tenantId" AND l."id" = g."shipmentLineId"
             WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND g."parcelId" IS NOT NULL
               AND EXISTS (SELECT 1 FROM "ParcelLine" c WHERE c."tenantId" = l."tenantId" AND c."shipmentLineId" = l."id")
             GROUP BY g."shipmentLineId", g."parcelId") packed
     WHERE packed.n > coalesce((SELECT sum(c."quantity") FROM "ParcelLine" c
                                 WHERE c."tenantId" = NEW."tenantId" AND c."shipmentLineId" = packed."shipmentLineId" AND c."parcelId" = packed."parcelId"), 0);
    IF loose_serials > 0 OR crowded > 0 OR stray > 0 THEN
      RAISE EXCEPTION 'packing: shipment % is PACKED with each serial in a carton that holds its line (% serial(s) of a line with carton contents in no carton, % carton(s) holding more serials of a line than its contents, % serial(s) outside their line''s parcel)', NEW."id", loose_serials, crowded, stray
        USING ERRCODE = 'check_violation';
    END IF;
    -- The numbered cartons: each a different n, of N = the shipment's cartons.
    SELECT count(*), count(p."cartonNumber"), count(DISTINCT p."cartonNumber") INTO cartons, numbered, numbers
      FROM "Parcel" p WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."id";
    SELECT count(*) INTO miscounted FROM "Parcel" p
     WHERE p."tenantId" = NEW."tenantId" AND p."shipmentId" = NEW."id" AND p."cartonCount" IS NOT NULL AND p."cartonCount" <> cartons;
    -- owr-ov-d (BLOCKS D27): "Pack anyway, the customer needs no marks" — marks not current, with a reason
    -- (PACK_MARKS_NOT_CURRENT). What the cartons hold (above) stays hard.
    IF numbers <> numbered OR miscounted > 0 THEN
      IF NOT "factory_override_allows"('PACK_MARKS_NOT_CURRENT') THEN
        RAISE EXCEPTION 'packing: shipment % is PACKED with its numbered cartons each a different n, of N = its % carton(s) (reprint the marks)', NEW."id", cartons
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- factory_parcel_guard (from 202611220201_order_shipments_guards) ---------------------------------------------
CREATE OR REPLACE FUNCTION "factory_parcel_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
  part_of uuid;
  -- B-OS-020: what still changes of a parcel once its goods left (its typed tracking number and link).
  typed CONSTANT text[] := ARRAY['manualTrackingNumber', 'manualTrackingUrl', 'version', 'updatedAt'];
  -- owr-ov-d (BLOCKS D42): a carrier label's columns, voided together after the goods left.
  label_columns CONSTANT text[] := ARRAY['trackingNumber', 'carrierParcelId', 'trackingUrl', 'labelledAt'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."id" <> OLD."id" OR NEW."shipmentId" <> OLD."shipmentId" THEN
      RAISE EXCEPTION 'shipping: parcel % never moves to another shipment', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-OS-020 (X2-B3): the floor packs (cartons, weights, sizes); a carrier label's columns are written by the office alone.
    IF current_user = 'factory_floor_runtime'
       AND (NEW."trackingNumber", NEW."carrierParcelId", NEW."trackingUrl", NEW."labelledAt")
           IS DISTINCT FROM (OLD."trackingNumber", OLD."carrierParcelId", OLD."trackingUrl", OLD."labelledAt") THEN
      RAISE EXCEPTION 'shipping: the carrier label of parcel % is written by the office; the floor packs it', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- end B-OS-020
  END IF;
  IF TG_OP = 'INSERT' THEN
    part_of := NEW."shipmentId";
    SELECT sh."status"::text INTO state FROM "Shipment" sh WHERE sh."tenantId" = NEW."tenantId" AND sh."id" = NEW."shipmentId" FOR SHARE;
  ELSE
    part_of := OLD."shipmentId";
    SELECT sh."status"::text INTO state FROM "Shipment" sh WHERE sh."tenantId" = OLD."tenantId" AND sh."id" = OLD."shipmentId" FOR SHARE;
  END IF;
  IF state IS NOT NULL AND (state <> 'DRAFT' AND (TG_OP <> 'UPDATE' OR state <> 'PACKED'))
     -- B-OS-020 (Owner D4): once the goods left (SHIPPED, DELIVERED, RETURNED), its typed tracking number and link still change,
     -- nothing else; a CANCELLED shipment's parcels never change.
     AND NOT (TG_OP = 'UPDATE' AND state IN ('SHIPPED', 'DELIVERED', 'RETURNED')
              AND (to_jsonb(NEW) - typed) IS NOT DISTINCT FROM (to_jsonb(OLD) - typed)) THEN
    -- owr-ov-d (BLOCKS D42): "Void the label after leaving" — a SHIPPED parcel's carrier label, its four columns to NULL together
    -- and nothing else, with a reason (LABEL_VOID_AFTER_LEAVING); the API asks it only while no carrier scan names the parcel.
    IF NOT (TG_OP = 'UPDATE' AND state = 'SHIPPED'
            AND NEW."trackingNumber" IS NULL AND NEW."carrierParcelId" IS NULL AND NEW."trackingUrl" IS NULL AND NEW."labelledAt" IS NULL
            AND (to_jsonb(NEW) - (typed || label_columns)) IS NOT DISTINCT FROM (to_jsonb(OLD) - (typed || label_columns))) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; its parcels are added and removed while it is a DRAFT, and change until it leaves', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT "factory_override_allows"('LABEL_VOID_AFTER_LEAVING') THEN
      RAISE EXCEPTION 'shipping: shipment % is %; its parcels are added and removed while it is a DRAFT, and change until it leaves', part_of, state
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "ShipmentLine" l WHERE l."tenantId" = OLD."tenantId" AND l."parcelId" = OLD."id") THEN
      RAISE EXCEPTION 'shipping: parcel % holds shipment lines; move them first', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."seq" < 1 OR NEW."grossWeightKg" <= 0 OR NEW."lengthCm" <= 0 OR NEW."widthCm" <= 0 OR NEW."heightCm" <= 0 THEN
    RAISE EXCEPTION 'shipping: parcel % has a place from 1, and a weight and sizes above 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_pod_check (from 202611140703_delivery_customs_w2b_guards) ----------------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_pod_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  file record;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."podSignedBy", NEW."podAt", NEW."podFileId", NEW."status") IS NOT DISTINCT FROM (OLD."podSignedBy", OLD."podAt", OLD."podFileId", OLD."status") THEN
    RETURN NULL;
  END IF;
  IF (NEW."podSignedBy" IS NOT NULL OR NEW."podAt" IS NOT NULL OR NEW."podFileId" IS NOT NULL) AND NEW."status" <> 'DELIVERED' THEN
    RAISE EXCEPTION 'delivery: shipment % is %; the carrier''s proof of delivery is kept on a DELIVERED shipment only', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE'
     AND ((OLD."podSignedBy" IS NOT NULL AND NEW."podSignedBy" IS DISTINCT FROM OLD."podSignedBy")
          OR (OLD."podAt" IS NOT NULL AND NEW."podAt" IS DISTINCT FROM OLD."podAt")
          OR (OLD."podFileId" IS NOT NULL AND NEW."podFileId" IS DISTINCT FROM OLD."podFileId")) THEN
    -- owr-ov-d (BLOCKS D49): a part already set is replaced with a reason (POD_REPLACE); the old value stays in the audit's before,
    -- the old file on the shipment.
    IF NOT "factory_override_allows"('POD_REPLACE') THEN
      RAISE EXCEPTION 'delivery: who signed for shipment %, when and the image are each set once', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT "factory_recall_words_ok"(NEW."podSignedBy", 200, false) THEN
    RAISE EXCEPTION 'delivery: who signed for shipment % is 1 to 200 characters on one line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."podAt" IS NOT NULL AND (NOT "factory_recall_not_future"(NEW."podAt") OR NEW."podAt" < NEW."shippedAt") THEN
    RAISE EXCEPTION 'delivery: shipment % was signed for after it left, not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- owr-ov-d (BLOCKS D49): a replaced image is a file of the shipment too.
  IF NEW."podFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."podFileId" IS DISTINCT FROM OLD."podFileId") THEN
    SELECT f."recordType", f."recordId", f."companyId" INTO file FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."podFileId";
    IF FOUND AND (file."recordType", file."recordId", file."companyId") IS DISTINCT FROM ('Shipment'::text, NEW."id", NEW."companyId") THEN
      RAISE EXCEPTION 'delivery: the proof of delivery of shipment % is a file of the shipment and its company', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- ---- factory_shipment_warehouse_leg_delivered_check (from 202611280101_order_workflow_guards) --------------------
CREATE OR REPLACE FUNCTION "factory_shipment_warehouse_leg_delivered_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- owr-ov-d (BLOCKS D48): "the customer collects there" — DELIVERED at our warehouse before Send on, with a reason
  -- (DELIVERED_AT_OUR_WAREHOUSE); the leg stays unforwarded.
  IF EXISTS (SELECT 1 FROM "ShipmentWarehouseLeg" l WHERE l."tenantId" = NEW."tenantId" AND l."shipmentId" = NEW."id" AND l."forwardedAt" IS NULL) THEN
    IF NOT "factory_override_allows"('DELIVERED_AT_OUR_WAREHOUSE') THEN
      RAISE EXCEPTION 'shipping: shipment % goes through our warehouse; it is DELIVERED only after the warehouse sent it on', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
