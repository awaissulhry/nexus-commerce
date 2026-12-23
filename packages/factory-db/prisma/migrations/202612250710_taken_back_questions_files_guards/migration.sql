-- A question to a customer that was taken back takes its files back too: they are the office's again (the app does it with the press from now on).
-- This step does the same for the questions that were taken back before: the wrong picture may have been another customer's.
UPDATE "StoredFile" AS file
   SET visibility = ARRAY['OFFICE']::"FileAudience"[], "partyId" = NULL, version = file.version + 1, "updatedAt" = now()
  FROM "ApprovalRequest" AS asked
 WHERE file."recordType" = 'ApprovalRequest' AND file."recordId" = asked.id AND file."tenantId" = asked."tenantId"
   AND asked.status = 'WITHDRAWN' AND file.visibility && ARRAY['PARTNER', 'LINK']::"FileAudience"[];
