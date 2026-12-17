-- CreateEnum
CREATE TYPE "MessageFloorKind" AS ENUM ('UPDATE', 'QUESTION');

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "floorKind" "MessageFloorKind";

-- CreateTable
CREATE TABLE "ChatFloorBridge" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "groupId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "salesOrderId" UUID,
    "openedById" UUID NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatFloorBridge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatFloorMember" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "groupId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "shownName" TEXT NOT NULL,
    "addedById" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,

    CONSTRAINT "ChatFloorMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamRoom" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "TeamRoom_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatFloorBridge_tenantId_partyId_idx" ON "ChatFloorBridge"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatFloorBridge_tenantId_groupId_key" ON "ChatFloorBridge"("tenantId", "groupId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatFloorBridge_tenantId_partyId_companyId_groupId_key" ON "ChatFloorBridge"("tenantId", "partyId", "companyId", "groupId");

-- CreateIndex
CREATE INDEX "ChatFloorMember_tenantId_groupId_idx" ON "ChatFloorMember"("tenantId", "groupId");

-- CreateIndex
CREATE INDEX "ChatFloorMember_tenantId_workerId_idx" ON "ChatFloorMember"("tenantId", "workerId");

-- CreateIndex
CREATE INDEX "ChatFloorMember_tenantId_partyId_idx" ON "ChatFloorMember"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "TeamRoom_tenantId_siteId_idx" ON "TeamRoom"("tenantId", "siteId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamRoom_tenantId_teamId_key" ON "TeamRoom"("tenantId", "teamId");

-- AddForeignKey
ALTER TABLE "ChatFloorBridge" ADD CONSTRAINT "ChatFloorBridge_tenantId_partyId_groupId_fkey" FOREIGN KEY ("tenantId", "partyId", "groupId") REFERENCES "ChatGroup"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatFloorBridge" ADD CONSTRAINT "ChatFloorBridge_tenantId_companyId_partyId_salesOrderId_fkey" FOREIGN KEY ("tenantId", "companyId", "partyId", "salesOrderId") REFERENCES "SalesOrder"("tenantId", "companyId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatFloorMember" ADD CONSTRAINT "ChatFloorMember_tenantId_partyId_companyId_groupId_fkey" FOREIGN KEY ("tenantId", "partyId", "companyId", "groupId") REFERENCES "ChatFloorBridge"("tenantId", "partyId", "companyId", "groupId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatFloorMember" ADD CONSTRAINT "ChatFloorMember_tenantId_siteId_workerId_fkey" FOREIGN KEY ("tenantId", "siteId", "workerId") REFERENCES "Worker"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatFloorMember" ADD CONSTRAINT "ChatFloorMember_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamRoom" ADD CONSTRAINT "TeamRoom_tenantId_siteId_teamId_fkey" FOREIGN KEY ("tenantId", "siteId", "teamId") REFERENCES "Team"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamRoom" ADD CONSTRAINT "TeamRoom_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

