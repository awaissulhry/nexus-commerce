-- The goods of a return "are here", said by mistake (two functions of 202610302201, whole):
--   the return      RECEIVED goes back to AUTHORISED only when every receipt of it is taken back and no line of it has a piece. The dock itself
--                   (a floor session) still only receives and inspects: the system writes the way back and the history names the worker.
--   the evidence    RECEIVED needs a receipt that stands.
--   the row         one for each receipt, never changed or removed; only of a receipt none of whose pieces stand on a line of the return.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION "factory_return_authorisation_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kept CONSTANT text[] := ARRAY['tenantId', 'siteId'];
  dock CONSTANT text[] := ARRAY['status', 'receivedAt', 'inspectedAt', 'version', 'updatedAt'];
  final_states CONSTANT text[] := ARRAY['CLOSED', 'REJECTED', 'CANCELLED'];
  not_here boolean := false; -- the arrival was said by mistake: nothing of it is here
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'returns: RMA % is closed, rejected or cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('REQUESTED', 'AUTHORISED') THEN
      RAISE EXCEPTION 'returns: RMA % starts REQUESTED or AUTHORISED, not %', NEW."id", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."number", NEW."requestedAt", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."companyId", OLD."partyId", OLD."number", OLD."requestedAt", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'returns: the company, customer, number, request and creation of RMA % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status"::text = ANY (final_states) AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
      RAISE EXCEPTION 'returns: RMA % is %; it never changes', OLD."id", OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Back to AUTHORISED only when its arrival was said by mistake: no line of it has a piece any more, and every receipt is taken back.
    not_here := OLD."status" = 'RECEIVED' AND NEW."status" = 'AUTHORISED' AND NEW."receivedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."returnId" = NEW."id" AND l."receivedQuantity" > 0)
      AND NOT EXISTS (SELECT 1 FROM "ReturnReceipt" c WHERE c."tenantId" = NEW."tenantId" AND c."returnId" = NEW."id"
                        AND NOT EXISTS (SELECT 1 FROM "ReturnReceiptBack" b WHERE b."tenantId" = c."tenantId" AND b."receiptId" = c."id"));
    IF NEW."status" <> OLD."status" AND NOT not_here
       AND NOT ((OLD."status" = 'REQUESTED' AND NEW."status" IN ('AUTHORISED', 'REJECTED', 'CANCELLED'))
                OR (OLD."status" = 'AUTHORISED' AND NEW."status" IN ('RECEIVED', 'CANCELLED', 'CLOSED'))
                OR (OLD."status" = 'RECEIVED' AND NEW."status" IN ('INSPECTED', 'CLOSED'))
                OR (OLD."status" = 'INSPECTED' AND NEW."status" IN ('RECEIVED', 'CLOSED'))) THEN
      RAISE EXCEPTION 'returns: RMA % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."authorisedAt" IS NOT NULL AND (NEW."authorisedAt", NEW."authorisedById") IS DISTINCT FROM (OLD."authorisedAt", OLD."authorisedById"))
       OR (OLD."receivedAt" IS NOT NULL AND NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt" AND NOT not_here) THEN
      RAISE EXCEPTION 'returns: the authorisation and the first receipt of RMA % are set once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF current_user = 'factory_floor_runtime'
       AND ((to_jsonb(NEW) - (kept || dock)) IS DISTINCT FROM (to_jsonb(OLD) - (kept || dock))
            OR (NEW."status" <> OLD."status"
                AND NOT ((OLD."status" = 'AUTHORISED' AND NEW."status" = 'RECEIVED')
                         OR (OLD."status" = 'RECEIVED' AND NEW."status" = 'INSPECTED')
                         OR (OLD."status" = 'INSPECTED' AND NEW."status" = 'RECEIVED')))) THEN
      RAISE EXCEPTION 'returns: the dock only receives and inspects the goods of RMA %', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF btrim(NEW."number") = '' THEN
    RAISE EXCEPTION 'returns: RMA % has a number', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."authorisedAt" IS NULL) <> (NEW."authorisedById" IS NULL)
     OR (NEW."status" IN ('AUTHORISED', 'RECEIVED', 'INSPECTED', 'CLOSED') AND NEW."authorisedAt" IS NULL)
     OR (NEW."status" IN ('REQUESTED', 'REJECTED') AND NEW."authorisedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'returns: RMA % is % with the wrong authorisation (when and by whom, from AUTHORISED on)', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status" IN ('RECEIVED', 'INSPECTED') AND NEW."receivedAt" IS NULL)
     OR (NEW."status" IN ('REQUESTED', 'AUTHORISED', 'REJECTED', 'CANCELLED') AND (NEW."receivedAt" IS NOT NULL OR NEW."inspectedAt" IS NOT NULL))
     OR (NEW."status" = 'INSPECTED' AND NEW."inspectedAt" IS NULL) THEN
    RAISE EXCEPTION 'returns: RMA % is % with the wrong receipt or inspection time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."status"::text = ANY (final_states)) <> (NEW."closedAt" IS NOT NULL)
     OR (NEW."status"::text = ANY (final_states)) <> (coalesce(btrim(NEW."statusReason"), '') <> '') THEN
    RAISE EXCEPTION 'returns: RMA % is %: a closed, rejected or cancelled RMA has its time and reason, another has neither', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION "factory_return_authorisation_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'RECEIVED'
     AND NOT EXISTS (SELECT 1 FROM "ReturnReceipt" r WHERE r."tenantId" = NEW."tenantId" AND r."returnId" = NEW."id"
                       AND NOT EXISTS (SELECT 1 FROM "ReturnReceiptBack" b WHERE b."tenantId" = r."tenantId" AND b."receiptId" = r."id")) THEN
    RAISE EXCEPTION 'returns: RMA % is RECEIVED without a dock receipt (a ReturnReceipt row in the same transaction)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'INSPECTED'
     AND (NOT EXISTS (SELECT 1 FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."returnId" = NEW."id" AND l."receivedQuantity" > 0)
          OR EXISTS (SELECT 1 FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."returnId" = NEW."id" AND l."receivedQuantity" > 0 AND l."disposition" IS NULL)) THEN
    RAISE EXCEPTION 'returns: RMA % is INSPECTED while it has no received goods or a received line has no disposition', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION "factory_return_receipt_back_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF btrim(NEW."requestId") = '' OR EXISTS (SELECT 1 FROM "ReturnLine" l WHERE l."tenantId" = NEW."tenantId" AND l."receiptId" = NEW."receiptId") THEN
    RAISE EXCEPTION 'returns: arrival % is taken back once no line names it any more, by a named request', NEW."receiptId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "ReturnReceiptBack_check" BEFORE INSERT ON "ReturnReceiptBack"
  FOR EACH ROW EXECUTE FUNCTION "factory_return_receipt_back_check"();
CREATE TRIGGER "ReturnReceiptBack_append_only" BEFORE UPDATE OR DELETE ON "ReturnReceiptBack"
  FOR EACH ROW EXECUTE FUNCTION "factory_sales_w2a_refuse_change"();
CREATE TRIGGER "ReturnReceiptBack_no_truncate" BEFORE TRUNCATE ON "ReturnReceiptBack"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_sales_w2a_refuse_change"();
