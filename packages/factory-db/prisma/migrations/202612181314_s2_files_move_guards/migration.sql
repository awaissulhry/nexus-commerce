-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- Owner round 2026-12-17, session 2, PR 3 (the Owner's plan N8, plan item 6; the lead: "a MOVE, never a copy"). When the factory confirms a
-- draft's row, or a new line the customer asked for after Confirm, the files of the row go with it: the SAME file row names the order (or the
-- order line) made from it. Its category stays (a measurement sheet stays MEASUREMENTS and never reaches a floor), and so do its customer,
-- its audience, its price lock and its bytes.
--
-- The content guard of a file (factory_stored_file_guard, its newest body in …_files_removed_guards) says the record of a file never changes.
-- It stays as it is, word for word, and holds
-- for every other write: only its trigger is split, so the ONE move below passes beside it and nothing else does.
--
-- NEW here:
--   factory_stored_file_moves     true for that move alone: from an order request (PortalOrderRequest), its line (PortalOrderRequestLine) or a
--                                 new-line ask (OrderLineAsk) to a sales order or its line, and from an order line to another (a split's line
--                                 that moved whole to its new order), not by the partner role, with nothing else of the
--                                 file changed (its version goes up by one), and to a record of the SAME customer (a customer's file never
--                                 reaches another customer's order). Every version of a series moves in one write, a deleted or a removed
--                                 one too (as it is: the move changes no status), so a later version still belongs to its first one's
--                                 record.
--   StoredFile_guard              dropped and made again in two: StoredFile_guard (INSERT, DELETE) and StoredFile_guard_change (UPDATE, all but
--                                 that move), both the same function.

CREATE FUNCTION "factory_stored_file_moves"(was "StoredFile", now_is "StoredFile") RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  moves CONSTANT text[] := ARRAY['recordType', 'recordId', 'version', 'updatedAt'];
  target_known boolean;
  target_party uuid;
BEGIN
  IF (was."recordType", was."recordId") IS NOT DISTINCT FROM (now_is."recordType", now_is."recordId") THEN
    RETURN false;
  END IF;
  IF current_user = 'factory_partner_runtime'
     OR was."recordType" NOT IN ('PortalOrderRequest', 'PortalOrderRequestLine', 'OrderLineAsk', 'SalesOrderLine')
     OR now_is."recordType" NOT IN ('SalesOrder', 'SalesOrderLine')
     OR (was."recordType" = 'SalesOrderLine' AND now_is."recordType" <> 'SalesOrderLine')
     OR now_is."version" <> was."version" + 1
     OR (to_jsonb(now_is) - moves) IS DISTINCT FROM (to_jsonb(was) - moves) THEN
    RETURN false;
  END IF;
  SELECT r.known, r.party INTO target_known, target_party FROM "factory_file_record_party"(now_is."tenantId", now_is."recordType", now_is."recordId") r;
  RETURN target_known IS TRUE AND (was."partyId" IS NULL OR target_party IS NOT DISTINCT FROM was."partyId");
END
$$;

DROP TRIGGER "StoredFile_guard" ON "StoredFile";
CREATE TRIGGER "StoredFile_guard" BEFORE INSERT OR DELETE ON "StoredFile"
  FOR EACH ROW EXECUTE FUNCTION "factory_stored_file_guard"();
CREATE TRIGGER "StoredFile_guard_change" BEFORE UPDATE ON "StoredFile"
  FOR EACH ROW WHEN (NOT "factory_stored_file_moves"(OLD.*, NEW.*))
  EXECUTE FUNCTION "factory_stored_file_guard"();
