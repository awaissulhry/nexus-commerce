-- Written by hand (Prisma does not model functions). No table, no column, no trigger, no grant and no policy changes.
--
-- Fix round 2026-12-21, FR-1c (the brand wall of the inventory trace; the lead's word of 2026-12-21). Since FR-1c a trace report
-- file is kept under a record type of its own, 'TraceReport' (apps/factory-api inventory/trace/report.ts TRACE_REPORT_FILES; its
-- one door is GET /inventory/trace/reports/:fileId/download, for its maker or a person who sees every customer). A report made
-- before it still hangs on its start record (Lot, Hide, Bundle, WorkOrder, GarmentSerial or Shipment), where the generic files
-- routes reach it and its own door does not. Here those files move to 'TraceReport', on the SAME start record (recordId).
--
-- Which files: only a file BOTH audit rows of its trace report name (written in one transaction with the file since #1343, both
-- under the command's action 'inventory.traceReport'): the start record's row whose after.fileId is the file, and the file's
-- own row (recordType 'StoredFile') with after.documentType 'TRACE_REPORT'. Nothing else of the file changes (its version goes
-- up by one, its updatedAt is now), no other row is written (no audit row: a migration has no actor), and a file already on
-- 'TraceReport' is left alone, so a second run changes nothing and a database with no old report changes nothing.
--
-- The content guard (factory_stored_file_guard, …_files_removed_guards) says the record of a file never changes; it stays as
-- it is. Its UPDATE trigger, StoredFile_guard_change (…_s2_files_move_guards), skips the writes factory_stored_file_moves allows;
-- that function gains ONE more move, below, and its trigger stays as it is:
--
-- NEW here:
--   factory_stored_file_trace_report_moves  true for that move alone: from one of the six start record types to 'TraceReport',
--                                           the same record, named by both audit rows, with nothing else of the file changed
--                                           (its version goes up by one), and never by a runtime role or the login (the API
--                                           makes new reports on 'TraceReport' and never moves one): only the owner, here.
-- REDEFINED here, word for word but for the lines marked fr1c:
--   factory_stored_file_moves               (latest body: 202612181314_s2_files_move_guards): a move to 'TraceReport' is
--                                           decided by factory_stored_file_trace_report_moves alone.

CREATE OR REPLACE FUNCTION "factory_stored_file_trace_report_moves"(was "StoredFile", now_is "StoredFile") RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  moves CONSTANT text[] := ARRAY['recordType', 'version', 'updatedAt'];
BEGIN
  IF current_user IN ('factory_app', 'factory_runtime', 'factory_floor_runtime', 'factory_partner_runtime', 'factory_platform')
     OR was."recordType" NOT IN ('Lot', 'Hide', 'Bundle', 'WorkOrder', 'GarmentSerial', 'Shipment')
     OR now_is."recordType" IS DISTINCT FROM 'TraceReport'
     OR now_is."version" <> was."version" + 1
     OR (to_jsonb(now_is) - moves) IS DISTINCT FROM (to_jsonb(was) - moves) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM "AuditLog" s
                  WHERE s."tenantId" = was."tenantId" AND s."recordType" = was."recordType" AND s."recordId" = was."recordId"
                    AND s."action" = 'inventory.traceReport' AND s."after"->>'fileId' = was."id"::text)
     AND EXISTS (SELECT 1 FROM "AuditLog" o
                  WHERE o."tenantId" = was."tenantId" AND o."recordType" = 'StoredFile' AND o."recordId" = was."id"
                    AND o."action" = 'inventory.traceReport' AND o."after"->>'documentType' = 'TRACE_REPORT');
END
$$;

CREATE OR REPLACE FUNCTION "factory_stored_file_moves"(was "StoredFile", now_is "StoredFile") RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  moves CONSTANT text[] := ARRAY['recordType', 'recordId', 'version', 'updatedAt'];
  target_known boolean;
  target_party uuid;
BEGIN
  IF (was."recordType", was."recordId") IS NOT DISTINCT FROM (now_is."recordType", now_is."recordId") THEN
    RETURN false;
  END IF;
  -- fr1c: an old trace report to its own record type (factory_stored_file_trace_report_moves), and nothing else to it.
  IF now_is."recordType" = 'TraceReport' THEN
    RETURN "factory_stored_file_trace_report_moves"(was, now_is);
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

-- Data (FR-1c), once; safe to repeat (a moved file is on 'TraceReport' and no longer matches). It runs as the owner login, as
-- every data step before it (…_customer_page_guards D1). Every StoredFile trigger holds; the move passes beside the content
-- guard by the rule above, and only for these rows.
UPDATE "StoredFile" f
   SET "recordType" = 'TraceReport', "version" = f."version" + 1, "updatedAt" = now()
 WHERE f."recordType" IN ('Lot', 'Hide', 'Bundle', 'WorkOrder', 'GarmentSerial', 'Shipment')
   AND EXISTS (SELECT 1 FROM "AuditLog" s
                WHERE s."tenantId" = f."tenantId" AND s."recordType" = f."recordType" AND s."recordId" = f."recordId"
                  AND s."action" = 'inventory.traceReport' AND s."after"->>'fileId' = f."id"::text)
   AND EXISTS (SELECT 1 FROM "AuditLog" o
                WHERE o."tenantId" = f."tenantId" AND o."recordType" = 'StoredFile' AND o."recordId" = f."id"
                  AND o."action" = 'inventory.traceReport' AND o."after"->>'documentType' = 'TRACE_REPORT');
