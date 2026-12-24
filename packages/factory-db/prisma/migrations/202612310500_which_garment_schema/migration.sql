-- Which garment a stock move is about, when somebody said it: its own number, and the move that brought the piece onto its hold place.
ALTER TABLE "StockMove" ADD COLUMN     "garmentSerial" TEXT,
ADD COLUMN     "ofMoveId" UUID;

-- CreateIndex
CREATE INDEX "StockMove_tenantId_garmentSerial_idx" ON "StockMove"("tenantId", "garmentSerial");

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_tenantId_garmentSerial_fkey" FOREIGN KEY ("tenantId", "garmentSerial") REFERENCES "GarmentSerial"("tenantId", "serial") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_tenantId_siteId_ofMoveId_fkey" FOREIGN KEY ("tenantId", "siteId", "ofMoveId") REFERENCES "StockMove"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
