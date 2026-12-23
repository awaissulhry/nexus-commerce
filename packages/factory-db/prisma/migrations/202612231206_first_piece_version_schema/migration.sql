-- AlterEnum
ALTER TYPE "FirstPieceState" ADD VALUE 'REPLACED';

-- AlterTable
ALTER TABLE "FirstPiece" ADD COLUMN     "styleId" UUID,
ADD COLUMN     "styleRevisionId" UUID;

-- AddForeignKey
ALTER TABLE "FirstPiece" ADD CONSTRAINT "FirstPiece_tenantId_styleId_styleRevisionId_fkey" FOREIGN KEY ("tenantId", "styleId", "styleRevisionId") REFERENCES "StyleRevision"("tenantId", "styleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

