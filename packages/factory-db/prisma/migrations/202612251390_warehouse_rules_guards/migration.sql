-- A transfer between two plants (the whole of its two rules; 202611011003 before, and the line's rule also 202612250201: a customer's lot of a
-- thing we keep without lots travels as a lot; that line of it stands here word for word):
--   the paper first   the office makes the DDT, with its number, while the transfer is a DRAFT ("preparedAt"). From then on its lines and its
--                     paper never change; it leaves (SHIPPED) with that paper, or it is cancelled and the number stays on it.
--   a press back      SHIPPED goes back to DRAFT only when its paper was made before, and once every move of it is reversed; RECEIVED and
--                     PARTLY_RECEIVED go back by what the reversed moves say; never once the office wrote a difference. What arrived on a line
--                     goes down only to what its moves say.
-- Everything else is as it was. A floor session still writes no move of a transfer.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION "factory_transfer_order_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moved boolean := false;
  went_back boolean := false;
  arrived numeric;
  place record;
  series_kind text;
  series_company uuid;
  file_type text;
  file_record uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."shippedAt" IS NOT NULL OR NEW."shippedById" IS NOT NULL OR NEW."receivedAt" IS NOT NULL
       OR NEW."receivedById" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL OR NEW."cancelReason" IS NOT NULL
       OR NEW."preparedAt" IS NOT NULL OR NEW."preparedById" IS NOT NULL THEN
      RAISE EXCEPTION 'warehouse: transfer % is drafted first (DRAFT, not shipped, received or cancelled)', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    moved := NEW."status" <> OLD."status";
    IF (NEW."companyId", NEW."fromSiteId", NEW."toCompanyId", NEW."toSiteId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."companyId", OLD."fromSiteId", OLD."toCompanyId", OLD."toSiteId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'warehouse: the companies, sites and creation of transfer % never change', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    -- A press taken back: it is where it was before it. Its stock moves are reversed first, in the same command.
    went_back := (OLD."status" = 'SHIPPED' AND NEW."status" = 'DRAFT' AND OLD."preparedAt" IS NOT NULL)
                 OR (OLD."status" = 'PARTLY_RECEIVED' AND NEW."status" = 'SHIPPED')
                 OR (OLD."status" = 'RECEIVED' AND NEW."status" IN ('SHIPPED', 'PARTLY_RECEIVED'));
    IF moved AND NOT went_back
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('SHIPPED', 'CANCELLED'))
                      OR (OLD."status" = 'SHIPPED' AND NEW."status" IN ('PARTLY_RECEIVED', 'RECEIVED'))
                      OR (OLD."status" = 'PARTLY_RECEIVED' AND NEW."status" = 'RECEIVED')) THEN
      RAISE EXCEPTION 'warehouse: transfer % moves DRAFT → SHIPPED | CANCELLED, SHIPPED → PARTLY_RECEIVED | RECEIVED, PARTLY_RECEIVED → RECEIVED or back by one press taken back (not % → %)', OLD."number", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('RECEIVED', 'CANCELLED')
       AND (to_jsonb(NEW) - (ARRAY['note', 'version', 'updatedAt'] || CASE WHEN went_back THEN ARRAY['status', 'receivedAt', 'receivedById'] ELSE ARRAY[]::text[] END))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (ARRAY['note', 'version', 'updatedAt'] || CASE WHEN went_back THEN ARRAY['status', 'receivedAt', 'receivedById'] ELSE ARRAY[]::text[] END)) THEN
      RAISE EXCEPTION 'warehouse: transfer % is % and never changes (only the note)', OLD."number", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF went_back AND EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id"
                               AND (l."differenceReasonCode" IS NOT NULL OR l."resolvedAt" IS NOT NULL)) THEN
      RAISE EXCEPTION 'warehouse: transfer % has a difference that the office wrote; nothing of it goes back', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF went_back AND NEW."status" = 'DRAFT'
       AND EXISTS (SELECT 1 FROM "StockMove" m JOIN "TransferLine" l ON l."tenantId" = m."tenantId" AND l."id" = m."transferLineId"
                    WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id" AND m."reversalOfId" IS NULL
                      AND NOT EXISTS (SELECT 1 FROM "StockMove" b WHERE b."tenantId" = m."tenantId" AND b."reversalOfId" = m."id")) THEN
      RAISE EXCEPTION 'warehouse: transfer % did not leave after all once every move of it is reversed', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF went_back AND OLD."status" <> 'SHIPPED' THEN
      SELECT coalesce(sum(CASE WHEN m."reversalOfId" IS NULL THEN m."baseQuantity" ELSE -m."baseQuantity" END), 0) INTO arrived
        FROM "StockMove" m JOIN "TransferLine" l ON l."tenantId" = m."tenantId" AND l."id" = m."transferLineId"
       WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id" AND m."reason" = 'TRANSFER_IN';
      IF (NEW."status" = 'SHIPPED') <> (arrived = 0)
         -- Still written on its lines, taken out of the stock already: only then is there something that goes back.
         OR arrived >= (SELECT coalesce(sum(l."receivedQuantity"), 0) FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id") THEN
        RAISE EXCEPTION 'warehouse: transfer % is on its way again, or partly, only by what its reversed moves took out (% is here)', OLD."number", arrived
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- The paper, once made, never changes: a wrong one is cancelled with its transfer, and its number stays on it.
    IF OLD."preparedAt" IS NOT NULL
       AND (NEW."preparedAt", NEW."preparedById", NEW."fromLocationId", NEW."transitLocationId", NEW."ddtNumberSeriesId", NEW."ddtNumber", NEW."ddtDate",
            NEW."ddtReason", NEW."ddtReasonText", NEW."transportBy", NEW."carrier", NEW."packages", NEW."grossWeightKg", NEW."appearance")
           IS DISTINCT FROM
           (OLD."preparedAt", OLD."preparedById", OLD."fromLocationId", OLD."transitLocationId", OLD."ddtNumberSeriesId", OLD."ddtNumber", OLD."ddtDate",
            OLD."ddtReason", OLD."ddtReasonText", OLD."transportBy", OLD."carrier", OLD."packages", OLD."grossWeightKg", OLD."appearance") THEN
      RAISE EXCEPTION 'warehouse: the paper of transfer % is made: it never changes', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."preparedAt" IS NULL AND NEW."preparedAt" IS NOT NULL
       AND (NEW."status" <> 'DRAFT' OR OLD."status" <> 'DRAFT'
            OR NOT EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id")) THEN
      RAISE EXCEPTION 'warehouse: the paper of transfer % is made before it leaves, once it has a line', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' AND NOT (went_back AND NEW."status" = 'DRAFT')
       AND (NEW."fromLocationId", NEW."transitLocationId", NEW."shipOn", NEW."shippedAt", NEW."shippedById", NEW."ddtNumberSeriesId",
            NEW."ddtNumber", NEW."ddtDate", NEW."ddtReason", NEW."ddtReasonText", NEW."transportBy", NEW."carrier", NEW."packages",
            NEW."grossWeightKg", NEW."appearance")
           IS DISTINCT FROM
           (OLD."fromLocationId", OLD."transitLocationId", OLD."shipOn", OLD."shippedAt", OLD."shippedById", OLD."ddtNumberSeriesId",
            OLD."ddtNumber", OLD."ddtDate", OLD."ddtReason", OLD."ddtReasonText", OLD."transportBy", OLD."carrier", OLD."packages",
            OLD."grossWeightKg", OLD."appearance") THEN
      RAISE EXCEPTION 'warehouse: transfer % left: where it was sent from, its transit place, the ship and its DDT never change', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."ddtFileId" IS NOT NULL AND NEW."ddtFileId" IS DISTINCT FROM OLD."ddtFileId" THEN
      RAISE EXCEPTION 'warehouse: the DDT''s PDF of transfer % is named once', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."toSiteId" = NEW."fromSiteId" THEN
    RAISE EXCEPTION 'warehouse: transfer % goes to another site', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('SHIPPED', 'PARTLY_RECEIVED', 'RECEIVED')) <> (NEW."shippedAt" IS NOT NULL)
     OR (NEW."shippedAt" IS NULL) <> (NEW."shippedById" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: transfer % is shipped (when, by whom) exactly from SHIPPED on', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."preparedAt" IS NULL) <> (NEW."preparedById" IS NULL) OR NEW."shippedAt" < NEW."preparedAt" THEN
    RAISE EXCEPTION 'warehouse: the paper of transfer % is made by somebody, before it leaves', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."shippedAt" IS NOT NULL OR NEW."preparedAt" IS NOT NULL)
     AND (NEW."ddtNumberSeriesId" IS NULL OR NEW."ddtNumber" IS NULL OR btrim(NEW."ddtNumber") = '' OR NEW."ddtDate" IS NULL
          OR NEW."transportBy" IS NULL OR NEW."packages" IS NULL OR NEW."packages" < 1 OR NEW."grossWeightKg" IS NULL
          OR NEW."grossWeightKg" <= 0 OR NEW."appearance" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: transfer % travels with its DDT (DPR 472/1996): a DDT series, the number, the date, the reason, who carries it, packages from 1, a gross weight above 0 and the goods'' appearance', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."shippedAt" IS NULL AND NEW."preparedAt" IS NULL
     AND (NEW."ddtNumberSeriesId" IS NOT NULL OR NEW."ddtNumber" IS NOT NULL OR NEW."ddtDate" IS NOT NULL OR NEW."transportBy" IS NOT NULL
          OR NEW."carrier" IS NOT NULL OR NEW."packages" IS NOT NULL OR NEW."grossWeightKg" IS NOT NULL OR NEW."appearance" IS NOT NULL
          OR NEW."ddtFileId" IS NOT NULL) THEN
    RAISE EXCEPTION 'warehouse: transfer % gets its DDT when its paper is made or when it is shipped, not before', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."ddtReason" = 'OTHER' AND NEW."ddtReasonText" IS NULL) OR NOT "factory_recall_words_ok"(NEW."ddtReasonText", 200, false)
     OR NOT "factory_recall_words_ok"(NEW."appearance", 200, false) THEN
    RAISE EXCEPTION 'warehouse: the DDT of transfer % says its reason in words when it is OTHER (up to 200 characters) and the goods'' appearance (up to 200)', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."transportBy" = 'CARRIER'
      AND (NEW."carrier" IS NULL OR jsonb_typeof(NEW."carrier") <> 'object' OR btrim(coalesce(NEW."carrier" ->> 'name', '')) = ''))
     OR (NEW."carrier" IS NOT NULL AND jsonb_typeof(NEW."carrier") <> 'object') THEN
    RAISE EXCEPTION 'warehouse: the DDT of transfer % names its carrier { "name", "address"?, "vatNumber"? } when a carrier carries the goods', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'RECEIVED') <> (NEW."receivedAt" IS NOT NULL) OR (NEW."receivedAt" IS NULL) <> (NEW."receivedById" IS NULL)
     OR NEW."receivedAt" < NEW."shippedAt" THEN
    RAISE EXCEPTION 'warehouse: transfer % is received (when, by whom, not before it left) exactly when RECEIVED', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."cancelledAt" IS NULL) <> (NEW."cancelReason" IS NULL)
     OR NOT "factory_recall_words_ok"(NEW."cancelReason", 500, true) THEN
    RAISE EXCEPTION 'warehouse: transfer % is cancelled with when and why (1 to 500 characters) exactly when CANCELLED', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."expectedOn" < NEW."shipOn" OR (NEW."trackingUrl" IS NOT NULL AND (NEW."trackingUrl" !~ '^https://\S+$' OR length(NEW."trackingUrl") > 500))
     OR NOT "factory_recall_words_ok"(NEW."trackingRef", 100, false) OR NOT "factory_recall_words_ok"(NEW."note", 2000, true) THEN
    RAISE EXCEPTION 'warehouse: transfer % is expected not before it leaves; its tracking is a reference up to 100 characters and an https page; its note up to 2000', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."shippedAt" IS DISTINCT FROM OLD."shippedAt" OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt" OR NEW."preparedAt" IS DISTINCT FROM OLD."preparedAt")
     AND NOT ("factory_recall_not_future"(NEW."preparedAt") AND "factory_recall_not_future"(NEW."shippedAt") AND "factory_recall_not_future"(NEW."receivedAt")) THEN
    RAISE EXCEPTION 'warehouse: transfer % records its ship and receipt at times not in the future', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (when set or changed; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' OR NEW."transitLocationId" IS DISTINCT FROM OLD."transitLocationId" THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."fromSiteId" AND l."id" = NEW."transitLocationId";
    IF FOUND AND (place.kind <> 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: the goods of transfer % lie on a TRANSIT location of the sending site, not archived', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."fromLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fromLocationId" IS DISTINCT FROM OLD."fromLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."fromSiteId" AND l."id" = NEW."fromLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: transfer % is picked from a place of the sending site that is not archived and not a transit place', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLocationId" IS DISTINCT FROM OLD."toLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."toSiteId" AND l."id" = NEW."toLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: transfer % is put into a place of the receiving site that is not archived and not a transit place', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."ddtNumberSeriesId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."ddtNumberSeriesId" IS DISTINCT FROM OLD."ddtNumberSeriesId") THEN
    SELECT s."kind"::text INTO series_kind FROM "NumberSeries" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."ddtNumberSeriesId";
    IF FOUND AND series_kind <> 'DDT' THEN
      RAISE EXCEPTION 'warehouse: the DDT of transfer % is numbered from a DDT series of its company, not a % series', NEW."number", series_kind
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."ddtFileId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."ddtFileId" IS DISTINCT FROM OLD."ddtFileId") THEN
    SELECT f."recordType", f."recordId" INTO file_type, file_record FROM "StoredFile" f WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."ddtFileId";
    IF FOUND AND (file_type IS DISTINCT FROM 'TransferOrder' OR file_record IS DISTINCT FROM NEW."id") THEN
      RAISE EXCEPTION 'warehouse: the DDT''s PDF of transfer % is a file of the transfer', NEW."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Its moves read its lines (written first, in the same command).
  IF moved AND NOT went_back AND NEW."status" = 'SHIPPED'
     AND (NOT EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id" AND l."shippedQuantity" > 0)
          OR EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id" AND l."shippedQuantity" IS NULL)) THEN
    RAISE EXCEPTION 'warehouse: transfer % ships once every line says what left, and something did', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF moved AND NOT went_back AND NEW."status" = 'PARTLY_RECEIVED'
     AND NOT EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id" AND l."receivedQuantity" > 0) THEN
    RAISE EXCEPTION 'warehouse: transfer % is PARTLY_RECEIVED once something of it arrived', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF moved AND NEW."status" = 'RECEIVED'
     AND EXISTS (SELECT 1 FROM "TransferLine" l WHERE l."tenantId" = NEW."tenantId" AND l."transferId" = NEW."id"
                   AND l."receivedQuantity" < coalesce(l."shippedQuantity", 0) AND l."differenceReasonCode" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: transfer % is RECEIVED once every line arrived in full or says why it did not (its difference''s reason)', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_transfer_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  receiving CONSTANT text[] := ARRAY['receivedQuantity', 'toLocationId', 'toLotId', 'toHideId', 'toRollId'];
  difference CONSTANT text[] := ARRAY['differenceReasonCode', 'differenceNote', 'differenceResolution', 'resolvedAt', 'resolvedById'];
  state text;
  found_transfer boolean;
  paper boolean;
  arrived numeric;
  tracking text;
  lot_colour uuid;
  roll_lot uuid;
  place record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT t."status"::text, t."preparedAt" IS NOT NULL INTO state, paper FROM "TransferOrder" t WHERE t."tenantId" = OLD."tenantId" AND t."id" = OLD."transferId";
    IF FOUND AND (state <> 'DRAFT' OR paper) THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer is kept; lines are removed while the transfer is DRAFT', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  SELECT t."status"::text, t."preparedAt" IS NOT NULL INTO state, paper FROM "TransferOrder" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."transferId" FOR SHARE;
  found_transfer := FOUND;
  IF TG_OP = 'INSERT' AND found_transfer AND (state <> 'DRAFT' OR paper) THEN
    RAISE EXCEPTION 'warehouse: lines are added to a transfer while it is DRAFT, not % (line %)', state, NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."transferId", NEW."fromSiteId", NEW."toSiteId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."transferId", OLD."fromSiteId", OLD."toSiteId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'warehouse: the transfer and creation of line % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF found_transfer AND state = 'DRAFT' AND paper
       AND (to_jsonb(NEW) - ARRAY['shippedQuantity', 'note', 'version', 'updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['shippedQuantity', 'note', 'version', 'updatedAt']) THEN
      RAISE EXCEPTION 'warehouse: line % stands on a paper that is made: only what left changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF found_transfer AND state <> 'DRAFT'
       AND (to_jsonb(NEW) - (receiving || difference || ARRAY['note', 'version', 'updatedAt']))
           IS DISTINCT FROM (to_jsonb(OLD) - (receiving || difference || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer: what was sent is fixed once it left; what arrived, where it was put and the difference change', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    IF found_transfer AND state IN ('RECEIVED', 'CANCELLED')
       AND (to_jsonb(NEW) - (difference || ARRAY['note', 'version', 'updatedAt']))
           IS DISTINCT FROM (to_jsonb(OLD) - (difference || ARRAY['note', 'version', 'updatedAt'])) THEN
      RAISE EXCEPTION 'warehouse: line % of a % transfer: only its difference and note change', OLD."id", state
        USING ERRCODE = 'check_violation';
    END IF;
    -- What arrived goes back only with its moves: the line says what the stock says.
    IF NEW."receivedQuantity" < OLD."receivedQuantity" THEN
      SELECT coalesce(sum(CASE WHEN m."reversalOfId" IS NULL THEN m."baseQuantity" ELSE -m."baseQuantity" END), 0) INTO arrived
        FROM "StockMove" m WHERE m."tenantId" = NEW."tenantId" AND m."transferLineId" = NEW."id" AND m."reason" = 'TRANSFER_IN';
    END IF;
    IF (NEW."receivedQuantity" < OLD."receivedQuantity" AND NEW."receivedQuantity" <> arrived)
       OR (OLD."toLotId" IS NOT NULL AND NEW."toLotId" IS DISTINCT FROM OLD."toLotId")
       OR (OLD."toHideId" IS NOT NULL AND NEW."toHideId" IS DISTINCT FROM OLD."toHideId")
       OR (OLD."toRollId" IS NOT NULL AND NEW."toRollId" IS DISTINCT FROM OLD."toRollId") THEN
      RAISE EXCEPTION 'warehouse: on line %, what arrived goes back only when its moves are reversed, and the lot, hide and roll made at the other site are named once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."resolvedAt" IS NOT NULL
       AND (NEW."differenceReasonCode", NEW."differenceResolution", NEW."resolvedAt", NEW."resolvedById")
           IS DISTINCT FROM (OLD."differenceReasonCode", OLD."differenceResolution", OLD."resolvedAt", OLD."resolvedById") THEN
      RAISE EXCEPTION 'warehouse: the difference of line % was settled; it is settled once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Every row.
  IF NEW."seq" < 1 OR NEW."quantity" <= 0 OR NEW."baseQuantity" <= 0 OR NEW."shippedQuantity" < 0 OR NEW."receivedQuantity" < 0
     OR NEW."receivedQuantity" > coalesce(NEW."shippedQuantity", 0) THEN
    RAISE EXCEPTION 'warehouse: line % has a place from 1 and quantities above 0; what left 0 or more; what arrived 0 to what left', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."hideId" IS NOT NULL AND NEW."lotId" IS NULL) OR (NEW."rollId" IS NOT NULL AND NEW."lotId" IS NULL)
     OR (NEW."hideId" IS NOT NULL AND NEW."rollId" IS NOT NULL)
     OR (NEW."toHideId" IS NOT NULL AND NEW."toLotId" IS NULL) OR (NEW."toRollId" IS NOT NULL AND NEW."toLotId" IS NULL)
     OR (NEW."toHideId" IS NOT NULL AND NEW."toRollId" IS NOT NULL) THEN
    RAISE EXCEPTION 'warehouse: line % sends (and receives) a hide or a roll with its lot, not both', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT "factory_wh_code_ok"(NEW."differenceReasonCode") OR NOT "factory_recall_words_ok"(NEW."differenceNote", 1000, true)
     OR NOT "factory_recall_words_ok"(NEW."note", 1000, true)
     OR ((NEW."differenceReasonCode" IS NOT NULL OR NEW."differenceNote" IS NOT NULL) AND NEW."shippedQuantity" IS NULL) THEN
    RAISE EXCEPTION 'warehouse: the difference of line % is said once something left: a reason code without spaces (up to 60) and words (up to 1000)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."resolvedAt" IS NULL) <> (NEW."differenceResolution" IS NULL) OR (NEW."resolvedById" IS NOT NULL AND NEW."resolvedAt" IS NULL)
     OR (NEW."differenceResolution" IS NOT NULL AND NEW."differenceReasonCode" IS NULL)
     OR ((TG_OP = 'INSERT' OR NEW."resolvedAt" IS DISTINCT FROM OLD."resolvedAt") AND NOT "factory_recall_not_future"(NEW."resolvedAt")) THEN
    RAISE EXCEPTION 'warehouse: the difference of line % is settled with how and when (by whom optional), after its reason, at a time not in the future', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- What it names (when set or changed; a row this session cannot see is skipped).
  IF TG_OP = 'INSERT' OR (NEW."itemId", NEW."lotId", NEW."hideId") IS DISTINCT FROM (OLD."itemId", OLD."lotId", OLD."hideId") THEN
    SELECT i."tracking"::text INTO tracking FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND ((tracking IN ('LOT', 'HIDE') AND NEW."lotId" IS NULL) OR (tracking = 'HIDE' AND NEW."hideId" IS NULL)
                  OR (tracking = 'NONE' AND NEW."lotId" IS NOT NULL AND "factory_lot_owner_of"(NEW."tenantId", NEW."lotId") IS NULL)) THEN
      RAISE EXCEPTION 'warehouse: line % sends an item tracked by %: its lot (LOT, HIDE) and its hide (HIDE: one line per hide) exactly then', NEW."id", tracking
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."lotId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."lotId", NEW."itemColourId") IS DISTINCT FROM (OLD."lotId", OLD."itemColourId")) THEN
    SELECT l."itemColourId" INTO lot_colour FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."lotId";
    IF FOUND AND lot_colour IS DISTINCT FROM NEW."itemColourId" THEN
      RAISE EXCEPTION 'warehouse: line % sends lot % in the lot''s own colour', NEW."id", NEW."lotId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLotId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLotId" IS DISTINCT FROM OLD."toLotId") THEN
    SELECT l."itemColourId" INTO lot_colour FROM "Lot" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."toLotId";
    IF FOUND AND lot_colour IS DISTINCT FROM NEW."itemColourId" THEN
      RAISE EXCEPTION 'warehouse: line % arrives as lot % in the line''s colour', NEW."id", NEW."toLotId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."rollId" IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW."rollId", NEW."lotId") IS DISTINCT FROM (OLD."rollId", OLD."lotId")) THEN
    SELECT r."lotId" INTO roll_lot FROM "FabricRoll" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."rollId";
    IF FOUND AND roll_lot IS DISTINCT FROM NEW."lotId" THEN
      RAISE EXCEPTION 'warehouse: line % sends roll % of its own lot', NEW."id", NEW."rollId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toRollId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toRollId" IS DISTINCT FROM OLD."toRollId") THEN
    SELECT r."lotId" INTO roll_lot FROM "FabricRoll" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."toRollId";
    IF FOUND AND roll_lot IS DISTINCT FROM NEW."toLotId" THEN
      RAISE EXCEPTION 'warehouse: line % arrives as roll % of the lot it arrived as', NEW."id", NEW."toRollId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."fromLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."fromLocationId" IS DISTINCT FROM OLD."fromLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."fromSiteId" AND l."id" = NEW."fromLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: line % is picked from a place of the sending site that is not archived and not a transit place', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."toLocationId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."toLocationId" IS DISTINCT FROM OLD."toLocationId") THEN
    SELECT l."kind"::text AS kind, l."status"::text AS status INTO place
      FROM "Location" l WHERE l."tenantId" = NEW."tenantId" AND l."siteId" = NEW."toSiteId" AND l."id" = NEW."toLocationId";
    IF FOUND AND (place.kind = 'TRANSIT' OR place.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'warehouse: line % is put into a place of the receiving site that is not archived and not a transit place', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
