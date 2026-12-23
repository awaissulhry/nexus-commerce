-- Written by hand (Prisma does not model functions). ADDITIVE: no data changes. It redefines the whole function of
-- 202612231105_substitute_back_guards; when the migrations are renumbered, keep this file as it is, after every other that redefines it.
--
-- An approved substitute may be given in parts. Until now the first give ended its approval, whatever its quantity: the rest could never be
-- given on that yes, and the work order counted all of it as given.
--
--   APPROVED             may name the moves that gave a part of it; more are added, and a reversed one leaves.
--   APPROVED -> ISSUED   when all of it is given, or when nobody needs the rest.
--   ISSUED -> APPROVED   once a move of it is reversed (that much is asked again), or once all of it went back to stock unused.
--   WITHDRAWN            only while nothing of it was given. The yes and what was asked never change.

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
  IF NEW."decidedById" IS NOT NULL AND (NEW."decidedById" = NEW."requestedById" OR NEW."decidedById" = NEW."createdById") THEN
    RAISE EXCEPTION 'warehouse: % asked for substitution %; nobody decides their own request', NEW."decidedById", NEW."id"
      USING ERRCODE = 'check_violation';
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
    IF FOUND AND asker_user = NEW."decidedById" THEN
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
