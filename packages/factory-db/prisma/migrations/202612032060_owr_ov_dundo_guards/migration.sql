-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-ov-dundo — flow D's undos on the override kit (design/finish-audit-2026-12-03 BLOCKS D44, D47; the plan
-- build/notes/owr-ov-dundo-plan.md with the lead's answers of 2026-12-04). A business stop becomes a warning passed with a reason
-- ("factory_override_allows", always nested); every refusal keeps its words.
--
--   factory_shipment_invoiced (new)          SECURITY DEFINER: whether an invoice line (draft or issued) names a DDT of the shipment
--   factory_shipment_guard                   D44 SHIP_UNDO: SHIPPED back to PACKED (made in Nexus, no invoice line on its DDT;
--                                            shippedAt back to NULL); D47 DELIVERY_UNDO: DELIVERED or RETURNED back to SHIPPED
--                                            (never once a carrier return was received; deliveredAt / returnedAt back to NULL)
--   factory_garment_serial_guard             D44 SHIP_UNDO: a SHIPPED serial of a SHIPPED shipment back to RELEASED, still packed
--   factory_shipment_pod_check               D47 DELIVERY_UNDO: the whole proof of delivery cleared with the delivery undone
--   factory_shipment_quality_hold_check      an undo packs and sends nothing: a hold does not stop it
--
-- The stock move guard needs no change: it lets any move be reversed as its mirror (the API keeps a shipment's move from being
-- reversed on its own; only "Undo shipped" reverses it). Every other rule stays: the DDT stays live, money rules, four eyes.

-- ---- factory_shipment_invoiced (new) -------------------------------------------------------------------------------
-- owr-ov-d (BLOCKS D44): whether an invoice line (draft or issued) names a DDT of the shipment. SECURITY DEFINER with a fixed search
-- path: the person who undoes a shipment may not read invoices, and the answer must not depend on it (it says yes or no, nothing
-- more). EXECUTE for the runtime roles only.
CREATE FUNCTION "factory_shipment_invoiced"(p_tenant uuid, p_shipment uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM "InvoiceLine" il JOIN "Ddt" d ON d."tenantId" = il."tenantId" AND d."id" = il."ddtId"
                  WHERE d."tenantId" = p_tenant AND d."shipmentId" = p_shipment)
$$;
REVOKE ALL ON FUNCTION "factory_shipment_invoiced"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "factory_shipment_invoiced"(uuid, uuid) TO "factory_runtime", "factory_floor_runtime", "factory_partner_runtime", "factory_platform";

-- ---- factory_shipment_guard (from 202612032040_owr_ov_d_overrides_guards) ----------------------------------------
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
  -- owr-ov-d (BLOCKS D44, D47): what an undo puts back (its times), checked with the move below.
  undoing text[] := ARRAY[]::text[];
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
      -- owr-ov-d (BLOCKS D44): "Undo shipped" — SHIPPED back to PACKED with a reason (SHIP_UNDO): made in Nexus, and no invoice line
      -- (draft or issued) names its DDT (the API asks the rest: the same day, no carrier scan, the day's sheet open). (BLOCKS D47)
      -- "Undo delivered / returned" — back to SHIPPED with a reason (DELIVERY_UNDO), never once a carrier return was received.
      IF OLD."status" = 'SHIPPED' AND NEW."status" = 'PACKED' AND NEW."origin" <> 'ELSEWHERE'
         AND NOT "factory_shipment_invoiced"(NEW."tenantId", NEW."id") THEN
        IF NOT "factory_override_allows"('SHIP_UNDO') THEN
        RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation';
        END IF;
        undoing := ARRAY['shippedAt'];
      ELSIF OLD."status" IN ('DELIVERED', 'RETURNED') AND NEW."status" = 'SHIPPED' AND OLD."carrierReturnReceivedAt" IS NULL THEN
        IF NOT "factory_override_allows"('DELIVERY_UNDO') THEN
        RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation';
        END IF;
        undoing := ARRAY['status', 'deliveredAt', 'returnedAt'];
      ELSE
      RAISE EXCEPTION 'shipping: shipment % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
      END IF;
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
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || undoing || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || undoing || ARRAY['internalNote', 'version', 'updatedAt', 'carrierReturnReceivedAt'])) THEN
      RAISE EXCEPTION 'shipping: shipment % is %; only its internal note changes (and, W2a, the freight charged and its transport evidence)', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SHIPPED'
       AND (to_jsonb(NEW) - (kept || after_leaving || fills || undoing || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt']))
           IS DISTINCT FROM
           (to_jsonb(OLD) - (kept || after_leaving || fills || undoing || ARRAY['status', 'deliveredAt', 'returnedAt', 'internalNote', 'version', 'updatedAt'])) THEN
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

-- ---- factory_garment_serial_guard (from 202610316401_followups_f1_w2b_guards) ------------------------------------
CREATE OR REPLACE FUNCTION "factory_garment_serial_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  order_state text;
  tracking text;
  pieces integer;
  live bigint;
  allowed integer;
  taken bigint;
  shipment_state text;
  came_back boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality: serial % is voided, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'MADE' OR NEW."releaseId" IS NOT NULL OR NEW."shipmentLineId" IS NOT NULL THEN
      RAISE EXCEPTION 'quality: serial % starts MADE, not released and not packed', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT w."status"::text, s."garmentTracking"::text INTO order_state, tracking
      FROM "WorkOrder" w JOIN "Style" s ON s."tenantId" = w."tenantId" AND s."id" = w."styleId"
     WHERE w."tenantId" = NEW."tenantId" AND w."siteId" = NEW."siteId" AND w."id" = NEW."workOrderId";
    IF FOUND THEN
      IF tracking <> 'SERIAL' THEN
        RAISE EXCEPTION 'quality: the style of work order % traces its garments by batch (%: Q31); serials are given only for a SERIAL style', NEW."workOrderId", tracking
          USING ERRCODE = 'check_violation';
      END IF;
      IF order_state NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') THEN
        RAISE EXCEPTION 'quality: work order % is %; serials are given while it is RELEASED, IN_PROGRESS or COMPLETED', NEW."workOrderId", order_state
          USING ERRCODE = 'check_violation';
      END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.serial-cell', NEW."tenantId", NEW."workOrderSizeId"), 0));
      SELECT c."quantity" INTO pieces FROM "WorkOrderSize" c WHERE c."tenantId" = NEW."tenantId" AND c."id" = NEW."workOrderSizeId";
      SELECT count(*) INTO live FROM "GarmentSerial" g
       WHERE g."tenantId" = NEW."tenantId" AND g."workOrderSizeId" = NEW."workOrderSizeId" AND g."status" <> 'VOID';
      IF pieces IS NOT NULL AND live + 1 > pieces THEN
        RAISE EXCEPTION 'quality: cell % has % piece(s) and % live serial(s); serial % is one too many', NEW."workOrderSizeId", pieces, live, NEW."serial"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."workOrderId", NEW."workOrderSizeId", NEW."serial", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."workOrderId", OLD."workOrderSizeId", OLD."serial", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'quality: the work order, cell, serial and creation of serial % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-W2b-F1: a SHIPPED serial of a shipment the carrier brought back, once the warehouse received it
    -- (Shipment.carrierReturnReceivedAt), goes back to RELEASED, unpacked (its line cleared, nothing else changed), to
    -- ship again. A shipment this session cannot read leaves it SHIPPED.
    IF OLD."status" = 'SHIPPED' AND NEW."status" = 'RELEASED' AND OLD."shipmentLineId" IS NOT NULL AND NEW."shipmentLineId" IS NULL THEN
      SELECT sh."status" = 'RETURNED' AND sh."carrierReturnReceivedAt" IS NOT NULL INTO came_back
        FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
       WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."shipmentLineId";
      came_back := coalesce(came_back, false)
        AND (to_jsonb(NEW) - (kept || ARRAY['status', 'shipmentLineId', 'version', 'updatedAt']))
            IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['status', 'shipmentLineId', 'version', 'updatedAt']));
    END IF;
    -- owr-ov-d (BLOCKS D44): "Undo shipped" — a SHIPPED serial of a shipment still SHIPPED goes back to RELEASED, packed on the same
    -- line (nothing else changed), with the reason (SHIP_UNDO).
    IF OLD."status" = 'SHIPPED' AND NEW."status" = 'RELEASED' AND OLD."shipmentLineId" IS NOT NULL AND NEW."shipmentLineId" = OLD."shipmentLineId"
       AND (to_jsonb(NEW) - (kept || ARRAY['status', 'version', 'updatedAt'])) IS NOT DISTINCT FROM (to_jsonb(OLD) - (kept || ARRAY['status', 'version', 'updatedAt'])) THEN
      SELECT sh."status" = 'SHIPPED' INTO came_back
        FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
       WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."shipmentLineId";
      IF coalesce(came_back, false) THEN
        IF NOT "factory_override_allows"('SHIP_UNDO') THEN
          came_back := false;
        END IF;
      END IF;
      came_back := coalesce(came_back, false);
    END IF;
    IF OLD."status" IN ('SHIPPED', 'VOID') AND NOT came_back AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'quality: serial % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'MADE' AND NEW."status" IN ('RELEASED', 'VOID'))
                OR (OLD."status" = 'RELEASED' AND NEW."status" IN ('SHIPPED', 'MADE', 'VOID'))
                OR came_back) THEN
      RAISE EXCEPTION 'quality: serial % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."releaseId" IS DISTINCT FROM OLD."releaseId" AND NOT (OLD."status" = 'MADE' AND NEW."status" = 'RELEASED') THEN
      RAISE EXCEPTION 'quality: the release of serial % is named only when it is released', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime' AND NEW."status" <> OLD."status" AND NOT (OLD."status" = 'MADE' AND NEW."status" IN ('VOID', 'RELEASED')) THEN
      RAISE EXCEPTION 'quality: the floor releases, packs, unpacks and voids serials; taking back and shipping serial % are the office''s', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'MADE' AND NEW."status" = 'RELEASED' AND NEW."releaseId" IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.serial-release', NEW."tenantId", NEW."releaseId"), 0));
      IF EXISTS (SELECT 1 FROM "QualityReleaseReversal" v WHERE v."tenantId" = NEW."tenantId" AND v."releaseId" = NEW."releaseId" AND NEW."id" = ANY (v."serialIds")) THEN
        RAISE EXCEPTION 'quality: release % took serial % back; it is released again only by a new release (after a new inspection)', NEW."releaseId", NEW."serial"
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT r."quantity" - (SELECT coalesce(sum(v."quantity"), 0) FROM "QualityReleaseReversal" v WHERE v."tenantId" = r."tenantId" AND v."releaseId" = r."id")
        INTO allowed FROM "QualityRelease" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = NEW."releaseId";
      SELECT count(*) INTO taken FROM "GarmentSerial" g
       WHERE g."tenantId" = NEW."tenantId" AND g."releaseId" = NEW."releaseId" AND g."status" IN ('RELEASED', 'SHIPPED') AND g."id" <> NEW."id";
      IF allowed IS NOT NULL AND taken + 1 > allowed THEN
        RAISE EXCEPTION 'quality: release % holds % garment(s) (less reversals), and % serial(s) name it; serial % is one too many', NEW."releaseId", allowed, taken, NEW."serial"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    IF OLD."status" = 'RELEASED' AND NEW."status" IN ('MADE', 'VOID')
       AND NOT EXISTS (SELECT 1 FROM "QualityReleaseReversal" v WHERE v."tenantId" = OLD."tenantId" AND v."releaseId" = OLD."releaseId" AND OLD."id" = ANY (v."serialIds")) THEN
      RAISE EXCEPTION 'quality: serial % is RELEASED by release %; it goes back to % only through a reversal of that release that names it (corrective action)', OLD."id", OLD."releaseId", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW."shipmentLineId" IS DISTINCT FROM OLD."shipmentLineId" AND NOT came_back THEN
      IF OLD."status" <> 'RELEASED' OR NEW."status" <> 'RELEASED' THEN
        RAISE EXCEPTION 'quality: serial % is packed and unpacked only while RELEASED (QHS-073: only released garments are packed)', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD."shipmentLineId" IS NOT NULL THEN
        SELECT sh."status"::text INTO shipment_state
          FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
         WHERE l."tenantId" = OLD."tenantId" AND l."id" = OLD."shipmentLineId" FOR SHARE OF sh;
        IF FOUND AND shipment_state <> 'DRAFT' THEN
          RAISE EXCEPTION 'quality: serial % is in a % shipment; it is unpacked only while the shipment is a DRAFT', OLD."id", shipment_state
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW."shipmentLineId" IS NOT NULL THEN
        SELECT sh."status"::text, l."quantity" INTO shipment_state, allowed
          FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
         WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."shipmentLineId" FOR SHARE OF sh;
        IF FOUND THEN
          IF shipment_state <> 'DRAFT' THEN
            RAISE EXCEPTION 'quality: shipment line % is in a % shipment; serials are packed only while it is a DRAFT', NEW."shipmentLineId", shipment_state
              USING ERRCODE = 'check_violation';
          END IF;
          PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.serial-line', NEW."tenantId", NEW."shipmentLineId"), 0));
          SELECT count(*) INTO taken FROM "GarmentSerial" g
           WHERE g."tenantId" = NEW."tenantId" AND g."shipmentLineId" = NEW."shipmentLineId" AND g."id" <> NEW."id";
          IF taken + 1 > allowed THEN
            RAISE EXCEPTION 'quality: shipment line % ships % garment(s) and holds % serial(s); serial % is one too many', NEW."shipmentLineId", allowed, taken, NEW."serial"
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
      END IF;
    END IF;

    IF OLD."status" = 'RELEASED' AND NEW."status" = 'SHIPPED' AND NEW."shipmentLineId" IS NOT NULL THEN
      SELECT sh."status"::text INTO shipment_state
        FROM "ShipmentLine" l JOIN "Shipment" sh ON sh."tenantId" = l."tenantId" AND sh."id" = l."shipmentId"
       WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."shipmentLineId";
      IF FOUND AND shipment_state NOT IN ('SHIPPED', 'DELIVERED') THEN
        RAISE EXCEPTION 'quality: serial % is SHIPPED only with its shipment (which is %)', NEW."id", shipment_state
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF btrim(NEW."serial") = ''
     OR (NEW."status" = 'MADE' AND NEW."shipmentLineId" IS NOT NULL)
     OR (NEW."status" IN ('RELEASED', 'SHIPPED') AND NEW."releaseId" IS NULL)
     OR (NEW."status" = 'SHIPPED' AND NEW."shipmentLineId" IS NULL)
     OR (NEW."status" = 'VOID' AND NEW."shipmentLineId" IS NOT NULL) THEN
    RAISE EXCEPTION 'quality: serial % is % with the wrong release or shipment line (MADE: no line; RELEASED: its release; SHIPPED: its release and line; VOID: no line)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" = 'VOID') <> (NEW."voidedAt" IS NOT NULL) OR (NEW."status" = 'VOID') <> (btrim(coalesce(NEW."voidReason", '')) <> '') THEN
    RAISE EXCEPTION 'quality: serial % is % with the wrong voiding: a void serial has its time and reason', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- factory_shipment_pod_check (from 202612032040_owr_ov_d_overrides_guards) ------------------------------------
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
      -- owr-ov-d (BLOCKS D47): "Undo delivered" clears the whole proof (DELIVERY_UNDO); the image file stays on the shipment.
      IF NOT (OLD."status" = 'DELIVERED' AND NEW."status" = 'SHIPPED' AND NEW."podSignedBy" IS NULL AND NEW."podAt" IS NULL AND NEW."podFileId" IS NULL) THEN
        RAISE EXCEPTION 'delivery: who signed for shipment %, when and the image are each set once', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT "factory_override_allows"('DELIVERY_UNDO') THEN
        RAISE EXCEPTION 'delivery: who signed for shipment %, when and the image are each set once', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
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

-- ---- factory_shipment_quality_hold_check (from 202612032040_owr_ov_d_overrides_guards) ---------------------------
CREATE OR REPLACE FUNCTION "factory_shipment_quality_hold_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parcels uuid[];
  orders uuid[];
  serials uuid[];
  held uuid;
BEGIN
  -- owr-ov-d (BLOCKS D44, D47): an undo takes a shipment back (SHIPPED to PACKED, delivered or returned to SHIPPED): it packs
  -- and sends nothing, so a hold does not stop it (the hold keeps it from leaving again).
  IF OLD."status" IN ('SHIPPED', 'DELIVERED', 'RETURNED') THEN
    RETURN NEW;
  END IF;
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
