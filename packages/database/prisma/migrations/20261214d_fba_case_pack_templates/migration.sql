-- FBA v3 FB-9 — case-pack templates on ProductCaseSize (Owner ruling O10: additive only).
-- fbaTemplate marks the one case size per SKU the carton builder uses; templateSavedAt / templateCopiedFrom say when it
-- was saved and from which SKU it was copied; weightVerifiedAt / weightVerifiedBy say a real case was weighed.
ALTER TABLE "ProductCaseSize" ADD COLUMN "fbaTemplate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductCaseSize" ADD COLUMN "templateSavedAt" TIMESTAMP(3);
ALTER TABLE "ProductCaseSize" ADD COLUMN "templateCopiedFrom" TEXT;
ALTER TABLE "ProductCaseSize" ADD COLUMN "weightVerifiedAt" TIMESTAMP(3);
ALTER TABLE "ProductCaseSize" ADD COLUMN "weightVerifiedBy" TEXT;
