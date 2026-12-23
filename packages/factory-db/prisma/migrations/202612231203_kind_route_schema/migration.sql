-- AlterTable
ALTER TABLE "ProductTypeProfile" ADD COLUMN     "routeTemplateId" UUID;

-- AddForeignKey
ALTER TABLE "ProductTypeProfile" ADD CONSTRAINT "ProductTypeProfile_tenantId_routeTemplateId_fkey" FOREIGN KEY ("tenantId", "routeTemplateId") REFERENCES "RouteTemplate"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

