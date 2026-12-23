-- CreateIndex
CREATE INDEX "StoredFile_tenantId_sha256_idx" ON "StoredFile"("tenantId", "sha256");
