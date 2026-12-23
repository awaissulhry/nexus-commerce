-- A question to a customer that was taken back takes its files back too: they are the office's again (the app does it with the press from now on, and
-- writes it in the file's history). This step does the same for the questions that were taken back before: the wrong picture may have been another
-- customer's. Only ever narrower: from the customer to the office alone. No history row: a migration has no person behind it; the question's own
-- history says when, by whom and why it was taken back.
--
-- A file that was deleted changes no more ("factory_stored_file_guard") and opens for nobody: it stays as it is.
UPDATE "StoredFile" AS file
   SET visibility = ARRAY['OFFICE']::"FileAudience"[], "partyId" = NULL, "floorSiteId" = NULL, version = file.version + 1, "updatedAt" = now()
  FROM "ApprovalRequest" AS asked
 WHERE file."recordType" = 'ApprovalRequest' AND file."recordId" = asked.id AND file."tenantId" = asked."tenantId"
   AND asked.status = 'WITHDRAWN' AND file.status <> 'DELETED' AND file.visibility && ARRAY['PARTNER', 'LINK']::"FileAudience"[];
