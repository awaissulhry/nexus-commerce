-- Law papers of a product (24 December 2026) — additive only: new nullable or defaulted columns on two business-owned tables.
-- No row is written or changed, nothing is sent. Both tables keep their grants and policies.
--   ProductCertificate   class or level, colours and sizes, one paper for several products, the file, history, delete with Undo
--   BrandSettings        how many days before the end of a paper people are told, whom, and whether by e-mail too

-- AlterTable
ALTER TABLE "ProductCertificate" ADD COLUMN     "colours" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "createdByName" TEXT,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "fileBytes" INTEGER,
ADD COLUMN     "fileKey" TEXT,
ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "filePages" INTEGER,
ADD COLUMN     "level" TEXT,
ADD COLUMN     "paperKey" TEXT,
ADD COLUMN     "replacedAt" TIMESTAMP(3),
ADD COLUMN     "sizes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "toldAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BrandSettings" ADD COLUMN     "paperWarnDays" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "paperWarnMail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "paperWarnUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "ProductCertificate_paperKey_idx" ON "ProductCertificate"("paperKey");
